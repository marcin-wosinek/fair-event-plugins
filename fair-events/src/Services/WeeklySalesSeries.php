<?php
/**
 * Weekly Sales Series
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

/**
 * Groups an event date's daily sales into calendar weeks for the Statistics
 * tab's Weekly view (#2789).
 *
 * Dates are naive site-local 'Y-m-d' strings, compared as calendar days, so
 * daylight-saving changes never move a sale between weeks.
 */
class WeeklySalesSeries {

	/**
	 * Build the weekly rows, oldest first.
	 *
	 * Every finished week that lies entirely within the window and before the
	 * event week gets a row, also without sales. The week containing the
	 * event's final day always closes the series, even while it is partial,
	 * running or upcoming. Sales dated after today are left out.
	 *
	 * Each row names the sale periods that overlap its week, whether or not
	 * anything was sold.
	 *
	 * @param string                    $window_start  First day of the reporting period.
	 * @param string                    $event_end     Event's final day.
	 * @param string                    $today         Current day.
	 * @param int                       $start_of_week First weekday, from Sunday (0) to Saturday (6).
	 * @param array<string, int>        $daily_tickets Tickets sold per day.
	 * @param array<string, float>|null $daily_amounts Sales amount per day, or null while revenue is unavailable.
	 * @param object[]                  $sale_periods  Sale periods, post TicketAvailability::resolve_periods().
	 * @return array<int, array{start_date: string, end_date: string, label: string, is_event_week: bool, sale_periods: string[], tickets: int, amount: float|null}>
	 */
	public static function build( $window_start, $event_end, $today, $start_of_week, array $daily_tickets, $daily_amounts, array $sale_periods = array() ) {
		$event_week = EventsWeekSummary::boundaries_containing( $event_end, $start_of_week );
		$week       = EventsWeekSummary::boundaries_containing( $window_start, $start_of_week );
		if ( $week['start'] < $window_start ) {
			$week = self::next_week( $week, $start_of_week );
		}

		$rows = array();
		while ( $week['end'] < $today && $week['end'] < $event_week['start'] ) {
			$rows[] = self::row( $week, false, $today, $daily_tickets, $daily_amounts, $sale_periods );
			$week   = self::next_week( $week, $start_of_week );
		}
		$rows[] = self::row( $event_week, true, $today, $daily_tickets, $daily_amounts, $sale_periods );

		return $rows;
	}

	/**
	 * Sum one week's sales on their recorded days.
	 *
	 * @param array{start: string, end: string} $week          Week boundaries.
	 * @param bool                              $is_event_week Whether the event's final day is in this week.
	 * @param string                            $today         Current day.
	 * @param array<string, int>                $daily_tickets Tickets sold per day.
	 * @param array<string, float>|null         $daily_amounts Sales amount per day, or null.
	 * @param object[]                          $sale_periods  Resolved sale periods.
	 * @return array Weekly row.
	 */
	private static function row( array $week, $is_event_week, $today, array $daily_tickets, $daily_amounts, array $sale_periods ) {
		$last_day = min( $week['end'], $today );
		$in_week  = static fn( $date ) => $date >= $week['start'] && $date <= $last_day;

		$amount = null;
		if ( null !== $daily_amounts ) {
			// Whole cents, so adding days never leaves a rounding error.
			$cents  = array_map(
				static fn( $value ) => (int) round( $value * 100 ),
				array_filter( $daily_amounts, $in_week, ARRAY_FILTER_USE_KEY )
			);
			$amount = PurchasePaymentHistory::amount( array_sum( $cents ) );
		}

		return array(
			'start_date'    => $week['start'],
			'end_date'      => $week['end'],
			'label'         => EventsWeekSummary::range_title( $week['start'], $week['end'] ),
			'is_event_week' => $is_event_week,
			'sale_periods'  => self::period_names( $week, $sale_periods ),
			'tickets'       => (int) array_sum( array_filter( $daily_tickets, $in_week, ARRAY_FILTER_USE_KEY ) ),
			'amount'        => $amount,
		);
	}

	/**
	 * Names of the sale periods overlapping a week, in chronological order.
	 *
	 * Periods run from sale_start up to, but not including, sale_end. One
	 * without both effective boundaries is never on sale, so it is left out,
	 * as is one without a name. A name shared by several periods shows once.
	 *
	 * @param array{start: string, end: string} $week         Week boundaries.
	 * @param object[]                          $sale_periods Resolved sale periods.
	 * @return string[] Period names.
	 */
	private static function period_names( array $week, array $sale_periods ) {
		$overlapping = array_filter(
			$sale_periods,
			static fn( $period ) => ! empty( $period->sale_start )
				&& ! empty( $period->sale_end )
				&& $period->sale_start < $period->sale_end
				&& substr( $period->sale_start, 0, 10 ) <= $week['end']
				&& $period->sale_end > $week['start'] . ' 00:00:00'
		);
		usort( $overlapping, static fn( $a, $b ) => $a->sale_start <=> $b->sale_start );

		$names = array_map( static fn( $period ) => trim( (string) $period->name ), $overlapping );
		return array_values( array_unique( array_filter( $names, static fn( $name ) => '' !== $name ) ) );
	}

	/**
	 * Boundaries of the week after another.
	 *
	 * @param array{start: string, end: string} $week          Week boundaries.
	 * @param int                               $start_of_week First weekday.
	 * @return array{start: string, end: string} Next week's boundaries.
	 */
	private static function next_week( array $week, $start_of_week ) {
		$next = ( new \DateTimeImmutable( $week['end'], new \DateTimeZone( 'UTC' ) ) )->modify( '+1 day' );
		return EventsWeekSummary::boundaries_containing( $next->format( 'Y-m-d' ), $start_of_week );
	}
}
