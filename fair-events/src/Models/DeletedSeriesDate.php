<?php
/**
 * Permanently deleted dates of a recurring series
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

use FairEvents\Database\TableOperations;

defined( 'WPINC' ) || die;

/**
 * Remembers the scheduled (anchor) dates an administrator deleted from a
 * series, so no later schedule change brings them back (#2794). Unlike a
 * cancelled date, a deleted one has no event-date row and cannot be restored.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class DeletedSeriesDate {

	/**
	 * Get the table name.
	 *
	 * @return string
	 */
	private static function get_table_name() {
		global $wpdb;

		return $wpdb->prefix . 'fair_events_deleted_series_dates';
	}

	/**
	 * Anchor dates deleted from a series.
	 *
	 * @param int $master_id Series master event date ID.
	 * @return string[] Dates (Y-m-d), earliest first.
	 */
	public static function get_anchors( $master_id ) {
		global $wpdb;

		return array_map(
			'strval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					'SELECT anchor_date FROM %i WHERE master_id = %d ORDER BY anchor_date ASC',
					self::get_table_name(),
					$master_id
				)
			)
		);
	}

	/**
	 * Record a deleted date. Recording it again changes nothing.
	 *
	 * @param int    $master_id   Series master event date ID.
	 * @param string $anchor_date Scheduled date (Y-m-d).
	 * @return bool True on success, false on failure.
	 */
	public static function add( $master_id, $anchor_date ) {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'INSERT INTO %i ( master_id, anchor_date ) VALUES ( %d, %s ) ON DUPLICATE KEY UPDATE master_id = master_id',
				self::get_table_name(),
				$master_id,
				$anchor_date
			)
		);
	}

	/**
	 * Forget the deleted dates of a series that is itself deleted.
	 *
	 * @param int $master_id Series master event date ID.
	 * @return bool True on success, false on failure.
	 */
	public static function delete_by_master_id( $master_id ) {
		return TableOperations::delete_where( self::get_table_name(), 'master_id', $master_id );
	}
}
