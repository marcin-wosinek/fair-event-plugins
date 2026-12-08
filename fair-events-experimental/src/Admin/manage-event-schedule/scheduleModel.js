/**
 * Schedule editor model - pure helpers
 *
 * Converts between the REST shape (naive site-local `YYYY-MM-DD HH:MM:SS`
 * strings) and the editor's entries (separate date and time fields), and
 * derives what the editor shows from them. Dates and times are handled as
 * the strings the organizer typed: nothing here goes through a timezone.
 *
 * @package FairEventsExperimental
 */

import { __, _n, sprintf } from '@wordpress/i18n';
import { DurationOptions } from 'fair-events-shared/src/DurationOptions.js';

let nextKey = 0;

/**
 * A key that identifies an entry in the editor, saved or not.
 *
 * @return {string} Unique key for this page view.
 */
export const newEntryKey = () => `new-${ ++nextKey }`;

const splitDatetime = ( value ) => {
	const [ date = '', time = '' ] = String( value || '' )
		.replace( 'T', ' ' )
		.split( ' ' );
	return {
		date,
		time: time.substring( 0, 5 ),
		// Kept so an untouched field is saved back with its stored precision.
		seconds: time.substring( 6, 8 ) || '00',
	};
};

const joinDatetime = ( date, time, seconds = '00' ) =>
	date && time ? `${ date } ${ time }:${ seconds }` : '';

const entryStart = ( entry ) =>
	joinDatetime( entry.startDate, entry.startTime, entry.startSeconds );
const entryEnd = ( entry ) =>
	joinDatetime( entry.endDate, entry.endTime, entry.endSeconds );

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const pad = ( value ) => String( value ).padStart( 2, '0' );

/**
 * Add minutes to a naive date and time, staying on the wall clock.
 *
 * @param {string} date    `YYYY-MM-DD`.
 * @param {string} time    `HH:MM`.
 * @param {number} minutes Minutes to add.
 * @return {{date: string, time: string}} The later date and time.
 */
export const addMinutes = ( date, time, minutes ) => {
	const [ year, month, day ] = date.split( '-' ).map( Number );
	const [ hours, mins ] = time.split( ':' ).map( Number );
	// UTC arithmetic on the typed numbers: no daylight-saving jump can move
	// the result off the wall clock.
	const later = new Date(
		Date.UTC( year, month - 1, day, hours, mins + minutes )
	);
	return {
		date: `${ later.getUTCFullYear() }-${ pad(
			later.getUTCMonth() + 1
		) }-${ pad( later.getUTCDate() ) }`,
		time: `${ pad( later.getUTCHours() ) }:${ pad(
			later.getUTCMinutes()
		) }`,
	};
};

/**
 * Turn a saved schedule item into an editor entry.
 *
 * @param {Object} item Item from the REST response.
 * @return {Object} Editor entry.
 */
export const entryFromItem = ( item ) => {
	const start = splitDatetime( item.start_datetime );
	const end = splitDatetime( item.end_datetime );
	return {
		key: `saved-${ item.id }`,
		id: item.id,
		ticket_option_id: item.ticket_option_id || null,
		// Kept for the removal warning only; it is never sent back.
		bookable: !! item.bookable,
		title: item.title || '',
		startDate: start.date,
		startTime: start.time,
		startSeconds: start.seconds,
		endDate: end.date,
		endTime: end.time,
		endSeconds: end.seconds,
	};
};

/**
 * A new entry starting when the event does and lasting an hour, shortened
 * to the event's end when the hour does not fit. When no valid default can
 * be inferred (an undated event, or no room left in the window) the missing
 * values are left empty for the organizer to enter.
 *
 * @param {Object}      eventDate Event the schedule belongs to.
 * @param {Object|null} option    Ticket option to link, or null for a program item.
 * @return {Object} Editor entry.
 */
export const newEntry = ( eventDate, option = null ) => {
	const win = eventWindow( eventDate );
	const startDate = eventDate?.start_date || '';
	const startTime = win?.openingTime || '09:00';

	let end = { date: '', time: '' };
	if ( startDate ) {
		end = addMinutes( startDate, startTime, 60 );
		const candidate = joinDatetime( end.date, end.time );
		if ( win && candidate > win.end ) {
			end = splitDatetime( win.end );
		}
		if (
			joinDatetime( end.date, end.time ) <=
			joinDatetime( startDate, startTime )
		) {
			end = { date: '', time: '' };
		}
	}

	return {
		key: newEntryKey(),
		id: null,
		ticket_option_id: option ? option.id : null,
		bookable: !! option,
		title: option ? option.name : '',
		startDate,
		startTime: startDate ? startTime : '',
		startSeconds: '00',
		endDate: end.date,
		endTime: end.time,
		endSeconds: '00',
	};
};

/**
 * The REST payload for the editor's entries, in display order.
 *
 * @param {Object[]} entries Editor entries.
 * @return {Object[]} Items for `PUT …/schedule`.
 */
export const toPayload = ( entries ) =>
	entries.map( ( entry ) => ( {
		key: entry.key,
		...( entry.id ? { id: entry.id } : {} ),
		ticket_option_id: entry.ticket_option_id,
		title: entry.title.trim(),
		start_datetime: entryStart( entry ),
		end_datetime: entryEnd( entry ),
	} ) );

/**
 * What identifies the entries' saved state, for unsaved-change detection.
 * Editor keys are left out: they change when a new entry gets its ID.
 *
 * @param {Object[]} entries Editor entries.
 * @return {string} Serialized state.
 */
export const serialize = ( entries ) =>
	JSON.stringify(
		toPayload( entries ).map( ( item ) => ( { ...item, key: undefined } ) )
	);

/**
 * Check the entries the way the server will, so the organizer sees what to
 * fix without a round trip.
 *
 * @param {Object[]}    entries   Editor entries.
 * @param {Object|null} eventDate Event the schedule belongs to, for its time window.
 * @return {Object} Messages by entry key, then field.
 */
export const validateEntries = ( entries, eventDate = null ) => {
	const win = eventWindow( eventDate );
	const errors = {};
	const add = ( key, field, message ) => {
		errors[ key ] = { ...( errors[ key ] || {} ), [ field ]: message };
	};

	entries.forEach( ( entry ) => {
		if ( ! entry.title.trim() ) {
			add(
				entry.key,
				'title',
				__( 'Enter a title.', 'fair-events-experimental' )
			);
		}
		if ( ! entry.startDate || ! entry.startTime ) {
			add(
				entry.key,
				'start_datetime',
				__(
					'Enter a valid start date and time.',
					'fair-events-experimental'
				)
			);
		}
		if ( ! entry.endDate || ! entry.endTime ) {
			add(
				entry.key,
				'end_datetime',
				__(
					'Enter a valid end date and time.',
					'fair-events-experimental'
				)
			);
		}
		const start = entryStart( entry );
		const end = entryEnd( entry );
		if ( start && end && end <= start ) {
			add(
				entry.key,
				'end_datetime',
				__(
					'The end must be after the start.',
					'fair-events-experimental'
				)
			);
		}
		Object.entries( windowProblems( entry, win ) ).forEach(
			( [ field, message ] ) => {
				if ( ! errors[ entry.key ]?.[ field ] ) {
					add( entry.key, field, message );
				}
			}
		);
	} );

	return errors;
};

/**
 * Group the server's per-field errors by entry.
 *
 * @param {Object[]} serverErrors `data.errors` of a rejected save.
 * @return {Object} Messages by entry key, then field.
 */
export const errorsByEntry = ( serverErrors ) => {
	const errors = {};
	( serverErrors || [] ).forEach( ( { key, field, message } ) => {
		if ( ! key ) {
			return;
		}
		// The first message for a field is the one to act on.
		errors[ key ] = { [ field ]: message, ...( errors[ key ] || {} ) };
	} );
	return errors;
};

/**
 * Which other entries run at the same time as each entry. Parallel sessions
 * are fine; this only helps the organizer see them.
 *
 * @param {Object[]} entries Editor entries.
 * @return {Object} Overlapping entries by entry key.
 */
export const overlapsByEntry = ( entries ) => {
	const timed = entries
		.map( ( entry ) => ( {
			entry,
			start: entryStart( entry ),
			end: entryEnd( entry ),
		} ) )
		.filter( ( { start, end } ) => start && end && end > start );

	const overlaps = {};
	timed.forEach( ( current ) => {
		const others = timed
			.filter(
				( other ) =>
					other.entry.key !== current.entry.key &&
					other.start < current.end &&
					current.start < other.end
			)
			.map( ( other ) => other.entry );
		if ( others.length ) {
			overlaps[ current.entry.key ] = others;
		}
	} );
	return overlaps;
};

/**
 * The name an entry is shown and referred to by.
 *
 * @param {Object} entry Editor entry.
 * @return {string} Its title, or a fallback for an untitled program item.
 */
export const entryName = ( entry ) =>
	entry.title.trim() || __( '(untitled item)', 'fair-events-experimental' );

// ---------------------------------------------------------------------
// The event's time window and the Length control.
// ---------------------------------------------------------------------

const boundaryLabel = ( date, time ) => ( time ? `${ date } ${ time }` : date );

/**
 * The window entries must fit in: from the event's opening to its closing,
 * in the site's wall-clock time. The opening time limits the first day only
 * and the closing time the last day only; a side without a time allows its
 * whole day, as does an all-day event.
 *
 * @param {Object|null} eventDate Event date (start_date, end_date, start_time, end_time, all_day).
 * @return {Object|null} The window, or null for an undated event.
 */
export const eventWindow = ( eventDate ) => {
	if ( ! eventDate || ! DATE_PATTERN.test( eventDate.start_date || '' ) ) {
		return null;
	}

	const firstDay = eventDate.start_date;
	const lastDay =
		eventDate.end_date && eventDate.end_date > firstDay
			? eventDate.end_date
			: firstDay;
	const timed = ! eventDate.all_day;
	const clock = ( value ) =>
		timed && TIME_PATTERN.test( String( value || '' ).slice( 0, 5 ) )
			? String( value ).slice( 0, 5 )
			: '';
	const openingTime = clock( eventDate.start_time );
	const closingTime = clock( eventDate.end_time );
	const seconds = ( value ) =>
		closingTime && String( value ).length >= 8
			? String( value ).slice( 6, 8 )
			: '00';

	return {
		firstDay,
		lastDay,
		openingTime,
		closingTime,
		start: `${ firstDay } ${ openingTime || '00:00' }:00`,
		end: closingTime
			? `${ lastDay } ${ closingTime }:${ seconds( eventDate.end_time ) }`
			: `${ lastDay } 23:59:59`,
	};
};

/**
 * What is wrong with an entry against the event window, by field.
 *
 * @param {Object}      entry Editor entry.
 * @param {Object|null} win   Window from eventWindow().
 * @return {Object} Messages by field (`start_datetime`, `end_datetime`).
 */
export const windowProblems = ( entry, win ) => {
	const problems = {};
	if ( ! win ) {
		return problems;
	}

	const opens = boundaryLabel( win.firstDay, win.openingTime );
	const closes = boundaryLabel( win.lastDay, win.closingTime );
	const start = entryStart( entry );
	const end = entryEnd( entry );

	if ( start && start < win.start ) {
		problems.start_datetime = sprintf(
			/* translators: %s: date and time the event opens */
			__(
				'The start is before the event opens (%s). Choose a start at or after it.',
				'fair-events-experimental'
			),
			opens
		);
	} else if ( start && start > win.end ) {
		problems.start_datetime = sprintf(
			/* translators: %s: date and time the event ends */
			__(
				'The start is after the event ends (%s). Choose an earlier start.',
				'fair-events-experimental'
			),
			closes
		);
	}

	if ( end && end > win.end ) {
		problems.end_datetime = sprintf(
			/* translators: %s: date and time the event ends */
			__(
				'The end is after the event ends (%s). Choose an end at or before it.',
				'fair-events-experimental'
			),
			closes
		);
	} else if ( end && end < win.start ) {
		problems.end_datetime = sprintf(
			/* translators: %s: date and time the event opens */
			__(
				'The end is before the event opens (%s). Choose a later end.',
				'fair-events-experimental'
			),
			opens
		);
	}

	return problems;
};

/**
 * `min` and `max` for the four date and time inputs of an entry, so the
 * controls stop at the window. A time limit applies only while the chosen
 * date is the boundary day it belongs to.
 *
 * @param {Object}      entry Editor entry.
 * @param {Object|null} win   Window from eventWindow().
 * @return {Object} Input limits by field name; empty without a window.
 */
export const inputLimits = ( entry, win ) => {
	if ( ! win ) {
		return {};
	}
	const timeLimits = ( date ) => ( {
		min:
			date === win.firstDay && win.openingTime
				? win.openingTime
				: undefined,
		max:
			date === win.lastDay && win.closingTime
				? win.closingTime
				: undefined,
	} );
	const dates = { min: win.firstDay, max: win.lastDay };
	return {
		startDate: dates,
		endDate: dates,
		startTime: timeLimits( entry.startDate ),
		endTime: timeLimits( entry.endDate ),
	};
};

/**
 * Minutes from one wall-clock date and time to another, counted on the
 * calendar so a daylight-saving change cannot stretch or shrink them.
 *
 * @param {Object} entry Editor entry.
 * @return {number|null} Length in minutes, or null while a value is missing or invalid.
 */
export const entryLength = ( entry ) => {
	const parse = ( date, time ) => {
		if ( ! DATE_PATTERN.test( date ) || ! TIME_PATTERN.test( time ) ) {
			return null;
		}
		const [ year, month, day ] = date.split( '-' ).map( Number );
		const [ hours, minutes ] = time.split( ':' ).map( Number );
		return Date.UTC( year, month - 1, day, hours, minutes );
	};
	const start = parse( entry.startDate, entry.startTime );
	const end = parse( entry.endDate, entry.endTime );
	return start === null || end === null ? null : ( end - start ) / 60000;
};

const LENGTH_VALUES = [ 15, 30, 45, 60, 90, 120, 150, 180, 240, 360, 480 ];

const formatLength = ( minutes ) => {
	const hours = Math.floor( minutes / 60 );
	const rest = minutes % 60;
	const minuteLabel = sprintf(
		/* translators: %d: number of minutes */
		_n( '%d minute', '%d minutes', rest, 'fair-events-experimental' ),
		rest
	);
	if ( ! hours ) {
		return minuteLabel;
	}
	const hourLabel = sprintf(
		/* translators: %d: number of hours */
		_n( '%d hour', '%d hours', hours, 'fair-events-experimental' ),
		hours
	);
	if ( ! rest ) {
		return hourLabel;
	}
	return sprintf(
		/* translators: 1: number of hours, e.g. "1 hour"; 2: number of minutes, e.g. "15 minutes" */
		__( '%1$s %2$s', 'fair-events-experimental' ),
		hourLabel,
		minuteLabel
	);
};

/**
 * What the Length control offers for an entry. A custom length shows as its
 * own option, selected, so the displayed length always matches the End. A
 * preset that would end after the event is disabled.
 *
 * @param {Object}      entry Editor entry.
 * @param {Object|null} win   Window from eventWindow().
 * @return {{options: Object[], value: string, disabled: boolean, help: string|undefined}} Control state.
 */
export const lengthControl = ( entry, win ) => {
	const durations = new DurationOptions( {
		values: LENGTH_VALUES,
		unit: 'minutes',
		formatLabel: formatLength,
		otherLabel: __( 'Custom', 'fair-events-experimental' ),
	} );
	const minutes = entryLength( entry );
	if ( minutes !== null && minutes > 0 ) {
		durations.setValue( minutes );
	}
	const current = durations.selectedValue;

	const startReady = !! ( entry.startDate && entry.startTime );
	const fits = ( value ) => {
		if ( ! win ) {
			return true;
		}
		const end = addMinutes( entry.startDate, entry.startTime, value );
		return joinDatetime( end.date, end.time ) <= win.end;
	};

	const options = durations.getDurationOptions().map( ( option ) => ( {
		label: option.label,
		value: String( option.value ),
		disabled:
			startReady &&
			option.value !== 'other' &&
			option.value !== current &&
			! fits( option.value ),
	} ) );

	let help;
	if ( ! startReady ) {
		help = __(
			'Enter a start date and time to choose a length.',
			'fair-events-experimental'
		);
	} else if ( ! LENGTH_VALUES.some( fits ) ) {
		help = __(
			'No length fits before the event ends. Edit the end instead.',
			'fair-events-experimental'
		);
	}

	return {
		options,
		value: current === null ? 'other' : String( current ),
		disabled: ! startReady,
		help,
	};
};

/**
 * The end that a chosen length gives an entry.
 *
 * @param {Object} entry   Editor entry.
 * @param {number} minutes Length in minutes.
 * @return {Object} Changes for the entry: `endDate`, `endTime`.
 */
export const endForLength = ( entry, minutes ) => {
	const end = addMinutes( entry.startDate, entry.startTime, minutes );
	return { endDate: end.date, endTime: end.time };
};
