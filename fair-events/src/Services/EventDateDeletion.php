<?php
/**
 * Administrator deletion of an event, a series, or one date of a series
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Helpers\EventTiming;
use FairEvents\Models\DeletedSeriesDate;
use FairEvents\Models\EventDates;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Permanently deletes event dates that nobody registered or paid for
 * (#2794). Deleting one date of a series also records it as deleted, so a
 * later schedule change never brings it back.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class EventDateDeletion {

	/**
	 * Delete an event date with everything stored for it alone. A single
	 * event or a series master goes with all its dates; a generated
	 * occurrence goes alone.
	 *
	 * The checks, the deletion and the remembered date share one
	 * transaction. It locks the event date rows a checkout locks (see
	 * TicketCapacity::with_capacity_lock()), so a purchase is either seen
	 * here or finds the date gone.
	 *
	 * @param EventDates $event_date Event date to delete.
	 * @return true|WP_Error
	 */
	public static function delete( EventDates $event_date ) {
		global $wpdb;

		$id        = (int) $event_date->id;
		$master_id = 'generated' === $event_date->occurrence_type ? (int) $event_date->master_id : 0;

		if ( false === $wpdb->query( 'START TRANSACTION' ) ) {
			return self::failed_error();
		}

		try {
			$ids = self::delete_in_transaction( $id, $master_id );
		} catch ( \RuntimeException $e ) {
			$ids = self::failed_error();
		}

		if ( is_wp_error( $ids ) ) {
			$wpdb->query( 'ROLLBACK' );
			return $ids;
		}

		if ( false === $wpdb->query( 'COMMIT' ) ) {
			$wpdb->query( 'ROLLBACK' );
			return self::failed_error();
		}

		// After the commit: listeners delete files and run transactions of
		// their own.
		EventDates::announce_deletion( $ids );

		return true;
	}

	/**
	 * Lock, check and delete.
	 *
	 * @param int $id        Event date to delete.
	 * @param int $master_id Its series master when it is one date of a series, else 0.
	 * @return int[]|WP_Error Deleted row IDs.
	 * @throws \RuntimeException When the stored records cannot be read.
	 */
	private static function delete_in_transaction( $id, $master_id ) {
		global $wpdb;

		// Locked before the first plain read, so the checks below see every
		// purchase committed before the lock.
		$locked = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE id IN ( %d, %d ) OR master_id = %d ORDER BY id ASC FOR UPDATE',
				$wpdb->prefix . 'fair_event_dates',
				$id,
				$master_id,
				$id
			),
			OBJECT_K
		);
		if ( '' !== (string) $wpdb->last_error ) {
			return self::failed_error();
		}
		if ( ! isset( $locked[ $id ] ) ) {
			return self::not_found_error();
		}

		$row = $locked[ $id ];
		$ids = $master_id ? array( $id ) : EventDates::get_deletion_ids( $id );

		$error = self::get_protection_error( $row, $ids );
		if ( $error ) {
			return $error;
		}

		if ( ! EventDates::delete_records( $ids ) ) {
			return self::failed_error();
		}

		$anchor = $row->recurrence_anchor ?? $row->start_date;
		if ( $master_id && $anchor && ! DeletedSeriesDate::add( $master_id, $anchor ) ) {
			return self::failed_error();
		}

		return $ids;
	}

	/**
	 * Why the dates must be kept, or null when nothing depends on them.
	 *
	 * Reads the records of inactive companion plugins too: deactivating one
	 * leaves its registrations and payments in the database.
	 *
	 * @param object $row Raw row of the event date being deleted.
	 * @param int[]  $ids Every row the deletion removes.
	 * @return WP_Error|null
	 * @throws \RuntimeException When the stored records cannot be read.
	 */
	private static function get_protection_error( $row, array $ids ) {
		$id_list = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );

		$counts = array(
			'registrations' => self::count( 'fair_events_signups', "event_date_id IN ( {$id_list} )", $ids )
				+ self::count( 'fair_audience_event_participants', "label IN ( 'signed_up', 'pending_payment' ) AND event_date_id IN ( {$id_list} )", $ids ),
			'tickets'       => self::count( 'fair_events_tickets', "event_date_id IN ( {$id_list} )", $ids ),
			'payments'      => self::count( 'fair_payment_transactions', "event_date_id IN ( {$id_list} )", $ids ),
			'series_passes' => 'generated' === $row->occurrence_type ? self::count_series_passes( $row ) : 0,
		);

		if ( ! array_sum( $counts ) ) {
			return null;
		}

		return new WP_Error(
			'rest_event_date_has_records',
			self::protection_message( (string) $row->occurrence_type, $counts ),
			array(
				'status'  => 409,
				'records' => $counts,
			)
		);
	}

	/**
	 * Whole-series tickets that admit to one date. They are stored on the
	 * date they were bought from, which may be any date of the series.
	 *
	 * @param object $row Raw generated occurrence row.
	 * @return int
	 */
	private static function count_series_passes( $row ) {
		global $wpdb;

		$cutoff = EventTiming::series_pass_cutoff( EventTiming::from_row( $row ) );
		$args   = array(
			$wpdb->prefix . 'fair_events_ticket_types',
			(string) $cutoff,
			$wpdb->prefix . 'fair_event_dates',
			(int) $row->master_id,
			(int) $row->master_id,
		);
		$where  = "ticket_type_id IN ( SELECT tt.id FROM %i tt WHERE tt.recurrence_scope = 'whole_series' )
			AND created_at <= %s
			AND event_date_id IN ( SELECT ed.id FROM %i ed WHERE ed.id = %d OR ed.master_id = %d )";

		return self::count( 'fair_events_signups', "status IN ( 'confirmed', 'pending_payment' ) AND {$where}", $args )
			+ self::count( 'fair_audience_event_participants', "label IN ( 'signed_up', 'pending_payment' ) AND {$where}", $args );
	}

	/**
	 * Count matching rows of a table that may not exist.
	 *
	 * @param string $table Table name without prefix.
	 * @param string $where Fixed WHERE template.
	 * @param array  $args  Values for its placeholders.
	 * @return int
	 * @throws \RuntimeException When the table cannot be read.
	 */
	private static function count( $table, $where, array $args ) {
		global $wpdb;

		$table  = $wpdb->prefix . $table;
		$exists = $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) );
		if ( null === $exists && '' === (string) $wpdb->last_error ) {
			return 0;
		}

		$count = $wpdb->get_var(
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- $where is a fixed template of this class; values are bound.
			$wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE {$where}", array_merge( array( $table ), $args ) )
		);
		if ( null === $count ) {
			throw new \RuntimeException( 'Could not check the records of the event date.' );
		}

		return (int) $count;
	}

	/**
	 * Say what protects the dates and what to do instead.
	 *
	 * @param string $occurrence_type 'single', 'master' or 'generated'.
	 * @param array  $counts          Records found, by kind.
	 * @return string
	 */
	private static function protection_message( $occurrence_type, array $counts ) {
		if ( 'generated' === $occurrence_type ) {
			if ( $counts['payments'] ) {
				return __( 'This date cannot be deleted because payments are recorded for it. To keep its payment history, cancel the date instead.', 'fair-events' );
			}
			if ( $counts['registrations'] || $counts['tickets'] ) {
				return __( 'This date cannot be deleted because it has registrations or tickets. Delete them first, or cancel the date instead.', 'fair-events' );
			}
			return __( 'This date cannot be deleted because tickets sold for the whole series include it. Cancel the date instead.', 'fair-events' );
		}

		if ( 'master' === $occurrence_type ) {
			return $counts['payments']
				? __( 'This series cannot be deleted because payments are recorded for its dates. To keep its payment history, move the series to draft instead.', 'fair-events' )
				: __( 'This series cannot be deleted because its dates have registrations or tickets. Delete them first, or move the series to draft instead.', 'fair-events' );
		}

		return $counts['payments']
			? __( 'This event cannot be deleted because payments are recorded for it. To keep its payment history, move the event to draft instead.', 'fair-events' )
			: __( 'This event cannot be deleted because it has registrations or tickets. Delete them first, or move the event to draft instead.', 'fair-events' );
	}

	/**
	 * The event date is already gone.
	 *
	 * @return WP_Error
	 */
	public static function not_found_error() {
		return new WP_Error(
			'rest_event_date_not_found',
			__( 'Event date not found.', 'fair-events' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * A read or write failed and everything was rolled back.
	 *
	 * @return WP_Error
	 */
	private static function failed_error() {
		return new WP_Error(
			'rest_event_date_delete_failed',
			__( 'The event could not be deleted, and nothing was changed. Try again.', 'fair-events' ),
			array( 'status' => 500 )
		);
	}
}
