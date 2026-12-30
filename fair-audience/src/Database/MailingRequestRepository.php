<?php
/**
 * Mailing Request Repository
 *
 * @package FairAudience
 */

namespace FairAudience\Database;

use FairAudience\Models\MailingRequest;

defined( 'WPINC' ) || die;

/**
 * Stores mailing requests, one row per participant: the pending one, or the
 * latest with its outcome. A new request replaces the row.
 *
 * Change requests through {@see \FairAudience\Services\MailingRequests}, which
 * serializes the changes of one participant.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class MailingRequestRepository {

	/**
	 * Table name.
	 *
	 * @return string
	 */
	public static function table(): string {
		global $wpdb;
		return $wpdb->prefix . 'fair_audience_mailing_requests';
	}

	/**
	 * A participant's pending request.
	 *
	 * @param int $participant_id Participant ID.
	 * @return MailingRequest|null Null when there is none, or it ended.
	 */
	public function get( int $participant_id ): ?MailingRequest {
		return $this->get_for_participants( array( $participant_id ) )[ $participant_id ] ?? null;
	}

	/**
	 * Pending requests of several participants.
	 *
	 * @param int[] $participant_ids Participant IDs.
	 * @return MailingRequest[] By participant ID, without ended requests.
	 */
	public function get_for_participants( array $participant_ids ): array {
		global $wpdb;

		$requests = array();
		foreach ( array_chunk( array_map( 'intval', $participant_ids ), 1000 ) as $ids ) {
			$placeholders = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );
			$rows         = $wpdb->get_results(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- only generated %d placeholders are interpolated.
				$wpdb->prepare( "SELECT * FROM %i WHERE participant_id IN ( $placeholders )", array_merge( array( self::table() ), $ids ) ),
				ARRAY_A
			);
			foreach ( (array) $rows as $row ) {
				$request = new MailingRequest( $row );
				if ( $request->is_live() ) {
					$requests[ $request->participant_id ] = $request;
				}
			}
		}

		return $requests;
	}

	/**
	 * Store a request in place of the participant's earlier one.
	 *
	 * @param MailingRequest $request Request.
	 * @return bool Success.
	 */
	public function save( MailingRequest $request ): bool {
		global $wpdb;

		return false !== $wpdb->replace( self::table(), self::columns( $request ), self::formats() );
	}

	/**
	 * Store a request unless the participant already has one.
	 *
	 * @param MailingRequest $request Request.
	 * @return bool Whether the participant has a request now.
	 */
	public function add( MailingRequest $request ): bool {
		global $wpdb;

		$exists = $wpdb->get_var( $wpdb->prepare( 'SELECT 1 FROM %i WHERE participant_id = %d', self::table(), $request->participant_id ) );

		return $exists || false !== $wpdb->insert( self::table(), self::columns( $request ), self::formats() );
	}

	/**
	 * Delete a participant's request.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool Success, also when there was none.
	 */
	public function delete( int $participant_id ): bool {
		global $wpdb;

		return false !== $wpdb->delete( self::table(), array( 'participant_id' => $participant_id ), array( '%d' ) );
	}

	/**
	 * End a participant's pending request. Its waiting choices are cleared; a
	 * request past its deadline is left to {@see self::expire_due()}.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $outcome        One of the MailingRequest::OUTCOME_* constants.
	 * @return bool Success, also when nothing was pending.
	 */
	public function resolve( int $participant_id, string $outcome ): bool {
		global $wpdb;

		$now = gmdate( 'Y-m-d H:i:s' );

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET outcome = %s, resolved_at = %s, preferences = NULL
				WHERE participant_id = %d AND outcome IS NULL AND ( expires_at IS NULL OR expires_at > %s )',
				self::table(),
				$outcome,
				$now,
				$participant_id,
				$now
			)
		);
	}

	/**
	 * End the requests whose deadline passed, at that deadline. Permission
	 * and weekly feeds stay as they are.
	 *
	 * @return void
	 */
	public function expire_due(): void {
		global $wpdb;

		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET outcome = %s, resolved_at = expires_at, preferences = NULL WHERE outcome IS NULL AND expires_at <= %s',
				self::table(),
				MailingRequest::OUTCOME_EXPIRED,
				gmdate( 'Y-m-d H:i:s' )
			)
		);
	}

	/**
	 * Number of pending requests.
	 *
	 * @return int
	 */
	public function count(): int {
		global $wpdb;

		return (int) $wpdb->get_var(
			$wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE outcome IS NULL AND ( expires_at IS NULL OR expires_at > %s )', self::table(), gmdate( 'Y-m-d H:i:s' ) )
		);
	}

	/**
	 * Column values of a request.
	 *
	 * @param MailingRequest $request Request.
	 * @return array
	 */
	private static function columns( MailingRequest $request ): array {
		return array(
			'participant_id'   => $request->participant_id,
			'revision'         => $request->revision,
			'source'           => $request->source,
			'preferences'      => $request->preferences ? wp_json_encode( $request->preferences ) : null,
			'import_protected' => $request->import_protected ? 1 : 0,
			'requested_at'     => $request->requested_at,
			'expires_at'       => $request->expires_at,
		);
	}

	/**
	 * Formats of {@see self::columns()}.
	 *
	 * @return string[]
	 */
	private static function formats(): array {
		return array( '%d', '%s', '%s', '%s', '%d', '%s', '%s' );
	}
}
