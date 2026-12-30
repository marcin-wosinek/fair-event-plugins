<?php
/**
 * Checkout Completion Service
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEventsShared\Participants\LinkState;
use FairEvents\Models\CheckoutKey;
use FairEvents\Models\EventDates;
use FairEvents\Models\EventSignup;
use FairEvents\Models\EventTicket;

defined( 'WPINC' ) || die;

/**
 * Runs what a get-tickets checkout does once its signups are saved: the
 * signup hooks companion plugins listen to, the buyer's custom-question
 * answers and the transaction hook, in that order.
 *
 * The caller decides when a checkout gets here and what happens to its state
 * afterwards (see CheckoutReservation for how it was reserved or repeated).
 */
class CheckoutCompletion {

	/**
	 * Run a checkout's signup hooks, once: the companion plugin's
	 * participant link and confirmation for each signup row, the buyer's
	 * custom-question answers, and — when paid — the transaction link.
	 * Does nothing for a checkout whose hooks already ran.
	 *
	 * @param array    $checkout          Checkout, see CheckoutReservation::reserve().
	 * @param object[] $signups           The checkout's signup rows.
	 * @param int|null $transaction_id    Transaction paying for them, or null on the free path.
	 * @param string   $participant_token Companion credential, or '' for none.
	 * @param array    $request_context   What the request says about itself: 'register_another_person' (bool).
	 * @param callable $request_answers   Reads the answers from the request, as sanitized answers or a
	 *                                    WP_Error; called only for a checkout saved without them.
	 * @return void
	 */
	public static function complete( array $checkout, array $signups, $transaction_id, $participant_token, array $request_context, callable $request_answers ) {
		if ( $checkout['hooks_fired'] ) {
			return;
		}

		$ticket_selection = $checkout['context']['ticket_selection'] ?? array();
		// The answers accepted when the checkout was created. A checkout
		// recorded before they were kept with it reads them from the request.
		$answers = $checkout['context']['answers'] ?? null;
		if ( ! is_array( $answers ) ) {
			$answers = $request_answers();
		}
		if ( is_wp_error( $answers ) ) {
			$answers = array();
		}

		$signup_ids = array();
		foreach ( $signups as $signup ) {
			$signup_ids[] = (int) $signup->id;
			// The positional name stays the stored name; the surname is added
			// to the context so listeners written for a single name keep
			// working (#2215).
			$signup_context            = $request_context;
			$signup_context['surname'] = (string) ( $signup->surname ?? '' );
			self::signup_created( $signup, $ticket_selection, $transaction_id, $participant_token, $signup_context );
			self::save_answers( (int) $signup->id, (int) $signup->event_date_id, $answers );
		}

		if ( $transaction_id ) {
			self::transaction_created( (int) $transaction_id, $signup_ids );
		}

		if ( $checkout['id'] ) {
			CheckoutKey::mark_hooks_fired( $checkout['id'] );
		}
	}

	/**
	 * Fire the sanctioned extension point for plugins (e.g. fair-audience)
	 * that want to attach viewer identity / participant records to a signup
	 * created through the base route, instead of owning a competing create
	 * route. See REST_API_BACKEND.md for the documented contract.
	 *
	 * @param object   $signup            The fair_events_signups row.
	 * @param array    $ticket_selection  Ticket selection: 'ticket_type_id', 'quantity',
	 *                                    'ticket_option_ids' (or 'event_date_ids' for
	 *                                    'multiple_instances' types), and 'mailing_opt_in'.
	 * @param int|null $transaction_id    fair-payments-connector transaction ID, or null on the free path.
	 * @param string   $participant_token Companion credential, or '' for none.
	 * @param array    $signup_context    The request context and the signup's 'surname'.
	 * @return void
	 */
	private static function signup_created( $signup, $ticket_selection, $transaction_id, $participant_token, array $signup_context ) {
		/**
		 * Fires after a signup row is persisted through the base create path.
		 *
		 * @param int      $signup_id        The fair_events_signups row just created.
		 * @param int      $event_date_id    Event-date ID the signup targets.
		 * @param string   $name             Buyer name as stored (without the surname).
		 * @param string   $email            Buyer email.
		 * @param array    $ticket_selection Ticket selection details.
		 * @param int|null $transaction_id   fair-payments-connector transaction ID, or null on the free path.
		 * @param string   $participant_token Optional companion credential.
		 * @param array    $request_context  What the request says about itself: 'register_another_person' (bool),
		 *                                   and 'surname' (string, empty when none) — the buyer's surname.
		 */
		do_action( 'fair_events_signup_created', (int) $signup->id, (int) $signup->event_date_id, (string) $signup->name, (string) $signup->email, $ticket_selection, $transaction_id, $participant_token, $signup_context );
	}

	/**
	 * Fire the post-signup transaction hook, once every signup row a
	 * transaction pays for has been attached to it and had its
	 * fair_events_signup_created listeners run, and before payment is
	 * initiated. A companion plugin links the transaction to the
	 * participant its signups now carry. Also fired for a retried payment.
	 *
	 * @param int   $transaction_id fair-payments-connector transaction ID.
	 * @param int[] $signup_ids     Signup rows the transaction pays for.
	 * @return void
	 */
	public static function transaction_created( $transaction_id, array $signup_ids ) {
		/**
		 * Fires after a get-tickets transaction is attached to its signups.
		 *
		 * @param int   $transaction_id fair-payments-connector transaction ID.
		 * @param int[] $signup_ids     Signup rows the transaction pays for.
		 */
		do_action( 'fair_events_signup_transaction_created', $transaction_id, $signup_ids );
	}

	/**
	 * Save sanitized custom-question answers for a signup, right after its
	 * fair_events_signup_created listeners ran, so the participant_id
	 * fair-audience's SignupHookBridge::link_participant() may have just set
	 * on the row is picked up; the submission stores null (anonymous) when
	 * fair-audience is inactive or the bridge left it unset. Nothing is saved
	 * for signups without custom questions, avoiding empty submissions.
	 *
	 * The purchase's one answer set belongs to its first ticket (lowest
	 * position), looked up here from the signup just saved — never taken
	 * from the request — so a later purchase by the same participant gets
	 * its own submission instead of replacing this one's answers.
	 *
	 * @param int   $signup_id     The fair_events_signups row just created.
	 * @param int   $event_date_id Event-date ID the signup targets.
	 * @param array $answers       Sanitized answers.
	 * @return void
	 */
	private static function save_answers( $signup_id, $event_date_id, array $answers ) {
		if ( ! $answers || ! class_exists( \FairForm\Services\QuestionnaireService::class ) ) {
			return;
		}

		$signup         = EventSignup::get_by_id( $signup_id );
		$link_state     = $signup ? EventSignup::derived_link_state( array( $signup ) ) : LinkState::UNKNOWN;
		$participant_id = $signup && $signup->participant_id ? (int) $signup->participant_id : null;

		// Anonymized between the purchase and this late finish: the buyer's
		// answers were erased and must not come back.
		if ( $signup && LinkState::CLEARED === $link_state && '' === (string) $signup->email ) {
			return;
		}

		$event_date = EventDates::get_by_id( $event_date_id );
		$event_id   = $event_date && ! empty( $event_date->event_id ) ? (int) $event_date->event_id : 0;

		$service = new \FairForm\Services\QuestionnaireService();
		$service->save_answers(
			$participant_id,
			$answers,
			$event_date_id,
			$event_id,
			__( 'Event Signup', 'fair-events' ),
			true,
			'',
			'',
			self::first_ticket_id( $signup_id, $event_date_id ),
			$link_state
		);
	}

	/**
	 * First ticket (lowest position) of a signup, provided it is on the
	 * event date the answers are saved for.
	 *
	 * @param int $signup_id     Signup row ID.
	 * @param int $event_date_id Event date the answers are saved for.
	 * @return int Ticket ID, or 0 when the signup has no such ticket.
	 */
	private static function first_ticket_id( $signup_id, $event_date_id ) {
		$tickets = EventTicket::get_by_signup_id( $signup_id );
		$first   = $tickets[0] ?? null;

		if ( ! $first || (int) $first->signup_id !== $signup_id || (int) $first->event_date_id !== $event_date_id ) {
			return 0;
		}

		return (int) $first->id;
	}
}
