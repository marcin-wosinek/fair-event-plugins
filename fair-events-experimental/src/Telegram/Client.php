<?php
/**
 * Minimal Telegram Bot API client.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Telegram;

defined( 'WPINC' ) || die;

/**
 * The five Bot API methods team member notifications need. Results are
 * allowlisted arrays with a safe `code`; Telegram's own messages, the token
 * and chat IDs never leave this class, and nothing is logged or retried.
 */
class Client {
	public const HOST = 'https://api.telegram.org';

	/** Seconds to wait for Telegram. */
	private const TIMEOUT = 10;

	/**
	 * Bot token.
	 *
	 * @var string
	 */
	private $token;

	/**
	 * Constructor.
	 *
	 * @param string $token Bot token.
	 */
	public function __construct( $token ) {
		$this->token = (string) $token;
	}

	/**
	 * Which bot the token belongs to.
	 *
	 * @return array `ok` with `bot` (`id`, `username`, `name`), or a failure.
	 */
	public function identity() {
		$answer = $this->call( 'getMe' );
		if ( ! $answer['ok'] ) {
			return $answer;
		}
		$bot      = is_array( $answer['result'] ) ? $answer['result'] : array();
		$username = (string) ( $bot['username'] ?? '' );
		if ( empty( $bot['is_bot'] ) || ! is_int( $bot['id'] ?? null ) || ! preg_match( '/^\w{3,64}\z/', $username ) ) {
			return self::failure( 'unexpected_response', 'uncertain', false );
		}
		return array(
			'ok'  => true,
			'bot' => array(
				'id'       => (string) $bot['id'],
				'username' => $username,
				'name'     => Updates::plain_text( $bot['first_name'] ?? '', 191 ),
			),
		);
	}

	/**
	 * Register the address updates are sent to, for messages only.
	 *
	 * @param string $url    HTTPS address.
	 * @param string $secret Secret Telegram repeats in a header of each call.
	 * @return array
	 */
	public function set_webhook( $url, $secret ) {
		return $this->call(
			'setWebhook',
			array(
				'url'                  => $url,
				'secret_token'         => $secret,
				'allowed_updates'      => array( 'message' ),
				'drop_pending_updates' => true,
			)
		);
	}

	/**
	 * Stop updates.
	 *
	 * @return array
	 */
	public function delete_webhook() {
		return $this->call( 'deleteWebhook' );
	}

	/**
	 * The registered webhook.
	 *
	 * @return array `ok` with `url` and `failing`, whether Telegram's latest
	 *     calls failed within the last hour; or a failure.
	 */
	public function webhook_info() {
		$answer = $this->call( 'getWebhookInfo' );
		if ( ! $answer['ok'] ) {
			return $answer;
		}
		$info = is_array( $answer['result'] ) ? $answer['result'] : array();
		return array(
			'ok'      => true,
			'url'     => (string) ( $info['url'] ?? '' ),
			'failing' => (int) ( $info['last_error_date'] ?? 0 ) > time() - HOUR_IN_SECONDS && (int) ( $info['pending_update_count'] ?? 0 ) > 0,
		);
	}

	/**
	 * Send a plain-text message to a private chat.
	 *
	 * @param string $chat_id Chat ID.
	 * @param string $text    Message.
	 * @return array `ok`, `outcome` ('accepted', 'not_accepted' or
	 *     'uncertain'), `temporary` and `code`.
	 */
	public function send_message( $chat_id, $text ) {
		$answer = $this->call(
			'sendMessage',
			array(
				'chat_id'              => $chat_id,
				'text'                 => $text,
				'link_preview_options' => array( 'is_disabled' => true ),
			)
		);
		if ( ! $answer['ok'] ) {
			return $answer;
		}
		return array(
			'ok'        => true,
			'outcome'   => 'accepted',
			'temporary' => false,
			'code'      => '',
		);
	}

	/**
	 * Call one method.
	 *
	 * @param string $method Method name.
	 * @param array  $params Parameters.
	 * @return array `ok` with `result`, or a failure.
	 */
	private function call( $method, array $params = array() ) {
		if ( ! Configuration::valid_token( $this->token ) ) {
			return self::failure( 'invalid_token', 'not_accepted', false );
		}
		$response = wp_remote_post(
			self::HOST . '/bot' . $this->token . '/' . $method,
			array(
				'timeout' => self::TIMEOUT,
				'headers' => array( 'Content-Type' => 'application/json' ),
				'body'    => wp_json_encode( (object) $params ),
			)
		);
		if ( is_wp_error( $response ) ) {
			return self::never_sent( $response ) ? self::failure( 'transport', 'not_accepted', true ) : self::failure( 'transport', 'uncertain', false );
		}

		$status = (int) wp_remote_retrieve_response_code( $response );
		$data   = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		$data   = is_array( $data ) ? $data : array();
		if ( $status >= 200 && $status < 300 && true === ( $data['ok'] ?? null ) ) {
			return array(
				'ok'     => true,
				'result' => $data['result'] ?? null,
			);
		}
		if ( 429 === $status ) {
			return self::failure( 'rate_limited', 'not_accepted', true );
		}
		if ( 401 === $status || 404 === $status ) {
			return self::failure( 'invalid_token', 'not_accepted', false );
		}
		if ( 403 === $status ) {
			return self::failure( 'chat_blocked', 'not_accepted', false );
		}
		if ( ( $status >= 400 && $status < 500 ) || ( $status >= 200 && $status < 300 && false === ( $data['ok'] ?? null ) ) ) {
			return self::failure( 'rejected', 'not_accepted', false );
		}
		// A server error or an unreadable answer proves nothing.
		return self::failure( 'unconfirmed', 'uncertain', false );
	}

	/**
	 * Whether a transport error proves the request was never sent: a failed
	 * host lookup, connection or TLS setup, or a request WordPress blocked.
	 * The same rules as Fair Payments Connector's Telegram channel.
	 *
	 * @param \WP_Error $error Error from the HTTP API.
	 * @return bool
	 */
	private static function never_sent( $error ) {
		return 'http_request_failed' !== $error->get_error_code() || 1 === preg_match(
			'/^cURL error (?:(?:5|6|7|35|60|77):|28: (?:Resolving time|Connection time|SSL connection time|Failed to connect))/i',
			(string) $error->get_error_message()
		);
	}

	/**
	 * A failure.
	 *
	 * @param string $code      Safe code.
	 * @param string $outcome   'not_accepted' or 'uncertain'.
	 * @param bool   $temporary Whether trying again can help.
	 * @return array
	 */
	private static function failure( $code, $outcome, $temporary ) {
		return array(
			'ok'        => false,
			'code'      => $code,
			'outcome'   => $outcome,
			'temporary' => $temporary,
		);
	}
}
