<?php
/**
 * Organizer-initiated ticket refunds
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\EventSignup;
use FairEvents\Models\EventTicket;
use FairEvents\Models\SignupPaymentLink;
use FairEvents\Models\TicketRefund;
use FairEvents\Models\TicketType;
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
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketRefunds {

	const CRON_HOOK     = 'fair_events_ticket_refunds_sync';
	const CRON_SCHEDULE = 'fair_events_fifteen_minutes';
	const SYNC_BATCH    = 25;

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
		add_filter( 'cron_schedules', array( self::class, 'add_cron_schedule' ) );
		add_action( self::CRON_HOOK, array( self::class, 'sync' ) );
		add_action( 'init', array( self::class, 'maybe_schedule' ), 20 );
	}

	/**
	 * Add the fifteen-minute recurrence.
	 *
	 * @param array $schedules Schedules.
	 * @return array
	 */
	public static function add_cron_schedule( $schedules ) {
		if ( ! isset( $schedules[ self::CRON_SCHEDULE ] ) ) {
			$schedules[ self::CRON_SCHEDULE ] = array(
				'interval' => 15 * MINUTE_IN_SECONDS,
				'display'  => 'Every fifteen minutes',
			);
		}
		return $schedules;
	}

	/**
	 * Schedule the sync once refunds can be stored.
	 *
	 * @return void
	 */
	public static function maybe_schedule() {
		if ( TicketRefund::available() && ! wp_next_scheduled( self::CRON_HOOK ) ) {
			wp_schedule_event( time() + MINUTE_IN_SECONDS, self::CRON_SCHEDULE, self::CRON_HOOK );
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
	 * @return array{eligible: bool, reason: string|null, message: string|null, amount: string|null, currency: string|null, transaction: array|null, refund: array|null}|WP_Error
	 *         WP_Error only when the ticket doesn't exist.
	 */
	public static function preview( int $ticket_id ) {
		$ticket = EventTicket::get_by_id( $ticket_id );
		if ( ! $ticket ) {
			return self::not_found();
		}

		$plan    = self::plan( $ticket );
		$current = self::current_refund( $ticket_id );

		if ( is_wp_error( $plan ) ) {
			return array(
				'eligible'    => false,
				'reason'      => $plan->get_error_code(),
				'message'     => $plan->get_error_message(),
				'amount'      => null,
				'currency'    => null,
				'transaction' => $plan->get_error_data()['transaction'] ?? null,
				'refund'      => $current,
			);
		}

		return array(
			'eligible'    => true,
			'reason'      => null,
			'message'     => null,
			'amount'      => $plan['amount'],
			'currency'    => $plan['currency'],
			'transaction' => $plan['transaction'],
			'refund'      => $current,
		);
	}

	/**
	 * Refund a ticket: record the attempt, then ask Mollie.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @param int $user_id   Organizer requesting it.
	 * @return array|WP_Error The refund (see format()).
	 */
	public static function request( int $ticket_id, int $user_id ) {
		global $wpdb;

		$ticket = EventTicket::get_by_id( $ticket_id );
		if ( ! $ticket ) {
			return self::not_found();
		}

		$plan = self::plan( $ticket );
		if ( is_wp_error( $plan ) ) {
			return self::refusal( $plan );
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
			$recorded = self::record( $ticket_id, $user_id );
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
			'signup_id'       => (int) $refund->signup_id,
			'transaction_id'  => (int) $refund->transaction_id,
			'amount'          => LineItemTotals::normalize_amount( $refund->amount ),
			'currency'        => (string) $refund->currency,
			'status'          => (string) $refund->status,
			'holds_admission' => in_array( (string) $refund->status, TicketRefund::HOLDING_STATUSES, true ),
			'provider_status' => null !== $refund->provider_status ? (string) $refund->provider_status : null,
			'error_code'      => '' !== (string) $refund->error_code ? (string) $refund->error_code : null,
			'error_message'   => '' !== (string) $refund->error_code ? self::provider_message( (string) $refund->error_code ) : null,
			'created_at'      => self::utc( $refund->created_at ),
			'updated_at'      => self::utc( $refund->updated_at ),
			'completed_at'    => self::utc( $refund->completed_at ),
		);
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
		if ( ! class_exists( \FairPaymentsConnector\API\RefundAPI::class ) || ! class_exists( \FairPaymentsConnector\Models\Transaction::class ) ) {
			return self::ineligible( 'refunds_unavailable' );
		}

		$active = TicketRefund::get_active_for_ticket( (int) $ticket->id );
		if ( $active ) {
			return self::ineligible( TicketRefund::STATUS_REFUNDED === $active->status ? 'already_refunded' : 'refund_in_progress' );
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

		$line = self::ticket_line( $transaction, (int) $signup->quantity, count( $units ) );
		if ( is_wp_error( $line ) ) {
			$line->add_data( array_merge( (array) $line->get_error_data(), array( 'transaction' => $summary ) ) );
			return $line;
		}

		$amount_cents = (int) round( 100 * (float) $line->unit_amount );
		$total_cents  = (int) round( 100 * (float) $transaction->amount );
		if ( TicketRefund::committed_cents( (int) $transaction->id ) + $amount_cents > $total_cents ) {
			return self::ineligible( 'payment_already_refunded', $summary );
		}

		$available = \FairPaymentsConnector\API\RefundAPI::availability( (int) $transaction->id );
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
		if ( EventTicket::is_deleted( $ticket ) || 'confirmed' !== (string) $ticket->status ) {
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

			$transaction = \FairPaymentsConnector\Models\Transaction::get_by_id( (int) $link->transaction_id );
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
	 * @return object|WP_Error The line item.
	 */
	private static function ticket_line( $transaction, int $quantity, int $units ) {
		$lines = (array) \FairPaymentsConnector\Models\LineItem::get_by_transaction_id( (int) $transaction->id );

		$ticket_lines = array();
		foreach ( $lines as $line ) {
			if ( (string) $line->name === (string) $transaction->description ) {
				$ticket_lines[] = $line;
			} elseif ( 0 !== (int) round( 100 * (float) $line->total_amount ) ) {
				return self::ineligible( 'paid_extras' );
			}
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
			|| ! LineItemTotals::amounts_match( $line->total_amount, $transaction->amount )
		) {
			return self::ineligible( 'unclear_charge' );
		}

		return $line;
	}

	/**
	 * Lock the ticket, recheck it and record the attempt, all in one
	 * database transaction. A check-in committed first makes the ticket
	 * ineligible; one arriving later waits for the lock and then finds the
	 * hold.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @param int $user_id   Organizer.
	 * @return object|WP_Error The recorded refund row.
	 */
	private static function record( int $ticket_id, int $user_id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );

		$locked = EventTicket::get_for_update( $ticket_id );
		if ( ! $locked ) {
			$wpdb->query( 'ROLLBACK' );
			return self::not_found();
		}

		// Everything decided before the lock is decided again under it.
		$plan = self::plan( $locked );
		if ( is_wp_error( $plan ) ) {
			$wpdb->query( 'ROLLBACK' );
			return self::refusal( $plan );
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
		$created = \FairPaymentsConnector\API\RefundAPI::create_refund(
			(int) $refund->transaction_id,
			array(
				'amount'       => (string) $refund->amount,
				'currency'     => (string) $refund->currency,
				'operation_id' => (string) $refund->operation_id,
				'description'  => self::description( $refund ),
				'metadata'     => array(
					'source'    => 'fair-events-ticket-refund',
					'ticket_id' => (int) $refund->ticket_id,
					'signup_id' => (int) $refund->signup_id,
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
		if ( ! class_exists( \FairPaymentsConnector\API\RefundAPI::class ) ) {
			return;
		}

		if ( ! empty( $refund->provider_refund_id ) ) {
			$found = \FairPaymentsConnector\API\RefundAPI::get_refund( (int) $refund->transaction_id, (string) $refund->provider_refund_id );
		} else {
			$found = \FairPaymentsConnector\API\RefundAPI::find_refund( (int) $refund->transaction_id, (string) $refund->operation_id );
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
		EventTicket::mark_refunded( (int) $refund->ticket_id );
		if ( ! TicketRefund::mark_applied( $refund_id ) || false === $wpdb->query( 'COMMIT' ) ) {
			$wpdb->query( 'ROLLBACK' );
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
			$wpdb->prepare( 'SELECT * FROM %i WHERE ticket_id = %d ORDER BY id DESC LIMIT 1', TicketRefund::table(), $ticket_id )
		);

		return $row ? self::format( $row ) : null;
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

		return sprintf(
			/* translators: %s: ticket reference */
			__( 'Refund of ticket %s', 'fair-events' ),
			$ticket ? strtoupper( substr( (string) $ticket->reference, 0, 8 ) ) : (string) $refund->ticket_id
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
	 * Why a ticket can't be refunded, for the organizer.
	 *
	 * @param string $reason Reason code.
	 * @return string
	 */
	public static function reason_message( string $reason ) {
		switch ( $reason ) {
			case 'refunds_unavailable':
				return __( 'Refunds need an up-to-date Fair Payments Connector with Mollie connected.', 'fair-events' );
			case 'already_refunded':
				return __( 'This ticket was already refunded.', 'fair-events' );
			case 'refund_in_progress':
				return __( 'A refund of this ticket is already in progress.', 'fair-events' );
			case 'ticket_inactive':
				return __( 'Only a confirmed ticket can be refunded.', 'fair-events' );
			case 'checked_in':
				return __( 'This ticket was already checked in, so it can’t be refunded.', 'fair-events' );
			case 'series_charge':
				return __( 'Tickets paid for several dates of a series can’t be refunded here.', 'fair-events' );
			case 'no_paid_charge':
				return __( 'No paid online payment was found for this purchase.', 'fair-events' );
			case 'multiple_paid_attempts':
				return __( 'This purchase was paid more than once, so the amount to refund isn’t clear.', 'fair-events' );
			case 'shared_charge':
				return __( 'This purchase was paid together with other purchases, so the ticket’s share isn’t clear.', 'fair-events' );
			case 'paid_extras':
				return __( 'This purchase includes paid activities or add-ons, so the ticket’s own price isn’t clear.', 'fair-events' );
			case 'upgrade_charge':
				return __( 'This purchase includes a paid upgrade, so the ticket’s own price isn’t clear.', 'fair-events' );
			case 'mixed_ticket_types':
				return __( 'The tickets of this purchase have different types, so this ticket’s price isn’t clear.', 'fair-events' );
			case 'quantity_mismatch':
				return __( 'The payment doesn’t match the number of tickets in this purchase, so this ticket’s price isn’t clear.', 'fair-events' );
			case 'provider_reference_missing':
				return __( 'The payment has no Mollie payment to refund.', 'fair-events' );
			case 'payment_already_refunded':
				return __( 'The rest of this payment was already refunded.', 'fair-events' );
			case 'reauthorization_required':
				return __( 'The Mollie connection isn’t allowed to make refunds. A site administrator needs to reconnect Mollie in Fair Payments Connector.', 'fair-events' );
			case 'payment_not_refundable':
				return __( 'The payment can’t be refunded through Mollie.', 'fair-events' );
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
		switch ( $code ) {
			case 'refund_not_found':
				return __( 'Mollie has no record of this refund, so nothing was refunded.', 'fair-events' );
			case 'refund_mismatch':
				return __( 'Mollie reported a refund that doesn’t match this request. Check the payment in Mollie.', 'fair-events' );
			case 'refund_scopes_missing':
				return self::reason_message( 'reauthorization_required' );
			case 'refund_connection_unavailable':
				return self::reason_message( 'refunds_unavailable' );
			case 'refund_request_failed':
			case 'refund_response_unreadable':
			case 'refund_lookup_failed':
				return __( 'Mollie didn’t confirm the refund. Its outcome is checked again automatically.', 'fair-events' );
		}

		return class_exists( \FairPaymentsConnector\Payment\MollieRefunds::class )
			? \FairPaymentsConnector\Payment\MollieRefunds::message( $code )
			: __( 'The refund could not be processed.', 'fair-events' );
	}
}
