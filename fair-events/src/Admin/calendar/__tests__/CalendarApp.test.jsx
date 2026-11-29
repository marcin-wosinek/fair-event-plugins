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
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import CalendarApp, { EVENTS_PER_PAGE } from '../CalendarApp.js';

jest.mock( '@wordpress/api-fetch' );

jest.mock( '../components/QuickEventModal.js', () => ( { onSuccess } ) => (
	<button onClick={ () => onSuccess( { id: 7, title: 'Created' } ) }>
		Finish quick event
	</button>
) );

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

function eventsCalls() {
	return apiFetch.mock.calls
		.map( ( [ options ] ) => options.path )
		.filter( ( path ) => path.startsWith( '/fair-events/v1/events?' ) )
		.map( eventsPathParams );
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

	expect( await screen.findByText( 'Network down' ) ).toBeInTheDocument();
	expect( urlParams().get( 'category' ) ).toBe( '3' );
	expect( categorySelect() ).toHaveValue( '3' );
	expect(
		screen.queryByText( 'No events match this category.' )
	).not.toBeInTheDocument();
	expect( eventsCalls() ).toHaveLength( 0 );
} );

it( 'shows a message and keeps the dated grid when a category has no matches', async () => {
	setUrl( '?page=fair-events-calendar&month=2026-07&category=5' );
	await renderApp();

	expect(
		await screen.findByText( 'No events match this category.' )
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

it( 'does not show the no-matches message while loading or after an error', async () => {
	setUrl( '?page=fair-events-calendar&month=2026-07&category=5' );
	let rejectEvents;
	eventsResponder = () =>
		new Promise( ( _resolve, reject ) => {
			rejectEvents = reject;
		} );
	render( <CalendarApp /> );
	await waitFor( () => expect( rejectEvents ).toBeDefined() );
	expect(
		screen.queryByText( 'No events match this category.' )
	).not.toBeInTheDocument();

	await act( async () => rejectEvents( new Error( 'Server error' ) ) );

	expect( await screen.findByText( 'Server error' ) ).toBeInTheDocument();
	expect(
		screen.queryByText( 'No events match this category.' )
	).not.toBeInTheDocument();
} );

it( 'does not show the no-matches message for an empty unfiltered month', async () => {
	eventsBySlug[ '' ] = [];
	await renderApp();
	expect(
		await screen.findByText( 'No events this month.' )
	).toBeInTheDocument();
	expect(
		screen.queryByText( 'No events match this category.' )
	).not.toBeInTheDocument();
} );

it( 'does not report a failed request as an empty month', async () => {
	eventsResponder = () => Promise.reject( new Error( 'Server error' ) );
	render( <CalendarApp /> );

	expect( await screen.findByText( 'Server error' ) ).toBeInTheDocument();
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
	// The header's Add event button plus one per visible day.
	expect(
		screen.getAllByRole( 'button', { name: 'Add event' } )
	).toHaveLength( 36 );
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
			document.querySelector( '.fair-events-calendar-nav' )
		).getByRole( 'button', { name: 'Add event' } )
	);
	fireEvent.click(
		screen.getByRole( 'button', { name: 'Finish quick event' } )
	);

	await waitFor( () =>
		expect( eventsCalls().length ).toBe( callsBefore + 1 )
	);
	expect( eventsCalls().at( -1 ).get( 'categories' ) ).toBe( 'music' );
	expect(
		screen.getAllByText( /Event "Created" created\./ ).length
	).toBeGreaterThan( 0 );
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
