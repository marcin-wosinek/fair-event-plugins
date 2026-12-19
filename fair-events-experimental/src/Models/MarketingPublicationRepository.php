<?php
/**
 * Marketing publication record storage.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Models;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Reads and writes publication records (#2746): an organizer or assignee
 * noted that a Ready to publish item went out on a channel, when, and who
 * posted it.
 *
 * Not to be confused with the **approvals** in
 * {@see MarketingWorkflowRepository::PUBLICATIONS_TABLE}. A record points at
 * the approval it published by `approval_id`, the approval's content ID
 * ({@see MarketingWorkflowRepository::publish()}).
 *
 * A record is a snapshot: the names, text and ordered media references are
 * copied in, and nothing here is deleted or changed when the item, its
 * event date or occasion, or an attachment goes. Nothing is gated on a
 * bundle.
 */
class MarketingPublicationRepository {

	/**
	 * Record table suffix.
	 */
	public const RECORDS_TABLE = 'fair_events_marketing_publication_records';

	/**
	 * Schema version.
	 */
	public const DB_VERSION = '1';

	/**
	 * Option holding the installed schema version.
	 */
	public const DB_VERSION_OPTION = 'fair_events_experimental_marketing_publications_db_version';

	/**
	 * Record table name.
	 *
	 * @return string
	 */
	public static function records_table() {
		global $wpdb;
		return $wpdb->prefix . self::RECORDS_TABLE;
	}

	/**
	 * Whether the table has been installed on this site.
	 *
	 * @return bool
	 */
	public static function is_installed() {
		return '' !== (string) get_option( self::DB_VERSION_OPTION, '' );
	}

	/**
	 * Install or upgrade the table when the stored version differs.
	 *
	 * @return void
	 */
	public static function maybe_install() {
		if ( self::DB_VERSION !== (string) get_option( self::DB_VERSION_OPTION, '' ) ) {
			self::install();
		}
	}

	/**
	 * Install or upgrade the table. dbDelta keeps existing rows.
	 *
	 * @return void
	 */
	public static function install() {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$records = self::records_table();
		$charset = $wpdb->get_charset_collate();

		dbDelta(
			"CREATE TABLE {$records} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				owner_type varchar(32) NOT NULL,
				owner_id bigint(20) unsigned NOT NULL,
				owner_name text NOT NULL,
				owner_date date DEFAULT NULL,
				deliverable_id bigint(20) unsigned NOT NULL,
				item_label varchar(191) NOT NULL,
				kind varchar(16) NOT NULL,
				approval_id bigint(20) unsigned NOT NULL,
				revision_id bigint(20) unsigned NOT NULL,
				revision_number int(10) unsigned NOT NULL DEFAULT 0,
				text mediumtext NOT NULL,
				text_format varchar(10) NOT NULL DEFAULT 'plain',
				media longtext NOT NULL,
				task_id bigint(20) unsigned DEFAULT NULL,
				channel varchar(32) NOT NULL,
				published_on date NOT NULL,
				published_by varchar(191) NOT NULL,
				url text NOT NULL,
				recorded_by bigint(20) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (id),
				KEY approval_id (approval_id),
				KEY deliverable_id (deliverable_id),
				KEY task_id (task_id),
				KEY published_on (published_on,id)
			) {$charset};"
		);

		update_option( self::DB_VERSION_OPTION, self::DB_VERSION );
	}

	/**
	 * Store a record.
	 *
	 * @param array $data Every column but `id` and the timestamps; `media` as an array.
	 * @return int New ID, 0 on failure.
	 */
	public function insert( array $data ) {
		global $wpdb;

		$now = current_time( 'mysql', true );
		$ok  = $wpdb->insert(
			self::records_table(),
			array(
				'owner_type'      => (string) $data['owner_type'],
				'owner_id'        => (int) $data['owner_id'],
				'owner_name'      => (string) $data['owner_name'],
				'owner_date'      => ! empty( $data['owner_date'] ) ? (string) $data['owner_date'] : null,
				'deliverable_id'  => (int) $data['deliverable_id'],
				'item_label'      => (string) $data['item_label'],
				'kind'            => (string) $data['kind'],
				'approval_id'     => (int) $data['approval_id'],
				'revision_id'     => (int) $data['revision_id'],
				'revision_number' => (int) $data['revision_number'],
				'text'            => (string) $data['text'],
				'text_format'     => 'html' === $data['text_format'] ? 'html' : 'plain',
				'media'           => (string) wp_json_encode( $data['media'] ),
				'task_id'         => ! empty( $data['task_id'] ) ? (int) $data['task_id'] : null,
				'channel'         => (string) $data['channel'],
				'published_on'    => (string) $data['published_on'],
				'published_by'    => (string) $data['published_by'],
				'url'             => (string) $data['url'],
				'recorded_by'     => (int) $data['recorded_by'],
				'created_at'      => $now,
				'updated_at'      => $now,
			),
			array( '%s', '%d', '%s', '%s', '%d', '%s', '%s', '%d', '%d', '%d', '%s', '%s', '%s', '%d', '%s', '%s', '%s', '%s', '%d', '%s', '%s' )
		);

		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * Correct where, when and by whom a record was published. Its snapshot
	 * never changes.
	 *
	 * @param int   $id   Record ID.
	 * @param array $data `channel`, `published_on`, `published_by`, `url`.
	 * @return bool
	 */
	public function update( $id, array $data ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::records_table(),
			array(
				'channel'      => (string) $data['channel'],
				'published_on' => (string) $data['published_on'],
				'published_by' => (string) $data['published_by'],
				'url'          => (string) $data['url'],
				'updated_at'   => current_time( 'mysql', true ),
			),
			array( 'id' => (int) $id ),
			array( '%s', '%s', '%s', '%s', '%s' ),
			array( '%d' )
		);
	}

	/**
	 * Remove a record.
	 *
	 * @param int $id Record ID.
	 * @return bool
	 */
	public function delete( $id ) {
		global $wpdb;

		return false !== $wpdb->delete( self::records_table(), array( 'id' => (int) $id ), array( '%d' ) );
	}

	/**
	 * One record.
	 *
	 * @param int $id Record ID.
	 * @return array|null
	 */
	public function find( $id ) {
		global $wpdb;

		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', self::records_table(), (int) $id ), ARRAY_A );
		return $row ? self::normalize( $row ) : null;
	}

	/**
	 * One page of every record, latest publication first.
	 *
	 * @param int $limit  Page size.
	 * @param int $offset Offset.
	 * @return array{items: array[], total: int}
	 */
	public function page( $limit, $offset ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i ORDER BY published_on DESC, id DESC LIMIT %d OFFSET %d', self::records_table(), (int) $limit, (int) $offset ),
			ARRAY_A
		);

		return array(
			'items' => array_map( array( self::class, 'normalize' ), (array) $rows ),
			'total' => (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i', self::records_table() ) ),
		);
	}

	/**
	 * Records of deliverables, latest publication first.
	 *
	 * @param int[] $deliverable_ids Deliverable IDs.
	 * @return array[]
	 */
	public function for_deliverables( array $deliverable_ids ) {
		global $wpdb;

		$in = implode( ',', array_unique( array_filter( array_map( 'intval', $deliverable_ids ) ) ) );
		if ( '' === $in ) {
			return array();
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
		$rows = $wpdb->get_results(
			$wpdb->prepare( "SELECT * FROM %i WHERE deliverable_id IN ( {$in} ) ORDER BY published_on DESC, id DESC", self::records_table() ),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return array_map( array( self::class, 'normalize' ), (array) $rows );
	}

	/**
	 * Records made from a task, latest publication first.
	 *
	 * @param int $task_id Task ID.
	 * @return array[]
	 */
	public function for_task( $task_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE task_id = %d ORDER BY published_on DESC, id DESC', self::records_table(), (int) $task_id ),
			ARRAY_A
		);
		return array_map( array( self::class, 'normalize' ), (array) $rows );
	}

	/**
	 * Normalize a row.
	 *
	 * @param array $row Row.
	 * @return array
	 */
	private static function normalize( array $row ) {
		$media = json_decode( (string) $row['media'], true );

		return array(
			'id'              => (int) $row['id'],
			'owner_type'      => (string) $row['owner_type'],
			'owner_id'        => (int) $row['owner_id'],
			'owner_name'      => (string) $row['owner_name'],
			'owner_date'      => empty( $row['owner_date'] ) ? null : (string) $row['owner_date'],
			'deliverable_id'  => (int) $row['deliverable_id'],
			'item_label'      => (string) $row['item_label'],
			'kind'            => (string) $row['kind'],
			'approval_id'     => (int) $row['approval_id'],
			'revision_id'     => (int) $row['revision_id'],
			'revision_number' => (int) $row['revision_number'],
			'text'            => (string) $row['text'],
			'text_format'     => 'html' === $row['text_format'] ? 'html' : 'plain',
			'media'           => is_array( $media ) ? $media : array(),
			'task_id'         => empty( $row['task_id'] ) ? null : (int) $row['task_id'],
			'channel'         => (string) $row['channel'],
			'published_on'    => (string) $row['published_on'],
			'published_by'    => (string) $row['published_by'],
			'url'             => (string) $row['url'],
			'recorded_by'     => (int) $row['recorded_by'],
			'created_at'      => (string) $row['created_at'],
		);
	}
}
