<?php
/**
 * Marketing task storage.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Models;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Reads and writes the marketing tasks (#2605): dated, sitewide tasks such
 * as sharing the weekly summary in WhatsApp groups, each assigned to one
 * team member profile.
 *
 * One site-scoped table. A task keeps its `member_id` when that profile is
 * deleted or loses its account link; the organizer then sees it as needing
 * reassignment.
 *
 * A task may point at one approved version of a Ready to publish item
 * (#2746): `deliverable_id`, its approval's content ID in `approval_id`,
 * and an optional intended `channel`. Such a task is done while a
 * publication record made from it matches both; that is read from
 * {@see MarketingPublicationRepository}, never stored. A task without an
 * item is completed by hand (`completed_at`). Nothing here is gated on a bundle: turning the
 * `marketing-tasks` or `team-members` bundle off keeps every row.
 */
class MarketingTaskRepository {

	/**
	 * Task table suffix.
	 */
	public const TASKS_TABLE = 'fair_events_marketing_tasks';

	/**
	 * Schema version.
	 */
	public const DB_VERSION = '2';

	/**
	 * Option holding the installed schema version.
	 */
	public const DB_VERSION_OPTION = 'fair_events_experimental_marketing_tasks_db_version';

	/**
	 * Longest task title.
	 */
	public const TITLE_MAX_LENGTH = 191;

	/**
	 * Longest instructions.
	 */
	public const INSTRUCTIONS_MAX_LENGTH = 10000;

	/**
	 * Task table name.
	 *
	 * @return string
	 */
	public static function tasks_table() {
		global $wpdb;
		return $wpdb->prefix . self::TASKS_TABLE;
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
		$tasks   = self::tasks_table();
		$charset = $wpdb->get_charset_collate();

		dbDelta(
			"CREATE TABLE {$tasks} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				title varchar(191) NOT NULL,
				instructions text NOT NULL,
				due_date date NOT NULL,
				member_id bigint(20) unsigned NOT NULL,
				created_by bigint(20) unsigned NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				updated_at datetime NOT NULL,
				deliverable_id bigint(20) unsigned DEFAULT NULL,
				approval_id bigint(20) unsigned DEFAULT NULL,
				item_label varchar(191) NOT NULL DEFAULT '',
				channel varchar(32) NOT NULL DEFAULT '',
				completed_at datetime DEFAULT NULL,
				PRIMARY KEY  (id),
				KEY member_due (member_id,due_date,id),
				KEY due_date (due_date,id)
			) {$charset};"
		);

		update_option( self::DB_VERSION_OPTION, self::DB_VERSION );
	}

	/**
	 * Every task by due date, with its assignee's name and account link;
	 * the assignee fields are null when the profile no longer exists.
	 *
	 * @return array[] Tasks.
	 */
	public function all() {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT t.*, m.id AS profile_id, m.name AS member_name, m.surname AS member_surname, m.user_id AS member_user_id,
					EXISTS ( SELECT 1 FROM %i AS r WHERE r.task_id = t.id AND r.approval_id = t.approval_id AND ( t.channel = \'\' OR r.channel = t.channel ) ) AS published
				FROM %i AS t
				LEFT JOIN %i AS m ON m.id = t.member_id
				ORDER BY t.due_date ASC, t.id ASC',
				MarketingPublicationRepository::records_table(),
				self::tasks_table(),
				TeamMemberRepository::members_table()
			),
			ARRAY_A
		);

		return array_map( array( self::class, 'normalize' ), (array) $rows );
	}

	/**
	 * One task, with its assignee as in {@see self::all()}.
	 *
	 * @param int $id Task ID.
	 * @return array|null
	 */
	public function find( $id ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT t.*, m.id AS profile_id, m.name AS member_name, m.surname AS member_surname, m.user_id AS member_user_id,
					EXISTS ( SELECT 1 FROM %i AS r WHERE r.task_id = t.id AND r.approval_id = t.approval_id AND ( t.channel = \'\' OR r.channel = t.channel ) ) AS published
				FROM %i AS t
				LEFT JOIN %i AS m ON m.id = t.member_id
				WHERE t.id = %d',
				MarketingPublicationRepository::records_table(),
				self::tasks_table(),
				TeamMemberRepository::members_table(),
				(int) $id
			),
			ARRAY_A
		);

		return $row ? self::normalize( $row ) : null;
	}

	/**
	 * Tasks assigned to one profile, by due date.
	 *
	 * @param int $member_id Profile ID.
	 * @return array[] Tasks.
	 */
	public function for_member( $member_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT t.*, m.id AS profile_id, m.name AS member_name, m.surname AS member_surname, m.user_id AS member_user_id,
					EXISTS ( SELECT 1 FROM %i AS r WHERE r.task_id = t.id AND r.approval_id = t.approval_id AND ( t.channel = \'\' OR r.channel = t.channel ) ) AS published
				FROM %i AS t
				LEFT JOIN %i AS m ON m.id = t.member_id
				WHERE t.member_id = %d
				ORDER BY t.due_date ASC, t.id ASC',
				MarketingPublicationRepository::records_table(),
				self::tasks_table(),
				TeamMemberRepository::members_table(),
				(int) $member_id
			),
			ARRAY_A
		);

		return array_map( array( self::class, 'normalize' ), (array) $rows );
	}

	/**
	 * Lock a task's row inside a transaction.
	 *
	 * @param int $id Task ID.
	 * @return bool Whether it exists.
	 */
	public function lock( $id ) {
		global $wpdb;

		return (bool) $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i WHERE id = %d FOR UPDATE', self::tasks_table(), (int) $id ) );
	}

	/**
	 * Titles of tasks.
	 *
	 * @param int[] $ids Task IDs.
	 * @return array<int,string> Titles by ID; unknown IDs are left out.
	 */
	public function titles( array $ids ) {
		global $wpdb;

		$in = implode( ',', array_unique( array_filter( array_map( 'intval', $ids ) ) ) );
		if ( '' === $in ) {
			return array();
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $in holds integers only.
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT id, title FROM %i WHERE id IN ( {$in} )", self::tasks_table() ), ARRAY_A );
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return array_map( 'strval', array_column( (array) $rows, 'title', 'id' ) );
	}

	/**
	 * Mark a task without an item as done, or as not done.
	 *
	 * @param int  $id        Task ID.
	 * @param bool $completed Whether it is done.
	 * @return array|null The task, or null when it failed.
	 */
	public function set_completed( $id, $completed ) {
		global $wpdb;

		$now     = current_time( 'mysql', true );
		$updated = $wpdb->update(
			self::tasks_table(),
			array(
				'completed_at' => $completed ? $now : null,
				'updated_at'   => $now,
			),
			array( 'id' => (int) $id ),
			array( '%s', '%s' ),
			array( '%d' )
		);

		return false === $updated ? null : $this->find( $id );
	}

	/**
	 * Create a task.
	 *
	 * @param array $data       Validated `title`, `instructions`, `due_date`, `member_id`, `deliverable_id`, `approval_id`, `item_label` and `channel`.
	 * @param int   $created_by Organizer creating it.
	 * @return array|null The created task, or null on failure.
	 */
	public function create( array $data, $created_by ) {
		global $wpdb;

		$now      = current_time( 'mysql', true );
		$inserted = $wpdb->insert(
			self::tasks_table(),
			array(
				'title'          => (string) $data['title'],
				'instructions'   => (string) $data['instructions'],
				'due_date'       => (string) $data['due_date'],
				'member_id'      => (int) $data['member_id'],
				'created_by'     => (int) $created_by,
				'created_at'     => $now,
				'updated_at'     => $now,
				'deliverable_id' => $data['deliverable_id'] ? (int) $data['deliverable_id'] : null,
				'approval_id'    => $data['approval_id'] ? (int) $data['approval_id'] : null,
				'item_label'     => (string) $data['item_label'],
				'channel'        => (string) $data['channel'],
			),
			array( '%s', '%s', '%s', '%d', '%d', '%s', '%s', '%d', '%d', '%s', '%s' )
		);

		return $inserted ? $this->find( (int) $wpdb->insert_id ) : null;
	}

	/**
	 * Replace a task's fields, its assignee included, in one write.
	 *
	 * @param int   $id   Task ID.
	 * @param array $data Validated fields, as in {@see self::create()}.
	 * @return array|null The updated task, or null when it failed.
	 */
	public function update( $id, array $data ) {
		global $wpdb;

		$updated = $wpdb->update(
			self::tasks_table(),
			array(
				'title'          => (string) $data['title'],
				'instructions'   => (string) $data['instructions'],
				'due_date'       => (string) $data['due_date'],
				'member_id'      => (int) $data['member_id'],
				'updated_at'     => current_time( 'mysql', true ),
				'deliverable_id' => $data['deliverable_id'] ? (int) $data['deliverable_id'] : null,
				'approval_id'    => $data['approval_id'] ? (int) $data['approval_id'] : null,
				'item_label'     => (string) $data['item_label'],
				'channel'        => (string) $data['channel'],
			),
			array( 'id' => (int) $id ),
			array( '%s', '%s', '%s', '%d', '%s', '%d', '%d', '%s', '%s' ),
			array( '%d' )
		);

		return false === $updated ? null : $this->find( $id );
	}

	/**
	 * Normalize a task row joined with its assignee.
	 *
	 * @param array $row Database row.
	 * @return array `{ id, title, instructions, due_date, member_id, member, deliverable_id, approval_id, item_label,
	 *               channel, completed }`; `member` is `{ id, name, surname, user_id }` or null.
	 */
	private static function normalize( array $row ) {
		$deliverable_id = empty( $row['deliverable_id'] ) ? null : (int) $row['deliverable_id'];
		return array(
			'id'             => (int) $row['id'],
			'title'          => (string) $row['title'],
			'instructions'   => (string) $row['instructions'],
			'due_date'       => (string) $row['due_date'],
			'member_id'      => (int) $row['member_id'],
			'member'         => empty( $row['profile_id'] ) ? null : array(
				'id'      => (int) $row['profile_id'],
				'name'    => (string) $row['member_name'],
				'surname' => (string) $row['member_surname'],
				'user_id' => empty( $row['member_user_id'] ) ? null : (int) $row['member_user_id'],
			),
			'deliverable_id' => $deliverable_id,
			'approval_id'    => empty( $row['approval_id'] ) ? null : (int) $row['approval_id'],
			'item_label'     => (string) $row['item_label'],
			'channel'        => (string) $row['channel'],
			'completed'      => $deliverable_id ? ! empty( $row['published'] ) : ! empty( $row['completed_at'] ),
		);
	}
}
