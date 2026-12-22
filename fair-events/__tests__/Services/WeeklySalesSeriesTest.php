<?php
/**
 * WeeklySalesSeries unit tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

use FairEvents\Services\TicketAvailability;
use FairEvents\Services\WeeklySalesSeries;
use PHPUnit\Framework\TestCase;

/**
 * Tests which calendar weeks the Weekly sales view lists and which days each
 * one counts. 2026-06-01 is a Monday.
 */
class WeeklySalesSeriesTest extends TestCase {

	/**
	 * Reset the site timezone.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['_fair_test_timezone'] );
	}

	/**
	 * First days of the listed weeks.
	 *
	 * @param array $rows Weekly rows.
	 * @return string[]
	 */
	private function starts( array $rows ) {
		return array_column( $rows, 'start_date' );
	}

	/** A partial first week is left out; one starting on the window's first day stays. */
	public function test_omits_a_partial_first_week() {
		$from_tuesday = WeeklySalesSeries::build( '2026-06-02', '2026-06-24', '2026-07-10', 1, array(), array() );
		$this->assertSame( array( '2026-06-08', '2026-06-15', '2026-06-22' ), $this->starts( $from_tuesday ) );

		$from_monday = WeeklySalesSeries::build( '2026-06-01', '2026-06-24', '2026-07-10', 1, array(), array() );
		$this->assertSame( '2026-06-01', $from_monday[0]['start_date'] );
	}

	/** The running week appears only once it has finished. */
	public function test_excludes_the_current_week_until_it_finishes() {
		$on_sunday = WeeklySalesSeries::build( '2026-06-01', '2026-06-24', '2026-06-14', 1, array(), array() );
		$this->assertSame( array( '2026-06-01', '2026-06-22' ), $this->starts( $on_sunday ) );

		$on_monday = WeeklySalesSeries::build( '2026-06-01', '2026-06-24', '2026-06-15', 1, array(), array() );
		$this->assertSame( array( '2026-06-01', '2026-06-08', '2026-06-22' ), $this->starts( $on_monday ) );
	}

	/** The event week closes the series while upcoming, running and finished. */
	public function test_always_ends_with_the_event_week() {
		foreach ( array( '2026-06-10', '2026-06-23', '2026-06-29', '2027-01-01' ) as $today ) {
			$rows = WeeklySalesSeries::build( '2026-06-01', '2026-06-24', $today, 1, array(), array() );
			$last = end( $rows );
			$this->assertSame( '2026-06-22', $last['start_date'], $today );
			$this->assertSame( '2026-06-28', $last['end_date'], $today );
			$this->assertSame( array( true ), array_values( array_filter( array_column( $rows, 'is_event_week' ) ) ), $today );
			$this->assertTrue( $last['is_event_week'], $today );
		}
	}

	/** An event spanning weeks is labelled by its final day. */
	public function test_final_day_sets_the_event_week_of_a_long_event() {
		// Window from a 20 June start, event ending Wednesday 1 July.
		$rows = WeeklySalesSeries::build( '2026-05-21', '2026-07-01', '2026-07-20', 1, array( '2026-06-24' => 2 ), array() );
		$this->assertSame(
			array( '2026-05-25', '2026-06-01', '2026-06-08', '2026-06-15', '2026-06-22', '2026-06-29' ),
			$this->starts( $rows )
		);
		$this->assertSame( 2, $rows[4]['tickets'] );
		$this->assertFalse( $rows[4]['is_event_week'] );
		$this->assertTrue( $rows[5]['is_event_week'] );
	}

	/** A period clamped to today leaves only a distant event's week. */
	public function test_far_future_event_lists_only_its_week() {
		$rows = WeeklySalesSeries::build( '2026-06-10', '2026-12-25', '2026-06-10', 1, array( '2026-06-09' => 1 ), array() );
		$this->assertSame( array( '2026-12-21' ), $this->starts( $rows ) );
		$this->assertSame( 0, $rows[0]['tickets'] );
		$this->assertSame( 0.0, $rows[0]['amount'] );
	}

	/** Days on both sides of a boundary count once, by the configured first weekday. */
	public function test_boundary_days_count_once_for_each_start_of_week() {
		// Saturday to Monday.
		$daily = array(
			'2026-06-06' => 1,
			'2026-06-07' => 10,
			'2026-06-08' => 100,
		);
		$week  = static fn( $rows, $start ) => array_column( $rows, 'tickets', 'start_date' )[ $start ];

		$monday = WeeklySalesSeries::build( '2026-05-25', '2026-06-24', '2026-07-10', 1, $daily, null );
		$this->assertSame( 11, $week( $monday, '2026-06-01' ) );
		$this->assertSame( 100, $week( $monday, '2026-06-08' ) );

		$sunday = WeeklySalesSeries::build( '2026-05-24', '2026-06-24', '2026-07-10', 0, $daily, null );
		$this->assertSame( 1, $week( $sunday, '2026-05-31' ) );
		$this->assertSame( 110, $week( $sunday, '2026-06-07' ) );

		$this->assertSame( 111, array_sum( array_column( $monday, 'tickets' ) ) );
		$this->assertSame( 111, array_sum( array_column( $sunday, 'tickets' ) ) );
	}

	/** Sales count on their own days: none from before, after or the future. */
	public function test_counts_only_recorded_days_of_the_listed_weeks() {
		$daily = array(
			'2026-05-31' => 5,
			'2026-06-25' => 2,
			'2026-06-26' => 3,
			'2026-06-29' => 7,
		);
		// After the event ended on 24 June, within its week.
		$during = WeeklySalesSeries::build( '2026-06-01', '2026-06-24', '2026-06-25', 1, $daily, null );
		$this->assertSame( array( 0, 0, 0, 2 ), array_column( $during, 'tickets' ) );

		$later = WeeklySalesSeries::build( '2026-06-01', '2026-06-24', '2026-07-30', 1, $daily, null );
		$this->assertSame( array( 0, 0, 0, 5 ), array_column( $later, 'tickets' ) );
	}

	/** Amounts add up exactly; unavailable revenue is null and no sales is zero. */
	public function test_amounts_are_exact_zero_or_unavailable() {
		$daily = array(
			'2026-06-01' => 0.1,
			'2026-06-02' => 0.2,
			'2026-06-03' => 19.99,
		);
		$rows  = WeeklySalesSeries::build( '2026-06-01', '2026-06-10', '2026-06-20', 1, array(), $daily );
		$this->assertSame( array( 20.29, 0.0 ), array_column( $rows, 'amount' ) );

		$unavailable = WeeklySalesSeries::build( '2026-06-01', '2026-06-10', '2026-06-20', 1, array(), null );
		$this->assertSame( array( null, null ), array_column( $unavailable, 'amount' ) );
	}

	/** Clock changes neither shift nor repeat a week. */
	public function test_weeks_stay_seven_days_across_daylight_saving() {
		$GLOBALS['_fair_test_timezone'] = 'Europe/Madrid';
		// Clocks change on 25 October 2026.
		$rows = WeeklySalesSeries::build(
			'2026-10-12',
			'2026-11-04',
			'2026-11-20',
			1,
			array(
				'2026-10-25' => 1,
				'2026-10-26' => 2,
			),
			null
		);
		$this->assertSame( array( '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02' ), $this->starts( $rows ) );
		$this->assertSame( array( 0, 1, 2, 0 ), array_column( $rows, 'tickets' ) );
		$this->assertSame( '19–25 Oct 2026', $rows[1]['label'] );
		$this->assertSame( '26 Oct – 1 Nov 2026', $rows[2]['label'] );
	}

	/**
	 * A sale period as TicketSalePeriod exposes it.
	 *
	 * @param string|null $name  Period name.
	 * @param string|null $start First day on sale, or null for unset.
	 * @param string|null $end   First day off sale, or null for unset.
	 * @return object
	 */
	private function period( $name, $start, $end ) {
		return (object) array(
			'name'       => $name,
			'sale_start' => $start ? $start . ' 00:00:00' : null,
			'sale_end'   => $end ? $end . ' 00:00:00' : null,
		);
	}

	/**
	 * Period names per week, for an event on Wednesday 24 June 2026.
	 *
	 * @param object[] $periods Resolved sale periods.
	 * @param array    $daily   Tickets sold per day.
	 * @return array<string, string[]> Names by the week's first day.
	 */
	private function names( array $periods, array $daily = array() ) {
		$rows = WeeklySalesSeries::build( '2026-06-01', '2026-06-24', '2026-07-10', 1, $daily, null, $periods );
		return array_column( $rows, 'sale_periods', 'start_date' );
	}

	/** Weeks name every period they overlap in time order, also without sales. */
	public function test_names_the_sale_periods_of_each_week() {
		$periods = array(
			$this->period( 'Event day', '2026-06-24', '2026-06-25' ),
			$this->period( 'Regular', '2026-06-10', '2026-06-24' ),
		);
		$this->assertSame(
			array(
				'2026-06-01' => array(),
				'2026-06-08' => array( 'Regular' ),
				'2026-06-15' => array( 'Regular' ),
				'2026-06-22' => array( 'Regular', 'Event day' ),
			),
			$this->names( $periods )
		);
		$this->assertSame( $this->names( $periods ), $this->names( $periods, array( '2026-06-16' => 4 ) ) );
	}

	/** The start day is on sale and the end day no longer is, at a week boundary too. */
	public function test_period_boundaries_on_a_week_boundary() {
		$names = $this->names(
			array(
				$this->period( 'Early', '2026-06-01', '2026-06-08' ),
				$this->period( 'Regular', '2026-06-08', '2026-06-16' ),
				$this->period( 'Late', '2026-06-21', '2026-06-22' ),
			)
		);
		$this->assertSame( array( array( 'Early' ), array( 'Regular' ), array( 'Regular', 'Late' ), array() ), array_values( $names ) );
	}

	/** Automatic outer boundaries count once resolved; unresolved periods never do. */
	public function test_uses_effective_period_boundaries() {
		$periods = array(
			$this->period( 'Early', null, '2026-06-15' ),
			$this->period( 'Broken', '2026-06-15', null ),
			$this->period( 'Last', '2026-06-22', null ),
		);
		$this->assertSame( array( array(), array(), array(), array() ), array_values( $this->names( $periods ) ) );

		$resolved = TicketAvailability::resolve_periods( $periods, '2026-07-10 12:00:00', '2026-06-25 00:00:00', '2026-06-09 00:00:00' );
		$this->assertSame( array( array(), array( 'Early' ), array(), array( 'Last' ) ), array_values( $this->names( $resolved ) ) );
	}

	/** A period without a name adds nothing, and a repeated name shows once. */
	public function test_skips_unnamed_periods_and_repeated_names() {
		$names = $this->names(
			array(
				$this->period( 'Regular', '2026-06-01', '2026-06-03' ),
				$this->period( null, '2026-06-03', '2026-06-04' ),
				$this->period( ' ', '2026-06-04', '2026-06-05' ),
				$this->period( 'Regular', '2026-06-05', '2026-06-08' ),
			)
		);
		$this->assertSame( array( 'Regular' ), $names['2026-06-01'] );
	}
}
