<?php
/**
 * Consent Repository
 *
 * @package FairAudience
 */

namespace FairAudience\Database;

defined( 'WPINC' ) || die;

/**
 * Stores mailing permission on the profile, with the withdrawals whose
 * consent log entry could not be written yet.
 *
 * Both live in one row, so a single UPDATE stores a withdrawal together with
 * its evidence. Only {@see \FairAudience\Services\MailingRequests} writes
 * here: it holds the participant's lock and the transaction.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class ConsentRepository {

	/**
	 * Table name.
	 *
	 * @return string
	 */
	private static function table(): string {
		global $wpdb;
		return $wpdb->prefix . 'fair_audience_participants';
	}

	/**
	 * Store a participant's mailing permission.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $profile        Email profile.
	 * @return bool Success.
	 */
	public function set_permission( int $participant_id, string $profile ): bool {
		global $wpdb;

		return false !== $wpdb->update( self::table(), array( 'email_profile' => $profile ), array( 'id' => $participant_id ), array( '%s' ), array( '%d' ) );
	}

	/**
	 * Store a withdrawal and queue its log entry, in one statement.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $profile        Email profile.
	 * @param array  $entry          Consent log fields to write later.
	 * @return bool Success.
	 */
	public function set_permission_unlogged( int $participant_id, string $profile, array $entry ): bool {
		global $wpdb;

		$entries = wp_json_encode( array_merge( $this->get_unlogged( $participant_id ), array( $entry ) ) );

		return $entries && false !== $wpdb->update(
			self::table(),
			array(
				'email_profile'        => $profile,
				'unlogged_withdrawals' => $entries,
			),
			array( 'id' => $participant_id ),
			array( '%s', '%s' ),
			array( '%d' )
		);
	}

	/**
	 * Queued log entries of a participant, oldest first.
	 *
	 * @param int $participant_id Participant ID.
	 * @return array[] Consent log fields.
	 */
	public function get_unlogged( int $participant_id ): array {
		global $wpdb;

		$entries = json_decode(
			(string) $wpdb->get_var( $wpdb->prepare( 'SELECT unlogged_withdrawals FROM %i WHERE id = %d', self::table(), $participant_id ) ),
			true
		);

		return is_array( $entries ) ? $entries : array();
	}

	/**
	 * Empty a participant's queue. The profile itself was not edited, so its
	 * modification time stays.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool Success.
	 */
	public function clear_unlogged( int $participant_id ): bool {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare( 'UPDATE %i SET unlogged_withdrawals = NULL, updated_at = updated_at WHERE id = %d', self::table(), $participant_id )
		);
	}

	/**
	 * Participants with queued log entries.
	 *
	 * @param int $limit Most participants to return.
	 * @return array[] Each with `id`, `name` and `surname`.
	 */
	public function get_unlogged_participants( int $limit ): array {
		global $wpdb;

		return (array) $wpdb->get_results(
			$wpdb->prepare( 'SELECT id, name, surname FROM %i WHERE unlogged_withdrawals IS NOT NULL ORDER BY id ASC LIMIT %d', self::table(), $limit ),
			ARRAY_A
		);
	}

	/**
	 * Number of participants with queued log entries.
	 *
	 * @return int
	 */
	public function count_unlogged_participants(): int {
		global $wpdb;

		return (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE unlogged_withdrawals IS NOT NULL', self::table() ) );
	}
}
