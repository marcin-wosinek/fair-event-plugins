<?php
/**
 * Scheduling entry points shared by the weekly notification dispatchers.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

defined( 'WPINC' ) || die;

/**
 * The cron callback and schedule management of a weekly dispatcher,
 * delegated to its {@see WeeklySendSchedule}.
 *
 * The using class defines `HOOK` (its cron hook), `TYPE` (its notification
 * type), `SETTINGS` (its settings class, with a static `get( $id )`), a
 * static `schedule()` returning its {@see WeeklySendSchedule}, and an
 * instance method `process( $config_id, $week, $settings, $now )` that
 * delivers one send. It may replace {@see self::start_send()}.
 */
trait WeeklySendCron {

	/**
	 * Cron callback.
	 *
	 * @param string $week      Week the send was queued for, fixed at scheduling time.
	 * @param string $config_id Configuration ID; absent on sends queued before configurations had IDs.
	 * @return void
	 */
	public static function handle( $week, $config_id = '' ) {
		self::schedule()->run(
			$week,
			$config_id,
			array( self::SETTINGS, 'get' ),
			static function ( $config_id, $week, array $settings, \DateTimeImmutable $now ) {
				self::start_send( $config_id, $week, $settings, $now );
			}
		);
	}

	/**
	 * Deliver a queued send whose following send is already queued.
	 *
	 * @param string             $config_id Configuration ID.
	 * @param string             $week      Week the send was queued for.
	 * @param array              $settings  Its current settings.
	 * @param \DateTimeImmutable $now       Current moment, in the site timezone.
	 * @return void
	 */
	private static function start_send( $config_id, $week, array $settings, \DateTimeImmutable $now ) {
		( new self() )->process( $config_id, $week, $settings, $now );
	}

	/**
	 * Replace one configuration's scheduled send after its settings change.
	 *
	 * @param string $config_id Configuration ID.
	 * @param array  $settings  Its settings.
	 * @return void
	 */
	public static function reschedule( $config_id, array $settings ) {
		self::schedule()->reschedule( $config_id, $settings );
	}

	/**
	 * Keep one configuration's queue in step with its saved settings
	 * ({@see WeeklySendSchedule::settings_saved()}).
	 *
	 * @param string $config_id Configuration ID.
	 * @param array  $previous  Its settings before the save.
	 * @param array  $settings  Its saved settings.
	 * @return void
	 */
	public static function settings_saved( $config_id, array $previous, array $settings ) {
		self::schedule()->settings_saved( $config_id, $previous, $settings );
	}

	/**
	 * Remove one configuration's scheduled sends.
	 *
	 * @param string $config_id Configuration ID.
	 * @return void
	 */
	public static function unschedule( $config_id ) {
		self::schedule()->unschedule( $config_id );
	}

	/**
	 * Remove every configuration's scheduled sends.
	 *
	 * @return void
	 */
	public static function unschedule_all() {
		self::schedule()->unschedule_all();
	}

	/**
	 * A configuration's scheduled send, if its cron event still exists.
	 *
	 * @param string $config_id Configuration ID.
	 * @return array|null `timestamp` and the queued week, keyed by the schedule's mode.
	 */
	public static function next_run( $config_id ) {
		return self::schedule()->next_run( $config_id );
	}
}
