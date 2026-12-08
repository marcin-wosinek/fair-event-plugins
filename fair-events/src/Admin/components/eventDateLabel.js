/**
 * Event date label shared by the admin screens that name an event date.
 *
 * @package FairEvents
 */

import { __, sprintf } from '@wordpress/i18n';
import { formatTimingStart, getEventDisplayTitle } from 'fair-events-shared';

/**
 * Event title with its start, e.g. "Salsa night, 12 March 2026 20:00".
 *
 * @param {Object} eventDate title, start_date, start_time, all_day.
 * @return {string} Label.
 */
export function eventDateLabel( eventDate ) {
	const title = getEventDisplayTitle( eventDate.title );
	const start = formatTimingStart( eventDate );
	return start
		? sprintf(
				/* translators: 1: event title, 2: event start date and time */
				__( '%1$s, %2$s', 'fair-events' ),
				title,
				start
			)
		: title;
}
