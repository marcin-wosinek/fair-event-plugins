<?php
/**
 * Event Ticket Activity Model
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

defined( 'WPINC' ) || die;

/**
 * Model for the fair_events_ticket_activities table: the activities
 * (ticket options) selected for one individual ticket.
 *
 * A selection made with the purchase is written 'confirmed' at once; the
 * ticket's own status decides whether it counts, so a failed or lapsed
 * payment releases it with the ticket. An activity added later and paid on
 * its own is written 'pending_payment' with an expiry, and becomes
 * 'confirmed' once paid.
 *
 * A reservation an organizer revoked, or whose ticket was deleted (#2954), is
 * 'cancelled' (#2929): it stays on the
 * ticket as history, takes no place, and no payment restores it. Only an
 * organizer selecting it again does. 'refunded' is what a completed session
 * refund wrote before #2929, when it also released the place; a refund now
 * leaves the reservation as it is.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class EventTicketActivity {

	/**
	 * States of a reservation that was released: it takes no place.
	 */
	const RELEASED_STATUSES = array( 'cancelled', 'refunded' );

	/**
	 * Get the ticket activities table name.
	 *
	 * @return string
	 */
	public static function table() {
		global $wpdb;

		return $wpdb->prefix . 'fair_events_ticket_activities';
	}

	/**
	 * One activity row.
	 *
	 * @param int  $id         Activity row ID.
	 * @param bool $for_update Lock the row until the surrounding transaction ends.
	 * @return object|null
	 */
	public static function get_by_id( int $id, bool $for_update = false ) {
		global $wpdb;

		if ( $for_update ) {
			return $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d FOR UPDATE', self::table(), $id ) );
		}

		return $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', self::table(), $id ) );
	}

	/**
	 * Revoke one reservation (#2929): it stops taking a place and stays on
	 * the ticket as cancelled. Only a confirmed reservation moves, so
	 * repeating it changes nothing.
	 *
	 * @param int $id Activity row ID.
	 * @return bool True when this call moved it.
	 */
	public static function cancel( int $id ) {
		global $wpdb;

		return 1 === $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, expires_at = NULL WHERE id = %d AND status = %s',
				self::table(),
				'cancelled',
				$id,
				'confirmed'
			)
		);
	}

	/**
	 * Release every reservation of a ticket being deleted. The rows stay as
	 * cancelled, like a revoked one: refunds of the purchase's other tickets
	 * are worked out from them, and a late payment can't book them again.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return bool False when they could not be written.
	 */
	public static function release_by_ticket_id( int $ticket_id ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, expires_at = NULL WHERE ticket_id = %d AND status NOT IN (%s, %s)',
				self::table(),
				'cancelled',
				$ticket_id,
				self::RELEASED_STATUSES[0],
				self::RELEASED_STATUSES[1]
			)
		);
	}

	/**
	 * Get the activity rows of several tickets, grouped by ticket.
	 *
	 * @param int[] $ticket_ids Ticket IDs.
	 * @return array<int, object[]> Rows keyed by ticket ID.
	 */
	public static function get_by_ticket_ids( array $ticket_ids ) {
		global $wpdb;

		$ticket_ids = array_values( array_filter( array_map( 'intval', $ticket_ids ) ) );
		if ( ! $ticket_ids ) {
			return array();
		}

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE ticket_id IN (' . implode( ', ', array_fill( 0, count( $ticket_ids ), '%d' ) ) . ') ORDER BY id ASC',
				array_merge( array( self::table() ), $ticket_ids )
			)
		);

		$by_ticket = array();
		foreach ( $rows as $row ) {
			$by_ticket[ (int) $row->ticket_id ][] = $row;
		}

		return $by_ticket;
	}

	/**
	 * Read the activities of a ticket and lock their rows until the
	 * surrounding transaction ends.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return object[]|null Null when they could not be read.
	 */
	public static function lock_by_ticket_id( int $ticket_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE ticket_id = %d ORDER BY id ASC FOR UPDATE', self::table(), $ticket_id )
		);

		return '' === (string) $wpdb->last_error ? (array) $rows : null;
	}

	/**
	 * Get the option IDs selected for a ticket.
	 *
	 * @param int  $ticket_id      Ticket ID.
	 * @param bool $confirmed_only Leave out activities still awaiting payment.
	 * @return int[]
	 */
	public static function get_option_ids( int $ticket_id, bool $confirmed_only = false ) {
		$option_ids = array();
		foreach ( self::get_by_ticket_ids( array( $ticket_id ) )[ $ticket_id ] ?? array() as $row ) {
			if ( ! $confirmed_only || 'confirmed' === $row->status ) {
				$option_ids[] = (int) $row->ticket_option_id;
			}
		}

		return $option_ids;
	}

	/**
	 * Activities that were released from a ticket and must not be sold to
	 * its holder again: no payment restores them.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return int[] Ticket option IDs.
	 */
	public static function get_released_option_ids( int $ticket_id ) {
		$option_ids = array();
		foreach ( self::get_by_ticket_ids( array( $ticket_id ) )[ $ticket_id ] ?? array() as $row ) {
			if ( self::is_released_row( $row ) ) {
				$option_ids[] = (int) $row->ticket_option_id;
			}
		}

		return $option_ids;
	}

	/**
	 * Whether an activity row was released from its ticket.
	 *
	 * @param object $row Activity row.
	 * @return bool
	 */
	public static function is_released_row( $row ) {
		return in_array( (string) $row->status, self::RELEASED_STATUSES, true );
	}

	/**
	 * Get the activities that currently take a place on several tickets:
	 * confirmed, or an add-on hold that has not expired. One entry per
	 * ticket and activity, so an activity two tickets hold appears twice.
	 * The tickets' own status is left to the caller.
	 *
	 * @param int[] $ticket_ids Ticket IDs.
	 * @return int[] Ticket option IDs.
	 */
	public static function get_active_option_ids( array $ticket_ids ) {
		$now        = gmdate( 'Y-m-d H:i:s' );
		$option_ids = array();
		foreach ( self::get_by_ticket_ids( $ticket_ids ) as $rows ) {
			foreach ( $rows as $row ) {
				if ( self::is_active_row( $row, $now ) ) {
					$option_ids[] = (int) $row->ticket_option_id;
				}
			}
		}

		return $option_ids;
	}

	/**
	 * Whether an activity row takes a place: confirmed, or an add-on hold
	 * that has not expired.
	 *
	 * @param object      $row Activity row.
	 * @param string|null $now UTC datetime to compare holds against; now by default.
	 * @return bool
	 */
	public static function is_active_row( $row, $now = null ) {
		if ( 'confirmed' === $row->status ) {
			return true;
		}

		return 'pending_payment' === $row->status
			&& ! empty( $row->expires_at )
			&& (string) $row->expires_at > ( $now ?? gmdate( 'Y-m-d H:i:s' ) );
	}

	/**
	 * Flag activities on a ticket as having gone past their activity's
	 * limit (an administrator's override or a late payment).
	 *
	 * @param int   $ticket_id  Ticket ID.
	 * @param int[] $option_ids Ticket option IDs.
	 * @return bool False when the flags could not be written.
	 */
	public static function mark_over_capacity( int $ticket_id, array $option_ids ) {
		global $wpdb;

		$option_ids = array_values( array_unique( array_filter( array_map( 'intval', $option_ids ) ) ) );
		if ( ! $option_ids ) {
			return true;
		}

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET over_capacity = 1 WHERE ticket_id = %d AND ticket_option_id IN (' . implode( ', ', array_fill( 0, count( $option_ids ), '%d' ) ) . ')',
				array_merge( array( self::table(), $ticket_id ), $option_ids )
			)
		);
	}

	/**
	 * Release a ticket's add-on holds for some activities at once, e.g. when
	 * their payment failed. Confirmed activities are untouched.
	 *
	 * @param int   $ticket_id  Ticket ID.
	 * @param int[] $option_ids Ticket option IDs.
	 * @return int Rows deleted.
	 */
	public static function release_holds( int $ticket_id, array $option_ids ) {
		global $wpdb;

		$option_ids = array_values( array_unique( array_filter( array_map( 'intval', $option_ids ) ) ) );
		if ( ! $option_ids ) {
			return 0;
		}

		return (int) $wpdb->query(
			$wpdb->prepare(
				'DELETE FROM %i WHERE ticket_id = %d AND status = %s AND ticket_option_id IN (' . implode( ', ', array_fill( 0, count( $option_ids ), '%d' ) ) . ')',
				array_merge( array( self::table(), $ticket_id, 'pending_payment' ), $option_ids )
			)
		);
	}

	/**
	 * Confirm activities on a ticket: add the missing ones and settle any
	 * still awaiting payment. Safe to repeat. A released activity stays
	 * released, so a repeated payment notification never restores it.
	 *
	 * @param int   $ticket_id Ticket ID.
	 * @param array $options   Objects or arrays with `id` and `name`.
	 * @return bool False when a row could not be written.
	 */
	public static function confirm( int $ticket_id, array $options ) {
		global $wpdb;

		foreach ( self::normalize_options( $options ) as $option_id => $option_name ) {
			$written = $wpdb->query(
				$wpdb->prepare(
					'INSERT INTO %i (ticket_id, ticket_option_id, ticket_option_name, status, expires_at, created_at) VALUES (%d, %d, %s, %s, NULL, %s)
					ON DUPLICATE KEY UPDATE ticket_option_name = VALUES(ticket_option_name), status = IF(status IN (%s, %s), status, VALUES(status)), expires_at = NULL',
					self::table(),
					$ticket_id,
					$option_id,
					$option_name,
					'confirmed',
					current_time( 'mysql' ),
					self::RELEASED_STATUSES[0],
					self::RELEASED_STATUSES[1]
				)
			);
			if ( false === $written ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Hold activities on a ticket while their payment is in flight. A
	 * repeated hold refreshes the expiry; an activity already confirmed on
	 * the ticket is never downgraded.
	 *
	 * @param int    $ticket_id  Ticket ID.
	 * @param array  $options    Objects or arrays with `id` and `name`.
	 * @param string $expires_at UTC datetime the hold lapses at.
	 * @return void
	 */
	public static function hold( int $ticket_id, array $options, string $expires_at ) {
		global $wpdb;

		foreach ( self::normalize_options( $options ) as $option_id => $option_name ) {
			$wpdb->query(
				$wpdb->prepare(
					'INSERT INTO %i (ticket_id, ticket_option_id, ticket_option_name, status, expires_at, created_at) VALUES (%d, %d, %s, %s, %s, %s)
					ON DUPLICATE KEY UPDATE expires_at = IF(status = %s, VALUES(expires_at), expires_at)',
					self::table(),
					$ticket_id,
					$option_id,
					$option_name,
					'pending_payment',
					$expires_at,
					current_time( 'mysql' ),
					'pending_payment'
				)
			);
		}
	}

	/**
	 * Add one activity row only when the ticket does not have that activity
	 * yet. Used to carry historical selections over without touching what
	 * the ticket already records.
	 *
	 * @param int         $ticket_id   Ticket ID.
	 * @param int         $option_id   Ticket option ID.
	 * @param string      $option_name Option name snapshot.
	 * @param string      $status      'confirmed' or 'pending_payment'.
	 * @param string|null $expires_at  UTC hold expiry, for a pending row.
	 * @return void
	 */
	public static function insert_missing( int $ticket_id, int $option_id, string $option_name, string $status, $expires_at = null ) {
		global $wpdb;

		$wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i (ticket_id, ticket_option_id, ticket_option_name, status, expires_at, created_at) VALUES (%d, %d, %s, %s, NULLIF(%s, \'\'), %s)',
				self::table(),
				$ticket_id,
				$option_id,
				$option_name,
				'pending_payment' === $status ? 'pending_payment' : 'confirmed',
				(string) $expires_at,
				current_time( 'mysql' )
			)
		);
	}

	/**
	 * Take activities off a ticket, giving up their places. One that was
	 * released earlier stays as history.
	 *
	 * @param int   $ticket_id  Ticket ID.
	 * @param int[] $option_ids Ticket option IDs.
	 * @return bool False when they could not be removed.
	 */
	public static function remove( int $ticket_id, array $option_ids ) {
		global $wpdb;

		$option_ids = array_values( array_unique( array_filter( array_map( 'intval', $option_ids ) ) ) );
		if ( ! $option_ids ) {
			return true;
		}

		return false !== $wpdb->query(
			$wpdb->prepare(
				'DELETE FROM %i WHERE ticket_id = %d AND status NOT IN (%s, %s) AND ticket_option_id IN (' . implode( ', ', array_fill( 0, count( $option_ids ), '%d' ) ) . ')',
				array_merge( array( self::table(), $ticket_id ), self::RELEASED_STATUSES, $option_ids )
			)
		);
	}

	/**
	 * Reserve activities an organizer chose for a ticket that doesn't hold
	 * them: they are confirmed under their current name. This is what books
	 * a released activity, or one whose hold ran out, again. Call it only
	 * for activities the ticket doesn't hold, once their places were checked.
	 *
	 * @param int   $ticket_id Ticket ID.
	 * @param array $options   Objects or arrays with `id` and `name`.
	 * @return bool False when a row could not be written.
	 */
	public static function reserve( int $ticket_id, array $options ) {
		global $wpdb;

		foreach ( self::normalize_options( $options ) as $option_id => $option_name ) {
			$written = $wpdb->query(
				$wpdb->prepare(
					'INSERT INTO %i (ticket_id, ticket_option_id, ticket_option_name, status, expires_at, created_at) VALUES (%d, %d, %s, %s, NULL, %s)
					ON DUPLICATE KEY UPDATE ticket_option_name = VALUES(ticket_option_name), status = VALUES(status), expires_at = NULL, over_capacity = 0',
					self::table(),
					$ticket_id,
					$option_id,
					$option_name,
					'confirmed',
					current_time( 'mysql' )
				)
			);
			if ( false === $written ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Replace a ticket's activities with an administrator's selection.
	 * Activities no longer selected are removed; new ones are added as
	 * confirmed; kept ones keep their status. A cancelled one stays as
	 * history until it is selected again, which books it again.
	 *
	 * Only Fair Audience versions from before TicketActivityChange (#2957)
	 * still call it.
	 *
	 * @param int   $ticket_id Ticket ID.
	 * @param array $options   Objects or arrays with `id` and `name`.
	 * @return bool
	 */
	public static function replace_for_ticket( int $ticket_id, array $options ) {
		global $wpdb;

		$selected = self::normalize_options( $options );

		if ( $selected ) {
			$removed = $wpdb->query(
				$wpdb->prepare(
					'DELETE FROM %i WHERE ticket_id = %d AND status NOT IN (%s, %s) AND ticket_option_id NOT IN (' . implode( ', ', array_fill( 0, count( $selected ), '%d' ) ) . ')',
					array_merge( array( self::table(), $ticket_id ), self::RELEASED_STATUSES, array_keys( $selected ) )
				)
			);
		} else {
			$removed = $wpdb->query(
				$wpdb->prepare( 'DELETE FROM %i WHERE ticket_id = %d AND status NOT IN (%s, %s)', self::table(), $ticket_id, self::RELEASED_STATUSES[0], self::RELEASED_STATUSES[1] )
			);
		}

		if ( false === $removed ) {
			return false;
		}

		foreach ( $selected as $option_id => $option_name ) {
			$added = $wpdb->query(
				$wpdb->prepare(
					'INSERT INTO %i (ticket_id, ticket_option_id, ticket_option_name, status, expires_at, created_at) VALUES (%d, %d, %s, %s, NULL, %s)
					ON DUPLICATE KEY UPDATE ticket_option_name = VALUES(ticket_option_name), status = IF(status = %s, VALUES(status), status)',
					self::table(),
					$ticket_id,
					$option_id,
					$option_name,
					'confirmed',
					current_time( 'mysql' ),
					'cancelled'
				)
			);
			if ( false === $added ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Release activity holds whose payment window has passed.
	 *
	 * @return int Rows deleted.
	 */
	public static function delete_expired_holds() {
		global $wpdb;

		return (int) $wpdb->query(
			$wpdb->prepare(
				'DELETE FROM %i WHERE status = %s AND expires_at IS NOT NULL AND expires_at <= %s',
				self::table(),
				'pending_payment',
				gmdate( 'Y-m-d H:i:s' )
			)
		);
	}

	/**
	 * Delete the activities of several tickets.
	 *
	 * @param int[] $ticket_ids Ticket IDs.
	 * @return void
	 */
	public static function delete_by_ticket_ids( array $ticket_ids ) {
		global $wpdb;

		$ticket_ids = array_values( array_filter( array_map( 'intval', $ticket_ids ) ) );
		if ( ! $ticket_ids ) {
			return;
		}

		$wpdb->query(
			$wpdb->prepare(
				'DELETE FROM %i WHERE ticket_id IN (' . implode( ', ', array_fill( 0, count( $ticket_ids ), '%d' ) ) . ')',
				array_merge( array( self::table() ), $ticket_ids )
			)
		);
	}

	/**
	 * Map options to option ID => name, dropping entries without an ID.
	 *
	 * @param array $options Objects or arrays with `id` and `name`.
	 * @return array<int, string>
	 */
	private static function normalize_options( array $options ) {
		$normalized = array();
		foreach ( $options as $option ) {
			$option_id = (int) ( is_array( $option ) ? ( $option['id'] ?? 0 ) : ( $option->id ?? 0 ) );
			if ( $option_id ) {
				$normalized[ $option_id ] = (string) ( is_array( $option ) ? ( $option['name'] ?? '' ) : ( $option->name ?? '' ) );
			}
		}

		return $normalized;
	}
}
