/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import {
	act,
	configure,
	fireEvent,
	render,
	screen,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { applyFilters } from '@wordpress/hooks';
import '../index.js';
import FeedList from '../FeedList.js';
import FeedView from '../FeedView.js';
import HistoryView from '../HistoryView.js';
import useFeedRows from '../rows.js';

jest.mock( '@wordpress/api-fetch' );

// A Notice's text is mirrored into the a11y-speak live region, which
// outlives each test; queries look at the page only.
configure( { defaultIgnore: 'script, style, .a11y-speak-region' } );

const URL = 'https://example.test/fair-events-weekly-summary/valencia/';
const FEED_URL = '/wp-admin/admin.php?page=fair-events-source-view&source_id=7';

function feedFixture( overrides ) {
	return {
		source_id: 7,
		name: 'Valencia',
		slug: 'valencia',
		feed_enabled: true,
		has_page: true,
		summary_url: URL,
		summary: { available: true, reason: null },
		feed_url: FEED_URL,
		reminder: null,
		next_run: null,
		...overrides,
	};
}

const REMINDER = {
	enabled: true,
	day_of_week: 1,
	time_of_day: '10:00',
	recipient: {
		kind: 'standalone',
		member_id: null,
		name: 'Ana Demo',
		number: '+34600000501',
	},
	destination_status: 'ok',
	consent_confirmed: true,
	template: null,
};

function page( overrides ) {
	return {
		whatsapp_enabled: true,
		feeds: [ feedFixture() ],
		connection: {
			ready: false,
			whatsapp_url: '/wp-admin/admin.php?page=fair-events-whatsapp',
		},
		team_members_available: false,
		team_members: [],
		history: [],
		retention_days: 90,
		...overrides,
	};
}

function run( id, sourceId, feedName ) {
	return {
		id,
		source_id: sourceId,
		feed_name: feedName,
		send_week: '2026-W49',
		state: 'skipped',
		reason: 'no_template',
		message: 'Not sent: no template is chosen.',
		recipient: '',
		template: null,
		created_at_local: 'December 1, 2026 10:00 am',
		delivery: null,
	};
}

/** The context Fair Events gives the components, with a real draft store. */
function makeContext() {
	const drafts = {};
	const dirty = new Set();
	return {
		drafts: {
			get: ( id ) => drafts[ id ],
			set: ( id, draft, isDirty ) => {
				drafts[ id ] = draft;
				if ( isDirty ) {
					dirty.add( id );
				} else {
					dirty.delete( id );
				}
			},
			isDirty: ( id ) => dirty.has( id ),
		},
		links: {
			list: () => ( { href: '?page=n', onClick: jest.fn() } ),
			feed: ( id ) => ( {
				href: `?page=n&whatsapp=${ id }`,
				onClick: jest.fn(),
			} ),
			feedHistory: ( id ) => ( {
				href: `?page=n&whatsapp=${ id }&tab=history`,
				onClick: jest.fn(),
			} ),
			history: () => ( {
				href: '?page=n&view=whatsapp-history',
				onClick: jest.fn(),
			} ),
		},
		open: { list: jest.fn(), feed: jest.fn() },
	};
}

function serve( data, put ) {
	apiFetch.mockImplementation( ( options ) => {
		if ( 'PUT' === options.method ) {
			return put( options );
		}
		return Promise.resolve( typeof data === 'function' ? data() : data );
	} );
}

async function flush() {
	await act( async () => {} );
	await act( async () => {} );
}

beforeEach( () => {
	apiFetch.mockReset();
	window.fairEventsNotificationsWhatsAppData = {
		sourcesUrl: '/wp-admin/admin.php?page=fair-events-sources',
		settingsUrl:
			'/wp-admin/admin.php?page=fair-events-settings&tab=experimental',
		teamMembersUrl: null,
	};
} );

it( 'adds its rows, list, feed and history views to Event notifications', () => {
	expect(
		applyFilters( 'fairEvents.eventNotifications.whatsapp', null )
	).toEqual( {
		List: FeedList,
		Feed: FeedView,
		History: HistoryView,
		useRows: useFeedRows,
	} );
} );

/** Renders useFeedRows() and keeps its latest result. */
function renderRows( context = makeContext() ) {
	const result = {};
	function Rows() {
		Object.assign( result, useFeedRows( context ) );
		return null;
	}
	render( <Rows /> );
	return result;
}

describe( 'rows of the notification list', () => {
	it( 'describes each feed’s reminder in the list’s columns', async () => {
		serve(
			page( {
				connection: { ready: true, whatsapp_url: '' },
				feeds: [
					feedFixture( {
						reminder: {
							...REMINDER,
							template: {
								name: 'summary',
								language: 'es_ES',
								url: URL,
								matches_feed: true,
							},
						},
						next_run: 'December 9, 2026 10:00 am',
						latest_run: run( 4, 7, 'Valencia' ),
					} ),
					feedFixture( {
						source_id: 8,
						name: 'Madrid',
						slug: 'madrid',
						reminder: { ...REMINDER, enabled: false },
					} ),
					feedFixture( { source_id: 9, name: '', slug: 'nine' } ),
				],
			} )
		);
		const result = renderRows();
		expect( result.rows ).toBeNull();
		await flush();

		const [ on, paused, unconfigured ] = result.rows;
		expect( result.historyAvailable ).toBe( true );
		expect( on ).toMatchObject( {
			key: 'whatsapp:7',
			feed: 'valencia',
			name: 'Valencia',
			audience: 'Ana Demo',
			status: { tone: 'success', label: 'On' },
			problem: null,
			nextSend: 'December 9, 2026 10:00 am',
			latest: {
				text: 'December 1, 2026 10:00 am',
				label: 'Skipped',
				tone: 'neutral',
			},
			isDirty: false,
			primary: {
				label: 'Edit',
				accessibleLabel: 'Edit the WhatsApp reminder of “Valencia”',
			},
		} );
		expect( on.primary.link.href ).toBe( '?page=n&whatsapp=7' );
		expect( on.history.href ).toBe( '?page=n&whatsapp=7&tab=history' );
		expect( on.latest.link.href ).toBe( '?page=n&whatsapp=7&tab=history' );

		expect( paused.status ).toEqual( {
			tone: 'neutral',
			label: 'Paused',
		} );
		expect( paused.latest ).toBeNull();
		expect( paused.nextSend ).toBeNull();

		expect( unconfigured ).toMatchObject( {
			name: '',
			audience: 'No collaborator yet',
			status: { tone: 'neutral', label: 'Not set up' },
		} );
	} );

	it( 'says what keeps a reminder from sending or the summary from opening', async () => {
		serve(
			page( {
				feeds: [
					feedFixture( { reminder: REMINDER } ),
					feedFixture( {
						source_id: 8,
						slug: 'madrid',
						summary: { available: false, reason: 'no_page' },
					} ),
				],
			} )
		);
		const result = renderRows();
		await flush();

		expect( result.rows[ 0 ].status.label ).toBe( 'On, not sending' );
		expect( result.rows[ 0 ].problem ).toBe( 'No template is chosen.' );
		expect( result.rows[ 1 ].problem ).toMatch(
			/The event feed has no page/
		);
	} );

	it( 'keeps the summary reachable while reminders are disabled', async () => {
		serve( {
			whatsapp_enabled: false,
			feeds: [
				feedFixture( {
					summary: { available: false, reason: 'page_not_public' },
				} ),
			],
		} );
		const result = renderRows();
		await flush();

		const [ row ] = result.rows;
		expect( result.historyAvailable ).toBe( false );
		expect( row ).toMatchObject( {
			status: { tone: 'neutral', label: 'Reminders disabled' },
			nextSend: null,
			latest: null,
			history: null,
			primary: {
				label: 'Open',
				accessibleLabel: 'Open the WhatsApp summary of “Valencia”',
			},
		} );
		expect( row.problem ).toMatch( /page is no longer public/ );
		expect( row.primary.link.href ).toBe( '?page=n&whatsapp=7' );
	} );

	it( 'marks a feed with an unsaved reminder and reports a failed read', async () => {
		const context = makeContext();
		context.drafts.set( 7, { enabled: true }, true );
		apiFetch.mockRejectedValueOnce( { message: 'Sorry, not allowed.' } );
		const result = renderRows( context );
		await flush();
		expect( result.rows ).toBeNull();
		expect( result.error ).toBe( 'Sorry, not allowed.' );

		serve( page() );
		await act( async () => {
			await result.reload();
		} );
		expect( result.error ).toBeNull();
		expect( result.rows[ 0 ].isDirty ).toBe( true );
	} );
} );

it( 'lists each feed with its summary availability, reminder and a link to it', async () => {
	serve(
		page( {
			feeds: [
				feedFixture( { reminder: REMINDER } ),
				feedFixture( {
					source_id: 8,
					name: 'Madrid',
					slug: 'madrid',
					feed_enabled: false,
					summary: { available: false, reason: 'feed_disabled' },
				} ),
				feedFixture( {
					source_id: 9,
					name: '',
					slug: 'draft-page',
					summary: { available: false, reason: 'page_not_public' },
				} ),
			],
		} )
	);
	render( <FeedList context={ makeContext() } /> );
	await flush();

	expect( screen.getByRole( 'link', { name: 'Valencia' } ) ).toHaveAttribute(
		'href',
		'?page=n&whatsapp=7'
	);
	expect( screen.getByText( 'Available' ) ).toBeInTheDocument();
	expect( screen.getByText( 'Feed disabled' ) ).toBeInTheDocument();
	expect( screen.getByText( 'Page not public' ) ).toBeInTheDocument();
	expect( screen.getByText( '(untitled feed)' ) ).toBeInTheDocument();
	expect( screen.getByText( 'Ana Demo' ) ).toBeInTheDocument();
	expect(
		screen.getByRole( 'link', { name: 'Open the WhatsApp feed “Madrid”' } )
	).toHaveAttribute( 'href', '?page=n&whatsapp=8' );
	expect(
		screen.getByRole( 'link', { name: 'WhatsApp reminder history' } )
	).toBeInTheDocument();
} );

it( 'opens and copies an available summary even without a validated connection', async () => {
	serve( page() );
	render( <FeedView feedId={ 7 } context={ makeContext() } /> );
	await flush();

	expect(
		screen.getByRole( 'link', { name: /Open WhatsApp summary/ } )
	).toHaveAttribute( 'href', URL );
	expect(
		screen.getByRole( 'button', { name: /Copy link/ } )
	).toBeInTheDocument();
	expect(
		screen.getByText( /The WhatsApp connection is not validated/ )
	).toBeInTheDocument();
} );

it.each( [
	[ 'feed_disabled', /The event feed is disabled/ ],
	[ 'no_page', /The event feed has no page/ ],
	[ 'page_not_public', /The event feed’s page is no longer public/ ],
] )(
	'explains why a %s summary is unavailable and where to fix it',
	async ( reason, explanation ) => {
		serve(
			page( {
				feeds: [
					feedFixture( { summary: { available: false, reason } } ),
				],
			} )
		);
		render( <FeedView feedId={ 7 } context={ makeContext() } /> );
		await flush();

		const open = screen.getByRole( 'button', {
			name: 'Open WhatsApp summary',
		} );
		expect( open ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( open ).toHaveAccessibleDescription( explanation );
		expect(
			screen.queryByRole( 'button', { name: /Copy link/ } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: 'Open the feed in Event Feeds' } )
		).toHaveAttribute( 'href', FEED_URL );
	}
);

it( 'edits and saves the feed’s reminder, keeping the input after a failed save', async () => {
	let data = page( { feeds: [ feedFixture( { reminder: REMINDER } ) ] } );
	let attempt = 0;
	let body;
	serve(
		() => data,
		( options ) => {
			attempt++;
			if ( 1 === attempt ) {
				return Promise.reject( { message: 'The database is busy.' } );
			}
			body = options.data;
			const saved = feedFixture( {
				reminder: { ...REMINDER, day_of_week: 3 },
			} );
			data = page( { feeds: [ saved ] } );
			return Promise.resolve( saved );
		}
	);
	const context = makeContext();
	render( <FeedView feedId={ 7 } context={ context } /> );
	await flush();

	fireEvent.change( screen.getByLabelText( 'Send on' ), {
		target: { value: '3' },
	} );
	expect( context.drafts.isDirty( 7 ) ).toBe( true );
	expect( screen.getAllByText( 'Unsaved changes' ).length ).toBeGreaterThan(
		0
	);

	fireEvent.click( screen.getByRole( 'button', { name: 'Save reminder' } ) );
	await flush();
	expect( screen.getByText( 'The database is busy.' ) ).toBeInTheDocument();
	expect( screen.getByLabelText( 'Send on' ) ).toHaveValue( '3' );
	expect( context.drafts.isDirty( 7 ) ).toBe( true );

	fireEvent.click( screen.getByRole( 'button', { name: 'Save reminder' } ) );
	await flush();
	expect( body ).toMatchObject( { day_of_week: 3, enabled: true } );
	expect( apiFetch ).toHaveBeenCalledWith(
		expect.objectContaining( {
			path: '/fair-events-experimental/v1/whatsapp/reminders/7',
			method: 'PUT',
		} )
	);
	expect( screen.getByText( 'Reminder saved.' ) ).toBeInTheDocument();
	expect( context.drafts.isDirty( 7 ) ).toBe( false );
	expect( screen.getByLabelText( 'Send on' ) ).toHaveValue( '3' );
} );

it( 'finds the unsaved reminder again when the feed is reopened', async () => {
	serve( page( { feeds: [ feedFixture( { reminder: REMINDER } ) ] } ) );
	const context = makeContext();
	const { unmount } = render( <FeedView feedId={ 7 } context={ context } /> );
	await flush();
	fireEvent.change( screen.getByLabelText( 'Send at' ), {
		target: { value: '18:45' },
	} );
	unmount();

	render( <FeedView feedId={ 7 } context={ context } /> );
	await flush();
	expect( screen.getByLabelText( 'Send at' ) ).toHaveValue( '18:45' );
} );

it( 'shows only the selected feed’s reminder history', async () => {
	serve(
		page( {
			feeds: [ feedFixture( { reminder: REMINDER } ) ],
			history: [ run( 1, 7, 'Valencia' ), run( 2, 8, 'Madrid' ) ],
		} )
	);
	render( <FeedView feedId={ 7 } context={ makeContext() } /> );
	await flush();
	expect( screen.getAllByText( 'Valencia' ).length ).toBeGreaterThan( 0 );
	expect( screen.queryByText( 'Madrid' ) ).not.toBeInTheDocument();
} );

it( 'shows a quieter feed’s newest run left out of the recent history', async () => {
	serve(
		page( {
			feeds: [
				feedFixture( {
					reminder: REMINDER,
					latest_run: {
						...run( 1, 7, 'Valencia' ),
						message:
							'Not sent: the feed has no public events this week.',
					},
				} ),
			],
			history: [ run( 3, 8, 'Madrid' ), run( 2, 8, 'Madrid' ) ],
		} )
	);
	render( <FeedView feedId={ 7 } context={ makeContext() } /> );
	await flush();
	expect(
		screen.getByText( 'Not sent: the feed has no public events this week.' )
	).toBeInTheDocument();
	expect( screen.queryByText( 'Madrid' ) ).not.toBeInTheDocument();
} );

it( 'brings the reminder history into view when opened from History', async () => {
	serve( page( { feeds: [ feedFixture( { reminder: REMINDER } ) ] } ) );
	render(
		<FeedView feedId={ 7 } section="history" context={ makeContext() } />
	);
	await flush();
	expect(
		screen.getByRole( 'region', { name: 'Reminder history' } )
	).toHaveFocus();
} );

it( 'keeps every feed’s runs in the reminders history', async () => {
	serve(
		page( { history: [ run( 1, 7, 'Valencia' ), run( 2, 8, 'Madrid' ) ] } )
	);
	render( <HistoryView /> );
	await flush();
	expect( screen.getByText( 'Valencia' ) ).toBeInTheDocument();
	expect( screen.getByText( 'Madrid' ) ).toBeInTheDocument();
} );

it( 'offers the summary but no reminder while the WhatsApp feature is off', async () => {
	serve( {
		whatsapp_enabled: false,
		feeds: [ feedFixture() ],
	} );
	render( <FeedView feedId={ 7 } context={ makeContext() } /> );
	await flush();

	expect(
		screen.getByRole( 'link', { name: /Open WhatsApp summary/ } )
	).toHaveAttribute( 'href', URL );
	expect(
		screen.getByText( /Weekly WhatsApp reminders to a collaborator need/ )
	).toBeInTheDocument();
	expect(
		screen.getByRole( 'link', { name: 'Open the Experimental settings' } )
	).toBeInTheDocument();
	expect(
		screen.queryByRole( 'button', { name: 'Save reminder' } )
	).not.toBeInTheDocument();
} );

it( 'says when the feed no longer exists', async () => {
	serve( page() );
	render( <FeedView feedId={ 99 } context={ makeContext() } /> );
	await flush();
	expect(
		screen.getByText( /This event feed does not exist/ )
	).toBeInTheDocument();
} );

const WORDING_PATH =
	'/fair-events-experimental/v1/whatsapp/reminders/7/summary';
const HEADER = 'Hi all! 👋\nBring water &amp; snacks — <3 "acro" & more.';

it( 'shows each feed’s saved summary wording, empty fields for defaults', async () => {
	serve(
		page( {
			feeds: [
				feedFixture( {
					summary: {
						available: true,
						reason: null,
						wording: {
							title: 'Acro this week',
							header: HEADER,
							footer: '',
						},
					},
				} ),
				feedFixture( { source_id: 8, name: 'Madrid' } ),
			],
		} )
	);
	const { unmount } = render(
		<FeedView feedId={ 7 } context={ makeContext() } />
	);
	await flush();
	expect( screen.getByLabelText( 'Message title' ) ).toHaveValue(
		'Acro this week'
	);
	expect(
		screen.getByLabelText( 'Text above the list of events' )
	).toHaveValue( HEADER );
	unmount();

	render( <FeedView feedId={ 8 } context={ makeContext() } /> );
	await flush();
	expect( screen.getByLabelText( 'Message title' ) ).toHaveValue( '' );
	expect(
		screen.getByLabelText( 'Text above the list of events' )
	).toHaveValue( '' );
	expect(
		screen.getByLabelText( 'Text below the list of events' )
	).toHaveValue( '' );
} );

it( 'saves the summary wording without WhatsApp, keeping it after a failed save', async () => {
	let attempt = 0;
	let body;
	serve(
		{ whatsapp_enabled: false, feeds: [ feedFixture() ] },
		( options ) => {
			attempt++;
			if ( 1 === attempt ) {
				return Promise.reject( {} );
			}
			body = options.data;
			return Promise.resolve(
				feedFixture( {
					summary: {
						available: true,
						reason: null,
						wording: { ...options.data },
					},
				} )
			);
		}
	);
	const context = makeContext();
	render( <FeedView feedId={ 7 } context={ context } /> );
	await flush();

	fireEvent.change( screen.getByLabelText( 'Message title' ), {
		target: { value: 'Acro this week' },
	} );
	fireEvent.change(
		screen.getByLabelText( 'Text above the list of events' ),
		{
			target: { value: HEADER },
		}
	);
	fireEvent.change(
		screen.getByLabelText( 'Text below the list of events' ),
		{
			target: { value: 'See you!' },
		}
	);
	expect( context.drafts.isDirty( 7 ) ).toBe( true );
	expect( screen.getAllByText( 'Unsaved changes' ).length ).toBeGreaterThan(
		0
	);

	const save = screen.getByRole( 'button', { name: 'Save summary wording' } );
	await act( async () => fireEvent.click( save ) );
	await flush();
	expect(
		screen.getByText(
			'The summary wording could not be saved. Your changes are kept; try again.'
		)
	).toBeInTheDocument();
	expect( screen.getByLabelText( 'Message title' ) ).toHaveValue(
		'Acro this week'
	);
	expect( context.drafts.isDirty( 7 ) ).toBe( true );

	await act( async () => fireEvent.click( save ) );
	await flush();
	expect( apiFetch ).toHaveBeenCalledWith(
		expect.objectContaining( { path: WORDING_PATH, method: 'PUT' } )
	);
	expect( body ).toEqual( {
		title: 'Acro this week',
		header: HEADER,
		footer: 'See you!',
		link: '',
		line_template: '',
	} );
	expect( screen.getByText( /Summary wording saved/ ) ).toBeInTheDocument();
	expect( context.drafts.isDirty( 7 ) ).toBe( false );
	expect( screen.queryByText( 'Unsaved changes' ) ).not.toBeInTheDocument();
	expect(
		screen.getByLabelText( 'Text above the list of events' )
	).toHaveValue( HEADER );
} );

it( 'saves the summary wording and the reminder independently', async () => {
	const data = page( { feeds: [ feedFixture( { reminder: REMINDER } ) ] } );
	const puts = [];
	serve(
		() => data,
		( options ) => {
			puts.push( options );
			return Promise.resolve(
				options.path === WORDING_PATH
					? feedFixture( {
							reminder: REMINDER,
							summary: {
								available: true,
								reason: null,
								wording: { ...options.data },
							},
						} )
					: feedFixture( {
							reminder: { ...REMINDER, day_of_week: 3 },
						} )
			);
		}
	);
	const context = makeContext();
	render( <FeedView feedId={ 7 } context={ context } /> );
	await flush();

	fireEvent.change( screen.getByLabelText( 'Send on' ), {
		target: { value: '3' },
	} );
	fireEvent.change( screen.getByLabelText( 'Message title' ), {
		target: { value: 'Acro this week' },
	} );

	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save summary wording' } )
		)
	);
	await flush();
	expect( puts ).toHaveLength( 1 );
	expect( puts[ 0 ].path ).toBe( WORDING_PATH );
	// The reminder's unsaved change is kept and still guarded.
	expect( screen.getByLabelText( 'Send on' ) ).toHaveValue( '3' );
	expect( context.drafts.isDirty( 7 ) ).toBe( true );

	fireEvent.change(
		screen.getByLabelText( 'Text below the list of events' ),
		{
			target: { value: 'See you!' },
		}
	);
	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save reminder' } )
		)
	);
	await flush();
	expect( puts ).toHaveLength( 2 );
	expect( puts[ 1 ].path ).toBe(
		'/fair-events-experimental/v1/whatsapp/reminders/7'
	);
	expect( puts[ 1 ].data ).not.toHaveProperty( 'footer' );
	// The summary's unsaved change is kept and still guarded.
	expect(
		screen.getByLabelText( 'Text below the list of events' )
	).toHaveValue( 'See you!' );
	expect( context.drafts.isDirty( 7 ) ).toBe( true );
} );

it( 'finds the unsaved summary wording again when the feed is reopened', async () => {
	serve( { whatsapp_enabled: false, feeds: [ feedFixture() ] } );
	const context = makeContext();
	const { unmount } = render( <FeedView feedId={ 7 } context={ context } /> );
	await flush();
	fireEvent.change(
		screen.getByLabelText( 'Text below the list of events' ),
		{
			target: { value: 'See you!' },
		}
	);
	unmount();

	render( <FeedView feedId={ 7 } context={ context } /> );
	await flush();
	expect(
		screen.getByLabelText( 'Text below the list of events' )
	).toHaveValue( 'See you!' );
	expect( context.drafts.isDirty( 7 ) ).toBe( true );
} );

const TEMPLATE = '* *{weekday}, {time}, {title}:* {url}';

function savedFeed( wording, extra = {} ) {
	return feedFixture( {
		summary: {
			available: true,
			reason: null,
			line_template_supported: true,
			wording: {
				title: '',
				header: '',
				footer: '',
				link: '',
				line_template: '',
				...wording,
			},
			...extra,
		},
	} );
}

it( 'saves and shows the agenda link and event line (#2581)', async () => {
	let body;
	serve(
		{ whatsapp_enabled: false, feeds: [ savedFeed( {} ) ] },
		( options ) => {
			body = options.data;
			return Promise.resolve( savedFeed( options.data ) );
		}
	);
	const context = makeContext();
	render( <FeedView feedId={ 7 } context={ context } /> );
	await flush();

	expect( screen.getByLabelText( 'Agenda link' ) ).toHaveValue( '' );
	expect( screen.getByLabelText( 'Event line' ) ).toHaveValue( '' );
	expect(
		screen.getByText( /\{weekday\}, \{time\}, \{title\}, \{url\}/ )
	).toBeInTheDocument();

	fireEvent.change( screen.getByLabelText( 'Agenda link' ), {
		target: { value: 'https://lamutable.es/eventos/' },
	} );
	fireEvent.change( screen.getByLabelText( 'Event line' ), {
		target: { value: TEMPLATE },
	} );
	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save summary wording' } )
		)
	);
	await flush();

	expect( body ).toEqual( {
		title: '',
		header: '',
		footer: '',
		link: 'https://lamutable.es/eventos/',
		line_template: TEMPLATE,
	} );
	expect( context.drafts.isDirty( 7 ) ).toBe( false );
	expect( screen.getByLabelText( 'Agenda link' ) ).toHaveValue(
		'https://lamutable.es/eventos/'
	);
	expect( screen.getByLabelText( 'Event line' ) ).toHaveValue( TEMPLATE );
} );

it( 'shows inline errors for an unknown placeholder or a relative link, without saving', async () => {
	serve( { whatsapp_enabled: false, feeds: [ savedFeed( {} ) ] }, () =>
		Promise.reject( new Error( 'not expected' ) )
	);
	render( <FeedView feedId={ 7 } context={ makeContext() } /> );
	await flush();

	fireEvent.change( screen.getByLabelText( 'Event line' ), {
		target: { value: '* {day} {title} {date}' },
	} );
	fireEvent.change( screen.getByLabelText( 'Agenda link' ), {
		target: { value: '/eventos/' },
	} );
	expect(
		screen.getByText(
			'{day}, {date} are not available placeholders. Use {weekday}, {time}, {title}, {url}.'
		)
	).toBeInTheDocument();
	expect(
		screen.getByText( /Enter a full web address starting with http/ )
	).toBeInTheDocument();
	expect( screen.getByLabelText( 'Event line' ) ).toHaveAttribute(
		'aria-invalid',
		'true'
	);

	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save summary wording' } )
		)
	);
	await flush();
	expect(
		screen.getByText( 'Correct the highlighted fields, then save again.' )
	).toBeInTheDocument();
	expect( apiFetch ).not.toHaveBeenCalledWith(
		expect.objectContaining( { method: 'PUT' } )
	);

	// Literal braces that aren't placeholders are text.
	fireEvent.change( screen.getByLabelText( 'Event line' ), {
		target: { value: '* {title} {:-} { url }' },
	} );
	expect( screen.queryByText( /not an? ?available placeholder/ ) ).toBeNull();
} );

it( 'keeps wording typed while a save is in flight as a draft', async () => {
	let finish;
	serve(
		{ whatsapp_enabled: false, feeds: [ savedFeed( {} ) ] },
		( options ) =>
			new Promise( ( resolve ) => {
				finish = () => resolve( savedFeed( options.data ) );
			} )
	);
	const context = makeContext();
	render( <FeedView feedId={ 7 } context={ context } /> );
	await flush();

	fireEvent.change( screen.getByLabelText( 'Event line' ), {
		target: { value: TEMPLATE },
	} );
	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save summary wording' } )
		)
	);
	fireEvent.change( screen.getByLabelText( 'Agenda link' ), {
		target: { value: 'https://lamutable.es/eventos/' },
	} );
	await act( async () => finish() );
	await flush();

	expect( screen.getByLabelText( 'Event line' ) ).toHaveValue( TEMPLATE );
	expect( screen.getByLabelText( 'Agenda link' ) ).toHaveValue(
		'https://lamutable.es/eventos/'
	);
	expect( context.drafts.isDirty( 7 ) ).toBe( true );
} );

it( 'says when Fair Events is too old to fill in a saved event line', async () => {
	serve( {
		whatsapp_enabled: false,
		feeds: [
			savedFeed(
				{ line_template: TEMPLATE },
				{ line_template_supported: false }
			),
		],
	} );
	render( <FeedView feedId={ 7 } context={ makeContext() } /> );
	await flush();

	expect(
		screen.getByText( /Update Fair Events to use your saved event line/ )
	).toBeInTheDocument();
} );
