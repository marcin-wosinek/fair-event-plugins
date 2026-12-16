<?php
/**
 * WeeklySendSchedule tests
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Notifications;

use FairEvents\Notifications\BulkEmailDispatcher;
use FairEvents\Notifications\BulkEmailSettings;
use FairEvents\Notifications\ConfigurationMigration;
use FairEvents\Notifications\Configurations;
use FairEvents\Notifications\IndividualEmailDispatcher;
use FairEvents\Notifications\IndividualEmailSettings;
use FairEvents\Notifications\InstagramDispatcher;
use FairEvents\Notifications\InstagramSettings;
use FairEvents\Notifications\Notifications;
use FairEvents\Notifications\ScheduledSends;
use FairEvents\Notifications\TelegramDispatcher;
use FairEvents\Notifications\TelegramSettings;
use FairEvents\Notifications\WeeklySendSchedule;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * The cron lifecycle the weekly emails, Telegram and Instagram share: one
 * queued send per configuration, rescheduled on settings changes, kept while
 * overdue, removed when disabled or deleted, and retried after a failed
 * enqueue. Emails queue the ISO week they go out in; Telegram and Instagram
 * the first day of the week they cover.
 */
class WeeklySendScheduleTest extends TestCase {

	/**
	 * Start from an empty site whose types were all migrated.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$migrated = array();
		foreach ( Configurations::TYPES as $type ) {
			$migrated[ $type ] = array( 'version' => ConfigurationMigration::VERSION );
		}
		$GLOBALS['_fair_test_options']   = array( ConfigurationMigration::OPTION => $migrated );
		$GLOBALS['_fair_test_cron']      = array();
		$GLOBALS['_fair_test_cron_fail'] = array();
		$GLOBALS['_fair_test_timezone']  = 'UTC';
		unset( $GLOBALS['_fair_test_cron_on_schedule'] );
	}

	/**
	 * Clean up.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['_fair_test_timezone'], $GLOBALS['_fair_test_cron_on_schedule'] );
		$GLOBALS['_fair_test_cron_fail'] = array();
	}

	/**
	 * Both weekly email dispatchers with their settings class.
	 *
	 * @return array[]
	 */
	public static function dispatchers() {
		return array(
			'bulk email'       => array( BulkEmailDispatcher::class, BulkEmailSettings::class, Configurations::BULK_EMAIL ),
			'individual email' => array( IndividualEmailDispatcher::class, IndividualEmailSettings::class, Configurations::INDIVIDUAL_EMAIL ),
		);
	}

	/**
	 * Sanitized settings of a type.
	 *
	 * @param string $settings_class Settings class.
	 * @param array  $overrides      Field overrides.
	 * @return array
	 */
	private static function settings( $settings_class, array $overrides = array() ) {
		return $settings_class::sanitize(
			array_merge(
				$settings_class::defaults(),
				array(
					'enabled'     => true,
					'source_slug' => 'members',
					'recipient'   => 'team@example.com',
					'day_of_week' => 1,
					'time_of_day' => '08:00',
				),
				$overrides
			)
		);
	}

	/**
	 * The schedule a dispatcher uses.
	 *
	 * @param string $dispatcher Dispatcher class.
	 * @param string $type       Notification type.
	 * @return WeeklySendSchedule
	 */
	private static function schedule( $dispatcher, $type ) {
		return new WeeklySendSchedule( $dispatcher::HOOK, $type );
	}

	/**
	 * Queued sends of a hook, as `array( timestamp, args )`.
	 *
	 * @param string $hook Cron hook.
	 * @return array[]
	 */
	private static function queued( $hook ) {
		return ScheduledSends::events( $hook );
	}

	/**
	 * A moment in UTC.
	 *
	 * @param string $time Time.
	 * @param string $zone Timezone.
	 * @return \DateTimeImmutable
	 */
	private static function moment( $time, $zone = 'UTC' ) {
		return new \DateTimeImmutable( $time, new \DateTimeZone( $zone ) );
	}

	/**
	 * Changing the schedule replaces the queued send with one from the new
	 * settings, stored in the same option format and with the same arguments.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_reschedule_replaces_the_queued_send( $dispatcher, $settings_class, $type ) {
		$dispatcher::reschedule( 'first', self::settings( $settings_class ) );
		$before = $dispatcher::next_run( 'first' );

		$dispatcher::reschedule( 'first', self::settings( $settings_class, array( 'time_of_day' => '21:30' ) ) );

		$queued = self::queued( $dispatcher::HOOK );
		$next   = $dispatcher::next_run( 'first' );
		$this->assertCount( 1, $queued );
		$this->assertSame( array( $next['send_week'], 'first' ), $queued[0][1] );
		$this->assertSame( $next['timestamp'], $queued[0][0] );
		$this->assertNotSame( $before['timestamp'], $next['timestamp'] );
		$this->assertSame( '21:30', self::moment( '@' . $next['timestamp'] )->format( 'H:i' ) );
		$this->assertSame( $next, get_option( Configurations::option( 'first', 'next_run' ) ) );
	}

	/**
	 * A send that is already due is kept on an enabled settings change: it
	 * queues the following send from the new settings when it runs.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_overdue_send_is_kept_on_an_enabled_change( $dispatcher, $settings_class, $type ) {
		$due = time() - 60;
		$GLOBALS['_fair_test_cron'][ $dispatcher::HOOK ][] = array( $due, array( '2026-W47', 'first' ) );
		update_option(
			Configurations::option( 'first', 'next_run' ),
			array(
				'timestamp' => $due,
				'send_week' => '2026-W47',
			)
		);

		$dispatcher::reschedule( 'first', self::settings( $settings_class, array( 'day_of_week' => 4 ) ) );

		$this->assertSame( array( array( $due, array( '2026-W47', 'first' ) ) ), self::queued( $dispatcher::HOOK ) );
		$this->assertSame(
			array(
				'timestamp' => $due,
				'send_week' => '2026-W47',
			),
			$dispatcher::next_run( 'first' )
		);
	}

	/**
	 * Disabling removes the queued send, also an overdue one, and only that
	 * configuration's.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_disabling_removes_only_its_queued_send( $dispatcher, $settings_class, $type ) {
		$dispatcher::reschedule( 'second', self::settings( $settings_class ) );
		$second = $dispatcher::next_run( 'second' );
		$GLOBALS['_fair_test_cron'][ $dispatcher::HOOK ][] = array( time() - 60, array( '2026-W47', 'first' ) );
		update_option(
			Configurations::option( 'first', 'next_run' ),
			array(
				'timestamp' => time() - 60,
				'send_week' => '2026-W47',
			)
		);

		$dispatcher::reschedule( 'first', self::settings( $settings_class, array( 'enabled' => false ) ) );

		$this->assertNull( $dispatcher::next_run( 'first' ) );
		$this->assertFalse( get_option( Configurations::option( 'first', 'next_run' ) ) );
		$this->assertSame( $second, $dispatcher::next_run( 'second' ) );
		$this->assertSame( array( array( $second['send_week'], 'second' ) ), array_column( self::queued( $dispatcher::HOOK ), 1 ) );
	}

	/**
	 * A failed enqueue records no next send; the next initialization queues it once.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_failed_enqueue_is_retried_on_initialization( $dispatcher, $settings_class, $type ) {
		ini_set( 'error_log', '/dev/null' ); // phpcs:ignore WordPress.PHP.IniSet.Risky -- keeps the expected failure log out of the test output.
		$record   = Configurations::create( $type, '', self::settings( $settings_class ) );
		$schedule = self::schedule( $dispatcher, $type );
		$GLOBALS['_fair_test_cron_fail'][ $dispatcher::HOOK ] = true;

		$schedule->ensure( $record['id'], self::settings( $settings_class ) );

		$this->assertSame( array(), self::queued( $dispatcher::HOOK ) );
		$this->assertArrayNotHasKey( Configurations::option( $record['id'], 'next_run' ), $GLOBALS['_fair_test_options'] );

		$GLOBALS['_fair_test_cron_fail'] = array();
		$schedule->ensure( $record['id'], self::settings( $settings_class ) );
		$schedule->ensure( $record['id'], self::settings( $settings_class ) );

		$this->assertCount( 1, self::queued( $dispatcher::HOOK ) );
		$this->assertNotNull( $dispatcher::next_run( $record['id'] ) );
	}

	/**
	 * A send whose following send cannot be queued still runs, and leaves no
	 * next send recorded for initialization to retry.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_failed_enqueue_of_the_following_send_does_not_stop_the_send( $dispatcher, $settings_class, $type ) {
		ini_set( 'error_log', '/dev/null' ); // phpcs:ignore WordPress.PHP.IniSet.Risky -- keeps the expected failure log out of the test output.
		$record = Configurations::create( $type, '', self::settings( $settings_class ) );
		$GLOBALS['_fair_test_cron_fail'][ $dispatcher::HOOK ] = true;

		$this->assertTrue( self::schedule( $dispatcher, $type )->advance( $record['id'], self::settings( $settings_class ), self::moment( '2026-10-05 08:00' ) ) );
		$this->assertSame( array(), self::queued( $dispatcher::HOOK ) );
		$this->assertNull( $dispatcher::next_run( $record['id'] ) );
	}

	/**
	 * Starting a send queues the following week's send; a disabled
	 * configuration queues none.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_starting_a_send_queues_the_following_one( $dispatcher, $settings_class, $type ) {
		$record   = Configurations::create( $type, '', self::settings( $settings_class ) );
		$schedule = self::schedule( $dispatcher, $type );

		$this->assertTrue( $schedule->advance( $record['id'], self::settings( $settings_class ), self::moment( '2026-10-05 08:00' ) ) );
		$this->assertSame( array( array( '2026-W42', $record['id'] ) ), array_column( self::queued( $dispatcher::HOOK ), 1 ) );
		$this->assertSame( '2026-10-12 08:00', self::moment( '@' . $dispatcher::next_run( $record['id'] )['timestamp'] )->format( 'Y-m-d H:i' ) );

		$GLOBALS['_fair_test_cron'] = array();
		$this->assertTrue( $schedule->advance( $record['id'], self::settings( $settings_class, array( 'enabled' => false ) ), self::moment( '2026-10-05 08:00' ) ) );
		$this->assertSame( array(), self::queued( $dispatcher::HOOK ) );
	}

	/**
	 * A configuration deleted while its send starts or its next send is
	 * queued on load leaves nothing queued, and its send does not start.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_deletion_during_scheduling_leaves_nothing_queued( $dispatcher, $settings_class, $type ) {
		$record                                 = Configurations::create( $type, '', self::settings( $settings_class ) );
		$schedule                               = self::schedule( $dispatcher, $type );
		$GLOBALS['_fair_test_cron_on_schedule'] = static function () use ( $record, $dispatcher, $type ) {
			Configurations::delete( $record['id'] );
			ScheduledSends::clear_deleted( $dispatcher::HOOK, $record['id'], $type );
		};

		$this->assertFalse( $schedule->advance( $record['id'], self::settings( $settings_class ), self::moment( '2026-10-05 08:00' ) ) );
		$this->assertSame( array(), self::queued( $dispatcher::HOOK ) );
		$this->assertFalse( get_option( Configurations::option( $record['id'], 'next_run' ) ) );

		$other                                  = Configurations::create( $type, '', self::settings( $settings_class ) );
		$GLOBALS['_fair_test_cron_on_schedule'] = static function () use ( $other, $dispatcher, $type ) {
			Configurations::delete( $other['id'] );
			ScheduledSends::clear_deleted( $dispatcher::HOOK, $other['id'], $type );
		};
		$schedule->ensure( $other['id'], self::settings( $settings_class ) );

		$this->assertSame( array(), self::queued( $dispatcher::HOOK ) );
		$this->assertFalse( get_option( Configurations::option( $other['id'], 'next_run' ) ) );
	}

	/**
	 * A queued send of a deleted configuration neither runs nor queues the
	 * following one, and its run history stays.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_send_of_a_deleted_configuration_does_nothing( $dispatcher, $settings_class, $type ) {
		$record = Configurations::create( $type, '', self::settings( $settings_class ) );
		update_option( Configurations::option( $record['id'], 'runs' ), array( '2026-W41' => array( 'status' => 'sent' ) ) );
		Configurations::delete( $record['id'] );

		$dispatcher::handle( '2026-W42', $record['id'] );

		$this->assertSame( array(), self::queued( $dispatcher::HOOK ) );
		$this->assertFalse( get_option( Configurations::option( $record['id'], 'next_run' ) ) );
		$this->assertCount( 1, $dispatcher::runs( $record['id'] ) );
	}

	/**
	 * A send queued before configurations had IDs belongs to the type's first configuration.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_send_without_a_configuration_is_the_first_configuration( $dispatcher, $settings_class, $type ) {
		$schedule = self::schedule( $dispatcher, $type );

		$this->assertSame( Configurations::legacy_id( $type ), $schedule->config_id( '' ) );
		$this->assertSame( 'other', $schedule->config_id( 'other' ) );
	}

	/**
	 * Removing every send clears the hook and each configuration's next send,
	 * and leaves other types' sends alone.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_unschedule_all_clears_only_its_type( $dispatcher, $settings_class, $type ) {
		$record = Configurations::create( $type, '', self::settings( $settings_class ) );
		$dispatcher::reschedule( $record['id'], self::settings( $settings_class ) );
		$GLOBALS['_fair_test_cron']['fair_events_other_hook'] = array( array( time() + 60, array() ) );

		$dispatcher::unschedule_all();

		$this->assertSame( array(), self::queued( $dispatcher::HOOK ) );
		$this->assertFalse( get_option( Configurations::option( $record['id'], 'next_run' ) ) );
		$this->assertCount( 1, $GLOBALS['_fair_test_cron']['fair_events_other_hook'] );
	}

	/** Without Fair Audience able to send, the hourly check removes queued bulk sends. */
	public function test_bulk_sends_are_removed_while_fair_audience_is_unavailable() {
		$record = Configurations::create( Configurations::BULK_EMAIL, '', self::settings( BulkEmailSettings::class ) );
		BulkEmailDispatcher::reschedule( $record['id'], self::settings( BulkEmailSettings::class ) );

		BulkEmailDispatcher::reconcile();

		$this->assertSame( array(), self::queued( BulkEmailDispatcher::HOOK ) );
		$this->assertNull( BulkEmailDispatcher::next_run( $record['id'] ) );
	}

	/** Loading reads no configuration; it only hooks the worker and the hourly check (#2525). */
	public function test_initialization_only_registers_callbacks() {
		Configurations::create( Configurations::INDIVIDUAL_EMAIL, '', self::settings( IndividualEmailSettings::class ) );
		$GLOBALS['_fair_test_added_actions'] = array();

		IndividualEmailDispatcher::init();

		$this->assertSame( array(), self::queued( IndividualEmailDispatcher::HOOK ) );
		$this->assertSame(
			array( array( IndividualEmailDispatcher::class, 'reconcile' ) ),
			$GLOBALS['_fair_test_added_actions'][ Notifications::MAINTENANCE_HOOK ]
		);
	}

	/** The hourly check queues each enabled individual email configuration once, and none for a disabled one. */
	public function test_maintenance_queues_each_enabled_configuration_once() {
		$enabled  = Configurations::create( Configurations::INDIVIDUAL_EMAIL, '', self::settings( IndividualEmailSettings::class ) );
		$disabled = Configurations::create( Configurations::INDIVIDUAL_EMAIL, '', self::settings( IndividualEmailSettings::class, array( 'enabled' => false ) ) );

		IndividualEmailDispatcher::reconcile();
		IndividualEmailDispatcher::reconcile();

		$this->assertSame( array( $enabled['id'] ), array_column( array_column( self::queued( IndividualEmailDispatcher::HOOK ), 1 ), 1 ) );
		$this->assertNull( IndividualEmailDispatcher::next_run( $disabled['id'] ) );
	}

	/**
	 * Run a queued send the way its dispatcher's cron callback does, with a
	 * delivery that only records its arguments.
	 *
	 * @param string        $dispatcher     Dispatcher class.
	 * @param string        $settings_class Settings class.
	 * @param string        $type           Notification type.
	 * @param string        $send_week      ISO week the send was queued for.
	 * @param string        $config_id      Configuration ID.
	 * @param callable|null $at_delivery    Called at delivery with the configuration ID.
	 * @return array[] Arguments of each delivery.
	 */
	private static function run_send( $dispatcher, $settings_class, $type, $send_week, $config_id, $at_delivery = null ) {
		$deliveries = array();
		self::schedule( $dispatcher, $type )->run(
			$send_week,
			$config_id,
			array( $settings_class, 'get' ),
			static function ( $config_id, $send_week, array $settings, \DateTimeImmutable $now ) use ( &$deliveries, $at_delivery ) {
				if ( $at_delivery ) {
					$at_delivery( $config_id );
				}
				$deliveries[] = array( $config_id, $send_week, $settings, $now );
			}
		);

		return $deliveries;
	}

	/**
	 * A run queues the configuration's following send before delivering
	 * with its current settings, and leaves other configurations' sends alone.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_run_queues_the_following_send_before_delivery( $dispatcher, $settings_class, $type ) {
		$record = Configurations::create( $type, '', self::settings( $settings_class, array( 'time_of_day' => '21:30' ) ) );
		$other  = Configurations::create( $type, '', self::settings( $settings_class ) );
		$dispatcher::reschedule( $other['id'], self::settings( $settings_class ) );
		$other_next = $dispatcher::next_run( $other['id'] );
		$this->assertNull( $dispatcher::next_run( $record['id'] ) );
		$seen = array();

		$deliveries = self::run_send(
			$dispatcher,
			$settings_class,
			$type,
			'2026-W42',
			$record['id'],
			static function ( $config_id ) use ( $dispatcher, $other, &$seen ) {
				$seen = array(
					'next'   => $dispatcher::next_run( $config_id ),
					'option' => get_option( Configurations::option( $config_id, 'next_run' ) ),
					'queued' => array_column( ScheduledSends::events( $dispatcher::HOOK ), 1 ),
					'other'  => $dispatcher::next_run( $other['id'] ),
				);
			}
		);

		$this->assertCount( 1, $deliveries );
		$this->assertSame( array( $record['id'], '2026-W42', $settings_class::get( $record['id'] ) ), array_slice( $deliveries[0], 0, 3 ) );
		$this->assertNotNull( $seen['next'] );
		$this->assertSame( $seen['next'], $seen['option'] );
		$this->assertSame( '21:30', self::moment( '@' . $seen['next']['timestamp'] )->format( 'H:i' ) );
		$this->assertContains( array( $seen['next']['send_week'], $record['id'] ), $seen['queued'] );
		$this->assertContains( array( $other_next['send_week'], $other['id'] ), $seen['queued'] );
		$this->assertCount( 2, $seen['queued'] );
		$this->assertSame( $other_next, $seen['other'] );
	}

	/**
	 * A send queued before configurations had IDs runs for the type's first
	 * configuration; a send for another type's configuration does not run.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_run_resolves_the_configuration_of_its_type( $dispatcher, $settings_class, $type ) {
		$legacy = Configurations::create( $type, '', self::settings( $settings_class ), Configurations::legacy_id( $type ) );
		$other  = Configurations::create( Configurations::BULK_EMAIL === $type ? Configurations::INDIVIDUAL_EMAIL : Configurations::BULK_EMAIL, '', self::settings( $settings_class ) );

		$deliveries = self::run_send( $dispatcher, $settings_class, $type, '2026-W42', '' );

		$this->assertSame( array( $legacy['id'] ), array_column( $deliveries, 0 ) );
		$this->assertSame( array(), self::run_send( $dispatcher, $settings_class, $type, '2026-W42', $other['id'] ) );
		$this->assertNull( $dispatcher::next_run( $other['id'] ) );
	}

	/**
	 * A run whose following send cannot be queued still delivers.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_run_delivers_when_the_following_send_cannot_be_queued( $dispatcher, $settings_class, $type ) {
		ini_set( 'error_log', '/dev/null' ); // phpcs:ignore WordPress.PHP.IniSet.Risky -- keeps the expected failure log out of the test output.
		$record = Configurations::create( $type, '', self::settings( $settings_class ) );
		$GLOBALS['_fair_test_cron_fail'][ $dispatcher::HOOK ] = true;

		$deliveries = self::run_send( $dispatcher, $settings_class, $type, '2026-W42', $record['id'] );

		$this->assertSame( array( $record['id'] ), array_column( $deliveries, 0 ) );
		$this->assertSame( array(), self::queued( $dispatcher::HOOK ) );
		$this->assertNull( $dispatcher::next_run( $record['id'] ) );
	}

	/**
	 * A configuration deleted while its following send is queued is not
	 * delivered, and leaves nothing queued.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_run_does_not_deliver_after_deletion_during_advancement( $dispatcher, $settings_class, $type ) {
		$record                                 = Configurations::create( $type, '', self::settings( $settings_class ) );
		$GLOBALS['_fair_test_cron_on_schedule'] = static function () use ( $record, $dispatcher, $type ) {
			Configurations::delete( $record['id'] );
			ScheduledSends::clear_deleted( $dispatcher::HOOK, $record['id'], $type );
		};

		$this->assertSame( array(), self::run_send( $dispatcher, $settings_class, $type, '2026-W42', $record['id'] ) );
		$this->assertSame( array(), self::queued( $dispatcher::HOOK ) );
		$this->assertFalse( get_option( Configurations::option( $record['id'], 'next_run' ) ) );
	}

	/**
	 * Send weeks across the ISO year boundary, and a used one skipped there.
	 */
	public function test_send_weeks_across_the_iso_year_boundary() {
		$settings = array(
			'day_of_week' => 7,
			'time_of_day' => '18:00',
		);
		$after    = self::moment( '2026-12-30 12:00' );

		$due = WeeklySendSchedule::next_due( $settings, $after, '' );
		$this->assertSame( '2027-01-03 18:00', $due->format( 'Y-m-d H:i' ) );
		$this->assertSame( '2026-W53', WeeklySendSchedule::iso_week( $due ) );
		$this->assertSame( '2026-12-28', WeeklySendSchedule::week_start( '2026-W53' ) );

		$skipped = WeeklySendSchedule::next_due( $settings, $after, '2026-W53' );
		$this->assertSame( '2027-01-10 18:00', $skipped->format( 'Y-m-d H:i' ) );
		$this->assertSame( '2027-W01', WeeklySendSchedule::iso_week( $skipped ) );
	}

	/**
	 * The send week follows the site timezone, not UTC.
	 */
	public function test_send_week_follows_the_site_timezone() {
		$settings = array(
			'day_of_week' => 1,
			'time_of_day' => '00:30',
		);
		$after    = self::moment( '2026-10-04 23:00', 'UTC' )->setTimezone( new \DateTimeZone( 'Europe/Madrid' ) );

		$due = WeeklySendSchedule::next_due( $settings, $after, '' );

		$this->assertSame( '2026-10-12 00:30', $due->format( 'Y-m-d H:i' ) );
		$this->assertSame( '2026-W42', WeeklySendSchedule::iso_week( $due ) );
		$this->assertSame( '2026-W41', WeeklySendSchedule::iso_week( $after ) );
	}

	/**
	 * A used send week is recorded per configuration and skipped when scheduling.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'dispatchers' )]
	public function test_used_send_week_is_skipped_when_queuing( $dispatcher, $settings_class, $type ) {
		$record = Configurations::create( $type, '', self::settings( $settings_class ) );
		WeeklySendSchedule::mark_sent( $record['id'], '2026-W42' );

		self::schedule( $dispatcher, $type )->advance( $record['id'], self::settings( $settings_class ), self::moment( '2026-10-05 08:00' ) );

		$this->assertSame( '2026-W42', WeeklySendSchedule::last_sent_week( $record['id'] ) );
		$this->assertSame( '', WeeklySendSchedule::last_sent_week( 'other' ) );
		$this->assertSame( array( array( '2026-W43', $record['id'] ) ), array_column( self::queued( $dispatcher::HOOK ), 1 ) );
	}

	/**
	 * Telegram and Instagram with their settings class.
	 *
	 * @return array[]
	 */
	public static function social_dispatchers() {
		return array(
			'telegram'  => array( TelegramDispatcher::class, TelegramSettings::class, Configurations::TELEGRAM ),
			'instagram' => array( InstagramDispatcher::class, InstagramSettings::class, Configurations::INSTAGRAM ),
		);
	}

	/**
	 * Normalized settings of a social channel, enabled on Mondays at 08:00
	 * for the current week.
	 *
	 * @param string $settings_class Settings class.
	 * @param array  $overrides      Field overrides.
	 * @return array
	 */
	private static function social_settings( $settings_class, array $overrides = array() ) {
		return $settings_class::normalize(
			array_merge(
				$settings_class::defaults(),
				array(
					'enabled'     => true,
					'source_slug' => 'members',
					'page_id'     => 7,
					'day_of_week' => 1,
					'time_of_day' => '08:00',
					'week_scope'  => 'current',
				),
				$overrides
			)
		);
	}

	/**
	 * A social channel's schedule.
	 *
	 * @param string $dispatcher Dispatcher class.
	 * @param string $type       Notification type.
	 * @return WeeklySendSchedule
	 */
	private static function social_schedule( $dispatcher, $type ) {
		return new WeeklySendSchedule( $dispatcher::HOOK, $type, WeeklySendSchedule::MODE_TARGET_WEEK );
	}

	/**
	 * Week a send queued after a moment covers, by scope and the site's first
	 * weekday, in the site timezone.
	 *
	 * @return array[]
	 */
	public static function target_weeks() {
		return array(
			// Monday 2026-10-12 08:00 local.
			'current, Monday start'   => array( 'Europe/Madrid', 1, 1, '08:00', 'current', '2026-10-05 08:00', '2026-10-12 08:00', '2026-10-12' ),
			'next, Monday start'      => array( 'Europe/Madrid', 1, 1, '08:00', 'next', '2026-10-05 08:00', '2026-10-12 08:00', '2026-10-19' ),
			'current, Sunday start'   => array( 'Europe/Madrid', 0, 1, '08:00', 'current', '2026-10-05 08:00', '2026-10-12 08:00', '2026-10-11' ),
			'next, Sunday start'      => array( 'Europe/Madrid', 0, 1, '08:00', 'next', '2026-10-05 08:00', '2026-10-12 08:00', '2026-10-18' ),
			'current, Saturday start' => array( 'Europe/Madrid', 6, 3, '12:00', 'current', '2026-10-05 08:00', '2026-10-07 12:00', '2026-10-03' ),
			// Sunday 00:30 in Madrid is still Saturday in UTC: the local day decides.
			'local week boundary'     => array( 'Europe/Madrid', 0, 7, '00:30', 'current', '2026-10-05 08:00', '2026-10-11 00:30', '2026-10-11' ),
			'local boundary, next'    => array( 'Europe/Madrid', 1, 1, '00:30', 'next', '2026-10-11 23:00', '2026-10-12 00:30', '2026-10-19' ),
			// Daylight saving ends on 2026-10-25: the wall-clock time is kept.
			'across the DST change'   => array( 'Europe/Madrid', 1, 1, '08:00', 'current', '2026-10-19 08:00', '2026-10-26 08:00', '2026-10-26' ),
			'on the DST change day'   => array( 'Europe/Madrid', 0, 7, '09:00', 'next', '2026-10-19 08:00', '2026-10-25 09:00', '2026-11-01' ),
			'UTC site, ISO year turn' => array( 'UTC', 1, 1, '08:00', 'current', '2026-12-30 08:00', '2027-01-04 08:00', '2027-01-04' ),
		);
	}

	/**
	 * A target-week send is queued at the configured local moment with the
	 * first day of the week it covers, stored under `week_start`.
	 *
	 * @param string $timezone      Site timezone.
	 * @param int    $start_of_week Site's first weekday, Sunday (0) to Saturday (6).
	 * @param int    $day           Configured ISO weekday.
	 * @param string $time          Configured time.
	 * @param string $scope         Week scope.
	 * @param string $after         Local reference moment.
	 * @param string $due           Expected local send moment.
	 * @param string $week_start    Expected covered week's first day.
	 */
	#[DataProvider( 'target_weeks' )]
	public function test_target_week_follows_site_time_scope_and_first_weekday( $timezone, $start_of_week, $day, $time, $scope, $after, $due, $week_start ) {
		$GLOBALS['_fair_test_timezone']                 = $timezone;
		$GLOBALS['_fair_test_options']['start_of_week'] = $start_of_week;
		$settings                                       = self::social_settings(
			TelegramSettings::class,
			array(
				'day_of_week' => $day,
				'time_of_day' => $time,
				'week_scope'  => $scope,
			)
		);
		$record = Configurations::create( Configurations::TELEGRAM, '', $settings );

		self::social_schedule( TelegramDispatcher::class, Configurations::TELEGRAM )->advance( $record['id'], $settings, self::moment( $after, $timezone ) );

		$next = TelegramDispatcher::next_run( $record['id'] );
		$this->assertSame( array( $week_start, $record['id'] ), self::queued( TelegramDispatcher::HOOK )[0][1] );
		$this->assertSame( $week_start, $next['week_start'] );
		$this->assertArrayNotHasKey( 'send_week', $next );
		$this->assertSame( $due, self::moment( '@' . $next['timestamp'] )->setTimezone( new \DateTimeZone( $timezone ) )->format( 'Y-m-d H:i' ) );
	}

	/**
	 * Each social channel queues on its own hook, in the format its existing
	 * sends use, and a changed week scope alone moves the queued send.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'social_dispatchers' )]
	public function test_saving_a_new_week_scope_moves_only_that_send( $dispatcher, $settings_class, $type ) {
		$first  = Configurations::create( $type, '', self::social_settings( $settings_class ) );
		$second = Configurations::create( $type, '', self::social_settings( $settings_class ) );
		$dispatcher::settings_saved( $first['id'], $settings_class::defaults(), self::social_settings( $settings_class ) );
		$dispatcher::settings_saved( $second['id'], $settings_class::defaults(), self::social_settings( $settings_class ) );
		$before = $dispatcher::next_run( $first['id'] );
		$other  = $dispatcher::next_run( $second['id'] );

		$dispatcher::settings_saved( $first['id'], self::social_settings( $settings_class ), self::social_settings( $settings_class, array( 'week_scope' => 'next' ) ) );

		$after = $dispatcher::next_run( $first['id'] );
		$this->assertSame( $before['timestamp'], $after['timestamp'] );
		$this->assertSame( ( new \DateTimeImmutable( $before['week_start'] ) )->modify( '+7 days' )->format( 'Y-m-d' ), $after['week_start'] );
		$this->assertSame( $other, $dispatcher::next_run( $second['id'] ) );
		$this->assertEqualsCanonicalizing(
			array( array( $after['week_start'], $first['id'] ), array( $other['week_start'], $second['id'] ) ),
			array_column( self::queued( $dispatcher::HOOK ), 1 )
		);
		$this->assertSame( $after, get_option( Configurations::option( $first['id'], 'next_run' ) ) );
	}

	/**
	 * A save that changes nothing about when it sends keeps the queued send;
	 * one that finds it missing queues it again.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'social_dispatchers' )]
	public function test_saving_unchanged_timing_keeps_or_repairs_the_send( $dispatcher, $settings_class, $type ) {
		$record = Configurations::create( $type, '', self::social_settings( $settings_class ) );
		$due    = time() + 3600;
		$GLOBALS['_fair_test_cron'][ $dispatcher::HOOK ][] = array( $due, array( '2026-10-12', $record['id'] ) );
		update_option(
			Configurations::option( $record['id'], 'next_run' ),
			array(
				'timestamp'  => $due,
				'week_start' => '2026-10-12',
			)
		);

		$dispatcher::settings_saved( $record['id'], self::social_settings( $settings_class ), self::social_settings( $settings_class, array( 'source_slug' => 'public' ) ) );

		$this->assertSame( array( array( $due, array( '2026-10-12', $record['id'] ) ) ), self::queued( $dispatcher::HOOK ) );

		$GLOBALS['_fair_test_cron'] = array();
		$dispatcher::settings_saved( $record['id'], self::social_settings( $settings_class ), self::social_settings( $settings_class ) );

		$this->assertCount( 1, self::queued( $dispatcher::HOOK ) );
		$this->assertNotNull( $dispatcher::next_run( $record['id'] ) );
	}

	/**
	 * A due send survives an enabled settings change, then delivers once with
	 * its queued week and the new settings, and queues the following send
	 * from them. Disabling another configuration clears only its send.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'social_dispatchers' )]
	public function test_due_send_is_kept_and_runs_with_edited_settings( $dispatcher, $settings_class, $type ) {
		$record   = Configurations::create( $type, '', self::social_settings( $settings_class ) );
		$disabled = Configurations::create( $type, '', self::social_settings( $settings_class ) );
		$due      = time() - 60;
		$GLOBALS['_fair_test_cron'][ $dispatcher::HOOK ][] = array( $due, array( '2026-10-12', $record['id'] ) );
		$GLOBALS['_fair_test_cron'][ $dispatcher::HOOK ][] = array( time() + 3600, array( '2026-10-19', $disabled['id'] ) );
		update_option(
			Configurations::option( $record['id'], 'next_run' ),
			array(
				'timestamp'  => $due,
				'week_start' => '2026-10-12',
			)
		);
		update_option(
			Configurations::option( $disabled['id'], 'next_run' ),
			array(
				'timestamp'  => time() + 3600,
				'week_start' => '2026-10-19',
			)
		);
		$edited = self::social_settings( $settings_class, array( 'time_of_day' => '21:30' ) );
		$settings_class::save( $record['id'], $edited );

		$dispatcher::settings_saved( $record['id'], self::social_settings( $settings_class ), $edited );
		$dispatcher::settings_saved( $disabled['id'], self::social_settings( $settings_class ), self::social_settings( $settings_class, array( 'enabled' => false ) ) );

		$this->assertSame( array( array( $due, array( '2026-10-12', $record['id'] ) ) ), self::queued( $dispatcher::HOOK ) );
		$this->assertFalse( get_option( Configurations::option( $disabled['id'], 'next_run' ) ) );

		$deliveries = array();
		self::social_schedule( $dispatcher, $type )->run(
			'2026-10-12',
			$record['id'],
			array( $settings_class, 'get' ),
			static function ( $config_id, $week_start, array $settings ) use ( &$deliveries ) {
				$deliveries[] = array( $config_id, $week_start, $settings['time_of_day'] );
			}
		);

		$this->assertSame( array( array( $record['id'], '2026-10-12', '21:30' ) ), $deliveries );
		$next = $dispatcher::next_run( $record['id'] );
		$this->assertSame( '21:30', self::moment( '@' . $next['timestamp'] )->format( 'H:i' ) );
		$this->assertContains( array( $next['week_start'], $record['id'] ), array_column( self::queued( $dispatcher::HOOK ), 1 ) );
	}

	/**
	 * Sends queued before this change on several configurations of both
	 * channels are kept by the hourly check, without duplicates; a channel's
	 * configuration that lost its send gets exactly one.
	 */
	public function test_maintenance_keeps_existing_social_queues() {
		$existing = array();
		foreach ( self::social_dispatchers() as list( $dispatcher, $settings_class, $type ) ) {
			foreach ( array( '2026-10-12', '2026-10-19' ) as $offset => $week_start ) {
				$record    = Configurations::create( $type, '', self::social_settings( $settings_class ) );
				$timestamp = time() + 3600 * ( $offset + 1 );
				$GLOBALS['_fair_test_cron'][ $dispatcher::HOOK ][] = array( $timestamp, array( $week_start, $record['id'] ) );
				update_option(
					Configurations::option( $record['id'], 'next_run' ),
					array(
						'timestamp'  => $timestamp,
						'week_start' => $week_start,
					)
				);
				$existing[ $dispatcher ][] = array( $timestamp, array( $week_start, $record['id'] ) );
			}
		}
		$missing = Configurations::create( Configurations::TELEGRAM, '', self::social_settings( TelegramSettings::class ) );

		TelegramDispatcher::reconcile();
		InstagramDispatcher::reconcile();
		TelegramDispatcher::reconcile();
		InstagramDispatcher::reconcile();

		$this->assertSame( $existing[ InstagramDispatcher::class ], self::queued( InstagramDispatcher::HOOK ) );
		$telegram = self::queued( TelegramDispatcher::HOOK );
		$this->assertCount( 3, $telegram );
		foreach ( $existing[ TelegramDispatcher::class ] as $event ) {
			$this->assertContains( $event, $telegram );
		}
		$this->assertCount( 1, array_filter( array_column( $telegram, 1 ), static fn( $args ) => $args[1] === $missing['id'] ) );
	}

	/**
	 * A due send whose following send cannot be queued still hands off its
	 * week, leaves no stale next send, and the hourly check queues one once
	 * scheduling works again.
	 *
	 * @param string $dispatcher     Dispatcher class.
	 * @param string $settings_class Settings class.
	 * @param string $type           Notification type.
	 */
	#[DataProvider( 'social_dispatchers' )]
	public function test_failed_enqueue_leaves_no_stale_next_run( $dispatcher, $settings_class, $type ) {
		ini_set( 'error_log', '/dev/null' ); // phpcs:ignore WordPress.PHP.IniSet.Risky -- keeps the expected failure log out of the test output.
		$record = Configurations::create( $type, '', self::social_settings( $settings_class ) );
		update_option(
			Configurations::option( $record['id'], 'next_run' ),
			array(
				'timestamp'  => time() - 60,
				'week_start' => '2026-10-12',
			)
		);
		$GLOBALS['_fair_test_cron_fail'][ $dispatcher::HOOK ] = true;
		$deliveries = array();

		self::social_schedule( $dispatcher, $type )->run(
			'2026-10-12',
			$record['id'],
			array( $settings_class, 'get' ),
			static function ( $config_id, $week_start ) use ( &$deliveries ) {
				$deliveries[] = array( $config_id, $week_start );
			}
		);

		$this->assertSame( array( array( $record['id'], '2026-10-12' ) ), $deliveries );
		$this->assertSame( array(), self::queued( $dispatcher::HOOK ) );
		$this->assertArrayNotHasKey( Configurations::option( $record['id'], 'next_run' ), $GLOBALS['_fair_test_options'] );

		$GLOBALS['_fair_test_cron_fail'] = array();
		$dispatcher::reconcile();
		$dispatcher::reconcile();

		$this->assertCount( 1, self::queued( $dispatcher::HOOK ) );
		$this->assertNotNull( $dispatcher::next_run( $record['id'] ) );
	}

	/**
	 * A Telegram send queued before configurations had IDs carries only the
	 * week, and runs for the original configuration.
	 */
	public function test_telegram_send_without_a_configuration_runs_for_the_original() {
		$legacy     = Configurations::create( Configurations::TELEGRAM, '', self::social_settings( TelegramSettings::class ), Configurations::legacy_id( Configurations::TELEGRAM ) );
		$deliveries = array();

		self::social_schedule( TelegramDispatcher::class, Configurations::TELEGRAM )->run(
			'2026-10-12',
			'',
			array( TelegramSettings::class, 'get' ),
			static function ( $config_id, $week_start ) use ( &$deliveries ) {
				$deliveries[] = array( $config_id, $week_start );
			}
		);

		$this->assertSame( array( array( $legacy['id'], '2026-10-12' ) ), $deliveries );
		$this->assertSame( array( TelegramDispatcher::next_run( $legacy['id'] )['week_start'], $legacy['id'] ), self::queued( TelegramDispatcher::HOOK )[0][1] );
	}

	/** Deactivation clears Instagram's sends and publishing steps, and only its own next-run records. */
	public function test_instagram_unschedule_all_also_clears_steps() {
		$record = Configurations::create( Configurations::INSTAGRAM, '', self::social_settings( InstagramSettings::class ) );
		InstagramDispatcher::reschedule( $record['id'], self::social_settings( InstagramSettings::class ) );
		$GLOBALS['_fair_test_cron'][ InstagramDispatcher::JOB_HOOK ][] = array( time() + 30, array( $record['id'], '2026-10-12' ) );
		TelegramDispatcher::reschedule( 'tg', self::social_settings( TelegramSettings::class ) );

		InstagramDispatcher::unschedule_all();

		$this->assertSame( array(), self::queued( InstagramDispatcher::HOOK ) );
		$this->assertSame( array(), self::queued( InstagramDispatcher::JOB_HOOK ) );
		$this->assertFalse( get_option( Configurations::option( $record['id'], 'next_run' ) ) );
		$this->assertCount( 1, self::queued( TelegramDispatcher::HOOK ) );
	}
}
