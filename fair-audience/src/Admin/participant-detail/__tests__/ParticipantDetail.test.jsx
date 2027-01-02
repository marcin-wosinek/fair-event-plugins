/**
 * @jest-environment jsdom
 *
 * Component test for the Participant Detail page (#1167): the mobile layout
 * fix relies on the root carrying `wrap fair-audience-participant-detail`
 * and the activity tables carrying `fair-audience-participant-detail__table`
 * so the scoped stylesheet actually applies — pin that class contract, plus
 * that the Profile rows and both activity tables render, so a future
 * refactor can't silently break the selector the CSS depends on.
 */
import '@testing-library/jest-dom';
import {
	cleanup,
	render,
	screen,
	fireEvent,
	within,
	waitFor,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { getSettings, setSettings } from '@wordpress/date';
import ParticipantDetail from '../ParticipantDetail.js';

jest.mock( '@wordpress/api-fetch' );

const PARTICIPANT = {
	id: 144,
	name: 'Jane',
	surname: 'Doe',
	email: 'jane@example.com',
	status: 'confirmed',
	email_profile: 'marketing',
	weekly_summary_opt_out: false,
	phone: '',
	instagram: '',
	wp_user: null,
	created_at: '2026-01-15 10:00:00',
};

const ACTIVITY = {
	events: [
		{
			id: 1,
			event_date_id: 5,
			event_title: 'Spring Meetup',
			start_date: '2026-03-01',
			start_time: '18:00:00',
			label: 'signed_up',
			created_at: '2026-01-15 10:00:00',
		},
	],
	submissions: [
		{
			id: 9,
			title: 'Signup form',
			page_title: 'Signup',
			event_title: 'Spring Meetup',
			created_at: '2026-01-15 10:00:00',
		},
	],
};

beforeEach( () => {
	window.history.pushState(
		{},
		'',
		'/wp-admin/admin.php?page=fair-audience-participant-detail&participant_id=144'
	);
	apiFetch.mockImplementation( ( { path } ) => {
		if ( path.endsWith( '/activity' ) ) {
			return Promise.resolve( ACTIVITY );
		}
		return Promise.resolve( PARTICIPANT );
	} );
} );

afterEach( () => {
	jest.restoreAllMocks();
	jest.clearAllMocks();
} );

describe( 'ParticipantDetail', () => {
	it.each( [
		[ null, '—' ],
		[ { expires_at: '2026-06-08T10:00:00Z' }, /^Pending until .*2026/ ],
		[ { expires_at: null }, 'Pending, does not expire' ],
	] )(
		'shows the mailing request %j beside the permission',
		async ( request, text ) => {
			apiFetch.mockImplementation( ( { path } ) =>
				Promise.resolve(
					path.endsWith( '/activity' )
						? ACTIVITY
						: { ...PARTICIPANT, mailing_request: request }
				)
			);
			render( <ParticipantDetail /> );

			const row = (
				await screen.findByText( 'Mailing request' )
			).closest( 'tr' );
			expect( within( row ).getByText( text ) ).toBeInTheDocument();
		}
	);

	it( 'renders the root with the wrap and page classes, and both activity tables', async () => {
		const { container } = render( <ParticipantDetail /> );

		await screen.findAllByText( 'Jane Doe' );

		const root = container.querySelector(
			'.wrap.fair-audience-participant-detail'
		);
		expect( root ).toBeInTheDocument();

		const tables = container.querySelectorAll(
			'.fair-audience-participant-detail__table'
		);
		expect( tables ).toHaveLength( 2 );

		const cards = container.querySelectorAll(
			'.fair-audience-participant-detail__card'
		);
		expect( cards ).toHaveLength( 4 );

		expect(
			container.querySelector( '.fair-audience-participant-detail__back' )
		).toBeInTheDocument();

		expect( screen.getByText( 'jane@example.com' ) ).toBeInTheDocument();
		expect( screen.getAllByText( 'Spring Meetup' ).length ).toBeGreaterThan(
			0
		);
		expect( screen.getByText( 'Signup form' ) ).toBeInTheDocument();
	} );
} );

describe( 'ParticipantDetail — delete participant (#1775)', () => {
	const openDelete = async () => {
		render( <ParticipantDetail /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Delete participant' } )
		);
		return screen.findByRole( 'dialog', {
			name: 'Delete participant — Jane Doe',
		} );
	};

	const deletions = () =>
		apiFetch.mock.calls.filter(
			( [ request ] ) => request.method === 'DELETE'
		);

	beforeEach( () => {
		jest.spyOn( console, 'error' ).mockImplementation( () => {} );
		jest.spyOn( window, 'confirm' ).mockImplementation( () => true );
		jest.spyOn( window, 'alert' ).mockImplementation( () => {} );
	} );

	it( 'confirms in the same popup as the participants list, not in the browser', async () => {
		const dialog = await openDelete();

		expect( window.confirm ).not.toHaveBeenCalled();
		expect( dialog ).toHaveTextContent(
			'Permanently delete the participant profile of Jane Doe?'
		);
		expect( dialog ).toHaveTextContent(
			'Deleting a profile does not cancel tickets, delete event registrations or refund payments.'
		);

		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		);
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect( deletions() ).toHaveLength( 0 );
	} );

	it( 'shows a failed deletion in the popup and allows a retry', async () => {
		let fails = true;
		apiFetch.mockImplementation( ( { path, method } ) => {
			if ( method === 'DELETE' ) {
				return fails
					? Promise.reject( {
							message: 'Failed to delete participant.',
						} )
					: Promise.resolve( {} );
			}
			return Promise.resolve(
				path.endsWith( '/activity' ) ? ACTIVITY : PARTICIPANT
			);
		} );
		const dialog = await openDelete();

		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Delete participant',
			} )
		);

		await waitFor( () =>
			expect( dialog ).toHaveTextContent(
				'Failed to delete participant.'
			)
		);
		expect( window.alert ).not.toHaveBeenCalled();

		fails = false;
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Delete participant',
			} )
		);

		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect( deletions().map( ( [ request ] ) => request.path ) ).toEqual( [
			'/fair-audience/v1/participants/144',
			'/fair-audience/v1/participants/144',
		] );
		// The page leaves for the list; jsdom reports the navigation it
		// cannot perform as an error.
		expect( console ).toHaveErrored();
		expect( console.error ).toHaveBeenCalledWith(
			expect.objectContaining( {
				message: expect.stringContaining(
					'Not implemented: navigation'
				),
			} )
		);
	} );

	it( 'links back to the participants list', async () => {
		render( <ParticipantDetail /> );

		expect(
			await screen.findByRole( 'link', { name: /All participants/ } )
		).toHaveAttribute( 'href', 'admin.php?page=fair-audience' );
	} );
} );

describe( 'ParticipantDetail — weekly event feeds (#2125)', () => {
	const renderWith = async ( overrides ) => {
		apiFetch.mockImplementation( ( { path } ) =>
			Promise.resolve(
				path.endsWith( '/activity' )
					? ACTIVITY
					: { ...PARTICIPANT, ...overrides }
			)
		);
		render( <ParticipantDetail /> );
		const header = await screen.findByText( 'Event feeds' );
		return header.closest( 'tr' ).querySelector( 'td' );
	};

	const AVAILABLE = {
		available: true,
		selected: [],
		unavailable: [],
		deleted: 0,
	};

	it( 'never shows an “All event feeds” preference, even for an unconverted legacy participant', async () => {
		const cell = await renderWith( {
			weekly_feed_mode: 'all',
			weekly_feed_ids: [],
			weekly_feed_summary: AVAILABLE,
		} );

		expect( cell ).not.toHaveTextContent( 'All event feeds' );
		expect( cell ).not.toHaveTextContent( 'added later' );
		expect( cell ).toHaveTextContent( 'No event feeds' );
	} );

	it( 'lists selected feeds by name, marking unavailable and deleted ones', async () => {
		const longName =
			'Community workshops, talks and open studio evenings in the old town';
		const cell = await renderWith( {
			weekly_feed_mode: 'selected',
			weekly_feed_ids: [ 1, 3, 42 ],
			weekly_feed_summary: {
				available: true,
				selected: [ { id: 1, name: longName } ],
				unavailable: [ { id: 3, name: 'Archive' } ],
				deleted: 1,
			},
		} );

		expect( cell ).toHaveTextContent( 'Selected event feeds' );
		const items = within( cell )
			.getAllByRole( 'listitem' )
			.map( ( item ) => item.textContent );
		expect( items ).toEqual( [
			longName,
			'Archive (not available right now)',
		] );
		expect( cell ).toHaveTextContent( '1 selected feed was deleted.' );
	} );

	it( 'shows no feeds only when none are stored', async () => {
		const cell = await renderWith( {
			weekly_feed_mode: 'selected',
			weekly_feed_ids: [],
			weekly_feed_summary: AVAILABLE,
		} );

		expect( cell ).toHaveTextContent( 'No event feeds' );
	} );

	it( 'keeps the selection count when feed names cannot be retrieved', async () => {
		const cell = await renderWith( {
			weekly_feed_mode: 'selected',
			weekly_feed_ids: [ 1, 2 ],
			weekly_feed_summary: { ...AVAILABLE, available: false },
		} );

		expect( cell ).toHaveTextContent( 'Selected event feeds' );
		expect( cell ).toHaveTextContent(
			'2 feeds are selected, but feed names cannot be retrieved right now.'
		);
		expect( cell ).not.toHaveTextContent( 'No event feeds' );
		expect( cell ).not.toHaveTextContent( 'deleted' );
	} );

	it( 'keeps the weekly opt-out visible next to the saved feeds', async () => {
		const cell = await renderWith( {
			weekly_summary_opt_out: true,
			weekly_feed_mode: 'selected',
			weekly_feed_ids: [ 1 ],
			weekly_feed_summary: {
				...AVAILABLE,
				selected: [ { id: 1, name: 'Workshops' } ],
			},
		} );

		expect( screen.getByText( 'Opted out' ) ).toBeInTheDocument();
		expect( cell ).toHaveTextContent(
			'Saved preference only: this participant opted out of weekly summaries.'
		);
	} );

	it( 'does not imply delivery before the address is confirmed', async () => {
		const cell = await renderWith( {
			status: 'pending',
			weekly_feed_mode: 'selected',
			weekly_feed_summary: AVAILABLE,
		} );

		expect( cell ).toHaveTextContent(
			'Saved preference only: weekly summaries go to participants who confirmed their email address.'
		);
	} );

	it( 'mentions no delivery caveat for a confirmed subscriber, with or without marketing', async () => {
		for ( const emailProfile of [ 'marketing', 'minimal' ] ) {
			const cell = await renderWith( {
				email_profile: emailProfile,
				weekly_feed_mode: 'selected',
				weekly_feed_summary: AVAILABLE,
			} );

			expect( cell ).not.toHaveTextContent( 'Saved preference only' );
			cleanup();
		}
	} );
} );

describe( 'ParticipantDetail — editing weekly preferences (#2135)', () => {
	it( 'refreshes the weekly summary after saving preferences in the popup', async () => {
		let stored = {
			...PARTICIPANT,
			weekly_summary_opt_out: false,
			weekly_feed_mode: 'selected',
			weekly_feed_ids: [ 1 ],
			weekly_feed_summary: {
				available: true,
				selected: [],
				unavailable: [],
				deleted: 0,
			},
		};
		apiFetch.mockImplementation( ( { path, method = 'GET', data } ) => {
			if ( path === '/fair-audience/v1/groups' ) {
				return Promise.resolve( [] );
			}
			if ( path === '/fair-audience/v1/mailing-signup/weekly-feeds' ) {
				return Promise.resolve( {
					available: true,
					feeds: [ { id: 1, name: 'Workshops' } ],
				} );
			}
			if ( path.endsWith( '/activity' ) ) {
				return Promise.resolve( ACTIVITY );
			}
			if ( method === 'PUT' ) {
				stored = {
					...stored,
					weekly_summary_opt_out: data.weekly_summary_opt_out,
					weekly_feed_mode: 'selected',
					weekly_feed_ids: [],
				};
				return Promise.resolve( { id: 144 } );
			}
			return Promise.resolve( stored );
		} );
		render( <ParticipantDetail /> );
		const row = ( label ) =>
			screen.getByText( label, { selector: 'th' } ).closest( 'tr' );

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Edit participant' } )
		);
		const dialog = await screen.findByRole( 'dialog' );
		fireEvent.click(
			await within( dialog ).findByLabelText( 'No event feeds' )
		);
		fireEvent.click(
			within( dialog ).getByLabelText( 'Send the weekly events summary' )
		);
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Update' } )
		);

		// The summary reloads after the popup closes.
		await waitFor( () =>
			expect( row( 'Event feeds' ) ).toHaveTextContent( 'No event feeds' )
		);
		expect( row( 'Weekly summary' ) ).toHaveTextContent( 'Opted out' );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	} );
} );

describe( 'ParticipantDetail — purchases from Fair Events (#2141, #2251)', () => {
	const EVENTS_ACTIVITY = {
		...ACTIVITY,
		payment_information: 'available',
		purchases: [
			{
				signup_id: 31,
				event_id: 3,
				event_date_id: 5,
				event_title: 'Spring Meetup',
				start_date: '2026-03-01',
				start_time: '18:00:00',
				status: 'confirmed',
				quantity: 2,
				ticket_type_name: 'Regular',
				created_at: '2026-01-15 10:00:00',
				latest_transaction_id: 71,
				paid_amount: 30,
				paid_currency: 'EUR',
				payments: [
					{
						transaction_id: 70,
						role: 'charge',
						allocated_amount: 30,
						currency: 'EUR',
						created_at: '2026-01-15 10:00:00',
						counts_as_revenue: false,
						transaction_missing: false,
						transaction_status: 'failed',
					},
					{
						transaction_id: 71,
						role: 'charge',
						allocated_amount: 30,
						currency: 'EUR',
						created_at: '2026-01-15 10:05:00',
						counts_as_revenue: true,
						transaction_missing: false,
						transaction_status: 'success',
					},
				],
			},
		],
	};

	const withActivity = ( activity ) =>
		apiFetch.mockImplementation( ( { path } ) =>
			Promise.resolve(
				path.endsWith( '/activity' ) ? activity : PARTICIPANT
			)
		);

	it( 'lists each purchase with every attempt, without the ledger column', async () => {
		withActivity( EVENTS_ACTIVITY );
		render( <ParticipantDetail /> );

		const heading = await screen.findByRole( 'heading', {
			name: 'Purchases (1)',
		} );
		const card = heading.closest(
			'.fair-audience-participant-detail__card'
		);
		const row = within( card ).getAllByRole( 'row' )[ 1 ];
		expect( row ).toHaveTextContent( '2 × Regular' );
		expect( row ).toHaveTextContent( 'Confirmed' );
		expect(
			within( row ).getByRole( 'link', { name: '#70' } )
		).toBeInTheDocument();
		expect( row ).toHaveTextContent( 'Failed' );
		expect( row ).toHaveTextContent( '(latest attempt)' );
		expect(
			screen.queryByRole( 'columnheader', { name: 'Transaction' } )
		).not.toBeInTheDocument();
	} );

	it( 'says when payment information can’t be read', async () => {
		withActivity( {
			...EVENTS_ACTIVITY,
			payment_information: 'unavailable',
			purchases: [
				{ ...EVENTS_ACTIVITY.purchases[ 0 ], paid_amount: null },
			],
		} );
		render( <ParticipantDetail /> );

		expect(
			(
				await screen.findAllByText(
					/payment information can’t be read/
				)
			)[ 0 ]
		).toBeInTheDocument();
	} );

	it( 'never shows a ledger column, even without purchases', async () => {
		withActivity( {
			...ACTIVITY,
			payment_information: 'available',
			purchases: [],
		} );
		render( <ParticipantDetail /> );

		expect(
			await screen.findByRole( 'heading', { name: 'Purchases (0)' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'columnheader', { name: 'Transaction' } )
		).not.toBeInTheDocument();
	} );
} );

describe( 'ParticipantDetail — mailing consent history (#2942)', () => {
	const LOG = '/consent-log?';
	const entry = ( id, overrides = {} ) => ( {
		id,
		old_profile: 'minimal',
		new_profile: 'marketing',
		is_initial: false,
		source: 'admin_edit',
		performed_by: { id: 7, display_name: 'Olga Organizer' },
		created_at: '2026-07-01T22:30:00Z',
		...overrides,
	} );
	const pageOf = ( items, page = 1, totalPages = 1 ) => ( {
		items,
		total: items.length,
		page,
		per_page: 20,
		total_pages: totalPages,
	} );

	// Answers each history request with the next of `answers`.
	const withHistory = ( ...answers ) =>
		apiFetch.mockImplementation( ( { path, method } ) => {
			if ( path.includes( LOG ) ) {
				const answer = answers.shift();
				return answer instanceof Error
					? Promise.reject( answer )
					: Promise.resolve( answer );
			}
			if ( path === '/fair-audience/v1/groups' ) {
				return Promise.resolve( [] );
			}
			if ( path === '/fair-audience/v1/mailing-signup/weekly-feeds' ) {
				return Promise.resolve( { available: true, feeds: [] } );
			}
			if ( method === 'PUT' ) {
				return Promise.resolve( { id: 144 } );
			}
			return Promise.resolve(
				path.endsWith( '/activity' ) ? ACTIVITY : PARTICIPANT
			);
		} );
	const requests = () =>
		apiFetch.mock.calls
			.map( ( [ { path } ] ) => path )
			.filter( ( path ) => path.includes( LOG ) );
	const toggle = () =>
		screen.findByRole( 'button', { name: 'Mailing consent history' } );
	const open = async () => {
		render( <ParticipantDetail /> );
		fireEvent.click( await toggle() );
		return ( await toggle() ).closest(
			'.fair-audience-participant-detail__card'
		);
	};
	// The cells of each entry shown.
	const shown = ( card ) =>
		within( card )
			.getAllByRole( 'row' )
			.slice( 1 )
			.map( ( row ) =>
				within( row )
					.getAllByRole( 'cell' )
					.map( ( cell ) => cell.textContent )
			);

	let dateSettings;
	beforeEach( () => {
		dateSettings = getSettings();
		setSettings( {
			...dateSettings,
			formats: { ...dateSettings.formats, datetime: 'Y-m-d H:i' },
			timezone: { offset: 1, string: 'Europe/Madrid', abbr: 'CET' },
		} );
	} );
	afterEach( () => setSettings( dateSettings ) );

	it( 'is collapsed and reads nothing until opened', async () => {
		withHistory( pageOf( [] ) );
		render( <ParticipantDetail /> );

		expect( await toggle() ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( requests() ).toHaveLength( 0 );

		fireEvent.click( await toggle() );
		expect( await toggle() ).toHaveAttribute( 'aria-expanded', 'true' );
		expect(
			screen.getByText( 'Loading mailing consent history…' )
		).toBeInTheDocument();
		expect(
			await screen.findByText( 'No mailing consent changes recorded.' )
		).toBeInTheDocument();
		expect(
			screen.getByText( /Earlier changes may be missing/ )
		).toBeInTheDocument();
		expect( requests() ).toEqual( [
			'/fair-audience/v1/participants/144/consent-log?page=1&per_page=20',
		] );
	} );

	it( 'shows each change in the site’s time, summer and winter', async () => {
		withHistory(
			pageOf( [
				entry( 9 ),
				entry( 8, {
					old_profile: null,
					source: 'verbal_admin',
					performed_by: { id: 12, display_name: null },
					created_at: '2026-01-15T10:00:00Z',
				} ),
				entry( 7, {
					old_profile: 'marketing',
					new_profile: 'declined',
					source: 'something_new',
					performed_by: null,
				} ),
				entry( 6, {
					old_profile: null,
					is_initial: true,
					source: 'import_kit',
					created_at: null,
				} ),
			] )
		);
		const card = await open();
		await within( card ).findByRole( 'table' );

		expect( shown( card ) ).toEqual( [
			[
				'2026-07-02 00:30',
				'Minimal',
				'Marketing',
				'Participant edited by an organizer',
				'Olga Organizer',
			],
			[
				'2026-01-15 11:00',
				'Not recorded',
				'Marketing',
				'Told an organizer, recorded on an event’s Audience tab',
				'Deleted user (#12)',
			],
			[
				'2026-07-02 00:30',
				'Marketing',
				'No marketing',
				'Other source (something_new)',
				'—',
			],
			[
				'Not recorded',
				'None (new participant)',
				'Marketing',
				'Kit import',
				'Olga Organizer',
			],
		] );
	} );

	it( 'says when the history could not be loaded and tries again', async () => {
		withHistory( new Error( 'Failed' ), pageOf( [ entry( 1 ) ] ) );
		const card = await open();

		fireEvent.click(
			await within( card ).findByRole( 'button', { name: 'Try again' } )
		);
		await within( card ).findByRole( 'table' );
		expect( shown( card ) ).toHaveLength( 1 );
		expect(
			within( card ).queryByText(
				'The mailing consent history could not be loaded.'
			)
		).not.toBeInTheDocument();
	} );

	it( 'adds older changes below, keeping those shown after a failure', async () => {
		withHistory(
			pageOf( [ entry( 9 ), entry( 8 ) ], 1, 2 ),
			new Error( 'Failed' ),
			// A change recorded meanwhile pushed entry 8 to the next page.
			pageOf( [ entry( 8 ), entry( 7, { source: 'signed_in' } ) ], 2, 2 )
		);
		const card = await open();
		fireEvent.click(
			await within( card ).findByRole( 'button', {
				name: 'Load older changes',
			} )
		);
		const retry = await within( card ).findByRole( 'button', {
			name: 'Try again',
		} );
		expect( shown( card ) ).toHaveLength( 2 );

		fireEvent.click( retry );
		await waitFor( () => expect( shown( card ) ).toHaveLength( 3 ) );
		expect( shown( card )[ 2 ][ 3 ] ).toBe( 'Signup while logged in' );
		expect(
			within( card ).queryByRole( 'button', {
				name: 'Load older changes',
			} )
		).not.toBeInTheDocument();
		expect( requests().map( ( path ) => path.split( '?' )[ 1 ] ) ).toEqual(
			[ 'page=1&per_page=20', 'page=2&per_page=20', 'page=2&per_page=20' ]
		);
	} );

	it( 'reads the history again after the participant is edited', async () => {
		withHistory(
			pageOf( [ entry( 1 ) ] ),
			pageOf( [
				entry( 2, {
					old_profile: 'marketing',
					new_profile: 'minimal',
				} ),
				entry( 1 ),
			] )
		);
		const card = await open();
		await within( card ).findByRole( 'table' );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit participant' } )
		);
		fireEvent.click(
			within( await screen.findByRole( 'dialog' ) ).getByRole( 'button', {
				name: 'Update',
			} )
		);
		await waitFor( () => expect( shown( card ) ).toHaveLength( 2 ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
	} );
} );
