<?php
/**
 * Database schema for Fair Finance
 *
 * @package FairFinance
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- schema creation legitimately uses dbDelta directly.
 */

namespace FairFinance\Database;

defined( 'WPINC' ) || die;

/**
 * Schema class for managing database tables
 */
class Schema {
	/**
	 * Current schema version. Bump it whenever a table definition changes so
	 * existing installations run dbDelta() again.
	 *
	 * Version 3 adds the nullable payment_source and payer_name columns to
	 * financial entries; existing rows keep NULL ("Unspecified").
	 *
	 * Version 4 adds the bank accounts table and the nullable
	 * bank_account_id column on financial entries; existing imports keep
	 * NULL ("account unknown").
	 *
	 * Version 5 adds the nullable created_by column on financial entries:
	 * the WordPress user who created a transfer. Existing rows keep NULL
	 * (creator unknown) and their recorded created_at.
	 *
	 * Version 6 adds the is_active flag on budgets, on for every existing
	 * budget, and the nullable archive_budget_id column on financial entries:
	 * the budget whose archiving created a transfer.
	 *
	 * Version 7 adds the settled sales table: event cash income settled by a
	 * budget transfer. Existing cash income and transfers aren't converted.
	 *
	 * Version 8 records why an entry names no participant (#2943).
	 */
	const VERSION = '8';

	/**
	 * Get the table name for budgets
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_budgets_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_budgets';
	}

	/**
	 * Get the table name for financial entries
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_financial_entries_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_financial_entries';
	}

	/**
	 * Get the table name for bank accounts
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_bank_accounts_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_finance_bank_accounts';
	}

	/**
	 * Get the table name for settled sales
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_settled_sales_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_finance_settled_sales';
	}

	/**
	 * Create database tables
	 *
	 * @return void
	 */
	public static function create_tables() {
		self::create_budgets_table();
		self::create_bank_accounts_table();
		self::create_financial_entries_table();
		self::create_settled_sales_table();
		self::create_reconciliation_tables();
		update_option( 'fair_finance_schema_version', self::VERSION );
	}

	/**
	 * Create budgets table
	 *
	 * @return void
	 */
	public static function create_budgets_table() {
		global $wpdb;

		$table_name      = self::get_budgets_table_name();
		$charset_collate = $wpdb->get_charset_collate();

		$sql = "CREATE TABLE $table_name (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			name varchar(255) NOT NULL,
			description text DEFAULT NULL,
			is_active tinyint(1) NOT NULL DEFAULT 1,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY  (id)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );
	}

	/**
	 * Create bank accounts table
	 *
	 * A bank account is only an identity that imports reference: a stable ID
	 * and a display name. No credentials or provider details are stored.
	 *
	 * @return void
	 */
	public static function create_bank_accounts_table() {
		global $wpdb;

		$table_name      = self::get_bank_accounts_table_name();
		$charset_collate = $wpdb->get_charset_collate();

		$sql = "CREATE TABLE $table_name (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			name varchar(255) NOT NULL,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY  (id)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );
	}

	/**
	 * Create financial entries table
	 *
	 * @return void
	 */
	public static function create_financial_entries_table() {
		global $wpdb;

		$table_name      = self::get_financial_entries_table_name();
		$charset_collate = $wpdb->get_charset_collate();

		$sql = "CREATE TABLE $table_name (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			amount decimal(10,2) NOT NULL,
			entry_type varchar(20) NOT NULL,
			entry_date date NOT NULL,
			description text DEFAULT NULL,
			budget_id bigint(20) UNSIGNED DEFAULT NULL,
			transaction_id bigint(20) UNSIGNED DEFAULT NULL,
			external_reference varchar(255) DEFAULT NULL,
			import_source varchar(255) DEFAULT NULL,
			parent_entry_id bigint(20) UNSIGNED DEFAULT NULL,
			event_url varchar(500) DEFAULT NULL,
			event_date_id bigint(20) UNSIGNED DEFAULT NULL,
			participant_id bigint(20) UNSIGNED DEFAULT NULL,
			participant_link_state varchar(20) NOT NULL DEFAULT 'unknown',
			tag varchar(100) DEFAULT NULL,
			payment_source varchar(20) DEFAULT NULL,
			payer_name varchar(255) DEFAULT NULL,
			imported_at datetime DEFAULT NULL,
			bank_account_id bigint(20) UNSIGNED DEFAULT NULL,
			created_by bigint(20) UNSIGNED DEFAULT NULL,
			archive_budget_id bigint(20) UNSIGNED DEFAULT NULL,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY  (id),
			UNIQUE KEY external_reference (external_reference),
			KEY entry_type (entry_type),
			KEY entry_date (entry_date),
			KEY budget_id (budget_id),
			KEY transaction_id (transaction_id),
			KEY parent_entry_id (parent_entry_id),
			KEY event_date_id (event_date_id),
			KEY participant_id (participant_id),
			KEY tag (tag),
			KEY payment_source (payment_source),
			KEY bank_account_id (bank_account_id)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );
	}

	/**
	 * Create settled sales table
	 *
	 * The unique transfer keeps one transfer from settling two sales.
	 * Services\SettledSales is the only writer.
	 *
	 * @return void
	 */
	public static function create_settled_sales_table() {
		global $wpdb;

		$table_name      = self::get_settled_sales_table_name();
		$charset_collate = $wpdb->get_charset_collate();

		$sql = "CREATE TABLE $table_name (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			event_date_id bigint(20) UNSIGNED NOT NULL,
			amount decimal(10,2) NOT NULL,
			entry_date date NOT NULL,
			description text DEFAULT NULL,
			transfer_id bigint(20) UNSIGNED NOT NULL,
			transfer_origin varchar(20) NOT NULL,
			created_by bigint(20) UNSIGNED DEFAULT NULL,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY  (id),
			UNIQUE KEY transfer_id (transfer_id),
			KEY event_date_id (event_date_id)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );
	}

	/**
	 * Reconciliation table name.
	 *
	 * @param string $kind decisions, history, evidence or context.
	 * @return string
	 */
	public static function reconciliation_table( $kind ) {
		global $wpdb;
		return $wpdb->prefix . 'fair_finance_reconciliation_' . $kind;
	}

	/**
	 * Install Finance-owned decisions separately from provider records.
	 *
	 * @return void
	 */
	public static function create_reconciliation_tables() {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$collate   = $wpdb->get_charset_collate();
		$decisions = self::reconciliation_table( 'decisions' );
		$history   = self::reconciliation_table( 'history' );
		$evidence  = self::reconciliation_table( 'evidence' );
		$context   = self::reconciliation_table( 'context' );
		dbDelta(
			"CREATE TABLE $decisions (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			settlement_id bigint(20) UNSIGNED NOT NULL,
			entry_id bigint(20) UNSIGNED NOT NULL,
			state varchar(20) NOT NULL,
			material_hash char(64) NOT NULL,
			history_id bigint(20) UNSIGNED DEFAULT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY settlement_id (settlement_id),
			UNIQUE KEY entry_id (entry_id)
		) $collate;"
		);
		dbDelta(
			"CREATE TABLE $history (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			decision_id bigint(20) UNSIGNED NOT NULL,
			settlement_id bigint(20) UNSIGNED NOT NULL,
			request_hash char(64) NOT NULL,
			state varchar(20) NOT NULL,
			actor_id bigint(20) UNSIGNED NOT NULL,
			confirmed_at datetime NOT NULL,
			reviewed longtext NOT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY request_hash (request_hash),
			KEY decision_id (decision_id),
			KEY settlement_id (settlement_id)
		) $collate;"
		);
		dbDelta(
			"CREATE TABLE $evidence (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			history_id bigint(20) UNSIGNED NOT NULL,
			revision_id bigint(20) UNSIGNED NOT NULL,
			movement_key varchar(191) NOT NULL,
			transaction_id bigint(20) UNSIGNED DEFAULT NULL,
			evidence longtext NOT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY movement (history_id,revision_id,movement_key),
			KEY transaction_id (transaction_id)
		) $collate;"
		);
		dbDelta(
			"CREATE TABLE $context (
			entry_id bigint(20) UNSIGNED NOT NULL,
			account_id bigint(20) UNSIGNED NOT NULL,
			currency char(3) NOT NULL,
			actor_id bigint(20) UNSIGNED NOT NULL,
			confirmed_at datetime NOT NULL,
			PRIMARY KEY  (entry_id)
		) $collate;"
		);
	}
}
