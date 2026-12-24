<?php
/**
 * Telegram webhook.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEventsExperimental\MemberNotifications\Preferences;
use FairEventsExperimental\Telegram\Configuration;
use FairEventsExperimental\Telegram\Updates;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * `/fair-events-experimental/v1/telegram/webhook` (#2608) receives the start
 * message with which a member pairs their Telegram chat.
 *
 * Public because Telegram has no WordPress login; each call is authenticated
 * by the secret Telegram repeats in a header, before the body is read. Every
 * authenticated update is answered 200, so Telegram does not repeat it, and
 * the body is neither stored nor logged.
 */
class TelegramWebhookController extends WP_REST_Controller {
	public const ROUTE         = '/telegram/webhook';
	public const SECRET_HEADER = 'X-Telegram-Bot-Api-Secret-Token';

	/** Largest update read, in bytes. */
	private const MAX_BYTES = 65536;

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events-experimental/v1';

	/**
	 * Register the route.
	 *
	 * @return void
	 */
	public function register_routes() {
		register_rest_route(
			$this->namespace,
			self::ROUTE,
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( $this, 'receive' ),
				'permission_callback' => array( $this, 'secret_check' ),
			)
		);
	}

	/**
	 * Address of the route.
	 *
	 * @return string
	 */
	public static function callback_url() {
		return rest_url( 'fair-events-experimental/v1' . self::ROUTE );
	}

	/**
	 * Whether the call carries the webhook secret.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return true|WP_Error
	 */
	public function secret_check( $request ) {
		$secret = Configuration::secret();
		if ( '' !== $secret && Configuration::ready() && hash_equals( $secret, (string) $request->get_header( self::SECRET_HEADER ) ) ) {
			return true;
		}
		return new WP_Error( 'telegram_invalid_secret', __( 'The webhook secret is missing or invalid.', 'fair-events-experimental' ), array( 'status' => 401 ) );
	}

	/**
	 * Apply one update.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response
	 */
	public function receive( $request ) {
		$raw     = (string) $request->get_body();
		$pairing = strlen( $raw ) <= self::MAX_BYTES ? Updates::pairing( json_decode( $raw, true ) ) : null;
		if ( ! $pairing ) {
			return new WP_REST_Response( new \stdClass(), 200 );
		}
		$paired = Preferences::consume_challenge( $pairing['challenge'], Configuration::bot()['id'], $pairing['chat'] );
		// Telegram carries out a method named in the answer, so the reply
		// needs no request of its own.
		return new WP_REST_Response(
			array(
				'method'  => 'sendMessage',
				'chat_id' => (int) $pairing['chat']['id'],
				'text'    => $paired
					? __( 'Almost done. Go back to your notifications page and confirm this account.', 'fair-events-experimental' )
					: __( 'This link has expired or was already used. Go back to your notifications page and connect again.', 'fair-events-experimental' ),
			),
			200
		);
	}
}
