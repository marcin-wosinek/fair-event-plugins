<?php
/**
 * Ticket Move Receipt Model
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

defined( 'WPINC' ) || die;

/**
 * Model for the fair_events_ticket_moves table: the proof that a ticket move
 * requested with a request ID was saved (#2952).
 *
 * A receipt is written in the transaction that moves the ticket, so a move
 * that was undone leaves none and its request ID can be used again.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketMoveReceipt {

	/**
	 * Table name.
	 *
	 * @return string
	 */
	public static function table() {
		global $wpdb;

		return $wpdb->prefix . 'fair_events_ticket_moves';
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
	 * Write the receipt of a move. Call it inside the move's transaction and
	 * before its other writes: a request repeated meanwhile waits here until
	 * that transaction ends.
	 *
	 * @param array $move Keys: request_id, ticket_id, from_event_date_id, to_event_date_id, reason, user_id.
	 * @return bool|null True when written, false when the request ID already has a receipt, null when writing failed.
	 */
	public static function create( array $move ) {
		global $wpdb;

		$inserted = $wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i ( request_hash, fingerprint, ticket_id, from_event_date_id, to_event_date_id, user_id, created_at ) VALUES ( %s, %s, %d, %d, %d, %d, %s )',
				self::table(),
				hash( 'sha256', $move['request_id'] ),
				self::fingerprint( $move ),
				$move['ticket_id'],
				$move['from_event_date_id'],
				$move['to_event_date_id'],
				$move['user_id'],
				gmdate( 'Y-m-d H:i:s' )
			)
		);

		return false === $inserted ? null : 1 === (int) $inserted;
	}

	/**
	 * Whether a receipt is for this very move: the same organizer, ticket,
	 * dates and reason.
	 *
	 * @param object $receipt Receipt row.
	 * @param array  $move    Move, as for create().
	 * @return bool
	 */
	public static function matches( $receipt, array $move ) {
		return hash_equals( (string) $receipt->fingerprint, self::fingerprint( $move ) );
	}

	/**
	 * Identify what a request ID was used for.
	 *
	 * @param array $move Move, as for create().
	 * @return string
	 */
	private static function fingerprint( array $move ) {
		return hash(
			'sha256',
			(string) wp_json_encode(
				array(
					(int) $move['user_id'],
					(int) $move['ticket_id'],
					(int) $move['from_event_date_id'],
					(int) $move['to_event_date_id'],
					$move['reason'],
				)
			)
		);
	}
}
