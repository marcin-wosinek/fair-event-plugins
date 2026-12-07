import {
	FAILED,
	IDLE,
	SAVED,
	SAVING,
	TOKEN_HEADER,
	basePath,
	canSendComment,
	initialState,
	reducer,
	requestHeaders,
	tokenFromHash,
} from '../model.js';

const review = {
	event: { event_date_id: 1, title: 'Show' },
	reviewer: 'Leo',
	assets: [
		{ id: 5, title: 'Video', comments: [] },
		{ id: 6, title: 'Poster', comments: [ { id: 1, body: 'Old' } ] },
	],
};

const loaded = () => reducer( initialState(), { type: 'loaded', review } );

describe( 'production review model', () => {
	it( 'loads every asset with its own comment state', () => {
		const state = loaded();
		expect( state.phase ).toBe( 'ready' );
		expect( state.feedback[ 6 ].comments ).toHaveLength( 1 );
		expect( state.feedback[ 5 ].commentPhase ).toBe( IDLE );
	} );

	it( 'keeps a draft and its key after a failed send, per asset', () => {
		let state = loaded();
		state = reducer( state, { type: 'draft', assetId: 5, text: 'Trim' } );
		state = reducer( state, {
			type: 'comment-start',
			assetId: 5,
			key: 'k1',
		} );
		expect( state.feedback[ 5 ].commentPhase ).toBe( SAVING );
		state = reducer( state, {
			type: 'comment-failed',
			assetId: 5,
			message: 'Offline',
		} );
		expect( state.feedback[ 5 ] ).toMatchObject( {
			commentPhase: FAILED,
			draft: 'Trim',
			pendingKey: 'k1',
			commentError: 'Offline',
		} );
		// The other asset is untouched.
		expect( state.feedback[ 6 ].draft ).toBe( '' );
	} );

	it( 'drops the pending key when the text changes', () => {
		let state = loaded();
		state = reducer( state, { type: 'draft', assetId: 5, text: 'a' } );
		state = reducer( state, {
			type: 'comment-start',
			assetId: 5,
			key: 'k1',
		} );
		state = reducer( state, {
			type: 'comment-failed',
			assetId: 5,
			message: 'x',
		} );
		state = reducer( state, { type: 'draft', assetId: 5, text: 'ab' } );
		expect( state.feedback[ 5 ].pendingKey ).toBeNull();
	} );

	it( 'adds a saved comment once and clears the draft', () => {
		let state = loaded();
		state = reducer( state, { type: 'draft', assetId: 6, text: 'New' } );
		const saved = { type: 'comment-saved', assetId: 6, comment: { id: 2 } };
		state = reducer( reducer( state, saved ), saved );
		expect( state.feedback[ 6 ] ).toMatchObject( {
			commentPhase: SAVED,
			draft: '',
		} );
		expect( state.feedback[ 6 ].comments ).toHaveLength( 2 );
	} );

	it( 'only sends meaningful text while not saving', () => {
		expect( canSendComment( { draft: '  ', commentPhase: IDLE } ) ).toBe(
			false
		);
		expect( canSendComment( { draft: 'Hi', commentPhase: SAVING } ) ).toBe(
			false
		);
		expect( canSendComment( { draft: 'Hi', commentPhase: IDLE } ) ).toBe(
			true
		);
	} );
} );

describe( 'production review access', () => {
	it( 'reads a personal link from the fragment and sends it as a header', () => {
		const access = { type: 'link', token: tokenFromHash( '#abc_DEF-123' ) };
		expect( access.token ).toBe( 'abc_DEF-123' );
		expect( requestHeaders( access ) ).toEqual( {
			[ TOKEN_HEADER ]: 'abc_DEF-123',
		} );
		expect( basePath( access ) ).toBe(
			'/fair-events/v1/production-review/invitation'
		);
	} );

	it( 'uses the event date and no token when signed in', () => {
		const access = { type: 'account', eventDateId: 7 };
		expect( requestHeaders( access ) ).toEqual( {} );
		expect( basePath( access ) ).toBe(
			'/fair-events/v1/event-dates/7/production-review'
		);
	} );
} );
