<?php
/**
 * Names and layout of the shared payment tables.
 *
 * @package FairEventsShared
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- schema checks legitimately bypass caching.
 */

namespace FairEventsShared\Payments;

defined( 'WPINC' ) || die;

/**
 * The one definition of the tables that ticket payments need (#2750).
 *
 * Fair Payments Connector and Fair Events both create these tables from
 * here, so their layout can't drift apart: transactions, their line items
 * and the payment log. Every other Connector table stays Connector-owned.
 * Table names are the Connector's, unchanged, so existing payment history
 * stays where it is.
 */
class PaymentTables {

	/**
	 * Transactions table name, with the site prefix.
	 *
	 * @return string
	 */
	public static function transactions() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_transactions';
	}

	/**
	 * Line items table name, with the site prefix.
	 *
	 * @return string
	 */
	public static function line_items() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_line_items';
	}

	/**
	 * Payment log table name, with the site prefix.
	 *
	 * @return string
	 */
	public static function log() {
		global $wpdb;
		return $wpdb->prefix . 'fair_payment_log';
	}

	/**
	 * Every shared table name, in creation order.
	 *
	 * @return string[]
	 */
	public static function all() {
		return array( self::transactions(), self::line_items(), self::log() );
	}

	/**
	 * CREATE TABLE statements for the current layout, keyed by table name.
	 *
	 * Written for dbDelta(): two spaces after PRIMARY KEY, one column or key
	 * per line. The fee_cap_month index, added by the Connector's v22
	 * migration, is part of the definition, so dbDelta() restores it on any
	 * site that lacks it.
	 *
	 * @return array<string, string>
	 */
	public static function definitions() {
		global $wpdb;

		$charset_collate = $wpdb->get_charset_collate();
		$transactions    = self::transactions();
		$line_items      = self::line_items();
		$log             = self::log();

		return array(
			$transactions => "CREATE TABLE $transactions (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			mollie_payment_id varchar(50) NOT NULL,
			post_id bigint(20) UNSIGNED DEFAULT NULL,
			event_date_id bigint(20) UNSIGNED DEFAULT NULL,
			user_id bigint(20) UNSIGNED DEFAULT NULL,
			participant_id bigint(20) UNSIGNED DEFAULT NULL,
			participant_link_state varchar(20) NOT NULL DEFAULT 'unknown',
			amount decimal(10,2) NOT NULL,
			currency varchar(3) NOT NULL DEFAULT 'EUR',
			application_fee decimal(10,2) DEFAULT NULL,
			mollie_fee decimal(10,2) DEFAULT NULL,
			status varchar(20) NOT NULL DEFAULT 'draft',
			payment_initiated_at datetime DEFAULT NULL,
			testmode tinyint(1) NOT NULL DEFAULT 1,
			provider_mode varchar(4) DEFAULT NULL,
			provider_attempt_key varchar(36) NOT NULL DEFAULT 'unknown',
			description text DEFAULT NULL,
			redirect_url text DEFAULT NULL,
			webhook_url text DEFAULT NULL,
			checkout_url text DEFAULT NULL,
			metadata longtext DEFAULT NULL,
			access_token char(64) DEFAULT NULL,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY  (id),
			KEY mollie_payment_id (mollie_payment_id),
			KEY status (status),
			KEY user_id (user_id),
			KEY participant_id (participant_id),
			KEY post_id (post_id),
			KEY event_date_id (event_date_id),
			KEY access_token (access_token),
			KEY fee_cap_month (status,testmode,created_at)
		) $charset_collate;",
			$line_items   => "CREATE TABLE $line_items (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			transaction_id bigint(20) UNSIGNED NOT NULL,
			name varchar(255) NOT NULL,
			description text DEFAULT NULL,
			quantity int(11) NOT NULL DEFAULT 1,
			unit_amount decimal(10,2) NOT NULL,
			total_amount decimal(10,2) NOT NULL,
			sort_order int(11) NOT NULL DEFAULT 0,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY  (id),
			KEY transaction_id (transaction_id),
			KEY sort_order (sort_order)
		) $charset_collate;",
			$log          => "CREATE TABLE $log (
			id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
			transaction_id bigint(20) UNSIGNED DEFAULT NULL,
			level varchar(10) NOT NULL DEFAULT 'info',
			event varchar(50) NOT NULL,
			message text DEFAULT NULL,
			context longtext DEFAULT NULL,
			user_id bigint(20) UNSIGNED DEFAULT NULL,
			ip_address varchar(45) DEFAULT NULL,
			request_id varchar(36) DEFAULT NULL,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY  (id),
			KEY transaction_id (transaction_id),
			KEY level (level),
			KEY event (event),
			KEY request_id (request_id),
			KEY created_at (created_at)
		) $charset_collate;",
		);
	}

	/**
	 * Create one shared table, or add what an existing one lacks.
	 *
	 * The dbDelta() call only adds tables, columns and indexes; it never drops or
	 * recreates a table, so existing rows and IDs stay as they are.
	 *
	 * @param string $table Table name from all().
	 * @return bool Whether the table exists afterwards.
	 */
	public static function create( $table ) {
		$definitions = self::definitions();
		if ( ! isset( $definitions[ $table ] ) ) {
			return false;
		}

		if ( ! function_exists( 'dbDelta' ) ) {
			require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		}
		dbDelta( $definitions[ $table ] );

		return self::exists( $table );
	}

	/**
	 * Create every shared table, or add what existing ones lack.
	 *
	 * @return bool Whether all of them exist afterwards.
	 */
	public static function create_all() {
		$created = true;
		foreach ( self::all() as $table ) {
			$created = self::create( $table ) && $created;
		}
		return $created;
	}

	/**
	 * Whether a table exists.
	 *
	 * @param string $table Table name.
	 * @return bool
	 */
	public static function exists( $table ) {
		global $wpdb;

		return $table === $wpdb->get_var(
			$wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) )
		);
	}

	/**
	 * Whether a column exists.
	 *
	 * @param string $table  Table name.
	 * @param string $column Column name.
	 * @return bool
	 */
	public static function has_column( $table, $column ) {
		global $wpdb;

		return ! empty(
			$wpdb->get_results(
				$wpdb->prepare( 'SHOW COLUMNS FROM %i LIKE %s', $table, $column )
			)
		);
	}
}
