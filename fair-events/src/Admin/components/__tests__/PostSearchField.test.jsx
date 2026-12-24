/**
 * @jest-environment jsdom
 *
 * Tests for PostSearchField (#2834): the search never drops the selected
 * post, and a late response never restores results of a cleared search.
 */
import '@testing-library/jest-dom';
import { useState } from '@wordpress/element';
import { act, fireEvent, render, screen } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import PostSearchField from '../PostSearchField.js';

jest.mock( '@wordpress/api-fetch' );

let pending;

beforeEach( () => {
	pending = {};
	apiFetch.mockReset();
	apiFetch.mockImplementation(
		( { path } ) =>
			new Promise( ( resolve, reject ) => {
				const query = new URLSearchParams( path.split( '?' )[ 1 ] );
				pending[ query.get( 'search' ) ] = { resolve, reject };
			} )
	);
} );

function Harness() {
	const [ post, setPost ] = useState( null );
	return (
		<>
			<PostSearchField selectedPost={ post } onSelect={ setPost } />
			<output>{ post ? post.id : 'none' }</output>
		</>
	);
}

const field = () =>
	screen.getByRole( 'searchbox', { name: 'Search posts by title' } );
const type = ( value ) => fireEvent.change( field(), { target: { value } } );
const respond = ( query, posts ) =>
	act( async () => pending[ query ].resolve( posts ) );
const select = () => screen.queryByLabelText( 'Select a post' );
const labels = () =>
	Array.from( select().options ).map( ( option ) => option.textContent );
const reset = () =>
	fireEvent.click( screen.getByRole( 'button', { name: 'Reset search' } ) );

it( 'searches from two characters and shows titles decoded once', async () => {
	render( <Harness /> );
	type( 'r' );
	expect( apiFetch ).not.toHaveBeenCalled();

	type( 'ro' );
	expect( apiFetch ).toHaveBeenCalledWith( {
		path: '/wp/v2/search?search=ro&type=post&subtype=any&per_page=10',
	} );
	await respond( 'ro', [
		{ id: 7, title: 'Rock &amp; Roll' },
		{ id: 8, title: 'Roots &amp;lt; Reggae' },
	] );
	expect( labels() ).toEqual( [
		'Select...',
		'Rock & Roll',
		'Roots &lt; Reggae',
	] );
} );

it( 'keeps the selected post listed after clearing and after another search', async () => {
	render( <Harness /> );
	type( 'rock' );
	await respond( 'rock', [ { id: 7, title: 'Rock &amp; Roll' } ] );
	fireEvent.change( select(), { target: { value: '7' } } );

	reset();
	expect( field() ).toHaveValue( '' );
	expect( field() ).toHaveFocus();
	expect( select() ).toHaveValue( '7' );
	expect( labels() ).toEqual( [ 'Select...', 'Rock & Roll' ] );

	type( 'jazz' );
	await respond( 'jazz', [ { id: 9, title: 'Jazz' } ] );
	expect( labels() ).toEqual( [ 'Select...', 'Rock & Roll', 'Jazz' ] );
	expect( select() ).toHaveValue( '7' );
	expect( screen.getByRole( 'status' ) ).toHaveTextContent( '7' );

	// Choosing the empty option drops the selection.
	fireEvent.change( select(), { target: { value: '' } } );
	expect( screen.getByRole( 'status' ) ).toHaveTextContent( 'none' );
	expect( labels() ).toEqual( [ 'Select...', 'Jazz' ] );
} );

it( 'ignores a response that arrives after the search was cleared', async () => {
	render( <Harness /> );
	type( 'rock' );
	reset();
	await respond( 'rock', [ { id: 7, title: 'Rock' } ] );
	expect( select() ).not.toBeInTheDocument();
} );

it( 'ignores an earlier response that arrives after a later one', async () => {
	render( <Harness /> );
	type( 'ro' );
	type( 'rock' );
	await respond( 'rock', [ { id: 7, title: 'Rock' } ] );
	await respond( 'ro', [ { id: 8, title: 'Roots' } ] );
	expect( labels() ).toEqual( [ 'Select...', 'Rock' ] );
} );

it( 'keeps the results shown when a search fails', async () => {
	render( <Harness /> );
	type( 'ro' );
	await respond( 'ro', [ { id: 7, title: 'Rock' } ] );
	type( 'roc' );
	await act( async () => pending.roc.reject( new Error( 'Offline' ) ) );
	expect( labels() ).toEqual( [ 'Select...', 'Rock' ] );
} );
