/**
 * @jest-environment jsdom
 *
 * Tests for the private preferences link in the team member editor (#2608).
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
import PreferencesLink from '../PreferencesLink.js';
import {
	issuePreferencesLink,
	loadPreferencesLink,
} from '../team-members-api.js';

jest.mock( '../team-members-api.js' );
configure( { defaultIgnore: 'script, style, .a11y-speak-region' } );

const channel = ( overrides ) => ( {
	enabled: false,
	ready: false,
	reason: '',
	destination: '',
	...overrides,
} );
const link = ( overrides ) => ( {
	state: 'active',
	url: 'https://example.test/?fair_notification_preferences=link#one',
	issued_on: 'December 1, 2026',
	expires_on: 'March 1, 2027',
	hour: 9,
	channels: {
		email: channel( {
			enabled: true,
			ready: true,
			destination: 'a•••@example.com',
		} ),
		whatsapp: channel(),
		telegram: channel( { enabled: true, reason: 'not_connected' } ),
	},
	...overrides,
} );

const click = ( name ) =>
	act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name } ) )
	);

async function open( state ) {
	loadPreferencesLink.mockResolvedValue( state );
	await act( async () => {
		render( <PreferencesLink memberId={ 5 } name="Ana Demo" /> );
	} );
}

const field = () => screen.getByLabelText( 'Private preferences link' );

beforeEach( () => jest.resetAllMocks() );

it( 'creates the first link without replacing one', async () => {
	await open( link( { state: 'none', url: null } ) );
	expect(
		screen.queryByLabelText( 'Private preferences link' )
	).not.toBeInTheDocument();
	issuePreferencesLink.mockResolvedValue( link() );
	await click( 'Create link' );
	expect( issuePreferencesLink ).toHaveBeenCalledWith( 5, false );
	expect( field() ).toHaveValue( link().url );
	expect( screen.getByText( /Link created/ ) ).toBeInTheDocument();
} );

it( 'shows what the member chose and what each channel needs', async () => {
	await open( link() );
	const items = screen.getAllByRole( 'listitem' );
	expect( items ).toHaveLength( 2 );
	expect( items[ 0 ] ).toHaveTextContent( 'Email Ready a•••@example.com' );
	expect( items[ 1 ] ).toHaveTextContent( /Telegram Not sending They still/ );
} );

it( 'replaces a link only after confirming, and says the old one ended', async () => {
	await open( link() );
	issuePreferencesLink.mockRejectedValueOnce( { message: 'Busy.' } );
	await click( 'Replace link' );
	expect( issuePreferencesLink ).not.toHaveBeenCalled();
	const dialog = screen.getByRole( 'dialog', {
		name: 'Replace preferences link — Ana Demo',
	} );
	const confirm = () =>
		act( async () =>
			fireEvent.click(
				within( dialog ).getByRole( 'button', { name: 'Replace link' } )
			)
		);
	await confirm();
	expect( within( dialog ).getByText( 'Busy.' ) ).toBeInTheDocument();
	expect( field() ).toHaveValue( link().url );

	issuePreferencesLink.mockResolvedValue( link( { url: 'https://new' } ) );
	await confirm();
	expect( issuePreferencesLink ).toHaveBeenLastCalledWith( 5, true );
	expect( field() ).toHaveValue( 'https://new' );
	expect(
		screen.getByText( /The old link no longer works/ )
	).toBeInTheDocument();
	expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
} );

it( 'offers a new link once the previous one expired', async () => {
	await open( link( { state: 'expired', url: null } ) );
	expect(
		screen.getByText( /stopped working on March 1, 2027/ )
	).toBeInTheDocument();
	expect(
		screen.getByRole( 'button', { name: 'Create a new link' } )
	).toBeInTheDocument();
} );

it( 'can be loaded again after a failure', async () => {
	loadPreferencesLink.mockRejectedValueOnce( {} );
	loadPreferencesLink.mockResolvedValueOnce( link() );
	await act( async () => {
		render( <PreferencesLink memberId={ 5 } name="Ana Demo" /> );
	} );
	await click( 'Try again' );
	expect( field() ).toHaveValue( link().url );
} );
