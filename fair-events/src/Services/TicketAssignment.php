<?php
/**
 * Giving one ticket to another holder
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Database\Schema;
use FairEvents\Models\EventSignup;
use FairEvents\Models\EventTicket;
use FairEvents\Models\EventTicketTransfer;
use FairEvents\Models\TicketAssignmentReceipt;
use FairEvents\Models\TicketType;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Decides whether a ticket may change holder, and saves the new holder, the
 * transfer record and the receipt in one transaction (#2956).
 *
 * Only the ticket's holder changes. Its purchaser, signup, payment, type,
 * activities and over-capacity marks, and the purchase's other tickets, stay
 * as they are. The place was taken when the ticket was bought and is handed
 * over with it, so no capacity is needed or checked.
 *
 * The caller keeps the profiles: it passes a callback that finds or creates
 * the new holder, and one that updates the records it derives from tickets.
 * Both run inside the transaction; when either fails, everything is undone.
 * The contract is described in BUSINESS_DATA_OWNERSHIP.md § Giving a ticket
 * to someone else.
 *
 * Callers authorize the organizer first: this service doesn't.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketAssignment {

	/**
	 * Version of the assignment contract: the arguments of assign(), its
	 * callbacks and its replay by request ID.
	 */
	const CONTRACT_VERSION = 1;

	/**
	 * Database version that stores assignment receipts.
	 */
	const REQUIRED_DB_VERSION = '3.71.0';

	/**
	 * How often an assignment starts over when the ticket's type changes
	 * while its locks are being taken.
	 */
	const MAX_ATTEMPTS = 3;

	/**
	 * Whether this installation offers a version of the assignment contract.
	 * False while the database upgrade it needs hasn't run.
	 *
	 * @param int $contract_version Contract version the caller was written for.
	 * @return bool
	 */
	public static function supports( int $contract_version ) {
		return self::CONTRACT_VERSION === $contract_version
			&& version_compare( Schema::get_db_version(), self::REQUIRED_DB_VERSION, '>=' );
	}

	/**
	 * Why a ticket cannot be given to anyone else, if it cannot. One that no
	 * longer admits anyone, or whose payment window has lapsed, stays with
	 * its holder. A check-in records that this holder arrived, so it has to
	 * be cleared first.
	 *
	 * @param object $ticket Ticket row.
	 * @return WP_Error|null
	 */
	public static function refusal( $ticket ) {
		if ( in_array( (string) $ticket->status, EventTicket::INACTIVE_STATUSES, true ) ) {
			return self::error( 'ticket_inactive' );
		}

		if ( 'confirmed' !== (string) $ticket->status ) {
			$signup = EventSignup::get_by_id( (int) $ticket->signup_id );
			if ( $signup && ! empty( $signup->payment_expires_at ) && strtotime( $signup->payment_expires_at . ' UTC' ) <= time() ) {
				return self::error( 'ticket_payment_expired' );
			}
		}

		return empty( $ticket->attended_at ) ? null : self::error( 'ticket_checked_in' );
	}

	/**
	 * Give one ticket to another holder.
	 *
	 * Repeating a saved assignment with its request ID returns its result
	 * without writing anything, even after the ticket was given on. A refused
	 * or failed assignment leaves the ID free to use again. Giving a ticket to
	 * the participant who holds it already succeeds and records no transfer.
	 *
	 * @param array         $request              Keys: ticket_id, event_date_id (the ticket must be on it),
	 *                                            participant_id (the new holder, 0 for someone who has no profile
	 *                                            yet), assignee (what the organizer submitted about them; the
	 *                                            request ID stands for it and it is never stored),
	 *                                            expected_holder_id (holder the organizer saw, 0 for none, null
	 *                                            to skip the check), request_id, user_id.
	 * @param callable      $resolve_holder       Runs in the transaction once the change is allowed. Returns the
	 *                                            new holder's participant ID, creating the profile when needed.
	 *                                            A WP_Error with a 4xx status is returned as the refusal.
	 * @param callable|null $update_relationships Runs in the transaction with the ticket row and its new holder,
	 *                                            the previous holder's ID (0 for none) and the IDs of the event
	 *                                            dates the ticket admits to. False, a WP_Error or an exception
	 *                                            undoes the assignment. Neither callback may start or end a
	 *                                            transaction, or do anything that can't be rolled back.
	 * @param string[]      $callback_tables      Prefixed names of the tables the callbacks write to.
	 * @return array|WP_Error Keys: ticket_id, event_date_id, from_participant_id, to_participant_id (both null when no
	 *                        transfer was recorded or the link was cleared since), changed, assigned_at (UTC), replayed.
	 */
	public static function assign( array $request, callable $resolve_holder, ?callable $update_relationships = null, array $callback_tables = array() ) {
		$assignment = array(
			'ticket_id'          => (int) $request['ticket_id'],
			'event_date_id'      => (int) $request['event_date_id'],
			'participant_id'     => (int) ( $request['participant_id'] ?? 0 ),
			'assignee'           => (array) ( $request['assignee'] ?? array() ),
			'expected_holder_id' => isset( $request['expected_holder_id'] ) ? (int) $request['expected_holder_id'] : null,
			'request_id'         => (string) ( $request['request_id'] ?? '' ),
			'user_id'            => (int) ( $request['user_id'] ?? 0 ),
		);
		if ( '' === $assignment['request_id'] ) {
			return self::error( 'request_id_required' );
		}

		// Before any check whose answer the completed assignment changed.
		$completed = self::completed( $assignment );
		if ( $completed ) {
			return $completed;
		}

		if ( ! AtomicSave::covers( array_merge( self::tables(), $callback_tables ) ) ) {
			return self::error( 'atomic_save_unavailable' );
		}

		for ( $attempt = 1; $attempt <= self::MAX_ATTEMPTS; $attempt++ ) {
			$result = self::attempt( $assignment, $resolve_holder, $update_relationships );
			if ( ! is_wp_error( $result ) || 'assignment_conflict' !== $result->get_error_code() ) {
				return $result;
			}

			// The same request, sent twice, may have finished meanwhile.
			$completed = self::completed( $assignment );
			if ( $completed ) {
				return $completed;
			}
		}

		return $result;
	}

	/**
	 * The result of an assignment already saved under this request ID.
	 *
	 * @param array $assignment Normalized assignment.
	 * @return array|WP_Error|null Null when there is none; an error when the ID was used for something else.
	 */
	private static function completed( array $assignment ) {
		$receipt = TicketAssignmentReceipt::find( $assignment['request_id'] );
		if ( ! $receipt ) {
			return null;
		}

		return TicketAssignmentReceipt::matches( $receipt, $assignment )
			? self::result( $assignment, (int) $receipt->transfer_id, (string) $receipt->created_at, true )
			: self::error( 'request_id_reused' );
	}

	/**
	 * Try the assignment once.
	 *
	 * @param array         $assignment           Normalized assignment.
	 * @param callable      $resolve_holder       See assign().
	 * @param callable|null $update_relationships See assign().
	 * @return array|WP_Error `assignment_conflict` when it is worth starting over.
	 */
	private static function attempt( array $assignment, callable $resolve_holder, ?callable $update_relationships ) {
		// Which dates to lock has to be known before locking; the type they
		// follow from is checked again once the ticket is locked.
		$seen     = EventTicket::get_by_id( $assignment['ticket_id'] );
		$type_id  = $seen ? (int) $seen->ticket_type_id : 0;
		$date_ids = self::covered_dates( $assignment['event_date_id'], $type_id );
		$ticket   = null;

		try {
			return AtomicSave::without_reconnecting(
				static function () use ( $assignment, $resolve_holder, $update_relationships, $type_id, $date_ids, &$ticket ) {
					// The dates first, then the ticket: the order purchases,
					// moves and cancellations lock them in. The place changes
					// hands, so no demand is added.
					return TicketCapacity::with_capacity_lock(
						array(),
						static function () use ( $assignment, $resolve_holder, $update_relationships, $date_ids, &$ticket ) {
							return self::assign_locked( $assignment, $ticket, $date_ids, $resolve_holder, $update_relationships );
						},
						array(
							'checked'        => true,
							'event_date_ids' => $date_ids,
							'before_read'    => static function () use ( $assignment, $type_id, &$ticket ) {
								$ticket = self::lock_ticket( $assignment, $type_id );

								return $ticket;
							},
						)
					);
				}
			);
		} catch ( \Throwable $e ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( 'Fair Events: ticket assignment rolled back: ' . $e->getMessage() );
			}

			return self::error( 'assignment_failed' );
		}
	}

	/**
	 * The event dates a ticket admits to: its own and, for a whole-series
	 * pass, the dates of the series still ahead.
	 *
	 * @param int $event_date_id  Event date the ticket is on.
	 * @param int $ticket_type_id Ticket type, 0 for none.
	 * @return int[]
	 */
	private static function covered_dates( int $event_date_id, int $ticket_type_id ) {
		$ticket_type = $ticket_type_id ? TicketType::get_by_id( $ticket_type_id ) : null;
		$series      = $ticket_type && $ticket_type->is_whole_series()
			? TicketCapacity::get_whole_series_occurrence_ids( $event_date_id )
			: array();

		return array_values( array_unique( array_merge( array( $event_date_id ), $series ) ) );
	}

	/**
	 * Write the receipt, then lock the ticket.
	 *
	 * The receipt comes first, so the same request sent twice waits for the
	 * first one here instead of being refused for its result.
	 *
	 * @param array $assignment Normalized assignment.
	 * @param int   $type_id    Ticket type the locked dates follow from.
	 * @return object|WP_Error Locked ticket row.
	 */
	private static function lock_ticket( array $assignment, int $type_id ) {
		global $wpdb;

		$written = TicketAssignmentReceipt::create( $assignment );
		if ( ! $written ) {
			return self::error( null === $written ? 'assignment_failed' : 'assignment_conflict' );
		}

		$ticket = EventTicket::get_for_update( $assignment['ticket_id'] );
		if ( '' !== (string) $wpdb->last_error ) {
			return self::error( 'assignment_failed' );
		}
		if ( ! $ticket || EventTicket::is_deleted( $ticket ) || (int) $ticket->event_date_id !== $assignment['event_date_id'] ) {
			return self::error( 'ticket_not_found' );
		}

		return (int) $ticket->ticket_type_id === $type_id ? $ticket : self::error( 'assignment_conflict' );
	}

	/**
	 * Check the assignment against the locked ticket and write it.
	 *
	 * @param array         $assignment           Normalized assignment.
	 * @param object        $ticket               Locked ticket row.
	 * @param int[]         $date_ids             Dates the ticket admits to.
	 * @param callable      $resolve_holder       See assign().
	 * @param callable|null $update_relationships See assign().
	 * @return array|WP_Error
	 */
	private static function assign_locked( array $assignment, $ticket, array $date_ids, callable $resolve_holder, ?callable $update_relationships ) {
		$refusal = self::refusal( $ticket );
		if ( $refusal ) {
			return $refusal;
		}

		$current = self::current_holder_id( $ticket );
		if ( $assignment['participant_id'] && $assignment['participant_id'] === $current ) {
			// Already theirs. The receipt still answers a later repetition.
			return self::result( $assignment, 0, gmdate( 'Y-m-d H:i:s' ), false );
		}
		if ( null !== $assignment['expected_holder_id'] && $assignment['expected_holder_id'] !== $current ) {
			return self::error( 'ticket_holder_changed' );
		}

		$holder = $resolve_holder();
		if ( is_wp_error( $holder ) ) {
			$status = (int) ( ( (array) $holder->get_error_data() )['status'] ?? 500 );

			return $status >= 400 && $status < 500 ? $holder : self::error( 'assignment_failed' );
		}
		if ( ! is_int( $holder ) || $holder <= 0 ) {
			return self::error( 'assignment_failed' );
		}

		$transfer_id = EventTicket::set_holder( (int) $ticket->id, $holder )
			? EventTicketTransfer::create( (int) $ticket->id, $current, $holder, $assignment['user_id'] )
			: 0;
		if ( ! $transfer_id || ! TicketAssignmentReceipt::complete( $assignment['request_id'], $transfer_id ) ) {
			return self::error( 'assignment_failed' );
		}

		if ( $update_relationships ) {
			$ticket->holder_participant_id = $holder;

			$updated = $update_relationships( $ticket, $current, $date_ids );
			if ( false === $updated || is_wp_error( $updated ) ) {
				return self::error( 'relationship_update_failed' );
			}
		}

		return self::result( $assignment, $transfer_id, gmdate( 'Y-m-d H:i:s' ), false );
	}

	/**
	 * The participant who holds a ticket now: its holder, else its purchaser,
	 * else the participant of its signup. An ID whose profile no longer exists
	 * is passed over, as it is on organizer screens.
	 *
	 * @param object $ticket Ticket row.
	 * @return int 0 when no existing participant holds it.
	 */
	private static function current_holder_id( $ticket ) {
		$signup = EventSignup::get_by_id( (int) $ticket->signup_id );

		foreach ( array( $ticket->holder_participant_id, $ticket->purchaser_participant_id, $signup->participant_id ?? 0 ) as $participant_id ) {
			if ( (int) $participant_id && ShadowPurchases::participant_exists( (int) $participant_id ) ) {
				return (int) $participant_id;
			}
		}

		return 0;
	}

	/**
	 * Fair Events' tables that take part in an assignment.
	 *
	 * @return string[]
	 */
	private static function tables() {
		global $wpdb;

		return array(
			$wpdb->prefix . 'fair_event_dates',
			EventTicket::table(),
			EventTicketTransfer::table(),
			TicketAssignmentReceipt::table(),
		);
	}

	/**
	 * A saved assignment, as reported to the caller. Who gave and got the
	 * ticket is read from its transfer record, where a removed person's link
	 * is cleared.
	 *
	 * @param array  $assignment  Normalized assignment.
	 * @param int    $transfer_id Transfer record, 0 when the holder didn't change.
	 * @param string $assigned_at UTC datetime it was saved.
	 * @param bool   $replayed    Whether an earlier request saved it.
	 * @return array
	 */
	private static function result( array $assignment, int $transfer_id, string $assigned_at, bool $replayed ) {
		$transfer = $transfer_id ? EventTicketTransfer::get_by_id( $transfer_id ) : null;
		$from     = (int) ( $transfer->from_participant_id ?? 0 );
		$to       = (int) ( $transfer->to_participant_id ?? 0 );

		return array(
			'ticket_id'           => $assignment['ticket_id'],
			'event_date_id'       => $assignment['event_date_id'],
			'from_participant_id' => $from ? $from : null,
			'to_participant_id'   => $to ? $to : null,
			'changed'             => $transfer_id > 0,
			'assigned_at'         => $assigned_at,
			'replayed'            => $replayed,
		);
	}

	/**
	 * Why nothing was assigned, as a REST error.
	 *
	 * @param string $code Error code.
	 * @return WP_Error
	 */
	private static function error( string $code ) {
		$errors = array(
			'request_id_required'        => array( 400, __( 'This request can’t be repeated safely. Reload the page and try again.', 'fair-events' ) ),
			'ticket_not_found'           => array( 404, __( 'Ticket not found for this event date.', 'fair-events' ) ),
			'ticket_inactive'            => array( 409, __( 'This ticket is no longer active.', 'fair-events' ) ),
			'ticket_payment_expired'     => array( 409, __( 'The payment for this ticket was not completed in time, so it cannot be assigned.', 'fair-events' ) ),
			'ticket_checked_in'          => array( 409, __( 'This ticket is checked in. Clear the check-in before assigning the ticket to someone else.', 'fair-events' ) ),
			'ticket_holder_changed'      => array( 409, __( 'Someone else changed this ticket’s holder in the meantime. Review the change again before saving it.', 'fair-events' ) ),
			'request_id_reused'          => array( 409, __( 'This request was already used for a different change. Reload the page and try again.', 'fair-events' ) ),
			'assignment_conflict'        => array( 409, __( 'This ticket was being changed at the same time. Its holder was not changed. Try again.', 'fair-events' ) ),
			'assignment_failed'          => array( 500, __( 'The ticket holder could not be changed. Nothing was changed. Try again.', 'fair-events' ) ),
			'relationship_update_failed' => array( 500, __( 'The ticket holder was not changed because the participants could not be updated. Nothing was changed. Try again.', 'fair-events' ) ),
			'atomic_save_unavailable'    => array( 503, __( 'Ticket holders can’t be changed because this site’s database can’t undo a change that fails halfway. Ask your host to convert the Fair Events and Fair Audience tables to InnoDB. Nothing was changed.', 'fair-events' ) ),
		);

		return new WP_Error( $code, $errors[ $code ][1], array( 'status' => $errors[ $code ][0] ) );
	}
}
