/**
 * @jest-environment jsdom
 *
 * Tests for feedback requests in the Marketing tab (#2631, revisions since
 * #2733): choosing the latest revision of each alternative (named by
 * deliverable, alternative and number) and team members, the links shown
 * once after creation, a failed creation keeping the selection, earlier
 * revisions named in existing requests, and revoking a link named by
 * person. Occasions (#2745): signed-in requests to members with a linked
 * account, the review page link, removing access, and the owners' paths.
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
import ReviewRequests from '../ReviewRequests.js';
import {
	reviewableRevisions,
	requestBlocker,
	toggleId,
} from '../reviewsModel.js';
import { revisionName } from '../ReviewRequests.js';
import { eventDateOwner, isOccasion, occasionOwner } from '../owner.js';

jest.mock( '@wordpress/api-fetch' );

const MAYA = { id: 3, name: 'Maya', surname: 'Lindqvist' };
const JONAS = { id: 4, name: 'Jonas', surname: 'Berg' };

const revision = ( id, number ) => ( {
	id,
	number,
	media: [
		{
			role: 'image',
			file: { available: true, url: `http://x/poster-${ number }.png` },
		},
	],
} );

const DELIVERABLES = [
	{
		id: 4,
		label: 'Poster',
		alternatives: [
			{ id: 5, label: '', revisions: [ revision( 11, 1 ) ] },
			{
				id: 6,
				label: 'Bold',
				revisions: [ revision( 12, 1 ), revision( 13, 2 ) ],
			},
		],
	},
	{
		id: 7,
		label: 'Story',
		alternatives: [
			{ id: 8, label: '', revisions: [ revision( 14, 1 ) ] },
		],
	},
];

const reviewsHook = ( data, overrides = {} ) => ( {
	data,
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

test( 'creates a request for exact revisions and shows each link once', async () => {
	const reviews = reviewsHook( { reviews: [] } );
	render(
		<ReviewRequests
			eventDateId={ 7 }
			options={ options }
			deliverables={ DELIVERABLES }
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
		within( dialog ).getByText( 'Select at least one revision.' )
	).toBeVisible();
	// Only the latest revision of each alternative is offered.
	expect(
		within( dialog ).queryByLabelText( 'Poster – Bold, revision 1' )
	).not.toBeInTheDocument();
	expect(
		within( dialog ).getByLabelText( 'Story, revision 1' )
	).toBeInTheDocument();

	fireEvent.click(
		within( dialog ).getByLabelText( 'Poster – Bold, revision 2' )
	);
	fireEvent.click( within( dialog ).getByLabelText( 'Maya Lindqvist' ) );

	apiFetch.mockRejectedValueOnce( { message: 'Server busy' } );
	await click( create );
	expect( within( dialog ).getByText( 'Server busy' ) ).toBeVisible();
	expect(
		within( dialog ).getByLabelText( 'Poster – Bold, revision 2' )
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
		data: { revision_ids: [ 13 ], member_ids: [ 3 ] },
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
				revision_ids: [ 12, 11 ],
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
	} );
	render(
		<ReviewRequests
			eventDateId={ 7 }
			options={ options }
			deliverables={ DELIVERABLES }
			reviews={ reviews }
		/>
	);
	expect(
		screen.getByText(
			'Revisions: Poster – Bold, revision 1, Poster – Alternative 1, revision 1'
		)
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

test( 'selection helpers', () => {
	expect( toggleId( [ 1, 2 ], 3, true ) ).toEqual( [ 1, 2, 3 ] );
	expect( toggleId( [ 1, 2 ], 1, false ) ).toEqual( [ 2 ] );
	const messages = { revisions: 'r', members: 'm' };
	expect(
		requestBlocker( { revisionIds: [], memberIds: [ 1 ] }, messages )
	).toBe( 'r' );
	expect(
		requestBlocker( { revisionIds: [ 1 ], memberIds: [] }, messages )
	).toBe( 'm' );
	expect(
		requestBlocker( { revisionIds: [ 1 ], memberIds: [ 1 ] }, messages )
	).toBeNull();
} );

test( 'reviewable revisions offer the latest of each alternative and name every one', () => {
	const { items, names } = reviewableRevisions( DELIVERABLES, revisionName );
	expect( items.map( ( item ) => item.id ) ).toEqual( [ 11, 13, 14 ] );
	expect( names.map( ( item ) => item.id ) ).toEqual( [ 11, 12, 13, 14 ] );
	expect( items[ 1 ] ).toEqual( {
		id: 13,
		label: 'Poster – Bold, revision 2',
		thumb: 'http://x/poster-2.png',
	} );
} );

describe( 'occasions (#2745)', () => {
	const occasionOptions = {
		team: {
			available: true,
			members: [
				{ ...MAYA, has_wordpress_user: true },
				{ ...JONAS, has_wordpress_user: false },
			],
		},
	};

	test( 'sends a signed-in request and offers the review page link', async () => {
		const reviews = reviewsHook( { reviews: [] } );
		render(
			<ReviewRequests
				owner={ occasionOwner( 9 ) }
				options={ occasionOptions }
				deliverables={ DELIVERABLES }
				reviews={ reviews }
			/>
		);
		await click(
			screen.getByRole( 'button', { name: 'Request feedback' } )
		);
		const dialog = screen.getByRole( 'dialog' );
		// Without a linked account a member cannot review signed in.
		expect(
			within( dialog ).getByLabelText( 'Jonas Berg' )
		).toBeDisabled();
		expect(
			within( dialog ).getByText(
				'No linked WordPress account, so they cannot review while signed in.'
			)
		).toBeVisible();

		fireEvent.click(
			within( dialog ).getByLabelText( 'Story, revision 1' )
		);
		fireEvent.click( within( dialog ).getByLabelText( 'Maya Lindqvist' ) );
		apiFetch.mockResolvedValueOnce( {
			review: { id: 2 },
			links: [],
			review_url: 'http://x/?fair_marketing_occasion_review=9',
		} );
		await click(
			within( dialog ).getByRole( 'button', { name: 'Send request' } )
		);
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/fair-events/v1/marketing-occasions/9/marketing-reviews',
			method: 'POST',
			data: { revision_ids: [ 14 ], member_ids: [ 3 ] },
		} );
		expect( within( dialog ).getByText( /Request sent\./ ) ).toBeVisible();
		expect(
			within( dialog ).getByRole( 'button', {
				name: /Copy review page link/,
			} )
		).toBeInTheDocument();
		expect( reviews.reload ).toHaveBeenCalled();
	} );

	test( 'removes access instead of revoking a link', async () => {
		const reviews = reviewsHook( {
			reviews: [
				{
					id: 1,
					created_at: '2026-12-06T10:00:00Z',
					revision_ids: [ 14 ],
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
		} );
		render(
			<ReviewRequests
				owner={ occasionOwner( 9 ) }
				options={ occasionOptions }
				deliverables={ DELIVERABLES }
				reviews={ reviews }
			/>
		);
		expect( screen.getByText( 'Can review' ) ).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: /New link/ } )
		).not.toBeInTheDocument();
		await click(
			screen.getByRole( 'button', {
				name: 'Remove the access of Maya Lindqvist to this request',
			} )
		);
		const dialog = screen.getByRole( 'dialog' );
		expect( dialog ).toHaveTextContent(
			'Remove review access — Maya Lindqvist'
		);
		apiFetch.mockResolvedValueOnce( { invitation_id: 9, active: false } );
		await click(
			within( dialog ).getByRole( 'button', { name: 'Remove access' } )
		);
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-events/v1/marketing-occasions/9/marketing-reviews/invitations/9/revoke',
			method: 'POST',
		} );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
		expect(
			screen.getByText(
				'Maya Lindqvist can no longer review the revisions of this request. Their feedback stays.',
				{ selector: '.components-notice__content' }
			)
		).toBeVisible();
	} );
} );

test( 'owners name the REST paths of their workflow', () => {
	expect( eventDateOwner( 7 ).paths ).toEqual( {
		deliverables: '/fair-events/v1/event-dates/7/marketing-deliverables',
		options: '/fair-events/v1/event-dates/7/marketing-assets/options',
		sources: '/fair-events/v1/event-dates/7/marketing-assets/sources',
		imageBrief: '/fair-events-experimental/v1/event-dates/7/image-brief',
		reviews: '/fair-events/v1/event-dates/7/marketing-reviews',
	} );
	const occasion = occasionOwner( 9 );
	expect( isOccasion( occasion ) ).toBe( true );
	expect( isOccasion( eventDateOwner( 9 ) ) ).toBe( false );
	expect( occasion.paths ).toEqual( {
		deliverables:
			'/fair-events/v1/marketing-occasions/9/marketing-deliverables',
		options:
			'/fair-events/v1/marketing-occasions/9/marketing-deliverables/options',
		sources:
			'/fair-events/v1/marketing-occasions/9/marketing-deliverables/sources',
		imageBrief:
			'/fair-events-experimental/v1/marketing-occasions/9/image-brief',
		reviews: '/fair-events/v1/marketing-occasions/9/marketing-reviews',
	} );
} );
