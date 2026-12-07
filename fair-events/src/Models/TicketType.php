<?php
/**
 * Ticket Type model for Fair Events
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

use FairEvents\Database\TableOperations;

defined( 'WPINC' ) || die;

/**
 * Ticket Type model class
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketType {

	/**
	 * Ticket type ID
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
	 * Name
	 *
	 * @var string
	 */
	public $name;

	/**
	 * Capacity (null = no limit)
	 *
	 * @var int|null
	 */
	public $capacity;

	/**
	 * Whether activity selection is available for this type.
	 *
	 * @var bool
	 */
	public $activities_enabled = true;

	/**
	 * Minimum activities this ticket type requires.
	 *
	 * @var int
	 */
	public $minimum_activities = 0;

	/**
	 * Maximum activities this type permits (null = unlimited).
	 *
	 * @var int|null
	 */
	public $maximum_activities;

	/**
	 * Date/time after which this ticket type is no longer available (null = no end date)
	 *
	 * @var string|null
	 */
	public $disable_at;

	/**
	 * Whether this ticket type covers a single occurrence, the whole recurring series, or a buyer-chosen subset
	 *
	 * @var string 'single_instance'|'whole_series'|'multiple_instances'
	 */
	public $recurrence_scope = 'single_instance';

	/**
	 * Minimum number of occurrences a buyer must choose when recurrence_scope is 'multiple_instances'.
	 *
	 * @var int
	 */
	public $minimum_instances = 0;

	/**
	 * Whether this ticket type has been manually disabled by an admin
	 *
	 * @var bool
	 */
	public $disabled = false;

	/**
	 * Ticket kind: one of self::KINDS.
	 *
	 * @var string
	 */
	public $kind = 'standard';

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
		return $wpdb->prefix . 'fair_events_ticket_types';
	}

	/**
	 * Get ticket type by ID
	 *
	 * @param int $id Ticket type ID.
	 * @return TicketType|null Ticket type object or null if not found.
	 */
	public static function get_by_id( $id ) {
		$row = TableOperations::get_row_by_id( self::get_table_name(), $id );

		return null === $row ? null : self::hydrate( $row );
	}

	/**
	 * Get all ticket types for an event date
	 *
	 * @param int $event_date_id Event date ID.
	 * @return TicketType[] Array of TicketType objects.
	 */
	public static function get_all_by_event_date_id( $event_date_id ) {
		$items = array();
		foreach ( TableOperations::get_rows_by_event_date_id( self::get_table_name(), $event_date_id ) as $row ) {
			$items[] = self::hydrate( $row );
		}

		return $items;
	}

	/**
	 * Valid values for the recurrence_scope column.
	 */
	const RECURRENCE_SCOPES = array( 'single_instance', 'whole_series', 'multiple_instances' );

	/**
	 * Ticket kinds. A 'standard' ticket has one price per sale period; an
	 * 'a_la_carta' ticket adds a price per offered activity (#2600).
	 */
	const KIND_STANDARD   = 'standard';
	const KIND_A_LA_CARTA = 'a_la_carta';
	const KINDS           = array( self::KIND_STANDARD, self::KIND_A_LA_CARTA );

	/**
	 * Create a new ticket type
	 *
	 * @param int         $event_date_id      Event date ID.
	 * @param string      $name               Name.
	 * @param int|null    $capacity           Capacity (null = no limit).
	 * @param int         $sort_order         Sort order.
	 * @param int         $minimum_activities Minimum activities this type requires.
	 * @param string|null $disable_at         Date/time after which this ticket type is unavailable (null = no end date).
	 * @param string      $recurrence_scope   'single_instance', 'whole_series', or 'multiple_instances'.
	 * @param bool        $disabled           Whether this ticket type is manually disabled.
	 * @param int         $minimum_instances  Minimum occurrences a buyer must choose when scope is 'multiple_instances'.
	 * @param bool        $activities_enabled Whether activity selection is enabled.
	 * @param int|null    $maximum_activities Maximum activities (null = unlimited).
	 * @param string      $kind               Ticket kind: standard or a_la_carta.
	 * @return int|false The ticket type ID on success, false on failure.
	 */
	public static function create( $event_date_id, $name, $capacity, $sort_order, $minimum_activities = 0, $disable_at = null, $recurrence_scope = 'single_instance', $disabled = false, $minimum_instances = 0, $activities_enabled = true, $maximum_activities = null, $kind = 'standard' ) {
		global $wpdb;

		$table_name = self::get_table_name();

		if ( ! in_array( $recurrence_scope, self::RECURRENCE_SCOPES, true ) ) {
			$recurrence_scope = 'single_instance';
		}
		if ( 'multiple_instances' === $recurrence_scope ) {
			$activities_enabled = false;
		}
		if ( ! in_array( $kind, self::KINDS, true ) ) {
			$kind = self::KIND_STANDARD;
		}

		$result = $wpdb->insert(
			$table_name,
			array(
				'event_date_id'      => $event_date_id,
				'name'               => $name,
				'capacity'           => $capacity,
				'activities_enabled' => $activities_enabled ? 1 : 0,
				'minimum_activities' => max( 0, (int) $minimum_activities ),
				'maximum_activities' => null === $maximum_activities ? null : max( 0, (int) $maximum_activities ),
				'disable_at'         => $disable_at,
				'recurrence_scope'   => $recurrence_scope,
				'minimum_instances'  => max( 0, (int) $minimum_instances ),
				'disabled'           => $disabled ? 1 : 0,
				'kind'               => $kind,
				'sort_order'         => $sort_order,
			),
			array( '%d', '%s', '%d', '%d', '%d', '%d', '%s', '%s', '%d', '%d', '%s', '%d' )
		);

		if ( $result ) {
			return $wpdb->insert_id;
		}

		return false;
	}

	/**
	 * Update a ticket type
	 *
	 * @param int   $id   Ticket type ID.
	 * @param array $data Data to update.
	 * @return bool True on success, false on failure.
	 */
	public static function update( $id, $data ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$update_data   = array();
		$update_format = array();

		if ( isset( $data['name'] ) ) {
			$update_data['name'] = $data['name'];
			$update_format[]     = '%s';
		}

		if ( array_key_exists( 'capacity', $data ) ) {
			$update_data['capacity'] = $data['capacity'];
			$update_format[]         = '%d';
		}

		if ( array_key_exists( 'minimum_activities', $data ) ) {
			$update_data['minimum_activities'] = max( 0, (int) $data['minimum_activities'] );
			$update_format[]                   = '%d';
		}

		if ( array_key_exists( 'activities_enabled', $data ) ) {
			$update_data['activities_enabled'] = $data['activities_enabled'] ? 1 : 0;
			$update_format[]                   = '%d';
		}

		if ( array_key_exists( 'maximum_activities', $data ) ) {
			$update_data['maximum_activities'] = null === $data['maximum_activities'] ? null : max( 0, (int) $data['maximum_activities'] );
			$update_format[]                   = '%d';
		}

		if ( array_key_exists( 'disable_at', $data ) ) {
			$update_data['disable_at'] = $data['disable_at'];
			$update_format[]           = '%s';
		}

		if ( isset( $data['recurrence_scope'] ) ) {
			$scope                           = in_array( $data['recurrence_scope'], self::RECURRENCE_SCOPES, true )
				? $data['recurrence_scope']
				: 'single_instance';
			$update_data['recurrence_scope'] = $scope;
			$update_format[]                 = '%s';
		}

		if ( array_key_exists( 'minimum_instances', $data ) ) {
			$update_data['minimum_instances'] = max( 0, (int) $data['minimum_instances'] );
			$update_format[]                  = '%d';
		}

		if ( array_key_exists( 'disabled', $data ) ) {
			$update_data['disabled'] = $data['disabled'] ? 1 : 0;
			$update_format[]         = '%d';
		}

		if ( isset( $data['kind'] ) && in_array( $data['kind'], self::KINDS, true ) ) {
			$update_data['kind'] = $data['kind'];
			$update_format[]     = '%s';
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
	 * Delete a ticket type
	 *
	 * @param int $id Ticket type ID.
	 * @return bool True on success, false on failure.
	 */
	public static function delete( $id ) {
		return TableOperations::delete_where( self::get_table_name(), 'id', $id );
	}

	/**
	 * Delete all ticket types for an event date
	 *
	 * @param int $event_date_id Event date ID.
	 * @return bool True on success, false on failure.
	 */
	public static function delete_by_event_date_id( $event_date_id ) {
		return TableOperations::delete_where( self::get_table_name(), 'event_date_id', $event_date_id );
	}

	/**
	 * Hydrate a ticket type object from a database row
	 *
	 * @param object $row Database row.
	 * @return TicketType Ticket type object.
	 */
	private static function hydrate( $row ) {
		$item                     = new self();
		$item->id                 = (int) $row->id;
		$item->event_date_id      = (int) $row->event_date_id;
		$item->name               = $row->name;
		$item->capacity           = null !== $row->capacity ? (int) $row->capacity : null;
		$item->activities_enabled = ! isset( $row->activities_enabled ) || ! empty( $row->activities_enabled );
		$item->minimum_activities = isset( $row->minimum_activities ) ? (int) $row->minimum_activities : 0;
		$item->maximum_activities = isset( $row->maximum_activities ) ? (int) $row->maximum_activities : null;
		$item->disable_at         = $row->disable_at ?? null;
		$raw_scope                = $row->recurrence_scope ?? 'single_instance';
		$item->recurrence_scope   = in_array( $raw_scope, self::RECURRENCE_SCOPES, true ) ? $raw_scope : 'single_instance';
		$item->minimum_instances  = isset( $row->minimum_instances ) ? (int) $row->minimum_instances : 0;
		$item->disabled           = ! empty( $row->disabled );
		$item->kind               = isset( $row->kind ) && in_array( $row->kind, self::KINDS, true ) ? $row->kind : self::KIND_STANDARD;
		$item->sort_order         = (int) $row->sort_order;
		$item->created_at         = $row->created_at;
		$item->updated_at         = $row->updated_at;

		return $item;
	}

	/**
	 * Whether this ticket type covers the whole recurring series.
	 *
	 * @return bool
	 */
	public function is_whole_series() {
		return 'whole_series' === $this->recurrence_scope;
	}

	/**
	 * Whether this ticket type lets a buyer choose a subset of occurrences.
	 *
	 * @return bool
	 */
	public function is_multiple_instances() {
		return 'multiple_instances' === $this->recurrence_scope;
	}

	/**
	 * Whether this is an "A la carta" ticket.
	 *
	 * @return bool
	 */
	public function is_a_la_carta() {
		return self::KIND_A_LA_CARTA === $this->kind;
	}

	/**
	 * Convert to array
	 *
	 * @return array Data as array.
	 */
	public function to_array() {
		return array(
			'id'                 => $this->id,
			'event_date_id'      => $this->event_date_id,
			'name'               => $this->name,
			'capacity'           => $this->capacity,
			'activities_enabled' => (bool) $this->activities_enabled,
			'minimum_activities' => $this->minimum_activities,
			'maximum_activities' => $this->maximum_activities,
			'disable_at'         => $this->disable_at,
			'recurrence_scope'   => $this->recurrence_scope,
			'minimum_instances'  => $this->minimum_instances,
			'disabled'           => (bool) $this->disabled,
			'kind'               => $this->kind,
			'sort_order'         => $this->sort_order,
			'created_at'         => $this->created_at,
			'updated_at'         => $this->updated_at,
		);
	}
}
