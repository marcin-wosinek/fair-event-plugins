<?php
/**
 * Event Ticket Model
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

use FairEventsShared\Participants\LinkState;

defined( 'WPINC' ) || die;

/**
 * Model for the fair_events_tickets table: one row per individual admission.
 *
 * A signup is the purchase/payment record; its quantity determines how many
 * ticket units it owns, positioned 1 through quantity. Unit status follows
 * the owning signup's status on every transition, except once a unit has
 * been cancelled or refunded on its own: that status is final for the unit
 * and is what capacity counts (see TicketCapacity).
 *
 * A unit's event date is its own too: it starts on its signup's date and
 * follows the signup when that is moved, until an administrator moves the
 * unit on its own. A cancelled unit can be marked deleted: it is hidden
 * from admin views but its row stays, keeping its position in the purchase.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class EventTicket {

	/**
	 * Get the ticket table name.
	 *
	 * @return string
	 */
	public static function table() {
		global $wpdb;

		return $wpdb->prefix . 'fair_events_tickets';
	}

	/**
	 * Generate an unguessable public reference for a ticket.
	 *
	 * @return string 32 lowercase hex characters.
	 */
	public static function generate_reference() {
		return bin2hex( random_bytes( 16 ) );
	}

	/**
	 * Get every ticket unit owned by a signup, ordered by position.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return object[]
	 */
	public static function get_by_signup_id( int $signup_id ) {
		global $wpdb;

		return $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE signup_id = %d ORDER BY unit_position ASC',
				self::table(),
				$signup_id
			)
		);
	}

	/**
	 * Get the ticket units of several signups, grouped by signup and ordered
	 * by position.
	 *
	 * @param int[] $signup_ids Signup row IDs.
	 * @return array<int, object[]> Units keyed by signup ID.
	 */
	public static function get_by_signup_ids( array $signup_ids ) {
		global $wpdb;

		$signup_ids = array_values( array_filter( array_map( 'intval', $signup_ids ) ) );
		if ( ! $signup_ids ) {
			return array();
		}

		$units = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE signup_id IN (' . implode( ', ', array_fill( 0, count( $signup_ids ), '%d' ) ) . ') ORDER BY signup_id ASC, unit_position ASC',
				array_merge( array( self::table() ), $signup_ids )
			)
		);

		$by_signup = array();
		foreach ( $units as $unit ) {
			$by_signup[ (int) $unit->signup_id ][] = $unit;
		}

		return $by_signup;
	}

	/**
	 * Get a ticket unit by its public reference.
	 *
	 * @param string $reference Public reference.
	 * @return object|null
	 */
	public static function get_by_reference( string $reference ) {
		global $wpdb;

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE reference = %s', self::table(), $reference )
		);
	}

	/**
	 * Get a ticket unit by ID.
	 *
	 * @param int $id Ticket ID.
	 * @return object|null
	 */
	public static function get_by_id( int $id ) {
		global $wpdb;

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', self::table(), $id )
		);
	}

	/**
	 * Unit statuses that no longer admit anyone: the purchase failed or
	 * lapsed, or the unit was cancelled or refunded.
	 */
	const INACTIVE_STATUSES = array( 'failed', 'expired', 'cancelled', 'refunded' );

	/**
	 * Get the units a participant holds on an event date, oldest first,
	 * leaving out units that no longer admit anyone.
	 *
	 * @param int      $event_date_id  Event date ID.
	 * @param int      $participant_id Holder participant ID.
	 * @param string[] $statuses       Only these statuses; empty for every active status.
	 * @return object[]
	 */
	public static function get_held_on_event_date( int $event_date_id, int $participant_id, array $statuses = array() ) {
		$by_holder = self::get_held_by_participants( $event_date_id, array( $participant_id ), $statuses );

		return $by_holder[ $participant_id ] ?? array();
	}

	/**
	 * Get the active units several participants hold on an event date,
	 * grouped by holder and ordered by signup and position.
	 *
	 * @param int      $event_date_id   Event date ID.
	 * @param int[]    $participant_ids Holder participant IDs.
	 * @param string[] $statuses        Only these statuses; empty for every active status. Deleted units are never returned.
	 * @return array<int, object[]> Units keyed by holder participant ID.
	 */
	public static function get_held_by_participants( int $event_date_id, array $participant_ids, array $statuses = array() ) {
		global $wpdb;

		$participant_ids = array_values( array_filter( array_map( 'intval', $participant_ids ) ) );
		if ( ! $participant_ids ) {
			return array();
		}

		$holder_placeholders = implode( ', ', array_fill( 0, count( $participant_ids ), '%d' ) );
		if ( $statuses ) {
			$status_sql  = 'status IN (' . implode( ', ', array_fill( 0, count( $statuses ), '%s' ) ) . ')';
			$status_args = array_values( $statuses );
		} else {
			$status_sql  = 'status NOT IN (' . implode( ', ', array_fill( 0, count( self::INACTIVE_STATUSES ), '%s' ) ) . ')';
			$status_args = self::INACTIVE_STATUSES;
		}

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholder lists built above.
		$units = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT * FROM %i WHERE event_date_id = %d AND holder_participant_id IN ( $holder_placeholders ) AND $status_sql AND deleted_at IS NULL ORDER BY signup_id ASC, unit_position ASC",
				array_merge( array( self::table(), $event_date_id ), $participant_ids, $status_args )
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

		$by_holder = array();
		foreach ( $units as $unit ) {
			$by_holder[ (int) $unit->holder_participant_id ][] = $unit;
		}

		return $by_holder;
	}

	/**
	 * Record or clear one unit's check-in. Checking in an already checked-in
	 * unit keeps its first time; clearing sets it to null.
	 *
	 * A unit whose refund is in progress can't be checked in (#2469). The
	 * condition is part of the same statement, so a check-in and a refund
	 * request racing on one unit can't both succeed: the refund request
	 * locks the unit before recording itself, and whichever commits first
	 * wins.
	 *
	 * @param int         $ticket_id Ticket ID.
	 * @param bool        $attended  Whether the holder has arrived.
	 * @param string|null $at        Site-local check-in time; now when omitted.
	 * @return bool False when it could not be written or a refund holds the unit.
	 */
	public static function set_attended( int $ticket_id, bool $attended, $at = null ) {
		global $wpdb;

		if ( $attended ) {
			if ( ! TicketRefund::available() ) {
				$result = $wpdb->query(
					$wpdb->prepare(
						'UPDATE %i SET attended_at = COALESCE(attended_at, %s) WHERE id = %d',
						self::table(),
						$at ? (string) $at : current_time( 'mysql' ),
						$ticket_id
					)
				);

				return false !== $result;
			}

			$result = $wpdb->query(
				$wpdb->prepare(
					'UPDATE %i SET attended_at = COALESCE(attended_at, %s) WHERE id = %d AND NOT EXISTS (SELECT 1 FROM %i AS r WHERE r.active_ticket_id = %d AND r.status IN (%s, %s, %s))',
					self::table(),
					$at ? (string) $at : current_time( 'mysql' ),
					$ticket_id,
					TicketRefund::table(),
					$ticket_id,
					TicketRefund::STATUS_REQUESTED,
					TicketRefund::STATUS_UNCERTAIN,
					TicketRefund::STATUS_PENDING
				)
			);

			// No row changed: either the unit was already checked in, or a
			// refund holds it.
			if ( 0 === $result && TicketRefund::holds_ticket( $ticket_id ) ) {
				return false;
			}
		} else {
			$result = $wpdb->query(
				$wpdb->prepare( 'UPDATE %i SET attended_at = NULL WHERE id = %d', self::table(), $ticket_id )
			);
		}

		return false !== $result;
	}

	/**
	 * Why a unit can't be checked in or changed now, if a refund holds it.
	 * Callers use it to explain a refusal; set_attended() enforces it.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return string|null `refund_pending`, or null.
	 */
	public static function refund_hold( int $ticket_id ) {
		return TicketRefund::holds_ticket( $ticket_id ) ? 'refund_pending' : null;
	}

	/**
	 * Bring a signup's ticket units in line with its quantity: create any
	 * missing position and remove positions beyond the quantity. Safe to
	 * repeat and to run concurrently — the (signup_id, unit_position) unique
	 * key turns a duplicate insert into a no-op. A unit marked deleted keeps
	 * its row and so its position: it is never created again. New units
	 * start on the signup's date; existing ones keep their own.
	 *
	 * @param object $signup Signup row (id, quantity, event_date_id, ticket_type_id, status, participant_id).
	 * @return array{created: int, removed: int}|false Counts, or false when a unit could not be written.
	 */
	public static function reconcile_signup( $signup ) {
		global $wpdb;

		$signup_id = (int) $signup->id;
		$quantity  = max( 1, (int) $signup->quantity );

		// Read with a plain SELECT and delete only by primary key. A ranged
		// DELETE that matches nothing (every new signup) takes an InnoDB gap
		// lock on idx_signup_unit; two signups saved concurrently then block
		// each other's unit INSERT and one dies in a deadlock.
		$units = $wpdb->get_results(
			$wpdb->prepare( 'SELECT id, unit_position FROM %i WHERE signup_id = %d', self::table(), $signup_id )
		);

		$existing  = array();
		$stale_ids = array();
		foreach ( $units as $unit ) {
			$position = (int) $unit->unit_position;
			if ( $position < 1 || $position > $quantity ) {
				$stale_ids[] = (int) $unit->id;
			} else {
				$existing[] = $position;
			}
		}

		$removed = 0;
		if ( $stale_ids ) {
			self::announce_deletion( $stale_ids );
			EventTicketActivity::delete_by_ticket_ids( $stale_ids );
			EventTicketTransfer::delete_by_ticket_ids( $stale_ids );
			$removed = (int) $wpdb->query(
				$wpdb->prepare(
					'DELETE FROM %i WHERE id IN (' . implode( ', ', array_fill( 0, count( $stale_ids ), '%d' ) ) . ')',
					array_merge( array( self::table() ), $stale_ids )
				)
			);
		}

		$participant_id = ! empty( $signup->participant_id ) ? (int) $signup->participant_id : null;
		$link_state     = LinkState::for_new( $participant_id, $signup->participant_link_state ?? LinkState::UNKNOWN );
		$created        = 0;

		for ( $position = 1; $position <= $quantity; $position++ ) {
			if ( in_array( $position, $existing, true ) ) {
				continue;
			}

			$inserted = $wpdb->query(
				$wpdb->prepare(
					'INSERT IGNORE INTO %i (reference, signup_id, unit_position, event_date_id, ticket_type_id, status, purchaser_participant_id, holder_participant_id, purchaser_link_state, holder_link_state, created_at) VALUES (%s, %d, %d, %d, NULLIF(%d, 0), %s, NULLIF(%d, 0), NULLIF(%d, 0), %s, %s, %s)',
					self::table(),
					self::generate_reference(),
					$signup_id,
					$position,
					(int) $signup->event_date_id,
					(int) ( $signup->ticket_type_id ?? 0 ),
					(string) ( $signup->status ?? 'confirmed' ),
					(int) $participant_id,
					(int) $participant_id,
					$link_state,
					$link_state,
					current_time( 'mysql' )
				)
			);

			if ( false === $inserted ) {
				return false;
			}
			$created += (int) $inserted;
		}

		// A concurrent writer may have filled a position this call skipped as
		// a duplicate; only a still-short count is a failure.
		$count = (int) $wpdb->get_var(
			$wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE signup_id = %d', self::table(), $signup_id )
		);
		if ( $count !== $quantity ) {
			return false;
		}

		return array(
			'created' => $created,
			'removed' => $removed,
		);
	}

	/**
	 * Unit statuses set on an individual ticket that signup transitions
	 * never overwrite.
	 */
	const FINAL_UNIT_STATUSES = array( 'cancelled', 'refunded' );

	/**
	 * Copy a signup's current status onto its ticket units, leaving units
	 * cancelled or refunded on their own untouched.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return void
	 */
	public static function sync_status_from_signup( int $signup_id ) {
		global $wpdb;

		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i AS t INNER JOIN %i AS s ON s.id = t.signup_id SET t.status = s.status WHERE t.signup_id = %d AND t.status NOT IN (%s, %s)',
				self::table(),
				$wpdb->prefix . 'fair_events_signups',
				$signup_id,
				self::FINAL_UNIT_STATUSES[0],
				self::FINAL_UNIT_STATUSES[1]
			)
		);
	}

	/**
	 * Count a signup's units that follow it on a move or type change: every
	 * unit except those cancelled or refunded on their own.
	 *
	 * @param int      $signup_id     Signup row ID.
	 * @param int|null $event_date_id Only units on this event date; null for every date.
	 * @return int
	 */
	public static function count_active_units( int $signup_id, ?int $event_date_id = null ) {
		global $wpdb;

		if ( null !== $event_date_id ) {
			return (int) $wpdb->get_var(
				$wpdb->prepare(
					'SELECT COUNT(*) FROM %i WHERE signup_id = %d AND event_date_id = %d AND status NOT IN (%s, %s)',
					self::table(),
					$signup_id,
					$event_date_id,
					self::FINAL_UNIT_STATUSES[0],
					self::FINAL_UNIT_STATUSES[1]
				)
			);
		}

		return (int) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i WHERE signup_id = %d AND status NOT IN (%s, %s)',
				self::table(),
				$signup_id,
				self::FINAL_UNIT_STATUSES[0],
				self::FINAL_UNIT_STATUSES[1]
			)
		);
	}

	/**
	 * Set event_date_id or ticket_type_id on a signup's units, leaving units
	 * cancelled or refunded on their own untouched.
	 *
	 * @param int      $signup_id          Signup row ID.
	 * @param string   $column             'event_date_id' or 'ticket_type_id'.
	 * @param int      $value              New value.
	 * @param int|null $from_event_date_id Only units on this event date, so a unit moved on its own stays where it is; null for every unit.
	 * @return bool
	 */
	public static function set_active_units_column( int $signup_id, string $column, int $value, ?int $from_event_date_id = null ) {
		global $wpdb;

		if ( ! in_array( $column, array( 'event_date_id', 'ticket_type_id' ), true ) ) {
			return false;
		}

		if ( null !== $from_event_date_id ) {
			return false !== $wpdb->query(
				$wpdb->prepare(
					'UPDATE %i SET %i = %d WHERE signup_id = %d AND event_date_id = %d AND status NOT IN (%s, %s)',
					self::table(),
					$column,
					$value,
					$signup_id,
					$from_event_date_id,
					self::FINAL_UNIT_STATUSES[0],
					self::FINAL_UNIT_STATUSES[1]
				)
			);
		}

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET %i = %d WHERE signup_id = %d AND status NOT IN (%s, %s)',
				self::table(),
				$column,
				$value,
				$signup_id,
				self::FINAL_UNIT_STATUSES[0],
				self::FINAL_UNIT_STATUSES[1]
			)
		);
	}

	/**
	 * Give one unit another ticket type, leaving its signup and sibling
	 * units unchanged. From then on the unit's type is its own: the
	 * signup's type stays as purchase history.
	 *
	 * @param int $ticket_id      Ticket ID.
	 * @param int $ticket_type_id New ticket type ID.
	 * @return bool
	 */
	public static function set_ticket_type( int $ticket_id, int $ticket_type_id ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET ticket_type_id = %d WHERE id = %d',
				self::table(),
				$ticket_type_id,
				$ticket_id
			)
		);
	}

	/**
	 * Give one unit to another holder, leaving its purchaser, signup and
	 * sibling units unchanged. Payment stays with the purchaser.
	 *
	 * @param int $ticket_id      Ticket ID.
	 * @param int $participant_id New holder participant ID.
	 * @return bool
	 */
	public static function set_holder( int $ticket_id, int $participant_id ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET holder_participant_id = %d, holder_link_state = %s WHERE id = %d',
				self::table(),
				$participant_id,
				LinkState::LINKED,
				$ticket_id
			)
		);
	}

	/**
	 * Move one unit to another event date, leaving its signup, purchaser,
	 * holder, type, activities, check-in and sibling units unchanged. From
	 * then on the unit's date is its own: moving the signup no longer takes
	 * it along.
	 *
	 * @param int $ticket_id     Ticket ID.
	 * @param int $event_date_id Target event date ID.
	 * @return bool
	 */
	public static function set_event_date( int $ticket_id, int $event_date_id ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET event_date_id = %d WHERE id = %d',
				self::table(),
				$event_date_id,
				$ticket_id
			)
		);
	}

	/**
	 * Cancel one unit, leaving its signup, payment and sibling units
	 * unchanged. The unit stops admitting anyone and releases its places;
	 * the status is final, so later signup transitions never revive it.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return bool True when the unit was cancelled by this call.
	 */
	public static function cancel( int $ticket_id ) {
		global $wpdb;

		return 1 === $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s WHERE id = %d AND status NOT IN (' . implode( ', ', array_fill( 0, count( self::INACTIVE_STATUSES ), '%s' ) ) . ')',
				array_merge( array( self::table(), 'cancelled', $ticket_id ), self::INACTIVE_STATUSES )
			)
		);
	}

	/**
	 * Cancel every unit of a registration being deleted while its purchase
	 * is kept, inside a transaction the caller already opened. Units
	 * cancelled or refunded on their own keep that status.
	 *
	 * @param int    $signup_id  Signup row ID.
	 * @param string $removed_at Site-local removal time.
	 * @return bool
	 */
	public static function remove_attendance_by_signup_id( int $signup_id, string $removed_at ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, attendance_removed_at = %s WHERE signup_id = %d AND status NOT IN (%s, %s)',
				self::table(),
				'cancelled',
				$removed_at,
				$signup_id,
				self::FINAL_UNIT_STATUSES[0],
				self::FINAL_UNIT_STATUSES[1]
			)
		);
	}

	/**
	 * Whether a unit was cancelled because its registration was deleted
	 * while the purchase was kept.
	 *
	 * @param object $ticket Ticket row.
	 * @return bool
	 */
	public static function is_attendance_removed( $ticket ) {
		return ! empty( $ticket->attendance_removed_at );
	}

	/**
	 * Mark one cancelled unit as deleted. The row stays, with its position,
	 * purchaser and signup, so the purchase's history and amounts are kept
	 * and reconcile_signup() never fills the position again. Companion
	 * records pointing at the unit are detached as for a removed unit.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return bool True when the unit was marked by this call.
	 */
	public static function mark_deleted( int $ticket_id ) {
		global $wpdb;

		$marked = 1 === $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET deleted_at = %s WHERE id = %d AND status = %s AND deleted_at IS NULL',
				self::table(),
				current_time( 'mysql' ),
				$ticket_id,
				'cancelled'
			)
		);

		if ( $marked ) {
			self::announce_deletion( array( $ticket_id ) );
		}

		return $marked;
	}

	/**
	 * Whether a unit was marked deleted.
	 *
	 * @param object $ticket Ticket row.
	 * @return bool
	 */
	public static function is_deleted( $ticket ) {
		return ! empty( $ticket->deleted_at );
	}

	/**
	 * Whether a participant bought any unit on an event date, whatever became
	 * of it since.
	 *
	 * @param int $event_date_id  Event date ID.
	 * @param int $participant_id Participant ID.
	 * @return bool|null Null when it could not be read.
	 */
	public static function has_purchase_by_participant( int $event_date_id, int $participant_id ) {
		global $wpdb;

		$found = $wpdb->get_var(
			$wpdb->prepare(
				'SELECT id FROM %i WHERE event_date_id = %d AND purchaser_participant_id = %d LIMIT 1',
				self::table(),
				$event_date_id,
				$participant_id
			)
		);

		return $wpdb->last_error ? null : null !== $found;
	}

	/**
	 * Count the active units a participant holds or bought on an event date.
	 *
	 * @param int $event_date_id  Event date ID.
	 * @param int $participant_id Participant ID.
	 * @return int
	 */
	public static function count_active_for_participant( int $event_date_id, int $participant_id ) {
		global $wpdb;

		return (int) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i WHERE event_date_id = %d AND ( holder_participant_id = %d OR purchaser_participant_id = %d ) AND status NOT IN (' . implode( ', ', array_fill( 0, count( self::INACTIVE_STATUSES ), '%s' ) ) . ')',
				array_merge( array( self::table(), $event_date_id, $participant_id, $participant_id ), self::INACTIVE_STATUSES )
			)
		);
	}

	/**
	 * Whether a participant holds or bought a confirmed unit on an event date.
	 *
	 * @param int $event_date_id  Event date ID.
	 * @param int $participant_id Participant ID.
	 * @return bool
	 */
	public static function has_confirmed_for_participant( int $event_date_id, int $participant_id ) {
		global $wpdb;

		return (bool) $wpdb->get_var(
			$wpdb->prepare(
				"SELECT 1 FROM %i WHERE event_date_id = %d AND ( holder_participant_id = %d OR purchaser_participant_id = %d ) AND status = 'confirmed' LIMIT 1",
				self::table(),
				$event_date_id,
				$participant_id,
				$participant_id
			)
		);
	}

	/**
	 * Read one unit and lock its row until the surrounding transaction
	 * ends, so a check made on it still holds when the unit is written.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return object|null
	 */
	public static function get_for_update( int $ticket_id ) {
		global $wpdb;

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE id = %d FOR UPDATE', self::table(), $ticket_id )
		);
	}

	/**
	 * Read a signup's units and lock their rows until the surrounding
	 * transaction ends.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return object[]|null Null when they could not be read.
	 */
	public static function lock_by_signup_id( int $signup_id ) {
		global $wpdb;

		$units = $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE signup_id = %d ORDER BY id ASC FOR UPDATE', self::table(), $signup_id )
		);

		return '' === (string) $wpdb->last_error ? (array) $units : null;
	}

	/**
	 * Count the active units each participant bought on an event date that
	 * someone else now holds.
	 *
	 * @param int   $event_date_id   Event date ID.
	 * @param int[] $participant_ids Purchaser participant IDs.
	 * @return array<int, int> Counts keyed by purchaser participant ID; purchasers holding all their units are left out.
	 */
	public static function count_assigned_away( int $event_date_id, array $participant_ids ) {
		global $wpdb;

		$participant_ids = array_values( array_filter( array_map( 'intval', $participant_ids ) ) );
		if ( ! $participant_ids ) {
			return array();
		}

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT purchaser_participant_id, COUNT(*) AS units FROM %i WHERE event_date_id = %d AND purchaser_participant_id IN (' . implode( ', ', array_fill( 0, count( $participant_ids ), '%d' ) ) . ') AND holder_participant_id IS NOT NULL AND holder_participant_id <> purchaser_participant_id AND status NOT IN (' . implode( ', ', array_fill( 0, count( self::INACTIVE_STATUSES ), '%s' ) ) . ') GROUP BY purchaser_participant_id',
				array_merge( array( self::table(), $event_date_id ), $participant_ids, self::INACTIVE_STATUSES )
			)
		);

		$counts = array();
		foreach ( $rows as $row ) {
			$counts[ (int) $row->purchaser_participant_id ] = (int) $row->units;
		}

		return $counts;
	}

	/**
	 * Whether any of a signup's units, other than those cancelled or
	 * refunded on their own, has a ticket type other than the signup's:
	 * an administrator gave it one individually.
	 *
	 * @param object $signup Signup row (id, ticket_type_id).
	 * @return bool
	 */
	public static function has_individual_types( $signup ) {
		global $wpdb;

		return (bool) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT 1 FROM %i WHERE signup_id = %d AND status NOT IN (%s, %s) AND NOT ( ticket_type_id <=> NULLIF(%d, 0) ) LIMIT 1',
				self::table(),
				(int) $signup->id,
				self::FINAL_UNIT_STATUSES[0],
				self::FINAL_UNIT_STATUSES[1],
				(int) ( $signup->ticket_type_id ?? 0 )
			)
		);
	}

	/**
	 * Copy expiry onto units whose signups were expired in bulk.
	 *
	 * @return void
	 */
	public static function sync_expired_signups() {
		global $wpdb;

		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i AS t INNER JOIN %i AS s ON s.id = t.signup_id SET t.status = s.status WHERE t.status = %s AND s.status = %s',
				self::table(),
				$wpdb->prefix . 'fair_events_signups',
				'pending_payment',
				'expired'
			)
		);
	}

	/**
	 * Link a signup's units to its purchaser. The holder follows the
	 * purchaser until the unit has been given to someone else. An empty link
	 * is filled only when it never had a participant (#2943).
	 *
	 * @param int $signup_id      Signup row ID.
	 * @param int $participant_id Purchaser participant ID.
	 * @return void
	 */
	public static function link_purchaser( int $signup_id, int $participant_id ) {
		global $wpdb;

		// Holders first: this compares them with the purchaser from before.
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET holder_participant_id = %d, holder_link_state = %s WHERE signup_id = %d AND ( holder_participant_id = purchaser_participant_id OR ( holder_participant_id IS NULL AND holder_link_state = %s ) )',
				self::table(),
				$participant_id,
				LinkState::LINKED,
				$signup_id,
				LinkState::NEVER_LINKED
			)
		);
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET purchaser_participant_id = %d, purchaser_link_state = %s WHERE signup_id = %d AND ( purchaser_participant_id IS NOT NULL OR purchaser_link_state = %s )',
				self::table(),
				$participant_id,
				LinkState::LINKED,
				$signup_id,
				LinkState::NEVER_LINKED
			)
		);
	}

	/**
	 * Give units that never had a participant the one their signup is
	 * already linked to. Never creates units. Called only by fair-audience
	 * versions that still link historical signups by email, so their units
	 * agree with the signup.
	 *
	 * @return void
	 */
	public static function sync_participants_from_signups() {
		global $wpdb;

		foreach ( array(
			'holder_participant_id'    => 'holder_link_state',
			'purchaser_participant_id' => 'purchaser_link_state',
		) as $column => $state_column ) {
			$wpdb->query(
				$wpdb->prepare(
					'UPDATE %i AS t INNER JOIN %i AS s ON s.id = t.signup_id SET t.%i = s.participant_id, t.%i = %s WHERE t.purchaser_participant_id IS NULL AND t.%i IS NULL AND t.%i = %s AND s.participant_id IS NOT NULL',
					self::table(),
					$wpdb->prefix . 'fair_events_signups',
					$column,
					$state_column,
					LinkState::LINKED,
					$column,
					$state_column,
					LinkState::NEVER_LINKED
				)
			);
		}
	}

	/**
	 * Tell companion plugins that these units are being deleted, or hidden
	 * for good by mark_deleted(), so records pointing at them (e.g. fair-form
	 * answers) can be detached. The
	 * listener runs inside the caller's transaction, where there is one.
	 *
	 * @param int[] $ticket_ids Ticket IDs about to be deleted.
	 * @return void
	 */
	private static function announce_deletion( array $ticket_ids ) {
		if ( $ticket_ids ) {
			do_action( 'fair_events_tickets_deleting', $ticket_ids );
		}
	}

	/**
	 * Delete every unit owned by a signup.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return int|false Deleted row count, or false on error.
	 */
	public static function delete_by_signup_id( int $signup_id ) {
		global $wpdb;

		$ticket_ids = array_map( 'intval', wp_list_pluck( self::get_by_signup_id( $signup_id ), 'id' ) );
		self::announce_deletion( $ticket_ids );
		EventTicketActivity::delete_by_ticket_ids( $ticket_ids );
		EventTicketTransfer::delete_by_ticket_ids( $ticket_ids );

		return $wpdb->query(
			$wpdb->prepare( 'DELETE FROM %i WHERE signup_id = %d', self::table(), $signup_id )
		);
	}

	/**
	 * Signups owning fewer units than their quantity.
	 *
	 * @param int $limit Maximum IDs to return.
	 * @return int[]
	 */
	public static function find_signups_missing_units( int $limit = 100 ) {
		global $wpdb;

		return array_map(
			'intval',
			$wpdb->get_col(
				$wpdb->prepare(
					'SELECT s.id FROM %i AS s LEFT JOIN %i AS t ON t.signup_id = s.id AND t.unit_position BETWEEN 1 AND GREATEST(s.quantity, 1) GROUP BY s.id, s.quantity HAVING COUNT(t.id) < GREATEST(s.quantity, 1) ORDER BY s.id ASC LIMIT %d',
					$wpdb->prefix . 'fair_events_signups',
					self::table(),
					$limit
				)
			)
		);
	}

	/**
	 * Signup IDs referenced by units that exceed their signup's quantity or
	 * whose signup no longer exists.
	 *
	 * @param int $limit Maximum IDs to return.
	 * @return int[]
	 */
	public static function find_signups_with_excess_units( int $limit = 100 ) {
		global $wpdb;

		return array_map(
			'intval',
			$wpdb->get_col(
				$wpdb->prepare(
					'SELECT DISTINCT t.signup_id FROM %i AS t LEFT JOIN %i AS s ON s.id = t.signup_id WHERE s.id IS NULL OR t.unit_position < 1 OR t.unit_position > GREATEST(s.quantity, 1) ORDER BY t.signup_id ASC LIMIT %d',
					self::table(),
					$wpdb->prefix . 'fair_events_signups',
					$limit
				)
			)
		);
	}
}
