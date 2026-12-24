/**
 * @jest-environment jsdom
 *
 * Tests for QuickEventModal (#976).
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	waitFor,
	fireEvent,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { addFilter, removeFilter } from '@wordpress/hooks';
import QuickEventModal from '../QuickEventModal.js';
import { ADD_NEW_VENUE_VALUE } from '../../../components/InlineVenueCreator.js';

// The a11y speak region repeats a Notice's text, so match the Notice itself.
const NOTICE = { selector: '.components-notice__content' };

jest.mock( '@wordpress/api-fetch' );

// ToggleGroupControl measures itself via ResizeObserver, which jsdom doesn't implement.
global.ResizeObserver =
	global.ResizeObserver ||
	class ResizeObserver {
		observe() {}
		unobserve() {}
		disconnect() {}
	};

const availableCategories = [
	{ id: 1, name: 'Music' },
	{ id: 2, name: 'Sports' },
];

const createdEventDate = { id: 99, title: 'Test Event' };

const venues = [ { id: 5, name: 'The Venue' } ];

let lookupResponse = null;
let venueCreationResult = { id: 42, name: 'New Venue' };

beforeEach( () => {
	lookupResponse = null;
	venueCreationResult = { id: 42, name: 'New Venue' };
	apiFetch.mockImplementation( ( { path, method, data } ) => {
		if ( path === '/fair-events/v1/venues' && method === 'POST' ) {
			if ( venueCreationResult instanceof Error ) {
				return Promise.reject( venueCreationResult );
			}
			return Promise.resolve( { ...venueCreationResult, ...data } );
		}
		if ( path === '/fair-events/v1/venues' ) {
			return Promise.resolve( venues );
		}
		if ( path.startsWith( '/fair-events/v1/sources/categories' ) ) {
			return Promise.resolve( availableCategories );
		}
		if ( path.startsWith( '/wp/v2/search' ) ) {
			return Promise.resolve( [ { id: 7, title: 'About Us' } ] );
		}
		if ( path === '/fair-events/v1/lookup-url' && method === 'POST' ) {
			if ( lookupResponse instanceof Error ) {
				return Promise.reject( lookupResponse );
			}
			return Promise.resolve( lookupResponse );
		}
		if ( path === '/fair-events/v1/event-dates' && method === 'POST' ) {
			return Promise.resolve( createdEventDate );
		}
		if ( path.endsWith( '/link-post' ) && method === 'POST' ) {
			return Promise.resolve( createdEventDate );
		}
		return Promise.resolve( {} );
	} );
} );

afterEach( () => {
	jest.clearAllMocks();
} );

const renderModal = async ( props = {} ) => {
	const onClose = jest.fn();
	const onSuccess = jest.fn();
	render(
		<QuickEventModal
			date={ new Date( '2026-06-10T00:00:00' ) }
			onClose={ onClose }
			onSuccess={ onSuccess }
			{ ...props }
		/>
	);
	// Let the venues/categories useEffect fetches resolve before interacting.
	await waitFor( () =>
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-events/v1/sources/categories?all_languages=true',
		} )
	);
	return { onClose, onSuccess };
};

const fillTitle = ( title = 'Test Event' ) => {
	fireEvent.change( screen.getByLabelText( 'Title' ), {
		target: { value: title },
	} );
};

const openMoreOptions = () => {
	fireEvent.click( screen.getByRole( 'button', { name: 'More options' } ) );
};

const addCategory = ( name ) => {
	const categoryField = screen.getByLabelText( 'Categories' );
	fireEvent.change( categoryField, { target: { value: name } } );
	fireEvent.keyDown( categoryField, { key: 'Enter', code: 'Enter' } );
};

const tokenNames = () =>
	Array.from(
		// The visible name; each token also carries a hidden "(n of m)" label.
		document.querySelectorAll(
			'.components-form-token-field__token-text [aria-hidden="true"]'
		)
	).map( ( node ) => node.textContent.trim() );

const removeCategory = ( name ) => {
	const token = Array.from(
		document.querySelectorAll( '.components-form-token-field__token' )
	).find( ( node ) => node.textContent.includes( name ) );
	fireEvent.click(
		within( token ).getByRole( 'button', { name: 'Remove item' } )
	);
};

const createCallData = () =>
	apiFetch.mock.calls.find(
		( [ opts ] ) =>
			opts.path === '/fair-events/v1/event-dates' &&
			opts.method === 'POST'
	)[ 0 ].data;

describe( 'QuickEventModal', () => {
	it( 'shows Categories by default and keeps advanced fields collapsed (#2203)', async () => {
		await renderModal();
		expect( screen.getByLabelText( 'Categories' ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Link to' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByText( 'Repeat this event' )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'More options' } )
		).toHaveAttribute( 'aria-expanded', 'false' );
	} );

	it( 'places Categories directly below Title (#2203)', async () => {
		await renderModal();
		const title = screen.getByLabelText( 'Title' );
		const categoryField = screen.getByLabelText( 'Categories' );
		const startDate = screen.getByLabelText( 'Start date' );
		// Document order of the form's inputs.
		const inputs = Array.from( document.querySelectorAll( 'input' ) );
		expect( inputs.indexOf( categoryField ) ).toBeGreaterThan(
			inputs.indexOf( title )
		);
		expect( inputs.indexOf( startDate ) ).toBeGreaterThan(
			inputs.indexOf( categoryField )
		);
	} );

	it( 'selects and removes categories without opening "More options" (#2203)', async () => {
		const { onSuccess } = await renderModal();
		fillTitle();

		addCategory( 'Music' );
		addCategory( 'Sports' );
		expect( tokenNames() ).toEqual( [ 'Music', 'Sports' ] );

		removeCategory( 'Music' );
		expect( tokenNames() ).toEqual( [ 'Sports' ] );
		expect(
			screen.getByRole( 'button', { name: 'More options' } )
		).toHaveAttribute( 'aria-expanded', 'false' );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createCallData().categories ).toEqual( [ 2 ] );
	} );

	it( 'saves the chosen one of two same-named categories by language (#2292)', async () => {
		const original = apiFetch.getMockImplementation();
		apiFetch.mockImplementation( ( options ) =>
			options.path.startsWith( '/fair-events/v1/sources/categories' )
				? Promise.resolve( [
						{ id: 11, name: 'Arancha', language: 'English' },
						{ id: 12, name: 'Arancha', language: 'Español' },
					] )
				: original( options )
		);
		const { onSuccess } = await renderModal();
		fillTitle();

		await waitFor( () => {
			fireEvent.focus( screen.getByLabelText( 'Categories' ) );
			fireEvent.change( screen.getByLabelText( 'Categories' ), {
				target: { value: 'ara' },
			} );
			expect(
				screen.getByRole( 'option', { name: 'Arancha — Español' } )
			).toBeInTheDocument();
		} );
		expect(
			screen.getByRole( 'option', { name: 'Arancha — English' } )
		).toBeInTheDocument();

		addCategory( 'Arancha — Español' );
		addCategory( 'Arancha — English' );
		removeCategory( 'Arancha — English' );
		expect( tokenNames() ).toEqual( [ 'Arancha — Español' ] );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createCallData().categories ).toEqual( [ 12 ] );
	} );

	it( 'creates an event without categories (#2203)', async () => {
		const { onSuccess } = await renderModal();
		fillTitle();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createCallData().categories ).toEqual( [] );
	} );

	it( 'keeps Categories visible and selected across tabs and a lookup (#2203)', async () => {
		lookupResponse = {
			title: 'Fetched Event',
			start_date: '2026-07-01',
			start_time: '18:00:00',
			end_date: '2026-07-01',
			end_time: '20:00:00',
			all_day: false,
			location: null,
			source: 'schema',
			found: [ 'title', 'start', 'end' ],
		};
		const { onSuccess } = await renderModal();
		addCategory( 'Music' );

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		// The URL-entry screen stays focused on the lookup.
		expect(
			screen.queryByLabelText( 'Categories' )
		).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'radio', { name: 'Manual' } ) );
		expect( tokenNames() ).toEqual( [ 'Music' ] );

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: 'https://example.com/event' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Title' ) ).toHaveValue(
				'Fetched Event'
			)
		);

		expect( screen.getByLabelText( 'Categories' ) ).toBeInTheDocument();
		expect( tokenNames() ).toEqual( [ 'Music' ] );
		addCategory( 'Sports' );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createCallData().categories ).toEqual( [ 1, 2 ] );
	} );

	it( 'sends link_type external with the URL', async () => {
		const { onSuccess } = await renderModal();
		fillTitle();
		openMoreOptions();

		fireEvent.click( screen.getByLabelText( 'An external website' ) );
		fireEvent.change( screen.getByLabelText( 'External URL' ), {
			target: { value: 'https://example.com' },
		} );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);

		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );

		const createCall = apiFetch.mock.calls.find(
			( [ opts ] ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST'
		);
		expect( createCall[ 0 ].data.link_type ).toBe( 'external' );
		expect( createCall[ 0 ].data.external_url ).toBe(
			'https://example.com'
		);
	} );

	it( 'chains a link-post call when linking an existing post', async () => {
		const { onSuccess } = await renderModal();
		fillTitle();
		openMoreOptions();

		fireEvent.click( screen.getByLabelText( 'A page on this site' ) );
		fireEvent.change( screen.getByLabelText( 'Search posts by title' ), {
			target: { value: 'about' },
		} );

		const postSelect = await screen.findByLabelText( 'Select a post' );
		fireEvent.change( postSelect, { target: { value: '7' } } );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);

		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );

		const linkCall = apiFetch.mock.calls.find( ( [ opts ] ) =>
			opts.path?.endsWith( '/link-post' )
		);
		expect( linkCall[ 0 ].data.post_id ).toBe( 7 );
	} );

	it( 'sends a non-empty rrule when recurrence is enabled', async () => {
		const { onSuccess } = await renderModal();
		fillTitle();
		openMoreOptions();

		fireEvent.click( screen.getByLabelText( 'Repeat this event' ) );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);

		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );

		const createCall = apiFetch.mock.calls.find(
			( [ opts ] ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST'
		);
		expect( createCall[ 0 ].data.rrule ).toBeTruthy();
	} );

	it( 'switches to the From URL tab and shows the lookup field', async () => {
		await renderModal();

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );

		expect( screen.getByLabelText( 'Event page URL' ) ).toBeInTheDocument();
		expect( screen.queryByLabelText( 'Title' ) ).not.toBeInTheDocument();
	} );

	it( 'prefills the manual form and switches tabs on a successful lookup', async () => {
		lookupResponse = {
			title: 'Fetched Event',
			start_date: '2026-07-01',
			start_time: '18:00:00',
			end_date: '2026-07-01',
			end_time: '20:00:00',
			all_day: false,
			location: 'The Venue',
			source: 'schema',
			found: [ 'title', 'start', 'end', 'location' ],
		};

		await renderModal();

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: 'https://example.com/event' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );

		await waitFor( () =>
			expect( screen.getByLabelText( 'Title' ) ).toHaveValue(
				'Fetched Event'
			)
		);

		expect( screen.getByLabelText( 'Start date' ) ).toHaveValue(
			'2026-07-01'
		);
		expect( screen.getByLabelText( 'Venue' ) ).toHaveValue( '5' );
		expect(
			screen.queryByText( /didn't specify/ )
		).not.toBeInTheDocument();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith(
				expect.objectContaining( {
					path: '/fair-events/v1/event-dates',
					method: 'POST',
				} )
			)
		);

		const createCall = apiFetch.mock.calls.find(
			( [ opts ] ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST'
		);
		expect( createCall[ 0 ].data.link_type ).toBe( 'external' );
		expect( createCall[ 0 ].data.external_url ).toBe(
			'https://example.com/event'
		);
	} );

	it( 'shows a missing-fields notice for partial lookup results', async () => {
		lookupResponse = {
			title: 'Fetched Event',
			start_date: null,
			start_time: null,
			end_date: null,
			end_time: null,
			all_day: false,
			location: null,
			source: 'title',
			found: [ 'title' ],
		};

		await renderModal();

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: 'https://example.com/event' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );

		await waitFor( () =>
			expect( screen.getByLabelText( 'Title' ) ).toHaveValue(
				'Fetched Event'
			)
		);

		expect(
			screen.getAllByText( /didn't specify/ ).length
		).toBeGreaterThan( 0 );
		// The popup's default times must not look extracted (#2124).
		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			''
		);
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			''
		);
	} );

	it( 'prefills an editable Meetup lookup and keeps its link (#2124)', async () => {
		const meetupUrl = 'https://www.meetup.com/idiolect/events/317159839/';
		lookupResponse = {
			title: 'Speak Spanish, Play Catan',
			start_date: '2026-11-06',
			start_time: '19:00:00',
			end_date: null,
			end_time: null,
			all_day: false,
			location: 'New ziryab',
			source: 'meetup',
			found: [ 'title', 'start', 'location' ],
		};

		const { onSuccess } = await renderModal();

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: meetupUrl },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );

		await waitFor( () =>
			expect( screen.getByLabelText( 'Title' ) ).toHaveValue(
				'Speak Spanish, Play Catan'
			)
		);
		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			'19:00'
		);
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			''
		);
		expect( screen.getByText( 'From the page: New ziryab' ) ).toBeVisible();

		fillTitle( 'Spanish & Catan' );
		fireEvent.change( screen.getByLabelText( 'End time (optional)' ), {
			target: { value: '22:00' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );

		const createCall = apiFetch.mock.calls.find(
			( [ opts ] ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST'
		);
		expect( createCall[ 0 ].data ).toMatchObject( {
			title: 'Spanish & Catan',
			start_date: '2026-11-06',
			end_date: '2026-11-06',
			start_time: '19:00:00',
			end_time: '22:00:00',
			link_type: 'external',
			external_url: meetupUrl,
		} );
	} );

	it( 'prefills timing from an older shared parser’s combined fields (#2124)', async () => {
		const meetupUrl =
			'https://www.meetup.com/lifeinmotion-es/events/317238692/?eventOrigin=group_calendar';
		// An older vendored shared parser returns only the combined
		// site-local fields; the calendar day picked (Nov 3) must not
		// replace the event's own day (Nov 2).
		lookupResponse = {
			title: 'Morning yoga in the park',
			start_datetime: '2026-11-02 10:00:00',
			end_datetime: '2026-11-02 11:00:00',
			all_day: false,
			location: 'Puente del Mar',
			source: 'schema',
			found: [ 'title', 'start', 'end', 'location' ],
		};

		const { onSuccess } = await renderModal( {
			date: new Date( '2026-11-03T00:00:00' ),
		} );

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: meetupUrl },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );

		await waitFor( () =>
			expect( screen.getByLabelText( 'Title' ) ).toHaveValue(
				'Morning yoga in the park'
			)
		);
		expect( screen.getByLabelText( 'Start date' ) ).toHaveValue(
			'2026-11-02'
		);
		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			'10:00'
		);
		expect( screen.getByLabelText( 'End date' ) ).toHaveValue(
			'2026-11-02'
		);
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			'11:00'
		);
		expect(
			screen.getByText( 'From the page: Puente del Mar' )
		).toBeVisible();

		// Still editable before saving.
		fireEvent.change( screen.getByLabelText( 'End time (optional)' ), {
			target: { value: '11:30' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );

		const createCall = apiFetch.mock.calls.find(
			( [ opts ] ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST'
		);
		expect( createCall[ 0 ].data ).toMatchObject( {
			title: 'Morning yoga in the park',
			start_date: '2026-11-02',
			end_date: '2026-11-02',
			start_time: '10:00:00',
			end_time: '11:30:00',
			all_day: false,
			link_type: 'external',
			external_url: meetupUrl,
		} );
	} );

	it( 'reads a legacy all-day lookup without midnight times (#2124)', async () => {
		lookupResponse = {
			title: 'Festival',
			start_datetime: '2026-11-02 00:00:00',
			end_datetime: '2026-11-04 00:00:00',
			all_day: true,
			location: null,
			source: 'schema',
			found: [ 'title', 'start', 'end' ],
		};

		const { onSuccess } = await renderModal();

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: 'https://example.com/festival' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Title' ) ).toHaveValue( 'Festival' )
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );

		const createCall = apiFetch.mock.calls.find(
			( [ opts ] ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST'
		);
		expect( createCall[ 0 ].data ).toMatchObject( {
			start_date: '2026-11-02',
			end_date: '2026-11-04',
			start_time: null,
			end_time: null,
			all_day: true,
		} );
	} );

	it( 'allows manual completion after a failed lookup, keeping the link (#2124)', async () => {
		const meetupUrl = 'https://www.meetup.com/idiolect/events/317159839/';
		lookupResponse = new Error( 'That page could not be fetched.' );

		const { onSuccess } = await renderModal();

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: meetupUrl },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );
		await waitFor( () =>
			expect(
				screen.getByText( 'That page could not be fetched.', NOTICE )
			).toBeInTheDocument()
		);

		fireEvent.click( screen.getByRole( 'radio', { name: 'Manual' } ) );
		fillTitle( 'Manually entered' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );

		const createCall = apiFetch.mock.calls.find(
			( [ opts ] ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST'
		);
		expect( createCall[ 0 ].data ).toMatchObject( {
			title: 'Manually entered',
			link_type: 'external',
			external_url: meetupUrl,
		} );
	} );

	it( 'shows an error and keeps the URL tab on a failed lookup', async () => {
		lookupResponse = new Error( 'Could not reach that page.' );

		await renderModal();

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: 'https://example.com/event' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );

		await waitFor( () =>
			expect(
				screen.getByText( 'Could not reach that page.', NOTICE )
			).toBeInTheDocument()
		);
		expect( screen.getByLabelText( 'Event page URL' ) ).toBeInTheDocument();
	} );
} );

describe( 'QuickEventModal failure recovery (#2823)', () => {
	const createCalls = () =>
		apiFetch.mock.calls.filter(
			( [ opts ] ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST'
		);

	const withResponse = ( matches, respond ) => {
		const base = apiFetch.getMockImplementation();
		apiFetch.mockImplementation( ( opts ) =>
			matches( opts ) ? respond( opts ) : base( opts )
		);
	};

	it( 'keeps entered values after a failed creation and succeeds on retry', async () => {
		let failCreate = true;
		withResponse(
			( opts ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST',
			() =>
				failCreate
					? Promise.reject( new Error( 'Database unavailable.' ) )
					: Promise.resolve( createdEventDate )
		);
		const { onSuccess } = await renderModal();
		fillTitle( 'Retry Event' );
		fireEvent.change( screen.getByLabelText( 'Start time (optional)' ), {
			target: { value: '18:30' },
		} );
		addCategory( 'Music' );

		const create = screen.getByRole( 'button', { name: 'Create Event' } );
		fireEvent.click( create );
		fireEvent.click( create );

		const message = await screen.findByText(
			'Database unavailable.',
			NOTICE
		);
		const notice = message.closest( '.components-notice' );
		expect( notice ).toHaveClass( 'is-error' );
		expect(
			notice.querySelector( '.components-notice__dismiss' )
		).toBeNull();
		expect( createCalls() ).toHaveLength( 1 );
		expect( onSuccess ).not.toHaveBeenCalled();
		expect( screen.getByLabelText( 'Title' ) ).toHaveValue( 'Retry Event' );
		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			'18:30'
		);
		expect( tokenNames() ).toEqual( [ 'Music' ] );

		failCreate = false;
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () =>
			expect( onSuccess ).toHaveBeenCalledWith( createdEventDate )
		);
		expect( createCalls() ).toHaveLength( 2 );
		expect( createCalls()[ 1 ][ 0 ].data ).toMatchObject( {
			title: 'Retry Event',
			start_time: '18:30:00',
		} );
	} );

	it( 'hands a created event whose post link failed to the calendar without creating it again', async () => {
		withResponse(
			( opts ) => opts.path?.endsWith( '/link-post' ),
			() => Promise.reject( new Error( 'Link refused.' ) )
		);
		const { onSuccess } = await renderModal();
		fillTitle();
		openMoreOptions();
		fireEvent.click( screen.getByLabelText( 'A page on this site' ) );
		fireEvent.change( screen.getByLabelText( 'Search posts by title' ), {
			target: { value: 'about' },
		} );
		fireEvent.change( await screen.findByLabelText( 'Select a post' ), {
			target: { value: '7' },
		} );
		// The chosen post and its title outlive the search that found it.
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Reset search' } )
		);
		expect( screen.getByLabelText( 'Select a post' ) ).toHaveValue( '7' );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);

		await waitFor( () => expect( onSuccess ).toHaveBeenCalledTimes( 1 ) );
		expect( onSuccess ).toHaveBeenCalledWith( createdEventDate, {
			linkFailure: {
				postId: 7,
				postTitle: 'About Us',
				message: 'Link refused.',
			},
		} );
		expect( createCalls() ).toHaveLength( 1 );
	} );

	it( 'keeps the URL after a failed lookup and clears the error when a retry succeeds', async () => {
		lookupResponse = new Error( 'Could not reach that page.' );
		await renderModal();

		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: 'https://example.com/event' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );

		const message = await screen.findByText(
			'Could not reach that page.',
			NOTICE
		);
		expect( message.closest( '.components-notice' ) ).toHaveClass(
			'is-error'
		);
		expect( screen.getByLabelText( 'Event page URL' ) ).toHaveValue(
			'https://example.com/event'
		);

		lookupResponse = {
			title: 'Fetched Event',
			start_date: '2026-07-01',
			found: [ 'title', 'start' ],
		};
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Title' ) ).toHaveValue(
				'Fetched Event'
			)
		);
		expect(
			screen.queryByText( 'Could not reach that page.', NOTICE )
		).not.toBeInTheDocument();
	} );
} );

describe( 'inline venue creation (#1622)', () => {
	const openVenueCreator = async () => {
		await renderModal();
		fillTitle();
		const venueSelect = screen.getByLabelText( 'Venue' );
		fireEvent.change( venueSelect, {
			target: { value: ADD_NEW_VENUE_VALUE },
		} );
		return venueSelect;
	};

	const getVenueCreator = () =>
		within( document.querySelector( '.fair-events-inline-venue-creator' ) );

	it( 'shows a trailing "Add new venue" option and opens the inline form', async () => {
		await renderModal();

		const venueSelect = screen.getByLabelText( 'Venue' );
		expect(
			screen.getByRole( 'option', { name: 'Add new venue' } )
		).toBeInTheDocument();

		fireEvent.change( venueSelect, {
			target: { value: ADD_NEW_VENUE_VALUE },
		} );

		expect( screen.getByLabelText( 'Venue name' ) ).toBeInTheDocument();
	} );

	it( 'requires a venue name before creating', async () => {
		await openVenueCreator();

		expect(
			screen.getByText( 'Venue name is required.' )
		).toBeInTheDocument();
		expect(
			getVenueCreator().getByRole( 'button', { name: 'Create venue' } )
		).toBeDisabled();
		expect( apiFetch ).not.toHaveBeenCalledWith(
			expect.objectContaining( {
				path: '/fair-events/v1/venues',
				method: 'POST',
			} )
		);
	} );

	it( 'cancelling closes the form without creating a venue or losing other fields', async () => {
		const venueSelect = await openVenueCreator();

		fireEvent.change( screen.getByLabelText( 'Venue name' ), {
			target: { value: 'Abandoned Venue' },
		} );
		fireEvent.click(
			getVenueCreator().getByRole( 'button', { name: 'Cancel' } )
		);

		expect(
			screen.queryByLabelText( 'Venue name' )
		).not.toBeInTheDocument();
		expect( venueSelect ).toHaveValue( '' );
		expect( screen.getByLabelText( 'Title' ) ).toHaveValue( 'Test Event' );
		expect( apiFetch ).not.toHaveBeenCalledWith(
			expect.objectContaining( {
				path: '/fair-events/v1/venues',
				method: 'POST',
			} )
		);
	} );

	it( 'sends the exact venue-create request', async () => {
		await openVenueCreator();

		fireEvent.change( screen.getByLabelText( 'Venue name' ), {
			target: { value: 'New Venue Name' },
		} );
		fireEvent.change( screen.getByLabelText( 'Address' ), {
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

	it( 'prevents duplicate submission while creation is in progress', async () => {
		await openVenueCreator();

		let resolveCreate;
		apiFetch.mockImplementation( ( { path, method } ) => {
			if ( path === '/fair-events/v1/venues' && method === 'POST' ) {
				return new Promise( ( resolve ) => {
					resolveCreate = resolve;
				} );
			}
			return Promise.resolve( {} );
		} );

		fireEvent.change( screen.getByLabelText( 'Venue name' ), {
			target: { value: 'Slow Venue' },
		} );
		const createButton = screen.getByRole( 'button', {
			name: 'Create venue',
		} );
		fireEvent.click( createButton );
		fireEvent.click( createButton );

		expect(
			apiFetch.mock.calls.filter(
				( [ opts ] ) =>
					opts.path === '/fair-events/v1/venues' &&
					opts.method === 'POST'
			)
		).toHaveLength( 1 );

		resolveCreate( { id: 8, name: 'Slow Venue' } );
		await waitFor( () =>
			expect(
				screen.queryByLabelText( 'Venue name' )
			).not.toBeInTheDocument()
		);
	} );

	it( 'inserts and auto-selects the newly created venue, then closes the form', async () => {
		const venueSelect = await openVenueCreator();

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
	} );

	it( 'keeps the entered values and shows an actionable error on failure', async () => {
		venueCreationResult = new Error( 'Server exploded.' );
		await openVenueCreator();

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
		const { onSuccess } = await renderModal();
		fillTitle();

		fireEvent.change( screen.getByLabelText( 'Venue' ), {
			target: { value: ADD_NEW_VENUE_VALUE },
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

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);

		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );

		const createCall = apiFetch.mock.calls.find(
			( [ opts ] ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST'
		);
		expect( createCall[ 0 ].data.venue_id ).toBe( 42 );
	} );
} );

describe( 'optional times (#1851)', () => {
	const createData = () =>
		apiFetch.mock.calls.find(
			( [ opts ] ) =>
				opts.path === '/fair-events/v1/event-dates' &&
				opts.method === 'POST'
		)[ 0 ].data;

	const setTime = ( label, value ) =>
		fireEvent.change( screen.getByLabelText( label ), {
			target: { value },
		} );

	it( 'keeps the 10:00–12:00 defaults and marks both times optional', async () => {
		await renderModal();
		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			'10:00'
		);
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			'12:00'
		);
		expect(
			screen.getByLabelText( 'Start time (optional)' )
		).not.toBeRequired();
	} );

	it.each( [
		[ 'no times', '', '', null, null ],
		[ 'a start time only', '10:00', '', '10:00:00', null ],
		[ 'an end time only', '', '12:00', null, '12:00:00' ],
		[ 'both times', '10:00', '12:00', '10:00:00', '12:00:00' ],
	] )(
		'creates a dated event with %s and without all day',
		async ( _label, start, end, sentStart, sentEnd ) => {
			const { onSuccess } = await renderModal();
			fillTitle();
			setTime( 'Start time (optional)', start );
			setTime( 'End time (optional)', end );

			fireEvent.click(
				screen.getByRole( 'button', { name: 'Create Event' } )
			);
			await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );

			expect( createData() ).toMatchObject( {
				start_date: '2026-06-10',
				end_date: '2026-06-10',
				start_time: sentStart,
				end_time: sentEnd,
				all_day: false,
			} );
		}
	);

	it( 'creates a multi-day event without times', async () => {
		const { onSuccess } = await renderModal();
		fillTitle();
		fireEvent.change( screen.getByLabelText( 'End date' ), {
			target: { value: '2026-06-12' },
		} );
		setTime( 'Start time (optional)', '' );
		setTime( 'End time (optional)', '' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createData() ).toMatchObject( {
			start_date: '2026-06-10',
			end_date: '2026-06-12',
			start_time: null,
			end_time: null,
			all_day: false,
		} );
	} );

	it( 'explains an invalid range and blocks creation', async () => {
		await renderModal();
		fillTitle();
		fireEvent.change( screen.getByLabelText( 'End date' ), {
			target: { value: '2026-06-09' },
		} );
		expect(
			document.querySelector( '.components-notice.is-error' )
		).toHaveTextContent( 'The end date is before the start date.' );
		expect(
			screen.getByRole( 'button', { name: 'Create Event' } )
		).toBeDisabled();

		fireEvent.change( screen.getByLabelText( 'End date' ), {
			target: { value: '2026-06-10' },
		} );
		setTime( 'Start time (optional)', '12:00' );
		setTime( 'End time (optional)', '10:00' );
		expect(
			document.querySelector( '.components-notice.is-error' )
		).toHaveTextContent(
			'The end time is before the start time on the same day.'
		);

		// Without a start time, nothing is compared.
		setTime( 'Start time (optional)', '' );
		expect(
			document.querySelector( '.components-notice.is-error' )
		).toBeNull();
		expect(
			screen.getByRole( 'button', { name: 'Create Event' } )
		).toBeEnabled();
	} );

	it( 'keeps a looked-up start-only time without inventing an end', async () => {
		lookupResponse = {
			title: 'Fetched Event',
			start_date: '2026-07-01',
			start_time: '18:00:00',
			end_date: null,
			end_time: null,
			all_day: false,
			location: null,
			source: 'schema',
			found: [ 'title', 'start' ],
		};

		await renderModal();
		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: 'https://example.com/event' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );

		await waitFor( () =>
			expect( screen.getByLabelText( 'Title' ) ).toHaveValue(
				'Fetched Event'
			)
		);
		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			'18:00'
		);
		expect( screen.getByLabelText( 'End date' ) ).toHaveValue(
			'2026-07-01'
		);
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			''
		);
	} );

	const lookUp = async ( url = 'https://example.com/event' ) => {
		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: url },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Title' ) ).toHaveValue(
				'Fetched Event'
			)
		);
	};

	const titleOnly = {
		title: 'Fetched Event',
		start_date: null,
		start_time: null,
		end_date: null,
		end_time: null,
		all_day: false,
		location: null,
		source: 'opengraph',
		found: [ 'title' ],
	};

	it( 'drops the untouched default times when the page gave no start (#2142)', async () => {
		lookupResponse = titleOnly;

		const { onSuccess } = await renderModal();
		await lookUp();

		expect( screen.getByLabelText( 'Start date' ) ).toHaveValue(
			'2026-06-10'
		);
		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			''
		);
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			''
		);
		expect(
			screen.getAllByText( /didn't specify: start date/ ).length
		).toBeGreaterThan( 0 );

		// Completed manually: the times entered are the ones saved.
		setTime( 'Start time (optional)', '19:00' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createData() ).toMatchObject( {
			start_date: '2026-06-10',
			start_time: '19:00:00',
			end_time: null,
			link_type: 'external',
			external_url: 'https://example.com/event',
		} );
	} );

	it( 'keeps times the user entered before a dateless lookup (#2142)', async () => {
		lookupResponse = titleOnly;

		await renderModal();
		setTime( 'Start time (optional)', '17:15' );
		setTime( 'End time (optional)', '18:45' );
		await lookUp();

		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			'17:15'
		);
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			'18:45'
		);
	} );

	it( 'prefills a Momoyoga lookup with editable values (#2142)', async () => {
		lookupResponse = {
			title: 'Fetched Event',
			start_date: '2026-11-07',
			start_time: '11:30:00',
			end_date: '2026-11-07',
			end_time: '14:00:00',
			all_day: false,
			location: 'Atempo Barcelona',
			source: 'opengraph',
			found: [ 'title', 'start', 'end', 'location' ],
		};
		const url =
			'https://www.momoyoga.com/a-tempo-barcelona/event/6b1b2f01-877e-4718-b5f2-f15d8c58dc11';

		const { onSuccess } = await renderModal();
		await lookUp( url );

		expect( screen.getByLabelText( 'Start date' ) ).toHaveValue(
			'2026-11-07'
		);
		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			'11:30'
		);
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			'14:00'
		);
		// No venue of that name exists: it is shown, not guessed.
		expect( screen.getByLabelText( 'Venue' ) ).toHaveValue( '' );
		expect(
			screen.getByText( 'From the page: Atempo Barcelona' )
		).toBeInTheDocument();
		// The visible notice, not an earlier test's live-region announcement.
		expect(
			document.querySelector( '.components-notice.is-info' )
		).toBeNull();

		fillTitle( 'Acroyoga workshop' );
		setTime( 'End time (optional)', '14:30' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createData() ).toMatchObject( {
			title: 'Acroyoga workshop',
			start_date: '2026-11-07',
			start_time: '11:30:00',
			end_date: '2026-11-07',
			end_time: '14:30:00',
			link_type: 'external',
			external_url: url,
		} );
	} );

	it( 'allows manual completion after a failed lookup (#2142)', async () => {
		lookupResponse = new Error( 'That page could not be fetched.' );

		const { onSuccess } = await renderModal();
		fireEvent.click( screen.getByRole( 'radio', { name: 'From URL' } ) );
		fireEvent.change( screen.getByLabelText( 'Event page URL' ), {
			target: { value: 'https://www.momoyoga.com/x/event/y' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look up' } ) );
		await waitFor( () =>
			expect(
				screen.getByText( 'That page could not be fetched.', NOTICE )
			).toBeInTheDocument()
		);

		fireEvent.click( screen.getByRole( 'radio', { name: 'Manual' } ) );
		fillTitle( 'Typed by hand' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createData() ).toMatchObject( {
			title: 'Typed by hand',
			start_date: '2026-06-10',
			external_url: 'https://www.momoyoga.com/x/event/y',
		} );
	} );
	const oona = {
		title: 'Fetched Event',
		start_date: '2026-11-02',
		start_time: '08:45:00',
		end_date: '2026-11-02',
		end_time: '10:00:00',
		all_day: false,
		location: 'Valencia, España',
		source: 'schema',
		timing_ambiguous: false,
		found: [ 'title', 'start', 'end', 'location' ],
	};
	const oonaUrl =
		'https://oona.es/evento/emuna-yoga-expande-martes-y-jueves-4d79e226';

	const severalSessions = {
		...titleOnly,
		location: 'The Venue',
		source: 'schema',
		timing_ambiguous: true,
		found: [ 'title', 'location' ],
	};

	it( 'prefills an editable Oona lookup and keeps its link (#2143)', async () => {
		lookupResponse = oona;

		const { onSuccess } = await renderModal();
		await lookUp( oonaUrl );

		expect( screen.getByLabelText( 'Start date' ) ).toHaveValue(
			'2026-11-02'
		);
		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			'08:45'
		);
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			'10:00'
		);
		expect(
			screen.getByText( 'From the page: Valencia, España' )
		).toBeInTheDocument();
		expect(
			screen.queryByText( /lists several sessions/ )
		).not.toBeInTheDocument();

		// Moving the prefilled start keeps the event's length (#2089).
		setTime( 'Start time (optional)', '09:00' );
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			'10:15'
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createData() ).toMatchObject( {
			title: 'Fetched Event',
			start_date: '2026-11-02',
			start_time: '09:00:00',
			end_date: '2026-11-02',
			end_time: '10:15:00',
			link_type: 'external',
			external_url: oonaUrl,
		} );
	} );

	it( 'requires a date when the page lists several sessions (#2143)', async () => {
		lookupResponse = severalSessions;

		const { onSuccess } = await renderModal();
		await lookUp();

		expect(
			screen.getByText( /This page lists several sessions/ )
		).toBeInTheDocument();
		expect( screen.getByLabelText( 'Start date' ) ).toHaveValue( '' );
		expect( screen.getByLabelText( 'Start time (optional)' ) ).toHaveValue(
			''
		);
		expect( screen.getByLabelText( 'Venue' ) ).toHaveValue( '5' );
		expect(
			screen.getByRole( 'button', { name: 'Create Event' } )
		).toBeDisabled();

		fireEvent.change( screen.getByLabelText( 'Start date' ), {
			target: { value: '2026-11-05' },
		} );
		setTime( 'Start time (optional)', '09:00' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);
		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		// No duration is guessed for the missing end.
		expect( createData() ).toMatchObject( {
			start_date: '2026-11-05',
			start_time: '09:00:00',
			end_date: '2026-11-05',
			end_time: null,
			venue_id: 5,
			external_url: 'https://example.com/event',
		} );
	} );

	it( 'clears imported timing when a later lookup lists several sessions (#2143)', async () => {
		lookupResponse = oona;

		await renderModal();
		await lookUp( oonaUrl );
		expect( screen.getByLabelText( 'Start date' ) ).toHaveValue(
			'2026-11-02'
		);

		lookupResponse = severalSessions;
		await lookUp( 'https://example.com/course' );

		expect( screen.getByLabelText( 'Start date' ) ).toHaveValue( '' );
		expect( screen.getByLabelText( 'End time (optional)' ) ).toHaveValue(
			''
		);
		expect(
			screen.getByText( /This page lists several sessions/ )
		).toBeInTheDocument();

		// A third lookup with a single occurrence drops the warning.
		lookupResponse = oona;
		await lookUp( oonaUrl );
		await waitFor( () =>
			expect(
				screen.queryByText( /This page lists several sessions/ )
			).not.toBeInTheDocument()
		);
		expect( screen.getByLabelText( 'Start date' ) ).toHaveValue(
			'2026-11-02'
		);
	} );
} );

describe( 'QuickEventModal extension fields (#2305)', () => {
	const NAMESPACE = 'test/quick-event-field-2305';

	beforeEach( () => {
		addFilter(
			'fairEvents.calendar.quickEventFields',
			NAMESPACE,
			( fields ) => [
				...fields,
				{
					name: 'organizer',
					render: ( { value, onChange, disabled } ) => (
						<label>
							Test organizer
							<input
								value={ value || '' }
								onChange={ ( e ) => onChange( e.target.value ) }
								disabled={ disabled }
							/>
						</label>
					),
					requestData: ( value ) =>
						value ? { organizer_id: value } : {},
				},
			]
		);
	} );

	afterEach( () => {
		removeFilter( 'fairEvents.calendar.quickEventFields', NAMESPACE );
	} );

	it( 'renders the field above Categories', async () => {
		await renderModal();

		const field = screen.getByLabelText( 'Test organizer' );
		expect(
			field.compareDocumentPosition(
				screen.getByLabelText( 'Categories' )
			) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
	} );

	it( 'sends nothing extra while the field keeps its default', async () => {
		const { onSuccess } = await renderModal();
		fillTitle();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);

		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createCallData() ).not.toHaveProperty( 'organizer_id' );
	} );

	it( 'sends the chosen value with the create request', async () => {
		const { onSuccess } = await renderModal();
		fillTitle();
		fireEvent.change( screen.getByLabelText( 'Test organizer' ), {
			target: { value: 'north' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);

		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createCallData() ).toMatchObject( {
			title: 'Test Event',
			organizer_id: 'north',
		} );
	} );

	it( 'keeps the choice and reports a failed creation', async () => {
		const create = apiFetch.getMockImplementation();
		apiFetch.mockImplementation( ( opts ) =>
			opts.path === '/fair-events/v1/event-dates' &&
			opts.method === 'POST'
				? Promise.reject( {
						message:
							'Choose the sitewide organizer or one of the organizers in the list.',
					} )
				: create( opts )
		);
		const { onSuccess } = await renderModal();
		fillTitle();
		fireEvent.change( screen.getByLabelText( 'Test organizer' ), {
			target: { value: 'gone' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);

		expect(
			await screen.findByText(
				'Choose the sitewide organizer or one of the organizers in the list.',
				NOTICE
			)
		).toBeInTheDocument();
		expect( onSuccess ).not.toHaveBeenCalled();
		expect( screen.getByLabelText( 'Test organizer' ) ).toHaveValue(
			'gone'
		);
		expect( screen.getByLabelText( 'Test organizer' ) ).toBeEnabled();
	} );

	it( 'closes on Cancel without creating', async () => {
		const { onClose } = await renderModal();
		fireEvent.change( screen.getByLabelText( 'Test organizer' ), {
			target: { value: 'north' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );

		expect( onClose ).toHaveBeenCalled();
		expect(
			apiFetch.mock.calls.some(
				( [ opts ] ) =>
					opts.path === '/fair-events/v1/event-dates' &&
					opts.method === 'POST'
			)
		).toBe( false );
	} );
} );

describe( 'QuickEventModal without extension fields (#2305)', () => {
	it( 'creates without an organizer field', async () => {
		const { onSuccess } = await renderModal();
		expect( screen.queryByLabelText( /organizer/i ) ).toBeNull();
		fillTitle();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create Event' } )
		);

		await waitFor( () => expect( onSuccess ).toHaveBeenCalled() );
		expect( createCallData() ).not.toHaveProperty( 'organizer_id' );
	} );
} );
