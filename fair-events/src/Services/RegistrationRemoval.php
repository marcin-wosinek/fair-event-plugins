<?php
/**
 * Deletion of a registration by an administrator
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\EventSignup;
use FairEvents\Models\EventTicket;
use FairEvents\Models\SignupPaymentLink;
use FairEvents\Models\TicketRefund;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Deletes one registration by the contract in REGISTRATION_DELETION.md.
 *
 * A registration without financial history is deleted physically, with its
 * tickets. One with financial history loses only its attendance: the
 * purchase, its tickets and its payment links stay, never admit anyone
 * again, and can still be refunded explicitly. No provider is contacted.
 *
 * Which event dates and participants the registration counted for is stored
 * in the same database transaction. Fair Audience takes each stored removal
 * once it brought its participation in step, so one made while it was
 * inactive, or interrupted, is still followed later.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class RegistrationRemoval {

	/**
	 * Fires after a registration was deleted.
	 */
	const REMOVED_HOOK = 'fair_events_registration_removed';

	const OUTCOME_DELETED            = 'deleted';
	const OUTCOME_ATTENDANCE_REMOVED = 'attendance_removed';

	/**
	 * What still backs a participant's presence on an event date.
	 */
	const REGISTRATION_CONFIRMED = 'confirmed';
	const REGISTRATION_PENDING   = 'pending';
	const REGISTRATION_NONE      = 'none';

	/**
	 * Get the table of removals Fair Audience has not followed yet.
	 *
	 * @return string
	 */
	public static function table() {
		global $wpdb;

		return $wpdb->prefix . 'fair_events_registration_removals';
	}

	/**
	 * Delete a registration. Repeating it on one whose purchase was kept
	 * changes nothing and succeeds.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return string|WP_Error One of the OUTCOME_* values.
	 */
	public static function remove( int $signup_id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		$outcome = self::remove_locked( $signup_id );
		if ( is_wp_error( $outcome ) ) {
			$wpdb->query( 'ROLLBACK' );
			return $outcome;
		}
		if ( false === $wpdb->query( 'COMMIT' ) ) {
			$wpdb->query( 'ROLLBACK' );
			return self::failed();
		}

		/**
		 * Fires after a registration was deleted and that committed. The
		 * pairs it counted for are in RegistrationRemoval::get_pending().
		 * May fire again for the same registration.
		 *
		 * @param int    $signup_id Signup row ID; the row is gone when the outcome is `deleted`.
		 * @param string $outcome   `deleted` or `attendance_removed`.
		 */
		do_action( self::REMOVED_HOOK, $signup_id, $outcome );

		return $outcome;
	}

	/**
	 * Body of remove(), inside its database transaction.
	 *
	 * The signup and then its tickets are locked before the refunds are
	 * read. A refund request locks its ticket too, so either it is seen
	 * here or it finds the ticket removed.
	 *
	 * @param int $signup_id Signup row ID.
	 * @return string|WP_Error
	 */
	private static function remove_locked( int $signup_id ) {
		$signup = EventSignup::get_for_update( $signup_id );
		if ( ! $signup ) {
			return new WP_Error(
				'rest_signup_not_found',
				__( 'Signup not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}
		if ( EventSignup::is_attendance_removed( $signup ) ) {
			return self::OUTCOME_ATTENDANCE_REMOVED;
		}

		$tickets = EventTicket::lock_by_signup_id( $signup_id );
		if ( null === $tickets ) {
			return self::failed();
		}

		// A refund in progress still needs its ticket to apply its outcome.
		if ( TicketRefunds::purchase_has_refund_in_progress( $signup_id ) ) {
			return new WP_Error(
				'refund_in_progress',
				__( 'A ticket of this registration has a refund in progress. Wait for its outcome before deleting the registration.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		if ( ! self::record_participations( $signup, $tickets ) ) {
			return self::failed();
		}

		if ( self::has_financial_history( $signup ) ) {
			return EventSignup::remove_attendance_in_transaction( $signup_id ) ? self::OUTCOME_ATTENDANCE_REMOVED : self::failed();
		}

		return EventSignup::delete_in_transaction( $signup_id ) ? self::OUTCOME_DELETED : self::failed();
	}

	/**
	 * Whether deleting a signup's rows would lose financial history: it has
	 * an amount, a payment attempt of any status, or a refund.
	 *
	 * @param object $signup Signup row.
	 * @return bool
	 */
	public static function has_financial_history( $signup ) {
		$signup_id = (int) $signup->id;

		return ! empty( $signup->transaction_id )
			|| (float) ( $signup->amount ?? 0 ) > 0
			|| ! empty( SignupPaymentLink::get_by_signup_id( $signup_id ) )
			|| ! empty( TicketRefund::get_by_signup_ids( array( $signup_id ) )[ $signup_id ] );
	}

	/**
	 * Store the event dates and participants a registration counted for:
	 * its own, and those of tickets moved or assigned on their own.
	 *
	 * @param object   $signup  Signup row.
	 * @param object[] $tickets Its ticket rows.
	 * @return bool
	 */
	private static function record_participations( $signup, array $tickets ) {
		global $wpdb;

		$pairs = array( array( (int) $signup->event_date_id, (int) ( $signup->participant_id ?? 0 ) ) );
		foreach ( $tickets as $ticket ) {
			$pairs[] = array( (int) $ticket->event_date_id, (int) $ticket->purchaser_participant_id );
			$pairs[] = array( (int) $ticket->event_date_id, (int) $ticket->holder_participant_id );
		}

		foreach ( array_unique( $pairs, SORT_REGULAR ) as list( $event_date_id, $participant_id ) ) {
			if ( ! $event_date_id || ! $participant_id ) {
				continue;
			}
			$stored = $wpdb->query(
				$wpdb->prepare(
					'INSERT IGNORE INTO %i (signup_id, event_date_id, participant_id, created_at) VALUES (%d, %d, %d, %s)',
					self::table(),
					(int) $signup->id,
					$event_date_id,
					$participant_id,
					current_time( 'mysql', true )
				)
			);
			if ( false === $stored ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Removals Fair Audience has not followed yet, oldest first.
	 *
	 * @param int $after_id  Only removals with a higher ID, to read in batches.
	 * @param int $limit     Maximum rows.
	 * @param int $signup_id Only this registration's; 0 for every one.
	 * @return object[] Rows with id, signup_id, event_date_id and participant_id.
	 */
	public static function get_pending( int $after_id = 0, int $limit = 100, int $signup_id = 0 ) {
		global $wpdb;

		if ( $signup_id ) {
			return (array) $wpdb->get_results(
				$wpdb->prepare( 'SELECT * FROM %i WHERE signup_id = %d AND id > %d ORDER BY id ASC LIMIT %d', self::table(), $signup_id, $after_id, $limit )
			);
		}

		return (array) $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE id > %d ORDER BY id ASC LIMIT %d', self::table(), $after_id, $limit )
		);
	}

	/**
	 * Forget a removal Fair Audience followed.
	 *
	 * @param int $id Removal row ID.
	 * @return void
	 */
	public static function complete( int $id ) {
		global $wpdb;

		$wpdb->delete( self::table(), array( 'id' => $id ), array( '%d' ) );
	}

	/**
	 * What still backs a participant's presence on an event date: another
	 * registration of theirs, or a ticket there that they hold or bought.
	 *
	 * @param int $event_date_id  Event date ID.
	 * @param int $participant_id Participant ID.
	 * @return string One of the REGISTRATION_* values; `pending` when only a running payment hold does.
	 */
	public static function registration_state( int $event_date_id, int $participant_id ) {
		if ( EventSignup::has_confirmed_signup( $event_date_id, $participant_id )
			|| EventTicket::has_confirmed_for_participant( $event_date_id, $participant_id )
		) {
			return self::REGISTRATION_CONFIRMED;
		}

		return EventSignup::has_other_active_signup( $event_date_id, $participant_id, 0 )
			? self::REGISTRATION_PENDING
			: self::REGISTRATION_NONE;
	}

	/**
	 * The error for a deletion that could not be written.
	 *
	 * @return WP_Error
	 */
	private static function failed() {
		return new WP_Error(
			'rest_signup_delete_failed',
			__( 'Failed to delete signup.', 'fair-events' ),
			array( 'status' => 500 )
		);
	}
}
