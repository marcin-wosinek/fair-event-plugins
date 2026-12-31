<?php
/**
 * Participant Cleanup Repository
 *
 * @package FairAudience
 */

namespace FairAudience\Database;

use FairEventsShared\Participants\LinkCleanup;

defined( 'WPINC' ) || die;

/**
 * Queue of the work other plugins still owe a deleted or anonymized
 * participant (#2943).
 *
 * One row per participant and plugin, holding the action, dates and status
 * only: never a name, email or anything else that says who it was. A row is
 * removed when its plugin confirmed the work, and never expires.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class ParticipantCleanupRepository {

	/**
	 * Prepared before the profile changes; released once it did.
	 */
	const PREPARING = 'preparing';

	/**
	 * To be done.
	 */
	const PENDING = 'pending';

	/**
	 * The plugin isn't running, or can't do it yet.
	 */
	const WAITING = 'waiting';

	/**
	 * The last attempt failed; it is tried again.
	 */
	const FAILED = 'failed';

	/**
	 * Option set once the storage exists.
	 */
	const READY_OPTION = 'fair_audience_participant_cleanup_ready';

	/**
	 * Table name.
	 *
	 * @return string
	 */
	public static function table(): string {
		global $wpdb;
		return $wpdb->prefix . 'fair_audience_participant_cleanup';
	}

	/**
	 * Create the queue and the column that marks anonymized profiles, once.
	 *
	 * @return bool Whether both exist.
	 */
	public static function install(): bool {
		global $wpdb;

		if ( '1' === get_option( self::READY_OPTION ) ) {
			return true;
		}

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( Schema::get_participant_cleanup_table_sql() );
		dbDelta( Schema::get_participants_table_sql() );

		$ready = self::table() === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( self::table() ) ) )
			&& (bool) $wpdb->get_var( $wpdb->prepare( 'SHOW COLUMNS FROM %i LIKE %s', $wpdb->prefix . 'fair_audience_participants', 'anonymized_at' ) );
		if ( $ready ) {
			update_option( self::READY_OPTION, '1' );
		}

		return $ready;
	}

	/**
	 * Prepare work for several plugins. Work already queued stays as it is
	 * until release().
	 *
	 * @param int      $participant_id Participant ID.
	 * @param string   $action         LinkCleanup action.
	 * @param string[] $plugins        Plugin slugs.
	 * @return bool
	 */
	public function prepare( int $participant_id, string $action, array $plugins ): bool {
		global $wpdb;

		foreach ( $plugins as $plugin ) {
			$written = $wpdb->query(
				$wpdb->prepare(
					'INSERT IGNORE INTO %i (participant_id, plugin, action, status, created_at) VALUES (%d, %s, %s, %s, %s)',
					self::table(),
					$participant_id,
					$plugin,
					$action,
					self::PREPARING,
					gmdate( 'Y-m-d H:i:s' )
				)
			);
			if ( false === $written ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Release a participant's prepared work: the profile was changed. Work
	 * queued earlier is raised to an action that erases more, never lowered.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $action         Action that was applied to the profile.
	 * @return bool
	 */
	public function release( int $participant_id, string $action ): bool {
		global $wpdb;

		if ( LinkCleanup::ANONYMIZE === $action && false === $this->raise_to_anonymize( $participant_id ) ) {
			return false;
		}
		if ( LinkCleanup::DELETE_WITH_RESPONSES === $action ) {
			$raised = $wpdb->query(
				$wpdb->prepare( 'UPDATE %i SET action = %s, status = %s WHERE participant_id = %d AND action = %s', self::table(), $action, self::PENDING, $participant_id, LinkCleanup::DELETE )
			);
			if ( false === $raised ) {
				return false;
			}
		}

		return false !== $wpdb->query(
			$wpdb->prepare( 'UPDATE %i SET status = %s WHERE participant_id = %d AND status = %s', self::table(), self::PENDING, $participant_id, self::PREPARING )
		);
	}

	/**
	 * Drop a participant's prepared work: the profile was not changed.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool
	 */
	public function discard( int $participant_id ): bool {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare( 'DELETE FROM %i WHERE participant_id = %d AND status = %s', self::table(), $participant_id, self::PREPARING )
		);
	}

	/**
	 * Participants whose preparation was interrupted.
	 *
	 * @return object[] Rows with participant_id and action.
	 */
	public function interrupted(): array {
		global $wpdb;

		return (array) $wpdb->get_results(
			$wpdb->prepare( 'SELECT DISTINCT participant_id, action FROM %i WHERE status = %s', self::table(), self::PREPARING )
		);
	}

	/**
	 * Released work, least recently tried first.
	 *
	 * @param int      $limit          Most rows.
	 * @param int|null $participant_id Only this participant's.
	 * @return object[]
	 */
	public function due( int $limit, ?int $participant_id = null ): array {
		global $wpdb;

		return (array) $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE status <> %s AND ( %d = 0 OR participant_id = %d ) ORDER BY attempted_at IS NOT NULL, attempted_at ASC, id ASC LIMIT %d',
				self::table(),
				self::PREPARING,
				(int) $participant_id,
				(int) $participant_id,
				$limit
			)
		);
	}

	/**
	 * Record an attempt that left work to do.
	 *
	 * @param int    $id     Row ID.
	 * @param string $status New status.
	 * @return void
	 */
	public function attempted( int $id, string $status ): void {
		global $wpdb;

		$wpdb->query(
			$wpdb->prepare( 'UPDATE %i SET status = %s, attempted_at = %s WHERE id = %d', self::table(), $status, gmdate( 'Y-m-d H:i:s' ), $id )
		);
	}

	/**
	 * Remove confirmed work. A row whose action was raised meanwhile stays.
	 *
	 * @param int    $id     Row ID.
	 * @param string $action Action that was confirmed.
	 * @return void
	 */
	public function complete( int $id, string $action ): void {
		global $wpdb;

		$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE id = %d AND action = %s', self::table(), $id, $action ) );
	}

	/**
	 * Raise a deleted participant's pending work to anonymization.
	 *
	 * @param int $participant_id Participant ID.
	 * @return int|false Rows raised, or false on failure.
	 */
	public function raise_to_anonymize( int $participant_id ) {
		global $wpdb;

		return $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET action = %s, status = %s WHERE participant_id = %d AND status <> %s AND action <> %s',
				self::table(),
				LinkCleanup::ANONYMIZE,
				self::PENDING,
				$participant_id,
				self::PREPARING,
				LinkCleanup::ANONYMIZE
			)
		);
	}

	/**
	 * Participants with queued work, by plugin.
	 *
	 * @param string[] $plugins Plugin slugs.
	 * @return array<string, int[]>|null Null when the queue can't be read.
	 */
	public function participants_by_plugin( array $plugins ): ?array {
		global $wpdb;

		$wpdb->last_error = '';
		$rows             = $wpdb->get_results( $wpdb->prepare( 'SELECT plugin, participant_id FROM %i', self::table() ) );
		if ( ! is_array( $rows ) || '' !== (string) $wpdb->last_error ) {
			return null;
		}

		$result = array_fill_keys( $plugins, array() );
		foreach ( $rows as $row ) {
			$result[ $row->plugin ][] = (int) $row->participant_id;
		}
		return $result;
	}

	/**
	 * Number of released rows.
	 *
	 * @return int
	 */
	public function count(): int {
		global $wpdb;

		return (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE status <> %s', self::table(), self::PREPARING ) );
	}
}
