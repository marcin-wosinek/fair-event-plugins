<?php
/**
 * Records left by the retired Polls feature
 *
 * @package FairAudience
 */

namespace FairAudience\Database;

defined( 'WPINC' ) || die;

/**
 * Erases a person's data from the poll tables of older installations.
 *
 * Polls are retired (#2939). Nothing creates, reads or writes these tables
 * any more, and an upgrade keeps their rows. A site that never had polls has
 * no tables, and a site may be missing only some of them, so each table is
 * checked on its own. Works whether or not fair-audience-experimental is
 * active.
 */
class LegacyPollRecords {

	/**
	 * Unprefixed names of the tables that hold participant data.
	 */
	const PARTICIPANT_TABLES = array(
		'fair_audience_poll_access_keys',
		'fair_audience_poll_responses',
	);

	/**
	 * Delete a participant's poll links and answers.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool False when a delete failed; true otherwise, also when the
	 *              tables do not exist.
	 */
	public static function delete_by_participant( $participant_id ) {
		global $wpdb;

		$success = true;
		foreach ( self::PARTICIPANT_TABLES as $name ) {
			$table = $wpdb->prefix . $name;

			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$found = $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) );
			if ( null === $found ) {
				continue;
			}

			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$deleted = $wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE participant_id = %d', $table, $participant_id ) );
			if ( false === $deleted ) {
				$success = false;
			}
		}

		return $success;
	}
}
