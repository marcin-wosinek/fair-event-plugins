<?php
/**
 * REST API of the private notification preferences page.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEventsExperimental\MemberNotifications\Channels;
use FairEventsExperimental\MemberNotifications\Preferences;
use FairEventsExperimental\Telegram\Configuration as TelegramConfiguration;
use FairEventsExperimental\WhatsApp\Client;
use FairEventsExperimental\WhatsApp\Configuration;
use FairEventsShared\Helpers\DisplayText;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * `/fair-events-experimental/v1/notification-preferences` (#2608).
 *
 * Open to visitors without an account: the signed token of a member's
 * private link, in the {@see self::TOKEN_HEADER} header, is the only
 * credential and the only source of the member's identity. It is checked
 * before every read and write, against the link's current generation and
 * expiry. Every invalid link gets the same answer, which says nothing about
 * the member. Addresses are returned masked.
 */
class NotificationPreferencesController extends WP_REST_Controller {
	public const TOKEN_HEADER = 'X-Fair-Notification-Preferences-Token';

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events-experimental/v1';

	/**
	 * Resource name.
	 *
	 * @var string
	 */
	protected $rest_base = 'notification-preferences';

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		add_filter( 'rest_post_dispatch', array( $this, 'prevent_caching' ), 10, 3 );

		$base = '/' . $this->rest_base;
		register_rest_route(
			$this->namespace,
			$base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'link_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'link_permissions_check' ),
					'args'                => array(
						'email'            => self::choice_arg(),
						'whatsapp'         => self::choice_arg(),
						'telegram'         => self::choice_arg(),
						'hour'             => array(
							'type'              => 'integer',
							'required'          => true,
							// Schema bounds alone are not enforced on hand-written args.
							'validate_callback' => static function ( $value ) {
								return is_numeric( $value ) && (int) $value == $value && $value >= 0 && $value <= 23; // phpcs:ignore Universal.Operators.StrictComparisons.LooseEqual -- Accepts "9" and 9, refuses 9.5.
							},
							'sanitize_callback' => 'absint',
						),
						'whatsapp_consent' => array(
							'description' => __( 'Key of the WhatsApp number the member agrees to be messaged at, or empty to keep what is stored.', 'fair-events-experimental' ),
							'type'        => 'string',
							'default'     => '',
						),
					),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			$base . '/telegram',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'start_telegram' ),
					'permission_callback' => array( $this, 'link_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'disconnect_telegram' ),
					'permission_callback' => array( $this, 'link_permissions_check' ),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			$base . '/telegram/confirm',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( $this, 'confirm_telegram' ),
				'permission_callback' => array( $this, 'link_permissions_check' ),
				'args'                => array(
					'candidate' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);
	}

	/**
	 * Whether the request carries a link that works now.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return true|WP_Error
	 */
	public function link_permissions_check( $request ) {
		return self::access( $request ) ? true : self::invalid_link();
	}

	/**
	 * Keep every answer, also a refusal, out of shared caches.
	 *
	 * @param \WP_HTTP_Response $response Response.
	 * @param \WP_REST_Server   $server   Server.
	 * @param WP_REST_Request   $request  Request.
	 * @return \WP_HTTP_Response
	 */
	public function prevent_caching( $response, $server, $request ) {
		unset( $server );
		if ( $response instanceof \WP_HTTP_Response && 0 === strpos( $request->get_route(), '/' . $this->namespace . '/' . $this->rest_base ) ) {
			$response->header( 'Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0, private' );
			$response->header( 'Referrer-Policy', 'no-referrer' );
		}
		return $response;
	}

	/**
	 * The member's preferences and what each channel needs.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_item( $request ) {
		$access = self::access( $request );
		return $access ? self::present( $access['member'], $access['preferences'] ) : self::invalid_link();
	}

	/**
	 * Save the member's choices.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_item( $request ) {
		$access = self::access( $request );
		if ( ! $access ) {
			return self::invalid_link();
		}
		$consent = (string) $request->get_param( 'whatsapp_consent' );
		if ( '' !== $consent ) {
			$expected = Channels::consent_fingerprint( Client::normalize_recipient( (string) $access['member']['phone'] ) );
			if ( '' === $expected || ! hash_equals( $expected, $consent ) ) {
				return new WP_Error(
					'whatsapp_number_changed',
					__( 'Your WhatsApp number or our sender changed since you opened this page. Nothing was saved. Reload the page and check the number.', 'fair-events-experimental' ),
					array( 'status' => 409 )
				);
			}
		}
		$saved = Preferences::save(
			$access['preferences'],
			array(
				'email'    => (bool) $request->get_param( 'email' ),
				'whatsapp' => (bool) $request->get_param( 'whatsapp' ),
				'telegram' => (bool) $request->get_param( 'telegram' ),
				'hour'     => (int) $request->get_param( 'hour' ),
				'consent'  => $consent,
			)
		);
		return $saved ? $this->get_item( $request ) : self::invalid_link();
	}

	/**
	 * Start connecting a Telegram chat, replacing an unfinished attempt.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function start_telegram( $request ) {
		$access = self::access( $request );
		if ( ! $access ) {
			return self::invalid_link();
		}
		$bot = TelegramConfiguration::bot();
		if ( ! $bot || ! TelegramConfiguration::pairing_ready() ) {
			return new WP_Error(
				'telegram_unavailable',
				__( 'Telegram cannot be connected right now. Ask the organizer to check its setup.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}
		$challenge = Preferences::start_pairing( $access['preferences'], $bot['id'] );
		if ( null === $challenge ) {
			return self::invalid_link();
		}
		return new WP_REST_Response(
			array(
				'url'     => 'https://t.me/' . $bot['username'] . '?start=' . $challenge,
				'minutes' => Preferences::CHALLENGE_MINUTES,
			),
			201
		);
	}

	/**
	 * Confirm the Telegram chat the member was shown.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function confirm_telegram( $request ) {
		$access = self::access( $request );
		if ( ! $access ) {
			return self::invalid_link();
		}
		$bot = TelegramConfiguration::bot();
		if ( ! $bot || ! Preferences::confirm_candidate( $access['preferences'], (string) $request->get_param( 'candidate' ), $bot['id'] ) ) {
			return new WP_Error(
				'telegram_candidate_changed',
				__( 'This Telegram account is no longer waiting for your confirmation. Check the account shown now, or connect again.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}
		return $this->get_item( $request );
	}

	/**
	 * Disconnect the member's Telegram chat.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function disconnect_telegram( $request ) {
		$access = self::access( $request );
		return $access && Preferences::disconnect_telegram( $access['preferences'] ) ? $this->get_item( $request ) : self::invalid_link();
	}

	/**
	 * The member and preferences the request's link opens.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array{member: array, preferences: array}|null
	 */
	private static function access( $request ) {
		$token = $request->get_header( self::TOKEN_HEADER );
		return is_string( $token ) && '' !== $token ? Preferences::for_token( $token ) : null;
	}

	/**
	 * The one answer to every link that does not work.
	 *
	 * @return WP_Error
	 */
	private static function invalid_link() {
		return new WP_Error(
			'invalid_preferences_link',
			__( 'This link does not work. It may have expired or been replaced. Ask the organizer for a new one.', 'fair-events-experimental' ),
			array( 'status' => 403 )
		);
	}

	/**
	 * What the page shows.
	 *
	 * @param array $member      Profile.
	 * @param array $preferences Preferences.
	 * @return WP_REST_Response
	 */
	private static function present( array $member, array $preferences ) {
		$channels = Channels::present( Channels::resolve( $member, $preferences ) );
		$digits   = Client::normalize_recipient( (string) $member['phone'] );
		$sender   = Channels::whatsapp_available() ? Configuration::validation()['sender'] : array();
		$bot      = TelegramConfiguration::bot();

		$channels['whatsapp']['consent_key'] = $sender ? Channels::consent_fingerprint( $digits ) : '';
		$channels['whatsapp']['sender']      = (string) ( $sender['verified_name'] ?? '' );
		$channels['telegram']['connectable'] = TelegramConfiguration::pairing_ready();
		$channels['telegram']['bot']         = $bot ? '@' . $bot['username'] : '';
		$channels['telegram']['candidate']   = $bot && '' !== $preferences['candidate_key'] && $preferences['candidate_bot_id'] === $bot['id']
			? array(
				'key'   => $preferences['candidate_key'],
				'label' => Channels::chat_label( $preferences['candidate_name'], $preferences['candidate_username'] ),
			)
			: null;

		return new WP_REST_Response(
			array(
				'name'       => (string) $member['name'],
				'site'       => DisplayText::decode( (string) get_bloginfo( 'name' ) ),
				'hour'       => $preferences['send_hour'],
				'timezone'   => preg_replace( '/^(?=[+-])/', 'UTC', wp_timezone_string() ),
				'expires_on' => wp_date( get_option( 'date_format' ), strtotime( $preferences['link_expires_at'] . ' UTC' ) ),
				'channels'   => $channels,
			),
			200
		);
	}

	/**
	 * A required yes-or-no choice.
	 *
	 * @return array
	 */
	private static function choice_arg() {
		return array(
			'type'              => 'boolean',
			'required'          => true,
			'validate_callback' => 'rest_validate_request_arg',
			'sanitize_callback' => 'rest_sanitize_boolean',
		);
	}
}
