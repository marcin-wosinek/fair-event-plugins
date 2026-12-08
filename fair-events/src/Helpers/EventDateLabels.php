<?php
/**
 * Title and start of event dates
 *
 * Admin screens that name an event date by its display title and start
 * (Checkout diagnostics, Payment history) read the label data from here.
 *
 * @package FairEvents
 */

namespace FairEvents\Helpers;

use FairEvents\Models\EventDates;

defined( 'WPINC' ) || die;

/**
 * Looks up event-date labels in bulk.
 */
class EventDateLabels {

	/**
	 * Title and start of event dates, keyed by ID. Deleted ones are left out.
	 *
	 * @param int[] $ids Event date IDs.
	 * @return array<int, array{id: int, title: string, start_date: string|null, start_time: string|null, all_day: bool}>
	 */
	public static function get( array $ids ) {
		$ids = array_values( array_unique( array_filter( array_map( 'intval', $ids ) ) ) );
		if ( ! $ids ) {
			return array();
		}
		$labels = array();
		foreach ( EventDates::get_by_ids( $ids ) as $id => $event_date ) {
			$labels[ (int) $id ] = array(
				'id'         => (int) $id,
				'title'      => (string) $event_date->get_display_title(),
				'start_date' => $event_date->start_date,
				'start_time' => $event_date->start_time,
				'all_day'    => (bool) $event_date->all_day,
			);
		}
		return $labels;
	}
}
