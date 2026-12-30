<?php
/**
 * Email Confirmation Token Repository
 *
 * @package FairAudience
 */

namespace FairAudience\Database;

use FairAudience\Models\EmailConfirmationToken;
use FairAudience\Services\MailingRequests;

defined( 'WPINC' ) || die;

/**
 * Repository for email confirmation token data access.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class EmailConfirmationTokenRepository {

	/**
	 * Token expiration time in hours.
	 */
	const EXPIRATION_HOURS = 48;

	/**
	 * Get table name.
	 *
	 * @return string Table name.
	 */
	private function get_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_audience_email_confirmation_tokens';
	}

	/**
	 * Get token by token string.
	 *
	 * @param string $token Token string.
	 * @return EmailConfirmationToken|null Token or null if not found.
	 */
	public function get_by_token( $token ) {
		global $wpdb;

		$table_name = $this->get_table_name();

		$result = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE token = %s',
				$table_name,
				$token
			),
			ARRAY_A
		);

		return $result ? new EmailConfirmationToken( $result ) : null;
	}

	/**
	 * Get token by participant ID.
	 *
	 * @param int $participant_id Participant ID.
	 * @return EmailConfirmationToken|null Token or null if not found.
	 */
	public function get_by_participant_id( $participant_id ) {
		global $wpdb;

		$table_name = $this->get_table_name();

		$result = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE participant_id = %d',
				$table_name,
				$participant_id
			),
			ARRAY_A
		);

		return $result ? new EmailConfirmationToken( $result ) : null;
	}

	/**
	 * Start or renew a participant's mailing request and return its token.
	 *
	 * Kept for Fair Form before #2951, which creates the token and sends the
	 * email by itself. Everything else uses {@see MailingRequests}.
	 *
	 * @param int        $participant_id      Participant ID.
	 * @param array|null $pending_preferences Weekly choices to apply when the token confirms.
	 * @return EmailConfirmationToken|null Created token, or null for a current subscriber or on failure.
	 */
	public function create_token( $participant_id, $pending_preferences = null ) {
		return ( new MailingRequests() )->request_link( (int) $participant_id, MailingRequests::weekly_choices( $pending_preferences ) );
	}

	/**
	 * Create a token, replacing the participant's earlier one.
	 *
	 * @param int         $participant_id   Participant ID.
	 * @param array       $preferences      Choices to apply only when this token confirms.
	 * @param string      $request_revision Mailing request it confirms; empty when it confirms none.
	 * @param string|null $not_after        Latest expiry (UTC): a token never outlives its request.
	 * @return EmailConfirmationToken|null Created token or null on failure.
	 */
	public function issue( int $participant_id, array $preferences, string $request_revision = '', ?string $not_after = null ) {
		$this->delete_by_participant_id( $participant_id );

		$expires_at = gmdate( 'Y-m-d H:i:s', time() + ( self::EXPIRATION_HOURS * 60 * 60 ) );

		$token = new EmailConfirmationToken(
			array(
				'participant_id'      => $participant_id,
				'token'               => wp_generate_password( 32, false ),
				'expires_at'          => null === $not_after ? $expires_at : min( $expires_at, $not_after ),
				'pending_preferences' => $preferences,
				'request_revision'    => $request_revision,
			)
		);

		return $token->save() ? $token : null;
	}

	/**
	 * Delete token by participant ID.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool Success.
	 */
	public function delete_by_participant_id( $participant_id ) {
		global $wpdb;

		$table_name = $this->get_table_name();

		return $wpdb->delete(
			$table_name,
			array( 'participant_id' => $participant_id ),
			array( '%d' )
		) !== false;
	}

	/**
	 * Delete expired tokens.
	 *
	 * @return int Number of deleted tokens.
	 */
	public function delete_expired() {
		global $wpdb;

		$table_name = $this->get_table_name();
		$now        = current_time( 'mysql', true );

		return $wpdb->query(
			$wpdb->prepare(
				'DELETE FROM %i WHERE expires_at < %s',
				$table_name,
				$now
			)
		);
	}
}
