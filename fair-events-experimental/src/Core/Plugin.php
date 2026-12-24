<?php
/**
 * Plugin core class for Fair Events Experimental
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Core;

defined( 'WPINC' ) || die;

/**
 * Main plugin class implementing singleton pattern
 */
class Plugin {
	/**
	 * Single instance of the plugin
	 *
	 * @var Plugin|null
	 */
	private static $instance = null;

	/**
	 * Get singleton instance of the plugin
	 *
	 * @return Plugin Plugin instance
	 */
	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	/**
	 * Initialize the plugin
	 *
	 * @return void
	 */
	public function init() {
		// This companion is never distributed on WordPress.org, so it always
		// bundles its own translation files rather than waiting on a language
		// pack that will never exist.
		add_action(
			'init',
			function () {
				load_plugin_textdomain( 'fair-events-experimental', false, 'fair-events-experimental/languages' );
			}
		);

		$this->load_admin();
		$this->load_settings();
		$this->load_rest_api();
		$this->load_meta_conversions();

		// Registered with every bundle, so the Meta credential stays
		// manageable in Connectors while delivery is off or unavailable.
		\FairEventsExperimental\Meta\Connector::init();

		// WhatsApp connection: IDs, validation, one-off test sends, per-feed
		// sharing reminders and their delivery updates from Meta's webhook,
		// behind the `whatsapp` bundle; see WHATSAPP.md.
		$this->load_whatsapp();

		// Instagram connection, taken over from Fair Audience; see
		// Instagram\Ownership.
		$this->load_instagram();

		// Sitewide team member directory and event teams; see
		// load_team_members().
		$this->load_team_members();

		// Event and programme-item images with focal regions, behind the
		// `event-images` bundle; see docs/event-images.md.
		$this->load_event_images();

		// Occurrence marketing assets, behind the `marketing-assets` bundle;
		// see docs/marketing-assets.md.
		$this->load_marketing_assets();

		// Dated marketing tasks assigned to team members, behind the
		// `marketing-tasks` bundle; see docs/marketing-tasks.md.
		$this->load_marketing_tasks();

		// Operator links to an event feed's weekly summary; see
		// docs/weekly-summary.md.
		\FairEventsExperimental\Frontend\WeeklySummaryPage::init();

		// Public page that copies a message and opens a WhatsApp chat; see
		// docs/whatsapp-chat.md.
		\FairEventsExperimental\Frontend\WhatsAppChatPage::init();

		// Merge experimental feature states into the manage-event enabledFeatures map.
		// Core owns `ticketing` (base ticket configuration); this plugin's own
		// `ticketing` setting only controls its extensions, published under a
		// key of their own so it can never overwrite core's decision.
		add_filter(
			'fair_events_enabled_features_map',
			function ( $map ) {
				foreach ( array_keys( Features::registry() ) as $key ) {
					if ( 'ticketing' === $key ) {
						continue;
					}
					$map[ $key ] = Features::is_enabled( $key );
				}
				$map['ticketingExtensions'] = self::ticketing_extensions_available();
				// Not a bundle of its own: Prices offers "Workshop schedule"
				// whenever this plugin can show the tab it enables.
				$map['schedule'] = self::schedule_available();
				return $map;
			}
		);
	}

	/**
	 * Load and initialize admin pages
	 *
	 * @return void
	 */
	private function load_admin() {
		if ( is_admin() ) {
			$admin = new \FairEventsExperimental\Admin\AdminPages();
			$admin->init();

			// Keep the independent Schedule extension available.
			if ( self::schedule_available() ) {
				add_action( 'fair_events_manage_event_enqueue_assets', array( $this, 'enqueue_manage_event_schedule_assets' ) );
			}

			if ( self::event_organizers_available() ) {
				add_action( 'fair_events_manage_event_enqueue_assets', array( $this, 'enqueue_manage_event_organizer_assets' ) );
				add_action( 'fair_events_calendar_enqueue_assets', array( $this, 'enqueue_calendar_organizer_assets' ) );
			}

			if ( self::team_members_available() ) {
				add_action( 'fair_events_manage_event_enqueue_assets', array( $this, 'enqueue_manage_event_team_members_assets' ) );
			}

			// Each feed's WhatsApp summary and sharing reminder, inside
			// Event notifications; an older Fair Events never fires this.
			add_action( 'fair_events_event_notifications_enqueue_assets', array( $this, 'enqueue_event_notifications_whatsapp_assets' ) );
		}
	}

	/**
	 * Whether the active Fair Events shows the WhatsApp feeds of this plugin
	 * in Event notifications, so the feeds' weekly summary and sharing
	 * reminders are managed there rather than on this plugin's own screens.
	 *
	 * @return bool
	 */
	public static function notifications_host_available() {
		return defined( 'FairEvents\Admin\AdminPages::NOTIFICATIONS_EXTENSIONS' );
	}

	/**
	 * Enqueue the WhatsApp feeds of Event notifications: each feed's weekly
	 * summary and, with the `whatsapp` bundle, its sharing reminder.
	 *
	 * Declares `fair-events-event-notifications` as a script dependency so
	 * its `addFilter()` call runs before the host bundle mounts.
	 *
	 * The script stays blocking: the host reads the filter on its first
	 * render, and a deferred script runs once the document is interactive,
	 * when the host's domReady() has already mounted. A late script then
	 * left the page reporting this plugin as inactive (#2850). WordPress
	 * also loads the host blocking, as a blocking script's dependency.
	 *
	 * @return void
	 */
	public function enqueue_event_notifications_whatsapp_assets() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		$asset_file = include FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/admin/event-notifications-whatsapp/index.asset.php';

		wp_enqueue_script(
			'fair-events-experimental-notifications-whatsapp',
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/admin/event-notifications-whatsapp/index.js',
			array_merge( $asset_file['dependencies'], array( 'fair-events-event-notifications' ) ),
			$asset_file['version'],
			true
		);

		wp_enqueue_style(
			'fair-events-experimental-notifications-whatsapp',
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/admin/event-notifications-whatsapp/style-index.css',
			array( 'wp-components' ),
			$asset_file['version']
		);

		wp_set_script_translations( 'fair-events-experimental-notifications-whatsapp', 'fair-events-experimental', Features::script_translations_path() );

		wp_add_inline_script(
			'fair-events-experimental-notifications-whatsapp',
			'window.fairEventsNotificationsWhatsAppData = ' . wp_json_encode(
				array(
					'teamMembersUrl' => self::team_members_available() ? admin_url( 'admin.php?page=fair-events-team-members' ) : null,
					'sourcesUrl'     => Features::is_enabled( 'sources' ) ? admin_url( 'admin.php?page=fair-events-sources' ) : null,
					'settingsUrl'    => admin_url( 'admin.php?page=fair-events-settings&tab=experimental' ),
				)
			) . ';',
			'before'
		);
	}

	/**
	 * Whether the ticketing extensions (group pricing and group permission
	 * rules) are available.
	 *
	 * They build on base ticketing, which current Fair Events keeps always on;
	 * the core check stays for older Fair Events versions that could turn it
	 * off. This plugin's own `ticketing` setting must be on, and the groups
	 * they target come from Fair Audience. Turning the setting off only hides
	 * the extensions; stored rules are kept. See
	 * docs/ticketing-availability.md.
	 *
	 * @return bool
	 */
	public static function ticketing_extensions_available() {
		return Features::is_enabled( 'ticketing' )
			&& class_exists( \FairEvents\Core\Features::class )
			&& \FairEvents\Core\Features::is_enabled( 'ticketing' )
			&& defined( 'FAIR_AUDIENCE_PLUGIN_DIR' );
	}

	/**
	 * Whether organizer management is available: the `organizers` bundle is
	 * on and the active Fair Events has the organizer with private
	 * notification recipients it builds on. Turning the bundle off only hides
	 * management; every stored organizer is kept.
	 *
	 * @return bool
	 */
	public static function organizers_available() {
		return Features::is_enabled( 'organizers' )
			&& \FairEventsExperimental\Models\OrganizerRepository::is_available();
	}

	/**
	 * Whether organizers can be assigned to events: organizer management is
	 * available and the active Fair Events stores the assignment. Turning
	 * the bundle off restores the sitewide organizer everywhere and keeps
	 * every saved assignment.
	 *
	 * @return bool
	 */
	public static function event_organizers_available() {
		return self::organizers_available()
			&& \FairEventsExperimental\Services\EventOrganizer::is_supported();
	}

	/**
	 * Whether the team member directory is available: the `team-members`
	 * bundle is on. Turning it off hides the directory and event teams and
	 * keeps every profile and membership.
	 *
	 * @return bool
	 */
	public static function team_members_available() {
		return Features::is_enabled( 'team-members' );
	}

	/**
	 * Whether the active Fair Events stores and serves event schedules.
	 *
	 * @return bool
	 */
	private static function schedule_available() {
		return class_exists( \FairEvents\API\EventScheduleController::class );
	}

	/**
	 * Enqueue the Schedule tab on the fair-events manage-event page.
	 *
	 * Declares `fair-events-manage-event` as a script dependency so its
	 * `addFilter()` call runs before the host bundle's `domReady()` mount.
	 *
	 * @return void
	 */
	public function enqueue_manage_event_schedule_assets() {
		$asset_file = include FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/admin/manage-event-schedule/index.asset.php';

		wp_enqueue_script(
			'fair-events-experimental-manage-event-schedule',
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/admin/manage-event-schedule/index.js',
			array_merge( $asset_file['dependencies'], array( 'fair-events-manage-event' ) ),
			$asset_file['version'],
			true
		);

		wp_enqueue_style(
			'fair-events-experimental-manage-event-schedule',
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/admin/manage-event-schedule/index.css',
			array( 'wp-components' ),
			$asset_file['version']
		);

		wp_set_script_translations( 'fair-events-experimental-manage-event-schedule', 'fair-events-experimental', Features::script_translations_path() );
	}

	/**
	 * Enqueue the organizer section of Manage Event's Event Details, for
	 * administrators only: organizers are managed by administrators.
	 *
	 * @return void
	 */
	public function enqueue_manage_event_organizer_assets() {
		$this->enqueue_organizer_script( 'manage-event-organizer', 'fair-events-manage-event' );
	}

	/**
	 * Enqueue the organizer field of the calendar's Create Event popup,
	 * for administrators only.
	 *
	 * @return void
	 */
	public function enqueue_calendar_organizer_assets() {
		$this->enqueue_organizer_script( 'calendar-organizer', 'fair-events-calendar' );
	}

	/**
	 * Enqueue the team section of Manage Event's Event Details, for
	 * administrators only: the directory is managed by administrators.
	 *
	 * @return void
	 */
	public function enqueue_manage_event_team_members_assets() {
		$this->enqueue_organizer_script( 'manage-event-team-members', 'fair-events-manage-event' );
		if ( wp_script_is( 'fair-events-experimental-manage-event-team-members', 'enqueued' ) ) {
			wp_add_inline_script(
				'fair-events-experimental-manage-event-team-members',
				'window.fairEventsTeamMembersData = ' . wp_json_encode(
					array( 'directoryUrl' => admin_url( 'admin.php?page=fair-events-team-members' ) )
				) . ';',
				'before'
			);
		}
	}

	/**
	 * Enqueue an organizer script after the Fair Events page script it extends.
	 *
	 * @param string $entry       Build entry under build/admin/.
	 * @param string $host_handle Fair Events script handle it extends.
	 * @return void
	 */
	private function enqueue_organizer_script( $entry, $host_handle ) {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}

		$asset_file = include FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/admin/' . $entry . '/index.asset.php';
		$handle     = 'fair-events-experimental-' . $entry;

		wp_enqueue_script(
			$handle,
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/admin/' . $entry . '/index.js',
			array_merge( $asset_file['dependencies'], array( $host_handle ) ),
			$asset_file['version'],
			true
		);

		wp_set_script_translations( $handle, 'fair-events-experimental', Features::script_translations_path() );
	}

	/**
	 * Load and initialize settings
	 *
	 * @return void
	 */
	private function load_settings() {
		$settings = new \FairEventsExperimental\Settings\Settings();
		$settings->init();
	}

	/**
	 * Load and initialize REST API endpoints
	 *
	 * @return void
	 */
	private function load_rest_api() {
		if ( Features::is_enabled( 'sources' ) ) {
			add_action(
				'rest_api_init',
				function () {
					$controller = new \FairEventsExperimental\API\EventSourceController();
					$controller->register_routes();
				}
			);

			add_action(
				'rest_api_init',
				function () {
					$controller = new \FairEventsExperimental\API\EventProposalController();
					$controller->register_routes();
				}
			);
		}

		if ( self::organizers_available() ) {
			add_action(
				'rest_api_init',
				static function () {
					( new \FairEventsExperimental\API\OrganizersController() )->register_routes();
				}
			);
		}

		if ( self::event_organizers_available() ) {
			add_action(
				'rest_api_init',
				static function () {
					( new \FairEventsExperimental\API\EventOrganizerController() )->register_routes();
				}
			);
			// Public event JSON-LD names the event's organizer.
			\FairEventsExperimental\Services\EventOrganizer::register_hooks();
			// Fair Events' sales summaries route each event's sales to its organizer.
			\FairEventsExperimental\Services\SalesSummaryRouting::register_hooks();
		}

		if ( self::ticketing_extensions_available() ) {
			add_action(
				'rest_api_init',
				function () {
					$controller = new \FairEventsExperimental\API\GroupPricingRulesController();
					$controller->register_routes();
				}
			);

			add_action(
				'rest_api_init',
				function () {
					$controller = new \FairEventsExperimental\API\GroupPermissionRulesController();
					$controller->register_routes();
				}
			);
		}
	}

	/**
	 * Claim the Instagram connection when the `instagram` feature is on and
	 * Fair Audience hands it over; then protect the token and serve the
	 * connection API. Off, the stored connection stays for Fair Audience.
	 *
	 * Unified Login tokens do not expire, so nothing renews them: the daily
	 * renewal of earlier releases is removed on every request.
	 *
	 * Runs on `plugins_loaded` (priority 5): Fair Audience asks for the
	 * claim on a later priority.
	 *
	 * @return void
	 */
	private function load_instagram() {
		add_action(
			'init',
			static function () {
				Cron::unschedule( array( \FairEventsExperimental\Instagram\Connection::REFRESH_HOOK ) );
			},
			11
		);

		if ( ! Features::is_enabled( 'instagram' ) ) {
			return;
		}

		add_action(
			'rest_api_init',
			static function () {
				( new \FairEventsExperimental\API\InstagramConnectionController() )->register_routes();
			}
		);

		if ( ! \FairEventsExperimental\Instagram\Ownership::claim() ) {
			return;
		}

		\FairEventsExperimental\Instagram\Connection::boot();
	}

	/**
	 * Load the team member directory (#2394).
	 *
	 * Event deletion, schedule item removal and copies keep assignments in
	 * step whether or not the `team-members` bundle is on, so nothing is
	 * left behind or lost while it is off. The tables are installed, and the
	 * REST routes registered, only while it is on; turning it off keeps
	 * every profile and assignment.
	 *
	 * @return void
	 */
	private function load_team_members() {
		\FairEventsExperimental\Services\TeamMembership::register_lifecycle_hooks();
		// Tables from an earlier version are upgraded even while the bundle
		// is off, so lifecycle cleanup runs against the current schema.
		add_action( 'init', array( \FairEventsExperimental\Models\TeamMemberRepository::class, 'maybe_upgrade' ), 5 );

		// The bot's secrets are encrypted at rest with every bundle state.
		\FairEventsExperimental\Telegram\Configuration::init();
		// Private pages where members choose their notifications (#2608);
		// they answer 404 while the directory is off.
		\FairEventsExperimental\Frontend\NotificationPreferencesPage::init();

		if ( ! self::team_members_available() ) {
			// Due reminders stay stored and are picked up once it is back.
			add_action(
				'init',
				static function () {
					Cron::unschedule( array( \FairEventsExperimental\MemberNotifications\DatedReminderSchedule::HOOK ) );
				},
				11
			);
			return;
		}

		add_action( 'init', array( \FairEventsExperimental\MemberNotifications\Storage::class, 'maybe_install' ), 5 );
		\FairEventsExperimental\MemberNotifications\DatedReminderSchedule::init();
		add_action( \FairEventsExperimental\WhatsApp\Webhook::INCOMING_HOOK, array( \FairEventsExperimental\MemberNotifications\WhatsAppOptOut::class, 'handle' ) );
		add_action( 'init', array( \FairEventsExperimental\Models\TeamMemberRepository::class, 'maybe_install' ), 5 );
		add_action(
			'rest_api_init',
			static function () {
				( new \FairEventsExperimental\API\TeamMembersController() )->register_routes();
				( new \FairEventsExperimental\API\EventTeamMembersController() )->register_routes();
				( new \FairEventsExperimental\API\NotificationPreferencesController() )->register_routes();
				( new \FairEventsExperimental\API\TelegramController() )->register_routes();
				( new \FairEventsExperimental\API\TelegramWebhookController() )->register_routes();
			}
		);
	}

	/**
	 * Load the WhatsApp connection while the `whatsapp` bundle is on: the
	 * Settings → Connectors credential, the administrator and webhook REST
	 * routes, the delivery tables, installed and pruned daily, and the
	 * per-feed sharing reminders with their weekly runs.
	 *
	 * Off, none of it is registered and the cleanup and reminder runs are
	 * unscheduled. The saved IDs, credentials, reminders and delivery
	 * history stay where they are, and the
	 * credentials are not exposed anywhere, so turning the bundle back on
	 * resumes without re-entering anything.
	 *
	 * The cleanup handler is registered at once; installing and scheduling
	 * wait for `init`, after translations and the other plugins' bootstraps.
	 *
	 * @return void
	 */
	private function load_whatsapp() {
		if ( ! Features::is_enabled( 'whatsapp' ) ) {
			add_action(
				'init',
				static function () {
					Cron::unschedule( array( \FairEventsExperimental\WhatsApp\Deliveries::CLEANUP_HOOK, \FairEventsExperimental\WhatsApp\ReminderSchedule::HOOK ) );
				},
				11
			);
			// Event notifications still lists each feed's weekly summary,
			// which needs no WhatsApp connection (#2579).
			add_action(
				'rest_api_init',
				static function () {
					( new \FairEventsExperimental\API\WhatsAppRemindersController( false ) )->register_routes();
				}
			);
			return;
		}

		\FairEventsExperimental\WhatsApp\Connector::init();
		add_action(
			'rest_api_init',
			static function () {
				( new \FairEventsExperimental\API\WhatsAppController() )->register_routes();
				( new \FairEventsExperimental\API\WhatsAppWebhookController() )->register_routes();
				( new \FairEventsExperimental\API\WhatsAppRemindersController() )->register_routes();
			}
		);

		add_action(
			\FairEventsExperimental\WhatsApp\Deliveries::CLEANUP_HOOK,
			static function () {
				( new \FairEventsExperimental\WhatsApp\Deliveries() )->prune();
				( new \FairEventsExperimental\WhatsApp\ReminderRuns() )->prune();
			}
		);
		add_action( 'init', array( \FairEventsExperimental\WhatsApp\Deliveries::class, 'maybe_install' ), 5 );
		add_action( 'init', array( \FairEventsExperimental\WhatsApp\ReminderRuns::class, 'maybe_install' ), 5 );

		// Per-feed sharing reminders (#2136): one queued run per enabled
		// reminder. A run missed while the feature was off is not replayed;
		// admin and cron requests queue whichever next run is missing.
		add_action(
			\FairEventsExperimental\WhatsApp\ReminderSchedule::HOOK,
			static function ( $send_week = '', $source_id = 0 ) {
				( new \FairEventsExperimental\WhatsApp\ReminderDispatcher() )->run( $send_week, $source_id );
			},
			10,
			2
		);
		add_action(
			'init',
			static function () {
				if ( is_admin() || wp_doing_cron() ) {
					\FairEventsExperimental\WhatsApp\ReminderSchedule::ensure_all();
				}
			},
			12
		);
		add_action(
			'init',
			static function () {
				Cron::ensure_recurring( \FairEventsExperimental\WhatsApp\Deliveries::CLEANUP_HOOK, 'daily', time() + DAY_IN_SECONDS );
			},
			11
		);
	}

	/**
	 * Load event images while the `event-images` bundle is on: the table,
	 * the REST routes and the Manage Event photos (Overview's Event photos
	 * card and each programme item's photos in Schedule).
	 *
	 * Cleanup runs whenever the table exists, also with the bundle off, so
	 * a deleted event or attachment never leaves links behind for when the
	 * bundle comes back. Turning the bundle off keeps every saved link.
	 *
	 * @return void
	 */
	private function load_event_images() {
		add_action(
			'fair_events_event_date_deleted',
			static function ( $event_date_id ) {
				if ( \FairEventsExperimental\EventImages\Store::is_installed() ) {
					\FairEventsExperimental\EventImages\Store::delete_for_owner( (int) $event_date_id );
				}
			}
		);
		add_action(
			'delete_attachment',
			static function ( $attachment_id ) {
				if ( \FairEventsExperimental\EventImages\Store::is_installed() ) {
					\FairEventsExperimental\EventImages\Store::delete_attachment( (int) $attachment_id );
				}
			}
		);

		// Answered with the bundle off too, so a complete campaign-facts
		// read reports images as disabled rather than not supplied.
		add_filter( 'fair_events_campaign_media', array( \FairEventsExperimental\EventImages\CampaignMedia::class, 'filter' ), 10, 3 );
		add_filter( 'fair_events_campaign_snapshot_tables', array( \FairEventsExperimental\EventImages\CampaignMedia::class, 'filter_snapshot_tables' ) );

		if ( ! self::event_images_available() ) {
			return;
		}

		add_action( 'init', array( \FairEventsExperimental\EventImages\Store::class, 'maybe_install' ), 5 );
		add_action(
			'rest_api_init',
			static function () {
				( new \FairEventsExperimental\API\EventImagesController() )->register_routes();
			}
		);

		if ( is_admin() ) {
			add_action( 'fair_events_manage_event_enqueue_assets', array( $this, 'enqueue_manage_event_images_assets' ) );
		}
	}

	/**
	 * Whether event images are available: the bundle is on and the active
	 * Fair Events has the event dates they attach to.
	 *
	 * @return bool
	 */
	public static function event_images_available() {
		return Features::is_enabled( 'event-images' )
			&& class_exists( \FairEvents\Models\EventDates::class );
	}

	/**
	 * Enqueue the Manage Event photos (Overview's Event photos card and the
	 * Schedule tab's per-item photos), with the Media Library picker they open.
	 *
	 * Blocking (not deferred), after `fair-events-manage-event`, so its
	 * `addFilter()` call runs before the host bundle mounts.
	 *
	 * @return void
	 */
	public function enqueue_manage_event_images_assets() {
		$asset_file = include FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/admin/manage-event-images/index.asset.php';

		wp_enqueue_media();

		wp_enqueue_script(
			'fair-events-experimental-manage-event-images',
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/admin/manage-event-images/index.js',
			array_merge( $asset_file['dependencies'], array( 'fair-events-manage-event' ) ),
			$asset_file['version'],
			true
		);

		wp_enqueue_style(
			'fair-events-experimental-manage-event-images',
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/admin/manage-event-images/index.css',
			array( 'wp-components' ),
			$asset_file['version']
		);

		wp_set_script_translations( 'fair-events-experimental-manage-event-images', 'fair-events-experimental', Features::script_translations_path() );
	}

	/**
	 * Load marketing assets (#2396) while the `marketing-assets` bundle is
	 * on: the tables, the authenticated and public REST routes, the public
	 * asset pages (#2430) and the Manage Event Marketing tab.
	 *
	 * Cleanup (a deleted occurrence, attachment, team link or schedule
	 * entry) runs whenever the tables exist, also with the bundle off, so
	 * nothing points at removed data when it comes back. Turning the bundle
	 * off keeps every asset and changes nothing about the images' files.
	 *
	 * @return void
	 */
	private function load_marketing_assets() {
		\FairEventsExperimental\Services\MarketingAssets::register_lifecycle_hooks();
		// The public pages answer 404 while the bundle is off (#2430).
		\FairEventsExperimental\Frontend\MarketingAssetsPage::init();
		// Group block event links (#2507) register their attribute with the
		// bundle off too, so links survive edits made meanwhile.
		\FairEventsExperimental\Editor\GroupEventLink::init();
		// Team feedback on revisions (#2631, #2733): revocation and cleanup
		// run with any bundle state; the page answers 404 unless both
		// bundles are on.
		\FairEventsExperimental\Services\MarketingReviews::register_lifecycle_hooks();
		\FairEventsExperimental\Frontend\MarketingReviewPage::init();
		// Event production assets (#2633): cleanup runs with any bundle
		// state. Their former review page address shows the team feedback
		// page (#2733), 404 unless both bundles are on.
		\FairEventsExperimental\Services\ProductionAssets::register_lifecycle_hooks();
		\FairEventsExperimental\Frontend\ProductionReviewPage::init();
		// Marketing occasions (#2719): the page answers 404 while the
		// bundle is off; stored occasions are kept.
		\FairEventsExperimental\Frontend\MarketingOccasionPage::init();
		// The two-phase marketing workflow (#2733) mirrors the cleanup above.
		\FairEventsExperimental\Services\MarketingWorkflow\LegacyMirror::register_lifecycle_hooks();
		// Revision uploads (#2691): files of abandoned uploads are removed
		// with any bundle state.
		\FairEventsExperimental\Services\MarketingWorkflow\RevisionUploads::register_lifecycle_hooks();

		if ( ! self::marketing_assets_available() ) {
			return;
		}

		// Static SVG uploads in the Media Library (#2734); turned off,
		// WordPress and other plugins decide about SVG uploads again.
		\FairEventsExperimental\Services\MediaSvgUploads::init();

		if ( self::team_members_available() ) {
			add_action( 'init', array( \FairEventsExperimental\Models\MarketingReviewRepository::class, 'maybe_install' ), 5 );
			add_action(
				'rest_api_init',
				static function () {
					( new \FairEventsExperimental\API\MarketingReviewsController() )->register_routes();
				}
			);

			add_action( 'init', array( \FairEventsExperimental\Models\ProductionAssetRepository::class, 'maybe_install' ), 5 );
			add_action(
				'rest_api_init',
				static function () {
					( new \FairEventsExperimental\API\ProductionAssetsController() )->register_routes();
				}
			);
		}

		add_action( 'init', array( \FairEventsExperimental\Models\MarketingOccasionRepository::class, 'maybe_install' ), 5 );
		add_action(
			'rest_api_init',
			static function () {
				( new \FairEventsExperimental\API\MarketingOccasionsController() )->register_routes();
				// The Marketing overview's event dates (#2731).
				( new \FairEventsExperimental\API\MarketingOverviewController() )->register_routes();
			}
		);

		add_action( 'init', array( \FairEventsExperimental\Models\MarketingAssetRepository::class, 'maybe_install' ), 5 );
		add_action(
			'rest_api_init',
			static function () {
				( new \FairEventsExperimental\API\MarketingAssetsController() )->register_routes();
				( new \FairEventsExperimental\API\PublicMarketingAssetsController() )->register_routes();
				// Answers 501 until Fair Events stores image briefs (#2524).
				( new \FairEventsExperimental\API\ImageBriefController() )->register_routes();
				// Production and Ready to publish (#2733).
				( new \FairEventsExperimental\API\MarketingDeliverablesController() )->register_routes();
				// Event Content Studio's revision uploads (#2691).
				( new \FairEventsExperimental\API\MarketingRevisionUploadsController() )->register_routes();
				// Where and when ready items were published (#2746).
				( new \FairEventsExperimental\API\MarketingPublicationsController() )->register_routes();
			}
		);

		// The marketing workflow (#2733): its tables, then the one-time,
		// retryable migration of the legacy assets once their tables exist.
		add_action( 'init', array( \FairEventsExperimental\Models\MarketingWorkflowRepository::class, 'maybe_install' ), 5 );
		add_action( 'init', array( \FairEventsExperimental\Models\MarketingPublicationRepository::class, 'maybe_install' ), 5 );
		add_action(
			'init',
			static function () {
				( new \FairEventsExperimental\Services\MarketingWorkflow\LegacyMirror() )->maybe_migrate();
			},
			6
		);
		add_action(
			'init',
			static function () {
				\FairEventsExperimental\Models\MarketingRevisionUploadRepository::maybe_install();
				if ( is_admin() || wp_doing_cron() ) {
					Cron::ensure_recurring( \FairEventsExperimental\Services\MarketingWorkflow\RevisionUploads::CLEANUP_HOOK, 'daily', time() + DAY_IN_SECONDS );
				}
			},
			5
		);
		// Marketing occasions move onto the workflow (#2745) once both their
		// tables exist: one occasion at a time, each switched over only after
		// all its assets were imported; a failed one is retried later.
		add_action(
			'init',
			static function () {
				( new \FairEventsExperimental\Services\MarketingWorkflow\OccasionMigration() )->maybe_migrate();
			},
			7
		);

		if ( is_admin() ) {
			add_action( 'fair_events_manage_event_enqueue_assets', array( $this, 'enqueue_manage_event_marketing_assets' ) );
		}
	}

	/**
	 * Load marketing tasks (#2605). The assignee page answers 404 while
	 * they are unavailable; turning either bundle off keeps every task.
	 *
	 * @return void
	 */
	private function load_marketing_tasks() {
		\FairEventsExperimental\Frontend\MarketingTasksPage::init();

		if ( ! \FairEventsExperimental\Services\MarketingTasks::available() ) {
			return;
		}

		add_action( 'init', array( \FairEventsExperimental\Models\MarketingTaskRepository::class, 'maybe_install' ), 5 );
		// Whether a task with an item is done is read from these (#2746),
		// also while marketing assets are off.
		add_action( 'init', array( \FairEventsExperimental\Models\MarketingPublicationRepository::class, 'maybe_install' ), 5 );
		add_action(
			'rest_api_init',
			static function () {
				( new \FairEventsExperimental\API\MarketingTasksController() )->register_routes();
			}
		);
	}

	/**
	 * Whether marketing assets are available: the bundle is on and the
	 * active Fair Events has the event dates they belong to.
	 *
	 * @return bool
	 */
	public static function marketing_assets_available() {
		return Features::is_enabled( 'marketing-assets' )
			&& class_exists( \FairEvents\Models\EventDates::class );
	}

	/**
	 * Enqueue the Marketing tab on the fair-events manage-event page, with
	 * the Media Library picker it opens, for administrators only.
	 *
	 * Blocking (not deferred), after `fair-events-manage-event`, so its
	 * `addFilter()` call runs before the host bundle mounts.
	 *
	 * @return void
	 */
	public function enqueue_manage_event_marketing_assets() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}

		$asset_file = include FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/admin/manage-event-marketing-assets/index.asset.php';

		wp_enqueue_media();

		wp_enqueue_script(
			'fair-events-experimental-manage-event-marketing-assets',
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/admin/manage-event-marketing-assets/index.js',
			array_merge( $asset_file['dependencies'], array( 'fair-events-manage-event' ) ),
			$asset_file['version'],
			true
		);

		wp_enqueue_style(
			'fair-events-experimental-manage-event-marketing-assets',
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/admin/manage-event-marketing-assets/index.css',
			array( 'wp-components' ),
			$asset_file['version']
		);

		wp_set_script_translations( 'fair-events-experimental-manage-event-marketing-assets', 'fair-events-experimental', Features::script_translations_path() );
	}

	/**
	 * Load the opt-in Meta integration. It works without Fair Payments
	 * Connector: settings, diagnostics, delivery and event-button tracking
	 * load whenever the bundle is on; only checkout and purchase measurement
	 * waits for payments (see Conversions::init()).
	 */
	private function load_meta_conversions() {
		if ( ! Features::is_enabled( 'meta-conversions' ) ) {
			// Nothing runs while the bundle is off. Queued outbox rows stay
			// and get a wake-up again once it is turned back on.
			add_action(
				'init',
				static function () {
					Cron::unschedule( Cron::META_HOOKS );
				},
				11
			);
			return;
		}

		// Before Conversions reconciles its wake-ups from the outbox (`init`, 10).
		add_action(
			'init',
			static function () {
				if ( \FairEventsExperimental\Meta\Outbox::DB_VERSION !== (string) get_option( 'fair_events_experimental_meta_db_version', '' ) ) {
					\FairEventsExperimental\Meta\Outbox::install();
				}
			},
			5
		);
		$service = new \FairEventsExperimental\Meta\Conversions();
		$service->init();
		add_action(
			'rest_api_init',
			static function () {
				( new \FairEventsExperimental\API\MetaConversionsController() )->register_routes();
				( new \FairEventsExperimental\API\MetaEngagementController() )->register_routes();
			}
		);
		add_action(
			'wp_enqueue_scripts',
			static function () {
				if ( is_singular() && has_block( 'fair-events/event-signup', get_queried_object() ) ) {
					$asset = include FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/frontend/meta-attribution.asset.php';
					wp_enqueue_script( 'fair-events-experimental-meta-attribution', FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/frontend/meta-attribution.js', $asset['dependencies'], $asset['version'], true );
				}
			}
		);
		add_action( 'wp_enqueue_scripts', array( $this, 'enqueue_meta_engagement' ) );
		add_action(
			'init',
			static function () {
				Cron::ensure_recurring( \FairEventsExperimental\Meta\Conversions::CLEANUP_HOOK, 'daily', time() + DAY_IN_SECONDS );
			},
			11
		);
	}

	/**
	 * Enqueue button-click capture on a public event page, bootstrapped with
	 * the page's event and the occurrence it shows. Nothing loads until Meta
	 * credentials are configured.
	 *
	 * @return void
	 */
	public function enqueue_meta_engagement() {
		if ( ! is_singular() || ! \FairEventsExperimental\Meta\Conversions::configured() ) {
			return;
		}
		$context = \FairEventsExperimental\Meta\Engagement::page_context( get_queried_object_id() );
		if ( ! $context ) {
			return;
		}
		$asset = include FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/frontend/meta-engagement.asset.php';
		wp_enqueue_script(
			'fair-events-experimental-meta-engagement',
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/frontend/meta-engagement.js',
			$asset['dependencies'],
			$asset['version'],
			array(
				'in_footer' => true,
				'strategy'  => 'defer',
			)
		);
		wp_add_inline_script(
			'fair-events-experimental-meta-engagement',
			'window.fairEventsMetaEngagement = ' . wp_json_encode( $context ) . ';',
			'before'
		);
	}

	/**
	 * Private constructor to prevent instantiation
	 */
	private function __construct() {
		// Prevent instantiation.
	}

	/**
	 * Prevent cloning
	 *
	 * @return void
	 */
	private function __clone() {
		// Prevent cloning.
	}

	/**
	 * Prevent unserialization
	 *
	 * @return void
	 */
	public function __wakeup() {
		// Prevent unserialization.
	}
}
