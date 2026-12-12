<?php
/**
 * Team design feedback on marketing assets.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Core\Plugin;
use FairEventsExperimental\Frontend\MarketingReviewPage;
use FairEventsExperimental\Frontend\ProductionReviewPage;
use FairEventsExperimental\Models\MarketingAssetRepository;
use FairEventsExperimental\Models\MarketingReviewRepository;
use FairEventsExperimental\Models\ProductionAssetRepository;
use FairEventsExperimental\Models\TeamMemberRepository;
use FairEventsExperimental\Services\MarketingWorkflow\LegacyMirror;
use FairEventsShared\Helpers\DisplayText;
use WP_Error;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Feedback requests on an occurrence's marketing assets, and the
 * responses of its team (#2631).
 *
 * An organizer selects asset versions of one event date and members of
 * its team (the series' team for a generated occurrence). Each member gets
 * a personal link carrying a random 256-bit token; only its SHA-256 hash
 * is stored, so a lost link can only be replaced, which revokes it.
 *
 * A reviewer acts as one team member, through one of two entry points:
 *
 * - a personal link: the request's selected versions only, while the
 *   invitation is active and the member is on the team;
 * - a signed-in WordPress account linked to the member's profile: every
 *   asset of the event date, while the member is on the team.
 *
 * Both are checked again on every request. Removing a member from the
 * team permanently revokes their invitations to the team's dates, so
 * adding them back does not revive an old link.
 *
 * Responses are a comment (any number, each with a client submission key
 * so a retried request stores one) and one current reaction per member
 * and asset version. An asset version that was sent for review or
 * received feedback keeps its image and SVG source ({@see self::asset_files_locked()}),
 * so feedback always describes the files the reviewer saw.
 *
 * The invitation workflow is shared with the production review (#2633): a
 * service built for the `production` workflow issues, replaces, revokes and
 * resolves links to the date's production assets with the same hashed
 * tokens and team checks. A link only works in the workflow it was issued
 * for, and its request lists that workflow's assets. Feedback on
 * production assets is stored by {@see ProductionAssets}.
 */
class MarketingReviews {

	/**
	 * Most asset versions in one request.
	 */
	public const MAX_ASSETS = 100;

	/**
	 * Most recipients of one request.
	 */
	public const MAX_RECIPIENTS = 50;

	/**
	 * Longest comment, in characters.
	 */
	public const MAX_COMMENT_LENGTH = 5000;

	/**
	 * Request header carrying a personal link's token.
	 */
	public const TOKEN_HEADER = 'X-Fair-Marketing-Review-Token';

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
	 * Workflow whose requests this service handles.
	 *
	 * @var string
	 */
	private $workflow;

	/**
	 * Constructor.
	 *
	 * @param MarketingReviewRepository|null $repository Storage.
	 * @param TeamMemberRepository|null      $team       Team storage.
	 * @param string                         $workflow   `marketing` or `production`.
	 */
	public function __construct( $repository = null, $team = null, $workflow = MarketingReviewRepository::WORKFLOW_MARKETING ) {
		$this->repository = $repository ? $repository : new MarketingReviewRepository();
		$this->team       = $team ? $team : new TeamMemberRepository();
		$this->workflow   = MarketingReviewRepository::WORKFLOW_PRODUCTION === $workflow
			? MarketingReviewRepository::WORKFLOW_PRODUCTION
			: MarketingReviewRepository::WORKFLOW_MARKETING;
	}

	/**
	 * The service for production requests.
	 *
	 * @return self
	 */
	public static function for_production() {
		return new self( null, null, MarketingReviewRepository::WORKFLOW_PRODUCTION );
	}

	/**
	 * Whether this service handles production requests.
	 *
	 * @return bool
	 */
	private function is_production() {
		return MarketingReviewRepository::WORKFLOW_PRODUCTION === $this->workflow;
	}

	/**
	 * Whether design review is available: both the marketing assets and
	 * the team members bundles are on.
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
	 * Remove a deleted asset from requests, with its feedback.
	 *
	 * @param int $asset_id Deleted asset ID.
	 * @return void
	 */
	public function handle_asset_deleted( $asset_id ) {
		unset( $asset_id );
		if ( MarketingReviewRepository::is_installed() ) {
			$this->repository->delete_orphaned_feedback();
		}
	}

	/**
	 * Whether an asset version's files are fixed: it was sent for review,
	 * received feedback, or is used as a production still.
	 *
	 * @param int $asset_id Asset ID.
	 * @return bool
	 */
	public static function asset_files_locked( $asset_id ) {
		return in_array( (int) $asset_id, self::assets_in_review( array( (int) $asset_id ) ), true );
	}

	/**
	 * Which of the given asset versions have fixed files.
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
	 * The organizer's view of a date: its requests with each recipient's
	 * link state, the feedback on its assets, and the team review page.
	 *
	 * @param EventDates $event_date Event date.
	 * @return array
	 */
	public function organizer_view( EventDates $event_date ) {
		$reviews   = $this->repository->reviews_for_event_date( (int) $event_date->id, $this->workflow );
		$asset_ids = $this->date_asset_ids( $event_date );
		// Marketing feedback tables are keyed by marketing asset ID.
		$feedback = $this->is_production()
			? array(
				'comments'  => array(),
				'reactions' => array(),
			)
			: $this->repository->feedback_for_assets( $asset_ids );

		$member_ids = array();
		foreach ( $reviews as $review ) {
			foreach ( $review['invitations'] as $invitation ) {
				$member_ids[] = $invitation['member_id'];
			}
		}
		foreach ( array_merge( $feedback['comments'], $feedback['reactions'] ) as $row ) {
			$member_ids[] = $row['member_id'];
		}
		$names       = $this->team->names_for( array_values( array_unique( $member_ids ) ) );
		$out_reviews = $this->shape_reviews( $event_date, $reviews, $names );

		$by_asset = array();
		foreach ( $feedback['comments'] as $comment ) {
			$by_asset[ $comment['asset_id'] ]['comments'][] = array(
				'id'         => $comment['id'],
				'member_id'  => $comment['member_id'],
				'member'     => self::member_label( $names, $comment['member_id'] ),
				'via'        => $comment['invitation_id'] ? 'link' : 'account',
				'body'       => $comment['body'],
				'created_at' => self::utc( $comment['created_at'] ),
			);
		}
		foreach ( $feedback['reactions'] as $reaction ) {
			$by_asset[ $reaction['asset_id'] ]['reactions'][] = array(
				'member_id'  => $reaction['member_id'],
				'member'     => self::member_label( $names, $reaction['member_id'] ),
				'via'        => $reaction['invitation_id'] ? 'link' : 'account',
				'reaction'   => $reaction['reaction'],
				'updated_at' => self::utc( $reaction['updated_at'] ),
			);
		}

		$out_feedback = array();
		foreach ( $by_asset as $asset_id => $entry ) {
			$out_feedback[] = array(
				'asset_id'  => (int) $asset_id,
				'comments'  => $entry['comments'] ?? array(),
				'reactions' => $entry['reactions'] ?? array(),
			);
		}

		return array(
			'reviews'         => $out_reviews,
			'feedback'        => $out_feedback,
			'team_review_url' => MarketingReviewPage::url( (int) $event_date->id ),
		);
	}

	/**
	 * The date's requests of this workflow with each recipient's link
	 * state, and the team review page. The production review shows its
	 * comments with the assets, so this is all its organizer view needs.
	 *
	 * @param EventDates $event_date Event date.
	 * @return array `{ reviews, team_review_url }`.
	 */
	public function requests_view( EventDates $event_date ) {
		$reviews    = $this->repository->reviews_for_event_date( (int) $event_date->id, $this->workflow );
		$member_ids = array();
		foreach ( $reviews as $review ) {
			foreach ( $review['invitations'] as $invitation ) {
				$member_ids[] = $invitation['member_id'];
			}
		}
		$names = $this->team->names_for( array_values( array_unique( $member_ids ) ) );

		return array(
			'reviews'         => $this->shape_reviews( $event_date, $reviews, $names ),
			'team_review_url' => $this->is_production()
				? ProductionReviewPage::url( (int) $event_date->id )
				: MarketingReviewPage::url( (int) $event_date->id ),
		);
	}

	/**
	 * Shape stored requests for the organizer.
	 *
	 * @param EventDates $event_date Event date.
	 * @param array[]    $reviews    Stored requests.
	 * @param array      $names      `names_for()` result.
	 * @return array[]
	 */
	private function shape_reviews( EventDates $event_date, array $reviews, array $names ) {
		$team = array();
		foreach ( MarketingAssets::team( $event_date ) as $member ) {
			$team[ (int) $member['id'] ] = true;
		}

		$out_reviews = array();
		foreach ( $reviews as $review ) {
			$invitations = array();
			foreach ( $review['invitations'] as $invitation ) {
				$invitations[] = array(
					'id'         => $invitation['id'],
					'member_id'  => $invitation['member_id'],
					'member'     => self::member_label( $names, $invitation['member_id'] ),
					'on_team'    => isset( $team[ $invitation['member_id'] ] ),
					'active'     => null === $invitation['revoked_at'],
					'created_at' => self::utc( $invitation['created_at'] ),
					'revoked_at' => $invitation['revoked_at'] ? self::utc( $invitation['revoked_at'] ) : null,
				);
			}
			$out_reviews[] = array(
				'id'          => $review['id'],
				'created_at'  => self::utc( $review['created_at'] ),
				'asset_ids'   => $review['asset_ids'],
				'invitations' => $invitations,
			);
		}

		return $out_reviews;
	}

	/**
	 * Create a request with one invitation per recipient, atomically.
	 *
	 * @param EventDates $event_date Event date.
	 * @param mixed      $asset_ids  Selected asset versions.
	 * @param mixed      $member_ids Recipients.
	 * @return array|WP_Error `{ review, links }`; each link's URL is only
	 *                        returned here.
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	public function create_review( EventDates $event_date, $asset_ids, $member_ids ) {
		global $wpdb;

		$asset_ids  = self::id_list( $asset_ids );
		$member_ids = self::id_list( $member_ids );
		$errors     = array();
		if ( ! $asset_ids ) {
			$errors['asset_ids'] = $this->is_production()
				? __( 'Select the video or at least one still.', 'fair-events-experimental' )
				: __( 'Select at least one asset version.', 'fair-events-experimental' );
		} elseif ( count( $asset_ids ) > self::MAX_ASSETS ) {
			$errors['asset_ids'] = sprintf(
				/* translators: %d: maximum number of asset versions */
				__( 'A request can include up to %d asset versions.', 'fair-events-experimental' ),
				self::MAX_ASSETS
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
		if ( $errors ) {
			return self::invalid( $errors );
		}

		$wpdb->query( 'START TRANSACTION' );
		try {
			$result = $this->create_locked( $event_date, $asset_ids, $member_ids );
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
	 * The transactional part of create_review().
	 *
	 * @param EventDates $event_date Event date.
	 * @param int[]      $asset_ids  Asset IDs.
	 * @param int[]      $member_ids Member IDs.
	 * @return array|WP_Error `{ review_id, links }`.
	 */
	private function create_locked( EventDates $event_date, array $asset_ids, array $member_ids ) {
		global $wpdb;

		$placeholders = implode( ', ', array_fill( 0, count( $asset_ids ), '%d' ) );
		$found        = array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One array of every value.
					// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
					"SELECT id FROM %i WHERE event_date_id = %d AND id IN ( $placeholders ) FOR UPDATE",
					array_merge( array( MarketingReviewRepository::asset_table( $this->workflow ), (int) $event_date->id ), $asset_ids )
				)
			)
		);
		$errors  = array();
		$missing = array_values( array_diff( $asset_ids, $found ) );
		if ( $missing ) {
			$errors['asset_ids'] = $this->is_production()
				? __( 'Some selected production assets were removed. Reload the page to see the current list.', 'fair-events-experimental' )
				: __( 'Some selected assets are not on this date anymore. Reload the page to see the current list.', 'fair-events-experimental' );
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

		$review_id = $this->repository->insert_review( (int) $event_date->id, get_current_user_id(), $this->workflow );
		if ( ! $review_id ) {
			return self::save_failed();
		}
		foreach ( $asset_ids as $asset_id ) {
			if ( ! $this->repository->insert_review_asset( $review_id, $asset_id ) ) {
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
		if ( ! $invitation || $invitation['event_date_id'] !== (int) $event_date->id || $invitation['workflow'] !== $this->workflow ) {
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
		if ( ! $invitation || $invitation['event_date_id'] !== (int) $event_date->id || $invitation['workflow'] !== $this->workflow ) {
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
			'url'           => $this->is_production() ? ProductionReviewPage::invitation_url( $token ) : MarketingReviewPage::invitation_url( $token ),
		);
	}

	/**
	 * Resolve a personal link's token to the reviewer it acts for.
	 *
	 * @param string $token Token from the request header.
	 * @return array|WP_Error Reviewer context: `{ event_date, member_id, invitation_id, asset_ids }`.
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

		$invitation = preg_match( '/^[A-Za-z0-9_-]{20,128}$/', $token ) ? $this->repository->find_invitation_by_hash( self::hash( $token ) ) : null;
		// A link of the other workflow is as unknown here as a mistyped one.
		if ( $invitation && $invitation['workflow'] !== $this->workflow ) {
			$invitation = null;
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

		$event_date = EventDates::get_by_id( $invitation['event_date_id'] );
		if ( ! $event_date || ! $this->team->is_on_team( TeamMembership::owner_id( $event_date ), $invitation['member_id'] ) ) {
			return self::link_revoked();
		}

		return array(
			'event_date'    => $event_date,
			'member_id'     => $invitation['member_id'],
			'invitation_id' => $invitation['id'],
			'asset_ids'     => $this->repository->review_asset_ids( $invitation['review_id'], (int) $event_date->id, $this->workflow ),
		);
	}

	/**
	 * Resolve the signed-in user to the team member reviewing a date.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array|WP_Error Reviewer context: `{ event_date, member_id, invitation_id: null, asset_ids }`.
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
				__( 'You are not on this event\'s team, so you cannot review its marketing assets.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
		}

		return array(
			'event_date'    => $event_date,
			'member_id'     => (int) $profile['id'],
			'invitation_id' => null,
			'asset_ids'     => $this->date_asset_ids( $event_date ),
		);
	}

	/**
	 * What a reviewer sees: the event, their name, and each asset version
	 * in scope with its files and their own responses.
	 *
	 * @param array $context Reviewer context.
	 * @return array
	 */
	public function reviewer_view( array $context ) {
		$event_date = $context['event_date'];
		$repository = new MarketingAssetRepository();
		$feedback   = $this->repository->feedback_for_assets( $context['asset_ids'], $context['member_id'] );
		$comments   = array();
		$reactions  = array();
		foreach ( $feedback['comments'] as $comment ) {
			$comments[ $comment['asset_id'] ][] = self::own_comment( $comment );
		}
		foreach ( $feedback['reactions'] as $reaction ) {
			$reactions[ $reaction['asset_id'] ] = $reaction['reaction'];
		}

		$assets = array();
		foreach ( $context['asset_ids'] as $asset_id ) {
			$row = $repository->find( $asset_id );
			if ( ! $row || (int) $row['event_date_id'] !== (int) $event_date->id ) {
				continue;
			}
			$assets[] = array_merge(
				self::files( $row ),
				array(
					'reaction' => $reactions[ $asset_id ] ?? null,
					'comments' => $comments[ $asset_id ] ?? array(),
				)
			);
		}

		$names = $this->team->names_for( array( $context['member_id'] ) );
		return array(
			'access'   => null === $context['invitation_id'] ? 'account' : 'link',
			'event'    => array(
				'event_date_id' => (int) $event_date->id,
				'title'         => DisplayText::event_title( $event_date->get_display_title(), '' ),
				'start_date'    => (string) $event_date->start_date,
				'start_time'    => $event_date->start_time ? (string) $event_date->start_time : null,
			),
			'reviewer' => self::member_label( $names, $context['member_id'] ),
			'assets'   => $assets,
		);
	}

	/**
	 * Store a reviewer's comment on an asset version in scope. A repeated
	 * submission key returns the comment it stored.
	 *
	 * @param array $context  Reviewer context.
	 * @param int   $asset_id Asset ID.
	 * @param mixed $body     Comment text.
	 * @param mixed $key      Submission key (UUID).
	 * @return array|WP_Error `{ comment, created }`.
	 */
	public function add_comment( array $context, $asset_id, $body, $key ) {
		$scope = self::in_scope( $context, $asset_id );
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

		$stored  = $this->repository->find_comment_by_submission( $context['member_id'], $key );
		$id      = $stored ? 0 : $this->repository->insert_comment(
			array(
				'asset_id'       => (int) $asset_id,
				'member_id'      => $context['member_id'],
				'invitation_id'  => $context['invitation_id'],
				'body'           => $body,
				'submission_key' => $key,
			)
		);
		$created = $id > 0;
		if ( ! $created ) {
			// A replay, or an overlapping attempt with the same key won.
			$stored = $stored ? $stored : $this->repository->find_comment_by_submission( $context['member_id'], $key );
			if ( ! $stored ) {
				return self::save_failed();
			}
			if ( $stored['asset_id'] !== (int) $asset_id ) {
				return new WP_Error(
					'marketing_review_submission_conflict',
					__( 'This submission was already used for another asset. Reload the page and send your feedback again.', 'fair-events-experimental' ),
					array( 'status' => 409 )
				);
			}
		} else {
			$stored = $this->repository->find_comment_by_submission( $context['member_id'], $key );
			// Mirrored after the fact (#2733): a failed mirror never loses
			// the comment, and the next mirror of the asset copies it.
			$this->mirror( (int) $asset_id );
		}

		return array(
			'comment' => self::own_comment( $stored ),
			'created' => $created,
		);
	}

	/**
	 * Set or clear a reviewer's current verdict on an asset version in scope.
	 * The stored values are the original reactions: `love` is shown as
	 * Approve and `dislike` as Reject (#2744).
	 *
	 * @param array $context  Reviewer context.
	 * @param int   $asset_id Asset ID.
	 * @param mixed $reaction `love`, `dislike`, or null/'' to clear.
	 * @return array|WP_Error `{ asset_id, reaction }`.
	 */
	public function set_reaction( array $context, $asset_id, $reaction ) {
		$scope = self::in_scope( $context, $asset_id );
		if ( is_wp_error( $scope ) ) {
			return $scope;
		}

		$reaction = null === $reaction || '' === $reaction ? null : $reaction;
		if ( null !== $reaction && ! in_array( $reaction, MarketingReviewRepository::REACTIONS, true ) ) {
			return self::invalid( array( 'reaction' => __( 'Choose “Approve” or “Reject”.', 'fair-events-experimental' ) ) );
		}

		if ( ! $this->repository->set_reaction( (int) $asset_id, $context['member_id'], $reaction, $context['invitation_id'] ) ) {
			return self::save_failed();
		}
		$this->mirror( (int) $asset_id );

		return array(
			'asset_id' => (int) $asset_id,
			'reaction' => $reaction,
		);
	}

	/**
	 * Mirror feedback on an asset into the marketing workflow (#2733): a
	 * marketing version, or a production asset for production requests.
	 *
	 * @param int $asset_id Asset ID.
	 * @return void
	 */
	private function mirror( $asset_id ) {
		if ( $this->is_production() ) {
			LegacyMirror::production_asset_changed( $asset_id );
		} else {
			LegacyMirror::marketing_asset_changed( $asset_id );
		}
	}

	/**
	 * Error unless an asset is in the reviewer's scope.
	 *
	 * @param array $context  Reviewer context.
	 * @param int   $asset_id Asset ID.
	 * @return true|WP_Error
	 */
	private static function in_scope( array $context, $asset_id ) {
		if ( in_array( (int) $asset_id, $context['asset_ids'], true ) ) {
			return true;
		}
		return new WP_Error(
			'marketing_review_asset_not_found',
			__( 'This asset is not part of your review. Reload the page to see the current assets.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * IDs of every asset of the exact event date.
	 *
	 * @param EventDates $event_date Event date.
	 * @return int[]
	 */
	private function date_asset_ids( EventDates $event_date ) {
		global $wpdb;

		$installed = $this->is_production() ? ProductionAssetRepository::is_installed() : MarketingAssetRepository::is_installed();
		if ( ! $installed ) {
			return array();
		}

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					'SELECT id FROM %i WHERE event_date_id = %d ORDER BY id ASC',
					MarketingReviewRepository::asset_table( $this->workflow ),
					(int) $event_date->id
				)
			)
		);
	}

	/**
	 * What a reviewer may see of an asset: its use case, text and files.
	 *
	 * @param array $row Hydrated asset row.
	 * @return array
	 */
	private static function files( array $row ) {
		$image = null;
		if ( $row['attachment_id'] ) {
			$described = MarketingAssets::describe_attachment( $row['attachment_id'] );
			if ( $described['available'] ) {
				$image = array(
					'url'       => $described['url'],
					'mime_type' => $described['mime_type'],
					'alt'       => $described['alt'],
					'filename'  => $described['filename'],
					'width'     => $described['width'],
					'height'    => $described['height'],
				);
			}
		}

		$source = null;
		if ( ! empty( $row['source_attachment_id'] ) ) {
			$described = MarketingAssetSvg::describe( $row['source_attachment_id'] );
			if ( $described['available'] ) {
				$source = array(
					'url'      => $described['url'],
					'filename' => $described['filename'],
				);
			}
		}

		$html = MarketingAssets::FORMAT_HTML === $row['text_format'];
		return array(
			'id'          => (int) $row['id'],
			'label'       => $row['label'],
			'text'        => $html ? MarketingAssetHtml::sanitize( $row['text'] ) : $row['text'],
			'text_format' => $row['text_format'],
			'image'       => $image,
			'source'      => $source,
		);
	}

	/**
	 * A reviewer's own comment, for the review page.
	 *
	 * @param array $comment Normalized comment.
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
