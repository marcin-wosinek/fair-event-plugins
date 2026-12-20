<?php
/**
 * Telegram notification channel
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Services;

use FairPaymentsConnector\Settings\TelegramCredentials;

defined( 'WPINC' ) || die;

/**
 * Thin wrapper over TelegramService that implements NotificationChannel.
 *
 * Reads the global bot token at send time so it always uses the current value.
 */
class TelegramChannel implements NotificationChannel {

	/**
	 * Longest message text sendMessage accepts, after entity parsing.
	 */
	const MAX_LENGTH = 4096;

	/**
	 * Underlying Telegram sender.
	 *
	 * @var TelegramService
	 */
	private $telegram;

	/**
	 * Constructor.
	 *
	 * @param TelegramService $telegram Telegram API wrapper.
	 */
	public function __construct( TelegramService $telegram ) {
		$this->telegram = $telegram;
	}

	/**
	 * Send to a single Telegram chat ID.
	 *
	 * @param string $destination Telegram chat ID (numeric or @channelname).
	 * @param string $text        HTML message text.
	 * @return bool
	 */
	public function send( string $destination, string $text ): bool {
		return ! is_wp_error( $this->request( $destination, $text ) );
	}

	/**
	 * Send one message of a daily payment report.
	 *
	 * The text already carries its own catch-up heading.
	 *
	 * @param string $destination Telegram chat ID (numeric or @channelname).
	 * @param string $text        HTML message text.
	 * @param string $catch_up    Unused; Telegram messages have no subject.
	 * @return string One of the NotificationChannel outcomes.
	 */
	public function deliver_report( string $destination, string $text, string $catch_up = '' ): string { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed -- part of the interface.
		$result = $this->request( $destination, $text );

		if ( ! is_wp_error( $result ) ) {
			return self::ACCEPTED;
		}
		return self::is_confirmed_failure( $result ) ? self::FAILED : self::UNCERTAIN;
	}

	/**
	 * Telegram's message length limit.
	 *
	 * @return int
	 */
	public function max_length(): int {
		return self::MAX_LENGTH;
	}

	/**
	 * Whether an error proves Telegram did not accept the message.
	 *
	 * True when nothing was sent (missing settings, blocked request, or a
	 * connection that was never established) and when Telegram refused the
	 * message. A timeout while waiting for the answer, a server error or an
	 * unreadable answer proves nothing.
	 *
	 * @param \WP_Error $error Error from TelegramService::send() or request().
	 * @return bool
	 */
	private static function is_confirmed_failure( $error ): bool {
		if ( 'fair_payment_telegram_api_error' === $error->get_error_code() ) {
			$data   = (array) $error->get_error_data();
			$status = (int) ( $data['status'] ?? 0 );
			$body   = is_array( $data['body'] ?? null ) ? $data['body'] : array();

			if ( $status >= 400 && $status < 500 ) {
				return true;
			}
			return $status >= 200 && $status < 300 && false === ( $body['ok'] ?? null );
		}

		if ( 'http_request_failed' !== $error->get_error_code() ) {
			return true;
		}

		// cURL errors raised before the request is written: host lookup (5, 6),
		// connection (7), TLS setup (35, 60, 77), and timeouts (28) that name
		// one of those phases.
		return 1 === preg_match(
			'/^cURL error (?:(?:5|6|7|35|60|77):|28: (?:Resolving time|Connection time|SSL connection time|Failed to connect))/i',
			$error->get_error_message()
		);
	}

	/**
	 * Call the Bot API with the current token.
	 *
	 * @param string $destination Telegram chat ID.
	 * @param string $text        HTML message text.
	 * @return array|\WP_Error
	 */
	private function request( string $destination, string $text ) {
		$bot_token = TelegramCredentials::token();
		if ( '' === $bot_token ) {
			$status = TelegramCredentials::status();
			if ( TelegramCredentials::MISSING !== $status && defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( '[Fair Payments Connector] Telegram send skipped: ' . TelegramCredentials::admin_message( $status ) );
			}
			return new \WP_Error( 'fair_payment_telegram_missing_token', 'Telegram bot token is not available.' );
		}
		return $this->telegram->send( $bot_token, $destination, $text );
	}
}
