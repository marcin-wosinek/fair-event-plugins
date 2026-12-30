<?php
/**
 * Event Signup Model
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

use FairEventsShared\Participants\LinkCleanup;
use FairEventsShared\Participants\LinkedRecords;
use FairEventsShared\Participants\LinkState;

defined( 'WPINC' ) || die;

/**
 * Model for the fair_events_signups table.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class EventSignup {

	/**
	 * How long a paid reservation holds its places while payment is in flight.
	 */
	const PAYMENT_HOLD_SECONDS = 900;

	/**
	 * Save a signup row together with one ticket unit per admission and
	 * return its ID. The signup and its units are written atomically.
	 *
	 * @param array $data Keys: event_date_id, ticket_type_id, name, surname (optional), email, quantity, mailing_opt_in, amount, status, participant_id.
	 * @return int|false Inserted ID or false on failure.
	 */
	public static function save( array $data ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );

		$signup_id = self::save_in_transaction( $data );

		if ( $signup_id ) {
			$wpdb->query( 'COMMIT' );
		} else {
			$wpdb->query( 'ROLLBACK' );
		}

		return $signup_id;
	}

	/**
	 * Save a signup row and its ticket units inside a transaction the caller
	 * already opened (e.g. TicketCapacity::reserve()), without starting a
	 * nested one — MySQL would silently commit the outer transaction. The
	 * caller rolls back when this returns false.
	 *
	 * A pending_payment signup is saved with its payment hold already
	 * running, so its places are reserved from the moment it exists.
	 *
	 * @param array $data See save().
	 * @return int|false Inserted ID or false on failure.
	 */
	public static function save_in_transaction( array $data ) {
		global $wpdb;

		$status         = $data['status'] ?? 'confirmed';
		$participant_id = ! empty( $data['participant_id'] ) ? (int) $data['participant_id'] : null;

		$inserted = $wpdb->insert(
			$wpdb->prefix . 'fair_events_signups',
			array(
				'event_date_id'          => (int) ( $data['event_date_id'] ?? 0 ),
				'ticket_type_id'         => isset( $data['ticket_type_id'] ) && $data['ticket_type_id'] ? (int) $data['ticket_type_id'] : null,
				'name'                   => $data['name'] ?? '',
				'surname'                => (string) ( $data['surname'] ?? '' ),
				'email'                  => $data['email'] ?? '',
				'quantity'               => max( 1, (int) ( $data['quantity'] ?? 1 ) ),
				'mailing_opt_in'         => (int) ( $data['mailing_opt_in'] ?? 0 ),
				'amount'                 => (float) ( $data['amount'] ?? 0.00 ),
				'status'                 => $status,
				'participant_id'         => $participant_id,
				'participant_link_state' => LinkState::for_new( $participant_id ),
				'payment_expires_at'     => 'pending_payment' === $status ? self::new_hold_expiry() : null,
				'created_at'             => current_time( 'mysql' ),
			),
			array( '%d', '%d', '%s', '%s', '%s', '%d', '%d', '%f', '%s', '%d', '%s', '%s', '%s' )
		);

		if ( ! $inserted ) {
			return false;
		}

		$signup_id = (int) $wpdb->insert_id;
		$signup    = self::get_by_id( $signup_id );

		if ( ! $signup || false === EventTicket::reconcile_signup( $signup ) ) {
			return false;
		}

		return $signup_id;
	}

	/**
	 * Expiry (UTC) of a payment hold starting now.
	 *
	 * @return string
	 */
	private static function new_hold_expiry() {
		return gmdate( 'Y-m-d H:i:s', time() + self::PAYMENT_HOLD_SECONDS );
	}

	/**
	 * Change the name stored with a registration (#2215). Only the
	 * registration changes: a linked Fair Audience profile keeps its own
	 * name.
	 *
	 * @param int         $signup_id Signup row ID.
	 * @param string      $name      New name; never empty.
	 * @param string|null $surname   New surname; null keeps the current one, '' clears it.
	 * @return bool True when the row exists and was written.
	 */
	public static function update_name( int $signup_id, string $name, ?string $surname = null ) {
		global $wpdb;

		$data   = array( 'name' => $name );
		$format = array( '%s' );
		if ( null !== $surname ) {
			$data['surname'] = $surname;
			$format[]        = '%s';
		}

		return false !== $wpdb->update(
			$wpdb->prefix . 'fair_events_signups',
			$data,
			array( 'id' => $signup_id ),
			$format,
			array( '%d' )
		);
	}

	/**
	 * Get a signup row by ID.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return object|null
	 */
	public static function get_by_id( int $signup_id ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', $table, $signup_id )
		);
	}

	/**
	 * Read a signup and lock its row until the surrounding transaction ends.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return object|null
	 */
	public static function get_for_update( int $signup_id ) {
		global $wpdb;

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE id = %d FOR UPDATE', $wpdb->prefix . 'fair_events_signups', $signup_id )
		);
	}

	/**
	 * Physically delete a single signup row by its exact ID, with its
	 * tickets. Administrators delete registrations through
	 * RegistrationRemoval, which keeps purchases with financial history.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return bool True when the row was deleted.
	 */
	public static function delete( int $signup_id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );

		if ( ! self::delete_in_transaction( $signup_id ) ) {
			$wpdb->query( 'ROLLBACK' );
			return false;
		}

		$wpdb->query( 'COMMIT' );

		return true;
	}

	/**
	 * Delete a signup row with its tickets and capacity overrides, inside a
	 * transaction the caller already opened and rolls back on failure.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return bool True when the row was deleted.
	 */
	public static function delete_in_transaction( int $signup_id ) {
		global $wpdb;

		$deleted = 1 === $wpdb->delete(
			$wpdb->prefix . 'fair_events_signups',
			array( 'id' => $signup_id ),
			array( '%d' )
		);

		return $deleted
			&& false !== EventTicket::delete_by_signup_id( $signup_id )
			&& false !== EventCapacityOverride::delete_by_signup_id( $signup_id );
	}

	/**
	 * End a signup's attendance and keep it as purchase history, inside a
	 * transaction the caller already opened. `cancelled` is final: no
	 * payment, retry or sync turns it back into a registration. It lets go
	 * of the Fair Audience relationship it mirrored, so a later signup
	 * through that relationship is a purchase of its own.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return bool
	 */
	public static function remove_attendance_in_transaction( int $signup_id ) {
		global $wpdb;

		$removed_at = current_time( 'mysql' );
		$updated    = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, payment_expires_at = NULL, legacy_event_participant_id = NULL, attendance_removed_at = %s WHERE id = %d AND attendance_removed_at IS NULL',
				$wpdb->prefix . 'fair_events_signups',
				'cancelled',
				$removed_at,
				$signup_id
			)
		);

		return 1 === $updated && EventTicket::remove_attendance_by_signup_id( $signup_id, $removed_at );
	}

	/**
	 * Whether a signup is kept only as purchase history, its registration
	 * having been deleted.
	 *
	 * @param object|null $signup Signup row.
	 * @return bool
	 */
	public static function is_attendance_removed( $signup ) {
		return $signup && ! empty( $signup->attendance_removed_at );
	}

	/**
	 * Link a signup row to a fair-audience Participant.
	 *
	 * Fills an empty link only when the signup is known to never have had
	 * one: a cleared link, or one empty for an unknown reason, stays empty
	 * (#2943).
	 *
	 * @param int $signup_id      Signup row ID.
	 * @param int $participant_id Participant ID.
	 * @return bool Whether the signup names the participant now.
	 */
	public static function update_participant( int $signup_id, int $participant_id ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET participant_id = %d, participant_link_state = %s WHERE id = %d AND ( participant_id IS NOT NULL OR participant_link_state = %s )',
				$table,
				$participant_id,
				LinkState::LINKED,
				$signup_id,
				LinkState::NEVER_LINKED
			)
		);

		$signup = self::get_by_id( $signup_id );
		if ( ! $signup || (int) $signup->participant_id !== $participant_id ) {
			return false;
		}

		EventTicket::link_purchaser( $signup_id, $participant_id );

		return true;
	}

	/**
	 * Whether a signup's participant may be decided by automatic matching:
	 * it already names one, or is known to never have had one.
	 *
	 * @param object $signup Signup row.
	 * @return bool
	 */
	public static function accepts_participant( $signup ) {
		return ! empty( $signup->participant_id ) || LinkState::can_fill( null, $signup->participant_link_state ?? null );
	}

	/**
	 * The link state records derived from several signups start with while
	 * they name no participant: never linked only when every signup accepts
	 * one.
	 *
	 * @param object[] $signups Signup rows.
	 * @return string LinkState value.
	 */
	public static function derived_link_state( array $signups ) {
		foreach ( $signups as $signup ) {
			if ( ! self::accepts_participant( $signup ) ) {
				return LinkState::for_empty( $signup->participant_link_state ?? null );
			}
		}
		return LinkState::NEVER_LINKED;
	}

	/**
	 * Whether a participant already holds a confirmed signup on an event date.
	 *
	 * Recurring series save "all series" tickets on the master event date, so
	 * one person can legitimately have multiple signups on the same
	 * event_date. Used to guard capacity-release cleanups (e.g. fair-audience's
	 * pending_payment expiry cron) against dropping a still-valid
	 * relationship when a later signup on the same date already confirmed.
	 *
	 * @param int $event_date_id  Event date ID.
	 * @param int $participant_id Participant ID.
	 * @return bool
	 */
	public static function has_confirmed_signup( int $event_date_id, int $participant_id ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		$count = $wpdb->get_var(
			$wpdb->prepare(
				"SELECT COUNT(*) FROM %i WHERE event_date_id = %d AND participant_id = %d AND status = 'confirmed'",
				$table,
				$event_date_id,
				$participant_id
			)
		);

		return $count > 0;
	}

	/**
	 * Whether a participant holds an active signup on an event date other
	 * than the one given: confirmed, or awaiting payment within a running
	 * hold.
	 *
	 * @param int $event_date_id     Event date ID.
	 * @param int $participant_id    Participant ID.
	 * @param int $exclude_signup_id Signup row ID to leave out.
	 * @return bool
	 */
	public static function has_other_active_signup( int $event_date_id, int $participant_id, int $exclude_signup_id ) {
		global $wpdb;

		$count = $wpdb->get_var(
			$wpdb->prepare(
				"SELECT COUNT(*) FROM %i WHERE event_date_id = %d AND participant_id = %d AND id <> %d
				AND ( status = 'confirmed' OR ( status = 'pending_payment' AND payment_expires_at > %s ) )",
				$wpdb->prefix . 'fair_events_signups',
				$event_date_id,
				$participant_id,
				$exclude_signup_id,
				gmdate( 'Y-m-d H:i:s' )
			)
		);

		return $count > 0;
	}

	/**
	 * Move a signup and its ticket units to another event date, inside a
	 * transaction the caller already opened. Units cancelled or refunded on
	 * their own stay where they are.
	 *
	 * @param int $signup_id     Signup row ID.
	 * @param int $event_date_id Target event date ID.
	 * @return bool
	 */
	public static function move_in_transaction( int $signup_id, int $event_date_id ) {
		return self::set_placement( $signup_id, 'event_date_id', $event_date_id );
	}

	/**
	 * Give a signup and its ticket units another ticket type, inside a
	 * transaction the caller already opened. Units cancelled or refunded on
	 * their own keep their type.
	 *
	 * @param int $signup_id      Signup row ID.
	 * @param int $ticket_type_id Target ticket type ID.
	 * @return bool
	 */
	public static function change_ticket_type_in_transaction( int $signup_id, int $ticket_type_id ) {
		return self::set_placement( $signup_id, 'ticket_type_id', $ticket_type_id );
	}

	/**
	 * Set event_date_id or ticket_type_id on a signup and its active units.
	 * A move takes along only the units still on the signup's date: a unit
	 * an administrator moved on its own stays where it was put.
	 *
	 * @param int    $signup_id Signup row ID.
	 * @param string $column    'event_date_id' or 'ticket_type_id'.
	 * @param int    $value     New value.
	 * @return bool
	 */
	private static function set_placement( int $signup_id, string $column, int $value ) {
		global $wpdb;

		$from_event_date_id = null;
		if ( 'event_date_id' === $column ) {
			$signup = self::get_by_id( $signup_id );
			if ( ! $signup ) {
				return false;
			}
			$from_event_date_id = (int) $signup->event_date_id;
		}

		$updated = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET %i = %d WHERE id = %d',
				$wpdb->prefix . 'fair_events_signups',
				$column,
				$value,
				$signup_id
			)
		);

		return false !== $updated && EventTicket::set_active_units_column( $signup_id, $column, $value, $from_event_date_id );
	}

	/**
	 * Update signup status.
	 *
	 * @param int    $signup_id Signup row ID.
	 * @param string $status    New status.
	 * @return bool
	 */
	public static function update_status( int $signup_id, string $status ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		$updated = (bool) $wpdb->update(
			$table,
			array( 'status' => $status ),
			array( 'id' => $signup_id ),
			array( '%s' ),
			array( '%d' )
		);

		if ( $updated ) {
			EventTicket::sync_status_from_signup( $signup_id );
		}

		return $updated;
	}

	/**
	 * Confirm a signup while it is awaiting payment, locally expired, or
	 * released by "Cancel and start over" — a payment that completes after
	 * the visitor abandoned it is still honored.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return bool True when the row transitioned.
	 */
	public static function confirm_paid( int $signup_id ) {
		return self::transition_status( $signup_id, 'confirmed', array( 'pending_payment', 'expired', 'failed' ) );
	}

	/**
	 * Fail a signup only while it is still awaiting payment.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return bool True when the row transitioned.
	 */
	public static function fail_pending( int $signup_id ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		$failed = 1 === (int) $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s WHERE id = %d AND status = %s',
				$table,
				'failed',
				$signup_id,
				'pending_payment'
			)
		);

		if ( $failed ) {
			EventTicket::sync_status_from_signup( $signup_id );
		}

		return $failed;
	}

	/**
	 * Start a fresh payment hold on a signup whose previous hold was released
	 * (a failed payment being retried). Callers recheck capacity first — see
	 * TicketCapacity::reserve().
	 *
	 * @param int $signup_id Signup row ID.
	 * @return bool True when the row now holds its places again.
	 */
	public static function renew_hold( int $signup_id ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		$renewed = 1 === (int) $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, payment_expires_at = %s WHERE id = %d AND status IN (%s, %s, %s)',
				$table,
				'pending_payment',
				self::new_hold_expiry(),
				$signup_id,
				'pending_payment',
				'failed',
				'expired'
			)
		);

		if ( $renewed ) {
			EventTicket::sync_status_from_signup( $signup_id );
		}

		return $renewed;
	}

	/**
	 * Atomically transition a signup from one of the allowed statuses.
	 *
	 * @param int      $signup_id     Signup row ID.
	 * @param string   $target_status New status.
	 * @param string[] $from_statuses Allowed current statuses.
	 * @return bool True when the row transitioned.
	 */
	private static function transition_status( int $signup_id, string $target_status, array $from_statuses ) {
		global $wpdb;

		$table   = $wpdb->prefix . 'fair_events_signups';
		$updated = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, payment_expires_at = NULL WHERE id = %d AND status IN (' . implode( ', ', array_fill( 0, count( $from_statuses ), '%s' ) ) . ')',
				array_merge( array( $table, $target_status, $signup_id ), $from_statuses )
			)
		);

		$transitioned = 1 === (int) $updated;
		if ( $transitioned ) {
			EventTicket::sync_status_from_signup( $signup_id );
		}

		return $transitioned;
	}

	/**
	 * Store transaction ID and payment expiry on a signup row.
	 *
	 * @param int         $signup_id      Signup row ID.
	 * @param int         $transaction_id Transaction ID.
	 * @param string|null $status         Optional status to set atomically with the new transaction.
	 * @return bool
	 */
	public static function update_transaction( int $signup_id, int $transaction_id, ?string $status = null ) {
		global $wpdb;

		$table   = $wpdb->prefix . 'fair_events_signups';
		$data    = array(
			'transaction_id'     => $transaction_id,
			'payment_expires_at' => self::new_hold_expiry(),
		);
		$formats = array( '%d', '%s' );

		if ( null !== $status ) {
			$data['status'] = $status;
			$formats[]      = '%s';
		}

		$updated = (bool) $wpdb->update(
			$table,
			$data,
			array(
				'id'                    => $signup_id,
				'attendance_removed_at' => null,
			),
			$formats,
			array( '%d', '%s' )
		);

		// A registration deleted while its payment was being started stays
		// deleted: its history names the attempt, nothing is reopened.
		if ( ! $updated && self::is_attendance_removed( self::get_by_id( $signup_id ) ) ) {
			return (bool) $wpdb->update(
				$table,
				array( 'transaction_id' => $transaction_id ),
				array( 'id' => $signup_id ),
				array( '%d' ),
				array( '%d' )
			);
		}

		if ( $updated && null !== $status ) {
			EventTicket::sync_status_from_signup( $signup_id );
		}

		return $updated;
	}

	/**
	 * Get a signup row by transaction ID.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object|null
	 */
	public static function get_by_transaction_id( int $transaction_id ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE transaction_id = %d', $table, $transaction_id )
		);
	}

	/**
	 * Get every signup row sharing a transaction ID. A 'multiple_instances'
	 * ticket-type purchase creates one row per chosen occurrence under a
	 * single transaction; every other purchase resolves to exactly one row.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object[]
	 */
	public static function get_all_by_transaction_id( int $transaction_id ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		return $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE transaction_id = %d ORDER BY id ASC', $table, $transaction_id )
		);
	}

	/**
	 * Resolve the signup row ID(s) tied to a fair-payments-connector
	 * transaction, from its metadata. Returns an empty array when the
	 * transaction isn't a get-tickets purchase.
	 *
	 * Promoted from PaymentHooks so the retry/cancel REST routes can resolve
	 * the same multi-row set the payment webhook confirms/fails together.
	 *
	 * @param object $transaction Transaction object.
	 * @return int[] Signup IDs (empty when none apply).
	 */
	public static function resolve_signup_ids_from_transaction( $transaction ) {
		if ( ! isset( $transaction->metadata ) ) {
			return array();
		}

		$metadata = is_string( $transaction->metadata )
			? json_decode( $transaction->metadata, true )
			: (array) $transaction->metadata;

		if ( ( $metadata['source'] ?? '' ) !== 'fair-events-get-tickets' ) {
			return array();
		}

		// 'multiple_instances' purchases store one signup row ID per chosen occurrence.
		if ( ! empty( $metadata['signup_ids'] ) && is_array( $metadata['signup_ids'] ) ) {
			$signup_ids = array_map( 'intval', $metadata['signup_ids'] );
			return array_values(
				array_filter(
					$signup_ids,
					static function ( $signup_id ) use ( $transaction ) {
						$signup = self::get_by_id( $signup_id );
						return $signup && (int) $signup->transaction_id === (int) $transaction->id;
					}
				)
			);
		}

		if ( ! empty( $metadata['signup_id'] ) ) {
			$signup = self::get_by_id( (int) $metadata['signup_id'] );
			return $signup && (int) $signup->transaction_id === (int) $transaction->id
				? array( (int) $signup->id )
				: array();
		}

		// Fall back to lookup by transaction_id.
		$signup = self::get_by_transaction_id( (int) $transaction->id );
		return $signup ? array( (int) $signup->id ) : array();
	}

	/**
	 * Cancel a pending-payment signup row: mark it failed and clear its hold,
	 * so a direct-navigation lookup (SignupPaymentSession) can't resurrect the
	 * same checkout after the visitor explicitly starts over.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return bool
	 */
	public static function cancel_pending( int $signup_id ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		$cancelled = (bool) $wpdb->update(
			$table,
			array(
				'status'             => 'failed',
				'payment_expires_at' => null,
			),
			array(
				'id'     => $signup_id,
				'status' => 'pending_payment',
			),
			array( '%s', '%s' ),
			array( '%d', '%s' )
		);

		if ( $cancelled ) {
			EventTicket::sync_status_from_signup( $signup_id );
		}

		return $cancelled;
	}

	/**
	 * Release every signup row of one transaction for "Cancel and start
	 * over": a row still awaiting payment is marked failed, and each row's
	 * hold is cleared so the payment cannot be resumed or retried.
	 *
	 * The rows are locked and released in one database transaction, so
	 * either all of them are released or none is. A paid notification that
	 * confirmed a row first wins; one that arrives later waits for the lock
	 * and then confirms the released rows (confirm_paid() accepts 'failed').
	 *
	 * @param int   $transaction_id Transaction the rows must belong to.
	 * @param int[] $signup_ids     Signup row IDs paid for by the transaction.
	 * @return string 'released', 'confirmed' when a row is already confirmed,
	 *                or 'unsafe' when nothing was changed.
	 */
	public static function release_for_restart( int $transaction_id, array $signup_ids ) {
		global $wpdb;

		$table      = $wpdb->prefix . 'fair_events_signups';
		$signup_ids = array_values( array_unique( array_map( 'intval', $signup_ids ) ) );
		if ( empty( $signup_ids ) ) {
			return 'unsafe';
		}

		$wpdb->query( 'START TRANSACTION' );

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT id, status, transaction_id FROM %i WHERE id IN (' . implode( ', ', array_fill( 0, count( $signup_ids ), '%d' ) ) . ') FOR UPDATE',
				array_merge( array( $table ), $signup_ids )
			)
		);

		$outcome = count( (array) $rows ) === count( $signup_ids ) ? 'released' : 'unsafe';
		foreach ( (array) $rows as $row ) {
			if ( (int) $row->transaction_id !== $transaction_id ) {
				$outcome = 'unsafe';
				break;
			}
			if ( 'confirmed' === $row->status ) {
				$outcome = 'confirmed';
				break;
			}
			if ( ! in_array( $row->status, array( 'pending_payment', 'failed', 'expired' ), true ) ) {
				$outcome = 'unsafe';
				break;
			}
		}

		if ( 'released' === $outcome ) {
			foreach ( $signup_ids as $signup_id ) {
				$released = $wpdb->query(
					$wpdb->prepare(
						"UPDATE %i SET status = IF( status = 'pending_payment', 'failed', status ), payment_expires_at = NULL WHERE id = %d",
						$table,
						$signup_id
					)
				);
				if ( false === $released ) {
					$outcome = 'unsafe';
					break;
				}
				EventTicket::sync_status_from_signup( $signup_id );
			}
		}

		if ( 'released' === $outcome ) {
			$wpdb->query( 'COMMIT' );
		} else {
			$wpdb->query( 'ROLLBACK' );
		}

		return $outcome;
	}

	/**
	 * Get all signups for an event date.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array
	 */
	public static function get_all_by_event_date_id( int $event_date_id ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		return $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE event_date_id = %d ORDER BY created_at DESC',
				$table,
				$event_date_id
			)
		);
	}

	/**
	 * Get the signups the List of an event date is built from: every signup
	 * made for the date, and every signup made for another date that has a
	 * confirmed ticket on it — one an administrator moved here on its own.
	 *
	 * Registrations an administrator deleted are left out.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array
	 */
	public static function get_all_listed_on_event_date_id( int $event_date_id ) {
		global $wpdb;

		return $wpdb->get_results(
			$wpdb->prepare(
				"SELECT s.* FROM %i AS s
				WHERE s.attendance_removed_at IS NULL
					AND ( s.event_date_id = %d
						OR s.id IN (
							SELECT t.signup_id FROM %i AS t
							WHERE t.event_date_id = %d AND t.status = 'confirmed' AND t.deleted_at IS NULL
						)
					)
				ORDER BY s.created_at DESC",
				$wpdb->prefix . 'fair_events_signups',
				$event_date_id,
				EventTicket::table(),
				$event_date_id
			)
		);
	}

	/**
	 * Get the purchases kept after their registration was deleted: those
	 * made for the date, and those with a ticket that was on it.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array
	 */
	public static function get_removed_by_event_date_id( int $event_date_id ) {
		global $wpdb;

		return $wpdb->get_results(
			$wpdb->prepare(
				'SELECT s.* FROM %i AS s
				WHERE s.attendance_removed_at IS NOT NULL
					AND ( s.event_date_id = %d
						OR s.id IN (
							SELECT t.signup_id FROM %i AS t
							WHERE t.event_date_id = %d AND t.attendance_removed_at IS NOT NULL
						)
					)
				ORDER BY s.attendance_removed_at DESC, s.id DESC',
				$wpdb->prefix . 'fair_events_signups',
				$event_date_id,
				EventTicket::table(),
				$event_date_id
			)
		);
	}

	/**
	 * Expire stale pending-payment rows without deleting reconciliation data.
	 *
	 * @return int Number of rows transitioned.
	 */
	public static function expire_pending() {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_events_signups';

		$expired = (int) $wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET status = 'expired', payment_expires_at = NULL WHERE status = 'pending_payment' AND payment_expires_at IS NOT NULL AND payment_expires_at <= %s",
				$table,
				gmdate( 'Y-m-d H:i:s' )
			)
		);

		if ( $expired > 0 ) {
			EventTicket::sync_expired_signups();
		}

		return $expired;
	}

	/**
	 * Mark a confirmed signup for administrator capacity reconciliation.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return bool
	 */
	public static function mark_over_capacity( int $signup_id ) {
		global $wpdb;

		return false !== $wpdb->update(
			$wpdb->prefix . 'fair_events_signups',
			array( 'over_capacity' => 1 ),
			array( 'id' => $signup_id ),
			array( '%d' ),
			array( '%d' )
		);
	}

	/**
	 * Remove an anonymized participant from signups, tickets and transfers.
	 * Kept for Fair Audience versions that call it directly; newer ones use
	 * the cleanup handler (Services\ParticipantCleanup).
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool Whether nothing names the participant any more.
	 */
	public static function anonymize_by_participant_id( int $participant_id ) {
		$result = LinkCleanup::clear( LinkedRecords::EVENTS, $participant_id, LinkCleanup::ANONYMIZE, PHP_INT_MAX );

		return LinkCleanup::COMPLETE === $result['status'];
	}
}
