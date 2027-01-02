/**
 * @jest-environment jsdom
 *
 * Tests for the tab registry mechanism in ManageEventApp (#919).
 *
 * Exercises:
 *   - Deleting the event and changing its publication name the action and
 *     the saved event (or series) in the dialog title, block dismissal and a
 *     second request while pending, and keep a failure inside the dialog
 *     for a retry (#1933).
 *   - Built-in tabs render after the event loads.
 *   - A tab registered via addFilter('fairEvents.manageEvent.tabs') appears.
 *   - A descriptor with isVisible:false is omitted from the tab bar.
 *   - Details sections with the organizer-and-team placement render in
 *     their own card below Details; others stay above Categories (#2699).
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	waitFor,
	fireEvent,
	within,
	act,
} from '@testing-library/react';
import { addFilter, removeFilter } from '@wordpress/hooks';
import apiFetch from '@wordpress/api-fetch';
import { formatSiteLocalDatetime, formatTimingStart } from 'fair-events-shared';
import ManageEventApp from '../ManageEventApp.js';
import { formatEventTiming } from '../../components/eventTiming.js';
import { ADD_NEW_VENUE_VALUE } from '../../components/InlineVenueCreator.js';

jest.mock( '@wordpress/api-fetch' );

jest.mock( '../EventTickets.js', () => {
	return function MockEventTickets( { isSeries } ) {
		return <div>Prices content; isSeries: { String( isSeries ) }</div>;
	};
} );

jest.mock( '../EventSignups.js', () => {
	return function MockEventSignups() {
		return <div>List content</div>;
	};
} );

jest.mock( '../TicketDetail.js', () => {
	return function MockTicketDetail( { ticketId } ) {
		return <div>Ticket page { ticketId }</div>;
	};
} );

jest.mock( '../../event-statistics/EventStatistics.js', () => {
	return function MockEventStatistics( { eventDateId, eventTitle } ) {
		return (
			<div>
				Statistics for { eventDateId }: { eventTitle }
			</div>
		);
	};
} );

const mockEventDate = {
	id: 1,
	title: 'Test Event',
	start_date: '2026-07-01',
	start_time: '18:00:00',
	end_date: '2026-07-01',
	end_time: '20:00:00',
	all_day: false,
	occurrence_type: 'single',
	link_type: 'none',
	external_url: '',
	venue_id: null,
	address: '',
	categories: [],
	linked_posts: [],
	rrule: null,
	display_url: null,
	event_id: null,
	master: null,
	generated_occurrences: [],
	cancelled_dates: [],
	status: 'active',
	recurrence_mode: 'none',
};

beforeEach( () => {
	// Use the Admin tab as the landing tab so the event-details form
	// (SelectControl / FormTokenField) does not render by default.
	// Those components emit @wordpress/components deprecation warnings that
	// would fail the @wordpress/jest-console check.
	window.history.replaceState( {}, '', '?tab=admin' );

	window.fairEventsManageEventData = {
		eventDateId: '1',
		calendarUrl: 'http://example.com/calendar',
		manageEventUrl: 'http://example.com/manage',
		enabledPostTypes: [],
		enabledFeatures: {},
	};

	jest.spyOn( console, 'warn' ).mockImplementation( () => {} );
	jest.spyOn( console, 'error' ).mockImplementation( () => {} );

	apiFetch.mockImplementation( ( opts ) => {
		if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
			return Promise.resolve( mockEventDate );
		}
		return Promise.resolve( [] );
	} );
} );

afterEach( () => {
	jest.restoreAllMocks();
	jest.clearAllMocks();
	delete window.fairEventsManageEventData;
	delete window.fairPaymentsConnector;
	window.history.replaceState( {}, '', '/' );
} );

it( 'renders built-in Event Details and Admin tabs after loading', async () => {
	render( <ManageEventApp /> );
	// Admin is the initial tab (set via URL in beforeEach). Wait for it to
	// appear, which confirms the event loaded and the tab bar rendered.
	await waitFor( () =>
		expect(
			screen.getByRole( 'tab', { name: 'Admin' } )
		).toBeInTheDocument()
	);
	expect(
		screen.getByRole( 'tab', { name: 'Overview' } )
	).toBeInTheDocument();
} );

it( 'opens the ticket a link names and drops it on another tab (#2956)', async () => {
	window.fairEventsManageEventData.enabledFeatures = { ticketing: true };
	window.history.replaceState( {}, '', '?tab=list&ticket=284' );
	render( <ManageEventApp /> );

	expect( await screen.findByText( 'Ticket page 284' ) ).toBeInTheDocument();
	expect( window.location.search ).toBe( '?tab=list&ticket=284' );

	fireEvent.click( screen.getByRole( 'tab', { name: 'Admin' } ) );
	await waitFor( () =>
		expect( window.location.search ).toBe( '?tab=admin' )
	);
	fireEvent.click( screen.getByRole( 'tab', { name: 'List' } ) );
	expect( await screen.findByText( 'List content' ) ).toBeInTheDocument();
} );

it( 'renders a tab registered via addFilter', async () => {
	const NAMESPACE = 'test/custom-tab-919';
	addFilter( 'fairEvents.manageEvent.tabs', NAMESPACE, ( descriptors ) => [
		...descriptors,
		{
			name: 'custom',
			title: 'Custom Tab',
			order: 999,
			isVisible: true,
			render: () => <div>Custom content</div>,
		},
	] );

	render( <ManageEventApp /> );
	await waitFor( () =>
		expect(
			screen.getByRole( 'tab', { name: 'Admin' } )
		).toBeInTheDocument()
	);
	expect(
		screen.getByRole( 'tab', { name: 'Custom Tab' } )
	).toBeInTheDocument();

	removeFilter( 'fairEvents.manageEvent.tabs', NAMESPACE );
} );

it( 'renders extra admin actions registered via addFilter', async () => {
	const NAMESPACE = 'test/admin-action-919';
	addFilter(
		'fairEvents.manageEvent.adminActions',
		NAMESPACE,
		( actions ) => [
			...actions,
			<div key="custom-action">Custom action</div>,
		]
	);

	render( <ManageEventApp /> );
	await waitFor( () =>
		expect(
			screen.getByRole( 'tab', { name: 'Admin' } )
		).toBeInTheDocument()
	);
	expect( screen.getByText( 'Custom action' ) ).toBeInTheDocument();

	removeFilter( 'fairEvents.manageEvent.adminActions', NAMESPACE );
} );

describe( 'Event Details sections (#2305)', () => {
	const NAMESPACE = 'test/details-section-2305';

	beforeEach( () => {
		addFilter(
			'fairEvents.manageEvent.detailsSections',
			NAMESPACE,
			( sections, { eventDateId, setTabDirty } ) => [
				...sections,
				{
					name: 'test',
					render: () => (
						<button
							onClick={ () =>
								setTabDirty( 'event-details/test', true )
							}
						>
							Section for { eventDateId }
						</button>
					),
				},
			]
		);
	} );

	afterEach( () => {
		removeFilter( 'fairEvents.manageEvent.detailsSections', NAMESPACE );
	} );

	it( 'renders a section above Categories and marks Event Details dirty', async () => {
		window.history.replaceState( {}, '', '?event_date_id=1' );
		render( <ManageEventApp /> );

		const section = await screen.findByRole( 'button', {
			name: 'Section for 1',
		} );
		const categories = screen.getByLabelText( 'Categories' );
		expect(
			section.compareDocumentPosition( categories ) &
				Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();

		fireEvent.click( section );
		expect(
			await screen.findByRole( 'tab', { name: 'Overview •' } )
		).toBeInTheDocument();
	} );

	it( 'opens an old Organizer tab link on Event Details', async () => {
		window.history.replaceState( {}, '', '?event_date_id=1&tab=organizer' );
		render( <ManageEventApp /> );

		expect(
			await screen.findByRole( 'button', { name: 'Section for 1' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'tab', { name: 'Overview' } )
		).toHaveAttribute( 'aria-selected', 'true' );
		expect( window.location.search ).toBe( '?event_date_id=1' );
	} );

	it( 'opens an old Images tab link on Overview (#2736)', async () => {
		window.history.replaceState( {}, '', '?event_date_id=1&tab=images' );
		render( <ManageEventApp /> );

		expect(
			await screen.findByRole( 'button', { name: 'Section for 1' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'tab', { name: 'Overview' } )
		).toHaveAttribute( 'aria-selected', 'true' );
		expect( window.location.search ).toBe( '?event_date_id=1' );
	} );
} );

describe( 'Own-card sections (#2736)', () => {
	const NAMESPACE = 'test/own-card-2736';

	beforeEach( () => {
		addFilter(
			'fairEvents.manageEvent.detailsSections',
			NAMESPACE,
			( sections ) => [
				...sections,
				{
					name: 'photos',
					title: 'Event photos',
					placement: 'own-card',
					render: () => <p>Photos section</p>,
				},
			]
		);
	} );

	afterEach( () => {
		removeFilter( 'fairEvents.manageEvent.detailsSections', NAMESPACE );
	} );

	it( 'renders the section in its own titled card, outside Details', async () => {
		window.history.replaceState( {}, '', '?event_date_id=1' );
		render( <ManageEventApp /> );

		const content = await screen.findByText( 'Photos section' );
		const card = content.closest( '.fair-events-section-card' );
		expect( card ).not.toBeNull();
		expect(
			within( card ).getByRole( 'heading', { name: 'Event photos' } )
		).toBeInTheDocument();
		expect(
			within( card ).queryByLabelText( 'Categories' )
		).not.toBeInTheDocument();
	} );
} );

describe( 'Organizer and team card (#2699)', () => {
	const NAMESPACE = 'test/organizer-team-2699';

	// Registers sections the way Fair Events Experimental does: in its
	// enqueue order, organizer first.
	const registerSections = ( names, extra = [] ) =>
		addFilter(
			'fairEvents.manageEvent.detailsSections',
			NAMESPACE,
			( sections ) => [
				...sections,
				...names.map( ( name ) => ( {
					name,
					placement: 'organizer-and-team',
					render: () => <p>{ `${ name } section` }</p>,
				} ) ),
				...extra,
			]
		);

	const openDetails = async () => {
		window.history.replaceState( {}, '', '?event_date_id=1' );
		render( <ManageEventApp /> );
		await screen.findByLabelText( 'Categories' );
	};

	const card = () =>
		screen
			.getByRole( 'heading', { name: 'Organizer and team' } )
			.closest( '.components-card' );

	const detailsCard = () =>
		screen
			.getByRole( 'heading', { name: 'Details' } )
			.closest( '.components-card' );

	const follows = ( first, second ) =>
		Boolean(
			first.compareDocumentPosition( second ) &
			Node.DOCUMENT_POSITION_FOLLOWING
		);

	afterEach( () => {
		removeFilter( 'fairEvents.manageEvent.detailsSections', NAMESPACE );
	} );

	it( 'shows organizer then team in one card between Details and the series controls', async () => {
		registerSections( [ 'organizer', 'team-members' ] );
		await openDetails();

		const organizer = within( card() ).getByText( 'organizer section' );
		const teamMembers = within( card() ).getByText(
			'team-members section'
		);
		expect( follows( organizer, teamMembers ) ).toBe( true );
		expect( follows( detailsCard(), card() ) ).toBe( true );
		expect(
			follows(
				card(),
				screen.getByRole( 'button', { name: 'Turn into a series' } )
			)
		).toBe( true );

		// Categories, Venue and the other event fields stay in Details.
		expect(
			within( detailsCard() ).getByLabelText( 'Categories' )
		).toBeInTheDocument();
		expect(
			within( detailsCard() ).getByLabelText( 'Venue' )
		).toBeInTheDocument();
		expect(
			within( detailsCard() ).queryByText( 'organizer section' )
		).not.toBeInTheDocument();
	} );

	it.each( [ 'organizer', 'team-members' ] )(
		'shows the card with only the %s section',
		async ( name ) => {
			registerSections( [ name ] );
			await openDetails();

			expect(
				within( card() ).getByText( `${ name } section` )
			).toBeInTheDocument();
			expect( card().textContent ).not.toMatch(
				'organizer' === name ? /team-members/ : /organizer section/
			);
		}
	);

	it( 'hides the card when neither section is registered', async () => {
		await openDetails();

		expect(
			screen.queryByRole( 'heading', { name: 'Organizer and team' } )
		).not.toBeInTheDocument();
	} );

	it( 'keeps sections without a placement above Categories', async () => {
		registerSections(
			[ 'organizer' ],
			[ { name: 'custom', render: () => <p>custom section</p> } ]
		);
		await openDetails();

		const custom = within( detailsCard() ).getByText( 'custom section' );
		expect(
			follows(
				custom,
				within( detailsCard() ).getByLabelText( 'Categories' )
			)
		).toBe( true );
		expect(
			within( card() ).queryByText( 'custom section' )
		).not.toBeInTheDocument();
	} );

	it( 'shows the card for a series occurrence', async () => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( {
					...mockEventDate,
					occurrence_type: 'generated',
					master: {
						id: 2,
						title: 'Series',
						occurrence_type: 'master',
					},
				} );
			}
			return Promise.resolve( [] );
		} );
		registerSections( [ 'organizer', 'team-members' ] );
		await openDetails();

		expect(
			within( card() ).getByText( 'organizer section' )
		).toBeInTheDocument();
		expect(
			within( card() ).getByText( 'team-members section' )
		).toBeInTheDocument();
	} );
} );

describe( 'copy event action (#1517)', () => {
	it( 'links to the authorized copy URL and keeps delete separate', async () => {
		window.fairEventsManageEventData.copyEventUrl =
			'http://example.com/wp-admin/admin.php?page=fair-events-copy&event_id=42&_wpnonce=test';

		render( <ManageEventApp /> );

		const copyAction = await screen.findByRole( 'link', {
			name: 'Copy event',
		} );
		expect( copyAction ).toHaveAttribute(
			'href',
			window.fairEventsManageEventData.copyEventUrl
		);
		expect(
			screen.getByText(
				'Open copy options with this event selected as the source.'
			)
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Delete Event' } )
		).toBeInTheDocument();
		expect(
			screen.getByText( /Permanently delete this event/ ).parentElement
		).toHaveStyle( { borderTop: '1px solid #dcdcde' } );
	} );

	it( 'does not render the action without an authorized copy URL', async () => {
		render( <ManageEventApp /> );

		await screen.findByRole( 'tab', { name: 'Admin' } );
		expect(
			screen.queryByRole( 'link', { name: 'Copy event' } )
		).not.toBeInTheDocument();
	} );

	it( 'explains that a generated occurrence copies its recurring event', async () => {
		window.fairEventsManageEventData.copyEventUrl =
			'http://example.com/copy-event';
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( {
					...mockEventDate,
					occurrence_type: 'generated',
					master: { id: 10, title: 'Recurring source' },
				} );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );

		expect(
			await screen.findByText(
				'Open copy options for the underlying recurring event, not only this date.'
			)
		).toBeInTheDocument();
	} );
} );

it( 'disables Prices and Finance tabs for external-URL events', async () => {
	window.history.replaceState( {}, '', '?tab=tickets' );
	window.fairEventsManageEventData = {
		eventDateId: '1',
		calendarUrl: 'http://example.com/calendar',
		manageEventUrl: 'http://example.com/manage',
		enabledPostTypes: [],
		enabledFeatures: { ticketing: true },
		paymentEntriesUrl: 'http://example.com/entries',
		financeActive: '1',
	};
	apiFetch.mockImplementation( ( opts ) => {
		if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
			return Promise.resolve( {
				...mockEventDate,
				link_type: 'external',
			} );
		}
		return Promise.resolve( [] );
	} );

	render( <ManageEventApp /> );
	// Prices tab is disabled, so the initial tab falls back to Event Details.
	await waitFor( () =>
		expect(
			screen.getByRole( 'tab', { name: 'Overview' } )
		).toBeInTheDocument()
	);
	expect( screen.getByRole( 'tab', { name: 'Prices' } ) ).toHaveAttribute(
		'aria-disabled',
		'true'
	);
	expect( screen.getByRole( 'tab', { name: 'Finance' } ) ).toHaveAttribute(
		'aria-disabled',
		'true'
	);
} );

it( 'keeps Prices and Finance tabs enabled for post-linked events', async () => {
	window.history.replaceState( {}, '', '?tab=admin' );
	window.fairEventsManageEventData = {
		eventDateId: '1',
		calendarUrl: 'http://example.com/calendar',
		manageEventUrl: 'http://example.com/manage',
		enabledPostTypes: [],
		enabledFeatures: { ticketing: true },
		paymentEntriesUrl: 'http://example.com/entries',
		financeActive: '1',
	};
	apiFetch.mockImplementation( ( opts ) => {
		if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
			return Promise.resolve( { ...mockEventDate, link_type: 'post' } );
		}
		return Promise.resolve( [] );
	} );

	render( <ManageEventApp /> );
	await waitFor( () =>
		expect(
			screen.getByRole( 'tab', { name: 'Admin' } )
		).toBeInTheDocument()
	);
	expect( screen.getByRole( 'tab', { name: 'Prices' } ) ).not.toHaveAttribute(
		'aria-disabled',
		'true'
	);
	expect(
		screen.getByRole( 'tab', { name: 'Finance' } )
	).not.toHaveAttribute( 'aria-disabled', 'true' );
} );

describe( 'Finance tab availability (#2110)', () => {
	// wp_localize_script turns PHP booleans into '1' and ''.
	it.each( [
		[ 'neither plugin', '', '', false ],
		[ 'Fair Payments Connector only', '1', '', true ],
		[ 'Fair Finance only', '', '1', true ],
		[ 'both plugins', '1', '1', true ],
	] )(
		'with %s active, Finance visible: %s',
		async ( _label, connectorActive, financeActive, visible ) => {
			window.fairPaymentsConnector = { connectorActive, currency: 'EUR' };
			window.fairEventsManageEventData.financeActive = financeActive;

			render( <ManageEventApp /> );

			await screen.findByRole( 'tab', { name: 'Admin' } );
			if ( visible ) {
				expect(
					screen.getByRole( 'tab', { name: 'Finance' } )
				).toBeInTheDocument();
			} else {
				expect(
					screen.queryByRole( 'tab', { name: 'Finance' } )
				).not.toBeInTheDocument();
			}
		}
	);

	it( 'shows payments without the Connector’s own list when only Fair Events is active (#2739)', async () => {
		window.history.replaceState( {}, '', '?tab=finance' );
		window.fairPaymentsConnector = {
			connectorActive: '',
			paymentsAvailable: '1',
			currency: 'EUR',
		};
		window.fairEventsManageEventData.financeActive = '';

		render( <ManageEventApp /> );

		expect(
			await screen.findByRole( 'tab', { name: 'Finance' } )
		).toBeInTheDocument();
		await waitFor( () =>
			expect(
				apiFetch.mock.calls.some( ( [ { path } ] ) =>
					path.endsWith( '/finance-summary' )
				)
			).toBe( true )
		);
		expect(
			apiFetch.mock.calls.some( ( [ { path } ] ) =>
				path.startsWith( '/fair-payments-connector/' )
			)
		).toBe( false );
	} );

	it( 'offers only payments when Fair Finance is inactive', async () => {
		window.history.replaceState( {}, '', '?tab=finance' );
		window.fairPaymentsConnector = {
			connectorActive: '1',
			currency: 'EUR',
		};
		window.fairEventsManageEventData.financeActive = '';

		render( <ManageEventApp /> );

		expect(
			await screen.findByRole( 'button', { name: 'Online payments' } )
		).toBeInTheDocument();
		const paths = apiFetch.mock.calls.map( ( call ) => call[ 0 ].path );
		expect(
			paths.some( ( path ) => path.endsWith( '/finance-summary' ) )
		).toBe( true );
		expect(
			paths.some(
				( path ) =>
					path.startsWith( '/fair-finance/' ) ||
					path.endsWith( '/budget' )
			)
		).toBe( false );
		expect(
			screen.queryByRole( 'link', { name: 'View All Entries' } )
		).not.toBeInTheDocument();
	} );
} );

it( 'passes isSeries=true to EventTickets for an irregular (manual) series (#1158)', async () => {
	window.history.replaceState( {}, '', '?tab=prices' );
	window.fairEventsManageEventData = {
		eventDateId: '1',
		calendarUrl: 'http://example.com/calendar',
		manageEventUrl: 'http://example.com/manage',
		enabledPostTypes: [],
		enabledFeatures: { ticketing: true },
		paymentEntriesUrl: 'http://example.com/entries',
		financeActive: '1',
	};
	apiFetch.mockImplementation( ( opts ) => {
		if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
			return Promise.resolve( {
				...mockEventDate,
				rrule: null,
				recurrence_mode: 'manual',
			} );
		}
		return Promise.resolve( [] );
	} );

	render( <ManageEventApp /> );
	await waitFor( () =>
		expect( screen.getByText( /isSeries: true/ ) ).toBeInTheDocument()
	);
} );

describe.each( [
	[
		'with Fair Audience active',
		'http://example.com/audience?event_date_id=',
	],
	[ 'with Fair Audience inactive', '' ],
] )(
	'Prices and List tab routing (#1590, #1672) %s',
	( _label, audienceUrl ) => {
		const mockEventDateWith = ( overrides ) => {
			apiFetch.mockImplementation( ( opts ) => {
				if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
					return Promise.resolve( {
						...mockEventDate,
						...overrides,
					} );
				}
				return Promise.resolve( [] );
			} );
		};

		beforeEach( () => {
			window.fairEventsManageEventData.enabledFeatures = {
				ticketing: true,
			};
			window.fairEventsManageEventData.audienceUrl = audienceUrl;
		} );

		it( 'renders the renamed tab labels and writes canonical URL values', async () => {
			render( <ManageEventApp /> );

			const pricesTab = await screen.findByRole( 'tab', {
				name: 'Prices',
			} );
			const listTab = screen.getByRole( 'tab', { name: 'List' } );
			fireEvent.click( pricesTab );
			expect( window.location.search ).toBe( '?tab=prices' );
			fireEvent.click( listTab );
			expect( window.location.search ).toBe( '?tab=list' );
			expect(
				await screen.findByText( 'List content' )
			).toBeInTheDocument();
		} );

		it.each( [
			[ 'prices', 'Prices content' ],
			[ 'list', 'List content' ],
		] )( 'opens the %s canonical tab directly', async ( tab, content ) => {
			window.history.replaceState( {}, '', `?tab=${ tab }` );
			render( <ManageEventApp /> );
			expect(
				await screen.findByText( new RegExp( content ) )
			).toBeInTheDocument();
		} );

		it.each( [
			[ 'tickets', 'prices', 'Prices content' ],
			[ 'signups', 'list', 'List content' ],
		] )(
			'opens legacy tab %s and normalizes it to %s',
			async ( legacyTab, canonicalTab, content ) => {
				window.history.replaceState( {}, '', `?tab=${ legacyTab }` );
				render( <ManageEventApp /> );

				expect(
					await screen.findByText( new RegExp( content ) )
				).toBeInTheDocument();
				expect( window.location.search ).toBe(
					`?tab=${ canonicalTab }`
				);
			}
		);

		it( 'hides List and blocks direct navigation when ticketing is disabled', async () => {
			window.fairEventsManageEventData.enabledFeatures = {};
			window.history.replaceState( {}, '', '?tab=list' );
			render( <ManageEventApp /> );

			expect(
				await screen.findByRole( 'tab', { name: 'Overview' } )
			).toHaveAttribute( 'aria-selected', 'true' );
			expect(
				screen.queryByRole( 'tab', { name: 'List' } )
			).not.toBeInTheDocument();
			expect(
				screen.queryByText( 'List content' )
			).not.toBeInTheDocument();
		} );

		// #1849: core `ticketing` alone decides base ticket configuration;
		// Experimental publishes its extensions under `ticketingExtensions`.
		it.each( [ 'prices', 'list' ] )(
			'keeps %s hidden when only the Experimental extensions are on',
			async ( tab ) => {
				window.fairEventsManageEventData.enabledFeatures = {
					ticketing: false,
					ticketingExtensions: true,
				};
				window.history.replaceState( {}, '', `?tab=${ tab }` );
				render( <ManageEventApp /> );

				expect(
					await screen.findByRole( 'tab', { name: 'Overview' } )
				).toHaveAttribute( 'aria-selected', 'true' );
				expect(
					screen.queryByRole( 'tab', { name: 'Prices' } )
				).not.toBeInTheDocument();
				expect(
					screen.queryByRole( 'tab', { name: 'List' } )
				).not.toBeInTheDocument();
			}
		);

		it( 'keeps Prices and List when the Experimental extensions are off', async () => {
			window.fairEventsManageEventData.enabledFeatures = {
				ticketing: true,
				ticketingExtensions: false,
			};
			window.history.replaceState( {}, '', '?tab=prices' );
			render( <ManageEventApp /> );

			expect(
				await screen.findByText( /Prices content/ )
			).toBeInTheDocument();
			expect(
				screen.getByRole( 'tab', { name: 'List' } )
			).toBeInTheDocument();
		} );

		it( 'keeps List disabled for link-only events and falls back on direct navigation', async () => {
			mockEventDateWith( { link_type: 'external' } );
			window.history.replaceState( {}, '', '?tab=list' );
			render( <ManageEventApp /> );

			expect(
				await screen.findByRole( 'tab', { name: 'Overview' } )
			).toHaveAttribute( 'aria-selected', 'true' );
			expect(
				screen.getByRole( 'tab', { name: 'List' } )
			).toHaveAttribute( 'aria-disabled', 'true' );
			expect(
				screen.queryByText( 'List content' )
			).not.toBeInTheDocument();
		} );

		it( 'keeps List available for generated occurrences', async () => {
			mockEventDateWith( { occurrence_type: 'generated' } );
			window.history.replaceState( {}, '', '?tab=list' );
			render( <ManageEventApp /> );

			expect(
				await screen.findByText( 'List content' )
			).toBeInTheDocument();
			expect(
				screen.getByRole( 'tab', { name: 'List' } )
			).not.toHaveAttribute( 'aria-disabled', 'true' );
		} );

		it( 'shows filter-added tabs alongside List', async () => {
			const NAMESPACE = 'test/audience-tab-1672';
			addFilter(
				'fairEvents.manageEvent.tabs',
				NAMESPACE,
				( descriptors ) => [
					...descriptors,
					{
						name: 'audience',
						title: 'Audience',
						order: 50,
						isVisible: true,
						render: () => <div>Audience content</div>,
					},
				]
			);

			try {
				render( <ManageEventApp /> );
				expect(
					await screen.findByRole( 'tab', { name: 'List' } )
				).toBeInTheDocument();
				fireEvent.click(
					screen.getByRole( 'tab', { name: 'Audience' } )
				);
				expect(
					await screen.findByText( 'Audience content' )
				).toBeInTheDocument();
			} finally {
				removeFilter( 'fairEvents.manageEvent.tabs', NAMESPACE );
			}
		} );
	}
);

it( 'omits a descriptor with isVisible: false', async () => {
	const NAMESPACE = 'test/hidden-tab-919';
	addFilter( 'fairEvents.manageEvent.tabs', NAMESPACE, ( descriptors ) => [
		...descriptors,
		{
			name: 'hidden',
			title: 'Hidden Tab',
			order: 999,
			isVisible: false,
			render: () => null,
		},
	] );

	render( <ManageEventApp /> );
	await waitFor( () =>
		expect(
			screen.getByRole( 'tab', { name: 'Admin' } )
		).toBeInTheDocument()
	);
	expect(
		screen.queryByRole( 'tab', { name: 'Hidden Tab' } )
	).not.toBeInTheDocument();

	removeFilter( 'fairEvents.manageEvent.tabs', NAMESPACE );
} );

describe( 'context header (#986)', () => {
	it( 'shows the date and no series/occurrence badge for a one-off event', async () => {
		render( <ManageEventApp /> );
		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Admin' } )
			).toBeInTheDocument()
		);

		expect(
			screen.getByText(
				new RegExp(
					formatEventTiming( mockEventDate ).replace(
						/[.*+?^${}()|[\]\\]/g,
						'\\$&'
					)
				)
			)
		).toBeInTheDocument();
		expect(
			screen.queryByText( /Recurring series/ )
		).not.toBeInTheDocument();
		expect( screen.queryByText( /Occurrence of/ ) ).not.toBeInTheDocument();
	} );

	it( 'shows a series badge with the occurrence count for a master', async () => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( {
					...mockEventDate,
					occurrence_type: 'master',
					rrule: 'FREQ=WEEKLY',
					generated_occurrences: [
						{
							id: 2,
							start_date: '2026-07-08',
							start_time: '18:00:00',
						},
						{
							id: 3,
							start_date: '2026-07-15',
							start_time: '18:00:00',
						},
					],
				} );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );
		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Admin' } )
			).toBeInTheDocument()
		);

		expect(
			screen.getByText( 'Recurring series — 3 dates' )
		).toBeInTheDocument();
	} );

	it( 'links a generated occurrence to its master and removes the bottom notice', async () => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( {
					...mockEventDate,
					occurrence_type: 'generated',
					master: {
						id: 1,
						title: 'Master Event',
						start_date: '2026-07-01',
						start_time: '18:00:00',
					},
				} );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );
		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Admin' } )
			).toBeInTheDocument()
		);

		expect( screen.getByText( /Occurrence of/ ) ).toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: 'view series' } )
		).toHaveAttribute(
			'href',
			'http://example.com/manage&event_date_id=1'
		);
		expect(
			screen.queryByText( 'This is a recurring occurrence of:' )
		).not.toBeInTheDocument();
		expect(
			screen.getByText( /Tickets are managed on the series/ )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: 'open the master event' } )
		).toHaveAttribute(
			'href',
			'http://example.com/manage&event_date_id=1'
		);
	} );
} );

describe( 'edit instances modal (#981 Part 3)', () => {
	it( 'opens the Edit instances modal from the Recurrence card', async () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( {
					...mockEventDate,
					occurrence_type: 'master',
					rrule: 'FREQ=WEEKLY',
					generated_occurrences: [
						{
							id: 2,
							start_date: '2026-07-08',
							start_time: '18:00:00',
							status: 'active',
						},
						{
							id: 3,
							start_date: '2026-07-15',
							start_time: '18:00:00',
							status: 'cancelled',
						},
					],
				} );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );
		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Overview' } )
			).toBeInTheDocument()
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Edit instances' } )
		);

		expect(
			screen.getByRole( 'heading', { name: 'Edit instances' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Restore' } )
		).toBeInTheDocument();
	} );
} );

describe( 'create-on-the-fly categories (#992)', () => {
	beforeEach( () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
	} );

	it( 'creates and links a category typed as an unknown token', async () => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( mockEventDate );
			}
			if (
				opts.path &&
				opts.path.startsWith( '/fair-events/v1/sources/categories' )
			) {
				if ( opts.method === 'POST' ) {
					return Promise.resolve( {
						id: 5,
						name: 'Workshops',
						slug: 'workshops',
					} );
				}
				return Promise.resolve( [
					{ id: 1, name: 'Music', slug: 'music' },
				] );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );
		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Overview' } )
			).toBeInTheDocument()
		);

		const input = await screen.findByLabelText( 'Categories' );
		fireEvent.change( input, { target: { value: 'Workshops' } } );
		fireEvent.keyDown( input, { key: 'Enter', code: 'Enter' } );

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith(
				expect.objectContaining( {
					path: '/fair-events/v1/sources/categories',
					method: 'POST',
					data: { name: 'Workshops' },
				} )
			)
		);

		expect( await screen.findByText( 'Workshops' ) ).toBeInTheDocument();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save event details' } )
		);
		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith(
				expect.objectContaining( {
					method: 'PUT',
					data: expect.objectContaining( { categories: [ 5 ] } ),
				} )
			)
		);
	} );

	it( 'reports a failed creation and drops its pending token (#2292)', async () => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( mockEventDate );
			}
			if (
				opts.path &&
				opts.path.startsWith( '/fair-events/v1/sources/categories' )
			) {
				if ( opts.method === 'POST' ) {
					return Promise.reject(
						new Error( 'Sorry, you cannot create categories.' )
					);
				}
				return Promise.resolve( [
					{ id: 1, name: 'Music', slug: 'music' },
				] );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );
		const input = await screen.findByLabelText( 'Categories' );
		fireEvent.change( input, { target: { value: 'Workshops' } } );
		fireEvent.keyDown( input, { key: 'Enter', code: 'Enter' } );

		await waitFor( () =>
			expect(
				document.querySelector( '.components-notice' )
			).toHaveTextContent( 'Sorry, you cannot create categories.' )
		);
		expect(
			document.querySelectorAll( '.components-form-token-field__token' )
		).toHaveLength( 0 );
	} );
} );

describe( 'multilingual categories (#1636)', () => {
	beforeEach( () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
	} );

	const multilingualEventDate = {
		...mockEventDate,
		categories: [
			{ id: 1, name: 'Bart', slug: 'bart' },
			{ id: 2, name: 'Bart', slug: 'bart-es' },
		],
	};

	const mockMultilingualCategories = ( { availableIds = [ 1, 2 ] } = {} ) => {
		const allCategories = [
			{ id: 1, name: 'Bart', slug: 'bart', language: 'English' },
			{ id: 2, name: 'Bart', slug: 'bart-es', language: 'Spanish' },
		];
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				if ( opts.method === 'PUT' ) {
					return Promise.resolve( multilingualEventDate );
				}
				return Promise.resolve( multilingualEventDate );
			}
			if (
				opts.path &&
				opts.path.startsWith( '/fair-events/v1/sources/categories' )
			) {
				return Promise.resolve(
					allCategories.filter( ( c ) =>
						availableIds.includes( c.id )
					)
				);
			}
			return Promise.resolve( [] );
		} );
	};

	it( 'requests every configured language and distinguishes same-named categories', async () => {
		mockMultilingualCategories();

		render( <ManageEventApp /> );

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith(
				expect.objectContaining( {
					path: '/fair-events/v1/sources/categories?all_languages=true',
				} )
			)
		);

		expect(
			await screen.findByText( 'Bart — English' )
		).toBeInTheDocument();
		expect( screen.getByText( 'Bart — Spanish' ) ).toBeInTheDocument();
	} );

	it( 'keeps a selected category that the latest fetch omitted', async () => {
		// Only the English term comes back from sources/categories (e.g. a
		// slow or partial fetch); the Spanish one is still on the event.
		mockMultilingualCategories( { availableIds: [ 1 ] } );

		render( <ManageEventApp /> );

		expect(
			await screen.findByText( 'Bart — English' )
		).toBeInTheDocument();
		// The context header also renders a "Bart" category badge, so scope
		// this check to the token field itself rather than screen.getByText.
		const tokenLabels = Array.from(
			document.querySelectorAll(
				'.components-form-token-field__token-text > [aria-hidden="true"]'
			)
		).map( ( el ) => el.textContent );
		expect( tokenLabels ).toEqual(
			expect.arrayContaining( [ 'Bart — English', 'Bart' ] )
		);
	} );

	it( 'keeps language labels when the saved event resolves after the language-rich options', async () => {
		// Reproduces #1636's follow-up report: if the saved-event fetch
		// (whose categories carry no language) lands *after* the
		// all-languages options fetch, it must not blank out the language
		// labels the options response already supplied.
		const allCategories = [
			{ id: 1, name: 'Bart', slug: 'bart', language: 'English' },
			{ id: 2, name: 'Bart', slug: 'bart-es', language: 'Spanish' },
		];
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return new Promise( ( resolve ) =>
					setTimeout( () => resolve( multilingualEventDate ), 10 )
				);
			}
			if (
				opts.path &&
				opts.path.startsWith( '/fair-events/v1/sources/categories' )
			) {
				return Promise.resolve( allCategories );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );

		expect(
			await screen.findByText( 'Bart — English' )
		).toBeInTheDocument();
		expect(
			await screen.findByText( 'Bart — Spanish' )
		).toBeInTheDocument();
	} );

	it( 'saves the dates and optional times, never the retired datetimes (#1819)', async () => {
		mockMultilingualCategories();

		render( <ManageEventApp /> );
		const titleInput = await screen.findByLabelText( 'Title' );
		fireEvent.change( titleInput, { target: { value: 'Edited title' } } );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save event details' } )
		);

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith(
				expect.objectContaining( {
					method: 'PUT',
					data: expect.objectContaining( {
						start_date: '2026-07-01',
						end_date: '2026-07-01',
						start_time: '18:00:00',
						end_time: '20:00:00',
						all_day: false,
					} ),
				} )
			)
		);
		const saved = apiFetch.mock.calls.find(
			( [ options ] ) => options.method === 'PUT'
		)[ 0 ].data;
		expect( saved ).not.toHaveProperty( 'start_datetime' );
		expect( saved ).not.toHaveProperty( 'end_datetime' );
	} );

	it( 'preserves every language on an unrelated save', async () => {
		mockMultilingualCategories();

		render( <ManageEventApp /> );
		const titleInput = await screen.findByLabelText( 'Title' );
		fireEvent.change( titleInput, { target: { value: 'Edited title' } } );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save event details' } )
		);

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith(
				expect.objectContaining( {
					method: 'PUT',
					data: expect.objectContaining( { categories: [ 1, 2 ] } ),
				} )
			)
		);
	} );

	it( 'shows an error when the save response drops a selected category', async () => {
		mockMultilingualCategories();
		const originalFetch = apiFetch.getMockImplementation();
		apiFetch.mockImplementation( ( options ) =>
			options.method === 'PUT'
				? Promise.resolve( {
						...multilingualEventDate,
						categories: multilingualEventDate.categories.slice(
							0,
							1
						),
					} )
				: originalFetch( options )
		);

		render( <ManageEventApp /> );
		await screen.findByText( 'Bart — Spanish' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save event details' } )
		);
		// The notice text is mirrored in the a11y-speak region.
		await waitFor( () =>
			expect(
				document.querySelector( '.components-notice' )
			).toHaveTextContent(
				'Some selected categories were not saved. Please try again.'
			)
		);
	} );

	it( 'removing one category persists only the remaining selection', async () => {
		mockMultilingualCategories();

		render( <ManageEventApp /> );
		await screen.findByText( 'Bart — Spanish' );

		const removeButtons = screen.getAllByRole( 'button', {
			name: 'Remove item',
		} );
		fireEvent.click( removeButtons[ 1 ] );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save event details' } )
		);

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith(
				expect.objectContaining( {
					method: 'PUT',
					data: expect.objectContaining( { categories: [ 1 ] } ),
				} )
			)
		);
	} );
} );

describe( 'single-event recurrence action (#1343)', () => {
	beforeEach( () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
	} );

	it( 'shows only the Turn into a series button, with no Recurrence card', async () => {
		render( <ManageEventApp /> );

		expect(
			await screen.findByRole( 'button', {
				name: 'Turn into a series',
			} )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'heading', { name: 'Recurrence' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByText( 'This event happens once.' )
		).not.toBeInTheDocument();
	} );

	it( 'opens the series modal from the standalone button', async () => {
		render( <ManageEventApp /> );

		const button = await screen.findByRole( 'button', {
			name: 'Turn into a series',
		} );
		// The modal's tabs (ariakit) settle in effects; let them run inside
		// act().
		await act( async () => {
			fireEvent.click( button );
		} );

		expect(
			screen.getByRole( 'heading', { name: 'Turn into a series' } )
		).toBeInTheDocument();
	} );

	it( 'keeps the Recurrence card with its summary and controls for a series master', async () => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( {
					...mockEventDate,
					occurrence_type: 'master',
					rrule: 'FREQ=WEEKLY',
					generated_occurrences: [
						{
							id: 2,
							start_date: '2026-07-08',
							start_time: '18:00:00',
						},
					],
				} );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );

		expect(
			await screen.findByRole( 'heading', { name: 'Recurrence' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Edit series' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'End series' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', {
				name: 'Turn into a series',
			} )
		).not.toBeInTheDocument();
	} );

	it( 'shows neither the button nor the card for a generated occurrence', async () => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( {
					...mockEventDate,
					occurrence_type: 'generated',
					master: { id: 1, title: 'Master Event' },
				} );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );

		await screen.findByLabelText( 'Title' );
		expect(
			screen.queryByRole( 'button', {
				name: 'Turn into a series',
			} )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'heading', { name: 'Recurrence' } )
		).not.toBeInTheDocument();
	} );
} );

describe( 'end series confirmation (#1772)', () => {
	const seriesMaster = {
		...mockEventDate,
		title: 'Weekly Jam',
		occurrence_type: 'master',
		recurrence_mode: 'rule',
		rrule: 'FREQ=WEEKLY;COUNT=3',
		generated_occurrences: [
			{ id: 2, start_date: '2026-07-08', start_time: '18:00:00' },
			{ id: 3, start_date: '2026-07-15', start_time: '18:00:00' },
		],
	};
	const endedSeries = {
		...seriesMaster,
		occurrence_type: 'single',
		recurrence_mode: 'none',
		rrule: null,
		generated_occurrences: [],
	};

	const mockSeries = ( { current = () => seriesMaster, onEnd } = {} ) => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.method === 'PUT' ) {
				return onEnd( opts );
			}
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				const value = current();
				return value instanceof Error
					? Promise.reject( value )
					: Promise.resolve( value );
			}
			return Promise.resolve( [] );
		} );
	};

	const endCalls = () =>
		apiFetch.mock.calls.filter( ( [ o ] ) => o.method === 'PUT' );

	const openDialog = async () => {
		render( <ManageEventApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'End series' } )
		);
		return screen.findByRole( 'dialog', {
			name: 'End series — Weekly Jam',
		} );
	};

	const confirmButton = ( dialog ) =>
		within( dialog ).getByRole( 'button', { name: 'End series' } );

	beforeEach( () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
	} );

	it( 'names the series, the date that stays and the dates that are deleted', async () => {
		mockSeries( { onEnd: () => Promise.resolve( endedSeries ) } );

		const dialog = await openDialog();

		expect( dialog ).toHaveTextContent( 'End the series Weekly Jam?' );
		expect( dialog ).toHaveTextContent(
			`Its first date, ${ formatSiteLocalDatetime(
				'2026-07-01 18:00:00'
			) }, is kept as a single event.`
		);
		expect( dialog ).toHaveTextContent( 'All 2 other dates are deleted:' );
		const dates = within( dialog ).getAllByRole( 'listitem' );
		expect( dates.map( ( li ) => li.textContent ) ).toEqual( [
			formatSiteLocalDatetime( '2026-07-08 18:00:00' ),
			formatSiteLocalDatetime( '2026-07-15 18:00:00' ),
		] );
		expect( dialog ).toHaveTextContent(
			'Registrations and ticket types that belong to a deleted date are not moved to the first date.'
		);
		expect( dialog ).toHaveTextContent(
			'This is saved immediately and cannot be undone.'
		);
		expect( confirmButton( dialog ) ).toHaveClass( 'is-destructive' );
		expect( endCalls() ).toHaveLength( 0 );
	} );

	it( 'summarises a long series instead of listing every date', async () => {
		mockSeries( {
			current: () => ( {
				...seriesMaster,
				generated_occurrences: Array.from(
					{ length: 9 },
					( _, i ) => ( {
						id: i + 2,
						start_date: `2026-07-${ String( i + 2 ).padStart( 2, '0' ) }`,
						start_time: '18:00:00',
					} )
				),
			} ),
			onEnd: () => Promise.resolve( endedSeries ),
		} );

		const dialog = await openDialog();

		expect( dialog ).toHaveTextContent( 'All 9 other dates are deleted:' );
		const dates = within( dialog ).getAllByRole( 'listitem' );
		expect( dates ).toHaveLength( 7 );
		expect( dates[ 6 ] ).toHaveTextContent( 'and 3 more dates' );
	} );

	it( 'cancelling ends nothing', async () => {
		mockSeries( { onEnd: () => Promise.resolve( endedSeries ) } );

		const dialog = await openDialog();
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		);

		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect( endCalls() ).toHaveLength( 0 );
		expect(
			screen.getByRole( 'button', { name: 'End series' } )
		).toBeInTheDocument();
	} );

	it( 'confirming ends the series once and shows progress', async () => {
		let finish;
		mockSeries( {
			onEnd: () =>
				new Promise( ( resolve ) => {
					finish = resolve;
				} ),
		} );

		const dialog = await openDialog();
		const confirm = confirmButton( dialog );
		fireEvent.click( confirm );
		fireEvent.click( confirm );

		const busy = await within( dialog ).findByRole( 'button', {
			name: 'Ending series…',
		} );
		expect( busy ).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		).toBeDisabled();
		expect( endCalls() ).toHaveLength( 1 );
		expect( endCalls()[ 0 ][ 0 ].data ).toEqual( { rrule: '' } );

		await act( async () => finish( endedSeries ) );

		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
		expect(
			document.querySelector( '.components-notice.is-success' )
		).toHaveTextContent( 'Series Weekly Jam ended.' );
		expect(
			screen.queryByRole( 'button', { name: 'End series' } )
		).not.toBeInTheDocument();
		expect( endCalls() ).toHaveLength( 1 );
	} );

	it( 'a failure keeps the dialog open with the saved dates and allows a retry', async () => {
		const onEnd = jest
			.fn()
			.mockRejectedValueOnce( {
				message: 'Failed to update event date.',
			} )
			.mockResolvedValueOnce( endedSeries );
		mockSeries( { onEnd } );

		const dialog = await openDialog();
		fireEvent.click( confirmButton( dialog ) );

		await waitFor( () =>
			expect( dialog ).toHaveTextContent(
				'The series was not ended: Failed to update event date. The dates listed here are the ones saved now.'
			)
		);
		expect( dialog ).toHaveTextContent( 'End the series Weekly Jam?' );

		fireEvent.click( confirmButton( dialog ) );

		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
		expect( onEnd ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'a failure whose series is ended on reload is reported as ended', async () => {
		let saved = seriesMaster;
		mockSeries( {
			current: () => saved,
			onEnd: () => {
				saved = endedSeries;
				return Promise.reject( { message: 'Timed out.' } );
			},
		} );

		const dialog = await openDialog();
		fireEvent.click( confirmButton( dialog ) );

		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
		expect(
			document.querySelector( '.components-notice.is-success' )
		).toHaveTextContent( 'Series Weekly Jam ended.' );
	} );

	it( 'withholds another attempt when the outcome cannot be confirmed', async () => {
		let saved = seriesMaster;
		mockSeries( {
			current: () => saved,
			onEnd: () => {
				saved = new Error( 'Offline.' );
				return Promise.reject( { message: 'Offline.' } );
			},
		} );

		const dialog = await openDialog();
		fireEvent.click( confirmButton( dialog ) );

		await waitFor( () =>
			expect( dialog ).toHaveTextContent(
				'Could not confirm whether the series was ended. Reload the page to see its current dates before trying again.'
			)
		);
		expect( confirmButton( dialog ) ).toBeDisabled();
	} );
} );

describe( 'delete confirmation dialog (#991)', () => {
	it( 'shows the title and date, and no occurrence count, for a one-off event', async () => {
		render( <ManageEventApp /> );
		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Admin' } )
			).toBeInTheDocument()
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Delete Event' } )
		);

		expect(
			screen.getByText(
				`Delete Test Event on ${ formatTimingStart( mockEventDate ) }? This cannot be undone.`
			)
		).toBeInTheDocument();
	} );

	it( 'shows the occurrence count for a recurring master', async () => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( {
					...mockEventDate,
					occurrence_type: 'master',
					generated_occurrences: Array.from(
						{ length: 9 },
						( _, i ) => ( {
							id: i + 2,
							start_date: '2026-07-08',
							start_time: '18:00:00',
						} )
					),
				} );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );
		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Admin' } )
			).toBeInTheDocument()
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Delete Event' } )
		);

		expect(
			screen.getByText(
				'Delete the series Test Event with all its 10 dates, including cancelled ones? This cannot be undone.'
			)
		).toBeInTheDocument();
	} );

	const deferred = () => {
		let resolve;
		let reject;
		const promise = new Promise( ( res, rej ) => {
			resolve = res;
			reject = rej;
		} );
		return { promise, resolve, reject };
	};

	const mockDelete = ( onDelete, eventDate = mockEventDate ) =>
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.method === 'DELETE' ) {
				return onDelete( opts );
			}
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( eventDate );
			}
			return Promise.resolve( [] );
		} );

	const deleteCalls = () =>
		apiFetch.mock.calls.filter( ( [ o ] ) => o.method === 'DELETE' );

	const openDialog = async () => {
		render( <ManageEventApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Delete Event' } )
		);
		return screen.getByRole( 'dialog' );
	};

	it( 'names the saved event and its date in a destructive dialog', async () => {
		mockDelete( () => Promise.resolve( { deleted: true } ) );
		const dialog = await openDialog();

		expect( dialog ).toHaveAccessibleName(
			`Delete event — Test Event, ${ formatTimingStart( mockEventDate ) }`
		);
		expect(
			within( dialog ).getByRole( 'button', { name: 'Delete event' } )
		).toHaveClass( 'is-destructive' );
	} );

	it( 'names a series with its date count', async () => {
		mockDelete( () => Promise.resolve( { deleted: true } ), {
			...mockEventDate,
			title: 'Weekly Jam',
			occurrence_type: 'master',
			generated_occurrences: [
				{ id: 2, start_date: '2026-07-08', start_time: '18:00:00' },
				{ id: 3, start_date: '2026-07-15', start_time: '18:00:00' },
			],
		} );
		const dialog = await openDialog();

		expect( dialog ).toHaveAccessibleName(
			'Delete series — Weekly Jam (3 dates)'
		);
		expect(
			within( dialog ).getByRole( 'button', { name: 'Delete series' } )
		).toHaveClass( 'is-destructive' );
	} );

	it( 'names one date of a series and says the series stays', async () => {
		mockDelete( () => Promise.resolve( { deleted: true } ), {
			...mockEventDate,
			occurrence_type: 'generated',
			master_id: 5,
		} );
		const dialog = await openDialog();

		expect( dialog ).toHaveAccessibleName(
			`Delete occurrence — Test Event, ${ formatTimingStart( mockEventDate ) }`
		);
		expect( dialog ).toHaveTextContent(
			'The series, its other dates and linked pages are kept.'
		);
	} );

	it( 'blocks dismissal and a second request, then goes to the calendar', async () => {
		window.fairEventsManageEventData.calendarUrl = '#calendar';
		const request = deferred();
		mockDelete( () => request.promise );
		const dialog = await openDialog();

		const confirm = within( dialog ).getByRole( 'button', {
			name: 'Delete event',
		} );
		fireEvent.click( confirm );
		fireEvent.click( confirm );

		expect(
			within( dialog ).getByRole( 'button', { name: 'Deleting event…' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		).toBeDisabled();
		expect(
			within( dialog ).queryByRole( 'button', { name: 'Close' } )
		).not.toBeInTheDocument();
		fireEvent.keyDown( dialog, { key: 'Escape', code: 'Escape' } );
		expect( screen.getByRole( 'dialog' ) ).toBeInTheDocument();
		expect( deleteCalls() ).toHaveLength( 1 );

		await act( async () => {
			request.resolve( { deleted: true } );
		} );
		await waitFor( () =>
			expect( window.location.hash ).toBe( '#calendar' )
		);
		// Still busy while the calendar loads.
		expect(
			within( dialog ).getByRole( 'button', { name: 'Deleting event…' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
	} );

	it( 'keeps a failure in the dialog, clears it on retry and on close', async () => {
		const results = [ { message: 'Event is locked.' }, {} ];
		mockDelete( () => Promise.reject( results.shift() ) );
		let dialog = await openDialog();
		const errorText = ( text ) =>
			screen.queryByText( text, {
				selector: '.components-notice__content',
			} );

		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Delete event' } )
		);
		expect(
			await within( dialog ).findByText( 'Event is locked.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();

		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Delete event' } )
		);
		expect( errorText( 'Event is locked.' ) ).not.toBeInTheDocument();
		expect(
			await within( dialog ).findByText(
				'The event could not be deleted. Try again.',
				{ selector: '.components-notice__content' }
			)
		).toBeInTheDocument();

		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		);
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Delete Event' } )
		);
		dialog = screen.getByRole( 'dialog' );
		expect(
			errorText( 'The event could not be deleted. Try again.' )
		).not.toBeInTheDocument();
		expect( deleteCalls() ).toHaveLength( 2 );
	} );
} );

describe( 'per-tab save model (#987)', () => {
	it( 'renders no save button on the read-only Admin tab', async () => {
		render( <ManageEventApp /> );
		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Admin' } )
			).toBeInTheDocument()
		);

		expect(
			screen.queryByRole( 'button', { name: 'Save event details' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Save changes' } )
		).not.toBeInTheDocument();
	} );

	it( 'renders "Save event details" only on the Event Details tab', async () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
		render( <ManageEventApp /> );

		expect(
			await screen.findByRole( 'button', { name: 'Save event details' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Save changes' } )
		).not.toBeInTheDocument();
		// The old tab-dependent global button is gone.
		expect(
			screen.queryByRole( 'button', { name: 'Save Changes' } )
		).not.toBeInTheDocument();
	} );

	it( 'disables the save button and shows an inline message when the title is empty', async () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
		render( <ManageEventApp /> );

		const titleInput = await screen.findByLabelText( 'Title' );
		fireEvent.change( titleInput, { target: { value: '' } } );

		expect(
			screen.getByRole( 'button', { name: 'Save event details' } )
		).toBeDisabled();
		expect( screen.getByText( 'Title is required' ) ).toBeInTheDocument();
	} );

	it( 'enables the save button once a title is entered', async () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
		render( <ManageEventApp /> );

		const titleInput = await screen.findByLabelText( 'Title' );
		fireEvent.change( titleInput, { target: { value: '' } } );
		fireEvent.change( titleInput, { target: { value: 'New title' } } );

		expect(
			screen.getByRole( 'button', { name: 'Save event details' } )
		).not.toBeDisabled();
		expect(
			screen.queryByText( 'Title is required' )
		).not.toBeInTheDocument();
	} );

	it( 'marks the Event Details tab dirty and guards navigation while editing', async () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
		const addListenerSpy = jest.spyOn( window, 'addEventListener' );
		render( <ManageEventApp /> );

		const titleInput = await screen.findByLabelText( 'Title' );
		expect(
			screen.getByRole( 'tab', { name: 'Overview' } )
		).toBeInTheDocument();

		fireEvent.change( titleInput, { target: { value: 'Edited title' } } );

		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Overview •' } )
			).toBeInTheDocument()
		);
		expect( addListenerSpy ).toHaveBeenCalledWith(
			'beforeunload',
			expect.any( Function )
		);

		addListenerSpy.mockRestore();
	} );

	it( 'clears the dirty marker after a successful save', async () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.method === 'PUT' ) {
				return Promise.resolve( {
					...mockEventDate,
					title: 'Edited title',
				} );
			}
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( mockEventDate );
			}
			return Promise.resolve( [] );
		} );

		render( <ManageEventApp /> );

		const titleInput = await screen.findByLabelText( 'Title' );
		fireEvent.change( titleInput, { target: { value: 'Edited title' } } );

		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Overview •' } )
			).toBeInTheDocument()
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save event details' } )
		);

		await waitFor( () =>
			expect(
				screen.getByRole( 'tab', { name: 'Overview' } )
			).toBeInTheDocument()
		);
	} );
} );

describe( 'inline venue creation (#1622)', () => {
	beforeEach( () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
	} );

	const getVenueCreator = () =>
		within( document.querySelector( '.fair-events-inline-venue-creator' ) );

	const mockVenueCreation = ( venueCreationResult ) => {
		apiFetch.mockImplementation( ( opts ) => {
			const { path, method, data } = opts;
			if ( path === '/fair-events/v1/venues' && method === 'POST' ) {
				if ( venueCreationResult instanceof Error ) {
					return Promise.reject( venueCreationResult );
				}
				return Promise.resolve( { ...venueCreationResult, ...data } );
			}
			if ( path && path.includes( '/event-dates/' ) ) {
				if ( method === 'PUT' ) {
					return Promise.resolve( { ...mockEventDate, ...data } );
				}
				return Promise.resolve( mockEventDate );
			}
			return Promise.resolve( [] );
		} );
	};

	const openVenueCreator = async () => {
		mockVenueCreation( { id: 42, name: 'New Venue' } );
		render( <ManageEventApp /> );
		const venueSelect = await screen.findByLabelText( 'Venue' );
		fireEvent.change( venueSelect, {
			target: { value: ADD_NEW_VENUE_VALUE },
		} );
		return venueSelect;
	};

	// The venue creator's own "Address" field and the event's free-text
	// fallback "Address" field share a label while both are on screen.
	const getEventAddressField = () =>
		screen
			.getAllByLabelText( 'Address' )
			.find(
				( el ) => ! el.closest( '.fair-events-inline-venue-creator' )
			);

	it( 'shows a trailing "Add new venue" option and opens the inline form', async () => {
		mockVenueCreation( { id: 42, name: 'New Venue' } );
		render( <ManageEventApp /> );

		const venueSelect = await screen.findByLabelText( 'Venue' );
		expect(
			screen.getByRole( 'option', { name: 'Add new venue' } )
		).toBeInTheDocument();

		fireEvent.change( venueSelect, {
			target: { value: ADD_NEW_VENUE_VALUE },
		} );

		expect( screen.getByLabelText( 'Venue name' ) ).toBeInTheDocument();
	} );

	it( 'preserves unsaved event values when opening and cancelling venue creation', async () => {
		const venueSelect = await openVenueCreator();

		const titleInput = screen.getByLabelText( 'Title' );
		fireEvent.change( titleInput, { target: { value: 'Edited title' } } );

		fireEvent.click(
			getVenueCreator().getByRole( 'button', { name: 'Cancel' } )
		);

		expect(
			screen.queryByLabelText( 'Venue name' )
		).not.toBeInTheDocument();
		expect( venueSelect ).toHaveValue( '' );
		expect( titleInput ).toHaveValue( 'Edited title' );
	} );

	it( 'sends the exact venue-create request', async () => {
		await openVenueCreator();

		fireEvent.change( screen.getByLabelText( 'Venue name' ), {
			target: { value: 'New Venue Name' },
		} );
		fireEvent.change( getVenueCreator().getByLabelText( 'Address' ), {
			target: { value: '123 Main St' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create venue' } )
		);

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith( {
				path: '/fair-events/v1/venues',
				method: 'POST',
				data: { name: 'New Venue Name', address: '123 Main St' },
			} )
		);
	} );

	it( 'inserts and auto-selects the newly created venue, then closes the form and preserves the address field', async () => {
		const venueSelect = await openVenueCreator();

		fireEvent.change( getEventAddressField(), {
			target: { value: 'Fallback address' },
		} );

		fireEvent.change( screen.getByLabelText( 'Venue name' ), {
			target: { value: 'New Venue' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create venue' } )
		);

		await waitFor( () =>
			expect(
				screen.queryByLabelText( 'Venue name' )
			).not.toBeInTheDocument()
		);

		expect( venueSelect ).toHaveValue( '42' );
		expect(
			screen.getByRole( 'option', { name: 'New Venue' } )
		).toBeInTheDocument();
		expect( screen.getByLabelText( 'Address' ) ).toHaveValue(
			'Fallback address'
		);
	} );

	it( 'keeps the entered values and shows an actionable error on failure', async () => {
		mockVenueCreation( new Error( 'Server exploded.' ) );
		render( <ManageEventApp /> );
		const venueSelect = await screen.findByLabelText( 'Venue' );
		fireEvent.change( venueSelect, {
			target: { value: ADD_NEW_VENUE_VALUE },
		} );

		fireEvent.change( screen.getByLabelText( 'Venue name' ), {
			target: { value: 'Doomed Venue' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create venue' } )
		);

		expect(
			await screen.findByText( 'Server exploded.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect( screen.getByLabelText( 'Venue name' ) ).toHaveValue(
			'Doomed Venue'
		);
	} );

	it( 'saves the event with the newly created venue selected', async () => {
		await openVenueCreator();

		fireEvent.change( screen.getByLabelText( 'Venue name' ), {
			target: { value: 'New Venue' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create venue' } )
		);

		await waitFor( () =>
			expect(
				screen.queryByLabelText( 'Venue name' )
			).not.toBeInTheDocument()
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save event details' } )
		);

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith(
				expect.objectContaining( {
					path: '/fair-events/v1/event-dates/1',
					method: 'PUT',
					data: expect.objectContaining( { venue_id: 42 } ),
				} )
			)
		);
	} );
} );

describe( 'Statistics tab (#1726)', () => {
	const mockEventDateWith = ( overrides ) => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( { ...mockEventDate, ...overrides } );
			}
			return Promise.resolve( [] );
		} );
	};

	it( 'is hidden when Fair Audience statistics are unavailable', async () => {
		window.history.replaceState( {}, '', '?tab=statistics' );
		render( <ManageEventApp /> );

		expect(
			await screen.findByRole( 'tab', { name: 'Overview' } )
		).toHaveAttribute( 'aria-selected', 'true' );
		expect(
			screen.queryByRole( 'tab', { name: 'Statistics' } )
		).not.toBeInTheDocument();
	} );

	it( 'renders the statistics inline, before Finance and Admin', async () => {
		window.fairEventsManageEventData.statisticsAvailable = true;
		window.fairEventsManageEventData.paymentEntriesUrl =
			'http://example.com/entries';
		window.fairEventsManageEventData.financeActive = '1';
		window.history.replaceState( {}, '', '?tab=statistics' );
		render( <ManageEventApp /> );

		expect(
			await screen.findByText( 'Statistics for 1: Test Event' )
		).toBeInTheDocument();
		const tabNames = screen
			.getAllByRole( 'tab' )
			.map( ( tab ) => tab.textContent );
		expect(
			tabNames.filter( ( name ) => name === 'Statistics' )
		).toHaveLength( 1 );
		expect( tabNames.slice( -3 ) ).toEqual( [
			'Statistics',
			'Finance',
			'Admin',
		] );
	} );

	it( 'is disabled for link-only events', async () => {
		window.fairEventsManageEventData.statisticsAvailable = true;
		mockEventDateWith( { link_type: 'external' } );
		window.history.replaceState( {}, '', '?tab=statistics' );
		render( <ManageEventApp /> );

		expect(
			await screen.findByRole( 'tab', { name: 'Overview' } )
		).toHaveAttribute( 'aria-selected', 'true' );
		expect(
			screen.getByRole( 'tab', { name: 'Statistics' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			screen.queryByText( /Statistics for/ )
		).not.toBeInTheDocument();
	} );
} );

describe( 'draft and publish (#1692)', () => {
	const publicationPath = '/fair-events/v1/event-dates/1/publication-status';

	const mockEvent = ( eventDate, onPublication ) =>
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path === publicationPath ) {
				return onPublication( opts );
			}
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve( eventDate );
			}
			return Promise.resolve( [] );
		} );

	// A Notice repeats its text in a screen-reader live region.
	const notice = { selector: '.components-notice__content' };

	const publicationCalls = () =>
		apiFetch.mock.calls.filter(
			( [ opts ] ) => opts.path === publicationPath
		);

	it( 'drafts a calendar-only event after confirming and shows the saved state', async () => {
		mockEvent( { ...mockEventDate, publication_status: 'publish' }, () =>
			Promise.resolve( { ...mockEventDate, publication_status: 'draft' } )
		);

		render( <ManageEventApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Move to draft' } )
		);

		const dialog = screen.getByRole( 'dialog' );
		expect( dialog ).toHaveAccessibleName(
			`Move to draft — Test Event, ${ formatTimingStart( mockEventDate ) }`
		);
		expect(
			within( dialog ).getByRole( 'button', { name: 'Move to draft' } )
		).not.toHaveClass( 'is-destructive' );
		expect(
			within( dialog ).getByText(
				'Move Test Event to draft? It will be hidden from public event lists, calendars and feeds.'
			)
		).toBeInTheDocument();
		expect(
			within( dialog ).queryByRole( 'list' )
		).not.toBeInTheDocument();
		// Nothing is sent until the organizer confirms.
		expect( publicationCalls() ).toHaveLength( 0 );

		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Move to draft' } )
		);

		expect(
			await screen.findByText( 'Event moved to draft.', notice )
		).toBeInTheDocument();
		expect( publicationCalls()[ 0 ][ 0 ] ).toMatchObject( {
			method: 'POST',
			data: { publication_status: 'draft' },
		} );
		expect(
			screen.getByText(
				'Draft — hidden from public lists, calendars and feeds'
			)
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Publish event' } )
		).toBeInTheDocument();
	} );

	it( 'names every linked page that follows the event, leaving trashed ones out', async () => {
		mockEvent(
			{
				...mockEventDate,
				publication_status: 'draft',
				link_type: 'post',
				linked_posts: [
					{ id: 10, title: 'Summer party', status: 'draft' },
					{ id: 11, title: 'Fiesta de verano', status: 'draft' },
					{ id: 12, title: 'Old page', status: 'trash' },
				],
			},
			() =>
				Promise.resolve( {
					...mockEventDate,
					publication_status: 'publish',
				} )
		);

		render( <ManageEventApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Publish event' } )
		);

		const dialog = screen.getByRole( 'dialog' );
		expect(
			within( dialog ).getByText(
				'These linked pages will be published too, even if they are drafts now:'
			)
		).toBeInTheDocument();
		expect(
			within( dialog )
				.getAllByRole( 'listitem' )
				.map( ( item ) => item.textContent )
		).toEqual( [ 'Summer party', 'Fiesta de verano' ] );

		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Publish event' } )
		);
		expect(
			await screen.findByText( 'Event published.', notice )
		).toBeInTheDocument();
	} );

	it( 'says a series is drafted as a whole, from the series and from one of its dates', async () => {
		mockEvent(
			{
				...mockEventDate,
				publication_status: 'publish',
				occurrence_type: 'master',
				generated_occurrences: [
					{ id: 2, start_date: '2026-07-08', start_time: '18:00:00' },
					{ id: 3, start_date: '2026-07-15', start_time: '18:00:00' },
				],
			},
			() => Promise.resolve( mockEventDate )
		);

		const { unmount } = render( <ManageEventApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Move to draft' } )
		);
		expect(
			screen.getByText(
				'Move the whole series Test Event (3 dates) to draft? All its dates will be hidden from public event lists, calendars and feeds.'
			)
		).toBeInTheDocument();
		expect( screen.getByRole( 'dialog' ) ).toHaveAccessibleName(
			'Move series to draft — Test Event'
		);
		unmount();

		mockEvent(
			{
				...mockEventDate,
				publication_status: 'publish',
				occurrence_type: 'generated',
				master: { id: 9, title: 'Weekly class' },
			},
			() => Promise.resolve( mockEventDate )
		);

		render( <ManageEventApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Move to draft' } )
		);
		expect(
			screen.getByText(
				'This date is part of the series Weekly class. Move the whole series to draft? All its dates will be hidden from public event lists, calendars and feeds.'
			)
		).toBeInTheDocument();
		expect( screen.getByRole( 'dialog' ) ).toHaveAccessibleName(
			'Move series to draft — Weekly class'
		);
	} );

	it( 'says an external page is not changed', async () => {
		mockEvent(
			{
				...mockEventDate,
				publication_status: 'publish',
				link_type: 'external',
				external_url: 'https://example.com/partner',
			},
			() => Promise.resolve( mockEventDate )
		);

		render( <ManageEventApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Move to draft' } )
		);

		expect(
			screen.getByText(
				'The external page this event links to is not changed.'
			)
		).toBeInTheDocument();
	} );

	it( 'does nothing when the organizer cancels', async () => {
		mockEvent( { ...mockEventDate, publication_status: 'publish' }, () =>
			Promise.resolve( mockEventDate )
		);

		render( <ManageEventApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Move to draft' } )
		);
		fireEvent.click(
			within( screen.getByRole( 'dialog' ) ).getByRole( 'button', {
				name: 'Cancel',
			} )
		);

		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
		expect( publicationCalls() ).toHaveLength( 0 );
		expect( screen.getByText( 'Published' ) ).toBeInTheDocument();
	} );

	it( 'shows the API error in the dialog and keeps the saved state when the change is refused', async () => {
		const results = [
			Promise.reject( {
				message:
					'“Shared page” is also linked to another event (Other event). Nothing was changed.',
			} ),
			Promise.reject( {} ),
			Promise.resolve( {
				...mockEventDate,
				publication_status: 'draft',
			} ),
		];
		results.slice( 0, 2 ).forEach( ( result ) => result.catch( () => {} ) );
		mockEvent( { ...mockEventDate, publication_status: 'publish' }, () =>
			results.shift()
		);

		render( <ManageEventApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Move to draft' } )
		);
		const dialog = screen.getByRole( 'dialog' );
		const confirm = () =>
			fireEvent.click(
				within( dialog ).getByRole( 'button', {
					name: 'Move to draft',
				} )
			);
		confirm();

		expect(
			await within( dialog ).findByText(
				'“Shared page” is also linked to another event (Other event). Nothing was changed.',
				notice
			)
		).toBeInTheDocument();
		expect( screen.getByText( 'Published' ) ).toBeInTheDocument();
		expect(
			within( dialog ).getByRole( 'button', { name: 'Move to draft' } )
		).not.toBeDisabled();

		// Without a server message, a translated fallback; a retry clears it.
		confirm();
		expect(
			await within( dialog ).findByText(
				'Failed to move the event to draft.',
				notice
			)
		).toBeInTheDocument();
		confirm();
		expect(
			screen.queryByText( 'Failed to move the event to draft.', notice )
		).not.toBeInTheDocument();
		expect(
			await screen.findByText( 'Event moved to draft.', notice )
		).toBeInTheDocument();
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
		expect( publicationCalls() ).toHaveLength( 3 );
	} );

	it( 'blocks dismissal and a second request while the change runs', async () => {
		let finish;
		mockEvent(
			{ ...mockEventDate, publication_status: 'publish' },
			() =>
				new Promise( ( resolve ) => {
					finish = resolve;
				} )
		);

		render( <ManageEventApp /> );
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Move to draft' } )
		);
		const dialog = screen.getByRole( 'dialog' );
		const confirm = within( dialog ).getByRole( 'button', {
			name: 'Move to draft',
		} );
		fireEvent.click( confirm );
		fireEvent.click( confirm );

		expect(
			within( dialog ).getByRole( 'button', { name: 'Moving to draft…' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		).toBeDisabled();
		expect(
			within( dialog ).queryByRole( 'button', { name: 'Close' } )
		).not.toBeInTheDocument();
		fireEvent.keyDown( dialog, { key: 'Escape', code: 'Escape' } );
		expect( screen.getByRole( 'dialog' ) ).toBeInTheDocument();
		expect( publicationCalls() ).toHaveLength( 1 );

		await act( async () => {
			finish( { ...mockEventDate, publication_status: 'draft' } );
		} );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
		expect(
			screen.getByText( 'Event moved to draft.', notice )
		).toBeInTheDocument();
	} );

	it( 'keeps unsaved event details and says they are not saved', async () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
		mockEvent( { ...mockEventDate, publication_status: 'publish' }, () =>
			Promise.resolve( { ...mockEventDate, publication_status: 'draft' } )
		);

		render( <ManageEventApp /> );
		const titleInput = await screen.findByLabelText( 'Title' );
		fireEvent.change( titleInput, { target: { value: 'Edited title' } } );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Move to draft' } )
		);
		const dialog = screen.getByRole( 'dialog' );
		expect(
			within( dialog ).getByText(
				'Your unsaved changes to the event details stay on this screen, but this action does not save them.'
			)
		).toBeInTheDocument();

		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Move to draft' } )
		);

		expect(
			await screen.findByText( 'Event moved to draft.', notice )
		).toBeInTheDocument();
		expect( screen.getByLabelText( 'Title' ) ).toHaveValue(
			'Edited title'
		);
		expect(
			screen.getByRole( 'tab', { name: 'Overview •' } )
		).toBeInTheDocument();
		expect(
			apiFetch.mock.calls.some( ( [ opts ] ) => opts.method === 'PUT' )
		).toBe( false );
	} );
} );

describe( 'extension tabs: schedule state, unsaved changes and drafts (#1767)', () => {
	const NAMESPACE = 'test/extension-tab-1767';

	// A tab the way a companion plugin registers one: shown only once the
	// schedule is enabled, reporting its own unsaved edits and parking its
	// draft with the host.
	const registerExtensionTab = () =>
		addFilter(
			'fairEvents.manageEvent.tabs',
			NAMESPACE,
			(
				descriptors,
				{ scheduleEnabled, setTabDirty, getTabDraft, setTabDraft }
			) => [
				...descriptors,
				{
					name: 'schedule',
					title: 'Schedule',
					order: 22,
					isVisible: !! scheduleEnabled,
					render: () => (
						<div>
							<p>
								Draft: { getTabDraft( 'schedule' ) || 'none' }
							</p>
							<button
								onClick={ () => {
									setTabDraft( 'schedule', 'typed text' );
									setTabDirty( 'schedule', true );
								} }
							>
								Edit schedule
							</button>
							<button
								onClick={ () => {
									setTabDraft( 'schedule', undefined );
									setTabDirty( 'schedule', false );
								} }
							>
								Save schedule
							</button>
						</div>
					),
				},
			]
		);

	afterEach( () => {
		removeFilter( 'fairEvents.manageEvent.tabs', NAMESPACE );
	} );

	it( 'hides the tab until the schedule is enabled', async () => {
		registerExtensionTab();
		render( <ManageEventApp /> );
		await screen.findByRole( 'tab', { name: 'Admin' } );

		expect(
			screen.queryByRole( 'tab', { name: 'Schedule' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows the tab for an event loaded with the schedule enabled', async () => {
		apiFetch.mockImplementation( ( opts ) =>
			Promise.resolve(
				opts.path && opts.path.includes( '/event-dates/' )
					? { ...mockEventDate, schedule_enabled: true }
					: []
			)
		);
		registerExtensionTab();
		render( <ManageEventApp /> );

		expect(
			await screen.findByRole( 'tab', { name: 'Schedule' } )
		).toBeInTheDocument();
	} );

	it( 'lets the tab report that it turned the schedule on', async () => {
		window.history.replaceState( {}, '', '?tab=schedule' );
		const seen = [];
		addFilter(
			'fairEvents.manageEvent.tabs',
			NAMESPACE,
			( descriptors, { scheduleEnabled, setScheduleEnabled } ) => [
				...descriptors,
				{
					name: 'schedule',
					title: 'Schedule',
					order: 22,
					isVisible: true,
					render: () => {
						seen.push( scheduleEnabled );
						return (
							<button
								onClick={ () => setScheduleEnabled( true ) }
							>
								Turn on
							</button>
						);
					},
				},
			]
		);
		render( <ManageEventApp /> );

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Turn on' } )
		);

		await waitFor( () => expect( seen.pop() ).toBe( true ) );
	} );

	it( 'marks the tab, warns before leaving and keeps the draft across a tab switch', async () => {
		apiFetch.mockImplementation( ( opts ) =>
			Promise.resolve(
				opts.path && opts.path.includes( '/event-dates/' )
					? { ...mockEventDate, schedule_enabled: true }
					: []
			)
		);
		window.history.replaceState( {}, '', '?tab=schedule' );
		registerExtensionTab();
		render( <ManageEventApp /> );

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Edit schedule' } )
		);

		expect(
			await screen.findByRole( 'tab', { name: 'Schedule •' } )
		).toBeInTheDocument();
		const leaving = new Event( 'beforeunload', { cancelable: true } );
		window.dispatchEvent( leaving );
		expect( leaving.defaultPrevented ).toBe( true );

		// The tab's content is unmounted while another tab is open.
		fireEvent.click( screen.getByRole( 'tab', { name: 'Admin' } ) );
		expect( screen.queryByText( /^Draft:/ ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Schedule •' } ) );
		expect(
			await screen.findByText( 'Draft: typed text' )
		).toBeInTheDocument();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		);
		expect(
			await screen.findByRole( 'tab', { name: 'Schedule' } )
		).toBeInTheDocument();
		const stillLeaving = new Event( 'beforeunload', { cancelable: true } );
		window.dispatchEvent( stillLeaving );
		expect( stillLeaving.defaultPrevented ).toBe( false );
	} );
} );

describe( 'optional times on Event Details (#1851)', () => {
	beforeEach( () => {
		window.history.replaceState( {}, '', '?tab=event-details' );
	} );

	const occurrence = {
		...mockEventDate,
		id: 7,
		occurrence_type: 'generated',
		master: { id: 1, title: 'Weekly class' },
		recurrence_anchor: '2026-07-01',
		start_time: '18:00:00',
		end_time: null,
		timing_overrides: { dates: false, times: true },
	};

	const mockEventDateResponses = ( loaded, afterPut = loaded ) => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.path && opts.path.includes( '/event-dates/' ) ) {
				return Promise.resolve(
					opts.method === 'PUT' ? afterPut : loaded
				);
			}
			return Promise.resolve( [] );
		} );
	};

	const putCalls = () =>
		apiFetch.mock.calls
			.filter( ( [ options ] ) => options.method === 'PUT' )
			.map( ( [ options ] ) => options.data );

	it( 'reopens a date-only event with empty times and saves them as unset', async () => {
		mockEventDateResponses( {
			...mockEventDate,
			start_time: null,
			end_time: null,
		} );
		render( <ManageEventApp /> );

		expect(
			await screen.findByLabelText( 'Start time (optional)' )
		).toHaveValue( '' );
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			''
		);
		expect( screen.getByLabelText( 'All day' ) ).not.toBeChecked();

		fireEvent.change( screen.getByLabelText( 'Start time (optional)' ), {
			target: { value: '19:00' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save event details' } )
		);
		await waitFor( () => expect( putCalls() ).toHaveLength( 1 ) );
		expect( putCalls()[ 0 ] ).toMatchObject( {
			start_time: '19:00:00',
			end_time: null,
			all_day: false,
		} );
	} );

	it( 'explains that calendar export needs both times', async () => {
		mockEventDateResponses( { ...mockEventDate, end_time: null } );
		render( <ManageEventApp /> );

		// Scoped to the notice: its live-region copy outlives the test.
		await screen.findByLabelText( 'Start time (optional)' );
		expect(
			document.querySelector( '.fair-events-timing-status' )
		).toHaveTextContent( /both start and end times are required/ );
	} );

	it( 'does not explain export for a fully timed event', async () => {
		render( <ManageEventApp /> );
		await screen.findByLabelText( 'Start time (optional)' );
		expect(
			document.querySelector( '.fair-events-timing-status' )
		).toBeNull();
	} );

	it( 'shows that an occurrence has its own times and gives them back to the series', async () => {
		const inherited = {
			...occurrence,
			end_time: '20:00:00',
			timing_overrides: { dates: false, times: false },
		};
		mockEventDateResponses( occurrence, inherited );
		window.fairEventsManageEventData.eventDateId = '7';
		render( <ManageEventApp /> );

		expect(
			await screen.findByText( /This date has its own times/ )
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Use the series times' } )
		);

		await waitFor( () =>
			expect( putCalls() ).toEqual( [ { inherit_timing: [ 'times' ] } ] )
		);
		expect(
			await screen.findByText( /The times follow the series/ )
		).toBeInTheDocument();
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			'20:00'
		);
	} );

	it( 'asks to save edits before restoring the series times', async () => {
		mockEventDateResponses( occurrence );
		window.fairEventsManageEventData.eventDateId = '7';
		render( <ManageEventApp /> );

		fireEvent.change( await screen.findByLabelText( 'Title' ), {
			target: { value: 'Edited' },
		} );
		expect(
			screen.getByRole( 'button', { name: 'Use the series times' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			screen.getByText(
				'Save your changes before restoring the series timing.'
			)
		).toBeInTheDocument();
	} );
} );
