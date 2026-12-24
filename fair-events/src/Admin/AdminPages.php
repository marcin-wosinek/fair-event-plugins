<?php
/**
 * Admin Pages for Fair Events
 *
 * @package FairEvents
 */

namespace FairEvents\Admin;

use FairEvents\Models\EventDates;
use FairEvents\Services\EventCopyService;
use FairEvents\Settings\Settings;
use FairEventsShared\Money;

defined( 'WPINC' ) || die;

/**
 * Admin Pages class for registering admin menu pages
 */
class AdminPages {
	/**
	 * Version of the Event notifications extension points: the
	 * `fair_events_event_notifications_enqueue_assets` action and the
	 * `fairEvents.eventNotifications.whatsapp` script filter. Companion
	 * plugins check that it is defined before moving their screens there.
	 *
	 * @var int
	 */
	const NOTIFICATIONS_EXTENSIONS = 1;

	/**
	 * Map of page slug => admin page hook name, captured at registration.
	 *
	 * WordPress derives admin page hook names from the parent slug, so the
	 * enqueue logic must look them up here rather than hardcoding strings like
	 * `fair_event_page_*` (which break the moment the parent slug changes).
	 *
	 * @var array<string,string>
	 */
	private $page_hooks = array();

	/**
	 * The top-level menu slug all Fair Events pages parent under.
	 *
	 * Single source of truth shared by the submenu registrations, the menu
	 * reorder logic, and internal links — independent of the `fair_event` CPT.
	 *
	 * @return string
	 */
	private function get_menu_parent_slug() {
		return 'fair-events-calendar';
	}

	/**
	 * URL for creating a new event.
	 *
	 * Points at the `fair_event` CPT when it is registered (today's default),
	 * otherwise the first enabled post type's add-new screen.
	 *
	 * @return string
	 */
	private function get_new_event_url() {
		if ( post_type_exists( 'fair_event' ) ) {
			return admin_url( 'post-new.php?post_type=fair_event' );
		}

		foreach ( \FairEvents\Settings\Settings::get_enabled_post_types() as $slug ) {
			if ( post_type_exists( $slug ) ) {
				return admin_url( 'post-new.php?post_type=' . $slug );
			}
		}

		return admin_url( 'post-new.php' );
	}

	/**
	 * Initialize admin pages
	 *
	 * @return void
	 */
	public function init() {
		add_action( 'admin_menu', array( $this, 'register_admin_pages' ) );
		add_action( 'admin_menu', array( $this, 'reorder_admin_menu' ), 999 );
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue_admin_scripts' ) );
		add_action( 'pre_get_posts', array( $this, 'filter_upcoming_events' ) );
		add_filter( 'views_edit-fair_event', array( $this, 'add_upcoming_view_link' ) );
		add_action( 'admin_bar_menu', array( $this, 'add_copy_button_to_admin_bar' ), 100 );
		add_action( 'admin_notices', array( $this, 'render_unverifiable_restrictions_notice' ) );
	}

	/**
	 * Warn administrators that group-restricted ticket types are off sale
	 * because group membership can't be verified (#1298). Shown across
	 * wp-admin for as long as a saved restriction exists without Fair
	 * Audience and Fair Audience Experimental both active.
	 *
	 * @return void
	 */
	public function render_unverifiable_restrictions_notice() {
		if ( ! current_user_can( 'manage_options' )
			|| \FairEvents\Services\GroupMembershipSupport::is_available()
			|| ! \FairEvents\Models\TicketTypeGroupRestriction::exists_any() ) {
			return;
		}

		printf(
			'<div class="notice notice-warning"><p>%s</p></div>',
			esc_html__( 'Some ticket types are limited to members of specific groups, but group membership can\'t be checked because Fair Audience or Fair Audience Experimental is inactive. Those ticket types are hidden from signup forms and can\'t be bought. Their group settings are kept: activate both plugins to sell them to group members again.', 'fair-events' )
		);
	}

	/**
	 * Register admin menu pages
	 *
	 * @return void
	 */
	public function register_admin_pages() {
		$parent = $this->get_menu_parent_slug();

		// Self-owned top-level menu, independent of the fair_event CPT. The
		// landing page is Calendar (works with or without the CPT). add_menu_page
		// auto-creates a first submenu duplicating the parent slug, labelled with
		// the menu title; reorder_admin_menu() relabels it to "Calendar".
		$this->page_hooks['fair-events-calendar'] = add_menu_page(
			__( 'Events Calendar', 'fair-events' ),
			// Not translatable - "Fair Events" is the brand name.
			'Fair Events',
			'edit_posts',
			$parent,
			array( $this, 'render_calendar_page' ),
			'dashicons-calendar-alt',
			'20.1'
		);

		// Calendar landing submenu. Registering a submenu whose slug matches the
		// parent gives the first row a proper "Calendar" label (the add_menu_page
		// entry above is otherwise labelled with the brand name) without creating
		// a second top-level entry. Not captured in $page_hooks: the active hook
		// for this page is the top-level toplevel_page_* from add_menu_page().
		add_submenu_page(
			$parent,
			__( 'Events Calendar', 'fair-events' ),
			__( 'Calendar', 'fair-events' ),
			'edit_posts',
			'fair-events-calendar',
			array( $this, 'render_calendar_page' )
		);

		// All Events page.
		$this->page_hooks['fair-events-all-events'] = add_submenu_page(
			$parent,
			__( 'All Events', 'fair-events' ),
			__( 'All Events', 'fair-events' ),
			'edit_posts',
			'fair-events-all-events',
			array( $this, 'render_all_events_page' )
		);

		// Venues page. Event editors manage the venues their events use;
		// deletion is still gated server-side and in the UI via
		// current_user_can( 'manage_options' ) (see enqueue_admin_scripts()
		// and VenueController::delete_item_permissions_check()).
		$this->page_hooks['fair-events-venues'] = add_submenu_page(
			$parent,
			__( 'Venues', 'fair-events' ),
			__( 'Venues', 'fair-events' ),
			'edit_posts',
			'fair-events-venues',
			array( $this, 'render_venues_page' )
		);

		// Event notifications page: every weekly notification channel.
		$this->page_hooks['fair-events-event-notifications'] = add_submenu_page(
			$parent,
			__( 'Event notifications', 'fair-events' ),
			__( 'Event notifications', 'fair-events' ),
			'manage_options',
			'fair-events-event-notifications',
			array( $this, 'render_event_notifications_page' )
		);

		// Payment history page: payment records to review, their
		// reconciliation and audit trail. Listed once the payment link
		// storage exists.
		if ( \FairEvents\Services\PaymentHistoryCompatibility::storage_available() ) {
			$this->page_hooks['fair-events-payment-history'] = add_submenu_page(
				$parent,
				__( 'Payment history', 'fair-events' ),
				__( 'Payment history', 'fair-events' ),
				'manage_options',
				'fair-events-payment-history',
				array( $this, 'render_payment_history_page' )
			);
		}

		// Checkout diagnostics page: blocked checkout attempts and the
		// protection that rejected each one (#2583).
		$this->page_hooks['fair-events-checkout-diagnostics'] = add_submenu_page(
			$parent,
			__( 'Checkout Diagnostics', 'fair-events' ),
			__( 'Checkout Diagnostics', 'fair-events' ),
			'manage_options',
			'fair-events-checkout-diagnostics',
			array( $this, 'render_checkout_diagnostics_page' )
		);

		// Settings page.
		$this->page_hooks['fair-events-settings'] = add_submenu_page(
			$parent,
			__( 'Fair Events Settings', 'fair-events' ),
			__( 'Settings', 'fair-events' ),
			'manage_options',
			'fair-events-settings',
			array( $this, 'render_settings_page' )
		);

		// Manage Event page (hidden from menu, accessed via calendar).
		$this->page_hooks['fair-events-manage-event'] = add_submenu_page(
			'', // Hidden from menu (empty string instead of null for PHP 8.1+ compatibility).
			__( 'Manage Event', 'fair-events' ),
			__( 'Manage Event', 'fair-events' ),
			'edit_posts',
			'fair-events-manage-event',
			array( $this, 'render_manage_event_page' )
		);

		// Manage Event hidden-page title (always on; the page itself is core).
		$this->set_hidden_page_title( $this->page_hooks['fair-events-manage-event'], __( 'Manage Event', 'fair-events' ) );

		// Event Statistics page (hidden; opened from bookmarks — Manage Event
		// shows the same view inline). Registered even without Fair Audience
		// so old links explain the missing dependency instead of failing.
		$this->page_hooks['fair-events-event-statistics'] = add_submenu_page(
			'',
			__( 'Event Statistics', 'fair-events' ),
			__( 'Event Statistics', 'fair-events' ),
			'manage_options',
			'fair-events-event-statistics',
			array( $this, 'render_event_statistics_page' )
		);

		$this->set_hidden_page_title( $this->page_hooks['fair-events-event-statistics'], __( 'Event Statistics', 'fair-events' ) );

		// Copy Event page (hidden from menu, accessed via event actions).
		$this->page_hooks['fair-events-copy'] = add_submenu_page(
			'',
			__( 'Copy Event', 'fair-events' ),
			__( 'Copy Event', 'fair-events' ),
			'edit_posts',
			'fair-events-copy',
			array( $this, 'render_copy_event_page' )
		);

		$this->set_hidden_page_title( $this->page_hooks['fair-events-copy'], __( 'Copy Event', 'fair-events' ) );
		add_action( 'load-' . $this->page_hooks['fair-events-copy'], array( $this, 'handle_copy_event_submission' ) );
	}

	/**
	 * Handle copy event form submission.
	 *
	 * @return void
	 */
	public function handle_copy_event_submission() {
		// phpcs:ignore WordPress.Security.NonceVerification.Missing
		if ( ! isset( $_POST['copy_event_submit'] ) ) {
			return;
		}

		$copy_page = new CopyEventPage();
		$copy_page->handle_submission();
	}

	/**
	 * Render the copy event page.
	 *
	 * @return void
	 */
	public function render_copy_event_page() {
		$copy_page = new CopyEventPage();
		$copy_page->render();
	}

	/**
	 * Add Copy to the admin bar on an editable event's edit screen.
	 *
	 * @param \WP_Admin_Bar $wp_admin_bar The admin bar object.
	 * @return void
	 */
	public function add_copy_button_to_admin_bar( $wp_admin_bar ) {
		if ( ! is_admin() ) {
			return;
		}

		$screen = get_current_screen();
		if ( ! $screen || 'post' !== $screen->base || ! in_array( $screen->post_type, Settings::get_enabled_post_types(), true ) ) {
			return;
		}

		// phpcs:ignore WordPress.Security.NonceVerification.Recommended
		$post_id = isset( $_GET['post'] ) ? absint( $_GET['post'] ) : 0;
		$post    = $post_id ? get_post( $post_id ) : null;
		if ( ! $post ) {
			return;
		}

		$event_date = EventDates::get_by_event_id( $post_id );
		$copy_url   = $event_date ? EventCopyService::get_copy_url( $event_date->id ) : null;
		if ( ! $copy_url ) {
			return;
		}

		$wp_admin_bar->add_node(
			array(
				'id'    => 'copy-event',
				'title' => __( 'Copy', 'fair-events' ),
				'href'  => $copy_url,
				'meta'  => array( 'title' => __( 'Copy this event', 'fair-events' ) ),
			)
		);
	}

	/**
	 * Set the page title for a hidden admin page.
	 *
	 * Hidden pages (registered with empty parent slug) are not in the submenu array,
	 * so WordPress cannot find their title. This causes $title to be null when
	 * admin-header.php calls strip_tags(), triggering a PHP 8.1+ deprecation warning.
	 *
	 * @param string $hookname The page hook name returned by add_submenu_page().
	 * @param string $page_title The title to set.
	 * @return void
	 */
	private function set_hidden_page_title( $hookname, $page_title ) {
		add_action(
			'load-' . $hookname,
			static function () use ( $page_title ) {
				global $title;
				// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
				$title = $page_title;
			}
		);
	}

	/**
	 * Enqueue admin scripts
	 *
	 * @param string $hook Current admin page hook.
	 * @return void
	 */
	public function enqueue_admin_scripts( $hook ) {
		// Resolve the current page to our slug via the captured hook map, so
		// enqueuing is immune to the parent-derived hook prefix (which differs
		// between CPT-on and CPT-off). Bail on any non-Fair-Events page.
		$slug = array_search( $hook, $this->page_hooks, true );
		if ( false === $slug ) {
			return;
		}

		// Calendar page.
		if ( 'fair-events-calendar' === $slug ) {
			$asset_file = include FAIR_EVENTS_PLUGIN_DIR . 'build/admin/calendar/index.asset.php';

			wp_enqueue_script(
				'fair-events-calendar',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/calendar/index.js',
				$asset_file['dependencies'],
				$asset_file['version'],
				array(
					'in_footer' => true,
					'strategy'  => 'defer',
				)
			);

			wp_enqueue_style(
				'fair-events-calendar',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/calendar/style-index.css',
				array( 'wp-components' ),
				$asset_file['version']
			);

			$calendar_data = array(
				'startOfWeek'    => (int) get_option( 'start_of_week', 1 ),
				// The user's admin language, so month/weekday names match wp-admin (#2523).
				'locale'         => determine_locale(),
				'newEventUrl'    => $this->get_new_event_url(),
				'editEventUrl'   => admin_url( 'post.php?action=edit&post=' ),
				'manageEventUrl' => admin_url( 'admin.php?page=fair-events-manage-event' ),
			);

			// Add participants URL if fair-audience plugin is active.
			if ( defined( 'FAIR_AUDIENCE_PLUGIN_DIR' ) ) {
				$calendar_data['participantsUrl'] = admin_url( 'admin.php?page=fair-audience-event-participants&event_date_id=' );
			}

			wp_localize_script(
				'fair-events-calendar',
				'fairEventsCalendarData',
				$calendar_data
			);

			wp_set_script_translations(
				'fair-events-calendar',
				'fair-events',
				\FairEvents\Core\Features::script_translations_path()
			);

			// Lets extensions add fields to the calendar's Create Event popup.
			do_action( 'fair_events_calendar_enqueue_assets', $hook );

			return;
		}

		// All Events page.
		if ( 'fair-events-all-events' === $slug ) {
			$asset_file = include FAIR_EVENTS_PLUGIN_DIR . 'build/admin/all-events/index.asset.php';

			wp_enqueue_script(
				'fair-events-all-events',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/all-events/index.js',
				$asset_file['dependencies'],
				$asset_file['version'],
				array(
					'in_footer' => true,
					'strategy'  => 'defer',
				)
			);

			wp_localize_script(
				'fair-events-all-events',
				'fairEventsAllEventsData',
				array(
					'manageEventUrl' => admin_url( 'admin.php?page=fair-events-manage-event' ),
					'canDelete'      => current_user_can( 'manage_options' ),
				)
			);

			wp_set_script_translations(
				'fair-events-all-events',
				'fair-events',
				\FairEvents\Core\Features::script_translations_path()
			);

			wp_enqueue_style( 'wp-components' );

			// Enqueue the page's stylesheet when one was emitted by the build.
			$style_file_path = FAIR_EVENTS_PLUGIN_DIR . 'build/admin/all-events/style-index.css';

			if ( file_exists( $style_file_path ) ) {
				wp_enqueue_style(
					'fair-events-all-events',
					FAIR_EVENTS_PLUGIN_URL . 'build/admin/all-events/style-index.css',
					array( 'wp-components' ),
					$asset_file['version']
				);
			}

			return;
		}

		// Venues page.
		if ( 'fair-events-venues' === $slug ) {
			$asset_file = include FAIR_EVENTS_PLUGIN_DIR . 'build/admin/venues/index.asset.php';

			wp_enqueue_script(
				'fair-events-venues',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/venues/index.js',
				$asset_file['dependencies'],
				$asset_file['version'],
				array(
					'in_footer' => true,
					'strategy'  => 'defer',
				)
			);

			wp_localize_script(
				'fair-events-venues',
				'fairEventsVenuesData',
				array(
					// Deletion stays admin-only; the REST API enforces this
					// independently in VenueController::delete_item_permissions_check().
					'canDeleteVenues' => current_user_can( 'manage_options' ),
				)
			);

			wp_set_script_translations(
				'fair-events-venues',
				'fair-events',
				\FairEvents\Core\Features::script_translations_path()
			);

			wp_enqueue_style(
				'fair-events-venues',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/venues/style-index.css',
				array( 'wp-components' ),
				$asset_file['version']
			);
			wp_style_add_data( 'fair-events-venues', 'rtl', 'replace' );
			return;
		}

		// Manage Event page.
		if ( 'fair-events-manage-event' === $slug ) {
			wp_enqueue_media();

			$asset_file = include FAIR_EVENTS_PLUGIN_DIR . 'build/admin/manage-event/index.asset.php';

			// Extensions add tabs with a blocking script depending on this
			// handle; WordPress then keeps this script blocking as well, so
			// their filters are registered before the page mounts.
			wp_enqueue_script(
				'fair-events-manage-event',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/manage-event/index.js',
				$asset_file['dependencies'],
				$asset_file['version'],
				array(
					'in_footer' => true,
					'strategy'  => 'defer',
				)
			);

			// phpcs:ignore WordPress.Security.NonceVerification.Recommended
			$event_date_id = isset( $_GET['event_date_id'] ) ? absint( $_GET['event_date_id'] ) : 0;

			$enabled_slugs      = \FairEvents\Settings\Settings::get_enabled_post_types();
			$enabled_post_types = array();
			foreach ( $enabled_slugs as $slug ) {
				$post_type_object = get_post_type_object( $slug );
				if ( $post_type_object ) {
					$enabled_post_types[] = array(
						'slug'  => $slug,
						'label' => $post_type_object->labels->singular_name,
					);
				}
			}

			$localized_data = array(
				'eventDateId'      => $event_date_id,
				'calendarUrl'      => admin_url( 'admin.php?page=fair-events-calendar' ),
				'manageEventUrl'   => admin_url( 'admin.php?page=fair-events-manage-event' ),
				'enabledPostTypes' => $enabled_post_types,
				// Resolved feature map — React reads this to hide tabs whose
				// bundle is off (mirroring the existing audienceUrl /
				// paymentEntriesUrl conditionals).
				// Extensions (e.g. fair-events-experimental) can merge their
				// feature states into this map via the filter.
				// Base ticketing is always on, so it is set after the filter:
				// an extension cannot hide Prices, List, or Messages.
				'enabledFeatures'  => array_merge(
					apply_filters( 'fair_events_enabled_features_map', \FairEvents\Core\Features::public_map() ),
					array( 'ticketing' => true )
				),
				// Current date in the site timezone (YYYY-MM-DD) for sale-period defaults.
				'siteToday'        => wp_date( 'Y-m-d' ),
			);

			$copy_url = $event_date_id ? EventCopyService::get_copy_url( $event_date_id ) : null;
			if ( $copy_url ) {
				$localized_data['copyEventUrl'] = $copy_url;
			}

			// Audience-dependent URLs require the sibling plugin.
			if ( defined( 'FAIR_AUDIENCE_PLUGIN_DIR' ) ) {
				$localized_data['audienceUrl'] = admin_url( 'admin.php?page=fair-audience-event-participants&event_date_id=' );
			}

			// The Statistics tab mirrors its REST route: administrators only.
			$localized_data['statisticsAvailable'] = current_user_can( 'manage_options' );

			// The Finance tab's purchase payments, from the payment links
			// (PAYMENT_HISTORY_MIGRATION.md §8.15): administrators only.
			$localized_data['purchasePaymentsAvailable'] = current_user_can( 'manage_options' );

			// Fair Finance supplies costs, budgets and accounting entries on the
			// Finance tab. Always present, so the tab can tell it apart from a
			// Fair Payments Connector-only site.
			$finance_active                  = class_exists( 'FairFinance\Core\Plugin' );
			$localized_data['financeActive'] = $finance_active;
			if ( $finance_active ) {
				$localized_data['paymentEntriesUrl'] = admin_url( 'admin.php?page=fair-finance-entries' );
			}
			// Fair Finance's entry routes, and the payer names they carry,
			// are administrators only; the event cash section mirrors that.
			$localized_data['financeManageable'] = $finance_active && current_user_can( 'manage_options' );

			wp_localize_script(
				'fair-events-manage-event',
				'fairEventsManageEventData',
				$localized_data
			);

			// `paymentConfigured` says whether paid tickets can be sold now,
			// by whichever plugin owns payments. `settingsUrl` is where Mollie
			// is connected; it is absent when only the Connector could offer
			// that and it isn't active. `connectorActive` gates links to the
			// Connector's own screens and lists.
			// The constant proves the plugin itself loaded: its classes can
			// still be autoloadable when it is inactive (e.g. through another
			// plugin's or a test double's Composer autoloader).
			$connector_active        = defined( 'FAIR_PAYMENTS_CONNECTOR_VERSION' )
				&& class_exists( '\FairPaymentsConnector\Payment\MolliePaymentHandler' );
			$payment_configured      = \FairEvents\Payments\PaymentGateway::is_configured();
			$payments_connector_data = array(
				'currency'          => Money::site_currency(),
				'connectorActive'   => $connector_active,
				'paymentConfigured' => $payment_configured,
				// Online payments to show: some can be taken, or some exist.
				'paymentsAvailable' => $connector_active || $payment_configured
					|| ( \FairEvents\Services\PaymentHistoryCompatibility::payment_information_available() && \FairEvents\Payments\TransactionStore::has_any() ),
			);

			if ( $connector_active ) {
				$payments_connector_data['settingsUrl'] = admin_url( 'admin.php?page=fair-payments-connector-settings' );
			} elseif ( \FairEvents\Core\Features::is_enabled( 'mollie-connection' ) && \FairEvents\Payments\PaymentGateway::is_standalone() ) {
				$payments_connector_data['settingsUrl'] = admin_url( 'admin.php?page=fair-events-settings&tab=payments' );
			}

			wp_localize_script(
				'fair-events-manage-event',
				'fairPaymentsConnector',
				$payments_connector_data
			);

			wp_set_script_translations(
				'fair-events-manage-event',
				'fair-events',
				\FairEvents\Core\Features::script_translations_path()
			);

			// The Messages tab edits the booking confirmation message with the
			// classic editor (TinyMCE + quicktags); it is a ticketing tab.
			if ( \FairEvents\Core\Features::is_enabled( 'ticketing' ) ) {
				wp_enqueue_editor();
			}

			do_action( 'fair_events_manage_event_enqueue_assets', $hook );

			// Styles imported by the bundle (the Statistics tab's charts).
			wp_enqueue_style(
				'fair-events-manage-event',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/manage-event/index.css',
				array( 'wp-components' ),
				$asset_file['version']
			);
			// The shared admin table (Finance tab's income and expenses list).
			wp_enqueue_style(
				'fair-events-manage-event-tables',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/manage-event/style-index.css',
				array( 'wp-components' ),
				$asset_file['version']
			);
			return;
		}

		// Event Statistics page.
		if ( 'fair-events-event-statistics' === $slug ) {
			$asset_file = include FAIR_EVENTS_PLUGIN_DIR . 'build/admin/event-statistics/index.asset.php';

			wp_enqueue_script(
				'fair-events-event-statistics',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/event-statistics/index.js',
				$asset_file['dependencies'],
				$asset_file['version'],
				array(
					'in_footer' => true,
					'strategy'  => 'defer',
				)
			);

			wp_enqueue_style(
				'fair-events-event-statistics',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/event-statistics/index.css',
				array( 'wp-components' ),
				$asset_file['version']
			);

			// phpcs:ignore WordPress.Security.NonceVerification.Recommended
			$event_date_id = isset( $_GET['event_date_id'] ) ? absint( $_GET['event_date_id'] ) : 0;

			wp_localize_script(
				'fair-events-event-statistics',
				'fairEventsEventStatisticsData',
				array(
					'eventDateId'         => $event_date_id,
					'manageEventUrl'      => admin_url( 'admin.php?page=fair-events-manage-event' ),
					'statisticsAvailable' => current_user_can( 'manage_options' ),
					'paymentHistoryUrl'   => admin_url( 'admin.php?page=fair-events-payment-history' ),
					'allEventsUrl'        => admin_url( 'admin.php?page=fair-events-all-events' ),
				)
			);

			wp_set_script_translations(
				'fair-events-event-statistics',
				'fair-events',
				\FairEvents\Core\Features::script_translations_path()
			);
			return;
		}

		// Payment history page.
		if ( 'fair-events-payment-history' === $slug ) {
			$asset_file = include FAIR_EVENTS_PLUGIN_DIR . 'build/admin/payment-history/index.asset.php';

			wp_enqueue_script(
				'fair-events-payment-history',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/payment-history/index.js',
				$asset_file['dependencies'],
				$asset_file['version'],
				array(
					'in_footer' => true,
					'strategy'  => 'defer',
				)
			);

			wp_enqueue_style(
				'fair-events-payment-history',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/payment-history/index.css',
				array( 'wp-components' ),
				$asset_file['version']
			);

			wp_localize_script(
				'fair-events-payment-history',
				'fairEventsPaymentHistoryData',
				array(
					'manageEventUrl'  => admin_url( 'admin.php?page=fair-events-manage-event' ),
					// Whether payments can link to the Connector's page.
					'connectorActive' => defined( 'FAIR_PAYMENTS_CONNECTOR_VERSION' ),
				)
			);

			wp_set_script_translations(
				'fair-events-payment-history',
				'fair-events',
				\FairEvents\Core\Features::script_translations_path()
			);
			return;
		}

		// Checkout diagnostics page.
		if ( 'fair-events-checkout-diagnostics' === $slug ) {
			$asset_file = include FAIR_EVENTS_PLUGIN_DIR . 'build/admin/checkout-diagnostics/index.asset.php';

			wp_enqueue_script(
				'fair-events-checkout-diagnostics',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/checkout-diagnostics/index.js',
				$asset_file['dependencies'],
				$asset_file['version'],
				array(
					'in_footer' => true,
					'strategy'  => 'defer',
				)
			);

			wp_enqueue_style(
				'fair-events-checkout-diagnostics',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/checkout-diagnostics/style-index.css',
				array( 'wp-components' ),
				$asset_file['version']
			);

			wp_set_script_translations(
				'fair-events-checkout-diagnostics',
				'fair-events',
				\FairEvents\Core\Features::script_translations_path()
			);
			return;
		}

		// Event notifications page.
		if ( 'fair-events-event-notifications' === $slug ) {
			$asset_file = include FAIR_EVENTS_PLUGIN_DIR . 'build/admin/event-notifications/index.asset.php';

			wp_enqueue_script(
				'fair-events-event-notifications',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/event-notifications/index.js',
				$asset_file['dependencies'],
				$asset_file['version'],
				array(
					'in_footer' => true,
					'strategy'  => 'defer',
				)
			);

			wp_enqueue_style(
				'fair-events-event-notifications',
				FAIR_EVENTS_PLUGIN_URL . 'build/admin/event-notifications/style-index.css',
				array( 'wp-components' ),
				$asset_file['version']
			);
			wp_style_add_data( 'fair-events-event-notifications', 'rtl', 'replace' );

			wp_localize_script(
				'fair-events-event-notifications',
				'fairEventsEventNotificationsData',
				array(
					// Event sources are created on a Fair Events Experimental
					// page; null while it is not there.
					'sourcesUrl'           => menu_page_url( 'fair-events-sources', false ) ? admin_url( 'admin.php?page=fair-events-sources' ) : null,
					// An older Fair Events Experimental manages WhatsApp
					// sharing reminders on its own page, registered only
					// while its WhatsApp feature is on. A current one adds
					// its WhatsApp feeds through the action below instead,
					// which hides this entry.
					'whatsappRemindersUrl' => menu_page_url( 'fair-events-whatsapp-reminders', false ) ? admin_url( 'admin.php?page=fair-events-whatsapp-reminders' ) : null,
				)
			);

			// Companion plugins add sections to the page here; their
			// scripts depend on this one, so their filters are added
			// before it mounts.
			do_action( 'fair_events_event_notifications_enqueue_assets', $hook );

			wp_set_script_translations(
				'fair-events-event-notifications',
				'fair-events',
				\FairEvents\Core\Features::script_translations_path()
			);
			return;
		}

		// Settings page (the only remaining slug at this point).
		if ( 'fair-events-settings' !== $slug ) {
			return;
		}

		$asset_file = include FAIR_EVENTS_PLUGIN_DIR . 'build/admin/settings/index.asset.php';

		wp_enqueue_media();

		// As on Manage Event: a blocking extension script depending on this
		// handle makes WordPress keep it blocking too.
		wp_enqueue_script(
			'fair-events-settings',
			FAIR_EVENTS_PLUGIN_URL . 'build/admin/settings/index.js',
			$asset_file['dependencies'],
			$asset_file['version'],
			array(
				'in_footer' => true,
				'strategy'  => 'defer',
			)
		);

		wp_localize_script(
			'fair-events-settings',
			'fairEventsSettingsData',
			array(
				'eventsApiUrl'     => rest_url( 'fair-events/v1/events' ),
				// Settings → Payments (#2741), behind its feature flag.
				'mollieConnection' => \FairEvents\Core\Features::is_enabled( 'mollie-connection' ),
			)
		);

		wp_set_script_translations(
			'fair-events-settings',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		$this->enqueue_shared_signup_blocks_tab();

		// Lets extensions (e.g. fair-events-experimental) register extra
		// settings tabs via the `fairEvents.settings.tabs` JS filter.
		do_action( 'fair_events_settings_enqueue_assets', $hook );

		wp_enqueue_style( 'wp-components' );
	}

	/**
	 * Enqueue the Event Signup settings tab (#2577): a block editor for the
	 * blocks shown in every signup form, with WordPress' text blocks and Fair
	 * Form's question editors, and the default closed-sales patterns (#2672),
	 * whose picker reads synced patterns from the core data store. A
	 * dependant of the host bundle, so its tab is registered before the
	 * Settings app mounts.
	 *
	 * @return void
	 */
	private function enqueue_shared_signup_blocks_tab() {
		$asset_path = FAIR_EVENTS_PLUGIN_DIR . 'build/admin/shared-signup-blocks/index.asset.php';
		if ( ! file_exists( $asset_path ) ) {
			return;
		}
		$asset_file = include $asset_path;

		// Block metadata from block.json (API version, ancestors), as the
		// post editor provides it (wp-admin/edit-form-blocks.php).
		wp_add_inline_script(
			'wp-blocks',
			sprintf( 'wp.blocks.unstable__bootstrapServerSideBlockDefinitions( %s );', wp_json_encode( get_block_editor_server_block_settings() ) ),
			'after'
		);

		// Fair Form registers each question block with its own editor
		// script and styles; the post editor would load them for us.
		$form_scripts = array();
		$form_styles  = array();
		foreach ( \WP_Block_Type_Registry::get_instance()->get_all_registered() as $name => $block_type ) {
			if ( 0 !== strpos( $name, 'fair-form/' ) ) {
				continue;
			}
			$form_scripts = array_merge( $form_scripts, (array) $block_type->editor_script_handles );
			$form_styles  = array_merge( $form_styles, (array) $block_type->editor_style_handles, (array) $block_type->style_handles );
		}
		// A dependency that isn't registered here (core's wp-block-button
		// style isn't, in admin) would drop the whole stylesheet.
		$form_styles = array_filter(
			$form_styles,
			static function ( $handle ) {
				return wp_style_is( $handle, 'registered' );
			}
		);

		wp_enqueue_script(
			'fair-events-shared-signup-blocks',
			FAIR_EVENTS_PLUGIN_URL . 'build/admin/shared-signup-blocks/index.js',
			array_values( array_unique( array_merge( $asset_file['dependencies'], array( 'fair-events-settings', 'wp-block-library', 'wp-format-library', 'wp-core-data' ), $form_scripts ) ) ),
			$asset_file['version'],
			true
		);
		wp_set_script_translations(
			'fair-events-shared-signup-blocks',
			'fair-events',
			\FairEvents\Core\Features::script_translations_path()
		);

		wp_enqueue_style(
			'fair-events-shared-signup-blocks',
			FAIR_EVENTS_PLUGIN_URL . 'build/admin/shared-signup-blocks/style-index.css',
			array_values( array_unique( array_merge( array( 'wp-components', 'wp-block-editor', 'wp-edit-blocks', 'wp-format-library' ), $form_styles ) ) ),
			$asset_file['version']
		);
	}

	/**
	 * Render settings page
	 *
	 * @return void
	 */
	public function render_settings_page() {
		?>
		<div id="fair-events-settings-root"></div>
		<?php
	}

	/**
	 * Render the event notifications page
	 *
	 * @return void
	 */
	public function render_event_notifications_page() {
		?>
		<div id="fair-events-event-notifications-root"></div>
		<?php
	}

	/**
	 * Render calendar page
	 *
	 * @return void
	 */
	public function render_calendar_page() {
		?>
		<div id="fair-events-calendar-root"></div>
		<?php
	}

	/**
	 * Render all events page
	 *
	 * @return void
	 */
	public function render_all_events_page() {
		?>
		<div id="fair-events-all-events-root"></div>
		<?php
	}

	/**
	 * Render venues page
	 *
	 * @return void
	 */
	public function render_venues_page() {
		?>
		<div id="fair-events-venues-root"></div>
		<?php
	}

	/**
	 * Render manage event page
	 *
	 * @return void
	 */
	public function render_manage_event_page() {
		$manage_event_page = new ManageEventPage();
		$manage_event_page->render();
	}

	/**
	 * Render the event statistics page.
	 *
	 * @return void
	 */
	public function render_event_statistics_page() {
		?>
		<div id="fair-events-event-statistics-root"></div>
		<?php
	}

	/**
	 * Render the payment history page.
	 *
	 * @return void
	 */
	public function render_payment_history_page() {
		?>
		<div id="fair-events-payment-history-root"></div>
		<?php
	}

	/**
	 * Render the checkout diagnostics page
	 *
	 * @return void
	 */
	public function render_checkout_diagnostics_page() {
		?>
		<div id="fair-events-checkout-diagnostics-root"></div>
		<?php
	}

	/**
	 * Reorder admin menu: Calendar first, Settings last
	 *
	 * @return void
	 */
	public function reorder_admin_menu() {
		global $submenu;

		$parent_slug = $this->get_menu_parent_slug();

		if ( ! isset( $submenu[ $parent_slug ] ) ) {
			return;
		}

		// Find special items.
		$calendar_item   = null;
		$calendar_key    = null;
		$all_events_item = null;
		$all_events_key  = null;
		$settings_item   = null;
		$settings_key    = null;

		foreach ( $submenu[ $parent_slug ] as $key => $item ) {
			if ( isset( $item[2] ) ) {
				if ( 'fair-events-calendar' === $item[2] ) {
					$calendar_item = $item;
					$calendar_key  = $key;
				} elseif ( 'fair-events-all-events' === $item[2] ) {
					$all_events_item = $item;
					$all_events_key  = $key;
				} elseif ( 'fair-events-settings' === $item[2] ) {
					$settings_item = $item;
					$settings_key  = $key;
				}
			}
		}

		// Remove items we want to reposition.
		if ( null !== $calendar_key ) {
			unset( $submenu[ $parent_slug ][ $calendar_key ] );
		}
		if ( null !== $all_events_key ) {
			unset( $submenu[ $parent_slug ][ $all_events_key ] );
		}
		if ( null !== $settings_key ) {
			unset( $submenu[ $parent_slug ][ $settings_key ] );
		}

		// Re-index the remaining items.
		$remaining_items = array_values( $submenu[ $parent_slug ] );

		// Build the new menu order.
		$new_submenu = array();

		// 1. Calendar first
		if ( $calendar_item ) {
			$new_submenu[] = $calendar_item;
		}

		// 2. All Events right after Calendar
		if ( $all_events_item ) {
			$new_submenu[] = $all_events_item;
		}

		// 3. Add remaining items
		foreach ( $remaining_items as $item ) {
			$new_submenu[] = $item;
		}

		// 4. Settings last
		if ( $settings_item ) {
			$new_submenu[] = $settings_item;
		}

		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Reordering this WordPress menu requires replacing its submenu array.
		$submenu[ $parent_slug ] = $new_submenu;
	}

	/**
	 * Add "Upcoming" link to the post list views bar
	 *
	 * @param array $views Existing views.
	 * @return array Modified views.
	 */
	public function add_upcoming_view_link( $views ) {
		$url = admin_url( 'edit.php?post_type=fair_event&upcoming=1' );

		// phpcs:ignore WordPress.Security.NonceVerification.Recommended
		$is_current = isset( $_GET['upcoming'] ) && '1' === $_GET['upcoming'];
		$class      = $is_current ? 'current' : '';

		$views['upcoming'] = sprintf(
			'<a href="%s" class="%s">%s</a>',
			esc_url( $url ),
			esc_attr( $class ),
			esc_html__( 'Upcoming', 'fair-events' )
		);

		return $views;
	}

	/**
	 * Filter events to show only upcoming ones via custom table JOIN
	 *
	 * @param \WP_Query $query The query object.
	 * @return void
	 *
	 * phpcs:disable WordPress.DB.DirectDatabaseQuery
	 */
	public function filter_upcoming_events( $query ) {
		// Only on admin, main query, for fair_event post type.
		if ( ! is_admin() || ! $query->is_main_query() || 'fair_event' !== $query->get( 'post_type' ) ) {
			return;
		}

		// Check if upcoming filter is active.
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended
		if ( ! isset( $_GET['upcoming'] ) || '1' !== $_GET['upcoming'] ) {
			return;
		}

		add_filter( 'posts_clauses', array( $this, 'upcoming_events_clauses' ) );
	}

	/**
	 * Modify query clauses for upcoming events filter
	 *
	 * @param array $clauses Query clauses.
	 * @return array Modified clauses.
	 *
	 * phpcs:disable WordPress.DB.DirectDatabaseQuery
	 */
	public function upcoming_events_clauses( $clauses ) {
		global $wpdb;

		$table_name  = $wpdb->prefix . 'fair_event_dates';
		$posts_table = $wpdb->prefix . 'fair_event_date_posts';

		$current_datetime = current_time( 'mysql' );

		// JOIN via direct event_id OR junction table.
		$clauses['join'] .= " LEFT JOIN {$table_name} AS fed_upcoming ON ({$wpdb->posts}.ID = fed_upcoming.event_id AND fed_upcoming.occurrence_type IN ('single', 'master'))";
		$clauses['join'] .= " LEFT JOIN {$posts_table} AS fedp_upcoming ON {$wpdb->posts}.ID = fedp_upcoming.post_id";
		$clauses['join'] .= " LEFT JOIN {$table_name} AS fed2_upcoming ON (fedp_upcoming.event_date_id = fed2_upcoming.id AND fed2_upcoming.occurrence_type IN ('single', 'master'))";

		// WHERE: the date is upcoming (from either join path).
		list( $direct_sql, $direct_args ) = \FairEvents\Helpers\EventTimingSql::upcoming( 'fed_upcoming', $current_datetime );
		list( $linked_sql, $linked_args ) = \FairEvents\Helpers\EventTimingSql::upcoming( 'fed2_upcoming', $current_datetime );
		$clauses['where']                .= $wpdb->prepare(
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- EventTimingSql fragments over fixed aliases hold the placeholders, values bound below.
			" AND ( ( fed_upcoming.id IS NOT NULL AND {$direct_sql} ) OR ( fed_upcoming.id IS NULL AND {$linked_sql} ) )",
			array_merge( $direct_args, $linked_args )
		);

		// ORDER BY start date and time.
		$clauses['orderby'] = 'COALESCE(fed_upcoming.start_date, fed2_upcoming.start_date) ASC, COALESCE(fed_upcoming.start_time, fed2_upcoming.start_time) ASC';

		// Remove this filter after first use.
		remove_filter( 'posts_clauses', array( $this, 'upcoming_events_clauses' ), 10 );

		return $clauses;
	}
}
