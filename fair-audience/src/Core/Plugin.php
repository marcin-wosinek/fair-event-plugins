<?php
/**
 * Core Plugin Class
 *
 * @package FairAudience
 */

namespace FairAudience\Core;

defined( 'ABSPATH' ) || die;

/**
 * Main plugin class (singleton).
 */
class Plugin {

	/**
	 * Singleton instance.
	 *
	 * @var Plugin|null
	 */
	private static $instance = null;

	/**
	 * Get singleton instance.
	 *
	 * @return Plugin
	 */
	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	/**
	 * Private constructor to prevent direct instantiation.
	 */
	private function __construct() {
		// Private constructor.
	}

	/**
	 * Initialize the plugin.
	 */
	public function init() {
		// On a site that never finished the payment history migration this
		// version starts nothing (PAYMENT_HISTORY_MIGRATION.md §8.17).
		if ( ! \FairAudience\Services\EventsUpgradeGate::allows_initialization() ) {
			\FairAudience\Services\EventsUpgradeGate::refuse_initialization();
			return;
		}

		// Default: rely on WordPress.org language packs. The `bundled-translations`
		// feature flag opts into loading the .mo files we ship in `languages/`.
		add_action(
			'init',
			function () {
				if ( Features::is_enabled( 'bundled-translations' ) ) {
					load_plugin_textdomain( 'fair-audience', false, 'fair-audience/languages' );
				}
			}
		);

		add_action( 'rest_api_init', array( $this, 'register_api_endpoints' ) );
		add_filter( 'rest_post_dispatch', array( $this, 'slide_audience_session_cookie' ), 10, 3 );
		add_action( 'init', array( $this, 'sync_audience_session_with_logged_in_user' ), 20 );
		add_filter( 'query_vars', array( $this, 'add_query_vars' ) );
		add_action( 'template_redirect', array( $this, 'handle_email_confirmation' ) );
		add_action( 'template_redirect', array( $this, 'handle_manage_subscription' ) );
		add_action( 'template_redirect', array( $this, 'handle_unsubscribe_event_interest' ) );

		// Old "Upload photos" email links answer 410 Gone.
		\FairAudience\Frontend\RetiredPhotoUploadLinks::init();

		// Old collaborator registration links answer 410 Gone.
		\FairAudience\Frontend\RetiredCollaboratorRegistrationLinks::init();

		// Deferred email dispatch: confirmation emails are scheduled rather than
		// sent inline so a slow/unreachable mail transport can't make signup
		// requests time out. See EmailService::defer().
		add_action(
			\FairAudience\Services\EmailService::DEFERRED_EMAIL_HOOK,
			array( \FairAudience\Services\EmailService::class, 'run_deferred' ),
			10,
			2
		);

		// Encrypt the Instagram access token at rest. Registered on every
		// request, whatever the experimental companion's state: its daily
		// token refresh rewrites the token outside the admin. Skipped on
		// requests where Fair Events Experimental owns the connection.
		\FairAudience\Settings\InstagramCredentials::init();

		// Initialize settings.
		$settings = new \FairAudience\Settings\Settings();
		$settings->init();

		// Shared REST API endpoints (block renderer).
		new \FairEventsShared\API\RestHooks();

		// Initialize admin.
		$admin_hooks = new \FairAudience\Admin\AdminHooks();

		// Initialize payment hooks (for fair-payments-connector webhook integration).
		\FairAudience\Hooks\PaymentHooks::init();

		// The weekly events email is scheduled by Fair Events; only retire
		// this plugin's former cron event.
		\FairAudience\Services\WeeklyDigestMailer::init();

		// Retry what other plugins still owe deleted participants (#2943).
		\FairAudience\Services\ParticipantCleanup::init();

		// Initialize the pending-subscription timeout sweep cron.
		\FairAudience\Hooks\PendingSubscriptionTimeoutHooks::init();

		// Extend fair-events' unified signup block/route for the simple
		// anonymous/linked case via the fair_events_signup_* hook contract.
		\FairAudience\Hooks\SignupHookBridge::init();

		// Initialize blocks.
		$block_hooks = new \FairAudience\Hooks\BlockHooks();

		$this->load_shared_settings_page();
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
			'section_title' => __( 'Translations', 'fair-audience' ),
			'id'            => 'fair-audience/bundled-translations',
			'type'          => 'checkbox',
			'option'        => Features::OPTION,
			'key'           => 'bundled-translations',
			'label'         => __( 'Fair Audience', 'fair-audience' ),
			'description'   => __( 'Load .mo/.json files shipped with the plugin instead of relying on WordPress.org language packs. Useful while a locale is below the 90% threshold on translate.wordpress.org or for in-progress strings.', 'fair-audience' ),
			'value'         => Features::is_enabled( 'bundled-translations' ),
			'locked'        => Features::is_forced( 'bundled-translations' ),
			'locked_note'   => __( 'Forced by a wp-config constant — change it there.', 'fair-audience' ),
		);
		return $fields;
	}

	/**
	 * Register REST API endpoints.
	 */
	public function register_api_endpoints() {
		$participants_controller = new \FairAudience\API\ParticipantsController();
		$participants_controller->register_routes();

		$participant_migration_controller = new \FairAudience\API\ParticipantMigrationController();
		$participant_migration_controller->register_routes();

		$participant_cleanup_controller = new \FairAudience\API\ParticipantCleanupController();
		$participant_cleanup_controller->register_routes();

		$event_participants_controller = new \FairAudience\API\EventParticipantsController();
		$event_participants_controller->register_routes();

		$mailing_signup_controller = new \FairAudience\API\MailingSignupController();
		$mailing_signup_controller->register_routes();

		$event_signup_controller = new \FairAudience\API\EventSignupController();
		$event_signup_controller->register_routes();

		$audience_signup_controller = new \FairAudience\API\AudienceSignupController();
		$audience_signup_controller->register_routes();

		$session_controller = new \FairAudience\API\SessionController();
		$session_controller->register_routes();

		$event_interest_controller = new \FairAudience\API\EventInterestController();
		$event_interest_controller->register_routes();

		$instagram_credentials_controller = new \FairAudience\API\InstagramCredentialsController();
		$instagram_credentials_controller->register_routes();

		// An outdated companion still registers the Custom Mail routes itself;
		// leave them alone so each send is processed once.
		if ( ! \FairAudience\Services\CustomMailFeatures::outdated_companion_active() ) {
			$custom_mail_controller = new \FairAudience\API\CustomMailController();
			$custom_mail_controller->register_routes();
		}
	}

	/**
	 * Slide the audience session cookie forward on every successful
	 * fair-audience REST request that carried a valid session cookie.
	 *
	 * Hooked into rest_post_dispatch so it runs after the route handler.
	 * Skipped when the response is an error or for routes outside the
	 * fair-audience namespace.
	 *
	 * @param \WP_HTTP_Response $response Response object.
	 * @param \WP_REST_Server   $server   REST server instance.
	 * @param \WP_REST_Request  $request  Request object.
	 * @return \WP_HTTP_Response Unmodified response.
	 */
	public function slide_audience_session_cookie( $response, $server, $request ) {
		if ( ! $response instanceof \WP_HTTP_Response ) {
			return $response;
		}
		if ( ! $request instanceof \WP_REST_Request ) {
			return $response;
		}

		$route = $request->get_route();
		if ( 0 !== strpos( $route, '/fair-audience/' ) ) {
			return $response;
		}

		$status = $response->get_status();
		if ( $status < 200 || $status >= 300 ) {
			return $response;
		}

		\FairAudience\Services\AudienceSession::slide();

		return $response;
	}

	/**
	 * Keep the audience session cookie in sync with the logged-in WP user.
	 *
	 * A logged-in user's wp_user_id link is a stronger identity than the
	 * cookie, so when both are present and disagree the cookie is reissued
	 * to match the WP-linked participant. When the user is not logged in,
	 * or has no linked participant, the cookie is left alone.
	 *
	 * Runs on init priority 20 (after WP sets the current user) so that
	 * setcookie() runs before any output.
	 *
	 * @return void
	 */
	public function sync_audience_session_with_logged_in_user() {
		$user_id = get_current_user_id();
		if ( ! $user_id ) {
			return;
		}

		$repository         = new \FairAudience\Database\ParticipantRepository();
		$linked_participant = $repository->get_by_user_id( $user_id );
		if ( ! $linked_participant ) {
			return;
		}

		$linked_id = (int) $linked_participant->id;
		$cookie_id = \FairAudience\Services\AudienceSession::get_participant_id();

		if ( $linked_id === $cookie_id ) {
			return;
		}

		\FairAudience\Services\AudienceSession::set( $linked_id );
	}

	/**
	 * Add custom query variables.
	 *
	 * @param array $vars Array of query variables.
	 * @return array Modified array of query variables.
	 */
	public function add_query_vars( $vars ) {
		$vars[] = 'confirm_email_key';
		$vars[] = 'participant_token';
		$vars[] = 'resume';
		$vars[] = 'manage_subscription';
		$vars[] = 'edit_audience_signup';
		$vars[] = 'unsubscribe_event_interest';
		return $vars;
	}

	/**
	 * Handle one-click unsubscribe from event-interest signups.
	 *
	 * Triggered by the tokenized link in the confirmation email
	 * (`?unsubscribe_event_interest=1&token=…`). Validates the token, removes
	 * the EventParticipant row when it still carries the 'interested' label,
	 * and renders a thank-you page. A relationship that has been upgraded to
	 * signed_up / collaborator is preserved.
	 */
	public function handle_unsubscribe_event_interest() {
		$flag = get_query_var( 'unsubscribe_event_interest' );

		if ( empty( $flag ) ) {
			return;
		}

		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Authorization is the signed token below.
		$token = isset( $_GET['token'] ) ? sanitize_text_field( wp_unslash( $_GET['token'] ) ) : '';

		if ( empty( $token ) ) {
			wp_die(
				esc_html__( 'Missing unsubscribe token.', 'fair-audience' ),
				esc_html__( 'Unsubscribe', 'fair-audience' ),
				array( 'response' => 400 )
			);
		}

		$parsed = \FairAudience\Services\ParticipantToken::verify( $token );

		if ( ! $parsed ) {
			wp_die(
				esc_html__( 'This unsubscribe link is invalid or has expired.', 'fair-audience' ),
				esc_html__( 'Unsubscribe', 'fair-audience' ),
				array( 'response' => 400 )
			);
		}

		$repository   = new \FairAudience\Database\EventParticipantRepository();
		$relationship = $repository->get_by_event_date_and_participant(
			$parsed['event_date_id'],
			$parsed['participant_id']
		);

		if ( $relationship && 'interested' === $relationship->label ) {
			$relationship->delete();
		}

		wp_die(
			esc_html__( 'You will no longer receive updates about this event.', 'fair-audience' ),
			esc_html__( 'Unsubscribed', 'fair-audience' ),
			array( 'response' => 200 )
		);
	}

	/**
	 * Handle email confirmation page requests.
	 */
	public function handle_email_confirmation() {
		$confirm_key = get_query_var( 'confirm_email_key' );

		if ( empty( $confirm_key ) ) {
			return;
		}

		$outcome = ( new \FairAudience\Services\EmailConfirmation() )->confirm( sanitize_text_field( $confirm_key ) );

		nocache_headers();
		\FairAudience\Services\EmailConfirmationRenderer::render( $outcome );
		exit;
	}

	/**
	 * Handle manage subscription page requests.
	 */
	public function handle_manage_subscription() {
		$token = get_query_var( 'manage_subscription' );

		if ( empty( $token ) ) {
			return;
		}

		// phpcs:ignore WordPress.Security.NonceVerification.Missing, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Public form: the signed link authorizes it, deletion needs a confirmation proof, and the handler sanitizes each field it reads.
		$post = wp_unslash( $_POST );
		$page = ( new \FairAudience\Services\ManageSubscriptionPage() )->handle( sanitize_text_field( $token ), $post );

		if ( $page['redirect'] ) {
			wp_safe_redirect( $page['redirect'], 303 );
			exit;
		}

		nocache_headers();
		status_header( $page['status'] );

		$with_script = \FairAudience\Services\ManageSubscriptionPage::VIEW_MANAGE === $page['view'];
		add_action(
			'wp_enqueue_scripts',
			function () use ( $with_script ) {
				$this->enqueue_manage_subscription_assets( $with_script );
			}
		);

		\FairAudience\Services\ManageSubscriptionRenderer::render( $page );
		exit;
	}

	/**
	 * Enqueue the page's styles and, when its forms are shown, the script
	 * that keeps the preferences in step and opens the deletion dialog.
	 *
	 * @param bool $with_script Whether to enqueue the script too.
	 */
	public function enqueue_manage_subscription_assets( $with_script ) {
		$asset_file = FAIR_AUDIENCE_PLUGIN_DIR . 'build/frontend/manage-subscription/index.asset.php';

		if ( ! file_exists( $asset_file ) ) {
			return;
		}

		$asset_data = include $asset_file;

		wp_enqueue_style(
			'fair-audience-manage-subscription',
			FAIR_AUDIENCE_PLUGIN_URL . 'build/frontend/manage-subscription/style-index.css',
			array(),
			$asset_data['version']
		);
		wp_style_add_data( 'fair-audience-manage-subscription', 'rtl', 'replace' );

		if ( ! $with_script ) {
			return;
		}

		wp_enqueue_script(
			'fair-audience-manage-subscription',
			FAIR_AUDIENCE_PLUGIN_URL . 'build/frontend/manage-subscription/index.js',
			$asset_data['dependencies'],
			$asset_data['version'],
			array(
				'in_footer' => true,
				'strategy'  => 'defer',
			)
		);
	}
}
