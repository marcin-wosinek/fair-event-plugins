<?php
/**
 * Admin Pages for Fair Events Experimental
 *
 * Registers the experimental admin pages (compare events, sources,
 * organizers, team members, Meta, Instagram, WhatsApp and its sharing
 * reminders) as submenus under the fair-events-calendar
 * menu. The experimental
 * settings live in an Experimental tab of the fair-events Settings page; the
 * former standalone settings slug only redirects there.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Admin;

defined( 'WPINC' ) || die;

/**
 * Admin Pages class for registering experimental admin menu pages
 */
class AdminPages {
	/**
	 * Map of page slug => admin page hook name.
	 *
	 * @var array<string,string>
	 */
	private $page_hooks = array();

	/**
	 * Parent menu slug (owned by fair-events).
	 *
	 * @return string
	 */
	private function get_menu_parent_slug() {
		return 'fair-events-calendar';
	}

	/**
	 * Initialize admin pages
	 *
	 * @return void
	 */
	public function init() {
		add_action( 'admin_menu', array( $this, 'register_admin_pages' ) );
		// After Fair Events' own menu reorder (priority 999).
		add_action( 'admin_menu', array( $this, 'place_compare_events_before_sources' ), 1000 );
		add_action( 'admin_menu', array( $this, 'place_organizers_before_settings' ), 1000 );
		// After Organizers, so the two stay in that order before Settings.
		add_action( 'admin_menu', array( $this, 'place_team_members_before_settings' ), 1001 );
		add_action( 'admin_init', array( $this, 'redirect_legacy_organizer_tab' ) );
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue_admin_scripts' ) );
		add_action( 'fair_events_settings_enqueue_assets', array( $this, 'enqueue_settings_tab_assets' ) );
	}

	/**
	 * Register admin menu pages
	 *
	 * @return void
	 */
	public function register_admin_pages() {
		$parent = $this->get_menu_parent_slug();

		// Former standalone settings page (hidden). Kept only so bookmarks
		// redirect to the Experimental tab of the Fair Events Settings page.
		$settings_hook = add_submenu_page(
			'',
			__( 'Experimental Settings', 'fair-events-experimental' ),
			__( 'Experimental Settings', 'fair-events-experimental' ),
			'manage_options',
			'fair-events-experimental-settings',
			'__return_null'
		);
		add_action( 'load-' . $settings_hook, array( $this, 'redirect_legacy_settings_page' ) );

		// Compare events page. Not part of a bundle: it only reads Fair Events'
		// Statistics, so it is registered whether or not Sources is enabled.
		$this->page_hooks['fair-events-compare-events'] = add_submenu_page(
			$parent,
			__( 'Compare events', 'fair-events-experimental' ),
			__( 'Compare events', 'fair-events-experimental' ),
			'manage_options',
			'fair-events-compare-events',
			array( $this, 'render_compare_events_page' )
		);

		// Event Feeds page — `sources` bundle.
		if ( \FairEventsExperimental\Core\Features::is_enabled( 'sources' ) ) {
			$this->page_hooks['fair-events-sources'] = add_submenu_page(
				$parent,
				__( 'Event Feeds', 'fair-events-experimental' ),
				__( 'Event Feeds', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-sources',
				array( $this, 'render_sources_page' )
			);

			$this->page_hooks['fair-events-source-view'] = add_submenu_page(
				'',
				__( 'View Event Feed', 'fair-events-experimental' ),
				__( 'View Event Feed', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-source-view',
				array( $this, 'render_source_view_page' )
			);

			$this->set_hidden_page_title( $this->page_hooks['fair-events-source-view'], __( 'View Event Feed', 'fair-events-experimental' ) );
		}

		// Meta page — `meta-conversions` bundle. Not registered while the
		// bundle is off, so its URL is refused like any unknown page.
		if ( \FairEventsExperimental\Core\Features::is_enabled( 'meta-conversions' ) ) {
			$this->page_hooks['fair-events-meta'] = add_submenu_page(
				$parent,
				__( 'Meta', 'fair-events-experimental' ),
				__( 'Meta', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-meta',
				array( $this, 'render_meta_page' )
			);
		}

		// Instagram page — `instagram` bundle, next to Meta. Not registered
		// while the bundle is off: Fair Audience then manages the connection.
		if ( \FairEventsExperimental\Core\Features::is_enabled( 'instagram' ) ) {
			$this->page_hooks['fair-events-instagram'] = add_submenu_page(
				$parent,
				__( 'Instagram', 'fair-events-experimental' ),
				__( 'Instagram', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-instagram',
				array( $this, 'render_instagram_page' )
			);
		}

		// Organizers page — `organizers` bundle. While it is registered the
		// Settings page has no Organizer tab; while it is not, its URL is
		// refused like any unknown page and Settings keeps that tab.
		if ( \FairEventsExperimental\Core\Plugin::organizers_available() ) {
			$this->page_hooks['fair-events-organizers'] = add_submenu_page(
				$parent,
				__( 'Organizers', 'fair-events-experimental' ),
				__( 'Organizers', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-organizers',
				array( $this, 'render_organizers_page' )
			);
		}

		// Team members page — `team-members` bundle. Not registered while the
		// bundle is off, so its URL is refused like any unknown page.
		if ( \FairEventsExperimental\Core\Plugin::team_members_available() ) {
			$this->page_hooks['fair-events-team-members'] = add_submenu_page(
				$parent,
				__( 'Team members', 'fair-events-experimental' ),
				__( 'Team members', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-team-members',
				array( $this, 'render_team_members_page' )
			);
		}

		// Marketing tasks — `marketing-tasks` bundle with Team members
		// (#2605). Not registered while unavailable, so its URL is refused
		// like any unknown page.
		if ( \FairEventsExperimental\Services\MarketingTasks::available() ) {
			$this->page_hooks['fair-events-marketing-tasks'] = add_submenu_page(
				$parent,
				__( 'Marketing Tasks', 'fair-events-experimental' ),
				__( 'Marketing Tasks', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-marketing-tasks',
				array( $this, 'render_marketing_tasks_page' )
			);
		}

		// Marketing — `marketing-assets` bundle (#2719, #2731). A top-level
		// overview of occasions (promotions not tied to an event) and the
		// event dates that need marketing attention. Not registered while
		// the bundle is off, so its URL is refused like any unknown page.
		if ( \FairEventsExperimental\Core\Plugin::marketing_assets_available() ) {
			$this->page_hooks['fair-events-marketing'] = add_menu_page(
				__( 'Marketing', 'fair-events-experimental' ),
				__( 'Marketing', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-marketing',
				array( $this, 'render_marketing_page' ),
				'dashicons-megaphone',
				58
			);

			// Former Marketing Assets page (hidden), kept so bookmarks reach
			// the overview. Same gate and capability as the overview, so
			// WordPress refuses it to anyone who may not open that page.
			$legacy_marketing_hook = add_submenu_page(
				'',
				__( 'Marketing', 'fair-events-experimental' ),
				__( 'Marketing', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-marketing-assets',
				'__return_null'
			);
			add_action( 'load-' . $legacy_marketing_hook, array( $this, 'redirect_legacy_marketing_assets_page' ) );
		}

		// WhatsApp page — `whatsapp` bundle. The access token lives in
		// Settings → Connectors. Not registered while the bundle is off.
		if ( \FairEventsExperimental\Core\Features::is_enabled( 'whatsapp' ) ) {
			$this->page_hooks['fair-events-whatsapp'] = add_submenu_page(
				$parent,
				__( 'WhatsApp', 'fair-events-experimental' ),
				__( 'WhatsApp', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-whatsapp',
				array( $this, 'render_whatsapp_page' )
			);
		}

		// Sharing reminders (#2136). A Fair Events that shows the feeds in
		// Event notifications (#2579) gets former bookmarks of this page
		// sent there; an older one opens this page from its entry, which it
		// shows only while the page is registered.
		if ( \FairEventsExperimental\Core\Plugin::notifications_host_available() ) {
			$this->page_hooks['fair-events-whatsapp-reminders'] = add_submenu_page(
				'',
				__( 'WhatsApp sharing reminders', 'fair-events-experimental' ),
				__( 'WhatsApp sharing reminders', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-whatsapp-reminders',
				'__return_null'
			);
			add_action(
				'load-' . $this->page_hooks['fair-events-whatsapp-reminders'],
				static function () {
					wp_safe_redirect( admin_url( 'admin.php?page=fair-events-event-notifications' ), 302 );
					exit;
				}
			);
		} elseif ( \FairEventsExperimental\Core\Features::is_enabled( 'whatsapp' ) ) {
			$this->page_hooks['fair-events-whatsapp-reminders'] = add_submenu_page(
				'',
				__( 'WhatsApp sharing reminders', 'fair-events-experimental' ),
				__( 'WhatsApp sharing reminders', 'fair-events-experimental' ),
				'manage_options',
				'fair-events-whatsapp-reminders',
				array( $this, 'render_whatsapp_reminders_page' )
			);
			$this->set_hidden_page_title( $this->page_hooks['fair-events-whatsapp-reminders'], __( 'WhatsApp sharing reminders', 'fair-events-experimental' ) );
			add_action(
				'load-' . $this->page_hooks['fair-events-whatsapp-reminders'],
				static function () {
					// Highlight Event notifications, where the page is opened
					// from. Core's get_admin_page_parent() runs after the
					// parent_file filter and would reset the parent to the
					// hidden menu, so the entry leaves that menu here, once
					// WordPress has checked access to the page.
					global $submenu;
					if ( isset( $submenu[''] ) ) {
						$submenu[''] = array_values( // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
							array_filter(
								$submenu[''],
								static function ( $item ) {
									return 'fair-events-whatsapp-reminders' !== ( $item[2] ?? '' );
								}
							)
						);
					}
					add_filter(
						'parent_file',
						static function () {
							return 'fair-events-calendar';
						}
					);
					add_filter(
						'submenu_file',
						static function () {
							return 'fair-events-event-notifications';
						}
					);
				}
			);
		}
	}

	/**
	 * Keep Compare events immediately before Event Sources in the Events menu.
	 *
	 * Runs after Fair Events' reorder_admin_menu(), which keeps the relative
	 * order of these items but lets other plugins' pages land between them.
	 * Without Sources the page stays where it was registered.
	 *
	 * @return void
	 */
	public function place_compare_events_before_sources() {
		global $submenu;

		$parent = $this->get_menu_parent_slug();
		if ( empty( $submenu[ $parent ] ) ) {
			return;
		}

		$items   = array_values( $submenu[ $parent ] );
		$slugs   = array_column( $items, 2 );
		$compare = array_search( 'fair-events-compare-events', $slugs, true );
		if ( false === $compare || ! in_array( 'fair-events-sources', $slugs, true ) ) {
			return;
		}

		$compare_item = $items[ $compare ];
		unset( $items[ $compare ] );
		$items   = array_values( $items );
		$sources = array_search( 'fair-events-sources', array_column( $items, 2 ), true );
		array_splice( $items, $sources, 0, array( $compare_item ) );

		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Reordering this WordPress menu requires replacing its submenu array.
		$submenu[ $parent ] = $items;
	}

	/**
	 * Keep Organizers immediately before Settings in the Events menu.
	 *
	 * Runs after Fair Events' reorder_admin_menu(), which puts Settings last.
	 * Without the Organizers page, or without Settings, nothing moves.
	 *
	 * @return void
	 */
	public function place_organizers_before_settings() {
		global $submenu;

		$parent = $this->get_menu_parent_slug();
		if ( empty( $submenu[ $parent ] ) ) {
			return;
		}

		$items      = array_values( $submenu[ $parent ] );
		$slugs      = array_column( $items, 2 );
		$organizers = array_search( 'fair-events-organizers', $slugs, true );
		if ( false === $organizers || ! in_array( 'fair-events-settings', $slugs, true ) ) {
			return;
		}

		$organizers_item = $items[ $organizers ];
		unset( $items[ $organizers ] );
		$items    = array_values( $items );
		$settings = array_search( 'fair-events-settings', array_column( $items, 2 ), true );
		array_splice( $items, $settings, 0, array( $organizers_item ) );

		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Reordering this WordPress menu requires replacing its submenu array.
		$submenu[ $parent ] = $items;
	}

	/**
	 * Keep Team members, then Marketing Tasks when registered, immediately
	 * before Settings in the Events menu, after Organizers when that page is
	 * registered too.
	 *
	 * @return void
	 */
	public function place_team_members_before_settings() {
		global $submenu;

		$parent = $this->get_menu_parent_slug();
		if ( empty( $submenu[ $parent ] ) ) {
			return;
		}

		$items = array_values( $submenu[ $parent ] );
		$slugs = array_column( $items, 2 );
		$team  = array_search( 'fair-events-team-members', $slugs, true );
		if ( false === $team || ! in_array( 'fair-events-settings', $slugs, true ) ) {
			return;
		}

		$moved = array( $items[ $team ] );
		unset( $items[ $team ] );
		// Marketing Tasks assigns team members, so it follows them.
		$tasks = array_search( 'fair-events-marketing-tasks', $slugs, true );
		if ( false !== $tasks ) {
			$moved[] = $items[ $tasks ];
			unset( $items[ $tasks ] );
		}
		$items    = array_values( $items );
		$settings = array_search( 'fair-events-settings', array_column( $items, 2 ), true );
		array_splice( $items, $settings, 0, $moved );

		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Reordering this WordPress menu requires replacing its submenu array.
		$submenu[ $parent ] = $items;
	}

	/**
	 * Send the former Settings → Organizer tab URL to the Organizers page
	 * while organizer management is on. Off, the tab is Fair Events' own
	 * single-organizer form again and the URL is left alone. Temporary
	 * (302), as the target depends on the bundle setting.
	 *
	 * @return void
	 */
	public function redirect_legacy_organizer_tab() {
		// phpcs:disable WordPress.Security.NonceVerification.Recommended -- Read-only navigation check.
		$page = isset( $_GET['page'] ) ? sanitize_key( wp_unslash( $_GET['page'] ) ) : '';
		$tab  = isset( $_GET['tab'] ) ? sanitize_key( wp_unslash( $_GET['tab'] ) ) : '';
		// phpcs:enable WordPress.Security.NonceVerification.Recommended

		if ( 'fair-events-settings' !== $page || 'organizer' !== $tab
			|| wp_doing_ajax()
			|| ! current_user_can( 'manage_options' )
			|| ! \FairEventsExperimental\Core\Plugin::organizers_available() ) {
			return;
		}

		wp_safe_redirect( admin_url( 'admin.php?page=fair-events-organizers' ), 302 );
		exit;
	}

	/**
	 * Whether Fair Events can serve the Statistics the comparison charts read.
	 *
	 * Current Fair Events always registers the Statistics route; an older
	 * release gates it behind `is_available()`.
	 *
	 * @return bool
	 */
	private function is_statistics_available() {
		$controller = '\FairEvents\API\EventStatisticsController';

		if ( ! class_exists( $controller ) ) {
			return false;
		}

		return ! method_exists( $controller, 'is_available' ) || $controller::is_available();
	}

	/**
	 * Set the page title for a hidden admin page.
	 *
	 * @param string $hookname  The page hook name returned by add_submenu_page().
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
		$slug = array_search( $hook, $this->page_hooks, true );
		if ( false === $slug ) {
			return;
		}

		// Pages load JS from this plugin's own build directory.
		$exp_url = FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL;
		$exp_dir = FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR;

		switch ( $slug ) {
			case 'fair-events-compare-events':
				$asset_file = include $exp_dir . 'build/admin/compare-events/index.asset.php';
				wp_enqueue_script( 'fair-events-compare-events', $exp_url . 'build/admin/compare-events/index.js', $asset_file['dependencies'], $asset_file['version'], true );
				// Styles imported by the bundle (the comparison charts).
				wp_enqueue_style( 'fair-events-compare-events', $exp_url . 'build/admin/compare-events/index.css', array( 'wp-components' ), $asset_file['version'] );
				wp_localize_script(
					'fair-events-compare-events',
					'fairEventsCompareEventsData',
					array(
						// Without Fair Audience there are no statistics to
						// compare, so the page explains the dependency instead.
						'statisticsAvailable' => $this->is_statistics_available(),
						'manageEventUrl'      => admin_url( 'admin.php?page=fair-events-manage-event' ),
					)
				);
				wp_set_script_translations( 'fair-events-compare-events', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				break;

			case 'fair-events-sources':
				$asset_file = include $exp_dir . 'build/admin/sources/index.asset.php';
				wp_enqueue_script( 'fair-events-sources', $exp_url . 'build/admin/sources/index.js', $asset_file['dependencies'], $asset_file['version'], true );
				wp_localize_script(
					'fair-events-sources',
					'fairEventsSourcesData',
					array(
						'icalUrlTemplate'        => rest_url( 'fair-events/v1/sources/{slug}/ical' ),
						'jsonUrlTemplate'        => rest_url( 'fair-events/v1/sources/{slug}/json' ),
						// Event notifications shows each feed's weekly summary (#2579).
						'summaryInNotifications' => \FairEventsExperimental\Core\Plugin::notifications_host_available(),
					)
				);
				wp_set_script_translations( 'fair-events-sources', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				// The list and shared admin table styles are bundled from fair-events-shared.
				wp_enqueue_style( 'fair-events-sources', $exp_url . 'build/admin/sources/style-index.css', array( 'wp-components' ), $asset_file['version'] );
				break;

			case 'fair-events-source-view':
				$asset_file = include $exp_dir . 'build/admin/source-view/index.asset.php';
				wp_enqueue_script( 'fair-events-source-view', $exp_url . 'build/admin/source-view/index.js', $asset_file['dependencies'], $asset_file['version'], true );
				// The shared calendar styles are bundled from fair-events-shared.
				wp_enqueue_style( 'fair-events-source-view', $exp_url . 'build/admin/source-view/style-index.css', array( 'wp-components' ), $asset_file['version'] );
				// phpcs:ignore WordPress.Security.NonceVerification.Recommended
				$source_id = isset( $_GET['source_id'] ) ? absint( $_GET['source_id'] ) : 0;
				wp_localize_script(
					'fair-events-source-view',
					'fairEventsSourceViewData',
					array(
						'sourceId'               => $source_id,
						'startOfWeek'            => (int) get_option( 'start_of_week', 1 ),
						// The user's admin language for month/weekday names (#2523).
						'locale'                 => determine_locale(),
						'sourcesListUrl'         => admin_url( 'admin.php?page=fair-events-sources' ),
						'icalUrlTemplate'        => rest_url( 'fair-events/v1/sources/{slug}/ical' ),
						'jsonUrlTemplate'        => rest_url( 'fair-events/v1/sources/{slug}/json' ),
						// Event notifications shows each feed's weekly summary (#2579).
						'summaryInNotifications' => \FairEventsExperimental\Core\Plugin::notifications_host_available(),
					)
				);
				wp_set_script_translations( 'fair-events-source-view', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				break;

			case 'fair-events-meta':
				// The calendar test reads this browser's marketing consent
				// the same way event pages do; WP Consent API only loads its
				// script on the front end by itself.
				if ( function_exists( 'wp_consent_api_enqueue_assets' ) ) {
					wp_consent_api_enqueue_assets();
				}
				$asset_file = include $exp_dir . 'build/admin/meta/index.asset.php';
				wp_enqueue_script( 'fair-events-meta', $exp_url . 'build/admin/meta/index.js', $asset_file['dependencies'], $asset_file['version'], true );
				wp_set_script_translations( 'fair-events-meta', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				wp_enqueue_style( 'wp-components' );
				break;

			case 'fair-events-instagram':
				$asset_file = include $exp_dir . 'build/admin/instagram/index.asset.php';
				wp_enqueue_script( 'fair-events-instagram', $exp_url . 'build/admin/instagram/index.js', $asset_file['dependencies'], $asset_file['version'], true );
				wp_set_script_translations( 'fair-events-instagram', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				wp_enqueue_style( 'wp-components' );
				break;

			case 'fair-events-organizers':
				// The logo field picks from the media library.
				wp_enqueue_media();
				$asset_file = include $exp_dir . 'build/admin/organizers/index.asset.php';
				wp_enqueue_script( 'fair-events-organizers', $exp_url . 'build/admin/organizers/index.js', $asset_file['dependencies'], $asset_file['version'], true );
				wp_set_script_translations( 'fair-events-organizers', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				// The list and shared admin table styles are bundled from fair-events-shared.
				wp_enqueue_style( 'fair-events-organizers', $exp_url . 'build/admin/organizers/style-index.css', array( 'wp-components' ), $asset_file['version'] );
				break;

			case 'fair-events-team-members':
				// The portrait field picks from the media library.
				wp_enqueue_media();
				$asset_file = include $exp_dir . 'build/admin/team-members/index.asset.php';
				wp_enqueue_script( 'fair-events-team-members', $exp_url . 'build/admin/team-members/index.js', $asset_file['dependencies'], $asset_file['version'], true );
				wp_localize_script(
					'fair-events-team-members',
					'fairEventsTeamMembersData',
					array( 'manageEventUrl' => admin_url( 'admin.php?page=fair-events-manage-event' ) )
				);
				wp_set_script_translations( 'fair-events-team-members', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				// The list and shared admin table styles are bundled from fair-events-shared.
				wp_enqueue_style( 'fair-events-team-members', $exp_url . 'build/admin/team-members/style-index.css', array( 'wp-components' ), $asset_file['version'] );
				break;

			case 'fair-events-marketing':
				// Occasions use the Media Library picker of the marketing
				// workflow (#2745); an occasion whose import is still pending
				// keeps the browser's file picker of the earlier editor.
				wp_enqueue_media();
				$asset_file = include $exp_dir . 'build/admin/marketing-assets/index.asset.php';
				wp_enqueue_script( 'fair-events-marketing-assets', $exp_url . 'build/admin/marketing-assets/index.js', $asset_file['dependencies'], $asset_file['version'], true );
				wp_localize_script(
					'fair-events-marketing-assets',
					'fairEventsMarketingAssetsData',
					array(
						'teamMembersAvailable' => \FairEventsExperimental\Core\Plugin::team_members_available(),
						'teamMembersUrl'       => \FairEventsExperimental\Core\Plugin::team_members_available() ? admin_url( 'admin.php?page=fair-events-team-members' ) : null,
						'occasionUrlBase'      => home_url( '/' ),
						'occasionQueryVar'     => \FairEventsExperimental\Frontend\MarketingOccasionPage::QUERY_VAR,
						'imageMaxBytes'        => \FairEventsExperimental\Services\MarketingOccasions::IMAGE_MAX_BYTES,
						'imageTypes'           => array_keys( \FairEventsExperimental\Services\MarketingOccasions::IMAGE_TYPES ),
					)
				);
				wp_set_script_translations( 'fair-events-marketing-assets', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				wp_enqueue_style( 'fair-events-marketing-assets', $exp_url . 'build/admin/marketing-assets/style-index.css', array( 'wp-components' ), $asset_file['version'] );
				// The workflow editor's styles, shared with the event Marketing tab.
				wp_enqueue_style( 'fair-events-marketing-occasion-workflow', $exp_url . 'build/admin/marketing-assets/index.css', array( 'fair-events-marketing-assets' ), $asset_file['version'] );
				break;

			case 'fair-events-marketing-tasks':
				$asset_file = include $exp_dir . 'build/admin/marketing-tasks/index.asset.php';
				wp_enqueue_script( 'fair-events-marketing-tasks', $exp_url . 'build/admin/marketing-tasks/index.js', $asset_file['dependencies'], $asset_file['version'], true );
				wp_localize_script(
					'fair-events-marketing-tasks',
					'fairEventsMarketingTasksData',
					array(
						'teamMembersUrl' => admin_url( 'admin.php?page=fair-events-team-members' ),
						'myTasksUrl'     => \FairEventsExperimental\Frontend\MarketingTasksPage::url(),
					)
				);
				wp_set_script_translations( 'fair-events-marketing-tasks', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				// The shared admin table styles are bundled from fair-events-shared.
				wp_enqueue_style( 'fair-events-marketing-tasks', $exp_url . 'build/admin/marketing-tasks/style-index.css', array( 'wp-components' ), $asset_file['version'] );
				break;

			case 'fair-events-whatsapp':
				$asset_file = include $exp_dir . 'build/admin/whatsapp/index.asset.php';
				wp_enqueue_script( 'fair-events-whatsapp', $exp_url . 'build/admin/whatsapp/index.js', $asset_file['dependencies'], $asset_file['version'], true );
				wp_set_script_translations( 'fair-events-whatsapp', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				wp_enqueue_style( 'wp-components' );
				break;

			case 'fair-events-whatsapp-reminders':
				$asset_file = include $exp_dir . 'build/admin/whatsapp-reminders/index.asset.php';
				wp_enqueue_script(
					'fair-events-whatsapp-reminders',
					$exp_url . 'build/admin/whatsapp-reminders/index.js',
					$asset_file['dependencies'],
					$asset_file['version'],
					array(
						'in_footer' => true,
						'strategy'  => 'defer',
					)
				);
				wp_localize_script(
					'fair-events-whatsapp-reminders',
					'fairEventsWhatsAppRemindersData',
					array(
						'notificationsUrl' => admin_url( 'admin.php?page=fair-events-event-notifications' ),
						'teamMembersUrl'   => \FairEventsExperimental\Core\Plugin::team_members_available() ? admin_url( 'admin.php?page=fair-events-team-members' ) : null,
						'sourcesUrl'       => \FairEventsExperimental\Core\Features::is_enabled( 'sources' ) ? admin_url( 'admin.php?page=fair-events-sources' ) : null,
					)
				);
				wp_set_script_translations( 'fair-events-whatsapp-reminders', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
				// The shared admin table styles are bundled from fair-events-shared.
				wp_enqueue_style( 'fair-events-whatsapp-reminders', $exp_url . 'build/admin/whatsapp-reminders/style-index.css', array( 'wp-components' ), $asset_file['version'] );
				break;
		}
	}

	/**
	 * Redirect the former Experimental Settings page to its tab on the
	 * Fair Events Settings page. Temporary (302), so browsers don't cache it
	 * past deactivation or a future URL change.
	 *
	 * @return void
	 */
	public function redirect_legacy_settings_page() {
		wp_safe_redirect( admin_url( 'admin.php?page=fair-events-settings&tab=experimental' ), 302 );
		exit;
	}

	/**
	 * Redirect the former Marketing Assets page to the Marketing overview,
	 * keeping a numeric `occasion` so occasion bookmarks still open it.
	 * Temporary (302), as the target depends on the bundle setting.
	 *
	 * @return void
	 */
	public function redirect_legacy_marketing_assets_page() {
		$args = array( 'page' => 'fair-events-marketing' );
		// phpcs:disable WordPress.Security.NonceVerification.Recommended -- Read-only navigation.
		$occasion = isset( $_GET['occasion'] ) ? sanitize_text_field( wp_unslash( $_GET['occasion'] ) ) : '';
		// phpcs:enable WordPress.Security.NonceVerification.Recommended
		if ( '' !== $occasion && ctype_digit( $occasion ) && (int) $occasion > 0 ) {
			$args['occasion'] = (int) $occasion;
		}

		wp_safe_redirect( add_query_arg( $args, admin_url( 'admin.php' ) ), 302 );
		exit;
	}

	/**
	 * Enqueue the Experimental tab on the fair-events Settings page.
	 *
	 * Declares `fair-events-settings` as a script dependency so the tab's
	 * `addFilter()` call runs before the host bundle mounts.
	 *
	 * @return void
	 */
	public function enqueue_settings_tab_assets() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}

		$asset_file = include FAIR_EVENTS_EXPERIMENTAL_PLUGIN_DIR . 'build/admin/settings/index.asset.php';

		wp_enqueue_script(
			'fair-events-experimental-settings',
			FAIR_EVENTS_EXPERIMENTAL_PLUGIN_URL . 'build/admin/settings/index.js',
			array_merge( $asset_file['dependencies'], array( 'fair-events-settings' ) ),
			$asset_file['version'],
			true
		);

		wp_localize_script(
			'fair-events-experimental-settings',
			'fairEventsExperimentalSettingsData',
			array(
				'features'              => \FairEventsExperimental\Core\Features::all(),
				// Weekly notifications moved to Fair Events; null while the
				// active Fair Events is too old to have the page.
				'eventNotificationsUrl' => defined( 'FAIR_EVENTS_OWNS_EVENT_NOTIFICATIONS' )
					? admin_url( 'admin.php?page=fair-events-event-notifications' )
					: null,
				// Meta settings moved to their own page; null while the
				// bundle is off and the page is not registered.
				'metaUrl'               => \FairEventsExperimental\Core\Features::is_enabled( 'meta-conversions' )
					? admin_url( 'admin.php?page=fair-events-meta' )
					: null,
				// Removes the single Organizer tab (the Organizers page
				// manages every organizer); false keeps Fair Events' own tab.
				'organizersEnabled'     => \FairEventsExperimental\Core\Plugin::organizers_available(),
			)
		);

		wp_set_script_translations( 'fair-events-experimental-settings', 'fair-events-experimental', \FairEventsExperimental\Core\Features::script_translations_path() );
	}

	/**
	 * Render compare events page
	 *
	 * @return void
	 */
	public function render_compare_events_page() {
		?>
		<div id="fair-events-compare-events-root"></div>
		<?php
	}

	/**
	 * Render event sources page
	 *
	 * @return void
	 */
	public function render_sources_page() {
		?>
		<div id="fair-events-sources-root"></div>
		<?php
	}

	/**
	 * Render organizers page
	 *
	 * @return void
	 */
	public function render_organizers_page() {
		?>
		<div id="fair-events-organizers-root"></div>
		<?php
	}

	/**
	 * Render team members page
	 *
	 * @return void
	 */
	public function render_team_members_page() {
		?>
		<div id="fair-events-team-members-root"></div>
		<?php
	}

	/**
	 * Render the Marketing Tasks page.
	 *
	 * @return void
	 */
	public function render_marketing_tasks_page() {
		?>
		<div id="fair-events-marketing-tasks-root"></div>
		<?php
	}

	/**
	 * Render the Marketing overview page.
	 *
	 * @return void
	 */
	public function render_marketing_page() {
		?>
		<div id="fair-events-marketing-assets-root"></div>
		<?php
	}

	/**
	 * Render Meta page
	 *
	 * @return void
	 */
	public function render_meta_page() {
		?>
		<div id="fair-events-meta-root"></div>
		<?php
	}

	/**
	 * Render Instagram page
	 *
	 * @return void
	 */
	public function render_instagram_page() {
		?>
		<div id="fair-events-instagram-root"></div>
		<?php
	}

	/**
	 * Render the WhatsApp sharing reminders page.
	 *
	 * @return void
	 */
	public function render_whatsapp_reminders_page() {
		?>
		<div id="fair-events-whatsapp-reminders-root"></div>
		<?php
	}

	/**
	 * Render WhatsApp page
	 *
	 * @return void
	 */
	public function render_whatsapp_page() {
		?>
		<div id="fair-events-whatsapp-root"></div>
		<?php
	}

	/**
	 * Render source view page
	 *
	 * @return void
	 */
	public function render_source_view_page() {
		?>
		<div id="fair-events-source-view-root"></div>
		<?php
	}
}
