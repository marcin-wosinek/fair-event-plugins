<?php
/**
 * Payment Retry Service
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\EventSignup;
use FairEvents\Payments\PaymentGateway;
use FairEvents\Payments\TransactionStore;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Pays for a get-tickets purchase again, keeping its retries in one line
 * (#3071): one request at a time decides about a purchase, and repeating a
 * retry whose answer was lost continues the attempt it started instead of
 * starting another.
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
	 * Statuses of a payment the buyer can still finish. A sync may have
	 * stored Mollie's own name for one.
	 */
	const UNFINISHED_STATUSES = array( 'pending_payment', 'open' );

	/**
	 * Pay for a purchase again. A payment that failed, was cancelled or
	 * expired gets a new transaction, because a transaction has one Mollie
	 * payment. One that is still open, or whose start was never answered,
	 * is continued: no second payment is created for it.
	 *
	 * @param int $transaction_id Attempt the buyer retries.
	 * @return array|WP_Error The payment to make, the payment's state when it was made after all, or an error.
	 */
	public static function retry( $transaction_id ) {
		return self::exclusively(
			(int) $transaction_id,
			static function () use ( $transaction_id ) {
				// Another request may have changed it while this one waited.
				$transaction = TransactionStore::get( $transaction_id );
				if ( ! $transaction || in_array( (string) $transaction->status, array( 'paid', 'pending' ), true ) ) {
					return self::not_retriable_error();
				}

				return self::retry_attempt( $transaction );
			}
		);
	}

	/**
	 * Run a callback while no other request retries the same purchase.
	 *
	 * @param int      $transaction_id Any attempt of the purchase.
	 * @param callable $callback       What to run.
	 * @return mixed The callback's result, or an error while another retry is running.
	 */
	private static function exclusively( $transaction_id, callable $callback ) {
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
	private static function current_attempt( $transaction ) {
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
		return (int) ( self::metadata( $transaction )['retry_of_transaction_id'] ?? 0 );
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

	/**
	 * Continue a purchase's current payment attempt, or start the next one.
	 * Runs while no other request retries the purchase.
	 *
	 * @param object $transaction Attempt the buyer retries.
	 * @return array|WP_Error
	 */
	private static function retry_attempt( $transaction ) {
		$metadata = self::metadata( $transaction );
		if ( ( $metadata['source'] ?? '' ) !== 'fair-events-get-tickets' ) {
			return new WP_Error(
				'invalid_retry_source',
				__( 'This payment is not retriable from this endpoint.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		$transaction = self::current_attempt( $transaction );
		if ( ! $transaction ) {
			return self::missing_context_error();
		}
		$metadata = self::metadata( $transaction );

		$transaction = self::ask_provider( $transaction );
		if ( is_wp_error( $transaction ) ) {
			return $transaction;
		}
		if ( 'paid' === $transaction->status ) {
			return self::confirmed( $transaction );
		}
		if ( 'pending' === $transaction->status ) {
			return self::not_retriable_error();
		}

		$signups     = array_values( array_filter( array_map( array( EventSignup::class, 'get_by_id' ), PurchaseLifecycle::current_signup_ids( $transaction ) ) ) );
		$buyer_email = self::buyer_email( $signups );
		if ( is_wp_error( $buyer_email ) ) {
			return $buyer_email;
		}

		$held = self::hold_places( $signups );
		if ( is_wp_error( $held ) ) {
			return $held;
		}

		if ( self::is_open( $transaction ) && ! empty( $transaction->checkout_url ) ) {
			return self::payment_required( $transaction, (string) $transaction->checkout_url, (int) $signups[0]->id );
		}

		if ( 'draft' === $transaction->status ) {
			$recorded = CheckoutPayment::record_attempt( (int) $transaction->id );
		} else {
			$transaction = self::create_attempt( $transaction, $metadata, $signups, $buyer_email );
			$recorded    = $transaction;
		}

		return is_wp_error( $recorded ) ? $recorded : self::start( $transaction, (int) $signups[0]->id );
	}

	/**
	 * Ask Mollie how an unfinished payment stands, before it is replaced.
	 *
	 * @param object $transaction Current attempt.
	 * @return object|WP_Error The attempt as it stands now, or an error when that can't be told.
	 */
	private static function ask_provider( $transaction ) {
		if ( ! self::is_open( $transaction ) ) {
			return $transaction;
		}

		$synced = PaymentGateway::sync( (int) $transaction->id, true );
		if ( $synced && ! is_wp_error( $synced ) ) {
			return $synced;
		}

		return ! empty( $transaction->checkout_url )
			? $transaction
			: new WP_Error(
				'payment_status_unavailable',
				__( 'We could not verify the payment status. Please try again.', 'fair-events' ),
				array( 'status' => 503 )
			);
	}

	/**
	 * Make sure a purchase still holds its places, so that it can be paid.
	 *
	 * @param object[] $signups Signup rows of the purchase.
	 * @return true|WP_Error
	 */
	private static function hold_places( array $signups ) {
		// The cleanup cron releases the hold (and the seats it reserves)
		// once payment_expires_at elapses — retrying past that point could
		// oversell, so it's refused rather than silently recreating the hold.
		$within_hold = array_filter(
			$signups,
			static function ( $signup ) {
				return $signup->payment_expires_at && strtotime( $signup->payment_expires_at . ' UTC' ) > time();
			}
		);
		if ( ! $within_hold ) {
			return new WP_Error(
				'retry_window_expired',
				__( 'This payment session has expired. Please start over.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		if ( ! PaymentGateway::is_configured() ) {
			return new WP_Error(
				'payment_unavailable',
				__( 'Paid tickets are not available because online payments are not configured.', 'fair-events' ),
				array( 'status' => 503 )
			);
		}

		// A failed payment released its places, which someone else may have
		// taken since. Take them back only if they are still available.
		$released = array_values(
			array_filter(
				$signups,
				static function ( $signup ) {
					return ! TicketCapacity::signup_holds_places( $signup );
				}
			)
		);
		if ( ! $released ) {
			return true;
		}

		$renewed = TicketCapacity::reserve(
			array_merge( array(), ...array_map( array( TicketCapacity::class, 'demands_for_signup' ), $released ) ),
			static function () use ( $released ) {
				foreach ( $released as $signup ) {
					if ( ! EventSignup::renew_hold( (int) $signup->id ) ) {
						return false;
					}
				}
				return true;
			}
		);
		if ( is_wp_error( $renewed ) ) {
			return $renewed;
		}

		return $renewed ? true : self::not_retriable_error();
	}

	/**
	 * Create the next attempt of a purchase whose payment is over, and move
	 * its signups to it.
	 *
	 * @param object   $transaction Attempt that is over.
	 * @param array    $metadata    Its metadata.
	 * @param object[] $signups     Signup rows of the purchase.
	 * @param string   $buyer_email Validated buyer email.
	 * @return object|WP_Error The new draft transaction, or an error.
	 */
	private static function create_attempt( $transaction, array $metadata, array $signups, $buyer_email ) {
		$line_items = array_map(
			static function ( $item ) {
				return array(
					'name'     => (string) $item->name,
					'quantity' => isset( $item->quantity ) ? (int) $item->quantity : 1,
					'amount'   => (float) $item->unit_amount,
				);
			},
			TransactionStore::line_items( (int) $transaction->id )
		);
		if ( ! $line_items ) {
			return new WP_Error(
				'invalid_retry_state',
				__( 'Original line items could not be loaded.', 'fair-events' ),
				array( 'status' => 500 )
			);
		}

		$event_date_id = (int) ( $metadata['event_date_id'] ?? $transaction->event_date_id ?? 0 );
		$user_id       = (int) ( $transaction->user_id ?? 0 );
		$signup_ids    = array_map(
			static function ( $signup ) {
				return (int) $signup->id;
			},
			$signups
		);

		// A purchase made for another person stays that person's when its
		// payment is retried: whoever the browser is remembered as never
		// stands in for the buyer.
		$request_context = array( 'register_another_person' => ! empty( $metadata['register_another_person'] ) );

		$new_transaction_id = PaymentGateway::create_transaction(
			$line_items,
			array(
				'currency'               => $transaction->currency,
				'description'            => $transaction->description,
				'event_date_id'          => $event_date_id,
				'post_id'                => CheckoutPayment::event_post_id( $event_date_id ),
				'user_id'                => $user_id ? $user_id : null,
				'participant_id'         => CheckoutPayment::participant_id( $signup_ids, $buyer_email, '', $request_context ),
				'email'                  => $buyer_email,
				'participant_link_state' => EventSignup::derived_link_state( $signups ),
				'metadata'               => array_merge(
					array(
						'source'                  => 'fair-events-get-tickets',
						'event_date_id'           => $event_date_id,
						'signup_ids'              => $signup_ids,
						'retry_of_transaction_id' => (int) $transaction->id,
						'email'                   => $buyer_email,
					),
					array_intersect_key(
						$metadata,
						array_flip( array( 'meta_fbp', 'meta_fbc', 'meta_source_url', 'meta_consent', 'register_another_person', TicketSessionCharges::METADATA_KEY ) )
					)
				),
			)
		);
		if ( is_wp_error( $new_transaction_id ) ) {
			return $new_transaction_id;
		}

		// The new attempt is linked before the purchases move to it, so a
		// purchase never points at an attempt missing from its history.
		$recorded = CheckoutPayment::record_attempt( (int) $new_transaction_id );
		if ( is_wp_error( $recorded ) ) {
			return $recorded;
		}

		foreach ( $signup_ids as $signup_id ) {
			EventSignup::update_transaction( $signup_id, (int) $new_transaction_id, 'pending_payment' );
		}
		CheckoutCompletion::transaction_created( (int) $new_transaction_id, $signup_ids );

		return TransactionStore::get( $new_transaction_id ) ?? self::not_retriable_error();
	}

	/**
	 * Start the payment of a purchase's draft attempt, or continue the one
	 * an earlier, unanswered request created for it.
	 *
	 * @param object $transaction Draft attempt.
	 * @param int    $signup_id   First signup of the purchase.
	 * @return array|WP_Error
	 */
	private static function start( $transaction, $signup_id ) {
		$transaction_id = (int) $transaction->id;

		// Before asking Mollie, so that a buyer who reloads the page after a
		// lost answer finds this attempt again.
		SignupPaymentSession::set( $signup_id, $transaction_id );

		$payment = PaymentGateway::resume_payment(
			$transaction_id,
			array( 'redirect_url' => CheckoutPayment::return_url( $transaction, (int) $transaction->event_date_id ) )
		);
		if ( ! is_wp_error( $payment ) ) {
			return self::payment_required( $transaction, (string) $payment['checkout_url'], $signup_id );
		}
		if ( 'payment_not_resumable' !== $payment->get_error_code() ) {
			return $payment;
		}

		// A payment was found at Mollie, and it is over already.
		$transaction = TransactionStore::get( $transaction_id );
		if ( $transaction && 'paid' === $transaction->status ) {
			return self::confirmed( $transaction );
		}

		return $transaction && in_array( (string) $transaction->status, TransactionStore::TERMINAL_STATUSES, true )
			? self::retry_attempt( $transaction )
			: self::not_retriable_error();
	}

	/**
	 * Send the buyer to the checkout of a retried payment.
	 *
	 * @param object $transaction  Attempt.
	 * @param string $checkout_url Its checkout page.
	 * @param int    $signup_id    First signup of the purchase.
	 * @return array
	 */
	private static function payment_required( $transaction, $checkout_url, $signup_id ) {
		SignupPaymentSession::set( $signup_id, (int) $transaction->id );

		return array(
			'status'         => 'payment_required',
			'checkout_url'   => esc_url_raw( $checkout_url ),
			'transaction_id' => (int) $transaction->id,
			'amount'         => $transaction->amount,
			'currency'       => $transaction->currency,
		);
	}

	/**
	 * Tell the buyer that the payment they retry was made after all.
	 *
	 * @param object $transaction Paid attempt.
	 * @return array
	 */
	private static function confirmed( $transaction ) {
		$signups                   = EventSignup::get_all_by_transaction_id( (int) $transaction->id );
		$state                     = SignupPaymentState::resolve_for_transaction( $transaction, $signups, false );
		$state['status']           = 'confirmed';
		$state['lifecycle_status'] = 'confirmed';
		SignupPaymentSession::clear();

		return $state;
	}

	/**
	 * Resolve one validated buyer email across every signup in a retry.
	 *
	 * @param object[] $signups Signup rows of the purchase.
	 * @return string|WP_Error Validated email or a safe retry-context error.
	 */
	private static function buyer_email( array $signups ) {
		$emails = array();
		foreach ( $signups as $signup ) {
			$email = sanitize_email( (string) ( $signup->email ?? '' ) );
			if ( ! is_email( $email ) || $email !== (string) $signup->email ) {
				return self::missing_context_error();
			}
			$emails[] = $email;
		}

		$emails = array_values( array_unique( $emails ) );

		return 1 === count( $emails ) ? $emails[0] : self::missing_context_error();
	}

	/**
	 * Whether an attempt has a payment at Mollie the buyer can still finish.
	 *
	 * @param object $transaction Transaction.
	 * @return bool
	 */
	private static function is_open( $transaction ) {
		return in_array( (string) $transaction->status, self::UNFINISHED_STATUSES, true ) && ! empty( $transaction->mollie_payment_id );
	}

	/**
	 * A transaction's metadata.
	 *
	 * @param object $transaction Transaction.
	 * @return array Empty when it has none that can be read.
	 */
	private static function metadata( $transaction ) {
		$metadata = json_decode( (string) ( $transaction->metadata ?? '' ), true );

		return is_array( $metadata ) ? $metadata : array();
	}

	/**
	 * Error for a payment that is made, or being made, already.
	 *
	 * @return WP_Error
	 */
	private static function not_retriable_error() {
		return new WP_Error(
			'invalid_retry_state',
			__( 'This payment cannot be retried.', 'fair-events' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Error for a payment whose purchase can't be told.
	 *
	 * @return WP_Error
	 */
	private static function missing_context_error() {
		return new WP_Error(
			'invalid_retry_state',
			__( 'This payment is missing context needed to retry.', 'fair-events' ),
			array( 'status' => 409 )
		);
	}
}
