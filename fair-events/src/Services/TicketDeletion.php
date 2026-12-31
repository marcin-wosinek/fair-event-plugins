<?php
/**
 * Deleting one cancelled ticket
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Database\Schema;
use FairEvents\Models\EventTicket;
use FairEvents\Models\EventTicketActivity;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Decides whether a ticket may be deleted, and deletes it with its activity
 * reservations in one transaction (#2954).
 *
 * Only a cancelled ticket can be deleted, so deleting never ends an admission
 * or frees a place by itself: cancelling did both. The row stays, marked
 * deleted, with its position, purchaser, signup and over-capacity flags. Its
 * reservations are released and also stay, because refunds of the purchase's
 * other tickets are worked out from them. Nothing is refunded.
 *
 * A plugin that keeps records derived from tickets passes a callback, which
 * runs inside the transaction after Fair Events' own writes. When it fails,
 * everything is undone. The contract is described in
 * BUSINESS_DATA_OWNERSHIP.md § Deleting a cancelled ticket.
 *
 * Callers authorize the organizer first: this service doesn't.
 */
class TicketDeletion {

	/**
	 * Version of the deletion contract: the arguments of delete(), its
	 * callback and its answer to a repeated request.
	 */
	const CONTRACT_VERSION = 1;

	/**
	 * Database version that can mark tickets as deleted.
	 */
	const REQUIRED_DB_VERSION = '3.42.0';

	/**
	 * Filters the prefixed names of the tables that listeners of
	 * `fair_events_tickets_deleting` write to.
	 */
	const TABLES_FILTER = 'fair_events_ticket_deletion_tables';

	/**
	 * Whether this installation offers a version of the deletion contract.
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
	 * Delete one cancelled ticket.
	 *
	 * Repeating it for a ticket already deleted on this date succeeds and
	 * writes nothing.
	 *
	 * @param int           $event_date_id        Event date the ticket is on.
	 * @param int           $ticket_id            Ticket ID.
	 * @param callable|null $update_relationships Runs in the transaction with the ticket row. False, a
	 *                                            WP_Error or an exception undoes the deletion. It must not
	 *                                            start or end a transaction, or do anything that can't be
	 *                                            rolled back.
	 * @param string[]      $callback_tables      Prefixed names of the tables the callback writes to.
	 * @return array|WP_Error Keys: ticket_id, event_date_id, replayed.
	 */
	public static function delete( int $event_date_id, int $ticket_id, ?callable $update_relationships = null, array $callback_tables = array() ) {
		// Read without locks first, so a repeated or refused request doesn't
		// wait for them. Decided again once the ticket is locked.
		$settled = self::settled( EventTicket::get_by_id( $ticket_id ), $event_date_id );
		if ( $settled ) {
			return $settled;
		}

		if ( ! AtomicSave::covers( array_merge( self::tables(), $callback_tables ) ) ) {
			return self::error( 'atomic_save_unavailable' );
		}

		try {
			return AtomicSave::without_reconnecting(
				static function () use ( $event_date_id, $ticket_id, $update_relationships ) {
					$ticket = null;

					// The date, then the ticket, then its reservations: the
					// order every path uses. No place is needed.
					return TicketCapacity::with_capacity_lock(
						array(),
						static function () use ( $event_date_id, $update_relationships, &$ticket ) {
							return self::settled( $ticket, $event_date_id ) ?? self::delete_locked( $ticket, $update_relationships );
						},
						array(
							'checked'        => true,
							'event_date_ids' => array( $event_date_id ),
							'before_read'    => static function () use ( $ticket_id, &$ticket ) {
								$ticket = self::lock_ticket( $ticket_id );

								return $ticket;
							},
						)
					);
				}
			);
		} catch ( \Throwable $e ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( 'Fair Events: ticket deletion rolled back: ' . $e->getMessage() );
			}

			return self::error( 'delete_failed' );
		}
	}

	/**
	 * The answer for a ticket there is nothing to do for: it isn't on the
	 * date, was deleted already, or has to be cancelled first.
	 *
	 * @param object|null $ticket        Ticket row.
	 * @param int         $event_date_id Event date the request named.
	 * @return array|WP_Error|null Null for a ticket that can be deleted.
	 */
	private static function settled( $ticket, int $event_date_id ) {
		if ( ! $ticket || (int) $ticket->event_date_id !== $event_date_id ) {
			return self::error( 'ticket_not_found' );
		}
		if ( EventTicket::is_deleted( $ticket ) ) {
			return self::result( $ticket, true );
		}

		return 'cancelled' === (string) $ticket->status ? null : self::error( 'ticket_not_cancelled' );
	}

	/**
	 * Lock the ticket and its reservations.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return object|WP_Error|null Locked ticket row; null when there is none.
	 */
	private static function lock_ticket( int $ticket_id ) {
		global $wpdb;

		$ticket = EventTicket::get_for_update( $ticket_id );
		if ( '' !== (string) $wpdb->last_error || null === EventTicketActivity::lock_by_ticket_id( $ticket_id ) ) {
			return self::error( 'delete_failed' );
		}

		return $ticket;
	}

	/**
	 * Mark the locked ticket deleted, release its reservations and let the
	 * other plugins follow.
	 *
	 * @param object        $ticket               Locked ticket row.
	 * @param callable|null $update_relationships See delete().
	 * @return array|WP_Error
	 */
	private static function delete_locked( $ticket, ?callable $update_relationships ) {
		$ticket_id = (int) $ticket->id;

		// mark_deleted() announces the deletion to listeners that can't
		// report a failure, so any query that failed meanwhile counts as one.
		$failures = self::failed_queries();
		if ( ! EventTicket::mark_deleted( $ticket_id )
			|| self::failed_queries() !== $failures
			|| ! EventTicketActivity::release_by_ticket_id( $ticket_id )
		) {
			return self::error( 'delete_failed' );
		}

		if ( $update_relationships ) {
			$updated = $update_relationships( $ticket );
			if ( false === $updated || is_wp_error( $updated ) ) {
				return self::error( 'relationship_update_failed' );
			}
		}

		return self::result( $ticket, false );
	}

	/**
	 * How many queries failed in this request. $wpdb records each failure
	 * here, also when errors are hidden.
	 *
	 * @return int
	 */
	private static function failed_queries() {
		global $EZSQL_ERROR; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- WordPress core's name.

		return count( (array) $EZSQL_ERROR ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.VariableNotSnakeCase -- WordPress core's name.
	}

	/**
	 * The tables that take part in a deletion, apart from the callback's.
	 *
	 * @return string[]
	 */
	private static function tables() {
		global $wpdb;

		return array_merge(
			array(
				$wpdb->prefix . 'fair_event_dates',
				EventTicket::table(),
				EventTicketActivity::table(),
			),
			/**
			 * Filters the tables that listeners of
			 * `fair_events_tickets_deleting` write to. A deletion is refused
			 * unless all of them can be rolled back.
			 *
			 * @param string[] $tables Prefixed table names.
			 */
			(array) apply_filters( self::TABLES_FILTER, array() )
		);
	}

	/**
	 * A deleted ticket, as reported to the caller.
	 *
	 * @param object $ticket   Ticket row.
	 * @param bool   $replayed Whether an earlier request deleted it.
	 * @return array
	 */
	private static function result( $ticket, bool $replayed ) {
		return array(
			'ticket_id'     => (int) $ticket->id,
			'event_date_id' => (int) $ticket->event_date_id,
			'replayed'      => $replayed,
		);
	}

	/**
	 * Why nothing was deleted, as a REST error.
	 *
	 * @param string $code Error code.
	 * @return WP_Error
	 */
	private static function error( string $code ) {
		$errors = array(
			'ticket_not_found'           => array( 404, __( 'Ticket not found for this event date.', 'fair-events' ) ),
			'ticket_not_cancelled'       => array( 409, __( 'Cancel this ticket before deleting it.', 'fair-events' ) ),
			'delete_failed'              => array( 500, __( 'The ticket could not be deleted. Nothing was changed. Try again.', 'fair-events' ) ),
			'relationship_update_failed' => array( 500, __( 'The ticket was not deleted because its participants could not be updated. Nothing was changed. Try again.', 'fair-events' ) ),
			'atomic_save_unavailable'    => array( 503, __( 'Tickets can’t be deleted because this site’s database can’t undo a deletion that fails halfway. Ask your host to convert the tables of the Fair plugins to InnoDB. Nothing was changed.', 'fair-events' ) ),
		);

		return new WP_Error( $code, $errors[ $code ][1], array( 'status' => $errors[ $code ][0] ) );
	}
}
