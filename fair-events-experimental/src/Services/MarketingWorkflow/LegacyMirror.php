<?php
/**
 * Mirror legacy marketing and production assets into the marketing
 * workflow, and migrate existing sites.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services\MarketingWorkflow;

use FairEventsExperimental\Models\MarketingAssetRepository;
use FairEventsExperimental\Models\MarketingReviewRepository;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Models\ProductionAssetRepository;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Keeps the marketing workflow (#2733) in step with the legacy tables.
 *
 * The Marketing tab, the review pages and the public page work on the
 * workflow directly (the last two since the cutover below). The legacy
 * marketing and production tables stay the source of truth for their
 * remaining routes, above all the Event Content Studio API. Every legacy
 * write mirrors the asset it changed into the workflow in the same
 * transaction, and the migration mirrors every existing asset once.
 * Mirroring is idempotent: rows are matched by their legacy ID, so a
 * repeated or interrupted run converges.
 *
 * - A **marketing asset** becomes one deliverable (kind `image`, also when
 *   it has text only) with one alternative. Its files are revision 1; a
 *   later change of image or SVG source adds a revision, while a text edit
 *   updates the mirrored revision's text. When first mirrored, an asset in
 *   an open review request (one with at least one unrevoked invitation)
 *   lands in Production; every other asset is published (Ready to
 *   publish). The migration records no approver for those (a legacy
 *   import); a create through the legacy API records its caller. Later
 *   edits of a published asset follow its public behaviour: new files
 *   replace the publication with a new approval, and text or usage-day
 *   edits update it.
 * - A **production video** becomes a `video` deliverable whose revisions
 *   follow the legacy revisions; a **still** becomes an `image`
 *   deliverable that keeps its link to the marketing version it came from.
 *   Production assets stay private: they are never published.
 * - **Feedback** moves with its revision: comments once each, verdicts
 *   (`love`/`dislike` read as `approve`/`reject`) as their current value.
 *   After the cutover, feedback is given on revisions directly and legacy
 *   feedback is no longer copied.
 * - The **cutover** ({@see self::cut_over()}) publishes copied assets whose
 *   review request closed after the copy, and gives legacy requests the
 *   revisions their assets became.
 */
class LegacyMirror {

	/**
	 * Migration version: 1 copied every legacy asset; 2 is the cutover of
	 * the review and public pages to the workflow.
	 */
	public const MIGRATION_VERSION = '2';

	/**
	 * Completed version of the first step, the copy of legacy assets.
	 */
	private const COPY_VERSION = '1';

	/**
	 * Option holding the completed migration version.
	 */
	public const MIGRATION_OPTION = 'fair_events_experimental_marketing_workflow_migration';

	/**
	 * MySQL named lock that keeps two migrations apart.
	 */
	private const LOCK = 'fair_events_marketing_workflow_migration';

	/**
	 * Attachment WordPress is deleting right now; treated as gone.
	 *
	 * @var int
	 */
	private static $deleting_attachment = 0;

	/**
	 * Workflow storage.
	 *
	 * @var MarketingWorkflowRepository
	 */
	private $repository;

	/**
	 * Constructor.
	 *
	 * @param MarketingWorkflowRepository|null $repository Storage.
	 */
	public function __construct( $repository = null ) {
		$this->repository = $repository ? $repository : new MarketingWorkflowRepository();
	}

	/**
	 * Whether mirroring applies: the workflow tables exist.
	 *
	 * @return bool
	 */
	public static function enabled() {
		return MarketingWorkflowRepository::is_installed();
	}

	/**
	 * Whether the migration of this site completed, cutover included.
	 *
	 * @return bool
	 */
	public static function migrated() {
		return self::MIGRATION_VERSION === (string) get_option( self::MIGRATION_OPTION, '' );
	}

	/**
	 * Whether legacy feedback still needs copying. After the cutover the
	 * team reviews revisions directly and the legacy feedback tables no
	 * longer change, so copying them again could only bring back a verdict
	 * a reviewer since cleared.
	 *
	 * @return bool
	 */
	private static function copies_feedback() {
		return ! self::migrated();
	}

	/**
	 * Mirror a legacy marketing asset; a no-op while the workflow tables
	 * are missing. Call inside the legacy write's transaction.
	 *
	 * @param int $asset_id Legacy marketing asset ID.
	 * @return bool False when the mirror could not be saved.
	 */
	public static function marketing_asset_changed( $asset_id ) {
		if ( ! self::enabled() ) {
			return true;
		}
		return ( new self() )->mirror_marketing_asset( (int) $asset_id, get_current_user_id() );
	}

	/**
	 * Mirror a legacy production asset; a no-op while the workflow tables
	 * are missing.
	 *
	 * @param int $asset_id Legacy production asset ID.
	 * @return bool False when the mirror could not be saved.
	 */
	public static function production_asset_changed( $asset_id ) {
		if ( ! self::enabled() ) {
			return true;
		}
		return ( new self() )->mirror_production_asset( (int) $asset_id );
	}

	/**
	 * Register lifecycle hooks. They run after the legacy cleanup of the
	 * same events and do nothing while the workflow tables are missing.
	 *
	 * @return void
	 */
	public static function register_lifecycle_hooks() {
		$mirror = new self();
		add_action( 'fair_events_event_date_deleted', array( $mirror, 'handle_event_date_deleted' ), 30, 1 );
		add_action( 'delete_attachment', array( $mirror, 'handle_attachment_deleted' ), 30, 1 );
		add_action( 'fair_events_experimental_team_member_unlinked', array( $mirror, 'handle_team_member_unlinked' ), 30, 2 );
		add_action( 'fair_events_schedule_item_deleted', array( $mirror, 'handle_schedule_item_deleted' ), 30, 1 );
		add_action( 'fair_events_experimental_marketing_asset_deleted', array( $mirror, 'handle_marketing_asset_deleted' ), 30, 1 );
	}

	/**
	 * Remove a deleted event date's deliverables with their history.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return void
	 */
	public function handle_event_date_deleted( $event_date_id ) {
		if ( self::enabled() ) {
			$this->repository->delete_deliverables( $this->repository->deliverable_ids_for_owner( MarketingWorkflowRepository::OWNER_EVENT_DATE, (int) $event_date_id ) );
		}
	}

	/**
	 * Re-mirror legacy assets whose file WordPress deletes. Revisions keep
	 * the attachment ID, so the file reads as unavailable.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return void
	 */
	public function handle_attachment_deleted( $attachment_id ) {
		if ( ! self::enabled() ) {
			return;
		}
		self::$deleting_attachment = (int) $attachment_id;
		try {
			foreach ( $this->repository->deliverables_using_attachment( (int) $attachment_id ) as $deliverable_id ) {
				$deliverable = $this->repository->find_deliverable( $deliverable_id );
				if ( $deliverable && MarketingWorkflowRepository::LEGACY_MARKETING === $deliverable['legacy_source'] ) {
					$this->mirror_marketing_asset( (int) $deliverable['legacy_id'], 0 );
				} elseif ( $deliverable && MarketingWorkflowRepository::LEGACY_PRODUCTION === $deliverable['legacy_source'] ) {
					$this->mirror_production_asset( (int) $deliverable['legacy_id'] );
				}
			}
		} finally {
			self::$deleting_attachment = 0;
		}
	}

	/**
	 * Drop a removed team member's links from the deliverables of every
	 * date sharing the team, as the legacy cleanup did.
	 *
	 * @param int $owner_id  Team owner event date ID.
	 * @param int $member_id Removed member ID.
	 * @return void
	 */
	public function handle_team_member_unlinked( $owner_id, $member_id ) {
		global $wpdb;

		if ( ! self::enabled() ) {
			return;
		}

		$wpdb->query(
			$wpdb->prepare(
				"DELETE m FROM %i m INNER JOIN %i d ON d.id = m.deliverable_id
				INNER JOIN %i e ON e.id = d.owner_id
				WHERE d.owner_type = %s AND m.member_id = %d AND ( e.id = %d OR ( e.master_id = %d AND e.occurrence_type = 'generated' ) )",
				MarketingWorkflowRepository::table( MarketingWorkflowRepository::MEMBERS_TABLE ),
				MarketingWorkflowRepository::table( MarketingWorkflowRepository::DELIVERABLES_TABLE ),
				$wpdb->prefix . 'fair_event_dates',
				MarketingWorkflowRepository::OWNER_EVENT_DATE,
				(int) $member_id,
				(int) $owner_id,
				(int) $owner_id
			)
		);
	}

	/**
	 * Clear a removed schedule entry from the deliverables naming it.
	 *
	 * @param int $schedule_item_id Schedule item ID.
	 * @return void
	 */
	public function handle_schedule_item_deleted( $schedule_item_id ) {
		global $wpdb;

		if ( self::enabled() ) {
			$wpdb->update(
				MarketingWorkflowRepository::table( MarketingWorkflowRepository::DELIVERABLES_TABLE ),
				array( 'schedule_item_id' => null ),
				array( 'schedule_item_id' => (int) $schedule_item_id ),
				null,
				array( '%d' )
			);
		}
	}

	/**
	 * Remove a deleted marketing asset's deliverable. Normally the legacy
	 * delete already mirrored it; this covers deletes from elsewhere.
	 *
	 * @param int $asset_id Legacy marketing asset ID.
	 * @return void
	 */
	public function handle_marketing_asset_deleted( $asset_id ) {
		if ( self::enabled() ) {
			$this->mirror_marketing_asset( (int) $asset_id, 0 );
		}
	}

	/**
	 * Migrate every legacy asset once, then cut the review and public pages
	 * over to the workflow. Retryable: each asset is mirrored in its own
	 * transaction and matched by legacy ID, and each cutover step skips
	 * what is already done, so a run that was interrupted continues where
	 * it stopped on the next request; each completed step is recorded so it
	 * is not repeated. Two requests never migrate at the same time.
	 *
	 * @return bool Whether the migration is complete.
	 */
	public function maybe_migrate() {
		global $wpdb;

		if ( self::migrated() ) {
			return true;
		}
		if ( ! self::enabled() || ! MarketingAssetRepository::is_installed() ) {
			return false;
		}
		if ( '1' !== (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK( %s, 0 )', self::LOCK ) ) ) {
			return false;
		}

		try {
			$complete = self::COPY_VERSION === (string) get_option( self::MIGRATION_OPTION, '' ) || $this->migrate_all();
			if ( $complete ) {
				update_option( self::MIGRATION_OPTION, self::COPY_VERSION, false );
				$complete = $this->cut_over();
			}
			if ( $complete ) {
				update_option( self::MIGRATION_OPTION, self::MIGRATION_VERSION, false );
			}
		} finally {
			$wpdb->query( $wpdb->prepare( 'SELECT RELEASE_LOCK( %s )', self::LOCK ) );
		}

		return $complete;
	}

	/**
	 * The cutover of the review and public pages (#2733):
	 *
	 * - a copied marketing asset that was never published because it was
	 *   in an open review request when it was copied, and whose request has
	 *   closed since, is published as a legacy import, as the public page
	 *   showed it before the copy. Assets still in an open request stay in
	 *   Production and leave the public page;
	 * - requests made on legacy marketing and production assets get the
	 *   revisions those assets became, so their personal links keep
	 *   working on the revision review.
	 *
	 * @return bool Whether every step succeeded.
	 */
	private function cut_over() {
		global $wpdb;

		$complete = true;
		$ids      = $wpdb->get_col(
			$wpdb->prepare(
				'SELECT d.id FROM %i d LEFT JOIN %i p ON p.deliverable_id = d.id WHERE d.legacy_source = %s AND p.id IS NULL ORDER BY d.id ASC',
				MarketingWorkflowRepository::table( MarketingWorkflowRepository::DELIVERABLES_TABLE ),
				MarketingWorkflowRepository::table( MarketingWorkflowRepository::PUBLICATIONS_TABLE ),
				MarketingWorkflowRepository::LEGACY_MARKETING
			)
		);
		foreach ( (array) $ids as $id ) {
			$complete = $this->in_transaction(
				function () use ( $id ) {
					return $this->publish_closed_review( (int) $id );
				}
			) && $complete;
		}

		if ( MarketingReviewRepository::is_installed() ) {
			// Also with Team Members off, so links work when it is back on.
			MarketingReviewRepository::maybe_install();
			$reviews = new MarketingReviewRepository();
			foreach ( $reviews->legacy_reviews() as $review ) {
				$complete = $this->in_transaction(
					function () use ( $reviews, $review ) {
						return $this->map_review( $reviews, $review );
					}
				) && $complete;
			}
		}

		return $complete;
	}

	/**
	 * Publish a never-published copied marketing asset whose review request
	 * has closed, as a legacy import of the revision that mirrors it.
	 *
	 * @param int $deliverable_id Deliverable ID.
	 * @return bool
	 */
	private function publish_closed_review( $deliverable_id ) {
		$deliverable = $this->repository->find_deliverable( $deliverable_id, true );
		if ( ! $deliverable || $this->repository->publication_history( $deliverable_id ) ) {
			return true;
		}
		$legacy = ( new MarketingAssetRepository() )->find( (int) $deliverable['legacy_id'] );
		if ( ! $legacy || $this->in_open_review( (int) $legacy['id'] ) ) {
			return true;
		}
		$alternative = $this->repository->alternatives_for( array( $deliverable_id ) );
		$revisions   = $alternative ? $this->legacy_revisions( (int) $alternative[0]['id'] ) : array();
		if ( ! $revisions ) {
			return true;
		}

		return (bool) $this->repository->publish(
			$deliverable_id,
			array(
				'revision_id'          => (int) end( $revisions )['id'],
				'text'                 => $legacy['text'],
				'text_format'          => $legacy['text_format'],
				'use_from'             => $legacy['use_from'],
				'use_to'               => $legacy['use_to'],
				'resolved_revision_id' => $this->repository->max_revision_id( $deliverable_id ),
				'approved_by'          => null,
				'approved_at'          => null,
				'legacy_import'        => true,
			)
		);
	}

	/**
	 * Give a legacy request the revisions its assets became: a marketing
	 * version or a still, the revision current when the request was made;
	 * a video, every revision it had, as its review page showed them.
	 *
	 * @param MarketingReviewRepository $reviews Review storage.
	 * @param array                     $review  `legacy_reviews()` entry.
	 * @return bool
	 */
	private function map_review( MarketingReviewRepository $reviews, array $review ) {
		$source = MarketingReviewRepository::WORKFLOW_PRODUCTION === $review['workflow']
			? MarketingWorkflowRepository::LEGACY_PRODUCTION
			: MarketingWorkflowRepository::LEGACY_MARKETING;

		foreach ( $review['asset_ids'] as $asset_id ) {
			$deliverable = $this->repository->find_legacy_deliverable( $source, (int) $asset_id );
			if ( ! $deliverable ) {
				continue;
			}
			$alternative = $this->repository->alternatives_for( array( $deliverable['id'] ) );
			$revisions   = $alternative ? $this->legacy_revisions( (int) $alternative[0]['id'] ) : array();
			if ( ! $revisions ) {
				continue;
			}
			$ids = MarketingWorkflowRepository::KIND_VIDEO === $deliverable['kind']
				? wp_list_pluck( $revisions, 'id' )
				: array( self::revision_at( $revisions, $review['created_at'] ) );
			foreach ( $ids as $revision_id ) {
				if ( ! $reviews->insert_review_revision( $review['id'], (int) $revision_id ) ) {
					return false;
				}
			}
		}
		return true;
	}

	/**
	 * Mirror every legacy asset, each in its own transaction.
	 *
	 * @return bool Whether every asset was mirrored.
	 */
	private function migrate_all() {
		global $wpdb;

		$complete = true;
		$ids      = $wpdb->get_col( $wpdb->prepare( 'SELECT id FROM %i ORDER BY id ASC', MarketingAssetRepository::assets_table() ) );
		foreach ( (array) $ids as $id ) {
			$complete = $this->in_transaction(
				function () use ( $id ) {
					return $this->mirror_marketing_asset( (int) $id, 0 );
				}
			) && $complete;
		}

		if ( ProductionAssetRepository::is_installed() ) {
			$ids = $wpdb->get_col( $wpdb->prepare( 'SELECT id FROM %i ORDER BY id ASC', ProductionAssetRepository::table( ProductionAssetRepository::ASSETS_TABLE ) ) );
			foreach ( (array) $ids as $id ) {
				$complete = $this->in_transaction(
					function () use ( $id ) {
						return $this->mirror_production_asset( (int) $id );
					}
				) && $complete;
			}
		}

		return $complete;
	}

	/**
	 * Run a callback in a transaction, committing only when it succeeds.
	 *
	 * @param callable $callback Returns bool.
	 * @return bool
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	private function in_transaction( callable $callback ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		try {
			$ok = (bool) $callback();
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}
		if ( $ok ) {
			$wpdb->query( 'COMMIT' );
		} else {
			$wpdb->query( 'ROLLBACK' );
		}
		return $ok;
	}

	/**
	 * Mirror one legacy marketing asset, or remove its deliverable when the
	 * asset is gone.
	 *
	 * @param int $asset_id Legacy marketing asset ID.
	 * @param int $user_id  Signed-in user making the legacy write; 0 for the migration and cleanup.
	 * @return bool
	 */
	public function mirror_marketing_asset( $asset_id, $user_id ) {
		$legacy      = ( new MarketingAssetRepository() )->find( (int) $asset_id );
		$deliverable = $this->repository->find_legacy_deliverable( MarketingWorkflowRepository::LEGACY_MARKETING, (int) $asset_id, true );

		if ( ! $legacy ) {
			return $deliverable ? $this->repository->delete_deliverables( array( $deliverable['id'] ) ) : true;
		}

		$is_new = ! $deliverable;
		if ( $is_new ) {
			$deliverable_id = $this->repository->insert_deliverable(
				array(
					'owner_type'       => MarketingWorkflowRepository::OWNER_EVENT_DATE,
					'owner_id'         => (int) $legacy['event_date_id'],
					'kind'             => MarketingWorkflowRepository::KIND_IMAGE,
					'label'            => $legacy['label'],
					'schedule_item_id' => $legacy['schedule_item_id'],
					'position'         => (int) $legacy['id'],
					'legacy_source'    => MarketingWorkflowRepository::LEGACY_MARKETING,
					'legacy_id'        => (int) $legacy['id'],
					'created_at'       => $legacy['created_at'],
				)
			);
			if ( ! $deliverable_id ) {
				return false;
			}
		} else {
			$deliverable_id = (int) $deliverable['id'];
			if ( ! $this->repository->update_deliverable(
				$deliverable_id,
				array(
					'label'            => $legacy['label'],
					'schedule_item_id' => $legacy['schedule_item_id'],
				)
			) ) {
				return false;
			}
		}

		$alternative_id = $this->first_alternative( $deliverable_id, $legacy['created_at'] );
		if ( ! $alternative_id ) {
			return false;
		}

		$media = array();
		if ( $legacy['attachment_id'] || $legacy['image_removed'] || $legacy['source_attachment_id'] ) {
			$media[] = array(
				'role'                 => MarketingWorkflowRepository::ROLE_IMAGE,
				'attachment_id'        => $legacy['attachment_id'],
				'source_attachment_id' => $legacy['source_attachment_id'],
				'removed'              => $legacy['image_removed'] && ! $legacy['attachment_id'],
			);
		}

		$revisions = $this->legacy_revisions( $alternative_id );
		$latest    = $revisions ? end( $revisions ) : null;
		$added     = false;
		if ( ! $latest || ! self::same_media( $latest['media'], $media ) ) {
			$revision_id = $this->repository->insert_revision(
				$alternative_id,
				array(
					'text'        => $legacy['text'],
					'text_format' => $legacy['text_format'],
					'origin'      => MarketingWorkflowRepository::ORIGIN_LEGACY,
					'created_by'  => (int) $user_id,
					'created_at'  => $is_new ? $legacy['created_at'] : null,
				),
				$media
			);
			if ( ! $revision_id ) {
				return false;
			}
			$added     = true;
			$latest    = $this->repository->find_revision( $revision_id );
			$revisions = $this->legacy_revisions( $alternative_id );
		} elseif ( $latest['text'] !== $legacy['text'] || $latest['text_format'] !== $legacy['text_format'] ) {
			if ( ! $this->repository->update_revision_text( $latest['id'], $legacy['text'], $legacy['text_format'] ) ) {
				return false;
			}
		}

		if ( ! $this->repository->replace_members( $deliverable_id, $legacy['disclosures'] ) ) {
			return false;
		}

		if ( ! $this->mirror_marketing_feedback( (int) $legacy['id'], $revisions ) ) {
			return false;
		}

		return $this->mirror_marketing_publication( $deliverable_id, $legacy, $latest, $is_new, $added, (int) $user_id );
	}

	/**
	 * Keep a mirrored marketing asset's publication in step with its
	 * public behaviour.
	 *
	 * @param int   $deliverable_id Deliverable ID.
	 * @param array $legacy         Legacy row.
	 * @param array $latest         Latest mirrored revision.
	 * @param bool  $is_new         Whether the deliverable was just created.
	 * @param bool  $added          Whether a revision was just added.
	 * @param int   $user_id        Signed-in user, 0 for none.
	 * @return bool
	 */
	private function mirror_marketing_publication( $deliverable_id, array $legacy, array $latest, $is_new, $added, $user_id ) {
		$publications = $this->repository->active_publications_for( array( $deliverable_id ) );
		$publication  = $publications[ $deliverable_id ] ?? null;
		$fields       = array(
			'text'        => $legacy['text'],
			'text_format' => $legacy['text_format'],
			'use_from'    => $legacy['use_from'],
			'use_to'      => $legacy['use_to'],
		);

		$publish = ( $is_new && ! $this->in_open_review( (int) $legacy['id'] ) )
			|| ( $publication && $added );
		if ( $publish ) {
			return (bool) $this->repository->publish(
				$deliverable_id,
				array_merge(
					$fields,
					array(
						'revision_id'          => $latest['id'],
						'resolved_revision_id' => $this->repository->max_revision_id( $deliverable_id ),
						'approved_by'          => $user_id ? $user_id : null,
						'approved_at'          => $user_id ? current_time( 'mysql', true ) : null,
						'legacy_import'        => ! $user_id,
					)
				)
			);
		}

		// A text or usage-day edit of a published asset changes what the
		// public page shows, unless an organizer has since published a
		// native revision of this deliverable.
		if ( ! $publication || $publication['revision_id'] !== $latest['id'] ) {
			return true;
		}

		// Other words are a new approval (#2746): what was published before
		// stays as it was, and the item is unpublished again. It settles no
		// more revisions than the approval it replaces.
		if ( $publication['text'] !== $fields['text'] || $publication['text_format'] !== $fields['text_format'] ) {
			return (bool) $this->repository->publish(
				$deliverable_id,
				array_merge(
					$fields,
					array(
						'revision_id'          => $latest['id'],
						'resolved_revision_id' => $publication['resolved_revision_id'],
						'approved_by'          => $user_id ? $user_id : $publication['approved_by'],
						'approved_at'          => $user_id ? current_time( 'mysql', true ) : $publication['approved_at'],
						'legacy_import'        => ! $user_id && $publication['legacy_import'],
					)
				)
			);
		}

		if ( $publication['use_from'] !== $fields['use_from'] || $publication['use_to'] !== $fields['use_to'] ) {
			return $this->repository->update_publication_days( $publication['id'], $fields['use_from'], $fields['use_to'] );
		}

		return true;
	}

	/**
	 * Mirror a marketing asset's comments and verdicts onto its revisions.
	 *
	 * @param int     $asset_id  Legacy asset ID.
	 * @param array[] $revisions Mirrored revisions, oldest first.
	 * @return bool
	 */
	private function mirror_marketing_feedback( $asset_id, array $revisions ) {
		if ( ! self::copies_feedback() || ! MarketingReviewRepository::is_installed() || ! $revisions ) {
			return true;
		}

		$feedback = ( new MarketingReviewRepository() )->feedback_for_assets( array( $asset_id ) );
		$kept     = array();
		foreach ( $feedback['comments'] as $comment ) {
			$kept[] = (int) $comment['id'];
			if ( ! $this->repository->upsert_legacy_comment(
				array(
					'revision_id'    => self::revision_at( $revisions, $comment['created_at'] ),
					'user_id'        => 0,
					'member_id'      => (int) $comment['member_id'],
					'invitation_id'  => (int) $comment['invitation_id'],
					'body'           => $comment['body'],
					'submission_key' => $comment['submission_key'],
					'legacy_source'  => MarketingWorkflowRepository::LEGACY_MARKETING,
					'legacy_id'      => (int) $comment['id'],
					'created_at'     => $comment['created_at'],
				)
			) ) {
				return false;
			}
		}

		$revision_ids = wp_list_pluck( $revisions, 'id' );
		if ( ! $this->repository->prune_legacy_comments( $revision_ids, MarketingWorkflowRepository::LEGACY_MARKETING, $kept ) ) {
			return false;
		}

		$verdicts = array();
		foreach ( $feedback['reactions'] as $reaction ) {
			$verdicts[] = array(
				'revision_id'   => self::revision_at( $revisions, $reaction['updated_at'] ),
				'member_id'     => (int) $reaction['member_id'],
				'verdict'       => 'love' === $reaction['reaction'] ? 'approve' : 'reject',
				'invitation_id' => $reaction['invitation_id'],
				'updated_at'    => $reaction['updated_at'],
			);
		}

		return $this->repository->replace_legacy_verdicts( $revision_ids, MarketingWorkflowRepository::LEGACY_MARKETING, $verdicts );
	}

	/**
	 * Mirror one legacy production asset, or remove its deliverable when the
	 * asset is gone. Production assets are never published.
	 *
	 * @param int $asset_id Legacy production asset ID.
	 * @return bool
	 */
	public function mirror_production_asset( $asset_id ) {
		if ( ! ProductionAssetRepository::is_installed() ) {
			return true;
		}

		$production  = new ProductionAssetRepository();
		$legacy      = $production->find( (int) $asset_id );
		$deliverable = $this->repository->find_legacy_deliverable( MarketingWorkflowRepository::LEGACY_PRODUCTION, (int) $asset_id, true );

		if ( ! $legacy ) {
			return $deliverable ? $this->repository->delete_deliverables( array( $deliverable['id'] ) ) : true;
		}

		$source_id = null;
		if ( $legacy['marketing_asset_id'] ) {
			$source = $this->repository->find_legacy_deliverable( MarketingWorkflowRepository::LEGACY_MARKETING, $legacy['marketing_asset_id'] );
			if ( ! $source && $this->mirror_marketing_asset( $legacy['marketing_asset_id'], 0 ) ) {
				$source = $this->repository->find_legacy_deliverable( MarketingWorkflowRepository::LEGACY_MARKETING, $legacy['marketing_asset_id'] );
			}
			$source_id = $source ? (int) $source['id'] : null;
		}

		$is_video = ProductionAssetRepository::KIND_VIDEO === $legacy['kind'];
		if ( ! $deliverable ) {
			$deliverable_id = $this->repository->insert_deliverable(
				array(
					'owner_type'            => MarketingWorkflowRepository::OWNER_EVENT_DATE,
					'owner_id'              => (int) $legacy['event_date_id'],
					'kind'                  => $is_video ? MarketingWorkflowRepository::KIND_VIDEO : MarketingWorkflowRepository::KIND_IMAGE,
					'label'                 => $legacy['title'],
					'source_deliverable_id' => $source_id,
					'position'              => (int) $legacy['id'],
					'legacy_source'         => MarketingWorkflowRepository::LEGACY_PRODUCTION,
					'legacy_id'             => (int) $legacy['id'],
					'created_by'            => (int) $legacy['created_by'],
					'created_at'            => $legacy['created_at'],
				)
			);
			if ( ! $deliverable_id ) {
				return false;
			}
		} else {
			$deliverable_id = (int) $deliverable['id'];
			if ( ! $this->repository->update_deliverable(
				$deliverable_id,
				array(
					'label'                 => $legacy['title'],
					'source_deliverable_id' => $source_id,
				)
			) ) {
				return false;
			}
		}

		$alternative_id = $this->first_alternative( $deliverable_id, $legacy['created_at'], (int) $legacy['created_by'] );
		if ( ! $alternative_id ) {
			return false;
		}

		$revisions = $this->legacy_revisions( $alternative_id );
		if ( $is_video ) {
			$mirrored = array_filter( wp_list_pluck( $revisions, 'legacy_revision_id' ) );
			foreach ( $production->revisions_for_assets( array( (int) $legacy['id'] ) ) as $legacy_revision ) {
				if ( in_array( (int) $legacy_revision['id'], $mirrored, true ) ) {
					continue;
				}
				$ok = $this->repository->insert_revision(
					$alternative_id,
					array(
						'origin'             => MarketingWorkflowRepository::ORIGIN_LEGACY,
						'legacy_revision_id' => (int) $legacy_revision['id'],
						'created_by'         => (int) $legacy_revision['created_by'],
						'created_at'         => $legacy_revision['created_at'],
					),
					array(
						array(
							'role'          => MarketingWorkflowRepository::ROLE_VIDEO,
							'attachment_id' => (int) $legacy_revision['attachment_id'],
						),
					)
				);
				if ( ! $ok ) {
					return false;
				}
			}
		} else {
			$media  = array(
				array(
					'role'                 => MarketingWorkflowRepository::ROLE_IMAGE,
					'attachment_id'        => $legacy['attachment_id'],
					'source_attachment_id' => $legacy['source_attachment_id'],
				),
			);
			$latest = $revisions ? end( $revisions ) : null;
			if ( ! $latest || ! self::same_media( $latest['media'], $media ) ) {
				$ok = $this->repository->insert_revision(
					$alternative_id,
					array(
						'origin'     => MarketingWorkflowRepository::ORIGIN_LEGACY,
						'created_by' => (int) $legacy['created_by'],
						'created_at' => $revisions ? null : $legacy['created_at'],
					),
					$media
				);
				if ( ! $ok ) {
					return false;
				}
			}
		}

		return $this->mirror_production_feedback( $production, (int) $legacy['id'], $this->legacy_revisions( $alternative_id ) );
	}

	/**
	 * Mirror a production asset's comments and verdicts onto its revisions.
	 *
	 * @param ProductionAssetRepository $production Legacy storage.
	 * @param int                       $asset_id   Legacy asset ID.
	 * @param array[]                   $revisions  Mirrored revisions, oldest first.
	 * @return bool
	 */
	private function mirror_production_feedback( ProductionAssetRepository $production, $asset_id, array $revisions ) {
		if ( ! self::copies_feedback() || ! $revisions ) {
			return true;
		}

		$by_legacy = array();
		foreach ( $revisions as $revision ) {
			if ( $revision['legacy_revision_id'] ) {
				$by_legacy[ $revision['legacy_revision_id'] ] = $revision['id'];
			}
		}
		$target = static function ( $legacy_revision_id, $at ) use ( $by_legacy, $revisions ) {
			return $legacy_revision_id && isset( $by_legacy[ $legacy_revision_id ] )
				? $by_legacy[ $legacy_revision_id ]
				: self::revision_at( $revisions, $at );
		};

		$kept = array();
		foreach ( $production->comments_for_assets( array( $asset_id ) ) as $comment ) {
			$kept[] = (int) $comment['id'];
			if ( ! $this->repository->upsert_legacy_comment(
				array(
					'revision_id'    => $target( $comment['revision_id'], $comment['created_at'] ),
					'user_id'        => (int) $comment['user_id'],
					'member_id'      => (int) $comment['member_id'],
					'invitation_id'  => (int) $comment['invitation_id'],
					'body'           => $comment['body'],
					'submission_key' => $comment['submission_key'],
					'legacy_source'  => MarketingWorkflowRepository::LEGACY_PRODUCTION,
					'legacy_id'      => (int) $comment['id'],
					'created_at'     => $comment['created_at'],
				)
			) ) {
				return false;
			}
		}

		$revision_ids = wp_list_pluck( $revisions, 'id' );
		if ( ! $this->repository->prune_legacy_comments( $revision_ids, MarketingWorkflowRepository::LEGACY_PRODUCTION, $kept ) ) {
			return false;
		}

		$verdicts = array();
		foreach ( $production->verdicts_for_assets( array( $asset_id ) ) as $verdict ) {
			$verdicts[] = array(
				'revision_id'   => $target( $verdict['revision_id'], $verdict['updated_at'] ),
				'member_id'     => (int) $verdict['member_id'],
				'verdict'       => $verdict['verdict'],
				'invitation_id' => $verdict['invitation_id'],
				'updated_at'    => $verdict['updated_at'],
			);
		}

		return $this->repository->replace_legacy_verdicts( $revision_ids, MarketingWorkflowRepository::LEGACY_PRODUCTION, $verdicts );
	}

	/**
	 * Whether a legacy marketing asset is in an open review request: one
	 * with at least one unrevoked invitation. Membership is not checked, so
	 * the answer is the same with Team Members off.
	 *
	 * @param int $asset_id Legacy asset ID.
	 * @return bool
	 */
	public function in_open_review( $asset_id ) {
		global $wpdb;

		if ( ! MarketingReviewRepository::is_installed() ) {
			return false;
		}

		return (bool) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT 1 FROM %i ra INNER JOIN %i r ON r.id = ra.review_id AND r.workflow = %s
				INNER JOIN %i i ON i.review_id = r.id AND i.revoked_at IS NULL
				WHERE ra.asset_id = %d LIMIT 1',
				MarketingReviewRepository::table( MarketingReviewRepository::ASSETS_TABLE ),
				MarketingReviewRepository::table( MarketingReviewRepository::REVIEWS_TABLE ),
				MarketingReviewRepository::WORKFLOW_MARKETING,
				MarketingReviewRepository::table( MarketingReviewRepository::INVITATIONS_TABLE ),
				(int) $asset_id
			)
		);
	}

	/**
	 * The first alternative of a deliverable, created when missing.
	 *
	 * @param int    $deliverable_id Deliverable ID.
	 * @param string $created_at     Creation time for a new one.
	 * @param int    $user_id        Creator of a new one.
	 * @return int Alternative ID, 0 on failure.
	 */
	private function first_alternative( $deliverable_id, $created_at, $user_id = 0 ) {
		$alternatives = $this->repository->alternatives_for( array( $deliverable_id ) );
		if ( $alternatives ) {
			return (int) $alternatives[0]['id'];
		}
		return $this->repository->insert_alternative( $deliverable_id, '', (int) $user_id, $created_at );
	}

	/**
	 * Mirrored (legacy-origin) revisions of an alternative, oldest first.
	 *
	 * @param int $alternative_id Alternative ID.
	 * @return array[]
	 */
	private function legacy_revisions( $alternative_id ) {
		return array_values(
			array_filter(
				$this->repository->revisions_for( array( $alternative_id ) ),
				static function ( $revision ) {
					return MarketingWorkflowRepository::ORIGIN_LEGACY === $revision['origin'];
				}
			)
		);
	}

	/**
	 * The revision current at a moment: the latest created at or before it,
	 * else the first.
	 *
	 * @param array[] $revisions Revisions, oldest first.
	 * @param string  $at        UTC time.
	 * @return int Revision ID.
	 */
	private static function revision_at( array $revisions, $at ) {
		$found = (int) $revisions[0]['id'];
		foreach ( $revisions as $revision ) {
			if ( strcmp( $revision['created_at'], (string) $at ) <= 0 ) {
				$found = (int) $revision['id'];
			}
		}
		return $found;
	}

	/**
	 * Whether stored media hold the same files as the legacy row, in order.
	 * A file that no longer exists (or that WordPress is deleting) counts as
	 * none on both sides, so a deletion is not a new revision.
	 *
	 * @param array[] $stored Stored media rows.
	 * @param array[] $wanted Media from the legacy row.
	 * @return bool
	 */
	private static function same_media( array $stored, array $wanted ) {
		$key = static function ( array $items ) {
			$out = array();
			foreach ( $items as $item ) {
				$out[] = array(
					$item['role'],
					self::existing( $item['attachment_id'] ?? null ),
					self::existing( $item['source_attachment_id'] ?? null ),
				);
			}
			// A media row with no remaining file equals no media row.
			return array_values(
				array_filter(
					$out,
					static function ( $entry ) {
						return $entry[1] || $entry[2];
					}
				)
			);
		};

		return $key( $stored ) === $key( $wanted );
	}

	/**
	 * An attachment ID that still exists, else 0.
	 *
	 * @param int|null $id Attachment ID.
	 * @return int
	 */
	private static function existing( $id ) {
		$id = (int) $id;
		if ( ! $id || $id === self::$deleting_attachment ) {
			return 0;
		}
		return get_post( $id ) ? $id : 0;
	}
}
