/**
 * @jest-environment jsdom
 *
 * Component tests for the notices of the extra-messages list (#2825): a
 * failed load offers a retry, and a failed refresh keeps the list and the
 * result of the action before it.
 */
import '@testing-library/jest-dom';
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import ExtraMessagesList from '../ExtraMessagesList.js';

jest.mock( '@wordpress/api-fetch' );

const LIST_PATH = '/fair-audience/v1/extra-messages';
const message = ( id, content ) => ( {
	id,
	content,
	is_active: true,
	category_id: null,
	category_name: null,
} );
const MAT = message( 1, 'Bring a mat.' );
const WATER = message( 2, 'Bring water.' );

/**
 * @param {Array}         loads  List responses in order; an Error rejects.
 * @param {Object|Error=} change Response to every other request.
 */
function mockApi( loads, change = {} ) {
	apiFetch.mockImplementation( ( { method } ) => {
		const response = method ? change : loads.shift();
		return response instanceof Error
			? Promise.reject( response )
			: Promise.resolve( response );
	} );
}

const findNotice = async ( text ) =>
	(
		await screen.findByText( text, {
			selector: '.components-notice__content',
		} )
	).closest( '.components-notice' );

afterEach( () => {
	jest.clearAllMocks();
} );

describe( 'ExtraMessagesList', () => {
	it( 'shows a failed load as an error and loads on retry', async () => {
		mockApi( [ new Error( 'Server is down.' ), [ MAT ] ] );
		render( <ExtraMessagesList /> );

		const notice = await findNotice( 'Server is down.' );
		expect( notice ).toHaveClass( 'is-error' );
		expect(
			screen.queryByText( /No extra messages found/ )
		).not.toBeInTheDocument();

		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect( await screen.findByText( MAT.content ) ).toBeInTheDocument();
		expect( notice ).not.toBeInTheDocument();
		expect( screen.getByRole( 'link', { name: 'Add New' } ) ).toHaveFocus();
	} );

	it( 'keeps the list and the deletion result when the refresh fails', async () => {
		mockApi( [ [ MAT, WATER ], new Error( 'Timeout' ) ] );
		render( <ExtraMessagesList /> );

		const row = ( await screen.findByText( MAT.content ) ).closest( 'tr' );
		fireEvent.click(
			within( row ).getByRole( 'button', { name: 'Delete' } )
		);
		fireEvent.click(
			within( screen.getByRole( 'dialog' ) ).getByRole( 'button', {
				name: 'Delete message',
			} )
		);

		expect( await findNotice( 'Timeout' ) ).toHaveClass( 'is-error' );
		expect( await findNotice( 'Extra message deleted.' ) ).toHaveClass(
			'is-success'
		);
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: `${ LIST_PATH }/1`,
			method: 'DELETE',
		} );
		expect( screen.queryByText( MAT.content ) ).not.toBeInTheDocument();
		expect( screen.getByText( WATER.content ) ).toBeInTheDocument();
	} );

	it( 'shows a changed status even when the refresh fails', async () => {
		mockApi( [ [ MAT ], new Error( 'Timeout' ) ] );
		render( <ExtraMessagesList /> );

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Active' } )
		);
		await findNotice( 'Timeout' );
		expect(
			screen.getByRole( 'button', { name: 'Inactive' } )
		).toBeInTheDocument();
	} );

	it( 'keeps the status and says why when it cannot be changed', async () => {
		mockApi( [ [ MAT ] ], new Error( 'Not allowed.' ) );
		render( <ExtraMessagesList /> );

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Active' } )
		);
		expect( await findNotice( 'Not allowed.' ) ).toHaveClass( 'is-error' );
		await waitFor( () =>
			expect(
				screen.getByRole( 'button', { name: 'Active' } )
			).toBeEnabled()
		);
	} );
} );
