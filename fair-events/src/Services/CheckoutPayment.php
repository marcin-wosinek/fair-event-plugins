<?php
/**
 * Checkout Payment Service
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\CheckoutKey;
use FairEvents\Models\EventDates;
use FairEvents\Models\EventSignup;
use FairEvents\Payments\PaymentGateway;
use FairEvents\Payments\TransactionStore;
use FairEventsShared\LineItemTotals;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Creates and starts the payment of a get-tickets checkout (#2914), and what
 * a retried payment (PaymentRetry) needs for the same. Works on values the
 * caller already resolved, never on the REST request.
 *
 * The caller runs the checkout's completion between prepare() and start():
 * the payment links exist before the signup hooks run, and the hooks have
 * run before Mollie is asked.
 */
class CheckoutPayment {

	/**
	 * Find the transaction a checkout's signups are paid with, or create it,
	 * and record its payment links.
	 *
	 * Only an open checkout gets a new transaction. One whose places were
	 * released, because its payment failed, was cancelled or ran out of
	 * time, is closed: nothing more is charged for it.
	 *
	 * @param array    $checkout Checkout, see CheckoutReservation::reserve().
	 * @param object[] $signups  The checkout's signup rows.
	 * @param array    $buyer    What the request says about its buyer:
	 *                           'user_id' (int, 0 for none), 'participant_token' (string),
	 *                           'request_context' (array) and 'attribution' (array, kept in the metadata).
	 * @return int|null|WP_Error Transaction ID, null when the purchase is paid already, or an error.
	 */
	public static function prepare( array $checkout, array $signups, array $buyer ) {
		$all_confirmed = true;
		$holds_places  = true;
		foreach ( $signups as $signup ) {
			$all_confirmed = $all_confirmed && 'confirmed' === $signup->status;
			$holds_places  = $holds_places && TicketCapacity::signup_holds_places( $signup );
		}
		if ( $all_confirmed ) {
			return null;
		}

		// A retried payment moved the signups to a newer transaction; the
		// one they carry now is the one that counts.
		$transaction_id = (int) $signups[0]->transaction_id;
		$transaction    = $transaction_id ? TransactionStore::get( $transaction_id ) : null;
		if ( $transaction && 'paid' === $transaction->status ) {
			return null;
		}

		if ( ! $holds_places || ( ! $transaction && CheckoutKey::STATE_OPEN !== $checkout['state'] ) ) {
			return CheckoutReservation::closed_error();
		}

		if ( ! $transaction ) {
			$transaction_id = self::create_transaction( $checkout, $signups, $buyer );
			if ( is_wp_error( $transaction_id ) ) {
				return $transaction_id;
			}
		}

		// After the payment history cutover the attempt's links are written
		// before the buyer is sent to pay. It's a no-op once written, so a
		// checkout continued after an interruption records them then.
		$recorded = self::record_attempt( $transaction_id );

		return is_wp_error( $recorded ) ? $recorded : $transaction_id;
	}

	/**
	 * Start a transaction's payment, or continue the one an earlier request
	 * started, and remember it for the buyer's browser.
	 *
	 * @param object $transaction   Transaction returned by prepare().
	 * @param int    $signup_id     First signup of the purchase.
	 * @param int    $event_date_id Event date the purchase was made on.
	 * @return string|null|WP_Error Checkout URL, null when the purchase turned out to be paid, or an error.
	 */
	public static function start( $transaction, $signup_id, $event_date_id ) {
		$transaction_id = (int) $transaction->id;

		$started = PaymentGateway::resume_payment(
			$transaction_id,
			array( 'redirect_url' => self::return_url( $transaction, $event_date_id ) )
		);

		if ( ! is_wp_error( $started ) ) {
			SignupPaymentSession::set( (int) $signup_id, $transaction_id );

			return (string) $started['checkout_url'];
		}
		if ( 'payment_not_resumable' !== $started->get_error_code() ) {
			return $started;
		}

		// The payment of an earlier, unanswered request may have been
		// found, and be over already.
		$transaction = TransactionStore::get( $transaction_id ) ?? $transaction;
		if ( 'paid' === $transaction->status ) {
			return null;
		}

		// 'pending' is a payment in flight at the bank: neither payable
		// again nor over.
		return 'pending' === $transaction->status
			? new WP_Error(
				'payment_processing',
				__( 'Your payment is being processed. You will receive a confirmation email once it is complete.', 'fair-events' ),
				array( 'status' => 409 )
			)
			: CheckoutReservation::closed_error();
	}

	/**
	 * Write an attempt's payment links (PurchaseLifecycle) before the buyer
	 * is sent to pay.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return true|WP_Error True when recorded; an error the buyer can retry
	 *                       otherwise.
	 */
	public static function record_attempt( $transaction_id ) {
		$recorded = PurchaseLifecycle::record_attempt( (int) $transaction_id );
		if ( ! is_wp_error( $recorded ) ) {
			return true;
		}

		return new WP_Error(
			'payment_not_recorded',
			__( 'Your purchase could not be recorded right now. Please try again in a moment.', 'fair-events' ),
			array(
				'status' => 503,
				'reason' => $recorded->get_error_code(),
			)
		);
	}

	/**
	 * Where Mollie sends the buyer back to: the purchase's page, with the
	 * transaction's access token, which gates the payment status the page
	 * polls.
	 *
	 * @param object $transaction   Transaction.
	 * @param int    $event_date_id Event date the purchase targets.
	 * @return string
	 */
	public static function return_url( $transaction, $event_date_id ) {
		return add_query_arg(
			array(
				'fair_payment_callback' => 'true',
				'transaction_id'        => (int) $transaction->id,
				'token'                 => $transaction->access_token,
			),
			self::return_page( (int) $event_date_id )
		);
	}

	/**
	 * Resolve the event post a purchase's transaction belongs to.
	 *
	 * Generated occurrences resolve through their series master, so a
	 * series purchase links to the series' own event. Dates without a
	 * linked post (standalone/external) return null and checkout proceeds
	 * without a post link.
	 *
	 * @param int $event_date_id Event-date ID the purchase targets.
	 * @return int|null Event post ID, or null if the date has no linked post.
	 */
	public static function event_post_id( $event_date_id ) {
		$event_date = $event_date_id ? EventDates::get_by_id( $event_date_id ) : null;
		$post_id    = $event_date ? (int) $event_date->get_resolved_event_id() : 0;

		return $post_id ? $post_id : null;
	}

	/**
	 * Ask a companion plugin which participant a purchase's transaction
	 * belongs to, before the transaction is created, so it is linked to the
	 * same participant the fair_events_signup_created listener will use
	 * rather than to whatever a general email lookup finds.
	 *
	 * @param int[]  $signup_ids        Signup rows the transaction pays for.
	 * @param string $email             Buyer email.
	 * @param string $participant_token Companion credential, or '' for none.
	 * @param array  $request_context   What the request says about itself: 'register_another_person' (bool).
	 * @return int|null Participant ID, or null to let the payments connector resolve it.
	 */
	public static function participant_id( array $signup_ids, $email, $participant_token, array $request_context ) {
		/**
		 * Filters the participant a get-tickets transaction is created for.
		 *
		 * @param int|null $participant_id    Participant ID; null by default.
		 * @param int[]    $signup_ids        Signup rows the transaction pays for.
		 * @param string   $email             Buyer email.
		 * @param string   $participant_token Optional companion credential.
		 * @param array    $request_context   What the request says about itself: 'register_another_person' (bool).
		 */
		$participant_id = apply_filters( 'fair_events_signup_transaction_participant_id', null, $signup_ids, $email, $participant_token, $request_context );

		return $participant_id ? (int) $participant_id : null;
	}

	/**
	 * Create the transaction a checkout's signups are paid with, from the
	 * payment planned when they were saved, and attach it to them.
	 *
	 * @param array    $checkout Checkout, see CheckoutReservation::reserve().
	 * @param object[] $signups  The checkout's signup rows.
	 * @param array    $buyer    See prepare().
	 * @return int|WP_Error Transaction ID, or an error.
	 */
	private static function create_transaction( array $checkout, array $signups, array $buyer ) {
		$payment         = $checkout['context']['payment'];
		$event_date_id   = (int) $payment['event_date_id'];
		$email           = (string) $signups[0]->email;
		$request_context = $buyer['request_context'];
		$signup_ids      = array_map(
			static function ( $signup ) {
				return (int) $signup->id;
			},
			$signups
		);

		$transaction_id = PaymentGateway::create_transaction(
			$payment['line_items'],
			array(
				'currency'               => $payment['currency'],
				'description'            => $payment['description'],
				'event_date_id'          => $event_date_id,
				'post_id'                => self::event_post_id( $event_date_id ),
				'user_id'                => $buyer['user_id'] ? $buyer['user_id'] : null,
				'participant_id'         => self::participant_id( $signup_ids, $email, $buyer['participant_token'], $request_context ),
				'email'                  => $email,
				'participant_link_state' => EventSignup::derived_link_state( $signups ),
				// The amount the signups were saved with; a transaction for
				// any other total is refused.
				'expected_amount'        => LineItemTotals::normalize_amount( $checkout['context']['amount'] ),
				'metadata'               => array_merge(
					array(
						'source'        => 'fair-events-get-tickets',
						'event_date_id' => $event_date_id,
					),
					// A 'multiple_instances' purchase stores one signup row ID per chosen occurrence.
					empty( $checkout['context']['shared'] ) ? array( 'signup_id' => $signup_ids[0] ) : array( 'signup_ids' => $signup_ids ),
					array( 'email' => $email ),
					// Kept with the payment, so a retry resolves its buyer
					// the same way without the request that started it.
					$request_context['register_another_person'] ? array( 'register_another_person' => true ) : array(),
					// What each activity reservation cost, so one can be
					// released on its own (#2637, #2929).
					TicketSessionCharges::metadata( $payment['line_items'], $signup_ids ),
					$buyer['attribution']
				),
			)
		);

		if ( is_wp_error( $transaction_id ) ) {
			return $transaction_id;
		}

		foreach ( $signup_ids as $signup_id ) {
			EventSignup::update_transaction( $signup_id, (int) $transaction_id );
		}

		return (int) $transaction_id;
	}

	/**
	 * Resolve the page the buyer should return to after checkout.
	 *
	 * This runs inside a REST request, which carries no post context —
	 * get_permalink() is always false here, so it must never be used for the
	 * redirect. Prefer the page the purchase was made from (same-site referer,
	 * which also preserves ?event_date= on standalone pages), then the event's
	 * own page, then the homepage.
	 *
	 * @param int $event_date_id Event-date ID the purchase targets.
	 * @return string Absolute same-site URL.
	 */
	private static function return_page( $event_date_id ) {
		$referer   = wp_get_referer();
		$validated = $referer ? wp_validate_redirect( $referer, '' ) : '';
		if ( $validated ) {
			return $validated;
		}

		$event_date = EventDates::get_by_id( $event_date_id );
		$permalink  = $event_date && ! empty( $event_date->event_id ) ? get_permalink( (int) $event_date->event_id ) : '';

		return $permalink ? $permalink : home_url( '/' );
	}
}
