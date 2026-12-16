<?php
/**
 * Scheduling entry points shared by the weekly email dispatchers.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

defined( 'WPINC' ) || die;

/**
 * The {@see WeeklySendCron} entry points of a weekly email dispatcher, on a
 * schedule queued by ISO send week.
 *
 * The using class defines `HOOK` (its cron hook), `TYPE` (its notification
 * type), `SETTINGS` (its settings class, with a static `get( $id )`) and an
 * instance method `process( $config_id, $send_week, $settings, $now )` that
 * delivers one send.
 */
trait WeeklyEmailCron {

	use WeeklySendCron;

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
