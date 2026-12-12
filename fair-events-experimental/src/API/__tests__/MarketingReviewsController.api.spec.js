/**
 * API tests for design feedback on marketing assets (#2631): organizer
 * permissions and validation, personal-link scope, attribution across
 * versions sharing a label, the fixed files of a reviewed version,
 * revocation (direct, by replacement, and by leaving the team), signed-in
 * team members on a generated occurrence, idempotent comments and one
 * current reaction (shown as an Approve or Reject verdict, #2744), a
 * reaction saved before that wording, asset deletion, and turning a bundle
 * off and on.
 */
import { test, expect, request } from '@playwright/test';
import { png } from '../../../../e2e/support/png.js';
import {
	BASE_URL,
	CLEANUP_HOOK_TIMEOUT_MS,
	EVENT_DATES_PATH,
	adminHeaders,
	assetsPath,
	basic,
	cleanupMarketingFixtures,
	evalJson,
	setBundles,
	wp,
} from './helpers/marketing-fixtures.js';

const TOKEN_HEADER = 'X-Fair-Marketing-Review-Token';
const LINK_PATH = '/wp-json/fair-events/v1/marketing-review/invitation';
const USER_PASSWORD = 'Test-password-2631!';

const reviewsPath = ( id ) => `${ EVENT_DATES_PATH }/${ id }/marketing-reviews`;
const accountPath = ( id ) => `${ EVENT_DATES_PATH }/${ id }/marketing-review`;
const tokenOf = ( url ) => decodeURIComponent( url.split( '#' )[ 1 ] );

test.describe( 'MarketingReviewsController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	const eventDateIds = [];
	const memberIds = [];
	const attachmentIds = [];
	const userIds = [];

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
		const res = await api.post( '/wp-json/fair-events/v1/team-members', {
			headers: adminHeaders,
			data: { name, surname: 'Review' },
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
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

	const upload = async ( name ) => {
		const res = await api.post( '/wp-json/wp/v2/media', {
			headers: {
				...adminHeaders,
				'Content-Type': 'image/png',
				'Content-Disposition': `attachment; filename="${ name }"`,
			},
			data: png( 30, 20 ),
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		attachmentIds.push( body.id );
		return body.id;
	};

	const uploadSource = async ( eventDateId, name ) => {
		const res = await api.post( `${ assetsPath( eventDateId ) }/sources`, {
			headers: adminHeaders,
			multipart: {
				file: {
					name,
					mimeType: 'image/svg+xml',
					buffer: Buffer.from(
						'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
					),
				},
			},
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		attachmentIds.push( body.attachment_id );
		return body.attachment_id;
	};

	const createAsset = async ( eventDateId, data ) => {
		const res = await api.post( assetsPath( eventDateId ), {
			headers: adminHeaders,
			data,
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		return body;
	};

	const createReview = async ( eventDateId, assetIds, ids ) => {
		const res = await api.post( reviewsPath( eventDateId ), {
			headers: adminHeaders,
			data: { asset_ids: assetIds, member_ids: ids },
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		return body;
	};

	const organizerView = async ( eventDateId ) => {
		const res = await api.get( reviewsPath( eventDateId ), {
			headers: adminHeaders,
		} );
		expect( res.status() ).toBe( 200 );
		return res.json();
	};

	const asLink = ( token ) => ( { [ TOKEN_HEADER ]: token } );

	const comment = ( base, headers, assetId, body, key ) =>
		anon.post( `${ base }/assets/${ assetId }/comments`, {
			headers,
			data: { body, submission_key: key || crypto.randomUUID() },
		} );

	const react = ( base, headers, assetId, reaction ) =>
		anon.put( `${ base }/assets/${ assetId }/reaction`, {
			headers,
			data: { reaction },
		} );

	const createUser = async ( prefix, role = 'subscriber' ) => {
		const login = `${ prefix }-${ Date.now() }`;
		const id = Number(
			(
				await wp(
					'user',
					'create',
					login,
					`${ login }@example.com`,
					`--role=${ role }`,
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
		const other = await createEvent();
		const maya = await createMember( 'Maya' );
		const outsider = await createMember( 'Outsider' );
		await addToTeam( id, maya );
		const asset = await createAsset( id, { label: 'Poster', text: 'A' } );
		const elsewhere = await createAsset( other.id, {
			label: 'Poster',
			text: 'B',
		} );

		expect( ( await anon.get( reviewsPath( id ) ) ).status() ).toBe( 401 );
		const editor = await createUser( 'review-editor', 'editor' );
		expect(
			(
				await anon.post( reviewsPath( id ), {
					headers: editor.headers,
					data: { asset_ids: [ asset.id ], member_ids: [ maya ] },
				} )
			).status()
		).toBe( 403 );

		for ( const [ data, field ] of [
			[ { asset_ids: [], member_ids: [ maya ] }, 'asset_ids' ],
			[ { asset_ids: [ asset.id ], member_ids: [] }, 'member_ids' ],
			[
				{ asset_ids: [ elsewhere.id ], member_ids: [ maya ] },
				'asset_ids',
			],
			[
				{ asset_ids: [ asset.id ], member_ids: [ outsider ] },
				'member_ids',
			],
		] ) {
			const res = await api.post( reviewsPath( id ), {
				headers: adminHeaders,
				data,
			} );
			const body = await res.json();
			expect( res.status(), JSON.stringify( data ) ).toBe( 400 );
			expect( Object.keys( body.data.params ) ).toContain( field );
		}
		// A refused request creates nothing.
		expect( ( await organizerView( id ) ).reviews ).toEqual( [] );
	} );

	test( 'a personal link shows only its version, keeps feedback on it and fixes its files', async () => {
		const { id } = await createEvent();
		const maya = await createMember( 'Maya' );
		await addToTeam( id, maya );
		const v1 = await createAsset( id, {
			label: 'Poster',
			attachment_id: await upload( `rv-v1-${ Date.now() }.png` ),
		} );
		const v2 = await createAsset( id, {
			label: 'Poster',
			attachment_id: await upload( `rv-v2-${ Date.now() }.png` ),
			source_attachment_id: await uploadSource( id, 'poster-v2.svg' ),
		} );

		const created = await createReview( id, [ v2.id ], [ maya ] );
		expect( created.links ).toHaveLength( 1 );
		expect( created.links[ 0 ] ).toMatchObject( {
			member_id: maya,
			url: expect.stringMatching(
				/\?fair_marketing_review=link#.{40,}$/
			),
		} );
		const token = tokenOf( created.links[ 0 ].url );
		// The organizer view never repeats a link.
		expect( JSON.stringify( await organizerView( id ) ) ).not.toContain(
			token
		);

		const res = await anon.get( LINK_PATH, { headers: asLink( token ) } );
		expect( res.status() ).toBe( 200 );
		expect( res.headers()[ 'cache-control' ] ).toContain( 'no-store' );
		const view = await res.json();
		expect( view ).toMatchObject( {
			access: 'link',
			reviewer: { id: maya, name: 'Maya' },
		} );
		expect( view.assets.map( ( a ) => a.id ) ).toEqual( [ v2.id ] );
		expect( view.assets[ 0 ].image.filename ).toMatch( /^rv-v2-.*\.png$/ );
		expect( view.assets[ 0 ].source.filename ).toMatch( /\.svg$/ );
		expect( JSON.stringify( view ) ).not.toMatch( /email|phone/ );

		const ok = await comment(
			LINK_PATH,
			asLink( token ),
			v2.id,
			'Make the date bigger'
		);
		expect( ok.status() ).toBe( 201 );
		expect(
			(
				await react( LINK_PATH, asLink( token ), v2.id, 'love' )
			).status()
		).toBe( 200 );

		// The other version with the same label is out of scope.
		expect(
			( await comment( LINK_PATH, asLink( token ), v1.id, 'x' ) ).status()
		).toBe( 404 );
		expect(
			(
				await react( LINK_PATH, asLink( token ), v1.id, 'love' )
			).status()
		).toBe( 404 );

		const organizer = await organizerView( id );
		expect( organizer.feedback ).toEqual( [
			{
				asset_id: v2.id,
				comments: [
					expect.objectContaining( {
						member: expect.objectContaining( { id: maya } ),
						via: 'link',
						body: 'Make the date bigger',
					} ),
				],
				reactions: [
					expect.objectContaining( {
						member_id: maya,
						reaction: 'love',
					} ),
				],
			},
		] );

		// Reviewed files stay; the label and text can still change.
		const swap = await api.patch( `${ assetsPath( id ) }/${ v2.id }`, {
			headers: adminHeaders,
			data: { source_attachment_id: null },
		} );
		expect( swap.status() ).toBe( 409 );
		expect( ( await swap.json() ).code ).toBe(
			'marketing_asset_files_in_review'
		);
		const relabel = await api.patch( `${ assetsPath( id ) }/${ v2.id }`, {
			headers: adminHeaders,
			data: { label: 'Poster', text: 'Draft 2' },
		} );
		expect( relabel.status() ).toBe( 200 );
		expect( ( await relabel.json() ).in_review ).toBe( true );
		// The unreviewed version keeps editable files.
		const v1Edit = await api.patch( `${ assetsPath( id ) }/${ v1.id }`, {
			headers: adminHeaders,
			data: {
				attachment_id: await upload( `rv-v1b-${ Date.now() }.png` ),
			},
		} );
		expect( v1Edit.status() ).toBe( 200 );
	} );

	test( 'missing, invalid and revoked links are refused', async () => {
		const { id } = await createEvent();
		const maya = await createMember( 'Maya' );
		const jonas = await createMember( 'Jonas' );
		await addToTeam( id, maya );
		await addToTeam( id, jonas );
		const asset = await createAsset( id, { label: 'Poster', text: 'A' } );
		const created = await createReview( id, [ asset.id ], [ maya, jonas ] );
		const [ mayaLink, jonasLink ] = created.links;
		const mayaToken = tokenOf( mayaLink.url );

		expect( ( await anon.get( LINK_PATH ) ).status() ).toBe( 401 );
		const forged = await anon.get( LINK_PATH, {
			headers: asLink( mayaToken.slice( 0, -2 ) + 'xx' ),
		} );
		expect( forged.status() ).toBe( 401 );
		expect(
			( await comment( LINK_PATH, {}, asset.id, 'no token' ) ).status()
		).toBe( 401 );

		// Feedback with Maya's link is Maya's, whatever is sent.
		await comment( LINK_PATH, asLink( mayaToken ), asset.id, 'Mine' );
		const view = await organizerView( id );
		expect( view.feedback[ 0 ].comments[ 0 ].member_id ).toBe( maya );

		// Replacing a link closes the old one; the response stays.
		const replaced = await api.post(
			`${ reviewsPath( id ) }/invitations/${ mayaLink.invitation_id }/replace`,
			{ headers: adminHeaders }
		);
		expect( replaced.status() ).toBe( 201 );
		const fresh = await replaced.json();
		expect(
			(
				await anon.get( LINK_PATH, { headers: asLink( mayaToken ) } )
			).status()
		).toBe( 403 );
		expect(
			(
				await comment(
					LINK_PATH,
					asLink( mayaToken ),
					asset.id,
					'late'
				)
			).status()
		).toBe( 403 );
		expect(
			(
				await anon.get( LINK_PATH, {
					headers: asLink( tokenOf( fresh.url ) ),
				} )
			).status()
		).toBe( 200 );

		// Revoking.
		const revoked = await api.post(
			`${ reviewsPath( id ) }/invitations/${ fresh.invitation_id }/revoke`,
			{ headers: adminHeaders }
		);
		expect( revoked.status() ).toBe( 200 );
		expect(
			(
				await anon.get( LINK_PATH, {
					headers: asLink( tokenOf( fresh.url ) ),
				} )
			).status()
		).toBe( 403 );

		// Leaving the team revokes for good, even after being added back.
		const jonasToken = tokenOf( jonasLink.url );
		await removeFromTeam( id, jonas );
		await addToTeam( id, jonas );
		const back = await anon.get( LINK_PATH, {
			headers: asLink( jonasToken ),
		} );
		expect( back.status() ).toBe( 403 );
		expect( ( await back.json() ).code ).toBe(
			'marketing_review_link_inactive'
		);
		const after = await organizerView( id );
		expect( after.reviews[ 0 ].invitations ).toEqual( [
			expect.objectContaining( { member_id: maya, active: false } ),
			expect.objectContaining( { member_id: jonas, active: false } ),
			expect.objectContaining( { member_id: maya, active: false } ),
		] );
		expect( after.feedback[ 0 ].comments[ 0 ].body ).toBe( 'Mine' );

		// Another date's invitation can't be managed from here.
		const other = await createEvent();
		const wrong = await api.post(
			`${ reviewsPath( other.id ) }/invitations/${ jonasLink.invitation_id }/revoke`,
			{ headers: adminHeaders }
		);
		expect( wrong.status() ).toBe( 404 );
	} );

	test( 'a generated occurrence uses the series team and keeps assets per date', async () => {
		const { id: master, occurrenceIds } = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		expect( occurrenceIds.length ).toBeGreaterThanOrEqual( 2 );
		const [ first, second ] = occurrenceIds;
		const maya = await createMember( 'Maya' );
		await addToTeam( master, maya );
		const onFirst = await createAsset( first, {
			label: 'Story',
			text: 'First',
		} );
		const onSecond = await createAsset( second, {
			label: 'Story',
			text: 'Second',
		} );

		// Invitation through the occurrence.
		const created = await createReview( first, [ onFirst.id ], [ maya ] );
		const token = tokenOf( created.links[ 0 ].url );
		const linkView = await (
			await anon.get( LINK_PATH, { headers: asLink( token ) } )
		).json();
		expect( linkView.assets.map( ( a ) => a.id ) ).toEqual( [
			onFirst.id,
		] );
		expect(
			(
				await comment( LINK_PATH, asLink( token ), onSecond.id, 'x' )
			).status()
		).toBe( 404 );
		// A request can't mix dates.
		const mixed = await api.post( reviewsPath( first ), {
			headers: adminHeaders,
			data: { asset_ids: [ onSecond.id ], member_ids: [ maya ] },
		} );
		expect( mixed.status() ).toBe( 400 );

		// Signed in: an account must be linked to a profile on the team.
		const account = await createUser( 'review-member' );
		const unlinked = await anon.get( accountPath( first ), {
			headers: account.headers,
		} );
		expect( unlinked.status() ).toBe( 403 );
		expect( ( await unlinked.json() ).code ).toBe(
			'marketing_review_no_profile'
		);

		const link = await api.patch(
			`/wp-json/fair-events/v1/team-members/${ maya }`,
			{ headers: adminHeaders, data: { user_id: account.id } }
		);
		expect( link.status(), await link.text() ).toBe( 200 );
		const jonas = await createMember( 'Jonas' );
		const taken = await api.patch(
			`/wp-json/fair-events/v1/team-members/${ jonas }`,
			{ headers: adminHeaders, data: { user_id: account.id } }
		);
		expect( taken.status() ).toBe( 400 );
		expect( Object.keys( ( await taken.json() ).data.params ) ).toEqual( [
			'user_id',
		] );

		const signedIn = await anon.get( accountPath( first ), {
			headers: account.headers,
		} );
		expect( signedIn.status() ).toBe( 200 );
		const accountView = await signedIn.json();
		expect( accountView.access ).toBe( 'account' );
		// Every asset of that exact date, invited or not.
		expect( accountView.assets.map( ( a ) => a.id ) ).toEqual( [
			onFirst.id,
		] );
		expect(
			(
				await comment(
					accountPath( first ),
					account.headers,
					onFirst.id,
					'Signed in'
				)
			).status()
		).toBe( 201 );
		expect(
			(
				await comment(
					accountPath( first ),
					account.headers,
					onSecond.id,
					'Wrong date'
				)
			).status()
		).toBe( 404 );
		const secondView = await (
			await anon.get( accountPath( second ), {
				headers: account.headers,
			} )
		).json();
		expect( secondView.assets.map( ( a ) => a.id ) ).toEqual( [
			onSecond.id,
		] );

		const organizer = await organizerView( first );
		expect(
			organizer.feedback[ 0 ].comments.find(
				( c ) => 'Signed in' === c.body
			)
		).toMatchObject( { member_id: maya, via: 'account' } );

		// Leaving the series team closes both entry points.
		await removeFromTeam( master, maya );
		expect(
			(
				await anon.get( accountPath( first ), {
					headers: account.headers,
				} )
			).status()
		).toBe( 403 );
		expect(
			(
				await anon.get( LINK_PATH, { headers: asLink( token ) } )
			).status()
		).toBe( 403 );
	} );

	test( 'a retried comment is stored once and each reviewer keeps one reaction', async () => {
		const { id } = await createEvent();
		const maya = await createMember( 'Maya' );
		await addToTeam( id, maya );
		const asset = await createAsset( id, { label: 'Poster', text: 'A' } );
		const token = tokenOf(
			( await createReview( id, [ asset.id ], [ maya ] ) ).links[ 0 ].url
		);
		const key = crypto.randomUUID();

		const first = await comment(
			LINK_PATH,
			asLink( token ),
			asset.id,
			'Once',
			key
		);
		const retry = await comment(
			LINK_PATH,
			asLink( token ),
			asset.id,
			'Once',
			key
		);
		expect( first.status() ).toBe( 201 );
		expect( retry.status() ).toBe( 200 );
		expect( ( await retry.json() ).id ).toBe( ( await first.json() ).id );

		for ( const reaction of [ 'love', 'dislike', 'dislike' ] ) {
			expect(
				(
					await react(
						LINK_PATH,
						asLink( token ),
						asset.id,
						reaction
					)
				).status()
			).toBe( 200 );
		}
		const invalid = await react(
			LINK_PATH,
			asLink( token ),
			asset.id,
			'meh'
		);
		expect( invalid.status() ).toBe( 400 );
		// Stored values keep their names; reviewers see Approve and Reject.
		expect( ( await invalid.json() ).data.params.reaction ).toBe(
			'Choose “Approve” or “Reject”.'
		);
		const empty = await comment(
			LINK_PATH,
			asLink( token ),
			asset.id,
			'  \n '
		);
		expect( empty.status() ).toBe( 400 );

		const view = await organizerView( id );
		expect( view.feedback[ 0 ].comments ).toHaveLength( 1 );
		expect( view.feedback[ 0 ].reactions ).toEqual( [
			expect.objectContaining( { member_id: maya, reaction: 'dislike' } ),
		] );

		const linkView = await (
			await anon.get( LINK_PATH, { headers: asLink( token ) } )
		).json();
		expect( linkView.assets[ 0 ] ).toMatchObject( {
			reaction: 'dislike',
			comments: [ expect.objectContaining( { body: 'Once' } ) ],
		} );

		// Clearing the reaction.
		await react( LINK_PATH, asLink( token ), asset.id, null );
		expect( ( await organizerView( id ) ).feedback[ 0 ].reactions ).toEqual(
			[]
		);
	} );

	test( 'reactions saved before the verdict wording keep their value and link (#2744)', async () => {
		const { id } = await createEvent();
		const maya = await createMember( 'Maya' );
		const jonas = await createMember( 'Jonas' );
		await addToTeam( id, maya );
		await addToTeam( id, jonas );
		const v1 = await createAsset( id, { label: 'Poster', text: 'A' } );
		const v2 = await createAsset( id, { label: 'Poster', text: 'B' } );
		const token = tokenOf(
			( await createReview( id, [ v1.id ], [ maya ] ) ).links[ 0 ].url
		);
		// Rows as the earlier release stored them.
		await evalJson(
			`global $wpdb; $t = $wpdb->prefix . 'fair_events_marketing_feedback_reactions'; $now = current_time( 'mysql', true ); $wpdb->insert( $t, array( 'asset_id' => ${ v1.id }, 'member_id' => ${ maya }, 'reaction' => 'love', 'updated_at' => $now ) ); $wpdb->insert( $t, array( 'asset_id' => ${ v1.id }, 'member_id' => ${ jonas }, 'reaction' => 'dislike', 'updated_at' => $now ) ); echo 'JSON:' . wp_json_encode( true );`
		);

		// The existing link still opens its version with the saved verdict.
		const linkView = await anon.get( LINK_PATH, {
			headers: asLink( token ),
		} );
		expect( linkView.status() ).toBe( 200 );
		const linkBody = await linkView.json();
		expect( linkBody.assets.map( ( a ) => a.id ) ).toEqual( [ v1.id ] );
		expect( linkBody.assets[ 0 ].reaction ).toBe( 'love' );

		// Organizers get both reviewers' verdicts on that version.
		const feedback = ( await organizerView( id ) ).feedback.find(
			( f ) => f.asset_id === v1.id
		);
		expect(
			feedback.reactions.map( ( r ) => [ r.member_id, r.reaction ] )
		).toEqual(
			expect.arrayContaining( [
				[ maya, 'love' ],
				[ jonas, 'dislike' ],
			] )
		);

		// Changing it keeps one row; a version outside the link is refused.
		expect(
			(
				await react( LINK_PATH, asLink( token ), v1.id, 'dislike' )
			).status()
		).toBe( 200 );
		expect(
			(
				await react( LINK_PATH, asLink( token ), v2.id, 'love' )
			).status()
		).toBe( 404 );
		const after = ( await organizerView( id ) ).feedback;
		expect(
			after
				.find( ( f ) => f.asset_id === v1.id )
				.reactions.filter( ( r ) => r.member_id === maya )
		).toEqual( [ expect.objectContaining( { reaction: 'dislike' } ) ] );
		expect( after.find( ( f ) => f.asset_id === v2.id ) ).toBeUndefined();
	} );

	test( 'deleting an asset removes it and its feedback from review', async () => {
		const { id } = await createEvent();
		const maya = await createMember( 'Maya' );
		await addToTeam( id, maya );
		const keep = await createAsset( id, { label: 'Keep', text: 'A' } );
		const drop = await createAsset( id, { label: 'Drop', text: 'B' } );
		const token = tokenOf(
			( await createReview( id, [ keep.id, drop.id ], [ maya ] ) )
				.links[ 0 ].url
		);
		await comment( LINK_PATH, asLink( token ), drop.id, 'Gone soon' );

		const del = await api.delete( `${ assetsPath( id ) }/${ drop.id }`, {
			headers: adminHeaders,
		} );
		expect( del.status() ).toBe( 200 );

		const linkView = await (
			await anon.get( LINK_PATH, { headers: asLink( token ) } )
		).json();
		expect( linkView.assets.map( ( a ) => a.id ) ).toEqual( [ keep.id ] );
		const view = await organizerView( id );
		expect( view.reviews[ 0 ].asset_ids ).toEqual( [ keep.id ] );
		expect( view.feedback ).toEqual( [] );
	} );

	test( 'turning a bundle off closes access and keeps the history', async () => {
		const { id } = await createEvent();
		const maya = await createMember( 'Maya' );
		await addToTeam( id, maya );
		const asset = await createAsset( id, { label: 'Poster', text: 'A' } );
		const token = tokenOf(
			( await createReview( id, [ asset.id ], [ maya ] ) ).links[ 0 ].url
		);
		await comment( LINK_PATH, asLink( token ), asset.id, 'Before' );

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
			const page = await anon.get( '/?fair_marketing_review=link' );
			expect( page.status() ).toBe( 404 );
		} finally {
			await setBundles( {
				'marketing-assets': true,
				'team-members': true,
			} );
		}

		expect(
			(
				await anon.get( LINK_PATH, { headers: asLink( token ) } )
			).status()
		).toBe( 200 );
		const view = await organizerView( id );
		expect( view.feedback[ 0 ].comments[ 0 ].body ).toBe( 'Before' );
		const page = await anon.get( '/?fair_marketing_review=link' );
		expect( page.status() ).toBe( 200 );
		expect( page.headers()[ 'referrer-policy' ] ).toBe( 'no-referrer' );
	} );
} );
