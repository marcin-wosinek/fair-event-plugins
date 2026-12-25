<?php
/**
 * Organizer-initiated ticket refunds
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Core\Cron;
use FairEvents\Models\EventSignup;
use FairEvents\Models\EventTicket;
use FairEvents\Models\EventTicketActivity;
use FairEvents\Models\SignupPaymentLink;
use FairEvents\Models\TicketRefund;
use FairEvents\Models\TicketType;
use FairEvents\Payments\PaymentGateway;
use FairEvents\Payments\StandaloneRefunds;
use FairEvents\Payments\TransactionStore;
use FairEventsShared\LineItemTotals;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Refunds the full base-ticket price of one ticket through its original
 * Mollie payment (#2469).
 *
 * A ticket is eligible only when its price can be proven from the
 * checkout's own records: one paid charge of a Fair Events checkout for its
 * purchase alone, whose payment has exactly one ticket line, that line's
 * quantity is the purchase's number of tickets, every ticket has the
 * purchase's type, and nothing else was paid for it (activities, add-ons,
 * an upgrade, a shared or series payment, another paid attempt). The refund
 * is that line's unit price, in the payment's currency.
 *
 * The attempt is recorded, holding the ticket's admission, before Mollie is
 * contacted. A refund whose answer was lost is found again through its
 * operation identifier, never sent twice. Only a refund Mollie reports as
 * `refunded` invalidates the ticket and releases its places, once; a
 * failed, canceled or refused one lifts the hold and leaves the places
 * held as they were.
 *
 * A ticket's paid sessions (#2637) are refunded the same way, one
 * reservation at a time, each for the net amount its checkout recorded
 * (see TicketSessionCharges). Such a refund holds only its reservation: it
 * reserves its amount against the original payment, and its success marks
 * that reservation refunded, releasing its place once, while the ticket and
 * its other sessions stay valid. A whole-ticket refund then covers what
 * remains, and waits while a session refund of the ticket is undecided.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketRefunds {

	const CRON_HOOK  = 'fair_events_ticket_refunds_sync';
	const SYNC_BATCH = 25;

	/**
	 * How long an attempt with no answer is looked for before it counts as
	 * never created: longer than any request could still be on its way.
	 */
	const LOST_AFTER = 10 * MINUTE_IN_SECONDS;

	/**
	 * Seconds to wait for another refund of the same payment.
	 */
	const LOCK_TIMEOUT = 5;

	/**
	 * Register the recurring sync.
	 *
	 * @return void
	 */
	public static function init() {
		// phpcs:ignore WordPress.WP.CronInterval.ChangeDetected -- Cron::add_fifteen_minutes() registers a fifteen-minute interval.
		add_filter( 'cron_schedules', array( Cron::class, 'add_fifteen_minutes' ) );
		add_action( self::CRON_HOOK, array( self::class, 'sync' ) );
		add_action( 'init', array( self::class, 'maybe_schedule' ), 20 );
	}

	/**
	 * Schedule the sync once refunds can be stored.
	 *
	 * @return void
	 */
	public static function maybe_schedule() {
		if ( TicketRefund::available() ) {
			Cron::ensure_recurring( self::CRON_HOOK, Cron::FIFTEEN_MINUTES, time() + MINUTE_IN_SECONDS );
		}
	}

	/**
	 * Remove the scheduled sync.
	 *
	 * @return void
	 */
	public static function unschedule() {
		wp_clear_scheduled_hook( self::CRON_HOOK );
	}

	/**
	 * What refunding a ticket would do, or why it can't be refunded.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return array{eligible: bool, reason: string|null, message: string|null, amount: string|null, currency: string|null, refunded_amount: string|null, transaction: array|null, refund: array|null}|WP_Error
	 *         WP_Error only when the ticket doesn't exist. `refunded_amount`
	 *         is what completed session refunds of the ticket returned.
	 */
	public static function preview( int $ticket_id ) {
		$ticket = EventTicket::get_by_id( $ticket_id );
		if ( ! $ticket ) {
			return self::not_found();
		}

		return self::describe( self::plan( $ticket ), self::current_refund( $ticket_id ), $ticket_id );
	}

	/**
	 * What refunding one session (activity reservation) of a ticket would
	 * do, or why it can't be refunded.
	 *
	 * @param int $activity_id Ticket activity row ID.
	 * @return array|WP_Error Same shape as preview(); WP_Error only when the reservation doesn't exist.
	 */
	public static function preview_activity( int $activity_id ) {
		$activity = EventTicketActivity::get_by_id( $activity_id );
		$ticket   = $activity ? EventTicket::get_by_id( (int) $activity->ticket_id ) : null;
		if ( ! $activity || ! $ticket ) {
			return self::activity_not_found();
		}

		return self::describe( self::plan_activity( $ticket, $activity ), self::current_activity_refund( $activity_id ), (int) $ticket->id );
	}

	/**
	 * A plan, or the reason there is none, as the preview returns it.
	 *
	 * @param array|WP_Error $plan      Result of plan() or plan_activity().
	 * @param array|null     $current   Latest refund of the same scope.
	 * @param int            $ticket_id Ticket ID.
	 * @return array
	 */
	private static function describe( $plan, $current, int $ticket_id ) {
		$refunded = number_format( TicketRefund::refunded_activity_cents( $ticket_id ) / 100, 2, '.', '' );

		if ( is_wp_error( $plan ) ) {
			return array(
				'eligible'        => false,
				'reason'          => $plan->get_error_code(),
				'message'         => $plan->get_error_message(),
				'amount'          => null,
				'currency'        => null,
				'refunded_amount' => $refunded,
				'transaction'     => $plan->get_error_data()['transaction'] ?? null,
				'refund'          => $current,
			);
		}

		return array(
			'eligible'        => true,
			'reason'          => null,
			'message'         => null,
			'amount'          => $plan['amount'],
			'currency'        => $plan['currency'],
			'refunded_amount' => $refunded,
			'transaction'     => $plan['transaction'],
			'refund'          => $current,
		);
	}

	/**
	 * Refund a ticket: record the attempt, then ask Mollie.
	 *
	 * @param int         $ticket_id       Ticket ID.
	 * @param int         $user_id         Organizer requesting it.
	 * @param string|null $expected_amount Amount the organizer confirmed. A different amount now refuses the request, so a stale screen can't refund more or less than it showed.
	 * @return array|WP_Error The refund (see format()).
	 */
	public static function request( int $ticket_id, int $user_id, $expected_amount = null ) {
		$ticket = EventTicket::get_by_id( $ticket_id );
		if ( ! $ticket ) {
			return self::not_found();
		}

		return self::submit( $ticket, null, $user_id, $expected_amount );
	}

	/**
	 * Refund one session of a ticket: record the attempt, then ask Mollie.
	 *
	 * @param int         $activity_id     Ticket activity row ID.
	 * @param int         $user_id         Organizer requesting it.
	 * @param string|null $expected_amount Amount the organizer confirmed.
	 * @return array|WP_Error The refund (see format()).
	 */
	public static function request_activity( int $activity_id, int $user_id, $expected_amount = null ) {
		$activity = EventTicketActivity::get_by_id( $activity_id );
		$ticket   = $activity ? EventTicket::get_by_id( (int) $activity->ticket_id ) : null;
		if ( ! $activity || ! $ticket ) {
			return self::activity_not_found();
		}

		return self::submit( $ticket, $activity, $user_id, $expected_amount );
	}

	/**
	 * Plan, lock by payment, record and send a refund of a ticket or of one
	 * of its reservations.
	 *
	 * @param object      $ticket          Ticket row.
	 * @param object|null $activity        Reservation row for a session refund.
	 * @param int         $user_id         Organizer.
	 * @param string|null $expected_amount Amount the organizer confirmed.
	 * @return array|WP_Error
	 */
	private static function submit( $ticket, $activity, int $user_id, $expected_amount ) {
		global $wpdb;

		$ticket_id = (int) $ticket->id;
		$plan      = $activity ? self::plan_activity( $ticket, $activity ) : self::plan( $ticket );
		if ( is_wp_error( $plan ) ) {
			return self::refusal( $plan );
		}
		$stale = self::stale_amount( $plan, $expected_amount, $ticket_id, $activity );
		if ( $stale ) {
			return $stale;
		}

		$transaction_id = (int) $plan['transaction']['id'];
		$lock           = 'fair_events_ticket_refund_' . $transaction_id;
		if ( '1' !== (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', $lock, self::LOCK_TIMEOUT ) ) ) {
			return new WP_Error(
				'refund_busy',
				__( 'Another refund of this payment is being recorded. Try again in a moment.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		try {
			$recorded = self::record( $ticket_id, $user_id, $activity ? (int) $activity->id : 0, $expected_amount );
		} finally {
			$wpdb->query( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock ) );
		}

		if ( is_wp_error( $recorded ) ) {
			return $recorded;
		}

		return self::send( $recorded );
	}

	/**
	 * Check a refund's outcome with Mollie now and apply it.
	 *
	 * @param int $refund_id Refund ID.
	 * @return array|WP_Error The refund (see format()).
	 */
	public static function refresh( int $refund_id ) {
		$refund = TicketRefund::get( $refund_id );
		if ( ! $refund ) {
			return new WP_Error(
				'refund_not_found',
				__( 'Refund not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		self::reconcile( $refund );

		return self::format( TicketRefund::get( $refund_id ) );
	}

	/**
	 * Check every refund whose outcome isn't known, in bounded batches.
	 *
	 * @return void
	 */
	public static function sync() {
		foreach ( TicketRefund::get_unresolved( self::SYNC_BATCH ) as $refund ) {
			self::reconcile( $refund );
		}
	}

	/**
	 * A refund as the API returns it.
	 *
	 * @param object $refund Refund row.
	 * @return array
	 */
	public static function format( $refund ) {
		return array(
			'id'              => (int) $refund->id,
			'ticket_id'       => (int) $refund->ticket_id,
			'scope'           => (string) ( $refund->scope ?? TicketRefund::SCOPE_TICKET ),
			'activity_id'     => ! empty( $refund->activity_id ) ? (int) $refund->activity_id : null,
			'activity_name'   => ! empty( $refund->activity_id ) ? self::activity_name( (int) $refund->activity_id ) : null,
			'signup_id'       => (int) $refund->signup_id,
			'transaction_id'  => (int) $refund->transaction_id,
			'amount'          => LineItemTotals::normalize_amount( $refund->amount ),
			'currency'        => (string) $refund->currency,
			'status'          => (string) $refund->status,
			// A session refund holds its reservation, never the ticket's admission.
			'holds_admission' => TicketRefund::SCOPE_ACTIVITY !== (string) ( $refund->scope ?? '' ) && in_array( (string) $refund->status, TicketRefund::HOLDING_STATUSES, true ),
			'holds_session'   => TicketRefund::SCOPE_ACTIVITY === (string) ( $refund->scope ?? '' ) && in_array( (string) $refund->status, TicketRefund::HOLDING_STATUSES, true ),
			'provider_status' => null !== $refund->provider_status ? (string) $refund->provider_status : null,
			'error_code'      => '' !== (string) $refund->error_code ? (string) $refund->error_code : null,
			'error_message'   => '' !== (string) $refund->error_code ? self::provider_message( (string) $refund->error_code ) : null,
			'created_at'      => self::utc( $refund->created_at ),
			'updated_at'      => self::utc( $refund->updated_at ),
			'completed_at'    => self::utc( $refund->completed_at ),
		);
	}

	/**
	 * The name stored with a reservation, for naming its refund.
	 *
	 * @param int $activity_id Ticket activity row ID.
	 * @return string|null
	 */
	private static function activity_name( int $activity_id ) {
		$activity = EventTicketActivity::get_by_id( $activity_id );

		return $activity ? (string) $activity->ticket_option_name : null;
	}

	/**
	 * Refunds of the purchases' tickets for the signup list, by purchase.
	 *
	 * @param int[] $signup_ids Purchase IDs.
	 * @return array<int, array[]>
	 */
	public static function for_signups( array $signup_ids ) {
		return array_map(
			static function ( $rows ) {
				return array_map( array( self::class, 'format' ), $rows );
			},
			TicketRefund::get_by_signup_ids( $signup_ids )
		);
	}

	/**
	 * Whether any ticket of a purchase has a refund in progress, so the
	 * purchase can't be deleted under it.
	 *
	 * @param int $signup_id Purchase ID.
	 * @return bool
	 */
	public static function purchase_has_refund_in_progress( int $signup_id ) {
		foreach ( TicketRefund::get_by_signup_ids( array( $signup_id ) )[ $signup_id ] ?? array() as $refund ) {
			if ( in_array( (string) $refund->status, TicketRefund::HOLDING_STATUSES, true ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Decide what a refund of the ticket would be.
	 *
	 * @param object $ticket Ticket row.
	 * @return array{amount: string, currency: string, transaction: array}|WP_Error
	 *         The error code is the ineligibility reason.
	 */
	private static function plan( $ticket ) {
		if ( ! TicketRefund::available() ) {
			return self::ineligible( 'refunds_unavailable' );
		}
		if ( ! PaymentGateway::supports_refunds() ) {
			return self::ineligible( 'refunds_unavailable' );
		}

		$active = TicketRefund::get_active_for_ticket( (int) $ticket->id );
		if ( $active ) {
			return self::ineligible( TicketRefund::STATUS_REFUNDED === $active->status ? 'already_refunded' : 'refund_in_progress' );
		}
		if ( TicketRefund::has_activity_refund_in_progress( (int) $ticket->id ) ) {
			return self::ineligible( 'session_refund_in_progress' );
		}
		$ticket_refusal = self::ticket_refusal( $ticket );
		if ( $ticket_refusal ) {
			return self::ineligible( $ticket_refusal );
		}

		$signup = EventSignup::get_by_id( (int) $ticket->signup_id );
		if ( ! $signup ) {
			return self::ineligible( 'unclear_charge' );
		}

		$ticket_type = $signup->ticket_type_id ? TicketType::get_by_id( (int) $signup->ticket_type_id ) : null;
		if ( $ticket_type && 'single_instance' !== $ticket_type->recurrence_scope ) {
			return self::ineligible( 'series_charge' );
		}

		$charge = self::paid_charge( (int) $signup->id );
		if ( is_wp_error( $charge ) ) {
			return $charge;
		}
		$transaction = $charge['transaction'];
		$summary     = self::transaction_summary( $transaction );

		$units = EventTicket::get_by_signup_id( (int) $signup->id );
		foreach ( $units as $unit ) {
			if ( (int) $unit->ticket_type_id !== (int) $signup->ticket_type_id ) {
				return self::ineligible( 'mixed_ticket_types', $summary );
			}
		}

		// Paid sessions are part of the ticket's price only when the checkout
		// recorded what each reservation cost and the lines add up to it.
		$sessions = self::session_charges( $transaction, $units );
		if ( is_wp_error( $sessions ) ) {
			$sessions->add_data( array( 'transaction' => $summary ) );
			return $sessions;
		}

		$line = self::ticket_line( $transaction, (int) $signup->quantity, count( $units ), $sessions['total_cents'] );
		if ( is_wp_error( $line ) ) {
			$line->add_data( array_merge( (array) $line->get_error_data(), array( 'transaction' => $summary ) ) );
			return $line;
		}

		$amount_cents = (int) round( 100 * (float) $line->unit_amount ) + ( $sessions['by_ticket'][ (int) $ticket->id ] ?? 0 ) - TicketRefund::refunded_activity_cents( (int) $ticket->id );
		if ( $amount_cents <= 0 ) {
			return self::ineligible( 'already_refunded', $summary );
		}
		$total_cents = (int) round( 100 * (float) $transaction->amount );
		if ( TicketRefund::committed_cents( (int) $transaction->id ) + $amount_cents > $total_cents ) {
			return self::ineligible( 'payment_already_refunded', $summary );
		}

		$available = PaymentGateway::refund_availability( (int) $transaction->id );
		if ( is_wp_error( $available ) ) {
			$reason = 'refund_scopes_missing' === $available->get_error_code() ? 'reauthorization_required' : 'payment_not_refundable';
			return self::ineligible( $reason, $summary, $available->get_error_message() );
		}

		return array(
			'amount'      => number_format( $amount_cents / 100, 2, '.', '' ),
			'currency'    => strtoupper( (string) $transaction->currency ),
			'transaction' => $summary,
		);
	}

	/**
	 * Why the ticket itself can't be refunded, if anything.
	 *
	 * @param object $ticket Ticket row.
	 * @return string|null
	 */
	private static function ticket_refusal( $ticket ) {
		// Deleting a paid registration refunds nothing by itself, so its
		// tickets stay refundable (REGISTRATION_DELETION.md).
		$refundable = 'confirmed' === (string) $ticket->status
			|| ( 'cancelled' === (string) $ticket->status && EventTicket::is_attendance_removed( $ticket ) );
		if ( EventTicket::is_deleted( $ticket ) || ! $refundable ) {
			return 'ticket_inactive';
		}
		if ( ! empty( $ticket->attended_at ) ) {
			return 'checked_in';
		}
		return null;
	}

	/**
	 * The purchase's one paid charge from a Fair Events checkout for this
	 * purchase alone, with nothing else paid for it.
	 *
	 * @param int $signup_id Purchase ID.
	 * @return array{link: object, transaction: object}|WP_Error
	 */
	private static function paid_charge( int $signup_id ) {
		$paid = array();
		foreach ( SignupPaymentLink::get_by_signup_id( $signup_id ) as $row ) {
			$link = (object) $row;
			$role = (string) $link->role;
			if ( SignupPaymentLink::ROLE_LEGACY_REFUND_RECORD === $role ) {
				return self::ineligible( 'unclear_charge' );
			}

			$transaction = TransactionStore::get( (int) $link->transaction_id );
			if ( ! $transaction || 'paid' !== (string) $transaction->status ) {
				continue;
			}
			if ( SignupPaymentLink::ROLE_CHARGE !== $role ) {
				return self::ineligible( SignupPaymentLink::ROLE_UPGRADE === $role ? 'upgrade_charge' : 'paid_extras' );
			}
			$paid[] = array(
				'link'        => $link,
				'transaction' => $transaction,
			);
		}

		if ( ! $paid ) {
			return self::ineligible( 'no_paid_charge' );
		}
		if ( count( $paid ) > 1 ) {
			return self::ineligible( 'multiple_paid_attempts' );
		}

		$link        = $paid[0]['link'];
		$transaction = $paid[0]['transaction'];
		$summary     = self::transaction_summary( $transaction );

		if ( ! LineItemTotals::amounts_match( $link->allocated_amount, $transaction->amount ) ) {
			return self::ineligible( 'shared_charge', $summary );
		}
		if ( empty( $transaction->mollie_payment_id ) ) {
			return self::ineligible( 'provider_reference_missing', $summary );
		}

		$metadata = json_decode( (string) $transaction->metadata, true );
		$metadata = is_array( $metadata ) ? $metadata : array();
		if ( 'fair-events-get-tickets' !== ( $metadata['source'] ?? null ) ) {
			return self::ineligible( 'unclear_charge', $summary );
		}
		if ( isset( $metadata['signup_ids'] ) ) {
			$named = array_values( array_unique( array_map( 'intval', (array) $metadata['signup_ids'] ) ) );
		} elseif ( isset( $metadata['signup_id'] ) ) {
			$named = array( (int) $metadata['signup_id'] );
		} else {
			$named = array();
		}
		if ( array( $signup_id ) !== $named ) {
			return self::ineligible( count( $named ) > 1 ? 'shared_charge' : 'unclear_charge', $summary );
		}

		return $paid[0];
	}

	/**
	 * The payment's ticket line: the only line named like the payment, the
	 * only line with a price, covering every ticket of the purchase.
	 *
	 * @param object $transaction Transaction row.
	 * @param int    $quantity    Purchase quantity.
	 * @param int    $units       Number of ticket units the purchase has.
	 * @param int    $extras      Cents the other lines may add up to: the session charges the checkout recorded.
	 * @return object|WP_Error The line item.
	 */
	private static function ticket_line( $transaction, int $quantity, int $units, int $extras = 0 ) {
		$lines = (array) TransactionStore::line_items( (int) $transaction->id );

		$ticket_lines = array();
		$other_cents  = 0;
		foreach ( $lines as $line ) {
			if ( (string) $line->name === (string) $transaction->description ) {
				$ticket_lines[] = $line;
			} else {
				$other_cents += (int) round( 100 * (float) $line->total_amount );
			}
		}
		if ( $other_cents !== $extras ) {
			return self::ineligible( 'paid_extras' );
		}

		if ( 1 !== count( $ticket_lines ) ) {
			return self::ineligible( 'unclear_charge' );
		}

		$line = $ticket_lines[0];
		if ( (int) $line->quantity !== $quantity || $units !== $quantity ) {
			return self::ineligible( 'quantity_mismatch' );
		}
		if ( (float) $line->unit_amount <= 0
			|| ! LineItemTotals::amounts_match( LineItemTotals::line_total( (int) $line->quantity, $line->unit_amount ), $line->total_amount )
			|| (int) round( 100 * (float) $transaction->amount ) !== (int) round( 100 * (float) $line->total_amount ) + $extras
		) {
			return self::ineligible( 'unclear_charge' );
		}

		return $line;
	}

	/**
	 * The reservation charges the checkout recorded for a purchase, checked
	 * against its tickets and reservations as they are now.
	 *
	 * @param object   $transaction Transaction row.
	 * @param object[] $units       The purchase's ticket rows.
	 * @return array{total_cents: int, by_ticket: array<int, int>, by_activity: array<int, array>}|WP_Error
	 */
	private static function session_charges( $transaction, array $units ) {
		$unit_ids   = array_map( 'intval', wp_list_pluck( $units, 'id' ) );
		$activities = array();
		foreach ( EventTicketActivity::get_by_ticket_ids( $unit_ids ) as $rows ) {
			foreach ( $rows as $row ) {
				$activities[ (int) $row->id ] = $row;
			}
		}

		$result = array(
			'total_cents' => 0,
			'by_ticket'   => array(),
			'by_activity' => array(),
		);
		foreach ( TicketSessionCharges::for_transaction( $transaction ) as $entry ) {
			$row = $activities[ $entry['activity_id'] ] ?? null;
			if ( ! $row
				|| (int) $row->ticket_id !== $entry['ticket_id']
				|| (int) $row->ticket_option_id !== $entry['option_id']
				|| $entry['amount'] <= 0
				|| ! in_array( $entry['ticket_id'], $unit_ids, true )
			) {
				// A reservation that changed since checkout, or a record that
				// names something else: nothing is inferred.
				return self::ineligible( 'unclear_charge' );
			}

			$cents                                      = (int) round( 100 * $entry['amount'] );
			$result['total_cents']                     += $cents;
			$result['by_ticket'][ $entry['ticket_id'] ] = ( $result['by_ticket'][ $entry['ticket_id'] ] ?? 0 ) + $cents;
			$result['by_activity'][ $entry['activity_id'] ] = $entry;
		}

		return $result;
	}

	/**
	 * Decide what a refund of one reservation would be: the net amount its
	 * checkout recorded, on the payment that was paid for it.
	 *
	 * @param object $ticket   Ticket row.
	 * @param object $activity Reservation row.
	 * @return array{amount: string, currency: string, transaction: array}|WP_Error
	 *         The error code is the ineligibility reason.
	 */
	private static function plan_activity( $ticket, $activity ) {
		if ( ! TicketRefund::available() || ! PaymentGateway::supports_refunds() ) {
			return self::ineligible( 'refunds_unavailable' );
		}

		$active = TicketRefund::get_active_for_activity( (int) $activity->id );
		if ( $active ) {
			return self::ineligible( TicketRefund::STATUS_REFUNDED === $active->status ? 'session_already_refunded' : 'refund_in_progress' );
		}
		if ( 'refunded' === $activity->status ) {
			return self::ineligible( 'session_already_refunded' );
		}
		if ( 'confirmed' !== $activity->status ) {
			return self::ineligible( 'session_not_booked' );
		}

		// The ticket's own refund, started or done, covers its sessions.
		$ticket_refund = TicketRefund::get_active_for_ticket( (int) $ticket->id );
		if ( $ticket_refund ) {
			return self::ineligible( TicketRefund::STATUS_REFUNDED === $ticket_refund->status ? 'already_refunded' : 'refund_in_progress' );
		}
		$ticket_refusal = self::ticket_refusal( $ticket );
		if ( $ticket_refusal ) {
			return self::ineligible( $ticket_refusal );
		}

		$signup = EventSignup::get_by_id( (int) $ticket->signup_id );
		if ( ! $signup ) {
			return self::ineligible( 'unclear_charge' );
		}
		$ticket_type = $signup->ticket_type_id ? TicketType::get_by_id( (int) $signup->ticket_type_id ) : null;
		if ( $ticket_type && 'single_instance' !== $ticket_type->recurrence_scope ) {
			return self::ineligible( 'series_charge' );
		}

		$charge = self::paid_charge( (int) $signup->id );
		if ( is_wp_error( $charge ) ) {
			return 'no_paid_charge' === $charge->get_error_code() ? self::ineligible( 'session_amount_unknown' ) : $charge;
		}
		$transaction = $charge['transaction'];
		$summary     = self::transaction_summary( $transaction );

		$sessions = self::session_charges( $transaction, EventTicket::get_by_signup_id( (int) $signup->id ) );
		$entry    = is_wp_error( $sessions ) ? null : ( $sessions['by_activity'][ (int) $activity->id ] ?? null );
		if ( ! $entry || $entry['ticket_id'] !== (int) $ticket->id ) {
			return self::ineligible( 'session_amount_unknown', $summary );
		}

		// The payment's lines must still add up to what was charged, and
		// name this reservation's line at its recorded price: an order-level
		// discount or a line changed since would make the amount unproven.
		$lines       = (array) TransactionStore::line_items( (int) $transaction->id );
		$lines_cents = 0;
		$line_found  = false;
		foreach ( $lines as $line ) {
			$lines_cents += (int) round( 100 * (float) $line->total_amount );
			if ( (string) $line->name === $entry['name'] && LineItemTotals::amounts_match( $line->unit_amount, $entry['amount'] ) ) {
				$line_found = true;
			}
		}
		if ( ! $line_found || (int) round( 100 * (float) $transaction->amount ) !== $lines_cents ) {
			return self::ineligible( 'session_amount_unknown', $summary );
		}

		$amount_cents = (int) round( 100 * $entry['amount'] );
		$total_cents  = (int) round( 100 * (float) $transaction->amount );
		if ( TicketRefund::committed_cents( (int) $transaction->id ) + $amount_cents > $total_cents ) {
			return self::ineligible( 'payment_already_refunded', $summary );
		}

		$available = PaymentGateway::refund_availability( (int) $transaction->id );
		if ( is_wp_error( $available ) ) {
			$reason = 'refund_scopes_missing' === $available->get_error_code() ? 'reauthorization_required' : 'payment_not_refundable';
			return self::ineligible( $reason, $summary, $available->get_error_message() );
		}

		return array(
			'amount'      => number_format( $amount_cents / 100, 2, '.', '' ),
			'currency'    => strtoupper( (string) $transaction->currency ),
			'transaction' => $summary,
		);
	}

	/**
	 * A refusal when the amount the organizer confirmed is no longer the
	 * amount the refund would be, with the preview to confirm again.
	 *
	 * @param array       $plan            Current plan.
	 * @param string|null $expected_amount Amount the organizer confirmed.
	 * @param int         $ticket_id       Ticket ID.
	 * @param object|null $activity        Reservation row for a session refund.
	 * @return WP_Error|null
	 */
	private static function stale_amount( array $plan, $expected_amount, int $ticket_id, $activity ) {
		if ( null === $expected_amount || LineItemTotals::amounts_match( $expected_amount, $plan['amount'] ) ) {
			return null;
		}

		return new WP_Error(
			'refund_changed',
			__( 'The amount to refund changed since this was shown. Review the refund and confirm it again.', 'fair-events' ),
			array(
				'status'  => 409,
				'preview' => $activity ? self::preview_activity( (int) $activity->id ) : self::preview( $ticket_id ),
			)
		);
	}

	/**
	 * Lock the ticket, recheck it and record the attempt, all in one
	 * database transaction. A check-in committed first makes the ticket
	 * ineligible; one arriving later waits for the lock and then finds the
	 * hold.
	 *
	 * A session refund locks the ticket first and then its reservation, the
	 * same order every path uses.
	 *
	 * @param int         $ticket_id       Ticket ID.
	 * @param int         $user_id         Organizer.
	 * @param int         $activity_id     Reservation row ID for a session refund, else 0.
	 * @param string|null $expected_amount Amount the organizer confirmed.
	 * @return object|WP_Error The recorded refund row.
	 */
	private static function record( int $ticket_id, int $user_id, int $activity_id = 0, $expected_amount = null ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );

		$locked = EventTicket::get_for_update( $ticket_id );
		if ( ! $locked ) {
			$wpdb->query( 'ROLLBACK' );
			return self::not_found();
		}
		$activity = null;
		if ( $activity_id ) {
			$activity = EventTicketActivity::get_by_id( $activity_id, true );
			if ( ! $activity || (int) $activity->ticket_id !== $ticket_id ) {
				$wpdb->query( 'ROLLBACK' );
				return self::activity_not_found();
			}
		}

		// Everything decided before the lock is decided again under it.
		$plan = $activity ? self::plan_activity( $locked, $activity ) : self::plan( $locked );
		if ( is_wp_error( $plan ) ) {
			$wpdb->query( 'ROLLBACK' );
			return self::refusal( $plan );
		}
		$stale = self::stale_amount( $plan, $expected_amount, $ticket_id, $activity );
		if ( $stale ) {
			$wpdb->query( 'ROLLBACK' );
			return $stale;
		}

		$id = TicketRefund::create(
			array(
				'operation_id'   => wp_generate_uuid4(),
				'ticket_id'      => $ticket_id,
				'signup_id'      => (int) $locked->signup_id,
				'transaction_id' => (int) $plan['transaction']['id'],
				'amount'         => $plan['amount'],
				'currency'       => $plan['currency'],
				'requested_by'   => $user_id,
				'activity_id'    => $activity_id,
			)
		);
		if ( ! $id ) {
			$wpdb->query( 'ROLLBACK' );
			return self::refusal( self::ineligible( 'refund_in_progress' ) );
		}

		if ( false === $wpdb->query( 'COMMIT' ) ) {
			$wpdb->query( 'ROLLBACK' );
			return new WP_Error(
				'refund_not_recorded',
				__( 'The refund could not be recorded. Nothing was refunded.', 'fair-events' ),
				array( 'status' => 500 )
			);
		}

		return TicketRefund::get( $id );
	}

	/**
	 * Ask Mollie for a recorded refund and store what it answered.
	 *
	 * @param object $refund Refund row in `requested`.
	 * @return array The refund (see format()).
	 */
	private static function send( $refund ) {
		$created = PaymentGateway::create_refund(
			(int) $refund->transaction_id,
			array(
				'amount'       => (string) $refund->amount,
				'currency'     => (string) $refund->currency,
				'operation_id' => (string) $refund->operation_id,
				'description'  => self::description( $refund ),
				'metadata'     => array_merge(
					array(
						'source'    => 'fair-events-ticket-refund',
						'ticket_id' => (int) $refund->ticket_id,
						'signup_id' => (int) $refund->signup_id,
					),
					! empty( $refund->activity_id ) ? array( 'activity_id' => (int) $refund->activity_id ) : array()
				),
			)
		);

		if ( is_wp_error( $created ) ) {
			$data = (array) $created->get_error_data();
			if ( 'not_created' === ( $data['outcome'] ?? '' ) ) {
				TicketRefund::transition( (int) $refund->id, array( TicketRefund::STATUS_REQUESTED ), TicketRefund::STATUS_NOT_CREATED, array( 'error_code' => $created->get_error_code() ) );
			} else {
				TicketRefund::transition( (int) $refund->id, array( TicketRefund::STATUS_REQUESTED ), TicketRefund::STATUS_UNCERTAIN, array( 'error_code' => $created->get_error_code() ) );
			}
		} else {
			self::apply_provider_refund( TicketRefund::get( (int) $refund->id ), $created );
		}

		return self::format( TicketRefund::get( (int) $refund->id ) );
	}

	/**
	 * Find out what happened to a refund and apply it.
	 *
	 * @param object $refund Refund row.
	 * @return void
	 */
	private static function reconcile( $refund ) {
		if ( TicketRefund::STATUS_REFUNDED === $refund->status ) {
			// A completed refund whose ticket wasn't invalidated yet, after
			// an interrupted request.
			self::apply_success( (int) $refund->id );
			return;
		}
		if ( ! in_array( (string) $refund->status, TicketRefund::HOLDING_STATUSES, true ) ) {
			return;
		}
		if ( ! PaymentGateway::supports_refunds() ) {
			return;
		}

		if ( ! empty( $refund->provider_refund_id ) ) {
			$found = PaymentGateway::get_refund( (int) $refund->transaction_id, (string) $refund->provider_refund_id );
		} else {
			$found = PaymentGateway::find_refund( (int) $refund->transaction_id, (string) $refund->operation_id );
		}

		if ( is_wp_error( $found ) ) {
			TicketRefund::touch( (int) $refund->id );
			return;
		}

		if ( null === $found ) {
			// Mollie has no refund for this operation. Only once no request
			// could still be on its way does that mean none was created.
			if ( time() - (int) strtotime( $refund->created_at . ' UTC' ) >= self::LOST_AFTER ) {
				TicketRefund::transition( (int) $refund->id, array( TicketRefund::STATUS_REQUESTED, TicketRefund::STATUS_UNCERTAIN ), TicketRefund::STATUS_NOT_CREATED, array( 'error_code' => 'refund_not_found' ) );
			} else {
				TicketRefund::touch( (int) $refund->id );
			}
			return;
		}

		self::apply_provider_refund( $refund, $found );
	}

	/**
	 * Store a refund as Mollie reports it, after checking it is the one this
	 * operation created.
	 *
	 * @param object $refund   Refund row.
	 * @param array  $provided Refund from RefundAPI.
	 * @return void
	 */
	private static function apply_provider_refund( $refund, array $provided ) {
		$matches = ( null === $provided['operation_id'] || $provided['operation_id'] === (string) $refund->operation_id )
			&& LineItemTotals::amounts_match( $provided['amount'], $refund->amount )
			&& strtoupper( (string) $provided['currency'] ) === strtoupper( (string) $refund->currency );
		if ( ! $matches ) {
			// Not what was asked for: keep the hold and leave it for review.
			TicketRefund::transition( (int) $refund->id, TicketRefund::HOLDING_STATUSES, TicketRefund::STATUS_UNCERTAIN, array( 'error_code' => 'refund_mismatch' ) );
			return;
		}

		$fields = array(
			'provider_refund_id' => (string) $provided['id'],
			'provider_status'    => (string) $provided['status'],
			'error_code'         => '',
		);

		switch ( $provided['status'] ) {
			case 'refunded':
				if ( TicketRefund::transition( (int) $refund->id, TicketRefund::HOLDING_STATUSES, TicketRefund::STATUS_REFUNDED, $fields ) ) {
					self::apply_success( (int) $refund->id );
				}
				return;
			case 'failed':
				TicketRefund::transition( (int) $refund->id, TicketRefund::HOLDING_STATUSES, TicketRefund::STATUS_FAILED, $fields );
				return;
			case 'canceled':
				TicketRefund::transition( (int) $refund->id, TicketRefund::HOLDING_STATUSES, TicketRefund::STATUS_CANCELED, $fields );
				return;
			default:
				if ( TicketRefund::STATUS_PENDING !== $refund->status || (string) $refund->provider_status !== $provided['status'] ) {
					TicketRefund::transition( (int) $refund->id, TicketRefund::HOLDING_STATUSES, TicketRefund::STATUS_PENDING, $fields );
				} else {
					TicketRefund::touch( (int) $refund->id );
				}
		}
	}

	/**
	 * Invalidate the refunded ticket and release its places, once.
	 *
	 * @param int $refund_id Refund ID.
	 * @return void
	 */
	private static function apply_success( int $refund_id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );

		$refund = TicketRefund::get( $refund_id, true );
		if ( ! $refund || TicketRefund::STATUS_REFUNDED !== $refund->status || ! empty( $refund->applied_at ) ) {
			$wpdb->query( 'ROLLBACK' );
			return;
		}

		EventTicket::get_for_update( (int) $refund->ticket_id );
		if ( TicketRefund::SCOPE_ACTIVITY === (string) $refund->scope ) {
			// One reservation: it stops taking its place, once. The ticket
			// and its other sessions stay as they are.
			EventTicketActivity::get_by_id( (int) $refund->activity_id, true );
			EventTicketActivity::mark_refunded( (int) $refund->activity_id );
		} else {
			EventTicket::mark_refunded( (int) $refund->ticket_id );
		}
		if ( ! TicketRefund::mark_applied( $refund_id ) || false === $wpdb->query( 'COMMIT' ) ) {
			$wpdb->query( 'ROLLBACK' );
			return;
		}

		if ( TicketRefund::SCOPE_ACTIVITY === (string) $refund->scope ) {
			/**
			 * Fires once after a completed session refund released its
			 * reservation. The ticket stays valid for its other sessions.
			 *
			 * @param object      $ticket   Ticket row.
			 * @param object|null $activity Reservation row, now `refunded`.
			 * @param object      $refund   Refund row.
			 */
			do_action( 'fair_events_ticket_session_refunded', EventTicket::get_by_id( (int) $refund->ticket_id ), EventTicketActivity::get_by_id( (int) $refund->activity_id ), TicketRefund::get( $refund_id ) );
			return;
		}

		$ticket = EventTicket::get_by_id( (int) $refund->ticket_id );

		/**
		 * Fires once after a completed refund invalidated its ticket and
		 * released its places. Other tickets of the purchase are unchanged.
		 *
		 * @param object $ticket Ticket row, now `refunded`.
		 * @param object $refund Refund row.
		 */
		do_action( 'fair_events_ticket_refunded', $ticket, TicketRefund::get( $refund_id ) );
	}

	/**
	 * The latest refund of a ticket, for the preview.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return array|null
	 */
	private static function current_refund( int $ticket_id ) {
		global $wpdb;

		if ( ! TicketRefund::available() ) {
			return null;
		}

		$row = $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE ticket_id = %d AND scope = %s ORDER BY id DESC LIMIT 1', TicketRefund::table(), $ticket_id, TicketRefund::SCOPE_TICKET )
		);

		return $row ? self::format( $row ) : null;
	}

	/**
	 * The latest refund of one reservation, for its preview.
	 *
	 * @param int $activity_id Ticket activity row ID.
	 * @return array|null
	 */
	private static function current_activity_refund( int $activity_id ) {
		global $wpdb;

		if ( ! TicketRefund::available() ) {
			return null;
		}

		$row = $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE activity_id = %d ORDER BY id DESC LIMIT 1', TicketRefund::table(), $activity_id )
		);

		return $row ? self::format( $row ) : null;
	}

	/**
	 * The latest refund of each of a ticket's reservations, by reservation.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return array<int, array>
	 */
	public static function latest_activity_refunds( int $ticket_id ) {
		$latest = array();
		foreach ( TicketRefund::get_activity_refunds_for_ticket( $ticket_id ) as $row ) {
			$latest[ (int) $row->activity_id ] = self::format( $row );
		}
		return $latest;
	}

	/**
	 * The original payment, as the confirmation shows it.
	 *
	 * @param object $transaction Transaction row.
	 * @return array
	 */
	private static function transaction_summary( $transaction ) {
		return array(
			'id'         => (int) $transaction->id,
			'amount'     => LineItemTotals::normalize_amount( $transaction->amount ),
			'currency'   => strtoupper( (string) $transaction->currency ),
			'created_at' => self::utc( $transaction->created_at ),
			'mode'       => ! empty( $transaction->testmode ) ? 'test' : 'live',
		);
	}

	/**
	 * Plain-text refund description shown in Mollie.
	 *
	 * @param object $refund Refund row.
	 * @return string
	 */
	private static function description( $refund ) {
		$ticket = EventTicket::get_by_id( (int) $refund->ticket_id );

		$reference = $ticket ? strtoupper( substr( (string) $ticket->reference, 0, 8 ) ) : (string) $refund->ticket_id;

		if ( ! empty( $refund->activity_id ) ) {
			$activity = EventTicketActivity::get_by_id( (int) $refund->activity_id );

			return sprintf(
				/* translators: 1: session name, 2: ticket reference */
				__( 'Refund of session %1$s on ticket %2$s', 'fair-events' ),
				$activity ? (string) $activity->ticket_option_name : (string) $refund->activity_id,
				$reference
			);
		}

		return sprintf(
			/* translators: %s: ticket reference */
			__( 'Refund of ticket %s', 'fair-events' ),
			$reference
		);
	}

	/**
	 * A MySQL UTC time as ISO 8601, or null.
	 *
	 * @param string|null $value Stored time.
	 * @return string|null
	 */
	private static function utc( $value ) {
		if ( empty( $value ) || '0000-00-00 00:00:00' === $value ) {
			return null;
		}
		return gmdate( 'c', (int) strtotime( $value . ' UTC' ) );
	}

	/**
	 * An ineligibility reason.
	 *
	 * @param string      $reason      Reason code.
	 * @param array|null  $transaction Original payment summary, when known.
	 * @param string|null $message     Message to use instead of the reason's own.
	 * @return WP_Error
	 */
	private static function ineligible( string $reason, $transaction = null, $message = null ) {
		return new WP_Error( $reason, $message ? $message : self::reason_message( $reason ), array( 'transaction' => $transaction ) );
	}

	/**
	 * An ineligibility as a REST refusal.
	 *
	 * @param WP_Error $ineligible Ineligibility.
	 * @return WP_Error
	 */
	private static function refusal( WP_Error $ineligible ) {
		return new WP_Error(
			'refund_unavailable',
			$ineligible->get_error_message(),
			array(
				'status' => 409,
				'reason' => $ineligible->get_error_code(),
			)
		);
	}

	/**
	 * Ticket not found.
	 *
	 * @return WP_Error
	 */
	private static function not_found() {
		return new WP_Error(
			'ticket_not_found',
			__( 'Ticket not found.', 'fair-events' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Session not found.
	 *
	 * @return WP_Error
	 */
	private static function activity_not_found() {
		return new WP_Error(
			'session_not_found',
			__( 'Session not found.', 'fair-events' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Why a ticket can't be refunded, for the organizer.
	 *
	 * @param string $reason Reason code.
	 * @return string
	 */
	public static function reason_message( string $reason ) {
		$messages = array(
			'refunds_unavailable'        => PaymentGateway::is_standalone()
				? StandaloneRefunds::message( 'refund_connection_unavailable' )
				: __( 'Refunds need an up-to-date Fair Payments Connector with Mollie connected.', 'fair-events' ),
			'already_refunded'           => __( 'This ticket was already refunded.', 'fair-events' ),
			'refund_in_progress'         => __( 'A refund of this ticket is already in progress.', 'fair-events' ),
			'ticket_inactive'            => __( 'Only a confirmed ticket can be refunded.', 'fair-events' ),
			'checked_in'                 => __( 'This ticket was already checked in, so it can’t be refunded.', 'fair-events' ),
			'series_charge'              => __( 'Tickets paid for several dates of a series can’t be refunded here.', 'fair-events' ),
			'no_paid_charge'             => __( 'No paid online payment was found for this purchase.', 'fair-events' ),
			'multiple_paid_attempts'     => __( 'This purchase was paid more than once, so the amount to refund isn’t clear.', 'fair-events' ),
			'shared_charge'              => __( 'This purchase was paid together with other purchases, so the ticket’s share isn’t clear.', 'fair-events' ),
			'paid_extras'                => __( 'This purchase includes paid activities or add-ons, so the ticket’s own price isn’t clear.', 'fair-events' ),
			'upgrade_charge'             => __( 'This purchase includes a paid upgrade, so the ticket’s own price isn’t clear.', 'fair-events' ),
			'mixed_ticket_types'         => __( 'The tickets of this purchase have different types, so this ticket’s price isn’t clear.', 'fair-events' ),
			'quantity_mismatch'          => __( 'The payment doesn’t match the number of tickets in this purchase, so this ticket’s price isn’t clear.', 'fair-events' ),
			'provider_reference_missing' => __( 'The payment has no Mollie payment to refund.', 'fair-events' ),
			'payment_already_refunded'   => __( 'The rest of this payment was already refunded.', 'fair-events' ),
			'reauthorization_required'   => PaymentGateway::is_standalone()
				? StandaloneRefunds::message( 'refund_scopes_missing' )
				: __( 'The Mollie connection isn’t allowed to make refunds. A site administrator needs to reconnect Mollie in Fair Payments Connector.', 'fair-events' ),
			'session_refund_in_progress' => __( 'A refund of one of this ticket’s sessions is in progress. Wait for its outcome before refunding the ticket.', 'fair-events' ),
			'session_already_refunded'   => __( 'This session was already refunded.', 'fair-events' ),
			'session_not_booked'         => __( 'This session isn’t booked on the ticket, so there is nothing to refund.', 'fair-events' ),
			'session_amount_unknown'     => __( 'What was paid for this session can’t be established from the purchase records, so it can’t be refunded on its own.', 'fair-events' ),
			'payment_not_refundable'     => __( 'The payment can’t be refunded through Mollie.', 'fair-events' ),
		);

		if ( isset( $messages[ $reason ] ) ) {
			return $messages[ $reason ];
		}

		return __( 'The ticket’s price and payment can’t be determined reliably, so it can’t be refunded here.', 'fair-events' );
	}

	/**
	 * What went wrong with a refund, for the organizer.
	 *
	 * @param string $code Stored error code.
	 * @return string
	 */
	private static function provider_message( string $code ) {
		$unconfirmed = __( 'Mollie didn’t confirm the refund. Its outcome is checked again automatically.', 'fair-events' );
		$messages    = array(
			'refund_not_found'              => __( 'Mollie has no record of this refund, so nothing was refunded.', 'fair-events' ),
			'refund_mismatch'               => __( 'Mollie reported a refund that doesn’t match this request. Check the payment in Mollie.', 'fair-events' ),
			'refund_scopes_missing'         => self::reason_message( 'reauthorization_required' ),
			'refund_connection_unavailable' => self::reason_message( 'refunds_unavailable' ),
			'refund_request_failed'         => $unconfirmed,
			'refund_response_unreadable'    => $unconfirmed,
			'refund_lookup_failed'          => $unconfirmed,
		);

		if ( isset( $messages[ $code ] ) ) {
			return $messages[ $code ];
		}

		return StandaloneRefunds::message( $code );
	}
}
