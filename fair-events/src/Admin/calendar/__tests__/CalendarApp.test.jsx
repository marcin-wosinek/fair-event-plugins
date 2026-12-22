/**
 * @jest-environment jsdom
 *
 * Tests for the admin calendar's category filter (#1850): selection, clearing,
 * month navigation, URL initialization and Back/Forward restoration, invalid
 * categories, request races, pagination, and the empty-results state.
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	waitFor,
	fireEvent,
	act,
	within,
	cleanup,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import CalendarApp, { EVENTS_PER_PAGE } from '../CalendarApp.js';

// The a11y speak region repeats a Notice's text, so match the Notice itself.
const NOTICE = { selector: '.components-notice__content' };

jest.mock( '@wordpress/api-fetch' );

jest.mock(
	'../components/QuickEventModal.js',
	() =>
		( { date, onClose, onSuccess } ) => (
			<div role="dialog" aria-label="Quick Add Event">
				<span data-testid="quick-add-date">
					{ `${ date.getFullYear() }-${ date.getMonth() + 1 }-${ date.getDate() }` }
				</span>
				<button
					onClick={ () => onSuccess( { id: 7, title: 'Created' } ) }
				>
					Finish quick event
				</button>
				<button
					onClick={ () =>
						onSuccess(
							{ id: 7, title: 'Created' },
							{
								linkFailure: {
									postId: 12,
									postTitle: 'About us',
									message: 'Link refused.',
								},
							}
						)
					}
				>
					Finish with failed link
				</button>
				<button onClick={ onClose }>Cancel quick event</button>
			</div>
		)
);

const BASE_PATH = '/wp-admin/admin.php';

const categories = [
	{ id: 3, name: 'Music', slug: 'music' },
	{ id: 4, name: 'Sports', slug: 'sports' },
	{ id: 5, name: 'Música', slug: 'musica', language: 'Español' },
	{ id: 1, name: 'Uncategorized', slug: 'uncategorized' },
];

function makeEvent( title, day, month = 7 ) {
	return {
		uid: `standalone_${ title.length }${ day }@example.com`,
		title,
		start: `2026-${ String( month ).padStart( 2, '0' ) }-${ String(
			day
		).padStart( 2, '0' ) }T10:00:00`,
		end: '',
		url: '',
	};
}

// Events per category slug ('' = All categories).
let eventsBySlug;
let categoriesResponse;
let eventsResponder;

function eventsPathParams( path ) {
	return new URLSearchParams( path.split( '?' )[ 1 ] );
}

function allEventsCalls() {
	return apiFetch.mock.calls
		.map( ( [ options ] ) => options.path )
		.filter( ( path ) => path.startsWith( '/fair-events/v1/events?' ) )
		.map( eventsPathParams );
}

// The grid's request covers at most six weeks; the lookahead covers three
// calendar months (#2654).
function spanDays( params ) {
	return (
		( new Date( params.get( 'end_date' ) ) -
			new Date( params.get( 'start_date' ) ) ) /
		86400000
	);
}

function isLookahead( params ) {
	return spanDays( params ) > 45;
}

function eventsCalls() {
	return allEventsCalls().filter( ( params ) => ! isLookahead( params ) );
}

function lookaheadCalls() {
	return allEventsCalls().filter( isLookahead );
}

function setUrl( search ) {
	window.history.replaceState( null, '', `${ BASE_PATH }${ search }` );
}

function urlParams() {
	return new URLSearchParams( window.location.search );
}

function goBackTo( search ) {
	act( () => {
		setUrl( search );
		window.dispatchEvent( new PopStateEvent( 'popstate' ) );
	} );
}

function categorySelect() {
	return screen.getByLabelText( 'Category' );
}

async function renderApp() {
	render( <CalendarApp /> );
	await waitFor( () => expect( categorySelect() ).toBeEnabled() );
	await waitFor( () =>
		expect(
			document.querySelector( '.fair-events-calendar-grid' )
		).toBeInTheDocument()
	);
}

beforeEach( () => {
	jest.useRealTimers();
	window.fairEventsCalendarData = { startOfWeek: 1, manageEventUrl: '' };
	setUrl( '?page=fair-events-calendar&month=2026-07' );
	categoriesResponse = () => Promise.resolve( categories );
	eventsBySlug = {
		'': [
			makeEvent( 'Concert', 10 ),
			makeEvent( 'Match', 12 ),
			makeEvent( 'Plain event', 14 ),
		],
		music: [ makeEvent( 'Concert', 10 ) ],
		sports: [ makeEvent( 'Match', 12 ) ],
		musica: [],
		uncategorized: [ makeEvent( 'Plain event', 14 ) ],
	};
	eventsResponder = ( params ) =>
		Promise.resolve( {
			events: eventsBySlug[ params.get( 'categories' ) || '' ] || [],
		} );
	apiFetch.mockReset();
	apiFetch.mockImplementation( ( { path } ) => {
		if (
			path === '/fair-events/v1/sources/categories?all_languages=true'
		) {
			return categoriesResponse();
		}
		if ( path.startsWith( '/fair-events/v1/events?' ) ) {
			return eventsResponder( eventsPathParams( path ) );
		}
		return Promise.reject( new Error( `Unexpected path ${ path }` ) );
	} );
} );

it( 'shows a labelled category filter defaulting to All categories', async () => {
	await renderApp();

	expect( categorySelect() ).toHaveValue( '' );
	expect(
		screen.getByRole( 'option', { name: 'All categories' } )
	).toBeInTheDocument();
	// Every category is offered, including Uncategorized, with its language.
	expect(
		screen.getByRole( 'option', { name: 'Uncategorized' } )
	).toBeInTheDocument();
	expect(
		screen.getByRole( 'option', { name: 'Música — Español' } )
	).toBeInTheDocument();

	expect( await screen.findByText( 'Plain event' ) ).toBeInTheDocument();
	const [ params ] = eventsCalls();
	expect( params.get( 'categories' ) ).toBeNull();
	expect( params.get( 'context' ) ).toBe( 'edit' );
	expect( params.get( 'per_page' ) ).toBe( String( EVENTS_PER_PAGE ) );
	expect( urlParams().get( 'category' ) ).toBeNull();
} );

it( 'filters by the selected category and puts its ID in the URL', async () => {
	await renderApp();
	await screen.findByText( 'Plain event' );
	const historyLength = window.history.length;

	fireEvent.change( categorySelect(), { target: { value: '3' } } );

	expect( await screen.findByText( 'Concert' ) ).toBeInTheDocument();
	await waitFor( () =>
		expect( screen.queryByText( 'Match' ) ).not.toBeInTheDocument()
	);
	expect( eventsCalls().at( -1 ).get( 'categories' ) ).toBe( 'music' );
	expect( urlParams().get( 'category' ) ).toBe( '3' );
	expect( urlParams().get( 'month' ) ).toBe( '2026-07' );
	expect( urlParams().get( 'page' ) ).toBe( 'fair-events-calendar' );
	expect( window.history.length ).toBe( historyLength + 1 );
} );

it( 'clearing the filter restores all events and removes the URL parameter', async () => {
	setUrl( '?page=fair-events-calendar&month=2026-07&category=4' );
	await renderApp();
	expect( await screen.findByText( 'Match' ) ).toBeInTheDocument();
	expect( screen.queryByText( 'Plain event' ) ).not.toBeInTheDocument();

	fireEvent.change( categorySelect(), { target: { value: '' } } );

	expect( await screen.findByText( 'Plain event' ) ).toBeInTheDocument();
	expect( screen.getByText( 'Concert' ) ).toBeInTheDocument();
	expect( urlParams().has( 'category' ) ).toBe( false );
	expect( eventsCalls().at( -1 ).get( 'categories' ) ).toBeNull();
} );

it( 'keeps the category through Previous, Next, and Today', async () => {
	setUrl( '?page=fair-events-calendar&month=2026-07&category=3' );
	await renderApp();
	await screen.findByText( 'Concert' );

	fireEvent.click( screen.getByRole( 'button', { name: 'Next' } ) );
	await waitFor( () =>
		expect( urlParams().get( 'month' ) ).toBe( '2026-08' )
	);
	expect( urlParams().get( 'category' ) ).toBe( '3' );
	await waitFor( () => {
		const params = eventsCalls().at( -1 );
		expect( params.get( 'start_date' ) ).toBe( '2026-07-27' );
		expect( params.get( 'categories' ) ).toBe( 'music' );
	} );

	fireEvent.click( screen.getByRole( 'button', { name: 'Previous' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Previous' } ) );
	await waitFor( () =>
		expect( urlParams().get( 'month' ) ).toBe( '2026-06' )
	);
	expect( urlParams().get( 'category' ) ).toBe( '3' );

	fireEvent.click( screen.getByRole( 'button', { name: 'Today' } ) );
	const today = new Date();
	const todayMonth = `${ today.getFullYear() }-${ String(
		today.getMonth() + 1
	).padStart( 2, '0' ) }`;
	await waitFor( () =>
		expect( urlParams().get( 'month' ) ).toBe( todayMonth )
	);
	expect( urlParams().get( 'category' ) ).toBe( '3' );
	await waitFor( () =>
		expect( eventsCalls().at( -1 ).get( 'categories' ) ).toBe( 'music' )
	);
	expect( categorySelect() ).toHaveValue( '3' );
} );

it( 'initializes month and category from the URL on reload', async () => {
	setUrl( '?page=fair-events-calendar&month=2026-09&category=4' );
	await renderApp();

	await waitFor( () => {
		const params = eventsCalls().at( -1 );
		expect( params.get( 'categories' ) ).toBe( 'sports' );
		expect( params.get( 'start_date' ) ).toBe( '2026-08-31' );
	} );
	expect( categorySelect() ).toHaveValue( '4' );
	expect( screen.getByText( 'September 2026' ) ).toBeInTheDocument();
} );

it( 'restores month and category on Back/Forward without pushing history', async () => {
	await renderApp();
	await screen.findByText( 'Plain event' );

	fireEvent.change( categorySelect(), { target: { value: '3' } } );
	await waitFor( () => expect( urlParams().get( 'category' ) ).toBe( '3' ) );
	const historyLength = window.history.length;

	// Back within the same month: only the category changes.
	goBackTo( '?page=fair-events-calendar&month=2026-07' );
	await waitFor( () => expect( categorySelect() ).toHaveValue( '' ) );
	expect( await screen.findByText( 'Plain event' ) ).toBeInTheDocument();

	// Forward again.
	goBackTo( '?page=fair-events-calendar&month=2026-07&category=3' );
	await waitFor( () => expect( categorySelect() ).toHaveValue( '3' ) );
	await waitFor( () =>
		expect( screen.queryByText( 'Plain event' ) ).not.toBeInTheDocument()
	);

	// Back to a different month and category.
	goBackTo( '?page=fair-events-calendar&month=2026-05&category=4' );
	await waitFor( () => expect( categorySelect() ).toHaveValue( '4' ) );
	expect( screen.getByText( 'May 2026' ) ).toBeInTheDocument();
	expect( window.history.length ).toBe( historyLength );
} );

it.each( [
	[ 'deleted', '99' ],
	[ 'malformed', 'abc' ],
	[ 'zero', '0' ],
] )(
	'falls back to All categories for a %s category in the URL',
	async ( _label, value ) => {
		setUrl(
			`?page=fair-events-calendar&month=2026-07&category=${ value }`
		);
		const historyLength = window.history.length;
		await renderApp();

		expect( await screen.findByText( 'Plain event' ) ).toBeInTheDocument();
		expect( categorySelect() ).toHaveValue( '' );
		expect( urlParams().has( 'category' ) ).toBe( false );
		expect( urlParams().get( 'month' ) ).toBe( '2026-07' );
		expect( window.history.length ).toBe( historyLength );
		// The calendar never requested an unresolved slug.
		for ( const params of eventsCalls() ) {
			expect( params.get( 'categories' ) ).toBeNull();
		}
	}
);

it( 'keeps the selection when categories fail to load', async () => {
	setUrl( '?page=fair-events-calendar&month=2026-07&category=3' );
	categoriesResponse = () => Promise.reject( new Error( 'Network down' ) );
	render( <CalendarApp /> );

	expect(
		await screen.findByText( 'Network down', NOTICE )
	).toBeInTheDocument();
	expect( urlParams().get( 'category' ) ).toBe( '3' );
	expect( categorySelect() ).toHaveValue( '3' );
	expect(
		document.querySelector( '.fair-events-calendar-schedule-message' )
	).not.toBeInTheDocument();
	expect( allEventsCalls() ).toHaveLength( 0 );
} );

it( 'shows a message and keeps the dated grid when a category has no matches', async () => {
	setUrl( '?page=fair-events-calendar&month=2026-07&category=5' );
	await renderApp();

	expect(
		await screen.findByText(
			/No events in "Música — Español" are scheduled/
		)
	).toBeInTheDocument();
	const grid = document.querySelector( '.fair-events-calendar-grid' );
	expect( grid ).toHaveClass( 'is-grid-forced' );
	expect( grid.querySelectorAll( '.fair-events-calendar-day' ) ).toHaveLength(
		35
	);
	// The agenda's own empty state is not shown alongside it.
	expect(
		screen.queryByText( 'No events this month.' )
	).not.toBeInTheDocument();
} );

it( 'does not show the empty message while loading or after an error', async () => {
	setUrl( '?page=fair-events-calendar&month=2026-07&category=5' );
	let rejectEvents;
	eventsResponder = ( params ) =>
		isLookahead( params )
			? Promise.resolve( { events: [] } )
			: new Promise( ( _resolve, reject ) => {
					rejectEvents = reject;
				} );
	render( <CalendarApp /> );
	await waitFor( () => expect( rejectEvents ).toBeDefined() );
	expect( screen.queryByText( /No events/ ) ).not.toBeInTheDocument();

	await act( async () => rejectEvents( new Error( 'Server error' ) ) );

	expect(
		await screen.findByText( 'Server error', NOTICE )
	).toBeInTheDocument();
	expect( screen.queryByText( /No events/ ) ).not.toBeInTheDocument();
	expect(
		screen.queryByRole( 'button', { name: 'Show all categories' } )
	).not.toBeInTheDocument();
} );

it( 'names the empty range of an empty unfiltered month and keeps its grid', async () => {
	eventsBySlug[ '' ] = [];
	await renderApp();
	expect(
		await screen.findByText(
			'No events are scheduled from July 1 through October 31.'
		)
	).toBeInTheDocument();
	expect(
		document.querySelector( '.fair-events-calendar-grid' )
	).toHaveClass( 'is-grid-forced' );
	// The agenda's own empty state is not shown alongside it.
	expect(
		document.querySelector( '.fair-events-calendar-empty' )
	).not.toBeInTheDocument();
	expect(
		screen.queryByRole( 'button', { name: 'Show all categories' } )
	).not.toBeInTheDocument();
} );

it( 'does not report a failed request as an empty month', async () => {
	eventsResponder = () => Promise.reject( new Error( 'Server error' ) );
	render( <CalendarApp /> );

	expect(
		await screen.findByText( 'Server error', NOTICE )
	).toBeInTheDocument();
	expect(
		document.querySelector( '.fair-events-calendar-grid' )
	).toBeInTheDocument();
	expect(
		screen.queryByText( 'No events this month.' )
	).not.toBeInTheDocument();
} );

describe( 'admin language for month and weekday names (#2523)', () => {
	function weekdayHeadings() {
		return [
			...document.querySelectorAll( '.fair-events-calendar-weekday' ),
		].map( ( el ) => el.textContent );
	}

	it( 'uses Spanish names with a Monday start, whatever the browser language', async () => {
		window.fairEventsCalendarData = {
			startOfWeek: 1,
			manageEventUrl: '',
			locale: 'es_ES',
		};
		await renderApp();

		expect(
			screen.getByRole( 'heading', { name: 'julio de 2026' } )
		).toBeInTheDocument();
		expect( weekdayHeadings()[ 0 ] ).toBe( 'lun' );
		expect( weekdayHeadings()[ 6 ] ).toBe( 'dom' );
	} );

	it( 'uses English names with a Sunday start and keeps events on their day', async () => {
		window.fairEventsCalendarData = {
			startOfWeek: 0,
			manageEventUrl: '',
			locale: 'en_US',
		};
		await renderApp();

		expect(
			screen.getByRole( 'heading', { name: 'July 2026' } )
		).toBeInTheDocument();
		expect( weekdayHeadings()[ 0 ] ).toBe( 'Sun' );
		const concertDay = screen
			.getByText( 'Concert' )
			.closest( '.fair-events-calendar-day' );
		expect(
			concertDay.querySelector( '.fair-events-calendar-day-number' )
		).toHaveTextContent( '10' );
	} );
} );

it( 'keeps creation actions and management links on the shared calendar', async () => {
	window.fairEventsCalendarData = {
		startOfWeek: 1,
		manageEventUrl: '/wp-admin/admin.php?page=fair-events-manage-event',
	};
	eventsBySlug[ '' ] = [
		{ ...makeEvent( 'Concert', 10 ), uid: 'standalone_42@example.com' },
		{ ...makeEvent( '', 11 ), uid: 'standalone_43@example.com' },
	];
	await renderApp();

	expect(
		await screen.findByRole( 'link', { name: /Concert/ } )
	).toHaveAttribute(
		'href',
		'/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=42'
	);
	expect( screen.getByText( '(untitled event)' ) ).toBeInTheDocument();
	// The heading's Add event button, a "+" on the two event days and the
	// four adjacent-month days, and a date button on each empty July day.
	expect(
		screen.getAllByRole( 'button', { name: 'Add event' } )
	).toHaveLength( 7 );
	expect(
		screen.getAllByRole( 'button', { name: /^Add event on / } )
	).toHaveLength( 29 );
} );

it( 'reveals the hidden events of a busy filtered date in a dialog (#2550)', async () => {
	window.fairEventsCalendarData = {
		startOfWeek: 1,
		manageEventUrl: '/wp-admin/admin.php?page=fair-events-manage-event',
	};
	const busyDay = [ 1, 2, 3, 4, 5 ].map( ( n ) => ( {
		...makeEvent( `Music ${ n }`, 10 ),
		uid: `standalone_${ 60 + n }@example.com`,
	} ) );
	busyDay[ 4 ].url = 'https://example.com/music-5';
	eventsBySlug.music = [
		...busyDay,
		{
			...makeEvent( 'Music other day', 11 ),
			uid: 'standalone_70@example.com',
		},
	];
	eventsBySlug[ '' ] = [
		...eventsBySlug.music,
		{
			...makeEvent( 'Sports match', 10 ),
			uid: 'standalone_80@example.com',
		},
	];
	setUrl( '?page=fair-events-calendar&month=2026-07&category=3' );
	await renderApp();
	await screen.findByText( 'Music 1' );
	const historyLength = window.history.length;

	// Only the busy date gets an overflow control.
	const trigger = screen.getByRole( 'button', {
		name: /^Show 2 more events on .*10/,
	} );
	expect( trigger ).toHaveTextContent( '+2 more' );
	expect(
		document.querySelectorAll( '.fair-events-calendar-more' )
	).toHaveLength( 1 );

	fireEvent.click( trigger );

	const dialog = await screen.findByRole( 'dialog' );
	const rows = within( dialog ).getAllByRole( 'link', { name: /Music/ } );
	expect( rows.map( ( row ) => row.textContent ) ).toEqual( [
		'Music 4',
		'Music 5',
	] );
	expect( rows[ 0 ] ).toHaveAttribute(
		'href',
		'/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=64'
	);
	expect(
		within( dialog ).getByTitle( 'Open link destination' )
	).toHaveAttribute( 'href', 'https://example.com/music-5' );
	// Visible rows, other dates, and filtered-out events stay out.
	expect( within( dialog ).queryByText( 'Music 1' ) ).not.toBeInTheDocument();
	expect(
		within( dialog ).queryByText( 'Music other day' )
	).not.toBeInTheDocument();
	expect( screen.queryByText( 'Sports match' ) ).not.toBeInTheDocument();
	// The month, filter, and history stay put.
	expect( urlParams().get( 'month' ) ).toBe( '2026-07' );
	expect( urlParams().get( 'category' ) ).toBe( '3' );
	expect( window.history.length ).toBe( historyLength );
} );

it( 'ignores an obsolete response that arrives after a newer selection', async () => {
	const pending = {};
	eventsResponder = ( params ) => {
		const slug = params.get( 'categories' ) || '';
		if ( slug === 'music' ) {
			return new Promise( ( resolve ) => {
				pending.music = resolve;
			} );
		}
		return Promise.resolve( { events: eventsBySlug[ slug ] } );
	};
	await renderApp();
	await screen.findByText( 'Plain event' );

	fireEvent.change( categorySelect(), { target: { value: '3' } } );
	await waitFor( () => expect( pending.music ).toBeDefined() );
	fireEvent.change( categorySelect(), { target: { value: '4' } } );
	expect( await screen.findByText( 'Match' ) ).toBeInTheDocument();

	await act( async () =>
		pending.music( { events: [ makeEvent( 'Stale concert', 10 ) ] } )
	);

	expect( screen.queryByText( 'Stale concert' ) ).not.toBeInTheDocument();
	expect( screen.getByText( 'Match' ) ).toBeInTheDocument();
} );

it( 'fetches every page until a short page', async () => {
	const fullPage = Array.from( { length: EVENTS_PER_PAGE }, ( _, i ) => ( {
		...makeEvent( 'Bulk', 1 ),
		uid: `standalone_${ i }@example.com`,
	} ) );
	eventsResponder = ( params ) =>
		Promise.resolve( {
			events:
				params.get( 'page' ) === '1'
					? fullPage
					: [ makeEvent( 'Second page event', 20 ) ],
		} );
	await renderApp();

	expect(
		await screen.findByText( 'Second page event' )
	).toBeInTheDocument();
	expect( eventsCalls().map( ( params ) => params.get( 'page' ) ) ).toEqual( [
		'1',
		'2',
	] );
} );

it( 'refreshes the filtered view after creating an event', async () => {
	setUrl( '?page=fair-events-calendar&month=2026-07&category=3' );
	await renderApp();
	await screen.findByText( 'Concert' );
	const callsBefore = eventsCalls().length;

	fireEvent.click(
		within(
			document.querySelector( '.fair-events-calendar-page-header' )
		).getByRole( 'button', { name: 'Add event' } )
	);
	fireEvent.click(
		screen.getByRole( 'button', { name: 'Finish quick event' } )
	);

	await waitFor( () =>
		expect( eventsCalls().length ).toBe( callsBefore + 1 )
	);
	expect( eventsCalls().at( -1 ).get( 'categories' ) ).toBe( 'music' );
	await waitFor( () =>
		expect( lookaheadCalls().at( -1 ).get( 'categories' ) ).toBe( 'music' )
	);
	expect(
		screen.getAllByText( /Event "Created" created\./ ).length
	).toBeGreaterThan( 0 );
} );

describe( 'notices and recovery (#2823)', () => {
	const LINK_FAILURE = { selector: '.components-notice__content p' };

	function openQuickAdd() {
		fireEvent.click(
			within(
				document.querySelector( '.fair-events-calendar-page-header' )
			).getByRole( 'button', { name: 'Add event' } )
		);
	}

	function createCalls() {
		return apiFetch.mock.calls.filter(
			( [ options ] ) =>
				options.method === 'POST' &&
				options.path === '/fair-events/v1/event-dates'
		);
	}

	function linkCalls() {
		return apiFetch.mock.calls.filter(
			( [ options ] ) =>
				options.path === '/fair-events/v1/event-dates/7/link-post'
		);
	}

	it( 'reports a failed month load as an error notice and clears it on the next successful request', async () => {
		setUrl( '?page=fair-events-calendar&month=2026-07&category=3' );
		let failMonth = true;
		eventsResponder = ( params ) => {
			if ( ! isLookahead( params ) && failMonth ) {
				return Promise.reject( new Error( 'Server error' ) );
			}
			return Promise.resolve( {
				events: eventsBySlug[ params.get( 'categories' ) || '' ] || [],
			} );
		};
		render( <CalendarApp /> );

		const message = await screen.findByText( 'Server error', NOTICE );
		expect( message.closest( '.components-notice' ) ).toHaveClass(
			'is-error'
		);
		expect(
			message
				.closest( '.components-notice' )
				.querySelector( '.components-notice__dismiss' )
		).toBeNull();
		// The view stays usable: filter, navigation and grid remain.
		expect( categorySelect() ).toHaveValue( '3' );
		expect(
			document.querySelector( '.fair-events-calendar-grid' )
		).toBeInTheDocument();

		failMonth = false;
		fireEvent.click( screen.getByRole( 'button', { name: 'Next' } ) );
		await waitFor( () =>
			expect(
				screen.queryByText( 'Server error', NOTICE )
			).not.toBeInTheDocument()
		);
		expect( categorySelect() ).toHaveValue( '3' );
		expect( urlParams().get( 'month' ) ).toBe( '2026-08' );
		expect( eventsCalls().at( -1 ).get( 'categories' ) ).toBe( 'music' );
	} );

	it( 'shows a failed lookahead as a warning outside the status region and clears it after a retry', async () => {
		setUrl( '?page=fair-events-calendar&month=2026-07&category=3' );
		let failLookahead = true;
		eventsResponder = ( params ) => {
			if ( isLookahead( params ) && failLookahead ) {
				return Promise.reject( new Error( 'Timeout' ) );
			}
			return Promise.resolve( {
				events: eventsBySlug[ params.get( 'categories' ) || '' ] || [],
			} );
		};
		await renderApp();

		const message = await screen.findByText(
			/Could not check the next three months\. Timeout/,
			NOTICE
		);
		const notice = message.closest( '.components-notice' );
		expect( notice ).toHaveClass( 'is-warning' );
		expect( notice.closest( '[role="status"]' ) ).toBeNull();
		expect(
			document.querySelector( '.fair-events-calendar-schedule' )
		).not.toHaveTextContent( /Could not check/ );
		expect( categorySelect() ).toHaveValue( '3' );

		failLookahead = false;
		fireEvent.click(
			within( notice ).getByRole( 'button', { name: 'Try again' } )
		);
		await waitFor( () =>
			expect(
				screen.queryByText( /Could not check/, NOTICE )
			).not.toBeInTheDocument()
		);
		expect( lookaheadCalls().at( -1 ).get( 'categories' ) ).toBe( 'music' );
	} );

	it( 'reports a created event whose post link failed and retries the link without creating another event', async () => {
		let failLink = true;
		const base = apiFetch.getMockImplementation();
		apiFetch.mockImplementation( ( options ) => {
			if ( options.path === '/fair-events/v1/event-dates/7/link-post' ) {
				return failLink
					? Promise.reject( new Error( 'Still refused.' ) )
					: Promise.resolve( {} );
			}
			return base( options );
		} );
		await renderApp();

		openQuickAdd();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Finish with failed link' } )
		);

		const message = await screen.findByText(
			'Event "Created" was created, but it could not be linked to "About us". Link refused.',
			LINK_FAILURE
		);
		const notice = message.closest( '.components-notice' );
		expect( notice ).toHaveClass( 'is-warning' );
		expect(
			screen.queryByText( /Event "Created" created\./, NOTICE )
		).not.toBeInTheDocument();

		const retry = within( notice ).getByRole( 'button', {
			name: 'Try linking again',
		} );
		fireEvent.click( retry );
		fireEvent.click( retry );
		expect(
			await screen.findByText( /Still refused\./, LINK_FAILURE )
		).toBeInTheDocument();
		expect( linkCalls() ).toHaveLength( 1 );

		failLink = false;
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Try linking again' } )
		);
		expect(
			await screen.findByText( /Event "Created" created\./, NOTICE )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Try linking again' } )
		).not.toBeInTheDocument();
		expect( linkCalls() ).toHaveLength( 2 );
		expect( linkCalls().at( -1 )[ 0 ].data ).toEqual( { post_id: 12 } );
		expect( createCalls() ).toHaveLength( 0 );
	} );
} );

describe( 'past days on the mobile agenda (#2446)', () => {
	let originalMatchMedia;

	function novemberEvent( title, day, time = '10:00:00' ) {
		return {
			...makeEvent( title, day, 11 ),
			start: `2026-11-${ String( day ).padStart( 2, '0' ) }T${ time }`,
		};
	}

	function pastDisclosure() {
		return document.querySelector( 'details.fair-events-calendar-past' );
	}

	function pastSummary() {
		return screen.getByText( 'Past events', { selector: 'summary' } );
	}

	beforeEach( () => {
		// Fake only the clock; promises and waitFor keep real timers.
		jest.useFakeTimers( {
			now: new Date( 2026, 10, 22, 12, 0 ),
			doNotFake: [
				'setTimeout',
				'clearTimeout',
				'setInterval',
				'clearInterval',
				'setImmediate',
				'clearImmediate',
				'queueMicrotask',
				'nextTick',
				'requestAnimationFrame',
				'cancelAnimationFrame',
			],
		} );
		originalMatchMedia = window.matchMedia;
		window.matchMedia = jest.fn( ( query ) => ( {
			matches: true,
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {},
		} ) );
		setUrl( '?page=fair-events-calendar&month=2026-11' );
		eventsBySlug = {
			'': [
				novemberEvent( 'Past concert', 3 ),
				novemberEvent( 'Past match', 10 ),
				novemberEvent( 'Morning run', 22, '07:30:00' ),
				novemberEvent( 'Upcoming concert', 25 ),
			],
			music: [
				novemberEvent( 'Past concert', 3 ),
				novemberEvent( 'Upcoming concert', 25 ),
			],
			sports: [ novemberEvent( 'Upcoming match', 24 ) ],
		};
	} );

	afterEach( () => {
		window.matchMedia = originalMatchMedia;
	} );

	it( 'collapses past days of the current month and keeps today visible', async () => {
		await renderApp();

		const details = pastDisclosure();
		expect( details ).not.toHaveAttribute( 'open' );
		expect( details ).toHaveTextContent( 'Past concert' );
		expect( details ).toHaveTextContent( 'Past match' );
		expect( details ).not.toHaveTextContent( 'Morning run' );
		expect( details ).not.toHaveTextContent( 'Upcoming concert' );
		expect( screen.getByText( 'Morning run' ) ).toBeVisible();

		fireEvent.click( pastSummary() );
		expect( details ).toHaveAttribute( 'open' );
		fireEvent.click( pastSummary() );
		expect( details ).not.toHaveAttribute( 'open' );
	} );

	it( 'regroups and collapses again after a category change', async () => {
		await renderApp();
		fireEvent.click( pastSummary() );
		expect( pastDisclosure() ).toHaveAttribute( 'open' );

		fireEvent.change( categorySelect(), { target: { value: '3' } } );
		await waitFor( () =>
			expect( pastDisclosure() ).not.toHaveTextContent( 'Past match' )
		);
		expect( pastDisclosure() ).toHaveTextContent( 'Past concert' );
		expect( pastDisclosure() ).not.toHaveAttribute( 'open' );

		// A category without past events shows no disclosure.
		fireEvent.change( categorySelect(), { target: { value: '4' } } );
		await waitFor( () =>
			expect( screen.getByText( 'Upcoming match' ) ).toBeInTheDocument()
		);
		expect( pastDisclosure() ).not.toBeInTheDocument();
	} );

	it( 'lists every day in other months and collapses again on Today', async () => {
		await renderApp();
		fireEvent.click( pastSummary() );

		eventsBySlug[ '' ] = [ novemberEvent( 'December party', 2 ) ];
		fireEvent.click( screen.getByRole( 'button', { name: 'Next' } ) );
		await waitFor( () =>
			expect( urlParams().get( 'month' ) ).toBe( '2026-12' )
		);
		await waitFor( () =>
			expect(
				document.querySelector( '.fair-events-calendar-grid' )
			).toBeInTheDocument()
		);
		expect( pastDisclosure() ).not.toBeInTheDocument();

		eventsBySlug[ '' ] = [
			novemberEvent( 'Past concert', 3 ),
			novemberEvent( 'Upcoming concert', 25 ),
		];
		fireEvent.click( screen.getByRole( 'button', { name: 'Today' } ) );
		await waitFor( () => expect( pastDisclosure() ).toBeInTheDocument() );
		expect( pastDisclosure() ).not.toHaveAttribute( 'open' );
		expect( pastDisclosure() ).toHaveTextContent( 'Past concert' );
	} );
} );

describe( 'schedule lookahead (#2654)', () => {
	// Events per slug for the lookahead request, keyed like eventsBySlug.
	let lookaheadBySlug;

	function dayEvent( title, date, extra = {} ) {
		return {
			uid: `standalone_${ title.length }_${ date }@example.com`,
			title,
			start: `${ date }T10:00:00`,
			end: `${ date }T12:00:00`,
			start_date: date,
			end_date: date,
			url: '',
			...extra,
		};
	}

	// Unmount and forget earlier requests before a second scenario.
	function cleanupAndRender() {
		cleanup();
		apiFetch.mockClear();
	}

	function scheduleMessage() {
		return document.querySelector(
			'.fair-events-calendar-schedule-message'
		);
	}

	beforeEach( () => {
		// Fake only the clock, so December 2026 is not the current month.
		jest.useFakeTimers( {
			now: new Date( 2026, 10, 22, 12, 0 ),
			doNotFake: [
				'setTimeout',
				'clearTimeout',
				'setInterval',
				'clearInterval',
				'setImmediate',
				'clearImmediate',
				'queueMicrotask',
				'nextTick',
				'requestAnimationFrame',
				'cancelAnimationFrame',
			],
		} );
		setUrl( '?page=fair-events-calendar&month=2026-12' );
		eventsBySlug = {
			'': [
				dayEvent( 'Yoga', '2026-12-05' ),
				dayEvent( 'Ceramics', '2026-12-30' ),
			],
			music: [ dayEvent( 'Concert', '2026-12-12' ) ],
			sports: [],
			musica: [],
			uncategorized: [],
		};
		lookaheadBySlug = {};
		eventsResponder = ( params ) => {
			const slug = params.get( 'categories' ) || '';
			const source = isLookahead( params )
				? lookaheadBySlug
				: eventsBySlug;
			return Promise.resolve( { events: source[ slug ] || [] } );
		};
	} );

	it( 'checks January through March for December and names the gap', async () => {
		await renderApp();

		expect(
			await screen.findByText(
				'After December 30, no events are scheduled through March 31.'
			)
		).toBeInTheDocument();
		const [ params ] = lookaheadCalls();
		expect( params.get( 'start_date' ) ).toBe( '2027-01-01' );
		expect( params.get( 'end_date' ) ).toBe( '2027-03-31' );
		expect( params.get( 'context' ) ).toBe( 'edit' );
		expect( params.get( 'categories' ) ).toBeNull();
	} );

	it( 'treats March 31 as scheduled and April 1 as outside the window', async () => {
		lookaheadBySlug[ '' ] = [ dayEvent( 'Spring', '2027-03-31' ) ];
		await renderApp();
		await waitFor( () => expect( lookaheadCalls() ).toHaveLength( 1 ) );
		// The month has events and March 31 is inside the window.
		await waitFor( () =>
			expect(
				screen.queryByText( /Checking the next three months/ )
			).not.toBeInTheDocument()
		);
		expect( scheduleMessage() ).not.toBeInTheDocument();

		cleanupAndRender();
		lookaheadBySlug[ '' ] = [ dayEvent( 'April', '2027-04-01' ) ];
		await renderApp();
		expect(
			await screen.findByText(
				'After December 30, no events are scheduled through March 31.'
			)
		).toBeInTheDocument();
	} );

	it( 'ignores adjacent-month cells for the month but finds them ahead', async () => {
		// 2027-01-02 is a trailing cell of the December grid.
		eventsBySlug[ '' ] = [ dayEvent( 'Early January', '2027-01-02' ) ];
		await renderApp();

		const message = await screen.findByText(
			'No events this month. The next event is on January 2.'
		);
		expect( message ).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Go to January 2027' } )
		).toBeInTheDocument();
		expect(
			document.querySelector( '.fair-events-calendar-grid' )
		).toHaveClass( 'is-grid-forced' );
	} );

	it( 'uses the last occupied day of a spanning event and counts one continuing ahead', async () => {
		eventsBySlug[ '' ] = [
			dayEvent( 'Retreat', '2026-11-28', { end_date: '2026-12-02' } ),
		];
		await renderApp();
		expect(
			await screen.findByText(
				'After December 2, no events are scheduled through March 31.'
			)
		).toBeInTheDocument();

		cleanupAndRender();
		eventsBySlug[ '' ] = [
			dayEvent( 'Festival', '2026-12-28', { end_date: '2027-01-03' } ),
		];
		await renderApp();
		await waitFor( () => expect( lookaheadCalls() ).toHaveLength( 1 ) );
		await waitFor( () =>
			expect(
				screen.queryByText( /Checking the next three months/ )
			).not.toBeInTheDocument()
		);
		expect( scheduleMessage() ).not.toBeInTheDocument();
	} );

	it( 'names the category and considers only matching events', async () => {
		setUrl( '?page=fair-events-calendar&month=2026-12&category=3' );
		// Another category's event in the window must not hide the gap.
		lookaheadBySlug[ '' ] = [ dayEvent( 'Match', '2027-02-10' ) ];
		await renderApp();

		expect(
			await screen.findByText(
				'After December 12, no events in "Music" are scheduled through March 31.'
			)
		).toBeInTheDocument();
		expect( lookaheadCalls().at( -1 ).get( 'categories' ) ).toBe( 'music' );
		// The month has matching events, so the filter isn't offered back.
		expect(
			screen.queryByRole( 'button', { name: 'Show all categories' } )
		).not.toBeInTheDocument();
	} );

	it( 'jumps to the next matching month, keeping the category and history', async () => {
		setUrl( '?page=fair-events-calendar&month=2026-12&category=4' );
		lookaheadBySlug.sports = [ dayEvent( 'Cup final', '2027-03-14' ) ];
		await renderApp();

		expect(
			await screen.findByText(
				'No events in "Sports" this month. The next event in "Sports" is on March 14.'
			)
		).toBeInTheDocument();
		const historyLength = window.history.length;

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Go to March 2027' } )
		);

		await waitFor( () =>
			expect( urlParams().get( 'month' ) ).toBe( '2027-03' )
		);
		expect( urlParams().get( 'category' ) ).toBe( '4' );
		expect( window.history.length ).toBe( historyLength + 1 );

		goBackTo( '?page=fair-events-calendar&month=2026-12&category=4' );
		expect(
			await screen.findByRole( 'heading', { name: 'December 2026' } )
		).toBeInTheDocument();
	} );

	it( 'offers Add event and Show all categories for a confirmed empty filtered range', async () => {
		setUrl( '?page=fair-events-calendar&month=2026-12&category=4' );
		await renderApp();

		expect(
			await screen.findByText(
				'No events in "Sports" are scheduled from December 1 through March 31.'
			)
		).toBeInTheDocument();
		const actions = within(
			document.querySelector( '.fair-events-calendar-schedule-actions' )
		);
		fireEvent.click( actions.getByRole( 'button', { name: 'Add event' } ) );
		expect( screen.getByTestId( 'quick-add-date' ) ).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Cancel quick event' } )
		);

		fireEvent.click(
			actions.getByRole( 'button', { name: 'Show all categories' } )
		);
		await waitFor( () =>
			expect( urlParams().has( 'category' ) ).toBe( false )
		);
		expect( urlParams().get( 'month' ) ).toBe( '2026-12' );
		expect( categorySelect() ).toHaveValue( '' );
		expect( await screen.findByText( 'Ceramics' ) ).toBeInTheDocument();
	} );

	it( 'follows lookahead pages until a short page', async () => {
		eventsBySlug[ '' ] = [];
		const fullPage = Array.from( { length: EVENTS_PER_PAGE }, ( _, i ) =>
			dayEvent( `Bulk ${ i }`, '2027-04-01' )
		);
		eventsResponder = ( params ) => {
			if ( ! isLookahead( params ) ) {
				return Promise.resolve( { events: [] } );
			}
			return Promise.resolve( {
				events:
					params.get( 'page' ) === '1'
						? fullPage
						: [ dayEvent( 'Late', '2027-02-20' ) ],
			} );
		};
		await renderApp();

		expect(
			await screen.findByText(
				'No events this month. The next event is on February 20.'
			)
		).toBeInTheDocument();
		expect(
			lookaheadCalls().map( ( params ) => params.get( 'page' ) )
		).toEqual( [ '1', '2' ] );
	} );

	it( 'keeps the grid usable and makes no claim when the lookahead fails', async () => {
		let failLookahead = true;
		eventsResponder = ( params ) => {
			if ( isLookahead( params ) ) {
				return failLookahead
					? Promise.reject( new Error( 'Timeout' ) )
					: Promise.resolve( { events: [] } );
			}
			return Promise.resolve( { events: eventsBySlug[ '' ] } );
		};
		await renderApp();

		expect(
			await screen.findByText(
				/Could not check the next three months/,
				NOTICE
			)
		).toBeInTheDocument();
		expect( screen.getByText( 'Ceramics' ) ).toBeInTheDocument();
		expect( screen.queryByText( /no events/i ) ).not.toBeInTheDocument();

		failLookahead = false;
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect(
			await screen.findByText(
				'After December 30, no events are scheduled through March 31.'
			)
		).toBeInTheDocument();
	} );

	it( 'ignores a lookahead answer for a month that is no longer shown', async () => {
		const pending = [];
		eventsResponder = ( params ) => {
			if ( isLookahead( params ) ) {
				return new Promise( ( resolve ) => pending.push( resolve ) );
			}
			return Promise.resolve( {
				events:
					params.get( 'start_date' ) === '2026-11-30'
						? eventsBySlug[ '' ]
						: [],
			} );
		};
		await renderApp();
		await waitFor( () => expect( pending ).toHaveLength( 1 ) );
		expect(
			screen.getByText( 'Checking the next three months…' )
		).toBeInTheDocument();

		fireEvent.click( screen.getByRole( 'button', { name: 'Next' } ) );
		await waitFor( () => expect( pending ).toHaveLength( 2 ) );

		// December's answer arrives after January was requested.
		await act( async () => pending[ 0 ]( { events: [] } ) );
		expect(
			screen.queryByText( /After December 30/ )
		).not.toBeInTheDocument();
		expect(
			screen.queryByText( /No events are scheduled/ )
		).not.toBeInTheDocument();

		await act( async () =>
			pending[ 1 ]( { events: [ dayEvent( 'Feb', '2027-02-03' ) ] } )
		);
		expect(
			await screen.findByText(
				'No events this month. The next event is on February 3.'
			)
		).toBeInTheDocument();
	} );

	it( 'makes no claim while a category slug is still resolving', async () => {
		setUrl( '?page=fair-events-calendar&month=2026-12&category=4' );
		let resolveCategories;
		categoriesResponse = () =>
			new Promise( ( resolve ) => {
				resolveCategories = resolve;
			} );
		render( <CalendarApp /> );
		await waitFor( () => expect( resolveCategories ).toBeDefined() );
		expect( scheduleMessage() ).not.toBeInTheDocument();
		expect( allEventsCalls() ).toHaveLength( 0 );

		await act( async () => resolveCategories( categories ) );
		expect(
			await screen.findByText( /No events in "Sports" are scheduled/ )
		).toBeInTheDocument();
	} );

	it( 'refreshes the message after an event is created', async () => {
		await renderApp();
		await screen.findByText(
			'After December 30, no events are scheduled through March 31.'
		);

		lookaheadBySlug[ '' ] = [ dayEvent( 'Created', '2027-01-15' ) ];
		fireEvent.click(
			within(
				document.querySelector( '.fair-events-calendar-page-header' )
			).getByRole( 'button', { name: 'Add event' } )
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Finish quick event' } )
		);

		await waitFor( () => expect( lookaheadCalls() ).toHaveLength( 2 ) );
		await waitFor( () =>
			expect(
				screen.queryByText( /After December 30/ )
			).not.toBeInTheDocument()
		);
		expect(
			screen.queryByText( /Checking the next three months/ )
		).not.toBeInTheDocument();
	} );

	it( 'opens Quick Add for an empty day with that date and restores focus', async () => {
		await renderApp();
		await screen.findByText( 'Ceramics' );

		const dayButton = screen.getByRole( 'button', {
			name: /^Add event on .*December 9, 2026/,
		} );
		dayButton.focus();
		fireEvent.click( dayButton );
		expect( screen.getByTestId( 'quick-add-date' ) ).toHaveTextContent(
			'2026-12-9'
		);
		screen.getByRole( 'button', { name: 'Cancel quick event' } ).focus();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Cancel quick event' } )
		);
		expect(
			screen.queryByTestId( 'quick-add-date' )
		).not.toBeInTheDocument();
		expect( dayButton ).toHaveFocus();
		// Days with events keep their link and "+" instead.
		expect(
			screen.queryByRole( 'button', {
				name: /^Add event on .*December 30, 2026/,
			} )
		).not.toBeInTheDocument();
	} );

	it( 'prefills the heading action with the first day of another month', async () => {
		await renderApp();
		fireEvent.click(
			within(
				document.querySelector( '.fair-events-calendar-page-header' )
			).getByRole( 'button', { name: 'Add event' } )
		);
		expect( screen.getByTestId( 'quick-add-date' ) ).toHaveTextContent(
			'2026-12-1'
		);
	} );

	it( 'disables Today only while the current month is shown', async () => {
		await renderApp();
		expect(
			screen.getByRole( 'button', { name: 'Today' } )
		).not.toHaveAttribute( 'aria-disabled', 'true' );

		fireEvent.click( screen.getByRole( 'button', { name: 'Today' } ) );
		await waitFor( () =>
			expect( urlParams().get( 'month' ) ).toBe( '2026-11' )
		);
		const today = screen.getByRole( 'button', { name: 'Today' } );
		expect( today ).toHaveAttribute( 'aria-disabled', 'true' );
		// Still focusable, so its state is discoverable by keyboard.
		today.focus();
		expect( today ).toHaveFocus();
	} );

	it( 'prefills the heading action with today in the current month', async () => {
		setUrl( '?page=fair-events-calendar&month=2026-11' );
		await renderApp();
		fireEvent.click(
			within(
				document.querySelector( '.fair-events-calendar-page-header' )
			).getByRole( 'button', { name: 'Add event' } )
		);
		expect( screen.getByTestId( 'quick-add-date' ) ).toHaveTextContent(
			'2026-11-22'
		);
	} );
} );
