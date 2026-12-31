<?php
/**
 * Participant Model
 *
 * @package FairAudience
 */

namespace FairAudience\Models;

use FairAudience\Database\ParticipantRepository;
use FairAudience\Services\MailingRequests;

defined( 'WPINC' ) || die;

/**
 * Participant model.
 */
class Participant {

	/**
	 * Participant ID.
	 *
	 * @var int|null
	 */
	public $id;

	/**
	 * First name. May be empty when there is an email address.
	 *
	 * @var string
	 */
	public $name;

	/**
	 * Surname.
	 *
	 * @var string
	 */
	public $surname;

	/**
	 * Email address.
	 *
	 * @var string
	 */
	public $email;

	/**
	 * Phone number.
	 *
	 * @var string
	 */
	public $phone;

	/**
	 * Instagram handle (without @).
	 *
	 * @var string
	 */
	public $instagram;

	/**
	 * Mailing permission: 'minimal', 'marketing' or 'declined'. Stored only
	 * for a new profile; an existing one changes through
	 * {@see \FairAudience\Services\MailingRequests::change_permission()}.
	 *
	 * @var string
	 */
	public $email_profile;

	/**
	 * Whether the participant opted out of the weekly events summary.
	 *
	 * Independent of email_profile: a marketing subscriber can still opt out
	 * of just the summary while remaining reachable by other marketing sends.
	 *
	 * @var bool
	 */
	public $weekly_summary_opt_out;

	/**
	 * Feed mode. 'selected' means the participant receives only the feeds
	 * stored in ParticipantFeedRepository, none when it holds none. The
	 * legacy 'all' value only marks a participant the one-time
	 * FeedModeConversion has not converted yet; it never widens delivery and
	 * is never written for a new participant.
	 *
	 * @var string
	 */
	public $weekly_feed_mode;

	/**
	 * Whether the address was confirmed on this site: 'pending' only for a
	 * profile imported from another site. A mailing request that waits for
	 * confirmation is kept apart ({@see \FairAudience\Services\MailingRequests})
	 * and does not change it.
	 *
	 * @var string
	 */
	public $status;

	/**
	 * WordPress user ID (if linked to a WP user).
	 *
	 * @var int|null
	 */
	public $wp_user_id;

	/**
	 * Created timestamp.
	 *
	 * @var string
	 */
	public $created_at;

	/**
	 * Updated timestamp.
	 *
	 * @var string
	 */
	public $updated_at;

	/**
	 * When the personal data was deleted (UTC), or null for a profile in use.
	 *
	 * @var string|null
	 */
	public $anonymized_at;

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
		$this->id                     = isset( $data['id'] ) ? (int) $data['id'] : null;
		$this->name                   = isset( $data['name'] ) ? sanitize_text_field( $data['name'] ) : '';
		$this->surname                = isset( $data['surname'] ) ? sanitize_text_field( $data['surname'] ) : '';
		$this->email                  = isset( $data['email'] ) ? sanitize_email( $data['email'] ) : '';
		$this->phone                  = isset( $data['phone'] ) ? sanitize_text_field( $data['phone'] ) : '';
		$this->instagram              = isset( $data['instagram'] ) ? sanitize_text_field( $data['instagram'] ) : '';
		$this->email_profile          = isset( $data['email_profile'] ) ? $data['email_profile'] : 'minimal';
		$this->weekly_summary_opt_out = isset( $data['weekly_summary_opt_out'] ) ? (int) $data['weekly_summary_opt_out'] : 0;
		$this->weekly_feed_mode       = isset( $data['weekly_feed_mode'] ) && 'all' === $data['weekly_feed_mode'] ? 'all' : 'selected';
		$this->status                 = isset( $data['status'] ) ? $data['status'] : 'confirmed';
		$this->wp_user_id             = isset( $data['wp_user_id'] ) && $data['wp_user_id'] ? (int) $data['wp_user_id'] : null;
		$this->anonymized_at          = ! empty( $data['anonymized_at'] ) ? (string) $data['anonymized_at'] : null;
		$this->created_at             = isset( $data['created_at'] ) ? $data['created_at'] : '';
		$this->updated_at             = isset( $data['updated_at'] ) ? $data['updated_at'] : '';
	}

	/**
	 * Whether the profile has something to identify it by: a name, or an
	 * email address when the form that created it asked for no name.
	 *
	 * @return bool
	 */
	public function is_identifiable(): bool {
		return '' !== trim( (string) $this->name ) || ! empty( $this->email );
	}

	/**
	 * Save a new profile whose address still has to be confirmed on this
	 * site, as an audience import does.
	 *
	 * @return bool Success.
	 */
	public function save_unconfirmed() {
		$this->status = 'pending';

		return $this->write();
	}

	/**
	 * Save to database.
	 *
	 * Marking a profile 'pending' was how a mailing request used to be
	 * stored, and Fair Form before #2951 still does it. Such a save records
	 * the request instead and leaves permission as it is.
	 *
	 * Updating never touches mailing permission, so an edit made from earlier
	 * data cannot undo a withdrawal. A new profile that carries consent is
	 * logged, also for a plugin that does not know the consent log.
	 *
	 * @return bool Success.
	 */
	public function save() {
		$requests_mailing = false;

		if ( 'pending' === $this->status ) {
			$stored = $this->id ? ( new ParticipantRepository() )->get_by_id( $this->id ) : null;

			if ( ! $stored || 'pending' !== $stored->status ) {
				$requests_mailing = true;
				$this->status     = 'confirmed';
				if ( ! $stored && 'marketing' === $this->email_profile ) {
					$this->email_profile = 'minimal';
				}
			}
		}

		$saved = $this->id
			? $this->write()
			: ( new MailingRequests() )->create_profile( $this, MailingRequests::SOURCE_OTHER_PLUGIN );
		if ( ! $saved ) {
			return false;
		}

		if ( $requests_mailing ) {
			( new MailingRequests() )->capture( (int) $this->id );
		}

		return true;
	}

	/**
	 * Insert a new profile. Create one through
	 * {@see \FairAudience\Services\MailingRequests::create_profile()}, which
	 * logs the consent it carries.
	 *
	 * @return bool Success.
	 */
	public function insert() {
		return ! $this->id && $this->write();
	}

	/**
	 * Write the profile as it is.
	 *
	 * @param bool $reset_consent On an update, whether to withdraw mailing permission and drop
	 *                            the log entries still to be written; otherwise both stay.
	 * @return bool Success.
	 */
	private function write( $reset_consent = false ) {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_audience_participants';

		if ( ! $this->is_identifiable() ) {
			return false;
		}

		// Validate email_profile enum.
		if ( ! in_array( $this->email_profile, array( 'minimal', 'marketing', 'declined' ), true ) ) {
			$this->email_profile = 'minimal';
		}

		// Validate status enum.
		if ( ! in_array( $this->status, array( 'pending', 'confirmed' ), true ) ) {
			$this->status = 'confirmed';
		}

		// The legacy 'all' value is kept only for a stored participant the
		// conversion has not reached yet.
		if ( 'all' !== $this->weekly_feed_mode || ! $this->id ) {
			$this->weekly_feed_mode = 'selected';
		}

		// Convert empty email to null for database storage.
		$email = ! empty( $this->email ) ? $this->email : null;

		// Build the SQL parts for nullable fields.
		$email_sql      = null === $email ? 'email = NULL' : 'email = %s';
		$wp_user_id_sql = null === $this->wp_user_id ? 'wp_user_id = NULL' : 'wp_user_id = %d';

		if ( $this->id ) {
			// Update existing - use raw query to properly handle NULL values.
			$consent_sql = $reset_consent ? ", email_profile = 'minimal', unlogged_withdrawals = NULL" : '';
			// Marked together with the data it is about, and never unmarked.
			$anonymized_sql = $this->anonymized_at ? ', anonymized_at = COALESCE( anonymized_at, %s )' : '';

			$sql  = "UPDATE {$table_name} SET name = %s, surname = %s, phone = %s, instagram = %s, weekly_summary_opt_out = %d, weekly_feed_mode = %s, status = %s, {$email_sql}, {$wp_user_id_sql}{$consent_sql}{$anonymized_sql} WHERE id = %d";
			$args = array(
				$this->name,
				$this->surname,
				$this->phone,
				$this->instagram,
				(int) $this->weekly_summary_opt_out,
				$this->weekly_feed_mode,
				$this->status,
			);
			if ( null !== $email ) {
				$args[] = $email;
			}
			if ( null !== $this->wp_user_id ) {
				$args[] = $this->wp_user_id;
			}
			if ( $this->anonymized_at ) {
				$args[] = $this->anonymized_at;
			}
			$args[] = $this->id;

			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.NotPrepared
			$result = $wpdb->query( $wpdb->prepare( $sql, $args ) );
		} else {
			// Insert new - use raw query to properly handle NULL values.
			$email_col      = null === $email ? 'NULL' : '%s';
			$wp_user_id_col = null === $this->wp_user_id ? 'NULL' : '%d';

			$sql  = "INSERT INTO {$table_name} (name, surname, phone, instagram, email_profile, weekly_summary_opt_out, weekly_feed_mode, status, email, wp_user_id) VALUES (%s, %s, %s, %s, %s, %d, %s, %s, {$email_col}, {$wp_user_id_col})";
			$args = array(
				$this->name,
				$this->surname,
				$this->phone,
				$this->instagram,
				$this->email_profile,
				(int) $this->weekly_summary_opt_out,
				$this->weekly_feed_mode,
				$this->status,
			);
			if ( null !== $email ) {
				$args[] = $email;
			}
			if ( null !== $this->wp_user_id ) {
				$args[] = $this->wp_user_id;
			}

			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.NotPrepared
			$result = $wpdb->query( $wpdb->prepare( $sql, $args ) );
			if ( $result ) {
				$this->id = $wpdb->insert_id;
			}
		}

		return false !== $result;
	}

	/**
	 * Delete from database.
	 *
	 * @return bool Success.
	 */
	public function delete() {
		global $wpdb;

		if ( ! $this->id ) {
			return false;
		}

		$table_name = $wpdb->prefix . 'fair_audience_participants';

		return $wpdb->delete(
			$table_name,
			array( 'id' => $this->id ),
			array( '%d' )
		) !== false;
	}

	/**
	 * Anonymize personal data while keeping the record, without mailing
	 * permission.
	 *
	 * @return bool Success.
	 */
	public function anonymize() {
		if ( ! $this->id ) {
			return false;
		}

		$this->name                   = 'Deleted';
		$this->surname                = '';
		$this->email                  = '';
		$this->phone                  = '';
		$this->instagram              = '';
		$this->email_profile          = 'minimal';
		$this->weekly_summary_opt_out = 0;
		$this->weekly_feed_mode       = 'selected';
		$this->wp_user_id             = null;
		$this->anonymized_at          = $this->anonymized_at ? $this->anonymized_at : gmdate( 'Y-m-d H:i:s' );

		return $this->write( true );
	}
}
