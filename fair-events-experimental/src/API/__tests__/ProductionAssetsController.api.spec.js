/**
 * API tests for event production assets (#2633): organizer upload of named
 * videos with revisions (#2692) and of a paired still, which become
 * deliverables in Production (#2733), rejected and oversized uploads that
 * leave saved assets and their earlier feedback alone, cross-date asset
 * IDs, a marketing version used as a still without mixing the two
 * workflows' feedback, and the upgrade of a single final video. The team
 * reviews these assets as workflow revisions since #2733: see
 * MarketingReviewsController.api.spec.js; feedback given before then is
 * seeded here through the legacy storage.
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
const deliverablesPath = ( id ) =>
	`${ EVENT_DATES_PATH }/${ id }/marketing-deliverables`;

test.describe( 'ProductionAssetsController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	const eventDateIds = [];
	const memberIds = [];
	const attachmentIds = [];
	const userIds = [];

	// A signed-in collaborator linked to a profile on the event's team.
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

	// Feedback given before #2733, stored through the legacy production
	// storage as its retired review routes did. Resolves to `{ status, id }`.
	const comment = async (
		eventDateId,
		who,
		assetId,
		body,
		key,
		revisionId
	) => {
		const seeded = await evalJson(
			`$id = ( new \\FairEventsExperimental\\Models\\ProductionAssetRepository() )->insert_comment( array( 'asset_id' => ${ Number(
				assetId
			) }, 'user_id' => ${ Number( who.id ) }, 'member_id' => ${ Number(
				who.memberId || 0
			) }, 'revision_id' => ${ Number(
				revisionId || 0
			) }, 'body' => ${ JSON.stringify(
				body
			) }, 'submission_key' => '${ key || crypto.randomUUID() }' ) );
			\\FairEventsExperimental\\Services\\MarketingWorkflow\\LegacyMirror::production_asset_changed( ${ Number(
				assetId
			) } );
			echo 'JSON:' . wp_json_encode( array( 'id' => $id ) );`
		);
		return { status: () => ( seeded.id ? 201 : 200 ), id: seeded.id };
	};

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

	test( 'an organizer adds a video and a paired still, which become Production deliverables', async () => {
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

		// Both are deliverables in Production, reviewed as revisions.
		const workflow = await (
			await api.get( deliverablesPath( id ), { headers: adminHeaders } )
		).json();
		const byLabel = Object.fromEntries(
			workflow.items.map( ( item ) => [ item.label, item ] )
		);
		expect( byLabel[ 'Final cut' ] ).toMatchObject( {
			kind: 'video',
			legacy: { source: 'production', id: ( await video.json() ).id },
			phases: { production: true, ready_to_publish: false },
			publication: null,
		} );
		expect( byLabel.Poster ).toMatchObject( {
			kind: 'image',
			legacy: { source: 'production', id: stillBody.id },
			publication: null,
		} );

		// Feedback given before #2733 stays beside the right asset.
		expect(
			( await comment( id, maya, stillBody.id, 'Bigger logo' ) ).status()
		).toBe( 201 );
		const organizer = await organizerView( id );
		expect( organizer.assets[ 1 ].comments.map( ( c ) => c.body ) ).toEqual(
			[ 'Bigger logo' ]
		);
		expect( organizer.assets[ 1 ].comments[ 0 ].author ).toBeTruthy();
		expect( organizer.review_url ).toContain( 'fair_marketing_review=' );
		expect( organizer ).not.toHaveProperty( 'reviews' );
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
			( await comment( id, maya, keptId, 'Keep me' ) ).status()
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
				await comment( id, maya, linkedBody.id, 'Production note' )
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
					maya,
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
					maya,
					whatsappVideo.id,
					'WhatsApp: add subtitles',
					undefined,
					currentRevision( whatsappVideo )
				)
			).status()
		).toBe( 201 );

		// Revision 2 arrives; feedback given on revision 1 stays there.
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
					maya,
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
					maya,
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
					maya,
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
