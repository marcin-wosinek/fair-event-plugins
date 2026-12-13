/**
 * @jest-environment jsdom
 *
 * Tests for the Schedule tab of Manage Event (#1767): its registration with
 * the host page, editing entries, field errors, a failed save that keeps the
 * edits, the unsaved-change report, drafts kept across a tab switch and the
 * removal confirmation.
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	waitFor,
	fireEvent,
	within,
} from '@testing-library/react';
import { applyFilters } from '@wordpress/hooks';
import apiFetch from '@wordpress/api-fetch';
import EventSchedule from '../EventSchedule.js';
import '../index.js';

jest.mock( '@wordpress/api-fetch' );
jest.mock( '../schedule.css', () => ( {} ), { virtual: true } );

const eventDate = {
	id: 7,
	occurrence_type: 'single',
	link_type: 'post',
	start_date: '2027-05-15',
	start_time: '09:00:00',
	end_date: '2027-05-16',
	end_time: '18:00:00',
};

const savedSchedule = {
	schedule_enabled: true,
	read_only: false,
	items: [
		{
			id: 11,
			ticket_option_id: 101,
			bookable: true,
			title: 'Acro',
			start_datetime: '2027-05-15 10:00:00',
			end_datetime: '2027-05-15 11:30:00',
			description: 'Bring a partner.',
			location: 'Main hall',
		},
		{
			id: 12,
			ticket_option_id: null,
			bookable: false,
			title: 'Lunch break',
			start_datetime: '2027-05-15 13:00:00',
			end_datetime: '2027-05-15 14:00:00',
			description: '',
			location: '',
		},
	],
	warnings: [],
	options: [
		{ id: 101, name: 'Acro', scheduled: true },
		{ id: 102, name: 'Juggling', scheduled: false },
	],
};

const entry = ( name ) =>
	screen.getByRole( 'heading', { name } ).closest( '.components-card' );

// Notices are also announced in a live region, so match the visible
// notice only.
const noticeText = ( text ) =>
	screen.findByText( text, { selector: '.components-notice__content' } );

const renderSchedule = ( props = {} ) =>
	render(
		<EventSchedule eventDateId={ 7 } eventDate={ eventDate } { ...props } />
	);

const lastSave = () =>
	apiFetch.mock.calls
		.map( ( [ options ] ) => options )
		.filter( ( options ) => options.method === 'PUT' )
		.pop();

beforeEach( () => {
	jest.spyOn( console, 'warn' ).mockImplementation( () => {} );
	jest.spyOn( console, 'error' ).mockImplementation( () => {} );
	apiFetch.mockImplementation( ( options ) =>
		Promise.resolve(
			options.method === 'PUT'
				? { ...savedSchedule, items: savedSchedule.items }
				: savedSchedule
		)
	);
} );

afterEach( () => {
	jest.restoreAllMocks();
	jest.clearAllMocks();
} );

describe( 'tab registration', () => {
	const ctx = ( overrides = {} ) => ( {
		eventDate,
		eventDateId: 7,
		enabledFeatures: { ticketing: true },
		scheduleEnabled: true,
		...overrides,
	} );
	const scheduleTab = ( context ) =>
		applyFilters( 'fairEvents.manageEvent.tabs', [], context ).find(
			( tab ) => tab.name === 'schedule'
		);

	it( 'adds the tab right after Prices', () => {
		expect( scheduleTab( ctx() ) ).toMatchObject( {
			title: 'Schedule',
			order: 22,
			isVisible: true,
			disabled: false,
		} );
	} );

	it( 'is available whether or not ticketing or the schedule is on', () => {
		expect(
			scheduleTab(
				ctx( { enabledFeatures: {}, scheduleEnabled: false } )
			).isVisible
		).toBe( true );
		expect(
			scheduleTab( ctx( { scheduleEnabled: undefined } ) ).isVisible
		).toBe( true );
	} );

	it( 'is disabled where Prices is: dates of a series and link-only events', () => {
		expect(
			scheduleTab(
				ctx( {
					eventDate: { ...eventDate, occurrence_type: 'generated' },
				} )
			).disabled
		).toBe( true );
		expect(
			scheduleTab(
				ctx( { eventDate: { ...eventDate, link_type: 'external' } } )
			).disabled
		).toBe( true );
	} );
} );

describe( 'EventSchedule', () => {
	it( 'loads the saved entries into editable fields', async () => {
		renderSchedule();

		const acro = within( await waitFor( () => entry( 'Acro' ) ) );
		expect( acro.getByLabelText( 'Start date' ) ).toHaveValue(
			'2027-05-15'
		);
		expect( acro.getByLabelText( 'Start time' ) ).toHaveValue( '10:00' );
		expect( acro.getByLabelText( 'End time' ) ).toHaveValue( '11:30' );
		expect( acro.getByLabelText( 'End date' ) ).toHaveValue( '2027-05-15' );
		expect( acro.getByLabelText( 'Title' ) ).toHaveValue( 'Acro' );

		const lunch = within( entry( 'Lunch break' ) );
		expect( lunch.getByLabelText( 'Title' ) ).toHaveValue( 'Lunch break' );
		expect( lunch.getByLabelText( 'Start time' ) ).toHaveValue( '13:00' );

		// Both item types show exactly the same three kinds of field.
		[ acro, lunch ].forEach( ( card ) => {
			[
				'Room or location',
				'Description',
				'Booking',
				'Collaborators',
			].forEach( ( label ) =>
				expect( card.queryByLabelText( label ) ).not.toBeInTheDocument()
			);
			expect( card.queryByText( /Not bookable/ ) ).toBeNull();
			expect( card.queryByText( /Contributors/ ) ).toBeNull();
		} );
		expect( screen.queryByText( 'Not bookable' ) ).toBeNull();

		expect(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		).toBeDisabled();
		expect( screen.getByText( 'No unsaved changes.' ) ).toBeInTheDocument();
	} );

	it( 'sends the whole schedule on save and reports unsaved changes meanwhile', async () => {
		const setTabDirty = jest.fn();
		renderSchedule( { setTabDirty } );
		const acro = within( await waitFor( () => entry( 'Acro' ) ) );
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'schedule', false );

		fireEvent.change( acro.getByLabelText( 'Title' ), {
			target: { value: 'Acro basics' },
		} );
		fireEvent.change( acro.getByLabelText( 'End time' ), {
			target: { value: '12:00' },
		} );
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'schedule', true );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		);

		expect( await noticeText( 'Schedule saved.' ) ).toBeInTheDocument();
		expect( lastSave() ).toMatchObject( {
			path: '/fair-events/v1/event-dates/7/schedule',
			data: {
				schedule_enabled: true,
				items: [
					{
						id: 11,
						ticket_option_id: 101,
						title: 'Acro basics',
						start_datetime: '2027-05-15 10:00:00',
						end_datetime: '2027-05-15 12:00:00',
					},
					{
						id: 12,
						ticket_option_id: null,
						title: 'Lunch break',
					},
				],
			},
		} );
		// Fields this editor no longer shows are left to the server.
		lastSave().data.items.forEach( ( saved ) => {
			expect( saved ).not.toHaveProperty( 'bookable' );
			expect( saved ).not.toHaveProperty( 'location' );
			expect( saved ).not.toHaveProperty( 'description' );
		} );
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'schedule', false );
	} );

	it( 'adds a program item that starts with the event and a workshop from Prices', async () => {
		renderSchedule();
		await waitFor( () => entry( 'Acro' ) );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add schedule item' } )
		);
		const item = within( entry( '(untitled item)' ) );
		expect( item.getByLabelText( 'Start date' ) ).toHaveValue(
			'2027-05-15'
		);
		expect( item.getByLabelText( 'Start time' ) ).toHaveValue( '09:00' );
		expect( item.getByLabelText( 'End time' ) ).toHaveValue( '10:00' );

		// Only add-ons not on the schedule yet are offered.
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add a workshop from Prices' } )
		);
		expect(
			screen.queryByRole( 'menuitem', { name: 'Acro' } )
		).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Juggling' } ) );

		const juggling = within( entry( 'Juggling' ) );
		expect( juggling.getByLabelText( 'Title' ) ).toHaveValue( 'Juggling' );
		expect( juggling.getByLabelText( 'Start time' ) ).toHaveValue(
			'09:00'
		);
	} );

	it( 'explains why no workshop can be added', async () => {
		apiFetch.mockResolvedValue( {
			...savedSchedule,
			items: [],
			options: [],
		} );
		renderSchedule();

		expect(
			await screen.findByText( /Nothing is scheduled yet/ )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Add workshop' } )
		).toHaveAttribute( 'aria-disabled', 'true' );
		expect(
			screen.getByText( /Workshops come from the add-ons in Prices/ )
		).toBeInTheDocument();
	} );

	it( 'shows which entries run in parallel without treating it as an error', async () => {
		renderSchedule();
		const lunch = within( await waitFor( () => entry( 'Lunch break' ) ) );

		fireEvent.change( lunch.getByLabelText( 'Start time' ), {
			target: { value: '11:00' },
		} );

		expect(
			lunch.getByText( 'Runs at the same time as Acro.' )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		).toBeEnabled();
	} );

	it( 'marks an invalid time next to its field and does not send the save', async () => {
		renderSchedule();
		const acro = within( await waitFor( () => entry( 'Acro' ) ) );

		fireEvent.change( acro.getByLabelText( 'End time' ), {
			target: { value: '09:30' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		);

		expect(
			acro.getByText( 'The end must be after the start.' )
		).toBeInTheDocument();
		expect(
			await noticeText( /The schedule was not saved/ )
		).toBeInTheDocument();
		expect( lastSave() ).toBeUndefined();
		expect( acro.getByLabelText( 'End time' ) ).toHaveValue( '09:30' );

		// Fixing the field clears its message.
		fireEvent.change( acro.getByLabelText( 'End time' ), {
			target: { value: '12:00' },
		} );
		expect(
			acro.queryByText( 'The end must be after the start.' )
		).not.toBeInTheDocument();
	} );

	it( 'keeps the edits and marks the field when the server refuses a save', async () => {
		renderSchedule();
		const acro = within( await waitFor( () => entry( 'Acro' ) ) );
		const reason = 'The end must be after the start.';

		fireEvent.change( acro.getByLabelText( 'Title' ), {
			target: { value: 'Edited before the refusal' },
		} );
		apiFetch.mockImplementation( ( options ) =>
			options.method === 'PUT'
				? Promise.reject( {
						code: 'schedule_invalid',
						message: 'The schedule was not saved.',
						data: {
							status: 400,
							errors: [
								{
									key: 'saved-11',
									id: 11,
									field: 'end_datetime',
									code: 'end_before_start',
									message: reason,
								},
							],
						},
					} )
				: Promise.resolve( savedSchedule )
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		);

		expect( await acro.findByText( reason ) ).toBeInTheDocument();
		expect( acro.getByLabelText( 'Title' ) ).toHaveValue(
			'Edited before the refusal'
		);
		expect(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		).toBeEnabled();
	} );

	it( 'keeps the edits when the request itself fails', async () => {
		renderSchedule();
		const lunch = within( await waitFor( () => entry( 'Lunch break' ) ) );

		fireEvent.change( lunch.getByLabelText( 'Title' ), {
			target: { value: 'Long lunch' },
		} );
		apiFetch.mockImplementation( ( options ) =>
			options.method === 'PUT'
				? Promise.reject( {} )
				: Promise.resolve( savedSchedule )
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		);

		expect(
			await noticeText( /Your changes are still here/ )
		).toBeInTheDocument();
		expect(
			within( entry( 'Long lunch' ) ).getByLabelText( 'Title' )
		).toHaveValue( 'Long lunch' );
	} );

	it( 'asks before removing a workshop and says its bookings stay', async () => {
		// A closed workshop stays closed: the restriction is on its add-on.
		apiFetch.mockResolvedValue( {
			...savedSchedule,
			items: [
				{ ...savedSchedule.items[ 0 ], bookable: false },
				savedSchedule.items[ 1 ],
			],
		} );
		renderSchedule();
		await waitFor( () => entry( 'Acro' ) );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Remove Acro' } )
		);
		const dialog = within( await screen.findByRole( 'dialog' ) );
		expect(
			dialog.getByText(
				/Its add-on in Prices and its bookings stay as they are/
			)
		).toBeInTheDocument();

		fireEvent.click(
			dialog.getByRole( 'button', { name: 'Remove from schedule' } )
		);

		await waitFor( () =>
			expect(
				screen.queryByRole( 'heading', { name: 'Acro' } )
			).not.toBeInTheDocument()
		);
		expect(
			screen.getByRole( 'heading', { name: 'Lunch break' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		).toBeEnabled();
	} );

	it( 'parks unsaved edits with the host and restores them when the tab is opened again', async () => {
		const drafts = {};
		const draftProps = {
			getTabDraft: ( name ) => drafts[ name ],
			setTabDraft: ( name, draft ) => {
				if ( draft === undefined ) {
					delete drafts[ name ];
				} else {
					drafts[ name ] = draft;
				}
			},
		};
		const first = renderSchedule( draftProps );
		const acro = within( await waitFor( () => entry( 'Acro' ) ) );
		expect( drafts.schedule ).toBeUndefined();

		fireEvent.change( acro.getByLabelText( 'Title' ), {
			target: { value: 'Garden acro' },
		} );
		await waitFor( () => expect( drafts.schedule ).toBeDefined() );

		// Switching tabs unmounts the editor; coming back mounts a new one.
		first.unmount();
		renderSchedule( draftProps );

		const restored = within(
			await waitFor( () => entry( 'Garden acro' ) )
		);
		expect( restored.getByLabelText( 'Title' ) ).toHaveValue(
			'Garden acro'
		);
		expect(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		).toBeEnabled();
	} );

	it( 'keeps reporting a parked draft as unsaved while the tab loads again (#2749)', async () => {
		const drafts = {};
		const setTabDirty = jest.fn();
		const draftProps = {
			setTabDirty,
			getTabDraft: ( name ) => drafts[ name ],
			setTabDraft: ( name, draft ) => {
				if ( draft === undefined ) {
					delete drafts[ name ];
				} else {
					drafts[ name ] = draft;
				}
			},
		};
		const first = renderSchedule( draftProps );
		const acro = within( await waitFor( () => entry( 'Acro' ) ) );
		fireEvent.change( acro.getByLabelText( 'Title' ), {
			target: { value: 'Garden acro' },
		} );
		await waitFor( () => expect( drafts.schedule ).toBeDefined() );
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'schedule', true );
		first.unmount();
		setTabDirty.mockClear();

		// The load after the tab switch has not answered yet.
		let answer;
		apiFetch.mockReturnValueOnce(
			new Promise( ( resolve ) => ( answer = resolve ) )
		);
		renderSchedule( draftProps );
		expect( screen.queryByRole( 'heading', { name: 'Garden acro' } ) ).toBe(
			null
		);
		expect( setTabDirty ).not.toHaveBeenCalledWith( 'schedule', false );

		answer( savedSchedule );
		await waitFor( () => entry( 'Garden acro' ) );
		expect( setTabDirty ).not.toHaveBeenCalledWith( 'schedule', false );
		expect( setTabDirty ).toHaveBeenLastCalledWith( 'schedule', true );
	} );

	it( 'shows a warning the server attached to an entry', async () => {
		apiFetch.mockResolvedValue( {
			...savedSchedule,
			warnings: [
				{ id: 12, message: "This entry is outside the event's dates." },
			],
		} );
		renderSchedule();

		const lunch = within( await waitFor( () => entry( 'Lunch break' ) ) );
		expect(
			lunch.getByText( "This entry is outside the event's dates." )
		).toBeInTheDocument();
	} );

	it( 'reports a failed load instead of an empty schedule', async () => {
		apiFetch.mockRejectedValue( { message: 'Event date not found.' } );
		renderSchedule();

		expect(
			await noticeText( 'Event date not found.' )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Save schedule' } )
		).not.toBeInTheDocument();
	} );
} );

describe( 'schedule switch', () => {
	const disabledSchedule = {
		...savedSchedule,
		schedule_enabled: false,
	};

	it( 'defines a program with ticketing off and no ticket options', async () => {
		apiFetch.mockImplementation( ( options ) =>
			Promise.resolve(
				options.method === 'PUT'
					? { ...savedSchedule, items: [], options: [] }
					: { ...disabledSchedule, items: [], options: [] }
			)
		);
		const onEnabledChange = jest.fn();
		renderSchedule( { onEnabledChange } );

		const toggle = await screen.findByRole( 'checkbox', {
			name: 'Schedule',
		} );
		expect( toggle ).not.toBeChecked();
		expect(
			screen.queryByRole( 'button', { name: 'Add schedule item' } )
		).not.toBeInTheDocument();

		fireEvent.click( toggle );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add schedule item' } )
		);
		fireEvent.change( screen.getByLabelText( 'Title' ), {
			target: { value: 'Opening' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		);

		await noticeText( 'Schedule saved.' );
		expect( lastSave().data ).toMatchObject( {
			schedule_enabled: true,
			items: [
				{
					ticket_option_id: null,
					title: 'Opening',
					start_datetime: '2027-05-15 09:00:00',
					end_datetime: '2027-05-15 10:00:00',
				},
			],
		} );
		expect( onEnabledChange ).toHaveBeenLastCalledWith( true );
	} );

	it( 'shows the saved entries again when the schedule is turned back on', async () => {
		apiFetch.mockImplementation( ( options ) =>
			Promise.resolve(
				options.method === 'PUT' ? savedSchedule : disabledSchedule
			)
		);
		renderSchedule();

		fireEvent.click(
			await screen.findByRole( 'checkbox', { name: 'Schedule' } )
		);
		const acro = within( entry( 'Acro' ) );
		fireEvent.change( acro.getByLabelText( 'Start time' ), {
			target: { value: '10:30' },
		} );
		fireEvent.change( acro.getByLabelText( 'End time' ), {
			target: { value: '12:00' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		);

		await noticeText( 'Schedule saved.' );
		expect( lastSave().data.items[ 0 ] ).toMatchObject( {
			id: 11,
			ticket_option_id: 101,
			title: 'Acro',
			start_datetime: '2027-05-15 10:30:00',
			end_datetime: '2027-05-15 12:00:00',
		} );
	} );

	it( 'turns the schedule off without sending its entries', async () => {
		renderSchedule();

		fireEvent.click(
			await screen.findByRole( 'checkbox', { name: 'Schedule' } )
		);
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		);

		await noticeText( 'Schedule saved.' );
		expect( lastSave().data ).toEqual( { schedule_enabled: false } );
	} );
} );

describe( 'event window and length', () => {
	const lengthOf = ( card ) => card.getByLabelText( 'Length' );
	const optionState = ( card, label ) =>
		within( lengthOf( card ) ).getByRole( 'option', { name: label } );

	it( 'limits the dates, and the times on the first and last day only', async () => {
		renderSchedule();
		const acro = within( await waitFor( () => entry( 'Acro' ) ) );

		expect( acro.getByLabelText( 'Start date' ) ).toHaveAttribute(
			'min',
			'2027-05-15'
		);
		expect( acro.getByLabelText( 'End date' ) ).toHaveAttribute(
			'max',
			'2027-05-16'
		);
		// First day: the opening time limits the start.
		expect( acro.getByLabelText( 'Start time' ) ).toHaveAttribute(
			'min',
			'09:00'
		);
		expect( acro.getByLabelText( 'Start time' ) ).not.toHaveAttribute(
			'max'
		);

		// Last day: the closing time limits the end.
		fireEvent.change( acro.getByLabelText( 'End date' ), {
			target: { value: '2027-05-16' },
		} );
		expect( acro.getByLabelText( 'End time' ) ).toHaveAttribute(
			'max',
			'18:00'
		);
		expect( acro.getByLabelText( 'End time' ) ).not.toHaveAttribute(
			'min'
		);
	} );

	it( 'sets the end from the start when a length is chosen, rolling over midnight', async () => {
		renderSchedule();
		const acro = within( await waitFor( () => entry( 'Acro' ) ) );

		fireEvent.change( acro.getByLabelText( 'Start time' ), {
			target: { value: '23:30' },
		} );
		fireEvent.change( lengthOf( acro ), { target: { value: '60' } } );

		expect( acro.getByLabelText( 'End date' ) ).toHaveValue( '2027-05-16' );
		expect( acro.getByLabelText( 'End time' ) ).toHaveValue( '00:30' );
		expect( lengthOf( acro ) ).toHaveValue( '60' );
	} );

	it( 'shows a custom length after a manual end edit, and keeps the end when the start moves', async () => {
		renderSchedule();
		const acro = within( await waitFor( () => entry( 'Acro' ) ) );
		expect( lengthOf( acro ) ).toHaveValue( '90' );

		fireEvent.change( acro.getByLabelText( 'End time' ), {
			target: { value: '11:20' },
		} );
		expect( lengthOf( acro ) ).toHaveValue( '80' );
		expect( optionState( acro, '1 hour 20 minutes' ).selected ).toBe(
			true
		);

		// Editing the start keeps the end and recalculates the length.
		fireEvent.change( acro.getByLabelText( 'Start time' ), {
			target: { value: '11:00' },
		} );
		expect( acro.getByLabelText( 'End time' ) ).toHaveValue( '11:20' );
		expect( lengthOf( acro ) ).toHaveValue( '20' );
	} );

	it( 'disables lengths that would end after the event', async () => {
		renderSchedule();
		const acro = within( await waitFor( () => entry( 'Acro' ) ) );

		fireEvent.change( acro.getByLabelText( 'Start date' ), {
			target: { value: '2027-05-16' },
		} );
		fireEvent.change( acro.getByLabelText( 'Start time' ), {
			target: { value: '17:00' },
		} );
		// 18:00 is the latest end: an hour fits, two do not.
		expect( optionState( acro, '1 hour' ) ).not.toBeDisabled();
		expect( optionState( acro, '2 hours' ) ).toBeDisabled();
	} );

	it( 'explains when no length fits, and offers none without a start', async () => {
		renderSchedule();
		const acro = within( await waitFor( () => entry( 'Acro' ) ) );
		fireEvent.change( acro.getByLabelText( 'Start date' ), {
			target: { value: '2027-05-16' },
		} );
		fireEvent.change( acro.getByLabelText( 'Start time' ), {
			target: { value: '17:55' },
		} );
		expect(
			acro.getByText( /No length fits before the event ends/ )
		).toBeInTheDocument();

		fireEvent.change( acro.getByLabelText( 'Start time' ), {
			target: { value: '' },
		} );
		expect( lengthOf( acro ) ).toBeDisabled();
		expect(
			acro.getByText( 'Enter a start date and time to choose a length.' )
		).toBeInTheDocument();
	} );

	it( 'shortens the default of a new entry to the event end', async () => {
		renderSchedule( {
			eventDate: {
				...eventDate,
				end_date: '2027-05-15',
				end_time: '09:30:00',
			},
		} );
		await waitFor( () => entry( 'Acro' ) );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add schedule item' } )
		);
		const item = within( entry( '(untitled item)' ) );
		expect( item.getByLabelText( 'End time' ) ).toHaveValue( '09:30' );
		expect( lengthOf( item ) ).toHaveValue( '30' );
	} );

	it( 'keeps a legacy row outside the window visible, marks the field, and saves once corrected', async () => {
		apiFetch.mockImplementation( ( options ) =>
			Promise.resolve(
				options.method === 'PUT'
					? savedSchedule
					: {
							...savedSchedule,
							items: [
								{
									...savedSchedule.items[ 1 ],
									start_datetime: '2027-05-16 17:00:00',
									end_datetime: '2027-05-16 19:00:00',
								},
							],
						}
			)
		);
		renderSchedule();
		const lunch = within( await waitFor( () => entry( 'Lunch break' ) ) );

		expect( lunch.getByLabelText( 'End time' ) ).toHaveValue( '19:00' );
		expect(
			lunch.getByText(
				/The end is after the event ends \(2027-05-16 18:00\)/
			)
		).toBeInTheDocument();

		// Saving as it is stops before a request, naming what to fix.
		fireEvent.change( lunch.getByLabelText( 'Title' ), {
			target: { value: 'Late lunch' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		);
		expect( lastSave() ).toBeUndefined();

		fireEvent.change( lunch.getByLabelText( 'End time' ), {
			target: { value: '18:00' },
		} );
		expect( lunch.queryByText( /after the event ends/ ) ).toBeNull();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Save schedule' } )
		);
		await noticeText( 'Schedule saved.' );
		expect( lastSave().data.items[ 0 ] ).toMatchObject( {
			id: 12,
			end_datetime: '2027-05-16 18:00:00',
		} );
	} );
} );

describe( 'without the event-images bundle (#2736)', () => {
	it( 'shows no photo controls and loads no images', async () => {
		renderSchedule();
		await screen.findByRole( 'heading', { name: 'Acro' } );
		expect(
			screen.queryByRole( 'heading', { name: 'Photos' } )
		).not.toBeInTheDocument();
		expect(
			apiFetch.mock.calls.some( ( [ options ] ) =>
				options.path.includes( '/images' )
			)
		).toBe( false );
	} );
} );
