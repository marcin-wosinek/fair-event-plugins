<?php
/**
 * Plugin core class for Fair Events
 *
 * @package FairEvents
 */

namespace FairEvents\Core;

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
		// An existing site that never finished the payment history migration
		// can't run this release: start nothing, write nothing, and tell the
		// administrator how to get back (PAYMENT_HISTORY_MIGRATION.md §8.17).
		if ( ! \FairEvents\Services\PaymentHistoryUpgrade::allows_initialization() ) {
			\FairEvents\Services\PaymentHistoryUpgrade::refuse_initialization();
			PauseAlert::observe_migration_refusal( \FairEvents\Services\PaymentHistoryUpgrade::refusal_blockers() );
			return;
		}
		PauseAlert::observe_migration_allowed();

		\FairEvents\Database\Installer::maybe_upgrade();

		// Shared payment tables, only while Fair Payments Connector is absent.
		\FairEvents\Services\PaymentTablesOwner::maybe_upgrade();

		// The Mollie tokens are stored encrypted, as the Connector stores
		// them. Without the Connector, Fair Events owns the connection and
		// also encrypts tokens an older Connector stored as plaintext. This
		// runs after shared-library selection, so the ownership check sees
		// every loaded plugin (#2741). It doesn't depend on the
		// `mollie-connection` feature, which only shows the settings: the
		// stored connection also serves payments and refunds (#2739).
		if ( \FairEvents\Mollie\Connection::owns_connection() ) {
			\FairEventsShared\Payments\MollieGrant::protect();
			add_action( 'init', array( \FairEventsShared\Payments\MollieGrant::class, 'maybe_convert' ) );
		}

		// Default: rely on WordPress.org language packs. The `bundled-translations`
		// feature flag opts into loading the .mo files we ship in `languages/`,
		// which is useful while a locale is below the WP.org publish threshold.
		add_action(
			'init',
			function () {
				if ( Features::is_enabled( 'bundled-translations' ) ) {
					load_plugin_textdomain( 'fair-events', false, 'fair-events/languages' );
				}
			}
		);

		add_action( 'init', array( $this, 'register_post_types' ) );
		$this->load_hooks();
		$this->load_patterns();
		$this->load_admin();
		$this->load_settings();
		$this->load_rest_api();
		$this->load_frontend();
		$this->load_post_cleanup();
		$this->load_auto_create_event();
		$this->load_title_sync();
		\FairEvents\Services\PostTranslationLinks::init();
		\FairEvents\Notifications\Notifications::init();
		$this->load_shared_settings_page();

		// Shared REST API endpoints (block renderer).
		new \FairEventsShared\API\RestHooks();
	}

	/**
	 * Boot the shared central "Fair Event Plugins" settings screen and
	 * register this plugin's bundled-translations row on it.
	 *
	 * @return void
	 */
	private function load_shared_settings_page() {
		if ( ! is_admin() ) {
			return;
		}

		if ( class_exists( '\FairEventsShared\Admin\SettingsPage' ) ) {
			\FairEventsShared\Admin\SettingsPage::boot();
		}

		add_filter( 'fair_event_plugins_settings_fields', array( $this, 'register_shared_settings_fields' ) );
	}

	/**
	 * Register this plugin's bundled-translations row on the shared screen.
	 *
	 * @param array $fields Field descriptors collected so far.
	 * @return array Field descriptors with this plugin's row appended.
	 */
	public function register_shared_settings_fields( $fields ) {
		$fields[] = array(
			'section'       => 'translations',
			'section_title' => __( 'Translations', 'fair-events' ),
			'id'            => 'fair-events/bundled-translations',
			'type'          => 'checkbox',
			'option'        => Features::OPTION,
			'key'           => 'bundled-translations',
			'label'         => __( 'Fair Events', 'fair-events' ),
			'description'   => __( 'Load .mo/.json files shipped with the plugin instead of relying on WordPress.org language packs. Useful while a locale is below the 90% threshold on translate.wordpress.org or for in-progress strings.', 'fair-events' ),
			'value'         => Features::is_enabled( 'bundled-translations' ),
			'locked'        => Features::is_forced( 'bundled-translations' ),
			'locked_note'   => __( 'Forced by a wp-config constant — change it there.', 'fair-events' ),
		);
		return $fields;
	}

	/**
	 * Load all plugin hooks and functionality
	 *
	 * @return void
	 */
	private function load_hooks() {
		new \FairEvents\Hooks\BlockHooks();
		new \FairEvents\Hooks\CalendarButtonHooks();
		new \FairEvents\Hooks\OpenGraphHooks();
		new \FairEvents\Hooks\OrganizationHooks();
		new \FairEvents\Hooks\AdminBarHooks();
		new \FairEvents\Hooks\CanonicalUrlHooks();
		new \FairEvents\Hooks\DatedViewCanonicalUrlHooks();
		\FairEvents\Hooks\PaymentHooks::init();
		\FairEvents\Hooks\SignupEmailHooks::init();
		\FairEvents\Services\TicketBackfill::init();
		\FairEvents\Services\PurchaseRecovery::init();
		\FairEvents\Notifications\ThankYouDispatcher::init();
		// Records blocked checkout attempts, including WordPress's own
		// rejection of a checkout's nonce before the handler runs (#2583).
		\FairEvents\Services\CheckoutDiagnostics::init();
		\FairEvents\Services\TicketRefunds::init();

		// Clear deleted participants from signups, tickets and transfers. While
		// Fair Events takes payments itself, it also stands in for the
		// Connector on the shared transactions (#2943).
		\FairEventsShared\Participants\CleanupOwner::register( \FairEventsShared\Participants\LinkedRecords::EVENTS );
		\FairEventsShared\Participants\CleanupOwner::register(
			\FairEventsShared\Participants\LinkedRecords::PAYMENTS,
			null,
			array( \FairEvents\Payments\PaymentGateway::class, 'is_standalone' )
		);
	}

	/**
	 * Load and initialize block patterns
	 *
	 * @return void
	 */
	private function load_patterns() {
		$patterns = new \FairEvents\Patterns\Patterns();
		$patterns->init();
	}

	/**
	 * Load and initialize admin pages
	 *
	 * @return void
	 */
	private function load_admin() {
		if ( is_admin() ) {
			$admin = new \FairEvents\Admin\AdminPages();
			$admin->init();
		}
	}

	/**
	 * Load and initialize settings
	 *
	 * @return void
	 */
	private function load_settings() {
		$settings = new \FairEvents\Settings\Settings();
		$settings->init();
	}

	/**
	 * Load and initialize REST API endpoints
	 *
	 * @return void
	 */
	private function load_rest_api() {
		// Core endpoints — always on. Manage-event UI and EventDates schema
		// depend on these; they belong to `core`.
		new \FairEvents\API\DateOptionsEndpoint();
		new \FairEvents\API\UserGroupOptionsEndpoint();

		// Ticket refunds controller (#2469).
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\TicketRefundsController();
				$controller->register_routes();
			}
		);

		// Ticket revocations controller (#2929).
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\TicketRevocationsController();
				$controller->register_routes();
			}
		);

		// Event Dates controller.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\EventDatesController();
				$controller->register_routes();
			}
		);

		// Public events controller — registers `/fair-events/v1/events`,
		// which the core calendar admin page consumes. Despite the
		// "cross-site JSON" framing in the ticket, this is a core endpoint.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\PublicEventsController();
				$controller->register_routes();
			}
		);

		// Categories controller — registers `/fair-events/v1/sources/categories`,
		// used by the Manage Event admin page to create categories on the fly.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\CategoriesController();
				$controller->register_routes();
			}
		);

		// Calendar feed controller — registers `/fair-events/v1/calendar.ics`,
		// a public read-only ICS mirror of the /events feed for subscribing
		// in calendar clients.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\CalendarFeedController();
				$controller->register_routes();
			}
		);

		// Event lookup controller — registers `/fair-events/v1/lookup-url`,
		// used by the Quick Add modal's "From URL" tab to prefill event
		// details from a pasted event page.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\EventLookupController();
				$controller->register_routes();
			}
		);

		if ( Features::is_enabled( 'ticketing' ) ) {
			add_action(
				'rest_api_init',
				function () {
					$controller = new \FairEvents\API\TicketsController();
					$controller->register_routes();
				}
			);

			// Event schedule — the booking status it stores is enforced by
			// ActivitySelection and TicketCapacity whether or not these
			// routes are registered.
			add_action(
				'rest_api_init',
				function () {
					$controller = new \FairEvents\API\EventScheduleController();
					$controller->register_routes();
				}
			);
		}

		// Campaign facts — registers `/fair-events/v1/event-dates/{id}/campaign-facts`,
		// the occurrence and venue facts of an Event Content Studio snapshot.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\CampaignFactsController();
				$controller->register_routes();
			}
		);

		// GetTickets controller — registers the public ticket purchase endpoint.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\GetTicketsController();
				$controller->register_routes();
			}
		);

		// Event statistics — registers `/fair-events/v1/event-dates/{id}/statistics`
		// and its former `/fair-audience/v1/...` path, read from Events
		// records alone. Priority 20 runs after an older Fair Audience's own
		// registration, which the alias then overrides.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\EventStatisticsController();
				$controller->register_routes();
			},
			20
		);

		// Event finance summary — registers
		// `/fair-events/v1/event-dates/{id}/finance-summary`: the Finance
		// tab's sales, costs and net result, for administrators (#2398).
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\EventFinanceSummaryController();
				$controller->register_routes();
			}
		);

		// Payment history migration — registers `/fair-events/v1/payment-history`
		// for administrators: progress, verification, findings and their
		// reconciliation (PAYMENT_HISTORY_MIGRATION.md §8.10).
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\PaymentHistoryController();
				$controller->register_routes();
			}
		);

		// Upgrade readiness — registers `/fair-events/v1/payment-history/upgrade`
		// for administrators: completion evidence, its checklist and the
		// staging verification (PAYMENT_HISTORY_MIGRATION.md §8.17).
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\PaymentHistoryUpgradeController();
				$controller->register_routes();
			}
		);

		// Checkout diagnostics — registers `/fair-events/v1/checkout-diagnostics`
		// for administrators: blocked checkout attempts and their reasons.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\CheckoutDiagnosticsController();
				$controller->register_routes();
			}
		);

		// Venue controller — registers `/fair-events/v1/venues`.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\VenueController();
				$controller->register_routes();
			}
		);

		// Shared signup blocks — registers `/fair-events/v1/shared-signup-blocks`,
		// the blocks shown in every Event Signup form, for administrators.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\SharedSignupBlocksController();
				$controller->register_routes();
			}
		);

		// Default closed-sales patterns — registers
		// `/fair-events/v1/closed-sales-patterns` for administrators.
		add_action(
			'rest_api_init',
			function () {
				$controller = new \FairEvents\API\ClosedSalesPatternsController();
				$controller->register_routes();
			}
		);

		// Mollie's payment notifications, on the Connector's own URL and only
		// while the Connector is absent (#2739).
		if ( \FairEvents\Payments\PaymentGateway::is_standalone() ) {
			add_action(
				'rest_api_init',
				function () {
					$controller = new \FairEvents\API\PaymentWebhookController();
					$controller->register_routes();
				}
			);
		}

		// Mollie connection (#2741) — registers `/fair-events/v1/mollie-connection`.
		if ( Features::is_enabled( 'mollie-connection' ) ) {
			add_action(
				'rest_api_init',
				function () {
					$controller = new \FairEvents\API\MollieConnectionController();
					$controller->register_routes();
				}
			);
		}
	}

	/**
	 * Load frontend pages
	 *
	 * @return void
	 */
	private function load_frontend() {
		\FairEvents\Frontend\RetiredGalleryLinks::init();
		\FairEvents\Frontend\EventDateView::init();
	}

	/**
	 * Load post deletion cleanup hooks
	 *
	 * @return void
	 */
	private function load_post_cleanup() {
		add_action( 'before_delete_post', array( $this, 'cleanup_linked_posts_on_delete' ) );
	}

	/**
	 * Load auto-create event hook for fair_event posts
	 *
	 * @return void
	 */
	private function load_auto_create_event() {
		add_action( 'wp_after_insert_post', array( $this, 'auto_create_event_date' ), 10, 3 );
	}

	/**
	 * Load title sync hook: primary post title → event_date title
	 *
	 * @return void
	 */
	private function load_title_sync() {
		add_action( 'save_post', array( $this, 'sync_title_to_event_date' ), 20, 2 );
	}

	/**
	 * Sync post title to event_date title when the post is the primary linked post
	 *
	 * @param int      $post_id Post ID.
	 * @param \WP_Post $post    Post object.
	 * @return void
	 */
	public function sync_title_to_event_date( $post_id, $post ) {
		if ( defined( 'DOING_AUTOSAVE' ) && DOING_AUTOSAVE ) {
			return;
		}

		if ( wp_is_post_revision( $post_id ) ) {
			return;
		}

		$enabled_post_types = \FairEvents\Settings\Settings::get_enabled_post_types();
		if ( ! in_array( $post->post_type, $enabled_post_types, true ) ) {
			return;
		}

		// Look up the event_date where this post is the primary (event_id = post_id).
		$event_date = \FairEvents\Models\EventDates::get_by_event_id( $post_id );
		if ( ! $event_date ) {
			return;
		}

		// Only sync if this post is the primary post.
		if ( (int) $event_date->event_id !== (int) $post_id ) {
			return;
		}

		\FairEvents\Models\EventDates::update_by_id(
			$event_date->id,
			array( 'title' => $post->post_title )
		);
	}

	/**
	 * Auto-create an event_dates row when a fair_event post is first created
	 *
	 * @param int      $post_id     Post ID.
	 * @param \WP_Post $post        Post object.
	 * @param bool     $update      Whether this is an existing post being updated.
	 * @return void
	 */
	public function auto_create_event_date( $post_id, $post, $update ) {
		// Only for new fair_event posts (not updates).
		if ( $update ) {
			return;
		}

		if ( \FairEvents\PostTypes\Event::POST_TYPE !== $post->post_type ) {
			return;
		}

		\FairEvents\Services\EventDateForPost::ensure( $post_id );
	}

	/**
	 * Clean up junction table when a post is deleted
	 *
	 * If the deleted post was the primary, promotes the next linked post.
	 *
	 * @param int $post_id Post ID being deleted.
	 * @return void
	 *
	 * phpcs:disable WordPress.DB.DirectDatabaseQuery
	 */
	public function cleanup_linked_posts_on_delete( $post_id ) {
		$event_date = \FairEvents\Models\EventDates::get_by_event_id( $post_id );

		if ( ! $event_date ) {
			return;
		}

		// Remove from junction table.
		\FairEvents\Models\EventDates::remove_linked_post_from_all( $post_id );

		// If this was the primary post, promote next linked post.
		if ( (int) $event_date->event_id === (int) $post_id ) {
			$remaining_post_ids = \FairEvents\Models\EventDates::get_linked_post_ids( $event_date->id );

			if ( ! empty( $remaining_post_ids ) ) {
				$new_primary = $remaining_post_ids[0];
				\FairEvents\Models\EventDates::update_by_id(
					$event_date->id,
					array( 'event_id' => $new_primary )
				);
			} else {
				// No more linked posts, clear event_id.
				\FairEvents\Models\EventDates::update_by_id(
					$event_date->id,
					array(
						'event_id'  => null,
						'link_type' => 'none',
					)
				);
			}
		}
	}

	/**
	 * Register custom post types
	 *
	 * @return void
	 */
	public function register_post_types() {
		\FairEvents\PostTypes\Event::register();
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
