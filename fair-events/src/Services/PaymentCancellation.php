<?php
/**
 * Payment Cancellation Service
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\EventSignup;
use FairEvents\Payments\PaymentGateway;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Lets a buyer give up a get-tickets payment (#2914).
 */
class PaymentCancellation {

	/**
	 * Payments a buyer can give up. Open ones are abandoned locally; a later
	 * paid notification still confirms them. Those the provider already ended
	 * only need whatever hold they still have released.
	 */
	const CANCELLABLE_STATUSES = array( 'pending_payment', 'pending', 'open', 'failed', 'canceled', 'expired' );

	/**
	 * Cancel an in-progress or failed get-tickets payment: release its
	 * signup row(s) — marked failed, hold cleared — and clear the session
	 * cookie, so "Cancel and start over" doesn't resurrect the same checkout
	 * on the next load. When the rows can't all be released, nothing
	 * changes and the visitor can try again.
	 *
	 * @param object $transaction Transaction the buyer may act on.
	 * @return array|WP_Error 'success', the payment's state when it was made after all, or an error.
	 */
	public static function cancel( $transaction ) {
		$metadata = ! empty( $transaction->metadata ) ? json_decode( $transaction->metadata, true ) : array();
		if ( ( $metadata['source'] ?? '' ) !== 'fair-events-get-tickets' ) {
			return new WP_Error(
				'invalid_retry_source',
				__( 'This payment is not manageable from this endpoint.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		$signup_ids = PurchaseLifecycle::current_signup_ids( $transaction );
		if ( empty( $signup_ids ) ) {
			return self::unsafe_error();
		}

		if ( ! empty( $transaction->mollie_payment_id ) ) {
			$transaction = PaymentGateway::sync( (int) $transaction->id, true );
			if ( ! $transaction || is_wp_error( $transaction ) ) {
				return new WP_Error(
					'payment_status_unavailable',
					__( 'We could not verify the payment status. Please try again.', 'fair-events' ),
					array( 'status' => 502 )
				);
			}
		}

		if ( 'paid' === (string) $transaction->status ) {
			return self::confirmed( $transaction );
		}

		return in_array( (string) $transaction->status, self::CANCELLABLE_STATUSES, true )
			? self::release( $transaction, $signup_ids )
			: self::unsafe_error();
	}

	/**
	 * Release the signups of a payment that isn't paid.
	 *
	 * @param object $transaction Transaction.
	 * @param int[]  $signup_ids  Signups it is the current attempt of.
	 * @return array|WP_Error
	 */
	private static function release( $transaction, array $signup_ids ) {
		$released = EventSignup::release_for_restart( (int) $transaction->id, $signup_ids );
		if ( 'unsafe' === $released ) {
			return self::unsafe_error();
		}

		// A payment confirmed while the rows were being released stays
		// confirmed: either a row already was, or the paid hook confirms the
		// released rows once it gets their lock.
		$transaction = PaymentGateway::get_transaction( (int) $transaction->id ) ?? $transaction;
		if ( 'confirmed' === $released || 'paid' === (string) $transaction->status ) {
			return array_merge( self::confirmed( $transaction ), array( 'state' => 'confirmed' ) );
		}

		SignupPaymentSession::clear();

		return array( 'success' => true );
	}

	/**
	 * Tell the buyer that the payment they cancel was made after all.
	 *
	 * @param object $transaction Transaction.
	 * @return array
	 */
	private static function confirmed( $transaction ) {
		$signup_rows               = EventSignup::get_all_by_transaction_id( (int) $transaction->id );
		$state                     = SignupPaymentState::resolve_for_transaction( $transaction, $signup_rows, false );
		$state['lifecycle_status'] = 'confirmed';
		SignupPaymentSession::clear();

		return $state;
	}

	/**
	 * Error for a payment that can't be given up as it stands.
	 *
	 * @return WP_Error
	 */
	private static function unsafe_error() {
		return new WP_Error(
			'invalid_cancel_state',
			__( 'This payment could not be cancelled safely. Please try again.', 'fair-events' ),
			array( 'status' => 409 )
		);
	}
}
