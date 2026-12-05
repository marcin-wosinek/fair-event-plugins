<?php
/**
 * Ticket Sale Period model for Fair Events
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

use FairEvents\Database\TableOperations;

defined( 'WPINC' ) || die;

/**
 * Ticket Sale Period model class
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketSalePeriod {

	/**
	 * Sale period ID
	 *
	 * @var int
	 */
	public $id;

	/**
	 * Event date ID
	 *
	 * @var int
	 */
	public $event_date_id;

	/**
	 * Name (nullable)
	 *
	 * @var string|null
	 */
	public $name;

	/**
	 * Sale start datetime
	 *
	 * @var string
	 */
	public $sale_start;

	/**
	 * Sale end datetime
	 *
	 * @var string
	 */
	public $sale_end;

	/**
	 * Sort order
	 *
	 * @var int
	 */
	public $sort_order;

	/**
	 * Created at timestamp
	 *
	 * @var string
	 */
	public $created_at;

	/**
	 * Updated at timestamp
	 *
	 * @var string
	 */
	public $updated_at;

	/**
	 * Get table name
	 *
	 * @return string Table name with prefix.
	 */
	private static function get_table_name() {
		global $wpdb;
		return $wpdb->prefix . 'fair_events_ticket_sale_periods';
	}

	/**
	 * Get sale period by ID
	 *
	 * @param int $id Sale period ID.
	 * @return TicketSalePeriod|null Sale period object or null if not found.
	 */
	public static function get_by_id( $id ) {
		$row = TableOperations::get_row_by_id( self::get_table_name(), $id );

		return null === $row ? null : self::hydrate( $row );
	}

	/**
	 * Get all sale periods for an event date
	 *
	 * @param int $event_date_id Event date ID.
	 * @return TicketSalePeriod[] Array of TicketSalePeriod objects.
	 */
	public static function get_all_by_event_date_id( $event_date_id ) {
		$items = array();
		foreach ( TableOperations::get_rows_by_event_date_id( self::get_table_name(), $event_date_id ) as $row ) {
			$items[] = self::hydrate( $row );
		}

		return $items;
	}

	/**
	 * Create a new sale period
	 *
	 * @param int         $event_date_id Event date ID.
	 * @param string|null $name          Name.
	 * @param string|null $sale_start    Sale start datetime, or null/empty for unset (resolved lazily).
	 * @param string|null $sale_end      Sale end datetime, or null/empty for unset (resolved lazily).
	 * @param int         $sort_order    Sort order.
	 * @return int|false The sale period ID on success, false on failure.
	 */
	public static function create( $event_date_id, $name, $sale_start, $sale_end, $sort_order ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$result = $wpdb->insert(
			$table_name,
			array(
				'event_date_id' => $event_date_id,
				'name'          => $name,
				'sale_start'    => '' !== $sale_start && null !== $sale_start ? $sale_start : null,
				'sale_end'      => '' !== $sale_end && null !== $sale_end ? $sale_end : null,
				'sort_order'    => $sort_order,
			),
			array( '%d', '%s', '%s', '%s', '%d' )
		);

		if ( $result ) {
			return $wpdb->insert_id;
		}

		return false;
	}

	/**
	 * Update a sale period
	 *
	 * @param int   $id   Sale period ID.
	 * @param array $data Data to update.
	 * @return bool True on success, false on failure.
	 */
	public static function update( $id, $data ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$update_data   = array();
		$update_format = array();

		if ( array_key_exists( 'name', $data ) ) {
			$update_data['name'] = $data['name'];
			$update_format[]     = '%s';
		}

		if ( array_key_exists( 'sale_start', $data ) ) {
			$update_data['sale_start'] = '' !== $data['sale_start'] && null !== $data['sale_start'] ? $data['sale_start'] : null;
			$update_format[]           = '%s';
		}

		if ( array_key_exists( 'sale_end', $data ) ) {
			$update_data['sale_end'] = '' !== $data['sale_end'] && null !== $data['sale_end'] ? $data['sale_end'] : null;
			$update_format[]         = '%s';
		}

		if ( isset( $data['sort_order'] ) ) {
			$update_data['sort_order'] = $data['sort_order'];
			$update_format[]           = '%d';
		}

		if ( empty( $update_data ) ) {
			return false;
		}

		$result = $wpdb->update(
			$table_name,
			$update_data,
			array( 'id' => $id ),
			$update_format,
			array( '%d' )
		);

		return false !== $result;
	}

	/**
	 * Delete a sale period
	 *
	 * @param int $id Sale period ID.
	 * @return bool True on success, false on failure.
	 */
	public static function delete( $id ) {
		return TableOperations::delete_where( self::get_table_name(), 'id', $id );
	}

	/**
	 * Delete all sale periods for an event date
	 *
	 * @param int $event_date_id Event date ID.
	 * @return bool True on success, false on failure.
	 */
	public static function delete_by_event_date_id( $event_date_id ) {
		return TableOperations::delete_where( self::get_table_name(), 'event_date_id', $event_date_id );
	}

	/**
	 * Hydrate a sale period object from a database row
	 *
	 * @param object $row Database row.
	 * @return TicketSalePeriod Sale period object.
	 */
	private static function hydrate( $row ) {
		$item                = new self();
		$item->id            = (int) $row->id;
		$item->event_date_id = (int) $row->event_date_id;
		$item->name          = $row->name;
		$item->sale_start    = $row->sale_start;
		$item->sale_end      = $row->sale_end;
		$item->sort_order    = (int) $row->sort_order;
		$item->created_at    = $row->created_at;
		$item->updated_at    = $row->updated_at;

		return $item;
	}

	/**
	 * Convert to array
	 *
	 * @return array Data as array.
	 */
	public function to_array() {
		return array(
			'id'            => $this->id,
			'event_date_id' => $this->event_date_id,
			'name'          => $this->name,
			'sale_start'    => $this->sale_start,
			'sale_end'      => $this->sale_end,
			'sort_order'    => $this->sort_order,
			'created_at'    => $this->created_at,
			'updated_at'    => $this->updated_at,
		);
	}
}
