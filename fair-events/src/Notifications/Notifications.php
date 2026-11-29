<?php
/**
 * Event notifications bootstrap.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

use FairEvents\Core\Cron;

defined( 'WPINC' ) || die;

/**
 * Loads the weekly event notification types this plugin owns.
 *
 * Each type can have several configurations ({@see Configurations}), each
 * with its own settings, schedule, history and delivery records, so one
 * configuration failing, being turned off or waiting for a plugin update
 * never affects another. A new type adds its own classes here and a section
 * to the Event notifications page.
 *
 * A type's worker runs only once its single settings were migrated to a
 * configuration ({@see ConfigurationMigration}).
 */
class Notifications {
	public const HISTORY_CLEANUP_HOOK = 'fair_events_notification_history_cleanup';

	/**
	 * Hourly: each started channel checks that its next send is queued
	 * ({@see self::maintain()}).
	 */
	public const MAINTENANCE_HOOK = 'fair_events_notification_maintenance';

	/**
	 * Boot once every plugin had the chance to say whether it hands over.
	 *
	 * @return void
	 */
	public static function init() {
		// After Fair Events Experimental's own bootstrap (priority 5), which
		// is where its version constant is defined.
		add_action( 'plugins_loaded', array( self::class, 'boot' ), 20 );
	}

	/**
	 * Register what must be in place before `init`, and defer the rest.
	 *
	 * Taking over, scheduling and starting the workers wait for `init`
	 * ({@see self::start()}): an option update can reach integrations that
	 * are not ready yet, and scheduling runs every plugin's translated
	 * `cron_schedules` labels, which must not load translations early.
	 *
	 * @return void
	 */
	public static function boot() {
		// Its callbacks check ownership when they run, after the takeover.
		if ( Ownership::legacy_yields( Ownership::TELEGRAM ) ) {
			TelegramConnector::init();
		}

		add_action(
			'rest_api_init',
			static function () {
				( new \FairEvents\API\EventNotificationsController() )->register_routes();
				( new \FairEvents\API\NotificationHistoryController() )->register_routes();
				( new \FairEvents\API\SalesSummaryController() )->register_routes();
				( new \FairEvents\API\SaleAlertsController() )->register_routes();
			}
		);

		// After Action Scheduler (priority 1) and translations (priority 10),
		// before Connectors (priority 15).
		add_action( 'init', array( self::class, 'start' ), 11 );
	}

	/**
	 * Take over what is ready, then run the owned channels.
	 *
	 * Starting a channel only registers its callbacks, so an ordinary request
	 * reads none of its settings. Checking that each configured send is
	 * queued waits for the hourly maintenance run, which also starts right
	 * away on activation and after a takeover; saving settings reschedules
	 * on its own.
	 *
	 * @return void
	 */
	public static function start() {
		$migrated = Migration::run();

		if ( Ownership::owns( Ownership::TELEGRAM ) && ConfigurationMigration::is_migrated( Configurations::TELEGRAM ) ) {
			TelegramDispatcher::init();
		}

		if ( Ownership::owns( Ownership::BULK_EMAIL ) && ConfigurationMigration::is_migrated( Configurations::BULK_EMAIL ) ) {
			BulkEmailDispatcher::init();
		}

		// Sent by this plugin alone, so there is no former owner to wait for.
		if ( ConfigurationMigration::is_migrated( Configurations::INDIVIDUAL_EMAIL ) ) {
			IndividualEmailDispatcher::init();
		}

		// Instagram posts (#2076) started with configurations, so there is
		// nothing to migrate. They are paused, settings kept, while Fair
		// Events Experimental's Instagram posting is unavailable.
		InstagramDispatcher::init();

		// Sales summaries (#2306) are sent by this plugin alone and have no
		// configuration records to migrate.
		SalesSummaryDispatcher::init();

		// Ticket sale alerts (#2448) are sent by this plugin alone, with the
		// Telegram connector's bot token, and start off.
		SaleAlertDispatcher::init();

		// Whatever channels are on: history is kept for every type.
		add_action( self::HISTORY_CLEANUP_HOOK, array( self::class, 'clean_up_history' ) );
		Cron::ensure_recurring( self::HISTORY_CLEANUP_HOOK, 'daily', time() + HOUR_IN_SECONDS );

		// Missing after activation or a lost event: the first run is due now.
		Cron::ensure_recurring( self::MAINTENANCE_HOOK, 'hourly', time() );

		// Channels just taken over may have sends to queue.
		if ( $migrated ) {
			self::maintain();
		}
	}

	/**
	 * Hourly: every started channel queues the next send of each
	 * configuration that is on, resumes unfinished work, and drops what is
	 * no longer due. A send missed meanwhile is never replayed.
	 *
	 * @return void
	 */
	public static function maintain() {
		do_action( self::MAINTENANCE_HOOK );
	}

	/**
	 * Queue the first maintenance run when Fair Events is activated.
	 *
	 * @return void
	 */
	public static function activate() {
		Cron::ensure_recurring( self::MAINTENANCE_HOOK, 'hourly', time() );
	}

	/**
	 * Daily: close executions abandoned mid-run and delete history past its retention.
	 *
	 * @return void
	 */
	public static function clean_up_history() {
		$history = new ExecutionHistory();
		$history->reconcile();
		$history->cleanup();
	}

	/**
	 * Stop every scheduled send when Fair Events is deactivated.
	 *
	 * Settings and history stay. Nothing else sends in the meantime: the
	 * former owners read the ownership marker and stay out.
	 *
	 * @return void
	 */
	public static function deactivate() {
		TelegramDispatcher::unschedule_all();
		BulkEmailDispatcher::unschedule_all();
		IndividualEmailDispatcher::unschedule_all();
		InstagramDispatcher::unschedule_all();
		SalesSummaryDispatcher::unschedule_all();
		SaleAlertDispatcher::unschedule_all();
		wp_unschedule_hook( self::HISTORY_CLEANUP_HOOK );
		wp_unschedule_hook( self::MAINTENANCE_HOOK );
	}
}
