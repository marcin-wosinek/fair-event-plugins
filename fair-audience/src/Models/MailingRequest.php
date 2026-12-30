<?php
/**
 * Mailing Request Model
 *
 * @package FairAudience
 */

namespace FairAudience\Models;

defined( 'WPINC' ) || die;

/**
 * A participant's request to join the mailing: pending, or ended with an
 * outcome.
 *
 * A request asks for permission and never is one: the participant's
 * `email_profile` stays as it was until the emailed link confirms it.
 */
class MailingRequest {

	/**
	 * The emailed link confirmed it.
	 */
	const OUTCOME_CONFIRMED = 'confirmed';

	/**
	 * Permission was granted another way meanwhile.
	 */
	const OUTCOME_GRANTED = 'granted';

	/**
	 * The participant or an organizer chose against the mailing.
	 */
	const OUTCOME_CANCELLED = 'cancelled';

	/**
	 * Nobody confirmed it in time.
	 */
	const OUTCOME_EXPIRED = 'expired';

	/**
	 * Participant ID; a participant has at most one request.
	 *
	 * @var int
	 */
	public $participant_id;

	/**
	 * Random identifier of this request. A confirmation link carries it, so
	 * a link of an earlier request stops working.
	 *
	 * @var string
	 */
	public $revision;

	/**
	 * Where the participant asked, for organizers.
	 *
	 * @var string
	 */
	public $source;

	/**
	 * Weekly choices (`weekly_summary`, `feed_ids`) and announcement
	 * categories (`category_ids`) waiting on the confirmation.
	 *
	 * @var array
	 */
	public $preferences;

	/**
	 * Whether the request came with an audience import and never expires.
	 *
	 * @var bool
	 */
	public $import_protected;

	/**
	 * When the participant asked last (UTC).
	 *
	 * @var string
	 */
	public $requested_at;

	/**
	 * When the request expires (UTC); null for a protected import.
	 *
	 * @var string|null
	 */
	public $expires_at;

	/**
	 * How the request ended, one of the OUTCOME_* constants; null while it
	 * is pending.
	 *
	 * @var string|null
	 */
	public $outcome;

	/**
	 * Constructor.
	 *
	 * @param array $data Column values.
	 */
	public function __construct( array $data ) {
		$preferences = $data['preferences'] ?? array();
		if ( is_string( $preferences ) ) {
			$preferences = json_decode( $preferences, true );
		}

		$this->participant_id   = (int) ( $data['participant_id'] ?? 0 );
		$this->revision         = (string) ( $data['revision'] ?? '' );
		$this->source           = (string) ( $data['source'] ?? '' );
		$this->preferences      = is_array( $preferences ) ? $preferences : array();
		$this->import_protected = ! empty( $data['import_protected'] );
		$this->requested_at     = (string) ( $data['requested_at'] ?? '' );
		$this->expires_at       = empty( $data['expires_at'] ) ? null : (string) $data['expires_at'];
		$this->outcome          = empty( $data['outcome'] ) ? null : (string) $data['outcome'];
	}

	/**
	 * Whether the request can still be confirmed.
	 *
	 * @return bool
	 */
	public function is_live(): bool {
		return null === $this->outcome && ( null === $this->expires_at || strtotime( $this->expires_at . ' UTC' ) > time() );
	}

	/**
	 * The request as the REST API describes it to organizers.
	 *
	 * @return array{source: string, requested_at: string, expires_at: string|null}
	 */
	public function to_response(): array {
		return array(
			'source'       => $this->source,
			'requested_at' => self::iso( $this->requested_at ),
			'expires_at'   => null === $this->expires_at ? null : self::iso( $this->expires_at ),
		);
	}

	/**
	 * A stored UTC time in ISO 8601.
	 *
	 * @param string $time Stored time.
	 * @return string
	 */
	private static function iso( string $time ): string {
		return str_replace( ' ', 'T', $time ) . 'Z';
	}
}
