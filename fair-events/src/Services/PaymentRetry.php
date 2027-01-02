<?php
/**
 * Payment Retry Service
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\EventSignup;
use FairEvents\Payments\TransactionStore;

defined( 'WPINC' ) || die;

/**
 * Keeps a purchase's payment retries in one line (#3071): one request at a
 * time decides about a purchase, and repeating a retry whose answer was lost
 * continues the attempt it started instead of starting another.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- a session lock, nothing to cache.
 */
class PaymentRetry {

	/**
	 * Seconds to wait for another retry of the same purchase.
	 */
	const LOCK_TIMEOUT = 10;

	/**
	 * Most attempts followed back from a purchase's newest one.
	 */
	const MAX_ATTEMPTS = 50;

	/**
	 * Run a callback while no other request retries the same purchase.
	 *
	 * @param int      $transaction_id Any attempt of the purchase.
	 * @param callable $callback       What to run.
	 * @return mixed The callback's result, or an error while another retry is running.
	 */
	public static function exclusively( $transaction_id, callable $callback ) {
		global $wpdb;

		// Every attempt of a purchase is linked to the same signups, so any
		// of them gives the same lock.
		$signup_ids = PurchaseLifecycle::linked_signup_ids( (int) $transaction_id );
		$subject    = $signup_ids ? 'signup|' . $signup_ids[0] : 'transaction|' . (int) $transaction_id;
		$lock       = 'fair_events_payment_retry_' . substr( hash( 'sha256', DB_NAME . '|' . $wpdb->prefix . '|' . $subject ), 0, 32 );

		if ( '1' !== (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', $lock, self::LOCK_TIMEOUT ) ) ) {
			return CheckoutReservation::in_progress_error();
		}

		try {
			return $callback();
		} finally {
			$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock ) );
		}
	}

	/**
	 * The attempt a purchase is being paid with now: the given one, or the
	 * newer one an earlier retry moved the purchase to.
	 *
	 * @param object $transaction Attempt the buyer knows.
	 * @return object|null Null when its purchases don't all agree on one attempt.
	 */
	public static function current_attempt( $transaction ) {
		$current = array();
		foreach ( PurchaseLifecycle::linked_signup_ids( (int) $transaction->id ) as $signup_id ) {
			$signup = EventSignup::get_by_id( $signup_id );
			if ( $signup ) {
				$current[] = (int) $signup->transaction_id;
			}
		}
		if ( 1 !== count( array_unique( $current ) ) ) {
			return null;
		}
		if ( (int) $transaction->id === $current[0] ) {
			return $transaction;
		}

		$newest = TransactionStore::get( $current[0] );
		return $newest && self::retries( $newest, (int) $transaction->id ) ? $newest : null;
	}

	/**
	 * Whether a transaction was created by a retry.
	 *
	 * @param object $transaction Transaction.
	 * @return int The transaction it retries, or 0.
	 */
	public static function retry_of( $transaction ) {
		$metadata = json_decode( (string) ( $transaction->metadata ?? '' ), true );
		return is_array( $metadata ) ? (int) ( $metadata['retry_of_transaction_id'] ?? 0 ) : 0;
	}

	/**
	 * Whether an attempt goes back to an earlier one, directly or through
	 * the retries between them.
	 *
	 * @param object $attempt    Newer attempt.
	 * @param int    $earlier_id Earlier attempt's transaction ID.
	 * @return bool
	 */
	private static function retries( $attempt, $earlier_id ) {
		for ( $step = 0; $attempt && $step < self::MAX_ATTEMPTS; $step++ ) {
			$previous = self::retry_of( $attempt );
			if ( $previous === $earlier_id ) {
				return true;
			}
			$attempt = $previous ? TransactionStore::get( $previous ) : null;
		}
		return false;
	}
}
