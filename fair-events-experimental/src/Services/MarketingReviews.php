<?php
/**
 * Team feedback on marketing workflow revisions.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Core\Plugin;
use FairEventsExperimental\Frontend\MarketingOccasionPage;
use FairEventsExperimental\Frontend\MarketingReviewPage;
use FairEventsExperimental\Models\MarketingOccasionRepository;
use FairEventsExperimental\Models\MarketingReviewRepository;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Models\TeamMemberRepository;
use FairEventsExperimental\Services\MarketingWorkflow\Deliverables;
use FairEventsShared\Helpers\DisplayText;
use WP_Error;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Feedback requests on an event date's marketing work, and the responses
 * of its team (#2631, #2633, revision-scoped since #2733).
 *
 * An organizer selects exact revisions of the date's deliverables (single
 * images, ordered frames, videos with their stills) and members of its team
 * (the series' team for a generated occurrence). Each member gets a
 * personal link carrying a random 256-bit token; only its SHA-256 hash is
 * stored, so a lost link can only be replaced, which revokes it.
 *
 * A reviewer acts as one team member, through one of two entry points:
 *
 * - a personal link: the request's revisions only, while the invitation is
 *   active and the member is on the team;
 * - a signed-in WordPress account linked to the member's profile: every
 *   revision of the event date's deliverables, while the member is on the
 *   team. The page shows the latest revision of each alternative.
 *
 * Both are checked again on every request. Removing a member from the team
 * permanently revokes their invitations to the team's dates, so adding them
 * back does not revive an old link.
 *
 * Responses are comments (each with a client submission key, so a retried
 * request stores one) and one current verdict per member and revision.
 * Revisions never change after they are saved, so feedback always
 * describes the files the reviewer saw, and a new revision starts without
 * feedback.
 *
 * Marketing occasions (#2745) have the same requests on their own
 * revisions, for team members assigned to the occasion. Since #2805 each
 * recipient also gets a personal link, profiles without a WordPress
 * account included; the signed-in occasion review stays available to
 * recipients with a linked account. Removing a member from the occasion
 * ends their links for good, without revoking the invitation, so a
 * signed-in review resumes when they are assigned back and the organizer
 * can issue them a fresh link.
 *
 * Requests made before #2733 named legacy marketing or production assets;
 * the workflow cutover gives them the revisions those assets became
 * ({@see MarketingWorkflow\LegacyMirror}), so their personal links keep
 * working here, production links included.
 */
class MarketingReviews {

	/**
	 * Most revisions in one request.
	 */
	public const MAX_REVISIONS = 100;

	/**
	 * Most recipients of one request.
	 */
	public const MAX_RECIPIENTS = 50;

	/**
	 * Longest comment, in characters.
	 */
	public const MAX_COMMENT_LENGTH = 5000;

	/**
	 * Header carrying a personal link's token.
	 */
	public const TOKEN_HEADER = 'X-Fair-Marketing-Review-Token';

	/**
	 * Accepted verdicts.
	 */
	public const VERDICTS = array( 'approve', 'reject' );

	/**
	 * Storage.
	 *
	 * @var MarketingReviewRepository
	 */
	private $repository;

	/**
	 * Team storage.
	 *
	 * @var TeamMemberRepository
	 */
	private $team;

	/**
	 * Workflow storage.
	 *
	 * @var MarketingWorkflowRepository
	 */
	private $workflow;

	/**
	 * Occasion storage, loaded on first use.
	 *
	 * @var MarketingOccasionRepository|null
	 */
	private $occasion_repository = null;

	/**
	 * Constructor.
	 *
	 * @param MarketingReviewRepository|null   $repository Storage.
	 * @param TeamMemberRepository|null        $team       Team storage.
	 * @param MarketingWorkflowRepository|null $workflow   Workflow storage.
	 */
	public function __construct( $repository = null, $team = null, $workflow = null ) {
		$this->repository = $repository ? $repository : new MarketingReviewRepository();
		$this->team       = $team ? $team : new TeamMemberRepository();
		$this->workflow   = $workflow ? $workflow : new MarketingWorkflowRepository();
	}

	/**
	 * Whether review is available: both the marketing assets and the team
	 * members bundles are on.
	 *
	 * @return bool
	 */
	public static function available() {
		return Plugin::marketing_assets_available() && Plugin::team_members_available();
	}

	/**
	 * Register the lifecycle hooks. They run whatever the bundles, and do
	 * nothing until the tables exist.
	 *
	 * @return void
	 */
	public static function register_lifecycle_hooks() {
		$service = new self();
		add_action( 'fair_events_experimental_team_member_unlinked', array( $service, 'handle_team_member_unlinked' ), 20, 2 );
		// After MarketingAssets removed the date's assets.
		add_action( 'fair_events_event_date_deleted', array( $service, 'handle_event_date_deleted' ), 20, 1 );
		add_action( 'fair_events_experimental_marketing_asset_deleted', array( $service, 'handle_asset_deleted' ), 10, 1 );
	}

	/**
	 * Revoke a removed member's invitations on every date sharing the team.
	 *
	 * @param int $owner_id  Team owner event date ID.
	 * @param int $member_id Removed member ID.
	 * @return void
	 */
	public function handle_team_member_unlinked( $owner_id, $member_id ) {
		global $wpdb;

		if ( ! MarketingReviewRepository::is_installed() ) {
			return;
		}

		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT id FROM %i WHERE id = %d OR ( master_id = %d AND occurrence_type = 'generated' )",
				$wpdb->prefix . 'fair_event_dates',
				(int) $owner_id,
				(int) $owner_id
			)
		);

		$this->repository->revoke_member_on_event_dates( (int) $member_id, array_merge( array( (int) $owner_id ), array_map( 'intval', (array) $ids ) ) );
	}

	/**
	 * Remove a deleted date's requests and the feedback on its assets.
	 *
	 * @param int $event_date_id Deleted event date ID.
	 * @return void
	 */
	public function handle_event_date_deleted( $event_date_id ) {
		if ( MarketingReviewRepository::is_installed() ) {
			$this->repository->delete_for_event_date( (int) $event_date_id );
			$this->repository->delete_orphaned_feedback();
		}
	}

	/**
	 * Remove a deleted asset from requests, with its legacy feedback, and
	 * revisions deleted with its deliverable.
	 *
	 * @param int $asset_id Deleted asset ID.
	 * @return void
	 */
	public function handle_asset_deleted( $asset_id ) {
		unset( $asset_id );
		if ( MarketingReviewRepository::is_installed() ) {
			$this->repository->delete_orphaned_feedback();
			if ( MarketingWorkflowRepository::is_installed() ) {
				$this->repository->delete_orphaned_revisions( MarketingWorkflowRepository::table( MarketingWorkflowRepository::REVISIONS_TABLE ) );
			}
		}
	}

	/**
	 * Whether a legacy asset version's files are fixed: it was sent for
	 * review or received feedback before #2733, or is used as a production
	 * still. Kept for the Event Content Studio contract.
	 *
	 * @param int $asset_id Asset ID.
	 * @return bool
	 */
	public static function asset_files_locked( $asset_id ) {
		return in_array( (int) $asset_id, self::assets_in_review( array( (int) $asset_id ) ), true );
	}

	/**
	 * Which of the given legacy asset versions have fixed files.
	 *
	 * @param int[] $asset_ids Asset IDs.
	 * @return int[]
	 */
	public static function assets_in_review( array $asset_ids ) {
		$in_review = MarketingReviewRepository::is_installed()
			? ( new MarketingReviewRepository() )->assets_in_review( $asset_ids )
			: array();

		// A version production references shares its files, so they stay
		// as they were when it was added (#2633).
		return array_values( array_unique( array_merge( $in_review, ProductionAssets::referenced_marketing_assets( $asset_ids ) ) ) );
	}

	/**
	 * The organizer's view of a date's requests: each with its revisions and
	 * each recipient's link state, and the team review page.
	 *
	 * @param EventDates $event_date Event date.
	 * @return array `{ reviews, team_review_url }`.
	 */
	public function requests_view( EventDates $event_date ) {
		$reviews    = $this->repository->revision_reviews_for_event_date( (int) $event_date->id );
		$member_ids = array();
		$revisions  = array();
		foreach ( $reviews as $review ) {
			foreach ( $review['invitations'] as $invitation ) {
				$member_ids[] = $invitation['member_id'];
			}
			$revisions = array_merge( $revisions, $review['revision_ids'] );
		}
		$names = $this->team->names_for( array_values( array_unique( $member_ids ) ) );
		$known = array_keys( $this->date_revisions( $event_date, $revisions ) );

		$team = array();
		foreach ( MarketingAssets::team( $event_date ) as $member ) {
			$team[ (int) $member['id'] ] = true;
		}

		$out = array();
		foreach ( $reviews as $review ) {
			$invitations = array();
			foreach ( $review['invitations'] as $invitation ) {
				$invitations[] = array(
					'id'           => $invitation['id'],
					'member_id'    => $invitation['member_id'],
					'member'       => self::member_label( $names, $invitation['member_id'] ),
					'on_team'      => isset( $team[ $invitation['member_id'] ] ),
					'active'       => null === $invitation['revoked_at'],
					'link_retired' => $invitation['link_retired'],
					'created_at'   => self::utc( $invitation['created_at'] ),
					'revoked_at'   => $invitation['revoked_at'] ? self::utc( $invitation['revoked_at'] ) : null,
				);
			}
			$out[] = array(
				'id'           => $review['id'],
				'created_at'   => self::utc( $review['created_at'] ),
				'revision_ids' => array_values( array_intersect( $review['revision_ids'], $known ) ),
				'invitations'  => $invitations,
			);
		}

		return array(
			'reviews'         => $out,
			'team_review_url' => MarketingReviewPage::url( (int) $event_date->id ),
		);
	}

	/**
	 * Create a request with one invitation per recipient, atomically.
	 *
	 * @param EventDates $event_date   Event date.
	 * @param mixed      $revision_ids Selected revisions.
	 * @param mixed      $member_ids   Recipients.
	 * @return array|WP_Error `{ review, links }`; each link's URL is only
	 *                        returned here.
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	public function create_review( EventDates $event_date, $revision_ids, $member_ids ) {
		global $wpdb;

		$revision_ids = self::id_list( $revision_ids );
		$member_ids   = self::id_list( $member_ids );
		$errors       = self::request_shape_errors( $revision_ids, $member_ids );
		if ( $errors ) {
			return self::invalid( $errors );
		}

		$wpdb->query( 'START TRANSACTION' );
		try {
			$result = $this->create_locked( $event_date, $revision_ids, $member_ids );
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}
		if ( is_wp_error( $result ) ) {
			$wpdb->query( 'ROLLBACK' );
			return $result;
		}
		$wpdb->query( 'COMMIT' );

		$view = $this->requests_view( $event_date );
		foreach ( $view['reviews'] as $review ) {
			if ( $review['id'] === $result['review_id'] ) {
				return array(
					'review' => $review,
					'links'  => $result['links'],
				);
			}
		}
		return self::save_failed();
	}

	/**
	 * Errors in the size of a request: at least one revision and one
	 * recipient, within the limits.
	 *
	 * @param int[] $revision_ids Revision IDs.
	 * @param int[] $member_ids   Member IDs.
	 * @return array Errors by field.
	 */
	private static function request_shape_errors( array $revision_ids, array $member_ids ) {
		$errors = array();
		if ( ! $revision_ids ) {
			$errors['revision_ids'] = __( 'Select at least one revision.', 'fair-events-experimental' );
		} elseif ( count( $revision_ids ) > self::MAX_REVISIONS ) {
			$errors['revision_ids'] = sprintf(
				/* translators: %d: maximum number of revisions */
				__( 'A request can include up to %d revisions.', 'fair-events-experimental' ),
				self::MAX_REVISIONS
			);
		}
		if ( ! $member_ids ) {
			$errors['member_ids'] = __( 'Select at least one team member.', 'fair-events-experimental' );
		} elseif ( count( $member_ids ) > self::MAX_RECIPIENTS ) {
			$errors['member_ids'] = sprintf(
				/* translators: %d: maximum number of team members */
				__( 'A request can go to up to %d team members.', 'fair-events-experimental' ),
				self::MAX_RECIPIENTS
			);
		}
		return $errors;
	}

	/**
	 * The transactional part of create_review().
	 *
	 * @param EventDates $event_date   Event date.
	 * @param int[]      $revision_ids Revision IDs.
	 * @param int[]      $member_ids   Member IDs.
	 * @return array|WP_Error `{ review_id, links }`.
	 */
	private function create_locked( EventDates $event_date, array $revision_ids, array $member_ids ) {
		$errors = array();
		$found  = $this->date_revisions( $event_date, $revision_ids );
		if ( count( $found ) !== count( $revision_ids ) ) {
			$errors['revision_ids'] = __( 'Some selected revisions are not on this date anymore. Reload the page to see the current work.', 'fair-events-experimental' );
		}

		$owner       = TeamMembership::owner_id( $event_date );
		$not_on_team = array();
		foreach ( $member_ids as $member_id ) {
			if ( ! $this->team->is_on_team( $owner, $member_id, true ) ) {
				$not_on_team[] = $member_id;
			}
		}
		if ( $not_on_team ) {
			$errors['member_ids'] = __( 'Only members of this event\'s team can be asked for feedback. Reload the page to see the current team.', 'fair-events-experimental' );
		}
		if ( $errors ) {
			return self::invalid( $errors );
		}

		$review_id = $this->repository->insert_review( (int) $event_date->id, get_current_user_id(), MarketingReviewRepository::WORKFLOW_DELIVERABLES );
		if ( ! $review_id ) {
			return self::save_failed();
		}
		foreach ( $revision_ids as $revision_id ) {
			if ( ! $this->repository->insert_review_revision( $review_id, $revision_id ) ) {
				return self::save_failed();
			}
		}

		$names = $this->team->names_for( $member_ids );
		$links = array();
		foreach ( $member_ids as $member_id ) {
			$link = $this->issue( $review_id, $member_id );
			if ( is_wp_error( $link ) ) {
				return $link;
			}
			$links[] = array_merge( $link, array( 'member' => self::member_label( $names, $member_id ) ) );
		}

		return array(
			'review_id' => $review_id,
			'links'     => $links,
		);
	}

	/**
	 * Revoke a date's invitation.
	 *
	 * @param EventDates $event_date    Event date.
	 * @param int        $invitation_id Invitation ID.
	 * @return array|WP_Error `{ invitation_id, active }`.
	 */
	public function revoke( EventDates $event_date, $invitation_id ) {
		$invitation = $this->repository->find_invitation( (int) $invitation_id );
		if ( ! self::invitation_of( $invitation, MarketingReviewRepository::OWNER_EVENT_DATE, (int) $event_date->id ) ) {
			return self::invitation_not_found();
		}
		if ( ! $this->repository->revoke_invitation( $invitation['id'] ) ) {
			return self::save_failed();
		}
		return array(
			'invitation_id' => $invitation['id'],
			'active'        => false,
		);
	}

	/**
	 * Replace a date's invitation: revoke it and issue a new link to the
	 * same member for the same request.
	 *
	 * @param EventDates $event_date    Event date.
	 * @param int        $invitation_id Invitation ID.
	 * @return array|WP_Error `{ invitation_id, member_id, member, url, replaced_invitation_id }`.
	 */
	public function replace( EventDates $event_date, $invitation_id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		$invitation = $this->repository->find_invitation( (int) $invitation_id, true );
		if ( ! self::invitation_of( $invitation, MarketingReviewRepository::OWNER_EVENT_DATE, (int) $event_date->id ) ) {
			$wpdb->query( 'ROLLBACK' );
			return self::invitation_not_found();
		}
		if ( ! $this->team->is_on_team( TeamMembership::owner_id( $event_date ), $invitation['member_id'], true ) ) {
			$wpdb->query( 'ROLLBACK' );
			return new WP_Error(
				'marketing_review_member_not_on_team',
				__( 'This person is no longer on the event\'s team, so they cannot get a new link. Add them to the team and send a new request.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}
		if ( ! $this->repository->revoke_invitation( $invitation['id'] ) ) {
			$wpdb->query( 'ROLLBACK' );
			return self::save_failed();
		}
		$link = $this->issue( $invitation['review_id'], $invitation['member_id'] );
		if ( is_wp_error( $link ) ) {
			$wpdb->query( 'ROLLBACK' );
			return $link;
		}
		$wpdb->query( 'COMMIT' );

		$names = $this->team->names_for( array( $invitation['member_id'] ) );
		return array_merge(
			$link,
			array(
				'member'                 => self::member_label( $names, $invitation['member_id'] ),
				'replaced_invitation_id' => $invitation['id'],
			)
		);
	}

	/**
	 * Insert an invitation with a new token.
	 *
	 * @param int $review_id Review ID.
	 * @param int $member_id Member ID.
	 * @return array|WP_Error `{ invitation_id, member_id, url }`.
	 */
	private function issue( $review_id, $member_id ) {
		$token = self::new_token();
		$id    = $this->repository->insert_invitation( $review_id, $member_id, self::hash( $token ) );
		if ( ! $id ) {
			return self::save_failed();
		}
		return array(
			'invitation_id' => $id,
			'member_id'     => (int) $member_id,
			'url'           => MarketingReviewPage::invitation_url( $token ),
		);
	}

	/**
	 * Resolve a personal link's token to the reviewer it acts for. Links of
	 * every request work here, including design and production requests
	 * made before #2733.
	 *
	 * @param string $token Token from the request header.
	 * @return array|WP_Error Reviewer context: `{ event_date, member_id, invitation_id, revision_ids }`.
	 */
	public function invitation_context( $token ) {
		$token = is_string( $token ) ? trim( $token ) : '';
		if ( '' === $token ) {
			return new WP_Error(
				'marketing_review_token_missing',
				__( 'This review link is incomplete. Open the full link you were sent.', 'fair-events-experimental' ),
				array( 'status' => 401 )
			);
		}

		$hash       = preg_match( '/^[A-Za-z0-9_-]{20,128}$/', $token ) ? self::hash( $token ) : null;
		$invitation = $hash ? $this->repository->find_invitation_by_hash( $hash ) : null;
		// A link ended by leaving an occasion's team (#2805).
		if ( ! $invitation && $hash && $this->repository->find_invitation_by_hash( MarketingReviewRepository::RETIRED_LINK_PREFIX . substr( $hash, 0, 56 ) ) ) {
			return self::link_revoked();
		}
		if ( ! $invitation ) {
			return new WP_Error(
				'marketing_review_token_invalid',
				__( 'This review link is not valid. Check that you opened the full link, or ask the organizer for a new one.', 'fair-events-experimental' ),
				array( 'status' => 401 )
			);
		}
		if ( null !== $invitation['revoked_at'] ) {
			return self::link_revoked();
		}
		if ( MarketingReviewRepository::OWNER_OCCASION === $invitation['owner_type'] ) {
			return $this->occasion_invitation_context( $invitation );
		}

		$event_date = EventDates::get_by_id( $invitation['event_date_id'] );
		if ( ! $event_date || ! $this->team->is_on_team( TeamMembership::owner_id( $event_date ), $invitation['member_id'] ) ) {
			return self::link_revoked();
		}

		return array(
			'event_date'    => $event_date,
			'member_id'     => $invitation['member_id'],
			'invitation_id' => $invitation['id'],
			'revision_ids'  => array_keys( $this->date_revisions( $event_date, $this->repository->review_revision_ids( $invitation['review_id'] ) ) ),
		);
	}

	/**
	 * Resolve an active occasion invitation to the reviewer it acts for
	 * (#2805): while Team Members is on, the occasion exists on the
	 * workflow and the recipient is still assigned to it. The scope is the
	 * request's revisions that still belong to the occasion.
	 *
	 * @param array $invitation Active invitation row.
	 * @return array|WP_Error Reviewer context: `{ occasion, member_id, invitation_id, revision_ids }`.
	 */
	private function occasion_invitation_context( array $invitation ) {
		if ( ! MarketingOccasions::member_access_available() ) {
			return self::link_revoked();
		}
		$occasion = $this->occasions()->find( $invitation['event_date_id'] );
		if ( ! $occasion || ! $occasion['workflow'] || ! $this->occasions()->has_member( $occasion['id'], $invitation['member_id'] ) ) {
			return self::link_revoked();
		}

		return array(
			'occasion'      => $occasion,
			'member_id'     => $invitation['member_id'],
			'invitation_id' => $invitation['id'],
			'revision_ids'  => array_keys( $this->owner_revisions( MarketingWorkflowRepository::OWNER_OCCASION, $occasion['id'], $this->repository->review_revision_ids( $invitation['review_id'] ) ) ),
		);
	}

	/**
	 * Resolve the signed-in user to the team member reviewing a date.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array|WP_Error Reviewer context: `{ event_date, member_id, invitation_id: null, revision_ids: null }`;
	 *                        null revision IDs mean every revision of the date.
	 */
	public function member_context( $event_date_id ) {
		$event_date = EventDates::get_by_id( (int) $event_date_id );
		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events-experimental' ),
				array( 'status' => 404 )
			);
		}

		$profile = $this->team->find_by_user( get_current_user_id() );
		if ( ! $profile ) {
			return new WP_Error(
				'marketing_review_no_profile',
				__( 'Your account is not linked to a team member profile. Ask an organizer to link it in Team members, or use the personal link you were sent.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
		}
		if ( ! $this->team->is_on_team( TeamMembership::owner_id( $event_date ), $profile['id'] ) ) {
			return new WP_Error(
				'marketing_review_not_on_team',
				__( 'You are not on this event\'s team, so you cannot review its marketing work.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
		}

		return array(
			'event_date'    => $event_date,
			'member_id'     => (int) $profile['id'],
			'invitation_id' => null,
			'revision_ids'  => null,
		);
	}

	/**
	 * The organizer's view of an occasion's requests (#2745): each with its
	 * revisions and each recipient's link state, and the signed-in review
	 * page.
	 *
	 * @param array $occasion Occasion row.
	 * @return array `{ reviews, team_review_url }`.
	 */
	public function occasion_requests_view( array $occasion ) {
		$reviews    = $this->repository->revision_reviews_for_owner( MarketingReviewRepository::OWNER_OCCASION, (int) $occasion['id'] );
		$member_ids = array();
		$revisions  = array();
		foreach ( $reviews as $review ) {
			foreach ( $review['invitations'] as $invitation ) {
				$member_ids[] = $invitation['member_id'];
			}
			$revisions = array_merge( $revisions, $review['revision_ids'] );
		}
		$names = $this->team->names_for( array_values( array_unique( $member_ids ) ) );
		$known = array_keys( $this->owner_revisions( MarketingWorkflowRepository::OWNER_OCCASION, (int) $occasion['id'], $revisions ) );
		$team  = array_flip( wp_list_pluck( $this->occasions()->members_of( (int) $occasion['id'] ), 'id' ) );

		$out = array();
		foreach ( $reviews as $review ) {
			$invitations = array();
			foreach ( $review['invitations'] as $invitation ) {
				$invitations[] = array(
					'id'           => $invitation['id'],
					'member_id'    => $invitation['member_id'],
					'member'       => self::member_label( $names, $invitation['member_id'] ),
					'on_team'      => isset( $team[ $invitation['member_id'] ] ),
					'active'       => null === $invitation['revoked_at'],
					'link_retired' => $invitation['link_retired'],
					'created_at'   => self::utc( $invitation['created_at'] ),
					'revoked_at'   => $invitation['revoked_at'] ? self::utc( $invitation['revoked_at'] ) : null,
				);
			}
			$out[] = array(
				'id'           => $review['id'],
				'created_at'   => self::utc( $review['created_at'] ),
				'revision_ids' => array_values( array_intersect( $review['revision_ids'], $known ) ),
				'invitations'  => $invitations,
			);
		}

		return array(
			'reviews'         => $out,
			'team_review_url' => MarketingOccasionPage::review_url( (int) $occasion['id'] ),
		);
	}

	/**
	 * Create a request on an occasion's revisions for some of its assigned
	 * members, atomically, with one personal link per recipient (#2805).
	 * Recipients with a linked account can also review signed in.
	 *
	 * @param array $occasion     Occasion row.
	 * @param mixed $revision_ids Selected revisions.
	 * @param mixed $member_ids   Recipients.
	 * @return array|WP_Error `{ review, links, review_url }`; each link's URL
	 *                        is only returned here.
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	public function create_occasion_review( array $occasion, $revision_ids, $member_ids ) {
		global $wpdb;

		$revision_ids = self::id_list( $revision_ids );
		$member_ids   = self::id_list( $member_ids );
		$errors       = self::request_shape_errors( $revision_ids, $member_ids );
		if ( $errors ) {
			return self::invalid( $errors );
		}

		$wpdb->query( 'START TRANSACTION' );
		try {
			$result = $this->create_occasion_locked( $occasion, $revision_ids, $member_ids );
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}
		if ( is_wp_error( $result ) ) {
			$wpdb->query( 'ROLLBACK' );
			return $result;
		}
		$wpdb->query( 'COMMIT' );

		$view = $this->occasion_requests_view( $occasion );
		foreach ( $view['reviews'] as $review ) {
			if ( $review['id'] === $result['review_id'] ) {
				return array(
					'review'     => $review,
					'links'      => $result['links'],
					'review_url' => $view['team_review_url'],
				);
			}
		}
		return self::save_failed();
	}

	/**
	 * The transactional part of create_occasion_review().
	 *
	 * @param array $occasion     Occasion row.
	 * @param int[] $revision_ids Revision IDs.
	 * @param int[] $member_ids   Member IDs.
	 * @return array|WP_Error `{ review_id, links }`.
	 */
	private function create_occasion_locked( array $occasion, array $revision_ids, array $member_ids ) {
		// Serializes with assignment changes, which lock the same row.
		$locked = $this->occasions()->find( (int) $occasion['id'], true );
		if ( ! $locked || ! $locked['workflow'] ) {
			return self::occasion_not_found();
		}

		$errors = array();
		$found  = $this->owner_revisions( MarketingWorkflowRepository::OWNER_OCCASION, (int) $occasion['id'], $revision_ids );
		if ( count( $found ) !== count( $revision_ids ) ) {
			$errors['revision_ids'] = __( 'Some selected revisions are not on this occasion anymore. Reload the page to see the current work.', 'fair-events-experimental' );
		}

		$assigned = array_flip( wp_list_pluck( $this->occasions()->members_of( (int) $occasion['id'] ), 'id' ) );
		if ( array_diff( $member_ids, array_keys( $assigned ) ) ) {
			$errors['member_ids'] = __( 'Only team members assigned to this occasion can be asked for feedback. Reload the page to see the current team.', 'fair-events-experimental' );
		}
		if ( $errors ) {
			return self::invalid( $errors );
		}

		$review_id = $this->repository->insert_review( (int) $occasion['id'], get_current_user_id(), MarketingReviewRepository::WORKFLOW_DELIVERABLES, MarketingReviewRepository::OWNER_OCCASION );
		if ( ! $review_id ) {
			return self::save_failed();
		}
		foreach ( $revision_ids as $revision_id ) {
			if ( ! $this->repository->insert_review_revision( $review_id, $revision_id ) ) {
				return self::save_failed();
			}
		}
		$names = $this->team->names_for( $member_ids );
		$links = array();
		foreach ( $member_ids as $member_id ) {
			$link = $this->issue( $review_id, $member_id );
			if ( is_wp_error( $link ) ) {
				return $link;
			}
			$links[] = array_merge( $link, array( 'member' => self::member_label( $names, $member_id ) ) );
		}

		return array(
			'review_id' => $review_id,
			'links'     => $links,
		);
	}

	/**
	 * Revoke an occasion reviewer's access to one request: their personal
	 * link and their signed-in review of it.
	 *
	 * @param array $occasion      Occasion row.
	 * @param int   $invitation_id Invitation ID.
	 * @return array|WP_Error `{ invitation_id, active }`.
	 */
	public function revoke_occasion( array $occasion, $invitation_id ) {
		$invitation = $this->repository->find_invitation( (int) $invitation_id );
		if ( ! self::invitation_of( $invitation, MarketingReviewRepository::OWNER_OCCASION, (int) $occasion['id'] ) ) {
			return self::invitation_not_found();
		}
		if ( ! $this->repository->revoke_invitation( $invitation['id'] ) ) {
			return self::save_failed();
		}
		return array(
			'invitation_id' => $invitation['id'],
			'active'        => false,
		);
	}

	/**
	 * Replace an occasion reviewer's link (#2805): revoke the invitation and
	 * issue a new link to the same member for the same request. Also issues
	 * a first personal link for a request made before links existed, and a
	 * fresh one after a removed member was assigned back. Their feedback
	 * stays with them.
	 *
	 * @param array $occasion      Occasion row.
	 * @param int   $invitation_id Invitation ID.
	 * @return array|WP_Error `{ invitation_id, member_id, member, url, replaced_invitation_id }`.
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	public function replace_occasion( array $occasion, $invitation_id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		try {
			$link = $this->replace_occasion_locked( $occasion, (int) $invitation_id );
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}
		if ( is_wp_error( $link ) ) {
			$wpdb->query( 'ROLLBACK' );
			return $link;
		}
		$wpdb->query( 'COMMIT' );

		$names = $this->team->names_for( array( $link['member_id'] ) );
		return array_merge(
			$link,
			array( 'member' => self::member_label( $names, $link['member_id'] ) )
		);
	}

	/**
	 * The transactional part of replace_occasion().
	 *
	 * @param array $occasion      Occasion row.
	 * @param int   $invitation_id Invitation ID.
	 * @return array|WP_Error `{ invitation_id, member_id, url, replaced_invitation_id }`.
	 */
	private function replace_occasion_locked( array $occasion, $invitation_id ) {
		// Serializes with assignment changes, which lock the same row.
		$locked = $this->occasions()->find( (int) $occasion['id'], true );
		if ( ! $locked || ! $locked['workflow'] ) {
			return self::occasion_not_found();
		}
		$invitation = $this->repository->find_invitation( $invitation_id, true );
		if ( ! self::invitation_of( $invitation, MarketingReviewRepository::OWNER_OCCASION, $locked['id'] ) ) {
			return self::invitation_not_found();
		}
		if ( null !== $invitation['revoked_at'] ) {
			return new WP_Error(
				'marketing_review_invitation_revoked',
				__( 'This person\'s access to the request was removed, so they cannot get a new link for it. Send a new request instead.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}
		if ( ! $this->occasions()->has_member( $locked['id'], $invitation['member_id'] ) ) {
			return new WP_Error(
				'marketing_review_member_not_on_team',
				__( 'This person is no longer assigned to the occasion, so they cannot get a new link. Assign them to the occasion again first.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}
		if ( ! $this->repository->revoke_invitation( $invitation['id'] ) ) {
			return self::save_failed();
		}
		$link = $this->issue( $invitation['review_id'], $invitation['member_id'] );
		if ( is_wp_error( $link ) ) {
			return $link;
		}
		return array_merge( $link, array( 'replaced_invitation_id' => $invitation['id'] ) );
	}

	/**
	 * Resolve the signed-in user to the member reviewing an occasion: an
	 * account linked to a profile that is assigned to the occasion and
	 * named in one of its requests that was not revoked. The scope is the
	 * revisions of those requests. Everything is looked up again on every
	 * request, so removing the assignment or revoking ends access at once.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return array|WP_Error Reviewer context: `{ occasion, member_id, invitation_id: null, revision_ids }`.
	 */
	public function occasion_member_context( $occasion_id ) {
		$occasion = $this->occasions()->find( (int) $occasion_id );
		if ( ! $occasion || ! $occasion['workflow'] ) {
			return self::occasion_not_found();
		}

		$profile = $this->team->find_by_user( get_current_user_id() );
		if ( ! $profile ) {
			return new WP_Error(
				'marketing_review_no_profile',
				__( 'Your account is not linked to a team member profile. Ask an organizer to link it in Team members.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
		}
		if ( ! $this->occasions()->has_member( (int) $occasion['id'], (int) $profile['id'] ) ) {
			return new WP_Error(
				'marketing_review_not_on_team',
				__( 'You are not assigned to this occasion, so you cannot review its marketing work.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
		}

		$requested = $this->repository->requested_revision_ids( MarketingReviewRepository::OWNER_OCCASION, (int) $occasion['id'], (int) $profile['id'] );
		$ids       = array_keys( $this->owner_revisions( MarketingWorkflowRepository::OWNER_OCCASION, (int) $occasion['id'], $requested ) );
		if ( ! $ids ) {
			return new WP_Error(
				'marketing_review_not_requested',
				__( 'No feedback is requested from you on this occasion right now.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
		}

		return array(
			'occasion'      => $occasion,
			'member_id'     => (int) $profile['id'],
			'invitation_id' => null,
			'revision_ids'  => $ids,
		);
	}

	/**
	 * Whether the signed-in user has feedback requested on an occasion.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return bool
	 */
	public function has_occasion_review( $occasion_id ) {
		return self::available() && MarketingReviewRepository::is_installed() && ! is_wp_error( $this->occasion_member_context( $occasion_id ) );
	}

	/**
	 * What a reviewer sees: the event, their name, and each revision in
	 * scope with its files, its text and their own responses. A personal
	 * link shows its request's revisions; a signed-in reviewer sees the
	 * latest revision of each alternative of the date.
	 *
	 * @param array $context Reviewer context.
	 * @return array
	 */
	public function reviewer_view( array $context ) {
		$event_date   = $context['event_date'] ?? null;
		$ids          = null === $context['revision_ids'] ? $this->latest_revision_ids( $event_date ) : $context['revision_ids'];
		$revisions    = $this->workflow->revisions_by_id( $ids );
		$deliverables = $this->workflow->deliverables_by_id( array_values( array_unique( wp_list_pluck( $revisions, 'deliverable_id' ) ) ) );
		$alternatives = array();
		$all          = $this->workflow->alternatives_for( array_keys( $deliverables ) );
		foreach ( $all as $alternative ) {
			$alternatives[ $alternative['deliverable_id'] ][] = $alternative;
		}
		$latest = array();
		foreach ( $this->workflow->revisions_for( wp_list_pluck( $all, 'id' ) ) as $revision ) {
			$latest[ $revision['alternative_id'] ] = $revision['id'];
		}

		$feedback = $this->workflow->feedback_for( array_keys( $revisions ) );
		$comments = array();
		$verdicts = array();
		foreach ( $feedback['comments'] as $comment ) {
			if ( $comment['member_id'] === (int) $context['member_id'] ) {
				$comments[ $comment['revision_id'] ][] = self::own_comment( $comment );
			}
		}
		foreach ( $feedback['verdicts'] as $verdict ) {
			if ( $verdict['member_id'] === (int) $context['member_id'] ) {
				$verdicts[ $verdict['revision_id'] ] = $verdict['verdict'];
			}
		}

		$items = array();
		foreach ( $revisions as $revision ) {
			$deliverable = $deliverables[ $revision['deliverable_id'] ] ?? null;
			if ( ! $deliverable ) {
				continue;
			}
			$alts     = $alternatives[ $deliverable['id'] ] ?? array();
			$position = 0;
			$label    = '';
			foreach ( $alts as $index => $alternative ) {
				if ( $alternative['id'] === $revision['alternative_id'] ) {
					$position = $index + 1;
					$label    = (string) $alternative['label'];
				}
			}
			$html    = 'html' === $revision['text_format'];
			$items[] = array(
				'sort'        => array( $deliverable['position'], $deliverable['id'], $position, $revision['revision_number'] ),
				'id'          => $revision['id'],
				'deliverable' => array(
					'id'     => $deliverable['id'],
					'kind'   => $deliverable['kind'],
					'label'  => $deliverable['label'],
					'format' => $deliverable['format'],
				),
				'alternative' => array(
					'id'       => $revision['alternative_id'],
					'label'    => $label,
					'position' => $position,
					'count'    => count( $alts ),
				),
				'number'      => $revision['revision_number'],
				'latest'      => ( $latest[ $revision['alternative_id'] ] ?? 0 ) === $revision['id'],
				'text'        => $html ? MarketingAssetHtml::sanitize( $revision['text'] ) : $revision['text'],
				'text_format' => $revision['text_format'],
				'media'       => array_map( array( self::class, 'reviewer_media' ), $revision['media'] ),
				'verdict'     => $verdicts[ $revision['id'] ] ?? null,
				'comments'    => $comments[ $revision['id'] ] ?? array(),
			);
		}
		usort(
			$items,
			static function ( $a, $b ) {
				return $a['sort'] <=> $b['sort'];
			}
		);
		foreach ( $items as &$item ) {
			unset( $item['sort'] );
		}
		unset( $item );

		$names = $this->team->names_for( array( $context['member_id'] ) );
		$event = isset( $context['occasion'] )
			? array(
				'occasion_id' => (int) $context['occasion']['id'],
				'title'       => $context['occasion']['name'],
				'start_date'  => null,
				'start_time'  => null,
			)
			: array(
				'event_date_id' => (int) $event_date->id,
				'title'         => DisplayText::event_title( $event_date->get_display_title(), '' ),
				'start_date'    => (string) $event_date->start_date,
				'start_time'    => $event_date->start_time ? (string) $event_date->start_time : null,
			);
		return array(
			'access'    => null === $context['invitation_id'] ? 'account' : 'link',
			'event'     => $event,
			'reviewer'  => self::member_label( $names, $context['member_id'] ),
			'revisions' => $items,
		);
	}

	/**
	 * Store a reviewer's comment on a revision in scope. A repeated
	 * submission key returns the comment it stored.
	 *
	 * @param array $context     Reviewer context.
	 * @param int   $revision_id Revision ID.
	 * @param mixed $body        Comment text.
	 * @param mixed $key         Submission key (UUID).
	 * @return array|WP_Error `{ comment, created }`.
	 */
	public function add_comment( array $context, $revision_id, $body, $key ) {
		$scope = $this->in_scope( $context, $revision_id );
		if ( is_wp_error( $scope ) ) {
			return $scope;
		}

		$errors = array();
		$key    = is_string( $key ) ? strtolower( $key ) : '';
		if ( ! wp_is_uuid( $key ) ) {
			$errors['submission_key'] = __( 'The submission key must be a UUID.', 'fair-events-experimental' );
		}
		if ( ! is_string( $body ) || 1 !== preg_match( '//u', $body ) ) {
			$errors['body'] = __( 'The feedback could not be read. Type it again.', 'fair-events-experimental' );
		} elseif ( ! MarketingAssets::has_meaningful_text( $body ) ) {
			$errors['body'] = __( 'Write your feedback before sending it.', 'fair-events-experimental' );
		} elseif ( mb_strlen( $body ) > self::MAX_COMMENT_LENGTH ) {
			$errors['body'] = sprintf(
				/* translators: %d: maximum number of characters */
				__( 'Feedback can be up to %d characters long.', 'fair-events-experimental' ),
				self::MAX_COMMENT_LENGTH
			);
		}
		if ( $errors ) {
			return self::invalid( $errors );
		}

		$member_id = (int) $context['member_id'];
		$stored    = $this->workflow->find_comment_by_submission( $member_id, $key );
		$id        = $stored ? 0 : $this->workflow->insert_comment(
			array(
				'revision_id'    => (int) $revision_id,
				'user_id'        => null === $context['invitation_id'] ? get_current_user_id() : 0,
				'member_id'      => $member_id,
				'invitation_id'  => $context['invitation_id'],
				'body'           => $body,
				'submission_key' => $key,
			)
		);
		$created   = $id > 0;
		// A replay, or an overlapping attempt with the same key won.
		$stored = $stored ? $stored : $this->workflow->find_comment_by_submission( $member_id, $key );
		if ( ! $stored ) {
			return self::save_failed();
		}
		if ( $stored['revision_id'] !== (int) $revision_id ) {
			return new WP_Error(
				'marketing_review_submission_conflict',
				__( 'This submission was already used for another revision. Reload the page and send your feedback again.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}

		return array(
			'comment' => self::own_comment( $stored ),
			'created' => $created,
		);
	}

	/**
	 * Set or clear a reviewer's current verdict on a revision in scope.
	 *
	 * @param array $context     Reviewer context.
	 * @param int   $revision_id Revision ID.
	 * @param mixed $verdict     `approve`, `reject`, or null/'' to clear.
	 * @return array|WP_Error `{ revision_id, verdict }`.
	 */
	public function set_verdict( array $context, $revision_id, $verdict ) {
		$scope = $this->in_scope( $context, $revision_id );
		if ( is_wp_error( $scope ) ) {
			return $scope;
		}

		$verdict = null === $verdict || '' === $verdict ? null : $verdict;
		if ( null !== $verdict && ! in_array( $verdict, self::VERDICTS, true ) ) {
			return self::invalid( array( 'verdict' => __( 'Choose “Approve” or “Reject”.', 'fair-events-experimental' ) ) );
		}

		if ( ! $this->workflow->set_verdict( (int) $revision_id, (int) $context['member_id'], $verdict, $context['invitation_id'] ) ) {
			return self::save_failed();
		}

		return array(
			'revision_id' => (int) $revision_id,
			'verdict'     => $verdict,
		);
	}

	/**
	 * Error unless a revision is in the reviewer's scope.
	 *
	 * @param array $context     Reviewer context.
	 * @param int   $revision_id Revision ID.
	 * @return true|WP_Error
	 */
	private function in_scope( array $context, $revision_id ) {
		$ids = null === $context['revision_ids']
			? array_keys( $this->date_revisions( $context['event_date'], array( (int) $revision_id ) ) )
			: $context['revision_ids'];
		if ( in_array( (int) $revision_id, $ids, true ) ) {
			return true;
		}
		return new WP_Error(
			'marketing_review_revision_not_found',
			__( 'This revision is not part of your review. Reload the page to see the current work.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * The given revisions that belong to the date's deliverables, in the
	 * given order.
	 *
	 * @param EventDates $event_date   Event date.
	 * @param int[]      $revision_ids Revision IDs.
	 * @return array<int,array> Revisions keyed by ID.
	 */
	private function date_revisions( EventDates $event_date, array $revision_ids ) {
		return $this->owner_revisions( MarketingWorkflowRepository::OWNER_EVENT_DATE, (int) $event_date->id, $revision_ids );
	}

	/**
	 * The given revisions that belong to an owner's deliverables, in the
	 * given order.
	 *
	 * @param string $owner_type   Workflow owner type.
	 * @param int    $owner_id     Owner ID.
	 * @param int[]  $revision_ids Revision IDs.
	 * @return array<int,array> Revisions keyed by ID.
	 */
	private function owner_revisions( $owner_type, $owner_id, array $revision_ids ) {
		if ( ! $revision_ids || ! MarketingWorkflowRepository::is_installed() ) {
			return array();
		}
		$revisions    = $this->workflow->revisions_by_id( $revision_ids );
		$deliverables = $this->workflow->deliverables_by_id( array_values( array_unique( wp_list_pluck( $revisions, 'deliverable_id' ) ) ) );

		return array_filter(
			$revisions,
			static function ( $revision ) use ( $deliverables, $owner_type, $owner_id ) {
				$deliverable = $deliverables[ $revision['deliverable_id'] ] ?? null;
				return $deliverable
					&& $owner_type === $deliverable['owner_type']
					&& (int) $owner_id === $deliverable['owner_id'];
			}
		);
	}

	/**
	 * Whether an invitation belongs to a request on the given owner.
	 *
	 * @param array|null $invitation Invitation row.
	 * @param string     $owner_type Review owner type.
	 * @param int        $owner_id   Owner ID.
	 * @return bool
	 */
	private static function invitation_of( $invitation, $owner_type, $owner_id ) {
		return $invitation && $owner_type === $invitation['owner_type'] && (int) $owner_id === $invitation['event_date_id'];
	}

	/**
	 * Occasion storage.
	 *
	 * @return MarketingOccasionRepository
	 */
	private function occasions() {
		if ( ! $this->occasion_repository ) {
			$this->occasion_repository = new MarketingOccasionRepository();
		}
		return $this->occasion_repository;
	}

	/**
	 * The latest revision of each alternative of the date's deliverables.
	 *
	 * @param EventDates $event_date Event date.
	 * @return int[]
	 */
	private function latest_revision_ids( EventDates $event_date ) {
		if ( ! MarketingWorkflowRepository::is_installed() ) {
			return array();
		}
		$deliverables = $this->workflow->deliverables_for_owner( MarketingWorkflowRepository::OWNER_EVENT_DATE, (int) $event_date->id );
		$alternatives = $this->workflow->alternatives_for( wp_list_pluck( $deliverables, 'id' ) );
		$latest       = array();
		foreach ( $this->workflow->revisions_for( wp_list_pluck( $alternatives, 'id' ) ) as $revision ) {
			$latest[ $revision['alternative_id'] ] = $revision['id'];
		}
		return array_values( $latest );
	}

	/**
	 * What a reviewer may see of a revision's file: its URL and name to
	 * view and download it, and its SVG source.
	 *
	 * @param array $item Media row.
	 * @return array
	 */
	private static function reviewer_media( array $item ) {
		$file   = Deliverables::describe_media( $item );
		$source = null;
		if ( ! empty( $item['source_attachment_id'] ) ) {
			$described = MarketingAssetSvg::describe( $item['source_attachment_id'] );
			if ( $described['available'] ) {
				$source = array(
					'url'      => $described['url'],
					'filename' => $described['filename'],
				);
			}
		}

		return array(
			'role'      => $item['role'],
			'available' => (bool) $file['available'],
			'url'       => $file['available'] ? $file['url'] : null,
			'mime_type' => $file['available'] ? $file['mime_type'] : null,
			'filename'  => $file['available'] ? ( $file['filename'] ?? null ) : null,
			'alt'       => $file['available'] ? ( $file['alt'] ?? null ) : null,
			'source'    => $source,
		);
	}

	/**
	 * A reviewer's own comment, for the review page.
	 *
	 * @param array $comment Comment row.
	 * @return array
	 */
	private static function own_comment( array $comment ) {
		return array(
			'id'             => $comment['id'],
			'body'           => $comment['body'],
			'submission_key' => $comment['submission_key'],
			'created_at'     => self::utc( $comment['created_at'] ),
		);
	}

	/**
	 * A member's display name, with a fallback for a deleted profile.
	 *
	 * @param array $names     `names_for()` result, keyed by ID.
	 * @param int   $member_id Member ID.
	 * @return array `{ id, name, surname }`.
	 */
	private static function member_label( array $names, $member_id ) {
		if ( isset( $names[ $member_id ] ) ) {
			return array(
				'id'      => (int) $member_id,
				'name'    => (string) $names[ $member_id ]['name'],
				'surname' => (string) $names[ $member_id ]['surname'],
			);
		}
		return array(
			'id'      => (int) $member_id,
			'name'    => __( '(removed team member)', 'fair-events-experimental' ),
			'surname' => '',
		);
	}

	/**
	 * A new random link token: 32 bytes, base64url without padding.
	 *
	 * @return string
	 */
	private static function new_token() {
		return rtrim( strtr( base64_encode( random_bytes( 32 ) ), '+/', '-_' ), '=' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- URL-safe random token.
	}

	/**
	 * The stored hash of a token.
	 *
	 * @param string $token Token.
	 * @return string SHA-256 hex.
	 */
	private static function hash( $token ) {
		return hash( 'sha256', (string) $token );
	}

	/**
	 * Unique positive integers, in the given order.
	 *
	 * @param mixed $value Value.
	 * @return int[]
	 */
	private static function id_list( $value ) {
		return array_values( array_unique( array_filter( array_map( 'intval', (array) $value ) ) ) );
	}

	/**
	 * A stored UTC datetime in ISO 8601.
	 *
	 * @param string $value MySQL datetime, UTC.
	 * @return string
	 */
	private static function utc( $value ) {
		return gmdate( 'Y-m-d\TH:i:s\Z', (int) strtotime( $value . ' UTC' ) );
	}

	/**
	 * Error for an inactive personal link.
	 *
	 * @return WP_Error
	 */
	private static function link_revoked() {
		return new WP_Error(
			'marketing_review_link_inactive',
			__( 'This review link is no longer active. Ask the organizer for a new one.', 'fair-events-experimental' ),
			array( 'status' => 403 )
		);
	}

	/**
	 * Error for an invitation that is not on this date.
	 *
	 * @return WP_Error
	 */
	private static function invitation_not_found() {
		return new WP_Error(
			'marketing_review_invitation_not_found',
			__( 'This review link does not exist on this date. Reload the page to see the current requests.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Error for an occasion that is gone or not on the workflow.
	 *
	 * @return WP_Error
	 */
	private static function occasion_not_found() {
		return new WP_Error(
			'rest_marketing_occasion_not_found',
			__( 'Marketing occasion not found.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Validation error with one message per field.
	 *
	 * @param array<string, string> $errors Field messages.
	 * @return WP_Error
	 */
	private static function invalid( array $errors ) {
		return new WP_Error(
			'rest_invalid_param',
			sprintf(
				/* translators: %s: comma-separated list of field names */
				__( 'Invalid parameter(s): %s', 'fair-events-experimental' ),
				implode( ', ', array_keys( $errors ) )
			),
			array(
				'status' => 400,
				'params' => $errors,
			)
		);
	}

	/**
	 * Error for a failed write.
	 *
	 * @return WP_Error
	 */
	private static function save_failed() {
		return new WP_Error(
			'marketing_review_save_failed',
			__( 'The feedback could not be saved. Nothing was changed — try again.', 'fair-events-experimental' ),
			array( 'status' => 500 )
		);
	}
}
