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
 * - the public collaborator page is unchanged;
 * - repeating it, or finishing one that was interrupted, keeps every ID
 *   and adds nothing; running it with Team Members off classifies the same
 *   way, and the review links work again when it is back on.
 *
 * Afterwards legacy writes are mirrored in the same save: a text edit of a
 * published asset updates its publication, new files replace it with a new
 * approval, link feedback lands on the revision, and a delete removes the
 * deliverable.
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
const tokenOf = ( url ) => decodeURIComponent( url.split( '#' )[ 1 ] );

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
	 * @param {number}   eventDateId Event date.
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

	/** A comparable summary of a date's deliverables. */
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
		const reviewC = await post(
			`${ EVENT_DATES_PATH }/${ id }/marketing-reviews`,
			{ asset_ids: [ assetC.id ], member_ids: [ member.id ] }
		);
		fixture.token = tokenOf( reviewC.links[ 0 ].url );
		await post(
			`/wp-json/fair-events/v1/marketing-review/invitation/assets/${ assetC.id }/comments`,
			{
				body: 'Make the logo bigger',
				submission_key: crypto.randomUUID(),
			},
			201,
			asLink( fixture.token )
		);
		await ok(
			await api.put(
				`/wp-json/fair-events/v1/marketing-review/invitation/assets/${ assetC.id }/reaction`,
				{ headers: asLink( fixture.token ), data: { reaction: 'love' } }
			)
		);
		const reviewD = await post(
			`${ EVENT_DATES_PATH }/${ id }/marketing-reviews`,
			{ asset_ids: [ assetD.id ], member_ids: [ member.id ] }
		);
		await post(
			`${ EVENT_DATES_PATH }/${ id }/marketing-reviews/invitations/${ reviewD.links[ 0 ].invitation_id }/revoke`,
			{},
			200
		);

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

		const productionReview = await post(
			`${ EVENT_DATES_PATH }/${ id }/production-reviews`,
			{ asset_ids: [ video.id, still.id ], member_ids: [ member.id ] }
		);
		const productionToken = tokenOf( productionReview.links[ 0 ].url );
		const productionLink =
			'/wp-json/fair-events/v1/production-review/invitation';
		for ( const [ revisionId, body ] of [
			[ revisionIds[ 0 ], 'Too long' ],
			[ revisionIds[ 1 ], 'Better' ],
		] ) {
			await post(
				`${ productionLink }/assets/${ video.id }/comments`,
				{
					body,
					submission_key: crypto.randomUUID(),
					revision_id: revisionId,
				},
				201,
				asLink( productionToken )
			);
		}
		await ok(
			await api.put( `${ productionLink }/assets/${ video.id }/verdict`, {
				headers: asLink( productionToken ),
				data: { verdict: 'reject', revision_id: revisionIds[ 0 ] },
			} )
		);

		// WordPress deletes one image.
		await evalJson(
			`wp_delete_attachment( ${ pngGone }, true ); echo 'JSON:1';`
		);

		const publicBefore = await (
			await anon.get( `/wp-json/fair-events/v1/marketing-assets/${ id }` )
		).json();

		const run = await remigrate( id );
		expect( run ).toEqual( { done: true, flag: '1' } );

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

		// The public page shows what it showed before.
		const publicAfter = await (
			await anon.get( `/wp-json/fair-events/v1/marketing-assets/${ id }` )
		).json();
		expect( publicAfter.items ).toEqual( publicBefore.items );
		expect( publicAfter.total ).toBe( 5 );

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

		// The reviewer's personal link works again.
		const invitation = await anon.get(
			'/wp-json/fair-events/v1/marketing-review/invitation',
			{ headers: asLink( token ) }
		);
		expect( invitation.status() ).toBe( 200 );
	} );

	test( 'later legacy writes are mirrored in the same save', async () => {
		const { id, assetA, assetC, assetD, token } = fixture;
		const find = async ( source, legacyId ) =>
			byLegacy( ( await view( id ) ).items, source, legacyId );

		// A text edit of a published asset updates its publication.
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
			legacy_import: true,
		} );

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

		// Link feedback lands on the revision under review.
		await post(
			`/wp-json/fair-events/v1/marketing-review/invitation/assets/${ assetC.id }/comments`,
			{ body: 'Approved now', submission_key: crypto.randomUUID() },
			201,
			asLink( token )
		);
		const c = await find( 'marketing', assetC.id );
		expect(
			c.alternatives[ 0 ].revisions[ 0 ].feedback.comments.map(
				( x ) => x.body
			)
		).toEqual( [ 'Make the logo bigger', 'Approved now' ] );

		// A legacy delete removes the deliverable.
		await ok(
			await api.delete( `${ assetsPath( id ) }/${ assetD.id }`, {
				headers: adminHeaders,
			} )
		);
		expect( await find( 'marketing', assetD.id ) ).toBeUndefined();
	} );
} );
