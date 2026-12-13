/**
 * Event choices for the Sales Open Content block's event picker.
 *
 * @package FairEvents
 */

import apiFetch from '@wordpress/api-fetch';
import { useEffect, useMemo, useState } from '@wordpress/element';
import { sprintf, __ } from '@wordpress/i18n';
import { formatTimingStart } from 'fair-events-shared/src/dateTime.js';
import { getEventDisplayTitle } from 'fair-events-shared/src/event-utils.js';

/** Combobox value of the automatic "Current event" choice. */
export const CURRENT_EVENT_VALUE = '0';

const SEARCH_DELAY = 300;

/**
 * REST path of the latest single events and series, or those matching a
 * search. A series is listed once: its schedule controls all its dates.
 *
 * @param {string} search Title to search for; empty lists the latest events.
 * @return {string} REST path.
 */
export function getEventListPath( search = '' ) {
	const params = new URLSearchParams( {
		per_page: '100',
		orderby: 'start_date',
		order: 'desc',
	} );
	if ( search ) {
		params.set( 'search', search );
	}
	return `/fair-events/v1/event-dates/all?${ params.toString() }`;
}

/**
 * Label one event: its name and start, so same-named events stay
 * distinguishable.
 *
 * @param {Object} event Event date with `title`, `start_date`, `start_time`, `all_day`.
 * @return {string} Label such as "Yoga retreat — October 12, 2026 6:00 pm".
 */
export function getEventLabel( event ) {
	const title = getEventDisplayTitle( event?.title );
	const start = formatTimingStart( event );
	if ( ! start ) {
		return title;
	}
	return sprintf(
		/* translators: 1: event name, 2: event start date. */
		__( '%1$s — %2$s', 'fair-events' ),
		title,
		start
	);
}

/**
 * Load the picker's options: "Current event", then the latest events or
 * the search results. The selected event stays listed even when it is
 * outside those results, so a saved selection keeps its label.
 *
 * @param {number} selectedId        Selected event date ID, or 0.
 * @param {string} currentEventLabel Label of the automatic choice.
 * @return {{options: Array, isLoading: boolean, setSearch: Function}} Picker state.
 */
export default function useEventDateOptions( selectedId, currentEventLabel ) {
	const [ filter, setFilter ] = useState( '' );
	const [ search, setSearch ] = useState( '' );
	const [ events, setEvents ] = useState( [] );
	const [ isLoading, setIsLoading ] = useState( true );
	const [ selectedEvent, setSelectedEvent ] = useState( null );

	// Wait for a pause in typing before searching.
	useEffect( () => {
		const timer = setTimeout(
			() => setSearch( filter.trim() ),
			SEARCH_DELAY
		);
		return () => clearTimeout( timer );
	}, [ filter ] );

	useEffect( () => {
		let cancelled = false;
		setIsLoading( true );
		apiFetch( { path: getEventListPath( search ) } )
			.then( ( data ) => {
				if ( ! cancelled ) {
					setEvents( Array.isArray( data ) ? data : [] );
				}
			} )
			.catch( () => {
				if ( ! cancelled ) {
					setEvents( [] );
				}
			} )
			.finally( () => {
				if ( ! cancelled ) {
					setIsLoading( false );
				}
			} );
		return () => {
			cancelled = true;
		};
	}, [ search ] );

	const selectedInList = events.some( ( event ) => event.id === selectedId );

	useEffect( () => {
		if ( ! selectedId || selectedInList ) {
			return undefined;
		}
		let cancelled = false;
		apiFetch( { path: `/fair-events/v1/event-dates/${ selectedId }` } )
			.then( ( data ) => {
				if ( ! cancelled && data?.id === selectedId ) {
					setSelectedEvent( data );
				}
			} )
			.catch( () => {} );
		return () => {
			cancelled = true;
		};
	}, [ selectedId, selectedInList ] );

	const options = useMemo( () => {
		const listed = [ ...events ];
		if (
			selectedId &&
			! selectedInList &&
			selectedEvent?.id === selectedId
		) {
			listed.unshift( selectedEvent );
		}
		return [
			{ value: CURRENT_EVENT_VALUE, label: currentEventLabel },
			...listed.map( ( event ) => ( {
				value: String( event.id ),
				label: getEventLabel( event ),
			} ) ),
		];
	}, [
		events,
		selectedId,
		selectedInList,
		selectedEvent,
		currentEventLabel,
	] );

	return { options, isLoading, setSearch: setFilter };
}
