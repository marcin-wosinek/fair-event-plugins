<?php
/**
 * WP-Cron event of date-only reminders.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\MemberNotifications;

use FairEventsExperimental\Core\Cron;

defined( 'WPINC' ) || die;

/**
 * One recurring event every five minutes looks for due reminders. The
 * reminders themselves are database rows, so removing the event on
 * deactivation, or missing runs, loses none.
 *
 * To deliver within the member's hour without visitors, the site needs the
 * server cron job in DEPLOYMENT.md § Server-triggered WP-Cron.
 */
class DatedReminderSchedule {
	public const HOOK       = 'fair_events_experimental_dated_reminders';
	public const RECURRENCE = 'fair_events_experimental_five_minutes';
	public const INTERVAL   = 300;

	/**
	 * Register the recurrence, the callback and the event.
	 *
	 * @return void
	 */
	public static function init() {
		add_filter( 'cron_schedules', array( self::class, 'add_recurrence' ) ); // phpcs:ignore WordPress.WP.CronInterval.ChangeDetected -- Reminders are due within one hour of the day.
		add_action(
			self::HOOK,
			static function () {
				( new DatedReminderDispatcher() )->run();
			}
		);
		add_action(
			'init',
			static function () {
				Cron::ensure_recurring( self::HOOK, self::RECURRENCE, ( intdiv( time(), self::INTERVAL ) + 1 ) * self::INTERVAL );
			},
			11
		);
	}

	/**
	 * Add the five-minute recurrence.
	 *
	 * @param array $schedules Recurrences.
	 * @return array
	 */
	public static function add_recurrence( $schedules ) {
		$schedules[ self::RECURRENCE ] = array(
			'interval' => self::INTERVAL,
			'display'  => 'Every five minutes (Fair Events Experimental)',
		);
		return $schedules;
	}
}
