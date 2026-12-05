<?php
/**
 * Shared row lookup and scoped deletion for Fair Events model tables
 *
 * @package FairEvents
 */

namespace FairEvents\Database;

defined( 'WPINC' ) || die;

/**
 * Basic database operations shared by the ticket models.
 *
 * Each model passes its own prefix-aware table name and hydrates the
 * returned rows itself. SQL templates are fixed: identifiers go through %i
 * and IDs through %d.
 *
 * @internal
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
final class TableOperations {

	/**
	 * Get one row by primary key.
	 *
	 * @param string $table Table name with prefix.
	 * @param int    $id    Row ID.
	 * @return object|null Database row, or null if not found.
	 */
	public static function get_row_by_id( $table, $id ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE id = %d LIMIT 1',
				$table,
				$id
			)
		);

		return $row ? $row : null;
	}

	/**
	 * Get all rows of an event date, ordered by sort order then ID.
	 *
	 * @param string $table         Table name with prefix.
	 * @param int    $event_date_id Event date ID.
	 * @return object[] Database rows; empty when none match.
	 */
	public static function get_rows_by_event_date_id( $table, $event_date_id ) {
		global $wpdb;

		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE event_date_id = %d ORDER BY sort_order ASC, id ASC',
				$table,
				$event_date_id
			)
		);

		return $rows ? $rows : array();
	}

	/**
	 * Delete the rows whose integer column equals a value.
	 *
	 * A deletion that matches no rows still succeeds.
	 *
	 * @param string $table  Table name with prefix.
	 * @param string $column Integer column scoping the deletion.
	 * @param int    $value  Value to match.
	 * @return bool True on success, false on database failure.
	 */
	public static function delete_where( $table, $column, $value ) {
		global $wpdb;

		$result = $wpdb->query(
			$wpdb->prepare(
				'DELETE FROM %i WHERE %i = %d',
				$table,
				$column,
				$value
			)
		);

		return false !== $result;
	}
}
