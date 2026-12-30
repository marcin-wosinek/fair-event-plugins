<?php
/**
 * Email Confirmation
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Database\EmailConfirmationTokenRepository;
use FairAudience\Database\ParticipantCategoryRepository;
use FairAudience\Database\ParticipantRepository;
use FairAudience\Models\MailingRequest;

defined( 'WPINC' ) || die;

/**
 * Confirms a mailing-list signup from the token its confirmation email
 * carries, for both the REST endpoint and the emailed link's page.
 *
 * The weekly preferences and announcement categories submitted with the
 * signup apply here. Confirming proves the participant owns the address;
 * it grants mailing permission only when the token belongs to the
 * participant's current mailing request ({@see MailingRequests}). A token
 * for weekly choices only (`marketing` false) grants none, and any other
 * token is refused. Everything is stored together, the consent log entry
 * and the use of the token included, so a failure changes nothing and leaves
 * the link working for another try.
 */
class EmailConfirmation {

	const CONFIRMED             = 'confirmed';
	const ALREADY_CONFIRMED     = 'already_confirmed';
	const INVALID_TOKEN         = 'invalid_token';
	const TOKEN_EXPIRED         = 'token_expired';
	const PARTICIPANT_NOT_FOUND = 'participant_not_found';
	const UPDATE_FAILED         = 'update_failed';

	/**
	 * Prefix of the transient holding a signup's pending category IDs.
	 */
	const PENDING_CATEGORIES_PREFIX = 'fair_audience_pending_cats_';

	/**
	 * Token lookup by token string.
	 *
	 * @var callable
	 */
	private $find_token;

	/**
	 * Participant lookup by ID.
	 *
	 * @var callable
	 */
	private $find_participant;

	/**
	 * Weekly email feeds, created when first needed.
	 *
	 * @var WeeklyFeeds|null
	 */
	private $weekly_feeds;

	/**
	 * Participant category repository, created when first needed.
	 *
	 * @var ParticipantCategoryRepository|object|null
	 */
	private $categories;

	/**
	 * Starts the confirmed participant's audience session.
	 *
	 * @var callable
	 */
	private $start_session;

	/**
	 * Mailing requests.
	 *
	 * @var MailingRequests|object
	 */
	private $requests;

	/**
	 * Constructor.
	 *
	 * @param callable|null    $find_token       Token lookup by token string; defaults to the repository.
	 * @param callable|null    $find_participant Participant lookup by ID; defaults to the repository.
	 * @param WeeklyFeeds|null $weekly_feeds     Weekly email feeds; defaults to Fair Events' feeds.
	 * @param object|null      $categories       Participant category repository.
	 * @param callable|null    $start_session    Audience session start; defaults to AudienceSession::set().
	 * @param object|null      $requests         Mailing requests; defaults to the service.
	 */
	public function __construct( ?callable $find_token = null, ?callable $find_participant = null, ?WeeklyFeeds $weekly_feeds = null, $categories = null, ?callable $start_session = null, $requests = null ) {
		$this->find_token       = $find_token ?? static function ( $token ) {
			return ( new EmailConfirmationTokenRepository() )->get_by_token( $token );
		};
		$this->find_participant = $find_participant ?? static function ( $participant_id ) {
			return ( new ParticipantRepository() )->get_by_id( $participant_id );
		};
		$this->weekly_feeds     = $weekly_feeds;
		$this->categories       = $categories;
		$this->start_session    = $start_session ?? array( AudienceSession::class, 'set' );
		$this->requests         = $requests ?? new MailingRequests();
	}

	/**
	 * Confirm the signup a token belongs to.
	 *
	 * A participant confirmed some other way still gets the preferences
	 * submitted with the token: the link proves they own the address. It
	 * counts as already confirmed only when the link brought nothing new.
	 *
	 * @param string $token Token from the confirmation link.
	 * @return string One of the outcome constants.
	 */
	public function confirm( string $token ): string {
		$confirmation = '' === $token ? null : call_user_func( $this->find_token, $token );

		if ( ! $confirmation ) {
			return self::INVALID_TOKEN;
		}

		// Read again under the lock: a withdrawal may have just cancelled it.
		$outcome = $this->requests->locked(
			(int) $confirmation->participant_id,
			function () use ( $token ) {
				$confirmation = call_user_func( $this->find_token, $token );
				return $confirmation ? $this->apply( $confirmation ) : self::INVALID_TOKEN;
			}
		);

		return is_string( $outcome ) ? $outcome : self::UPDATE_FAILED;
	}

	/**
	 * Apply what a stored token confirms.
	 *
	 * @param object $confirmation Token.
	 * @return string One of the outcome constants.
	 */
	private function apply( $confirmation ): string {
		if ( $confirmation->is_expired() ) {
			$confirmation->delete();
			return self::TOKEN_EXPIRED;
		}

		$participant = call_user_func( $this->find_participant, $confirmation->participant_id );

		if ( ! $participant ) {
			// Clean up the orphaned token.
			$confirmation->delete();
			return self::PARTICIPANT_NOT_FOUND;
		}

		$preferences = is_array( $confirmation->pending_preferences ) ? $confirmation->pending_preferences : array();
		$request     = null;

		if ( ! MailingRequests::is_weekly_only( $preferences ) ) {
			$request = $this->requests->pending( (int) $participant->id );
			if ( ! $request || '' === $request->revision || ! hash_equals( $request->revision, (string) $confirmation->request_revision ) ) {
				// The request was cancelled, renewed or answered since.
				$confirmation->delete();
				return self::INVALID_TOKEN;
			}
		}

		$transient_key      = self::PENDING_CATEGORIES_PREFIX . $participant->id;
		$pending_categories = get_transient( $transient_key );
		if ( ! is_array( $pending_categories ) ) {
			$pending_categories = $request ? ( $request->preferences['category_ids'] ?? array() ) : array();
		}
		$was_subscribed = MailingRequests::is_subscriber( $participant );

		$weekly = MailingRequests::weekly_choices( $preferences );
		$save   = function () use ( $participant, $confirmation, $weekly, $pending_categories ) {
			// Feeds that cannot be chosen any more are left out; none is added.
			if ( $weekly && is_wp_error( $this->weekly_feeds()->apply( $participant, $weekly, false ) ) ) {
				return false;
			}

			$participant->status = 'confirmed';
			return $participant->save()
				&& ( empty( $pending_categories ) || $this->categories()->set_categories( $participant->id, $pending_categories ) )
				&& $confirmation->delete();
		};

		$saved = $request
			? $this->requests->change_permission_locked( (int) $participant->id, 'marketing', 'email_confirmation', $save, array( 'outcome' => MailingRequest::OUTCOME_CONFIRMED ) )
			: $this->requests->transaction( $save );
		if ( ! $saved ) {
			return self::UPDATE_FAILED;
		}

		delete_transient( $transient_key );

		call_user_func( $this->start_session, (int) $participant->id );

		return $was_subscribed && ! $weekly && empty( $pending_categories ) ? self::ALREADY_CONFIRMED : self::CONFIRMED;
	}

	/**
	 * Weekly email feeds, created when first needed.
	 *
	 * @return WeeklyFeeds
	 */
	private function weekly_feeds(): WeeklyFeeds {
		if ( null === $this->weekly_feeds ) {
			$this->weekly_feeds = new WeeklyFeeds();
		}

		return $this->weekly_feeds;
	}

	/**
	 * Participant category repository, created when first needed.
	 *
	 * @return ParticipantCategoryRepository|object
	 */
	private function categories() {
		if ( null === $this->categories ) {
			$this->categories = new ParticipantCategoryRepository();
		}

		return $this->categories;
	}
}
