<?php
/**
 * The shared payment log
 *
 * @package FairEvents
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- append-only shared log table.
 */

namespace FairEvents\Payments;

use FairEventsShared\Payments\PaymentTables;

defined( 'WPINC' ) || die;

/**
 * Writes payment log rows as Fair Payments Connector does, so its payment
 * log shows what happened while only Fair Events was active (#2739).
 *
 * Messages are fixed texts and the context holds only the fields below:
 * buyer details, URLs, credentials and Mollie's raw answers never reach the
 * log, and neither does the client's address.
 */
class PaymentLog {

	/**
	 * Context fields a row may carry, the subset of the Connector's
	 * allowlist that Fair Events uses.
	 */
	const CONTEXT_FIELDS = array( 'amount', 'currency', 'event_date_id', 'post_id', 'participant_id', 'mollie_payment_id', 'mollie_refund_id', 'status', 'old_status', 'new_status', 'mollie_status', 'reason', 'error_code', 'testmode', 'has_profile', 'exception_class' );

	/**
	 * Days a row is kept, and the filter that changes it; both the
	 * Connector's.
	 */
	const RETENTION_DAYS   = 90;
	const RETENTION_FILTER = 'fair_payment_log_retention_days';

	/**
	 * Rows deleted per run.
	 */
	const PRUNE_LIMIT = 5000;

	/**
	 * Identifier shared by the rows of one request.
	 *
	 * @var string|null
	 */
	private static $request_id = null;

	/**
	 * Add a row.
	 *
	 * @param string   $event          Event name, from the Connector's taxonomy.
	 * @param int|null $transaction_id Transaction ID.
	 * @param string   $message        Fixed message, without personal data.
	 * @param array    $context        Context fields.
	 * @param string   $level          info, warning or error.
	 * @return void
	 */
	public static function add( $event, $transaction_id, $message, array $context = array(), $level = 'info' ) {
		global $wpdb;

		if ( null === self::$request_id ) {
			self::$request_id = wp_generate_uuid4();
		}

		$context = array_filter(
			array_intersect_key( $context, array_flip( self::CONTEXT_FIELDS ) ),
			static function ( $value ) {
				return is_scalar( $value ) && '' !== $value;
			}
		);
		$user_id = get_current_user_id();

		$wpdb->insert(
			PaymentTables::log(),
			array(
				'transaction_id' => $transaction_id ? (int) $transaction_id : null,
				'level'          => $level,
				'event'          => $event,
				'message'        => $message,
				'context'        => $context ? wp_json_encode( $context ) : null,
				'user_id'        => $user_id ? $user_id : null,
				'request_id'     => self::$request_id,
			),
			array( '%d', '%s', '%s', '%s', '%s', '%d', '%s' )
		);
	}

	/**
	 * Delete rows past the retention window, oldest first.
	 *
	 * @return void
	 */
	public static function prune() {
		global $wpdb;

		$days = apply_filters( self::RETENTION_FILTER, self::RETENTION_DAYS );
		$days = is_numeric( $days ) && (int) $days > 0 ? (int) $days : self::RETENTION_DAYS;

		$wpdb->query(
			$wpdb->prepare(
				'DELETE FROM %i WHERE created_at < DATE_SUB( CURRENT_TIMESTAMP, INTERVAL %d DAY ) ORDER BY created_at ASC, id ASC LIMIT %d',
				PaymentTables::log(),
				$days,
				self::PRUNE_LIMIT
			)
		);
	}
}
