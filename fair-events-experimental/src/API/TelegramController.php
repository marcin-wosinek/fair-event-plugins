<?php
/**
 * Telegram bot settings REST API.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEventsExperimental\Telegram\Configuration;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * `/fair-events-experimental/v1/telegram` (#2608): connect, check and
 * remove the bot that messages team members. Administrators only. The token
 * can be written, never read back.
 */
class TelegramController extends WP_REST_Controller {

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
	protected $rest_base = 'telegram';

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'permissions_check' ),
					'args'                => array(
						'bot_token' => array(
							'type'              => 'string',
							'required'          => true,
							'sanitize_callback' => static function ( $value ) {
								return trim( (string) $value );
							},
						),
					),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_item' ),
					'permission_callback' => array( $this, 'permissions_check' ),
				),
			)
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/check',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( $this, 'check' ),
				'permission_callback' => array( $this, 'permissions_check' ),
			)
		);
	}

	/**
	 * Only administrators manage the bot.
	 *
	 * @return bool
	 */
	public function permissions_check() {
		return current_user_can( 'manage_options' );
	}

	/**
	 * State of the bot, without contacting Telegram.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return \WP_REST_Response
	 */
	public function get_item( $request ) {
		unset( $request );
		$bot     = Configuration::bot();
		$webhook = Configuration::webhook();
		$ready   = Configuration::pairing_ready();
		$error   = $webhook['error'];
		if ( '' === $error && Configuration::ready() && ! $ready ) {
			// Registered for another address, e.g. before the site moved.
			$error = 'webhook_missing';
		}
		return rest_ensure_response(
			array(
				'connected'   => Configuration::ready(),
				// A stored bot whose token can no longer be decrypted.
				'unreadable'  => null !== $bot && '' === Configuration::token(),
				'bot'         => $bot ? array(
					'username' => $bot['username'],
					'name'     => $bot['name'],
				) : null,
				'pairing'     => $ready,
				'error'       => $error,
				'message'     => self::message( $error ),
				'checked_at'  => '' === $webhook['checked_at'] ? null : wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), strtotime( $webhook['checked_at'] . ' UTC' ) ),
				'webhook_url' => Configuration::webhook_url(),
			)
		);
	}

	/**
	 * Check a token with Telegram, store it and register the webhook.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return \WP_REST_Response|WP_Error
	 */
	public function create_item( $request ) {
		$token = (string) $request->get_param( 'bot_token' );
		if ( ! Configuration::valid_token( $token ) ) {
			return self::error( 'invalid_token', 400 );
		}
		$result = Configuration::connect( $token );
		if ( ! $result['ok'] ) {
			return self::error( $result['code'], 'not_stored' === $result['code'] ? 500 : 400 );
		}
		return $this->get_item( $request );
	}

	/**
	 * Ask Telegram about the webhook, and register it again when it is
	 * missing or was registered for another address.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return \WP_REST_Response|WP_Error
	 */
	public function check( $request ) {
		if ( ! Configuration::ready() ) {
			return new WP_Error( 'telegram_not_connected', __( 'No Telegram bot is connected.', 'fair-events-experimental' ), array( 'status' => 409 ) );
		}
		Configuration::check_webhook();
		if ( ! Configuration::pairing_ready() ) {
			Configuration::register_webhook();
		}
		return $this->get_item( $request );
	}

	/**
	 * Remove the bot.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return \WP_REST_Response
	 */
	public function delete_item( $request ) {
		Configuration::disconnect();
		return $this->get_item( $request );
	}

	/**
	 * A failed request, with nothing changed.
	 *
	 * @param string $code   Problem code.
	 * @param int    $status HTTP status.
	 * @return WP_Error
	 */
	private static function error( $code, $status ) {
		return new WP_Error( 'telegram_' . $code, self::message( $code ), array( 'status' => $status ) );
	}

	/**
	 * What a problem means and what to do.
	 *
	 * @param string $code Problem code.
	 * @return string
	 */
	private static function message( $code ) {
		switch ( $code ) {
			case '':
				return '';
			case 'invalid_token':
				return __( 'Telegram does not accept this bot token. Copy the whole token from @BotFather and try again.', 'fair-events-experimental' );
			case 'not_stored':
				return __( 'The bot token could not be stored encrypted, so nothing was changed. Ask your host whether PHP Sodium support is available.', 'fair-events-experimental' );
			case 'https_required':
				return __( 'Telegram only sends updates to sites with HTTPS. Members cannot connect their chats until this site has it.', 'fair-events-experimental' );
			case 'webhook_missing':
				return __( 'Telegram does not send updates to this site, so members cannot connect their chats. Check the connection to register it again. If another site uses this bot, create a separate bot for this one.', 'fair-events-experimental' );
			case 'webhook_failing':
				return __( 'Telegram cannot reach this site, so members may not be able to connect their chats. Check that a firewall or login does not block the webhook address.', 'fair-events-experimental' );
			case 'rate_limited':
				return __( 'Telegram asked to slow down. Try again in a few minutes.', 'fair-events-experimental' );
			default:
				return __( 'Telegram could not be reached or did not answer as expected. Try again.', 'fair-events-experimental' );
		}
	}
}
