/**
 * API tests for team feedback on marketing workflow revisions (#2631,
 * revision-scoped since #2733): organizer permissions and validation,
 * personal-link scope over single images, ordered frames and videos with
 * stills, feedback that stays on the revision it was given on after a new
 * revision, revocation (direct, by replacement, and by leaving the team),
 * signed-in team members on a generated occurrence, idempotent comments and
 * one current verdict per reviewer, the retired asset and production review
 * routes, turning a bundle off and on, and the request handling both page
 * addresses share (#2773).
 */
import { test, expect, request } from '@playwright/test';
import { png } from '../../../../e2e/support/png.js';
import {
	BASE_URL,
	CLEANUP_HOOK_TIMEOUT_MS,
	EVENT_DATES_PATH,
	adminHeaders,
	basic,
	cleanupMarketingFixtures,
	setBundles,
	wp,
} from './helpers/marketing-fixtures.js';

const TOKEN_HEADER = 'X-Fair-Marketing-Review-Token';
const LINK_PATH = '/wp-json/fair-events/v1/marketing-review/invitation';
const USER_PASSWORD = 'Test-password-2733!';
// A minimal valid MP4 header (ftyp box): enough for type detection.
const MP4 = Buffer.concat( [
	Buffer.from( [ 0, 0, 0, 24 ] ),
	Buffer.from( 'ftypisom', 'ascii' ),
	Buffer.from( [ 0, 0, 2, 0 ] ),
	Buffer.from( 'isomiso2', 'ascii' ),
] );

const reviewsPath = ( id ) => `${ EVENT_DATES_PATH }/${ id }/marketing-reviews`;
const accountPath = ( id ) => `${ EVENT_DATES_PATH }/${ id }/marketing-review`;
const deliverablesPath = ( id ) =>
	`${ EVENT_DATES_PATH }/${ id }/marketing-deliverables`;
const tokenOf = ( url ) => decodeURIComponent( url.split( '#' )[ 1 ] );
const asLink = ( token ) => ( { [ TOKEN_HEADER ]: token } );
// Both addresses of the review page (#2773): the marketing one, and the
// production one whose links were sent before #2733.
const PAGE_VARS = [ 'fair_marketing_review', 'fair_production_review' ];

/**
 * A review page response is never cached or indexed and sends no referrer,
 * whatever its status.
 *
 * @param {import('@playwright/test').APIResponse} res  Page response.
 * @param {string}                                 page Requested path.
 */
const expectPrivate = ( res, page ) => {
	const headers = res.headers();
	expect( headers[ 'cache-control' ], page ).toContain( 'no-store' );
	expect( headers[ 'x-robots-tag' ], page ).toContain( 'noindex' );
	expect( headers[ 'referrer-policy' ], page ).toBe( 'no-referrer' );
};

test.describe( 'MarketingReviewsController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	const eventDateIds = [];
	const memberIds = [];
	const attachmentIds = [];
	const userIds = [];

	const ok = async ( res, status = 200 ) => {
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( status );
		return body;
	};

	const createEvent = async ( { rrule } = {} ) => {
		const res = await api.post( EVENT_DATES_PATH, {
			headers: adminHeaders,
			data: {
				title: `Review event ${ Date.now() } ${ Math.random() }`,
				start_date: '2035-11-03',
				start_time: '18:00:00',
				end_date: '2035-11-03',
				end_time: '20:00:00',
				...( rrule ? { rrule } : {} ),
			},
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		const occurrenceIds = ( body.generated_occurrences || [] ).map(
			( o ) => o.id
		);
		eventDateIds.push( body.id, ...occurrenceIds );
		return { id: body.id, occurrenceIds };
	};

	const createMember = async ( name ) => {
		const body = await ok(
			await api.post( '/wp-json/fair-events/v1/team-members', {
				headers: adminHeaders,
				data: { name, surname: 'Review' },
			} ),
			201
		);
		memberIds.push( body.id );
		return body.id;
	};

	const addToTeam = async ( eventDateId, memberId ) => {
		const res = await api.post(
			`${ EVENT_DATES_PATH }/${ eventDateId }/team-members`,
			{ headers: adminHeaders, data: { member_id: memberId } }
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
	};

	const removeFromTeam = async ( eventDateId, memberId ) => {
		const res = await api.delete(
			`${ EVENT_DATES_PATH }/${ eventDateId }/team-members/${ memberId }`,
			{ headers: adminHeaders }
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
	};

	const upload = async (
		name,
		bytes = png( 30, 20 ),
		type = 'image/png'
	) => {
		const body = await ok(
			await api.post( '/wp-json/wp/v2/media', {
				headers: {
					...adminHeaders,
					'Content-Type': type,
					'Content-Disposition': `attachment; filename="${ name }"`,
				},
				data: bytes,
			} ),
			201
		);
		attachmentIds.push( body.id );
		return body.id;
	};

	const createDeliverable = async ( eventDateId, data ) =>
		ok(
			await api.post( deliverablesPath( eventDateId ), {
				headers: adminHeaders,
				data: { media: [], ...data },
			} ),
			201
		);

	const addRevision = async ( eventDateId, deliverable, data ) =>
		ok(
			await api.post(
				`${ deliverablesPath( eventDateId ) }/${ deliverable.id }/alternatives/${ deliverable.alternatives[ 0 ].id }/revisions`,
				{ headers: adminHeaders, data: { media: [], ...data } }
			),
			201
		);

	const firstRevision = ( deliverable ) =>
		deliverable.alternatives[ 0 ].revisions[ 0 ];

	const createReview = async ( eventDateId, revisionIds, ids ) =>
		ok(
			await api.post( reviewsPath( eventDateId ), {
				headers: adminHeaders,
				data: { revision_ids: revisionIds, member_ids: ids },
			} ),
			201
		);

	const comment = ( base, headers, revisionId, body, key ) =>
		anon.post( `${ base }/revisions/${ revisionId }/comments`, {
			headers,
			data: { body, submission_key: key || crypto.randomUUID() },
		} );

	const verdict = ( base, headers, revisionId, value ) =>
		anon.put( `${ base }/revisions/${ revisionId }/verdict`, {
			headers,
			data: { verdict: value },
		} );

	const createUser = async ( prefix ) => {
		const login = `${ prefix }-${ Date.now() }`;
		const id = Number(
			(
				await wp(
					'user',
					'create',
					login,
					`${ login }@example.com`,
					'--role=subscriber',
					`--user_pass=${ USER_PASSWORD }`,
					'--porcelain'
				)
			).trim()
		);
		userIds.push( id );
		return { id, headers: basic( login, USER_PASSWORD ) };
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		anon = await request.newContext( { baseURL: BASE_URL } );
		await setBundles( { 'marketing-assets': true, 'team-members': true } );
	} );

	test.afterAll( async () => {
		test.setTimeout( CLEANUP_HOOK_TIMEOUT_MS );
		await cleanupMarketingFixtures( {
			eventDateIds,
			attachmentIds,
			memberIds,
			userIds,
			contexts: [ api, anon ],
		} );
	} );

	test( 'organizer routes require an administrator and valid choices', async () => {
		const { id } = await createEvent();
		const { id: other } = await createEvent();
		const maya = await createMember( 'Maya' );
		const stranger = await createMember( 'Stranger' );
		await addToTeam( id, maya );
		const poster = await createDeliverable( id, {
			kind: 'image',
			label: 'Poster',
			text: 'Hello',
		} );
		const elsewhere = await createDeliverable( other, {
			kind: 'image',
			label: 'Elsewhere',
			text: 'Other date',
		} );

		expect( ( await anon.get( reviewsPath( id ) ) ).status() ).toBe( 401 );
		const subscriber = await createUser( 'review-subscriber' );
		expect(
			(
				await anon.get( reviewsPath( id ), {
					headers: subscriber.headers,
				} )
			).status()
		).toBe( 403 );

		const empty = await ok(
			await api.post( reviewsPath( id ), {
				headers: adminHeaders,
				data: { revision_ids: [], member_ids: [] },
			} ),
			400
		);
		expect( Object.keys( empty.data.params ).sort() ).toEqual( [
			'member_ids',
			'revision_ids',
		] );

		// Another date's revision and someone off the team are refused.
		const invalid = await ok(
			await api.post( reviewsPath( id ), {
				headers: adminHeaders,
				data: {
					revision_ids: [ firstRevision( elsewhere ).id ],
					member_ids: [ stranger ],
				},
			} ),
			400
		);
		expect( Object.keys( invalid.data.params ).sort() ).toEqual( [
			'member_ids',
			'revision_ids',
		] );

		const created = await createReview(
			id,
			[ firstRevision( poster ).id ],
			[ maya ]
		);
		expect( created.review.revision_ids ).toEqual( [
			firstRevision( poster ).id,
		] );
		expect( created.links[ 0 ].url ).toContain(
			'?fair_marketing_review=link#'
		);
		expect( created.links[ 0 ].member.name ).toBe( 'Maya' );
		const view = await ok(
			await api.get( reviewsPath( id ), { headers: adminHeaders } )
		);
		expect( view.reviews ).toHaveLength( 1 );
		expect( view.reviews[ 0 ].invitations[ 0 ] ).toMatchObject( {
			member_id: maya,
			active: true,
			on_team: true,
		} );
		expect( view.team_review_url ).toContain(
			`fair_marketing_review=${ id }`
		);
		// Links are shown once: the list never carries them.
		expect( JSON.stringify( view ) ).not.toContain( '#' );
	} );

	test( 'a personal link shows its revisions of every kind, and feedback stays on its revision', async () => {
		const { id } = await createEvent();
		const maya = await createMember( 'Maya' );
		await addToTeam( id, maya );
		const posterImage = await upload( 'poster-v1.png' );
		const frameA = await upload( 'frame-a.png' );
		const frameB = await upload( 'frame-b.png' );
		const still = await upload( 'still.png' );
		const video = await upload( 'teaser.mp4', MP4, 'video/mp4' );

		const poster = await createDeliverable( id, {
			kind: 'image',
			label: 'Poster',
			media: [ { role: 'image', attachment_id: posterImage } ],
			text: 'Winter social',
		} );
		const story = await createDeliverable( id, {
			kind: 'frames',
			label: 'Story',
			media: [
				{ role: 'frame', attachment_id: frameB },
				{ role: 'frame', attachment_id: frameA },
			],
		} );
		const teaser = await createDeliverable( id, {
			kind: 'video',
			label: 'Teaser',
			media: [
				{ role: 'video', attachment_id: video },
				{ role: 'still', attachment_id: still },
			],
		} );
		const notAsked = await createDeliverable( id, {
			kind: 'image',
			label: 'Not asked',
			text: 'Private',
		} );

		const revisionIds = [ poster, story, teaser ].map(
			( d ) => firstRevision( d ).id
		);
		const created = await createReview( id, revisionIds, [ maya ] );
		const token = tokenOf( created.links[ 0 ].url );

		const res = await anon.get( LINK_PATH, { headers: asLink( token ) } );
		const view = await ok( res );
		expect( res.headers()[ 'cache-control' ] ).toContain( 'no-store' );
		expect( res.headers()[ 'referrer-policy' ] ).toBe( 'no-referrer' );
		expect( view.access ).toBe( 'link' );
		expect( view.reviewer.name ).toBe( 'Maya' );
		expect( view.revisions.map( ( r ) => r.id ) ).toEqual( revisionIds );
		const [ onPoster, onStory, onTeaser ] = view.revisions;
		expect( onPoster ).toMatchObject( {
			deliverable: { kind: 'image', label: 'Poster' },
			number: 1,
			latest: true,
			text: 'Winter social',
			verdict: null,
			comments: [],
		} );
		expect( onPoster.media[ 0 ] ).toMatchObject( {
			role: 'image',
			available: true,
			filename: expect.stringContaining( 'poster-v1' ),
		} );
		// Frames keep their saved order; the video comes with its stills.
		expect( onStory.media.map( ( m ) => m.role ) ).toEqual( [
			'frame',
			'frame',
		] );
		expect( onStory.media[ 0 ].filename ).toContain( 'frame-b' );
		expect( onTeaser.media.map( ( m ) => m.role ) ).toEqual( [
			'video',
			'still',
		] );
		// No contact details, attachment IDs or other people's feedback.
		expect( JSON.stringify( view ) ).not.toMatch( /attachment_id|email/ );

		// A revision outside the request is out of reach.
		expect(
			(
				await comment(
					LINK_PATH,
					asLink( token ),
					firstRevision( notAsked ).id,
					'x'
				)
			).status()
		).toBe( 404 );

		await ok(
			await comment( LINK_PATH, asLink( token ), onPoster.id, 'Love it' ),
			201
		);
		expect(
			await ok(
				await verdict(
					LINK_PATH,
					asLink( token ),
					onPoster.id,
					'approve'
				)
			)
		).toEqual( { revision_id: onPoster.id, verdict: 'approve' } );
		await ok(
			await verdict( LINK_PATH, asLink( token ), onPoster.id, 'maybe' ),
			400
		);

		// A new revision starts without feedback; the earlier one keeps it.
		const posterV2 = await upload( 'poster-v2.png' );
		const updated = await addRevision( id, poster, {
			media: [ { role: 'image', attachment_id: posterV2 } ],
		} );
		const [ rev1, rev2 ] = updated.alternatives[ 0 ].revisions;
		expect( rev1.feedback.comments.map( ( c ) => c.body ) ).toEqual( [
			'Love it',
		] );
		expect( rev1.feedback.comments[ 0 ] ).toMatchObject( {
			author: 'Maya Review',
			via: 'link',
		} );
		expect( rev1.feedback.counts ).toEqual( { approve: 1, reject: 0 } );
		expect( rev2.feedback.comments ).toEqual( [] );
		expect( rev2.feedback.verdicts ).toEqual( [] );

		// The link keeps showing the revision it was sent for.
		const again = await ok(
			await anon.get( LINK_PATH, { headers: asLink( token ) } )
		);
		expect( again.revisions[ 0 ] ).toMatchObject( {
			id: rev1.id,
			latest: false,
			verdict: 'approve',
			comments: [ expect.objectContaining( { body: 'Love it' } ) ],
		} );
		expect(
			(
				await comment( LINK_PATH, asLink( token ), rev2.id, 'x' )
			).status()
		).toBe( 404 );
	} );

	test( 'missing, invalid, replaced and revoked links are refused', async () => {
		const { id } = await createEvent();
		const maya = await createMember( 'Maya' );
		const jonas = await createMember( 'Jonas' );
		await addToTeam( id, maya );
		await addToTeam( id, jonas );
		const poster = await createDeliverable( id, {
			kind: 'image',
			label: 'Poster',
			text: 'A',
		} );
		const created = await createReview(
			id,
			[ firstRevision( poster ).id ],
			[ maya, jonas ]
		);
		const [ mayaLink, jonasLink ] = created.links;
		const mayaToken = tokenOf( mayaLink.url );

		const missing = await anon.get( LINK_PATH );
		expect( missing.status() ).toBe( 401 );
		expect( ( await missing.json() ).code ).toBe(
			'marketing_review_token_missing'
		);
		const invalid = await anon.get( LINK_PATH, {
			headers: asLink( 'not-a-real-token-at-all-0000' ),
		} );
		expect( invalid.status() ).toBe( 401 );
		expect( ( await invalid.json() ).code ).toBe(
			'marketing_review_token_invalid'
		);

		// Replacing revokes the old link and keeps the request.
		const replaced = await ok(
			await api.post(
				`${ reviewsPath( id ) }/invitations/${ mayaLink.invitation_id }/replace`,
				{ headers: adminHeaders }
			),
			201
		);
		const old = await anon.get( LINK_PATH, {
			headers: asLink( mayaToken ),
		} );
		expect( old.status() ).toBe( 403 );
		expect( ( await old.json() ).code ).toBe(
			'marketing_review_link_inactive'
		);
		const fresh = await ok(
			await anon.get( LINK_PATH, {
				headers: asLink( tokenOf( replaced.url ) ),
			} )
		);
		expect( fresh.revisions.map( ( r ) => r.id ) ).toEqual( [
			firstRevision( poster ).id,
		] );

		// Revoking closes a link; another date's invitation is a 404.
		const { id: other } = await createEvent();
		expect(
			(
				await api.post(
					`${ reviewsPath( other ) }/invitations/${ jonasLink.invitation_id }/revoke`,
					{ headers: adminHeaders }
				)
			).status()
		).toBe( 404 );
		await ok(
			await api.post(
				`${ reviewsPath( id ) }/invitations/${ jonasLink.invitation_id }/revoke`,
				{ headers: adminHeaders }
			)
		);
		expect(
			(
				await anon.get( LINK_PATH, {
					headers: asLink( tokenOf( jonasLink.url ) ),
				} )
			).status()
		).toBe( 403 );

		// Leaving the team closes the link for good.
		await removeFromTeam( id, maya );
		await addToTeam( id, maya );
		expect(
			(
				await anon.get( LINK_PATH, {
					headers: asLink( tokenOf( replaced.url ) ),
				} )
			).status()
		).toBe( 403 );
	} );

	test( 'a signed-in team member reviews the latest revisions of their date only', async () => {
		const { id: master, occurrenceIds } = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		expect( occurrenceIds.length ).toBeGreaterThanOrEqual( 2 );
		const [ first, second ] = occurrenceIds;
		const maya = await createMember( 'Maya' );
		await addToTeam( master, maya );
		const story = await createDeliverable( first, {
			kind: 'image',
			label: 'Story',
			text: 'First v1',
		} );
		const updated = await addRevision( first, story, {
			text: 'First v2',
		} );
		const [ rev1, rev2 ] = updated.alternatives[ 0 ].revisions;
		const onSecond = await createDeliverable( second, {
			kind: 'image',
			label: 'Story',
			text: 'Second',
		} );

		const account = await createUser( 'review-member' );
		const unlinked = await anon.get( accountPath( first ), {
			headers: account.headers,
		} );
		expect( unlinked.status() ).toBe( 403 );
		expect( ( await unlinked.json() ).code ).toBe(
			'marketing_review_no_profile'
		);
		expect( ( await anon.get( accountPath( first ) ) ).status() ).toBe(
			401
		);

		await ok(
			await api.patch( `/wp-json/fair-events/v1/team-members/${ maya }`, {
				headers: adminHeaders,
				data: { user_id: account.id },
			} )
		);

		// The occurrence uses the series' team; only its own work is listed.
		const view = await ok(
			await anon.get( accountPath( first ), {
				headers: account.headers,
			} )
		);
		expect( view.access ).toBe( 'account' );
		expect( view.revisions.map( ( r ) => r.id ) ).toEqual( [ rev2.id ] );
		expect( view.revisions[ 0 ].text ).toBe( 'First v2' );

		// Any revision of the date can be reviewed; another date's cannot.
		await ok(
			await comment(
				accountPath( first ),
				account.headers,
				rev1.id,
				'On the first'
			),
			201
		);
		expect(
			(
				await comment(
					accountPath( first ),
					account.headers,
					firstRevision( onSecond ).id,
					'x'
				)
			).status()
		).toBe( 404 );

		const list = await ok(
			await api.get( deliverablesPath( first ), {
				headers: adminHeaders,
			} )
		);
		const onRev1 = list.items[ 0 ].alternatives[ 0 ].revisions[ 0 ];
		expect( onRev1.feedback.comments[ 0 ] ).toMatchObject( {
			body: 'On the first',
			author: 'Maya Review',
			via: 'account',
		} );

		// Someone not on the team is refused.
		await removeFromTeam( master, maya );
		const off = await anon.get( accountPath( first ), {
			headers: account.headers,
		} );
		expect( off.status() ).toBe( 403 );
		expect( ( await off.json() ).code ).toBe(
			'marketing_review_not_on_team'
		);
	} );

	test( 'a retried comment is stored once and each reviewer keeps one verdict', async () => {
		const { id } = await createEvent();
		const maya = await createMember( 'Maya' );
		await addToTeam( id, maya );
		const poster = await createDeliverable( id, {
			kind: 'image',
			label: 'Poster',
			text: 'A',
		} );
		const other = await createDeliverable( id, {
			kind: 'image',
			label: 'Other',
			text: 'B',
		} );
		const ids = [ firstRevision( poster ).id, firstRevision( other ).id ];
		const token = tokenOf(
			( await createReview( id, ids, [ maya ] ) ).links[ 0 ].url
		);
		const key = crypto.randomUUID();

		const first = await ok(
			await comment( LINK_PATH, asLink( token ), ids[ 0 ], 'Once', key ),
			201
		);
		const replay = await ok(
			await comment( LINK_PATH, asLink( token ), ids[ 0 ], 'Once', key )
		);
		expect( replay.id ).toBe( first.id );
		const conflict = await comment(
			LINK_PATH,
			asLink( token ),
			ids[ 1 ],
			'Once',
			key
		);
		expect( conflict.status() ).toBe( 409 );
		expect( ( await conflict.json() ).code ).toBe(
			'marketing_review_submission_conflict'
		);
		await ok(
			await comment( LINK_PATH, asLink( token ), ids[ 0 ], '   ' ),
			400
		);

		await ok(
			await verdict( LINK_PATH, asLink( token ), ids[ 0 ], 'approve' )
		);
		await ok(
			await verdict( LINK_PATH, asLink( token ), ids[ 0 ], 'reject' )
		);
		const list = await ok(
			await api.get( deliverablesPath( id ), { headers: adminHeaders } )
		);
		const feedback =
			list.items[ 0 ].alternatives[ 0 ].revisions[ 0 ].feedback;
		expect( feedback.comments ).toHaveLength( 1 );
		expect( feedback.counts ).toEqual( { approve: 0, reject: 1 } );

		expect(
			await ok(
				await verdict( LINK_PATH, asLink( token ), ids[ 0 ], null )
			)
		).toEqual( { revision_id: ids[ 0 ], verdict: null } );
		const cleared = await ok(
			await anon.get( LINK_PATH, { headers: asLink( token ) } )
		);
		expect( cleared.revisions[ 0 ].verdict ).toBeNull();
	} );

	test( 'the asset and production review routes of #2631 and #2633 are retired', async () => {
		const { id } = await createEvent();
		const retired = [
			[ 'post', `${ LINK_PATH }/assets/1/comments` ],
			[ 'put', `${ LINK_PATH }/assets/1/reaction` ],
			[ 'post', `${ accountPath( id ) }/assets/1/comments` ],
			[ 'get', '/wp-json/fair-events/v1/production-review/invitation' ],
			[ 'get', `${ EVENT_DATES_PATH }/${ id }/production-review` ],
			[ 'post', `${ EVENT_DATES_PATH }/${ id }/production-reviews` ],
		];
		for ( const [ method, path ] of retired ) {
			const res = await api[ method ]( path, {
				headers: adminHeaders,
				data: {},
			} );
			expect( res.status(), path ).toBe( 404 );
			expect( ( await res.json() ).code, path ).toBe( 'rest_no_route' );
		}
	} );

	test( 'turning a bundle off closes access and keeps the history', async () => {
		const { id } = await createEvent();
		const maya = await createMember( 'Maya' );
		await addToTeam( id, maya );
		const poster = await createDeliverable( id, {
			kind: 'image',
			label: 'Poster',
			text: 'A',
		} );
		const revisionId = firstRevision( poster ).id;
		const token = tokenOf(
			( await createReview( id, [ revisionId ], [ maya ] ) ).links[ 0 ]
				.url
		);
		await ok(
			await comment( LINK_PATH, asLink( token ), revisionId, 'Before' ),
			201
		);

		try {
			await setBundles( {
				'marketing-assets': true,
				'team-members': false,
			} );
			expect(
				(
					await anon.get( LINK_PATH, { headers: asLink( token ) } )
				).status()
			).toBe( 404 );
			expect(
				(
					await api.get( reviewsPath( id ), {
						headers: adminHeaders,
					} )
				).status()
			).toBe( 404 );
			for ( const bundles of [
				{ 'marketing-assets': true, 'team-members': false },
				{ 'marketing-assets': false, 'team-members': true },
			] ) {
				await setBundles( bundles );
				for ( const name of PAGE_VARS ) {
					for ( const value of [ 'link', id ] ) {
						const page = `/?${ name }=${ value }`;
						const res = await anon.get( page, { maxRedirects: 0 } );
						expect( res.status(), page ).toBe( 404 );
						expectPrivate( res, page );
					}
				}
			}
		} finally {
			await setBundles( {
				'marketing-assets': true,
				'team-members': true,
			} );
		}

		const view = await ok(
			await anon.get( LINK_PATH, { headers: asLink( token ) } )
		);
		expect( view.revisions[ 0 ].comments[ 0 ].body ).toBe( 'Before' );
		// Both page addresses serve the same review page.
		for ( const name of PAGE_VARS ) {
			const page = `/?${ name }=link`;
			const res = await anon.get( page );
			expect( res.status(), page ).toBe( 200 );
			expectPrivate( res, page );
			const html = await res.text();
			expect( html ).toContain( 'fair-marketing-review__app' );
			expect( html ).toContain( 'data-access="link"' );
			expect( html ).toContain( 'data-event-date-id="0"' );
		}
	} );

	test( 'both page addresses send signed-out team members to login and refuse unknown dates', async () => {
		const { id } = await createEvent();

		for ( const name of PAGE_VARS ) {
			// A known date: the login screen, returning to the same address.
			const page = `/?${ name }=${ id }`;
			const signedOut = await anon.get( page, { maxRedirects: 0 } );
			expect( signedOut.status(), page ).toBe( 302 );
			expectPrivate( signedOut, page );
			const login = new URL( signedOut.headers().location );
			expect( login.pathname, page ).toMatch( /wp-login\.php$/ );
			expect(
				new URL( login.searchParams.get( 'redirect_to' ) ).search,
				page
			).toBe( `?${ name }=${ id }` );

			// Signed in: the account shell of that date.
			const signedIn = await anon.get( page, {
				headers: adminHeaders,
				maxRedirects: 0,
			} );
			expect( signedIn.status(), page ).toBe( 200 );
			expectPrivate( signedIn, page );
			const html = await signedIn.text();
			expect( html ).toContain( 'fair-marketing-review__app' );
			expect( html ).toContain( 'data-access="account"' );
			expect( html ).toContain( `data-event-date-id="${ id }"` );

			// Malformed or unknown dates: a 404 before any login.
			for ( const value of [ 'abc', `${ id }x`, '-1', '999999999' ] ) {
				const missing = `/?${ name }=${ value }`;
				const res = await anon.get( missing, { maxRedirects: 0 } );
				expect( res.status(), missing ).toBe( 404 );
				expectPrivate( res, missing );
			}
		}

		// Without either query variable WordPress answers as usual.
		const ordinary = await anon.get( '/', { maxRedirects: 0 } );
		expect( ordinary.status() ).toBe( 200 );
		expect( ordinary.headers()[ 'referrer-policy' ] ).toBeUndefined();
		expect( ordinary.headers()[ 'x-robots-tag' ] ).toBeUndefined();
	} );
} );
