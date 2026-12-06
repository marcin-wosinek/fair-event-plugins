<?php
/**
 * DigestHooks tests
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Tests\Hooks;

use PHPUnit\Framework\TestCase;
use FairPaymentsConnector\Hooks\DigestHooks;
use FairPaymentsConnector\Services\NotificationQueue;

require_once __DIR__ . '/fixtures-digest-fakes.php';
require_once __DIR__ . '/fixtures-fake-channel.php';

/**
 * Scheduled digest delivery: cron registration, frequency selection, route
 * grouping, and the sent / failed / stale / overlapping outcomes.
 */
class DigestHooksTest extends TestCase {

	/**
	 * Fake queue.
	 *
	 * @var FakeNotificationQueue
	 */
	private $queue;

	/**
	 * Fake channel returned for every channel name.
	 *
	 * @var FakeChannel
	 */
	private $channel;

	/**
	 * Hooks under test.
	 *
	 * @var DigestHooks
	 */
	private $hooks;

	/**
	 * Current time the hooks see, as a Unix timestamp.
	 *
	 * @var int
	 */
	private $now;

	/**
	 * Reset cron state and build the hooks over the fakes.
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_cron']      = array();
		$GLOBALS['_fair_test_cron_fail'] = array();

		$this->queue   = new FakeNotificationQueue();
		$this->channel = new FakeChannel();
		$this->now     = time();
		$this->hooks   = new DigestHooks(
			$this->queue,
			function () {
				return $this->channel;
			},
			function () {
				return $this->now;
			}
		);
	}

	/**
	 * Restore the default site timezone and date format.
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['_fair_test_timezone'], $GLOBALS['_fair_test_options']['date_format'] );
	}

	/**
	 * Run in a Madrid-timezone site at a UTC time.
	 *
	 * @param string $utc UTC datetime.
	 * @return void
	 */
	private function madrid_at( string $utc ) {
		$GLOBALS['_fair_test_timezone']               = 'Europe/Madrid';
		$GLOBALS['_fair_test_options']['date_format'] = 'F j, Y';
		$this->now                                    = strtotime( $utc . ' UTC' );
	}

	/**
	 * Hooks and arguments of the scheduled events, as "hook(arg)" strings.
	 *
	 * @return string[]
	 */
	private function scheduled(): array {
		return array_map(
			function ( $event ) {
				return $event['hook'] . '(' . implode( ',', $event['args'] ) . ')';
			},
			$GLOBALS['_fair_test_cron']
		);
	}

	/**
	 * Each frequency gets its own recurring event on its own schedule.
	 */
	public function test_registers_an_independent_event_per_frequency() {
		$this->hooks->schedule_events();

		$this->assertSame(
			array(
				'fair_payment_flush_digest(hourly)',
				'fair_payment_flush_digest(daily)',
				'fair_payment_flush_digest(weekly)',
			),
			$this->scheduled()
		);
		$this->assertSame(
			array( 'fair_payment_digest_hourly', 'fair_payment_digest_daily', 'fair_payment_digest_weekly' ),
			array_column( $GLOBALS['_fair_test_cron'], 'recurrence' )
		);
	}

	/**
	 * A missing event is repaired without duplicating the ones that exist.
	 */
	public function test_repairs_a_missing_event_without_duplicating_others() {
		$this->hooks->schedule_events();
		$daily_time = wp_next_scheduled( DigestHooks::CRON_HOOK, array( 'daily' ) );

		wp_clear_scheduled_hook( DigestHooks::CRON_HOOK, array( 'weekly' ) );
		$this->hooks->schedule_events();
		$this->hooks->schedule_events();

		$this->assertCount( 3, $GLOBALS['_fair_test_cron'] );
		$this->assertContains( 'fair_payment_flush_digest(weekly)', $this->scheduled() );
		$this->assertSame( $daily_time, wp_next_scheduled( DigestHooks::CRON_HOOK, array( 'daily' ) ) );
	}

	/**
	 * The argument-less hourly event of earlier versions is removed.
	 */
	public function test_removes_the_legacy_argumentless_event() {
		wp_schedule_event( time() + 3600, 'fair_payment_digest_hourly', DigestHooks::CRON_HOOK );

		$this->hooks->schedule_events();

		$this->assertNotContains( 'fair_payment_flush_digest()', $this->scheduled() );
		$this->assertCount( 3, $GLOBALS['_fair_test_cron'] );
	}

	/**
	 * A refused event leaves the others in place and is added on the next attempt.
	 */
	public function test_failed_scheduling_is_reported_and_retried() {
		ini_set( 'error_log', '/dev/null' ); // phpcs:ignore WordPress.PHP.IniSet.Risky -- keeps the expected failure log out of the test output.
		$GLOBALS['_fair_test_cron_fail'][ DigestHooks::CRON_HOOK ] = true;

		$this->assertFalse( $this->hooks->schedule_events() );
		$this->assertSame( array(), $this->scheduled() );

		$GLOBALS['_fair_test_cron_fail'] = array();

		$this->assertTrue( $this->hooks->schedule_events() );
		$this->assertTrue( $this->hooks->schedule_events() );
		$this->assertCount( 3, $GLOBALS['_fair_test_cron'] );
	}

	/**
	 * Deactivation removes every frequency's event and leaves other hooks alone.
	 */
	public function test_unschedule_removes_every_frequency() {
		$this->hooks->schedule_events();
		wp_schedule_event( time(), 'daily', 'some_other_hook' );

		\FairPaymentsConnector\Core\Cron::deactivate();

		$this->assertSame( array( 'some_other_hook()' ), $this->scheduled() );
	}

	/**
	 * A run only sends rows captured for its own frequency.
	 */
	public function test_sends_only_rows_of_the_requested_frequency() {
		$daily  = $this->queue->add( array( 'frequency' => 'daily' ) );
		$hourly = $this->queue->add( array( 'frequency' => 'hourly' ) );
		$weekly = $this->queue->add( array( 'frequency' => 'weekly' ) );

		$this->hooks->flush_due( 'daily' );

		$this->assertCount( 1, $this->channel->sent );
		$this->assertSame( NotificationQueue::STATUS_SENT, $daily->status );
		$this->assertSame( NotificationQueue::STATUS_PENDING, $hourly->status );
		$this->assertSame( NotificationQueue::STATUS_PENDING, $weekly->status );
	}

	/**
	 * An unknown or missing frequency (the legacy event) sends nothing.
	 */
	public function test_ignores_an_unknown_frequency() {
		$row = $this->queue->add();

		$this->hooks->flush_due();
		$this->hooks->flush_due( 'monthly' );

		$this->assertSame( array(), $this->channel->sent );
		$this->assertSame( NotificationQueue::STATUS_PENDING, $row->status );
	}

	/**
	 * Rows are grouped by route: one digest per route, each with its own count
	 * and per-currency totals, each transaction body exactly once.
	 */
	public function test_sends_one_digest_per_route_group() {
		// The day after the fake rows were recorded, so they form the reported day.
		$this->now = strtotime( '2026-09-21 08:00:00 UTC' );

		$this->queue->add(
			array(
				'rendered_text' => 'Sale one',
				'amount'        => '10.00',
			)
		);
		$this->queue->add(
			array(
				'rendered_text' => 'Sale two',
				'amount'        => '5.50',
			)
		);
		$this->queue->add(
			array(
				'rendered_text' => 'Sale three',
				'amount'        => '20.00',
				'currency'      => 'USD',
			)
		);
		$this->queue->add(
			array(
				'route_id'      => 'route-b',
				'destination'   => 'other@example.test',
				'rendered_text' => 'Other route sale',
			)
		);

		$this->hooks->flush_due( 'daily' );

		$this->assertCount( 2, $this->channel->sent );

		list( $destination, $text ) = $this->channel->sent[0];
		$this->assertSame( 'owner@example.test', $destination );
		$this->assertStringContainsString( '3 payments, totalling 15.50 EUR, 20.00 USD.', $text );
		foreach ( array( 'Sale one', 'Sale two', 'Sale three' ) as $body ) {
			$this->assertSame( 1, substr_count( $text, $body ), $body );
		}
		$this->assertStringNotContainsString( 'Other route sale', $text );

		list( $destination, $text ) = $this->channel->sent[1];
		$this->assertSame( 'other@example.test', $destination );
		$this->assertStringContainsString( '1 payment, totalling 10.00 EUR.', $text );
		$this->assertStringContainsString( 'Other route sale', $text );
	}

	/**
	 * Delivery uses the channel and destination captured on the row, and a
	 * successful send marks each included row sent exactly once.
	 */
	public function test_success_marks_rows_sent_once_and_uses_captured_delivery() {
		$row_a = $this->queue->add( array( 'destination' => 'captured@example.test' ) );
		$row_b = $this->queue->add( array( 'destination' => 'captured@example.test' ) );

		$this->hooks->flush_due( 'daily' );
		$this->hooks->flush_due( 'daily' );

		$this->assertCount( 1, $this->channel->sent );
		$this->assertSame( 'captured@example.test', $this->channel->sent[0][0] );
		foreach ( array( $row_a, $row_b ) as $row ) {
			$this->assertSame( NotificationQueue::STATUS_SENT, $row->status );
			$this->assertNotNull( $row->sent_at );
			$this->assertSame( 1, $row->attempts );
			$this->assertSame( '', $row->last_error );
		}
	}

	/**
	 * A reported channel failure keeps the rows and records the attempt.
	 */
	public function test_channel_failure_keeps_rows_for_retry() {
		$row                   = $this->queue->add( array( 'rendered_text' => 'Jane Doe jane@example.test' ) );
		$this->channel->result = false;

		$this->hooks->flush_due( 'daily' );

		$this->assertSame( NotificationQueue::STATUS_PENDING, $row->status );
		$this->assertNull( $row->sent_at );
		$this->assertSame( 1, $row->attempts );
		$this->assertSame( 'Channel reported a failed send.', $row->last_error );
		$this->assertSame( 'Jane Doe jane@example.test', $row->rendered_text );

		// The next run retries and, once the channel recovers, delivers.
		$this->channel->result = true;
		$this->hooks->flush_due( 'daily' );

		$this->assertSame( NotificationQueue::STATUS_SENT, $row->status );
		$this->assertSame( 2, $row->attempts );
		$this->assertCount( 2, $this->channel->sent );
	}

	/**
	 * A thrown exception takes the same retry path and its message, which may
	 * carry the recipient or body, is not stored.
	 */
	public function test_exception_is_a_retryable_failure_with_a_sanitized_error() {
		$row                  = $this->queue->add();
		$this->channel->throw = new \RuntimeException( 'SMTP rejected owner@example.test' );

		$this->hooks->flush_due( 'daily' );

		$this->assertSame( NotificationQueue::STATUS_PENDING, $row->status );
		$this->assertSame( 'Send raised RuntimeException.', $row->last_error );
		$this->assertStringNotContainsString( 'example.test', $row->last_error );
	}

	/**
	 * An unknown channel is a retryable failure, not a discard.
	 */
	public function test_unknown_channel_keeps_rows() {
		$row         = $this->queue->add();
		$this->hooks = new DigestHooks(
			$this->queue,
			function () {
				return null;
			}
		);

		$this->hooks->flush_due( 'daily' );

		$this->assertSame( NotificationQueue::STATUS_PENDING, $row->status );
		$this->assertSame( 'Unknown notification channel.', $row->last_error );
	}

	/**
	 * A claim held for longer than the stuck threshold becomes eligible again.
	 */
	public function test_stale_claim_is_reclaimed() {
		$stale = gmdate( 'Y-m-d H:i:s', time() - ( DigestHooks::STUCK_MINUTES + 1 ) * MINUTE_IN_SECONDS );
		$row   = $this->queue->add(
			array(
				'status'      => NotificationQueue::STATUS_SENDING,
				'claim_token' => 'dead-run',
				'claimed_at'  => $stale,
				'attempts'    => 1,
			)
		);

		$this->hooks->flush_due( 'daily' );

		$this->assertCount( 1, $this->channel->sent );
		$this->assertSame( NotificationQueue::STATUS_SENT, $row->status );
		$this->assertSame( 2, $row->attempts );
	}

	/**
	 * A recent claim belongs to a run still in progress and is left alone.
	 */
	public function test_recent_claim_is_not_taken() {
		$row = $this->queue->add(
			array(
				'status'      => NotificationQueue::STATUS_SENDING,
				'claim_token' => 'live-run',
				'claimed_at'  => gmdate( 'Y-m-d H:i:s' ),
			)
		);

		$this->hooks->flush_due( 'daily' );

		$this->assertSame( array(), $this->channel->sent );
		$this->assertSame( 'live-run', $row->claim_token );
	}

	/**
	 * A run that starts while another is mid-send finds the group claimed and
	 * does not send a second copy.
	 */
	public function test_overlapping_run_does_not_send_a_second_digest() {
		$row = $this->queue->add();

		$this->channel->on_send = function () {
			$this->hooks->flush_due( 'daily' );
		};

		$this->hooks->flush_due( 'daily' );

		$this->assertCount( 1, $this->channel->sent );
		$this->assertSame( NotificationQueue::STATUS_SENT, $row->status );
		$this->assertSame( 1, $row->attempts );
	}

	/**
	 * The reporting window is the previous calendar day in the site timezone,
	 * switching at site-local midnight (23:00 UTC in a Madrid winter).
	 */
	public function test_reporting_window_switches_at_site_local_midnight() {
		$GLOBALS['_fair_test_timezone'] = 'Europe/Madrid';

		list( $start, $end ) = DigestHooks::reporting_window( strtotime( '2026-12-01 22:59:59 UTC' ) );
		$this->assertSame( '2026-11-29 23:00:00', gmdate( 'Y-m-d H:i:s', $start->getTimestamp() ) );
		$this->assertSame( '2026-11-30 23:00:00', gmdate( 'Y-m-d H:i:s', $end->getTimestamp() ) );

		list( $start, $end ) = DigestHooks::reporting_window( strtotime( '2026-12-01 23:00:00 UTC' ) );
		$this->assertSame( '2026-11-30 23:00:00', gmdate( 'Y-m-d H:i:s', $start->getTimestamp() ) );
		$this->assertSame( '2026-12-01 23:00:00', gmdate( 'Y-m-d H:i:s', $end->getTimestamp() ) );
	}

	/**
	 * Daylight saving days keep their real length: 23 hours in spring,
	 * 25 in autumn.
	 */
	public function test_reporting_window_across_daylight_saving_changes() {
		$GLOBALS['_fair_test_timezone'] = 'Europe/Madrid';

		list( $start, $end ) = DigestHooks::reporting_window( strtotime( '2026-03-30 06:00:00 UTC' ) );
		$this->assertSame( '2026-03-28 23:00:00', gmdate( 'Y-m-d H:i:s', $start->getTimestamp() ) );
		$this->assertSame( 23 * HOUR_IN_SECONDS, $end->getTimestamp() - $start->getTimestamp() );

		list( $start, $end ) = DigestHooks::reporting_window( strtotime( '2026-10-26 06:00:00 UTC' ) );
		$this->assertSame( '2026-10-24 22:00:00', gmdate( 'Y-m-d H:i:s', $start->getTimestamp() ) );
		$this->assertSame( 25 * HOUR_IN_SECONDS, $end->getTimestamp() - $start->getTimestamp() );
	}

	/**
	 * Daily email digests are split by recorded date; Telegram and other
	 * frequencies keep the plain summary.
	 */
	public function test_only_daily_email_uses_dated_sections() {
		$this->madrid_at( '2026-12-02 07:00:00' );
		$this->queue->add( array( 'created_at' => '2026-12-01 10:00:00' ) );
		$this->queue->add(
			array(
				'channel'    => 'telegram',
				'created_at' => '2026-12-01 10:00:00',
			)
		);
		$this->queue->add(
			array(
				'frequency'  => 'hourly',
				'created_at' => '2026-12-01 10:00:00',
			)
		);

		$this->hooks->flush_due( 'daily' );
		$this->hooks->flush_due( 'hourly' );

		$this->assertCount( 3, $this->channel->sent );
		$texts = array_column( $this->channel->sent, 1 );
		$this->assertStringStartsWith( '<b>Payments recorded on December 1, 2026</b>' . "\n" . '1 payment, totalling 10.00 EUR.', $texts[0] );
		$this->assertStringStartsWith( '1 sale · 10.00 EUR', $texts[1] );
		$this->assertStringStartsWith( '1 sale · 10.00 EUR', $texts[2] );
	}

	/**
	 * A failed send keeps the rows; a retry after midnight uses the new day,
	 * shows the aged-out rows as late deliveries, includes each row once, and
	 * the next run sends nothing more.
	 */
	public function test_retry_across_midnight_reports_against_the_new_day() {
		$this->madrid_at( '2026-12-02 07:00:00' );
		$rows = array(
			$this->queue->add(
				array(
					'rendered_text' => 'Sale A',
					'amount'        => '20.00',
					'created_at'    => '2026-12-01 09:00:00',
				)
			),
			$this->queue->add(
				array(
					'rendered_text' => 'Sale B',
					'amount'        => '20.00',
					'created_at'    => '2026-12-01 17:00:00',
				)
			),
		);

		$this->channel->result = false;
		$this->hooks->flush_due( 'daily' );

		$this->assertStringStartsWith( '<b>Payments recorded on December 1, 2026</b>' . "\n" . '2 payments, totalling 40.00 EUR.', $this->channel->sent[0][1] );
		foreach ( $rows as $row ) {
			$this->assertSame( NotificationQueue::STATUS_PENDING, $row->status );
		}

		// The retry runs a day later, after midnight.
		$this->madrid_at( '2026-12-03 07:00:00' );
		$this->channel->result = true;
		$this->hooks->flush_due( 'daily' );

		$text = $this->channel->sent[1][1];
		$this->assertStringStartsWith( '<b>Payments recorded on December 2, 2026</b>' . "\n" . '0 payments.', $text );
		$this->assertStringContainsString( '<b>Late deliveries</b>' . "\n" . '2 payments, totalling 40.00 EUR.', $text );
		$this->assertStringContainsString( 'Recorded on December 1, 2026' . "\n" . 'Sale A', $text );
		$this->assertSame( 1, substr_count( $text, 'Sale A' ) );
		$this->assertSame( 1, substr_count( $text, 'Sale B' ) );
		foreach ( $rows as $row ) {
			$this->assertSame( NotificationQueue::STATUS_SENT, $row->status );
			$this->assertSame( 2, $row->attempts );
		}

		$this->hooks->flush_due( 'daily' );
		$this->assertCount( 2, $this->channel->sent );
	}
}
