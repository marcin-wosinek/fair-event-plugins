<?php
/**
 * Explicit revocation of tickets and their sessions
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Database\Schema;
use FairEvents\Models\EventTicket;
use FairEvents\Models\EventTicketActivity;
use FairEvents\Models\TicketRefund;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Ends the admission of one ticket, or the booking of one of its sessions,
 * and releases the places it held (#2929).
 *
 * This is the only way an organizer's decision ends a single ticket's
 * entitlement: a refund returns money and leaves the ticket as it is, and a
 * revocation refunds nothing. The purchase, its payments and its refunds stay
 * as they were recorded.
 *
 * A refund in progress blocks it, because the refund still holds what it
 * refunds. Revoking twice succeeds and changes nothing, so a request whose
 * answer was lost can be repeated.
 *
 * A plugin that keeps records derived from tickets revokes through
 * revoke_ticket_on_date(), which saves both plugins' records in one
 * transaction (#2953). The contract is described in
 * TICKET_PAYMENT_LIFECYCLE.md § Revocation.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketRevocation {

	const TICKET_HOOK  = 'fair_events_ticket_revoked';
	const SESSION_HOOK = 'fair_events_ticket_session_revoked';

	/**
	 * Version of the contract for revoking together with another plugin's
	 * records: the arguments of revoke_ticket_on_date(), its callback, its
	 * replay and when the hook fires.
	 */
	const CONTRACT_VERSION = 1;

	/**
	 * Database version that records refunds of single sessions, without which
	 * a refund in progress can't be recognized.
	 */
	const REQUIRED_DB_VERSION = '3.63.0';

	/**
	 * Whether this installation offers a version of the contract. False while
	 * the database upgrade it needs hasn't run.
	 *
	 * @param int $contract_version Contract version the caller was written for.
	 * @return bool
	 */
	public static function supports( int $contract_version ) {
		return self::CONTRACT_VERSION === $contract_version
			&& version_compare( Schema::get_db_version(), self::REQUIRED_DB_VERSION, '>=' );
	}

	/**
	 * Revoke one ticket: it admits nobody and releases its places.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return array{ticket_id: int, status: string, changed: bool}|WP_Error
	 *         `changed` is false when the ticket was revoked already.
	 */
	public static function revoke_ticket( int $ticket_id ) {
		$changed = self::in_transaction(
			static function () use ( $ticket_id ) {
				$ticket = EventTicket::get_for_update( $ticket_id );
				if ( ! $ticket || EventTicket::is_deleted( $ticket ) ) {
					return self::error( 'ticket_not_found' );
				}
				if ( in_array( (string) $ticket->status, EventTicket::FINAL_UNIT_STATUSES, true ) ) {
					return false;
				}

				return self::cancel_locked( $ticket ) ?? true;
			}
		);
		if ( is_wp_error( $changed ) ) {
			return $changed;
		}

		$ticket = EventTicket::get_by_id( $ticket_id );

		/**
		 * Fires after a ticket was revoked and that committed. Fires again
		 * when a revoked ticket is revoked again, so a consumer that was
		 * interrupted can catch up: following it must be safe to repeat.
		 *
		 * @param object $ticket Ticket row, no longer admitting anyone.
		 */
		do_action( self::TICKET_HOOK, $ticket );

		return array(
			'ticket_id' => $ticket_id,
			'status'    => (string) $ticket->status,
			'changed'   => $changed,
		);
	}

	/**
	 * Revoke one ticket of an event date together with the records another
	 * plugin derives from it. Everything is saved, or nothing is.
	 *
	 * Repeating it for a ticket that is cancelled already succeeds without
	 * writing anything, calling the callback or firing the hook.
	 *
	 * Callers authorize the organizer first: this service doesn't.
	 *
	 * @param int           $ticket_id            Ticket ID.
	 * @param int           $event_date_id        Event date the ticket must be on.
	 * @param callable|null $update_relationships Runs in the transaction with the cancelled ticket row. False,
	 *                                            a WP_Error or an exception undoes the revocation. It must not
	 *                                            start or end a transaction, or do anything that can't be
	 *                                            rolled back.
	 * @param string[]      $callback_tables      Prefixed names of the tables the callback writes to.
	 * @return array{ticket_id: int, status: string, changed: bool}|WP_Error
	 *         `changed` is false when the ticket was cancelled already.
	 */
	public static function revoke_ticket_on_date( int $ticket_id, int $event_date_id, ?callable $update_relationships = null, array $callback_tables = array() ) {
		if ( ! AtomicSave::covers( array_merge( self::tables(), $callback_tables ) ) ) {
			return self::error( 'atomic_save_unavailable' );
		}

		try {
			$result = AtomicSave::without_reconnecting(
				static function () use ( $ticket_id, $event_date_id, $update_relationships ) {
					$ticket = null;

					// The date first, then the ticket and its activities: the
					// order purchases and moves lock them in. Releasing places
					// adds no demand, so no capacity is checked.
					return TicketCapacity::with_capacity_lock(
						array(),
						static function () use ( &$ticket, $update_relationships ) {
							return self::revoke_locked( $ticket, $update_relationships );
						},
						array(
							'checked'        => true,
							'event_date_ids' => array( $event_date_id ),
							'before_read'    => static function () use ( $ticket_id, $event_date_id, &$ticket ) {
								$ticket = self::lock_ticket( $ticket_id, $event_date_id );

								return $ticket;
							},
						)
					);
				}
			);
		} catch ( \Throwable $e ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( 'Fair Events: ticket revocation rolled back: ' . $e->getMessage() );
			}

			return self::error( 'revocation_failed' );
		}

		if ( ! is_wp_error( $result ) && $result['changed'] ) {
			/** This action is documented in revoke_ticket(). */
			do_action( self::TICKET_HOOK, EventTicket::get_by_id( $ticket_id ) );
		}

		return $result;
	}

	/**
	 * Revoke one session of a ticket: it releases its place, while the
	 * ticket stays valid for everything else.
	 *
	 * @param int $activity_id Ticket activity row ID.
	 * @return array{session_id: int, ticket_id: int, status: string, changed: bool}|WP_Error
	 *         `changed` is false when the session was released already.
	 */
	public static function revoke_session( int $activity_id ) {
		$activity = EventTicketActivity::get_by_id( $activity_id );
		if ( ! $activity ) {
			return self::error( 'session_not_found' );
		}
		$ticket_id = (int) $activity->ticket_id;

		$changed = self::in_transaction(
			static function () use ( $activity_id, $ticket_id ) {
				// The ticket first and then its reservation, the order every
				// path uses.
				$ticket   = EventTicket::get_for_update( $ticket_id );
				$activity = EventTicketActivity::get_by_id( $activity_id, true );
				if ( ! $ticket || EventTicket::is_deleted( $ticket ) || ! $activity ) {
					return self::error( 'session_not_found' );
				}
				if ( EventTicketActivity::is_released_row( $activity ) ) {
					return false;
				}
				if ( 'confirmed' !== (string) $ticket->status ) {
					return self::error( 'ticket_inactive' );
				}
				if ( 'confirmed' !== (string) $activity->status ) {
					return self::error( 'session_not_booked' );
				}

				$refund = TicketRefund::available() ? TicketRefund::get_active_for_activity( $activity_id ) : null;
				if ( TicketRefund::holds_ticket( $ticket_id )
					|| ( $refund && in_array( (string) $refund->status, TicketRefund::HOLDING_STATUSES, true ) )
				) {
					return self::error( 'session_refund_pending' );
				}

				return EventTicketActivity::cancel( $activity_id ) ? true : self::error( 'revocation_failed' );
			}
		);
		if ( is_wp_error( $changed ) ) {
			return $changed;
		}

		$activity = EventTicketActivity::get_by_id( $activity_id );

		/**
		 * Fires after one session of a ticket was revoked and that
		 * committed. Like the ticket's hook, it may fire again.
		 *
		 * @param object $ticket   Ticket row, still valid for its other sessions.
		 * @param object $activity Reservation row, no longer taking a place.
		 */
		do_action( self::SESSION_HOOK, EventTicket::get_by_id( $ticket_id ), $activity );

		return array(
			'session_id' => $activity_id,
			'ticket_id'  => $ticket_id,
			'status'     => (string) $activity->status,
			'changed'    => $changed,
		);
	}

	/**
	 * Lock a ticket that must be on an event date, with its activities.
	 *
	 * @param int $ticket_id     Ticket ID.
	 * @param int $event_date_id Event date ID.
	 * @return object|WP_Error Locked ticket row.
	 */
	private static function lock_ticket( int $ticket_id, int $event_date_id ) {
		global $wpdb;

		$ticket = EventTicket::get_for_update( $ticket_id );
		if ( '' !== (string) $wpdb->last_error ) {
			return self::error( 'revocation_failed' );
		}
		if ( ! $ticket || EventTicket::is_deleted( $ticket ) || (int) $ticket->event_date_id !== $event_date_id ) {
			return self::error( 'ticket_not_found' );
		}

		return null === EventTicketActivity::lock_by_ticket_id( $ticket_id ) ? self::error( 'revocation_failed' ) : $ticket;
	}

	/**
	 * Cancel a locked ticket and let the caller follow it.
	 *
	 * @param object        $ticket               Locked ticket row.
	 * @param callable|null $update_relationships See revoke_ticket_on_date().
	 * @return array|WP_Error
	 */
	private static function revoke_locked( $ticket, ?callable $update_relationships ) {
		$changed = 'cancelled' !== (string) $ticket->status;
		if ( $changed ) {
			$refusal = self::cancel_locked( $ticket );
			if ( $refusal ) {
				return $refusal;
			}

			$ticket->status = 'cancelled';
			$updated        = $update_relationships ? $update_relationships( $ticket ) : true;
			if ( false === $updated || is_wp_error( $updated ) ) {
				return self::error( 'relationship_update_failed' );
			}
		}

		return array(
			'ticket_id' => (int) $ticket->id,
			'status'    => (string) $ticket->status,
			'changed'   => $changed,
		);
	}

	/**
	 * Cancel a locked ticket, unless it isn't confirmed or a refund of it, or
	 * of one of its sessions, is in progress.
	 *
	 * @param object $ticket Locked ticket row.
	 * @return WP_Error|null Null once it is cancelled.
	 */
	private static function cancel_locked( $ticket ) {
		$ticket_id = (int) $ticket->id;
		if ( 'confirmed' !== (string) $ticket->status ) {
			return self::error( 'ticket_inactive' );
		}
		if ( TicketRefund::holds_ticket( $ticket_id ) || TicketRefund::has_activity_refund_in_progress( $ticket_id ) ) {
			return self::error( 'ticket_refund_pending' );
		}

		return EventTicket::cancel( $ticket_id ) ? null : self::error( 'revocation_failed' );
	}

	/**
	 * Fair Events' tables that take part in revoking a ticket.
	 *
	 * @return string[]
	 */
	private static function tables() {
		global $wpdb;

		return array(
			$wpdb->prefix . 'fair_event_dates',
			EventTicket::table(),
			EventTicketActivity::table(),
		);
	}

	/**
	 * Run a change in one database transaction, undone when it fails.
	 *
	 * @param callable $change Returns a bool or a WP_Error.
	 * @return bool|WP_Error
	 */
	private static function in_transaction( callable $change ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		$result = $change();
		if ( is_wp_error( $result ) ) {
			$wpdb->query( 'ROLLBACK' );
			return $result;
		}
		if ( false === $wpdb->query( 'COMMIT' ) ) {
			$wpdb->query( 'ROLLBACK' );
			return self::error( 'revocation_failed' );
		}

		return $result;
	}

	/**
	 * Why nothing was revoked, as a REST error.
	 *
	 * @param string $code Error code.
	 * @return WP_Error
	 */
	private static function error( string $code ) {
		$errors = array(
			'ticket_not_found'           => array( 404, __( 'Ticket not found.', 'fair-events' ) ),
			'session_not_found'          => array( 404, __( 'Session not found.', 'fair-events' ) ),
			'ticket_inactive'            => array( 409, __( 'Only a confirmed ticket can be cancelled.', 'fair-events' ) ),
			'session_not_booked'         => array( 409, __( 'This session isn’t booked on the ticket, so there is nothing to cancel.', 'fair-events' ) ),
			'ticket_refund_pending'      => array( 409, __( 'A refund of this ticket is in progress. Wait for its outcome before cancelling the ticket.', 'fair-events' ) ),
			'session_refund_pending'     => array( 409, __( 'A refund of this session is in progress. Wait for its outcome before cancelling the session.', 'fair-events' ) ),
			'revocation_failed'          => array( 500, __( 'The cancellation could not be saved. Nothing was changed. Try again.', 'fair-events' ) ),
			'relationship_update_failed' => array( 500, __( 'The ticket was not cancelled because its participants on this date could not be updated. Nothing was changed. Try again.', 'fair-events' ) ),
			'atomic_save_unavailable'    => array( 503, __( 'Tickets can’t be cancelled here because this site’s database can’t undo a cancellation that fails halfway. Ask your host to convert the Fair Events and Fair Audience tables to InnoDB. Nothing was changed.', 'fair-events' ) ),
		);

		return new WP_Error( $code, $errors[ $code ][1], array( 'status' => $errors[ $code ][0] ) );
	}
}
