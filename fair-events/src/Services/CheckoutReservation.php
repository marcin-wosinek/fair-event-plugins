<?php
/**
 * Checkout Reservation Service
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\CheckoutKey;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Reserves the places of a get-tickets checkout, and resolves a repeated
 * idempotency key to the checkout it already created (see CheckoutKey).
 *
 * Both return the checkout's data; carrying it to its result (signup hooks,
 * payment, response) is the caller's.
 */
class CheckoutReservation {

	/**
	 * How long a repeated request waits for the request already finishing
	 * its checkout, in seconds.
	 */
	const WAIT_SECONDS = 8;

	/**
	 * Save a checkout's signup rows once every place they need is available,
	 * and — for a request carrying an idempotency key — record the key with
	 * them, in the same transaction and under the same capacity locks. Two
	 * requests with one key therefore run one after the other, and the
	 * second finds the first one's record instead of checking capacity or
	 * saving again.
	 *
	 * @param string   $idempotency_key Idempotency key, or '' for none.
	 * @param string   $fingerprint     Fingerprint of the purchase details.
	 * @param array    $context         What finishing the checkout needs: 'ticket_selection', 'amount',
	 *                                  'payment' (line_items, description, currency, event_date_id; null when
	 *                                  free), 'shared' (several signups under one transaction) and
	 *                                  'answers' (the custom-question answers accepted for the purchase).
	 * @param array[]  $demands         Places needed, see TicketCapacity::reserve().
	 * @param callable $save            Saves the signup rows; returns their IDs or false.
	 * @return array|WP_Error The checkout: 'id' (0 without a key), 'state', 'claim_token',
	 *                        'signup_ids', 'context', 'hooks_fired' and 'created' (false when
	 *                        the key already had a purchase, see replay()); or an error.
	 */
	public static function reserve( $idempotency_key, $fingerprint, array $context, array $demands, callable $save ) {
		$claim_token = wp_generate_password( 32, false );
		$key_id      = 0;

		$result = TicketCapacity::reserve(
			$demands,
			static function () use ( $idempotency_key, $fingerprint, $context, $claim_token, $save, &$key_id ) {
				if ( '' !== $idempotency_key ) {
					$key_id = (int) CheckoutKey::create( $idempotency_key, $fingerprint, $context, $claim_token );
					if ( ! $key_id ) {
						return false;
					}
				}

				$signup_ids = $save();
				if ( ! $signup_ids ) {
					return false;
				}

				if ( $key_id && ! CheckoutKey::set_signup_ids( $key_id, $signup_ids ) ) {
					return false;
				}

				return array_map( 'intval', $signup_ids );
			},
			'' === $idempotency_key
				? null
				: static function () use ( $idempotency_key ) {
					return CheckoutKey::find( $idempotency_key );
				}
		);

		if ( is_wp_error( $result ) ) {
			return $result;
		}

		if ( is_object( $result ) ) {
			return self::replay( $result, $fingerprint );
		}

		if ( ! $result ) {
			// A request with the same key may have recorded it meanwhile.
			$existing = '' !== $idempotency_key ? CheckoutKey::find( $idempotency_key ) : null;
			if ( $existing ) {
				return self::replay( $existing, $fingerprint );
			}

			return new WP_Error(
				'db_error',
				__( 'Failed to save signup. Please try again.', 'fair-events' ),
				array( 'status' => 500 )
			);
		}

		return array(
			'id'          => $key_id,
			'state'       => CheckoutKey::STATE_OPEN,
			'claim_token' => $claim_token,
			'signup_ids'  => $result,
			'context'     => $context,
			'hooks_fired' => false,
			'created'     => true,
		);
	}

	/**
	 * Resolve a request whose idempotency key already has a purchase to that
	 * purchase's checkout, never a new signup, reservation or charge.
	 *
	 * A checkout that was interrupted (the first request failed part-way,
	 * e.g. at the payment provider) is claimed, to be continued from what was
	 * saved. While the first request is still finishing it, this one waits
	 * for its result.
	 *
	 * @param object $record      Checkout key row.
	 * @param string $fingerprint Fingerprint of this request's purchase details.
	 * @return array|WP_Error Checkout to finish, see reserve(); or an error.
	 */
	public static function replay( $record, $fingerprint ) {
		if ( ! hash_equals( (string) $record->fingerprint, (string) $fingerprint ) ) {
			return new WP_Error(
				'idempotency_key_reused',
				__( 'This purchase was already submitted with different details. Reload the page and try again.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		$claim_token = '';
		if ( CheckoutKey::STATE_OPEN === $record->state ) {
			$claim_token = wp_generate_password( 32, false );
			$claimed     = self::claim( (int) $record->id, $claim_token );
			$record      = CheckoutKey::get_by_id( (int) $record->id );

			if ( ! $record ) {
				return self::closed_error();
			}

			if ( CheckoutKey::STATE_OPEN === $record->state && ! $claimed ) {
				return self::in_progress_error();
			}
		}

		return array(
			'id'          => (int) $record->id,
			'state'       => (string) $record->state,
			'claim_token' => $claim_token,
			'signup_ids'  => CheckoutKey::signup_ids( $record ),
			'context'     => CheckoutKey::context( $record ),
			'hooks_fired' => (bool) $record->hooks_fired,
			'created'     => false,
		);
	}

	/**
	 * Claim an open checkout to continue it, waiting a moment for the
	 * request that is finishing it.
	 *
	 * @param int    $checkout_id Checkout key row ID.
	 * @param string $claim_token Claim token of this request.
	 * @return bool True when this request holds the claim; false when the checkout
	 *              was finished meanwhile or is still being worked on.
	 */
	private static function claim( $checkout_id, $claim_token ) {
		$deadline = microtime( true ) + self::WAIT_SECONDS;

		do {
			if ( CheckoutKey::claim( $checkout_id, $claim_token ) ) {
				return true;
			}

			$record = CheckoutKey::get_by_id( $checkout_id );
			if ( ! $record || CheckoutKey::STATE_OPEN !== $record->state ) {
				return false;
			}

			usleep( 200000 );
		} while ( microtime( true ) < $deadline );

		return false;
	}

	/**
	 * Error for a key whose purchase is over without being confirmed. The
	 * key stays used: buying again takes a new key.
	 *
	 * @return WP_Error
	 */
	public static function closed_error() {
		return new WP_Error(
			'checkout_closed',
			__( 'This purchase has ended and can no longer be paid. Submit the form again to start a new one.', 'fair-events' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Error for a key whose checkout another request is still finishing.
	 *
	 * @return WP_Error
	 */
	public static function in_progress_error() {
		return new WP_Error(
			'checkout_in_progress',
			__( 'This purchase is still being processed. Please wait a moment and try again.', 'fair-events' ),
			array( 'status' => 409 )
		);
	}
}
