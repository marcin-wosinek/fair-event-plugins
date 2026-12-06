/**
 * Schedule lookahead for the admin calendar (#2654).
 *
 * Works out, from the displayed month's events and a separate lookup over
 * the following three calendar months, whether the organizer has a gap to
 * fill. Occupancy uses the same canonical site-local, inclusive day
 * semantics as the grid (groupEventsByDate), so a multi-day event occupies
 * every day it spans.
 *
 * @package FairEvents
 */

import {
	formatLocalDate,
	groupEventsByDate,
} from 'fair-events-shared/src/calendarUtils.js';
import { addMonths } from 'fair-events-shared/src/calendar/month.js';

/** Calendar months checked after the displayed one. */
export const LOOKAHEAD_MONTHS = 3;

/**
 * Inclusive range checked after the displayed month: the first day of the
 * next month through the last day of the third following month.
 *
 * @param {Date} month Any date in the displayed month.
 * @return {{startDate: Date, endDate: Date}} Range (local midnight dates).
 */
export function getLookaheadRange( month ) {
	return {
		startDate: addMonths( month, 1 ),
		endDate: new Date(
			month.getFullYear(),
			month.getMonth() + LOOKAHEAD_MONTHS + 1,
			0
		),
	};
}

/**
 * Parse a YYYY-MM-DD key into local midnight.
 *
 * @param {string} key Date key.
 * @return {Date} Date.
 */
function parseDateKey( key ) {
	const [ year, month, day ] = key.split( '-' ).map( Number );
	return new Date( year, month - 1, day );
}

/**
 * Sorted occupied day keys within [from, to], inclusive.
 *
 * @param {Object[]} events Events.
 * @param {string}   from   First key.
 * @param {string}   to     Last key.
 * @return {string[]} Keys in ascending order.
 */
function occupiedKeys( events, from, to ) {
	return Object.keys( groupEventsByDate( events ) )
		.filter( ( key ) => key >= from && key <= to )
		.sort( ( a, b ) => a.localeCompare( b ) );
}

/**
 * Sorted occupied day keys of the displayed month itself.
 *
 * @param {Date}     month  Any date in the displayed month.
 * @param {Object[]} events Events.
 * @return {string[]} Keys in ascending order.
 */
function monthKeys( month, events ) {
	return occupiedKeys(
		events,
		formatLocalDate( new Date( month.getFullYear(), month.getMonth(), 1 ) ),
		formatLocalDate(
			new Date( month.getFullYear(), month.getMonth() + 1, 0 )
		)
	);
}

/**
 * Summarize the displayed month and the lookahead.
 *
 * Both event lists must come from successful responses for the same month
 * and category. The grid's events are considered for the lookahead too, so
 * an event that starts in the displayed month and continues into the next
 * one counts as scheduled there whichever way the API matches ranges.
 *
 * @param {Date}     month           Any date in the displayed month.
 * @param {Object[]} monthEvents     Events from the grid request.
 * @param {Object[]} lookaheadEvents Events from the lookahead request.
 * @return {Object} One of:
 *   - `{ kind: 'scheduled' }`: events this month and in the lookahead.
 *   - `{ kind: 'gap', lastDate, endDate }`: events this month, none after
 *     `lastDate` (the last occupied day in the month) through `endDate`.
 *   - `{ kind: 'next', nextDate }`: no events this month; the earliest
 *     occupied day in the lookahead is `nextDate`.
 *   - `{ kind: 'empty', startDate, endDate }`: nothing from the first of
 *     the month through the end of the lookahead.
 */
export function summarizeSchedule( month, monthEvents, lookaheadEvents ) {
	const { startDate, endDate } = getLookaheadRange( month );
	const inMonth = monthKeys( month, monthEvents );
	const inLookahead = occupiedKeys(
		[ ...monthEvents, ...lookaheadEvents ],
		formatLocalDate( startDate ),
		formatLocalDate( endDate )
	);

	if ( inMonth.length > 0 ) {
		return inLookahead.length > 0
			? { kind: 'scheduled' }
			: {
					kind: 'gap',
					lastDate: parseDateKey( inMonth[ inMonth.length - 1 ] ),
					endDate,
				};
	}
	if ( inLookahead.length > 0 ) {
		return { kind: 'next', nextDate: parseDateKey( inLookahead[ 0 ] ) };
	}
	return {
		kind: 'empty',
		startDate: new Date( month.getFullYear(), month.getMonth(), 1 ),
		endDate,
	};
}

/**
 * Whether the displayed month has any occupied day of its own.
 *
 * @param {Date}     month  Any date in the displayed month.
 * @param {Object[]} events Events from the grid request.
 * @return {boolean} True when at least one in-month day has an event.
 */
export function hasEventsInMonth( month, events ) {
	return monthKeys( month, events ).length > 0;
}
