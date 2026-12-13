<?php
/**
 * Ticket Option model for Fair Events
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

use FairEvents\Database\TableOperations;

defined( 'WPINC' ) || die;

/**
 * Ticket Option model class
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketOption {

	/**
	 * Ticket option ID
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
	 * Short name
	 *
	 * @var string|null
	 */
	public $short_name;

	/**
	 * Price per option
	 *
	 * @var float
	 */
	public $price;

	/**
	 * Discounted price (e.g. for collaborator-invited participants).
	 *
	 * @var float|null
	 */
	public $discounted_price;

	/**
	 * Capacity (max signups for this option). Null = unlimited.
	 *
	 * @var int|null
	 */
	public $capacity;

	/**
	 * When true, the effective price is resolved from the currently
	 * active TicketSalePeriod via TicketOptionPrice rather than
	 * the stored $price column.
	 *
	 * @var bool
	 */
	public $derive_price_from_sale_period = false;

	/**
	 * Whether the option is closed to new bookings: it cannot be chosen with
	 * a ticket, while the tickets and reservations that include it stay.
	 * Before 3.65.0 this was the `bookable` flag of the option's schedule
	 * entry (#2703).
	 *
	 * @var bool
	 */
	public $booking_closed = false;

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
		return $wpdb->prefix . 'fair_events_ticket_options';
	}

	/**
	 * Get all ticket options for an event date
	 *
	 * @param int $event_date_id Event date ID.
	 * @return TicketOption[] Array of TicketOption objects.
	 */
	public static function get_all_by_event_date_id( $event_date_id ) {
		$items = array();
		foreach ( TableOperations::get_rows_by_event_date_id( self::get_table_name(), $event_date_id ) as $row ) {
			$items[] = self::hydrate( $row );
		}

		return $items;
	}

	/**
	 * Get a single ticket option by ID
	 *
	 * @param int $id Option ID.
	 * @return TicketOption|null Option or null if not found.
	 */
	public static function get_by_id( $id ) {
		$row = TableOperations::get_row_by_id( self::get_table_name(), $id );

		return null === $row ? null : self::hydrate( $row );
	}

	/**
	 * Create a new ticket option
	 *
	 * @param int         $event_date_id    Event date ID.
	 * @param string      $name             Option name.
	 * @param float       $price            Option price.
	 * @param int         $sort_order       Sort order.
	 * @param string|null $short_name       Optional short name.
	 * @param float|null  $discounted_price Optional discounted price.
	 * @param int|null    $capacity         Optional capacity (null = unlimited).
	 * @param bool        $derive_price_from_sale_period Whether to derive price from active sale period.
	 * @param bool        $booking_closed   Whether the option is closed to new bookings.
	 * @return int|false The option ID on success, false on failure.
	 */
	public static function create( $event_date_id, $name, $price, $sort_order, $short_name = null, $discounted_price = null, $capacity = null, $derive_price_from_sale_period = false, $booking_closed = false ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$result = $wpdb->insert(
			$table_name,
			array(
				'event_date_id'                 => $event_date_id,
				'name'                          => $name,
				'short_name'                    => $short_name,
				'price'                         => (float) $price,
				'discounted_price'              => null !== $discounted_price ? (float) $discounted_price : null,
				'capacity'                      => null !== $capacity ? (int) $capacity : null,
				'derive_price_from_sale_period' => $derive_price_from_sale_period ? 1 : 0,
				'booking_closed'                => $booking_closed ? 1 : 0,
				'sort_order'                    => $sort_order,
			),
			array( '%d', '%s', '%s', '%f', '%f', '%d', '%d', '%d', '%d' )
		);

		if ( $result ) {
			return $wpdb->insert_id;
		}

		return false;
	}

	/**
	 * Update an existing ticket option. Its booking restriction stays as it
	 * is.
	 *
	 * @param int         $id               Option ID.
	 * @param string      $name             Option name.
	 * @param float       $price            Option price.
	 * @param int         $sort_order       Sort order.
	 * @param string|null $short_name       Optional short name.
	 * @param float|null  $discounted_price Optional discounted price.
	 * @param int|null    $capacity         Optional capacity (null = unlimited).
	 * @param bool        $derive_price_from_sale_period Whether to derive price from active sale period.
	 * @return bool True on success, false on failure.
	 */
	public static function update( $id, $name, $price, $sort_order, $short_name = null, $discounted_price = null, $capacity = null, $derive_price_from_sale_period = false ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$result = $wpdb->update(
			$table_name,
			array(
				'name'                          => $name,
				'short_name'                    => $short_name,
				'price'                         => (float) $price,
				'discounted_price'              => null !== $discounted_price ? (float) $discounted_price : null,
				'capacity'                      => null !== $capacity ? (int) $capacity : null,
				'derive_price_from_sale_period' => $derive_price_from_sale_period ? 1 : 0,
				'sort_order'                    => $sort_order,
			),
			array( 'id' => $id ),
			array( '%s', '%s', '%f', '%f', '%d', '%d', '%d' ),
			array( '%d' )
		);

		return false !== $result;
	}

	/**
	 * The ticket options of an event date closed to new bookings.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return int[] Ticket option IDs.
	 */
	public static function get_booking_closed_ids_by_event_date_id( $event_date_id ) {
		global $wpdb;

		return array_map(
			'intval',
			$wpdb->get_col(
				$wpdb->prepare(
					'SELECT id FROM %i WHERE event_date_id = %d AND booking_closed = 1',
					self::get_table_name(),
					(int) $event_date_id
				)
			)
		);
	}

	/**
	 * Which of the given ticket options are closed to new bookings.
	 *
	 * @param int[] $ticket_option_ids Ticket option IDs.
	 * @return int[] The closed ones.
	 */
	public static function filter_booking_closed_ids( array $ticket_option_ids ) {
		global $wpdb;

		$ticket_option_ids = array_values( array_unique( array_filter( array_map( 'intval', $ticket_option_ids ) ) ) );
		if ( ! $ticket_option_ids ) {
			return array();
		}

		return array_map(
			'intval',
			$wpdb->get_col(
				$wpdb->prepare(
					'SELECT id FROM %i WHERE booking_closed = 1 AND id IN (' . implode( ', ', array_fill( 0, count( $ticket_option_ids ), '%d' ) ) . ')',
					array_merge( array( self::get_table_name() ), $ticket_option_ids )
				)
			)
		);
	}

	/**
	 * Delete all ticket options for an event date
	 *
	 * @param int $event_date_id Event date ID.
	 * @return bool True on success, false on failure.
	 */
	public static function delete_by_event_date_id( $event_date_id ) {
		return TableOperations::delete_where( self::get_table_name(), 'event_date_id', $event_date_id );
	}

	/**
	 * Hydrate a ticket option object from a database row
	 *
	 * @param object $row Database row.
	 * @return TicketOption Ticket option object.
	 */
	private static function hydrate( $row ) {
		$item                                = new self();
		$item->id                            = (int) $row->id;
		$item->event_date_id                 = (int) $row->event_date_id;
		$item->name                          = $row->name;
		$item->short_name                    = isset( $row->short_name ) ? $row->short_name : null;
		$item->price                         = (float) $row->price;
		$item->discounted_price              = isset( $row->discounted_price ) && null !== $row->discounted_price
			? (float) $row->discounted_price
			: null;
		$item->capacity                      = isset( $row->capacity ) && null !== $row->capacity
			? (int) $row->capacity
			: null;
		$item->derive_price_from_sale_period = isset( $row->derive_price_from_sale_period )
			? (bool) (int) $row->derive_price_from_sale_period
			: false;
		$item->booking_closed                = isset( $row->booking_closed ) && (bool) (int) $row->booking_closed;
		$item->sort_order                    = (int) $row->sort_order;
		$item->created_at                    = $row->created_at;
		$item->updated_at                    = $row->updated_at;

		return $item;
	}

	/**
	 * Convert to array
	 *
	 * @return array Data as array.
	 */
	public function to_array() {
		return array(
			'id'                            => $this->id,
			'event_date_id'                 => $this->event_date_id,
			'name'                          => $this->name,
			'short_name'                    => $this->short_name,
			'price'                         => $this->price,
			'discounted_price'              => $this->discounted_price,
			'capacity'                      => $this->capacity,
			'derive_price_from_sale_period' => $this->derive_price_from_sale_period,
			'booking_closed'                => $this->booking_closed,
			'sort_order'                    => $this->sort_order,
			'created_at'                    => $this->created_at,
			'updated_at'                    => $this->updated_at,
		);
	}
}
