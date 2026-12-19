/**
 * API tests for uploads of complete image revisions (#2691), the versioned
 * contract of Event Content Studio, on event dates and marketing occasions.
 *
 * - Three frames, one with an SVG source, become one revision in Production
 *   with the announced number and order; revision 2 keeps the published and
 *   reviewed revision 1; alternatives and deliverables of the same format
 *   stay apart.
 * - Repeated, concurrent and unanswered requests store each file and the
 *   revision once; changed files, sources or order are a 409.
 * - An unfinished upload is no revision: nothing lists, reviews or
 *   publishes it, and its files expire unless something uses them.
 * - Access: signed out, subscriber, no upload_files, an event the user may
 *   not edit whose ID equals an occasion's; IDs of another destination.
 * - Uploads through the earlier single-image contracts still work.
 */
import { createHash, randomUUID } from 'node:crypto';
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
} from './helpers/marketing-fixtures.js';
import {
	createEventDate,
	createSubscriber,
} from './helpers/team-event-fixtures.js';

const PASSWORD = 'Test-password-2691!';
const OCCASIONS = '/wp-json/fair-events/v1/marketing-occasions';
const V2 = '/wp-json/fair-events-experimental/v2';
const base = ( { type, id } ) =>
	`${ V2 }/${
		'occasion' === type ? 'marketing-occasions' : 'event-dates'
	}/${ id }/revision-uploads`;
const work = ( { type, id } ) =>
	`${
		'occasion' === type ? OCCASIONS : EVENT_DATES_PATH
	}/${ id }/marketing-deliverables`;

const svg = ( color ) =>
	Buffer.from(
		`<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="${ color }"/></svg>`
	);
const file = ( filename, bytes ) => ( {
	filename,
	bytes,
	entry: {
		filename,
		sha256: createHash( 'sha256' ).update( bytes ).digest( 'hex' ),
		bytes: bytes.length,
	},
} );
const frame = ( name, red, source = null ) => ( {
	png: file( `${ name }.png`, png( 4, 4, [ red, 20, 30 ] ) ),
	svg: source ? file( `${ name }.svg`, svg( source ) ) : null,
} );
const manifest = ( frames ) =>
	frames.map( ( item ) => ( {
		png: item.png.entry,
		svg: item.svg?.entry ?? null,
	} ) );

test.describe( 'Marketing revision uploads', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	const eventDateIds = [];
	const occasionIds = [];
	const attachmentIds = [];
	const postIds = [];
	const userIds = [];

	const ok = async ( res, status = 200 ) => {
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( status );
		return body;
	};
	const get = async ( path ) =>
		ok( await api.get( path, { headers: adminHeaders } ) );
	const refused = async ( res, status, code ) => {
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( status );
		expect( body.code ).toBe( code );
		return body;
	};
	const eventDate = async () => ( {
		type: 'event_date',
		id: ( await createEventDate( api, eventDateIds ) ).id,
	} );
	const occasion = async () => {
		const { id } = await ok(
			await api.post( OCCASIONS, {
				headers: adminHeaders,
				data: { name: 'Uploads', member_ids: [] },
			} ),
			201
		);
		occasionIds.push( id );
		return { type: 'occasion', id };
	};
	const start = ( target, data, headers = adminHeaders ) =>
		api.post( base( target ), { headers, data } );
	const send = ( target, uploadId, position, kind, item ) =>
		api.post(
			`${ base( target ) }/${ uploadId }/files/${ position }/${ kind }`,
			{
				headers: adminHeaders,
				multipart: {
					file: {
						name: item.filename,
						mimeType:
							'png' === kind ? 'image/png' : 'image/svg+xml',
						buffer: item.bytes,
					},
				},
			}
		);
	const finish = ( target, uploadId ) =>
		api.post( `${ base( target ) }/${ uploadId }/complete`, {
			headers: adminHeaders,
		} );
	const track = ( upload ) => {
		for ( const item of upload.frames ) {
			for ( const kind of [ 'png', 'svg' ] ) {
				if ( item[ kind ]?.attachment_id ) {
					attachmentIds.push( item[ kind ].attachment_id );
				}
			}
		}
		return upload;
	};
	const sendAll = async ( target, upload, frames ) => {
		for ( const [ index, item ] of frames.entries() ) {
			for ( const kind of [ 'png', 'svg' ] ) {
				if ( item[ kind ] ) {
					track(
						await ok(
							await send(
								target,
								upload.id,
								index + 1,
								kind,
								item[ kind ]
							)
						)
					);
				}
			}
		}
	};
	const identity = ( label = 'Story' ) => ( {
		format: 'instagram-story',
		deliverable: { uuid: randomUUID(), label },
		alternative: { uuid: randomUUID(), label: 'Bold' },
	} );
	const uploadRevision = async ( target, names, number, frames ) => {
		const upload = await ok(
			await start( target, {
				...names,
				revision_number: number,
				frames: manifest( frames ),
			} ),
			201
		);
		await sendAll( target, upload, frames );
		return ok( await finish( target, upload.id ), 201 );
	};
	const counts = () =>
		evalJson(
			'global $wpdb; echo "JSON:" . wp_json_encode( array( (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$wpdb->posts} WHERE post_type = \'attachment\'" ), (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$wpdb->prefix}fair_events_marketing_revisions" ) ) );'
		);

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		await setBundles( { 'marketing-assets': true, 'team-members': true } );
	} );

	test.afterAll( async () => {
		test.setTimeout( CLEANUP_HOOK_TIMEOUT_MS );
		for ( const id of occasionIds ) {
			await api
				.delete( `${ OCCASIONS }/${ id }`, { headers: adminHeaders } )
				.catch( () => {} );
		}
		await cleanupMarketingFixtures( {
			eventDateIds,
			postIds,
			attachmentIds,
			userIds,
			contexts: [ api ],
		} );
	} );

	for ( const type of [ 'event_date', 'occasion' ] ) {
		test( `ordered frames become one revision on an ${ type }, and revision 2 keeps revision 1`, async () => {
			const target =
				'occasion' === type ? await occasion() : await eventDate();

			const options = await get( base( target ) );
			expect( options ).toMatchObject( {
				contract: 2,
				destination: target,
				can_upload: true,
				max_frames: 30,
				files: { png: { required: true }, svg: { required: false } },
			} );

			const names = identity();
			const one = [
				frame( 'a-r1-frame-1', 1, 'red' ),
				frame( 'a-r1-frame-2', 2 ),
			];
			const first = await uploadRevision( target, names, 1, one );
			expect( first ).toMatchObject( {
				status: 'complete',
				destination: target,
				revision: { number: 1 },
				missing_files: 0,
				expires_at: null,
			} );
			const path = `${ work( target ) }/${ first.deliverable.id }`;
			await ok(
				await api.put( `${ path }/publication`, {
					headers: adminHeaders,
					data: {
						revision_id: first.revision.id,
						text: 'Approved text',
					},
				} )
			);
			await evalJson(
				`global $wpdb; $r = new \\FairEventsExperimental\\Models\\MarketingWorkflowRepository(); $r->set_verdict( ${ first.revision.id }, 987654, 'approve', null ); echo 'JSON:1';`
			);

			// Revision 2 names the stored records by ID.
			const two = [
				frame( 'a-r2-frame-1', 11 ),
				frame( 'a-r2-frame-2', 12, 'blue' ),
				frame( 'a-r2-frame-3', 13 ),
			];
			const second = await uploadRevision(
				target,
				{
					format: 'instagram-story',
					deliverable: { id: first.deliverable.id },
					alternative: { id: first.alternative.id },
				},
				2,
				two
			);

			const view = await get( work( target ) );
			expect( view.items ).toHaveLength( 1 );
			expect( view.counts ).toEqual( {
				production: 1,
				ready_to_publish: 1,
			} );
			const [ item ] = view.items;
			expect( item ).toMatchObject( {
				kind: 'frames',
				label: 'Story',
				format: 'instagram-story',
				publication: {
					text: 'Approved text',
					source: { revision_id: first.revision.id, number: 1 },
				},
			} );
			expect( item.alternatives ).toHaveLength( 1 );
			const [ r1, r2 ] = item.alternatives[ 0 ].revisions;
			expect( [ r1.number, r2.number ] ).toEqual( [ 1, 2 ] );
			expect( r1.feedback.counts.approve ).toBe( 1 );
			expect( r2.id ).toBe( second.revision.id );
			expect( r2.feedback.verdicts ).toEqual( [] );
			expect(
				r2.media.map( ( media ) => [
					media.role,
					media.position,
					media.attachment_id,
					media.source_attachment_id,
				] )
			).toEqual(
				second.frames.map( ( entry ) => [
					'frame',
					entry.position,
					entry.png.attachment_id,
					entry.svg?.attachment_id ?? null,
				] )
			);
			// The stored files are the announced ones, in order.
			for ( const [ index, media ] of r2.media.entries() ) {
				const bytes = await ( await api.get( media.file.url ) ).body();
				expect( bytes.equals( two[ index ].png.bytes ) ).toBe( true );
			}
		} );

		test( `repeated and concurrent requests save an ${ type } revision once`, async () => {
			const target =
				'occasion' === type ? await occasion() : await eventDate();
			const frames = [ frame( 'c-1', 41, 'green' ), frame( 'c-2', 42 ) ];
			const body = {
				...identity(),
				revision_number: 3,
				frames: manifest( frames ),
			};
			const [ attachments, revisions ] = await counts();

			const started = await Promise.all(
				[ 1, 2, 3 ].map( () => start( target, body ) )
			);
			const uploads = await Promise.all(
				started.map( ( res ) => res.json() )
			);
			expect( started.map( ( res ) => res.status() ).sort() ).toEqual( [
				200, 200, 201,
			] );
			expect( new Set( uploads.map( ( { id } ) => id ) ).size ).toBe( 1 );
			const [ { id } ] = uploads;

			const sent = await Promise.all(
				[ 1, 2, 3 ].map( () =>
					send( target, id, 1, 'png', frames[ 0 ].png )
				)
			);
			const ids = await Promise.all(
				sent.map(
					async ( res ) =>
						( await ok( res ) ).frames[ 0 ].png.attachment_id
				)
			);
			expect( new Set( ids ).size ).toBe( 1 );

			// Not all files arrived: no revision yet.
			const early = await refused(
				await finish( target, id ),
				409,
				'marketing_revision_upload_incomplete'
			);
			expect( early.data.missing ).toEqual( [
				{ position: 1, kind: 'svg' },
				{ position: 2, kind: 'png' },
			] );
			expect( ( await get( work( target ) ) ).items ).toEqual( [] );

			// A corrupted file is refused and can be sent again.
			await refused(
				await send( target, id, 2, 'png', frames[ 0 ].png ),
				400,
				'marketing_revision_file_mismatch'
			);
			await sendAll( target, { id }, frames );

			const finished = await Promise.all(
				[ 1, 2, 3 ].map( () => finish( target, id ) )
			);
			const receipts = await Promise.all(
				finished.map( ( res ) => res.json() )
			);
			expect( finished.map( ( res ) => res.status() ).sort() ).toEqual( [
				200, 200, 201,
			] );
			expect(
				new Set( receipts.map( ( { revision } ) => revision.id ) ).size
			).toBe( 1 );

			// As after a lost response: the same request, by UUID or by ID.
			const revisionId = receipts[ 0 ].revision.id;
			for ( const names of [
				{},
				{
					deliverable: { id: receipts[ 0 ].deliverable.id },
					alternative: { id: receipts[ 0 ].alternative.id },
				},
			] ) {
				const replay = await ok(
					await start( target, { ...body, ...names } )
				);
				expect( replay ).toMatchObject( {
					id,
					status: 'complete',
					revision: { id: revisionId, number: 3 },
				} );
			}
			expect( await counts() ).toEqual( [
				attachments + 3,
				revisions + 1,
			] );
		} );
	}

	test( 'a changed frame, source or order under a saved revision is a conflict', async () => {
		const target = await eventDate();
		const frames = [ frame( 'd-1', 51, 'red' ), frame( 'd-2', 52 ) ];
		const names = identity();
		await uploadRevision( target, names, 1, frames );

		for ( const changed of [
			[ frames[ 0 ], frame( 'd-2', 53 ) ],
			[ frame( 'd-1', 51, 'blue' ), frames[ 1 ] ],
			[ frame( 'd-1', 51 ), frames[ 1 ] ],
			[ frames[ 1 ], frames[ 0 ] ],
			[ frames[ 0 ] ],
		] ) {
			await refused(
				await start( target, {
					...names,
					revision_number: 1,
					replace_unfinished: true,
					frames: manifest( changed ),
				} ),
				409,
				'marketing_revision_conflict'
			);
		}
		// An earlier number can still be added later.
		const later = await uploadRevision( target, names, 5, [
			frame( 'd-5', 55 ),
		] );
		await uploadRevision( target, names, 4, [ frame( 'd-4', 54 ) ] );
		const item = await get(
			`${ work( target ) }/${ later.deliverable.id }`
		);
		expect(
			item.alternatives[ 0 ].revisions.map( ( { number } ) => number )
		).toEqual( [ 1, 4, 5 ] );

		// A number an organizer saved in WordPress is taken too.
		const saved = item.alternatives[ 0 ].revisions[ 0 ].media;
		await ok(
			await api.post(
				`${ work( target ) }/${ item.id }/alternatives/${
					item.alternatives[ 0 ].id
				}/revisions`,
				{
					headers: adminHeaders,
					data: {
						media: saved.map( ( media ) => ( {
							role: 'frame',
							attachment_id: media.attachment_id,
						} ) ),
					},
				}
			),
			201
		);
		await refused(
			await start( target, {
				...names,
				revision_number: 6,
				frames: manifest( [ frame( 'd-6', 56 ) ] ),
			} ),
			409,
			'marketing_revision_exists'
		);
	} );

	test( 'an unfinished upload can be replaced and keeps the files that still fit', async () => {
		const target = await eventDate();
		const names = identity();
		const frames = [ frame( 'r-1', 61 ), frame( 'r-2', 62 ) ];
		const body = { ...names, revision_number: 1 };
		const upload = await ok(
			await start( target, { ...body, frames: manifest( frames ) } ),
			201
		);
		await sendAll( target, upload, frames );

		const corrected = [ frames[ 0 ], frame( 'r-2', 63 ) ];
		await refused(
			await start( target, { ...body, frames: manifest( corrected ) } ),
			409,
			'marketing_revision_upload_unfinished'
		);
		const before = await get( `${ base( target ) }/${ upload.id }` );
		const replaced = await ok(
			await start( target, {
				...body,
				frames: manifest( corrected ),
				replace_unfinished: true,
			} ),
			201
		);
		expect( replaced.frames[ 0 ].png.attachment_id ).toBe(
			before.frames[ 0 ].png.attachment_id
		);
		expect( replaced.frames[ 1 ].png.status ).toBe( 'pending' );
		await refused(
			await finish( target, upload.id ),
			404,
			'marketing_revision_upload_not_found'
		);
		const dropped = before.frames[ 1 ].png.attachment_id;
		expect(
			(
				await api.get( `/wp-json/wp/v2/media/${ dropped }`, {
					headers: adminHeaders,
				} )
			).status()
		).toBe( 404 );
	} );

	test( 'deliverables and alternatives of one format stay apart, and foreign IDs are refused', async () => {
		const target = await eventDate();
		const other = await occasion();
		const names = identity( 'Same name' );
		const twin = identity( 'Same name' );
		const first = await uploadRevision( target, names, 1, [
			frame( 'e-1', 71 ),
		] );
		const second = await uploadRevision( target, twin, 1, [
			frame( 'e-2', 72 ),
		] );
		const third = await uploadRevision(
			target,
			{
				...names,
				alternative: { uuid: randomUUID(), label: 'Quiet' },
			},
			1,
			[ frame( 'e-3', 73 ) ]
		);
		expect( second.deliverable.id ).not.toBe( first.deliverable.id );
		expect( third.deliverable.id ).toBe( first.deliverable.id );
		const view = await get( work( target ) );
		expect(
			view.items.map( ( item ) =>
				item.alternatives.map( ( { label } ) => label )
			)
		).toEqual( [ [ 'Bold', 'Quiet' ], [ 'Bold' ] ] );

		const attempt = ( where, changes ) =>
			start( where, {
				...identity(),
				revision_number: 9,
				frames: manifest( [ frame( 'f', 74 ) ] ),
				...changes,
			} );
		const deliverable = { id: first.deliverable.id };
		const alternative = { id: first.alternative.id };
		await refused(
			await attempt( other, { deliverable, alternative } ),
			404,
			'marketing_deliverable_not_found'
		);
		await refused(
			await attempt( other, {
				deliverable: names.deliverable,
				alternative: names.alternative,
			} ),
			404,
			'marketing_deliverable_not_found'
		);
		for ( const foreign of [
			{ id: second.alternative.id },
			twin.alternative,
		] ) {
			await refused(
				await attempt( target, { deliverable, alternative: foreign } ),
				404,
				'marketing_alternative_not_found'
			);
		}
		await refused(
			await attempt( target, { alternative } ),
			404,
			'marketing_alternative_not_found'
		);
		const mismatch = await refused(
			await attempt( target, {
				deliverable,
				alternative,
				format: 'facebook-group-message',
			} ),
			400,
			'rest_invalid_param'
		);
		expect( mismatch.data.details.format.code ).toBe(
			'marketing_revision_format_mismatch'
		);

		// A deleted deliverable is not silently made again.
		await ok(
			await api.delete(
				`${ work( target ) }/${ second.deliverable.id }`,
				{ headers: adminHeaders }
			)
		);
		await refused(
			await attempt( target, {
				deliverable: twin.deliverable,
				alternative: twin.alternative,
			} ),
			409,
			'marketing_deliverable_deleted'
		);
	} );

	test( 'access follows the destination, also when event and occasion IDs are equal', async () => {
		const target = await eventDate();
		const { id: movedId } = await occasion();
		const upload = await ok(
			await start( target, {
				...identity(),
				revision_number: 1,
				frames: manifest( [ frame( 'g', 81 ) ] ),
			} ),
			201
		);
		const login = `limited${ Date.now() }`;
		const created = await evalJson( `
			global $wpdb;
			$wpdb->update( $wpdb->prefix . 'fair_events_marketing_occasions', array( 'id' => ${ target.id } ), array( 'id' => ${ movedId } ) );
			$post = wp_insert_post( array( 'post_type' => 'fair_event', 'post_status' => 'publish', 'post_title' => 'Owned', 'post_author' => 1 ) );
			$wpdb->update( $wpdb->prefix . 'fair_event_dates', array( 'event_id' => $post ), array( 'id' => ${ target.id } ) );
			$ids = array();
			foreach ( array( 'a' => true, 'b' => false ) as $suffix => $upload ) {
				$id = wp_create_user( '${ login }' . $suffix, '${ PASSWORD }', '${ login }' . $suffix . '@example.com' );
				$user = new WP_User( $id );
				$user->set_role( 'subscriber' );
				$user->add_cap( 'manage_options' );
				if ( $upload ) { $user->add_cap( 'upload_files' ); }
				$ids[] = $id;
			}
			echo 'JSON:' . wp_json_encode( array( 'post' => $post, 'users' => $ids ) );
		` );
		occasionIds.push( target.id );
		postIds.push( created.post );
		userIds.push( ...created.users );
		const twin = { type: 'occasion', id: target.id };
		const subscriber = await createSubscriber(
			'revision-upload',
			PASSWORD,
			userIds
		);
		const body = {
			...identity(),
			revision_number: 1,
			frames: manifest( [ frame( 'h', 82 ) ] ),
		};

		const organizer = basic( `${ login }a`, PASSWORD );
		const noUploads = basic( `${ login }b`, PASSWORD );
		const status = async ( where, headers ) => [
			( await api.get( base( where ), { headers } ) ).status(),
			( await start( where, body, headers ) ).status(),
		];
		expect( await status( target, {} ) ).toEqual( [ 401, 401 ] );
		expect( await status( twin, {} ) ).toEqual( [ 401, 401 ] );
		const asSubscriber = subscriber.headers;
		expect( await status( target, asSubscriber ) ).toEqual( [ 403, 403 ] );
		expect( await status( twin, asSubscriber ) ).toEqual( [ 403, 403 ] );
		// May not edit the event, but manages occasions.
		expect( await status( target, organizer ) ).toEqual( [ 403, 403 ] );
		expect( await status( twin, noUploads ) ).toEqual( [ 200, 403 ] );
		expect( await status( twin, organizer ) ).toEqual( [ 200, 201 ] );

		// The event's upload is not the occasion's, whatever the IDs.
		for ( const res of [
			await api.get( `${ base( twin ) }/${ upload.id }`, {
				headers: adminHeaders,
			} ),
			await send( twin, upload.id, 1, 'png', frame( 'g', 81 ).png ),
			await finish( twin, upload.id ),
		] ) {
			await refused( res, 404, 'marketing_revision_upload_not_found' );
		}
		const missing = { type: 'event_date', id: 999999999 };
		await refused(
			await start( missing, body ),
			404,
			'rest_event_date_not_found'
		);
	} );

	test( 'invalid requests name the field to correct', async () => {
		const target = await eventDate();
		const valid = {
			...identity(),
			revision_number: 1,
			frames: manifest( [ frame( 'i', 91 ) ] ),
		};
		for ( const [ field, value ] of [
			[ 'deliverable', { id: 1, uuid: randomUUID() } ],
			[ 'alternative', { uuid: 'not-a-uuid', label: '' } ],
			[ 'format', '' ],
			[ 'format', 'Instagram Story' ],
			[ 'revision_number', 0 ],
			[ 'revision_number', '2' ],
			[ 'frames', [] ],
			[ 'frames', [ { svg: valid.frames[ 0 ].png } ] ],
			[ 'frames', Array( 31 ).fill( valid.frames[ 0 ] ) ],
			[
				'frames',
				[ { png: { ...valid.frames[ 0 ].png, filename: '../a.png' } } ],
			],
			[
				'frames',
				[ { png: { ...valid.frames[ 0 ].png, bytes: 10 ** 13 } } ],
			],
		] ) {
			const error = await refused(
				await start( target, { ...valid, [ field ]: value } ),
				400,
				'rest_invalid_param'
			);
			expect( Object.keys( error.data.details ) ).toEqual( [ field ] );
		}
		const unnamed = await refused(
			await start( target, {
				...valid,
				deliverable: { uuid: randomUUID(), label: ' ' },
			} ),
			400,
			'rest_invalid_param'
		);
		expect( Object.keys( unnamed.data.details ) ).toEqual( [ 'label' ] );

		// An unsafe SVG that matches its announcement is still refused.
		const unsafe = {
			png: frame( 'j', 92 ).png,
			svg: file(
				'j.svg',
				Buffer.from(
					'<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'
				)
			),
		};
		const upload = await ok(
			await start( target, { ...valid, frames: manifest( [ unsafe ] ) } ),
			201
		);
		await refused(
			await send( target, upload.id, 1, 'svg', unsafe.svg ),
			400,
			'marketing_asset_source_unsafe'
		);
	} );

	test( 'abandoned files expire unless something uses them, and the upload can start again', async () => {
		const target = await eventDate();
		const frames = [ frame( 'k-1', 101 ), frame( 'k-2', 102 ) ];
		const body = {
			...identity(),
			revision_number: 1,
			frames: manifest( frames ),
		};
		const saved = await uploadRevision( target, identity( 'Kept' ), 1, [
			frame( 'k-0', 100 ),
		] );
		const upload = await ok( await start( target, body ), 201 );
		await sendAll( target, upload, frames );
		const [ used, unused ] = (
			await get( `${ base( target ) }/${ upload.id }` )
		).frames.map( ( item ) => item.png.attachment_id );

		const sweep = ( age ) =>
			evalJson( `
				global $wpdb;
				$wpdb->query( $wpdb->prepare( 'UPDATE %i SET updated_at = %s WHERE id IN ( %d, %d )', $wpdb->prefix . 'fair_events_marketing_revision_uploads', gmdate( 'Y-m-d H:i:s', time() - ${ age } * DAY_IN_SECONDS ), ${ upload.id }, ${ saved.id } ) );
				do_action( 'fair_events_experimental_marketing_revision_uploads_cleanup' );
				echo 'JSON:' . wp_json_encode( array_map( static function ( $id ) { return (bool) get_post( $id ); }, array( ${ used }, ${ unused }, ${ saved.frames[ 0 ].png.attachment_id } ) ) );
			` );
		const post = await evalJson(
			`$id = wp_insert_post( array( 'post_title' => 'Uses a frame', 'post_status' => 'publish', 'post_content' => '<img class="wp-image-${ used }" src="x.png">' ) ); echo 'JSON:' . $id;`
		);
		postIds.push( post );
		expect( await sweep( 29 ) ).toEqual( [ true, true, true ] );
		expect( await sweep( 31 ) ).toEqual( [ true, false, true ] );

		expect(
			( await get( `${ base( target ) }/${ upload.id }` ) ).status
		).toBe( 'expired' );
		await refused(
			await finish( target, upload.id ),
			409,
			'marketing_revision_upload_expired'
		);
		const again = await ok( await start( target, body ) );
		expect( again ).toMatchObject( {
			id: upload.id,
			status: 'pending',
			missing_files: 2,
		} );
		await sendAll( target, again, frames );
		await ok( await finish( target, again.id ), 201 );
	} );

	test( 'a deleted destination takes its unfinished files along', async () => {
		for ( const target of [ await eventDate(), await occasion() ] ) {
			const pending = [ frame( 'l', 111 ) ];
			const done = await uploadRevision( target, identity(), 1, [
				frame( 'm', 112 ),
			] );
			const upload = await ok(
				await start( target, {
					...identity(),
					revision_number: 1,
					frames: manifest( pending ),
				} ),
				201
			);
			await sendAll( target, upload, pending );
			const staged = ( await get( `${ base( target ) }/${ upload.id }` ) )
				.frames[ 0 ].png.attachment_id;
			await ok(
				await api.delete(
					'occasion' === target.type
						? `${ OCCASIONS }/${ target.id }`
						: `${ EVENT_DATES_PATH }/${ target.id }`,
					{ headers: adminHeaders }
				)
			);
			expect(
				await evalJson(
					`echo 'JSON:' . wp_json_encode( array( (bool) get_post( ${ staged } ), (bool) get_post( ${ done.frames[ 0 ].png.attachment_id } ) ) );`
				)
			).toEqual( [ false, true ] );
		}
	} );

	test( 'the single-image contracts still work next to it', async () => {
		const target = await eventDate();
		const path = `${ EVENT_DATES_PATH }/${ target.id }/production-assets`;
		const stored = await ok(
			await api.post( `${ path }/files?kind=png`, {
				headers: adminHeaders,
				multipart: {
					file: {
						name: 'still.png',
						mimeType: 'image/png',
						buffer: png( 4, 4, [ 121, 0, 0 ] ),
					},
				},
			} ),
			201
		);
		attachmentIds.push( stored.attachment_id );
		const still = await ok(
			await api.post( path, {
				headers: adminHeaders,
				data: {
					kind: 'still',
					title: 'Single still',
					attachment_id: stored.attachment_id,
				},
			} ),
			201
		);
		const asset = await ok(
			await api.post( assetsPath( target.id ), {
				headers: adminHeaders,
				data: {
					label: 'Single asset',
					attachment_id: stored.attachment_id,
				},
			} ),
			201
		);
		await uploadRevision( target, identity(), 1, [ frame( 'n', 122 ) ] );
		expect(
			( await get( path ) ).assets.map( ( { id } ) => id )
		).toContain( still.id );
		expect(
			( await get( `${ assetsPath( target.id ) }/${ asset.id }` ) ).label
		).toBe( 'Single asset' );
		expect(
			( await get( work( target ) ) ).items.map( ( { label } ) => label )
		).toEqual(
			expect.arrayContaining( [
				'Single still',
				'Single asset',
				'Story',
			] )
		);
	} );
} );
