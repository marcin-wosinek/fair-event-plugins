/**
 * @jest-environment jsdom
 *
 * Tests for the design feedback page (#2631): loading through a link,
 * downloads of the exact version, independent comment and reaction
 * submissions with confirmation, text kept and the same submission key
 * reused after a failure, and the inactive-link error.
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	fireEvent,
	waitFor,
	act,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import App from '../App.js';

jest.mock( '@wordpress/api-fetch' );

const LINK = { type: 'link', token: 'tok_123456789012345678901' };

const review = {
	access: 'link',
	event: { event_date_id: 7, title: 'Summer Dance Night' },
	reviewer: { id: 3, name: 'Maya', surname: 'Lindqvist' },
	assets: [
		{
			id: 11,
			label: 'Poster',
			text: '',
			text_format: 'plain',
			image: {
				url: 'http://localhost/poster-v2.png',
				mime_type: 'image/png',
				alt: null,
				filename: 'poster-v2.png',
			},
			source: {
				url: 'http://localhost/poster-v2.svg',
				filename: 'poster-v2.svg',
			},
			reaction: null,
			comments: [],
		},
	],
};

const click = async ( element ) => {
	await act( async () => {
		fireEvent.click( element );
	} );
};

beforeEach( () => {
	apiFetch.mockReset();
} );

test( 'shows the version with its downloads and the reviewer', async () => {
	apiFetch.mockResolvedValueOnce( review );
	render( <App access={ LINK } /> );
	expect( await screen.findByText( 'poster-v2.png' ) ).toBeInTheDocument();
	expect( apiFetch ).toHaveBeenCalledWith( {
		path: '/fair-events/v1/marketing-review/invitation',
		headers: { 'X-Fair-Marketing-Review-Token': LINK.token },
	} );
	expect( screen.getByText( /Reviewing as Maya Lindqvist/ ) ).toBeVisible();
	expect(
		screen.getByRole( 'link', { name: 'Download PNG' } )
	).toHaveAttribute( 'href', 'http://localhost/poster-v2.png' );
	expect(
		screen.getByRole( 'link', { name: 'Download SVG source' } )
	).toHaveAttribute( 'download', 'poster-v2.svg' );
} );

test( 'keeps typed text after a failure and retries with the same key', async () => {
	apiFetch.mockResolvedValueOnce( review );
	render( <App access={ LINK } /> );
	const field = await screen.findByLabelText( 'Written feedback' );
	fireEvent.change( field, { target: { value: 'Bigger title' } } );

	apiFetch.mockRejectedValueOnce( { message: 'Network down' } );
	await click( screen.getByRole( 'button', { name: 'Send feedback' } ) );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
		'Network down'
	);
	expect( field ).toHaveValue( 'Bigger title' );
	const firstKey = apiFetch.mock.calls[ 1 ][ 0 ].data.submission_key;

	apiFetch.mockResolvedValueOnce( {
		id: 5,
		body: 'Bigger title',
		submission_key: firstKey,
	} );
	await click( screen.getByRole( 'button', { name: 'Send feedback' } ) );
	expect(
		await screen.findByText( 'Thanks — your feedback was sent.' )
	).toBeInTheDocument();
	expect( apiFetch.mock.calls[ 2 ][ 0 ] ).toMatchObject( {
		path: '/fair-events/v1/marketing-review/invitation/assets/11/comments',
		method: 'POST',
		data: { body: 'Bigger title', submission_key: firstKey },
	} );
	expect( field ).toHaveValue( '' );
	expect( screen.getByText( 'Bigger title' ) ).toBeInTheDocument();
} );

test( 'a reaction is saved on its own and confirmed', async () => {
	apiFetch.mockResolvedValueOnce( review );
	render( <App access={ LINK } /> );
	const field = await screen.findByLabelText( 'Written feedback' );
	fireEvent.change( field, { target: { value: 'Draft stays' } } );

	apiFetch.mockResolvedValueOnce( { asset_id: 11, reaction: 'love' } );
	await click( screen.getByRole( 'button', { name: 'I love it' } ) );
	await waitFor( () =>
		expect(
			screen.getByRole( 'button', { name: 'I love it' } )
		).toHaveAttribute( 'aria-pressed', 'true' )
	);
	expect( screen.getByText( 'Reaction saved: I love it.' ) ).toBeVisible();
	expect( apiFetch.mock.calls[ 1 ][ 0 ] ).toMatchObject( {
		method: 'PUT',
		data: { reaction: 'love' },
	} );
	expect( field ).toHaveValue( 'Draft stays' );
} );

test( 'an inactive link shows the server message', async () => {
	apiFetch.mockRejectedValueOnce( {
		code: 'marketing_review_link_inactive',
		message: 'This review link is no longer active.',
	} );
	render( <App access={ LINK } /> );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
		'This review link is no longer active.'
	);
} );

test( 'a link without a token asks for the full link', async () => {
	render( <App access={ { type: 'link', token: '' } } /> );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
		'incomplete'
	);
	expect( apiFetch ).not.toHaveBeenCalled();
} );
