/**
 * @jest-environment jsdom
 *
 * Tests for the marketing feedback page (#2631, revisions since #2733):
 * loading through a link, downloads of the exact revision's files (single
 * image, ordered frames, video with stills), independent comment and
 * verdict submissions with confirmation, text kept and the same submission
 * key reused after a failure, and the inactive-link error.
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
	revisions: [
		{
			id: 11,
			deliverable: { id: 4, kind: 'image', label: 'Poster', format: '' },
			alternative: { id: 5, label: '', position: 1, count: 1 },
			number: 2,
			latest: true,
			text: '',
			text_format: 'plain',
			media: [
				{
					role: 'image',
					available: true,
					url: 'http://localhost/poster-v2.png',
					mime_type: 'image/png',
					alt: null,
					filename: 'poster-v2.png',
					source: {
						url: 'http://localhost/poster-v2.svg',
						filename: 'poster-v2.svg',
					},
				},
			],
			verdict: null,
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

test( 'shows the revision with its downloads and the reviewer', async () => {
	apiFetch.mockResolvedValueOnce( review );
	render( <App access={ LINK } /> );
	expect( await screen.findByText( 'poster-v2.png' ) ).toBeInTheDocument();
	expect( apiFetch ).toHaveBeenCalledWith( {
		path: '/fair-events/v1/marketing-review/invitation',
		headers: { 'X-Fair-Marketing-Review-Token': LINK.token },
	} );
	expect( screen.getByText( /Reviewing as Maya Lindqvist/ ) ).toBeVisible();
	expect( screen.getByText( 'Revision 2' ) ).toBeVisible();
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
		path: '/fair-events/v1/marketing-review/invitation/revisions/11/comments',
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

	apiFetch.mockResolvedValueOnce( { revision_id: 11, verdict: 'approve' } );
	await click( screen.getByRole( 'button', { name: 'Approve' } ) );
	expect(
		await screen.findByText( 'Verdict saved: Approve.' )
	).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Approve' } ) ).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	expect( apiFetch.mock.calls[ 1 ][ 0 ] ).toMatchObject( {
		path: '/fair-events/v1/marketing-review/invitation/revisions/11/verdict',
		method: 'PUT',
		data: { verdict: 'approve' },
	} );

	apiFetch.mockResolvedValueOnce( { revision_id: 11, verdict: 'reject' } );
	await click( screen.getByRole( 'button', { name: 'Reject' } ) );
	expect( await screen.findByText( 'Verdict saved: Reject.' ) ).toBeVisible();
	expect( apiFetch.mock.calls[ 2 ][ 0 ].data ).toEqual( {
		verdict: 'reject',
	} );

	apiFetch.mockResolvedValueOnce( { revision_id: 11, verdict: null } );
	await click( screen.getByRole( 'button', { name: 'Clear verdict' } ) );
	expect( await screen.findByText( 'Verdict cleared.' ) ).toBeVisible();
	expect( apiFetch.mock.calls[ 3 ][ 0 ].data ).toEqual( { verdict: null } );
	expect( screen.getByRole( 'button', { name: 'Reject' } ) ).toHaveAttribute(
		'aria-pressed',
		'false'
	);
	expect( field ).toHaveValue( 'Draft stays' );
} );

test( 'a failed verdict save keeps the confirmed verdict', async () => {
	apiFetch.mockResolvedValueOnce( {
		...review,
		revisions: review.revisions.map( ( revision ) => ( {
			...revision,
			verdict: 'approve',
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

test( 'frames and a video with stills are shown in order with an earlier revision named', async () => {
	const file = ( name, mime = 'image/png' ) => ( {
		available: true,
		url: `http://localhost/${ name }`,
		mime_type: mime,
		alt: null,
		filename: name,
		source: null,
	} );
	apiFetch.mockResolvedValueOnce( {
		...review,
		revisions: [
			{
				...review.revisions[ 0 ],
				id: 21,
				deliverable: { id: 6, kind: 'frames', label: 'Story' },
				alternative: { id: 7, label: 'Bold', position: 2, count: 2 },
				number: 1,
				latest: false,
				media: [
					{ role: 'frame', ...file( 'one.png' ) },
					{ role: 'frame', ...file( 'two.png' ) },
				],
			},
			{
				...review.revisions[ 0 ],
				id: 22,
				deliverable: { id: 8, kind: 'video', label: 'Teaser' },
				media: [
					{ role: 'video', ...file( 'teaser.mp4', 'video/mp4' ) },
					{ role: 'still', ...file( 'still.png' ) },
					{ role: 'still', available: false },
				],
			},
		],
	} );
	render( <App access={ LINK } /> );
	expect(
		await screen.findByText( 'Bold · Revision 1 (a newer revision exists)' )
	).toBeVisible();
	expect( screen.getByText( 'Frame 1' ) ).toBeVisible();
	expect( screen.getByText( 'Frame 2' ) ).toBeVisible();
	expect(
		screen.getByRole( 'link', { name: 'Download video' } )
	).toHaveAttribute( 'href', 'http://localhost/teaser.mp4' );
	expect( screen.getByText( 'Still 1' ) ).toBeVisible();
	expect(
		screen.getByText( 'Still 2: this file is no longer available.' )
	).toBeVisible();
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
