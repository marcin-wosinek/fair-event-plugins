/**
 * API tests for event production assets and team feedback (#2633):
 * organizer upload of the final video and of a paired still, team review
 * and written feedback, rejected and oversized uploads that leave saved
 * assets alone, access on a generated occurrence (signed-out, removed and
 * unrelated members), cross-date asset IDs, and a marketing version used
 * as a still without mixing the two workflows' feedback.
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
	setBundles,
	wp,
} from './helpers/marketing-fixtures.js';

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

test.describe( 'ProductionAssetsController', () => {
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
				title: `Production event ${ Date.now() } ${ Math.random() }`,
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
			data: { name, surname: 'Production' },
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

	/** A signed-in collaborator linked to a profile on the event's team. */
	const createCollaborator = async ( eventDateId, name ) => {
		const user = await createUser( 'production-member' );
		const memberId = await createMember( name );
		const link = await api.patch(
			`/wp-json/fair-events/v1/team-members/${ memberId }`,
			{ headers: adminHeaders, data: { user_id: user.id } }
		);
		expect( link.status(), await link.text() ).toBe( 200 );
		if ( eventDateId ) {
			await addToTeam( eventDateId, memberId );
		}
		return { ...user, memberId };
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

	const comment = ( eventDateId, headers, assetId, body, key ) =>
		anon.post(
			`${ reviewPath( eventDateId ) }/assets/${ assetId }/comments`,
			{
				headers,
				data: { body, submission_key: key || crypto.randomUUID() },
			}
		);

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

		// One final video per event in this release.
		const second = await create( id, {
			kind: 'video',
			video_attachment_id: videoId,
		} );
		expect( second.status() ).toBe( 409 );
		expect( ( await second.json() ).code ).toBe(
			'production_video_exists'
		);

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
			key
		);
		expect( first.status() ).toBe( 201 );
		const replay = await comment(
			id,
			maya.headers,
			reviewBody.assets[ 0 ].id,
			'Cut the intro',
			key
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
} );
