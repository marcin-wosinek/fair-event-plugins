<?php
/**
 * TicketEligibility tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

use FairEvents\Services\TicketEligibility;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use WP_Error;

require_once __DIR__ . '/Ticket_Eligibility_Test_WPDB.php';

/**
 * Covers each eligibility rule and the order they apply in, with seeded
 * records and controlled filters. The checkout that calls them is covered
 * by GetTicketsEligibility.api.spec.js.
 */
class TicketEligibilityTest extends TestCase {

	// Series 9100: the master and its dates 9101 and 9102. Date 9200 is
	// another series' and 9300 stands alone.
	private const MASTER = 9100;
	private const CHILD  = 9101;
	private const LATER  = 9102;
	private const OTHER  = 9200;
	private const SINGLE = 9300;

	private const TICKET_TYPE_FILTER = 'fair_events_signup_ticket_type_error';
	private const OPTIONS_FILTER     = 'fair_events_signup_options_error';

	/**
	 * Database double of the current test.
	 *
	 * @var Ticket_Eligibility_Test_WPDB
	 */
	private $db;

	/**
	 * The $wpdb to put back.
	 *
	 * @var object|null
	 */
	private $original_wpdb;

	/** Seed the event dates. */
	protected function setUp(): void {
		$this->original_wpdb = $GLOBALS['wpdb'] ?? null;
		$this->db            = new Ticket_Eligibility_Test_WPDB();
		$GLOBALS['wpdb']     = $this->db; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited

		$this->seed_date( self::MASTER, 'master' );
		$this->seed_date( self::CHILD, 'generated', self::MASTER );
		$this->seed_date( self::LATER, 'generated', self::MASTER );
		$this->seed_date( self::OTHER, 'master' );
		$this->seed_date( self::SINGLE, 'single' );
	}

	/** Restore the globals. */
	protected function tearDown(): void {
		$GLOBALS['wpdb'] = $this->original_wpdb; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		unset( $GLOBALS['_fair_test_filters'][ self::TICKET_TYPE_FILTER ], $GLOBALS['_fair_test_filters'][ self::OPTIONS_FILTER ] );
	}

	/**
	 * Seed an event date row.
	 *
	 * @param int      $id        Event date ID.
	 * @param string   $type      Occurrence type.
	 * @param int|null $master_id Series master.
	 */
	private function seed_date( $id, $type, $master_id = null ) {
		$this->db->seed_row(
			'wp_fair_event_dates',
			$id,
			(object) array(
				'id'              => $id,
				'event_id'        => null,
				'all_day'         => 0,
				'occurrence_type' => $type,
				'master_id'       => $master_id,
				'start_date'      => '2035-05-01',
				'end_date'        => '2035-05-01',
				'start_time'      => null,
				'end_time'        => null,
			)
		);
	}

	/**
	 * Seed ticket type 1.
	 *
	 * @param array $fields Columns that differ from an open type of the series.
	 */
	private function seed_type( array $fields = array() ) {
		$this->db->seed(
			'fair_events_ticket_types',
			$fields + array(
				'id'            => 1,
				'event_date_id' => self::MASTER,
			)
		);
	}

	/**
	 * Seed activities 11 and 12 of the series and 21 of another event.
	 */
	private function seed_options() {
		foreach ( array(
			11 => self::MASTER,
			12 => self::MASTER,
			21 => self::OTHER,
		) as $id => $event_date_id ) {
			$this->db->seed(
				'fair_events_ticket_options',
				array(
					'id'            => $id,
					'event_date_id' => $event_date_id,
				)
			);
		}
	}

	/**
	 * Record the calls of a filter and answer each with a callback.
	 *
	 * @param string   $tag    Filter name.
	 * @param callable $answer Receives the filter's arguments.
	 * @return \ArrayObject Arguments of each call.
	 */
	private function filter( $tag, callable $answer ) {
		$calls                                 = new \ArrayObject();
		$GLOBALS['_fair_test_filters'][ $tag ] = static function ( ...$args ) use ( $calls, $answer ) {
			$calls[] = $args;
			return $answer( ...$args );
		};
		return $calls;
	}

	/**
	 * Assert a refusal.
	 *
	 * @param string $code   Expected code.
	 * @param int    $status Expected HTTP status.
	 * @param mixed  $result Actual result.
	 */
	private function assert_refused( $code, $status, $result ) {
		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( $code, $result->get_error_code() );
		$this->assertSame( array( 'status' => $status ), $result->get_error_data() );
	}

	/**
	 * Check ticket type 1 for a purchase on a date of the series.
	 *
	 * @param int    $event_date_id  Event date being bought.
	 * @param string $quote_revision Quote revision.
	 * @return object|WP_Error
	 */
	private function check_type( $event_date_id = self::CHILD, $quote_revision = '' ) {
		return TicketEligibility::ticket_type( 1, $event_date_id, self::MASTER, $quote_revision, 'token', array( 'context' => 1 ) );
	}

	/**
	 * Submitted selections and the lists they resolve to, or the refusal.
	 *
	 * @return array[]
	 */
	public static function selections() {
		return array(
			'nothing'                     => array( null, null, 2, array( array(), array() ) ),
			'one ticket, cleaned up'      => array( array( '12', 0, 11, 12 ), null, 1, array( array( 12, 11 ) ) ),
			'a list per ticket'           => array(
				array(),
				array(
					'a' => array( 11, 11 ),
					'b' => array(),
				),
				2,
				array( array( 11 ), array() ),
			),
			'empty single list with both' => array( array( 0 ), array( array( 11 ) ), 1, array( array( 11 ) ) ),
			'both, before the count'      => array( array( 11 ), array( array( 11 ) ), 2, 'ambiguous_activity_selection' ),
			'too few lists'               => array( null, array( array( 11 ) ), 2, 'activity_selection_mismatch' ),
			'too many lists'              => array( null, array( array(), array() ), 1, 'activity_selection_mismatch' ),
			'one list, several tickets'   => array( array( 11 ), null, 2, 'activity_selection_mismatch' ),
		);
	}

	/**
	 * Submitted activities become one clean list per ticket, or are refused.
	 *
	 * @param mixed        $single   Submitted single list.
	 * @param mixed        $units    Submitted lists per ticket.
	 * @param int          $quantity Tickets bought.
	 * @param array|string $expected Lists, or an error code.
	 */
	#[DataProvider( 'selections' )]
	public function test_unit_option_ids( $single, $units, $quantity, $expected ) {
		$result = TicketEligibility::unit_option_ids( $single, $units, $quantity );

		if ( is_string( $expected ) ) {
			$this->assert_refused( $expected, 400, $result );
			return;
		}
		$this->assertSame( $expected, $result );
	}

	/** A type of the date itself or of its master is returned after the filter allowed it. */
	public function test_ticket_type_is_returned_for_its_own_date_and_series() {
		$this->seed_type();
		$calls = $this->filter( self::TICKET_TYPE_FILTER, static fn() => null );

		$this->assertSame( 1, $this->check_type()->id );
		$this->assertSame( 1, TicketEligibility::ticket_type( 1, self::MASTER, self::OTHER, '', '', array() )->id );
		$this->assertSame( array( null, 1, self::CHILD, 'token', array( 'context' => 1 ) ), $calls[0] );
	}

	/** A missing type and one of another event are refused alike, before the disabled state. */
	public function test_ticket_type_must_belong_to_the_event() {
		$this->assert_refused( 'invalid_ticket_type', 400, $this->check_type() );

		$this->seed_type(
			array(
				'event_date_id' => self::OTHER,
				'disabled'      => 1,
			)
		);
		$this->assert_refused( 'invalid_ticket_type', 400, $this->check_type() );
	}

	/** Disabled wins over the restriction, and unverifiable groups over the filter. */
	public function test_ticket_type_refusals_keep_their_order() {
		$calls = $this->filter( self::TICKET_TYPE_FILTER, static fn() => new WP_Error( 'filtered', '', array( 'status' => 403 ) ) );
		$this->db->seed_col( 'wp_fair_events_ticket_type_group_restrictions', 1, array( 5 ) );

		$this->seed_type( array( 'disabled' => 1 ) );
		$this->assert_refused( 'ticket_type_disabled', 409, $this->check_type() );

		$this->seed_type();
		$this->assert_refused( 'ticket_type_restricted', 403, $this->check_type() );
		$this->assertCount( 0, $calls );

		$this->db->seed_col( 'wp_fair_events_ticket_type_group_restrictions', 1, array() );
		$this->seed_type( array( 'kind' => 'a_la_carta' ) );
		$this->assert_refused( 'filtered', 403, $this->check_type() );
		$this->assertCount( 1, $calls );
	}

	/** An A la carta ticket needs a single-date scope and a price. */
	public function test_a_la_carta_ticket_must_be_on_sale() {
		$this->seed_type( array( 'kind' => 'a_la_carta' ) );
		$this->assert_refused( 'ticket_type_unavailable', 409, $this->check_type() );

		$this->seed_a_la_carta_price();
		$this->seed_type(
			array(
				'kind'             => 'a_la_carta',
				'recurrence_scope' => 'whole_series',
			)
		);
		$this->assert_refused( 'ticket_type_unavailable', 409, $this->check_type() );
	}

	/** A changed quote is answered with the current one, which then sells the ticket. */
	public function test_a_la_carta_quote_must_be_current() {
		$this->seed_type( array( 'kind' => 'a_la_carta' ) );
		$this->seed_a_la_carta_price();

		$error = $this->check_type( self::CHILD, 'stale' );
		$this->assertSame( 'quote_changed', $error->get_error_code() );
		$data = $error->get_error_data();
		$this->assertSame( 409, $data['status'] );
		$this->assertSame( array( 'ticket_type_id', 'revision', 'base_price', 'activities' ), array_keys( $data['quote'] ) );
		$this->assertSame( 1, $data['quote']['ticket_type_id'] );
		$this->assertSame( '10.00', $data['quote']['base_price'] );

		$this->assertSame( 1, $this->check_type( self::CHILD, $data['quote']['revision'] )->id );
	}

	/** Seed an open sale period with a base price of 10 for ticket type 1. */
	private function seed_a_la_carta_price() {
		$this->db->seed(
			'fair_events_ticket_sale_periods',
			array(
				'id'            => 3,
				'event_date_id' => self::MASTER,
				'sale_start'    => '2020-01-01 00:00:00',
				'sale_end'      => '2099-01-01 00:00:00',
			)
		);
		$this->db->seed_row(
			'wp_fair_events_ticket_prices',
			1,
			(object) array(
				'id'             => 7,
				'ticket_type_id' => 1,
				'sale_period_id' => 3,
				'price'          => 10,
				'capacity'       => null,
				'created_at'     => '2026-01-01 00:00:00',
				'updated_at'     => '2026-01-01 00:00:00',
			)
		);
	}

	/** Dates come back once each, in the submitted order, with the series master. */
	public function test_occurrences_keep_the_submitted_order() {
		$type   = (object) array( 'minimum_instances' => 2 );
		$result = TicketEligibility::occurrences( $type, array( '9102', self::MASTER, 0, self::LATER ), self::CHILD );

		$this->assertSame( self::MASTER, $result['series_master_id'] );
		$this->assertSame( array( self::LATER, self::MASTER ), array_column( $result['occurrences'], 'id' ) );
	}

	/**
	 * Submitted dates, the page they were sent from, the minimum and the refusal.
	 *
	 * @return array[]
	 */
	public static function refused_occurrences() {
		return array(
			'none, before the page'             => array( null, self::SINGLE, 1, 'no_occurrences_selected' ),
			'only empty IDs'                    => array( array( 0, '' ), self::CHILD, 1, 'no_occurrences_selected' ),
			'a page outside a series'           => array( array( self::OTHER ), self::SINGLE, 1, 'invalid_ticket_type' ),
			'a missing date'                    => array( array( self::CHILD, 9999 ), self::MASTER, 1, 'invalid_occurrence' ),
			'a foreign date before the minimum' => array( array( self::OTHER ), self::MASTER, 2, 'invalid_occurrence' ),
			'a date outside any series'         => array( array( self::SINGLE ), self::MASTER, 1, 'invalid_occurrence' ),
			'a repeated date'                   => array( array( self::CHILD, self::CHILD ), self::MASTER, 2, 'minimum_instances_not_met' ),
		);
	}

	/**
	 * Invalid dates are refused in a fixed order.
	 *
	 * @param mixed  $ids     Submitted IDs.
	 * @param int    $page_id Event date of the page.
	 * @param int    $minimum Minimum number of dates.
	 * @param string $code    Expected error code.
	 */
	#[DataProvider( 'refused_occurrences' )]
	public function test_occurrences_are_refused( $ids, $page_id, $minimum, $code ) {
		$this->assert_refused( $code, 400, TicketEligibility::occurrences( (object) array( 'minimum_instances' => $minimum ), $ids, $page_id ) );
	}

	/** An unset minimum still means one date, and the message names the minimum. */
	public function test_occurrence_minimum() {
		$result = TicketEligibility::occurrences( (object) array( 'minimum_instances' => 0 ), array( self::CHILD ), self::MASTER );
		$this->assertCount( 1, $result['occurrences'] );

		$error = TicketEligibility::occurrences( (object) array( 'minimum_instances' => 3 ), array( self::CHILD ), self::MASTER );
		$this->assertSame( 'Please select at least 3 occurrences.', $error->get_error_message() );
	}

	/** Only a master and its generated dates belong to a series. */
	public function test_series_master_id() {
		$this->assertSame( self::MASTER, TicketEligibility::series_master_id( self::MASTER ) );
		$this->assertSame( self::MASTER, TicketEligibility::series_master_id( self::LATER ) );
		$this->assertNull( TicketEligibility::series_master_id( self::SINGLE ) );
		$this->assertNull( TicketEligibility::series_master_id( 9999 ) );
		$this->assertNull( TicketEligibility::series_master_id( 0 ) );
	}

	/** A null price is unavailable; a zero one is free. */
	public function test_price_error() {
		$this->assert_refused( 'ticket_type_unavailable', 409, TicketEligibility::price_error( null ) );
		$this->assertNull( TicketEligibility::price_error( 0.0 ) );
		$this->assertNull( TicketEligibility::price_error( 12.5 ) );
	}

	/** Activities load per ticket, and each distinct selection is validated once. */
	public function test_unit_options_validate_distinct_selections() {
		$this->seed_type();
		$this->seed_options();
		$calls = $this->filter( self::OPTIONS_FILTER, static fn( $error ) => $error );

		$result = TicketEligibility::unit_options( array( array( 12, 11 ), array(), array( 12, 11 ) ), self::MASTER, 1, self::CHILD, 'token', array( 'context' => 1 ) );

		$this->assertSame(
			array( array( 12, 11 ), array(), array( 12, 11 ) ),
			array_map( static fn( $options ) => array_column( $options, 'id' ), $result )
		);
		$this->assertSame(
			array(
				array( null, array( 12, 11 ), self::MASTER, 1, 'token', self::CHILD, array( 'context' => 1 ) ),
				array( null, array(), self::MASTER, 1, 'token', self::CHILD, array( 'context' => 1 ) ),
			),
			$calls->getArrayCopy()
		);
	}

	/** An unknown activity on any ticket is refused before any selection is validated. */
	public function test_unknown_activity_wins_over_the_activity_rule() {
		$this->seed_type( array( 'activities_enabled' => 0 ) );
		$this->seed_options();
		$calls = $this->filter( self::OPTIONS_FILTER, static fn( $error ) => $error );

		$this->assert_refused( 'invalid_ticket_option', 400, TicketEligibility::unit_options( array( array( 11 ), array( 21 ) ), self::MASTER, 1, self::CHILD, '', array() ) );
		$this->assertCount( 0, $calls );
	}

	/** The first failing selection ends validation; the filter sees and may replace its error. */
	public function test_first_failing_selection_is_returned() {
		$this->seed_type(
			array(
				'minimum_activities' => 1,
				'maximum_activities' => 1,
			)
		);
		$this->seed_options();

		$calls  = $this->filter( self::OPTIONS_FILTER, static fn( $error ) => $error );
		$result = TicketEligibility::unit_options( array( array( 11 ), array(), array( 11, 12 ) ), self::MASTER, 1, self::CHILD, '', array() );
		$this->assert_refused( 'minimum_activities_not_met', 400, $result );
		$this->assertCount( 2, $calls );
		$this->assertSame( $result, $calls[1][0] );

		$this->filter( self::OPTIONS_FILTER, static fn() => new WP_Error( 'filtered', '', array( 'status' => 403 ) ) );
		$this->assert_refused( 'filtered', 403, TicketEligibility::unit_options( array( array( 11 ) ), self::MASTER, 1, self::CHILD, '', array() ) );
	}

	/** A purchase without a ticket type is still validated. */
	public function test_unit_options_without_a_ticket_type() {
		$calls = $this->filter( self::OPTIONS_FILTER, static fn( $error ) => $error );

		$this->assertSame( array( array() ), TicketEligibility::unit_options( array( array() ), self::SINGLE, 0, self::SINGLE, '', array() ) );
		$this->assertCount( 1, $calls );
		$this->assertSame( 0, $calls[0][3] );
	}
}
