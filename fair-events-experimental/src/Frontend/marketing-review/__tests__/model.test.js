/**
 * Tests for the design feedback page model (#2631): link tokens, request
 * paths and headers, per-asset drafts and independent comment and reaction
 * states, and submission-key reuse on retry.
 */
import {
	FAILED,
	IDLE,
	SAVED,
	SAVING,
	TOKEN_HEADER,
	accessFromPage,
	basePath,
	canSendComment,
	initialState,
	newSubmissionKey,
	nextReaction,
	reducer,
	requestHeaders,
	tokenFromHash,
} from '../model.js';

const review = {
	event: { event_date_id: 7, title: 'Summer' },
	reviewer: { id: 3, name: 'Maya', surname: 'L' },
	revisions: [
		{ id: 1, comments: [], verdict: null },
		{ id: 2, comments: [], verdict: 'approve' },
	],
};

const loaded = () => reducer( initialState(), { type: 'loaded', review } );

describe( 'access', () => {
	test( 'reads the token from the fragment', () => {
		expect( tokenFromHash( '#abc-DEF_123' ) ).toBe( 'abc-DEF_123' );
		expect( tokenFromHash( '' ) ).toBe( '' );
		expect( tokenFromHash( '#%E0%A4%A' ) ).toBe( '' );
	} );

	test( 'link requests carry the token header; account requests do not', () => {
		const link = { type: 'link', token: 't0k' };
		expect( basePath( link ) ).toBe(
			'/fair-events/v1/marketing-review/invitation'
		);
		expect( requestHeaders( link ) ).toEqual( { [ TOKEN_HEADER ]: 't0k' } );
		const account = { type: 'account', eventDateId: 7 };
		expect( basePath( account ) ).toBe(
			'/fair-events/v1/event-dates/7/marketing-review'
		);
		expect( requestHeaders( account ) ).toEqual( {} );
	} );

	test( 'occasion pages review signed in under the occasion', () => {
		const access = accessFromPage(
			{ access: 'occasion', occasionId: '12' },
			'#ignored'
		);
		expect( access ).toEqual( { type: 'occasion', occasionId: 12 } );
		expect( basePath( access ) ).toBe(
			'/fair-events/v1/marketing-occasions/12/marketing-review'
		);
		expect( requestHeaders( access ) ).toEqual( {} );
		expect( accessFromPage( { access: 'occasion' }, '' ).occasionId ).toBe(
			0
		);
	} );
} );

describe( 'reducer', () => {
	test( 'keeps a draft per asset', () => {
		let state = loaded();
		state = reducer( state, { type: 'draft', assetId: 1, text: 'One' } );
		state = reducer( state, { type: 'draft', assetId: 2, text: 'Two' } );
		expect( state.feedback[ 1 ].draft ).toBe( 'One' );
		expect( state.feedback[ 2 ].draft ).toBe( 'Two' );
		expect( state.feedback[ 2 ].reaction ).toBe( 'approve' );
	} );

	test( 'a failed comment keeps the text and the key for a retry', () => {
		let state = loaded();
		state = reducer( state, { type: 'draft', assetId: 1, text: 'Nice' } );
		state = reducer( state, {
			type: 'comment-start',
			assetId: 1,
			key: 'k1',
		} );
		expect( state.feedback[ 1 ].commentPhase ).toBe( SAVING );
		expect( canSendComment( state.feedback[ 1 ] ) ).toBe( false );
		// Typing is ignored while sending.
		state = reducer( state, { type: 'draft', assetId: 1, text: 'X' } );
		expect( state.feedback[ 1 ].draft ).toBe( 'Nice' );
		state = reducer( state, {
			type: 'comment-failed',
			assetId: 1,
			message: 'Offline',
		} );
		expect( state.feedback[ 1 ] ).toMatchObject( {
			draft: 'Nice',
			pendingKey: 'k1',
			commentPhase: FAILED,
			commentError: 'Offline',
		} );
		// Unchanged text keeps the key; changed text is a new submission.
		state = reducer( state, { type: 'draft', assetId: 1, text: 'Nice' } );
		expect( state.feedback[ 1 ].pendingKey ).toBe( 'k1' );
		state = reducer( state, { type: 'draft', assetId: 1, text: 'Nicer' } );
		expect( state.feedback[ 1 ].pendingKey ).toBeNull();
	} );

	test( 'a saved comment clears the draft once, even when replayed', () => {
		let state = loaded();
		state = reducer( state, { type: 'draft', assetId: 1, text: 'Nice' } );
		const comment = { id: 9, body: 'Nice' };
		state = reducer( state, {
			type: 'comment-saved',
			assetId: 1,
			comment,
		} );
		state = reducer( state, {
			type: 'comment-saved',
			assetId: 1,
			comment,
		} );
		expect( state.feedback[ 1 ] ).toMatchObject( {
			draft: '',
			commentPhase: SAVED,
			comments: [ comment ],
		} );
		state = reducer( state, { type: 'draft', assetId: 1, text: 'More' } );
		expect( state.feedback[ 1 ].commentPhase ).toBe( IDLE );
	} );

	test( 'reactions have their own state and leave the draft alone', () => {
		let state = loaded();
		state = reducer( state, { type: 'draft', assetId: 1, text: 'Keep' } );
		state = reducer( state, {
			type: 'reaction-start',
			assetId: 1,
			reaction: 'reject',
		} );
		state = reducer( state, {
			type: 'reaction-failed',
			assetId: 1,
			message: 'No',
		} );
		expect( state.feedback[ 1 ] ).toMatchObject( {
			draft: 'Keep',
			reaction: null,
			reactionPhase: FAILED,
			commentPhase: IDLE,
		} );
		state = reducer( state, {
			type: 'reaction-saved',
			assetId: 1,
			reaction: 'reject',
		} );
		expect( state.feedback[ 1 ].reaction ).toBe( 'reject' );
	} );

	test( 'clicking the current reaction clears it', () => {
		expect( nextReaction( 'approve', 'approve' ) ).toBeNull();
		expect( nextReaction( 'approve', 'reject' ) ).toBe( 'reject' );
		expect( nextReaction( null, 'approve' ) ).toBe( 'approve' );
	} );

	test( 'only meaningful text can be sent', () => {
		const state = loaded();
		expect(
			canSendComment( { ...state.feedback[ 1 ], draft: ' \n​' } )
		).toBe( false );
		expect(
			canSendComment( { ...state.feedback[ 1 ], draft: 'ok' } )
		).toBe( true );
	} );
} );

describe( 'newSubmissionKey', () => {
	test( 'falls back to a random version 4 UUID', () => {
		const original = window.crypto.randomUUID;
		window.crypto.randomUUID = undefined;
		try {
			const key = newSubmissionKey();
			expect( key ).toMatch(
				/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
			);
			expect( newSubmissionKey() ).not.toBe( key );
		} finally {
			window.crypto.randomUUID = original;
		}
	} );
} );
