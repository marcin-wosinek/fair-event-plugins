<?php
/**
 * Removes a participant from the records a plugin owns.
 *
 * @package FairEventsShared
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- each owner changes its own tables; no cache holds these rows.
 */

namespace FairEventsShared\Participants;

defined( 'WPINC' ) || die;

/**
 * The owner side of participant cleanup (#2943).
 *
 * An owner registers a handler on HANDLERS_FILTER, keyed by its slug:
 *
 *     function ( int $participant_id, string $action, int $limit ): array
 *
 * Fair Audience calls it once the profile is deleted or anonymized, and
 * again until it acknowledges with acknowledge( ..., COMPLETE ). Any other
 * answer, an exception or a missing handler leaves the work pending. A
 * handler must be safe to repeat and touch only its own plugin's records.
 */
class LinkCleanup {

	/**
	 * Filter collecting the handlers of active owners.
	 */
	const HANDLERS_FILTER = 'fair_participant_cleanup_handlers';

	/**
	 * The profile was deleted: links go, everything else stays.
	 */
	const DELETE = 'delete';

	/**
	 * The profile was deleted and its form responses are erased too.
	 */
	const DELETE_WITH_RESPONSES = 'delete_responses';

	/**
	 * The profile was anonymized: links and copied identity go, form
	 * responses are erased.
	 */
	const ANONYMIZE = 'anonymize';

	/**
	 * Nothing the owner stores names the participant any more.
	 */
	const COMPLETE = 'complete';

	/**
	 * A batch was done and more is left.
	 */
	const PARTIAL = 'partial';

	/**
	 * The records could not be changed.
	 */
	const FAILED = 'failed';

	/**
	 * Transaction metadata that identifies the buyer.
	 */
	const IDENTITY_METADATA = array( 'name', 'surname', 'email', 'phone', 'meta_fbp', 'meta_fbc' );

	/**
	 * Copied identity, and the value it gets on anonymization.
	 */
	const IDENTITY_COLUMNS = array(
		'fair_events_signups' => array(
			'name'           => '',
			'surname'        => '',
			'email'          => '',
			'mailing_opt_in' => 0,
		),
	);

	/**
	 * A handler's answer. It repeats what was asked, so an answer meant for
	 * something else never completes the work.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $action         Requested action.
	 * @param string $status         COMPLETE, PARTIAL or FAILED.
	 * @return array{participant_id: int, action: string, status: string}
	 */
	public static function acknowledge( $participant_id, $action, $status ) {
		return array(
			'participant_id' => (int) $participant_id,
			'action'         => (string) $action,
			'status'         => (string) $status,
		);
	}

	/**
	 * Whether an action erases form responses.
	 *
	 * @param string $action Action.
	 * @return bool
	 */
	public static function erases_responses( $action ) {
		return in_array( $action, array( self::DELETE_WITH_RESPONSES, self::ANONYMIZE ), true );
	}

	/**
	 * Clear and mark an owner's links to a participant, and on
	 * anonymization the identity copied into the same rows. Amounts,
	 * statuses and dates are never changed.
	 *
	 * @param string $owner          Owner plugin slug.
	 * @param int    $participant_id Participant ID.
	 * @param string $action         Action.
	 * @param int    $limit          Most rows to change in this call.
	 * @return array Acknowledgment, see acknowledge().
	 */
	public static function clear( $owner, $participant_id, $action, $limit ) {
		global $wpdb;

		$participant_id = (int) $participant_id;
		$left           = max( 1, (int) $limit );
		$tables         = LinkedRecords::tables( $owner );
		if ( $participant_id <= 0 || ! $tables ) {
			return self::acknowledge( $participant_id, $action, self::FAILED );
		}

		foreach ( $tables as $name => $links ) {
			foreach ( $links as $column => $state_column ) {
				$changed = LinkedRecords::PAYMENTS === $owner
					? self::clear_transactions( $wpdb->prefix . $name, $participant_id, $action, $left )
					: self::clear_column( $name, $column, $state_column, $participant_id, $action, $left );
				if ( false === $changed ) {
					return self::acknowledge( $participant_id, $action, self::FAILED );
				}

				$left -= $changed;
				if ( $left <= 0 ) {
					return self::acknowledge( $participant_id, $action, self::PARTIAL );
				}
			}
		}

		$status = LinkedRecords::NONE === LinkedRecords::look_up( $owner, $participant_id ) ? self::COMPLETE : self::FAILED;

		return self::acknowledge( $participant_id, $action, $status );
	}

	/**
	 * Clear one link column in one statement per batch.
	 *
	 * @param string $name           Table name without prefix.
	 * @param string $column         Link column.
	 * @param string $state_column   State column.
	 * @param int    $participant_id Participant ID.
	 * @param string $action         Action.
	 * @param int    $limit          Most rows to change.
	 * @return int|false Changed rows, or false on failure.
	 */
	private static function clear_column( $name, $column, $state_column, $participant_id, $action, $limit ) {
		global $wpdb;

		$set  = '%i = %s, %i = NULL';
		$args = array( $wpdb->prefix . $name, $state_column, LinkState::CLEARED, $column );

		if ( self::ANONYMIZE === $action && isset( self::IDENTITY_COLUMNS[ $name ] ) ) {
			foreach ( self::IDENTITY_COLUMNS[ $name ] as $identity_column => $value ) {
				$set   .= is_int( $value ) ? ', %i = %d' : ', %i = %s';
				$args[] = $identity_column;
				$args[] = $value;
			}
		}

		$args[] = $column;
		$args[] = $participant_id;
		$args[] = $limit;

		// phpcs:ignore WordPress.DB.PreparedSQL, WordPress.DB.PreparedSQLPlaceholders -- $set holds placeholders only.
		return $wpdb->query( $wpdb->prepare( "UPDATE %i SET $set WHERE %i = %d LIMIT %d", $args ) );
	}

	/**
	 * Clear transactions one by one, because their metadata repeats the
	 * participant.
	 *
	 * @param string $table          Transactions table.
	 * @param int    $participant_id Participant ID.
	 * @param string $action         Action.
	 * @param int    $limit          Most rows to change.
	 * @return int|false Changed rows, or false on failure.
	 */
	private static function clear_transactions( $table, $participant_id, $action, $limit ) {
		global $wpdb;

		$wpdb->last_error = '';
		$rows             = $wpdb->get_results(
			$wpdb->prepare( 'SELECT id, metadata FROM %i WHERE participant_id = %d ORDER BY id ASC LIMIT %d', $table, $participant_id, $limit )
		);
		if ( ! is_array( $rows ) || '' !== (string) $wpdb->last_error ) {
			return false;
		}

		foreach ( $rows as $row ) {
			$metadata = self::without_participant( $row->metadata, self::ANONYMIZE === $action );
			$written  = null === $metadata
				? $wpdb->query( $wpdb->prepare( 'UPDATE %i SET participant_link_state = %s, participant_id = NULL WHERE id = %d AND participant_id = %d', $table, LinkState::CLEARED, (int) $row->id, $participant_id ) )
				: $wpdb->query( $wpdb->prepare( 'UPDATE %i SET participant_link_state = %s, participant_id = NULL, metadata = %s WHERE id = %d AND participant_id = %d', $table, LinkState::CLEARED, $metadata, (int) $row->id, $participant_id ) );
			if ( false === $written ) {
				return false;
			}
		}

		return count( $rows );
	}

	/**
	 * Transaction metadata without the participant.
	 *
	 * @param string|null $metadata      Stored JSON.
	 * @param bool        $with_identity Whether to remove the buyer's identity too.
	 * @return string|null New JSON, or null to leave it as it is.
	 */
	public static function without_participant( $metadata, $with_identity ) {
		$decoded = json_decode( (string) $metadata, true );
		if ( ! is_array( $decoded ) ) {
			return null;
		}

		$remove = array_merge( array( 'participant_id' ), $with_identity ? self::IDENTITY_METADATA : array() );
		$kept   = array_diff_key( $decoded, array_flip( $remove ) );
		if ( count( $kept ) === count( $decoded ) ) {
			return null;
		}

		$encoded = wp_json_encode( $kept );
		return false === $encoded ? null : $encoded;
	}

	/**
	 * Take the site's participant cleanup lock. Deleting a profile and
	 * repairing links exclude each other, so a repair can't detach records
	 * an erasure is about to look for.
	 *
	 * @param int $timeout Seconds to wait.
	 * @return bool
	 */
	public static function acquire_lock( $timeout = 5 ) {
		global $wpdb;
		return 1 === (int) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', self::lock_name(), $timeout ) );
	}

	/**
	 * Release the lock taken by acquire_lock().
	 *
	 * @return void
	 */
	public static function release_lock() {
		global $wpdb;
		$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', self::lock_name() ) );
	}

	/**
	 * Name of this site's lock, within MySQL's 64 characters.
	 *
	 * @return string
	 */
	private static function lock_name() {
		global $wpdb;
		return 'fair_participants_' . substr( hash( 'sha256', $wpdb->dbname . $wpdb->prefix ), 0, 40 );
	}
}
