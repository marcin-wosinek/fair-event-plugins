<?php
/**
 * Legacy Anonymized Profiles
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Database\ParticipantRepository;
use FairAudience\Models\Participant;
use FairEventsShared\Participants\LinkedRecords;

defined( 'WPINC' ) || die;

/**
 * Profiles that look anonymized by a version that didn't mark them (#2943).
 *
 * A person could really be called "Deleted" and have no contact details, so
 * the pattern only proposes profiles. An organizer confirms each one after
 * seeing which plugins still have records of it.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class LegacyAnonymizedProfiles {

	/**
	 * Condition matching what older versions left on an anonymized profile.
	 */
	private const PATTERN = "name = 'Deleted' AND COALESCE(surname, '') = '' AND COALESCE(email, '') = '' AND COALESCE(phone, '') = '' AND COALESCE(instagram, '') = '' AND wp_user_id IS NULL AND anonymized_at IS NULL";

	/**
	 * Candidates with the plugins that still have records of them.
	 *
	 * @param int $limit Most candidates.
	 * @return array[] Each with id, created_at, updated_at and records.
	 */
	public static function candidates( int $limit = 100 ): array {
		global $wpdb;

		$rows = (array) $wpdb->get_results(
			// phpcs:ignore WordPress.DB.PreparedSQL -- PATTERN is a constant.
			$wpdb->prepare( 'SELECT id, created_at, updated_at FROM %i WHERE ' . self::PATTERN . ' ORDER BY id ASC LIMIT %d', $wpdb->prefix . 'fair_audience_participants', $limit )
		);

		return array_map(
			static function ( $row ) {
				return array(
					'id'         => (int) $row->id,
					'created_at' => $row->created_at,
					'updated_at' => $row->updated_at,
					'records'    => self::records( (int) $row->id ),
				);
			},
			$rows
		);
	}

	/**
	 * Plugins with records of a participant, or whose records can't be read.
	 *
	 * @param int $participant_id Participant ID.
	 * @return array<string, string> LinkedRecords result by plugin slug.
	 */
	public static function records( int $participant_id ): array {
		$records = array();
		foreach ( array_keys( LinkedRecords::all() ) as $plugin ) {
			$found = LinkedRecords::look_up( $plugin, $participant_id );
			if ( LinkedRecords::NONE !== $found ) {
				$records[ $plugin ] = $found;
			}
		}
		return $records;
	}

	/**
	 * A profile, when it still matches the pattern.
	 *
	 * @param int $participant_id Participant ID.
	 * @return Participant|null
	 */
	public static function find( int $participant_id ): ?Participant {
		global $wpdb;

		$id = $wpdb->get_var(
			// phpcs:ignore WordPress.DB.PreparedSQL -- PATTERN is a constant.
			$wpdb->prepare( 'SELECT id FROM %i WHERE id = %d AND ' . self::PATTERN, $wpdb->prefix . 'fair_audience_participants', $participant_id )
		);

		return $id ? ( new ParticipantRepository() )->get_by_id( (int) $id ) : null;
	}
}
