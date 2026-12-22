/**
 * Shared steps for the entry and transfer editors' failed-save tests. The test
 * file mocks `@wordpress/api-fetch`.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

const TAG = 'sound & light';

/**
 * Type a tag, fail the first save and retry it.
 *
 * @param {string}   saveLabel Name of the editor's save button.
 * @param {Function} onSave    The mock passed to the editor as `onSave`.
 */
export const expectTagKeptForRetry = async ( saveLabel, onSave ) => {
	apiFetch.mockRejectedValueOnce( new Error( 'Save failed.' ) );
	const tag = screen.getByLabelText( 'Tag' );
	fireEvent.change( tag, { target: { value: TAG } } );
	const save = () =>
		fireEvent.click( screen.getByRole( 'button', { name: saveLabel } ) );

	save();
	expect( await screen.findByText( 'Save failed.' ) ).toBeInTheDocument();
	expect( onSave ).not.toHaveBeenCalled();
	expect( tag ).toHaveValue( TAG );

	save();
	await waitFor( () => expect( onSave ).toHaveBeenCalled() );
	const sentTags = apiFetch.mock.calls
		.map( ( [ options ] ) => options )
		.filter( ( { method } ) => method === 'PUT' )
		.map( ( { data } ) => data.tag );
	expect( sentTags ).toEqual( [ TAG, TAG ] );
};
