<?php
/**
 * Limit on invalid payment notifications
 *
 * @package FairEvents
 */

namespace FairEvents\Payments;

defined( 'WPINC' ) || die;

/**
 * Counts webhook requests without a payment this site can handle, per
 * client, in a fixed window that starts with the first one. It shares the
 * Connector's counter, so switching plugins gives nobody a new budget.
 *
 * The client is REMOTE_ADDR only: anyone can set a forwarded header.
 */
class WebhookRateLimiter {

	const KEY_PREFIX = 'fpc_rl_invalid_webhook_';
	const MAX        = 30;
	const WINDOW     = 60;

	/**
	 * Count an invalid request, unless the client used up its budget.
	 *
	 * @return int Seconds to wait when the budget is used up, else 0.
	 */
	public static function attempt() {
		$key    = self::KEY_PREFIX . md5( self::client() );
		$now    = time();
		$window = get_transient( $key );
		if ( ! is_array( $window ) || (int) ( $window['expires'] ?? 0 ) <= $now ) {
			$window = array(
				'count'   => 0,
				'expires' => $now + self::WINDOW,
			);
		}

		$remaining = max( 1, (int) $window['expires'] - $now );
		if ( (int) $window['count'] >= self::MAX ) {
			return $remaining;
		}

		$window['count'] = (int) $window['count'] + 1;
		set_transient( $key, $window, $remaining );
		return 0;
	}

	/**
	 * The client's address in one spelling, or 'unknown'.
	 *
	 * @return string
	 */
	private static function client() {
		$address = isset( $_SERVER['REMOTE_ADDR'] ) ? trim( sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) ) : '';
		if ( false === filter_var( $address, FILTER_VALIDATE_IP ) ) {
			return 'unknown';
		}

		return (string) inet_ntop( (string) inet_pton( $address ) );
	}
}
