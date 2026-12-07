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
 * Two site-scoped tables:
 *
 * - assets: the one final video of an event date, or a still. A still has
 *   a rendered PNG, an SVG source, or both, held as Media Library attachment
 *   IDs; a still taken from a marketing version also records that version's
 *   ID. `video_slot` is 1 for a video and NULL for a still, and its unique
 *   key with the event date allows one video per date;
 * - comments: written feedback on one production asset, unique per author
 *   and client submission key so a retried submission stores one comment.
 *   A signed-in WordPress user is the author by `user_id`. A teammate who
 *   reviews through a personal link (#2633) is the author by `member_id`
 *   (`user_id` 0) with the `invitation_id` of the link; they need no
 *   WordPress account.
 *
 * Production feedback is separate from marketing design feedback: nothing
 * here reads or writes the marketing review tables. Nothing is gated on a
 * bundle; turning one off keeps every row.
 */
class ProductionAssetRepository {

	/**
	 * Schema version.
	 */
	public const DB_VERSION = '2';

	/**
	 * Option holding the installed schema version.
	 */
	public const DB_VERSION_OPTION = 'fair_events_experimental_production_assets_db_version';

	/**
	 * Table suffixes.
	 */
	public const ASSETS_TABLE   = 'fair_events_production_assets';
	public const COMMENTS_TABLE = 'fair_events_production_comments';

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
				UNIQUE KEY date_video (event_date_id,video_slot),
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
				body text NOT NULL,
				submission_key char(36) NOT NULL,
				created_at datetime NOT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY user_submission (user_id,submission_key),
				UNIQUE KEY member_submission (member_id,submission_key),
				KEY asset_id (asset_id)
			) {$charset};"
		);

		update_option( self::DB_VERSION_OPTION, self::DB_VERSION );
	}

	/**
	 * An event date's assets, the video first, then stills in creation order.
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
	 * Insert an asset. A second video on a date fails on its unique key.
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
				'video_slot'           => self::KIND_VIDEO === $data['kind'] ? 1 : null,
				'title'                => (string) $data['title'],
				'video_attachment_id'  => $data['video_attachment_id'] ?? null,
				'attachment_id'        => $data['attachment_id'] ?? null,
				'source_attachment_id' => $data['source_attachment_id'] ?? null,
				'marketing_asset_id'   => $data['marketing_asset_id'] ?? null,
				'created_by'           => (int) ( $data['created_by'] ?? 0 ),
				'created_at'           => current_time( 'mysql', true ),
			),
			array( '%d', '%s', '%d', '%s', '%d', '%d', '%d', '%d', '%d', '%s' )
		);

		return $ok ? (int) $wpdb->insert_id : 0;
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
	 * Delete an asset and its comments.
	 *
	 * @param int $id Asset ID.
	 * @return bool
	 */
	public function delete( $id ) {
		global $wpdb;

		$wpdb->delete( self::table( self::COMMENTS_TABLE ), array( 'asset_id' => (int) $id ), array( '%d' ) );
		return false !== $wpdb->delete( self::table( self::ASSETS_TABLE ), array( 'id' => (int) $id ), array( '%d' ) );
	}

	/**
	 * Delete every asset of a deleted event date, with its comments.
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
		$wpdb->delete( self::table( self::ASSETS_TABLE ), array( 'event_date_id' => (int) $event_date_id ), array( '%d' ) );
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
	 * @param array $data `asset_id`, `user_id` (0 for a link reviewer), `member_id` and `invitation_id` (link reviewers), `body`, `submission_key`.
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
				'body'           => (string) $data['body'],
				'submission_key' => (string) $data['submission_key'],
				'created_at'     => current_time( 'mysql', true ),
			),
			array( '%d', '%d', '%d', '%d', '%s', '%s', '%s' )
		);
		$wpdb->suppress_errors( $suppress );

		return $ok ? (int) $wpdb->insert_id : 0;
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
			'body'           => (string) $row['body'],
			'submission_key' => (string) $row['submission_key'],
			'created_at'     => (string) $row['created_at'],
		);
	}
}
