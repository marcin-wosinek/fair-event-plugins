<?php
/**
 * Storage of marketing revision uploads: manifests, received files and
 * completion receipts.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Models;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Reads and writes revision uploads (#2691): one row per uploaded revision
 * identity, and one row per PNG or SVG in its manifest.
 *
 * An upload is kept apart from the marketing workflow tables until it
 * completes, so an unfinished one never shows as a revision. A completed row
 * is the receipt a repeated request gets back. It also records which
 * deliverable and alternative the client's UUIDs became, so rows are kept
 * after their files expire.
 *
 * The caller serializes writes of one destination with
 * {@see self::lock_destination()} inside a transaction.
 */
class MarketingRevisionUploadRepository {

	/**
	 * Schema version.
	 */
	public const DB_VERSION = '1';

	/**
	 * Option holding the installed schema version.
	 */
	public const DB_VERSION_OPTION = 'fair_events_experimental_marketing_revision_uploads_db_version';

	/**
	 * Table suffixes.
	 */
	public const UPLOADS_TABLE = 'fair_events_marketing_revision_uploads';
	public const FILES_TABLE   = 'fair_events_marketing_revision_upload_files';

	/**
	 * Upload states. An expired upload lost its received files; repeating
	 * its request starts it again.
	 */
	public const STATUS_PENDING  = 'pending';
	public const STATUS_COMPLETE = 'complete';
	public const STATUS_EXPIRED  = 'expired';

	/**
	 * File kinds.
	 */
	public const KIND_PNG = 'png';
	public const KIND_SVG = 'svg';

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
	 * Whether the tables were installed.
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
		$charset = $wpdb->get_charset_collate();

		dbDelta(
			'CREATE TABLE ' . self::table( self::UPLOADS_TABLE ) . " (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				owner_type varchar(32) NOT NULL,
				owner_id bigint(20) unsigned NOT NULL,
				deliverable_id bigint(20) unsigned DEFAULT NULL,
				deliverable_uuid char(36) DEFAULT NULL,
				deliverable_label varchar(191) NOT NULL DEFAULT '',
				format varchar(64) NOT NULL,
				alternative_id bigint(20) unsigned DEFAULT NULL,
				alternative_uuid char(36) DEFAULT NULL,
				alternative_label varchar(191) NOT NULL DEFAULT '',
				revision_number int(10) unsigned NOT NULL,
				revision_id bigint(20) unsigned DEFAULT NULL,
				manifest_hash char(64) NOT NULL,
				status varchar(16) NOT NULL DEFAULT 'pending',
				created_by bigint(20) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				updated_at datetime NOT NULL,
				completed_at datetime DEFAULT NULL,
				PRIMARY KEY  (id),
				KEY owner (owner_type,owner_id),
				KEY deliverable_uuid (deliverable_uuid),
				KEY alternative_uuid (alternative_uuid),
				KEY alternative_id (alternative_id),
				KEY status_updated (status,updated_at)
			) {$charset};"
		);

		dbDelta(
			'CREATE TABLE ' . self::table( self::FILES_TABLE ) . " (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				upload_id bigint(20) unsigned NOT NULL,
				position int(10) unsigned NOT NULL,
				kind varchar(8) NOT NULL,
				filename varchar(191) NOT NULL,
				sha256 char(64) NOT NULL,
				bytes bigint(20) unsigned NOT NULL,
				attachment_id bigint(20) unsigned DEFAULT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY upload_file (upload_id,position,kind),
				KEY attachment_id (attachment_id)
			) {$charset};"
		);

		update_option( self::DB_VERSION_OPTION, self::DB_VERSION );
	}

	/**
	 * Lock the event date or occasion an upload belongs to, inside a
	 * transaction. Uploads to one destination then run one at a time, and
	 * the destination cannot be deleted meanwhile.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @return bool False when the destination no longer exists.
	 */
	public function lock_destination( $owner_type, $owner_id ) {
		global $wpdb;

		$table = MarketingWorkflowRepository::OWNER_OCCASION === $owner_type
			? MarketingOccasionRepository::occasions_table()
			: $wpdb->prefix . 'fair_event_dates';

		return null !== $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i WHERE id = %d FOR UPDATE', $table, (int) $owner_id ) );
	}

	/**
	 * An upload of a destination. An ID of another destination is not found.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @param int    $id         Upload ID.
	 * @param bool   $for_update Lock the row inside a transaction.
	 * @return array|null
	 */
	public function find( $owner_type, $owner_id, $id, $for_update = false ) {
		global $wpdb;

		$sql = $for_update
			? 'SELECT * FROM %i WHERE id = %d AND owner_type = %s AND owner_id = %d FOR UPDATE'
			: 'SELECT * FROM %i WHERE id = %d AND owner_type = %s AND owner_id = %d';
		$row = $wpdb->get_row(
			$wpdb->prepare(
				$sql, // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- One of two literal queries.
				self::table( self::UPLOADS_TABLE ),
				(int) $id,
				(string) $owner_type,
				(int) $owner_id
			),
			ARRAY_A
		);
		return $row ? self::upload( $row ) : null;
	}

	/**
	 * The upload of one revision identity: a destination, an alternative
	 * (by ID once it exists, by the client's UUID before) and a number.
	 *
	 * @param string   $owner_type       Owner type.
	 * @param int      $owner_id         Owner ID.
	 * @param int|null $alternative_id   Alternative ID.
	 * @param string   $alternative_uuid Alternative UUID, or ''.
	 * @param int      $revision_number  Revision number.
	 * @return array|null
	 */
	public function find_by_identity( $owner_type, $owner_id, $alternative_id, $alternative_uuid, $revision_number ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE owner_type = %s AND owner_id = %d AND revision_number = %d
				AND ( ( %d > 0 AND alternative_id = %d ) OR ( %s <> %s AND alternative_uuid = %s ) )
				ORDER BY id ASC LIMIT 1',
				self::table( self::UPLOADS_TABLE ),
				(string) $owner_type,
				(int) $owner_id,
				(int) $revision_number,
				(int) $alternative_id,
				(int) $alternative_id,
				(string) $alternative_uuid,
				'',
				(string) $alternative_uuid
			),
			ARRAY_A
		);
		return $row ? self::upload( $row ) : null;
	}

	/**
	 * Every upload that named a UUID, whatever its destination.
	 *
	 * @param string $column `deliverable_uuid` or `alternative_uuid`.
	 * @param string $uuid   UUID.
	 * @return array[]
	 */
	public function find_by_uuid( $column, $uuid ) {
		global $wpdb;

		$column = 'alternative_uuid' === $column ? 'alternative_uuid' : 'deliverable_uuid';
		$rows   = $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE %i = %s ORDER BY id ASC', self::table( self::UPLOADS_TABLE ), $column, (string) $uuid ),
			ARRAY_A
		);
		return array_map( array( self::class, 'upload' ), (array) $rows );
	}

	/**
	 * Insert a pending upload with its manifest.
	 *
	 * @param array   $data  Columns.
	 * @param array[] $files `{ position, kind, filename, sha256, bytes, attachment_id }`.
	 * @return int Upload ID, 0 on failure.
	 */
	public function insert( array $data, array $files ) {
		global $wpdb;

		$now = current_time( 'mysql', true );
		$ok  = $wpdb->insert(
			self::table( self::UPLOADS_TABLE ),
			array(
				'owner_type'        => (string) $data['owner_type'],
				'owner_id'          => (int) $data['owner_id'],
				'deliverable_id'    => ! empty( $data['deliverable_id'] ) ? (int) $data['deliverable_id'] : null,
				'deliverable_uuid'  => ! empty( $data['deliverable_uuid'] ) ? (string) $data['deliverable_uuid'] : null,
				'deliverable_label' => (string) $data['deliverable_label'],
				'format'            => (string) $data['format'],
				'alternative_id'    => ! empty( $data['alternative_id'] ) ? (int) $data['alternative_id'] : null,
				'alternative_uuid'  => ! empty( $data['alternative_uuid'] ) ? (string) $data['alternative_uuid'] : null,
				'alternative_label' => (string) $data['alternative_label'],
				'revision_number'   => (int) $data['revision_number'],
				'manifest_hash'     => (string) $data['manifest_hash'],
				'status'            => self::STATUS_PENDING,
				'created_by'        => (int) $data['created_by'],
				'created_at'        => $now,
				'updated_at'        => $now,
			),
			array( '%s', '%d', '%d', '%s', '%s', '%s', '%d', '%s', '%s', '%d', '%s', '%s', '%d', '%s', '%s' )
		);
		if ( ! $ok ) {
			return 0;
		}
		$id = (int) $wpdb->insert_id;

		foreach ( $files as $file ) {
			$ok = $wpdb->insert(
				self::table( self::FILES_TABLE ),
				array(
					'upload_id'     => $id,
					'position'      => (int) $file['position'],
					'kind'          => (string) $file['kind'],
					'filename'      => (string) $file['filename'],
					'sha256'        => (string) $file['sha256'],
					'bytes'         => (int) $file['bytes'],
					'attachment_id' => ! empty( $file['attachment_id'] ) ? (int) $file['attachment_id'] : null,
				),
				array( '%d', '%d', '%s', '%s', '%s', '%d', '%d' )
			);
			if ( ! $ok ) {
				return 0;
			}
		}
		return $id;
	}

	/**
	 * Files of an upload, in frame order, each PNG before its SVG.
	 *
	 * @param int $upload_id Upload ID.
	 * @return array[]
	 */
	public function files( $upload_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE upload_id = %d ORDER BY position ASC, kind ASC', self::table( self::FILES_TABLE ), (int) $upload_id ),
			ARRAY_A
		);
		return array_map( array( self::class, 'file' ), (array) $rows );
	}

	/**
	 * Lock one file's row inside a transaction, so concurrent requests with
	 * the same file store it once.
	 *
	 * @param int    $upload_id Upload ID.
	 * @param int    $position  Frame position, from 1.
	 * @param string $kind      `png` or `svg`.
	 * @return array|null
	 */
	public function lock_file( $upload_id, $position, $kind ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE upload_id = %d AND position = %d AND kind = %s FOR UPDATE',
				self::table( self::FILES_TABLE ),
				(int) $upload_id,
				(int) $position,
				(string) $kind
			),
			ARRAY_A
		);
		return $row ? self::file( $row ) : null;
	}

	/**
	 * Record the attachment that holds a file.
	 *
	 * @param int $file_id       File row ID.
	 * @param int $attachment_id Attachment ID.
	 * @return bool
	 */
	public function set_attachment( $file_id, $attachment_id ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::table( self::FILES_TABLE ),
			array( 'attachment_id' => (int) $attachment_id ),
			array( 'id' => (int) $file_id ),
			array( '%d' ),
			array( '%d' )
		);
	}

	/**
	 * Set an upload's state, restarting its expiry period.
	 *
	 * @param int    $id     Upload ID.
	 * @param string $status `pending` or `expired`.
	 * @return bool
	 */
	public function set_status( $id, $status ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::table( self::UPLOADS_TABLE ),
			array(
				'status'     => (string) $status,
				'updated_at' => current_time( 'mysql', true ),
			),
			array( 'id' => (int) $id ),
			array( '%s', '%s' ),
			array( '%d' )
		);
	}

	/**
	 * Turn an upload into the receipt of its revision. Other uploads that
	 * named the same UUIDs learn the new IDs too.
	 *
	 * @param array $upload         Upload.
	 * @param int   $deliverable_id Deliverable ID.
	 * @param int   $alternative_id Alternative ID.
	 * @param int   $revision_id    Revision ID.
	 * @return bool
	 */
	public function complete( array $upload, $deliverable_id, $alternative_id, $revision_id ) {
		global $wpdb;

		$now   = current_time( 'mysql', true );
		$table = self::table( self::UPLOADS_TABLE );
		$ok    = $wpdb->update(
			$table,
			array(
				'deliverable_id' => (int) $deliverable_id,
				'alternative_id' => (int) $alternative_id,
				'revision_id'    => (int) $revision_id,
				'status'         => self::STATUS_COMPLETE,
				'updated_at'     => $now,
				'completed_at'   => $now,
			),
			array( 'id' => (int) $upload['id'] ),
			array( '%d', '%d', '%d', '%s', '%s', '%s' ),
			array( '%d' )
		);
		foreach ( array(
			'deliverable' => $deliverable_id,
			'alternative' => $alternative_id,
		) as $name => $id ) {
			if ( $ok && $upload[ $name . '_uuid' ] ) {
				$ok = false !== $wpdb->update(
					$table,
					array( $name . '_id' => (int) $id ),
					array(
						'owner_type'    => $upload['owner_type'],
						'owner_id'      => $upload['owner_id'],
						$name . '_uuid' => $upload[ $name . '_uuid' ],
					),
					array( '%d' ),
					array( '%s', '%d', '%s' )
				);
			}
		}
		return (bool) $ok;
	}

	/**
	 * Delete uploads with their file rows. Media Library files stay.
	 *
	 * @param int[] $ids Upload IDs.
	 * @return bool
	 */
	public function delete( array $ids ) {
		global $wpdb;

		foreach ( array_filter( array_map( 'intval', $ids ) ) as $id ) {
			if ( false === $wpdb->delete( self::table( self::FILES_TABLE ), array( 'upload_id' => $id ), array( '%d' ) )
				|| false === $wpdb->delete( self::table( self::UPLOADS_TABLE ), array( 'id' => $id ), array( '%d' ) ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Every upload of a destination.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @return array[]
	 */
	public function for_owner( $owner_type, $owner_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE owner_type = %s AND owner_id = %d ORDER BY id ASC', self::table( self::UPLOADS_TABLE ), (string) $owner_type, (int) $owner_id ),
			ARRAY_A
		);
		return array_map( array( self::class, 'upload' ), (array) $rows );
	}

	/**
	 * Unfinished uploads without activity since a time.
	 *
	 * @param string $before UTC MySQL datetime.
	 * @param int    $limit  Most rows.
	 * @return array[]
	 */
	public function abandoned( $before, $limit ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE status = %s AND updated_at < %s ORDER BY updated_at ASC, id ASC LIMIT %d',
				self::table( self::UPLOADS_TABLE ),
				self::STATUS_PENDING,
				(string) $before,
				(int) $limit
			),
			ARRAY_A
		);
		return array_map( array( self::class, 'upload' ), (array) $rows );
	}

	/**
	 * Forget the attachments of an upload's files.
	 *
	 * @param int $upload_id Upload ID.
	 * @return bool
	 */
	public function clear_attachments( $upload_id ) {
		global $wpdb;

		return false !== $wpdb->query( $wpdb->prepare( 'UPDATE %i SET attachment_id = NULL WHERE upload_id = %d', self::table( self::FILES_TABLE ), (int) $upload_id ) );
	}

	/**
	 * Whether anything stored on the site uses an attachment: an upload, a
	 * marketing table, an event image, a team portrait, or a post.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return bool
	 */
	public function attachment_in_use( $attachment_id ) {
		global $wpdb;

		$id      = (int) $attachment_id;
		$columns = array(
			array( self::FILES_TABLE, 'attachment_id' ),
			array( MarketingWorkflowRepository::MEDIA_TABLE, 'attachment_id' ),
			array( MarketingWorkflowRepository::MEDIA_TABLE, 'source_attachment_id' ),
			array( MarketingAssetRepository::ASSETS_TABLE, 'attachment_id' ),
			array( MarketingAssetRepository::ASSETS_TABLE, 'source_attachment_id' ),
			array( ProductionAssetRepository::ASSETS_TABLE, 'attachment_id' ),
			array( ProductionAssetRepository::ASSETS_TABLE, 'source_attachment_id' ),
			array( \FairEventsExperimental\EventImages\Store::TABLE_SUFFIX, 'attachment_id' ),
			array( TeamMemberRepository::MEMBERS_TABLE, 'portrait_attachment_id' ),
		);
		foreach ( $columns as list( $suffix, $column ) ) {
			$table = self::table( $suffix );
			// Bundles that were never on have no table.
			if ( $table !== $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) ) ) {
				continue;
			}
			if ( $wpdb->get_var( $wpdb->prepare( 'SELECT 1 FROM %i WHERE %i = %d LIMIT 1', $table, $column, $id ) ) ) {
				return true;
			}
		}

		if ( wp_get_post_parent_id( $id ) || $wpdb->get_var( $wpdb->prepare( 'SELECT 1 FROM %i WHERE meta_key = %s AND meta_value = %s LIMIT 1', $wpdb->postmeta, '_thumbnail_id', (string) $id ) ) ) {
			return true;
		}

		// Posts name an image by its class or by its file, sized or not.
		$file = (string) get_post_meta( $id, '_wp_attached_file', true );
		$stem = '' === $file ? '' : (string) preg_replace( '/\.[^.\/]+$/', '', $file );
		return (bool) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT 1 FROM %i WHERE post_content LIKE %s OR ( %s <> %s AND post_content LIKE %s ) LIMIT 1',
				$wpdb->posts,
				'%' . $wpdb->esc_like( 'wp-image-' . $id ) . '%',
				$stem,
				'',
				'%' . $wpdb->esc_like( $stem ) . '%'
			)
		);
	}

	/**
	 * Normalize an upload row.
	 *
	 * @param array $row Row.
	 * @return array
	 */
	private static function upload( array $row ) {
		foreach ( array( 'id', 'owner_id', 'revision_number', 'created_by' ) as $column ) {
			$row[ $column ] = (int) $row[ $column ];
		}
		foreach ( array( 'deliverable_id', 'alternative_id', 'revision_id' ) as $column ) {
			$row[ $column ] = empty( $row[ $column ] ) ? null : (int) $row[ $column ];
		}
		return $row;
	}

	/**
	 * Normalize a file row.
	 *
	 * @param array $row Row.
	 * @return array
	 */
	private static function file( array $row ) {
		foreach ( array( 'id', 'upload_id', 'position', 'bytes' ) as $column ) {
			$row[ $column ] = (int) $row[ $column ];
		}
		$row['attachment_id'] = empty( $row['attachment_id'] ) ? null : (int) $row['attachment_id'];
		return $row;
	}
}
