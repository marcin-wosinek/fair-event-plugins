<?php
/**
 * Email Consent Log Model
 *
 * @package FairAudience
 */

namespace FairAudience\Models;

defined( 'WPINC' ) || die;

/**
 * Email consent log model (insert-only).
 *
 * Records changes to a participant's email_profile so there is an audit trail
 * of who recorded a marketing consent, when, and at which event. Entries are
 * written by {@see \FairAudience\Services\MailingRequests} and leave only when
 * the participant is anonymized.
 */
class EmailConsentLog {

	/**
	 * Sources that log the choice a new profile is created with.
	 */
	const NEW_PROFILE_SOURCES = array( 'admin_create', 'csv_import', 'import_entradium', 'import_kit', 'other_plugin' );

	/**
	 * Log entry ID.
	 *
	 * @var int|null
	 */
	public $id;

	/**
	 * Participant ID.
	 *
	 * @var int
	 */
	public $participant_id;

	/**
	 * Event post ID.
	 *
	 * @var int|null
	 */
	public $event_id;

	/**
	 * Event date ID.
	 *
	 * @var int|null
	 */
	public $event_date_id;

	/**
	 * Previous email profile.
	 *
	 * @var string|null
	 */
	public $old_profile;

	/**
	 * New email profile.
	 *
	 * @var string
	 */
	public $new_profile;

	/**
	 * Consent source identifier (e.g. 'verbal_admin').
	 *
	 * @var string
	 */
	public $source;

	/**
	 * Human-readable audit comment.
	 *
	 * @var string|null
	 */
	public $comment;

	/**
	 * Performed by user ID; 0 for nobody signed in, null for the current user.
	 *
	 * @var int|null
	 */
	public $performed_by;

	/**
	 * When the change happened (UTC); empty for now.
	 *
	 * @var string
	 */
	public $created_at;

	/**
	 * Constructor.
	 *
	 * @param array $data Optional data to populate.
	 */
	public function __construct( $data = array() ) {
		if ( ! empty( $data ) ) {
			$this->populate( $data );
		}
	}

	/**
	 * Populate from data array.
	 *
	 * @param array $data Data array.
	 */
	public function populate( $data ) {
		$this->id             = isset( $data['id'] ) ? (int) $data['id'] : null;
		$this->participant_id = isset( $data['participant_id'] ) ? (int) $data['participant_id'] : 0;
		$this->event_id       = isset( $data['event_id'] ) && $data['event_id'] ? (int) $data['event_id'] : null;
		$this->event_date_id  = isset( $data['event_date_id'] ) && $data['event_date_id'] ? (int) $data['event_date_id'] : null;
		$this->old_profile    = isset( $data['old_profile'] ) ? sanitize_text_field( $data['old_profile'] ) : null;
		$this->new_profile    = isset( $data['new_profile'] ) ? sanitize_text_field( $data['new_profile'] ) : '';
		$this->source         = isset( $data['source'] ) ? sanitize_text_field( $data['source'] ) : '';
		$this->comment        = isset( $data['comment'] ) ? sanitize_textarea_field( $data['comment'] ) : null;
		$this->performed_by   = isset( $data['performed_by'] ) ? (int) $data['performed_by'] : null;
		$this->created_at     = isset( $data['created_at'] ) ? $data['created_at'] : '';
	}

	/**
	 * Save to database (insert only).
	 *
	 * @return bool Success.
	 */
	public function save() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_audience_email_consent_log';

		// Consent log is insert-only.
		if ( $this->id ) {
			return false;
		}

		// Validate required fields.
		if ( empty( $this->participant_id ) || empty( $this->new_profile ) || empty( $this->source ) ) {
			return false;
		}

		if ( null === $this->performed_by ) {
			$this->performed_by = get_current_user_id();
		}
		if ( '' === (string) $this->created_at ) {
			$this->created_at = gmdate( 'Y-m-d H:i:s' );
		}

		$data = array(
			'participant_id' => $this->participant_id,
			'event_id'       => $this->event_id,
			'event_date_id'  => $this->event_date_id,
			'old_profile'    => $this->old_profile,
			'new_profile'    => $this->new_profile,
			'source'         => $this->source,
			'comment'        => $this->comment,
			'performed_by'   => $this->performed_by,
			'created_at'     => $this->created_at,
		);

		$format = array( '%d', '%d', '%d', '%s', '%s', '%s', '%s', '%d', '%s' );

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$result = $wpdb->insert( $table_name, $data, $format );
		if ( $result ) {
			$this->id = $wpdb->insert_id;
		}

		return false !== $result;
	}

	/**
	 * Create and persist a consent log entry in one step.
	 *
	 * @param array $data Data array.
	 * @return bool Success.
	 */
	public static function create( $data ) {
		$entry = new self( $data );
		return $entry->save();
	}

	/**
	 * One page of a participant's recorded changes, by when they happened,
	 * newest first.
	 *
	 * @param int $participant_id Participant ID.
	 * @param int $per_page       Entries per page.
	 * @param int $page           Page number, from 1.
	 * @return array{entries: self[], total: int}|null Null when the log could not be read.
	 */
	public static function get_by_participant( int $participant_id, int $per_page, int $page ): ?array {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_audience_email_consent_log';

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$total = $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE participant_id = %d', $table_name, $participant_id ) );
		if ( null === $total ) {
			return null;
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE participant_id = %d ORDER BY created_at DESC, id DESC LIMIT %d OFFSET %d',
				$table_name,
				$participant_id,
				$per_page,
				( $page - 1 ) * $per_page
			),
			ARRAY_A
		);
		if ( '' !== $wpdb->last_error ) {
			return null;
		}

		return array(
			'entries' => array_map(
				static function ( $row ) {
					return new self( $row );
				},
				$rows
			),
			'total'   => (int) $total,
		);
	}

	/**
	 * Whether the entry is the choice a new profile started with, rather than
	 * a change whose previous value was not recorded.
	 *
	 * @return bool
	 */
	public function is_initial(): bool {
		return null === $this->old_profile && in_array( $this->source, self::NEW_PROFILE_SOURCES, true );
	}

	/**
	 * Erase the consent history of an anonymized participant.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool Success.
	 */
	public static function delete_by_participant( int $participant_id ): bool {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		return false !== $wpdb->delete( $wpdb->prefix . 'fair_audience_email_consent_log', array( 'participant_id' => $participant_id ), array( '%d' ) );
	}
}
