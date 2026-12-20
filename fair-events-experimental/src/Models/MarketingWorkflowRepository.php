<?php
/**
 * Marketing workflow storage: deliverables, alternatives, revisions and
 * publications.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Models;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Reads and writes the two-phase marketing workflow (#2733).
 *
 * - A **deliverable** is one piece the team needs, owned by an owner
 *   (`owner_type` `event_date`, or `occasion` since #2745). Its `kind`
 *   is `image` (one image, optionally with its SVG source), `frames`
 *   (ordered images) or `video` (one video with optional ordered stills).
 * - An **alternative** is a different design of the same deliverable.
 * - A **revision** is a numbered iteration of one alternative. Its media
 *   rows never change once saved, except to record that WordPress deleted
 *   a file (`removed`); new or reordered media make a new revision.
 * - A **publication** is the organizer's approval of one revision, with its
 *   text, text format and optional usage days. One publication per
 *   deliverable is active (`active_deliverable_id`, unique); replacing it
 *   supersedes the old row, which stays as history. Its `content_id`
 *   (#2746) is the first approval of the same revision and text in a row:
 *   publication records and tasks point at that ID, so approving again
 *   with only other usage days keeps them current.
 *
 * Review feedback is stored per revision: comments (append-only) and one
 * current verdict per team member.
 *
 * Rows mirrored from the legacy marketing and production tables carry
 * `legacy_source` and `legacy_id` (see
 * {@see \FairEventsExperimental\Services\MarketingWorkflow\LegacyMirror}).
 * Nothing here is gated on a bundle.
 */
class MarketingWorkflowRepository {

	/**
	 * Schema version.
	 */
	public const DB_VERSION = '3';

	/**
	 * Option holding the installed schema version.
	 */
	public const DB_VERSION_OPTION = 'fair_events_experimental_marketing_workflow_db_version';

	/**
	 * Table suffixes.
	 */
	public const DELIVERABLES_TABLE = 'fair_events_marketing_deliverables';
	public const ALTERNATIVES_TABLE = 'fair_events_marketing_alternatives';
	public const REVISIONS_TABLE    = 'fair_events_marketing_revisions';
	public const MEDIA_TABLE        = 'fair_events_marketing_revision_media';
	public const PUBLICATIONS_TABLE = 'fair_events_marketing_publications';
	public const MEMBERS_TABLE      = 'fair_events_marketing_deliverable_members';
	public const COMMENTS_TABLE     = 'fair_events_marketing_revision_comments';
	public const VERDICTS_TABLE     = 'fair_events_marketing_revision_verdicts';

	/**
	 * Deliverable kinds.
	 */
	public const KIND_IMAGE  = 'image';
	public const KIND_FRAMES = 'frames';
	public const KIND_VIDEO  = 'video';
	public const KINDS       = array( self::KIND_IMAGE, self::KIND_FRAMES, self::KIND_VIDEO );

	/**
	 * Media roles inside a revision.
	 */
	public const ROLE_IMAGE = 'image';
	public const ROLE_FRAME = 'frame';
	public const ROLE_VIDEO = 'video';
	public const ROLE_STILL = 'still';

	/**
	 * Owner types.
	 */
	public const OWNER_EVENT_DATE = 'event_date';
	public const OWNER_OCCASION   = 'occasion';

	/**
	 * Legacy sources of mirrored rows.
	 */
	public const LEGACY_MARKETING  = 'marketing';
	public const LEGACY_PRODUCTION = 'production';

	/**
	 * Legacy source of deliverables imported from marketing occasion assets
	 * (#2745). Their legacy ID is the occasion asset's ID.
	 */
	public const LEGACY_OCCASION = 'occasion';

	/**
	 * Revision origins: mirrored from a legacy row, or saved natively.
	 */
	public const ORIGIN_LEGACY = 'legacy';
	public const ORIGIN_NATIVE = 'native';

	/**
	 * Verdicts.
	 */
	public const VERDICTS = array( 'approve', 'reject' );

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
			'CREATE TABLE ' . self::table( self::DELIVERABLES_TABLE ) . " (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				owner_type varchar(32) NOT NULL,
				owner_id bigint(20) unsigned NOT NULL,
				kind varchar(16) NOT NULL,
				label varchar(191) NOT NULL,
				format varchar(64) NOT NULL DEFAULT '',
				schedule_item_id bigint(20) unsigned DEFAULT NULL,
				source_deliverable_id bigint(20) unsigned DEFAULT NULL,
				position bigint(20) unsigned NOT NULL DEFAULT 0,
				legacy_source varchar(16) DEFAULT NULL,
				legacy_id bigint(20) unsigned DEFAULT NULL,
				created_by bigint(20) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (id),
				KEY owner (owner_type,owner_id),
				UNIQUE KEY legacy (legacy_source,legacy_id),
				KEY source_deliverable_id (source_deliverable_id)
			) {$charset};"
		);

		dbDelta(
			'CREATE TABLE ' . self::table( self::ALTERNATIVES_TABLE ) . " (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				deliverable_id bigint(20) unsigned NOT NULL,
				label varchar(191) NOT NULL DEFAULT '',
				position int(10) unsigned NOT NULL DEFAULT 0,
				created_by bigint(20) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				PRIMARY KEY  (id),
				KEY deliverable_id (deliverable_id)
			) {$charset};"
		);

		dbDelta(
			'CREATE TABLE ' . self::table( self::REVISIONS_TABLE ) . " (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				alternative_id bigint(20) unsigned NOT NULL,
				revision_number int(10) unsigned NOT NULL,
				text mediumtext NOT NULL,
				text_format varchar(10) NOT NULL DEFAULT 'plain',
				origin varchar(10) NOT NULL DEFAULT 'native',
				legacy_revision_id bigint(20) unsigned DEFAULT NULL,
				created_by bigint(20) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY alternative_revision (alternative_id,revision_number),
				KEY legacy_revision_id (legacy_revision_id)
			) {$charset};"
		);

		dbDelta(
			'CREATE TABLE ' . self::table( self::MEDIA_TABLE ) . " (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				revision_id bigint(20) unsigned NOT NULL,
				role varchar(16) NOT NULL,
				position int(10) unsigned NOT NULL DEFAULT 0,
				attachment_id bigint(20) unsigned DEFAULT NULL,
				source_attachment_id bigint(20) unsigned DEFAULT NULL,
				removed tinyint(1) unsigned NOT NULL DEFAULT 0,
				PRIMARY KEY  (id),
				UNIQUE KEY revision_role_position (revision_id,role,position),
				KEY attachment_id (attachment_id),
				KEY source_attachment_id (source_attachment_id)
			) {$charset};"
		);

		dbDelta(
			'CREATE TABLE ' . self::table( self::PUBLICATIONS_TABLE ) . " (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				deliverable_id bigint(20) unsigned NOT NULL,
				active_deliverable_id bigint(20) unsigned DEFAULT NULL,
				revision_id bigint(20) unsigned NOT NULL,
				text mediumtext NOT NULL,
				text_format varchar(10) NOT NULL DEFAULT 'plain',
				use_from date DEFAULT NULL,
				use_to date DEFAULT NULL,
				resolved_revision_id bigint(20) unsigned NOT NULL DEFAULT 0,
				approved_by bigint(20) unsigned DEFAULT NULL,
				approved_at datetime DEFAULT NULL,
				legacy_import tinyint(1) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				superseded_at datetime DEFAULT NULL,
				content_id bigint(20) unsigned DEFAULT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY active_deliverable_id (active_deliverable_id),
				KEY deliverable_id (deliverable_id),
				KEY revision_id (revision_id)
			) {$charset};"
		);

		dbDelta(
			'CREATE TABLE ' . self::table( self::MEMBERS_TABLE ) . " (
				deliverable_id bigint(20) unsigned NOT NULL,
				member_id bigint(20) unsigned NOT NULL,
				disclosure_version smallint(5) unsigned NOT NULL DEFAULT 0,
				PRIMARY KEY  (deliverable_id,member_id),
				KEY member_id (member_id)
			) {$charset};"
		);

		dbDelta(
			'CREATE TABLE ' . self::table( self::COMMENTS_TABLE ) . " (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				revision_id bigint(20) unsigned NOT NULL,
				user_id bigint(20) unsigned NOT NULL DEFAULT 0,
				member_id bigint(20) unsigned DEFAULT NULL,
				invitation_id bigint(20) unsigned DEFAULT NULL,
				body text NOT NULL,
				submission_key char(36) NOT NULL,
				legacy_source varchar(16) DEFAULT NULL,
				legacy_id bigint(20) unsigned DEFAULT NULL,
				created_at datetime NOT NULL,
				PRIMARY KEY  (id),
				KEY revision_id (revision_id),
				UNIQUE KEY legacy (legacy_source,legacy_id),
				UNIQUE KEY member_submission (member_id,submission_key)
			) {$charset};"
		);

		dbDelta(
			'CREATE TABLE ' . self::table( self::VERDICTS_TABLE ) . " (
				revision_id bigint(20) unsigned NOT NULL,
				member_id bigint(20) unsigned NOT NULL,
				verdict varchar(16) NOT NULL,
				invitation_id bigint(20) unsigned DEFAULT NULL,
				legacy_source varchar(16) DEFAULT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (revision_id,member_id),
				KEY member_id (member_id)
			) {$charset};"
		);

		update_option( self::DB_VERSION_OPTION, self::DB_VERSION );
	}

	/*
	 * ------------------------------------------------------------------
	 * Deliverables
	 * ------------------------------------------------------------------
	 */

	/**
	 * One deliverable.
	 *
	 * @param int  $id         Deliverable ID.
	 * @param bool $for_update Lock the row inside a transaction.
	 * @return array|null
	 */
	public function find_deliverable( $id, $for_update = false ) {
		global $wpdb;

		$sql = $for_update ? 'SELECT * FROM %i WHERE id = %d FOR UPDATE' : 'SELECT * FROM %i WHERE id = %d';
		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- One of two literal queries.
		$row = $wpdb->get_row( $wpdb->prepare( $sql, self::table( self::DELIVERABLES_TABLE ), (int) $id ), ARRAY_A );

		return $row ? self::deliverable( $row ) : null;
	}

	/**
	 * The deliverable mirrored from a legacy row.
	 *
	 * @param string $source     Legacy source.
	 * @param int    $legacy_id  Legacy row ID.
	 * @param bool   $for_update Lock the row inside a transaction.
	 * @return array|null
	 */
	public function find_legacy_deliverable( $source, $legacy_id, $for_update = false ) {
		global $wpdb;

		$sql = $for_update
			? 'SELECT * FROM %i WHERE legacy_source = %s AND legacy_id = %d FOR UPDATE'
			: 'SELECT * FROM %i WHERE legacy_source = %s AND legacy_id = %d';
		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- One of two literal queries.
		$row = $wpdb->get_row( $wpdb->prepare( $sql, self::table( self::DELIVERABLES_TABLE ), (string) $source, (int) $legacy_id ), ARRAY_A );

		return $row ? self::deliverable( $row ) : null;
	}

	/**
	 * An owner's deliverables, in list order.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @return array[]
	 */
	public function deliverables_for_owner( $owner_type, $owner_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE owner_type = %s AND owner_id = %d ORDER BY position ASC, id ASC',
				self::table( self::DELIVERABLES_TABLE ),
				(string) $owner_type,
				(int) $owner_id
			),
			ARRAY_A
		);

		return array_map( array( self::class, 'deliverable' ), (array) $rows );
	}

	/**
	 * Insert a deliverable.
	 *
	 * @param array $data Columns.
	 * @return int New ID, 0 on failure.
	 */
	public function insert_deliverable( array $data ) {
		global $wpdb;

		$now = current_time( 'mysql', true );
		$ok  = $wpdb->insert(
			self::table( self::DELIVERABLES_TABLE ),
			array(
				'owner_type'            => (string) $data['owner_type'],
				'owner_id'              => (int) $data['owner_id'],
				'kind'                  => (string) $data['kind'],
				'label'                 => (string) $data['label'],
				'format'                => (string) ( $data['format'] ?? '' ),
				'schedule_item_id'      => ! empty( $data['schedule_item_id'] ) ? (int) $data['schedule_item_id'] : null,
				'source_deliverable_id' => ! empty( $data['source_deliverable_id'] ) ? (int) $data['source_deliverable_id'] : null,
				'position'              => (int) ( $data['position'] ?? 0 ),
				'legacy_source'         => $data['legacy_source'] ?? null,
				'legacy_id'             => isset( $data['legacy_id'] ) ? (int) $data['legacy_id'] : null,
				'created_by'            => (int) ( $data['created_by'] ?? 0 ),
				'created_at'            => (string) ( $data['created_at'] ?? $now ),
				'updated_at'            => $now,
			),
			array( '%s', '%d', '%s', '%s', '%s', '%d', '%d', '%d', '%s', '%d', '%d', '%s', '%s' )
		);
		if ( ! $ok ) {
			return 0;
		}
		$id = (int) $wpdb->insert_id;

		// Native deliverables follow the legacy ones in list order.
		if ( ! isset( $data['position'] ) ) {
			$wpdb->update( self::table( self::DELIVERABLES_TABLE ), array( 'position' => $id ), array( 'id' => $id ), array( '%d' ), array( '%d' ) );
		}
		return $id;
	}

	/**
	 * Update a deliverable's descriptive columns.
	 *
	 * @param int   $id   Deliverable ID.
	 * @param array $data Some of `label`, `format`, `schedule_item_id`, `source_deliverable_id`.
	 * @return bool
	 */
	public function update_deliverable( $id, array $data ) {
		global $wpdb;

		$values  = array( 'updated_at' => current_time( 'mysql', true ) );
		$formats = array( '%s' );
		foreach ( array( 'label', 'format' ) as $column ) {
			if ( array_key_exists( $column, $data ) ) {
				$values[ $column ] = (string) $data[ $column ];
				$formats[]         = '%s';
			}
		}
		foreach ( array( 'schedule_item_id', 'source_deliverable_id' ) as $column ) {
			if ( array_key_exists( $column, $data ) ) {
				$values[ $column ] = $data[ $column ] ? (int) $data[ $column ] : null;
				$formats[]         = '%d';
			}
		}

		return false !== $wpdb->update( self::table( self::DELIVERABLES_TABLE ), $values, array( 'id' => (int) $id ), $formats, array( '%d' ) );
	}

	/**
	 * Delete deliverables with everything below them: alternatives,
	 * revisions, media, publications, member links and feedback.
	 *
	 * @param int[] $ids Deliverable IDs.
	 * @return bool
	 */
	public function delete_deliverables( array $ids ) {
		global $wpdb;

		$ids = array_values( array_filter( array_map( 'intval', $ids ) ) );
		if ( ! $ids ) {
			return true;
		}

		$in         = implode( ',', $ids );
		$alts       = self::table( self::ALTERNATIVES_TABLE );
		$revs       = self::table( self::REVISIONS_TABLE );
		$statements = array(
			// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
			$wpdb->prepare( "DELETE m FROM %i m INNER JOIN %i r ON r.id = m.revision_id INNER JOIN %i a ON a.id = r.alternative_id WHERE a.deliverable_id IN ( {$in} )", self::table( self::MEDIA_TABLE ), $revs, $alts ),
			$wpdb->prepare( "DELETE c FROM %i c INNER JOIN %i r ON r.id = c.revision_id INNER JOIN %i a ON a.id = r.alternative_id WHERE a.deliverable_id IN ( {$in} )", self::table( self::COMMENTS_TABLE ), $revs, $alts ),
			$wpdb->prepare( "DELETE v FROM %i v INNER JOIN %i r ON r.id = v.revision_id INNER JOIN %i a ON a.id = r.alternative_id WHERE a.deliverable_id IN ( {$in} )", self::table( self::VERDICTS_TABLE ), $revs, $alts ),
			$wpdb->prepare( "DELETE r FROM %i r INNER JOIN %i a ON a.id = r.alternative_id WHERE a.deliverable_id IN ( {$in} )", $revs, $alts ),
			$wpdb->prepare( "DELETE FROM %i WHERE deliverable_id IN ( {$in} )", $alts ),
			$wpdb->prepare( "DELETE FROM %i WHERE deliverable_id IN ( {$in} )", self::table( self::PUBLICATIONS_TABLE ) ),
			$wpdb->prepare( "DELETE FROM %i WHERE deliverable_id IN ( {$in} )", self::table( self::MEMBERS_TABLE ) ),
			$wpdb->prepare( "UPDATE %i SET source_deliverable_id = NULL WHERE source_deliverable_id IN ( {$in} )", self::table( self::DELIVERABLES_TABLE ) ),
			$wpdb->prepare( "DELETE FROM %i WHERE id IN ( {$in} )", self::table( self::DELIVERABLES_TABLE ) ),
			// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		);
		foreach ( $statements as $sql ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- Prepared above.
			if ( false === $wpdb->query( $sql ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * IDs of an owner's deliverables.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @return int[]
	 */
	public function deliverable_ids_for_owner( $owner_type, $owner_id ) {
		global $wpdb;

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					'SELECT id FROM %i WHERE owner_type = %s AND owner_id = %d',
					self::table( self::DELIVERABLES_TABLE ),
					(string) $owner_type,
					(int) $owner_id
				)
			)
		);
	}

	/**
	 * Replace a deliverable's member links.
	 *
	 * @param int            $deliverable_id Deliverable ID.
	 * @param array<int,int> $links          Disclosure version by member ID.
	 * @return bool
	 */
	public function replace_members( $deliverable_id, array $links ) {
		global $wpdb;

		if ( false === $wpdb->delete( self::table( self::MEMBERS_TABLE ), array( 'deliverable_id' => (int) $deliverable_id ), array( '%d' ) ) ) {
			return false;
		}
		foreach ( $links as $member_id => $version ) {
			$ok = $wpdb->insert(
				self::table( self::MEMBERS_TABLE ),
				array(
					'deliverable_id'     => (int) $deliverable_id,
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
	 * Member links of deliverables.
	 *
	 * @param int[] $deliverable_ids Deliverable IDs.
	 * @return array<int,array<int,int>> Disclosure version by member ID, by deliverable ID.
	 */
	public function members_for( array $deliverable_ids ) {
		global $wpdb;

		$out = array();
		$in  = self::in( $deliverable_ids );
		if ( '' === $in ) {
			return $out;
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
		$rows = $wpdb->get_results(
			$wpdb->prepare( "SELECT * FROM %i WHERE deliverable_id IN ( {$in} ) ORDER BY member_id ASC", self::table( self::MEMBERS_TABLE ) ),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		foreach ( (array) $rows as $row ) {
			$out[ (int) $row['deliverable_id'] ][ (int) $row['member_id'] ] = (int) $row['disclosure_version'];
		}
		return $out;
	}

	/*
	 * ------------------------------------------------------------------
	 * Alternatives and revisions
	 * ------------------------------------------------------------------
	 */

	/**
	 * Insert an alternative.
	 *
	 * @param int    $deliverable_id Deliverable ID.
	 * @param string $label          Optional name.
	 * @param int    $user_id        Creator.
	 * @param string $created_at     Optional UTC creation time.
	 * @return int New ID, 0 on failure.
	 */
	public function insert_alternative( $deliverable_id, $label, $user_id, $created_at = null ) {
		global $wpdb;

		$position = 1 + (int) $wpdb->get_var(
			$wpdb->prepare( 'SELECT MAX(position) FROM %i WHERE deliverable_id = %d', self::table( self::ALTERNATIVES_TABLE ), (int) $deliverable_id )
		);
		$ok       = $wpdb->insert(
			self::table( self::ALTERNATIVES_TABLE ),
			array(
				'deliverable_id' => (int) $deliverable_id,
				'label'          => (string) $label,
				'position'       => $position,
				'created_by'     => (int) $user_id,
				'created_at'     => $created_at ? (string) $created_at : current_time( 'mysql', true ),
			),
			array( '%d', '%s', '%d', '%d', '%s' )
		);

		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * Alternatives of deliverables, in order.
	 *
	 * @param int[] $deliverable_ids Deliverable IDs.
	 * @return array[]
	 */
	public function alternatives_for( array $deliverable_ids ) {
		global $wpdb;

		$in = self::in( $deliverable_ids );
		if ( '' === $in ) {
			return array();
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
		$rows = $wpdb->get_results(
			$wpdb->prepare( "SELECT * FROM %i WHERE deliverable_id IN ( {$in} ) ORDER BY position ASC, id ASC", self::table( self::ALTERNATIVES_TABLE ) ),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		return array_map(
			static function ( $row ) {
				return array(
					'id'             => (int) $row['id'],
					'deliverable_id' => (int) $row['deliverable_id'],
					'label'          => (string) $row['label'],
					'position'       => (int) $row['position'],
					'created_by'     => (int) $row['created_by'],
					'created_at'     => (string) $row['created_at'],
				);
			},
			(array) $rows
		);
	}

	/**
	 * Insert a revision with its media, numbered after the alternative's
	 * last one, or with the explicit `number` of an upload (#2691), which
	 * fails when it is taken. The caller holds the deliverable's row lock inside a
	 * transaction, which serializes the numbering.
	 *
	 * @param int     $alternative_id Alternative ID.
	 * @param array   $data           `text`, `text_format`, `origin`, optional `number`, `legacy_revision_id`, `created_by`, `created_at`.
	 * @param array[] $media          `{ role, attachment_id, source_attachment_id, removed }` in order.
	 * @return int New revision ID, 0 on failure.
	 */
	public function insert_revision( $alternative_id, array $data, array $media ) {
		global $wpdb;

		$revs   = self::table( self::REVISIONS_TABLE );
		$number = ! empty( $data['number'] )
			? (int) $data['number']
			: 1 + (int) $wpdb->get_var( $wpdb->prepare( 'SELECT MAX(revision_number) FROM %i WHERE alternative_id = %d', $revs, (int) $alternative_id ) );
		$ok     = $wpdb->insert(
			$revs,
			array(
				'alternative_id'     => (int) $alternative_id,
				'revision_number'    => $number,
				'text'               => (string) ( $data['text'] ?? '' ),
				'text_format'        => 'html' === ( $data['text_format'] ?? '' ) ? 'html' : 'plain',
				'origin'             => self::ORIGIN_LEGACY === ( $data['origin'] ?? '' ) ? self::ORIGIN_LEGACY : self::ORIGIN_NATIVE,
				'legacy_revision_id' => ! empty( $data['legacy_revision_id'] ) ? (int) $data['legacy_revision_id'] : null,
				'created_by'         => (int) ( $data['created_by'] ?? 0 ),
				'created_at'         => ! empty( $data['created_at'] ) ? (string) $data['created_at'] : current_time( 'mysql', true ),
			),
			array( '%d', '%d', '%s', '%s', '%s', '%d', '%d', '%s' )
		);
		if ( ! $ok ) {
			return 0;
		}
		$revision_id = (int) $wpdb->insert_id;

		$positions = array();
		foreach ( $media as $item ) {
			$role               = (string) $item['role'];
			$positions[ $role ] = ( $positions[ $role ] ?? 0 ) + 1;
			$ok                 = $wpdb->insert(
				self::table( self::MEDIA_TABLE ),
				array(
					'revision_id'          => $revision_id,
					'role'                 => $role,
					'position'             => $positions[ $role ],
					'attachment_id'        => ! empty( $item['attachment_id'] ) ? (int) $item['attachment_id'] : null,
					'source_attachment_id' => ! empty( $item['source_attachment_id'] ) ? (int) $item['source_attachment_id'] : null,
					'removed'              => ! empty( $item['removed'] ) ? 1 : 0,
				),
				array( '%d', '%s', '%d', '%d', '%d', '%d' )
			);
			if ( ! $ok ) {
				return 0;
			}
		}

		return $revision_id;
	}

	/**
	 * Update a revision's text in place. Used only for mirrored legacy
	 * revisions, whose text the legacy API edits without new files.
	 *
	 * @param int    $revision_id Revision ID.
	 * @param string $text        Text.
	 * @param string $text_format `plain` or `html`.
	 * @return bool
	 */
	public function update_revision_text( $revision_id, $text, $text_format ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::table( self::REVISIONS_TABLE ),
			array(
				'text'        => (string) $text,
				'text_format' => 'html' === $text_format ? 'html' : 'plain',
			),
			array( 'id' => (int) $revision_id ),
			array( '%s', '%s' ),
			array( '%d' )
		);
	}

	/**
	 * Mark media of a revision as removed by WordPress.
	 *
	 * @param int $revision_id Revision ID.
	 * @param int $media_id    Media row ID.
	 * @return bool
	 */
	public function mark_media_removed( $revision_id, $media_id ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::table( self::MEDIA_TABLE ),
			array( 'removed' => 1 ),
			array(
				'id'          => (int) $media_id,
				'revision_id' => (int) $revision_id,
			),
			array( '%d' ),
			array( '%d', '%d' )
		);
	}

	/**
	 * Revisions of alternatives, oldest first, each with its media.
	 *
	 * @param int[] $alternative_ids Alternative IDs.
	 * @return array[]
	 */
	public function revisions_for( array $alternative_ids ) {
		global $wpdb;

		$in = self::in( $alternative_ids );
		if ( '' === $in ) {
			return array();
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
		$rows = (array) $wpdb->get_results(
			$wpdb->prepare( "SELECT * FROM %i WHERE alternative_id IN ( {$in} ) ORDER BY alternative_id ASC, revision_number ASC", self::table( self::REVISIONS_TABLE ) ),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		$revisions = array_map( array( self::class, 'revision' ), $rows );
		$media     = $this->media_for( wp_list_pluck( $revisions, 'id' ) );
		foreach ( $revisions as &$revision ) {
			$revision['media'] = $media[ $revision['id'] ] ?? array();
		}
		unset( $revision );

		return $revisions;
	}

	/**
	 * One revision with its media and the deliverable it belongs to.
	 *
	 * @param int $revision_id Revision ID.
	 * @return array|null Revision with `deliverable_id`.
	 */
	public function find_revision( $revision_id ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT r.*, a.deliverable_id FROM %i r INNER JOIN %i a ON a.id = r.alternative_id WHERE r.id = %d',
				self::table( self::REVISIONS_TABLE ),
				self::table( self::ALTERNATIVES_TABLE ),
				(int) $revision_id
			),
			ARRAY_A
		);
		if ( ! $row ) {
			return null;
		}

		$revision                   = self::revision( $row );
		$revision['deliverable_id'] = (int) $row['deliverable_id'];
		$media                      = $this->media_for( array( $revision['id'] ) );
		$revision['media']          = $media[ $revision['id'] ] ?? array();
		return $revision;
	}

	/**
	 * Media rows of revisions, by revision ID, in role then position order.
	 *
	 * @param int[] $revision_ids Revision IDs.
	 * @return array<int,array[]>
	 */
	public function media_for( array $revision_ids ) {
		global $wpdb;

		$out = array();
		$in  = self::in( $revision_ids );
		if ( '' === $in ) {
			return $out;
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
		$rows = $wpdb->get_results(
			$wpdb->prepare( "SELECT * FROM %i WHERE revision_id IN ( {$in} ) ORDER BY revision_id ASC, FIELD( role, 'image', 'frame', 'video', 'still' ), position ASC", self::table( self::MEDIA_TABLE ) ),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		foreach ( (array) $rows as $row ) {
			$out[ (int) $row['revision_id'] ][] = array(
				'id'                   => (int) $row['id'],
				'role'                 => (string) $row['role'],
				'position'             => (int) $row['position'],
				'attachment_id'        => empty( $row['attachment_id'] ) ? null : (int) $row['attachment_id'],
				'source_attachment_id' => empty( $row['source_attachment_id'] ) ? null : (int) $row['source_attachment_id'],
				'removed'              => ! empty( $row['removed'] ),
			);
		}
		return $out;
	}

	/**
	 * Revision IDs holding an attachment as a file or a source.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return int[] Deliverable IDs.
	 */
	public function deliverables_using_attachment( $attachment_id ) {
		global $wpdb;

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					'SELECT DISTINCT a.deliverable_id FROM %i m INNER JOIN %i r ON r.id = m.revision_id INNER JOIN %i a ON a.id = r.alternative_id WHERE m.attachment_id = %d OR m.source_attachment_id = %d',
					self::table( self::MEDIA_TABLE ),
					self::table( self::REVISIONS_TABLE ),
					self::table( self::ALTERNATIVES_TABLE ),
					(int) $attachment_id,
					(int) $attachment_id
				)
			)
		);
	}

	/*
	 * ------------------------------------------------------------------
	 * Publications
	 * ------------------------------------------------------------------
	 */

	/**
	 * Active publications of deliverables, by deliverable ID.
	 *
	 * @param int[] $deliverable_ids Deliverable IDs.
	 * @return array<int,array>
	 */
	public function active_publications_for( array $deliverable_ids ) {
		global $wpdb;

		$out = array();
		$in  = self::in( $deliverable_ids );
		if ( '' === $in ) {
			return $out;
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
		$rows = $wpdb->get_results(
			$wpdb->prepare( "SELECT * FROM %i WHERE active_deliverable_id IN ( {$in} )", self::table( self::PUBLICATIONS_TABLE ) ),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		foreach ( (array) $rows as $row ) {
			$out[ (int) $row['deliverable_id'] ] = self::publication( $row );
		}
		return $out;
	}

	/**
	 * Every publication of a deliverable, newest first.
	 *
	 * @param int $deliverable_id Deliverable ID.
	 * @return array[]
	 */
	public function publication_history( $deliverable_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE deliverable_id = %d ORDER BY id DESC', self::table( self::PUBLICATIONS_TABLE ), (int) $deliverable_id ),
			ARRAY_A
		);
		return array_map( array( self::class, 'publication' ), (array) $rows );
	}

	/**
	 * One publication, active or superseded.
	 *
	 * @param int $id Publication ID.
	 * @return array|null
	 */
	public function find_publication( $id ) {
		global $wpdb;

		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', self::table( self::PUBLICATIONS_TABLE ), (int) $id ), ARRAY_A );
		return $row ? self::publication( $row ) : null;
	}

	/**
	 * Every deliverable with an active publication, newest first, for
	 * choosing one across owners.
	 *
	 * @return array[] `{ id, owner_type, owner_id, label, kind, content_id, revision_number }`.
	 */
	public function active_items() {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT d.id, d.owner_type, d.owner_id, d.label, d.kind, COALESCE( p.content_id, p.id ) AS content_id, r.revision_number
				FROM %i d
				INNER JOIN %i p ON p.active_deliverable_id = d.id
				INNER JOIN %i r ON r.id = p.revision_id
				ORDER BY d.id DESC',
				self::table( self::DELIVERABLES_TABLE ),
				self::table( self::PUBLICATIONS_TABLE ),
				self::table( self::REVISIONS_TABLE )
			),
			ARRAY_A
		);

		return array_map(
			static function ( $row ) {
				return array(
					'id'              => (int) $row['id'],
					'owner_type'      => (string) $row['owner_type'],
					'owner_id'        => (int) $row['owner_id'],
					'label'           => (string) $row['label'],
					'kind'            => (string) $row['kind'],
					'content_id'      => (int) $row['content_id'],
					'revision_number' => (int) $row['revision_number'],
				);
			},
			(array) $rows
		);
	}

	/**
	 * Make a publication the deliverable's active one, superseding the
	 * previous one. The caller holds the deliverable's row lock.
	 *
	 * The same revision and text as the previous one keep its content ID.
	 *
	 * @param int   $deliverable_id Deliverable ID.
	 * @param array $data           `revision_id`, `text`, `text_format`, `use_from`, `use_to`, `resolved_revision_id`, `approved_by`, `approved_at`, `legacy_import`.
	 * @return int New publication ID, 0 on failure.
	 */
	public function publish( $deliverable_id, array $data ) {
		global $wpdb;

		$table    = self::table( self::PUBLICATIONS_TABLE );
		$now      = current_time( 'mysql', true );
		$text     = (string) ( $data['text'] ?? '' );
		$format   = 'html' === ( $data['text_format'] ?? '' ) ? 'html' : 'plain';
		$previous = $this->active_publications_for( array( (int) $deliverable_id ) )[ (int) $deliverable_id ] ?? null;
		$same     = $previous
			&& $previous['revision_id'] === (int) $data['revision_id']
			&& $previous['text'] === $text
			&& $previous['text_format'] === $format;

		$ok = $wpdb->query(
			$wpdb->prepare( 'UPDATE %i SET active_deliverable_id = NULL, superseded_at = %s WHERE active_deliverable_id = %d', $table, $now, (int) $deliverable_id )
		);
		if ( false === $ok ) {
			return 0;
		}

		$ok = $wpdb->insert(
			$table,
			array(
				'deliverable_id'        => (int) $deliverable_id,
				'active_deliverable_id' => (int) $deliverable_id,
				'revision_id'           => (int) $data['revision_id'],
				'text'                  => $text,
				'text_format'           => $format,
				'use_from'              => ! empty( $data['use_from'] ) ? (string) $data['use_from'] : null,
				'use_to'                => ! empty( $data['use_to'] ) ? (string) $data['use_to'] : null,
				'resolved_revision_id'  => (int) ( $data['resolved_revision_id'] ?? $data['revision_id'] ),
				'approved_by'           => ! empty( $data['approved_by'] ) ? (int) $data['approved_by'] : null,
				'approved_at'           => ! empty( $data['approved_at'] ) ? (string) $data['approved_at'] : null,
				'legacy_import'         => ! empty( $data['legacy_import'] ) ? 1 : 0,
				'created_at'            => $now,
				'content_id'            => $same ? $previous['content_id'] : null,
			),
			array( '%d', '%d', '%d', '%s', '%s', '%s', '%s', '%d', '%d', '%s', '%d', '%s', '%d' )
		);

		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * Change the usage days of the active publication in place. Used only to
	 * mirror legacy edits of a public asset's days; other text is a new
	 * publication, so what was approved and published never changes.
	 *
	 * @param int         $publication_id Publication ID.
	 * @param string|null $use_from       First day.
	 * @param string|null $use_to         Last day.
	 * @return bool
	 */
	public function update_publication_days( $publication_id, $use_from, $use_to ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::table( self::PUBLICATIONS_TABLE ),
			array(
				'use_from' => $use_from ? (string) $use_from : null,
				'use_to'   => $use_to ? (string) $use_to : null,
			),
			array( 'id' => (int) $publication_id ),
			array( '%s', '%s' ),
			array( '%d' )
		);
	}

	/*
	 * ------------------------------------------------------------------
	 * Feedback
	 * ------------------------------------------------------------------
	 */

	/**
	 * Store a mirrored legacy comment once; a repeat keeps the stored row.
	 *
	 * @param array $data Columns, with `legacy_source` and `legacy_id`.
	 * @return bool
	 */
	public function upsert_legacy_comment( array $data ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'INSERT INTO %i ( revision_id, user_id, member_id, invitation_id, body, submission_key, legacy_source, legacy_id, created_at )
				VALUES ( %d, %d, NULLIF( %d, 0 ), NULLIF( %d, 0 ), %s, %s, %s, %d, %s )
				ON DUPLICATE KEY UPDATE revision_id = VALUES( revision_id )',
				self::table( self::COMMENTS_TABLE ),
				(int) $data['revision_id'],
				(int) $data['user_id'],
				(int) $data['member_id'],
				(int) $data['invitation_id'],
				(string) $data['body'],
				(string) $data['submission_key'],
				(string) $data['legacy_source'],
				(int) $data['legacy_id'],
				(string) $data['created_at']
			)
		);
	}

	/**
	 * Delete mirrored comments of revisions that are no longer in the
	 * legacy source.
	 *
	 * @param int[]  $revision_ids Revision IDs.
	 * @param string $source       Legacy source.
	 * @param int[]  $keep         Legacy comment IDs that still exist.
	 * @return bool
	 */
	public function prune_legacy_comments( array $revision_ids, $source, array $keep ) {
		global $wpdb;

		$in = self::in( $revision_ids );
		if ( '' === $in ) {
			return true;
		}
		$keep_in = self::in( $keep );
		$keep_in = '' === $keep_in ? '0' : $keep_in;
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Integers only.
		return false !== $wpdb->query(
			$wpdb->prepare( "DELETE FROM %i WHERE revision_id IN ( {$in} ) AND legacy_source = %s AND legacy_id NOT IN ( {$keep_in} )", self::table( self::COMMENTS_TABLE ), (string) $source )
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	}

	/**
	 * Replace the mirrored verdicts of revisions.
	 *
	 * @param int[]   $revision_ids Revisions whose mirrored verdicts are replaced.
	 * @param string  $source       Legacy source.
	 * @param array[] $verdicts     `{ revision_id, member_id, verdict, invitation_id, updated_at }`.
	 * @return bool
	 */
	public function replace_legacy_verdicts( array $revision_ids, $source, array $verdicts ) {
		global $wpdb;

		$in = self::in( $revision_ids );
		if ( '' === $in ) {
			return true;
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Integers only.
		$ok = $wpdb->query(
			$wpdb->prepare( "DELETE FROM %i WHERE revision_id IN ( {$in} ) AND legacy_source = %s", self::table( self::VERDICTS_TABLE ), (string) $source )
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		if ( false === $ok ) {
			return false;
		}
		foreach ( $verdicts as $verdict ) {
			// A verdict given on the workflow itself (#2733) is newer than
			// any legacy one of the same reviewer and revision, so it stays.
			$ok = $wpdb->query(
				$wpdb->prepare(
					'INSERT IGNORE INTO %i ( revision_id, member_id, verdict, invitation_id, legacy_source, updated_at ) VALUES ( %d, %d, %s, NULLIF( %d, 0 ), %s, %s )',
					self::table( self::VERDICTS_TABLE ),
					(int) $verdict['revision_id'],
					(int) $verdict['member_id'],
					(string) $verdict['verdict'],
					(int) ( $verdict['invitation_id'] ?? 0 ),
					(string) $source,
					(string) $verdict['updated_at']
				)
			);
			if ( false === $ok ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Store a reviewer's comment on a revision. A repeated submission key
	 * of the same member fails quietly: the caller looks it up instead.
	 *
	 * @param array $data `revision_id`, `user_id`, `member_id`, `invitation_id` (int|null), `body`, `submission_key`.
	 * @return int New comment ID, 0 on failure or a repeat.
	 */
	public function insert_comment( array $data ) {
		global $wpdb;

		$ok = $wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i ( revision_id, user_id, member_id, invitation_id, body, submission_key, created_at ) VALUES ( %d, %d, %d, NULLIF( %d, 0 ), %s, %s, %s )',
				self::table( self::COMMENTS_TABLE ),
				(int) $data['revision_id'],
				(int) $data['user_id'],
				(int) $data['member_id'],
				(int) ( $data['invitation_id'] ?? 0 ),
				(string) $data['body'],
				(string) $data['submission_key'],
				current_time( 'mysql', true )
			)
		);

		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * A member's comment stored under a submission key.
	 *
	 * @param int    $member_id      Member ID.
	 * @param string $submission_key Submission key.
	 * @return array|null `{ id, revision_id, body, submission_key, created_at }`.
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

		return $row ? array(
			'id'             => (int) $row['id'],
			'revision_id'    => (int) $row['revision_id'],
			'body'           => (string) $row['body'],
			'submission_key' => (string) $row['submission_key'],
			'created_at'     => (string) $row['created_at'],
		) : null;
	}

	/**
	 * Set or clear a reviewer's verdict on a revision.
	 *
	 * @param int         $revision_id   Revision ID.
	 * @param int         $member_id     Member ID.
	 * @param string|null $verdict       `approve`, `reject`, or null to clear.
	 * @param int|null    $invitation_id Personal link used, null when signed in.
	 * @return bool
	 */
	public function set_verdict( $revision_id, $member_id, $verdict, $invitation_id ) {
		global $wpdb;

		$table = self::table( self::VERDICTS_TABLE );
		if ( null === $verdict ) {
			return false !== $wpdb->delete(
				$table,
				array(
					'revision_id' => (int) $revision_id,
					'member_id'   => (int) $member_id,
				),
				array( '%d', '%d' )
			);
		}

		return false !== $wpdb->query(
			$wpdb->prepare(
				'REPLACE INTO %i ( revision_id, member_id, verdict, invitation_id, legacy_source, updated_at ) VALUES ( %d, %d, %s, NULLIF( %d, 0 ), NULL, %s )',
				$table,
				(int) $revision_id,
				(int) $member_id,
				(string) $verdict,
				(int) $invitation_id,
				current_time( 'mysql', true )
			)
		);
	}

	/**
	 * IDs of every revision of an owner's deliverables, ascending.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @return int[]
	 */
	public function revision_ids_for_owner( $owner_type, $owner_id ) {
		global $wpdb;

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					'SELECT r.id FROM %i r INNER JOIN %i a ON a.id = r.alternative_id INNER JOIN %i d ON d.id = a.deliverable_id WHERE d.owner_type = %s AND d.owner_id = %d ORDER BY r.id ASC',
					self::table( self::REVISIONS_TABLE ),
					self::table( self::ALTERNATIVES_TABLE ),
					self::table( self::DELIVERABLES_TABLE ),
					(string) $owner_type,
					(int) $owner_id
				)
			)
		);
	}

	/**
	 * Revisions by ID with their media, in the given order; unknown IDs are
	 * left out.
	 *
	 * @param int[] $revision_ids Revision IDs.
	 * @return array<int,array> Revisions with `deliverable_id`, keyed by ID.
	 */
	public function revisions_by_id( array $revision_ids ) {
		global $wpdb;

		$in = self::in( $revision_ids );
		if ( '' === $in ) {
			return array();
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
		$rows = (array) $wpdb->get_results(
			$wpdb->prepare(
				"SELECT r.*, a.deliverable_id FROM %i r INNER JOIN %i a ON a.id = r.alternative_id WHERE r.id IN ( {$in} )",
				self::table( self::REVISIONS_TABLE ),
				self::table( self::ALTERNATIVES_TABLE )
			),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		$media = $this->media_for( array_map( 'intval', wp_list_pluck( $rows, 'id' ) ) );
		$found = array();
		foreach ( $rows as $row ) {
			$revision                   = self::revision( $row );
			$revision['deliverable_id'] = (int) $row['deliverable_id'];
			$revision['media']          = $media[ $revision['id'] ] ?? array();
			$found[ $revision['id'] ]   = $revision;
		}

		$out = array();
		foreach ( $revision_ids as $id ) {
			if ( isset( $found[ (int) $id ] ) ) {
				$out[ (int) $id ] = $found[ (int) $id ];
			}
		}
		return $out;
	}

	/**
	 * Deliverables by ID.
	 *
	 * @param int[] $ids Deliverable IDs.
	 * @return array<int,array> Keyed by ID.
	 */
	public function deliverables_by_id( array $ids ) {
		global $wpdb;

		$in = self::in( $ids );
		if ( '' === $in ) {
			return array();
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
		$rows = (array) $wpdb->get_results(
			$wpdb->prepare( "SELECT * FROM %i WHERE id IN ( {$in} )", self::table( self::DELIVERABLES_TABLE ) ),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		$out = array();
		foreach ( $rows as $row ) {
			$out[ (int) $row['id'] ] = self::deliverable( $row );
		}
		return $out;
	}

	/**
	 * One page of the owners of a type that have at least one active
	 * publication, highest ID first.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $limit      Page size.
	 * @param int    $offset     Offset.
	 * @return array{ids: int[], total: int}
	 */
	public function published_owner_ids( $owner_type, $limit, $offset ) {
		global $wpdb;

		$deliverables = self::table( self::DELIVERABLES_TABLE );
		$publications = self::table( self::PUBLICATIONS_TABLE );
		$total        = (int) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT( DISTINCT d.owner_id ) FROM %i d INNER JOIN %i p ON p.active_deliverable_id = d.id WHERE d.owner_type = %s',
				$deliverables,
				$publications,
				(string) $owner_type
			)
		);
		$ids          = array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					'SELECT DISTINCT d.owner_id FROM %i d INNER JOIN %i p ON p.active_deliverable_id = d.id WHERE d.owner_type = %s ORDER BY d.owner_id DESC LIMIT %d OFFSET %d',
					$deliverables,
					$publications,
					(string) $owner_type,
					(int) $limit,
					(int) $offset
				)
			)
		);

		return array(
			'ids'   => $ids,
			'total' => $total,
		);
	}

	/**
	 * An owner's deliverables that have an active publication, in list
	 * order.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @return array[]
	 */
	public function published_deliverables_for_owner( $owner_type, $owner_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT d.* FROM %i d INNER JOIN %i p ON p.active_deliverable_id = d.id WHERE d.owner_type = %s AND d.owner_id = %d ORDER BY d.position ASC, d.id ASC',
				self::table( self::DELIVERABLES_TABLE ),
				self::table( self::PUBLICATIONS_TABLE ),
				(string) $owner_type,
				(int) $owner_id
			),
			ARRAY_A
		);

		return array_map( array( self::class, 'deliverable' ), (array) $rows );
	}

	/**
	 * Comments and verdicts of revisions.
	 *
	 * @param int[] $revision_ids Revision IDs.
	 * @return array{comments: array[], verdicts: array[]}
	 */
	public function feedback_for( array $revision_ids ) {
		global $wpdb;

		$in = self::in( $revision_ids );
		if ( '' === $in ) {
			return array(
				'comments' => array(),
				'verdicts' => array(),
			);
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
		$comments = (array) $wpdb->get_results(
			$wpdb->prepare( "SELECT * FROM %i WHERE revision_id IN ( {$in} ) ORDER BY created_at ASC, id ASC", self::table( self::COMMENTS_TABLE ) ),
			ARRAY_A
		);
		$verdicts = (array) $wpdb->get_results(
			$wpdb->prepare( "SELECT * FROM %i WHERE revision_id IN ( {$in} ) ORDER BY updated_at ASC, member_id ASC", self::table( self::VERDICTS_TABLE ) ),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		return array(
			'comments' => array_map(
				static function ( $row ) {
					return array(
						'id'             => (int) $row['id'],
						'revision_id'    => (int) $row['revision_id'],
						'user_id'        => (int) $row['user_id'],
						'member_id'      => empty( $row['member_id'] ) ? null : (int) $row['member_id'],
						'invitation_id'  => empty( $row['invitation_id'] ) ? null : (int) $row['invitation_id'],
						'body'           => (string) $row['body'],
						'submission_key' => (string) $row['submission_key'],
						'created_at'     => (string) $row['created_at'],
					);
				},
				$comments
			),
			'verdicts' => array_map(
				static function ( $row ) {
					return array(
						'revision_id'   => (int) $row['revision_id'],
						'member_id'     => (int) $row['member_id'],
						'verdict'       => (string) $row['verdict'],
						'invitation_id' => empty( $row['invitation_id'] ) ? null : (int) $row['invitation_id'],
						'updated_at'    => (string) $row['updated_at'],
					);
				},
				$verdicts
			),
		);
	}

	/*
	 * ------------------------------------------------------------------
	 * Phases
	 * ------------------------------------------------------------------
	 */

	/**
	 * Per-phase deliverable counts of every owner of a type that has at
	 * least one deliverable. A deliverable counts once in Production when it
	 * has no active publication, or a revision saved after its publication
	 * resolved the revisions then under consideration; and once in Ready to
	 * publish when it has an active publication. It is also unpublished
	 * while no publication record (#2746) exists for the approved revision
	 * and text.
	 *
	 * @param string   $owner_type Owner type.
	 * @param int|null $owner_id   Only this owner, or null for all.
	 * @return array<int,array{production: int, ready: int, unpublished: int}> Counts by owner ID.
	 */
	public function phase_counts( $owner_type, $owner_id = null ) {
		global $wpdb;

		$any  = null === $owner_id ? 1 : 0;
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT d.owner_id,
					SUM( CASE WHEN p.id IS NULL OR COALESCE( ( SELECT MAX( r.id ) FROM %i r INNER JOIN %i a ON a.id = r.alternative_id WHERE a.deliverable_id = d.id ), 0 ) > p.resolved_revision_id THEN 1 ELSE 0 END ) AS production,
					SUM( CASE WHEN p.id IS NULL THEN 0 ELSE 1 END ) AS ready,
					SUM( CASE WHEN p.id IS NULL OR EXISTS ( SELECT 1 FROM %i x WHERE x.approval_id = COALESCE( p.content_id, p.id ) ) THEN 0 ELSE 1 END ) AS unpublished
				FROM %i d
				LEFT JOIN %i p ON p.active_deliverable_id = d.id
				WHERE d.owner_type = %s AND ( %d = 1 OR d.owner_id = %d )
				GROUP BY d.owner_id',
				self::table( self::REVISIONS_TABLE ),
				self::table( self::ALTERNATIVES_TABLE ),
				MarketingPublicationRepository::records_table(),
				self::table( self::DELIVERABLES_TABLE ),
				self::table( self::PUBLICATIONS_TABLE ),
				(string) $owner_type,
				$any,
				(int) $owner_id
			),
			ARRAY_A
		);

		$out = array();
		foreach ( (array) $rows as $row ) {
			$out[ (int) $row['owner_id'] ] = array(
				'production'  => (int) $row['production'],
				'ready'       => (int) $row['ready'],
				'unpublished' => (int) $row['unpublished'],
			);
		}
		return $out;
	}

	/**
	 * Highest revision ID of a deliverable, 0 when it has none.
	 *
	 * @param int $deliverable_id Deliverable ID.
	 * @return int
	 */
	public function max_revision_id( $deliverable_id ) {
		global $wpdb;

		return (int) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT MAX( r.id ) FROM %i r INNER JOIN %i a ON a.id = r.alternative_id WHERE a.deliverable_id = %d',
				self::table( self::REVISIONS_TABLE ),
				self::table( self::ALTERNATIVES_TABLE ),
				(int) $deliverable_id
			)
		);
	}

	/*
	 * ------------------------------------------------------------------
	 * Helpers
	 * ------------------------------------------------------------------
	 */

	/**
	 * A comma-separated list of positive integers, '' when empty.
	 *
	 * @param array $ids IDs.
	 * @return string
	 */
	private static function in( array $ids ) {
		$ids = array_values( array_unique( array_filter( array_map( 'intval', $ids ) ) ) );
		return implode( ',', $ids );
	}

	/**
	 * Normalize a deliverable row.
	 *
	 * @param array $row Row.
	 * @return array
	 */
	private static function deliverable( array $row ) {
		return array(
			'id'                    => (int) $row['id'],
			'owner_type'            => (string) $row['owner_type'],
			'owner_id'              => (int) $row['owner_id'],
			'kind'                  => (string) $row['kind'],
			'label'                 => (string) $row['label'],
			'format'                => (string) $row['format'],
			'schedule_item_id'      => empty( $row['schedule_item_id'] ) ? null : (int) $row['schedule_item_id'],
			'source_deliverable_id' => empty( $row['source_deliverable_id'] ) ? null : (int) $row['source_deliverable_id'],
			'position'              => (int) $row['position'],
			'legacy_source'         => empty( $row['legacy_source'] ) ? null : (string) $row['legacy_source'],
			'legacy_id'             => empty( $row['legacy_id'] ) ? null : (int) $row['legacy_id'],
			'created_by'            => (int) $row['created_by'],
			'created_at'            => (string) $row['created_at'],
			'updated_at'            => (string) $row['updated_at'],
		);
	}

	/**
	 * Normalize a revision row.
	 *
	 * @param array $row Row.
	 * @return array
	 */
	private static function revision( array $row ) {
		return array(
			'id'                 => (int) $row['id'],
			'alternative_id'     => (int) $row['alternative_id'],
			'revision_number'    => (int) $row['revision_number'],
			'text'               => (string) $row['text'],
			'text_format'        => 'html' === $row['text_format'] ? 'html' : 'plain',
			'origin'             => (string) $row['origin'],
			'legacy_revision_id' => empty( $row['legacy_revision_id'] ) ? null : (int) $row['legacy_revision_id'],
			'created_by'         => (int) $row['created_by'],
			'created_at'         => (string) $row['created_at'],
		);
	}

	/**
	 * Normalize a publication row.
	 *
	 * @param array $row Row.
	 * @return array
	 */
	private static function publication( array $row ) {
		return array(
			'id'                   => (int) $row['id'],
			'deliverable_id'       => (int) $row['deliverable_id'],
			'active'               => ! empty( $row['active_deliverable_id'] ),
			'revision_id'          => (int) $row['revision_id'],
			'text'                 => (string) $row['text'],
			'text_format'          => 'html' === $row['text_format'] ? 'html' : 'plain',
			'use_from'             => empty( $row['use_from'] ) ? null : (string) $row['use_from'],
			'use_to'               => empty( $row['use_to'] ) ? null : (string) $row['use_to'],
			'resolved_revision_id' => (int) $row['resolved_revision_id'],
			'approved_by'          => empty( $row['approved_by'] ) ? null : (int) $row['approved_by'],
			'approved_at'          => empty( $row['approved_at'] ) ? null : (string) $row['approved_at'],
			'legacy_import'        => ! empty( $row['legacy_import'] ),
			'created_at'           => (string) $row['created_at'],
			'superseded_at'        => empty( $row['superseded_at'] ) ? null : (string) $row['superseded_at'],
			'content_id'           => empty( $row['content_id'] ) ? (int) $row['id'] : (int) $row['content_id'],
		);
	}
}
