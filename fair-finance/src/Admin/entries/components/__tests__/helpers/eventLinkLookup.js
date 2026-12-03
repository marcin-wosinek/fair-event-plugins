/**
 * Event-link lookup fixtures shared by the entry form and split modal specs.
 */
import { act, fireEvent, screen } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

export const SEARCH_PLACEHOLDER = 'Search events or paste a URL...';

export const LOCAL_RESULT = {
	id: 31,
	title: 'Workshop &amp; Jam',
	start_date: '2026-05-01',
	display_url: 'https://example.com/events/jam',
};

// The shape the event-dates endpoint gives a configured event source.
export const EXTERNAL_RESULT = {
	id: 'source_park-42@partner.example.org',
	title: 'Workshop in the park',
	start_date: '2026-05-02',
	all_day: false,
	display_url: 'https://partner.example.org/events/park',
};

export const RESULT_WITHOUT_URL = {
	id: 32,
	title: 'Workshop draft',
	start_date: '2026-05-03',
	display_url: null,
};

export const isLookup = ( options ) =>
	options.path.startsWith( '/fair-events/v1/event-dates?' );

export const lookupCalls = () =>
	apiFetch.mock.calls.filter( ( [ options ] ) => isLookup( options ) );

// The first request that is not a lookup: the form's save.
export const savedData = () =>
	apiFetch.mock.calls.find( ( [ options ] ) => ! isLookup( options ) )[ 0 ]
		.data;

export const respondWithResults = ( results ) =>
	apiFetch.mockImplementation( ( options ) =>
		Promise.resolve( isLookup( options ) ? results : {} )
	);

export const deferred = () => {
	let resolve;
	const promise = new Promise( ( r ) => {
		resolve = r;
	} );
	return { promise, resolve };
};

// Types into a search field and lets the debounced lookup run; needs fake
// timers.
export const searchIn = async ( input, term ) => {
	fireEvent.change( input, { target: { value: term } } );
	await act( async () => {
		jest.advanceTimersByTime( 300 );
	} );
};

export const resultButton = ( name ) => screen.getByRole( 'button', { name } );
