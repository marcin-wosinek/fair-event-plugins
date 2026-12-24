<?php
/**
 * Partial updates, readback and scoped deletion for ticket types and sale
 * periods, exercised through the models' public methods.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests;

// phpcs:disable Generic.Files.OneObjectStructurePerFile.MultipleFound
// phpcs:disable WordPress.WP.GlobalVariablesOverride.Prohibited

use FairEvents\Models\TicketSalePeriod;
use FairEvents\Models\TicketType;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * In-memory $wpdb double for the two ticket record tables. Like wpdb, it
 * stores strings or null and reports the number of rows actually changed.
 */
class Ticket_Record_Test_WPDB {

	/**
	 * Table prefix.
	 *
	 * @var string
	 */
	public $prefix = 'wp_';

	/**
	 * Rows per table, keyed by ID.
	 *
	 * @var array<string, array<int, array<string, string|null>>>
	 */
	public $tables = array();

	/**
	 * When true, writes return false and change nothing.
	 *
	 * @var bool
	 */
	public $fail = false;

	/**
	 * Arguments of every update() call.
	 *
	 * @var array[]
	 */
	public $updates = array();

	/**
	 * Capture a query template and its arguments.
	 *
	 * @param string $query   Query template.
	 * @param mixed  ...$args Arguments.
	 * @return array{0: string, 1: array}
	 */
	public function prepare( $query, ...$args ) {
		return array( $query, $args );
	}

	/**
	 * Read one row by ID.
	 *
	 * @param array $prepared Value returned by prepare().
	 * @return object|null
	 * @throws \LogicException On an unexpected template.
	 */
	public function get_row( $prepared ) {
		list( $query, $args ) = $prepared;
		if ( 'SELECT * FROM %i WHERE id = %d LIMIT 1' !== $query ) {
			throw new \LogicException( 'Unexpected row query.' );
		}

		$row = $this->tables[ $args[0] ][ (int) $args[1] ] ?? null;
		return null === $row ? null : (object) $row;
	}

	/**
	 * Read the rows of an event date.
	 *
	 * @param array $prepared Value returned by prepare().
	 * @return object[]
	 * @throws \LogicException On an unexpected template.
	 */
	public function get_results( $prepared ) {
		list( $query, $args ) = $prepared;
		if ( 'SELECT * FROM %i WHERE event_date_id = %d ORDER BY sort_order ASC, id ASC' !== $query ) {
			throw new \LogicException( 'Unexpected list query.' );
		}

		$rows = array();
		foreach ( $this->tables[ $args[0] ] as $row ) {
			if ( (int) $row['event_date_id'] === (int) $args[1] ) {
				$rows[] = (object) $row;
			}
		}
		usort(
			$rows,
			static function ( $a, $b ) {
				return array( (int) $a->sort_order, (int) $a->id ) <=> array( (int) $b->sort_order, (int) $b->id );
			}
		);

		return $rows;
	}

	/**
	 * Update one row by ID.
	 *
	 * @param string   $table        Table.
	 * @param array    $data         Column => value.
	 * @param array    $where        Row selector.
	 * @param string[] $format       Value formats.
	 * @param string[] $where_format Selector formats.
	 * @return int|false Number of changed rows, or false on failure.
	 */
	public function update( $table, $data, $where, $format, $where_format ) {
		$this->updates[] = array(
			'table'        => $table,
			'data'         => $data,
			'where'        => $where,
			'format'       => $format,
			'where_format' => $where_format,
		);
		if ( $this->fail ) {
			return false;
		}

		$id = (int) $where['id'];
		if ( ! isset( $this->tables[ $table ][ $id ] ) ) {
			return 0;
		}

		$row     = $this->tables[ $table ][ $id ];
		$formats = array_combine( array_keys( $data ), $format );
		foreach ( $data as $column => $value ) {
			if ( null !== $value ) {
				$value = '%d' === $formats[ $column ] ? (string) (int) $value : (string) $value;
			}
			$row[ $column ] = $value;
		}

		$changed                       = $row !== $this->tables[ $table ][ $id ];
		$this->tables[ $table ][ $id ] = $row;

		return $changed ? 1 : 0;
	}

	/**
	 * Run a scoped deletion.
	 *
	 * @param array $prepared Value returned by prepare().
	 * @return int|false Number of deleted rows, or false on failure.
	 * @throws \LogicException On an unexpected template.
	 */
	public function query( $prepared ) {
		list( $query, $args ) = $prepared;
		if ( 'DELETE FROM %i WHERE %i = %d' !== $query ) {
			throw new \LogicException( 'Unexpected write query.' );
		}
		if ( $this->fail ) {
			return false;
		}

		list( $table, $column, $value ) = $args;
		$before                         = count( $this->tables[ $table ] );
		$this->tables[ $table ]         = array_filter(
			$this->tables[ $table ],
			static function ( $row ) use ( $column, $value ) {
				return (int) $row[ $column ] !== (int) $value;
			}
		);

		return $before - count( $this->tables[ $table ] );
	}
}

/**
 * Tests for the persistence rules shared by both ticket record models, and
 * for the field rules each keeps to itself.
 */
class TicketRecordPersistenceTest extends TestCase {

	const TYPES   = 'wp_fair_events_ticket_types';
	const PERIODS = 'wp_fair_events_ticket_sale_periods';

	/**
	 * The bootstrap's $wpdb, restored after each test.
	 *
	 * @var object
	 */
	private $original_wpdb;

	/**
	 * The test double.
	 *
	 * @var Ticket_Record_Test_WPDB
	 */
	private $wpdb;

	/**
	 * Seed both tables with the same IDs: 1–3 on event date 10, 4 on date 20.
	 */
	protected function setUp(): void {
		parent::setUp();

		$this->original_wpdb = $GLOBALS['wpdb'];
		$this->wpdb          = new Ticket_Record_Test_WPDB();
		$GLOBALS['wpdb']     = $this->wpdb;

		foreach ( array( 1, 2, 3, 4 ) as $id ) {
			$common = array(
				'id'            => (string) $id,
				'event_date_id' => 4 === $id ? '20' : '10',
				'name'          => 'Record ' . $id,
				'sort_order'    => (string) $id,
				'created_at'    => '2026-01-01 10:00:00',
				'updated_at'    => '2026-01-02 10:00:00',
			);

			$this->wpdb->tables[ self::TYPES ][ $id ]   = $common + array(
				'capacity'           => '50',
				'activities_enabled' => '1',
				'minimum_activities' => '1',
				'maximum_activities' => '3',
				'disable_at'         => '2026-06-01 00:00:00',
				'recurrence_scope'   => 'whole_series',
				'minimum_instances'  => '2',
				'disabled'           => '0',
				'kind'               => 'a_la_carta',
			);
			$this->wpdb->tables[ self::PERIODS ][ $id ] = $common + array(
				'sale_start' => '2026-02-01 00:00:00',
				'sale_end'   => '2026-03-01 00:00:00',
			);
		}
	}

	/**
	 * Restore the bootstrap's $wpdb.
	 */
	protected function tearDown(): void {
		$GLOBALS['wpdb'] = $this->original_wpdb;
		parent::tearDown();
	}

	/**
	 * Both record kinds.
	 *
	 * @return array<string, array{0: string}>
	 */
	public static function models() {
		return array(
			'ticket type' => array( TicketType::class ),
			'sale period' => array( TicketSalePeriod::class ),
		);
	}

	/**
	 * A model's own table, then the other kind's table.
	 *
	 * @param string $model Model class.
	 * @return string[]
	 */
	private function tables_for( $model ) {
		return TicketType::class === $model
			? array( self::TYPES, self::PERIODS )
			: array( self::PERIODS, self::TYPES );
	}

	/**
	 * IDs of an event date's records, in display order.
	 *
	 * @param string $model         Model class.
	 * @param int    $event_date_id Event date ID.
	 * @return int[]
	 */
	private function ids( $model, $event_date_id ) {
		return array_map(
			static function ( $item ) {
				return $item->id;
			},
			$model::get_all_by_event_date_id( $event_date_id )
		);
	}

	/**
	 * A partial update changes only the given fields, and zero is a sort order.
	 *
	 * @param string $model Model class.
	 */
	#[DataProvider( 'models' )]
	public function test_partial_update_preserves_omitted_fields( $model ) {
		list( $table, $other_table ) = $this->tables_for( $model );

		$before = $model::get_by_id( 3 )->to_array();
		$others = $this->wpdb->tables[ $other_table ];

		$this->assertTrue( $model::update( 3, array( 'sort_order' => 0 ) ) );

		$after = $model::get_by_id( 3 );
		$this->assertInstanceOf( $model, $after );
		$this->assertSame( array_merge( $before, array( 'sort_order' => 0 ) ), $after->to_array() );
		$this->assertSame( array( 3, 1, 2 ), $this->ids( $model, 10 ) );

		$this->assertTrue( $model::update( 3, array( 'name' => 'Renamed' ) ) );
		$this->assertSame( 'Renamed', $model::get_all_by_event_date_id( 10 )[0]->name );
		$this->assertSame( 0, $model::get_by_id( 3 )->sort_order );

		$this->assertSame( $others, $this->wpdb->tables[ $other_table ] );
		$this->assertSame(
			array(
				'table'        => $table,
				'data'         => array( 'sort_order' => 0 ),
				'where'        => array( 'id' => 3 ),
				'format'       => array( '%d' ),
				'where_format' => array( '%d' ),
			),
			$this->wpdb->updates[0]
		);
	}

	/**
	 * Saving unchanged values affects zero rows and still succeeds.
	 *
	 * @param string $model Model class.
	 */
	#[DataProvider( 'models' )]
	public function test_unchanged_update_succeeds( $model ) {
		$data = array(
			'name'       => 'Same',
			'sort_order' => 5,
		);

		$this->assertTrue( $model::update( 1, $data ) );
		$this->assertTrue( $model::update( 1, $data ) );
		$this->assertCount( 2, $this->wpdb->updates );
	}

	/**
	 * Without a supported field nothing is written and the update fails.
	 *
	 * @param string $model Model class.
	 */
	#[DataProvider( 'models' )]
	public function test_update_without_supported_fields_fails( $model ) {
		$this->assertFalse( $model::update( 1, array() ) );
		$this->assertFalse(
			$model::update(
				1,
				array(
					'event_date_id' => 20,
					'unknown'       => 'x',
					'sort_order'    => null,
				)
			)
		);
		$this->assertSame( array(), $this->wpdb->updates );
	}

	/**
	 * A failed write reports failure and leaves the rows as they were.
	 *
	 * @param string $model Model class.
	 */
	#[DataProvider( 'models' )]
	public function test_database_failures_are_reported( $model ) {
		list( $table ) = $this->tables_for( $model );

		$rows             = $this->wpdb->tables[ $table ];
		$this->wpdb->fail = true;

		$this->assertFalse( $model::update( 1, array( 'name' => 'Lost' ) ) );
		$this->assertFalse( $model::delete( 1 ) );
		$this->assertFalse( $model::delete_by_event_date_id( 10 ) );
		$this->assertSame( $rows, $this->wpdb->tables[ $table ] );
	}

	/**
	 * Deletions stay within one ID or event date, and within one table.
	 *
	 * @param string $model Model class.
	 */
	#[DataProvider( 'models' )]
	public function test_deletion_scope( $model ) {
		list( $table, $other_table ) = $this->tables_for( $model );

		$others = $this->wpdb->tables[ $other_table ];

		$this->assertTrue( $model::delete( 2 ) );
		$this->assertNull( $model::get_by_id( 2 ) );
		$this->assertSame( array( 1, 3 ), $this->ids( $model, 10 ) );
		$this->assertTrue( $model::delete( 2 ), 'Deleting a missing record succeeds.' );

		$this->assertTrue( $model::delete_by_event_date_id( 10 ) );
		$this->assertSame( array(), $this->ids( $model, 10 ) );
		$this->assertTrue( $model::delete_by_event_date_id( 10 ), 'Deleting from an empty date succeeds.' );

		$this->assertSame( array( 4 ), array_keys( $this->wpdb->tables[ $table ] ) );
		$this->assertSame( $others, $this->wpdb->tables[ $other_table ] );
	}

	/**
	 * Both ways of clearing a sale date.
	 *
	 * @return array<string, array{0: string|null}>
	 */
	public static function cleared_dates() {
		return array(
			'empty string' => array( '' ),
			'null'         => array( null ),
		);
	}

	/**
	 * An empty string or null clears a sale date.
	 *
	 * @param string|null $cleared Submitted value.
	 */
	#[DataProvider( 'cleared_dates' )]
	public function test_sale_dates_can_be_cleared( $cleared ) {
		$this->assertTrue( TicketSalePeriod::update( 1, array( 'sale_end' => $cleared ) ) );

		$period = TicketSalePeriod::get_by_id( 1 );
		$this->assertNull( $period->sale_end );
		$this->assertSame( '2026-02-01 00:00:00', $period->sale_start );

		$this->assertTrue( TicketSalePeriod::update( 1, array( 'sale_start' => $cleared ) ) );
		$this->assertNull( TicketSalePeriod::get_by_id( 1 )->sale_start );
	}

	/**
	 * A null name clears a sale period's name but is ignored for a ticket type.
	 */
	public function test_null_name_differs_between_models() {
		$this->assertTrue( TicketSalePeriod::update( 1, array( 'name' => null ) ) );
		$this->assertNull( TicketSalePeriod::get_by_id( 1 )->name );

		$this->assertFalse( TicketType::update( 1, array( 'name' => null ) ) );
		$this->assertSame( 'Record 1', TicketType::get_by_id( 1 )->name );
	}

	/**
	 * Ticket type fields are normalized on update and keep their types on read.
	 */
	public function test_ticket_type_fields_round_trip() {
		$this->assertTrue(
			TicketType::update(
				1,
				array(
					'name'               => 'Edited',
					'capacity'           => null,
					'minimum_activities' => -4,
					'activities_enabled' => false,
					'maximum_activities' => null,
					'disable_at'         => null,
					'recurrence_scope'   => 'not-a-scope',
					'minimum_instances'  => '3',
					'disabled'           => true,
					'kind'               => 'standard',
					'sort_order'         => 0,
				)
			)
		);

		$this->assertSame(
			array( '%s', '%d', '%d', '%d', '%d', '%s', '%s', '%d', '%d', '%s', '%d' ),
			$this->wpdb->updates[0]['format']
		);
		$this->assertSame(
			array(
				'id'                 => 1,
				'event_date_id'      => 10,
				'name'               => 'Edited',
				'capacity'           => null,
				'activities_enabled' => false,
				'minimum_activities' => 0,
				'maximum_activities' => null,
				'disable_at'         => null,
				'recurrence_scope'   => 'single_instance',
				'minimum_instances'  => 3,
				'disabled'           => true,
				'kind'               => 'standard',
				'sort_order'         => 0,
				'created_at'         => '2026-01-01 10:00:00',
				'updated_at'         => '2026-01-02 10:00:00',
			),
			TicketType::get_by_id( 1 )->to_array()
		);

		$this->assertFalse( TicketType::update( 1, array( 'kind' => 'not-a-kind' ) ) );
		$this->assertTrue( TicketType::update( 1, array( 'maximum_activities' => 0 ) ) );
		$this->assertSame( 0, TicketType::get_by_id( 1 )->maximum_activities );
	}

	/**
	 * Rows read before later columns existed fall back to the defaults.
	 */
	public function test_older_ticket_type_rows_use_defaults() {
		$row = $this->wpdb->tables[ self::TYPES ][1];
		foreach ( array( 'activities_enabled', 'minimum_activities', 'maximum_activities', 'disable_at', 'recurrence_scope', 'minimum_instances', 'disabled', 'kind' ) as $column ) {
			unset( $row[ $column ] );
		}
		$this->wpdb->tables[ self::TYPES ][1] = $row;

		$type = TicketType::get_by_id( 1 );
		$this->assertSame( 50, $type->capacity );
		$this->assertTrue( $type->activities_enabled );
		$this->assertSame( 0, $type->minimum_activities );
		$this->assertNull( $type->maximum_activities );
		$this->assertNull( $type->disable_at );
		$this->assertSame( 'single_instance', $type->recurrence_scope );
		$this->assertSame( 0, $type->minimum_instances );
		$this->assertFalse( $type->disabled );
		$this->assertSame( 'standard', $type->kind );
	}
}
