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

test( 'a verdict is saved on its own, changed and cleared', async () => {
	apiFetch.mockResolvedValueOnce( review );
	render( <App access={ LINK } /> );
	const field = await screen.findByLabelText( 'Written feedback' );
	fireEvent.change( field, { target: { value: 'Draft stays' } } );
	expect(
		screen.queryByRole( 'button', { name: 'Clear verdict' } )
	).not.toBeInTheDocument();

	apiFetch.mockResolvedValueOnce( { asset_id: 11, reaction: 'love' } );
	await click( screen.getByRole( 'button', { name: 'Approve' } ) );
	expect(
		await screen.findByText( 'Verdict saved: Approve.' )
	).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Approve' } ) ).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	// Stored values predate the wording: Approve is still `love`.
	expect( apiFetch.mock.calls[ 1 ][ 0 ] ).toMatchObject( {
		path: '/fair-events/v1/marketing-review/invitation/assets/11/reaction',
		method: 'PUT',
		data: { reaction: 'love' },
	} );

	apiFetch.mockResolvedValueOnce( { asset_id: 11, reaction: 'dislike' } );
	await click( screen.getByRole( 'button', { name: 'Reject' } ) );
	expect( await screen.findByText( 'Verdict saved: Reject.' ) ).toBeVisible();
	expect( apiFetch.mock.calls[ 2 ][ 0 ].data ).toEqual( {
		reaction: 'dislike',
	} );

	apiFetch.mockResolvedValueOnce( { asset_id: 11, reaction: null } );
	await click( screen.getByRole( 'button', { name: 'Clear verdict' } ) );
	expect( await screen.findByText( 'Verdict cleared.' ) ).toBeVisible();
	expect( apiFetch.mock.calls[ 3 ][ 0 ].data ).toEqual( { reaction: null } );
	expect( screen.getByRole( 'button', { name: 'Reject' } ) ).toHaveAttribute(
		'aria-pressed',
		'false'
	);
	expect( field ).toHaveValue( 'Draft stays' );
} );

test( 'a failed verdict save keeps the confirmed verdict', async () => {
	apiFetch.mockResolvedValueOnce( {
		...review,
		assets: review.assets.map( ( asset ) => ( {
			...asset,
			reaction: 'love',
		} ) ),
	} );
	render( <App access={ LINK } /> );
	const approve = await screen.findByRole( 'button', { name: 'Approve' } );
	expect( approve ).toHaveAttribute( 'aria-pressed', 'true' );

	apiFetch.mockRejectedValueOnce( {} );
	await click( screen.getByRole( 'button', { name: 'Reject' } ) );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
		'Your verdict was not saved. Try again.'
	);
	expect( approve ).toHaveAttribute( 'aria-pressed', 'true' );
	expect( screen.getByRole( 'button', { name: 'Reject' } ) ).toHaveAttribute(
		'aria-pressed',
		'false'
	);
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
