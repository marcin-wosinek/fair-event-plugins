/**
 * @jest-environment jsdom
 *
 * Tests for connecting the Telegram bot of team notifications (#2608).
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
import TelegramSetup, { botStatus } from '../TelegramSetup.js';

jest.mock( '@wordpress/api-fetch' );
configure( { defaultIgnore: 'script, style, .a11y-speak-region' } );

const PATH = '/fair-events-experimental/v1/telegram';
const OFF = {
	connected: false,
	unreadable: false,
	bot: null,
	pairing: false,
	error: '',
	message: '',
	checked_at: null,
};
const ON = {
	...OFF,
	connected: true,
	pairing: true,
	bot: { username: 'demo_bot', name: 'Demo' },
};

const click = ( name ) =>
	act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name } ) )
	);

async function open( status ) {
	apiFetch.mockResolvedValueOnce( status );
	await act( async () => {
		render( <TelegramSetup /> );
	} );
}

beforeEach( () => apiFetch.mockReset() );

it( 'keeps the token after a refusal and forgets it once connected', async () => {
	await open( OFF );
	const token = screen.getByLabelText( 'Bot token' );
	expect( token ).toHaveAttribute( 'type', 'password' );
	expect(
		screen.getByRole( 'button', { name: 'Connect bot' } )
	).toBeDisabled();
	fireEvent.change( token, { target: { value: ' 1:abc ' } } );
	apiFetch.mockRejectedValueOnce( { message: 'Telegram refused it.' } );
	await click( 'Connect bot' );
	expect( screen.getByText( 'Telegram refused it.' ) ).toBeInTheDocument();
	expect( token ).toHaveValue( ' 1:abc ' );

	apiFetch.mockResolvedValueOnce( ON );
	await click( 'Connect bot' );
	expect( apiFetch ).toHaveBeenLastCalledWith( {
		path: PATH,
		method: 'POST',
		data: { bot_token: '1:abc' },
	} );
	expect( screen.getByText( 'Bot: Demo (@demo_bot)' ) ).toBeInTheDocument();
	expect( screen.getByLabelText( 'New bot token' ) ).toHaveValue( '' );
} );

it( 'checks the connection and explains a problem', async () => {
	await open( ON );
	apiFetch.mockResolvedValueOnce( {
		...ON,
		pairing: false,
		error: 'https_required',
		message: 'Telegram needs an HTTPS address.',
	} );
	await click( 'Check connection' );
	expect( screen.getByText( 'Needs attention' ) ).toBeInTheDocument();
	expect(
		screen.getByText( /Telegram needs an HTTPS address/ )
	).toBeInTheDocument();
} );

it( 'removes the bot after confirming', async () => {
	await open( ON );
	await click( 'Remove bot' );
	expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	apiFetch.mockResolvedValueOnce( OFF );
	const dialog = screen.getByRole( 'dialog', {
		name: 'Remove Telegram bot — @demo_bot',
	} );
	await act( async () =>
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Remove bot' } )
		)
	);
	expect( apiFetch ).toHaveBeenLastCalledWith( {
		path: PATH,
		method: 'DELETE',
	} );
	expect( screen.getByText( 'Not connected' ) ).toBeInTheDocument();
} );

it( 'tells an unreadable token from a missing one', () => {
	expect( botStatus( { ...OFF, unreadable: true } ).tone ).toBe( 'error' );
	expect( botStatus( OFF ).tone ).toBe( 'neutral' );
	expect( botStatus( ON ).tone ).toBe( 'success' );
} );
