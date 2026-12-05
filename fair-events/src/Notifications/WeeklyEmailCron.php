<?php
/**
 * Scheduling entry points shared by the weekly email dispatchers.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

defined( 'WPINC' ) || die;

/**
 * The cron callback and schedule management of a weekly email dispatcher,
 * delegated to its {@see WeeklySendSchedule}.
 *
 * The using class defines `HOOK` (its cron hook), `TYPE` (its notification
 * type), `SETTINGS` (its settings class, with a static `get( $id )`) and an
 * instance method `process( $config_id, $send_week, $settings, $now )` that
 * delivers one send.
 */
trait WeeklyEmailCron {

	/**
	 * Cron callback.
	 *
	 * @param string $send_week ISO week the email was scheduled for, fixed at scheduling time.
	 * @param string $config_id Configuration ID; absent on sends queued before configurations had IDs.
	 * @return void
	 */
	public static function handle( $send_week, $config_id = '' ) {
		self::schedule()->run(
			$send_week,
			$config_id,
			array( self::SETTINGS, 'get' ),
			static function ( $config_id, $send_week, array $settings, \DateTimeImmutable $now ) {
				( new self() )->process( $config_id, $send_week, $settings, $now );
			}
		);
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
	 * @return array{timestamp: int, send_week: string}|null
	 */
	public static function next_run( $config_id ) {
		return self::schedule()->next_run( $config_id );
	}

	/**
	 * The first send moment after a moment whose send week is still open.
	 *
	 * @param array              $settings  The type's settings.
	 * @param \DateTimeImmutable $after     Reference moment, in the site timezone.
	 * @param string             $last_sent Send week already used, or ''.
	 * @return \DateTimeImmutable
	 */
	public static function next_due( array $settings, \DateTimeImmutable $after, $last_sent ) {
		return WeeklySendSchedule::next_due( $settings, $after, $last_sent );
	}

	/**
	 * The type's send schedule.
	 *
	 * @return WeeklySendSchedule
	 */
	private static function schedule() {
		return new WeeklySendSchedule( self::HOOK, self::TYPE );
	}
}
