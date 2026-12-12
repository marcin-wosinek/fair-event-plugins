/**
 * @jest-environment jsdom
 *
 * Tests for design feedback requests in the Marketing tab (#2631):
 * choosing exact versions (named by file) and team members, the links shown
 * once after creation, a failed creation keeping the selection, revoking a
 * link named by person, and feedback shown beside each version with who
 * sent it.
 */
import '@testing-library/jest-dom';
import {
	render,
	screen,
	fireEvent,
	act,
	within,
	waitFor,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import ReviewRequests, { AssetFeedback } from '../ReviewRequests.js';
import { feedbackByAsset, requestBlocker, toggleId } from '../reviewsModel.js';

jest.mock( '@wordpress/api-fetch' );

const MAYA = { id: 3, name: 'Maya', surname: 'Lindqvist' };
const JONAS = { id: 4, name: 'Jonas', surname: 'Berg' };

const version = ( id, filename ) => ( {
	id,
	label: 'Poster',
	image: { available: true, url: `http://x/${ filename }`, filename },
	source: null,
} );

const ASSETS = [
	version( 11, 'poster-v1.png' ),
	version( 12, 'poster-v2.png' ),
];

const reviewsHook = ( data, overrides = {} ) => ( {
	data,
	assets: ASSETS,
	loading: false,
	error: null,
	reload: jest.fn(),
	...overrides,
} );

const options = { team: { available: true, members: [ MAYA, JONAS ] } };

const click = async ( element ) => {
	await act( async () => {
		fireEvent.click( element );
	} );
};

beforeEach( () => apiFetch.mockReset() );

test( 'creates a request for exact versions and shows each link once', async () => {
	const reviews = reviewsHook( { reviews: [], feedback: [] } );
	render(
		<ReviewRequests
			eventDateId={ 7 }
			options={ options }
			reviews={ reviews }
		/>
	);
	await click( screen.getByRole( 'button', { name: 'Request feedback' } ) );
	const dialog = screen.getByRole( 'dialog' );
	const create = within( dialog ).getByRole( 'button', {
		name: 'Create links',
	} );
	expect( create ).toHaveAttribute( 'aria-disabled', 'true' );
	expect(
		within( dialog ).getByText( 'Select at least one asset version.' )
	).toBeVisible();

	fireEvent.click(
		within( dialog ).getByLabelText( 'Poster (poster-v2.png)' )
	);
	fireEvent.click( within( dialog ).getByLabelText( 'Maya Lindqvist' ) );

	apiFetch.mockRejectedValueOnce( { message: 'Server busy' } );
	await click( create );
	expect( within( dialog ).getByText( 'Server busy' ) ).toBeVisible();
	expect(
		within( dialog ).getByLabelText( 'Poster (poster-v2.png)' )
	).toBeChecked();

	apiFetch.mockResolvedValueOnce( {
		review: { id: 1 },
		links: [
			{
				invitation_id: 9,
				member_id: 3,
				member: MAYA,
				url: 'http://x/?fair_marketing_review=link#secret',
			},
		],
	} );
	await click( create );
	expect( apiFetch ).toHaveBeenLastCalledWith( {
		path: '/fair-events/v1/event-dates/7/marketing-reviews',
		method: 'POST',
		data: { asset_ids: [ 12 ], member_ids: [ 3 ] },
	} );
	expect(
		within( dialog ).getByRole( 'button', {
			name: /Copy link for Maya Lindqvist/,
		} )
	).toBeInTheDocument();
	expect( reviews.reload ).toHaveBeenCalled();
} );

test( 'revokes a link after a confirmation that names the person', async () => {
	const reviews = reviewsHook( {
		reviews: [
			{
				id: 1,
				created_at: '2026-12-06T10:00:00Z',
				asset_ids: [ 12 ],
				invitations: [
					{
						id: 9,
						member_id: 3,
						member: MAYA,
						on_team: true,
						active: true,
					},
				],
			},
		],
		feedback: [],
	} );
	render(
		<ReviewRequests
			eventDateId={ 7 }
			options={ options }
			reviews={ reviews }
		/>
	);
	expect(
		screen.getByText( 'Version: Poster (poster-v2.png)' )
	).toBeVisible();
	await click(
		screen.getByRole( 'button', {
			name: 'Revoke the link for Maya Lindqvist',
		} )
	);
	const dialog = screen.getByRole( 'dialog' );
	expect( dialog ).toHaveTextContent( 'Revoke review link — Maya Lindqvist' );
	apiFetch.mockResolvedValueOnce( { invitation_id: 9, active: false } );
	await click(
		within( dialog ).getByRole( 'button', { name: 'Revoke link' } )
	);
	expect( apiFetch ).toHaveBeenCalledWith( {
		path: '/fair-events/v1/event-dates/7/marketing-reviews/invitations/9/revoke',
		method: 'POST',
	} );
	await waitFor( () =>
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
	);
	expect( reviews.reload ).toHaveBeenCalled();
} );

test( 'shows verdicts by name, their counts, and comments on a version', () => {
	const feedback = feedbackByAsset( {
		feedback: [
			{
				asset_id: 12,
				reactions: [
					{ member_id: 3, member: MAYA, reaction: 'dislike' },
					{ member_id: 4, member: JONAS, reaction: 'love' },
				],
				comments: [
					{
						id: 1,
						member_id: 4,
						member: JONAS,
						body: 'Make the date bigger',
						created_at: '2026-12-06T10:00:00Z',
					},
				],
			},
		],
	} );
	render( <AssetFeedback feedback={ feedback[ 12 ] } /> );
	// Stored reactions show as the agreed verdicts.
	expect( screen.getByText( 'Maya Lindqvist: Reject' ) ).toBeVisible();
	expect( screen.getByText( 'Jonas Berg: Approve' ) ).toBeVisible();
	expect( screen.getByText( '1 approval' ) ).toBeVisible();
	expect( screen.getByText( '1 rejection' ) ).toBeVisible();
	expect(
		screen.queryByText( /love it|Please don/ )
	).not.toBeInTheDocument();
	expect( screen.getByText( 'Jonas Berg' ) ).toBeVisible();
	expect( screen.getByText( 'Make the date bigger' ) ).toBeVisible();
	expect( feedback[ 11 ] ).toBeUndefined();
} );

test( 'selection helpers', () => {
	expect( toggleId( [ 1, 2 ], 3, true ) ).toEqual( [ 1, 2, 3 ] );
	expect( toggleId( [ 1, 2 ], 1, false ) ).toEqual( [ 2 ] );
	const messages = { assets: 'a', members: 'm' };
	expect(
		requestBlocker( { assetIds: [], memberIds: [ 1 ] }, messages )
	).toBe( 'a' );
	expect(
		requestBlocker( { assetIds: [ 1 ], memberIds: [] }, messages )
	).toBe( 'm' );
	expect(
		requestBlocker( { assetIds: [ 1 ], memberIds: [ 1 ] }, messages )
	).toBeNull();
} );
