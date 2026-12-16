<?php
/**
 * Marketing occasion storage.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Models;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Reads and writes the marketing occasions (#2719): named promotions that
 * are not tied to an event, such as a summer promotion or a website launch.
 *
 * Three site-scoped tables: one row per occasion, one row per asset
 * (promotional text and an optional raster image whose bytes are stored in
 * the asset row), and one row per assigned team member, unique on
 * `(occasion_id, member_id)`. The tables are separate from the event
 * assets of {@see MarketingAssetRepository}, which keep their own paths.
 *
 * Image bytes are never part of a list or a single asset read: callers ask
 * for them with {@see self::get_image()}.
 *
 * Nothing here is gated on the `marketing-assets` bundle or on Team
 * Members: turning either off keeps every row.
 */
class MarketingOccasionRepository {

	/**
	 * Occasion table suffix.
	 */
	public const OCCASIONS_TABLE = 'fair_events_marketing_occasions';

	/**
	 * Asset table suffix.
	 */
	public const ASSETS_TABLE = 'fair_events_marketing_occasion_assets';

	/**
	 * Member link table suffix.
	 */
	public const MEMBERS_TABLE = 'fair_events_marketing_occasion_members';

	/**
	 * Schema version.
	 */
	public const DB_VERSION = '2';

	/**
	 * Option holding the installed schema version.
	 */
	public const DB_VERSION_OPTION = 'fair_events_experimental_marketing_occasions_db_version';

	/**
	 * Longest occasion name or asset label.
	 */
	public const NAME_MAX_LENGTH = 191;

	/**
	 * Occasion table name.
	 *
	 * @return string
	 */
	public static function occasions_table() {
		global $wpdb;
		return $wpdb->prefix . self::OCCASIONS_TABLE;
	}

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
		$occasions = self::occasions_table();
		$assets    = self::assets_table();
		$members   = self::members_table();
		$charset   = $wpdb->get_charset_collate();

		dbDelta(
			"CREATE TABLE {$occasions} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				name varchar(191) NOT NULL,
				image_brief mediumtext DEFAULT NULL,
				workflow tinyint(1) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (id)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$assets} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				occasion_id bigint(20) unsigned NOT NULL,
				label varchar(191) NOT NULL,
				text mediumtext NOT NULL,
				text_format varchar(10) NOT NULL DEFAULT 'plain',
				image_name varchar(191) DEFAULT NULL,
				image_mime varchar(50) DEFAULT NULL,
				image_size int(10) unsigned NOT NULL DEFAULT 0,
				image_data mediumblob DEFAULT NULL,
				created_at datetime NOT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (id),
				KEY occasion_id (occasion_id)
			) {$charset};"
		);

		dbDelta(
			"CREATE TABLE {$members} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				occasion_id bigint(20) unsigned NOT NULL,
				member_id bigint(20) unsigned NOT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY occasion_member (occasion_id,member_id),
				KEY member_id (member_id)
			) {$charset};"
		);

		update_option( self::DB_VERSION_OPTION, self::DB_VERSION );
	}

	/**
	 * Every occasion, newest first, with its asset and member counts.
	 *
	 * @return array[]
	 */
	public function all() {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT o.*,
					(SELECT COUNT(*) FROM %i WHERE occasion_id = o.id) AS asset_count,
					(SELECT COUNT(*) FROM %i AS om INNER JOIN %i AS m ON m.id = om.member_id WHERE om.occasion_id = o.id) AS member_count
				FROM %i AS o
				ORDER BY o.created_at DESC, o.id DESC',
				self::assets_table(),
				self::members_table(),
				TeamMemberRepository::members_table(),
				self::occasions_table()
			),
			ARRAY_A
		);

		return array_map( array( self::class, 'normalize_occasion' ), (array) $rows );
	}

	/**
	 * One occasion.
	 *
	 * @param int  $id         Occasion ID.
	 * @param bool $for_update Lock the row inside a transaction.
	 * @return array|null
	 */
	public function find( $id, $for_update = false ) {
		global $wpdb;

		$sql = $for_update ? 'SELECT * FROM %i WHERE id = %d FOR UPDATE' : 'SELECT * FROM %i WHERE id = %d';
		$row = $wpdb->get_row(
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- One of two literal queries.
			$wpdb->prepare( $sql, self::occasions_table(), (int) $id ),
			ARRAY_A
		);

		return $row ? self::normalize_occasion( $row ) : null;
	}

	/**
	 * IDs of the occasions still on the legacy asset editor, oldest first
	 * (#2745).
	 *
	 * @return int[]
	 */
	public function legacy_ids() {
		global $wpdb;

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare( 'SELECT id FROM %i WHERE workflow = 0 ORDER BY id ASC', self::occasions_table() )
			)
		);
	}

	/**
	 * Move an occasion onto the marketing workflow. The caller holds its
	 * row lock inside the transaction that imported its assets.
	 *
	 * @param int $id Occasion ID.
	 * @return bool
	 */
	public function mark_workflow( $id ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::occasions_table(),
			array( 'workflow' => 1 ),
			array( 'id' => (int) $id ),
			array( '%d' ),
			array( '%d' )
		);
	}

	/**
	 * An occasion's private image brief, '' when there is none.
	 *
	 * @param int $id Occasion ID.
	 * @return string|null Null when the occasion does not exist.
	 */
	public function image_brief( $id ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare( 'SELECT image_brief FROM %i WHERE id = %d', self::occasions_table(), (int) $id ),
			ARRAY_A
		);

		return $row ? (string) $row['image_brief'] : null;
	}

	/**
	 * Save or clear an occasion's image brief.
	 *
	 * @param int    $id    Occasion ID.
	 * @param string $brief Normalized brief; '' clears it.
	 * @return bool
	 */
	public function save_image_brief( $id, $brief ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::occasions_table(),
			array( 'image_brief' => '' === $brief ? null : $brief ),
			array( 'id' => (int) $id ),
			array( '%s' ),
			array( '%d' )
		);
	}

	/**
	 * Create an occasion.
	 *
	 * @param string $name Validated name.
	 * @return int|null New ID, or null on failure.
	 */
	public function create( $name ) {
		global $wpdb;

		$now = current_time( 'mysql', true );
		$ok  = $wpdb->insert(
			self::occasions_table(),
			array(
				'name'       => $name,
				'workflow'   => 1,
				'created_at' => $now,
				'updated_at' => $now,
			),
			array( '%s', '%d', '%s', '%s' )
		);

		return $ok ? (int) $wpdb->insert_id : null;
	}

	/**
	 * Rename an occasion.
	 *
	 * @param int    $id   Occasion ID.
	 * @param string $name Validated name.
	 * @return bool
	 */
	public function rename( $id, $name ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::occasions_table(),
			array(
				'name'       => $name,
				'updated_at' => current_time( 'mysql', true ),
			),
			array( 'id' => (int) $id ),
			array( '%s', '%s' ),
			array( '%d' )
		);
	}

	/**
	 * Delete an occasion with its assets, images and member links.
	 *
	 * @param int $id Occasion ID.
	 * @return bool
	 */
	public function delete( $id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		$ok = false !== $wpdb->delete( self::assets_table(), array( 'occasion_id' => (int) $id ), array( '%d' ) )
			&& false !== $wpdb->delete( self::members_table(), array( 'occasion_id' => (int) $id ), array( '%d' ) )
			&& false !== $wpdb->delete( self::occasions_table(), array( 'id' => (int) $id ), array( '%d' ) );
		if ( $ok ) {
			$wpdb->query( 'COMMIT' );
		} else {
			$wpdb->query( 'ROLLBACK' );
		}

		return $ok;
	}

	/**
	 * The assets of an occasion, oldest first, without image bytes.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return array[]
	 */
	public function assets_of( $occasion_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT id, occasion_id, label, text, text_format, image_name, image_mime, image_size, created_at, updated_at FROM %i WHERE occasion_id = %d ORDER BY id ASC',
				self::assets_table(),
				(int) $occasion_id
			),
			ARRAY_A
		);

		return array_map( array( self::class, 'normalize_asset' ), (array) $rows );
	}

	/**
	 * One asset, looked up inside its occasion, without image bytes.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @param int $asset_id    Asset ID.
	 * @return array|null Null when the asset is not in that occasion.
	 */
	public function find_asset( $occasion_id, $asset_id ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT id, occasion_id, label, text, text_format, image_name, image_mime, image_size, created_at, updated_at FROM %i WHERE id = %d AND occasion_id = %d',
				self::assets_table(),
				(int) $asset_id,
				(int) $occasion_id
			),
			ARRAY_A
		);

		return $row ? self::normalize_asset( $row ) : null;
	}

	/**
	 * The image of an asset, looked up inside its occasion.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @param int $asset_id    Asset ID.
	 * @return array|null `{ name, mime, bytes }`, or null without an image.
	 */
	public function get_image( $occasion_id, $asset_id ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT image_name, image_mime, image_data FROM %i WHERE id = %d AND occasion_id = %d',
				self::assets_table(),
				(int) $asset_id,
				(int) $occasion_id
			),
			ARRAY_A
		);

		if ( ! $row || null === $row['image_data'] || '' === $row['image_data'] ) {
			return null;
		}

		return array(
			'name'  => (string) $row['image_name'],
			'mime'  => (string) $row['image_mime'],
			'bytes' => (string) $row['image_data'],
		);
	}

	/**
	 * Create an asset.
	 *
	 * @param int        $occasion_id Occasion ID.
	 * @param array      $fields      Validated `label`, `text`, `text_format`.
	 * @param array|null $image       Validated `{ name, mime, bytes }`, or null.
	 * @return int|null New ID, or null on failure.
	 */
	public function create_asset( $occasion_id, array $fields, $image = null ) {
		global $wpdb;

		$now = current_time( 'mysql', true );
		$row = array(
			'occasion_id' => (int) $occasion_id,
			'label'       => $fields['label'],
			'text'        => $fields['text'],
			'text_format' => $fields['text_format'],
			'created_at'  => $now,
			'updated_at'  => $now,
		);
		$fmt = array( '%d', '%s', '%s', '%s', '%s', '%s' );
		if ( $image ) {
			$row['image_name'] = $image['name'];
			$row['image_mime'] = $image['mime'];
			$row['image_size'] = strlen( $image['bytes'] );
			$row['image_data'] = $image['bytes'];
			array_push( $fmt, '%s', '%s', '%d', '%s' );
		}

		return $wpdb->insert( self::assets_table(), $row, $fmt ) ? (int) $wpdb->insert_id : null;
	}

	/**
	 * Update an asset in one statement: its fields and, when asked, its
	 * image, so a failed replacement leaves the current image in place.
	 *
	 * @param int        $occasion_id  Occasion ID.
	 * @param int        $asset_id     Asset ID.
	 * @param array      $fields       Validated `label`, `text`, `text_format`.
	 * @param array|null $image        Validated replacement `{ name, mime, bytes }`.
	 * @param bool       $remove_image Remove the current image.
	 * @return bool
	 */
	public function update_asset( $occasion_id, $asset_id, array $fields, $image = null, $remove_image = false ) {
		global $wpdb;

		$row = array(
			'label'       => $fields['label'],
			'text'        => $fields['text'],
			'text_format' => $fields['text_format'],
			'updated_at'  => current_time( 'mysql', true ),
		);
		$fmt = array( '%s', '%s', '%s', '%s' );
		if ( $image ) {
			$row['image_name'] = $image['name'];
			$row['image_mime'] = $image['mime'];
			$row['image_size'] = strlen( $image['bytes'] );
			$row['image_data'] = $image['bytes'];
			array_push( $fmt, '%s', '%s', '%d', '%s' );
		} elseif ( $remove_image ) {
			$row['image_name'] = null;
			$row['image_mime'] = null;
			$row['image_size'] = 0;
			$row['image_data'] = null;
			array_push( $fmt, '%s', '%s', '%d', '%s' );
		}

		return false !== $wpdb->update(
			self::assets_table(),
			$row,
			array(
				'id'          => (int) $asset_id,
				'occasion_id' => (int) $occasion_id,
			),
			$fmt,
			array( '%d', '%d' )
		);
	}

	/**
	 * Delete an asset of an occasion.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @param int $asset_id    Asset ID.
	 * @return bool
	 */
	public function delete_asset( $occasion_id, $asset_id ) {
		global $wpdb;

		return false !== $wpdb->delete(
			self::assets_table(),
			array(
				'id'          => (int) $asset_id,
				'occasion_id' => (int) $occasion_id,
			),
			array( '%d', '%d' )
		);
	}

	/**
	 * Profiles assigned to an occasion. A deleted profile is not listed,
	 * so deleting one ends its access with no further cleanup.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return array[] `{ id, name, surname, user_id }`, by name.
	 */
	public function members_of( $occasion_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT m.id, m.name, m.surname, m.user_id FROM %i AS om INNER JOIN %i AS m ON m.id = om.member_id WHERE om.occasion_id = %d ORDER BY m.name ASC, m.surname ASC, m.id ASC',
				self::members_table(),
				TeamMemberRepository::members_table(),
				(int) $occasion_id
			),
			ARRAY_A
		);

		return array_map(
			static function ( $row ) {
				return array(
					'id'      => (int) $row['id'],
					'name'    => (string) $row['name'],
					'surname' => (string) $row['surname'],
					'user_id' => empty( $row['user_id'] ) ? null : (int) $row['user_id'],
				);
			},
			(array) $rows
		);
	}

	/**
	 * Whether a profile is assigned to an occasion and still exists.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @param int $member_id   Profile ID.
	 * @return bool
	 */
	public function has_member( $occasion_id, $member_id ) {
		global $wpdb;

		$found = $wpdb->get_var(
			$wpdb->prepare(
				'SELECT om.id FROM %i AS om INNER JOIN %i AS m ON m.id = om.member_id WHERE om.occasion_id = %d AND om.member_id = %d LIMIT 1',
				self::members_table(),
				TeamMemberRepository::members_table(),
				(int) $occasion_id,
				(int) $member_id
			)
		);

		return null !== $found;
	}

	/**
	 * Replace the profiles assigned to an occasion. In the same transaction,
	 * the personal review links of removed profiles stop working for good
	 * (#2805). The occasion row is locked first, as review requests lock it
	 * before they issue links, so a link is never issued to a member who is
	 * being removed.
	 *
	 * @param int   $occasion_id Occasion ID.
	 * @param int[] $member_ids  Existing profile IDs.
	 * @return bool
	 */
	public function set_members( $occasion_id, array $member_ids ) {
		global $wpdb;

		$member_ids = array_values( array_unique( array_map( 'intval', $member_ids ) ) );

		$wpdb->query( 'START TRANSACTION' );
		$this->find( (int) $occasion_id, true );
		$removed = array_diff(
			array_map(
				'intval',
				(array) $wpdb->get_col(
					$wpdb->prepare( 'SELECT member_id FROM %i WHERE occasion_id = %d FOR UPDATE', self::members_table(), (int) $occasion_id )
				)
			),
			$member_ids
		);
		$ok      = ! $removed || ! MarketingReviewRepository::is_installed()
			|| ( new MarketingReviewRepository() )->retire_member_links_on_occasion( (int) $occasion_id, $removed );
		$ok      = $ok && false !== $wpdb->delete( self::members_table(), array( 'occasion_id' => (int) $occasion_id ), array( '%d' ) );
		foreach ( $member_ids as $member_id ) {
			if ( ! $ok ) {
				break;
			}
			$ok = false !== $wpdb->insert(
				self::members_table(),
				array(
					'occasion_id' => (int) $occasion_id,
					'member_id'   => $member_id,
				),
				array( '%d', '%d' )
			);
		}
		if ( $ok ) {
			$wpdb->query( 'COMMIT' );
		} else {
			$wpdb->query( 'ROLLBACK' );
		}

		return $ok;
	}

	/**
	 * IDs among the given ones that are existing profiles.
	 *
	 * @param int[] $ids Profile IDs.
	 * @return int[]
	 */
	public function existing_member_ids( array $ids ) {
		global $wpdb;

		$ids = array_values( array_unique( array_filter( array_map( 'intval', $ids ) ) ) );
		if ( ! $ids ) {
			return array();
		}

		// Profiles are few: read every ID and keep the requested ones.
		$all = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT id FROM %i', TeamMemberRepository::members_table() ) ) );

		return array_values( array_intersect( $ids, $all ) );
	}

	/**
	 * Normalize an occasion row.
	 *
	 * @param array $row Row.
	 * @return array
	 */
	private static function normalize_occasion( array $row ) {
		return array(
			'id'           => (int) $row['id'],
			'name'         => (string) $row['name'],
			'workflow'     => ! empty( $row['workflow'] ),
			'asset_count'  => isset( $row['asset_count'] ) ? (int) $row['asset_count'] : null,
			'member_count' => isset( $row['member_count'] ) ? (int) $row['member_count'] : null,
			'created_at'   => (string) $row['created_at'],
			'updated_at'   => (string) $row['updated_at'],
		);
	}

	/**
	 * Normalize an asset row.
	 *
	 * @param array $row Row.
	 * @return array
	 */
	private static function normalize_asset( array $row ) {
		$has_image = ! empty( $row['image_mime'] ) && (int) $row['image_size'] > 0;

		return array(
			'id'          => (int) $row['id'],
			'occasion_id' => (int) $row['occasion_id'],
			'label'       => (string) $row['label'],
			'text'        => (string) $row['text'],
			'text_format' => 'html' === $row['text_format'] ? 'html' : 'plain',
			'image'       => $has_image
				? array(
					'name' => (string) $row['image_name'],
					'mime' => (string) $row['image_mime'],
					'size' => (int) $row['image_size'],
				)
				: null,
			'created_at'  => (string) $row['created_at'],
			'updated_at'  => (string) $row['updated_at'],
		);
	}
}
