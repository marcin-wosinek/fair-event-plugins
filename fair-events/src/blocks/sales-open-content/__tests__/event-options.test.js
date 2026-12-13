/**
 * Tests for the Sales Open Content event picker helpers (#2674).
 */
import { formatTimingStart } from 'fair-events-shared/src/dateTime.js';
import { getEventLabel, getEventListPath } from '../event-options.js';

describe( 'getEventListPath', () => {
	test( 'lists the latest events without a search', () => {
		expect( getEventListPath() ).toBe(
			'/fair-events/v1/event-dates/all?per_page=100&orderby=start_date&order=desc'
		);
	} );

	test( 'adds an encoded search term', () => {
		expect( getEventListPath( 'Rock & Roll' ) ).toBe(
			'/fair-events/v1/event-dates/all?per_page=100&orderby=start_date&order=desc&search=Rock+%26+Roll'
		);
	} );
} );

describe( 'getEventLabel', () => {
	test( 'decodes the stored title once and appends the start', () => {
		const event = {
			title: 'Rock &amp; Roll',
			start_date: '2036-01-01',
			start_time: '10:00:00',
		};
		expect( getEventLabel( event ) ).toBe(
			`Rock & Roll — ${ formatTimingStart( event ) }`
		);
	} );

	test( 'falls back for untitled, undated events', () => {
		expect( getEventLabel( { title: '', start_date: null } ) ).toBe(
			'(untitled event)'
		);
	} );
} );
