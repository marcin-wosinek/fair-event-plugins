/**
 * @jest-environment jsdom
 *
 * Linking a participant to a WordPress account (#2820): searching by name or
 * email, choosing with the keyboard, suggestions by matching email, and what
 * the edit popup saves.
 */
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import UserLinkSection from '../UserLinkSection.js';
import ParticipantEditModal from '../../components/ParticipantEditModal.js';

jest.mock( '@wordpress/api-fetch' );

const ACCOUNTS = [
	{ id: 21, name: 'Robin Sample', email: 'robin@example.test' },
	{ id: 22, name: 'Robin Sample', email: 'robin.two@example.test' },
	{ id: 23, name: 'Kim Demo', email: 'kim@example.test' },
];

const FORBIDDEN = { code: 'rest_forbidden_context', message: 'Forbidden.' };

const isUserLookup = ( { path } ) => path.startsWith( '/wp/v2/users?' );
const queryOf = ( { path } ) =>
	Object.fromEntries( new URLSearchParams( path.split( '?' )[ 1 ] ) );
const lookups = () =>
	apiFetch.mock.calls
		.map( ( [ request ] ) => request )
		.filter( isUserLookup );

/**
 * Answer account lookups; anything else gets an empty answer.
 *
 * @param {Function} [answer] `( query, request ) => accounts|Promise`; by default matches name and email.
 */
function mockAccounts(
	answer = ( { search } ) =>
		ACCOUNTS.filter( ( { name, email } ) =>
			`${ name } ${ email }`.toLowerCase().includes( search )
		)
) {
	apiFetch.mockImplementation( async ( request ) => {
		if ( isUserLookup( request ) ) {
			return answer( queryOf( request ), request );
		}
		return request.path === '/fair-audience/v1/groups' ? [] : { id: 5 };
	} );
}

function Section( { email = '', initial = null } ) {
	const [ linked, setLinked ] = useState( initial );
	return (
		<>
			<UserLinkSection
				linkedUser={ linked }
				participantEmail={ email }
				onLink={ setLinked }
				onUnlink={ () => setLinked( null ) }
			/>
			<output data-testid="linked">{ linked?.id ?? 'none' }</output>
		</>
	);
}

const linked = () => screen.getByTestId( 'linked' ).textContent;
const field = () =>
	screen.getByRole( 'combobox', { name: 'Search WordPress users' } );
const settle = () =>
	act( async () => {
		await jest.advanceTimersByTimeAsync( 300 );
	} );
const type = async ( value ) => {
	fireEvent.focus( field() );
	fireEvent.change( field(), { target: { value } } );
	await settle();
};
// The popup also holds native selects, whose options have the same role.
const options = () =>
	screen
		.queryAllByRole( 'option' )
		.filter( ( option ) => option.tagName === 'LI' );
const press = ( code ) => fireEvent.keyDown( field(), { code, key: code } );
const suggestion = () =>
	screen.queryByRole( 'button', { name: 'Link this user' } );

beforeAll( () => {
	// jsdom has no layout; the suggestion list scrolls the active option.
	window.HTMLElement.prototype.scrollIntoView = jest.fn();
} );
afterAll( () => {
	delete window.HTMLElement.prototype.scrollIntoView;
} );
beforeEach( () => {
	jest.useFakeTimers();
	mockAccounts();
} );
afterEach( () => {
	jest.useRealTimers();
	apiFetch.mockReset();
} );

describe( 'UserLinkSection search', () => {
	it.each( [
		[ 'name', 'kim d' ],
		[ 'email', 'kim@example' ],
	] )( 'finds an account by %s and links it', async ( _by, term ) => {
		render( <Section /> );
		await type( term );
		expect( queryOf( lookups()[ 0 ] ) ).toEqual( {
			_fields: 'id,name,email',
			context: 'edit',
			search: term,
		} );
		expect( options() ).toHaveLength( 1 );
		expect( options()[ 0 ] ).toHaveTextContent(
			'Kim Demokim@example.test'
		);
		fireEvent.click( options()[ 0 ] );
		expect( linked() ).toBe( '23' );
		expect(
			screen.getByText( 'Kim Demo (kim@example.test)' )
		).toBeVisible();
	} );

	it( 'links the account chosen with the keyboard and keeps the focus in the section', async () => {
		render( <Section /> );
		await type( 'robin' );
		press( 'ArrowDown' );
		press( 'Enter' );
		expect( linked() ).toBe( '22' );
		expect(
			screen.getByRole( 'group', { name: 'WordPress User' } )
		).toHaveFocus();
	} );

	it( 'waits for two characters', async () => {
		render( <Section /> );
		await type( 'k' );
		expect( lookups() ).toHaveLength( 0 );
		await type( 'ki' );
		expect( lookups() ).toHaveLength( 1 );
	} );

	it( 'reports an empty result, and Enter links nobody', async () => {
		render( <Section /> );
		await type( 'robin' );
		await type( 'nobody' );
		expect( options() ).toHaveLength( 0 );
		expect( screen.getByText( 'No items found' ) ).toBeVisible();
		press( 'Enter' );
		expect( linked() ).toBe( 'none' );
	} );

	it( 'lists an account the server matched by username', async () => {
		mockAccounts( () => [ ACCOUNTS[ 2 ] ] );
		render( <Section /> );
		await type( 'login-of-kim' );
		expect( options()[ 0 ] ).toHaveTextContent(
			/^Kim Demokim@example\.test$/
		);
	} );

	it( 'ignores the answer to an earlier term', async () => {
		let answerFirst;
		mockAccounts( ( { search } ) =>
			search === 'robin'
				? new Promise( ( resolve ) => ( answerFirst = resolve ) )
				: [ ACCOUNTS[ 2 ] ]
		);
		render( <Section /> );
		await type( 'robin' );
		await type( 'kim' );
		expect( lookups()[ 0 ].signal.aborted ).toBe( true );
		await act( async () => answerFirst( ACCOUNTS.slice( 0, 2 ) ) );
		expect( options() ).toHaveLength( 1 );
		expect( options()[ 0 ] ).toHaveTextContent( 'Kim Demo' );
	} );

	it( 'searches publicly visible names when emails are off limits', async () => {
		mockAccounts( ( { context } ) => {
			if ( context === 'edit' ) {
				throw FORBIDDEN;
			}
			return [ { id: 23, name: 'Kim Demo' } ];
		} );
		render( <Section email="kim@example.test" /> );
		await type( 'kim' );
		expect( suggestion() ).not.toBeInTheDocument();
		fireEvent.click( options()[ 0 ] );
		expect( linked() ).toBe( '23' );
		expect( screen.getByText( 'Kim Demo' ) ).toBeVisible();
		expect(
			screen.queryByText( /does not match/ )
		).not.toBeInTheDocument();
	} );

	it( 'reports a failed search without a public retry', async () => {
		mockAccounts( () => {
			throw { code: 'internal', message: 'Server unavailable.' };
		} );
		render( <Section /> );
		await type( 'kim' );
		expect(
			screen.getByText( 'Server unavailable.', {
				selector: '.components-notice__content',
			} )
		).toBeVisible();
		expect( lookups() ).toHaveLength( 1 );
	} );
} );

describe( 'UserLinkSection suggestion', () => {
	it( 'suggests the account with the same email, whatever its case', async () => {
		render( <Section email="ROBIN@Example.test" /> );
		mockAccounts( () => [ ACCOUNTS[ 1 ], ACCOUNTS[ 0 ] ] );
		await settle();
		fireEvent.click( suggestion() );
		expect( linked() ).toBe( '21' );
	} );

	it( 'follows the participant email and ignores a late answer', async () => {
		let answerFirst;
		mockAccounts( ( { search } ) =>
			search === 'robin@example.test'
				? new Promise( ( resolve ) => ( answerFirst = resolve ) )
				: ACCOUNTS.filter( ( { email } ) => email === search )
		);
		const { rerender } = render( <Section email="robin@example.test" /> );
		await settle();
		rerender( <Section email="kim@example.test" /> );
		await settle();
		expect( screen.getByText( 'Kim Demo' ) ).toBeVisible();
		await act( async () => answerFirst( [ ACCOUNTS[ 0 ] ] ) );
		expect( screen.getByText( 'Kim Demo' ) ).toBeVisible();

		rerender( <Section email="other@example.test" /> );
		expect( suggestion() ).not.toBeInTheDocument();
		await settle();
		expect( suggestion() ).not.toBeInTheDocument();
	} );

	it( 'warns about a different email, and suggests again after unlinking', async () => {
		render(
			<Section
				email="kim@example.test"
				initial={ {
					id: 21,
					display_name: 'Robin Sample',
					email: 'robin@example.test',
				} }
			/>
		);
		expect(
			screen.getByText(
				'The participant email does not match the WordPress user email.',
				{ selector: '.components-notice__content' }
			)
		).toBeVisible();
		await settle();
		expect( lookups() ).toHaveLength( 0 );

		fireEvent.click( screen.getByRole( 'button', { name: 'Unlink' } ) );
		expect( linked() ).toBe( 'none' );
		await settle();
		expect( suggestion() ).toBeVisible();
	} );
} );

describe( 'the account the edit popup saves', () => {
	const savedAccount = async ( participant, change ) => {
		render(
			<ParticipantEditModal
				isOpen
				participant={ { id: 5, name: 'Robin', ...participant } }
				onClose={ () => {} }
			/>
		);
		await settle();
		await change();
		await act( async () => {
			fireEvent.click( screen.getByRole( 'button', { name: 'Update' } ) );
		} );
		return apiFetch.mock.calls.find(
			( [ { method } ] ) => method === 'PUT'
		)[ 0 ].data.wp_user_id;
	};

	it( 'is the chosen one', async () => {
		expect(
			await savedAccount( {}, async () => {
				await type( 'kim' );
				fireEvent.click( options()[ 0 ] );
			} )
		).toBe( 23 );
	} );

	it( 'is null after unlinking', async () => {
		expect(
			await savedAccount(
				{
					wp_user_id: 21,
					wp_user: { id: 21, display_name: 'Robin Sample' },
				},
				async () =>
					fireEvent.click(
						screen.getByRole( 'button', { name: 'Unlink' } )
					)
			)
		).toBeNull();
	} );
} );
