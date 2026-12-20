<?php
/**
 * Notification channel interface
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Services;

defined( 'WPINC' ) || die;

/**
 * Abstraction over a single notification delivery channel (email, Telegram, …).
 */
interface NotificationChannel {

	/**
	 * The provider accepted the message.
	 */
	const ACCEPTED = 'accepted';

	/**
	 * The message was certainly not accepted, so sending it again is safe.
	 */
	const FAILED = 'failed';

	/**
	 * The provider may or may not have accepted the message.
	 */
	const UNCERTAIN = 'uncertain';

	/**
	 * Send a message to one destination address/ID.
	 *
	 * @param string $destination Email address or Telegram chat ID.
	 * @param string $text        Pre-rendered message body (HTML allowed for both channels).
	 * @return bool True on success, false on failure.
	 */
	public function send( string $destination, string $text ): bool;

	/**
	 * Send a daily payment report, telling a failed send from an unclear one.
	 *
	 * @param string $destination Email address or Telegram chat ID.
	 * @param string $text        Pre-rendered message body (HTML allowed for both channels).
	 * @param string $catch_up    Plain-text dates a catch-up report covers, or '' for a regular report.
	 * @return string One of ACCEPTED, FAILED or UNCERTAIN.
	 */
	public function deliver_report( string $destination, string $text, string $catch_up = '' ): string;

	/**
	 * Longest message the provider accepts, in characters once the HTML is parsed.
	 *
	 * @return int Zero when there is no limit.
	 */
	public function max_length(): int;
}
