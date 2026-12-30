<?php
/**
 * Ticket Creation Receipt Model
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

defined( 'WPINC' ) || die;

/**
 * Model for the fair_events_ticket_creations table: the proof that a ticket
 * an organizer requested with a request ID was saved (#2955).
 *
 * A receipt is written in the transaction that saves the ticket, so a
 * creation that was undone leaves none and its request ID can be used again.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketCreationReceipt {

	/**
	 * Table name.
	 *
	 * @return string
	 */
	public static function table() {
		global $wpdb;

		return $wpdb->prefix . 'fair_events_ticket_creations';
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
	 * Claim a request ID. Call it inside the creation's transaction and
	 * before its other writes: a request repeated meanwhile waits here until
	 * that transaction ends. complete() then says what was saved.
	 *
	 * @param array $creation Keys: request_id, event_date_id, participant_id, reason, inputs, user_id.
	 * @return bool|null True when written, false when the request ID already has a receipt, null when writing failed.
	 */
	public static function create( array $creation ) {
		global $wpdb;

		$inserted = $wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i ( request_hash, fingerprint, event_date_id, user_id, created_at ) VALUES ( %s, %s, %d, %d, %s )',
				self::table(),
				hash( 'sha256', $creation['request_id'] ),
				self::fingerprint( $creation ),
				$creation['event_date_id'],
				$creation['user_id'],
				gmdate( 'Y-m-d H:i:s' )
			)
		);

		return false === $inserted ? null : 1 === (int) $inserted;
	}

	/**
	 * Record what the request saved, before its transaction commits.
	 *
	 * @param string $request_id      Request ID as submitted.
	 * @param int    $signup_id       Registration, or 0 when none was needed.
	 * @param int    $ticket_id       Ticket, or 0 when none was needed.
	 * @param int    $relationship_id The caller's relationship.
	 * @return bool
	 */
	public static function complete( string $request_id, int $signup_id, int $ticket_id, int $relationship_id ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::table(),
			array(
				'signup_id'       => $signup_id,
				'ticket_id'       => $ticket_id,
				'relationship_id' => $relationship_id,
			),
			array( 'request_hash' => hash( 'sha256', $request_id ) ),
			array( '%d', '%d', '%d' ),
			array( '%s' )
		);
	}

	/**
	 * Whether a receipt is for this very request: the same organizer, event
	 * date, participant, reason and submitted inputs.
	 *
	 * @param object $receipt  Receipt row.
	 * @param array  $creation Creation, as for create().
	 * @return bool
	 */
	public static function matches( $receipt, array $creation ) {
		return hash_equals( (string) $receipt->fingerprint, self::fingerprint( $creation ) );
	}

	/**
	 * Identify what a request ID was used for.
	 *
	 * @param array $creation Creation, as for create().
	 * @return string
	 */
	private static function fingerprint( array $creation ) {
		return hash(
			'sha256',
			(string) wp_json_encode(
				array(
					(int) $creation['user_id'],
					(int) $creation['event_date_id'],
					(int) $creation['participant_id'],
					$creation['reason'],
					$creation['inputs'],
				)
			)
		);
	}
}
