<?php
/**
 * Ticket Activity Change Receipt Model
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

defined( 'WPINC' ) || die;

/**
 * Model for the fair_events_ticket_activity_changes table: the proof that an
 * organizer's edit of a ticket's activities, requested with a request ID, was
 * saved (#2957).
 *
 * A receipt is written in the transaction that saves the edit, so an edit
 * that was undone leaves none and its request ID can be used again.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketActivityChangeReceipt {

	/**
	 * Table name.
	 *
	 * @return string
	 */
	public static function table() {
		global $wpdb;

		return $wpdb->prefix . 'fair_events_ticket_activity_changes';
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
	 * Write the receipt of an edit. Call it inside the edit's transaction and
	 * before its other writes: a request repeated meanwhile waits here until
	 * that transaction ends.
	 *
	 * @param array $change Keys: request_id, ticket_id, event_date_id, option_ids (sorted), ticket_type_id, attended, reason, user_id.
	 * @return bool|null True when written, false when the request ID already has a receipt, null when writing failed.
	 */
	public static function create( array $change ) {
		global $wpdb;

		$inserted = $wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i ( request_hash, fingerprint, ticket_id, event_date_id, user_id, created_at ) VALUES ( %s, %s, %d, %d, %d, %s )',
				self::table(),
				hash( 'sha256', $change['request_id'] ),
				self::fingerprint( $change ),
				$change['ticket_id'],
				$change['event_date_id'],
				$change['user_id'],
				gmdate( 'Y-m-d H:i:s' )
			)
		);

		return false === $inserted ? null : 1 === (int) $inserted;
	}

	/**
	 * Whether a receipt is for this very edit: the same organizer, event
	 * date, ticket, submitted values and reason.
	 *
	 * @param object $receipt Receipt row.
	 * @param array  $change  Edit, as for create().
	 * @return bool
	 */
	public static function matches( $receipt, array $change ) {
		return hash_equals( (string) $receipt->fingerprint, self::fingerprint( $change ) );
	}

	/**
	 * Identify what a request ID was used for.
	 *
	 * @param array $change Edit, as for create().
	 * @return string
	 */
	private static function fingerprint( array $change ) {
		return hash(
			'sha256',
			(string) wp_json_encode(
				array(
					$change['user_id'],
					$change['event_date_id'],
					$change['ticket_id'],
					$change['option_ids'],
					$change['ticket_type_id'],
					$change['attended'],
					$change['reason'],
				)
			)
		);
	}
}
