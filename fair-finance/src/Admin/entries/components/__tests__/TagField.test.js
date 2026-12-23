/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import TagField from '../TagField.js';

const tags = [ 'catering', 'travel', 'venue' ];

/** Focus the field; Popover then positions itself asynchronously. */
const openSuggestions = ( input ) =>
	act( async () => {
		input.focus();
	} );

describe( 'TagField', () => {
	it( 'renders a text input', () => {
		render( <TagField value="" tags={ tags } onChange={ jest.fn() } /> );
		expect(
			screen.getByRole( 'textbox', { name: /tag/i } )
		).toBeInTheDocument();
	} );

	it( 'calls onChange when typing', () => {
		const onChange = jest.fn();
		render( <TagField value="" tags={ tags } onChange={ onChange } /> );
		fireEvent.change( screen.getByRole( 'textbox', { name: /tag/i } ), {
			target: { value: 'cat' },
		} );
		expect( onChange ).toHaveBeenCalledWith( 'cat' );
	} );

	it( 'shows matching suggestions when focused and value matches', async () => {
		render( <TagField value="ca" tags={ tags } onChange={ jest.fn() } /> );
		await openSuggestions(
			screen.getByRole( 'textbox', { name: /tag/i } )
		);
		expect( screen.getByText( 'catering' ) ).toBeInTheDocument();
		expect( screen.queryByText( 'travel' ) ).not.toBeInTheDocument();
	} );

	it( 'calls onChange with the suggestion value on click', async () => {
		const onChange = jest.fn();
		render( <TagField value="ca" tags={ tags } onChange={ onChange } /> );
		await openSuggestions(
			screen.getByRole( 'textbox', { name: /tag/i } )
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'catering' } ) );
		expect( onChange ).toHaveBeenCalledWith( 'catering' );
	} );

	it( 'does not show the current value as a suggestion', async () => {
		render(
			<TagField value="catering" tags={ tags } onChange={ jest.fn() } />
		);
		await openSuggestions(
			screen.getByRole( 'textbox', { name: /tag/i } )
		);
		// "catering" matches but equals value — should not appear
		expect( screen.queryByText( 'catering' ) ).not.toBeInTheDocument();
	} );

	it( 'shows no suggestions when tags list is empty', async () => {
		render( <TagField value="cat" tags={ [] } onChange={ jest.fn() } /> );
		await openSuggestions(
			screen.getByRole( 'textbox', { name: /tag/i } )
		);
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	} );

	const renderControlled = ( initial = '' ) => {
		const onChange = jest.fn();
		const Wrapper = () => {
			const [ value, setValue ] = useState( initial );
			return (
				<>
					<TagField
						value={ value }
						tags={ tags }
						onChange={ ( v ) => {
							onChange( v );
							setValue( v );
						} }
					/>
					<button type="button">Outside</button>
				</>
			);
		};
		render( <Wrapper /> );
		return {
			onChange,
			input: screen.getByRole( 'textbox', { name: /tag/i } ),
		};
	};

	it( 'keeps suggestions open while focus moves to one with the keyboard', async () => {
		const { input } = renderControlled( 'ca' );
		await openSuggestions( input );
		const suggestion = screen.getByRole( 'button', { name: 'catering' } );

		fireEvent.blur( input, { relatedTarget: suggestion } );

		expect(
			screen.getByRole( 'button', { name: 'catering' } )
		).toBeInTheDocument();
	} );

	it( 'selects a suggestion reached with Tab and returns focus to the field', async () => {
		const { input, onChange } = renderControlled( 'ca' );
		await openSuggestions( input );
		const suggestion = screen.getByRole( 'button', { name: 'catering' } );
		// Next in the DOM, so Tab goes from the input to the suggestion.
		expect(
			input.compareDocumentPosition( suggestion ) &
				Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		act( () => suggestion.focus() );

		// A native button turns Enter and Space into a click.
		expect( suggestion.tagName ).toBe( 'BUTTON' );
		expect( suggestion ).toHaveAttribute( 'type', 'button' );
		fireEvent.click( suggestion );

		expect( onChange ).toHaveBeenLastCalledWith( 'catering' );
		expect( input ).toHaveValue( 'catering' );
		expect( input ).toHaveFocus();
		expect(
			screen.queryByRole( 'button', { name: 'catering' } )
		).not.toBeInTheDocument();
	} );

	it( 'closes suggestions when focus leaves the field', async () => {
		const { input } = renderControlled( 'ca' );
		await openSuggestions( input );

		fireEvent.blur( input, {
			relatedTarget: screen.getByRole( 'button', { name: 'Outside' } ),
		} );

		expect(
			screen.queryByRole( 'button', { name: 'catering' } )
		).not.toBeInTheDocument();
	} );

	it( 'closes suggestions on Escape without letting it reach a modal', async () => {
		const onParentKeyDown = jest.fn();
		render(
			// eslint-disable-next-line jsx-a11y/no-static-element-interactions
			<div onKeyDown={ onParentKeyDown }>
				<TagField value="ca" tags={ tags } onChange={ jest.fn() } />
			</div>
		);
		const input = screen.getByRole( 'textbox', { name: /tag/i } );
		await openSuggestions( input );

		fireEvent.keyDown( input, { key: 'Escape' } );

		expect(
			screen.queryByRole( 'button', { name: 'catering' } )
		).not.toBeInTheDocument();
		expect( onParentKeyDown ).not.toHaveBeenCalled();

		// With the list closed, Escape is left for the modal to handle.
		fireEvent.keyDown( input, { key: 'Escape' } );
		expect( onParentKeyDown ).toHaveBeenCalled();
	} );

	it( 'closes suggestions on Escape from a suggestion and keeps the text', async () => {
		const { input } = renderControlled( 'ca' );
		await openSuggestions( input );
		const suggestion = screen.getByRole( 'button', { name: 'catering' } );
		act( () => suggestion.focus() );

		fireEvent.keyDown( suggestion, { key: 'Escape' } );

		expect(
			screen.queryByRole( 'button', { name: 'catering' } )
		).not.toBeInTheDocument();
		expect( input ).toHaveValue( 'ca' );
		expect( input ).toHaveFocus();
	} );

	it( 'matches text anywhere in a tag, ignoring case', async () => {
		const { input } = renderControlled( 'VE' );
		await openSuggestions( input );

		expect(
			screen.getAllByRole( 'button' ).map( ( el ) => el.textContent )
		).toEqual( [ 'travel', 'venue', 'Outside' ] );
	} );

	it( 'keeps a new tag as typed, then suggests nothing once cleared', async () => {
		const { input, onChange } = renderControlled( 'ca' );
		await openSuggestions( input );

		fireEvent.change( input, { target: { value: 'sound, light & PA' } } );
		expect( onChange ).toHaveBeenLastCalledWith( 'sound, light & PA' );
		expect( input ).toHaveValue( 'sound, light & PA' );

		fireEvent.change( input, { target: { value: '' } } );
		expect( onChange ).toHaveBeenLastCalledWith( '' );
		expect(
			screen.queryByRole( 'button', { name: 'catering' } )
		).not.toBeInTheDocument();
	} );
} );
