<?php
/**
 * Mailing Requests
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Database\ConsentRepository;
use FairAudience\Database\EmailConfirmationTokenRepository;
use FairAudience\Database\MailingRequestRepository;
use FairAudience\Database\ParticipantRepository;
use FairAudience\Models\EmailConfirmationToken;
use FairAudience\Models\EmailConsentLog;
use FairAudience\Models\MailingRequest;
use FairAudience\Models\Participant;

defined( 'WPINC' ) || die;

/**
 * Starts, renews, resends and ends mailing requests, and is the only writer
 * of mailing permission: every change is stored together with its consent log
 * entry.
 *
 * A request is kept apart from permission (`email_profile` on the profile):
 * while it waits, the participant receives exactly what they received
 * before. It lasts a week; each emailed link lasts 48 hours, so an organizer
 * can send another one meanwhile. A request that came with an audience
 * import does not expire.
 *
 * Changes of one participant run one at a time ({@see self::locked()}), so
 * a link opened during a withdrawal cannot bring the permission back.
 *
 * A grant without its log entry is refused. A withdrawal takes effect anyway:
 * its entry is queued on the profile and written later, as it happened.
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
	 * Consent log source of a profile another plugin created with consent.
	 */
	const SOURCE_OTHER_PLUGIN = 'other_plugin';

	/**
	 * Participants whose queued log entries are retried at a time.
	 */
	const RETRY_BATCH = 50;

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
	 * Permission and queued log entries.
	 *
	 * @var ConsentRepository
	 */
	private $consent;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->requests     = new MailingRequestRepository();
		$this->tokens       = new EmailConfirmationTokenRepository();
		$this->participants = new ParticipantRepository();
		$this->consent      = new ConsentRepository();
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
	 * Someone typed a participant's address in a public form and asked for
	 * emails.
	 *
	 * A typed address doesn't prove who is asking, so nothing changes for a
	 * current subscriber: they get the link to their subscription page, and
	 * the submitted choices are dropped. Anyone else gets a confirmation link.
	 *
	 * @param Participant $participant  Participant.
	 * @param string      $source       One of the SOURCE_* constants.
	 * @param array       $weekly       `weekly_summary` and `feed_ids`, when submitted.
	 * @param int[]       $category_ids Mailing categories to apply on confirmation.
	 * @param bool        $weekly_only  Whether marketing emails were declined.
	 * @return bool Whether the request is stored, or not needed.
	 */
	public function ask( Participant $participant, string $source, array $weekly = array(), array $category_ids = array(), bool $weekly_only = false ): bool {
		if ( self::is_subscriber( $participant )
			|| ( $weekly_only && ( new WeeklyFeeds() )->selected( (int) $participant->id ) )
		) {
			EmailService::defer( 'send_manage_subscription_link', array( $participant ) );
			return true;
		}

		$preferences = $weekly;
		if ( $category_ids ) {
			$preferences['category_ids'] = $category_ids;
		}

		$asked = $weekly_only
			? $this->request_weekly_only( $participant, $weekly )
			: $this->request( $participant, $source, $preferences );

		// Categories wait as long as the link does (48 hours).
		if ( $asked && $category_ids ) {
			set_transient( EmailConfirmation::PENDING_CATEGORIES_PREFIX . $participant->id, $category_ids, 48 * HOUR_IN_SECONDS );
		}

		return $asked;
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
	 * Run a change whose database writes are all stored or none.
	 *
	 * The change must not start a transaction of its own: MySQL would commit
	 * this one.
	 *
	 * @param callable $change Change to run; returns success.
	 * @return bool Success.
	 */
	public function transaction( callable $change ): bool {
		global $wpdb;

		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- transaction control.
		$wpdb->query( 'START TRANSACTION' );
		$done = false;
		try {
			$done = $change() && false !== $wpdb->query( 'COMMIT' );
		} finally {
			if ( ! $done ) {
				$wpdb->query( 'ROLLBACK' );
			}
		}
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

		return $done;
	}

	/**
	 * Create a profile together with the log entry of the consent it carries.
	 *
	 * A profile without a mailing choice (`minimal`) needs no entry.
	 * Creating one with an entry starts a transaction, so it must not happen
	 * inside another.
	 *
	 * @param Participant $participant New participant.
	 * @param string      $source      Consent log source.
	 * @param array       $options     {
	 *     Optional.
	 *
	 *     @type array    $log         More consent log fields.
	 *     @type bool     $log_minimal Whether to log a profile without a choice too.
	 *     @type callable $insert      Inserts the participant with related rows; returns success.
	 * }
	 * @return bool Success. On failure nothing is stored.
	 */
	public function create_profile( Participant $participant, string $source, array $options = array() ): bool {
		$insert = $options['insert'] ?? array( $participant, 'insert' );
		$logged = 'minimal' !== $participant->email_profile || ! empty( $options['log_minimal'] );

		// One insert needs no transaction, and starting one would commit that
		// of a caller, such as assigning a ticket to a new participant.
		if ( ! $logged && ! isset( $options['insert'] ) ) {
			return (bool) $insert();
		}

		$created = $this->transaction(
			static function () use ( $participant, $source, $options, $insert, $logged ) {
				if ( ! $insert() || ! $participant->id ) {
					return false;
				}

				return ! $logged
					|| EmailConsentLog::create( self::entry( (int) $participant->id, null, $participant->email_profile, $source, $options['log'] ?? array() ) );
			}
		);

		if ( ! $created ) {
			$participant->id = null;
		}

		return $created;
	}

	/**
	 * Change mailing permission now, log it and settle the pending request.
	 *
	 * Used for every direct grant, withdrawal and decline. Either way the
	 * request ends and its link stops working. Permission that stays the same
	 * is not logged.
	 *
	 * @param int      $participant_id Participant ID.
	 * @param string   $profile        New email profile.
	 * @param string   $source         Consent log source.
	 * @param callable $save           Saves what belongs to the change, within its transaction;
	 *                                 returns success. It can run more than once.
	 * @param array    $options        {
	 *     Optional.
	 *
	 *     @type array       $log      More consent log fields.
	 *     @type string|null $outcome  How the pending request ends, a MailingRequest::OUTCOME_*
	 *                                 constant; null to leave it pending. Follows the new profile
	 *                                 when omitted.
	 *     @type string      $expected Change nothing unless this is the current profile.
	 * }
	 * @return bool|null Success, or null when the current profile is not the expected one.
	 */
	public function change_permission( int $participant_id, string $profile, string $source, callable $save, array $options = array() ): ?bool {
		$changed = $this->locked(
			$participant_id,
			function () use ( $participant_id, $profile, $source, $save, $options ) {
				$saved = $this->change_permission_locked( $participant_id, $profile, $source, $save, $options );
				return null === $saved ? 'unexpected' : ( $saved ? 'changed' : 'failed' );
			}
		);

		return 'unexpected' === $changed ? null : 'changed' === $changed;
	}

	/**
	 * The change of {@see self::change_permission()}, for a caller that
	 * already holds the participant's lock.
	 *
	 * @param int      $participant_id Participant ID.
	 * @param string   $profile        New email profile.
	 * @param string   $source         Consent log source.
	 * @param callable $save           See {@see self::change_permission()}.
	 * @param array    $options        See {@see self::change_permission()}.
	 * @return bool|null See {@see self::change_permission()}.
	 */
	public function change_permission_locked( int $participant_id, string $profile, string $source, callable $save, array $options = array() ): ?bool {
		$before = $this->participants->get_by_id( $participant_id );
		if ( ! $before || ManageSubscriptionPage::is_anonymized( $before ) || ! in_array( $profile, array( 'minimal', 'marketing', 'declined' ), true ) ) {
			return false;
		}
		if ( isset( $options['expected'] ) && $before->email_profile !== $options['expected'] ) {
			return null;
		}

		// Earlier entries go first when they can; otherwise they stay queued.
		$this->record_unlogged( $participant_id );

		if ( ! array_key_exists( 'outcome', $options ) ) {
			$options['outcome'] = 'marketing' === $profile ? MailingRequest::OUTCOME_GRANTED : MailingRequest::OUTCOME_CANCELLED;
		}
		$outcome = $options['outcome'];
		$store   = function ( callable $set_permission ) use ( $participant_id, $save, $outcome ) {
			return $this->transaction(
				function () use ( $participant_id, $save, $outcome, $set_permission ) {
					return $save() && $set_permission() && ( null === $outcome || $this->settle( $participant_id, $outcome ) );
				}
			);
		};
		$set     = function () use ( $participant_id, $profile ) {
			return $this->consent->set_permission( $participant_id, $profile );
		};

		if ( $before->email_profile === $profile ) {
			$stored = $store( $set );
		} else {
			$entry      = self::entry( $participant_id, $before->email_profile, $profile, $source, $options['log'] ?? array() );
			$log_failed = false;
			$stored     = $store(
				static function () use ( $set, $entry, &$log_failed ) {
					if ( ! $set() ) {
						return false;
					}
					$log_failed = ! EmailConsentLog::create( $entry );
					return ! $log_failed;
				}
			);

			if ( $log_failed && ( 'marketing' === $before->email_profile || 'declined' === $profile ) ) {
				$stored = $store(
					function () use ( $participant_id, $profile, $entry ) {
						return $this->consent->set_permission_unlogged( $participant_id, $profile, $entry );
					}
				);
				if ( ! $stored ) {
					$stored = $store( $set );
					if ( $stored ) {
						// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- operators need to see lost consent evidence.
						error_log( 'Fair Audience: a mailing withdrawal took effect, but neither its consent log entry nor a retry could be stored.' );
					}
				}
			}
		}

		if ( $stored && null !== $outcome ) {
			self::forget_waiting_categories( $participant_id );
		}

		return $stored;
	}

	/**
	 * Write a participant's queued log entries. Permission stays as it is.
	 *
	 * Call it inside {@see self::locked()}.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool Whether nothing is queued any more.
	 */
	public function record_unlogged( int $participant_id ): bool {
		$entries = $this->consent->get_unlogged( $participant_id );

		return ! $entries || $this->transaction(
			function () use ( $participant_id, $entries ) {
				foreach ( $entries as $entry ) {
					if ( ! EmailConsentLog::create( array( 'participant_id' => $participant_id ) + $entry ) ) {
						return false;
					}
				}
				return $this->consent->clear_unlogged( $participant_id );
			}
		);
	}

	/**
	 * Retry queued log entries, a batch at a time. Stops at the first
	 * failure: the log cannot be written yet.
	 *
	 * @return void
	 */
	public function retry_unlogged(): void {
		foreach ( $this->consent->get_unlogged_participants( self::RETRY_BATCH ) as $row ) {
			$recorded = $this->locked(
				(int) $row['id'],
				function () use ( $row ) {
					return $this->record_unlogged( (int) $row['id'] ) ? 'recorded' : 'failed';
				}
			);
			if ( 'failed' === $recorded ) {
				return;
			}
		}
	}

	/**
	 * End a pending request with its link. A link that carries only weekly
	 * choices is kept.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $outcome        One of the MailingRequest::OUTCOME_* constants.
	 * @return bool Success, also when nothing was pending.
	 */
	private function settle( int $participant_id, string $outcome ): bool {
		$token = $this->tokens->get_by_participant_id( $participant_id );
		if ( $token && ! self::is_weekly_only( $token->pending_preferences ) && ! $token->delete() ) {
			return false;
		}

		return $this->requests->resolve( $participant_id, $outcome );
	}

	/**
	 * Delete the request and links of a deleted or anonymized participant.
	 *
	 * Call it inside {@see self::locked()} and {@see self::transaction()},
	 * then {@see self::forget_waiting_categories()} once that is stored.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool Success.
	 */
	public function forget( int $participant_id ): bool {
		return $this->requests->delete( $participant_id ) && $this->tokens->delete_by_participant_id( $participant_id );
	}

	/**
	 * Drop the announcement categories that waited for a confirmation.
	 *
	 * @param int $participant_id Participant ID.
	 * @return void
	 */
	public static function forget_waiting_categories( int $participant_id ): void {
		delete_transient( EmailConfirmation::PENDING_CATEGORIES_PREFIX . $participant_id );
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
	 * Consent log fields of a change that happens now, by the current user.
	 *
	 * @param int         $participant_id Participant ID.
	 * @param string|null $old_profile    Email profile before; null for a new profile.
	 * @param string      $new_profile    Email profile after.
	 * @param string      $source         Source.
	 * @param array       $fields         More log fields.
	 * @return array
	 */
	private static function entry( int $participant_id, ?string $old_profile, string $new_profile, string $source, array $fields ): array {
		return array(
			'participant_id' => $participant_id,
			'old_profile'    => $old_profile,
			'new_profile'    => $new_profile,
			'source'         => $source,
			'created_at'     => gmdate( 'Y-m-d H:i:s' ),
		) + $fields + array( 'performed_by' => get_current_user_id() );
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
