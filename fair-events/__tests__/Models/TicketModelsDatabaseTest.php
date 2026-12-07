<?php
/**
 * Lookups, missing records and scoped deletion for the ticket models
 * (TicketType, TicketSalePeriod, TicketPrice, TicketOption) and their shared
 * TableOperations helper.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Models;

// phpcs:disable Generic.Files.OneObjectStructurePerFile.MultipleFound
// phpcs:disable WordPress.WP.GlobalVariablesOverride.Prohibited

use PHPUnit\Framework\TestCase;
use FairEvents\Models\TicketOption;
use FairEvents\Models\TicketPrice;
use FairEvents\Models\TicketSalePeriod;
use FairEvents\Models\TicketType;

/**
 * In-memory $wpdb double that runs the ticket models' fixed SQL templates
 * against seeded tables. Rows hold string values, as wpdb returns them.
 */
class Ticket_Models_Test_WPDB {

	/**
	 * Table prefix.
	 *
	 * @var string
	 */
	public $prefix = 'wp_';

	/**
	 * Seeded rows per table, in insertion order.
	 *
	 * @var array<string, object[]>
	 */
	public $tables = array();

	/**
	 * When true, reads return null and queries return false.
	 *
	 * @var bool
	 */
	public $fail = false;

	/**
	 * Every prepared query template, in order.
	 *
	 * @var string[]
	 */
	public $queries = array();

	/**
	 * Capture the query template and its arguments.
	 *
	 * @param string $query   Query template.
	 * @param mixed  ...$args Arguments.
	 * @return array{query: string, args: array}
	 */
	public function prepare( $query, ...$args ) {
		return array(
			'query' => $query,
			'args'  => $args,
		);
	}

	/**
	 * Single-row read.
	 *
	 * @param array $prepared Value returned by prepare().
	 * @return object|null
	 */
	public function get_row( $prepared ) {
		$rows = $this->select( $prepared );
		return null === $rows ? null : ( $rows[0] ?? null );
	}

	/**
	 * Multi-row read.
	 *
	 * @param array $prepared Value returned by prepare().
	 * @return object[]|null
	 */
	public function get_results( $prepared ) {
		return $this->select( $prepared );
	}

	/**
	 * Run a DELETE template.
	 *
	 * @param array $prepared Value returned by prepare().
	 * @return int|false Number of deleted rows, or false on failure.
	 * @throws \LogicException On an unexpected template.
	 */
	public function query( $prepared ) {
		$this->queries[] = $prepared['query'];
		if ( $this->fail ) {
			return false;
		}

		$args = $prepared['args'];
		switch ( $prepared['query'] ) {
			case 'DELETE FROM %i WHERE %i = %d':
				list( $table, $column, $value ) = $args;
				$keep                           = static function ( $row ) use ( $column, $value ) {
					return (int) $row->$column !== (int) $value;
				};
				break;
			case 'DELETE p FROM %i p INNER JOIN %i t ON p.ticket_type_id = t.id WHERE t.event_date_id = %d':
				list( $table, $types_table, $event_date_id ) = $args;
				$type_ids                                    = $this->ids_where( $types_table, 'event_date_id', $event_date_id );
				$keep                                        = static function ( $row ) use ( $type_ids ) {
					return ! in_array( (int) $row->ticket_type_id, $type_ids, true );
				};
				break;
			default:
				throw new \LogicException( 'Unexpected query: ' . esc_html( $prepared['query'] ) );
		}

		$before                 = count( $this->tables[ $table ] ?? array() );
		$this->tables[ $table ] = array_values( array_filter( $this->tables[ $table ] ?? array(), $keep ) );

		return $before - count( $this->tables[ $table ] );
	}

	/**
	 * Resolve a SELECT template.
	 *
	 * @param array $prepared Value returned by prepare().
	 * @return object[]|null Matching rows, or null on failure.
	 * @throws \LogicException On an unexpected template.
	 */
	private function select( $prepared ) {
		$this->queries[] = $prepared['query'];
		if ( $this->fail ) {
			return null;
		}

		$args = $prepared['args'];
		switch ( $prepared['query'] ) {
			case 'SELECT * FROM %i WHERE id = %d LIMIT 1':
				return $this->where( $args[0], array( 'id' => $args[1] ) );
			case 'SELECT * FROM %i WHERE event_date_id = %d ORDER BY sort_order ASC, id ASC':
				$rows = $this->where( $args[0], array( 'event_date_id' => $args[1] ) );
				usort(
					$rows,
					static function ( $a, $b ) {
						return array( (int) $a->sort_order, (int) $a->id ) <=> array( (int) $b->sort_order, (int) $b->id );
					}
				);
				return $rows;
			case 'SELECT * FROM %i WHERE ticket_type_id = %d ORDER BY id ASC':
				return $this->sorted_by_id( $this->where( $args[0], array( 'ticket_type_id' => $args[1] ) ) );
			case 'SELECT * FROM %i WHERE ticket_type_id = %d AND sale_period_id = %d LIMIT 1':
				return $this->where(
					$args[0],
					array(
						'ticket_type_id' => $args[1],
						'sale_period_id' => $args[2],
					)
				);
			case 'SELECT p.* FROM %i p INNER JOIN %i t ON p.ticket_type_id = t.id WHERE t.event_date_id = %d ORDER BY p.id ASC':
				$type_ids = $this->ids_where( $args[1], 'event_date_id', $args[2] );
				return $this->sorted_by_id(
					array_values(
						array_filter(
							$this->tables[ $args[0] ] ?? array(),
							static function ( $row ) use ( $type_ids ) {
								return in_array( (int) $row->ticket_type_id, $type_ids, true );
							}
						)
					)
				);
			default:
				throw new \LogicException( 'Unexpected query: ' . esc_html( $prepared['query'] ) );
		}
	}

	/**
	 * Rows whose integer columns equal the given values.
	 *
	 * @param string            $table      Table.
	 * @param array<string,int> $conditions Column => value.
	 * @return object[]
	 */
	private function where( $table, $conditions ) {
		return array_values(
			array_filter(
				$this->tables[ $table ] ?? array(),
				static function ( $row ) use ( $conditions ) {
					foreach ( $conditions as $column => $value ) {
						if ( (int) $row->$column !== (int) $value ) {
							return false;
						}
					}
					return true;
				}
			)
		);
	}

	/**
	 * IDs of rows whose column equals a value.
	 *
	 * @param string $table  Table.
	 * @param string $column Column.
	 * @param int    $value  Value.
	 * @return int[]
	 */
	private function ids_where( $table, $column, $value ) {
		return array_map(
			static function ( $row ) {
				return (int) $row->id;
			},
			$this->where( $table, array( $column => $value ) )
		);
	}

	/**
	 * Sort rows by ID.
	 *
	 * @param object[] $rows Rows.
	 * @return object[]
	 */
	private function sorted_by_id( $rows ) {
		usort(
			$rows,
			static function ( $a, $b ) {
				return (int) $a->id <=> (int) $b->id;
			}
		);
		return $rows;
	}
}

/**
 * Tests for the ticket models' shared database operations.
 */
class TicketModelsDatabaseTest extends TestCase {

	const TYPES   = 'wp_fair_events_ticket_types';
	const PERIODS = 'wp_fair_events_ticket_sale_periods';
	const PRICES  = 'wp_fair_events_ticket_prices';
	const OPTIONS = 'wp_fair_events_ticket_options';

	/**
	 * The bootstrap's $wpdb, restored after each test.
	 *
	 * @var object
	 */
	private $original_wpdb;

	/**
	 * The test double.
	 *
	 * @var Ticket_Models_Test_WPDB
	 */
	private $wpdb;

	/**
	 * Install the double, seeded with two event dates' configuration.
	 *
	 * Event date 10 holds types 1 and 2 (tied sort order, inserted out of ID
	 * order), periods 5 and 6, prices 21–24 and options 31–33. Event date 20
	 * holds type 3, period 7, price 25 and option 34.
	 */
	protected function setUp(): void {
		parent::setUp();

		$this->original_wpdb = $GLOBALS['wpdb'];
		$this->wpdb          = new Ticket_Models_Test_WPDB();
		$GLOBALS['wpdb']     = $this->wpdb;

		$stamp = array(
			'created_at' => '2026-01-01 10:00:00',
			'updated_at' => '2026-01-02 10:00:00',
		);

		$this->wpdb->tables = array(
			self::TYPES   => array(
				$this->row(
					$stamp,
					array(
						'id'                 => '2',
						'event_date_id'      => '10',
						'name'               => 'Reduced',
						'capacity'           => null,
						'activities_enabled' => '0',
						'minimum_activities' => '0',
						'maximum_activities' => null,
						'disable_at'         => null,
						'recurrence_scope'   => 'multiple_instances',
						'minimum_instances'  => '2',
						'disabled'           => '1',
						'sort_order'         => '0',
					)
				),
				$this->row(
					$stamp,
					array(
						'id'                 => '1',
						'event_date_id'      => '10',
						'name'               => 'Standard',
						'capacity'           => '50',
						'activities_enabled' => '1',
						'minimum_activities' => '1',
						'maximum_activities' => '3',
						'disable_at'         => '2026-06-01 00:00:00',
						'recurrence_scope'   => 'single_instance',
						'minimum_instances'  => '0',
						'disabled'           => '0',
						'sort_order'         => '0',
					)
				),
				$this->row(
					$stamp,
					array(
						'id'                 => '3',
						'event_date_id'      => '20',
						'name'               => 'Other date',
						'capacity'           => '5',
						'activities_enabled' => '1',
						'minimum_activities' => '0',
						'maximum_activities' => null,
						'disable_at'         => null,
						'recurrence_scope'   => 'whole_series',
						'minimum_instances'  => '0',
						'disabled'           => '0',
						'sort_order'         => '1',
					)
				),
			),
			self::PERIODS => array(
				$this->row( $stamp, $this->period( '6', '10', 'Regular', '1' ) ),
				$this->row( $stamp, $this->period( '5', '10', 'Early bird', '0' ) ),
				$this->row( $stamp, $this->period( '7', '20', 'Other date', '0' ) ),
			),
			self::PRICES  => array(
				$this->row( $stamp, $this->price( '22', '1', '6', '25.00', null ) ),
				$this->row( $stamp, $this->price( '21', '1', '5', '19.50', '10' ) ),
				$this->row( $stamp, $this->price( '23', '2', '5', '12.00', null ) ),
				$this->row( $stamp, $this->price( '24', '2', '6', '15.00', '4' ) ),
				$this->row( $stamp, $this->price( '25', '3', '7', '30.00', null ) ),
			),
			self::OPTIONS => array(
				$this->row( $stamp, $this->option( '33', '10', 'Dinner', null, '20.00', null, null, '0', '2' ) ),
				$this->row( $stamp, $this->option( '32', '10', 'Lunch', 'L', '10.00', '8.00', '30', '1', '1' ) ),
				$this->row( $stamp, $this->option( '31', '10', 'Breakfast', null, '5.00', null, null, '0', '1' ) ),
				$this->row( $stamp, $this->option( '34', '20', 'Other date', null, '1.00', null, null, '0', '0' ) ),
			),
		);
	}

	/**
	 * Restore the bootstrap's $wpdb.
	 */
	protected function tearDown(): void {
		$GLOBALS['wpdb'] = $this->original_wpdb;
		parent::tearDown();
	}

	/**
	 * Build a row object.
	 *
	 * @param array $stamp  Timestamps.
	 * @param array $fields Fields.
	 * @return object
	 */
	private function row( $stamp, $fields ) {
		return (object) array_merge( $fields, $stamp );
	}

	/**
	 * Sale period fields.
	 *
	 * @param string $id            ID.
	 * @param string $event_date_id Event date ID.
	 * @param string $name          Name.
	 * @param string $sort_order    Sort order.
	 * @return array
	 */
	private function period( $id, $event_date_id, $name, $sort_order ) {
		return array(
			'id'            => $id,
			'event_date_id' => $event_date_id,
			'name'          => $name,
			'sale_start'    => '2026-01-0' . $id . ' 00:00:00',
			'sale_end'      => null,
			'sort_order'    => $sort_order,
		);
	}

	/**
	 * Price fields.
	 *
	 * @param string      $id             ID.
	 * @param string      $ticket_type_id Ticket type ID.
	 * @param string      $sale_period_id Sale period ID.
	 * @param string      $price          Price.
	 * @param string|null $capacity       Capacity.
	 * @return array
	 */
	private function price( $id, $ticket_type_id, $sale_period_id, $price, $capacity ) {
		return array(
			'id'             => $id,
			'ticket_type_id' => $ticket_type_id,
			'sale_period_id' => $sale_period_id,
			'price'          => $price,
			'capacity'       => $capacity,
		);
	}

	/**
	 * Option fields.
	 *
	 * @param string      $id               ID.
	 * @param string      $event_date_id    Event date ID.
	 * @param string      $name             Name.
	 * @param string|null $short_name       Short name.
	 * @param string      $price            Price.
	 * @param string|null $discounted_price Discounted price.
	 * @param string|null $capacity         Capacity.
	 * @param string      $derive           Derive price from sale period.
	 * @param string      $sort_order       Sort order.
	 * @return array
	 */
	private function option( $id, $event_date_id, $name, $short_name, $price, $discounted_price, $capacity, $derive, $sort_order ) {
		return array(
			'id'                            => $id,
			'event_date_id'                 => $event_date_id,
			'name'                          => $name,
			'short_name'                    => $short_name,
			'price'                         => $price,
			'discounted_price'              => $discounted_price,
			'capacity'                      => $capacity,
			'derive_price_from_sale_period' => $derive,
			'sort_order'                    => $sort_order,
		);
	}

	/**
	 * IDs remaining in a table, sorted.
	 *
	 * @param string $table Table.
	 * @return int[]
	 */
	private function remaining_ids( $table ) {
		$ids = array_map(
			static function ( $row ) {
				return (int) $row->id;
			},
			$this->wpdb->tables[ $table ]
		);
		sort( $ids );
		return $ids;
	}

	/**
	 * IDs of model objects, in order.
	 *
	 * @param object[] $items Model objects.
	 * @return int[]
	 */
	private function ids( $items ) {
		return array_map(
			static function ( $item ) {
				return $item->id;
			},
			$items
		);
	}

	/**
	 * Ticket type lookups hydrate every field with its cast.
	 */
	public function test_ticket_type_lookups() {
		$type = TicketType::get_by_id( 1 );

		$this->assertInstanceOf( TicketType::class, $type );
		$this->assertSame(
			array(
				'id'                 => 1,
				'event_date_id'      => 10,
				'name'               => 'Standard',
				'capacity'           => 50,
				'activities_enabled' => true,
				'minimum_activities' => 1,
				'maximum_activities' => 3,
				'disable_at'         => '2026-06-01 00:00:00',
				'recurrence_scope'   => 'single_instance',
				'minimum_instances'  => 0,
				'disabled'           => false,
				'kind'               => 'standard',
				'sort_order'         => 0,
				'created_at'         => '2026-01-01 10:00:00',
				'updated_at'         => '2026-01-02 10:00:00',
			),
			$type->to_array()
		);

		$reduced = TicketType::get_by_id( 2 );
		$this->assertNull( $reduced->capacity );
		$this->assertNull( $reduced->maximum_activities );
		$this->assertNull( $reduced->disable_at );
		$this->assertFalse( $reduced->activities_enabled );
		$this->assertTrue( $reduced->disabled );
		$this->assertSame( 2, $reduced->minimum_instances );

		$this->assertNull( TicketType::get_by_id( 999 ) );

		$list = TicketType::get_all_by_event_date_id( 10 );
		$this->assertContainsOnlyInstancesOf( TicketType::class, $list );
		$this->assertSame( array( 1, 2 ), $this->ids( $list ), 'Tied sort order falls back to ID.' );
		$this->assertSame( array(), TicketType::get_all_by_event_date_id( 999 ) );
	}

	/**
	 * Sale period lookups.
	 */
	public function test_sale_period_lookups() {
		$period = TicketSalePeriod::get_by_id( 5 );

		$this->assertInstanceOf( TicketSalePeriod::class, $period );
		$this->assertSame( 5, $period->id );
		$this->assertSame( 10, $period->event_date_id );
		$this->assertSame( 'Early bird', $period->name );
		$this->assertSame( '2026-01-05 00:00:00', $period->sale_start );
		$this->assertNull( $period->sale_end );
		$this->assertSame( 0, $period->sort_order );

		$this->assertNull( TicketSalePeriod::get_by_id( 999 ) );
		$this->assertSame( array( 5, 6 ), $this->ids( TicketSalePeriod::get_all_by_event_date_id( 10 ) ) );
		$this->assertSame( array(), TicketSalePeriod::get_all_by_event_date_id( 999 ) );
	}

	/**
	 * Price lookups, including the model's own queries.
	 */
	public function test_price_lookups() {
		$price = TicketPrice::get_by_id( 21 );

		$this->assertInstanceOf( TicketPrice::class, $price );
		$this->assertSame( 1, $price->ticket_type_id );
		$this->assertSame( 5, $price->sale_period_id );
		$this->assertSame( 19.5, $price->price );
		$this->assertSame( 10, $price->capacity );
		$this->assertNull( TicketPrice::get_by_id( 22 )->capacity );
		$this->assertNull( TicketPrice::get_by_id( 999 ) );

		$this->assertSame( 23, TicketPrice::get_by_type_and_period( 2, 5 )->id );
		$this->assertNull( TicketPrice::get_by_type_and_period( 3, 5 ) );

		$this->assertSame( array( 21, 22 ), $this->ids( TicketPrice::get_all_by_ticket_type_id( 1 ) ) );
		$this->assertSame( array(), TicketPrice::get_all_by_ticket_type_id( 999 ) );

		$this->assertSame( array( 21, 22, 23, 24 ), $this->ids( TicketPrice::get_all_by_event_date_id( 10 ) ) );
		$this->assertSame( array(), TicketPrice::get_all_by_event_date_id( 999 ) );
	}

	/**
	 * Option lookups.
	 */
	public function test_option_lookups() {
		$lunch = TicketOption::get_by_id( 32 );

		$this->assertInstanceOf( TicketOption::class, $lunch );
		$this->assertSame( 'L', $lunch->short_name );
		$this->assertSame( 10.0, $lunch->price );
		$this->assertSame( 8.0, $lunch->discounted_price );
		$this->assertSame( 30, $lunch->capacity );
		$this->assertTrue( $lunch->derive_price_from_sale_period );

		$dinner = TicketOption::get_by_id( 33 );
		$this->assertNull( $dinner->short_name );
		$this->assertNull( $dinner->discounted_price );
		$this->assertNull( $dinner->capacity );
		$this->assertFalse( $dinner->derive_price_from_sale_period );

		$this->assertNull( TicketOption::get_by_id( 999 ) );
		$this->assertSame( array( 31, 32, 33 ), $this->ids( TicketOption::get_all_by_event_date_id( 10 ) ) );
		$this->assertSame( array(), TicketOption::get_all_by_event_date_id( 999 ) );
	}

	/**
	 * Database read failures look like missing records.
	 */
	public function test_read_failures_return_null_and_empty_lists() {
		$this->wpdb->fail = true;

		$this->assertNull( TicketType::get_by_id( 1 ) );
		$this->assertSame( array(), TicketType::get_all_by_event_date_id( 10 ) );
		$this->assertNull( TicketSalePeriod::get_by_id( 5 ) );
		$this->assertSame( array(), TicketSalePeriod::get_all_by_event_date_id( 10 ) );
		$this->assertNull( TicketPrice::get_by_id( 21 ) );
		$this->assertNull( TicketOption::get_by_id( 31 ) );
		$this->assertSame( array(), TicketOption::get_all_by_event_date_id( 10 ) );
	}

	/**
	 * Deleting by ID removes only that row; repeating it still succeeds.
	 */
	public function test_delete_by_id() {
		$this->assertTrue( TicketType::delete( 2 ) );
		$this->assertSame( array( 1, 3 ), $this->remaining_ids( self::TYPES ) );
		$this->assertTrue( TicketType::delete( 2 ), 'A deletion matching zero rows succeeds.' );

		$this->assertTrue( TicketSalePeriod::delete( 6 ) );
		$this->assertSame( array( 5, 7 ), $this->remaining_ids( self::PERIODS ) );

		// Prices 23 and 24 of type 2 and period 6 stay: price cleanup is the callers' job.
		$this->assertTrue( TicketPrice::delete( 22 ) );
		$this->assertSame( array( 21, 23, 24, 25 ), $this->remaining_ids( self::PRICES ) );
	}

	/**
	 * Event-date deletion is scoped to that date.
	 */
	public function test_delete_by_event_date_id() {
		$this->assertTrue( TicketType::delete_by_event_date_id( 10 ) );
		$this->assertSame( array( 3 ), $this->remaining_ids( self::TYPES ) );

		$this->assertTrue( TicketSalePeriod::delete_by_event_date_id( 10 ) );
		$this->assertSame( array( 7 ), $this->remaining_ids( self::PERIODS ) );

		$this->assertTrue( TicketOption::delete_by_event_date_id( 10 ) );
		$this->assertSame( array( 34 ), $this->remaining_ids( self::OPTIONS ) );
		$this->assertTrue( TicketOption::delete_by_event_date_id( 10 ), 'A deletion matching zero rows succeeds.' );

		$this->assertSame(
			array( 'DELETE FROM %i WHERE %i = %d' ),
			array_values( array_unique( $this->wpdb->queries ) )
		);
	}

	/**
	 * Price deletion by event date follows the ticket-type join.
	 */
	public function test_price_delete_by_event_date_follows_ticket_types() {
		TicketPrice::delete_by_event_date_id( 10 );

		$this->assertSame(
			array( 'DELETE p FROM %i p INNER JOIN %i t ON p.ticket_type_id = t.id WHERE t.event_date_id = %d' ),
			$this->wpdb->queries
		);
		$this->assertSame( array( 25 ), $this->remaining_ids( self::PRICES ) );
		$this->assertSame( array( 1, 2, 3 ), $this->remaining_ids( self::TYPES ) );
	}

	/**
	 * Price deletion by ticket type or sale period.
	 */
	public function test_price_delete_by_type_and_period() {
		$this->assertTrue( TicketPrice::delete_by_ticket_type_id( 1 ) );
		$this->assertSame( array( 23, 24, 25 ), $this->remaining_ids( self::PRICES ) );

		$this->assertTrue( TicketPrice::delete_by_sale_period_id( 5 ) );
		$this->assertSame( array( 24, 25 ), $this->remaining_ids( self::PRICES ) );
		$this->assertTrue( TicketPrice::delete_by_sale_period_id( 5 ) );
	}

	/**
	 * A database failure makes boolean deletions return false.
	 */
	public function test_delete_failures_return_false() {
		$this->wpdb->fail = true;

		$this->assertFalse( TicketType::delete( 1 ) );
		$this->assertFalse( TicketType::delete_by_event_date_id( 10 ) );
		$this->assertFalse( TicketSalePeriod::delete( 5 ) );
		$this->assertFalse( TicketSalePeriod::delete_by_event_date_id( 10 ) );
		$this->assertFalse( TicketPrice::delete( 21 ) );
		$this->assertFalse( TicketPrice::delete_by_ticket_type_id( 1 ) );
		$this->assertFalse( TicketPrice::delete_by_sale_period_id( 5 ) );
		$this->assertFalse( TicketOption::delete_by_event_date_id( 10 ) );

		$this->assertSame( array( 1, 2, 3 ), $this->remaining_ids( self::TYPES ) );
	}
}
