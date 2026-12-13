<?php
/**
 * FakeSalesStatistics test double.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Notifications;

use FairEvents\Services\PaymentMode;
use FairEvents\Services\SalesSummaryStatistics;

/**
 * Sales figures for every period.
 */
class FakeSalesStatistics extends SalesSummaryStatistics {

	/**
	 * Events returned.
	 *
	 * @var array[]
	 */
	public $events = array();

	/**
	 * Requested bounds.
	 *
	 * @var array[]
	 */
	public $requests = array();

	/**
	 * Events of a period.
	 *
	 * @param string $from Start.
	 * @param string $to   End.
	 * @return array[]
	 */
	public function for_period( $from, $to ) {
		$this->requests[] = array( $from, $to );
		return $this->events;
	}

	/**
	 * One event row, with production figures only unless test or unknown
	 * figures are given (#2705).
	 *
	 * @param int    $id      Event ID.
	 * @param string $title   Title.
	 * @param int    $tickets Production tickets in the period.
	 * @param float  $revenue Production revenue in the period.
	 * @param string $state   Revenue state.
	 * @param array  $others  Per other mode, `array( tickets, revenue )` in the period.
	 * @return array
	 */
	public static function event( $id, $title, $tickets, $revenue, $state = 'available', array $others = array() ) {
		$summary = static function ( $total ) use ( $state ) {
			return array(
				'state'               => $state,
				'currency'            => 'EUR',
				'total'               => 'unavailable' === $state ? null : $total,
				'daily'               => array(),
				'excluded_currencies' => array(),
				'unresolved'          => 0,
				'series_pass_revenue' => null,
			);
		};
		$figures = static function ( $count, $amount ) use ( $summary ) {
			return array(
				'period_tickets' => $count,
				'total_tickets'  => $count * 3,
				'period_revenue' => $summary( $amount ),
				'total_revenue'  => $summary( $amount * 3 ),
			);
		};

		$modes = array();
		foreach ( PaymentMode::ALL as $mode ) {
			$modes[ $mode ] = PaymentMode::PRODUCTION === $mode
				? $figures( $tickets, $revenue )
				: $figures( $others[ $mode ][0] ?? 0, $others[ $mode ][1] ?? 0.0 );
		}
		return array(
			'event_id'  => $id,
			'title'     => $title,
			'is_series' => false,
			'modes'     => $modes,
		);
	}
}
