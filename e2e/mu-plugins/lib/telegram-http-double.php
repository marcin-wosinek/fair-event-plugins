<?php
/**
 * Fake Telegram Bot API transport for E2E tests.
 *
 * The weekly notifications in fair-events-experimental send messages with
 * wp_remote_post() to api.telegram.org. Short-circuiting those requests in
 * `pre_http_request` keeps the real request building and response handling
 * in play while nothing reaches the network.
 *
 * Each request's chat ID, text, formatting entities and parse mode (when
 * one is set) are appended to the `fair_e2e_telegram_requests` option;
 * the bot token in the URL is never stored. Every chat is accepted except
 * `@e2e_missing_chat`, which gets Telegram's "chat not found" error so
 * specs can exercise a failure, and `@e2e_timeout_chat`, whose request
 * times out after being logged.
 *
 * A bot token whose bot ID is 401401401 is answered with Telegram's
 * "Unauthorized" error, like a revoked token. The log entry is marked
 * `rejected`; it still never holds the token.
 *
 * The bot methods of fair-events-experimental's member notifications
 * (#2608) are answered without being logged as messages: `getMe` names a bot
 * after the token's bot ID, `setWebhook` and `deleteWebhook` keep the
 * address in the `fair_e2e_telegram_webhook` option (never the secret), and
 * `getWebhookInfo` reads it back. Telegram only takes HTTPS addresses, so
 * the tests site's address is announced as HTTPS unless
 * `fair_e2e_telegram_plain_http` is set.
 *
 * A spec can store `rate_limited`, `blocked`, `connect` or `timeout` in the
 * `fair_e2e_telegram_response` option to fail the next messages that way,
 * and should delete it afterwards.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

add_filter(
	'fair_events_experimental_telegram_webhook_url',
	static function ( $url ) {
		return get_option( 'fair_e2e_telegram_plain_http' ) ? $url : (string) preg_replace( '#^http://#', 'https://', (string) $url );
	}
);

/**
 * A Telegram answer.
 *
 * @param int   $status HTTP status.
 * @param array $body   Body.
 * @return array
 */
function fair_e2e_telegram_answer( $status, array $body ) {
	return array(
		'headers'  => array(),
		'body'     => wp_json_encode( $body ),
		'response' => array(
			'code'    => $status,
			'message' => '',
		),
		'cookies'  => array(),
		'filename' => null,
	);
}

/**
 * The answer to a bot method other than sending a message.
 *
 * @param string $url  Request URL.
 * @param mixed  $body Decoded request body.
 * @return array|null Null for a message.
 */
function fair_e2e_telegram_bot_method( $url, $body ) {
	if ( ! preg_match( '#/bot(\d+):[^/]+/(getMe|setWebhook|deleteWebhook|getWebhookInfo)$#', $url, $match ) ) {
		return null;
	}
	if ( '401401401' === $match[1] ) {
		return fair_e2e_telegram_answer( 401, array( 'ok' => false ) );
	}
	$result = true;
	switch ( $match[2] ) {
		case 'getMe':
			$result = array(
				'id'         => (int) $match[1],
				'is_bot'     => true,
				'first_name' => 'E2E bot',
				'username'   => 'e2e_' . $match[1] . '_bot',
			);
			break;
		case 'setWebhook':
			update_option( 'fair_e2e_telegram_webhook', array( $match[1] => (string) ( $body['url'] ?? '' ) ), false );
			break;
		case 'deleteWebhook':
			$webhooks = (array) get_option( 'fair_e2e_telegram_webhook', array() );
			unset( $webhooks[ $match[1] ] );
			update_option( 'fair_e2e_telegram_webhook', $webhooks, false );
			break;
		default:
			$result = array( 'url' => ( (array) get_option( 'fair_e2e_telegram_webhook', array() ) )[ $match[1] ] ?? '' );
	}
	return fair_e2e_telegram_answer(
		200,
		array(
			'ok'     => true,
			'result' => $result,
		)
	);
}

add_filter(
	'pre_http_request',
	static function ( $preempt, $parsed_args, $url ) {
		if ( 0 !== strpos( $url, 'https://api.telegram.org/' ) ) {
			return $preempt;
		}

		$body    = isset( $parsed_args['body'] ) ? json_decode( (string) $parsed_args['body'], true ) : null;
		$chat_id = is_array( $body ) ? (string) ( $body['chat_id'] ?? '' ) : '';

		$method = fair_e2e_telegram_bot_method( $url, $body );
		if ( null !== $method ) {
			return $method;
		}

		$rejected = 0 === strpos( $url, 'https://api.telegram.org/bot401401401:' );

		$log   = get_option( 'fair_e2e_telegram_requests', array() );
		$entry = array(
			'chat_id'  => $chat_id,
			'text'     => is_array( $body ) ? (string) ( $body['text'] ?? '' ) : '',
			'entities' => is_array( $body ) ? (array) ( $body['entities'] ?? array() ) : array(),
		);
		if ( is_array( $body ) && isset( $body['parse_mode'] ) ) {
			$entry['parse_mode'] = (string) $body['parse_mode'];
		}
		if ( $rejected ) {
			$entry['rejected'] = true;
		}
		$log[] = $entry;
		update_option( 'fair_e2e_telegram_requests', $log, false );

		if ( $rejected ) {
			return array(
				'headers'  => array(),
				'body'     => wp_json_encode(
					array(
						'ok'          => false,
						'error_code'  => 401,
						'description' => 'Unauthorized',
					)
				),
				'response' => array(
					'code'    => 401,
					'message' => 'Unauthorized',
				),
				'cookies'  => array(),
				'filename' => null,
			);
		}

		$response = get_option( 'fair_e2e_telegram_response', '' );
		if ( 'rate_limited' === $response ) {
			return fair_e2e_telegram_answer( 429, array( 'ok' => false ) );
		}
		if ( 'blocked' === $response ) {
			return fair_e2e_telegram_answer( 403, array( 'ok' => false ) );
		}
		if ( 'connect' === $response ) {
			return new WP_Error( 'http_request_failed', 'cURL error 7: Failed to connect to api.telegram.org' );
		}
		if ( 'timeout' === $response ) {
			return new WP_Error( 'http_request_failed', 'cURL error 28: Operation timed out' );
		}

		// Telegram may have received the request before the connection
		// dropped, as with a timeout waiting for its answer.
		if ( '@e2e_timeout_chat' === $chat_id ) {
			return new WP_Error( 'http_request_failed', 'cURL error 28: Operation timed out' );
		}

		$missing = '@e2e_missing_chat' === $chat_id;

		return array(
			'headers'  => array(),
			'body'     => wp_json_encode(
				$missing
					? array(
						'ok'          => false,
						'error_code'  => 400,
						'description' => 'Bad Request: chat not found',
					)
					: array(
						'ok'     => true,
						'result' => array( 'message_id' => count( $log ) ),
					)
			),
			'response' => array(
				'code'    => $missing ? 400 : 200,
				'message' => $missing ? 'Bad Request' : 'OK',
			),
			'cookies'  => array(),
			'filename' => null,
		);
	},
	10,
	3
);
