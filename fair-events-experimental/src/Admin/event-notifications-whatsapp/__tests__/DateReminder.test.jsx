/**
 * @jest-environment jsdom
 *
 * Tests for a feed's reminder on a date (#2608): saving it with and without
 * WhatsApp, replacing the weekly reminder, its history and its list row.
 */
import '@testing-library/jest-dom';
import {
	act,
	configure,
	fireEvent,
	render,
	screen,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import FeedView from '../FeedView.js';
import { datedStatus, sendStatus } from '../dated.js';
import { feedRow } from '../rows.js';

jest.mock( '@wordpress/api-fetch' );
configure( { defaultIgnore: 'script, style, .a11y-speak-region' } );

const PATH = '/fair-events-experimental/v1/whatsapp/reminders/7/date';
const off = { enabled: false, ready: false, reason: '', destination: '' };
const ready = { ...off, enabled: true, ready: true, destination: 'a•••' };
const CHANNELS = { email: ready, whatsapp: off, telegram: off };

const PENDING = {
	id: 3,
	member_id: 1,
	member_name: 'Ana Demo',
	send_date: '2027-01-10',
	send_date_local: 'January 10, 2027',
	next_send: 'January 10, 2027 9:00 am',
	hour: 9,
	state: 'pending',
	reason: '',
	can_send: true,
	locked: false,
	template: null,
	channels: CHANNELS,
	sends: [],
};
const DONE = {
	...PENDING,
	id: 2,
	state: 'completed',
	sends: [
		{ channel: 'email', state: 'accepted', reason: '', attempts: 1 },
		{
			channel: 'telegram',
			state: 'skipped',
			reason: 'not_connected',
			attempts: 0,
		},
	],
};
const WEEKLY = {
	enabled: true,
	day_of_week: 1,
	time_of_day: '10:00',
	recipient: {
		kind: 'member',
		member_id: 1,
		name: 'Ana Demo',
		number: '+34600000501',
	},
	destination_status: 'ok',
	consent_confirmed: true,
	template: null,
};

const feed = ( overrides ) => ( {
	source_id: 7,
	name: 'Valencia',
	slug: 'valencia',
	feed_enabled: true,
	has_page: true,
	summary_url: 'https://example.test/valencia/',
	summary: { available: true, reason: null },
	dated: { pending: null, history: [] },
	...overrides,
} );

const page = ( shown, overrides ) => ( {
	whatsapp_enabled: false,
	team_members_available: true,
	team_members: [],
	today: '2027-01-05',
	notification_members: [
		{
			id: 1,
			name: 'Ana Demo',
			hour: 9,
			opted_in: true,
			channels: CHANNELS,
		},
		{ id: 2, name: 'Bea Demo', hour: 9, opted_in: false, channels: {} },
	],
	feeds: [ shown ],
	...overrides,
} );

const context = {
	drafts: { get: () => undefined, set: jest.fn(), isDirty: () => false },
	links: {
		feed: ( id ) => ( { href: `?feed=${ id }` } ),
		feedHistory: ( id ) => ( { href: `?history=${ id }` } ),
	},
	open: { list: jest.fn() },
};

let current;
let write;
async function open( data ) {
	current = data;
	apiFetch.mockImplementation( ( options ) =>
		options.method ? write( options ) : Promise.resolve( current )
	);
	await act( async () => {
		render( <FeedView feedId={ 7 } context={ context } /> );
	} );
}
const click = ( name, scope = screen ) =>
	act( async () => fireEvent.click( scope.getByRole( 'button', { name } ) ) );
const change = ( label, value ) =>
	fireEvent.change( screen.getByLabelText( label ), { target: { value } } );

beforeEach( () => {
	apiFetch.mockReset();
	write = jest.fn();
	window.fairEventsNotificationsWhatsAppData = {
		teamMembersUrl: '/members?x=1',
	};
} );

it( 'plans a reminder without WhatsApp, for a member who chose a channel', async () => {
	await open( page( feed() ) );
	expect(
		screen.queryByLabelText( 'WhatsApp template' )
	).not.toBeInTheDocument();
	const save = screen.getByRole( 'button', { name: 'Save date reminder' } );
	change( 'Remind', '2' );
	expect( save ).toBeDisabled();
	expect(
		screen.getByText( /has not turned on any channel/ )
	).toBeInTheDocument();
	change( 'Remind', '1' );
	change( 'Date', '2027-01-04' );
	expect(
		screen.getByText( 'Choose today or a later date.' )
	).toBeInTheDocument();
	change( 'Date', '2027-01-10' );
	expect(
		screen.getByText( /Sent between 09:00 and 10:00/ )
	).toBeInTheDocument();

	write.mockRejectedValueOnce( { message: 'Busy.' } );
	await click( 'Save date reminder' );
	expect( screen.getByText( 'Busy.' ) ).toBeInTheDocument();
	expect( screen.getByLabelText( 'Date' ) ).toHaveValue( '2027-01-10' );

	const saved = feed( { dated: { pending: PENDING, history: [] } } );
	current = page( saved );
	write.mockResolvedValueOnce( saved );
	await click( 'Save date reminder' );
	expect( write ).toHaveBeenLastCalledWith( {
		path: PATH,
		method: 'PUT',
		data: {
			member_id: 1,
			send_date: '2027-01-10',
			template: null,
			convert: false,
		},
	} );
	expect( screen.getByText( 'Reminder saved.' ) ).toBeInTheDocument();
	expect(
		screen.getByText(
			'Next chance to send to Ana Demo: January 10, 2027 9:00 am.'
		)
	).toBeInTheDocument();
} );

it( 'replaces an enabled weekly reminder only after confirming', async () => {
	await open(
		page( feed( { reminder: WEEKLY } ), {
			whatsapp_enabled: true,
			connection: { ready: false, whatsapp_url: '#' },
			history: [],
			retention_days: 90,
		} )
	);
	change( 'Date', '2027-01-10' );
	await click( 'Replace weekly reminder…' );
	expect( write ).not.toHaveBeenCalled();
	const dialog = screen.getByRole( 'dialog', {
		name: 'Replace weekly reminder — Valencia',
	} );
	const saved = feed( {
		reminder: { ...WEEKLY, enabled: false },
		dated: { pending: PENDING, history: [] },
	} );
	current = { ...current, feeds: [ saved ] };
	write.mockResolvedValueOnce( saved );
	await click( 'Replace weekly reminder', within( dialog ) );
	expect( write.mock.lastCall[ 0 ].data.convert ).toBe( true );
	expect(
		screen.getByText( 'Reminder saved. The weekly reminder is off.' )
	).toBeInTheDocument();
	expect(
		screen.getByLabelText( 'Send the weekly reminder' )
	).not.toBeChecked();
} );

it( 'only allows removing a reminder that started to go out', async () => {
	await open(
		page(
			feed( {
				dated: {
					pending: {
						...PENDING,
						locked: true,
						reason: 'retrying',
						sends: [
							{
								channel: 'telegram',
								state: 'retry',
								reason: 'rate_limited',
								attempts: 1,
							},
						],
					},
					history: [ DONE ],
				},
			} )
		)
	);
	expect( screen.queryByLabelText( 'Date' ) ).not.toBeInTheDocument();
	expect( screen.getByText( 'Trying again' ) ).toBeInTheDocument();
	expect(
		screen.getByRole( 'table', { name: 'History of reminders on a date' } )
	).toBeInTheDocument();
	write.mockResolvedValueOnce( feed() );
	await click( 'Remove date reminder' );
	await click(
		'Remove date reminder',
		within( screen.getByRole( 'dialog' ) )
	);
	expect( write ).toHaveBeenCalledWith( { path: PATH, method: 'DELETE' } );
} );

it( 'describes the reminder in the notification list', () => {
	const options = { remindersOn: false, ready: false, context };
	const row = feedRow(
		feed( { dated: { pending: PENDING, history: [ DONE ] } } ),
		options
	);
	expect( row ).toMatchObject( {
		audience: 'Ana Demo',
		status: { tone: 'success', label: 'Planned' },
		problem: null,
		nextSend: PENDING.next_send,
		latest: { label: 'Sent', text: 'January 10, 2027' },
		primary: { label: 'Edit' },
	} );
	expect(
		feedRow(
			feed( {
				dated: {
					pending: { ...PENDING, can_send: false },
					history: [],
				},
			} ),
			options
		)
	).toMatchObject( {
		status: { tone: 'warning' },
		problem: expect.stringContaining( 'No channel is ready' ),
	} );
} );

it( 'tells sent, unknown and refused messages apart', () => {
	const ended = ( state, ...states ) =>
		datedStatus( {
			state,
			reason: '',
			sends: states.map( ( send ) => ( { state: send } ) ),
		} ).label;
	expect( ended( 'completed', 'accepted', 'failed' ) ).toBe( 'Sent' );
	expect( ended( 'completed', 'uncertain' ) ).toBe( 'Outcome unknown' );
	expect( ended( 'completed' ) ).toBe( 'Not needed' );
	expect( ended( 'failed', 'failed' ) ).toBe( 'Not sent' );
	expect(
		sendStatus( { state: 'failed', reason: 'chat_blocked' } ).detail
	).toContain( 'blocked the bot' );
	expect(
		sendStatus( {
			state: 'accepted',
			delivery: { outcome: 'delivered' },
		} )
	).toMatchObject( { tone: 'success', label: 'Delivered' } );
} );
