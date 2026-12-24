/**
 * @jest-environment jsdom
 *
 * Component tests for the notices of the extra-message editor (#2825): a
 * message that fails to load offers a retry instead of an empty form that
 * would create a second message, and a failed save keeps what was entered,
 * including the TinyMCE content.
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import EditExtraMessage from '../EditExtraMessage.js';

jest.mock( '@wordpress/api-fetch' );

const MESSAGE_PATH = '/fair-audience/v1/extra-messages/4';
const MESSAGE = {
	id: 4,
	content: '<p>Bring a mat.</p>',
	is_active: true,
	category_id: null,
};

/**
 * @param {Object} responses      Responses of the message's own route, in
 *                                order; an Error rejects.
 * @param {Array}  responses.load Answers to GET.
 * @param {Array}  responses.save Answers to PUT.
 */
function mockApi( { load, save = [] } ) {
	apiFetch.mockImplementation( ( { path, method } ) => {
		if ( path !== MESSAGE_PATH ) {
			return Promise.resolve( [] );
		}
		const response = ( method === 'PUT' ? save : load ).shift();
		return response instanceof Error
			? Promise.reject( response )
			: Promise.resolve( response );
	} );
}

const writes = () =>
	apiFetch.mock.calls
		.map( ( [ args ] ) => args )
		.filter( ( { method } ) => method );

const findNotice = ( text ) =>
	screen.findByText( text, { selector: '.components-notice__content' } );

let editorContent;

beforeEach( () => {
	window.history.pushState(
		{},
		'',
		'/wp-admin/admin.php?page=fair-audience-edit-extra-message&message_id=4'
	);
	editorContent = MESSAGE.content;
	window.wp = { editor: { initialize: jest.fn(), remove: jest.fn() } };
	window.tinymce = { get: () => ( { getContent: () => editorContent } ) };
} );

afterEach( () => {
	delete window.wp;
	delete window.tinymce;
	jest.clearAllMocks();
} );

describe( 'EditExtraMessage', () => {
	it( 'offers a retry, not an empty form, when the message cannot be loaded', async () => {
		mockApi( { load: [ new Error( 'Server is down.' ), MESSAGE ] } );
		render( <EditExtraMessage /> );

		const notice = ( await findNotice( 'Server is down.' ) ).closest(
			'.components-notice'
		);
		expect( notice ).toHaveClass( 'is-error' );
		const heading = screen.getByRole( 'heading', {
			name: 'Edit Extra Message',
		} );
		expect( screen.queryByLabelText( 'Content' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /Create|Update/ } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: 'Back to extra messages' } )
		).toHaveAttribute(
			'href',
			'admin.php?page=fair-audience-extra-messages'
		);
		expect( window.wp.editor.initialize ).not.toHaveBeenCalled();

		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect( await screen.findByLabelText( 'Content' ) ).toHaveValue(
			MESSAGE.content
		);
		expect( heading ).toHaveFocus();
		expect( notice ).not.toBeInTheDocument();
		expect( window.wp.editor.initialize ).toHaveBeenCalledTimes( 1 );
		expect( writes() ).toEqual( [] );
	} );

	it( 'keeps the editor and settings after a failed save and saves on retry', async () => {
		mockApi( {
			load: [ MESSAGE ],
			// The second stays pending: jsdom cannot follow the redirect.
			save: [ new Error( 'Could not save.' ), { then: () => {} } ],
		} );
		render( <EditExtraMessage /> );

		const active = await screen.findByLabelText( 'Active' );
		fireEvent.click( active );
		editorContent = '<p>Bring two mats.</p>';
		const save = screen.getByRole( 'button', { name: 'Update Message' } );
		fireEvent.click( save );

		const notice = await findNotice( 'Could not save.' );
		expect( notice.closest( '.components-notice' ) ).toHaveClass(
			'is-error'
		);
		expect( active ).not.toBeChecked();
		expect( window.wp.editor.remove ).not.toHaveBeenCalled();

		fireEvent.click( save );
		await waitFor( () => expect( writes() ).toHaveLength( 2 ) );
		expect( notice ).not.toBeInTheDocument();
		expect( writes()[ 1 ] ).toEqual( {
			path: MESSAGE_PATH,
			method: 'PUT',
			data: {
				content: '<p>Bring two mats.</p>',
				is_active: false,
				category_id: null,
			},
		} );
	} );
} );
