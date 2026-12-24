/**
 * @jest-environment jsdom
 *
 * Tests for the team member's notification preferences page (#2608).
 */
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import App from '../App.js';
import { tokenFromHash } from '../model.js';

jest.mock( '@wordpress/api-fetch' );

const PATH = '/fair-events-experimental/v1/notification-preferences';
const HEADERS = { 'X-Fair-Notification-Preferences-Token': 'secret' };

function answer( channels = {}, overrides = {} ) {
	const base = { enabled: false, ready: false, reason: '', destination: '' };
	return {
		name: 'Ana',
		site: 'Demo Events',
		hour: 9,
		timezone: 'Europe/Madrid',
		expires_on: 'March 1, 2027',
		channels: {
			email: { ...base, destination: 'a•••@example.com' },
			whatsapp: {
				...base,
				reason: 'needs_consent',
				destination: '+34 ••• 501',
				consent_key: 'key',
				sender: 'Demo Sender',
				...channels.whatsapp,
			},
			telegram: {
				...base,
				reason: 'not_connected',
				connectable: true,
				bot: '@demo_bot',
				candidate: null,
				...channels.telegram,
			},
		},
		...overrides,
	};
}

const box = ( name ) => screen.getByRole( 'checkbox', { name } );
const click = ( name ) =>
	act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name } ) )
	);

async function open( data = answer() ) {
	apiFetch.mockResolvedValueOnce( data );
	await act( async () => {
		render( <App token="secret" /> );
	} );
}

beforeEach( () => apiFetch.mockReset() );

it( 'starts with every channel off at nine, and saves the choices', async () => {
	await open();
	expect( apiFetch ).toHaveBeenCalledWith( {
		path: PATH,
		method: 'GET',
		headers: HEADERS,
	} );
	for ( const name of [ 'Email', 'WhatsApp', 'Telegram' ] ) {
		expect( box( name ) ).not.toBeChecked();
	}
	expect( screen.getByLabelText( 'When to remind me' ) ).toHaveValue( '9' );
	expect( screen.getByText( 'Time zone: Europe/Madrid' ) ).toBeVisible();

	fireEvent.click( box( 'Email' ) );
	fireEvent.change( screen.getByLabelText( 'When to remind me' ), {
		target: { value: '17' },
	} );
	expect( screen.getByText( 'Unsaved changes' ) ).toBeInTheDocument();

	// A failed save keeps what was chosen.
	apiFetch.mockRejectedValueOnce( { message: 'Try later.' } );
	await click( 'Save preferences' );
	expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Try later.' );
	expect( box( 'Email' ) ).toBeChecked();

	const saved = answer( {}, { hour: 17 } );
	saved.channels.email.enabled = true;
	apiFetch.mockResolvedValueOnce( saved );
	await click( 'Save preferences' );
	expect( apiFetch ).toHaveBeenLastCalledWith( {
		path: PATH,
		method: 'PUT',
		headers: HEADERS,
		data: {
			email: true,
			whatsapp: false,
			telegram: false,
			hour: 17,
			whatsapp_consent: '',
		},
	} );
	expect( screen.getByRole( 'status' ) ).toHaveTextContent(
		'Your preferences are saved.'
	);
	expect( screen.queryByText( 'Unsaved changes' ) ).not.toBeInTheDocument();
} );

it( 'sends WhatsApp consent only when it was ticked now', async () => {
	await open( answer( { whatsapp: { enabled: true } } ) );
	const consent = box( /I agree to get reminders.*from Demo Sender/ );
	expect( consent ).not.toBeChecked();
	apiFetch.mockResolvedValue( answer( { whatsapp: { enabled: true } } ) );
	await click( 'Save preferences' );
	expect( apiFetch.mock.lastCall[ 0 ].data.whatsapp_consent ).toBe( '' );
	fireEvent.click( box( /I agree/ ) );
	await click( 'Save preferences' );
	expect( apiFetch.mock.lastCall[ 0 ].data.whatsapp_consent ).toBe( 'key' );
} );

it( 'connects a Telegram account only after confirming it', async () => {
	await open();
	fireEvent.click( box( 'Telegram' ) );
	expect(
		screen.getByText( /until you connect your account/ )
	).toBeInTheDocument();
	apiFetch.mockResolvedValueOnce( {
		url: 'https://t.me/demo_bot?start=abc',
		minutes: 15,
	} );
	await click( 'Connect Telegram' );
	expect(
		screen.getByRole( 'link', { name: 'Open @demo_bot in Telegram' } )
	).toHaveAttribute( 'href', 'https://t.me/demo_bot?start=abc' );

	apiFetch.mockResolvedValueOnce( answer() );
	await click( 'I pressed Start' );
	expect( screen.getByRole( 'status' ) ).toHaveTextContent(
		/has not told us/
	);
	const candidate = { key: 'cand', label: 'Ana Demo (@ana)' };
	apiFetch.mockResolvedValueOnce( answer( { telegram: { candidate } } ) );
	await click( 'I pressed Start' );
	expect( screen.getByText( 'Ana Demo (@ana)' ) ).toBeInTheDocument();
	// The unsaved choice survives all of this.
	expect( box( 'Telegram' ) ).toBeChecked();

	apiFetch.mockResolvedValueOnce(
		answer( { telegram: { destination: 'Ana Demo (@ana)' } } )
	);
	await click( 'Yes, use this account' );
	expect( apiFetch ).toHaveBeenLastCalledWith(
		expect.objectContaining( {
			path: `${ PATH }/telegram/confirm`,
			data: { candidate: 'cand' },
		} )
	);
	expect( screen.getByRole( 'status' ) ).toHaveTextContent(
		/Tick Telegram and save/
	);
} );

it( 'shows nothing personal once the link stops working', async () => {
	await open();
	apiFetch.mockRejectedValueOnce( {
		code: 'invalid_preferences_link',
		message: 'This link no longer works.',
	} );
	await click( 'Save preferences' );
	expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
		'This link no longer works.'
	);
	expect( screen.queryByText( /Ana|example.com/ ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
} );

it( 'asks for nothing without a token', async () => {
	await act( async () => {
		render( <App token="" /> );
	} );
	expect( apiFetch ).not.toHaveBeenCalled();
	expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
		/This link does not work/
	);
	expect( tokenFromHash( '#a%2Bb' ) ).toBe( 'a+b' );
	expect( tokenFromHash( '#%' ) ).toBe( '' );
} );
