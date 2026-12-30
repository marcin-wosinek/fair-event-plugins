<?php
/**
 * Email Confirmation Token Model
 *
 * @package FairAudience
 */

namespace FairAudience\Models;

defined( 'WPINC' ) || die;

/**
 * Email confirmation token model.
 */
class EmailConfirmationToken {

	/**
	 * Token ID.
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
	 * Token string.
	 *
	 * @var string
	 */
	public $token;

	/**
	 * Expiration timestamp.
	 *
	 * @var string
	 */
	public $expires_at;

	/**
	 * Preferences submitted with the signup, applied only when this token
	 * confirms the email address. Null when there are none.
	 *
	 * @var array|null
	 */
	public $pending_preferences;

	/**
	 * Revision of the mailing request this token confirms; empty when it
	 * confirms none.
	 *
	 * @var string
	 */
	public $request_revision;

	/**
	 * Created timestamp.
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
		$this->id                  = isset( $data['id'] ) ? (int) $data['id'] : null;
		$this->participant_id      = isset( $data['participant_id'] ) ? (int) $data['participant_id'] : 0;
		$this->token               = isset( $data['token'] ) ? $data['token'] : '';
		$this->expires_at          = isset( $data['expires_at'] ) ? $data['expires_at'] : '';
		$this->pending_preferences = self::decode_preferences( $data['pending_preferences'] ?? null );
		$this->request_revision    = isset( $data['request_revision'] ) ? (string) $data['request_revision'] : '';
		$this->created_at          = isset( $data['created_at'] ) ? $data['created_at'] : '';
	}

	/**
	 * Decode stored pending preferences.
	 *
	 * @param mixed $value Array, JSON string or null.
	 * @return array|null
	 */
	private static function decode_preferences( $value ) {
		if ( is_array( $value ) ) {
			return $value;
		}
		if ( ! is_string( $value ) || '' === $value ) {
			return null;
		}
		$decoded = json_decode( $value, true );

		return is_array( $decoded ) ? $decoded : null;
	}

	/**
	 * Check if token is expired.
	 *
	 * @return bool True if expired.
	 */
	public function is_expired() {
		if ( empty( $this->expires_at ) ) {
			return true;
		}

		$expires = strtotime( $this->expires_at . ' UTC' );
		return $expires < time();
	}

	/**
	 * Save to database.
	 *
	 * @return bool Success.
	 */
	public function save() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_audience_email_confirmation_tokens';

		// Validate required fields.
		if ( empty( $this->participant_id ) || empty( $this->token ) || empty( $this->expires_at ) ) {
			return false;
		}

		$data = array(
			'participant_id'      => $this->participant_id,
			'token'               => $this->token,
			'expires_at'          => $this->expires_at,
			'pending_preferences' => is_array( $this->pending_preferences ) ? wp_json_encode( $this->pending_preferences ) : null,
			'request_revision'    => (string) $this->request_revision,
		);

		$format = array( '%d', '%s', '%s', '%s', '%s' );

		if ( $this->id ) {
			// Update existing.
			$result = $wpdb->update(
				$table_name,
				$data,
				array( 'id' => $this->id ),
				$format,
				array( '%d' )
			);
		} else {
			// Insert new.
			$result = $wpdb->insert( $table_name, $data, $format );
			if ( $result ) {
				$this->id = $wpdb->insert_id;
			}
		}

		return $result !== false;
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

		$table_name = $wpdb->prefix . 'fair_audience_email_confirmation_tokens';

		return $wpdb->delete(
			$table_name,
			array( 'id' => $this->id ),
			array( '%d' )
		) !== false;
	}
}
