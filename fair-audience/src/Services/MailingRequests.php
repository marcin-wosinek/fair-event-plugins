<?php
/**
 * Mailing Requests
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Database\EmailConfirmationTokenRepository;
use FairAudience\Database\MailingRequestRepository;
use FairAudience\Database\ParticipantRepository;
use FairAudience\Models\EmailConfirmationToken;
use FairAudience\Models\EmailConsentLog;
use FairAudience\Models\MailingRequest;
use FairAudience\Models\Participant;

defined( 'WPINC' ) || die;

/**
 * Starts, renews, resends, cancels and expires mailing requests, and records
 * the permission changes that settle them.
 *
 * A request is kept apart from permission (`email_profile` on the profile):
 * while it waits, the participant receives exactly what they received
 * before. It lasts a week; each emailed link lasts 48 hours, so an organizer
 * can send another one meanwhile. A request that came with an audience
 * import does not expire.
 *
 * Changes of one participant run one at a time ({@see self::locked()}), so
 * a link opened during a withdrawal cannot bring the permission back.
 */
class MailingRequests {

	/**
	 * Seconds a request lasts after the participant last asked.
	 */
	const LIFETIME = WEEK_IN_SECONDS;

	/**
	 * Seconds to wait for another change of the same participant.
	 */
	const LOCK_TIMEOUT = 5;

	const SOURCE_CHECKOUT        = 'checkout';
	const SOURCE_AUDIENCE_SIGNUP = 'audience_signup';
	const SOURCE_MAILING_SIGNUP  = 'mailing_signup';
	const SOURCE_FAIR_FORM       = 'fair_form';
	const SOURCE_IMPORT          = 'csv_import';
	const SOURCE_UPGRADE         = 'upgrade';

	/**
	 * Mailing request repository.
	 *
	 * @var MailingRequestRepository
	 */
	private $requests;

	/**
	 * Confirmation token repository.
	 *
	 * @var EmailConfirmationTokenRepository
	 */
	private $tokens;

	/**
	 * Participant repository.
	 *
	 * @var ParticipantRepository
	 */
	private $participants;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->requests     = new MailingRequestRepository();
		$this->tokens       = new EmailConfirmationTokenRepository();
		$this->participants = new ParticipantRepository();
	}

	/**
	 * Whether a participant currently has mailing permission.
	 *
	 * @param Participant $participant Participant.
	 * @return bool
	 */
	public static function is_subscriber( Participant $participant ): bool {
		return 'marketing' === $participant->email_profile && 'confirmed' === $participant->status;
	}

	/**
	 * Run a change while no other change of the same participant runs.
	 *
	 * @param int      $participant_id Participant ID.
	 * @param callable $change         Change to run; must not return false.
	 * @return mixed What the change returned, or false when the lock was not free in time.
	 */
	public function locked( int $participant_id, callable $change ) {
		global $wpdb;

		$lock = 'fair_audience_mailing_' . substr( hash( 'sha256', $wpdb->prefix . $participant_id ), 0, 32 );

		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- named lock.
		if ( '1' !== (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', $lock, self::LOCK_TIMEOUT ) ) ) {
			return false;
		}

		try {
			return $change();
		} finally {
			$wpdb->query( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock ) );
		}
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
	}

	/**
	 * A participant asked for the mailing: start or renew their request and
	 * email a confirmation link.
	 *
	 * Nothing happens for a current subscriber. When the link cannot be
	 * created or delivered, the request stays, and an organizer can resend.
	 *
	 * @param Participant $participant Participant.
	 * @param string      $source      One of the SOURCE_* constants.
	 * @param array       $preferences `weekly_summary`, `feed_ids` and `category_ids` to apply on
	 *                                 confirmation; an omitted one keeps what already waited.
	 * @return bool Whether the request is stored, or not needed.
	 */
	public function request( Participant $participant, string $source, array $preferences = array() ): bool {
		$token  = null;
		$stored = $this->locked(
			(int) $participant->id,
			function () use ( $participant, $source, $preferences, &$token ) {
				$current = $this->participants->get_by_id( (int) $participant->id );
				if ( $current && self::is_subscriber( $current ) ) {
					return 'subscribed';
				}
				$request = $current ? $this->store( (int) $current->id, $source, $preferences ) : null;
				$token   = $request ? $this->issue_link( $request ) : null;
				return $request ? 'requested' : 'failed';
			}
		);

		if ( $token ) {
			EmailService::defer( 'send_confirmation_email', array( $participant, $token->token ) );
		}

		return in_array( $stored, array( 'subscribed', 'requested' ), true );
	}

	/**
	 * Email a link that applies only weekly choices and grants nothing else.
	 *
	 * A pending request stays, but its earlier link is replaced.
	 *
	 * @param Participant $participant Participant.
	 * @param array       $preferences `weekly_summary` and `feed_ids`.
	 * @return bool Whether the link was created.
	 */
	public function request_weekly_only( Participant $participant, array $preferences ): bool {
		$token = $this->locked(
			(int) $participant->id,
			function () use ( $participant, $preferences ) {
				$weekly              = self::weekly_choices( $preferences );
				$weekly['marketing'] = false;
				return $this->tokens->issue( (int) $participant->id, $weekly );
			}
		);

		if ( ! $token ) {
			return false;
		}

		EmailService::defer( 'send_confirmation_email', array( $participant, $token->token ) );
		return true;
	}

	/**
	 * Record a request without a link, for a plugin that marks a profile
	 * pending by itself (Fair Form before #2951).
	 *
	 * @param int $participant_id Participant ID.
	 * @return void
	 */
	public function capture( int $participant_id ): void {
		$this->locked(
			$participant_id,
			function () use ( $participant_id ) {
				$current = $this->participants->get_by_id( $participant_id );
				return $current && ! self::is_subscriber( $current ) && $this->store( $participant_id, self::SOURCE_FAIR_FORM, array() ) ? 'requested' : 'skipped';
			}
		);
	}

	/**
	 * Start or renew a request and return its link, for a plugin that sends
	 * the confirmation email by itself (Fair Form before #2951).
	 *
	 * @param int   $participant_id Participant ID.
	 * @param array $preferences    Weekly choices to apply on confirmation.
	 * @return EmailConfirmationToken|null Null for a subscriber or an unknown participant, or on failure.
	 */
	public function request_link( int $participant_id, array $preferences = array() ): ?EmailConfirmationToken {
		$token = $this->locked(
			$participant_id,
			function () use ( $participant_id, $preferences ) {
				$current = $this->participants->get_by_id( $participant_id );
				$request = $current && ! self::is_subscriber( $current ) ? $this->store( $participant_id, self::SOURCE_FAIR_FORM, $preferences ) : null;
				return $request ? $this->issue_link( $request ) : null;
			}
		);

		return $token ? $token : null;
	}

	/**
	 * Replace the link of a pending request. The request keeps its deadline.
	 *
	 * @param int $participant_id Participant ID.
	 * @return EmailConfirmationToken|null Null when nothing is pending, or on failure.
	 */
	public function renew_link( int $participant_id ): ?EmailConfirmationToken {
		$token = $this->locked(
			$participant_id,
			function () use ( $participant_id ) {
				$request = $this->requests->get( $participant_id );
				return $request ? $this->issue_link( $request ) : null;
			}
		);

		return $token ? $token : null;
	}

	/**
	 * Record a request brought by an audience import. It sends nothing and
	 * does not expire.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool Success.
	 */
	public function import( int $participant_id ): bool {
		return $this->requests->save(
			new MailingRequest(
				array(
					'participant_id'   => $participant_id,
					'revision'         => self::new_revision(),
					'source'           => self::SOURCE_IMPORT,
					'import_protected' => true,
					'requested_at'     => gmdate( 'Y-m-d H:i:s' ),
				)
			)
		);
	}

	/**
	 * A participant's pending request.
	 *
	 * @param int $participant_id Participant ID.
	 * @return MailingRequest|null
	 */
	public function pending( int $participant_id ): ?MailingRequest {
		return $this->requests->get( $participant_id );
	}

	/**
	 * Change mailing permission now, and settle the pending request.
	 *
	 * Used for every direct grant, withdrawal and decline. Granting makes
	 * the request obsolete; anything else cancels it. Either way its link
	 * stops working. The change is logged when permission really changed.
	 *
	 * @param int      $participant_id Participant ID.
	 * @param string   $profile        New email profile.
	 * @param string   $source         Consent log source.
	 * @param callable $save           Saves the participant with that profile; returns success.
	 * @param array    $log            More consent log fields.
	 * @return bool Success.
	 */
	public function change_permission( int $participant_id, string $profile, string $source, callable $save, array $log = array() ): bool {
		return 'changed' === $this->locked(
			$participant_id,
			function () use ( $participant_id, $profile, $source, $save, $log ) {
				$before = $this->participants->get_by_id( $participant_id );
				if ( ! $before || ! $save() ) {
					return 'failed';
				}

				if ( $before->email_profile !== $profile ) {
					self::log( $participant_id, $before->email_profile, $profile, $source, $log );
				}

				return $this->cancel( $participant_id ) ? 'changed' : 'failed';
			}
		);
	}

	/**
	 * Cancel a pending request with its link and waiting categories. A link
	 * that carries only weekly choices is kept.
	 *
	 * Call it inside {@see self::locked()}.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool Success, also when nothing was pending.
	 */
	public function cancel( int $participant_id ): bool {
		$token = $this->tokens->get_by_participant_id( $participant_id );
		if ( $token && ! self::is_weekly_only( $token->pending_preferences ) && ! $token->delete() ) {
			return false;
		}

		delete_transient( EmailConfirmation::PENDING_CATEGORIES_PREFIX . $participant_id );

		return $this->requests->delete( $participant_id );
	}

	/**
	 * Delete everything pending for a deleted or anonymized participant.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool Success.
	 */
	public function forget( int $participant_id ): bool {
		$cancelled = $this->cancel( $participant_id );

		return $this->tokens->delete_by_participant_id( $participant_id ) && $cancelled;
	}

	/**
	 * Whether a link's choices are weekly ones only.
	 *
	 * @param array|null $preferences Token's pending preferences.
	 * @return bool
	 */
	public static function is_weekly_only( $preferences ): bool {
		return is_array( $preferences ) && false === ( $preferences['marketing'] ?? null );
	}

	/**
	 * Add a permission change to the consent log.
	 *
	 * @param int         $participant_id Participant ID.
	 * @param string|null $old_profile    Email profile before.
	 * @param string      $new_profile    Email profile after.
	 * @param string      $source         Source.
	 * @param array       $fields         More log fields.
	 * @return void
	 */
	public static function log( int $participant_id, $old_profile, string $new_profile, string $source, array $fields = array() ): void {
		EmailConsentLog::create(
			array_merge(
				$fields,
				array(
					'participant_id' => $participant_id,
					'old_profile'    => $old_profile,
					'new_profile'    => $new_profile,
					'source'         => $source,
				)
			)
		);
	}

	/**
	 * A new request identifier.
	 *
	 * @return string 32 characters.
	 */
	public static function new_revision(): string {
		return wp_generate_password( 32, false );
	}

	/**
	 * Weekly choices among submitted or stored preferences.
	 *
	 * @param array|null $preferences Preferences.
	 * @return array `weekly_summary` and/or `feed_ids`.
	 */
	public static function weekly_choices( $preferences ): array {
		return array_intersect_key( is_array( $preferences ) ? $preferences : array(), array_flip( array( 'weekly_summary', 'feed_ids' ) ) );
	}

	/**
	 * Store a new or renewed request. Choices that already waited are kept
	 * unless this request brings its own, and so is import protection.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $source         Source.
	 * @param array  $preferences    Choices of this request.
	 * @return MailingRequest|null Null on failure.
	 */
	private function store( int $participant_id, string $source, array $preferences ): ?MailingRequest {
		$earlier = $this->requests->get( $participant_id );
		$token   = $this->tokens->get_by_participant_id( $participant_id );
		$waiting = array_merge(
			$earlier ? $earlier->preferences : array(),
			$token && ! $token->is_expired() ? self::weekly_choices( $token->pending_preferences ) : array()
		);

		$protected = $earlier && $earlier->import_protected;
		$request   = new MailingRequest(
			array(
				'participant_id'   => $participant_id,
				'revision'         => self::new_revision(),
				'source'           => $source,
				'preferences'      => array_merge( $waiting, $preferences ),
				'import_protected' => $protected,
				'requested_at'     => gmdate( 'Y-m-d H:i:s' ),
				'expires_at'       => $protected ? null : gmdate( 'Y-m-d H:i:s', time() + self::LIFETIME ),
			)
		);

		return $this->requests->save( $request ) ? $request : null;
	}

	/**
	 * Create the link that confirms a request, in place of any earlier link.
	 *
	 * @param MailingRequest $request Request.
	 * @return EmailConfirmationToken|null Null on failure.
	 */
	private function issue_link( MailingRequest $request ): ?EmailConfirmationToken {
		$preferences              = self::weekly_choices( $request->preferences );
		$preferences['marketing'] = true;

		return $this->tokens->issue( $request->participant_id, $preferences, $request->revision, $request->expires_at );
	}
}
