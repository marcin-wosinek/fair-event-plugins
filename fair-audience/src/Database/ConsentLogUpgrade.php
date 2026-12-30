<?php
/**
 * Consent Log Upgrade
 *
 * @package FairAudience
 */

namespace FairAudience\Database;

defined( 'WPINC' ) || die;

/**
 * Prepares the storage that lets every mailing consent change be logged
 * (#2942), and remembers since when the log is complete.
 *
 * Earlier changes cannot be reconstructed, so nothing is added to the log:
 * a consent without an entry predates the stored date.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class ConsentLogUpgrade {

	/**
	 * Option with the UTC time since which every change is logged.
	 */
	const OPTION = 'fair_audience_consent_log_complete_since';

	/**
	 * Add the columns once. Safe to repeat after a failure.
	 *
	 * @return bool Whether the storage is ready.
	 */
	public static function run(): bool {
		global $wpdb;

		if ( get_option( self::OPTION ) ) {
			return true;
		}

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( Schema::get_participants_table_sql() );
		dbDelta( Schema::get_mailing_requests_table_sql() );

		$columns = array(
			array( $wpdb->prefix . 'fair_audience_participants', 'unlogged_withdrawals' ),
			array( MailingRequestRepository::table(), 'outcome' ),
			array( MailingRequestRepository::table(), 'resolved_at' ),
		);
		foreach ( $columns as list( $table, $column ) ) {
			if ( ! $wpdb->get_var( $wpdb->prepare( 'SHOW COLUMNS FROM %i LIKE %s', $table, $column ) ) ) {
				return false;
			}
		}

		// Unlike an update, adding keeps the date of a request that ran at the same time.
		add_option( self::OPTION, gmdate( 'Y-m-d H:i:s' ) );
		return true;
	}
}
