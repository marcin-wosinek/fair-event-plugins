/**
 * API tests for the two-phase marketing workflow's organizer routes
 * (#2733): `/fair-events/v1/event-dates/{id}/marketing-deliverables`.
 *
 * An organizer creates single-image, ordered-frames and video deliverables,
 * adds alternatives and revisions (reordering frames makes a revision; an
 * unchanged one is refused), and everything reads back the same. Publishing
 * revision 1 records who approved it and when; a later revision and another
 * draft alternative leave one deliverable in Production and in Ready to
 * publish, with revision 1 still approved until an explicit update records
 * a new approval. A published deliverable and a mirrored legacy asset can't
 * be deleted here; an unpublished native one can. Files are checked by
 * kind, and only organizers of the event reach the routes, scoped to the
 * date in the URL.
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

const EDITOR_PASSWORD = 'Test-password-2733!';
const OVERVIEW_PATH = '/wp-json/fair-events/v1/marketing-overview/events';
// A minimal valid MP4 header (ftyp box): enough for type detection.
const MP4 = Buffer.concat( [
	Buffer.from( [ 0, 0, 0, 24 ] ),
	Buffer.from( 'ftypisom', 'ascii' ),
	Buffer.from( [ 0, 0, 2, 0 ] ),
	Buffer.from( 'isomiso2', 'ascii' ),
] );

const deliverablesPath = ( id ) =>
	`${ EVENT_DATES_PATH }/${ id }/marketing-deliverables`;

test.describe( 'MarketingDeliverablesController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	let editorId;
	let editorHeaders;
	const eventDateIds = [];
	const attachmentIds = [];

	const createEvent = async ( startDate = '2035-11-03' ) => {
		const res = await api.post( EVENT_DATES_PATH, {
			headers: adminHeaders,
			data: {
				title: `Deliverables ${ Date.now() } ${ Math.random() }`,
				start_date: startDate,
				start_time: '18:00:00',
				end_date: startDate,
				end_time: '20:00:00',
			},
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		eventDateIds.push( body.id );
		return body.id;
	};

	const upload = async ( name, bytes, type ) => {
		const res = await api.post( '/wp-json/wp/v2/media', {
			headers: {
				...adminHeaders,
				'Content-Type': type,
				'Content-Disposition': `attachment; filename="${ name }"`,
			},
			data: bytes,
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		attachmentIds.push( body.id );
		return body.id;
	};
	const image = ( name, w = 20, h = 20 ) =>
		upload( `${ name }.png`, png( w, h ), 'image/png' );

	const send = ( method, path, data, headers = adminHeaders ) =>
		api.fetch( path, { method, headers, data } );
	const ok = async ( res, status = 200 ) => {
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( status );
		return body;
	};
	const list = async ( id ) =>
		ok(
			await api.get( deliverablesPath( id ), { headers: adminHeaders } )
		);
	const overviewRow = async ( id ) => {
		const rows = await ok(
			await api.get( OVERVIEW_PATH, { headers: adminHeaders } )
		);
		return rows.find( ( row ) => row.id === id );
	};
	const fieldCode = async ( res, field ) => {
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 400 );
		return body.data.details[ field ].code;
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		anon = await request.newContext( { baseURL: BASE_URL } );
		await setBundles( { 'marketing-assets': true, 'team-members': false } );
		const login = `deliverables-editor-${ Date.now() }`;
		editorId = Number(
			(
				await wp(
					'user',
					'create',
					login,
					`${ login }@example.com`,
					'--role=editor',
					`--user_pass=${ EDITOR_PASSWORD }`,
					'--porcelain'
				)
			).trim()
		);
		editorHeaders = basic( login, EDITOR_PASSWORD );
	} );

	test.afterAll( async () => {
		test.setTimeout( CLEANUP_HOOK_TIMEOUT_MS );
		await cleanupMarketingFixtures( {
			eventDateIds,
			attachmentIds,
			userIds: [ editorId ],
			contexts: [ api, anon ],
		} );
	} );

	test( 'only organizers of the event reach the routes, scoped to the date', async () => {
		const id = await createEvent();
		const otherId = await createEvent( '2035-11-04' );

		expect( ( await anon.get( deliverablesPath( id ) ) ).status() ).toBe(
			401
		);
		expect(
			(
				await api.get( deliverablesPath( id ), {
					headers: editorHeaders,
				} )
			).status()
		).toBe( 403 );
		expect(
			(
				await api.get( deliverablesPath( 999999999 ), {
					headers: adminHeaders,
				} )
			).status()
		).toBe( 404 );

		const pngId = await image( 'scoped' );
		const created = await ok(
			await send( 'POST', deliverablesPath( id ), {
				kind: 'image',
				label: 'Poster',
				media: [ { role: 'image', attachment_id: pngId } ],
			} ),
			201
		);
		// Another date's URL never reaches this date's deliverable.
		const foreign = await api.get(
			`${ deliverablesPath( otherId ) }/${ created.id }`,
			{ headers: adminHeaders }
		);
		expect( foreign.status() ).toBe( 404 );
		expect( ( await foreign.json() ).code ).toBe(
			'marketing_deliverable_not_found'
		);
		expect(
			(
				await send(
					'PUT',
					`${ deliverablesPath( otherId ) }/${ created.id }/publication`,
					{ revision_id: created.alternatives[ 0 ].revisions[ 0 ].id }
				)
			).status()
		).toBe( 404 );
		expect( ( await list( otherId ) ).items ).toEqual( [] );
		// The public collaborator page and its API never list deliverables.
		const publicBody = await (
			await anon.get( `/wp-json/fair-events/v1/marketing-assets/${ id }` )
		).json();
		expect( publicBody.items ).toEqual( [] );
	} );

	test( 'creates every kind with alternatives and revisions that persist', async () => {
		const id = await createEvent();
		const [ a, b, c, svgFree ] = await Promise.all( [
			image( 'frame-a' ),
			image( 'frame-b' ),
			image( 'frame-c' ),
			image( 'single' ),
		] );
		const videoId = await upload( 'final.mp4', MP4, 'video/mp4' );

		const single = await ok(
			await send( 'POST', deliverablesPath( id ), {
				kind: 'image',
				label: 'Instagram post',
				format: 'instagram-post',
				media: [ { role: 'image', attachment_id: svgFree } ],
				text: 'Winter social is back!',
			} ),
			201
		);
		expect( single.kind ).toBe( 'image' );
		expect( single.format ).toBe( 'instagram-post' );
		expect( single.legacy ).toBeNull();
		expect( single.phases ).toEqual( {
			production: true,
			ready_to_publish: false,
		} );
		expect( single.alternatives ).toHaveLength( 1 );
		expect( single.alternatives[ 0 ].revisions[ 0 ] ).toMatchObject( {
			number: 1,
			text: 'Winter social is back!',
			text_format: 'plain',
		} );

		const frames = await ok(
			await send( 'POST', deliverablesPath( id ), {
				kind: 'frames',
				label: 'Instagram story – early bird',
				format: 'instagram-story',
				media: [ a, b, c ].map( ( attachment_id ) => ( {
					role: 'frame',
					attachment_id,
				} ) ),
			} ),
			201
		);
		const framesAlt = frames.alternatives[ 0 ];
		expect(
			framesAlt.revisions[ 0 ].media.map( ( m ) => m.attachment_id )
		).toEqual( [ a, b, c ] );

		// Reordering frames saves revision 2; revision 1 keeps its order.
		const reordered = await ok(
			await send(
				'POST',
				`${ deliverablesPath( id ) }/${ frames.id }/alternatives/${
					framesAlt.id
				}/revisions`,
				{
					media: [ c, a, b ].map( ( attachment_id ) => ( {
						role: 'frame',
						attachment_id,
					} ) ),
				}
			),
			201
		);
		const revisions = reordered.alternatives[ 0 ].revisions;
		expect( revisions.map( ( r ) => r.number ) ).toEqual( [ 1, 2 ] );
		expect( revisions[ 0 ].media.map( ( m ) => m.attachment_id ) ).toEqual(
			[ a, b, c ]
		);
		expect( revisions[ 1 ].media.map( ( m ) => m.attachment_id ) ).toEqual(
			[ c, a, b ]
		);
		expect( revisions[ 1 ].media.map( ( m ) => m.position ) ).toEqual( [
			1, 2, 3,
		] );

		// The same files in the same order are not a new revision.
		const unchanged = await send(
			'POST',
			`${ deliverablesPath( id ) }/${ frames.id }/alternatives/${
				framesAlt.id
			}/revisions`,
			{
				media: [ c, a, b ].map( ( attachment_id ) => ( {
					role: 'frame',
					attachment_id,
				} ) ),
			}
		);
		expect( await fieldCode( unchanged, 'media' ) ).toBe(
			'marketing_revision_unchanged'
		);

		// A second design of the same deliverable.
		const withAlternative = await ok(
			await send(
				'POST',
				`${ deliverablesPath( id ) }/${ frames.id }/alternatives`,
				{
					label: 'Dark version',
					media: [ b, c ].map( ( attachment_id ) => ( {
						role: 'frame',
						attachment_id,
					} ) ),
				}
			),
			201
		);
		expect(
			withAlternative.alternatives.map( ( alt ) => alt.label )
		).toEqual( [ 'Instagram story – early bird', 'Dark version' ] );

		// A video with the ordered stills it was made from.
		const video = await ok(
			await send( 'POST', deliverablesPath( id ), {
				kind: 'video',
				label: 'Reel',
				media: [
					{ role: 'video', attachment_id: videoId },
					{ role: 'still', attachment_id: b },
					{ role: 'still', attachment_id: a },
				],
			} ),
			201
		);
		expect(
			video.alternatives[ 0 ].revisions[ 0 ].media.map( ( m ) => [
				m.role,
				m.attachment_id,
				m.file.available,
			] )
		).toEqual( [
			[ 'video', videoId, true ],
			[ 'still', b, true ],
			[ 'still', a, true ],
		] );

		// Everything reads back the same after a reload.
		const reloaded = await list( id );
		expect( reloaded.items.map( ( item ) => item.id ) ).toEqual( [
			single.id,
			frames.id,
			video.id,
		] );
		const reloadedFrames = reloaded.items[ 1 ];
		expect( reloadedFrames.alternatives ).toHaveLength( 2 );
		expect(
			reloadedFrames.alternatives[ 0 ].revisions[ 1 ].media.map(
				( m ) => m.attachment_id
			)
		).toEqual( [ c, a, b ] );
		expect( reloaded.counts ).toEqual( {
			production: 3,
			ready_to_publish: 0,
		} );

		// Rename.
		const renamed = await ok(
			await send( 'PATCH', `${ deliverablesPath( id ) }/${ single.id }`, {
				label: 'Instagram post – final',
			} )
		);
		expect( renamed.label ).toBe( 'Instagram post – final' );
	} );

	test( 'checks files against the kind', async () => {
		const id = await createEvent();
		const pngId = await image( 'checked' );
		const gifId = await upload(
			'anim.gif',
			Buffer.from(
				'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
				'base64'
			),
			'image/gif'
		);
		const create = ( data ) =>
			send( 'POST', deliverablesPath( id ), {
				label: 'Checked',
				...data,
			} );

		expect(
			await fieldCode( await create( { kind: 'poster' } ), 'kind' )
		).toBe( 'marketing_deliverable_kind_invalid' );
		expect(
			await fieldCode(
				await create( {
					kind: 'image',
					media: [ { role: 'image', attachment_id: gifId } ],
				} ),
				'media'
			)
		).toBe( 'marketing_media_type' );
		expect(
			await fieldCode(
				await create( {
					kind: 'image',
					media: [ { role: 'frame', attachment_id: pngId } ],
				} ),
				'media'
			)
		).toBe( 'marketing_media_role_invalid' );
		expect(
			await fieldCode(
				await create( {
					kind: 'image',
					media: [
						{ role: 'image', attachment_id: pngId },
						{ role: 'image', attachment_id: pngId },
					],
				} ),
				'media'
			)
		).toBe( 'marketing_media_count' );
		// A single image may be text only, but not empty.
		expect(
			await fieldCode(
				await create( { kind: 'image', media: [], text: '   ' } ),
				'content'
			)
		).toBe( 'marketing_revision_content_required' );
		const textOnly = await create( {
			kind: 'image',
			media: [],
			text: 'WhatsApp group: see you at 7 pm',
		} );
		expect( textOnly.status() ).toBe( 201 );
		expect(
			( await textOnly.json() ).alternatives[ 0 ].revisions[ 0 ].media
		).toEqual( [] );
		expect(
			await fieldCode(
				await create( {
					kind: 'video',
					media: [ { role: 'video', attachment_id: pngId } ],
				} ),
				'media'
			)
		).toBe( 'marketing_media_type' );
		expect(
			await fieldCode(
				await create( {
					kind: 'frames',
					media: [ { role: 'frame', attachment_id: 999999999 } ],
				} ),
				'media'
			)
		).toBe( 'marketing_media_not_found' );
		expect(
			await fieldCode(
				await create( {
					kind: 'image',
					format: 'Instagram Story',
					media: [ { role: 'image', attachment_id: pngId } ],
				} ),
				'format'
			)
		).toBe( 'marketing_deliverable_format_invalid' );
		// Only the text-only item was created.
		expect(
			( await list( id ) ).items.map(
				( item ) => item.alternatives[ 0 ].revisions[ 0 ].text
			)
		).toEqual( [ 'WhatsApp group: see you at 7 pm' ] );
	} );

	test( 'publishing revision 1 keeps it approved while new drafts are saved', async () => {
		const id = await createEvent();
		const [ v1, v2, alt ] = await Promise.all( [
			image( 'v1' ),
			image( 'v2' ),
			image( 'alt' ),
		] );

		const created = await ok(
			await send( 'POST', deliverablesPath( id ), {
				kind: 'image',
				label: 'Instagram story – early bird',
				media: [ { role: 'image', attachment_id: v1 } ],
				text: 'Draft text',
			} ),
			201
		);
		const altId = created.alternatives[ 0 ].id;
		const revision1 = created.alternatives[ 0 ].revisions[ 0 ].id;

		// Usage days are checked like the marketing assets'.
		expect(
			await fieldCode(
				await send(
					'PUT',
					`${ deliverablesPath( id ) }/${ created.id }/publication`,
					{
						revision_id: revision1,
						use_from: '2035-11-05',
						use_to: '2035-11-01',
					}
				),
				'use_to'
			)
		).toBe( 'marketing_publication_use_to_before_use_from' );

		const published = await ok(
			await send(
				'PUT',
				`${ deliverablesPath( id ) }/${ created.id }/publication`,
				{
					revision_id: revision1,
					text: 'Early bird ends Friday!',
					use_from: '2035-11-01',
					use_to: '2035-11-05',
				}
			)
		);
		expect( published.phases ).toEqual( {
			production: false,
			ready_to_publish: true,
		} );
		expect( published.publication ).toMatchObject( {
			text: 'Early bird ends Friday!',
			text_format: 'plain',
			use_from: '2035-11-01',
			use_to: '2035-11-05',
			legacy_import: false,
			source: {
				alternative_id: altId,
				revision_id: revision1,
				number: 1,
			},
		} );
		expect( published.publication.approved_by.name ).toBeTruthy();
		expect( published.publication.approved_at ).toMatch(
			/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/
		);
		expect( published.publication.media[ 0 ].attachment_id ).toBe( v1 );

		// Revision 2 as a draft: one deliverable in each phase.
		await ok(
			await send(
				'POST',
				`${ deliverablesPath( id ) }/${ created.id }/alternatives/${ altId }/revisions`,
				{
					media: [ { role: 'image', attachment_id: v2 } ],
					text: 'Draft 2',
				}
			),
			201
		);
		let view = await list( id );
		expect( view.counts ).toEqual( {
			production: 1,
			ready_to_publish: 1,
		} );
		expect( ( await overviewRow( id ) ).phases ).toEqual( {
			production: 1,
			ready_to_publish: 1,
		} );

		// Another draft alternative leaves both counts at 1.
		await ok(
			await send(
				'POST',
				`${ deliverablesPath( id ) }/${ created.id }/alternatives`,
				{ media: [ { role: 'image', attachment_id: alt } ] }
			),
			201
		);
		view = await list( id );
		expect( view.counts ).toEqual( {
			production: 1,
			ready_to_publish: 1,
		} );
		expect( ( await overviewRow( id ) ).phases ).toEqual( {
			production: 1,
			ready_to_publish: 1,
		} );

		// Revision 1 is still what is approved, with its text and source.
		const item = view.items[ 0 ];
		expect( item.phases ).toEqual( {
			production: true,
			ready_to_publish: true,
		} );
		expect( item.publication.source.revision_id ).toBe( revision1 );
		expect( item.publication.text ).toBe( 'Early bird ends Friday!' );
		expect( item.publication.media[ 0 ].attachment_id ).toBe( v1 );

		// An explicit update from revision 2 records a new approval.
		const revision2 = item.alternatives[ 0 ].revisions[ 1 ].id;
		const updated = await ok(
			await send(
				'PUT',
				`${ deliverablesPath( id ) }/${ created.id }/publication`,
				{ revision_id: revision2 }
			)
		);
		expect( updated.publication.source.number ).toBe( 2 );
		// Without new text the revision's text is confirmed.
		expect( updated.publication.text ).toBe( 'Draft 2' );
		expect( updated.publication.use_from ).toBeNull();
		expect( updated.publication_history.map( ( p ) => p.active ) ).toEqual(
			[ true, false ]
		);
		expect( updated.publication_history[ 1 ].superseded_at ).toBeTruthy();
		// The alternative saved after revision 1's approval was resolved by
		// this approval.
		expect( updated.phases ).toEqual( {
			production: false,
			ready_to_publish: true,
		} );

		// A revision of another deliverable cannot be published here.
		const other = await ok(
			await send( 'POST', deliverablesPath( id ), {
				kind: 'image',
				label: 'Other',
				media: [ { role: 'image', attachment_id: alt } ],
			} ),
			201
		);
		expect(
			await fieldCode(
				await send(
					'PUT',
					`${ deliverablesPath( id ) }/${ created.id }/publication`,
					{ revision_id: other.alternatives[ 0 ].revisions[ 0 ].id }
				),
				'revision_id'
			)
		).toBe( 'marketing_publication_revision_invalid' );

		// A published deliverable keeps its history; an unpublished one goes.
		const refused = await send(
			'DELETE',
			`${ deliverablesPath( id ) }/${ created.id }`
		);
		expect( refused.status() ).toBe( 409 );
		expect( ( await refused.json() ).code ).toBe(
			'marketing_deliverable_published'
		);
		const deleted = await ok(
			await send( 'DELETE', `${ deliverablesPath( id ) }/${ other.id }` )
		);
		expect( deleted.deleted ).toBe( true );
		expect( ( await list( id ) ).items.map( ( i ) => i.id ) ).toEqual( [
			created.id,
		] );
	} );

	test( 'a mirrored marketing asset is deleted from its own tab', async () => {
		const id = await createEvent();
		const asset = await ok(
			await api.post( assetsPath( id ), {
				headers: adminHeaders,
				data: { label: 'Legacy', text: 'Hello' },
			} ),
			201
		);
		const [ mirrored ] = ( await list( id ) ).items;
		expect( mirrored.legacy ).toEqual( {
			source: 'marketing',
			id: asset.id,
		} );
		// Unpublishing is not possible here, and the asset stays public.
		const refused = await send(
			'DELETE',
			`${ deliverablesPath( id ) }/${ mirrored.id }`
		);
		expect( refused.status() ).toBe( 409 );
		expect( ( await refused.json() ).code ).toBe(
			'marketing_deliverable_published'
		);
		await ok(
			await api.get( `${ assetsPath( id ) }/${ asset.id }`, {
				headers: adminHeaders,
			} )
		);
	} );

	test( 'links need their features: team management and the schedule', async () => {
		const id = await createEvent();
		const created = await ok(
			await send( 'POST', deliverablesPath( id ), {
				kind: 'image',
				label: 'Poster',
				media: [
					{ role: 'image', attachment_id: await image( 'links' ) },
				],
			} ),
			201
		);
		const item = `${ deliverablesPath( id ) }/${ created.id }`;
		const team = await send( 'PATCH', item, {
			member_ids: [ 999999 ],
			publish_member_names: true,
		} );
		expect( team.status() ).toBe( 409 );
		expect( ( await team.json() ).code ).toBe(
			'marketing_asset_team_unavailable'
		);
		const schedule = await send( 'PATCH', item, {
			schedule_item_id: 999999,
		} );
		expect( schedule.status() ).toBe( 409 );
		expect( ( await schedule.json() ).code ).toBe(
			'marketing_asset_schedule_unavailable'
		);
		expect(
			await fieldCode(
				await send( 'PATCH', item, { member_ids: 'all' } ),
				'member_ids'
			)
		).toBe( 'marketing_deliverable_members_invalid' );
		// Nothing changed.
		const read = await ok(
			await api.get( item, { headers: adminHeaders } )
		);
		expect( read.members ).toEqual( [] );
		expect( read.schedule_item_id ).toBeNull();
	} );
} );

test.describe( 'MarketingDeliverablesController with team members', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	const eventDateIds = [];
	const attachmentIds = [];
	const memberIds = [];

	const ok = async ( res, status = 200 ) => {
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( status );
		return body;
	};
	const post = async ( path, data, status = 201 ) =>
		ok( await api.post( path, { headers: adminHeaders, data } ), status );

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		await setBundles( { 'marketing-assets': true, 'team-members': true } );
	} );

	test.afterAll( async () => {
		test.setTimeout( CLEANUP_HOOK_TIMEOUT_MS );
		await cleanupMarketingFixtures( {
			eventDateIds,
			attachmentIds,
			memberIds,
			contexts: [ api ],
		} );
	} );

	test( 'links team members with the name confirmation and deletes legacy work where it is stored', async () => {
		const date = await post( EVENT_DATES_PATH, {
			title: `Deliverable links ${ Date.now() }`,
			start_date: '2035-11-04',
			start_time: '18:00:00',
			end_date: '2035-11-04',
			end_time: '20:00:00',
		} );
		eventDateIds.push( date.id );
		const id = date.id;
		const member = await post( '/wp-json/fair-events/v1/team-members', {
			name: 'Lina',
			surname: 'Links',
		} );
		memberIds.push( member.id );
		await post( `${ EVENT_DATES_PATH }/${ id }/team-members`, {
			member_id: member.id,
		} );
		const media = await ok(
			await api.post( '/wp-json/wp/v2/media', {
				headers: {
					...adminHeaders,
					'Content-Type': 'image/png',
					'Content-Disposition': 'attachment; filename="links.png"',
				},
				data: png( 24, 20 ),
			} ),
			201
		);
		attachmentIds.push( media.id );

		// A native deliverable: a new link needs the confirmation.
		const native = await post( deliverablesPath( id ), {
			kind: 'image',
			label: 'Poster',
			media: [ { role: 'image', attachment_id: media.id } ],
		} );
		const nativePath = `${ deliverablesPath( id ) }/${ native.id }`;
		const unconfirmed = await api.fetch( nativePath, {
			method: 'PATCH',
			headers: adminHeaders,
			data: { member_ids: [ member.id ] },
		} );
		expect( unconfirmed.status() ).toBe( 400 );
		expect(
			( await unconfirmed.json() ).data.details.member_ids.code
		).toBe( 'marketing_asset_publication_unconfirmed' );
		const linked = await ok(
			await api.fetch( nativePath, {
				method: 'PATCH',
				headers: adminHeaders,
				data: {
					member_ids: [ member.id ],
					publish_member_names: true,
					format: 'instagram-post',
				},
			} )
		);
		expect( linked.members ).toEqual( [
			{ id: member.id, name: 'Lina Links', public: true },
		] );
		expect( linked.format ).toBe( 'instagram-post' );

		// A mirrored marketing asset saves its name and links on the asset.
		const asset = await post( assetsPath( id ), {
			label: 'Legacy post',
			text: 'Hello',
		} );
		const mirrored = (
			await ok(
				await api.get( deliverablesPath( id ), {
					headers: adminHeaders,
				} )
			)
		).items.find( ( item ) => item.legacy?.id === asset.id );
		const renamed = await ok(
			await api.fetch( `${ deliverablesPath( id ) }/${ mirrored.id }`, {
				method: 'PATCH',
				headers: adminHeaders,
				data: {
					label: 'Renamed post',
					member_ids: [ member.id ],
					publish_member_names: true,
					format: 'whatsapp-status',
				},
			} )
		);
		expect( renamed.label ).toBe( 'Renamed post' );
		expect( renamed.format ).toBe( 'whatsapp-status' );
		expect( renamed.members.map( ( m ) => m.id ) ).toEqual( [ member.id ] );
		const legacy = await ok(
			await api.get( `${ assetsPath( id ) }/${ asset.id }`, {
				headers: adminHeaders,
			} )
		);
		expect( legacy.label ).toBe( 'Renamed post' );
		expect( legacy.member_ids ).toEqual( [ member.id ] );

		// An unpublished production still is deleted from production.
		const productionPath = `${ EVENT_DATES_PATH }/${ id }/production-assets`;
		const withImage = await post( assetsPath( id ), {
			label: 'Legacy image',
			attachment_id: media.id,
		} );
		const still = await post( productionPath, {
			kind: 'still',
			marketing_asset_id: withImage.id,
		} );
		const stillDeliverable = (
			await ok(
				await api.get( deliverablesPath( id ), {
					headers: adminHeaders,
				} )
			)
		).items.find(
			( item ) =>
				'production' === item.legacy?.source &&
				item.legacy.id === still.id
		);
		expect( stillDeliverable.publication ).toBeNull();
		const deleted = await ok(
			await api.delete(
				`${ deliverablesPath( id ) }/${ stillDeliverable.id }`,
				{ headers: adminHeaders }
			)
		);
		expect( deleted.deleted ).toBe( true );
		const production = await ok(
			await api.get( productionPath, { headers: adminHeaders } )
		);
		expect( production.assets.map( ( a ) => a.id ) ).not.toContain(
			still.id
		);
		const after = await ok(
			await api.get( deliverablesPath( id ), { headers: adminHeaders } )
		);
		expect( after.items.map( ( item ) => item.id ) ).not.toContain(
			stillDeliverable.id
		);
	} );
} );
