/**
 * @jest-environment jsdom
 *
 * Tests for the Messages tab of Manage Event: the booking confirmation
 * message (#2126) — loading and saving it, clearing it, a failed save that
 * keeps the edit, the unsaved-change report and draft kept across a tab
 * switch, the classic editor with link editing, resizing the editor
 * (#2500), series dates and link-only events — and the post-event thank-you
 * message (#2548) beside it: its own save and clear, delivery explanations,
 * both drafts kept together, and the series read-only view.
 */
import '@testing-library/jest-dom';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import EventMessages from '../EventMessages.js';

jest.mock( '@wordpress/api-fetch' );

// jsdom has no PointerEvent; without it fireEvent drops clientY and the
// pointer fields the resize handle reads.
if ( ! window.PointerEvent ) {
	window.PointerEvent = class PointerEvent extends window.MouseEvent {
		constructor( name, init = {} ) {
			super( name, init );
			this.pointerId = init.pointerId;
			this.pointerType = init.pointerType;
		}
	};
}

const eventDate = { id: 7, occurrence_type: 'single', link_type: 'post' };
const PATH = '/fair-events/v1/event-dates/7/booking-message';
const THANK_YOU_PATH = '/fair-events/v1/event-dates/7/thank-you-message';

const BOOKING = 'Booking confirmation message';
const THANK_YOU = 'Post-event thank-you message';

const upcoming = {
	status: 'available',
	due_at: '2030-05-04T21:00:00+02:00',
	due_display: 'May 4, 2030 9:00 pm',
	ended: false,
};

/**
 * Answer each route from its own queue; the last answer repeats. An entry
 * `{ reject: error }` rejects.
 *
 * @param {Object} answers Answers keyed by `booking` and `thankYou`.
 */
const route = ( answers ) => {
	const queues = {
		[ PATH ]: [
			...( answers.booking || [
				{ message: '', series_event_date_id: null },
			] ),
		],
		[ THANK_YOU_PATH ]: [
			...( answers.thankYou || [
				{
					message: '',
					series_event_date_id: null,
					delivery: upcoming,
				},
			] ),
		],
	};
	apiFetch.mockImplementation( ( { path } ) => {
		const queue = queues[ path ];
		const next = queue.length > 1 ? queue.shift() : queue[ 0 ];
		return next && next.reject
			? Promise.reject( next.reject )
			: Promise.resolve( next );
	} );
};

const callsTo = ( path ) =>
	apiFetch.mock.calls.filter( ( [ options ] ) => options.path === path );
const lastCallTo = ( path ) => callsTo( path ).slice( -1 )[ 0 ]?.[ 0 ];

// Notices are also announced in a live region; match the visible one.
const noticeText = ( text ) =>
	screen.findByText( text, { selector: '.components-notice__content' } );

const renderTab = ( props = {} ) =>
	render(
		<EventMessages
			eventDateId={ 7 }
			eventDate={ eventDate }
			manageEventUrl="/wp-admin/admin.php?page=fair-events-manage-event"
			{ ...props }
		/>
	);

const card = ( name = BOOKING ) => screen.getByRole( 'region', { name } );

const editor = async ( name = BOOKING ) => {
	await screen.findAllByLabelText( 'Message' );
	return within( card( name ) ).findByLabelText( 'Message' );
};

const type = async ( value, name = BOOKING ) => {
	const field = await editor( name );
	await act( async () => {
		fireEvent.change( field, { target: { value } } );
	} );
};

const clickSave = async ( label = 'Save message' ) => {
	await act( async () => {
		fireEvent.click( screen.getByRole( 'button', { name: label } ) );
	} );
};

beforeEach( () => {
	apiFetch.mockReset();
	delete window.wp;
	delete window.tinymce;
} );

test( 'loads the saved message into the editor', async () => {
	route( {
		booking: [
			{ message: '<p>Bring shoes</p>', series_event_date_id: null },
		],
	} );

	renderTab();

	expect( await editor() ).toHaveValue( '<p>Bring shoes</p>' );
	expect( apiFetch ).toHaveBeenCalledWith( { path: PATH } );
	expect(
		screen.getByText(
			/Saving does not email anyone who has already booked/
		)
	).toBeInTheDocument();
} );

test( 'saves the edit and shows the sanitized result', async () => {
	route( {
		booking: [
			{ message: '', series_event_date_id: null },
			{
				message: '<p>Hi <a href="https://example.com">map</a></p>',
				series_event_date_id: null,
			},
		],
	} );

	renderTab();
	await type(
		'<p onclick="x()">Hi <a href="https://example.com">map</a></p>'
	);
	await clickSave();

	expect( lastCallTo( PATH ) ).toEqual( {
		path: PATH,
		method: 'PUT',
		data: {
			message:
				'<p onclick="x()">Hi <a href="https://example.com">map</a></p>',
		},
	} );
	expect(
		await noticeText(
			'Message saved. It will be added to confirmation emails for new bookings.'
		)
	).toBeInTheDocument();
	expect( await editor() ).toHaveValue(
		'<p>Hi <a href="https://example.com">map</a></p>'
	);
} );

test( 'clearing and saving removes the message', async () => {
	route( {
		booking: [
			{ message: '<p>Old</p>', series_event_date_id: null },
			{ message: '', series_event_date_id: null },
		],
	} );

	renderTab();
	await type( '' );
	await clickSave();

	expect( lastCallTo( PATH ) ).toEqual(
		expect.objectContaining( { data: { message: '' } } )
	);
	expect(
		await noticeText(
			'Message removed. New bookings get the standard confirmation email.'
		)
	).toBeInTheDocument();
} );

test( 'a failed save keeps the edit and the tab dirty, and can be retried', async () => {
	const setTabDirty = jest.fn();
	route( {
		booking: [
			{ message: '', series_event_date_id: null },
			{ reject: { message: 'Server says no.' } },
		],
	} );

	renderTab( { setTabDirty } );
	await type( '<p>Draft</p>' );
	expect( setTabDirty ).toHaveBeenLastCalledWith( 'messages', true );

	await clickSave();

	expect( await noticeText( 'Server says no.' ) ).toBeInTheDocument();
	expect( await editor() ).toHaveValue( '<p>Draft</p>' );
	expect( setTabDirty ).toHaveBeenLastCalledWith( 'messages', true );
	expect(
		screen.getByRole( 'button', { name: 'Save message' } )
	).toBeEnabled();
} );

test( 'a load error offers a retry', async () => {
	route( {
		booking: [
			{ reject: {} },
			{ message: '<p>Ok</p>', series_event_date_id: null },
		],
	} );

	renderTab();

	expect(
		await noticeText( 'The message could not be loaded.' )
	).toBeInTheDocument();
	await act( async () => {
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
	} );
	expect( await editor() ).toHaveValue( '<p>Ok</p>' );
} );

test( 'parks unsaved edits and restores them after a tab switch', async () => {
	const drafts = {};
	const setTabDraft = jest.fn( ( name, draft ) => {
		drafts[ name ] = draft;
	} );
	const getTabDraft = ( name ) => drafts[ name ];
	route( {
		booking: [ { message: '<p>Saved</p>', series_event_date_id: null } ],
	} );

	const { unmount } = renderTab( { setTabDraft, getTabDraft } );
	await type( '<p>Unsaved</p>' );
	expect( drafts.messages ).toEqual( {
		booking: { value: '<p>Unsaved</p>', savedValue: '<p>Saved</p>' },
	} );
	unmount();

	const setTabDirty = jest.fn();
	renderTab( { setTabDraft, getTabDraft, setTabDirty } );
	expect( await editor() ).toHaveValue( '<p>Unsaved</p>' );
	expect( setTabDirty ).toHaveBeenLastCalledWith( 'messages', true );
} );

test( 'mounts the classic editor with link editing and saves what it holds', async () => {
	let content = '';
	const fakeEditor = {
		isHidden: () => false,
		getContent: () => content,
		setContent: jest.fn( ( next ) => {
			content = next;
		} ),
		setMode: jest.fn(),
	};
	window.tinymce = { get: () => fakeEditor };
	window.wp = { editor: { initialize: jest.fn(), remove: jest.fn() } };
	route( {
		booking: [
			{ message: '', series_event_date_id: null },
			{
				message: '<p><a href="https://example.com">Link</a></p>',
				series_event_date_id: null,
			},
		],
	} );

	const { unmount } = renderTab();
	await editor();

	expect( window.wp.editor.initialize ).toHaveBeenCalledWith(
		'fair-events-booking-message-7',
		expect.objectContaining( {
			quicktags: true,
			mediaButtons: false,
			tinymce: expect.objectContaining( {
				plugins: 'lists,link',
				toolbar1: expect.stringContaining( 'link' ),
			} ),
		} )
	);

	// Content changed in the visual editor without a React event.
	content = '<p><a href="https://example.com">Link</a></p>';
	await clickSave();

	expect( lastCallTo( PATH ) ).toEqual(
		expect.objectContaining( {
			data: { message: '<p><a href="https://example.com">Link</a></p>' },
		} )
	);

	unmount();
	expect( window.wp.editor.remove ).toHaveBeenCalledWith(
		'fair-events-booking-message-7'
	);
} );

test( 'saves Code-view edits that fired no event', async () => {
	const fakeEditor = {
		isHidden: () => true,
		getContent: () => '<p>Stale visual</p>',
		setContent: jest.fn(),
		setMode: jest.fn(),
	};
	window.tinymce = { get: () => fakeEditor };
	window.wp = { editor: { initialize: jest.fn(), remove: jest.fn() } };
	route( {
		booking: [
			{ message: '<p>Saved</p>', series_event_date_id: null },
			{
				message: '<p>From <strong>Code</strong></p>',
				series_event_date_id: null,
			},
		],
	} );

	renderTab();
	( await editor() ).value = '<p>From <strong>Code</strong></p>';
	await clickSave();

	expect( lastCallTo( PATH ) ).toEqual(
		expect.objectContaining( {
			method: 'PUT',
			data: { message: '<p>From <strong>Code</strong></p>' },
		} )
	);
	expect( await editor() ).toHaveValue( '<p>From <strong>Code</strong></p>' );
} );

test( 'resizes the plain editor by drag and keyboard without touching the draft', async () => {
	route( {
		booking: [
			{ message: '<p>Saved</p>', series_event_date_id: null },
			{ message: '<p>Edited</p>', series_event_date_id: null },
		],
	} );
	const setTabDirty = jest.fn();

	renderTab( { setTabDirty } );
	await type( '<p>Edited</p>' );
	expect( setTabDirty ).toHaveBeenLastCalledWith( 'messages', true );
	const field = await editor();
	const wrapper = field.closest( '.fair-events-booking-message__editor' );
	const handle = within( card() ).getByRole( 'separator', {
		name: 'Resize the message editor',
	} );
	const chosenHeight = () =>
		wrapper.style.getPropertyValue( '--fair-events-message-height' );

	expect( handle ).toHaveAttribute(
		'aria-controls',
		'fair-events-booking-message-7'
	);
	expect( handle ).toHaveAttribute( 'tabindex', '0' );
	expect( wrapper ).not.toHaveClass( 'is-resized' );

	// The area measures 300px; dragging 150px down grows it from there.
	field.getBoundingClientRect = () => ( { height: 300 } );
	await act( async () => {
		fireEvent.pointerDown( handle, {
			pointerId: 1,
			pointerType: 'touch',
			clientY: 500,
		} );
		fireEvent.pointerMove( handle, { pointerId: 1, clientY: 650 } );
	} );
	expect( wrapper ).toHaveClass( 'is-resized', 'is-resizing' );
	expect( chosenHeight() ).toBe( '450px' );
	expect( handle ).toHaveAttribute( 'aria-valuenow', '450' );

	// Dragging past the viewport stops at its bound (80% of 768px).
	await act( async () => {
		fireEvent.pointerMove( handle, { pointerId: 1, clientY: 5000 } );
		fireEvent.pointerUp( handle, { pointerId: 1, clientY: 5000 } );
	} );
	expect( chosenHeight() ).toBe( '614px' );
	expect( wrapper ).not.toHaveClass( 'is-resizing' );

	// Moves after the drag ended change nothing.
	await act( async () => {
		fireEvent.pointerMove( handle, { pointerId: 1, clientY: 100 } );
	} );
	expect( chosenHeight() ).toBe( '614px' );

	// The keyboard steps from the visible height and stops at the minimum.
	field.getBoundingClientRect = () => ( { height: 450 } );
	await act( async () => {
		fireEvent.keyDown( handle, { key: 'ArrowUp' } );
	} );
	expect( chosenHeight() ).toBe( '410px' );
	field.getBoundingClientRect = () => ( { height: 130 } );
	await act( async () => {
		fireEvent.keyDown( handle, { key: 'ArrowUp' } );
	} );
	expect( chosenHeight() ).toBe( '120px' );
	await act( async () => {
		fireEvent.keyDown( handle, { key: 'ArrowDown' } );
	} );
	expect( chosenHeight() ).toBe( '170px' );

	expect( await editor() ).toBe( field );
	expect( field ).toHaveValue( '<p>Edited</p>' );
	expect( setTabDirty ).toHaveBeenLastCalledWith( 'messages', true );

	// Saving keeps the chosen size.
	await clickSave();
	expect( lastCallTo( PATH ) ).toEqual(
		expect.objectContaining( { data: { message: '<p>Edited</p>' } } )
	);
	await noticeText(
		'Message saved. It will be added to confirmation emails for new bookings.'
	);
	expect( chosenHeight() ).toBe( '170px' );
} );

test( 'a series date shows the series message read-only with a link to the series', async () => {
	route( {
		booking: [ { message: '<p>Series note</p>', series_event_date_id: 3 } ],
		thankYou: [
			{
				message: '',
				series_event_date_id: 3,
				delivery: upcoming,
			},
		],
	} );

	renderTab( {
		eventDate: { ...eventDate, occurrence_type: 'generated', master_id: 3 },
	} );

	expect( await screen.findByText( 'Series note' ) ).toBeInTheDocument();
	expect( screen.queryByLabelText( 'Message' ) ).not.toBeInTheDocument();
	expect(
		screen.queryByRole( 'button', { name: 'Save message' } )
	).not.toBeInTheDocument();
	expect(
		screen.getByRole( 'link', { name: 'Edit the message on the series' } )
	).toHaveAttribute(
		'href',
		'/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=3&tab=messages'
	);
} );

test( 'a link-only event explains there is nothing to edit', async () => {
	renderTab( { eventDate: { ...eventDate, link_type: 'external' } } );

	expect(
		await noticeText(
			'This event links to a page elsewhere, so bookings are not made here and there is no confirmation email to add a message to.'
		)
	).toBeInTheDocument();
	expect( apiFetch ).not.toHaveBeenCalled();
} );

describe( 'post-event thank-you message', () => {
	test( 'loads beside the booking message and says when it is sent', async () => {
		route( {
			booking: [
				{ message: '<p>Booking</p>', series_event_date_id: null },
			],
			thankYou: [
				{
					message: '<p>Thanks for coming</p>',
					series_event_date_id: null,
					delivery: upcoming,
				},
			],
		} );

		renderTab();

		expect( await editor( THANK_YOU ) ).toHaveValue(
			'<p>Thanks for coming</p>'
		);
		expect( await editor( BOOKING ) ).toHaveValue( '<p>Booking</p>' );
		expect( callsTo( THANK_YOU_PATH )[ 0 ][ 0 ] ).toEqual( {
			path: THANK_YOU_PATH,
		} );
		expect(
			within( card( THANK_YOU ) ).getByText(
				'Emailed to confirmed attendees after the event ends (May 4, 2030 9:00 pm).'
			)
		).toBeInTheDocument();
	} );

	test( 'saves, edits and clears with its own button and feedback', async () => {
		route( {
			thankYou: [
				{ message: '', series_event_date_id: null, delivery: upcoming },
				{
					message: '<p>Thanks</p>',
					series_event_date_id: null,
					delivery: upcoming,
				},
				{
					message: '<p>Thanks again</p>',
					series_event_date_id: null,
					delivery: upcoming,
				},
				{ message: '', series_event_date_id: null, delivery: upcoming },
			],
		} );
		const setTabDirty = jest.fn();

		renderTab( { setTabDirty } );
		await type( '<p onclick="x()">Thanks</p>', THANK_YOU );
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'messages', true );

		await clickSave( 'Save thank-you message' );
		expect( lastCallTo( THANK_YOU_PATH ) ).toEqual( {
			path: THANK_YOU_PATH,
			method: 'PUT',
			data: { message: '<p onclick="x()">Thanks</p>' },
		} );
		expect( callsTo( PATH ) ).toHaveLength( 1 );
		expect(
			await noticeText(
				'Thank-you message saved. It will be emailed to confirmed attendees after the event ends.'
			)
		).toBeInTheDocument();
		expect( await editor( THANK_YOU ) ).toHaveValue( '<p>Thanks</p>' );
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'messages', false );

		await type( '<p>Thanks again</p>', THANK_YOU );
		await clickSave( 'Save thank-you message' );
		expect( await editor( THANK_YOU ) ).toHaveValue(
			'<p>Thanks again</p>'
		);

		await type( '', THANK_YOU );
		await clickSave( 'Save thank-you message' );
		expect( lastCallTo( THANK_YOU_PATH ) ).toEqual(
			expect.objectContaining( { data: { message: '' } } )
		);
		expect(
			await noticeText(
				'Thank-you message removed. Nothing is sent after the event.'
			)
		).toBeInTheDocument();
		expect(
			within( card( BOOKING ) ).queryByText( /Thank-you message/ )
		).not.toBeInTheDocument();
	} );

	test( 'a failed save keeps the edit and the tab dirty', async () => {
		const setTabDirty = jest.fn();
		route( {
			thankYou: [
				{ message: '', series_event_date_id: null, delivery: upcoming },
				{ reject: {} },
			],
		} );

		renderTab( { setTabDirty } );
		await type( '<p>Draft</p>', THANK_YOU );
		await clickSave( 'Save thank-you message' );

		expect(
			await noticeText(
				'The thank-you message could not be saved. Try again.'
			)
		).toBeInTheDocument();
		expect( await editor( THANK_YOU ) ).toHaveValue( '<p>Draft</p>' );
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'messages', true );
	} );

	test( 'the tab stays unsaved while either card has edits, and both drafts survive a tab switch', async () => {
		const drafts = {};
		const setTabDraft = jest.fn( ( name, draft ) => {
			drafts[ name ] = draft;
		} );
		const getTabDraft = ( name ) => drafts[ name ];
		const setTabDirty = jest.fn();
		route( {
			booking: [ { message: '<p>B</p>', series_event_date_id: null } ],
			thankYou: [
				{
					message: '<p>T</p>',
					series_event_date_id: null,
					delivery: upcoming,
				},
			],
		} );

		const { unmount } = renderTab( {
			setTabDraft,
			getTabDraft,
			setTabDirty,
		} );
		await type( '<p>B2</p>', BOOKING );
		await type( '<p>T2</p>', THANK_YOU );
		expect( drafts.messages ).toEqual( {
			booking: { value: '<p>B2</p>', savedValue: '<p>B</p>' },
			thankYou: { value: '<p>T2</p>', savedValue: '<p>T</p>' },
		} );

		// Undoing one card's edit keeps the tab unsaved for the other.
		await type( '<p>B</p>', BOOKING );
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'messages', true );
		expect( drafts.messages ).toEqual( {
			thankYou: { value: '<p>T2</p>', savedValue: '<p>T</p>' },
		} );
		await type( '<p>B2</p>', BOOKING );
		unmount();

		const remounted = jest.fn();
		renderTab( { setTabDraft, getTabDraft, setTabDirty: remounted } );
		expect( await editor( THANK_YOU ) ).toHaveValue( '<p>T2</p>' );
		expect( await editor( BOOKING ) ).toHaveValue( '<p>B2</p>' );
		expect( remounted ).toHaveBeenLastCalledWith( 'messages', true );
	} );

	test( 'explains that a timed event without an end time is not emailed', async () => {
		route( {
			thankYou: [
				{
					message: '',
					series_event_date_id: null,
					delivery: {
						status: 'no_end_time',
						due_at: null,
						due_display: null,
						ended: false,
					},
				},
			],
		} );

		renderTab();

		expect(
			await noticeText(
				'This event has no end time, so the thank-you email is not sent automatically. Add an end time in Event details to send it after the event ends.'
			)
		).toBeInTheDocument();
		expect( await editor( THANK_YOU ) ).toBeEnabled();
	} );

	test( 'says an ended event is not emailed by a new save', async () => {
		route( {
			thankYou: [
				{
					message: '<p>Thanks</p>',
					series_event_date_id: null,
					delivery: { ...upcoming, ended: true },
				},
			],
		} );

		renderTab();

		expect(
			await screen.findByText(
				'This event has ended. Its attendees were emailed if the message was saved before it ended.'
			)
		).toBeInTheDocument();
	} );

	test( 'a series explains that each date is emailed after it ends', async () => {
		route( {
			thankYou: [
				{
					message: '<p>Thanks</p>',
					series_event_date_id: null,
					delivery: upcoming,
				},
			],
		} );

		renderTab( { eventDate: { ...eventDate, occurrence_type: 'master' } } );

		expect(
			await screen.findByText(
				'Each date of the series is emailed after it ends. Dates that ended before the message was saved are not emailed.'
			)
		).toBeInTheDocument();
	} );

	test( 'a series date shows the series thank-you read-only with a link to the series', async () => {
		route( {
			booking: [ { message: '', series_event_date_id: 3 } ],
			thankYou: [
				{
					message: '<p>Series thanks</p>',
					series_event_date_id: 3,
					delivery: upcoming,
				},
			],
		} );

		renderTab( {
			eventDate: {
				...eventDate,
				occurrence_type: 'generated',
				master_id: 3,
			},
		} );

		expect(
			await screen.findByText( 'Series thanks' )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Save thank-you message' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'link', {
				name: 'Edit the thank-you message on the series',
			} )
		).toHaveAttribute(
			'href',
			'/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=3&tab=messages'
		);
	} );

	test( 'a link-only event explains there is nobody to email', async () => {
		renderTab( { eventDate: { ...eventDate, link_type: 'external' } } );

		expect(
			await noticeText(
				'This event links to a page elsewhere, so bookings are not made here and there is nobody to send a thank-you email to.'
			)
		).toBeInTheDocument();
		expect( apiFetch ).not.toHaveBeenCalled();
	} );
} );
