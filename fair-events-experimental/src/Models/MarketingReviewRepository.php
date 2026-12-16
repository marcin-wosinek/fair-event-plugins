<?php
/**
 * Marketing design review storage.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Models;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Reads and writes design feedback requests on marketing assets and the
 * responses team members leave (#2631).
 *
 * Five site-scoped tables:
 *
 * - reviews: one request, on the exact event date its assets belong to;
 * - review assets: the asset versions a request includes;
 * - invitations: one personal link per recipient of a request. Only the
 *   SHA-256 hash of the link's token is stored. A revoked invitation keeps
 *   its row (and `revoked_at`) and never becomes active again;
 * - comments: written feedback on one asset version by one team member,
 *   unique per member and client submission key, so a retried submission
 *   stores one comment;
 * - reactions: the current verdict of one member on one asset version, one
 *   row per pair. The stored values predate the wording: `love` is shown
 *   as Approve and `dislike` as Reject (#2744).
 *
 * Responses belong to the marketing workflow only and are keyed by asset
 * and team member: an invitation ID records which link a response came
 * through, null for a signed-in team member. Nothing here is gated on a
 * bundle; turning one off keeps every row.
 */
class MarketingReviewRepository {

	/**
	 * Schema version.
	 */
	public const DB_VERSION = '4';

	/**
	 * Option holding the installed schema version.
	 */
	public const DB_VERSION_OPTION = 'fair_events_experimental_marketing_reviews_db_version';

	/**
	 * Table suffixes.
	 */
	public const REVIEWS_TABLE     = 'fair_events_marketing_reviews';
	public const ASSETS_TABLE      = 'fair_events_marketing_review_assets';
	public const INVITATIONS_TABLE = 'fair_events_marketing_review_invitations';
	public const COMMENTS_TABLE    = 'fair_events_marketing_feedback_comments';
	public const REACTIONS_TABLE   = 'fair_events_marketing_feedback_reactions';
	public const REVISIONS_TABLE   = 'fair_events_marketing_review_revisions';

	/**
	 * Workflows a request belongs to: the marketing design review (#2631) or
	 * the production review (#2633). Production requests list production
	 * asset IDs; the rest of the storage is shared.
	 */
	public const WORKFLOW_MARKETING  = 'marketing';
	public const WORKFLOW_PRODUCTION = 'production';

	/**
	 * Requests on marketing workflow revisions (#2733). Their scope is in
	 * the review revisions table; requests of the two older workflows get
	 * their revisions there too when the review moves to the workflow.
	 */
	public const WORKFLOW_DELIVERABLES = 'deliverables';

	/**
	 * What a request is on (#2745): an event date, or a marketing occasion.
	 * The `event_date_id` column holds the owner's ID; requests made before
	 * occasions had reviews default to event dates, so their IDs and links
	 * are unchanged.
	 */
	public const OWNER_EVENT_DATE = 'event_date';
	public const OWNER_OCCASION   = 'occasion';

	/**
	 * Start of a stored token hash whose personal link was ended without
	 * revoking the invitation (#2805). A SHA-256 hex hash never starts
	 * with it, so no token matches.
	 */
	public const RETIRED_LINK_PREFIX = 'retired-';

	/**
	 * Accepted reactions.
	 */
	public const REACTIONS = array( 'love', 'dislike' );

	/**
	 * Full table name.
	 *
	 * @param string $suffix Table suffix constant.
	 * @return string
	 */
	public static function table( $suffix ) {
		global $wpdb;
		return $wpdb->prefix . $suffix;
	}

	/**
	 * Whether the tables have been installed on this site.
	 *
	 * @return bool
	 */
	public static function is_installed() {
		return '' !== (string) get_option( self::DB_VERSION_OPTION, '' );
	}

	/**
	 * Install or upgrade the tables when the stored version differs.
	 *
	 * @return void
	 */
	public static function maybe_install() {
		if ( self::DB_VERSION !== (string) get_option( self::DB_VERSION_OPTION, '' ) ) {
			self::install();
		}
	}

	/**
	 * Install or upgrade the tables. dbDelta keeps existing rows.
	 *
	 * @return void
	 */
	public static function install() {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$charset     = $wpdb->get_charset_collate();
		$reviews     = self::table( self::REVIEWS_TABLE );
		$assets      = self::table( self::ASSETS_TABLE );
		$invitations = self::table( self::INVITATIONS_TABLE );
		$comments    = self::table( self::COMMENTS_TABLE );
		$reactions   = self::table( self::REACTIONS_TABLE );
		$revisions   = self::table( self::REVISIONS_TABLE );

		dbDelta(
			"CREATE TABLE {$reviews} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				event_date_id bigint(20) unsigned NOT NULL,
				owner_type varchar(16) NOT NULL DEFAULT 'event_date',
				workflow varchar(16) NOT NULL DEFAULT 'marketing',
				created_by bigint(20) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				PRIMARY KEY  (id),
				KEY event_date_workflow (event_date_id,workflow),
				KEY owner (owner_type,event_date_id)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$assets} (
				review_id bigint(20) unsigned NOT NULL,
				asset_id bigint(20) unsigned NOT NULL,
				PRIMARY KEY  (review_id,asset_id),
				KEY asset_id (asset_id)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$invitations} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				review_id bigint(20) unsigned NOT NULL,
				member_id bigint(20) unsigned NOT NULL,
				token_hash char(64) NOT NULL,
				created_at datetime NOT NULL,
				revoked_at datetime DEFAULT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY token_hash (token_hash),
				KEY review_member (review_id,member_id),
				KEY member_id (member_id)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$comments} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				asset_id bigint(20) unsigned NOT NULL,
				member_id bigint(20) unsigned NOT NULL,
				invitation_id bigint(20) unsigned DEFAULT NULL,
				body text NOT NULL,
				submission_key char(36) NOT NULL,
				created_at datetime NOT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY member_submission (member_id,submission_key),
				KEY asset_id (asset_id)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$reactions} (
				asset_id bigint(20) unsigned NOT NULL,
				member_id bigint(20) unsigned NOT NULL,
				reaction varchar(16) NOT NULL,
				invitation_id bigint(20) unsigned DEFAULT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (asset_id,member_id),
				KEY member_id (member_id)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$revisions} (
				review_id bigint(20) unsigned NOT NULL,
				revision_id bigint(20) unsigned NOT NULL,
				PRIMARY KEY  (review_id,revision_id),
				KEY revision_id (revision_id)
			) {$charset};"
		);

		update_option( self::DB_VERSION_OPTION, self::DB_VERSION );
	}

	/**
	 * Insert a review request.
	 *
	 * @param int    $event_date_id Owner ID: an event date, or an occasion.
	 * @param int    $user_id       Organizer who created it.
	 * @param string $workflow      Workflow the request belongs to.
	 * @param string $owner_type    Owner type.
	 * @return int New review ID, 0 on failure.
	 */
	public function insert_review( $event_date_id, $user_id, $workflow = self::WORKFLOW_MARKETING, $owner_type = self::OWNER_EVENT_DATE ) {
		global $wpdb;

		$ok = $wpdb->insert(
			self::table( self::REVIEWS_TABLE ),
			array(
				'event_date_id' => (int) $event_date_id,
				'owner_type'    => self::OWNER_OCCASION === $owner_type ? self::OWNER_OCCASION : self::OWNER_EVENT_DATE,
				'workflow'      => self::clean_workflow( $workflow ),
				'created_by'    => (int) $user_id,
				'created_at'    => current_time( 'mysql', true ),
			),
			array( '%d', '%s', '%s', '%d', '%s' )
		);

		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * Add an asset version to a review request.
	 *
	 * @param int $review_id Review ID.
	 * @param int $asset_id  Asset ID.
	 * @return bool
	 */
	public function insert_review_asset( $review_id, $asset_id ) {
		global $wpdb;

		return (bool) $wpdb->insert(
			self::table( self::ASSETS_TABLE ),
			array(
				'review_id' => (int) $review_id,
				'asset_id'  => (int) $asset_id,
			),
			array( '%d', '%d' )
		);
	}

	/**
	 * Add a workflow revision to a review request; a repeat is a no-op.
	 *
	 * @param int $review_id   Review ID.
	 * @param int $revision_id Revision ID.
	 * @return bool
	 */
	public function insert_review_revision( $review_id, $revision_id ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i ( review_id, revision_id ) VALUES ( %d, %d )',
				self::table( self::REVISIONS_TABLE ),
				(int) $review_id,
				(int) $revision_id
			)
		);
	}

	/**
	 * Revision IDs of a review request, ascending.
	 *
	 * @param int $review_id Review ID.
	 * @return int[]
	 */
	public function review_revision_ids( $review_id ) {
		global $wpdb;

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare( 'SELECT revision_id FROM %i WHERE review_id = %d ORDER BY revision_id ASC', self::table( self::REVISIONS_TABLE ), (int) $review_id )
			)
		);
	}

	/**
	 * An event date's review requests of every workflow, newest first,
	 * with their revision IDs and invitations.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array[] `{ id, workflow, created_at, created_by, revision_ids, invitations }`.
	 */
	public function revision_reviews_for_event_date( $event_date_id ) {
		return $this->revision_reviews_for_owner( self::OWNER_EVENT_DATE, $event_date_id );
	}

	/**
	 * An owner's review requests, newest first, with their revision IDs and
	 * invitations.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @return array[] `{ id, workflow, created_at, created_by, revision_ids, invitations }`.
	 */
	public function revision_reviews_for_owner( $owner_type, $owner_id ) {
		global $wpdb;

		$event_date_id = (int) $owner_id;
		$reviews       = (array) $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE owner_type = %s AND event_date_id = %d ORDER BY id DESC', self::table( self::REVIEWS_TABLE ), (string) $owner_type, $event_date_id ),
			ARRAY_A
		);
		if ( ! $reviews ) {
			return array();
		}

		$out = array();
		foreach ( $reviews as $review ) {
			$out[ (int) $review['id'] ] = array(
				'id'           => (int) $review['id'],
				'workflow'     => self::clean_workflow( $review['workflow'] ),
				'created_at'   => (string) $review['created_at'],
				'created_by'   => (int) $review['created_by'],
				'revision_ids' => array(),
				'invitations'  => array(),
			);
		}
		$in = implode( ',', array_map( 'intval', array_keys( $out ) ) );

		$revisions = (array) $wpdb->get_results(
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
			$wpdb->prepare( "SELECT review_id, revision_id FROM %i WHERE review_id IN ( {$in} ) ORDER BY revision_id ASC", self::table( self::REVISIONS_TABLE ) ),
			ARRAY_A
		);
		$invitations = (array) $wpdb->get_results(
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
			$wpdb->prepare( "SELECT i.*, r.event_date_id, r.owner_type, r.workflow FROM %i AS i INNER JOIN %i AS r ON r.id = i.review_id WHERE i.review_id IN ( {$in} ) ORDER BY i.id ASC", self::table( self::INVITATIONS_TABLE ), self::table( self::REVIEWS_TABLE ) ),
			ARRAY_A
		);

		foreach ( $revisions as $row ) {
			$out[ (int) $row['review_id'] ]['revision_ids'][] = (int) $row['revision_id'];
		}
		foreach ( $invitations as $row ) {
			$out[ (int) $row['review_id'] ]['invitations'][] = self::invitation( $row );
		}

		return array_values( $out );
	}

	/**
	 * Every review request of the two older workflows with its asset IDs,
	 * for moving their scope onto workflow revisions.
	 *
	 * @return array[] `{ id, workflow, created_at, asset_ids }`.
	 */
	public function legacy_reviews() {
		global $wpdb;

		$rows = (array) $wpdb->get_results(
			$wpdb->prepare(
				'SELECT r.id, r.workflow, r.created_at, ra.asset_id FROM %i AS r INNER JOIN %i AS ra ON ra.review_id = r.id WHERE r.workflow IN ( %s, %s ) ORDER BY r.id ASC, ra.asset_id ASC',
				self::table( self::REVIEWS_TABLE ),
				self::table( self::ASSETS_TABLE ),
				self::WORKFLOW_MARKETING,
				self::WORKFLOW_PRODUCTION
			),
			ARRAY_A
		);

		$out = array();
		foreach ( $rows as $row ) {
			$id = (int) $row['id'];
			if ( ! isset( $out[ $id ] ) ) {
				$out[ $id ] = array(
					'id'         => $id,
					'workflow'   => self::clean_workflow( $row['workflow'] ),
					'created_at' => (string) $row['created_at'],
					'asset_ids'  => array(),
				);
			}
			$out[ $id ]['asset_ids'][] = (int) $row['asset_id'];
		}
		return array_values( $out );
	}

	/**
	 * Remove deleted workflow revisions from every request.
	 *
	 * @param string $revisions_table Full name of the workflow revisions table.
	 * @return bool
	 */
	public function delete_orphaned_revisions( $revisions_table ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'DELETE x FROM %i AS x LEFT JOIN %i AS r ON r.id = x.revision_id WHERE r.id IS NULL',
				self::table( self::REVISIONS_TABLE ),
				(string) $revisions_table
			)
		);
	}

	/**
	 * Insert an active invitation.
	 *
	 * @param int    $review_id  Review ID.
	 * @param int    $member_id  Team member ID.
	 * @param string $token_hash SHA-256 hex of the token.
	 * @return int New invitation ID, 0 on failure.
	 */
	public function insert_invitation( $review_id, $member_id, $token_hash ) {
		global $wpdb;

		$ok = $wpdb->insert(
			self::table( self::INVITATIONS_TABLE ),
			array(
				'review_id'  => (int) $review_id,
				'member_id'  => (int) $member_id,
				'token_hash' => (string) $token_hash,
				'created_at' => current_time( 'mysql', true ),
			),
			array( '%d', '%d', '%s', '%s' )
		);

		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * One invitation with its review's event date.
	 *
	 * @param int  $id         Invitation ID.
	 * @param bool $for_update Lock the row (inside a transaction).
	 * @return array|null
	 */
	public function find_invitation( $id, $for_update = false ) {
		global $wpdb;

		if ( $for_update ) {
			$row = $wpdb->get_row(
				$wpdb->prepare(
					'SELECT i.*, r.event_date_id, r.owner_type, r.workflow FROM %i AS i INNER JOIN %i AS r ON r.id = i.review_id WHERE i.id = %d FOR UPDATE',
					self::table( self::INVITATIONS_TABLE ),
					self::table( self::REVIEWS_TABLE ),
					(int) $id
				),
				ARRAY_A
			);
		} else {
			$row = $wpdb->get_row(
				$wpdb->prepare(
					'SELECT i.*, r.event_date_id, r.owner_type, r.workflow FROM %i AS i INNER JOIN %i AS r ON r.id = i.review_id WHERE i.id = %d',
					self::table( self::INVITATIONS_TABLE ),
					self::table( self::REVIEWS_TABLE ),
					(int) $id
				),
				ARRAY_A
			);
		}

		return $row ? self::invitation( $row ) : null;
	}

	/**
	 * The invitation holding a token hash, with its review's event date.
	 *
	 * @param string $token_hash SHA-256 hex of the token.
	 * @return array|null
	 */
	public function find_invitation_by_hash( $token_hash ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT i.*, r.event_date_id, r.owner_type, r.workflow FROM %i AS i INNER JOIN %i AS r ON r.id = i.review_id WHERE i.token_hash = %s',
				self::table( self::INVITATIONS_TABLE ),
				self::table( self::REVIEWS_TABLE ),
				(string) $token_hash
			),
			ARRAY_A
		);

		return $row ? self::invitation( $row ) : null;
	}

	/**
	 * Revoke an invitation. Revoking a revoked one changes nothing.
	 *
	 * @param int $id Invitation ID.
	 * @return bool
	 */
	public function revoke_invitation( $id ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET revoked_at = %s WHERE id = %d AND revoked_at IS NULL',
				self::table( self::INVITATIONS_TABLE ),
				current_time( 'mysql', true ),
				(int) $id
			)
		);
	}

	/**
	 * End the personal links of members on an occasion's requests while
	 * keeping their invitations (#2805). The stored hash becomes the
	 * retired prefix and the start of the hash, which no token hashes to,
	 * so the old links never work again, even after the member is assigned
	 * back, but can still be recognized as ended. The signed-in review that
	 * reads open invitations resumes when they are assigned back.
	 *
	 * @param int   $occasion_id Occasion ID.
	 * @param int[] $member_ids  Removed members.
	 * @return bool
	 */
	public function retire_member_links_on_occasion( $occasion_id, array $member_ids ) {
		global $wpdb;

		$member_ids = array_values( array_filter( array_map( 'intval', $member_ids ) ) );
		if ( ! $member_ids ) {
			return true;
		}

		$placeholders = implode( ', ', array_fill( 0, count( $member_ids ), '%d' ) );
		return false !== $wpdb->query(
			$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One array of every value.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
				"UPDATE %i AS i INNER JOIN %i AS r ON r.id = i.review_id SET i.token_hash = CONCAT( %s, LEFT( i.token_hash, 56 ) ) WHERE r.owner_type = %s AND r.event_date_id = %d AND i.token_hash NOT LIKE %s AND i.member_id IN ( $placeholders )",
				array_merge(
					array(
						self::table( self::INVITATIONS_TABLE ),
						self::table( self::REVIEWS_TABLE ),
						self::RETIRED_LINK_PREFIX,
						self::OWNER_OCCASION,
						(int) $occasion_id,
						$wpdb->esc_like( self::RETIRED_LINK_PREFIX ) . '%',
					),
					$member_ids
				)
			)
		);
	}

	/**
	 * Revoke every active invitation of a member on reviews of the given
	 * event dates.
	 *
	 * @param int   $member_id      Team member ID.
	 * @param int[] $event_date_ids Event dates.
	 * @return bool
	 */
	public function revoke_member_on_event_dates( $member_id, array $event_date_ids ) {
		global $wpdb;

		$event_date_ids = array_values( array_filter( array_map( 'intval', $event_date_ids ) ) );
		if ( ! $event_date_ids ) {
			return true;
		}

		$placeholders = implode( ', ', array_fill( 0, count( $event_date_ids ), '%d' ) );
		return false !== $wpdb->query(
			$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One array of every value.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
				"UPDATE %i AS i INNER JOIN %i AS r ON r.id = i.review_id SET i.revoked_at = %s WHERE i.member_id = %d AND i.revoked_at IS NULL AND r.owner_type = 'event_date' AND r.event_date_id IN ( $placeholders )",
				array_merge(
					array(
						self::table( self::INVITATIONS_TABLE ),
						self::table( self::REVIEWS_TABLE ),
						current_time( 'mysql', true ),
						(int) $member_id,
					),
					$event_date_ids
				)
			)
		);
	}

	/**
	 * An event date's review requests, newest first, with their asset IDs
	 * and invitations.
	 *
	 * @param int    $event_date_id Event date ID.
	 * @param string $workflow      Workflow of the requests.
	 * @return array[] `{ id, created_at, created_by, asset_ids, invitations }`.
	 */
	public function reviews_for_event_date( $event_date_id, $workflow = self::WORKFLOW_MARKETING ) {
		global $wpdb;

		$workflow = self::clean_workflow( $workflow );
		$reviews  = (array) $wpdb->get_results(
			$wpdb->prepare(
				"SELECT * FROM %i WHERE owner_type = 'event_date' AND event_date_id = %d AND workflow = %s ORDER BY id DESC",
				self::table( self::REVIEWS_TABLE ),
				(int) $event_date_id,
				$workflow
			),
			ARRAY_A
		);
		if ( ! $reviews ) {
			return array();
		}

		$ids          = array_map( 'intval', wp_list_pluck( $reviews, 'id' ) );
		$placeholders = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );

		$assets = (array) $wpdb->get_results(
			$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One array of every value.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
				"SELECT ra.review_id, ra.asset_id FROM %i AS ra INNER JOIN %i AS a ON a.id = ra.asset_id AND a.event_date_id = %d WHERE ra.review_id IN ( $placeholders ) ORDER BY ra.asset_id ASC",
				array_merge(
					array( self::table( self::ASSETS_TABLE ), self::asset_table( $workflow ), (int) $event_date_id ),
					$ids
				)
			),
			ARRAY_A
		);

		$invitations = (array) $wpdb->get_results(
			$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One array of every value.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
				"SELECT i.*, %d AS event_date_id, %s AS workflow FROM %i AS i WHERE i.review_id IN ( $placeholders ) ORDER BY i.id ASC",
				array_merge( array( (int) $event_date_id, $workflow, self::table( self::INVITATIONS_TABLE ) ), $ids )
			),
			ARRAY_A
		);

		$out = array();
		foreach ( $reviews as $review ) {
			$out[ (int) $review['id'] ] = array(
				'id'          => (int) $review['id'],
				'created_at'  => (string) $review['created_at'],
				'created_by'  => (int) $review['created_by'],
				'asset_ids'   => array(),
				'invitations' => array(),
			);
		}
		foreach ( $assets as $row ) {
			$out[ (int) $row['review_id'] ]['asset_ids'][] = (int) $row['asset_id'];
		}
		foreach ( $invitations as $row ) {
			$out[ (int) $row['review_id'] ]['invitations'][] = self::invitation( $row );
		}

		return array_values( $out );
	}

	/**
	 * Asset IDs of a review request that still exist on its event date.
	 *
	 * @param int    $review_id     Review ID.
	 * @param int    $event_date_id Event date ID.
	 * @param string $workflow      Workflow of the request.
	 * @return int[]
	 */
	public function review_asset_ids( $review_id, $event_date_id, $workflow = self::WORKFLOW_MARKETING ) {
		global $wpdb;

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					'SELECT ra.asset_id FROM %i AS ra INNER JOIN %i AS a ON a.id = ra.asset_id WHERE ra.review_id = %d AND a.event_date_id = %d ORDER BY ra.asset_id ASC',
					self::table( self::ASSETS_TABLE ),
					self::asset_table( $workflow ),
					(int) $review_id,
					(int) $event_date_id
				)
			)
		);
	}

	/**
	 * Which of the given marketing assets were sent for review or received
	 * feedback.
	 *
	 * @param int[] $asset_ids Asset IDs.
	 * @return int[] The ones that did.
	 */
	public function assets_in_review( array $asset_ids ) {
		global $wpdb;

		$asset_ids = array_values( array_filter( array_map( 'intval', $asset_ids ) ) );
		if ( ! $asset_ids ) {
			return array();
		}

		$placeholders = implode( ', ', array_fill( 0, count( $asset_ids ), '%d' ) );
		$ids          = $wpdb->get_col(
			$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One array of every value.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
				"SELECT ra.asset_id FROM %i AS ra INNER JOIN %i AS r ON r.id = ra.review_id AND r.workflow = %s WHERE ra.asset_id IN ( $placeholders ) UNION SELECT asset_id FROM %i WHERE asset_id IN ( $placeholders ) UNION SELECT asset_id FROM %i WHERE asset_id IN ( $placeholders )",
				array_merge(
					array( self::table( self::ASSETS_TABLE ), self::table( self::REVIEWS_TABLE ), self::WORKFLOW_MARKETING ),
					$asset_ids,
					array( self::table( self::COMMENTS_TABLE ) ),
					$asset_ids,
					array( self::table( self::REACTIONS_TABLE ) ),
					$asset_ids
				)
			)
		);

		return array_values( array_unique( array_map( 'intval', (array) $ids ) ) );
	}

	/**
	 * Insert a comment. A repeated submission key of the same member fails
	 * quietly: the caller looks up the stored comment instead.
	 *
	 * @param array $data `asset_id`, `member_id`, `invitation_id` (int|null), `body`, `submission_key`.
	 * @return int New comment ID, 0 on failure.
	 */
	public function insert_comment( array $data ) {
		global $wpdb;

		$suppressed = $wpdb->suppress_errors( true );
		$ok         = $wpdb->insert(
			self::table( self::COMMENTS_TABLE ),
			array(
				'asset_id'       => (int) $data['asset_id'],
				'member_id'      => (int) $data['member_id'],
				'invitation_id'  => $data['invitation_id'] ? (int) $data['invitation_id'] : null,
				'body'           => (string) $data['body'],
				'submission_key' => (string) $data['submission_key'],
				'created_at'     => current_time( 'mysql', true ),
			),
			array( '%d', '%d', '%d', '%s', '%s', '%s' )
		);
		$wpdb->suppress_errors( $suppressed );

		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * The comment a member stored with a submission key.
	 *
	 * @param int    $member_id      Team member ID.
	 * @param string $submission_key Submission key, lowercase.
	 * @return array|null
	 */
	public function find_comment_by_submission( $member_id, $submission_key ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE member_id = %d AND submission_key = %s',
				self::table( self::COMMENTS_TABLE ),
				(int) $member_id,
				(string) $submission_key
			),
			ARRAY_A
		);

		return $row ? self::comment( $row ) : null;
	}

	/**
	 * Store a member's current reaction on an asset, or clear it.
	 *
	 * @param int         $asset_id      Asset ID.
	 * @param int         $member_id     Team member ID.
	 * @param string|null $reaction      `love`, `dislike`, or null to clear.
	 * @param int|null    $invitation_id Invitation it came through.
	 * @return bool
	 */
	public function set_reaction( $asset_id, $member_id, $reaction, $invitation_id ) {
		global $wpdb;

		if ( null === $reaction ) {
			return false !== $wpdb->delete(
				self::table( self::REACTIONS_TABLE ),
				array(
					'asset_id'  => (int) $asset_id,
					'member_id' => (int) $member_id,
				),
				array( '%d', '%d' )
			);
		}

		return false !== $wpdb->replace(
			self::table( self::REACTIONS_TABLE ),
			array(
				'asset_id'      => (int) $asset_id,
				'member_id'     => (int) $member_id,
				'reaction'      => (string) $reaction,
				'invitation_id' => $invitation_id ? (int) $invitation_id : null,
				'updated_at'    => current_time( 'mysql', true ),
			),
			array( '%d', '%d', '%s', '%d', '%s' )
		);
	}

	/**
	 * Comments and reactions on the given assets, oldest comment first.
	 * With a member ID, only that member's.
	 *
	 * @param int[]    $asset_ids Asset IDs.
	 * @param int|null $member_id Only this member's, or null for everyone's.
	 * @return array{comments: array[], reactions: array[]}
	 */
	public function feedback_for_assets( array $asset_ids, $member_id = null ) {
		global $wpdb;

		$asset_ids = array_values( array_filter( array_map( 'intval', $asset_ids ) ) );
		if ( ! $asset_ids ) {
			return array(
				'comments'  => array(),
				'reactions' => array(),
			);
		}

		$placeholders = implode( ', ', array_fill( 0, count( $asset_ids ), '%d' ) );
		$any_member   = null === $member_id ? 1 : 0;

		$comments = (array) $wpdb->get_results(
			$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One array of every value.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
				"SELECT * FROM %i WHERE ( %d = 1 OR member_id = %d ) AND asset_id IN ( $placeholders ) ORDER BY created_at ASC, id ASC",
				array_merge( array( self::table( self::COMMENTS_TABLE ), $any_member, (int) $member_id ), $asset_ids )
			),
			ARRAY_A
		);

		$reactions = (array) $wpdb->get_results(
			$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One array of every value.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
				"SELECT * FROM %i WHERE ( %d = 1 OR member_id = %d ) AND asset_id IN ( $placeholders ) ORDER BY updated_at ASC, member_id ASC",
				array_merge( array( self::table( self::REACTIONS_TABLE ), $any_member, (int) $member_id ), $asset_ids )
			),
			ARRAY_A
		);

		return array(
			'comments'  => array_map( array( self::class, 'comment' ), $comments ),
			'reactions' => array_map( array( self::class, 'reaction' ), $reactions ),
		);
	}

	/**
	 * Delete an event date's review requests with their asset lists and
	 * invitations.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return bool
	 */
	public function delete_for_event_date( $event_date_id ) {
		return $this->delete_for_owner( self::OWNER_EVENT_DATE, $event_date_id );
	}

	/**
	 * Delete an owner's review requests with their asset and revision lists
	 * and invitations.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @return bool
	 */
	public function delete_for_owner( $owner_type, $owner_id ) {
		global $wpdb;

		foreach ( array( self::ASSETS_TABLE, self::REVISIONS_TABLE, self::INVITATIONS_TABLE ) as $suffix ) {
			$ok = $wpdb->query(
				$wpdb->prepare(
					'DELETE x FROM %i AS x INNER JOIN %i AS r ON r.id = x.review_id WHERE r.owner_type = %s AND r.event_date_id = %d',
					self::table( $suffix ),
					self::table( self::REVIEWS_TABLE ),
					(string) $owner_type,
					(int) $owner_id
				)
			);
			if ( false === $ok ) {
				return false;
			}
		}

		return false !== $wpdb->delete(
			self::table( self::REVIEWS_TABLE ),
			array(
				'owner_type'    => (string) $owner_type,
				'event_date_id' => (int) $owner_id,
			),
			array( '%s', '%d' )
		);
	}

	/**
	 * Revisions a member was asked to review on an owner: those of the
	 * owner's requests with an active invitation of that member.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @param int    $member_id  Team member ID.
	 * @return int[]
	 */
	public function requested_revision_ids( $owner_type, $owner_id, $member_id ) {
		global $wpdb;

		return array_values(
			array_unique(
				array_map(
					'intval',
					(array) $wpdb->get_col(
						$wpdb->prepare(
							'SELECT DISTINCT x.revision_id FROM %i AS x INNER JOIN %i AS r ON r.id = x.review_id INNER JOIN %i AS i ON i.review_id = r.id WHERE r.owner_type = %s AND r.event_date_id = %d AND i.member_id = %d AND i.revoked_at IS NULL ORDER BY x.revision_id ASC',
							self::table( self::REVISIONS_TABLE ),
							self::table( self::REVIEWS_TABLE ),
							self::table( self::INVITATIONS_TABLE ),
							(string) $owner_type,
							(int) $owner_id,
							(int) $member_id
						)
					)
				)
			)
		);
	}

	/**
	 * Delete marketing review entries and feedback of assets that no longer
	 * exist. Production requests list production assets and are untouched.
	 *
	 * @return bool
	 */
	public function delete_orphaned_feedback() {
		global $wpdb;

		$ok = $wpdb->query(
			$wpdb->prepare(
				'DELETE x FROM %i AS x INNER JOIN %i AS r ON r.id = x.review_id AND r.workflow = %s LEFT JOIN %i AS a ON a.id = x.asset_id WHERE a.id IS NULL',
				self::table( self::ASSETS_TABLE ),
				self::table( self::REVIEWS_TABLE ),
				self::WORKFLOW_MARKETING,
				MarketingAssetRepository::assets_table()
			)
		);
		if ( false === $ok ) {
			return false;
		}

		foreach ( array( self::COMMENTS_TABLE, self::REACTIONS_TABLE ) as $suffix ) {
			$ok = $wpdb->query(
				$wpdb->prepare(
					'DELETE x FROM %i AS x LEFT JOIN %i AS a ON a.id = x.asset_id WHERE a.id IS NULL',
					self::table( $suffix ),
					MarketingAssetRepository::assets_table()
				)
			);
			if ( false === $ok ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Remove a deleted production asset from the production requests that
	 * listed it.
	 *
	 * @param int $asset_id Production asset ID.
	 * @return bool
	 */
	public function delete_production_asset( $asset_id ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'DELETE x FROM %i AS x INNER JOIN %i AS r ON r.id = x.review_id AND r.workflow = %s WHERE x.asset_id = %d',
				self::table( self::ASSETS_TABLE ),
				self::table( self::REVIEWS_TABLE ),
				self::WORKFLOW_PRODUCTION,
				(int) $asset_id
			)
		);
	}

	/**
	 * Table of the assets a workflow's requests list.
	 *
	 * @param string $workflow Workflow.
	 * @return string
	 */
	public static function asset_table( $workflow ) {
		return self::WORKFLOW_PRODUCTION === $workflow
			? ProductionAssetRepository::table( ProductionAssetRepository::ASSETS_TABLE )
			: MarketingAssetRepository::assets_table();
	}

	/**
	 * A known workflow, marketing otherwise.
	 *
	 * @param string $workflow Workflow.
	 * @return string
	 */
	private static function clean_workflow( $workflow ) {
		return in_array( $workflow, array( self::WORKFLOW_PRODUCTION, self::WORKFLOW_DELIVERABLES ), true ) ? $workflow : self::WORKFLOW_MARKETING;
	}

	/**
	 * Normalize an invitation row.
	 *
	 * @param array $row Row joined with `event_date_id`.
	 * @return array
	 */
	private static function invitation( array $row ) {
		return array(
			'id'            => (int) $row['id'],
			'review_id'     => (int) $row['review_id'],
			'event_date_id' => (int) $row['event_date_id'],
			'owner_type'    => self::OWNER_OCCASION === ( $row['owner_type'] ?? '' ) ? self::OWNER_OCCASION : self::OWNER_EVENT_DATE,
			'workflow'      => self::clean_workflow( $row['workflow'] ?? '' ),
			'member_id'     => (int) $row['member_id'],
			'created_at'    => (string) $row['created_at'],
			'revoked_at'    => empty( $row['revoked_at'] ) ? null : (string) $row['revoked_at'],
			'link_retired'  => 0 === strpos( (string) ( $row['token_hash'] ?? '' ), self::RETIRED_LINK_PREFIX ),
		);
	}

	/**
	 * Normalize a comment row.
	 *
	 * @param array $row Row.
	 * @return array
	 */
	private static function comment( array $row ) {
		return array(
			'id'             => (int) $row['id'],
			'asset_id'       => (int) $row['asset_id'],
			'member_id'      => (int) $row['member_id'],
			'invitation_id'  => empty( $row['invitation_id'] ) ? null : (int) $row['invitation_id'],
			'body'           => (string) $row['body'],
			'submission_key' => (string) $row['submission_key'],
			'created_at'     => (string) $row['created_at'],
		);
	}

	/**
	 * Normalize a reaction row.
	 *
	 * @param array $row Row.
	 * @return array
	 */
	private static function reaction( array $row ) {
		return array(
			'asset_id'      => (int) $row['asset_id'],
			'member_id'     => (int) $row['member_id'],
			'reaction'      => (string) $row['reaction'],
			'invitation_id' => empty( $row['invitation_id'] ) ? null : (int) $row['invitation_id'],
			'updated_at'    => (string) $row['updated_at'],
		);
	}
}
