/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from '@wordpress/element';
import MailBodyEditor from '../MailBodyEditor.js';

jest.mock( '@wordpress/api-fetch' );

const SAVED = '<p>Hello there,</p>\n<p>See you soon!</p>';

function Editor( { initial = SAVED, disabled = false } ) {
	const [ value, setValue ] = useState( initial );
	return (
		<MailBodyEditor
			value={ value }
			onChange={ setValue }
			disabled={ disabled }
		/>
	);
}

const body = () => screen.getByRole( 'textbox', { name: 'Body' } );

/** Click a button and let the caret be restored on the next frame. */
const insert = async ( name ) => {
	// The click renders the new text first, as in a browser.
	fireEvent.click( screen.getByRole( 'button', { name } ) );
	await act(
		() => new Promise( ( resolve ) => requestAnimationFrame( resolve ) )
	);
};

describe( 'MailBodyEditor', () => {
	it( 'shows saved HTML and keeps multiline edits unchanged', () => {
		render( <Editor /> );
		expect( body() ).toHaveValue( SAVED );

		const edited = `${ SAVED }\n\n<p>Bring a <strong>friend</strong></p>`;
		fireEvent.change( body(), { target: { value: edited } } );
		expect( body() ).toHaveValue( edited );
	} );

	it( 'inserts a token at the cursor and leaves the cursor after it', async () => {
		render( <Editor /> );
		const caret = '<p>Hello '.length;
		body().setSelectionRange( caret, caret );

		await insert( 'Name' );

		expect( body() ).toHaveValue(
			'<p>Hello {participant_name}there,</p>\n<p>See you soon!</p>'
		);
		expect( body() ).toHaveFocus();
		expect( body().selectionStart ).toBe(
			caret + '{participant_name}'.length
		);
		expect( body().selectionEnd ).toBe( body().selectionStart );
	} );

	it( 'replaces the selection with a token', async () => {
		render( <Editor /> );
		const start = SAVED.indexOf( 'there' );
		body().setSelectionRange( start, start + 'there'.length );

		await insert( 'Name' );

		expect( body() ).toHaveValue(
			SAVED.replace( 'there', '{participant_name}' )
		);
	} );

	it( 'wraps the selected text in the event page link', async () => {
		render( <Editor /> );
		const start = SAVED.indexOf( 'See you soon' );
		body().setSelectionRange( start, start + 'See you soon'.length );

		await insert( 'Insert event page link' );

		expect( body() ).toHaveValue(
			SAVED.replace(
				'See you soon',
				'<a href="{event_page_url}">See you soon</a>'
			)
		);
	} );

	it( 'disables the text and the insert buttons while saving', () => {
		render( <Editor disabled /> );
		expect( body() ).toBeDisabled();
		expect( screen.getByRole( 'button', { name: 'Name' } ) ).toBeDisabled();
	} );
} );
