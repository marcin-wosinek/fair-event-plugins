<?php
/**
 * Marketing asset storage.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Models;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Reads and writes the marketing assets of event occurrences (#2396).
 *
 * Two site-scoped tables: one row per asset, keyed by the exact event date
 * it belongs to (a generated occurrence has its own assets, never its
 * series'), and one row per linked team member, unique on
 * `(asset_id, member_id)`. An asset carries a required use-case label,
 * plain text, an optional attachment, an optional SVG source attachment
 * (schema version 4, #2599) and an optional schedule item.
 *
 * A create may carry a request UUID (schema version 5, #2607), unique per
 * event date, so a retried create whose response was lost finds the asset
 * it already saved instead of saving it twice. Rows created without one,
 * and every row from before version 5, hold NULL.
 *
 * An asset may carry optional `use_from` and `use_to` calendar days
 * (schema version 6, #2602): plain `DATE` values with no time zone, NULL
 * when blank, which every row from before version 6 is. They are guidance
 * for collaborators and never restrict access.
 *
 * Each member link records the version of the public-name disclosure an
 * administrator accepted when saving it (#2430). 0, the default (and the
 * value of every link saved before #2430), means the member's name is not
 * published.
 *
 * Text is stored exactly as received: no trimming, no markup stripping.
 * Its `text_format` says how to read it (#2521): `plain` (the default, and
 * the value of every asset saved before schema version 3) or `html`, which
 * the service sanitizes before it gets here.
 *
 * Nothing here is gated on the `marketing-assets` bundle: turning it off
 * keeps every asset, and lifecycle cleanup keeps working while it is off.
 * Callers that write wrap their calls in a transaction; see
 * {@see \FairEventsExperimental\Services\MarketingAssets}.
 */
class MarketingAssetRepository {

	/**
	 * Asset table suffix.
	 */
	public const ASSETS_TABLE = 'fair_events_marketing_assets';

	/**
	 * Member link table suffix.
	 */
	public const MEMBERS_TABLE = 'fair_events_marketing_asset_members';

	/**
	 * Schema version.
	 */
	public const DB_VERSION = '6';

	/**
	 * Option holding the installed schema version.
	 */
	public const DB_VERSION_OPTION = 'fair_events_experimental_marketing_assets_db_version';

	/**
	 * Asset table name.
	 *
	 * @return string
	 */
	public static function assets_table() {
		global $wpdb;
		return $wpdb->prefix . self::ASSETS_TABLE;
	}

	/**
	 * Member link table name.
	 *
	 * @return string
	 */
	public static function members_table() {
		global $wpdb;
		return $wpdb->prefix . self::MEMBERS_TABLE;
	}

	/**
	 * Whether the tables have been installed on this site. Lifecycle hooks
	 * check this so a site that never enabled the bundle runs no queries.
	 *
	 * @return bool
	 */
	public static function is_installed() {
		return '' !== (string) get_option( self::DB_VERSION_OPTION, '' );
	}

	/**
	 * Whether the installed tables have the SVG source column (schema
	 * version 4). A site that turned the bundle off before upgrading keeps
	 * its older tables until the bundle is on again.
	 *
	 * @return bool
	 */
	public static function has_source_column() {
		return (int) get_option( self::DB_VERSION_OPTION, '0' ) >= 4;
	}

	/**
	 * Whether the installed tables have the request UUID column (schema
	 * version 5).
	 *
	 * @return bool
	 */
	public static function has_request_column() {
		return (int) get_option( self::DB_VERSION_OPTION, '0' ) >= 5;
	}

	/**
	 * Whether the installed tables have the usage date columns (schema
	 * version 6).
	 *
	 * @return bool
	 */
	public static function has_use_dates() {
		return (int) get_option( self::DB_VERSION_OPTION, '0' ) >= 6;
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
		$assets  = self::assets_table();
		$members = self::members_table();
		$charset = $wpdb->get_charset_collate();

		dbDelta(
			"CREATE TABLE {$assets} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				event_date_id bigint(20) unsigned NOT NULL,
				label varchar(191) NOT NULL,
				text mediumtext NOT NULL,
				text_format varchar(10) NOT NULL DEFAULT 'plain',
				attachment_id bigint(20) unsigned DEFAULT NULL,
				image_removed tinyint(1) unsigned NOT NULL DEFAULT 0,
				source_attachment_id bigint(20) unsigned DEFAULT NULL,
				schedule_item_id bigint(20) unsigned DEFAULT NULL,
				request_uuid char(36) DEFAULT NULL,
				use_from date DEFAULT NULL,
				use_to date DEFAULT NULL,
				created_at datetime NOT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (id),
				KEY event_date_id (event_date_id),
				KEY attachment_id (attachment_id),
				KEY source_attachment_id (source_attachment_id),
				KEY schedule_item_id (schedule_item_id),
				UNIQUE KEY event_date_request (event_date_id,request_uuid)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$members} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				asset_id bigint(20) unsigned NOT NULL,
				member_id bigint(20) unsigned NOT NULL,
				disclosure_version smallint(5) unsigned NOT NULL DEFAULT 0,
				PRIMARY KEY  (id),
				UNIQUE KEY asset_member (asset_id,member_id),
				KEY member_id (member_id)
			) {$charset};"
		);

		update_option( self::DB_VERSION_OPTION, self::DB_VERSION );
	}

	/**
	 * Number of assets of an event date.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return int
	 */
	public function count_for_event_date( $event_date_id ) {
		global $wpdb;

		return (int) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i WHERE event_date_id = %d',
				self::assets_table(),
				(int) $event_date_id
			)
		);
	}

	/**
	 * Number of saved assets of every event date that has at least one.
	 *
	 * @return array<int,int> Asset count keyed by event date ID.
	 */
	public function counts_by_event_date() {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT event_date_id, COUNT(*) AS asset_count FROM %i GROUP BY event_date_id',
				self::assets_table()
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
	 * One page of an event date's assets, oldest first, with member IDs.
	 *
	 * @param int $event_date_id Event date ID.
	 * @param int $limit         Page size.
	 * @param int $offset        Rows to skip.
	 * @return array[] Hydrated rows.
	 */
	public function page_for_event_date( $event_date_id, $limit, $offset ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE event_date_id = %d ORDER BY id ASC LIMIT %d OFFSET %d',
				self::assets_table(),
				(int) $event_date_id,
				(int) $limit,
				(int) $offset
			),
			ARRAY_A
		);

		return $this->with_members( (array) $rows );
	}

	/**
	 * One asset with its member IDs.
	 *
	 * @param int  $id         Asset ID.
	 * @param bool $for_update Lock the row (inside a transaction).
	 * @return array|null Hydrated row, or null when it doesn't exist.
	 */
	public function find( $id, $for_update = false ) {
		global $wpdb;

		if ( $for_update ) {
			$row = $wpdb->get_row(
				$wpdb->prepare( 'SELECT * FROM %i WHERE id = %d FOR UPDATE', self::assets_table(), (int) $id ),
				ARRAY_A
			);
		} else {
			$row = $wpdb->get_row(
				$wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', self::assets_table(), (int) $id ),
				ARRAY_A
			);
		}

		if ( ! $row ) {
			return null;
		}

		$rows = $this->with_members( array( $row ) );
		return $rows[0];
	}

	/**
	 * The ID of the asset an event date's create with this request UUID
	 * saved.
	 *
	 * @param int    $event_date_id Event date ID.
	 * @param string $request_uuid  Request UUID, lowercase.
	 * @return int Asset ID, 0 when none.
	 */
	public function find_id_by_request( $event_date_id, $request_uuid ) {
		global $wpdb;

		return (int) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT id FROM %i WHERE event_date_id = %d AND request_uuid = %s',
				self::assets_table(),
				(int) $event_date_id,
				(string) $request_uuid
			)
		);
	}

	/**
	 * Insert an asset row. With a request UUID another create of the same
	 * event date already holds, the insert fails quietly: the caller looks
	 * up that asset instead.
	 *
	 * @param array $data `event_date_id`, `label`, `text`, `text_format`, `attachment_id` (int|null), `source_attachment_id` (int|null), `schedule_item_id` (int|null), optional `request_uuid` (string|null).
	 * @return int New asset ID, 0 on failure.
	 */
	public function insert( array $data ) {
		global $wpdb;

		$now     = current_time( 'mysql', true );
		$request = ! empty( $data['request_uuid'] ) ? (string) $data['request_uuid'] : null;
		// A duplicate request is expected under concurrent retries; keep its
		// database error out of the REST response.
		$suppressed = $request ? $wpdb->suppress_errors( true ) : null;
		$ok         = $wpdb->insert(
			self::assets_table(),
			array(
				'event_date_id'        => (int) $data['event_date_id'],
				'label'                => (string) $data['label'],
				'text'                 => (string) $data['text'],
				'text_format'          => self::format( $data['text_format'] ?? null ),
				'attachment_id'        => $data['attachment_id'] ? (int) $data['attachment_id'] : null,
				'image_removed'        => 0,
				'source_attachment_id' => ! empty( $data['source_attachment_id'] ) ? (int) $data['source_attachment_id'] : null,
				'schedule_item_id'     => $data['schedule_item_id'] ? (int) $data['schedule_item_id'] : null,
				'request_uuid'         => $request,
				'use_from'             => ! empty( $data['use_from'] ) ? (string) $data['use_from'] : null,
				'use_to'               => ! empty( $data['use_to'] ) ? (string) $data['use_to'] : null,
				'created_at'           => $now,
				'updated_at'           => $now,
			),
			array( '%d', '%s', '%s', '%s', '%d', '%d', '%d', '%d', '%s', '%s', '%s', '%s', '%s' )
		);
		if ( $request ) {
			$wpdb->suppress_errors( $suppressed );
		}

		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * Update an asset row. Every column is written; saving clears the
	 * "image removed" marker.
	 *
	 * @param int   $id   Asset ID.
	 * @param array $data `label`, `text`, `text_format`, `attachment_id` (int|null), `source_attachment_id` (int|null), `schedule_item_id` (int|null), `use_from` and `use_to` (`Y-m-d` string|null).
	 * @return bool
	 */
	public function update( $id, array $data ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::assets_table(),
			array(
				'label'                => (string) $data['label'],
				'text'                 => (string) $data['text'],
				'text_format'          => self::format( $data['text_format'] ?? null ),
				'attachment_id'        => $data['attachment_id'] ? (int) $data['attachment_id'] : null,
				'image_removed'        => 0,
				'source_attachment_id' => ! empty( $data['source_attachment_id'] ) ? (int) $data['source_attachment_id'] : null,
				'schedule_item_id'     => $data['schedule_item_id'] ? (int) $data['schedule_item_id'] : null,
				'use_from'             => ! empty( $data['use_from'] ) ? (string) $data['use_from'] : null,
				'use_to'               => ! empty( $data['use_to'] ) ? (string) $data['use_to'] : null,
				'updated_at'           => current_time( 'mysql', true ),
			),
			array( 'id' => (int) $id ),
			array( '%s', '%s', '%s', '%d', '%d', '%d', '%d', '%s', '%s', '%s' ),
			array( '%d' )
		);
	}

	/**
	 * Replace the member links of an asset.
	 *
	 * @param int            $asset_id Asset ID.
	 * @param array<int,int> $links    Disclosure version accepted for each linked member ID; 0 when not published.
	 * @return bool
	 */
	public function replace_members( $asset_id, array $links ) {
		global $wpdb;

		if ( false === $wpdb->delete( self::members_table(), array( 'asset_id' => (int) $asset_id ), array( '%d' ) ) ) {
			return false;
		}

		foreach ( $links as $member_id => $version ) {
			$ok = $wpdb->insert(
				self::members_table(),
				array(
					'asset_id'           => (int) $asset_id,
					'member_id'          => (int) $member_id,
					'disclosure_version' => max( 0, (int) $version ),
				),
				array( '%d', '%d', '%d' )
			);
			if ( ! $ok ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Delete an asset and its member links.
	 *
	 * @param int $id Asset ID.
	 * @return bool
	 */
	public function delete( $id ) {
		global $wpdb;

		if ( false === $wpdb->delete( self::members_table(), array( 'asset_id' => (int) $id ), array( '%d' ) ) ) {
			return false;
		}

		return false !== $wpdb->delete( self::assets_table(), array( 'id' => (int) $id ), array( '%d' ) );
	}

	/**
	 * Delete every asset of an event date, with their member links.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return bool
	 */
	public function delete_for_event_date( $event_date_id ) {
		global $wpdb;

		$links = $wpdb->query(
			$wpdb->prepare(
				'DELETE m FROM %i AS m INNER JOIN %i AS a ON a.id = m.asset_id WHERE a.event_date_id = %d',
				self::members_table(),
				self::assets_table(),
				(int) $event_date_id
			)
		);
		if ( false === $links ) {
			return false;
		}

		return false !== $wpdb->delete( self::assets_table(), array( 'event_date_id' => (int) $event_date_id ), array( '%d' ) );
	}

	/**
	 * Unlink a team member from the assets of the given event dates.
	 *
	 * @param int   $member_id      Member ID.
	 * @param int[] $event_date_ids Event dates whose assets lose the link.
	 * @return bool
	 */
	public function remove_member_from_event_dates( $member_id, array $event_date_ids ) {
		global $wpdb;

		$event_date_ids = array_values( array_filter( array_map( 'intval', $event_date_ids ) ) );
		if ( ! $event_date_ids ) {
			return true;
		}

		$placeholders = implode( ', ', array_fill( 0, count( $event_date_ids ), '%d' ) );
		return false !== $wpdb->query(
			$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One array of every value.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
				"DELETE m FROM %i AS m INNER JOIN %i AS a ON a.id = m.asset_id WHERE m.member_id = %d AND a.event_date_id IN ( $placeholders )",
				array_merge(
					array( self::members_table(), self::assets_table(), (int) $member_id ),
					$event_date_ids
				)
			)
		);
	}

	/**
	 * Clear a schedule item from every asset that names it.
	 *
	 * @param int $schedule_item_id Schedule item ID.
	 * @return bool
	 */
	public function clear_schedule_item( $schedule_item_id ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET schedule_item_id = NULL, updated_at = %s WHERE schedule_item_id = %d',
				self::assets_table(),
				current_time( 'mysql', true ),
				(int) $schedule_item_id
			)
		);
	}

	/**
	 * Clear a deleted attachment from every asset that uses it, marking
	 * each so the organizer sees the image was removed.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return bool
	 */
	public function clear_attachment( $attachment_id ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET attachment_id = NULL, image_removed = 1, updated_at = %s WHERE attachment_id = %d',
				self::assets_table(),
				current_time( 'mysql', true ),
				(int) $attachment_id
			)
		);
	}

	/**
	 * Clear a deleted attachment from every asset using it as its SVG
	 * source. The raster image is not touched.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return bool
	 */
	public function clear_source_attachment( $attachment_id ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET source_attachment_id = NULL, updated_at = %s WHERE source_attachment_id = %d',
				self::assets_table(),
				current_time( 'mysql', true ),
				(int) $attachment_id
			)
		);
	}

	/**
	 * Number of an event date's assets matching the public filters.
	 *
	 * @param int         $event_date_id Event date ID.
	 * @param string|null $label         Exact label, or null for any.
	 * @param int|null    $member_id     Member with a published link, or null for any.
	 * @param int         $min_version   Lowest disclosure version that publishes a name.
	 * @return int
	 */
	public function count_filtered( $event_date_id, $label, $member_id, $min_version ) {
		global $wpdb;

		return (int) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i AS a WHERE a.event_date_id = %d AND ( %d = 0 OR a.label = %s ) AND ( %d = 0 OR EXISTS ( SELECT 1 FROM %i AS m WHERE m.asset_id = a.id AND m.member_id = %d AND m.disclosure_version >= %d ) )',
				self::assets_table(),
				(int) $event_date_id,
				null === $label ? 0 : 1,
				(string) $label,
				null === $member_id ? 0 : 1,
				self::members_table(),
				(int) $member_id,
				(int) $min_version
			)
		);
	}

	/**
	 * One page of an event date's assets matching the public filters,
	 * oldest first, with member links.
	 *
	 * @param int         $event_date_id Event date ID.
	 * @param string|null $label         Exact label, or null for any.
	 * @param int|null    $member_id     Member with a published link, or null for any.
	 * @param int         $min_version   Lowest disclosure version that publishes a name.
	 * @param int         $limit         Page size.
	 * @param int         $offset        Rows to skip.
	 * @return array[] Hydrated rows.
	 */
	public function page_filtered( $event_date_id, $label, $member_id, $min_version, $limit, $offset ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT a.* FROM %i AS a WHERE a.event_date_id = %d AND ( %d = 0 OR a.label = %s ) AND ( %d = 0 OR EXISTS ( SELECT 1 FROM %i AS m WHERE m.asset_id = a.id AND m.member_id = %d AND m.disclosure_version >= %d ) ) ORDER BY a.id ASC LIMIT %d OFFSET %d',
				self::assets_table(),
				(int) $event_date_id,
				null === $label ? 0 : 1,
				(string) $label,
				null === $member_id ? 0 : 1,
				self::members_table(),
				(int) $member_id,
				(int) $min_version,
				(int) $limit,
				(int) $offset
			),
			ARRAY_A
		);

		return $this->with_members( (array) $rows );
	}

	/**
	 * Distinct labels of an event date's assets, in the order first used.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return string[]
	 */
	public function labels_for_event_date( $event_date_id ) {
		global $wpdb;

		return array_map(
			'strval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					'SELECT label FROM %i WHERE event_date_id = %d GROUP BY label ORDER BY MIN(id) ASC',
					self::assets_table(),
					(int) $event_date_id
				)
			)
		);
	}

	/**
	 * Members whose name an event date's assets publish: distinct member
	 * IDs of links with an accepted disclosure.
	 *
	 * @param int $event_date_id Event date ID.
	 * @param int $min_version   Lowest disclosure version that publishes a name.
	 * @return int[]
	 */
	public function published_member_ids( $event_date_id, $min_version ) {
		global $wpdb;

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					'SELECT DISTINCT m.member_id FROM %i AS m INNER JOIN %i AS a ON a.id = m.asset_id WHERE a.event_date_id = %d AND m.disclosure_version >= %d ORDER BY m.member_id ASC',
					self::members_table(),
					self::assets_table(),
					(int) $event_date_id,
					(int) $min_version
				)
			)
		);
	}

	/**
	 * A stored text format: `html`, else `plain`.
	 *
	 * @param mixed $value Value.
	 * @return string
	 */
	private static function format( $value ) {
		return 'html' === $value ? 'html' : 'plain';
	}

	/**
	 * Attach member IDs to rows and cast their columns.
	 *
	 * @param array[] $rows Raw rows.
	 * @return array[] Hydrated rows.
	 */
	private function with_members( array $rows ) {
		global $wpdb;

		if ( ! $rows ) {
			return array();
		}

		$ids          = array_map( 'intval', wp_list_pluck( $rows, 'id' ) );
		$placeholders = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );
		$links        = $wpdb->get_results(
			$wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
				"SELECT asset_id, member_id, disclosure_version FROM %i WHERE asset_id IN ( $placeholders ) ORDER BY member_id ASC",
				array_merge( array( self::members_table() ), $ids )
			),
			ARRAY_A
		);

		$by_asset = array();
		foreach ( (array) $links as $link ) {
			$by_asset[ (int) $link['asset_id'] ][ (int) $link['member_id'] ] = (int) $link['disclosure_version'];
		}

		$out = array();
		foreach ( $rows as $row ) {
			$id    = (int) $row['id'];
			$out[] = array(
				'id'                   => $id,
				'event_date_id'        => (int) $row['event_date_id'],
				'label'                => (string) $row['label'],
				'text'                 => (string) $row['text'],
				'text_format'          => self::format( $row['text_format'] ?? null ),
				'attachment_id'        => $row['attachment_id'] ? (int) $row['attachment_id'] : null,
				'image_removed'        => (bool) (int) $row['image_removed'],
				'source_attachment_id' => ! empty( $row['source_attachment_id'] ) ? (int) $row['source_attachment_id'] : null,
				'schedule_item_id'     => $row['schedule_item_id'] ? (int) $row['schedule_item_id'] : null,
				'use_from'             => ! empty( $row['use_from'] ) ? (string) $row['use_from'] : null,
				'use_to'               => ! empty( $row['use_to'] ) ? (string) $row['use_to'] : null,
				'member_ids'           => array_keys( $by_asset[ $id ] ?? array() ),
				'disclosures'          => $by_asset[ $id ] ?? array(),
				'created_at'           => (string) $row['created_at'],
				'updated_at'           => (string) $row['updated_at'],
			);
		}
		return $out;
	}
}
