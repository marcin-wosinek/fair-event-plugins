import {
	FAILED,
	IDLE,
	SAVED,
	SAVING,
	TOKEN_HEADER,
	basePath,
	feedbackKey,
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
		{ id: 5, kind: 'still', title: 'Poster 2', comments: [] },
		{
			id: 6,
			kind: 'still',
			title: 'Poster',
			comments: [ { id: 1, body: 'Old' } ],
		},
	],
};

const loaded = () => reducer( initialState(), { type: 'loaded', review } );

describe( 'production review model', () => {
	it( 'loads every asset with its own comment state', () => {
		const state = loaded();
		expect( state.phase ).toBe( 'ready' );
		expect( state.feedback[ 'asset-6' ].comments ).toHaveLength( 1 );
		expect( state.feedback[ 'asset-5' ].commentPhase ).toBe( IDLE );
	} );

	it( 'keeps a draft and its key after a failed send, per asset', () => {
		let state = loaded();
		state = reducer( state, {
			type: 'draft',
			assetId: 'asset-5',
			text: 'Trim',
		} );
		state = reducer( state, {
			type: 'comment-start',
			assetId: 'asset-5',
			key: 'k1',
		} );
		expect( state.feedback[ 'asset-5' ].commentPhase ).toBe( SAVING );
		state = reducer( state, {
			type: 'comment-failed',
			assetId: 'asset-5',
			message: 'Offline',
		} );
		expect( state.feedback[ 'asset-5' ] ).toMatchObject( {
			commentPhase: FAILED,
			draft: 'Trim',
			pendingKey: 'k1',
			commentError: 'Offline',
		} );
		// The other asset is untouched.
		expect( state.feedback[ 'asset-6' ].draft ).toBe( '' );
	} );

	it( 'drops the pending key when the text changes', () => {
		let state = loaded();
		state = reducer( state, {
			type: 'draft',
			assetId: 'asset-5',
			text: 'a',
		} );
		state = reducer( state, {
			type: 'comment-start',
			assetId: 'asset-5',
			key: 'k1',
		} );
		state = reducer( state, {
			type: 'comment-failed',
			assetId: 'asset-5',
			message: 'x',
		} );
		state = reducer( state, {
			type: 'draft',
			assetId: 'asset-5',
			text: 'ab',
		} );
		expect( state.feedback[ 'asset-5' ].pendingKey ).toBeNull();
	} );

	it( 'adds a saved comment once and clears the draft', () => {
		let state = loaded();
		state = reducer( state, {
			type: 'draft',
			assetId: 'asset-6',
			text: 'New',
		} );
		const saved = {
			type: 'comment-saved',
			assetId: 'asset-6',
			comment: { id: 2 },
		};
		state = reducer( reducer( state, saved ), saved );
		expect( state.feedback[ 'asset-6' ] ).toMatchObject( {
			commentPhase: SAVED,
			draft: '',
		} );
		expect( state.feedback[ 'asset-6' ].comments ).toHaveLength( 2 );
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

describe( 'production review revisions', () => {
	const videoReview = {
		event: { event_date_id: 1, title: 'Show' },
		reviewer: 'Leo',
		assets: [
			{
				id: 9,
				kind: 'video',
				title: 'Instagram Story',
				revisions: [
					{ id: 21, number: 2, current: true },
					{ id: 20, number: 1, current: false },
				],
				comments: [
					{ id: 1, revision_id: 20, body: 'On the first cut' },
				],
			},
		],
	};

	it( 'keeps separate feedback for every revision of a video', () => {
		const state = reducer( initialState(), {
			type: 'loaded',
			review: videoReview,
		} );
		expect( state.assets ).toBe( videoReview.assets );
		expect(
			state.feedback[ feedbackKey( {}, { id: 20 } ) ].comments
		).toHaveLength( 1 );
		expect(
			state.feedback[ feedbackKey( {}, { id: 21 } ) ].comments
		).toHaveLength( 0 );
	} );

	it( 'keeps the draft of an open revision when a reload brings a newer one', () => {
		let state = reducer( initialState(), {
			type: 'loaded',
			review: videoReview,
		} );
		state = reducer( state, {
			type: 'draft',
			assetId: 'revision-20',
			text: 'Still typing',
		} );
		state = reducer( state, {
			type: 'loaded',
			review: {
				...videoReview,
				assets: [
					{
						...videoReview.assets[ 0 ],
						revisions: [
							{ id: 22, number: 3, current: true },
							...videoReview.assets[ 0 ].revisions,
						],
					},
				],
			},
		} );
		expect( state.feedback[ 'revision-20' ].draft ).toBe( 'Still typing' );
		expect( state.feedback[ 'revision-22' ].draft ).toBe( '' );
	} );

	it( 'keeps each verdict on its own still or revision; a new revision has none', () => {
		const review = {
			...videoReview,
			assets: [
				{
					...videoReview.assets[ 0 ],
					revisions: [
						{ id: 22, number: 3, current: true },
						...videoReview.assets[ 0 ].revisions,
					],
					verdicts: [ { revision_id: 20, verdict: 'reject' } ],
				},
				{
					id: 5,
					kind: 'still',
					title: 'Poster',
					comments: [],
					verdicts: [ { revision_id: null, verdict: 'approve' } ],
				},
			],
		};
		const state = reducer( initialState(), { type: 'loaded', review } );
		expect( state.feedback[ 'revision-20' ].reaction ).toBe( 'reject' );
		expect( state.feedback[ 'revision-21' ].reaction ).toBeNull();
		expect( state.feedback[ 'revision-22' ].reaction ).toBeNull();
		expect( state.feedback[ 'asset-5' ].reaction ).toBe( 'approve' );
	} );

	it( 'a failed verdict save keeps the confirmed verdict and the draft', () => {
		let state = reducer( initialState(), {
			type: 'loaded',
			review: {
				...videoReview,
				assets: [
					{
						...videoReview.assets[ 0 ],
						verdicts: [ { revision_id: 21, verdict: 'approve' } ],
					},
				],
			},
		} );
		state = reducer( state, {
			type: 'draft',
			assetId: 'revision-21',
			text: 'Typing',
		} );
		state = reducer( state, {
			type: 'reaction-start',
			assetId: 'revision-21',
			reaction: 'reject',
		} );
		state = reducer( state, {
			type: 'reaction-failed',
			assetId: 'revision-21',
			message: 'Nope',
		} );
		expect( state.feedback[ 'revision-21' ] ).toMatchObject( {
			reaction: 'approve',
			draft: 'Typing',
			reactionError: 'Nope',
		} );
	} );
} );
