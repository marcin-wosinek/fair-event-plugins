<?php
/**
 * Shared persistence rules for ticket types and sale periods
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

use FairEvents\Database\TableOperations;

defined( 'WPINC' ) || die;

/**
 * Updates, deletions and common readback fields of the ticket record models.
 *
 * The using class provides two private static methods:
 * - get_table_name(): its table name with prefix.
 * - get_update_fields( $data ): the supported values found in $data, keyed by
 *   column, and their formats in the same order. Leave out sort_order, which
 *   is handled here.
 *
 * @internal
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
trait TicketRecordOperations {

	/**
	 * Update a record, leaving omitted fields as they are.
	 *
	 * @param int   $id   Record ID.
	 * @param array $data Data to update.
	 * @return bool True on success, including when no value changed; false when
	 *              $data holds no supported field or the write fails.
	 */
	public static function update( $id, $data ) {
		global $wpdb;

		list( $update_data, $update_format ) = self::get_update_fields( $data );

		if ( isset( $data['sort_order'] ) ) {
			$update_data['sort_order'] = $data['sort_order'];
			$update_format[]           = '%d';
		}

		if ( empty( $update_data ) ) {
			return false;
		}

		$result = $wpdb->update(
			self::get_table_name(),
			$update_data,
			array( 'id' => $id ),
			$update_format,
			array( '%d' )
		);

		return false !== $result;
	}

	/**
	 * Delete a record.
	 *
	 * @param int $id Record ID.
	 * @return bool True on success, false on failure.
	 */
	public static function delete( $id ) {
		return TableOperations::delete_where( self::get_table_name(), 'id', $id );
	}

	/**
	 * Delete all of the model's records for an event date.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return bool True on success, false on failure.
	 */
	public static function delete_by_event_date_id( $event_date_id ) {
		return TableOperations::delete_where( self::get_table_name(), 'event_date_id', $event_date_id );
	}

	/**
	 * Assign the fields both record kinds store.
	 *
	 * @param object $row Database row.
	 * @return void
	 */
	private function assign_common_fields( $row ) {
		$this->id            = (int) $row->id;
		$this->event_date_id = (int) $row->event_date_id;
		$this->name          = $row->name;
		$this->sort_order    = (int) $row->sort_order;
		$this->created_at    = $row->created_at;
		$this->updated_at    = $row->updated_at;
	}
}
