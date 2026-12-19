/**
 * API tests for the marketing workflow migration and legacy mirror (#2733).
 *
 * An event date holds legacy marketing assets (image with usage days and a
 * published member name, HTML text only, one in an open review request,
 * one whose only invitation was revoked, one whose image was deleted) and
 * production assets (a video with two revisions and a still made from a
 * marketing version), with feedback on each. After the migration:
 *
 * - the asset in the open review request is in Production with its
 *   comments and verdicts; every other marketing asset is Ready to publish
 *   as a legacy import with its text, format, usage days and member links;
 *   production assets stay private in Production, the video's feedback on
 *   the revision it was given on, the still linked to its marketing source;
 * - the public collaborator page reads Ready to publish: the asset in the
 *   open review request leaves it, nothing from Production is on it;
 * - each legacy review request names the revisions its assets became, so
 *   its personal link opens the revision review: a marketing asset's
 *   revision current at request time, every revision of a video;
 * - repeating it, or finishing one that was interrupted, keeps every ID
 *   and adds nothing; running it with Team Members off classifies the same
 *   way, and the review links work again when it is back on.
 *
 * Afterwards legacy writes are mirrored in the same save: a text edit of a
 * published asset updates its publication, new files replace it with a new
 * approval, and a delete removes the deliverable. An asset whose review
 * request closed after the copy is published by the cutover, once.
 *
 * Review requests on legacy assets can no longer be made through the API
 * (#2733), so the fixture stores them, and the feedback given through
 * them, as the retired routes did.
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
} from './helpers/marketing-fixtures.js';

// A minimal valid MP4 header (ftyp box): enough for type detection.
const MP4 = Buffer.concat( [
	Buffer.from( [ 0, 0, 0, 24 ] ),
	Buffer.from( 'ftypisom', 'ascii' ),
	Buffer.from( [ 0, 0, 2, 0 ] ),
	Buffer.from( 'isomiso2', 'ascii' ),
] );
const TOKEN_HEADER = 'X-Fair-Marketing-Review-Token';
const asLink = ( token ) => ( { [ TOKEN_HEADER ]: token } );

const deliverablesPath = ( id ) =>
	`${ EVENT_DATES_PATH }/${ id }/marketing-deliverables`;
const productionPath = ( id ) =>
	`${ EVENT_DATES_PATH }/${ id }/production-assets`;

test.describe( 'Marketing workflow migration', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	const eventDateIds = [];
	const attachmentIds = [];
	const memberIds = [];
	const fixture = {};

	const ok = async ( res, status = 200 ) => {
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( status );
		return body;
	};
	const post = async ( path, data, status = 201, headers = adminHeaders ) =>
		ok( await api.post( path, { headers, data } ), status );
	const uploadMedia = async ( name, bytes, type ) => {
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
	const view = async ( id ) =>
		ok(
			await api.get( deliverablesPath( id ), { headers: adminHeaders } )
		);
	const byLegacy = ( items, source, id ) =>
		items.find(
			( item ) => item.legacy?.source === source && item.legacy?.id === id
		);

	/**
	 * Run the migration again from scratch for one date: drop its
	 * deliverables (all, or only those mirroring the given legacy assets)
	 * and the completion flag, then migrate.
	 *
	 * @param {number}   eventDateId  Event date.
	 * @param {number[]} [onlyAssets] Legacy marketing asset IDs to drop.
	 * @return {Promise<boolean>} Whether the migration completed.
	 */
	const remigrate = ( eventDateId, onlyAssets ) =>
		evalJson( `
			use FairEventsExperimental\\Models\\MarketingWorkflowRepository as R;
			use FairEventsExperimental\\Services\\MarketingWorkflow\\LegacyMirror as M;
			$r = new R();
			$ids = $r->deliverable_ids_for_owner( R::OWNER_EVENT_DATE, ${ Number(
				eventDateId
			) } );
			${
				onlyAssets
					? `$ids = array(); foreach ( array( ${ onlyAssets
							.map( Number )
							.join(
								','
							) } ) as $a ) { $d = $r->find_legacy_deliverable( R::LEGACY_MARKETING, $a ); if ( $d ) { $ids[] = $d['id']; } }`
					: ''
			}
			$r->delete_deliverables( $ids );
			delete_option( M::MIGRATION_OPTION );
			$done = ( new M() )->maybe_migrate();
			echo 'JSON:' . wp_json_encode( array( 'done' => $done, 'flag' => get_option( M::MIGRATION_OPTION ) ) );
		` );

	/**
	 * Store a review request on legacy assets with one personal link, as
	 * the retired request routes did.
	 *
	 * @param {string}   workflow    `marketing` or `production`.
	 * @param {number}   eventDateId Event date.
	 * @param {number[]} assetIds    Legacy asset IDs.
	 * @param {number}   memberId    Team member the link is for.
	 * @param {boolean}  [revoked]   Whether the link was revoked.
	 * @return {Promise<{review: number, invitation: number, token: string}>} Request.
	 */
	const seedReview = ( workflow, eventDateId, assetIds, memberId, revoked ) =>
		evalJson( `
			use FairEventsExperimental\\Models\\MarketingReviewRepository as R;
			R::maybe_install();
			$r = new R();
			$review = $r->insert_review( ${ Number( eventDateId ) }, 1, '${ workflow }' );
			foreach ( array( ${ assetIds
				.map( Number )
				.join(
					','
				) } ) as $a ) { $r->insert_review_asset( $review, $a ); }
			$token = wp_generate_password( 43, false );
			$invitation = $r->insert_invitation( $review, ${ Number(
				memberId
			) }, hash( 'sha256', $token ) );
			${ revoked ? '$r->revoke_invitation( $invitation );' : '' }
			echo 'JSON:' . wp_json_encode( array( 'review' => $review, 'invitation' => $invitation, 'token' => $token ) );
		` );

	// A comparable summary of a date's deliverables.
	const summary = ( body ) =>
		body.items.map( ( item ) => ( {
			id: item.id,
			legacy: item.legacy,
			phases: item.phases,
			alternatives: item.alternatives.map( ( alt ) => ( {
				id: alt.id,
				revisions: alt.revisions.map( ( revision ) => ( {
					id: revision.id,
					number: revision.number,
					media: revision.media.map( ( m ) => m.attachment_id ),
					comments: revision.feedback.comments.map( ( c ) => c.id ),
					verdicts: revision.feedback.counts,
				} ) ),
			} ) ),
			publication: item.publication && {
				id: item.publication.id,
				revision: item.publication.source.revision_id,
			},
		} ) );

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
			contexts: [ api, anon ],
		} );
	} );

	test( 'migrates legacy assets into Production and Ready to publish', async () => {
		const date = await post( EVENT_DATES_PATH, {
			title: `Migration ${ Date.now() }`,
			start_date: '2035-12-03',
			start_time: '18:00:00',
			end_date: '2035-12-03',
			end_time: '20:00:00',
		} );
		eventDateIds.push( date.id );
		const id = date.id;
		fixture.id = id;

		const member = await post( '/wp-json/fair-events/v1/team-members', {
			name: 'Maya',
			surname: 'Migration',
		} );
		memberIds.push( member.id );
		fixture.member = member.id;
		await post( `${ EVENT_DATES_PATH }/${ id }/team-members`, {
			member_id: member.id,
		} );

		const [ pngA, pngC, pngD, pngGone ] = await Promise.all( [
			uploadMedia( 'a.png', png( 20, 20 ), 'image/png' ),
			uploadMedia( 'c.png', png( 21, 20 ), 'image/png' ),
			uploadMedia( 'd.png', png( 22, 20 ), 'image/png' ),
			uploadMedia( 'gone.png', png( 23, 20 ), 'image/png' ),
		] );
		fixture.pngA = pngA;

		const assetA = await post( assetsPath( id ), {
			label: 'Instagram post',
			text: 'Winter social is back!',
			attachment_id: pngA,
			use_from: '2035-11-20',
			use_to: '2035-12-02',
			member_ids: [ member.id ],
			publish_member_names: true,
		} );
		const assetB = await post( assetsPath( id ), {
			label: 'WhatsApp group',
			text: '<p><strong>See you</strong> there</p>',
			text_format: 'html',
		} );
		const assetC = await post( assetsPath( id ), {
			label: 'Poster',
			attachment_id: pngC,
		} );
		const assetD = await post( assetsPath( id ), {
			label: 'Poster',
			attachment_id: pngD,
		} );
		const assetGone = await post( assetsPath( id ), {
			label: 'Story',
			text: 'Image deleted later',
			attachment_id: pngGone,
		} );
		Object.assign( fixture, { assetA, assetB, assetC, assetD } );

		// C is in an open review request with feedback; D's only invitation
		// was revoked.
		const reviewC = await seedReview(
			'marketing',
			id,
			[ assetC.id ],
			member.id
		);
		fixture.token = reviewC.token;
		fixture.invitationC = reviewC.invitation;
		await evalJson( `
			$r = new \\FairEventsExperimental\\Models\\MarketingReviewRepository();
			$r->insert_comment( array( 'asset_id' => ${ assetC.id }, 'member_id' => ${ member.id }, 'invitation_id' => ${ reviewC.invitation }, 'body' => 'Make the logo bigger', 'submission_key' => wp_generate_uuid4() ) );
			$r->set_reaction( ${ assetC.id }, ${ member.id }, 'love', ${ reviewC.invitation } );
			echo 'JSON:1';
		` );
		await seedReview( 'marketing', id, [ assetD.id ], member.id, true );

		// Production: a video with two revisions and a still from A.
		const uploadProduction = async ( kind, name, type, buffer ) => {
			const body = await ok(
				await api.post( `${ productionPath( id ) }/files`, {
					headers: adminHeaders,
					multipart: { kind, file: { name, mimeType: type, buffer } },
				} ),
				201
			);
			attachmentIds.push( body.attachment_id );
			return body.attachment_id;
		};
		const video1 = await uploadProduction(
			'video',
			'v1.mp4',
			'video/mp4',
			MP4
		);
		const video2 = await uploadProduction(
			'video',
			'v2.mp4',
			'video/mp4',
			MP4
		);
		const video = await post( productionPath( id ), {
			kind: 'video',
			title: 'Reel',
			video_attachment_id: video1,
		} );
		const revised = await post(
			`${ productionPath( id ) }/${ video.id }/revisions`,
			{ video_attachment_id: video2 },
			201
		);
		const still = await post( productionPath( id ), {
			kind: 'still',
			marketing_asset_id: assetA.id,
		} );
		Object.assign( fixture, { video, still } );
		const revisionIds = revised.revisions
			.map( ( revision ) => revision.id )
			.sort( ( a, b ) => a - b );

		const productionReview = await seedReview(
			'production',
			id,
			[ video.id, still.id ],
			member.id
		);
		fixture.productionToken = productionReview.token;
		await evalJson( `
			$p = new \\FairEventsExperimental\\Models\\ProductionAssetRepository();
			foreach ( array( array( ${ revisionIds[ 0 ] }, 'Too long' ), array( ${ revisionIds[ 1 ] }, 'Better' ) ) as $c ) {
				$p->insert_comment( array( 'asset_id' => ${ video.id }, 'user_id' => 0, 'member_id' => ${ member.id }, 'invitation_id' => ${ productionReview.invitation }, 'revision_id' => $c[0], 'body' => $c[1], 'submission_key' => wp_generate_uuid4() ) );
			}
			$p->set_verdict( ${ video.id }, ${ revisionIds[ 0 ] }, ${ member.id }, 'reject', ${ productionReview.invitation } );
			echo 'JSON:1';
		` );

		// WordPress deletes one image.
		await evalJson(
			`wp_delete_attachment( ${ pngGone }, true ); echo 'JSON:1';`
		);

		const run = await remigrate( id );
		expect( run ).toEqual( { done: true, flag: '2' } );

		const migrated = await view( id );
		expect( migrated.counts ).toEqual( {
			production: 3,
			ready_to_publish: 4,
		} );
		const items = migrated.items;

		const a = byLegacy( items, 'marketing', assetA.id );
		expect( a.phases ).toEqual( {
			production: false,
			ready_to_publish: true,
		} );
		expect( a.publication ).toMatchObject( {
			text: 'Winter social is back!',
			text_format: 'plain',
			use_from: '2035-11-20',
			use_to: '2035-12-02',
			legacy_import: true,
			approved_by: null,
			approved_at: null,
		} );
		expect( a.publication.media[ 0 ].attachment_id ).toBe( pngA );
		expect( a.members ).toEqual( [
			{ id: member.id, name: 'Maya Migration', public: true },
		] );

		const b = byLegacy( items, 'marketing', assetB.id );
		expect( b.publication ).toMatchObject( {
			text: '<p><strong>See you</strong> there</p>',
			text_format: 'html',
			media: [],
		} );

		const c = byLegacy( items, 'marketing', assetC.id );
		expect( c.phases ).toEqual( {
			production: true,
			ready_to_publish: false,
		} );
		expect( c.publication ).toBeNull();
		const cRevision = c.alternatives[ 0 ].revisions[ 0 ];
		expect( cRevision.feedback.comments.map( ( x ) => x.body ) ).toEqual( [
			'Make the logo bigger',
		] );
		expect( cRevision.feedback.verdicts ).toEqual( [
			{
				member_id: member.id,
				name: 'Maya Migration',
				verdict: 'approve',
			},
		] );

		expect(
			byLegacy( items, 'marketing', assetD.id ).phases.ready_to_publish
		).toBe( true );

		const gone = byLegacy( items, 'marketing', assetGone.id );
		expect( gone.publication.text ).toBe( 'Image deleted later' );
		expect( gone.publication.media[ 0 ].file ).toMatchObject( {
			available: false,
			unavailable_reason: 'removed',
		} );

		const v = byLegacy( items, 'production', video.id );
		expect( v.kind ).toBe( 'video' );
		expect( v.publication ).toBeNull();
		const vRevisions = v.alternatives[ 0 ].revisions;
		expect(
			vRevisions.map( ( r ) => [
				r.number,
				r.media[ 0 ].attachment_id,
				r.feedback.comments.map( ( x ) => x.body ),
				r.feedback.counts,
			] )
		).toEqual( [
			[ 1, video1, [ 'Too long' ], { approve: 0, reject: 1 } ],
			[ 2, video2, [ 'Better' ], { approve: 0, reject: 0 } ],
		] );

		const s = byLegacy( items, 'production', still.id );
		expect( s.publication ).toBeNull();
		expect( s.source_deliverable_id ).toBe( a.id );

		// The public page lists Ready to publish only: not C, still in an
		// open review request, and nothing from Production.
		const publicAfter = await (
			await anon.get( `/wp-json/fair-events/v1/marketing-assets/${ id }` )
		).json();
		expect( publicAfter.total ).toBe( 4 );
		expect( publicAfter.items.map( ( item ) => item.id ).sort() ).toEqual(
			[
				a.id,
				b.id,
				byLegacy( items, 'marketing', assetD.id ).id,
				gone.id,
			]
				.slice()
				.sort()
		);
		expect(
			publicAfter.items.find( ( item ) => item.id === a.id )
		).toMatchObject( {
			kind: 'image',
			label: 'Instagram post',
			text: 'Winter social is back!',
			use_from: '2035-11-20',
			use_to: '2035-12-02',
			members: [
				expect.objectContaining( {
					name: 'Maya',
					surname: 'Migration',
				} ),
			],
		} );

		// Each legacy link opens the revisions its assets became.
		const linkView = async ( token ) =>
			ok(
				await anon.get(
					'/wp-json/fair-events/v1/marketing-review/invitation',
					{ headers: asLink( token ) }
				)
			);
		const cLink = await linkView( fixture.token );
		expect( cLink.revisions.map( ( r ) => r.id ) ).toEqual( [
			cRevision.id,
		] );
		expect( cLink.revisions[ 0 ] ).toMatchObject( {
			verdict: 'approve',
			comments: [
				expect.objectContaining( { body: 'Make the logo bigger' } ),
			],
		} );
		const productionLink = await linkView( fixture.productionToken );
		expect(
			productionLink.revisions
				.map( ( r ) => r.id )
				.sort( ( x, y ) => x - y )
		).toEqual(
			[
				...vRevisions.map( ( r ) => r.id ),
				s.alternatives[ 0 ].revisions[ 0 ].id,
			].sort( ( x, y ) => x - y )
		);
		fixture.cRevision = cRevision.id;

		fixture.summary = summary( migrated );
	} );

	test( 'a repeated or interrupted migration converges without duplicates', async () => {
		const { id } = fixture;

		// Repeat: the flag set again, and nothing changed.
		expect(
			await evalJson( `
				use FairEventsExperimental\\Services\\MarketingWorkflow\\LegacyMirror as M;
				delete_option( M::MIGRATION_OPTION );
				echo 'JSON:' . wp_json_encode( ( new M() )->maybe_migrate() );
			` )
		).toBe( true );
		expect( summary( await view( id ) ) ).toEqual( fixture.summary );

		// Interrupted before C was mirrored: finishing restores it, with
		// its feedback, and leaves every other row alone.
		await remigrate( id, [ fixture.assetC.id ] );
		const resumed = summary( await view( id ) );
		const others = ( list ) =>
			list.filter(
				( item ) =>
					! (
						item.legacy.source === 'marketing' &&
						item.legacy.id === fixture.assetC.id
					)
			);
		expect( others( resumed ) ).toEqual( others( fixture.summary ) );
		const c = resumed.find(
			( item ) =>
				item.legacy.source === 'marketing' &&
				item.legacy.id === fixture.assetC.id
		);
		expect( c.phases.production ).toBe( true );
		expect( c.publication ).toBeNull();
		expect( c.alternatives[ 0 ].revisions[ 0 ].comments ).toHaveLength( 1 );
		fixture.summary = resumed;
	} );

	test( 'Team Members off classifies the same way, and review links return', async () => {
		const { id, assetC, token } = fixture;

		await setBundles( { 'team-members': false } );
		try {
			expect( ( await remigrate( id ) ).done ).toBe( true );
		} finally {
			await setBundles( { 'team-members': true } );
		}

		const items = ( await view( id ) ).items;
		const c = byLegacy( items, 'marketing', assetC.id );
		expect( c.phases ).toEqual( {
			production: true,
			ready_to_publish: false,
		} );
		expect( ( await view( id ) ).counts ).toEqual( {
			production: 3,
			ready_to_publish: 4,
		} );

		// The reviewer's personal link works again, on the revision review.
		const link = '/wp-json/fair-events/v1/marketing-review/invitation';
		const invitation = await ok(
			await anon.get( link, { headers: asLink( token ) } )
		);
		const revisionId = c.alternatives[ 0 ].revisions[ 0 ].id;
		expect( invitation.revisions.map( ( r ) => r.id ) ).toEqual( [
			revisionId,
		] );
		await post(
			`${ link }/revisions/${ revisionId }/comments`,
			{ body: 'Approved now', submission_key: crypto.randomUUID() },
			201,
			asLink( token )
		);
		const after = byLegacy(
			( await view( id ) ).items,
			'marketing',
			assetC.id
		);
		expect(
			after.alternatives[ 0 ].revisions[ 0 ].feedback.comments.map(
				( x ) => x.body
			)
		).toEqual( [ 'Make the logo bigger', 'Approved now' ] );
	} );

	test( 'later legacy writes are mirrored in the same save', async () => {
		const { id, assetA, assetD } = fixture;
		const find = async ( source, legacyId ) =>
			byLegacy( ( await view( id ) ).items, source, legacyId );

		// A text edit of a published asset is a new approval of the same
		// revision (#2746); the old words stay in the history.
		const aBefore = await find( 'marketing', assetA.id );
		await ok(
			await api.patch( `${ assetsPath( id ) }/${ assetA.id }`, {
				headers: adminHeaders,
				data: { text: 'Winter social – tickets out', use_to: null },
			} )
		);
		const a = await find( 'marketing', assetA.id );
		expect( a.alternatives[ 0 ].revisions ).toHaveLength( 1 );
		expect( a.publication ).toMatchObject( {
			text: 'Winter social – tickets out',
			use_from: '2035-11-20',
			use_to: null,
			legacy_import: false,
		} );
		expect( a.publication.approved_by ).not.toBeNull();
		expect( a.phases.production ).toBe( aBefore.phases.production );

		// New files replace the publication with a new approval. (A's
		// files are fixed while a production still uses them, so B, the
		// text-only asset, gets an image.)
		const replacement = await uploadMedia(
			'b2.png',
			png( 30, 30 ),
			'image/png'
		);
		await ok(
			await api.patch( `${ assetsPath( id ) }/${ fixture.assetB.id }`, {
				headers: adminHeaders,
				data: { attachment_id: replacement },
			} )
		);
		const b = await find( 'marketing', fixture.assetB.id );
		expect(
			b.alternatives[ 0 ].revisions.map( ( r ) => r.number )
		).toEqual( [ 1, 2 ] );
		expect( b.alternatives[ 0 ].revisions[ 0 ].media ).toEqual( [] );
		expect( b.publication.source.number ).toBe( 2 );
		expect( b.publication.media[ 0 ].attachment_id ).toBe( replacement );
		expect( b.publication.text_format ).toBe( 'html' );
		expect( b.publication.legacy_import ).toBe( false );
		expect( b.publication.approved_by ).not.toBeNull();
		expect( b.phases ).toEqual( {
			production: false,
			ready_to_publish: true,
		} );

		// A legacy delete removes the deliverable.
		await ok(
			await api.delete( `${ assetsPath( id ) }/${ assetD.id }`, {
				headers: adminHeaders,
			} )
		);
		expect( await find( 'marketing', assetD.id ) ).toBeUndefined();
	} );

	test( 'an asset whose review request closed after the copy is published by the cutover, once', async () => {
		const { id, assetC, invitationC } = fixture;
		const publicIds = async () =>
			(
				await (
					await anon.get(
						`/wp-json/fair-events/v1/marketing-assets/${ id }`
					)
				).json()
			).items.map( ( item ) => item.id );
		const findC = async () =>
			byLegacy( ( await view( id ) ).items, 'marketing', assetC.id );

		// Still in an open request: not published, not public.
		const before = await findC();
		expect( before.publication ).toBeNull();
		expect( await publicIds() ).not.toContain( before.id );

		// The request closes on a site that has run only the copy
		// (version 1), as after an upgrade from the previous release: the
		// next request runs the cutover.
		await evalJson( `
			( new \\FairEventsExperimental\\Models\\MarketingReviewRepository() )->revoke_invitation( ${ invitationC } );
			update_option( \\FairEventsExperimental\\Services\\MarketingWorkflow\\LegacyMirror::MIGRATION_OPTION, '1', false );
			echo 'JSON:1';
		` );
		const flag = () =>
			evalJson( `
				echo 'JSON:' . wp_json_encode( get_option( \\FairEventsExperimental\\Services\\MarketingWorkflow\\LegacyMirror::MIGRATION_OPTION ) );
			` );
		expect( await flag() ).toBe( '2' );

		const c = await findC();
		expect( c.id ).toBe( before.id );
		expect( c.phases ).toEqual( {
			production: false,
			ready_to_publish: true,
		} );
		expect( c.publication ).toMatchObject( {
			legacy_import: true,
			approved_by: null,
		} );
		expect( c.publication.source.revision_id ).toBe(
			c.alternatives[ 0 ].revisions.at( -1 ).id
		);
		expect( c.publication.media[ 0 ].attachment_id ).toBeTruthy();
		expect( await publicIds() ).toContain( c.id );

		// Running it again keeps the same publication.
		expect(
			await evalJson( `
				use FairEventsExperimental\\Services\\MarketingWorkflow\\LegacyMirror as M;
				update_option( M::MIGRATION_OPTION, '1', false );
				echo 'JSON:' . wp_json_encode( ( new M() )->maybe_migrate() );
			` )
		).toBe( true );
		const again = await findC();
		expect( again.publication.id ).toBe( c.publication.id );
	} );
} );
