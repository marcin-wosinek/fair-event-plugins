/**
 * My Marketing Tasks page - model
 *
 * Pure helpers and page state for the assignee's marketing tasks (#2605):
 * due-date groups computed from the site's "today", task addresses, and
 * instructions split into text and web links. Rendering reads only from
 * this state.
 *
 * @package FairEventsExperimental
 */

import apiFetch from '@wordpress/api-fetch';

export const LOADING = 'loading';
export const READY = 'ready';
export const FAILED = 'failed';

export const PAST_DUE = 'past-due';
export const TODAY = 'today';
export const NEXT_7_DAYS = 'next-7-days';
export const LATER = 'later';

/** Groups in display order. */
export const GROUP_ORDER = [ PAST_DUE, TODAY, NEXT_7_DAYS, LATER ];

/** Query variable of the page addresses. */
export const QUERY_VAR = 'fair_marketing_tasks';

export const initialState = () => ( {
	phase: LOADING,
	data: null,
	error: '',
} );

/**
 * Page reducer.
 *
 * @param {Object} state  State.
 * @param {Object} action Action.
 * @return {Object} State.
 */
export function reducer( state, action ) {
	switch ( action.type ) {
		case 'loading':
			return { ...state, phase: LOADING, error: '' };
		case 'loaded':
			return { ...state, phase: READY, data: action.data };
		case 'failed':
			return { ...state, phase: FAILED, error: action.message };
		default:
			return state;
	}
}

/**
 * A calendar date some days after another, without time zones.
 *
 * @param {string} date `YYYY-MM-DD`.
 * @param {number} days Days to add.
 * @return {string} `YYYY-MM-DD`.
 */
export function addDays( date, days ) {
	const [ year, month, day ] = date.split( '-' ).map( Number );
	const shifted = new Date( Date.UTC( year, month - 1, day + days ) );
	return shifted.toISOString().slice( 0, 10 );
}

/**
 * Group of a due date: past due, today, the next seven days (tomorrow
 * through seven days after today), or later.
 *
 * @param {string} dueDate `YYYY-MM-DD`.
 * @param {string} today   Today in the site's time zone, `YYYY-MM-DD`.
 * @return {string} Group key.
 */
export function groupOf( dueDate, today ) {
	if ( dueDate < today ) {
		return PAST_DUE;
	}
	if ( dueDate === today ) {
		return TODAY;
	}
	return dueDate <= addDays( today, 7 ) ? NEXT_7_DAYS : LATER;
}

/**
 * Tasks in their groups, each sorted by due date (then ID). Every group is
 * present, possibly empty, in display order.
 *
 * @param {Object[]} tasks Tasks with `id` and `due_date`.
 * @param {string}   today Today in the site's time zone.
 * @return {Array<{key: string, tasks: Object[]}>} Groups.
 */
export function groupTasks( tasks, today ) {
	const sorted = [ ...tasks ].sort(
		( a, b ) =>
			a.due_date.localeCompare( b.due_date ) || Number( a.id ) - b.id
	);
	return GROUP_ORDER.map( ( key ) => ( {
		key,
		tasks: sorted.filter(
			( task ) => key === groupOf( task.due_date, today )
		),
	} ) );
}

/**
 * Address of one task's page, next to the list's address.
 *
 * @param {string} listUrl Address of the task list.
 * @param {number} taskId  Task ID.
 * @return {string} Address.
 */
export function taskUrl( listUrl, taskId ) {
	const url = new URL( listUrl, window.location.href );
	url.searchParams.set( QUERY_VAR, String( taskId ) );
	return url.toString();
}

const URL_PATTERN = /https?:\/\/[^\s<>"]+/gi;
const TRAILING_PUNCTUATION = '.,;:!?\'")]';

/**
 * Number of times a character occurs in a text.
 *
 * @param {string} text      Text.
 * @param {string} character Character.
 * @return {number} Count.
 */
const countOf = ( text, character ) => text.split( character ).length - 1;

/**
 * Split plain-text instructions into text and HTTP(S) link parts. Trailing
 * sentence punctuation stays text, except a closing parenthesis the link
 * itself opened.
 *
 * @param {string} text Instructions.
 * @return {Array<{type: string, value: string}>} Parts: `text` or `link`.
 */
export function splitLinks( text ) {
	const parts = [];
	let last = 0;
	for ( const match of String( text ).matchAll( URL_PATTERN ) ) {
		let link = match[ 0 ];
		let end = link.length;
		while ( end > 0 && TRAILING_PUNCTUATION.includes( link[ end - 1 ] ) ) {
			end--;
		}
		// Keep a ")" balanced by a "(" inside the link.
		while (
			')' === link[ end ] &&
			countOf( link.slice( 0, end ), '(' ) >
				countOf( link.slice( 0, end ), ')' )
		) {
			end++;
		}
		link = link.slice( 0, end );
		if ( match.index > last ) {
			parts.push( {
				type: 'text',
				value: text.slice( last, match.index ),
			} );
		}
		parts.push( { type: 'link', value: link } );
		last = match.index + link.length;
	}
	if ( last < text.length ) {
		parts.push( { type: 'text', value: text.slice( last ) } );
	}
	return parts;
}

/**
 * REST path of the task list or one task.
 *
 * @param {number} taskId Task ID, 0 for the list.
 * @return {string} Path.
 */
export const tasksPath = ( taskId ) =>
	taskId
		? `/fair-events/v1/my-marketing-tasks/${ taskId }`
		: '/fair-events/v1/my-marketing-tasks';

/**
 * Load the list or one task into the page state.
 *
 * @param {number}   taskId   Task ID, 0 for the list.
 * @param {Function} dispatch Reducer dispatch.
 * @param {string}   fallback Message for an error without one.
 * @return {Promise<void>} Resolves when the state is updated.
 */
export async function loadTasks( taskId, dispatch, fallback ) {
	dispatch( { type: 'loading' } );
	try {
		const data = await apiFetch( { path: tasksPath( taskId ) } );
		dispatch( { type: 'loaded', data } );
	} catch ( error ) {
		dispatch( { type: 'failed', message: error?.message || fallback } );
	}
}
