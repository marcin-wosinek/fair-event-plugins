/**
 * Translated labels for the shared month calendar.
 *
 * @package FairEvents
 */

import { __, _n, sprintf } from '@wordpress/i18n';

/**
 * Labels passed to the shared CalendarHeader and CalendarGrid.
 *
 * @return {Object} Labels (see fair-events-shared/src/calendar/README.md).
 */
export function getCalendarLabels() {
	return {
		previous: __( 'Previous', 'fair-events' ),
		today: __( 'Today', 'fair-events' ),
		next: __( 'Next', 'fair-events' ),
		addEvent: __( 'Add event', 'fair-events' ),
		untitled: __( '(untitled event)', 'fair-events' ),
		openDestination: __( 'Open link destination', 'fair-events' ),
		noEvents: __( 'No events this month.', 'fair-events' ),
		pastEvents: __( 'Past events', 'fair-events' ),
		more: ( count ) =>
			sprintf(
				/* translators: %d: number of additional events */
				_n( '+%d more', '+%d more', count, 'fair-events' ),
				count
			),
		addEventOn: ( date ) =>
			sprintf(
				/* translators: %s: full date, e.g. "Wednesday, January 13, 2027" */
				__( 'Add event on %s', 'fair-events' ),
				date
			),
		showMore: ( count, date ) =>
			sprintf(
				/* translators: 1: number of hidden events, 2: full date, e.g. "Wednesday, January 13, 2027" */
				_n(
					'Show %1$d more event on %2$s',
					'Show %1$d more events on %2$s',
					count,
					'fair-events'
				),
				count,
				date
			),
	};
}
