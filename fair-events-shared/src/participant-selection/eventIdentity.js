/**
 * How an event is shown in a selector: pass as `getIdentity`.
 */

import { formatTimingStart } from '../dateTime.js';
import { decodeEntityText } from '../event-utils.js';

/**
 * The decoded title and formatted start of an event date, so events of the
 * same name are told apart by their date.
 *
 * @param {Object} event           Object with the stored `title`, `start_date`, `start_time` and `all_day`.
 * @param {string} [untitledLabel] Translated name of an event without a title; defaults to its ID.
 * @return {{name: string, detail: string}} Identity to display.
 */
export const eventIdentity = ( event, untitledLabel ) => ( {
	name:
		decodeEntityText( event.title ).trim() ||
		untitledLabel ||
		`#${ event.id }`,
	detail: formatTimingStart( event ),
} );
