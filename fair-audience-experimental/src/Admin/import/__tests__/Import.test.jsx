/**
 * @jest-environment jsdom
 *
 * Component tests for resolving duplicate emails of an Entradium import
 * (#2835): "Skip this person" leaves that person out, can be taken back, and
 * keeps the email typed for them.
 */
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import Import from '../Import.js';

jest.mock( '@wordpress/api-fetch' );

const RESOLVE_PATH = '/fair-audience/v1/import/resolve-duplicates';

const IMPORT_RESPONSE = {
	imported: 0,
	existing_linked: 0,
	skipped: 0,
	auto_resolved: 0,
	marketing: 0,
	errors: [],
	duplicates: [
		{
			email: 'family@example.test',
			rows: [
				{ row: 2, name: 'Eli', surname: 'First' },
				{ row: 3, name: 'Fay', surname: 'Second' },
			],
		},
	],
};

function resolveCalls() {
	return apiFetch.mock.calls
		.map( ( [ args ] ) => args )
		.filter( ( args ) => args.path === RESOLVE_PATH );
}

async function importDuplicates() {
	const { container } = render( <Import /> );
	fireEvent.change( container.querySelector( '#file-input' ), {
		target: { files: [ new File( [ 'x' ], 'attendees.xlsx' ) ] },
	} );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Import' } ) );
	await screen.findByRole( 'heading', { name: 'Resolve Duplicate Emails' } );

	const [ eliSkip, faySkip ] = screen.getAllByRole( 'checkbox', {
		name: 'Skip this person',
	} );
	const [ eliEmail, fayEmail ] =
		screen.getAllByPlaceholderText( 'Enter new email' );
	return { eliSkip, faySkip, eliEmail, fayEmail };
}

const type = ( input, value ) =>
	fireEvent.change( input, { target: { value } } );

const submit = () =>
	fireEvent.click(
		screen.getByRole( 'button', { name: 'Create Participants' } )
	);

beforeEach( () => {
	apiFetch.mockImplementation( ( { path } ) => {
		if ( path === '/fair-audience/v1/import/entradium' ) {
			return Promise.resolve( IMPORT_RESPONSE );
		}
		if ( path === RESOLVE_PATH ) {
			return Promise.resolve( { imported: 1, existing_linked: 0 } );
		}
		return Promise.resolve( [] );
	} );
} );

afterEach( () => {
	jest.clearAllMocks();
} );

describe( 'Import — resolving duplicate emails', () => {
	it( 'leaves a skipped person out and sends the edited email of the other', async () => {
		const { eliSkip, faySkip, eliEmail, fayEmail } =
			await importDuplicates();
		expect( eliSkip ).not.toBeChecked();
		expect( faySkip ).not.toBeChecked();

		type( eliEmail, 'eli@example.test' );
		type( fayEmail, 'fay@example.test' );
		fireEvent.click( faySkip );
		expect( faySkip ).toBeChecked();
		expect( eliSkip ).not.toBeChecked();

		submit();
		await waitFor( () => expect( resolveCalls() ).toHaveLength( 1 ) );
		expect( resolveCalls()[ 0 ].data ).toEqual( {
			participants: [
				{
					name: 'Eli',
					surname: 'First',
					email: 'eli@example.test',
					original_email: 'family@example.test',
					row_number: 2,
					resolution_action: 'edit',
				},
			],
			filename: 'attendees.xlsx',
		} );
		await waitFor( () =>
			expect(
				screen.queryByRole( 'heading', {
					name: 'Resolve Duplicate Emails',
				} )
			).not.toBeInTheDocument()
		);
	} );

	it( 'asks for the missing emails in a warning', async () => {
		await importDuplicates();
		const warnings = Array.from(
			document.querySelectorAll( '.components-notice.is-warning' )
		).map( ( notice ) => notice.textContent );
		expect( warnings ).toContainEqual(
			expect.stringContaining(
				'The following people have duplicate email addresses.'
			)
		);
	} );

	it( 'includes a person again, with their typed email, when Skip is cleared', async () => {
		const { faySkip, fayEmail } = await importDuplicates();
		type( fayEmail, 'fay@example.test' );
		fireEvent.click( faySkip );
		fireEvent.click( faySkip );
		expect( faySkip ).not.toBeChecked();
		expect( fayEmail ).toHaveValue( 'fay@example.test' );

		submit();
		await waitFor( () => expect( resolveCalls() ).toHaveLength( 1 ) );
		expect( resolveCalls()[ 0 ].data.participants ).toEqual( [
			expect.objectContaining( {
				name: 'Fay',
				email: 'fay@example.test',
				resolution_action: 'edit',
			} ),
		] );
		await waitFor( () =>
			expect(
				screen.queryByRole( 'button', { name: 'Create Participants' } )
			).not.toBeInTheDocument()
		);
	} );

	it( 'asks for an email or another choice when everyone is skipped', async () => {
		const { eliSkip, faySkip } = await importDuplicates();
		fireEvent.click( eliSkip );
		fireEvent.click( faySkip );

		submit();
		const notice = await waitFor( () => {
			const found = document.querySelector(
				'.components-notice.is-error'
			);
			expect( found ).not.toBeNull();
			return found;
		} );
		expect( notice ).toHaveTextContent( 'No participants to create.' );
		expect( resolveCalls() ).toHaveLength( 0 );
	} );
} );
