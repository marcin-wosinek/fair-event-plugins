<?php
/**
 * Pending Subscription Timeout Hooks
 *
 * Drives the upkeep of mailing consent: a 5-minute cron tick ends requests
 * past their own deadline, deletes expired confirmation tokens and writes
 * consent log entries that could not be written earlier.
 *
 * @package FairAudience
 */

namespace FairAudience\Hooks;

use FairAudience\Core\Cron;
use FairAudience\Database\ConsentLogUpgrade;
use FairAudience\Database\EmailConfirmationTokenRepository;
use FairAudience\Database\MailingRequestRepository;
use FairAudience\Database\MailingRequestUpgrade;
use FairAudience\Services\MailingRequests;

defined( 'WPINC' ) || die;

/**
 * Cron hooks for the pending-subscription timeout sweep.
 */
class PendingSubscriptionTimeoutHooks {

	/**
	 * Cron hook name for the recurring tick.
	 */
	const CRON_HOOK = 'fair_audience_pending_subscription_timeout_tick';

	/**
	 * Initialize hooks.
	 *
	 * The interval is registered before anything schedules with it, and
	 * scheduling waits for `init`: it runs every plugin's translated
	 * `cron_schedules` labels.
	 */
	public static function init() {
		Cron::register_interval();
		add_action( self::CRON_HOOK, array( static::class, 'run' ) );
		add_action( 'init', array( static::class, 'schedule' ), 11 );
	}

	/**
	 * Restore the tick when it is missing, keeping an existing one.
	 *
	 * @return true|string True when it is scheduled, or a failure code.
	 */
	public static function schedule() {
		return Cron::ensure_recurring( self::CRON_HOOK, Cron::EVERY_FIVE_MINUTES, time() + MINUTE_IN_SECONDS );
	}

	/**
	 * Cron tick: end expired mailing requests, delete expired confirmation
	 * tokens and log earlier withdrawals.
	 *
	 * Permission and weekly feeds stay as they are. Requests of earlier
	 * versions must be converted first, or their time would not be known.
	 */
	public static function run() {
		if ( ! MailingRequestUpgrade::run() || ! ConsentLogUpgrade::run() ) {
			return;
		}

		( new MailingRequestRepository() )->expire_due();
		( new EmailConfirmationTokenRepository() )->delete_expired();
		( new MailingRequests() )->retry_unlogged();
	}
}
