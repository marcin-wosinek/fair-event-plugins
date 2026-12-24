<?php
/**
 * Tables of team member notifications.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\MemberNotifications;

defined( 'WPINC' ) || die;

/**
 * Installs the three tables behind team member notifications (#2608):
 *
 * - preferences: one row per member who has a preferences link or saved
 *   preferences, kept apart from the directory's contact details;
 * - dated reminders: one row per date-only reminder, each a single
 *   occurrence. `active_source_id` is the feed while the reminder is
 *   pending and NULL afterwards, so its unique key allows one pending
 *   reminder per feed and any number of past ones;
 * - sends: one row per reminder and channel. Its unique key is what a
 *   worker claims before it contacts a provider.
 */
class Storage {
	public const DB_VERSION        = '1';
	public const DB_VERSION_OPTION = 'fair_events_experimental_member_notifications_db_version';

	/**
	 * Preferences table.
	 *
	 * @return string
	 */
	public static function preferences_table() {
		global $wpdb;
		return $wpdb->prefix . 'fair_events_member_notifications';
	}

	/**
	 * Dated reminders table.
	 *
	 * @return string
	 */
	public static function reminders_table() {
		global $wpdb;
		return $wpdb->prefix . 'fair_events_dated_reminders';
	}

	/**
	 * Per-channel sends table.
	 *
	 * @return string
	 */
	public static function sends_table() {
		global $wpdb;
		return $wpdb->prefix . 'fair_events_dated_reminder_sends';
	}

	/**
	 * Whether the tables were installed on this site.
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
	 * Install or upgrade the tables.
	 *
	 * @return void
	 */
	public static function install() {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$charset     = $wpdb->get_charset_collate();
		$preferences = self::preferences_table();
		$reminders   = self::reminders_table();
		$sends       = self::sends_table();

		dbDelta(
			"CREATE TABLE {$preferences} (
				member_id bigint(20) unsigned NOT NULL,
				email_enabled tinyint(1) NOT NULL DEFAULT 0,
				whatsapp_enabled tinyint(1) NOT NULL DEFAULT 0,
				telegram_enabled tinyint(1) NOT NULL DEFAULT 0,
				send_hour tinyint(3) unsigned NOT NULL DEFAULT 9,
				link_generation varchar(32) NOT NULL DEFAULT '',
				link_issued_at datetime DEFAULT NULL,
				link_expires_at datetime DEFAULT NULL,
				whatsapp_consent varchar(64) NOT NULL DEFAULT '',
				whatsapp_consent_at datetime DEFAULT NULL,
				telegram_chat_id varchar(32) NOT NULL DEFAULT '',
				telegram_bot_id varchar(20) NOT NULL DEFAULT '',
				telegram_name varchar(191) NOT NULL DEFAULT '',
				telegram_username varchar(64) NOT NULL DEFAULT '',
				telegram_connected_at datetime DEFAULT NULL,
				candidate_key varchar(64) NOT NULL DEFAULT '',
				candidate_chat_id varchar(32) NOT NULL DEFAULT '',
				candidate_bot_id varchar(20) NOT NULL DEFAULT '',
				candidate_name varchar(191) NOT NULL DEFAULT '',
				candidate_username varchar(64) NOT NULL DEFAULT '',
				challenge_digest varchar(64) NOT NULL DEFAULT '',
				challenge_generation varchar(32) NOT NULL DEFAULT '',
				challenge_bot_id varchar(20) NOT NULL DEFAULT '',
				challenge_expires_at datetime DEFAULT NULL,
				created_at datetime NOT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (member_id),
				KEY challenge (challenge_digest),
				KEY consent (whatsapp_consent)
			) {$charset};"
		);
		dbDelta(
			"CREATE TABLE {$reminders} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				source_id bigint(20) unsigned NOT NULL,
				active_source_id bigint(20) unsigned DEFAULT NULL,
				member_id bigint(20) unsigned NOT NULL,
				member_name varchar(191) NOT NULL DEFAULT '',
				send_date date NOT NULL,
				template_name varchar(191) NOT NULL DEFAULT '',
				template_language varchar(16) NOT NULL DEFAULT '',
				template_url varchar(500) NOT NULL DEFAULT '',
				converted_week varchar(10) NOT NULL DEFAULT '',
				state varchar(16) NOT NULL,
				reason varchar(40) NOT NULL DEFAULT '',
				created_at datetime NOT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY active_source (active_source_id),
				KEY due (state,send_date),
				KEY source (source_id,id),
				KEY member (member_id)
			) {$charset};"
		);
		dbDelta(
			"CREATE TABLE {$sends} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				reminder_id bigint(20) unsigned NOT NULL,
				channel varchar(16) NOT NULL,
				state varchar(16) NOT NULL,
				reason varchar(40) NOT NULL DEFAULT '',
				attempts smallint(5) unsigned NOT NULL DEFAULT 0,
				recipient varchar(191) NOT NULL DEFAULT '',
				delivery_id bigint(20) unsigned DEFAULT NULL,
				attempted_at datetime DEFAULT NULL,
				created_at datetime NOT NULL,
				updated_at datetime NOT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY occurrence (reminder_id,channel),
				KEY interrupted (state,attempted_at)
			) {$charset};"
		);
		update_option( self::DB_VERSION_OPTION, self::DB_VERSION );
	}
}
