<?php
/**
 * Event production asset storage.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Models;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Reads and writes an event date's production assets and the team feedback
 * on them (#2633).
 *
 * Three site-scoped tables:
 *
 * - assets: a named video of an event date (several are allowed, #2692), or
 *   a still. A still has a rendered PNG, an SVG source, or both, held as
 *   Media Library attachment IDs; a still taken from a marketing version
 *   also records that version's ID. A video's `video_attachment_id` mirrors
 *   its current revision; `video_slot` is a retired column that is no
 *   longer written or indexed;
 * - revisions: the immutable uploads of one video, numbered per video from
 *   1. The highest number is the current revision;
 * - comments: written feedback on one production asset, unique per author
 *   and client submission key so a retried submission stores one comment.
 *   Feedback on a video also records the exact `revision_id` it was written
 *   against; it stays on that revision when a newer one arrives.
 *   A signed-in WordPress user is the author by `user_id`. A teammate who
 *   reviews through a personal link (#2633) is the author by `member_id`
 *   (`user_id` 0) with the `invitation_id` of the link; they need no
 *   WordPress account.
 *
 * - verdicts (#2744): one team member's current Approve or Reject of a
 *   still or of one video revision, one row per member and target. A still
 *   is stored with `revision_id` 0 so the unique key holds; a verdict on a
 *   video keeps its revision when a newer one arrives. Reviewers are
 *   identified by team profile whether they review signed in or through a
 *   personal link, so each person counts once; `invitation_id` records the
 *   link, null when signed in.
 *
 * Production feedback is separate from marketing design feedback: nothing
 * here reads or writes the marketing review tables. Nothing is gated on a
 * bundle; turning one off keeps every row.
 */
class ProductionAssetRepository {

	/**
	 * Schema version.
	 */
	public const DB_VERSION = '4';

	/**
	 * Option holding the installed schema version.
	 */
	public const DB_VERSION_OPTION = 'fair_events_experimental_production_assets_db_version';

	/**
	 * Table suffixes.
	 */
	public const ASSETS_TABLE    = 'fair_events_production_assets';
	public const COMMENTS_TABLE  = 'fair_events_production_comments';
	public const REVISIONS_TABLE = 'fair_events_production_revisions';
	public const VERDICTS_TABLE  = 'fair_events_production_verdicts';

	/**
	 * Accepted verdicts.
	 */
	public const VERDICTS = array( 'approve', 'reject' );

	/**
	 * Asset kinds.
	 */
	public const KIND_VIDEO = 'video';
	public const KIND_STILL = 'still';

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
		$charset  = $wpdb->get_charset_collate();
		$assets   = self::table( self::ASSETS_TABLE );
		$comments = self::table( self::COMMENTS_TABLE );
		$revs     = self::table( self::REVISIONS_TABLE );
		$verdicts = self::table( self::VERDICTS_TABLE );

		dbDelta(
			"CREATE TABLE {$assets} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				event_date_id bigint(20) unsigned NOT NULL,
				kind varchar(16) NOT NULL,
				video_slot tinyint(1) unsigned DEFAULT NULL,
				title varchar(255) NOT NULL DEFAULT '',
				video_attachment_id bigint(20) unsigned DEFAULT NULL,
				attachment_id bigint(20) unsigned DEFAULT NULL,
				source_attachment_id bigint(20) unsigned DEFAULT NULL,
				marketing_asset_id bigint(20) unsigned DEFAULT NULL,
				created_by bigint(20) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				PRIMARY KEY  (id),
				KEY event_date_kind (event_date_id,kind),
				KEY marketing_asset_id (marketing_asset_id)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$comments} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				asset_id bigint(20) unsigned NOT NULL,
				user_id bigint(20) unsigned NOT NULL,
				member_id bigint(20) unsigned DEFAULT NULL,
				invitation_id bigint(20) unsigned DEFAULT NULL,
				revision_id bigint(20) unsigned DEFAULT NULL,
				body text NOT NULL,
				submission_key char(36) NOT NULL,
				created_at datetime NOT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY user_submission (user_id,submission_key),
				UNIQUE KEY member_submission (member_id,submission_key),
				KEY asset_id (asset_id),
				KEY revision_id (revision_id)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$revs} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				asset_id bigint(20) unsigned NOT NULL,
				revision_number int(10) unsigned NOT NULL,
				attachment_id bigint(20) unsigned NOT NULL,
				created_by bigint(20) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY asset_revision (asset_id,revision_number)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$verdicts} (
				asset_id bigint(20) unsigned NOT NULL,
				revision_id bigint(20) unsigned NOT NULL DEFAULT 0,
				member_id bigint(20) unsigned NOT NULL,
				verdict varchar(16) NOT NULL,
				invitation_id bigint(20) unsigned DEFAULT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (asset_id,revision_id,member_id),
				KEY member_id (member_id)
			) {$charset};"
		);

		self::drop_single_video_key();
		self::backfill_revisions();

		update_option( self::DB_VERSION_OPTION, self::DB_VERSION );
	}

	/**
	 * Drop the unique key that allowed one video per date. dbDelta never
	 * removes an index, so this runs on every upgrade and does nothing once
	 * the key is gone.
	 *
	 * @return void
	 */
	private static function drop_single_video_key() {
		global $wpdb;

		$table = self::table( self::ASSETS_TABLE );
		$found = $wpdb->get_var( $wpdb->prepare( 'SHOW INDEX FROM %i WHERE Key_name = %s', $table, 'date_video' ) );
		if ( $found ) {
			$wpdb->query( $wpdb->prepare( 'ALTER TABLE %i DROP INDEX date_video', $table ) );
		}
	}

	/**
	 * Give every pre-revision video its file as revision 1 and move its
	 * comments onto that revision, keeping the attachment, authors and
	 * timestamps. Safe to rerun: a video that has a revision is skipped, and
	 * only comments without a revision move.
	 *
	 * @return void
	 */
	private static function backfill_revisions() {
		global $wpdb;

		$assets   = self::table( self::ASSETS_TABLE );
		$revs     = self::table( self::REVISIONS_TABLE );
		$comments = self::table( self::COMMENTS_TABLE );

		$wpdb->query(
			$wpdb->prepare(
				'INSERT INTO %i ( asset_id, revision_number, attachment_id, created_by, created_at )
				SELECT a.id, 1, a.video_attachment_id, a.created_by, a.created_at FROM %i a
				WHERE a.kind = %s AND a.video_attachment_id IS NOT NULL AND a.video_attachment_id > 0
				AND NOT EXISTS ( SELECT 1 FROM %i r WHERE r.asset_id = a.id )',
				$revs,
				$assets,
				self::KIND_VIDEO,
				$revs
			)
		);
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i c INNER JOIN %i r ON r.asset_id = c.asset_id AND r.revision_number = 1
				SET c.revision_id = r.id WHERE c.revision_id IS NULL',
				$comments,
				$revs
			)
		);
	}

	/**
	 * An event date's assets, the videos first, then stills in creation order.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array[]
	 */
	public function for_event_date( $event_date_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE event_date_id = %d ORDER BY ( kind = %s ) DESC, id ASC',
				self::table( self::ASSETS_TABLE ),
				(int) $event_date_id,
				self::KIND_VIDEO
			),
			ARRAY_A
		);

		return array_map( array( $this, 'normalize_asset' ), (array) $rows );
	}

	/**
	 * Number of production assets of every event date that has at least
	 * one. A video counts once however many revisions it has: revisions
	 * live in their own table, one asset row per video or still.
	 *
	 * @return array<int,int> Asset count keyed by event date ID.
	 */
	public function counts_by_event_date() {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT event_date_id, COUNT(*) AS asset_count FROM %i GROUP BY event_date_id',
				self::table( self::ASSETS_TABLE )
			),
			ARRAY_A
		);

		$counts = array();
		foreach ( (array) $rows as $row ) {
			$counts[ (int) $row['event_date_id'] ] = (int) $row['asset_count'];
		}
		return $counts;
	}

	/**
	 * One asset.
	 *
	 * @param int  $id         Asset ID.
	 * @param bool $for_update Lock the row inside a transaction.
	 * @return array|null
	 */
	public function find( $id, $for_update = false ) {
		global $wpdb;

		$table = self::table( self::ASSETS_TABLE );
		if ( $for_update ) {
			$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d FOR UPDATE', $table, (int) $id ), ARRAY_A );
		} else {
			$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', $table, (int) $id ), ARRAY_A );
		}

		return $row ? $this->normalize_asset( $row ) : null;
	}

	/**
	 * The asset of an event date that references a marketing version.
	 *
	 * @param int $event_date_id     Event date ID.
	 * @param int $marketing_asset_id Marketing asset ID.
	 * @return array|null
	 */
	public function find_by_marketing_asset( $event_date_id, $marketing_asset_id ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE event_date_id = %d AND marketing_asset_id = %d LIMIT 1',
				self::table( self::ASSETS_TABLE ),
				(int) $event_date_id,
				(int) $marketing_asset_id
			),
			ARRAY_A
		);

		return $row ? $this->normalize_asset( $row ) : null;
	}

	/**
	 * Which of the given marketing versions a production asset references.
	 *
	 * @param int[] $marketing_asset_ids Marketing asset IDs.
	 * @return int[]
	 */
	public function referenced_marketing_assets( array $marketing_asset_ids ) {
		global $wpdb;

		$ids = array_values( array_filter( array_map( 'intval', $marketing_asset_ids ) ) );
		if ( ! $ids ) {
			return array();
		}

		$placeholders = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- Placeholders are generated above.
		$sql = "SELECT DISTINCT marketing_asset_id FROM %i WHERE marketing_asset_id IN ( {$placeholders} )";

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- Placeholders are generated above.
		return array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( $sql, array_merge( array( self::table( self::ASSETS_TABLE ) ), $ids ) ) ) );
	}

	/**
	 * Insert an asset. A video's files are added as revisions afterwards.
	 *
	 * @param array $data Fields.
	 * @return int New ID, 0 on failure.
	 */
	public function insert( array $data ) {
		global $wpdb;

		$ok = $wpdb->insert(
			self::table( self::ASSETS_TABLE ),
			array(
				'event_date_id'        => (int) $data['event_date_id'],
				'kind'                 => (string) $data['kind'],
				'title'                => (string) $data['title'],
				'video_attachment_id'  => $data['video_attachment_id'] ?? null,
				'attachment_id'        => $data['attachment_id'] ?? null,
				'source_attachment_id' => $data['source_attachment_id'] ?? null,
				'marketing_asset_id'   => $data['marketing_asset_id'] ?? null,
				'created_by'           => (int) ( $data['created_by'] ?? 0 ),
				'created_at'           => current_time( 'mysql', true ),
			),
			array( '%d', '%s', '%s', '%d', '%d', '%d', '%d', '%d', '%s' )
		);

		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * Append a revision to a video and make it current. The caller holds the
	 * video's row lock (`find( $id, true )`) inside a transaction, which
	 * serializes the numbering.
	 *
	 * @param int $asset_id      Video asset ID.
	 * @param int $attachment_id Media Library attachment.
	 * @param int $user_id       Uploader.
	 * @return int New revision ID, 0 on failure.
	 */
	public function insert_revision( $asset_id, $attachment_id, $user_id ) {
		global $wpdb;

		$revs   = self::table( self::REVISIONS_TABLE );
		$number = 1 + (int) $wpdb->get_var( $wpdb->prepare( 'SELECT MAX(revision_number) FROM %i WHERE asset_id = %d', $revs, (int) $asset_id ) );
		$ok     = $wpdb->insert(
			$revs,
			array(
				'asset_id'        => (int) $asset_id,
				'revision_number' => $number,
				'attachment_id'   => (int) $attachment_id,
				'created_by'      => (int) $user_id,
				'created_at'      => current_time( 'mysql', true ),
			),
			array( '%d', '%d', '%d', '%d', '%s' )
		);
		if ( ! $ok ) {
			return 0;
		}
		$id = (int) $wpdb->insert_id;
		if ( false === $wpdb->update( self::table( self::ASSETS_TABLE ), array( 'video_attachment_id' => (int) $attachment_id ), array( 'id' => (int) $asset_id ), array( '%d' ), array( '%d' ) ) ) {
			return 0;
		}

		return $id;
	}

	/**
	 * One revision.
	 *
	 * @param int $id Revision ID.
	 * @return array|null
	 */
	public function find_revision( $id ) {
		global $wpdb;

		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', self::table( self::REVISIONS_TABLE ), (int) $id ), ARRAY_A );

		return $row ? $this->normalize_revision( $row ) : null;
	}

	/**
	 * The revisions of the given videos, oldest first.
	 *
	 * @param int[] $asset_ids Asset IDs.
	 * @return array[]
	 */
	public function revisions_for_assets( array $asset_ids ) {
		global $wpdb;

		$ids = array_values( array_filter( array_map( 'intval', $asset_ids ) ) );
		if ( ! $ids ) {
			return array();
		}

		$placeholders = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- Placeholders are generated above.
		$sql = "SELECT * FROM %i WHERE asset_id IN ( {$placeholders} ) ORDER BY asset_id ASC, revision_number ASC";

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- Prepared with generated placeholders.
		$rows = $wpdb->get_results( $wpdb->prepare( $sql, array_merge( array( self::table( self::REVISIONS_TABLE ) ), $ids ) ), ARRAY_A );

		return array_map( array( $this, 'normalize_revision' ), (array) $rows );
	}

	/**
	 * Whether production holds an attachment, as a revision or a still file.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return bool
	 */
	public function is_attachment_used( $attachment_id ) {
		global $wpdb;

		$in_revisions = $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i WHERE attachment_id = %d LIMIT 1', self::table( self::REVISIONS_TABLE ), (int) $attachment_id ) );
		$in_assets    = $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i WHERE video_attachment_id = %d OR attachment_id = %d OR source_attachment_id = %d LIMIT 1', self::table( self::ASSETS_TABLE ), (int) $attachment_id, (int) $attachment_id, (int) $attachment_id ) );

		return (bool) ( $in_revisions || $in_assets );
	}

	/**
	 * Update an uploaded still's title and files.
	 *
	 * @param int   $id   Asset ID.
	 * @param array $data Columns to change.
	 * @return bool
	 */
	public function update( $id, array $data ) {
		global $wpdb;

		$allowed = array( 'title', 'attachment_id', 'source_attachment_id', 'video_attachment_id' );
		$values  = array();
		foreach ( $allowed as $column ) {
			if ( array_key_exists( $column, $data ) ) {
				$values[ $column ] = $data[ $column ];
			}
		}
		if ( ! $values ) {
			return true;
		}

		return false !== $wpdb->update( self::table( self::ASSETS_TABLE ), $values, array( 'id' => (int) $id ) );
	}

	/**
	 * Delete an asset with its comments, revisions and verdicts.
	 *
	 * Verdicts go after the asset row: a verdict write holds that row's lock
	 * ({@see self::find()} with `$for_update`), so the delete waits for it and
	 * the sweep then removes what it stored, while a later write finds no
	 * asset.
	 *
	 * @param int $id Asset ID.
	 * @return bool
	 */
	public function delete( $id ) {
		global $wpdb;

		$wpdb->delete( self::table( self::COMMENTS_TABLE ), array( 'asset_id' => (int) $id ), array( '%d' ) );
		$wpdb->delete( self::table( self::REVISIONS_TABLE ), array( 'asset_id' => (int) $id ), array( '%d' ) );
		$deleted = false !== $wpdb->delete( self::table( self::ASSETS_TABLE ), array( 'id' => (int) $id ), array( '%d' ) );
		$this->delete_orphaned_verdicts();
		return $deleted;
	}

	/**
	 * Delete verdicts whose asset no longer exists.
	 *
	 * @return void
	 */
	private function delete_orphaned_verdicts() {
		global $wpdb;

		$wpdb->query(
			$wpdb->prepare(
				'DELETE v FROM %i v LEFT JOIN %i a ON a.id = v.asset_id WHERE a.id IS NULL',
				self::table( self::VERDICTS_TABLE ),
				self::table( self::ASSETS_TABLE )
			)
		);
	}

	/**
	 * Delete every asset of a deleted event date, with its comments,
	 * revisions and verdicts.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return void
	 */
	public function delete_for_event_date( $event_date_id ) {
		global $wpdb;

		$wpdb->query(
			$wpdb->prepare(
				'DELETE c FROM %i c INNER JOIN %i a ON a.id = c.asset_id WHERE a.event_date_id = %d',
				self::table( self::COMMENTS_TABLE ),
				self::table( self::ASSETS_TABLE ),
				(int) $event_date_id
			)
		);
		$wpdb->query(
			$wpdb->prepare(
				'DELETE r FROM %i r INNER JOIN %i a ON a.id = r.asset_id WHERE a.event_date_id = %d',
				self::table( self::REVISIONS_TABLE ),
				self::table( self::ASSETS_TABLE ),
				(int) $event_date_id
			)
		);
		$wpdb->delete( self::table( self::ASSETS_TABLE ), array( 'event_date_id' => (int) $event_date_id ), array( '%d' ) );
		$this->delete_orphaned_verdicts();
	}

	/**
	 * Stop referencing a deleted marketing version. The still keeps the
	 * files it copied when it was added.
	 *
	 * @param int $marketing_asset_id Deleted marketing asset ID.
	 * @return void
	 */
	public function detach_marketing_asset( $marketing_asset_id ) {
		global $wpdb;

		$wpdb->update(
			self::table( self::ASSETS_TABLE ),
			array( 'marketing_asset_id' => null ),
			array( 'marketing_asset_id' => (int) $marketing_asset_id ),
			null,
			array( '%d' )
		);
	}

	/**
	 * Comments on the given assets, oldest first.
	 *
	 * @param int[]    $asset_ids Asset IDs.
	 * @param int|null $user_id   Only this signed-in author's comments.
	 * @param int|null $member_id Only this link reviewer's comments.
	 * @return array[]
	 */
	public function comments_for_assets( array $asset_ids, $user_id = null, $member_id = null ) {
		global $wpdb;

		$ids = array_values( array_filter( array_map( 'intval', $asset_ids ) ) );
		if ( ! $ids ) {
			return array();
		}

		$placeholders = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
		$args         = array_merge( array( self::table( self::COMMENTS_TABLE ) ), $ids );
		$author       = '';
		if ( null !== $user_id ) {
			$author = ' AND user_id = %d';
			$args[] = (int) $user_id;
		} elseif ( null !== $member_id ) {
			$author = ' AND member_id = %d';
			$args[] = (int) $member_id;
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- Placeholders are generated above.
		$sql = "SELECT * FROM %i WHERE asset_id IN ( {$placeholders} ){$author} ORDER BY id ASC";

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- Prepared with generated placeholders.
		$rows = $wpdb->get_results( $wpdb->prepare( $sql, $args ), ARRAY_A );

		return array_map( array( $this, 'normalize_comment' ), (array) $rows );
	}

	/**
	 * The comment a user stored with a submission key.
	 *
	 * @param int    $user_id Author.
	 * @param string $key     Submission key.
	 * @return array|null
	 */
	public function find_comment_by_submission( $user_id, $key ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE user_id = %d AND submission_key = %s',
				self::table( self::COMMENTS_TABLE ),
				(int) $user_id,
				(string) $key
			),
			ARRAY_A
		);

		return $row ? $this->normalize_comment( $row ) : null;
	}

	/**
	 * The comment a team member stored through a link with a submission key.
	 *
	 * @param int    $member_id Author's team member ID.
	 * @param string $key       Submission key.
	 * @return array|null
	 */
	public function find_member_comment_by_submission( $member_id, $key ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE member_id = %d AND submission_key = %s',
				self::table( self::COMMENTS_TABLE ),
				(int) $member_id,
				(string) $key
			),
			ARRAY_A
		);

		return $row ? $this->normalize_comment( $row ) : null;
	}

	/**
	 * Insert a comment. A repeated submission key inserts nothing.
	 *
	 * @param array $data `asset_id`, `revision_id` (a video's revision), `user_id` (0 for a link reviewer), `member_id` and `invitation_id` (link reviewers), `body`, `submission_key`.
	 * @return int New ID, 0 when not stored.
	 */
	public function insert_comment( array $data ) {
		global $wpdb;

		$suppress = $wpdb->suppress_errors( true );
		$ok       = $wpdb->insert(
			self::table( self::COMMENTS_TABLE ),
			array(
				'asset_id'       => (int) $data['asset_id'],
				'user_id'        => (int) $data['user_id'],
				'member_id'      => ! empty( $data['member_id'] ) ? (int) $data['member_id'] : null,
				'invitation_id'  => ! empty( $data['invitation_id'] ) ? (int) $data['invitation_id'] : null,
				'revision_id'    => ! empty( $data['revision_id'] ) ? (int) $data['revision_id'] : null,
				'body'           => (string) $data['body'],
				'submission_key' => (string) $data['submission_key'],
				'created_at'     => current_time( 'mysql', true ),
			),
			array( '%d', '%d', '%d', '%d', '%d', '%s', '%s', '%s' )
		);
		$wpdb->suppress_errors( $suppress );

		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * Store a team member's current verdict on a still or a video revision,
	 * or clear it. One atomic statement either way, so concurrent writes of
	 * the same member never leave two rows. The caller holds the asset's row
	 * lock, which keeps the write apart from a concurrent delete.
	 *
	 * @param int         $asset_id      Asset ID.
	 * @param int         $revision_id   Revision ID of a video, 0 for a still.
	 * @param int         $member_id     Team member ID.
	 * @param string|null $verdict       `approve`, `reject`, or null to clear.
	 * @param int|null    $invitation_id Personal link it came through.
	 * @return bool
	 */
	public function set_verdict( $asset_id, $revision_id, $member_id, $verdict, $invitation_id ) {
		global $wpdb;

		$table = self::table( self::VERDICTS_TABLE );
		if ( null === $verdict ) {
			return false !== $wpdb->delete(
				$table,
				array(
					'asset_id'    => (int) $asset_id,
					'revision_id' => (int) $revision_id,
					'member_id'   => (int) $member_id,
				),
				array( '%d', '%d', '%d' )
			);
		}

		if ( $invitation_id ) {
			return false !== $wpdb->query(
				$wpdb->prepare(
					'INSERT INTO %i ( asset_id, revision_id, member_id, verdict, invitation_id, updated_at ) VALUES ( %d, %d, %d, %s, %d, %s )
					ON DUPLICATE KEY UPDATE verdict = VALUES( verdict ), invitation_id = VALUES( invitation_id ), updated_at = VALUES( updated_at )',
					$table,
					(int) $asset_id,
					(int) $revision_id,
					(int) $member_id,
					(string) $verdict,
					(int) $invitation_id,
					current_time( 'mysql', true )
				)
			);
		}

		return false !== $wpdb->query(
			$wpdb->prepare(
				'INSERT INTO %i ( asset_id, revision_id, member_id, verdict, invitation_id, updated_at ) VALUES ( %d, %d, %d, %s, NULL, %s )
				ON DUPLICATE KEY UPDATE verdict = VALUES( verdict ), invitation_id = NULL, updated_at = VALUES( updated_at )',
				$table,
				(int) $asset_id,
				(int) $revision_id,
				(int) $member_id,
				(string) $verdict,
				current_time( 'mysql', true )
			)
		);
	}

	/**
	 * Verdicts on the given assets, oldest change first.
	 *
	 * @param int[]    $asset_ids Asset IDs.
	 * @param int|null $member_id Only this member's, or null for everyone's.
	 * @return array[]
	 */
	public function verdicts_for_assets( array $asset_ids, $member_id = null ) {
		global $wpdb;

		$ids = array_values( array_filter( array_map( 'intval', $asset_ids ) ) );
		if ( ! $ids ) {
			return array();
		}

		$placeholders = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
		$args         = array_merge( array( self::table( self::VERDICTS_TABLE ) ), $ids );
		$member       = '';
		if ( null !== $member_id ) {
			$member = ' AND member_id = %d';
			$args[] = (int) $member_id;
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- Placeholders are generated above.
		$sql = "SELECT * FROM %i WHERE asset_id IN ( {$placeholders} ){$member} ORDER BY updated_at ASC, member_id ASC";

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- Prepared with generated placeholders.
		$rows = $wpdb->get_results( $wpdb->prepare( $sql, $args ), ARRAY_A );

		return array_map(
			static function ( $row ) {
				return array(
					'asset_id'      => (int) $row['asset_id'],
					'revision_id'   => empty( $row['revision_id'] ) ? null : (int) $row['revision_id'],
					'member_id'     => (int) $row['member_id'],
					'verdict'       => (string) $row['verdict'],
					'invitation_id' => empty( $row['invitation_id'] ) ? null : (int) $row['invitation_id'],
					'updated_at'    => (string) $row['updated_at'],
				);
			},
			(array) $rows
		);
	}

	/**
	 * Typed asset row.
	 *
	 * @param array $row Database row.
	 * @return array
	 */
	private function normalize_asset( array $row ) {
		$nullable = static function ( $value ) {
			return null === $value || '' === $value || 0 === (int) $value ? null : (int) $value;
		};

		return array(
			'id'                   => (int) $row['id'],
			'event_date_id'        => (int) $row['event_date_id'],
			'kind'                 => (string) $row['kind'],
			'title'                => (string) $row['title'],
			'video_attachment_id'  => $nullable( $row['video_attachment_id'] ),
			'attachment_id'        => $nullable( $row['attachment_id'] ),
			'source_attachment_id' => $nullable( $row['source_attachment_id'] ),
			'marketing_asset_id'   => $nullable( $row['marketing_asset_id'] ),
			'created_by'           => (int) $row['created_by'],
			'created_at'           => (string) $row['created_at'],
		);
	}

	/**
	 * Typed revision row.
	 *
	 * @param array $row Database row.
	 * @return array
	 */
	private function normalize_revision( array $row ) {
		return array(
			'id'            => (int) $row['id'],
			'asset_id'      => (int) $row['asset_id'],
			'number'        => (int) $row['revision_number'],
			'attachment_id' => (int) $row['attachment_id'],
			'created_by'    => (int) $row['created_by'],
			'created_at'    => (string) $row['created_at'],
		);
	}

	/**
	 * Typed comment row.
	 *
	 * @param array $row Database row.
	 * @return array
	 */
	private function normalize_comment( array $row ) {
		return array(
			'id'             => (int) $row['id'],
			'asset_id'       => (int) $row['asset_id'],
			'user_id'        => (int) $row['user_id'],
			'member_id'      => empty( $row['member_id'] ) ? null : (int) $row['member_id'],
			'invitation_id'  => empty( $row['invitation_id'] ) ? null : (int) $row['invitation_id'],
			'revision_id'    => empty( $row['revision_id'] ) ? null : (int) $row['revision_id'],
			'body'           => (string) $row['body'],
			'submission_key' => (string) $row['submission_key'],
			'created_at'     => (string) $row['created_at'],
		);
	}
}
