<?php
/**
 * Admin Hooks
 *
 * @package FairAudience
 */

namespace FairAudience\Admin;

use FairAudience\Database\ConsentRepository;

defined( 'WPINC' ) || die;

/**
 * Admin hooks for menu and script registration.
 */
class AdminHooks {

	/**
	 * Most participants the notice about unlogged withdrawals names.
	 */
	private const NAMED_WITHDRAWALS = 5;

	/**
	 * Hidden submenu pages configuration.
	 *
	 * WordPress can't find hidden pages (empty parent slug) in the menu structure,
	 * causing PHP 8.1+ deprecation warnings. This configuration is used to:
	 * - Register the pages
	 * - Set proper titles to prevent strip_tags() warnings
	 * - Set parent_file/submenu_file to prevent null value warnings
	 *
	 * @var array<string, array{title: string, callback: string}>
	 */
	private const HIDDEN_PAGES = array(
		'fair-audience-event-participants' => array(
			'title'    => 'Event Participants',
			'callback' => 'render_event_participants_page',
		),
		'fair-audience-participant-detail' => array(
			'title'    => 'Participant Detail',
			'callback' => 'render_participant_detail_page',
		),
	);

	/**
	 * Constructor.
	 */
	public function __construct() {
		add_action( 'admin_menu', array( $this, 'register_admin_menu' ) );
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue_admin_scripts' ) );
		add_action( 'current_screen', array( $this, 'set_title_for_hidden_pages' ) );
		add_action( 'admin_notices', array( $this, 'render_outdated_companion_notice' ) );
		add_action( 'admin_notices', array( $this, 'render_unlogged_withdrawals_notice' ) );
		add_filter( 'parent_file', array( $this, 'fix_parent_file_for_hidden_pages' ) );
		add_filter( 'submenu_file', array( $this, 'fix_submenu_file_for_hidden_pages' ), 10, 2 );

		// Register the Audience tab on fair-events' manage-event page via
		// its tab-registry filter, rather than fair-events importing this
		// bundle directly. See enqueue_manage_event_audience_tab_assets()
		// for the dependency ordering that avoids a first-render flicker.
		add_action( 'fair_events_manage_event_enqueue_assets', array( $this, 'enqueue_manage_event_audience_tab_assets' ) );
	}

	/**
	 * Check if current page is a hidden page.
	 *
	 * `$plugin_page` is null on admin screens that aren't plugin pages, and
	 * a null array offset is deprecated in PHP 8.5.
	 *
	 * @return bool True if current page is hidden.
	 */
	private function is_hidden_page(): bool {
		global $plugin_page;
		return is_string( $plugin_page ) && isset( self::HIDDEN_PAGES[ $plugin_page ] );
	}

	/**
	 * Fix parent_file for hidden submenu pages to prevent PHP 8.1+ deprecation warnings.
	 *
	 * @param string|null $parent_file The parent file.
	 * @return string The parent file (never null).
	 */
	public function fix_parent_file_for_hidden_pages( $parent_file ) {
		if ( $this->is_hidden_page() ) {
			return 'fair-audience';
		}
		return $parent_file ?? '';
	}

	/**
	 * Fix submenu_file for hidden submenu pages to prevent PHP 8.1+ deprecation warnings.
	 *
	 * @param string|null $submenu_file The submenu file.
	 * @param string      $parent_file  The parent file.
	 * @return string The submenu file (never null).
	 */
	public function fix_submenu_file_for_hidden_pages( $submenu_file, $parent_file ) {
		global $plugin_page;

		if ( $this->is_hidden_page() ) {
			return $plugin_page;
		}
		return $submenu_file ?? '';
	}

	/**
	 * Set the admin page title for hidden pages to prevent PHP 8.1+ deprecation warnings.
	 */
	public function set_title_for_hidden_pages() {
		global $plugin_page, $title;

		if ( $this->is_hidden_page() && empty( $title ) ) {
			$title = __( self::HIDDEN_PAGES[ $plugin_page ]['title'], 'fair-audience' );
		}
	}

	/**
	 * Register a hidden submenu page using the HIDDEN_PAGES configuration.
	 *
	 * @param string $menu_slug The menu slug for the hidden page.
	 */
	private function register_hidden_page( string $menu_slug ): void {
		if ( ! isset( self::HIDDEN_PAGES[ $menu_slug ] ) ) {
			return;
		}

		$config = self::HIDDEN_PAGES[ $menu_slug ];
		$title  = __( $config['title'], 'fair-audience' );

		add_submenu_page(
			'', // Hidden from menu.
			$title,
			$title,
			'manage_options',
			$menu_slug,
			array( $this, $config['callback'] )
		);
	}

	/**
	 * Register admin menu pages.
	 */
	public function register_admin_menu() {
		// Main menu page - All Participants.
		// Activity Timeline moved to the fair-audience-experimental companion.
		add_menu_page(
			__( 'Fair Audience', 'fair-audience' ),
			__( 'Fair Audience', 'fair-audience' ),
			'manage_options',
			'fair-audience',
			array( $this, 'render_all_participants_page' ),
			'dashicons-groups',
			'20.3'
		);

		// Override first submenu item label (same slug as parent).
		add_submenu_page(
			'fair-audience',
			__( 'All Participants', 'fair-audience' ),
			__( 'All Participants', 'fair-audience' ),
			'manage_options',
			'fair-audience',
			array( $this, 'render_all_participants_page' )
		);

		// Submenu page - By Event.
		add_submenu_page(
			'fair-audience',
			__( 'By Event', 'fair-audience' ),
			__( 'By Event', 'fair-audience' ),
			'manage_options',
			'fair-audience-by-event',
			array( $this, 'render_events_list_page' )
		);

		// Hidden submenu page - Event Participants.
		$this->register_hidden_page( 'fair-audience-event-participants' );

		// Hidden submenu page - Participant Detail.
		$this->register_hidden_page( 'fair-audience-participant-detail' );

		// Submenu page - Custom Mail. An outdated companion still registers
		// this page itself; a notice says how to resolve that.
		if ( ! \FairAudience\Services\CustomMailFeatures::outdated_companion_active() ) {
			add_submenu_page(
				'fair-audience',
				__( 'Custom Mail', 'fair-audience' ),
				__( 'Custom Mail', 'fair-audience' ),
				'manage_options',
				'fair-audience-custom-mail',
				array( $this, 'render_custom_mail_page' )
			);
		}

		// Submenu page - Weekly Digest. The weekly email is managed in Fair
		// Events; this entry only leads there. It stays while Fair Events is
		// inactive on a site that used the email, to say what is missing.
		if ( class_exists( 'FairEvents\Core\Plugin' ) || \FairAudience\Services\WeeklyDigestMailer::is_configured() ) {
			$weekly_digest_hook = add_submenu_page(
				'fair-audience',
				__( 'Weekly Digest', 'fair-audience' ),
				__( 'Weekly Digest', 'fair-audience' ),
				'manage_options',
				'fair-audience-weekly-digest',
				array( $this, 'render_weekly_digest_page' )
			);
			add_action( 'load-' . $weekly_digest_hook, array( $this, 'redirect_weekly_digest_page' ) );
		}

		// Submenu page - Settings.
		add_submenu_page(
			'fair-audience',
			__( 'Settings', 'fair-audience' ),
			__( 'Settings', 'fair-audience' ),
			'manage_options',
			'fair-audience-settings',
			array( $this, 'render_settings_page' )
		);
	}

	/**
	 * Render All Participants page.
	 */
	public function render_all_participants_page() {
		$page = new AllParticipantsPage();
		$page->render();
	}

	/**
	 * Render Events List page.
	 */
	public function render_events_list_page() {
		$page = new EventsListPage();
		$page->render();
	}

	/**
	 * Render Event Participants page.
	 */
	public function render_event_participants_page() {
		$page = new EventParticipantsPage();
		$page->render();
	}

	/**
	 * Render Participant Detail page.
	 */
	public function render_participant_detail_page() {
		$page = new ParticipantDetailPage();
		$page->render();
	}

	/**
	 * Render Custom Mail page.
	 */
	public function render_custom_mail_page() {
		$page = new CustomMailPage();
		$page->render();
	}

	/**
	 * Tell administrators that an outdated companion plugin keeps Custom Mail
	 * out of Fair Audience, on the Fair Audience screens.
	 */
	public function render_outdated_companion_notice() {
		if ( ! current_user_can( 'manage_options' ) || ! \FairAudience\Services\CustomMailFeatures::outdated_companion_active() ) {
			return;
		}

		$screen = get_current_screen();
		if ( ! $screen || false === strpos( $screen->id, 'fair-audience' ) ) {
			return;
		}

		printf(
			'<div class="notice notice-warning"><p>%s</p></div>',
			esc_html__( 'Custom Mail is now part of Fair Audience. Update Fair Audience Experimental to its latest version, or deactivate it, to send emails to event participants from Fair Audience.', 'fair-audience' )
		);
	}

	/**
	 * Tell administrators which mailing withdrawals still miss their consent
	 * log entry, on the Dashboard and the Fair Audience screens.
	 *
	 * Read from the profiles every time, so the notice is gone once the
	 * entries are written or the person is anonymized.
	 */
	public function render_unlogged_withdrawals_notice() {
		$screen = current_user_can( 'manage_options' ) ? get_current_screen() : null;
		if ( ! $screen || ( 'dashboard' !== $screen->id && false === strpos( $screen->id, 'fair-audience' ) ) ) {
			return;
		}

		$consent = new ConsentRepository();
		$people  = $consent->get_unlogged_participants( self::NAMED_WITHDRAWALS );
		if ( ! $people ) {
			return;
		}

		$count  = max( count( $people ), $consent->count_unlogged_participants() );
		$others = $count - count( $people );

		echo '<div class="notice notice-warning"><p>';
		echo esc_html(
			sprintf(
				/* translators: %d: number of participants */
				_n(
					'%d participant withdrew from your mailing, but the record of it could not be saved yet. They no longer receive the mailing. Fair Audience keeps trying to save the record.',
					'%d participants withdrew from your mailing, but the records of it could not be saved yet. They no longer receive the mailing. Fair Audience keeps trying to save the records.',
					$count,
					'fair-audience'
				),
				$count
			)
		);
		echo '</p><ul class="ul-disc">';
		foreach ( $people as $person ) {
			printf(
				'<li><a href="%1$s">%2$s</a></li>',
				esc_url( admin_url( 'admin.php?page=fair-audience-participant-detail&participant_id=' . (int) $person['id'] ) ),
				esc_html( trim( $person['name'] . ' ' . $person['surname'] ) )
			);
		}
		if ( $others > 0 ) {
			/* translators: %d: number of further participants */
			echo '<li>' . esc_html( sprintf( _n( 'and %d more', 'and %d more', $others, 'fair-audience' ), $others ) ) . '</li>';
		}
		echo '</ul></div>';
	}

	/**
	 * Render Settings page.
	 */
	public function render_settings_page() {
		$page = new SettingsPage();
		$page->render();
	}

	/**
	 * Send the former Weekly Digest page to Event notifications in Fair Events.
	 *
	 * Temporary (302), so browsers don't cache it past a deactivation.
	 */
	public function redirect_weekly_digest_page() {
		$url = \FairAudience\Services\WeeklyDigestMailer::management_url();
		if ( $url ) {
			wp_safe_redirect( $url, 302 );
			exit;
		}
	}

	/**
	 * Render the Weekly Digest page: shown only while Fair Events cannot
	 * manage the weekly email.
	 */
	public function render_weekly_digest_page() {
		$page = new WeeklyDigestPage();
		$page->render();
	}

	/**
	 * Enqueue admin scripts.
	 *
	 * @param string $hook Page hook.
	 */
	public function enqueue_admin_scripts( $hook ) {
		$plugin_dir = plugin_dir_path( dirname( __DIR__ ) );

		// All Participants page (also the toplevel Fair Audience menu page).
		if ( 'toplevel_page_fair-audience' === $hook || 'fair-audience_page_fair-audience-all-participants' === $hook ) {
			$this->enqueue_page_script( 'all-participants', $plugin_dir );

			wp_localize_script(
				'fair-audience-all-participants',
				'fairAudienceAllParticipantsData',
				array(
					'participantsUrl' => admin_url( 'admin.php?page=fair-audience-event-participants&event_date_id=' ),
				)
			);
		}

		// Events List page.
		if ( 'fair-audience_page_fair-audience-by-event' === $hook ) {
			$this->enqueue_page_script( 'events-list', $plugin_dir );
		}

		// Event Participants page.
		if ( 'admin_page_fair-audience-event-participants' === $hook ) {
			$this->enqueue_page_script( 'event-participants', $plugin_dir );
		}

		// Participant Detail page.
		if ( 'admin_page_fair-audience-participant-detail' === $hook ) {
			$this->enqueue_page_script( 'participant-detail', $plugin_dir );
		}

		// Custom Mail page.
		if ( 'fair-audience_page_fair-audience-custom-mail' === $hook
			&& ! \FairAudience\Services\CustomMailFeatures::outdated_companion_active() ) {
			wp_enqueue_editor();
			$this->enqueue_page_script( 'custom-mail', $plugin_dir );

			wp_localize_script(
				'fair-audience-custom-mail',
				'fairAudienceCustomMailData',
				\FairAudience\Services\CustomMailFeatures::for_script()
			);
		}

		// Settings page.
		if ( 'fair-audience_page_fair-audience-settings' === $hook ) {
			$this->enqueue_page_script( 'settings', $plugin_dir );
			wp_localize_script(
				'fair-audience-settings',
				'fairAudienceSettingsData',
				array(
					// Set while Fair Events Experimental manages the
					// Instagram connection: the tab links there instead.
					'instagramPageUrl'  => \FairAudience\Settings\InstagramCredentials::managed_elsewhere_url(),
					// Where to turn Instagram on, when Fair Events
					// Experimental is active: connecting happens there.
					'instagramSetupUrl' => class_exists( '\FairEventsExperimental\Instagram\Connection' ) ? admin_url( 'admin.php?page=fair-events-settings&tab=experimental' ) : null,
				)
			);
		}
	}

	/**
	 * Enqueue page script.
	 *
	 * @param string $page_name  Page name.
	 * @param string $plugin_dir Plugin directory path.
	 */
	private function enqueue_page_script( $page_name, $plugin_dir ) {
		$asset_file = $plugin_dir . "build/admin/{$page_name}/index.asset.php";

		if ( file_exists( $asset_file ) ) {
			$asset_data = include $asset_file;

			wp_enqueue_script(
				"fair-audience-{$page_name}",
				plugin_dir_url( dirname( __DIR__ ) ) . "build/admin/{$page_name}/index.js",
				$asset_data['dependencies'],
				$asset_data['version'],
				array(
					'in_footer' => true,
					'strategy'  => 'defer',
				)
			);

			wp_set_script_translations(
				"fair-audience-{$page_name}",
				'fair-audience',
				\FairAudience\Core\Features::script_translations_path()
			);

			wp_enqueue_style( 'wp-components' );

			$style_file = $plugin_dir . "build/admin/{$page_name}/style-index.css";
			if ( file_exists( $style_file ) ) {
				wp_enqueue_style(
					"fair-audience-{$page_name}",
					plugin_dir_url( dirname( __DIR__ ) ) . "build/admin/{$page_name}/style-index.css",
					array( 'wp-components' ),
					$asset_data['version']
				);
			}
		}
	}

	/**
	 * Enqueue the Audience tab bundle on the fair-events manage-event page.
	 *
	 * Declares `fair-events-manage-event` as a script dependency so its
	 * `addFilter()` call runs before the host bundle's `domReady()` mount,
	 * avoiding a first-render flicker where the tab pops in late.
	 *
	 * Stays a blocking footer script on purpose. Deferred scripts run once the
	 * document is already interactive, where `domReady()` fires immediately:
	 * a deferred host would mount before this bundle's filter is registered.
	 * A blocking dependent also makes WordPress keep the host blocking, so the
	 * two keep their order.
	 *
	 * @return void
	 */
	public function enqueue_manage_event_audience_tab_assets() {
		$plugin_dir = plugin_dir_path( dirname( __DIR__ ) );
		$asset_file = include $plugin_dir . 'build/admin/manage-event-audience-tab/index.asset.php';

		wp_enqueue_script(
			'fair-audience-manage-event-audience-tab',
			plugin_dir_url( dirname( __DIR__ ) ) . 'build/admin/manage-event-audience-tab/index.js',
			array_merge( $asset_file['dependencies'], array( 'fair-events-manage-event' ) ),
			$asset_file['version'],
			true
		);

		$style_file = $plugin_dir . 'build/admin/manage-event-audience-tab/style-index.css';
		if ( file_exists( $style_file ) ) {
			wp_enqueue_style(
				'fair-audience-manage-event-audience-tab',
				plugin_dir_url( dirname( __DIR__ ) ) . 'build/admin/manage-event-audience-tab/style-index.css',
				array( 'wp-components' ),
				$asset_file['version']
			);
		}

		wp_set_script_translations(
			'fair-audience-manage-event-audience-tab',
			'fair-audience',
			\FairAudience\Core\Features::script_translations_path()
		);
	}
}
