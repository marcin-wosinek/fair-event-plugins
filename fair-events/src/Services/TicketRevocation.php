<?php
/**
 * Explicit revocation of tickets and their sessions
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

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
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketRevocation {

	const TICKET_HOOK  = 'fair_events_ticket_revoked';
	const SESSION_HOOK = 'fair_events_ticket_session_revoked';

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
				if ( 'confirmed' !== (string) $ticket->status ) {
					return self::error( 'ticket_inactive' );
				}
				if ( TicketRefund::holds_ticket( $ticket_id ) || TicketRefund::has_activity_refund_in_progress( $ticket_id ) ) {
					return self::error( 'ticket_refund_pending' );
				}

				return EventTicket::cancel( $ticket_id ) ? true : self::error( 'revocation_failed' );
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
			'ticket_not_found'       => array( 404, __( 'Ticket not found.', 'fair-events' ) ),
			'session_not_found'      => array( 404, __( 'Session not found.', 'fair-events' ) ),
			'ticket_inactive'        => array( 409, __( 'Only a confirmed ticket can be cancelled.', 'fair-events' ) ),
			'session_not_booked'     => array( 409, __( 'This session isn’t booked on the ticket, so there is nothing to cancel.', 'fair-events' ) ),
			'ticket_refund_pending'  => array( 409, __( 'A refund of this ticket is in progress. Wait for its outcome before cancelling the ticket.', 'fair-events' ) ),
			'session_refund_pending' => array( 409, __( 'A refund of this session is in progress. Wait for its outcome before cancelling the session.', 'fair-events' ) ),
			'revocation_failed'      => array( 500, __( 'The cancellation could not be saved. Nothing was changed. Try again.', 'fair-events' ) ),
		);

		return new WP_Error( $code, $errors[ $code ][1], array( 'status' => $errors[ $code ][0] ) );
	}
}
