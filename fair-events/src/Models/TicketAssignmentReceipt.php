<?php
/**
 * Ticket Assignment Receipt Model
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

defined( 'WPINC' ) || die;

/**
 * Model for the fair_events_ticket_assignments table: the proof that a change
 * of a ticket's holder requested with a request ID was saved (#2956).
 *
 * A receipt is written in the transaction that changes the holder, so a
 * change that was undone leaves none and its request ID can be used again. It
 * names no participant: who gave and got the ticket is on the transfer.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketAssignmentReceipt {

	/**
	 * Table name.
	 *
	 * @return string
	 */
	public static function table() {
		global $wpdb;

		return $wpdb->prefix . 'fair_events_ticket_assignments';
	}

	/**
	 * Find the receipt of a request ID.
	 *
	 * @param string $request_id Request ID as submitted.
	 * @return object|null
	 */
	public static function find( string $request_id ) {
		global $wpdb;

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE request_hash = %s', self::table(), hash( 'sha256', $request_id ) )
		);
	}

	/**
	 * Claim a request ID. Call it inside the assignment's transaction and
	 * before its other writes: a request repeated meanwhile waits here until
	 * that transaction ends. complete() then names the transfer.
	 *
	 * @param array $assignment Keys: request_id, ticket_id, event_date_id, participant_id, assignee, expected_holder_id, user_id.
	 * @return bool|null True when written, false when the request ID already has a receipt, null when writing failed.
	 */
	public static function create( array $assignment ) {
		global $wpdb;

		$inserted = $wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i ( request_hash, fingerprint, ticket_id, event_date_id, user_id, created_at ) VALUES ( %s, %s, %d, %d, %d, %s )',
				self::table(),
				hash( 'sha256', $assignment['request_id'] ),
				self::fingerprint( $assignment ),
				$assignment['ticket_id'],
				$assignment['event_date_id'],
				$assignment['user_id'],
				gmdate( 'Y-m-d H:i:s' )
			)
		);

		return false === $inserted ? null : 1 === (int) $inserted;
	}

	/**
	 * Record the transfer the request made, before its transaction commits.
	 *
	 * @param string $request_id  Request ID as submitted.
	 * @param int    $transfer_id Transfer record.
	 * @return bool
	 */
	public static function complete( string $request_id, int $transfer_id ) {
		global $wpdb;

		return 1 === $wpdb->update(
			self::table(),
			array( 'transfer_id' => $transfer_id ),
			array( 'request_hash' => hash( 'sha256', $request_id ) ),
			array( '%d' ),
			array( '%s' )
		);
	}

	/**
	 * Whether a receipt is for this very request: the same organizer, ticket,
	 * date, expected holder and new holder.
	 *
	 * @param object $receipt    Receipt row.
	 * @param array  $assignment Assignment, as for create().
	 * @return bool
	 */
	public static function matches( $receipt, array $assignment ) {
		return hash_equals( (string) $receipt->fingerprint, self::fingerprint( $assignment ) );
	}

	/**
	 * Identify what a request ID was used for. It covers a new participant's
	 * name and email, so it is keyed with the request ID, of which only a hash
	 * is stored: nobody can test guesses against the stored value.
	 *
	 * @param array $assignment Assignment, as for create().
	 * @return string
	 */
	private static function fingerprint( array $assignment ) {
		return hash_hmac(
			'sha256',
			(string) wp_json_encode(
				array(
					(int) $assignment['user_id'],
					(int) $assignment['ticket_id'],
					(int) $assignment['event_date_id'],
					$assignment['expected_holder_id'],
					(int) $assignment['participant_id'],
					$assignment['assignee'],
				)
			),
			$assignment['request_id']
		);
	}
}
