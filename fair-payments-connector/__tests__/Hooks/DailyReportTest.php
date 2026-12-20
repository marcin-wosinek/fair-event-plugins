<?php
/**
 * Daily payment report tests
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Tests\Hooks;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use FairPaymentsConnector\Hooks\DigestHooks;
use FairPaymentsConnector\Services\NotificationChannel;
use FairPaymentsConnector\Services\NotificationQueue;

require_once __DIR__ . '/fixtures-fake-channel.php';
require_once __DIR__ . '/fixtures-sqlite-wpdb.php';

/**
 * The daily report on a Madrid site: when it is due, what it covers, and what
 * happens after missed runs, failures, crashes and overlaps.
 */
class DailyReportTest extends TestCase {

	/**
	 * Database.
	 *
	 * @var SqliteWPDB
	 */
	private $wpdb;

	/**
	 * The $wpdb installed before this test.
	 *
	 * @var object|null
	 */
	private $previous_wpdb;

	/**
	 * Channel used for every channel name.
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
	 * Current time, as a Unix timestamp.
	 *
	 * @var int
	 */
	private $now = 0;

	/**
	 * Previous error log target.
	 *
	 * @var string|false
	 */
	private $error_log;

	/**
	 * Build the hooks over the in-memory database.
	 */
	protected function setUp(): void {
		$this->previous_wpdb = $GLOBALS['wpdb'] ?? null;
		$this->wpdb          = new SqliteWPDB();
		$GLOBALS['wpdb']     = $this->wpdb; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- unit test installs a $wpdb double.

		$GLOBALS['_fair_test_timezone']               = 'Europe/Madrid';
		$GLOBALS['_fair_test_options']['date_format'] = 'F j, Y';

		$this->error_log = ini_set( 'error_log', '/dev/null' ); // phpcs:ignore WordPress.PHP.IniSet.Risky -- keeps expected hold messages out of the test output.
		$this->channel   = new FakeChannel();
		$this->hooks     = new DigestHooks(
			null,
			function () {
				return $this->channel;
			},
			function () {
				return $this->now;
			}
		);
	}

	/**
	 * Restore globals.
	 */
	protected function tearDown(): void {
		$GLOBALS['wpdb'] = $this->previous_wpdb; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- restores the suite's $wpdb double.
		ini_set( 'error_log', (string) $this->error_log ); // phpcs:ignore WordPress.PHP.IniSet.Risky -- restores the setting changed in setUp().
		unset( $GLOBALS['_fair_test_timezone'], $GLOBALS['_fair_test_options']['date_format'] );
	}

	/**
	 * Convert a Madrid wall-clock time to a timestamp.
	 *
	 * @param string $local Local datetime.
	 * @return int
	 */
	private static function madrid( string $local ): int {
		return ( new \DateTimeImmutable( $local, new \DateTimeZone( 'Europe/Madrid' ) ) )->getTimestamp();
	}

	/**
	 * Queue a payment recorded at a Madrid wall-clock time.
	 *
	 * @param string $local     Local datetime.
	 * @param string $amount    Amount.
	 * @param array  $overrides Column overrides.
	 * @return void
	 */
	private function pay( string $local, string $amount = '10.00', array $overrides = array() ) {
		$this->wpdb->insert(
			'wp_fair_payment_notification_queue',
			array_merge(
				array(
					'route_id'      => 'route-a',
					'frequency'     => 'daily',
					'channel'       => 'email',
					'destination'   => 'owner@example.test',
					'rendered_text' => 'Sale ' . $local,
					'amount'        => $amount,
					'currency'      => 'EUR',
					'created_at'    => gmdate( 'Y-m-d H:i:s', self::madrid( $local ) ),
				),
				$overrides
			)
		);
	}

	/**
	 * Run the five-minute check at a Madrid wall-clock time.
	 *
	 * @param string $local Local datetime.
	 * @return int Messages sent so far.
	 */
	private function check_at( string $local ): int {
		$this->now = self::madrid( $local );
		$this->hooks->flush_daily();
		return count( $this->channel->sent );
	}

	/**
	 * Values of one column, in row order.
	 *
	 * @param string $column Column.
	 * @param string $table  Table suffix.
	 * @return array
	 */
	private function column( string $column, string $table = 'queue' ): array {
		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- prepared by the double.
		return array_column( $this->wpdb->get_results( $this->wpdb->prepare( 'SELECT * FROM %i ORDER BY id', 'wp_fair_payment_notification_' . $table ), ARRAY_A ), $column );
	}

	/**
	 * Queue one payment on each of many past days, too many for one message.
	 *
	 * @return void
	 */
	private function queue_split_report() {
		$this->channel->limit = 160;
		foreach ( array( '10', '11', '12', '13' ) as $day ) {
			$this->pay( "2026-12-{$day} 12:00" );
		}
	}

	/**
	 * Yesterday's payments go out at 08:00 site time, not before, and only once.
	 */
	public function test_previous_day_is_sent_from_eight_local_time() {
		$this->pay( '2026-12-14 12:00', '45.00' );

		$this->assertSame( 0, $this->check_at( '2026-12-14 12:05' ) );
		$this->assertSame( 0, $this->check_at( '2026-12-15 07:59:59' ) );
		$this->assertSame( 1, $this->check_at( '2026-12-15 08:00' ) );
		$this->assertSame( 1, $this->check_at( '2026-12-15 08:05' ) );

		list( $to, $text, $catch_up ) = $this->channel->sent[0];
		$this->assertSame( 'owner@example.test', $to );
		$this->assertSame( '', $catch_up );
		$this->assertStringStartsWith( "<b>Payments recorded on December 14, 2026</b>\n1 payment, totalling 45.00 EUR.", $text );
		$this->assertSame( array( 'sent' ), $this->column( 'status' ) );
	}

	/**
	 * Days without payments stay quiet, and today's payments wait.
	 */
	public function test_quiet_days_send_nothing_and_today_stays_queued() {
		$this->assertSame( 0, $this->check_at( '2026-12-15 08:00' ) );

		$this->pay( '2026-12-15 00:00' );
		$this->assertSame( 0, $this->check_at( '2026-12-15 08:05' ) );
		$this->assertSame( 0, $this->check_at( '2026-12-15 23:55' ) );
		$this->assertSame( array( 'pending' ), $this->column( 'status' ) );
		$this->assertSame( 1, $this->check_at( '2026-12-16 08:00' ) );
	}

	/**
	 * Days around both daylight saving changes: local date, and 08:00 in UTC.
	 *
	 * @return array<string, array{string, string}>
	 */
	public static function daylight_saving_days(): array {
		return array(
			'day before spring change' => array( '2026-03-28', '07:00' ),
			'spring change'            => array( '2026-03-29', '06:00' ),
			'day after spring change'  => array( '2026-03-30', '06:00' ),
			'day before autumn change' => array( '2026-10-24', '06:00' ),
			'autumn change'            => array( '2026-10-25', '07:00' ),
			'day after autumn change'  => array( '2026-10-26', '07:00' ),
		);
	}

	/**
	 * Delivery stays at 08:00 on the wall clock across daylight saving changes.
	 *
	 * @param string $date Local delivery date.
	 * @param string $utc  08:00 local time in UTC.
	 */
	#[DataProvider( 'daylight_saving_days' )]
	public function test_delivery_stays_at_eight_across_daylight_saving( string $date, string $utc ) {
		$eight     = strtotime( "{$date} {$utc}:00 UTC" );
		$yesterday = gmdate( 'Y-m-d', strtotime( $date . ' 12:00 UTC' ) - DAY_IN_SECONDS );
		$this->pay( $yesterday . ' 00:00' );
		$this->pay( $yesterday . ' 23:59:59' );
		$this->pay( $date . ' 00:00' );

		$this->now = $eight - 1;
		$this->hooks->flush_daily();
		$this->assertCount( 0, $this->channel->sent );

		$this->now = $eight;
		$this->hooks->flush_daily();
		$this->assertCount( 1, $this->channel->sent );
		$this->assertStringContainsString( '2 payments, totalling 20.00 EUR.', $this->channel->sent[0][1] );
		$this->assertSame( array( 'sent', 'sent', 'pending' ), $this->column( 'status' ) );
	}

	/**
	 * The reported incident: the December 15 run is missed and delivery resumes
	 * on December 16.
	 */
	public function test_missed_run_is_a_dated_catch_up() {
		$this->pay( '2026-12-14 12:00', '45.00' );

		$this->check_at( '2026-12-16 08:00' );

		list( , $text, $catch_up ) = $this->channel->sent[0];
		$this->assertSame( 'December 14, 2026', $catch_up );
		$this->assertStringStartsWith( '<b>Catch-up report for December 14, 2026</b>', $text );
		$this->assertStringContainsString( "<b>Recorded on December 14, 2026</b>\n1 payment, totalling 45.00 EUR.", $text );
		$this->assertStringNotContainsString( 'December 15', $text );
	}

	/**
	 * Two missed runs give one report: a catch-up section with a total per date,
	 * then the regular report. Days without payments are left out.
	 */
	public function test_several_missed_runs_are_combined_into_one_report() {
		$this->pay( '2026-12-12 12:00', '5.00' );
		$this->pay( '2026-12-14 12:00', '45.00' );
		$this->pay( '2026-12-15 10:00', '30.00' );
		$this->pay( '2026-12-15 18:00', '40.00' );
		$this->pay( '2026-12-16 12:00', '30.00' );
		$this->pay( '2026-12-17 07:00', '99.00' );

		$this->assertSame( 1, $this->check_at( '2026-12-17 08:03' ) );

		list( , $text, $catch_up ) = $this->channel->sent[0];
		$this->assertSame( 'December 12, 2026 – December 15, 2026', $catch_up );
		$expected = array(
			'<b>Catch-up report for December 12, 2026 – December 15, 2026</b>',
			"<b>Recorded on December 12, 2026</b>\n1 payment, totalling 5.00 EUR.",
			"<b>Recorded on December 14, 2026</b>\n1 payment, totalling 45.00 EUR.",
			"<b>Recorded on December 15, 2026</b>\n2 payments, totalling 70.00 EUR.",
			"<b>Regular daily report: payments recorded on December 16, 2026</b>\n1 payment, totalling 30.00 EUR.",
		);
		$position = -1;
		foreach ( $expected as $fragment ) {
			$found = strpos( $text, $fragment );
			$this->assertNotFalse( $found, $fragment );
			$this->assertGreaterThan( $position, $found, $fragment );
			$position = $found;
		}
		$this->assertStringNotContainsString( 'December 13', $text );
		$this->assertStringNotContainsString( '99.00', $text );
		$this->assertSame( array( 'sent', 'sent', 'sent', 'sent', 'sent', 'pending' ), $this->column( 'status' ) );
	}

	/**
	 * Recovery before 08:00 sends only overdue days; yesterday still goes out at 08:00.
	 */
	public function test_recovery_before_eight_preserves_the_regular_report() {
		$this->pay( '2026-12-14 12:00', '45.00' );
		$this->pay( '2026-12-15 12:00', '70.00' );

		$this->assertSame( 1, $this->check_at( '2026-12-16 06:30' ) );
		$this->assertStringContainsString( '45.00 EUR', $this->channel->sent[0][1] );
		$this->assertStringNotContainsString( '70.00 EUR', $this->channel->sent[0][1] );

		$this->assertSame( 1, $this->check_at( '2026-12-16 07:55' ) );
		$this->assertSame( 2, $this->check_at( '2026-12-16 08:00' ) );
		$this->assertSame( '', $this->channel->sent[1][2] );
		$this->assertStringStartsWith( "<b>Payments recorded on December 15, 2026</b>\n1 payment, totalling 70.00 EUR.", $this->channel->sent[1][1] );
	}

	/**
	 * Each route, channel and captured destination gets its own report, and
	 * other frequencies are left alone.
	 */
	public function test_reports_are_per_route_and_captured_destination() {
		$this->pay( '2026-12-14 12:00' );
		$this->pay( '2026-12-14 12:00', '10.00', array( 'destination' => 'before-edit@example.test' ) );
		$this->pay( '2026-12-14 12:00', '10.00', array( 'route_id' => 'route-b' ) );
		$this->pay( '2026-12-14 12:00', '10.00', array( 'frequency' => 'weekly' ) );

		$this->assertSame( 3, $this->check_at( '2026-12-15 08:00' ) );
		$this->assertSame( array( 'sent', 'sent', 'sent', 'pending' ), $this->column( 'status' ) );
	}

	/**
	 * A confirmed failure is retried at the next check, sending each payment once,
	 * and becomes a catch-up when it recovers a day later.
	 */
	public function test_confirmed_failure_is_retried() {
		$this->pay( '2026-12-14 12:00' );
		$this->channel->outcomes = array( NotificationChannel::FAILED, NotificationChannel::FAILED );

		$this->check_at( '2026-12-15 08:00' );
		$this->assertSame( array( 'pending' ), $this->column( 'status' ) );
		$this->assertSame( array( 'Channel reported a failed send.' ), $this->column( 'last_error' ) );
		$this->check_at( '2026-12-15 08:05' );

		$this->assertSame( 3, $this->check_at( '2026-12-16 08:00' ) );
		$this->assertSame( 'December 14, 2026', $this->channel->sent[2][2] );
		$this->assertSame( 1, substr_count( $this->channel->sent[2][1], 'Sale 2026-12-14' ) );
		$this->assertSame( array( 'sent' ), $this->column( 'status' ) );
		$this->assertSame( 3, $this->check_at( '2026-12-16 08:05' ) );
	}

	/**
	 * A send with an unknown outcome is held, later payments still go out, and
	 * an operator can send it again or close it.
	 */
	public function test_uncertain_send_is_held_for_an_operator() {
		$queue = new NotificationQueue();
		$this->pay( '2026-12-13 12:00' );
		$this->channel->outcomes = array( NotificationChannel::UNCERTAIN );

		$this->check_at( '2026-12-14 08:00' );
		$this->pay( '2026-12-14 12:00' );
		$this->assertSame( 2, $this->check_at( '2026-12-15 08:00' ) );
		$this->assertStringNotContainsString( 'December 13', $this->channel->sent[1][1] );
		$this->assertSame( array( 'held', 'sent' ), $this->column( 'status' ) );

		$held = $queue->held_reports();
		$this->assertCount( 1, $held );
		$this->assertFalse( $queue->retry_held( '' ) );
		$this->assertFalse( $queue->retry_held( 'unknown' ) );
		$this->assertTrue( $queue->retry_held( $held[0]['report'] ) );

		$this->channel->throw = new \RuntimeException( 'Lost owner@example.test' );
		$this->check_at( '2026-12-15 08:05' );
		$this->assertSame( 'held', $this->column( 'status' )[0] );
		$this->assertSame( 'Send raised RuntimeException; delivery is unknown.', $this->column( 'last_error' )[0] );

		$this->channel->throw = null;
		$this->assertTrue( $queue->confirm_held( $queue->held_reports()[0]['report'], '2026-12-15 08:00:00' ) );
		$this->assertSame( 2, $this->check_at( '2026-12-15 08:10' ) );
		$this->assertSame( array( 'sent', 'sent' ), $this->column( 'status' ) );
		$this->assertSame( array(), $queue->held_reports() );
	}

	/**
	 * A run that died before calling the provider is retried; one that died
	 * during the call is held. Recent claims are left to their run.
	 */
	public function test_interrupted_runs() {
		$claim = static function ( string $status, string $at ) {
			return array(
				'status'      => $status,
				'claim_token' => $status . $at,
				'claimed_at'  => gmdate( 'Y-m-d H:i:s', self::madrid( '2026-12-15 ' . $at ) ),
			);
		};
		$this->pay( '2026-12-14 09:00', '1.00', $claim( 'claimed', '08:00' ) );
		$this->pay( '2026-12-14 10:00', '2.00', $claim( 'sending', '08:00' ) );
		$this->pay( '2026-12-14 11:00', '4.00', $claim( 'sending', '08:30' ) );

		$this->assertSame( 1, $this->check_at( '2026-12-15 08:35' ) );
		$this->assertStringContainsString( '1 payment, totalling 1.00 EUR.', $this->channel->sent[0][1] );
		$this->assertSame( array( 'sent', 'held', 'sending' ), $this->column( 'status' ) );
	}

	/**
	 * A check that starts while another is sending sends nothing.
	 */
	public function test_overlapping_checks_send_once() {
		$this->pay( '2026-12-14 12:00' );
		$this->channel->on_send = function () {
			$this->hooks->flush_daily();
		};

		$this->assertSame( 1, $this->check_at( '2026-12-15 08:00' ) );
		$this->assertSame( array( 1 ), array_map( 'intval', $this->column( 'attempts' ) ) );
	}

	/**
	 * Every message of a split report has its own outcome: accepted ones are
	 * never repeated, failed ones are retried alone, uncertain ones are held.
	 */
	public function test_split_report_tracks_each_message() {
		$this->queue_split_report();
		$this->channel->outcomes = array( NotificationChannel::ACCEPTED, NotificationChannel::FAILED, NotificationChannel::UNCERTAIN );

		$total = $this->check_at( '2026-12-15 08:00' );
		$this->assertGreaterThan( 2, $total );
		$this->assertSame( array( 'sent', 'pending', 'held' ), array_slice( $this->column( 'status', 'parts' ), 0, 3 ) );
		$this->assertSame( array_fill( 0, 4, 'split' ), $this->column( 'status' ) );
		$this->assertStringContainsString( "(1 of {$total})", $this->channel->sent[0][1] );

		// Only the failed message goes out again, unchanged.
		$this->assertSame( $total + 1, $this->check_at( '2026-12-15 08:05' ) );
		$this->assertSame( $this->channel->sent[1][1], $this->channel->sent[ $total ][1] );
		$this->assertSame( $total + 1, $this->check_at( '2026-12-16 08:00' ) );

		// The held one waits for the operator, then completes the report.
		$queue = new NotificationQueue();
		$held  = $queue->held_reports();
		$this->assertCount( 1, $held );
		$this->assertSame( 3, (int) $held[0]['message'] );
		$this->assertTrue( $queue->retry_held( $held[0]['report'] ) );
		$this->assertSame( $total + 2, $this->check_at( '2026-12-16 08:05' ) );
		$this->assertSame( $this->channel->sent[2][1], $this->channel->sent[ $total + 1 ][1] );
		$this->assertSame( array_fill( 0, 4, 'sent' ), $this->column( 'status' ) );
		$this->assertSame( $total + 2, $this->check_at( '2026-12-16 08:10' ) );
	}

	/**
	 * Overlapping checks never send the same message of a split report twice.
	 */
	public function test_overlapping_checks_send_each_part_once() {
		$this->queue_split_report();
		$this->channel->on_send = function () {
			$this->hooks->flush_daily();
		};

		$total = $this->check_at( '2026-12-15 08:00' );
		$this->assertCount( $total, array_unique( array_column( $this->channel->sent, 1 ) ) );
		$this->assertSame( array_fill( 0, 4, 'sent' ), $this->column( 'status' ) );
	}

	/**
	 * Messages stored by a run that died before its rows were marked split are
	 * ignored: the report is rebuilt instead.
	 */
	public function test_messages_of_an_abandoned_claim_are_not_sent() {
		$this->pay(
			'2026-12-14 12:00',
			'10.00',
			array(
				'status'      => 'claimed',
				'claim_token' => 'dead-run',
				'claimed_at'  => '2026-12-15 07:00:00',
			)
		);
		$this->wpdb->insert(
			'wp_fair_payment_notification_parts',
			array(
				'report'      => 'dead-run',
				'channel'     => 'telegram',
				'destination' => '1',
				'position'    => 1,
				'body'        => 'Orphan',
			)
		);

		$this->assertSame( 1, $this->check_at( '2026-12-15 09:00' ) );
		$this->assertStringNotContainsString( 'Orphan', $this->channel->sent[0][1] );
	}
}
