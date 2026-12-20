<?php
/**
 * Database schema for Fair Payments Connector
 *
 * @package FairPaymentsConnector
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- schema migrations and uninstall drops legitimately bypass dbDelta and caching.
 */

namespace FairPaymentsConnector\Database;

defined( 'WPINC' ) || die;

/**
 * Schema class for managing database tables
 */
class Schema {

	/**
	 * Version of the Connector-owned tables, kept in fair_payment_db_version.
	 */
	const DB_VERSION = '32.0';

	/**
	 * Get the table name for payment transactions
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_payments_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_transactions';
	}

	/**
	 * Get the table name for line items
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_line_items_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_line_items';
	}

	/**
	 * Get the table name for entry-transaction junction table
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_entry_transactions_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_entry_transactions';
	}

	/**
	 * Get the table name for the payment log
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_log_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_log';
	}

	/**
	 * Get the table name for financial entries (owned by fair-finance plugin)
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_financial_entries_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_financial_entries';
	}

	/**
	 * Get the table name for budgets (owned by fair-finance plugin)
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_budgets_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_budgets';
	}

	/**
	 * Get the table name for API tokens
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_api_tokens_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_api_tokens';
	}

	/**
	 * Get the table name for the settings/connection audit log
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_audit_log_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_audit_log';
	}

	/**
	 * Get the table name for the external update operation log
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_external_update_runs_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_external_update_runs';
	}

	/**
	 * Get the table name for settlement accounts
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_settlement_accounts_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_settlement_accounts';
	}

	/**
	 * Get the table name for saved settlements
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_settlements_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_settlements';
	}

	/**
	 * Get the table name for settlement import revisions
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_settlement_revisions_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_settlement_revisions';
	}

	/**
	 * Get the table name for settlement movements
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_settlement_items_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_settlement_items';
	}

	/**
	 * Get the table name for settlement import runs
	 *
	 * @return string Full table name with prefix.
	 */
	public static function get_settlement_import_runs_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_settlement_import_runs';
	}

	/**
	 * Create and upgrade every table this plugin uses
	 *
	 * The shared payment tables (transactions, line items, payment log) and
	 * their steps live in the shared package, where Fair Events uses the same
	 * definition when it runs alone (#2750). Their progress is kept in the
	 * shared marker, so steps that Fair Events already applied are skipped.
	 * The Connector's own tables and steps keep fair_payment_db_version,
	 * which advances only once the shared tables are current too, so a
	 * failed shared upgrade is retried on the next request.
	 *
	 * @return void
	 */
	public static function create_tables() {
		$shared_current = self::upgrade_shared_tables();

		// Create entry-transaction junction table.
		self::create_entry_transactions_table();

		// Create API tokens table.
		self::create_api_tokens_table();

		// Create audit log table.
		self::create_audit_log_table();

		// Create external update operation log table.
		self::create_external_update_runs_table();

		// Create saved settlement tables.
		self::create_settlement_tables();

		// Run the Connector's own migrations if needed. Shared steps (v2-v5,
		// v12, v13, v15, v16, v18, v20, v22, v30, v31) ran in
		// upgrade_shared_tables() above.
		self::migrate_to_v6();
		self::migrate_to_v7();
		self::migrate_to_v8();
		self::migrate_to_v9();
		self::migrate_to_v10();
		self::migrate_to_v11();
		self::migrate_to_v14();
		self::migrate_to_v17();
		self::migrate_to_v19();
		self::migrate_to_v21();
		self::migrate_to_v23();
		self::migrate_to_v24();
		self::migrate_to_v25();
		self::migrate_to_v26();
		self::migrate_to_v27();
		self::migrate_to_v28();
		self::migrate_to_v29();
		self::migrate_to_v32();

		// Store database version for future migrations, once nothing is left
		// to retry. Fair Events never writes it.
		if ( $shared_current ) {
			update_option( 'fair_payment_db_version', self::DB_VERSION );
		}
	}

	/**
	 * Bring the shared payment tables to the current version
	 *
	 * @return bool Whether they are current afterwards.
	 */
	public static function upgrade_shared_tables() {
		if ( ! class_exists( '\\FairEventsShared\\Payments\\PaymentSchema' ) ) {
			return false;
		}
		return \FairEventsShared\Payments\PaymentSchema::upgrade();
	}

	/**
	 * Whether every table this plugin uses is at its current version
	 *
	 * @return bool
	 */
	public static function is_current() {
		if ( version_compare( get_option( 'fair_payment_db_version', '1.0' ), self::DB_VERSION, '<' ) ) {
			return false;
		}
		return class_exists( '\\FairEventsShared\\Payments\\PaymentSchema' )
			&& \FairEventsShared\Payments\PaymentSchema::is_current();
	}

	/**
	 * Run a shared step when this plugin's marker is still below it
	 *
	 * Backs the legacy migrate_to_vN() entry points of shared steps.
	 *
	 * @param string $version Step version.
	 * @return void
	 */
	private static function run_shared_step( $version ) {
		if ( ! class_exists( '\\FairEventsShared\\Payments\\PaymentSchema' ) ) {
			return;
		}
		if ( version_compare( get_option( 'fair_payment_db_version', '1.0' ), $version, '<' ) ) {
			\FairEventsShared\Payments\PaymentSchema::run_step( $version );
		}
	}

	/**
	 * Create line items table (shared definition)
	 *
	 * @return void
	 */
	public static function create_line_items_table() {
		if ( class_exists( '\\FairEventsShared\\Payments\\PaymentTables' ) ) {
			\FairEventsShared\Payments\PaymentTables::create( self::get_line_items_table_name() );
		}
	}

	/**
	 * Create entry-transaction junction table for 1:many matching
	 *
	 * @return void
	 */
	public static function create_entry_transactions_table() {
		global $wpdb;

		$table_name      = self::get_entry_transactions_table_name();
		$charset_collate = $wpdb->get_charset_collate();

		$sql = "CREATE TABLE $table_name (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			entry_id bigint(20) UNSIGNED NOT NULL,
			transaction_id bigint(20) UNSIGNED NOT NULL,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY  (id),
			UNIQUE KEY entry_transaction (entry_id, transaction_id),
			KEY entry_id (entry_id),
			KEY transaction_id (transaction_id)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );
	}

	/**
	 * Create payment log table (shared definition)
	 *
	 * @return void
	 */
	public static function create_log_table() {
		if ( class_exists( '\\FairEventsShared\\Payments\\PaymentTables' ) ) {
			\FairEventsShared\Payments\PaymentTables::create( self::get_log_table_name() );
		}
	}

	/**
	 * Create API tokens table
	 *
	 * Stores scoped API tokens issued to consumer sites for the data sharing API.
	 * Only the SHA-256 hash of each token is stored; the plaintext is shown once
	 * on creation and never persisted.
	 *
	 * @return void
	 */
	public static function create_api_tokens_table() {
		global $wpdb;

		$table_name      = self::get_api_tokens_table_name();
		$charset_collate = $wpdb->get_charset_collate();

		$sql = "CREATE TABLE $table_name (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			label varchar(191) NOT NULL,
			token_hash varchar(64) NOT NULL,
			scopes text DEFAULT NULL,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			last_used_at datetime DEFAULT NULL,
			revoked_at datetime DEFAULT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY token_hash (token_hash),
			KEY revoked_at (revoked_at)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );
	}

	/**
	 * Create the settings/connection audit log table
	 *
	 * Records administrator-facing setting changes and Mollie connection
	 * actions (connect/reconnect/disconnect, token refresh, connection loss).
	 * Old/new values are only retained for an explicit allowlist of safe
	 * setting keys — see AuditLogger::SAFE_SETTING_KEYS; every other value is
	 * stored as NULL with is_protected=1 so credentials can never be
	 * recovered from this table. actor_display_name/actor_login are a
	 * point-in-time snapshot (not a live join to wp_users) so an entry stays
	 * readable after the acting user is deleted.
	 *
	 * @return void
	 */
	public static function create_audit_log_table() {
		global $wpdb;

		$table_name      = self::get_audit_log_table_name();
		$charset_collate = $wpdb->get_charset_collate();

		$sql = "CREATE TABLE $table_name (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			action varchar(50) NOT NULL,
			setting_key varchar(100) DEFAULT NULL,
			old_value text DEFAULT NULL,
			new_value text DEFAULT NULL,
			is_protected tinyint(1) NOT NULL DEFAULT 0,
			actor_user_id bigint(20) UNSIGNED DEFAULT NULL,
			actor_display_name varchar(250) DEFAULT NULL,
			actor_login varchar(60) DEFAULT NULL,
			reason text NOT NULL,
			context longtext DEFAULT NULL,
			PRIMARY KEY  (id),
			KEY created_at (created_at),
			KEY action (action),
			KEY actor_user_id (actor_user_id)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );
	}

	/**
	 * Create the external update operation log table
	 *
	 * One row per administrator-started External Updates run (#1695). Holds
	 * only an allowlisted summary: source, action, initiator, outcome, counts
	 * and a failure category. Tokens, Mollie credentials, payment data and
	 * remote response bodies are never stored here. updated_at doubles as a
	 * heartbeat so a run whose request died can be marked interrupted.
	 * settlement_run_id links the one row that mirrors a settlement import
	 * run (#1694); the unique key keeps a retried or continued import from
	 * being logged twice.
	 *
	 * @return void
	 */
	public static function create_external_update_runs_table() {
		global $wpdb;

		$table_name      = self::get_external_update_runs_table_name();
		$charset_collate = $wpdb->get_charset_collate();

		$sql = "CREATE TABLE $table_name (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			source_type varchar(32) NOT NULL,
			source_id varchar(64) NOT NULL DEFAULT '',
			source_label varchar(191) NOT NULL DEFAULT '',
			action varchar(50) NOT NULL,
			user_id bigint(20) UNSIGNED DEFAULT NULL,
			status varchar(20) NOT NULL DEFAULT 'running',
			expected_total int(11) UNSIGNED DEFAULT NULL,
			created_count int(11) UNSIGNED NOT NULL DEFAULT 0,
			updated_count int(11) UNSIGNED NOT NULL DEFAULT 0,
			skipped_count int(11) UNSIGNED NOT NULL DEFAULT 0,
			failed_count int(11) UNSIGNED NOT NULL DEFAULT 0,
			error_code varchar(50) DEFAULT NULL,
			settlement_run_id bigint(20) UNSIGNED DEFAULT NULL,
			started_at datetime NOT NULL,
			updated_at datetime NOT NULL,
			finished_at datetime DEFAULT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY settlement_run_id (settlement_run_id),
			KEY status (status),
			KEY started_at (started_at)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );
	}

	/**
	 * Create the saved settlement tables (#1694)
	 *
	 * Provider facts only: nothing here records a reconciliation decision.
	 *
	 * - accounts: the Mollie account a settlement belongs to. `verified` is 1
	 *   once Mollie itself reported the organization; an account named during
	 *   a CSV upload stays unverified until an administrator confirms it.
	 * - settlements: one row per payout, with a stable local ID. Amounts are
	 *   exact decimal strings; NULL means unknown, never zero.
	 * - revisions: one immutable import of a settlement from one source. A
	 *   settlement points at its published revision per source; earlier ones
	 *   are kept so a later reconciliation can compare against them.
	 *   `report_version` is the format of the Mollie report details its items
	 *   carry; NULL means it was saved before those details were kept.
	 * - items: the movements of one revision. `report` holds the allowlisted
	 *   details of a Mollie report line as JSON, NULL for every other row.
	 * - import runs: resumable API import progress with server-held cursors.
	 *
	 * @return void
	 */
	public static function create_settlement_tables() {
		global $wpdb;

		$charset_collate = $wpdb->get_charset_collate();
		$accounts        = self::get_settlement_accounts_table_name();
		$settlements     = self::get_settlements_table_name();
		$revisions       = self::get_settlement_revisions_table_name();
		$items           = self::get_settlement_items_table_name();
		$runs            = self::get_settlement_import_runs_table_name();

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		dbDelta(
			"CREATE TABLE $accounts (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			label varchar(191) NOT NULL DEFAULT '',
			organization_id varchar(64) DEFAULT NULL,
			balance_id varchar(64) DEFAULT NULL,
			verified tinyint(1) NOT NULL DEFAULT 0,
			created_at datetime NOT NULL,
			updated_at datetime NOT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY organization_id (organization_id)
		) $charset_collate;"
		);

		dbDelta(
			"CREATE TABLE $settlements (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			account_id bigint(20) UNSIGNED NOT NULL,
			provider_id varchar(64) DEFAULT NULL,
			reference varchar(64) DEFAULT NULL,
			currency varchar(3) DEFAULT NULL,
			amount varchar(32) DEFAULT NULL,
			status varchar(20) DEFAULT NULL,
			provider_created_at datetime DEFAULT NULL,
			settled_at datetime DEFAULT NULL,
			invoice_id varchar(64) DEFAULT NULL,
			balance_id varchar(64) DEFAULT NULL,
			api_revision_id bigint(20) UNSIGNED DEFAULT NULL,
			csv_revision_id bigint(20) UNSIGNED DEFAULT NULL,
			completeness varchar(20) NOT NULL DEFAULT 'incomplete',
			discrepancies longtext DEFAULT NULL,
			discrepancy_count int(11) UNSIGNED NOT NULL DEFAULT 0,
			last_refreshed_at datetime DEFAULT NULL,
			last_csv_import_at datetime DEFAULT NULL,
			last_failure_code varchar(50) DEFAULT NULL,
			last_failure_at datetime DEFAULT NULL,
			material_change_at datetime DEFAULT NULL,
			created_at datetime NOT NULL,
			updated_at datetime NOT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY account_provider (account_id, provider_id),
			KEY account_reference (account_id, reference),
			KEY settled_at (settled_at)
		) $charset_collate;"
		);

		dbDelta(
			"CREATE TABLE $revisions (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			settlement_id bigint(20) UNSIGNED NOT NULL,
			source varchar(10) NOT NULL,
			status varchar(20) NOT NULL DEFAULT 'staged',
			run_id bigint(20) UNSIGNED DEFAULT NULL,
			content_hash varchar(64) DEFAULT NULL,
			facts longtext DEFAULT NULL,
			coverage longtext DEFAULT NULL,
			totals longtext DEFAULT NULL,
			report_version smallint(5) UNSIGNED DEFAULT NULL,
			item_count int(11) UNSIGNED NOT NULL DEFAULT 0,
			created_at datetime NOT NULL,
			published_at datetime DEFAULT NULL,
			PRIMARY KEY  (id),
			KEY settlement_source (settlement_id, source, status),
			KEY run_id (run_id)
		) $charset_collate;"
		);

		dbDelta(
			"CREATE TABLE $items (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			revision_id bigint(20) UNSIGNED NOT NULL,
			identity_key varchar(120) NOT NULL,
			item_type varchar(20) NOT NULL,
			is_aggregate tinyint(1) NOT NULL DEFAULT 0,
			external_id varchar(64) DEFAULT NULL,
			payment_reference varchar(64) DEFAULT NULL,
			occurrence int(11) UNSIGNED NOT NULL DEFAULT 1,
			amount varchar(32) DEFAULT NULL,
			currency varchar(3) DEFAULT NULL,
			settlement_amount varchar(32) DEFAULT NULL,
			settlement_currency varchar(3) DEFAULT NULL,
			description varchar(255) NOT NULL DEFAULT '',
			provider_status varchar(32) DEFAULT NULL,
			occurred_at datetime DEFAULT NULL,
			needs_review tinyint(1) NOT NULL DEFAULT 0,
			raw_type varchar(64) DEFAULT NULL,
			report longtext DEFAULT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY revision_identity (revision_id, identity_key),
			KEY payment_reference (payment_reference)
		) $charset_collate;"
		);

		dbDelta(
			"CREATE TABLE $runs (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			kind varchar(20) NOT NULL,
			account_id bigint(20) UNSIGNED NOT NULL,
			organization_id varchar(64) NOT NULL,
			settlement_id bigint(20) UNSIGNED DEFAULT NULL,
			user_id bigint(20) UNSIGNED DEFAULT NULL,
			status varchar(20) NOT NULL DEFAULT 'running',
			state longtext DEFAULT NULL,
			settlements_done int(11) UNSIGNED NOT NULL DEFAULT 0,
			requests_done int(11) UNSIGNED NOT NULL DEFAULT 0,
			error_code varchar(50) DEFAULT NULL,
			started_at datetime NOT NULL,
			updated_at datetime NOT NULL,
			finished_at datetime DEFAULT NULL,
			PRIMARY KEY  (id),
			KEY status (status)
		) $charset_collate;"
		);
	}

	/**
	 * Migrate database from v1.0 to v2.0
	 *
	 * @return void
	 */
	public static function migrate_to_v2() {
		self::run_shared_step( '2.0' );
	}

	/**
	 * Migrate database from v2.0 to v3.0
	 *
	 * Adds testmode column to store which mode (test/live) was used when creating the payment.
	 *
	 * @return void
	 */
	public static function migrate_to_v3() {
		self::run_shared_step( '3.0' );
	}

	/**
	 * Migrate database from v3.0 to v4.0
	 *
	 * Adds application_fee column to track the integration fee for each transaction.
	 *
	 * @return void
	 */
	public static function migrate_to_v4() {
		self::run_shared_step( '4.0' );
	}

	/**
	 * Migrate database from v4.0 to v5.0
	 *
	 * Renames platform_fee_amount column to application_fee for consistency with Mollie API.
	 *
	 * @return void
	 */
	public static function migrate_to_v5() {
		self::run_shared_step( '5.0' );
	}

	/**
	 * Create budgets table inline (used when fair-finance plugin is not yet loaded)
	 *
	 * @return void
	 */
	private static function create_budgets_table_inline() {
		global $wpdb;

		$table_name      = self::get_budgets_table_name();
		$charset_collate = $wpdb->get_charset_collate();

		$sql = "CREATE TABLE $table_name (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			name varchar(255) NOT NULL,
			description text DEFAULT NULL,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY  (id)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );
	}

	/**
	 * Create financial entries table inline (used when fair-finance plugin is not yet loaded)
	 *
	 * @return void
	 */
	private static function create_financial_entries_table_inline() {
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
			imported_at datetime DEFAULT NULL,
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
			KEY participant_id (participant_id)
		) $charset_collate;";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $sql );
	}

	/**
	 * Migrate database from v5.0 to v6.0
	 *
	 * Adds budgets and financial_entries tables for cost & income tracking.
	 *
	 * @return void
	 */
	public static function migrate_to_v6() {
		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '6.0', '<' ) ) {
			// Delegate to FairFinance if it's already loaded; otherwise create tables inline
			// so this migration works regardless of plugin activation order.
			if ( class_exists( '\FairFinance\Database\Schema' ) ) {
				\FairFinance\Database\Schema::create_budgets_table();
				\FairFinance\Database\Schema::create_financial_entries_table();
			} else {
				self::create_budgets_table_inline();
				self::create_financial_entries_table_inline();
			}
		}
	}

	/**
	 * Migrate database from v6.0 to v7.0
	 *
	 * Adds external_reference column to financial_entries for import deduplication.
	 *
	 * @return void
	 */
	public static function migrate_to_v7() {
		global $wpdb;

		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '7.0', '<' ) ) {
			$table_name = self::get_financial_entries_table_name();

			// Check if external_reference column already exists.
			$column_exists = $wpdb->get_results(
				$wpdb->prepare(
					'SHOW COLUMNS FROM %i LIKE %s',
					$table_name,
					'external_reference'
				)
			);

			// Add external_reference column if it doesn't exist.
			if ( empty( $column_exists ) ) {
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD COLUMN external_reference varchar(255) DEFAULT NULL AFTER transaction_id',
						$table_name
					)
				);

				// Add unique index on external_reference.
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD UNIQUE KEY external_reference (external_reference)',
						$table_name
					)
				);
			}
		}
	}

	/**
	 * Migrate database from v7.0 to v8.0
	 *
	 * Adds import_source and imported_at columns to financial_entries to track import origin.
	 *
	 * @return void
	 */
	public static function migrate_to_v8() {
		global $wpdb;

		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '8.0', '<' ) ) {
			$table_name = self::get_financial_entries_table_name();

			// Check if import_source column already exists.
			$column_exists = $wpdb->get_results(
				$wpdb->prepare(
					'SHOW COLUMNS FROM %i LIKE %s',
					$table_name,
					'import_source'
				)
			);

			// Add import_source column if it doesn't exist.
			if ( empty( $column_exists ) ) {
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD COLUMN import_source varchar(255) DEFAULT NULL AFTER external_reference',
						$table_name
					)
				);
			}

			// Check if imported_at column already exists.
			$imported_at_exists = $wpdb->get_results(
				$wpdb->prepare(
					'SHOW COLUMNS FROM %i LIKE %s',
					$table_name,
					'imported_at'
				)
			);

			// Add imported_at column if it doesn't exist.
			if ( empty( $imported_at_exists ) ) {
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD COLUMN imported_at datetime DEFAULT NULL AFTER import_source',
						$table_name
					)
				);
			}
		}
	}

	/**
	 * Migrate database from v8.0 to v9.0
	 *
	 * Adds parent_entry_id column to financial_entries for split entry support.
	 *
	 * @return void
	 */
	public static function migrate_to_v9() {
		global $wpdb;

		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '9.0', '<' ) ) {
			$table_name = self::get_financial_entries_table_name();

			// Check if parent_entry_id column already exists.
			$column_exists = $wpdb->get_results(
				$wpdb->prepare(
					'SHOW COLUMNS FROM %i LIKE %s',
					$table_name,
					'parent_entry_id'
				)
			);

			// Add parent_entry_id column if it doesn't exist.
			if ( empty( $column_exists ) ) {
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD COLUMN parent_entry_id bigint(20) UNSIGNED DEFAULT NULL AFTER import_source',
						$table_name
					)
				);

				// Add index on parent_entry_id.
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD KEY parent_entry_id (parent_entry_id)',
						$table_name
					)
				);
			}
		}
	}

	/**
	 * Migrate database from v9.0 to v10.0
	 *
	 * Adds event_url column to financial_entries for linking entries to events.
	 *
	 * @return void
	 */
	public static function migrate_to_v10() {
		global $wpdb;

		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '10.0', '<' ) ) {
			$table_name = self::get_financial_entries_table_name();

			// Check if event_url column already exists.
			$column_exists = $wpdb->get_results(
				$wpdb->prepare(
					'SHOW COLUMNS FROM %i LIKE %s',
					$table_name,
					'event_url'
				)
			);

			// Add event_url column if it doesn't exist.
			if ( empty( $column_exists ) ) {
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD COLUMN event_url varchar(500) DEFAULT NULL AFTER parent_entry_id',
						$table_name
					)
				);

				// Add index on event_url.
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD KEY event_url (event_url)',
						$table_name
					)
				);
			}
		}
	}

	/**
	 * Migrate database from v10.0 to v11.0
	 *
	 * Adds event_date_id column to financial_entries for linking entries to event dates by ID.
	 *
	 * @return void
	 */
	public static function migrate_to_v11() {
		global $wpdb;

		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '11.0', '<' ) ) {
			$table_name = self::get_financial_entries_table_name();

			// Check if event_date_id column already exists.
			$column_exists = $wpdb->get_results(
				$wpdb->prepare(
					'SHOW COLUMNS FROM %i LIKE %s',
					$table_name,
					'event_date_id'
				)
			);

			// Add event_date_id column if it doesn't exist.
			if ( empty( $column_exists ) ) {
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD COLUMN event_date_id bigint(20) UNSIGNED DEFAULT NULL AFTER event_url',
						$table_name
					)
				);

				// Add index on event_date_id.
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD KEY event_date_id (event_date_id)',
						$table_name
					)
				);
			}
		}
	}

	/**
	 * Migrate database from v11.0 to v12.0
	 *
	 * Adds mollie_fee column to transactions to track Mollie processing fees.
	 *
	 * @return void
	 */
	public static function migrate_to_v12() {
		self::run_shared_step( '12.0' );
	}

	/**
	 * Migrate database from v12.0 to v13.0
	 *
	 * Adds event_date_id column to transactions for linking to event dates.
	 *
	 * @return void
	 */
	public static function migrate_to_v13() {
		self::run_shared_step( '13.0' );
	}

	/**
	 * Migrate database from v13.0 to v14.0
	 *
	 * Creates entry-transaction junction table and migrates existing 1:1 matches.
	 *
	 * @return void
	 */
	public static function migrate_to_v14() {
		global $wpdb;

		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '14.0', '<' ) ) {
			// Ensure junction table exists.
			self::create_entry_transactions_table();

			$junction_table = self::get_entry_transactions_table_name();
			$entries_table  = self::get_financial_entries_table_name();

			// Migrate existing 1:1 matches into the junction table.
			$wpdb->query(
				$wpdb->prepare(
					'INSERT IGNORE INTO %i (entry_id, transaction_id) SELECT id, transaction_id FROM %i WHERE transaction_id IS NOT NULL',
					$junction_table,
					$entries_table
				)
			);
		}
	}

	/**
	 * Migrate database from v14.0 to v15.0
	 *
	 * Adds participant_id column to transactions to link transactions to fair-audience participants.
	 * The user_id column is kept as a fallback alternative.
	 *
	 * @return void
	 */
	public static function migrate_to_v15() {
		self::run_shared_step( '15.0' );
	}

	/**
	 * Migrate database from v15.0 to v16.0
	 *
	 * Backfills event_date_id column on transactions from metadata.event_date_id
	 * for rows created before event_date_id was persisted as a top-level column.
	 *
	 * @return void
	 */
	public static function migrate_to_v16() {
		self::run_shared_step( '16.0' );
	}

	/**
	 * Migrate database from v16.0 to v17.0
	 *
	 * Adds participant_id column to financial_entries for linking transfers to participants.
	 *
	 * @return void
	 */
	public static function migrate_to_v17() {
		global $wpdb;

		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '17.0', '<' ) ) {
			$table_name = self::get_financial_entries_table_name();

			$column_exists = $wpdb->get_results(
				$wpdb->prepare(
					'SHOW COLUMNS FROM %i LIKE %s',
					$table_name,
					'participant_id'
				)
			);

			if ( empty( $column_exists ) ) {
				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD COLUMN participant_id bigint(20) UNSIGNED DEFAULT NULL AFTER event_date_id',
						$table_name
					)
				);

				$wpdb->query(
					$wpdb->prepare(
						'ALTER TABLE %i ADD KEY participant_id (participant_id)',
						$table_name
					)
				);
			}
		}
	}

	/**
	 * Migrate database from v17.0 to v18.0
	 *
	 * Adds the payment log table for structured per-transaction event logging.
	 *
	 * @return void
	 */
	public static function migrate_to_v18() {
		self::run_shared_step( '18.0' );
	}

	/**
	 * Migrate database from v18.0 to v19.0
	 *
	 * Adds the API tokens table for the data sharing API.
	 *
	 * @return void
	 */
	public static function migrate_to_v19() {
		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '19.0', '<' ) ) {
			self::create_api_tokens_table();
		}
	}

	/**
	 * Migrate database from v19.0 to v20.0
	 *
	 * Adds access_token column to transactions and backfills tokens for existing rows.
	 * The token gates anonymous reads of the /payments/{id}/status endpoint so
	 * transaction IDs cannot be enumerated. See issue #749.
	 *
	 * @return void
	 */
	public static function migrate_to_v20() {
		self::run_shared_step( '20.0' );
	}

	/**
	 * Migrate database from v21.0 to v22.0
	 *
	 * Adds a composite index on (status, testmode, created_at) to the payments table
	 * so the monthly integration-fee aggregation query is fully covered
	 * by an index rather than falling back to the single-column status key.
	 *
	 * @return void
	 */
	public static function migrate_to_v22() {
		self::run_shared_step( '22.0' );
	}

	/**
	 * Migrate database from v22.0 to v23.0
	 *
	 * Retires Mollie API key authentication (#1317). Deletes any stored test/live
	 * API key so no dead credential lingers in the database, and — if the site
	 * isn't already OAuth-connected — sets a one-off flag so ApiKeyRemovedNotice
	 * shows the "your key was removed" notice on the admin's next page load.
	 *
	 * @return void
	 */
	public static function migrate_to_v23() {
		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '23.0', '<' ) ) {
			$had_test_key = ! empty( get_option( 'fair_payment_test_api_key', '' ) );
			$had_live_key = ! empty( get_option( 'fair_payment_live_api_key', '' ) );

			delete_option( 'fair_payment_test_api_key' );
			delete_option( 'fair_payment_live_api_key' );

			if ( ( $had_test_key || $had_live_key ) && ! get_option( 'fair_payment_mollie_connected', false ) ) {
				update_option( 'fair_payment_api_key_removed_notice', true );
			}
		}
	}

	/**
	 * Migrate database from v20.0 to v21.0
	 *
	 * Bookkeeping migration for the introduction of the fair_payment_currency
	 * site setting. No schema change is needed — the currency column already
	 * exists on the transactions table and existing rows correctly store 'EUR',
	 * the only value that was ever written. This migration simply records the
	 * version bump so future migrations can gate on it.
	 *
	 * @return void
	 */
	public static function migrate_to_v21() {
		// No schema changes required — the currency column exists since the initial
		// schema and existing rows correctly store 'EUR'. The fair_payment_currency
		// site option now drives the default for all new transactions.
	}

	/**
	 * Migrate database from v23.0 to v24.0
	 *
	 * Adds the settings/connection audit log table (#1575).
	 *
	 * @return void
	 */
	public static function migrate_to_v24() {
		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '24.0', '<' ) ) {
			self::create_audit_log_table();
		}
	}

	/**
	 * Migrate database from v24.0 to v25.0
	 *
	 * Takes over the payment notification queue from Fair Payments Connector
	 * Experimental (#1657), keeping any rows it already queued.
	 *
	 * @return void
	 */
	public static function migrate_to_v25() {
		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '25.0', '<' ) ) {
			NotificationQueueSchema::migrate();
		}
	}

	/**
	 * Migrate database from v25.0 to v26.0
	 *
	 * Adds the External Updates operation log table (#1695).
	 *
	 * @return void
	 */
	public static function migrate_to_v26() {
		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '26.0', '<' ) ) {
			self::create_external_update_runs_table();
		}
	}

	/**
	 * Migrate database from v26.0 to v27.0
	 *
	 * Adds the saved settlement tables (#1694).
	 *
	 * @return void
	 */
	public static function migrate_to_v27() {
		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '27.0', '<' ) ) {
			self::create_settlement_tables();
		}
	}

	/**
	 * Migrate database from v27.0 to v28.0
	 *
	 * Adds the Mollie report details of settlement items and the report
	 * format version of their revision (#1694). Both are nullable: revisions
	 * saved earlier keep NULL, which marks their report details as never
	 * loaded rather than as zero.
	 *
	 * @return void
	 */
	public static function migrate_to_v28() {
		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '28.0', '<' ) ) {
			self::create_settlement_tables();
		}
	}

	/**
	 * Migrate database from v28.0 to v29.0
	 *
	 * Links operation log rows to the settlement import run they mirror
	 * (#1694).
	 *
	 * @return void
	 */
	public static function migrate_to_v29() {
		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '29.0', '<' ) ) {
			self::create_external_update_runs_table();
		}
	}

	/**
	 * Migrate database from v29.0 to v30.0
	 *
	 * Sets the initial value of the ticket buyer email disclosure setting
	 * (#1484), once. Ticket payments used to always send the buyer's email
	 * to the payment provider, so a site whose local Fair Events ticket
	 * transactions show that it did keeps doing so; every other site,
	 * including new installations, starts with it off. A value already set
	 * is never changed.
	 *
	 * @return void
	 */
	public static function migrate_to_v30() {
		self::run_shared_step( '30.0' );
	}

	/**
	 * Migrate database from v31.0 to v32.0
	 *
	 * Adds the table that stores the messages of a daily payment report too
	 * long for one message (#2810).
	 *
	 * @return void
	 */
	public static function migrate_to_v32() {
		$current_version = get_option( 'fair_payment_db_version', '1.0' );

		if ( version_compare( $current_version, '32.0', '<' ) ) {
			NotificationQueueSchema::create_parts_table();
		}
	}

	/**
	 * Drop database tables (used for uninstall)
	 *
	 * @return void
	 */
	public static function drop_tables() {
		global $wpdb;

		$line_items_table         = self::get_line_items_table_name();
		$transactions_table       = self::get_payments_table_name();
		$financial_entries_table  = self::get_financial_entries_table_name();
		$budgets_table            = self::get_budgets_table_name();
		$entry_transactions_table = self::get_entry_transactions_table_name();
		$log_table                = self::get_log_table_name();
		$api_tokens_table         = self::get_api_tokens_table_name();
		$audit_log_table          = self::get_audit_log_table_name();
		$external_update_runs     = self::get_external_update_runs_table_name();

		// Drop split payment reports (standalone, no FK references).
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', NotificationQueueSchema::parts_table_name() ) );

		// Drop saved settlements (standalone, no FK references).
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', self::get_settlement_import_runs_table_name() ) );
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', self::get_settlement_items_table_name() ) );
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', self::get_settlement_revisions_table_name() ) );
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', self::get_settlements_table_name() ) );
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', self::get_settlement_accounts_table_name() ) );

		// Drop external update operation log (standalone, no FK references).
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $external_update_runs ) );

		// Drop audit log table (standalone, no FK references).
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $audit_log_table ) );

		// Drop API tokens table (standalone, no FK references).
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $api_tokens_table ) );

		// Drop log table (references transactions but only via informational FK, drop first).
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $log_table ) );

		// Drop entry-transaction junction table first (references both entries and transactions).
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $entry_transactions_table ) );

		// Drop financial entries (references transactions and budgets).
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $financial_entries_table ) );

		// Drop budgets table.
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $budgets_table ) );

		// Drop line items (foreign key reference to transactions).
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $line_items_table ) );

		// Drop transactions table.
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $transactions_table ) );

		delete_option( 'fair_payment_db_version' );
		delete_option( 'fair_payment_enable_budgets' );
	}
}
