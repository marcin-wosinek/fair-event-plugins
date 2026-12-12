/**
 * API tests for event production assets and team feedback (#2633):
 * organizer upload of named videos with revisions (#2692) and of a paired still, team review
 * and written feedback, rejected and oversized uploads that leave saved
 * assets alone, access on a generated occurrence (signed-out, removed and
 * unrelated members), cross-date asset IDs, and a marketing version used
 * as a still without mixing the two workflows' feedback, and personal
 * review links for teammates without a WordPress account: selected assets
 * only, other-date and other-workflow denial, replacement, revocation,
 * team removal, and signed-in comments kept beside link comments; and
 * Approve / Reject verdicts per still and video revision (#2744), scoped
 * like comments and kept by team profile across both entry points.
 */
import { test, expect, request } from '@playwright/test';
import { png } from '../../../../e2e/support/png.js';
import {
	BASE_URL,
	CLEANUP_HOOK_TIMEOUT_MS,
	EVENT_DATES_PATH,
	adminHeaders,
	assetsPath,
	cleanupMarketingFixtures,
	evalJson,
	setBundles,
	wp,
} from './helpers/marketing-fixtures.js';
import {
	addToTeam,
	createEventDate,
	createLinkedMember,
	createSubscriber,
} from './helpers/team-event-fixtures.js';

const USER_PASSWORD = 'Test-password-2633!';
const SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
// A minimal valid MP4 header (ftyp box): enough for type detection.
const MP4 = Buffer.concat( [
	Buffer.from( [ 0, 0, 0, 24 ] ),
	Buffer.from( 'ftypisom', 'ascii' ),
	Buffer.from( [ 0, 0, 2, 0 ] ),
	Buffer.from( 'isomiso2', 'ascii' ),
] );

const productionPath = ( id ) =>
	`${ EVENT_DATES_PATH }/${ id }/production-assets`;
const reviewPath = ( id ) => `${ EVENT_DATES_PATH }/${ id }/production-review`;
const requestsPath = ( id ) =>
	`${ EVENT_DATES_PATH }/${ id }/production-reviews`;
const LINK_PATH = '/wp-json/fair-events/v1/production-review/invitation';
const MARKETING_LINK_PATH =
	'/wp-json/fair-events/v1/marketing-review/invitation';
const TOKEN_HEADER = 'X-Fair-Marketing-Review-Token';
const asLink = ( token ) => ( { [ TOKEN_HEADER ]: token } );
const tokenOf = ( url ) => decodeURIComponent( url.split( '#' )[ 1 ] );

test.describe( 'ProductionAssetsController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	const eventDateIds = [];
	const memberIds = [];
	const attachmentIds = [];
	const userIds = [];

	/** A signed-in collaborator linked to a profile on the event's team. */
	const createCollaborator = async ( eventDateId, name ) => {
		const user = await createSubscriber(
			'production-member',
			USER_PASSWORD,
			userIds
		);
		const memberId = await createLinkedMember(
			api,
			name,
			user.id,
			memberIds
		);
		if ( eventDateId ) {
			await addToTeam( api, eventDateId, memberId );
		}
		return { ...user, memberId };
	};

	const createEvent = ( options ) =>
		createEventDate( api, eventDateIds, options );

	/** A teammate without a WordPress account. */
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

	const upload = async ( eventDateId, kind, name, mimeType, buffer ) =>
		api.post( `${ productionPath( eventDateId ) }/files`, {
			headers: adminHeaders,
			multipart: { kind, file: { name, mimeType, buffer } },
		} );

	const uploadOk = async ( eventDateId, kind, name, mimeType, buffer ) => {
		const res = await upload( eventDateId, kind, name, mimeType, buffer );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		attachmentIds.push( body.attachment_id );
		return body.attachment_id;
	};

	const create = ( eventDateId, data ) =>
		api.post( productionPath( eventDateId ), {
			headers: adminHeaders,
			data,
		} );

	const organizerView = async ( eventDateId ) => {
		const res = await api.get( productionPath( eventDateId ), {
			headers: adminHeaders,
		} );
		expect( res.status() ).toBe( 200 );
		return res.json();
	};

	const comment = ( eventDateId, headers, assetId, body, key, revisionId ) =>
		anon.post(
			`${ reviewPath( eventDateId ) }/assets/${ assetId }/comments`,
			{
				headers,
				data: {
					body,
					submission_key: key || crypto.randomUUID(),
					...( revisionId ? { revision_id: revisionId } : {} ),
				},
			}
		);

	const addRevision = ( eventDateId, assetId, attachmentId ) =>
		api.post( `${ productionPath( eventDateId ) }/${ assetId }/revisions`, {
			headers: adminHeaders,
			data: { video_attachment_id: attachmentId },
		} );

	const currentRevision = ( asset ) => asset.revisions[ 0 ].id;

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

	test( 'an organizer adds a video and a paired still; a collaborator reviews and comments', async () => {
		const { id } = await createEvent();
		const maya = await createCollaborator( id, 'Maya' );

		const videoId = await uploadOk(
			id,
			'video',
			'final.mp4',
			'video/mp4',
			MP4
		);
		const pngId = await uploadOk(
			id,
			'png',
			'poster.png',
			'image/png',
			png( 30, 20 )
		);
		const svgId = await uploadOk(
			id,
			'svg',
			'poster.svg',
			'image/svg+xml',
			Buffer.from( SVG )
		);

		const video = await create( id, {
			kind: 'video',
			title: 'Final cut',
			video_attachment_id: videoId,
		} );
		expect( video.status(), await video.text() ).toBe( 201 );
		const still = await create( id, {
			kind: 'still',
			title: 'Poster',
			attachment_id: pngId,
			source_attachment_id: svgId,
		} );
		expect( still.status(), await still.text() ).toBe( 201 );
		const stillBody = await still.json();
		expect( stillBody.image.available ).toBe( true );
		expect( stillBody.source.available ).toBe( true );

		// On return, the collaborator sees the video and the paired still.
		const view = await anon.get( reviewPath( id ), {
			headers: maya.headers,
		} );
		expect( view.status() ).toBe( 200 );
		const reviewBody = await view.json();
		expect( reviewBody.assets.map( ( a ) => a.kind ) ).toEqual( [
			'video',
			'still',
		] );
		expect( reviewBody.assets[ 0 ].video.url ).toContain( '.mp4' );
		expect( reviewBody.assets[ 1 ].image.url ).toContain( '.png' );
		expect( reviewBody.assets[ 1 ].source.url ).toContain( '.svg' );

		// Written feedback on each asset, attributed to the signed-in author.
		const key = crypto.randomUUID();
		const first = await comment(
			id,
			maya.headers,
			reviewBody.assets[ 0 ].id,
			'Cut the intro',
			key,
			currentRevision( reviewBody.assets[ 0 ] )
		);
		expect( first.status(), await first.text() ).toBe( 201 );
		const replay = await comment(
			id,
			maya.headers,
			reviewBody.assets[ 0 ].id,
			'Cut the intro',
			key,
			currentRevision( reviewBody.assets[ 0 ] )
		);
		expect( replay.status() ).toBe( 200 );
		expect( ( await replay.json() ).id ).toBe( ( await first.json() ).id );
		expect(
			(
				await comment(
					id,
					maya.headers,
					reviewBody.assets[ 1 ].id,
					'Bigger logo'
				)
			).status()
		).toBe( 201 );

		// The organizer sees each comment beside the right asset.
		const organizer = await organizerView( id );
		expect( organizer.assets[ 0 ].comments.map( ( c ) => c.body ) ).toEqual(
			[ 'Cut the intro' ]
		);
		expect( organizer.assets[ 1 ].comments.map( ( c ) => c.body ) ).toEqual(
			[ 'Bigger logo' ]
		);
		expect( organizer.assets[ 1 ].comments[ 0 ].author ).toBeTruthy();
		expect( organizer.review_url ).toContain( 'fair_production_review=' );
	} );

	test( 'rejected and oversized uploads leave saved assets and comments alone', async () => {
		const { id } = await createEvent();
		const maya = await createCollaborator( id, 'Mia' );
		const pngId = await uploadOk(
			id,
			'png',
			'kept.png',
			'image/png',
			png( 20, 20 )
		);
		const kept = await create( id, {
			kind: 'still',
			title: 'Kept',
			attachment_id: pngId,
		} );
		expect( kept.status() ).toBe( 201 );
		const keptId = ( await kept.json() ).id;
		expect(
			( await comment( id, maya.headers, keptId, 'Keep me' ) ).status()
		).toBe( 201 );

		// An unsupported type is refused with a message, nothing is stored.
		const text = await upload(
			id,
			'video',
			'notes.txt',
			'text/plain',
			Buffer.from( 'not a video' )
		);
		expect( text.status() ).toBe( 415 );
		expect( ( await text.json() ).code ).toBe(
			'production_unsupported_file'
		);

		const fakePng = await upload(
			id,
			'png',
			'fake.png',
			'image/png',
			Buffer.from( 'not an image' )
		);
		expect( fakePng.status() ).toBe( 415 );

		const unsafeSvg = await upload(
			id,
			'svg',
			'unsafe.svg',
			'image/svg+xml',
			Buffer.from(
				'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
			)
		);
		expect( unsafeSvg.status() ).toBeGreaterThanOrEqual( 400 );

		// A file that is not a video cannot be saved as one.
		const notVideo = await create( id, {
			kind: 'video',
			video_attachment_id: pngId,
		} );
		expect( notVideo.status() ).toBe( 400 );
		expect(
			( await notVideo.json() ).data.errors.video_attachment_id
		).toBeTruthy();

		// A file over the site's limit names the limit.
		const { max_upload_bytes: limit } = await organizerView( id );
		if ( limit <= 16 * 1024 * 1024 ) {
			const big = await upload(
				id,
				'video',
				'big.mp4',
				'video/mp4',
				Buffer.concat( [ MP4, Buffer.alloc( limit + 1024 ) ] )
			);
			expect( big.status() ).toBe( 413 );
			expect( ( await big.json() ).code ).toBe(
				'production_file_too_large'
			);
		} else {
			test.info().annotations.push( {
				type: 'note',
				description: `Upload limit is ${ limit } bytes; oversize case needs a limit of 16 MB or less.`,
			} );
		}

		const after = await organizerView( id );
		expect( after.assets.map( ( a ) => a.id ) ).toEqual( [ keptId ] );
		expect( after.assets[ 0 ].comments.map( ( c ) => c.body ) ).toEqual( [
			'Keep me',
		] );
	} );

	test( 'a generated occurrence uses the series team and denies everyone else', async () => {
		const { id, occurrenceIds } = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		expect( occurrenceIds.length ).toBeGreaterThan( 0 );
		const [ occurrence ] = occurrenceIds;
		const member = await createCollaborator( id, 'Olga' );
		const outsider = await createCollaborator( null, 'Otto' );
		const removed = await createCollaborator( id, 'Rita' );

		const pngId = await uploadOk(
			occurrence,
			'png',
			'occurrence.png',
			'image/png',
			png( 20, 20 )
		);
		const own = await create( occurrence, {
			kind: 'still',
			title: 'Occurrence still',
			attachment_id: pngId,
		} );
		expect( own.status(), await own.text() ).toBe( 201 );
		const ownId = ( await own.json() ).id;

		const masterPng = await uploadOk(
			id,
			'png',
			'master.png',
			'image/png',
			png( 20, 20 )
		);
		const master = await create( id, {
			kind: 'still',
			title: 'Series still',
			attachment_id: masterPng,
		} );
		const masterAssetId = ( await master.json() ).id;

		// The series' team reaches the occurrence, and sees only its own assets.
		const view = await anon.get( reviewPath( occurrence ), {
			headers: member.headers,
		} );
		expect( view.status() ).toBe( 200 );
		expect( ( await view.json() ).assets.map( ( a ) => a.id ) ).toEqual( [
			ownId,
		] );
		expect(
			(
				await comment( occurrence, member.headers, ownId, 'Fine' )
			).status()
		).toBe( 201 );

		// An ID of another date of the same series is not found.
		expect(
			(
				await comment(
					occurrence,
					member.headers,
					masterAssetId,
					'Nope'
				)
			).status()
		).toBe( 404 );
		expect(
			(
				await api.get(
					`${ productionPath( occurrence ) }/${ masterAssetId }`,
					{
						headers: adminHeaders,
					}
				)
			).status()
		).toBe( 404 );
		expect(
			(
				await api.delete(
					`${ productionPath( occurrence ) }/${ masterAssetId }`,
					{ headers: adminHeaders }
				)
			).status()
		).toBe( 404 );

		// Signed out: no read and no write.
		expect( ( await anon.get( reviewPath( occurrence ) ) ).status() ).toBe(
			401
		);
		expect(
			(
				await anon.post(
					`${ reviewPath( occurrence ) }/assets/${ ownId }/comments`,
					{ data: { body: 'x', submission_key: crypto.randomUUID() } }
				)
			).status()
		).toBe( 401 );
		expect(
			( await anon.get( productionPath( occurrence ) ) ).status()
		).toBe( 401 );

		// A member of another event, and a subscriber who is not a member.
		expect(
			(
				await anon.get( reviewPath( occurrence ), {
					headers: outsider.headers,
				} )
			).status()
		).toBe( 403 );
		expect(
			(
				await comment( occurrence, outsider.headers, ownId, 'Intruder' )
			).status()
		).toBe( 403 );
		// Team members are not organizers.
		expect(
			(
				await anon.get( productionPath( occurrence ), {
					headers: member.headers,
				} )
			).status()
		).toBe( 403 );

		// A removed member loses reading and writing.
		expect(
			(
				await anon.get( reviewPath( occurrence ), {
					headers: removed.headers,
				} )
			).status()
		).toBe( 200 );
		const gone = await api.delete(
			`${ EVENT_DATES_PATH }/${ id }/team-members/${ removed.memberId }`,
			{ headers: adminHeaders }
		);
		expect( gone.ok(), await gone.text() ).toBeTruthy();
		expect(
			(
				await anon.get( reviewPath( occurrence ), {
					headers: removed.headers,
				} )
			).status()
		).toBe( 403 );
		expect(
			(
				await comment( occurrence, removed.headers, ownId, 'Late' )
			).status()
		).toBe( 403 );

		// The organizer's list kept only what was allowed.
		const organizer = await organizerView( occurrence );
		expect( organizer.assets[ 0 ].comments.map( ( c ) => c.body ) ).toEqual(
			[ 'Fine' ]
		);
	} );

	test( 'a marketing version shares its files with production and keeps its own feedback', async () => {
		const { id } = await createEvent();
		const other = await createEvent();
		const maya = await createCollaborator( id, 'Mara' );

		const marketingPng = await uploadOk(
			id,
			'png',
			'poster-a.png',
			'image/png',
			png( 24, 24 )
		);
		const marketingSvg = await ( async () => {
			const res = await api.post( `${ assetsPath( id ) }/sources`, {
				headers: adminHeaders,
				multipart: {
					file: {
						name: 'poster-a.svg',
						mimeType: 'image/svg+xml',
						buffer: Buffer.from( SVG ),
					},
				},
			} );
			const body = await res.json();
			expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
			attachmentIds.push( body.attachment_id );
			return body.attachment_id;
		} )();
		const makeVersion = async ( data ) => {
			const res = await api.post( assetsPath( id ), {
				headers: adminHeaders,
				data: { label: 'Poster', ...data },
			} );
			const body = await res.json();
			expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
			return body;
		};
		const versionA = await makeVersion( {
			attachment_id: marketingPng,
			source_attachment_id: marketingSvg,
		} );
		const otherPng = await uploadOk(
			id,
			'png',
			'poster-b.png',
			'image/png',
			png( 25, 25 )
		);
		const versionB = await makeVersion( { attachment_id: otherPng } );
		const foreign = await api.post( assetsPath( other.id ), {
			headers: adminHeaders,
			data: { label: 'Poster', text: 'Other date' },
		} );
		const foreignId = ( await foreign.json() ).id;

		// A version of another date, or one with no files, is refused.
		expect(
			(
				await create( id, {
					kind: 'still',
					marketing_asset_id: foreignId,
				} )
			).status()
		).toBe( 404 );

		const linked = await create( id, {
			kind: 'still',
			marketing_asset_id: versionA.id,
		} );
		expect( linked.status(), await linked.text() ).toBe( 201 );
		const linkedBody = await linked.json();
		expect( linkedBody.title ).toBe( 'Poster' );
		expect( linkedBody.image.attachment_id ).toBe( marketingPng );
		expect( linkedBody.source.attachment_id ).toBe( marketingSvg );
		expect( linkedBody.marketing_asset_id ).toBe( versionA.id );

		// The exact version is used once.
		expect(
			(
				await create( id, {
					kind: 'still',
					marketing_asset_id: versionA.id,
				} )
			).status()
		).toBe( 409 );

		// The version's files stay fixed while production uses them.
		const locked = await api.put(
			`${ assetsPath( id ) }/${ versionA.id }`,
			{
				headers: adminHeaders,
				data: { attachment_id: otherPng },
			}
		);
		expect( locked.status() ).toBe( 409 );
		const sibling = await api.get(
			`${ assetsPath( id ) }/${ versionB.id }`,
			{
				headers: adminHeaders,
			}
		);
		expect( ( await sibling.json() ).in_review ).toBe( false );

		// Production feedback stays in production.
		expect(
			(
				await comment(
					id,
					maya.headers,
					linkedBody.id,
					'Production note'
				)
			).status()
		).toBe( 201 );
		const marketingView = await api.get(
			`${ EVENT_DATES_PATH }/${ id }/marketing-reviews`,
			{ headers: adminHeaders }
		);
		expect( JSON.stringify( await marketingView.json() ) ).not.toContain(
			'Production note'
		);

		// Unlinking removes the still from production only.
		const removedStill = await api.delete(
			`${ productionPath( id ) }/${ linkedBody.id }`,
			{ headers: adminHeaders }
		);
		expect( removedStill.status() ).toBe( 200 );
		const stillThere = await api.get(
			`${ assetsPath( id ) }/${ versionA.id }`,
			{
				headers: adminHeaders,
			}
		);
		expect( stillThere.status() ).toBe( 200 );
		const versionBody = await stillThere.json();
		expect( versionBody.attachment_id ).toBe( marketingPng );
		expect( versionBody.source_attachment_id ).toBe( marketingSvg );
		expect( versionBody.in_review ).toBe( false );
		expect( ( await organizerView( id ) ).assets ).toEqual( [] );
	} );

	test( 'removing an attachment shows the file as unavailable, and deleting the date drops its production records', async () => {
		const { id } = await createEvent();
		const pngId = await uploadOk(
			id,
			'png',
			'gone.png',
			'image/png',
			png( 20, 20 )
		);
		const still = await create( id, {
			kind: 'still',
			title: 'Fragile',
			attachment_id: pngId,
		} );
		const stillId = ( await still.json() ).id;

		await wp( 'post', 'delete', String( pngId ), '--force' );
		const view = await organizerView( id );
		expect( view.assets[ 0 ].image.available ).toBe( false );
		expect( view.assets[ 0 ].image.unavailable_reason ).toBe( 'missing' );

		const del = await api.delete( `${ EVENT_DATES_PATH }/${ id }`, {
			headers: adminHeaders,
			params: { force: true },
		} );
		expect( del.ok(), await del.text() ).toBeTruthy();
		const after = await api.get( `${ productionPath( id ) }/${ stillId }`, {
			headers: adminHeaders,
		} );
		expect( after.status() ).toBe( 404 );
	} );

	test( 'personal links give a teammate without an account the selected assets only', async () => {
		const { id } = await createEvent();
		const other = await createEvent();
		const maya = await createCollaborator( id, 'Maya' );
		const jonas = await createMember( 'Jonas' );
		await addToTeam( api, id, jonas );
		const outsider = await createMember( 'Outsider' );

		const videoId = await uploadOk(
			id,
			'video',
			'final.mp4',
			'video/mp4',
			MP4
		);
		const pngA = await uploadOk(
			id,
			'png',
			'a.png',
			'image/png',
			png( 20, 20 )
		);
		const pngB = await uploadOk(
			id,
			'png',
			'b.png',
			'image/png',
			png( 22, 22 )
		);
		const video = await (
			await create( id, {
				kind: 'video',
				video_attachment_id: videoId,
			} )
		).json();
		const stillA = await (
			await create( id, {
				kind: 'still',
				title: 'Poster',
				attachment_id: pngA,
			} )
		).json();
		const stillB = await (
			await create( id, {
				kind: 'still',
				title: 'Banner',
				attachment_id: pngB,
			} )
		).json();
		const foreignPng = await uploadOk(
			other.id,
			'png',
			'c.png',
			'image/png',
			png( 24, 24 )
		);
		const foreignStill = await (
			await create( other.id, {
				kind: 'still',
				title: 'Elsewhere',
				attachment_id: foreignPng,
			} )
		).json();

		// Requests need existing assets of this date and current teammates.
		const requestFor = ( eventDateId, assetIds, ids ) =>
			api.post( requestsPath( eventDateId ), {
				headers: adminHeaders,
				data: { asset_ids: assetIds, member_ids: ids },
			} );
		expect(
			( await requestFor( id, [ foreignStill.id ], [ jonas ] ) ).status()
		).toBe( 400 );
		expect(
			( await requestFor( id, [ video.id ], [ outsider ] ) ).status()
		).toBe( 400 );
		expect( ( await requestFor( id, [], [ jonas ] ) ).status() ).toBe(
			400
		);
		expect(
			(
				await anon.post( requestsPath( id ), {
					data: { asset_ids: [ video.id ], member_ids: [ jonas ] },
				} )
			).status()
		).toBe( 401 );

		const created = await requestFor(
			id,
			[ video.id, stillA.id ],
			[ jonas ]
		);
		const createdBody = await created.json();
		expect( created.status(), JSON.stringify( createdBody ) ).toBe( 201 );
		expect( createdBody.links ).toHaveLength( 1 );
		expect( createdBody.links[ 0 ].url ).toContain(
			'fair_production_review=link#'
		);
		const token = tokenOf( createdBody.links[ 0 ].url );
		const link = createdBody.links[ 0 ];

		// The link shows the selected assets, not the other still.
		const view = await anon.get( LINK_PATH, { headers: asLink( token ) } );
		expect( view.status() ).toBe( 200 );
		const viewBody = await view.json();
		expect( viewBody.access ).toBe( 'link' );
		expect( viewBody.reviewer ).toBe( 'Jonas Review' );
		expect( viewBody.assets.map( ( a ) => a.id ) ).toEqual( [
			video.id,
			stillA.id,
		] );
		expect( JSON.stringify( viewBody ) ).not.toContain( 'b.png' );

		// Feedback outside the selection, or without a link, is refused.
		const notSelected = await anon.post(
			`${ LINK_PATH }/assets/${ stillB.id }/comments`,
			{
				headers: asLink( token ),
				data: { body: 'Nope', submission_key: crypto.randomUUID() },
			}
		);
		expect( notSelected.status() ).toBe( 404 );
		const foreign = await anon.post(
			`${ LINK_PATH }/assets/${ foreignStill.id }/comments`,
			{
				headers: asLink( token ),
				data: { body: 'Nope', submission_key: crypto.randomUUID() },
			}
		);
		expect( foreign.status() ).toBe( 404 );
		expect( ( await anon.get( LINK_PATH ) ).status() ).toBe( 401 );
		expect(
			(
				await anon.get( LINK_PATH, {
					headers: asLink( token.slice( 0, -2 ) + 'xx' ),
				} )
			).status()
		).toBe( 401 );

		// Feedback is attributed to the invited teammate; a retry stores one.
		const key = crypto.randomUUID();
		const post = ( assetId, body, submissionKey ) =>
			anon.post( `${ LINK_PATH }/assets/${ assetId }/comments`, {
				headers: asLink( token ),
				data: {
					body,
					submission_key: submissionKey || key,
					...( assetId === video.id
						? { revision_id: currentRevision( video ) }
						: {} ),
				},
			} );
		const first = await post( video.id, 'Trim the end' );
		expect( first.status() ).toBe( 201 );
		const firstBody = await first.json();
		expect( firstBody.author ).toBe( 'Jonas Review' );
		const replay = await post( video.id, 'Trim the end' );
		expect( replay.status() ).toBe( 200 );
		expect( ( await replay.json() ).id ).toBe( firstBody.id );
		expect(
			(
				await post( stillA.id, 'Bigger logo', crypto.randomUUID() )
			).status()
		).toBe( 201 );

		// A signed-in comment sits beside the link comments, unchanged.
		const signed = await comment(
			id,
			maya.headers,
			video.id,
			'Great cut',
			undefined,
			currentRevision( video )
		);
		expect( signed.status() ).toBe( 201 );
		expect( ( await signed.json() ).author ).toBeTruthy();

		const organizer = await organizerView( id );
		const videoComments = organizer.assets[ 0 ].comments;
		expect( videoComments.map( ( c ) => [ c.body, c.via ] ) ).toEqual( [
			[ 'Trim the end', 'link' ],
			[ 'Great cut', 'account' ],
		] );
		expect( videoComments[ 0 ].author ).toBe( 'Jonas Review' );
		expect( organizer.reviews ).toHaveLength( 1 );
		expect( organizer.reviews[ 0 ].asset_ids ).toEqual( [
			video.id,
			stillA.id,
		] );
		expect( organizer.reviews[ 0 ].invitations[ 0 ].active ).toBe( true );

		// The link reader sees only their own comments.
		const own = await (
			await anon.get( LINK_PATH, { headers: asLink( token ) } )
		).json();
		expect( own.assets[ 0 ].comments.map( ( c ) => c.body ) ).toEqual( [
			'Trim the end',
		] );

		// A signed-in teammate's view is unchanged by link comments.
		const signedView = await (
			await anon.get( reviewPath( id ), { headers: maya.headers } )
		).json();
		expect( signedView.assets ).toHaveLength( 3 );
		expect(
			signedView.assets[ 0 ].comments.map( ( c ) => c.body )
		).toEqual( [ 'Great cut' ] );

		// Replacing closes the old link, keeps the feedback and the scope.
		const replaced = await api.post(
			`${ requestsPath( id ) }/invitations/${ link.invitation_id }/replace`,
			{ headers: adminHeaders }
		);
		expect( replaced.status() ).toBe( 201 );
		const fresh = await replaced.json();
		const freshToken = tokenOf( fresh.url );
		const closed = await anon.get( LINK_PATH, {
			headers: asLink( token ),
		} );
		expect( closed.status() ).toBe( 403 );
		expect( ( await closed.json() ).code ).toBe(
			'marketing_review_link_inactive'
		);
		const reopened = await (
			await anon.get( LINK_PATH, { headers: asLink( freshToken ) } )
		).json();
		expect( reopened.assets.map( ( a ) => a.id ) ).toEqual( [
			video.id,
			stillA.id,
		] );
		expect( reopened.assets[ 0 ].comments.map( ( c ) => c.body ) ).toEqual(
			[ 'Trim the end' ]
		);

		// Another date cannot manage this link.
		expect(
			(
				await api.post(
					`${ requestsPath( other.id ) }/invitations/${ fresh.invitation_id }/revoke`,
					{ headers: adminHeaders }
				)
			).status()
		).toBe( 404 );

		// Revoking closes review access; the feedback stays.
		const revoked = await api.post(
			`${ requestsPath( id ) }/invitations/${ fresh.invitation_id }/revoke`,
			{ headers: adminHeaders }
		);
		expect( revoked.status() ).toBe( 200 );
		expect(
			(
				await anon.get( LINK_PATH, { headers: asLink( freshToken ) } )
			).status()
		).toBe( 403 );
		expect(
			( await post( video.id, 'Late', crypto.randomUUID() ) ).status()
		).toBe( 403 );
		const afterRevoke = await organizerView( id );
		expect( afterRevoke.assets[ 0 ].comments ).toHaveLength( 2 );
		expect(
			afterRevoke.reviews[ 0 ].invitations.map( ( i ) => i.active )
		).toEqual( [ false, false ] );
	} );

	test( 'links work in their own workflow only, and leaving the team revokes them', async () => {
		const { id } = await createEvent();
		const jonas = await createMember( 'Jonas' );
		await addToTeam( api, id, jonas );

		const pngId = await uploadOk(
			id,
			'png',
			'p.png',
			'image/png',
			png( 20, 20 )
		);
		const still = await (
			await create( id, {
				kind: 'still',
				title: 'Poster',
				attachment_id: pngId,
			} )
		).json();
		const marketingAsset = await api.post( assetsPath( id ), {
			headers: adminHeaders,
			data: { label: 'Poster', text: 'Copy' },
		} );
		const marketing = await marketingAsset.json();
		expect( marketingAsset.status(), JSON.stringify( marketing ) ).toBe(
			201
		);

		const production = await (
			await api.post( requestsPath( id ), {
				headers: adminHeaders,
				data: { asset_ids: [ still.id ], member_ids: [ jonas ] },
			} )
		).json();
		const design = await api.post(
			`${ EVENT_DATES_PATH }/${ id }/marketing-reviews`,
			{
				headers: adminHeaders,
				data: { asset_ids: [ marketing.id ], member_ids: [ jonas ] },
			}
		);
		const designBody = await design.json();
		expect( design.status(), JSON.stringify( designBody ) ).toBe( 201 );
		const productionToken = tokenOf( production.links[ 0 ].url );
		const designToken = tokenOf( designBody.links[ 0 ].url );

		// Each token only opens its own workflow, whatever IDs it lists.
		expect(
			(
				await anon.get( MARKETING_LINK_PATH, {
					headers: asLink( productionToken ),
				} )
			).status()
		).toBe( 401 );
		expect(
			(
				await anon.get( LINK_PATH, { headers: asLink( designToken ) } )
			).status()
		).toBe( 401 );
		expect(
			(
				await anon.get( LINK_PATH, {
					headers: asLink( productionToken ),
				} )
			).status()
		).toBe( 200 );
		expect(
			(
				await anon.get( MARKETING_LINK_PATH, {
					headers: asLink( designToken ),
				} )
			).status()
		).toBe( 200 );

		// A request lists one workflow's assets: no cross-workflow IDs.
		const crossed = await api.post( requestsPath( id ), {
			headers: adminHeaders,
			data: { asset_ids: [ marketing.id + 1000 ], member_ids: [ jonas ] },
		} );
		expect( crossed.status() ).toBe( 400 );

		// Each workflow lists and manages only its own requests.
		const designList = await (
			await api.get( `${ EVENT_DATES_PATH }/${ id }/marketing-reviews`, {
				headers: adminHeaders,
			} )
		).json();
		expect( designList.reviews ).toHaveLength( 1 );
		expect( ( await organizerView( id ) ).reviews ).toHaveLength( 1 );
		expect(
			(
				await api.post(
					`${ requestsPath( id ) }/invitations/${ designBody.links[ 0 ].invitation_id }/revoke`,
					{ headers: adminHeaders }
				)
			).status()
		).toBe( 404 );
		expect(
			(
				await api.post(
					`${ EVENT_DATES_PATH }/${ id }/marketing-reviews/invitations/${ production.links[ 0 ].invitation_id }/revoke`,
					{ headers: adminHeaders }
				)
			).status()
		).toBe( 404 );

		// Removing the still takes it out of the request.
		await api.delete( `${ productionPath( id ) }/${ still.id }`, {
			headers: adminHeaders,
		} );
		const emptied = await (
			await anon.get( LINK_PATH, { headers: asLink( productionToken ) } )
		).json();
		expect( emptied.assets ).toEqual( [] );

		// Leaving the team revokes the link for good, even when added back.
		await api.delete(
			`${ EVENT_DATES_PATH }/${ id }/team-members/${ jonas }`,
			{
				headers: adminHeaders,
			}
		);
		await addToTeam( api, id, jonas );
		const back = await anon.get( LINK_PATH, {
			headers: asLink( productionToken ),
		} );
		expect( back.status() ).toBe( 403 );
		expect( ( await back.json() ).code ).toBe(
			'marketing_review_link_inactive'
		);
	} );

	test( 'an event holds several named videos with revisions and revision-specific feedback (#2692)', async () => {
		const { id } = await createEvent();
		const { id: otherId } = await createEvent();
		const maya = await createCollaborator( id, 'Nora' );
		const story1 = await uploadOk(
			id,
			'video',
			'story-1.mp4',
			'video/mp4',
			MP4
		);
		const whatsapp = await uploadOk(
			id,
			'video',
			'whatsapp.mp4',
			'video/mp4',
			MP4
		);

		const storyRes = await create( id, {
			kind: 'video',
			title: 'Instagram Story',
			video_attachment_id: story1,
		} );
		expect( storyRes.status(), await storyRes.text() ).toBe( 201 );
		const story = await storyRes.json();
		const whatsappRes = await create( id, {
			kind: 'video',
			title: 'WhatsApp',
			video_attachment_id: whatsapp,
		} );
		expect( whatsappRes.status(), await whatsappRes.text() ).toBe( 201 );
		const whatsappVideo = await whatsappRes.json();
		expect( story.revisions ).toHaveLength( 1 );
		expect( story.revisions[ 0 ] ).toMatchObject( {
			number: 1,
			current: true,
		} );

		// Feedback on revision 1 of each video.
		const firstRevision = currentRevision( story );
		expect(
			(
				await comment(
					id,
					maya.headers,
					story.id,
					'Story: shorter',
					undefined,
					firstRevision
				)
			).status()
		).toBe( 201 );
		expect(
			(
				await comment(
					id,
					maya.headers,
					whatsappVideo.id,
					'WhatsApp: add subtitles',
					undefined,
					currentRevision( whatsappVideo )
				)
			).status()
		).toBe( 201 );

		// Feedback names the exact revision of a video.
		const noRevision = await comment(
			id,
			maya.headers,
			story.id,
			'Which cut?'
		);
		expect( noRevision.status() ).toBe( 400 );
		expect(
			( await noRevision.json() ).data.errors.revision_id
		).toBeTruthy();
		const foreignRevision = await comment(
			id,
			maya.headers,
			story.id,
			'Wrong video',
			undefined,
			currentRevision( whatsappVideo )
		);
		expect( foreignRevision.status() ).toBe( 404 );

		// A reviewer opened revision 1; revision 2 arrives; revision 1 still takes feedback.
		const story2 = await uploadOk(
			id,
			'video',
			'story-2.mp4',
			'video/mp4',
			MP4
		);
		const revised = await addRevision( id, story.id, story2 );
		expect( revised.status(), await revised.text() ).toBe( 201 );
		const revisedBody = await revised.json();
		expect( revisedBody.revisions.map( ( r ) => r.number ) ).toEqual( [
			2, 1,
		] );
		expect( revisedBody.revisions[ 0 ].current ).toBe( true );
		expect( revisedBody.video.attachment_id ).toBe( story2 );
		expect(
			(
				await comment(
					id,
					maya.headers,
					story.id,
					'Story: late note on cut 1',
					undefined,
					firstRevision
				)
			).status()
		).toBe( 201 );
		expect(
			(
				await comment(
					id,
					maya.headers,
					story.id,
					'Story: cut 2 is better',
					undefined,
					currentRevision( revisedBody )
				)
			).status()
		).toBe( 201 );

		// The organizer sees every video; feedback sits on its revision; WhatsApp is untouched.
		const organizer = await organizerView( id );
		const byTitle = Object.fromEntries(
			organizer.assets.map( ( a ) => [ a.title, a ] )
		);
		expect( Object.keys( byTitle ).sort() ).toEqual( [
			'Instagram Story',
			'WhatsApp',
		] );
		const storyComments = byTitle[ 'Instagram Story' ].comments;
		expect(
			storyComments
				.filter( ( c ) => c.revision_id === firstRevision )
				.map( ( c ) => c.body )
		).toEqual( [ 'Story: shorter', 'Story: late note on cut 1' ] );
		expect(
			storyComments
				.filter(
					( c ) =>
						c.revision_id ===
						currentRevision( byTitle[ 'Instagram Story' ] )
				)
				.map( ( c ) => c.body )
		).toEqual( [ 'Story: cut 2 is better' ] );
		expect( byTitle.WhatsApp.revisions ).toHaveLength( 1 );
		expect( byTitle.WhatsApp.video.attachment_id ).toBe( whatsapp );
		expect( byTitle.WhatsApp.comments.map( ( c ) => c.body ) ).toEqual( [
			'WhatsApp: add subtitles',
		] );

		// A revision cannot be added to another event's video, nor to a still.
		const foreign = await addRevision( otherId, story.id, story2 );
		expect( foreign.status() ).toBe( 404 );
		expect( ( await organizerView( otherId ) ).assets ).toEqual( [] );
	} );

	test( 'verdicts belong to one still or revision, count each reviewer once and stay in scope (#2744)', async () => {
		const { id } = await createEvent();
		const other = await createEvent();
		const ana = await createCollaborator( id, 'Ana' );
		const jonas = await createMember( 'Jonas' );
		await addToTeam( api, id, jonas );

		const videoFile = await uploadOk(
			id,
			'video',
			'cut-1.mp4',
			'video/mp4',
			MP4
		);
		const otherVideoFile = await uploadOk(
			id,
			'video',
			'other.mp4',
			'video/mp4',
			MP4
		);
		const stillFile = await uploadOk(
			id,
			'png',
			'poster.png',
			'image/png',
			png( 20, 20 )
		);
		const bannerFile = await uploadOk(
			id,
			'png',
			'banner.png',
			'image/png',
			png( 21, 21 )
		);
		const video = await (
			await create( id, {
				kind: 'video',
				title: 'Story',
				video_attachment_id: videoFile,
			} )
		).json();
		const otherVideo = await (
			await create( id, {
				kind: 'video',
				title: 'Clip',
				video_attachment_id: otherVideoFile,
			} )
		).json();
		const still = await (
			await create( id, {
				kind: 'still',
				title: 'Poster',
				attachment_id: stillFile,
			} )
		).json();
		const banner = await (
			await create( id, {
				kind: 'still',
				title: 'Banner',
				attachment_id: bannerFile,
			} )
		).json();
		const rev1 = currentRevision( video );

		// Links for Jonas (video and poster only) and for Ana.
		const links = await (
			await api.post( requestsPath( id ), {
				headers: adminHeaders,
				data: {
					asset_ids: [ video.id, still.id ],
					member_ids: [ jonas, ana.memberId ],
				},
			} )
		).json();
		const linkOf = ( memberId ) =>
			links.links.find( ( l ) => l.member_id === memberId );
		const jonasToken = tokenOf( linkOf( jonas ).url );
		const anaToken = tokenOf( linkOf( ana.memberId ).url );

		const signedIn = ( headers, assetId, data, eventDateId = id ) =>
			anon.put(
				`${ reviewPath( eventDateId ) }/assets/${ assetId }/verdict`,
				{ headers, data }
			);
		const viaLink = ( token, assetId, data ) =>
			anon.put( `${ LINK_PATH }/assets/${ assetId }/verdict`, {
				headers: asLink( token ),
				data,
			} );
		const verdictRows = () =>
			evalJson(
				`global $wpdb; echo 'JSON:' . wp_json_encode( $wpdb->get_results( $wpdb->prepare( 'SELECT asset_id, revision_id, member_id, verdict FROM %i WHERE asset_id IN ( %d, %d, %d, %d ) ORDER BY asset_id, revision_id, member_id', $wpdb->prefix . 'fair_events_production_verdicts', ${ video.id }, ${ otherVideo.id }, ${ still.id }, ${ banner.id } ), ARRAY_A ) );`
			);

		// Signed in: approve the still, reject revision 1.
		const approved = await signedIn( ana.headers, still.id, {
			verdict: 'approve',
		} );
		expect( approved.status(), await approved.text() ).toBe( 200 );
		expect( await approved.json() ).toEqual( {
			asset_id: still.id,
			revision_id: null,
			verdict: 'approve',
		} );
		expect(
			(
				await signedIn( ana.headers, video.id, {
					verdict: 'reject',
					revision_id: rev1,
				} )
			).status()
		).toBe( 200 );
		// Through a link: Jonas approves revision 1.
		expect(
			(
				await viaLink( jonasToken, video.id, {
					verdict: 'approve',
					revision_id: rev1,
				} )
			).status()
		).toBe( 200 );
		// Ana's link updates her one verdict instead of adding another.
		expect(
			(
				await viaLink( anaToken, video.id, {
					verdict: 'approve',
					revision_id: rev1,
				} )
			).status()
		).toBe( 200 );

		let view = await organizerView( id );
		const byId = ( v, assetId ) =>
			v.assets.find( ( a ) => a.id === assetId );
		expect( byId( view, video.id ).verdicts ).toEqual(
			expect.arrayContaining( [
				expect.objectContaining( {
					revision_id: rev1,
					member: 'Ana Production',
					verdict: 'approve',
					via: 'link',
				} ),
				expect.objectContaining( {
					revision_id: rev1,
					member: 'Jonas Review',
					verdict: 'approve',
					via: 'link',
				} ),
			] )
		);
		expect( byId( view, video.id ).verdicts ).toHaveLength( 2 );
		expect( byId( view, still.id ).verdicts ).toEqual( [
			expect.objectContaining( {
				revision_id: null,
				member: 'Ana Production',
				verdict: 'approve',
				via: 'account',
			} ),
		] );

		// A new revision starts without verdicts; revision 1 keeps its own.
		const nextFile = await uploadOk(
			id,
			'video',
			'cut-2.mp4',
			'video/mp4',
			MP4
		);
		const revised = await (
			await addRevision( id, video.id, nextFile )
		).json();
		const rev2 = currentRevision( revised );
		expect( rev2 ).not.toBe( rev1 );
		view = await organizerView( id );
		const verdicts = byId( view, video.id ).verdicts;
		expect(
			verdicts.filter( ( v ) => v.revision_id === rev1 )
		).toHaveLength( 2 );
		expect( verdicts.filter( ( v ) => v.revision_id === rev2 ) ).toEqual(
			[]
		);
		// An earlier revision in scope still takes a verdict.
		expect(
			(
				await signedIn( ana.headers, video.id, {
					verdict: 'reject',
					revision_id: rev1,
				} )
			).status()
		).toBe( 200 );

		// Each reviewer reads back only their own verdicts.
		const jonasView = await (
			await anon.get( LINK_PATH, { headers: asLink( jonasToken ) } )
		).json();
		expect( byId( jonasView, video.id ).verdicts ).toEqual( [
			expect.objectContaining( {
				revision_id: rev1,
				verdict: 'approve',
			} ),
		] );
		const anaView = await (
			await anon.get( reviewPath( id ), { headers: ana.headers } )
		).json();
		expect(
			byId( anaView, video.id ).verdicts.map( ( v ) => v.verdict )
		).toEqual( [ 'reject' ] );

		// Clearing removes only that verdict.
		const cleared = await viaLink( jonasToken, video.id, {
			verdict: null,
			revision_id: rev1,
		} );
		expect( cleared.status() ).toBe( 200 );
		expect( ( await cleared.json() ).verdict ).toBeNull();
		const before = await verdictRows();
		expect( before ).toHaveLength( 2 );

		// Out of scope or malformed: refused, nothing written.
		const refused = [
			[
				await viaLink( jonasToken, banner.id, { verdict: 'approve' } ),
				404,
			],
			[
				await viaLink( jonasToken, video.id, {
					verdict: 'approve',
					revision_id: currentRevision( otherVideo ),
				} ),
				404,
			],
			[
				await viaLink( jonasToken, video.id, { verdict: 'approve' } ),
				400,
			],
			[
				await viaLink( jonasToken, still.id, {
					verdict: 'approve',
					revision_id: rev1,
				} ),
				400,
			],
			[ await viaLink( jonasToken, still.id, { verdict: 'love' } ), 400 ],
			[
				await viaLink( 'not-a-real-token-0000000000', still.id, {
					verdict: 'approve',
				} ),
				401,
			],
			[ await signedIn( {}, still.id, { verdict: 'approve' } ), 401 ],
			[
				await signedIn(
					ana.headers,
					still.id,
					{ verdict: 'approve' },
					other.id
				),
				403,
			],
		];
		for ( const [ res, status ] of refused ) {
			expect( res.status(), await res.text() ).toBe( status );
		}

		// A marketing link never acts on production verdicts.
		const marketingPng = await uploadOk(
			id,
			'png',
			'design.png',
			'image/png',
			png( 23, 23 )
		);
		const design = await (
			await api.post( assetsPath( id ), {
				headers: adminHeaders,
				data: { label: 'Design', attachment_id: marketingPng },
			} )
		).json();
		const designLinks = await (
			await api.post( `${ EVENT_DATES_PATH }/${ id }/marketing-reviews`, {
				headers: adminHeaders,
				data: { asset_ids: [ design.id ], member_ids: [ jonas ] },
			} )
		).json();
		const designToken = tokenOf( designLinks.links[ 0 ].url );
		expect(
			(
				await viaLink( designToken, still.id, { verdict: 'reject' } )
			).status()
		).toBe( 401 );
		// … and a production link never acts on marketing reactions.
		expect(
			(
				await anon.put(
					`${ MARKETING_LINK_PATH }/assets/${ design.id }/reaction`,
					{
						headers: asLink( jonasToken ),
						data: { reaction: 'love' },
					}
				)
			).status()
		).toBe( 401 );

		// A revoked link stops writing.
		await api.post(
			`${ requestsPath( id ) }/invitations/${ linkOf( jonas ).invitation_id }/revoke`,
			{ headers: adminHeaders }
		);
		expect(
			(
				await viaLink( jonasToken, still.id, { verdict: 'reject' } )
			).status()
		).toBe( 403 );
		expect( await verdictRows() ).toEqual( before );

		// Removing an asset removes its verdicts.
		expect(
			(
				await api.delete( `${ productionPath( id ) }/${ still.id }`, {
					headers: adminHeaders,
				} )
			).status()
		).toBe( 200 );
		const remaining = await verdictRows();
		expect( remaining.map( ( r ) => Number( r.asset_id ) ) ).toEqual( [
			video.id,
		] );

		// Deleting the date removes the rest.
		const del = await api.delete( `${ EVENT_DATES_PATH }/${ id }`, {
			headers: adminHeaders,
			params: { force: true },
		} );
		expect( del.ok(), await del.text() ).toBeTruthy();
		expect( await verdictRows() ).toEqual( [] );
	} );

	test( 'a rejected revision keeps the saved videos and feedback and removes its own upload', async () => {
		const { id } = await createEvent();
		const maya = await createCollaborator( id, 'Olga' );
		const first = await uploadOk(
			id,
			'video',
			'one.mp4',
			'video/mp4',
			MP4
		);
		const videoRes = await create( id, {
			kind: 'video',
			title: 'Teaser',
			video_attachment_id: first,
		} );
		const video = await videoRes.json();
		expect(
			(
				await comment(
					id,
					maya.headers,
					video.id,
					'Keep me',
					undefined,
					currentRevision( video )
				)
			).status()
		).toBe( 201 );

		// A file that is not a video is refused; the current revision stays.
		const pngId = await uploadOk(
			id,
			'png',
			'cover.png',
			'image/png',
			png( 20, 20 )
		);
		const notVideo = await addRevision( id, video.id, pngId );
		expect( notVideo.status() ).toBe( 400 );
		expect(
			( await notVideo.json() ).data.errors.video_attachment_id
		).toBeTruthy();
		expect(
			( await addRevision( id, video.id, 999999999 ) ).status()
		).toBe( 400 );

		// An upload that is never saved is removed; the file production holds is not.
		const orphan = await uploadOk(
			id,
			'video',
			'orphan.mp4',
			'video/mp4',
			MP4
		);
		expect( ( await addRevision( id, 999999999, orphan ) ).status() ).toBe(
			404
		);
		const reusedFile = await addRevision( id, 999999999, first );
		expect( reusedFile.status() ).toBe( 404 );
		const exists = await evalJson(
			`echo 'JSON:' . wp_json_encode( array( 'orphan' => (bool) get_post( ${ orphan } ), 'first' => (bool) get_post( ${ first } ) ) );`
		);
		expect( exists ).toEqual( { orphan: false, first: true } );

		const second = await uploadOk(
			id,
			'video',
			'two.mp4',
			'video/mp4',
			MP4
		);
		expect( ( await addRevision( id, video.id, second ) ).status() ).toBe(
			201
		);

		const after = await organizerView( id );
		const kept = after.assets.find( ( a ) => a.id === video.id );
		expect( kept.comments.map( ( c ) => c.body ) ).toEqual( [ 'Keep me' ] );
		expect( kept.revisions.map( ( r ) => r.number ) ).toEqual( [ 2, 1 ] );
		expect( kept.video.attachment_id ).toBe( second );
	} );

	test( 'the review page denies a stranger the videos and revision-specific feedback', async () => {
		const { id } = await createEvent();
		const { id: otherId } = await createEvent();
		const maya = await createCollaborator( id, 'Pia' );
		const outsider = await createCollaborator( otherId, 'Quinn' );
		const file = await uploadOk(
			id,
			'video',
			'clip.mp4',
			'video/mp4',
			MP4
		);
		const video = await (
			await create( id, {
				kind: 'video',
				title: 'Clip',
				video_attachment_id: file,
			} )
		).json();

		expect( ( await anon.get( reviewPath( id ) ) ).status() ).toBe( 401 );
		expect(
			(
				await anon.get( reviewPath( id ), {
					headers: outsider.headers,
				} )
			).status()
		).toBeGreaterThanOrEqual( 403 );
		expect(
			(
				await comment(
					id,
					outsider.headers,
					video.id,
					'Hi',
					undefined,
					currentRevision( video )
				)
			).status()
		).toBeGreaterThanOrEqual( 403 );

		// An event member cannot use another date's route for this revision.
		expect(
			(
				await comment(
					otherId,
					outsider.headers,
					video.id,
					'Cross',
					undefined,
					currentRevision( video )
				)
			).status()
		).toBe( 404 );
		expect(
			(
				await comment(
					id,
					maya.headers,
					video.id,
					'Fine',
					undefined,
					currentRevision( video )
				)
			).status()
		).toBe( 201 );
		const mine = await (
			await anon.get( reviewPath( id ), { headers: maya.headers } )
		).json();
		expect( mine.assets[ 0 ].comments[ 0 ].revision_id ).toBe(
			currentRevision( video )
		);
	} );

	test( 'the upgrade moves a single final video and its feedback to revision 1, once', async () => {
		const { id } = await createEvent();
		const file = await uploadOk(
			id,
			'video',
			'legacy.mp4',
			'video/mp4',
			MP4
		);
		const seeded = await evalJson(
			`global $wpdb;
			$assets = $wpdb->prefix . 'fair_events_production_assets';
			$comments = $wpdb->prefix . 'fair_events_production_comments';
			$revisions = $wpdb->prefix . 'fair_events_production_revisions';
			$wpdb->query( $wpdb->prepare( 'ALTER TABLE %i ADD UNIQUE KEY date_video (event_date_id,video_slot)', $assets ) );
			$wpdb->insert( $assets, array( 'event_date_id' => ${ id }, 'kind' => 'video', 'video_slot' => 1, 'title' => 'Legacy final', 'video_attachment_id' => ${ file }, 'created_by' => 1, 'created_at' => '2030-01-02 03:04:05' ) );
			$asset_id = (int) $wpdb->insert_id;
			$wpdb->insert( $comments, array( 'asset_id' => $asset_id, 'user_id' => 1, 'body' => 'Old feedback', 'submission_key' => wp_generate_uuid4(), 'created_at' => '2030-01-03 03:04:05' ) );
			\\FairEventsExperimental\\Models\\ProductionAssetRepository::install();
			\\FairEventsExperimental\\Models\\ProductionAssetRepository::install();
			$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i WHERE asset_id = %d', $revisions, $asset_id ), ARRAY_A );
			$comment = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE asset_id = %d', $comments, $asset_id ), ARRAY_A );
			echo 'JSON:' . wp_json_encode( array( 'asset_id' => $asset_id, 'revisions' => $rows, 'comment' => $comment, 'key' => (bool) $wpdb->get_var( $wpdb->prepare( 'SHOW INDEX FROM %i WHERE Key_name = %s', $assets, 'date_video' ) ) ) );`
		);

		expect( seeded.key ).toBe( false );
		expect( seeded.revisions ).toHaveLength( 1 );
		expect( seeded.revisions[ 0 ] ).toMatchObject( {
			revision_number: '1',
			attachment_id: String( file ),
			created_at: '2030-01-02 03:04:05',
		} );
		expect( seeded.comment.revision_id ).toBe( seeded.revisions[ 0 ].id );
		expect( seeded.comment.created_at ).toBe( '2030-01-03 03:04:05' );

		const view = await organizerView( id );
		expect( view.assets[ 0 ].title ).toBe( 'Legacy final' );
		expect( view.assets[ 0 ].revisions ).toHaveLength( 1 );
		expect( view.assets[ 0 ].comments[ 0 ].revision_id ).toBe(
			Number( seeded.revisions[ 0 ].id )
		);
		// A second video can now be added to the same event.
		const second = await create( id, {
			kind: 'video',
			title: 'Second',
			video_attachment_id: file,
		} );
		expect( second.status(), await second.text() ).toBe( 201 );
	} );
} );
