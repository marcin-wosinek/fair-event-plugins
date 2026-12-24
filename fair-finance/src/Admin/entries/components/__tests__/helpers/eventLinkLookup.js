/**
 * Event-link lookup fixtures shared by the entry form and split modal specs.
 */
import { act, fireEvent, screen, within } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

// jsdom has no layout; the suggestions scroll the active option.
export const stubScrollIntoView = () => {
	beforeAll( () => {
		window.HTMLElement.prototype.scrollIntoView = jest.fn();
	} );
	afterAll( () => {
		delete window.HTMLElement.prototype.scrollIntoView;
	} );
};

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

export const eventFields = () =>
	screen.queryAllByRole( 'combobox', { name: 'Event' } );

export const urlFields = () => screen.queryAllByLabelText( 'Or enter a URL' );

// Types into an event search and lets the debounced lookup run; needs fake
// timers.
export const searchIn = async ( input, term ) => {
	fireEvent.focus( input );
	fireEvent.change( input, { target: { value: term } } );
	await act( async () => {
		jest.advanceTimersByTime( 300 );
	} );
};

// Suggestions of the event search, without the options of native selects.
export const suggestions = () => {
	const list = screen.queryByRole( 'listbox' );
	return list ? within( list ).queryAllByRole( 'option' ) : [];
};

export const option = ( name ) => screen.getByRole( 'option', { name } );

// Moves to the first suggestion and takes it, as a keyboard user does.
export const pickFirstByKeyboard = ( input ) => {
	fireEvent.keyDown( input, { key: 'ArrowDown', code: 'ArrowDown' } );
	fireEvent.keyDown( input, { key: 'Enter', code: 'Enter' } );
};

export const applyUrl = ( input, url ) => {
	fireEvent.change( input, { target: { value: url } } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Use this URL' } ) );
};
