/**
 * API tests for publication records of Ready to publish items (#2746).
 *
 * Organizers record, correct and remove where and when an approved version
 * went out. An item is published while its approved version has a record:
 * a draft keeps it published, a newer approval makes it unpublished, and
 * the earlier record keeps its own text and files, also after an attachment,
 * the event date or an occasion is gone. A task with an item is done by a
 * record made from it for its version and channel; only its assignee reads
 * that version, and nothing else. A task with instructions only is
 * completed by hand. Nothing is posted or sent.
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
import {
	createEventDate,
	createLinkedMember,
	createSubscriber,
} from './helpers/team-event-fixtures.js';

const USER_PASSWORD = 'Test-password-2746!';
const API = '/wp-json/fair-events/v1';
const HISTORY = `${ API }/marketing-publications`;
const TASKS = `${ API }/marketing-tasks`;
const MINE = `${ API }/my-marketing-tasks`;
const OCCASIONS = `${ API }/marketing-occasions`;
const ON = {
	'marketing-assets': true,
	'marketing-tasks': true,
	'team-members': true,
};

const eventBase = ( id ) =>
	`${ EVENT_DATES_PATH }/${ id }/marketing-deliverables`;
const occasionBase = ( id ) => `${ OCCASIONS }/${ id }/marketing-deliverables`;

test.describe( 'MarketingPublicationsController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	let today;
	let tomorrow;
	const eventDateIds = [];
	const attachmentIds = [];
	const memberIds = [];
	const userIds = [];
	const taskIds = [];
	const deliverableIds = [];
	const occasionIds = [];

	const send = ( method, path, data, headers = adminHeaders ) =>
		api.fetch( path, { method, headers, data } );
	const json = async ( res, status = 200 ) => {
		const text = await res.text();
		expect( res.status(), text ).toBe( status );
		return JSON.parse( text );
	};
	const get = async ( path, headers = adminHeaders ) =>
		json( await api.get( path, { headers } ) );
	const errorCode = async ( res, status ) =>
		( await json( res, status ) ).code;
	const invalidFields = async ( res ) =>
		Object.keys( ( await json( res, 400 ) ).data.params ).sort();

	const image = async ( name ) => {
		const body = await json(
			await api.post( '/wp-json/wp/v2/media', {
				headers: {
					...adminHeaders,
					'Content-Type': 'image/png',
					'Content-Disposition': `attachment; filename="${ name }.png"`,
				},
				data: png( 20, 20 ),
			} ),
			201
		);
		attachmentIds.push( body.id );
		return body.id;
	};

	/** An item with one approved revision, as the server returns it. */
	const readyItem = async ( base, label, text, files = 1 ) => {
		const media = [];
		for ( let i = 0; i < files; i++ ) {
			media.push( {
				role: files > 1 ? 'frame' : 'image',
				attachment_id: await image( `pub-${ i }` ),
			} );
		}
		const created = await json(
			await send( 'POST', base, {
				kind: files > 1 ? 'frames' : 'image',
				label,
				media,
				text,
			} ),
			201
		);
		deliverableIds.push( created.id );
		return json(
			await send( 'PUT', `${ base }/${ created.id }/publication`, {
				revision_id: created.alternatives[ 0 ].revisions[ 0 ].id,
			} )
		);
	};
	const revise = async ( base, item, text ) =>
		json(
			await send(
				'POST',
				`${ base }/${ item.id }/alternatives/${ item.alternatives[ 0 ].id }/revisions`,
				{
					text,
					media: [
						{ role: 'image', attachment_id: await image( 'rev' ) },
					],
				}
			),
			201
		);
	const approveLatest = async ( base, item, extra = {} ) => {
		const { revisions } = item.alternatives[ 0 ];
		return json(
			await send( 'PUT', `${ base }/${ item.id }/publication`, {
				revision_id: revisions[ revisions.length - 1 ].id,
				...extra,
			} )
		);
	};
	const record = ( base, item, data = {} ) =>
		send( 'POST', `${ base }/${ item.id }/publication-records`, {
			approval_id: item.publication.id,
			channel: 'instagram-story',
			published_on: today,
			published_by: 'Alma Demo',
			...data,
		} );
	const unpublished = async ( base ) => ( await get( base ) ).unpublished;

	const createTask = async ( memberId, data = {}, status = 201 ) => {
		const res = await send( 'POST', TASKS, {
			title: 'Post it',
			instructions: 'Post the attached item.',
			due_date: tomorrow,
			member_id: memberId,
			...data,
		} );
		const body = await json( res, status );
		if ( body.id ) {
			taskIds.push( body.id );
		}
		return body;
	};
	const createAssignee = async ( name ) => {
		const user = await createSubscriber(
			'marketing-publication',
			USER_PASSWORD,
			userIds
		);
		return {
			...user,
			memberId: await createLinkedMember( api, name, user.id, memberIds ),
		};
	};
	const publishTask = ( who, task, data = {} ) =>
		send(
			'POST',
			`${ MINE }/${ task.id }/publications`,
			{
				approval_id: task.item.approval_id,
				channel: 'instagram-story',
				published_on: today,
				...data,
			},
			who.headers
		);

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		anon = await request.newContext( { baseURL: BASE_URL } );
		await setBundles( ON );
		[ today, tomorrow ] = await evalJson( `
			echo 'JSON:' . wp_json_encode( array( wp_date( 'Y-m-d' ), wp_date( 'Y-m-d', time() + DAY_IN_SECONDS ) ) );
		` );
	} );

	test.afterAll( async () => {
		test.setTimeout( CLEANUP_HOOK_TIMEOUT_MS );
		for ( const id of occasionIds ) {
			await send( 'DELETE', `${ OCCASIONS }/${ id }` );
		}
		const ids = ( list ) => [ 0, ...list.map( Number ) ].join( ',' );
		await evalJson( `
			global $wpdb;
			$tasks   = \\FairEventsExperimental\\Models\\MarketingTaskRepository::tasks_table();
			$records = \\FairEventsExperimental\\Models\\MarketingPublicationRepository::records_table();
			$wpdb->query( "DELETE FROM {$tasks} WHERE id IN (${ ids( taskIds ) })" );
			$wpdb->query( "DELETE FROM {$records} WHERE deliverable_id IN (${ ids(
				deliverableIds
			) })" );
			echo 'JSON:' . wp_json_encode( true );
		` );
		await setBundles( { 'marketing-tasks': false } );
		await cleanupMarketingFixtures( {
			eventDateIds,
			attachmentIds,
			memberIds,
			userIds,
			contexts: [ api, anon ],
		} );
	} );

	test( 'two channels persist, a newer approval is unpublished and history keeps revision 1', async () => {
		const { id } = await createEventDate( api, eventDateIds );
		const base = eventBase( id );
		const item = await readyItem( base, 'Story', 'Words of revision 1' );
		await readyItem( base, 'Never posted', 'Other' );
		expect( item.publication_records ).toEqual( [] );
		expect( await unpublished( base ) ).toBe( 2 );

		const before = await evalJson( `
			global $wpdb;
			echo 'JSON:' . wp_json_encode( array( (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$wpdb->posts}" ), count( (array) _get_cron_array() ) ) );
		` );
		await json(
			await record( base, item, {
				url: 'https://www.instagram.com/stories/demo/1/',
			} ),
			201
		);
		expect( await unpublished( base ) ).toBe( 1 );
		await json(
			await record( base, item, {
				channel: 'whatsapp-status',
				published_by: 'Bo Demo',
			} ),
			201
		);
		// A record only: no post, no scheduled event.
		expect(
			await evalJson( `
				global $wpdb;
				echo 'JSON:' . wp_json_encode( array( (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$wpdb->posts}" ), count( (array) _get_cron_array() ) ) );
			` )
		).toEqual( before );

		const saved = ( await get( `${ base }/${ item.id }` ) )
			.publication_records;
		expect( saved ).toHaveLength( 2 );
		expect( saved[ 1 ] ).toMatchObject( {
			channel: 'instagram-story',
			published_on: today,
			published_by: 'Alma Demo',
			url: 'https://www.instagram.com/stories/demo/1/',
			current: true,
			text: 'Words of revision 1',
			revision: { number: 1 },
		} );
		expect( saved[ 0 ] ).toMatchObject( {
			channel: 'whatsapp-status',
			published_by: 'Bo Demo',
			url: '',
		} );

		// A draft leaves it published; only its approval starts over.
		const drafted = await revise( base, item, 'Words of revision 2' );
		expect( await unpublished( base ) ).toBe( 1 );
		const updated = await approveLatest( base, drafted );
		expect( await unpublished( base ) ).toBe( 2 );
		const overview = await get( `${ API }/marketing-overview/events` );
		expect( overview.find( ( row ) => row.id === id ) ).toMatchObject( {
			unpublished: 2,
			phases: { ready_to_publish: 2 },
		} );
		const old = updated.publication_records;
		expect( old.map( ( r ) => r.current ) ).toEqual( [ false, false ] );
		expect( old[ 0 ].text ).toBe( 'Words of revision 1' );
		expect( old[ 0 ].media[ 0 ].attachment_id ).toBe(
			item.publication.media[ 0 ].attachment_id
		);

		// Other usage days are not another version; other words are.
		await json( await record( base, updated ), 201 );
		expect( await unpublished( base ) ).toBe( 1 );
		const days = await approveLatest( base, updated, {
			text: 'Words of revision 2',
			use_from: '2035-11-01',
		} );
		expect( days.publication.id ).not.toBe( updated.publication.id );
		expect( await unpublished( base ) ).toBe( 1 );
		await approveLatest( base, updated, { text: 'New words' } );
		expect( await unpublished( base ) ).toBe( 2 );
	} );

	test( 'a legacy text edit needs publishing again and keeps the recorded text', async () => {
		const { id } = await createEventDate( api, eventDateIds );
		const base = eventBase( id );
		const asset = await json(
			await send( 'POST', assetsPath( id ), {
				label: 'Group text',
				text: 'Old words',
			} ),
			201
		);
		const [ item ] = ( await get( base ) ).items;
		deliverableIds.push( item.id );
		await json(
			await record( base, item, { channel: 'whatsapp-group' } ),
			201
		);
		expect( await unpublished( base ) ).toBe( 0 );

		await json(
			await send( 'PATCH', `${ assetsPath( id ) }/${ asset.id }`, {
				use_from: '2035-11-01',
			} )
		);
		expect( await unpublished( base ) ).toBe( 0 );

		await json(
			await send( 'PATCH', `${ assetsPath( id ) }/${ asset.id }`, {
				text: 'New words',
			} )
		);
		expect( await unpublished( base ) ).toBe( 1 );
		const edited = await get( `${ base }/${ item.id }` );
		expect( edited.publication.text ).toBe( 'New words' );
		expect( edited.publication_records[ 0 ] ).toMatchObject( {
			text: 'Old words',
			current: false,
		} );
	} );

	test( 'records are checked, and only organizers reach them', async () => {
		const { id } = await createEventDate( api, eventDateIds );
		const other = await createEventDate( api, eventDateIds );
		const base = eventBase( id );
		const item = await readyItem( base, 'Checked', 'Words' );
		const foreign = await readyItem( base, 'Foreign', 'Words' );

		expect(
			await invalidFields(
				await record( base, item, {
					channel: 'telegram',
					published_on: tomorrow,
					published_by: '  ',
					url: 'javascript:alert(1)',
				} )
			)
		).toEqual( [ 'channel', 'published_by', 'published_on', 'url' ] );
		expect(
			await invalidFields(
				await record( base, item, { published_on: '2026-02-30' } )
			)
		).toEqual( [ 'published_on' ] );
		expect(
			await invalidFields(
				await record( base, item, {
					approval_id: foreign.publication.id,
				} )
			)
		).toEqual( [ 'approval_id' ] );
		expect(
			await errorCode( await record( eventBase( other.id ), item ), 404 )
		).toBe( 'marketing_deliverable_not_found' );

		const saved = await json( await record( base, item ), 201 );
		const subscriber = await createSubscriber(
			'marketing-publication-other',
			USER_PASSWORD,
			userIds
		);
		for ( const [ method, path ] of [
			[ 'POST', `${ base }/${ item.id }/publication-records` ],
			[ 'GET', HISTORY ],
			[ 'GET', `${ HISTORY }/${ saved.id }` ],
			[ 'PATCH', `${ HISTORY }/${ saved.id }` ],
			[ 'DELETE', `${ HISTORY }/${ saved.id }` ],
			[ 'GET', `${ TASKS }/items` ],
			[ 'PUT', `${ TASKS }/1/completion` ],
		] ) {
			const data = method === 'GET' ? undefined : { completed: true };
			expect(
				(
					await send( method, path, data, subscriber.headers )
				).status(),
				`${ method } ${ path }`
			).toBe( 403 );
			expect(
				( await anon.fetch( path, { method, data } ) ).status(),
				`${ method } ${ path }`
			).toBe( 401 );
		}

		const corrected = await json(
			await send( 'PATCH', `${ HISTORY }/${ saved.id }`, {
				channel: 'other',
				url: 'https://example.com/post',
			} )
		);
		expect( corrected ).toMatchObject( {
			channel: 'other',
			url: 'https://example.com/post',
			published_by: 'Alma Demo',
			text: 'Words',
		} );
		expect( await unpublished( base ) ).toBe( 1 );
		await json( await send( 'DELETE', `${ HISTORY }/${ saved.id }` ) );
		expect( await unpublished( base ) ).toBe( 2 );
		expect(
			await errorCode(
				await send( 'DELETE', `${ HISTORY }/${ saved.id }` ),
				404
			)
		).toBe( 'marketing_publication_record_not_found' );
	} );

	test( 'history outlives a deleted attachment, event date and occasion', async () => {
		const { id } = await createEventDate( api, eventDateIds );
		const item = await readyItem( eventBase( id ), 'Frames', 'Words', 2 );
		const saved = await json( await record( eventBase( id ), item ), 201 );
		const [ first, second ] = saved.media.map( ( m ) => m.attachment_id );

		await json(
			await send( 'DELETE', `/wp-json/wp/v2/media/${ first }?force=true` )
		);
		let kept = await get( `${ HISTORY }/${ saved.id }` );
		expect(
			kept.media.map( ( m ) => [
				m.position,
				m.attachment_id,
				m.file.available,
			] )
		).toEqual( [
			[ 1, first, false ],
			[ 2, second, true ],
		] );
		expect( kept.media[ 0 ].filename ).toContain( 'pub-0' );

		await json( await send( 'DELETE', `${ EVENT_DATES_PATH }/${ id }` ) );
		kept = await get( `${ HISTORY }/${ saved.id }` );
		expect( kept.item ).toMatchObject( { label: 'Frames', exists: false } );
		expect( kept.owner.name ).toContain( 'Production event' );
		expect( kept.owner.date ).toBe( '2035-11-03' );

		const occasion = await json(
			await send( 'POST', OCCASIONS, { name: 'Summer promotion 2746' } ),
			201
		);
		occasionIds.push( occasion.id );
		const base = occasionBase( occasion.id );
		const poster = await readyItem( base, 'Poster', 'Words' );
		const row = async () =>
			( await get( OCCASIONS ) ).find( ( o ) => o.id === occasion.id );
		expect( ( await row() ).unpublished ).toBe( 1 );
		const posted = await json( await record( base, poster ), 201 );
		expect( ( await row() ).unpublished ).toBe( 0 );
		await json( await send( 'DELETE', `${ OCCASIONS }/${ occasion.id }` ) );

		const list = await get( `${ HISTORY }?per_page=100` );
		const ids = list.items.map( ( r ) => r.id );
		expect( ids ).toEqual(
			expect.arrayContaining( [ saved.id, posted.id ] )
		);
		expect(
			list.items.find( ( r ) => r.id === posted.id ).owner.name
		).toBe( 'Summer promotion 2746' );
	} );

	test( 'two tasks of one version finish on their own; corrections reopen them', async () => {
		const { id } = await createEventDate( api, eventDateIds );
		const base = eventBase( id );
		const item = await readyItem( base, 'Story', 'Post these words' );
		const ana = await createAssignee( 'Ana' );
		const data = { deliverable_id: item.id };
		const picker = await get( `${ TASKS }/items` );
		expect( picker.available ).toBe( true );
		expect(
			picker.items.find( ( i ) => i.deliverable_id === item.id )
		).toMatchObject( {
			approval_id: item.publication.id,
			label: 'Story',
			revision_number: 1,
		} );

		const story = await createTask( ana.memberId, {
			...data,
			channel: 'instagram-story',
		} );
		const status = await createTask( ana.memberId, {
			...data,
			channel: 'whatsapp-status',
		} );
		const anywhere = await createTask( ana.memberId, data );
		expect( story ).toMatchObject( {
			completed: false,
			item: {
				deliverable_id: item.id,
				approval_id: item.publication.id,
				status: 'available',
				outdated: false,
			},
		} );
		const completed = async ( task ) =>
			( await get( `${ TASKS }/${ task.id }` ) ).completed;

		// An organizer's record of the item finishes no task.
		await json( await record( base, item ), 201 );
		expect( await completed( story ) ).toBe( false );

		const done = await json( await publishTask( ana, story ), 201 );
		expect( done.completed ).toBe( true );
		expect( done.publications ).toEqual( [
			expect.objectContaining( { published_by: 'Ana Production' } ),
		] );
		expect( await completed( status ) ).toBe( false );
		expect( await errorCode( await publishTask( ana, story ), 409 ) ).toBe(
			'rest_marketing_task_completed'
		);

		// Another channel than intended is kept, but does not finish it.
		const wrong = await json( await publishTask( ana, status ), 201 );
		expect( wrong.completed ).toBe( false );
		expect( wrong.publications ).toHaveLength( 1 );
		await json(
			await publishTask( ana, status, { channel: 'whatsapp-status' } ),
			201
		);
		expect( await completed( status ) ).toBe( true );
		await json(
			await publishTask( ana, anywhere, { channel: 'other' } ),
			201
		);
		expect( await completed( anywhere ) ).toBe( true );

		// Correcting or removing the only matching record reopens it.
		const recordId = done.publications[ 0 ].id;
		const path = `${ HISTORY }/${ recordId }`;
		await json( await send( 'PATCH', path, { channel: 'other' } ) );
		expect( await completed( story ) ).toBe( false );
		await json(
			await send( 'PATCH', path, { channel: 'instagram-story' } )
		);
		expect( await completed( story ) ).toBe( true );
		await json( await send( 'DELETE', path ) );
		expect( await completed( story ) ).toBe( false );
		expect( await completed( status ) ).toBe( true );
	} );

	test( 'a newer version warns pending tasks until an organizer updates them', async () => {
		const { id } = await createEventDate( api, eventDateIds );
		const base = eventBase( id );
		const item = await readyItem( base, 'Story', 'First words' );
		const ana = await createAssignee( 'Alba' );
		const finished = await createTask( ana.memberId, {
			deliverable_id: item.id,
		} );
		const pending = await createTask( ana.memberId, {
			deliverable_id: item.id,
		} );
		await json( await publishTask( ana, finished ), 201 );
		const drafted = await revise( base, item, 'Second words' );
		const updated = await approveLatest( base, drafted );

		const stale = await get( `${ TASKS }/${ pending.id }` );
		expect( stale.item ).toMatchObject( {
			outdated: true,
			approval_id: item.publication.id,
			current_approval_id: updated.publication.id,
		} );
		expect( ( await get( `${ TASKS }/${ finished.id }` ) ).completed ).toBe(
			true
		);
		// The assignee still reads the assigned version.
		const mine = await get( `${ MINE }/${ pending.id }`, ana.headers );
		expect( mine.item ).toMatchObject( {
			outdated: true,
			text: 'First words',
		} );

		// Other edits keep the old assignment; the update is explicit.
		const renamed = await json(
			await send( 'PUT', `${ TASKS }/${ pending.id }`, {
				title: 'Renamed',
			} )
		);
		expect( renamed.item.approval_id ).toBe( item.publication.id );
		const current = await json(
			await send( 'PUT', `${ TASKS }/${ pending.id }`, {
				approval_id: updated.publication.id,
			} )
		);
		expect( current.item.outdated ).toBe( false );
		// A page opened before the update can't record the new version.
		expect(
			await errorCode( await publishTask( ana, pending ), 409 )
		).toBe( 'rest_marketing_task_changed' );
		// The assignment of a done task stays.
		expect(
			await invalidFields(
				await send( 'PUT', `${ TASKS }/${ finished.id }`, {
					approval_id: updated.publication.id,
				} )
			)
		).toEqual( [ 'deliverable_id' ] );
	} );

	test( 'the assignee alone reads the assigned version, and only that', async () => {
		const { id } = await createEventDate( api, eventDateIds );
		const base = eventBase( id );
		const item = await readyItem( base, 'Secret sibling', 'Assigned' );
		const ana = await createAssignee( 'Ada' );
		const bo = await createAssignee( 'Bo' );
		const task = await createTask( ana.memberId, {
			deliverable_id: item.id,
		} );
		await revise( base, item, 'Draft nobody saw' );

		const view = await get( `${ MINE }/${ task.id }`, ana.headers );
		expect( Object.keys( view.item ).sort() ).toEqual( [
			'approval_id',
			'label',
			'media',
			'outdated',
			'status',
			'text',
			'text_format',
		] );
		expect( Object.keys( view.item.media[ 0 ] ).sort() ).toEqual( [
			'available',
			'filename',
			'mime_type',
			'position',
			'role',
			'url',
		] );
		expect( JSON.stringify( view ) ).not.toContain( 'Draft nobody saw' );
		// The rest of the production work stays closed to them.
		for ( const path of [ base, `${ base }/${ item.id }`, HISTORY ] ) {
			expect(
				( await api.get( path, { headers: ana.headers } ) ).status()
			).toBe( 403 );
		}

		const denied = async ( headers, status ) => {
			for ( const res of [
				await api.get( `${ MINE }/${ task.id }`, { headers } ),
				await publishTask( { headers }, task ),
				await send(
					'PUT',
					`${ MINE }/${ task.id }/completion`,
					{ completed: true },
					headers
				),
			] ) {
				expect( res.status() ).toBe( status );
			}
		};
		await denied( bo.headers, 404 );
		const missing = await publishTask( bo, { ...task, id: 999999999 } );
		const others = await publishTask( bo, task );
		expect( await others.json() ).toEqual( await missing.json() );
		expect(
			(
				await anon.post( `${ MINE }/${ task.id }/publications`, {
					data: { approval_id: task.item.approval_id },
				} )
			).status()
		).toBe( 401 );

		// Reassigned, then unlinked.
		await json(
			await send( 'PUT', `${ TASKS }/${ task.id }`, {
				member_id: bo.memberId,
			} )
		);
		await denied( ana.headers, 404 );
		await get( `${ MINE }/${ task.id }`, bo.headers );
		await json(
			await send( 'PUT', `${ API }/team-members/${ bo.memberId }`, {
				user_id: null,
			} )
		);
		await denied( bo.headers, 404 );
	} );

	test( 'a task stays readable while its item or the feature is gone', async () => {
		const occasion = await json(
			await send( 'POST', OCCASIONS, { name: 'Gone 2746' } ),
			201
		);
		occasionIds.push( occasion.id );
		const item = await readyItem(
			occasionBase( occasion.id ),
			'Poster',
			'Words'
		);
		const ana = await createAssignee( 'Aino' );
		const open = await createTask( ana.memberId, {
			deliverable_id: item.id,
		} );
		const done = await createTask( ana.memberId, {
			deliverable_id: item.id,
		} );
		await json( await publishTask( ana, done ), 201 );

		await setBundles( { ...ON, 'marketing-assets': false } );
		expect(
			( await api.get( HISTORY, { headers: adminHeaders } ) ).status()
		).toBe( 404 );
		let view = await get( `${ MINE }/${ open.id }`, ana.headers );
		expect( view.item ).toEqual( {
			label: 'Poster',
			status: 'feature_off',
			outdated: false,
			approval_id: item.publication.id,
		} );
		expect( ( await get( `${ TASKS }/${ done.id }` ) ).completed ).toBe(
			true
		);
		expect( await errorCode( await publishTask( ana, open ), 409 ) ).toBe(
			'rest_marketing_task_item_unavailable'
		);
		expect( ( await get( `${ TASKS }/items` ) ).available ).toBe( false );
		// Unrelated edits still save.
		await json(
			await send( 'PUT', `${ TASKS }/${ open.id }`, { title: 'Later' } )
		);

		await setBundles( ON );
		view = await get( `${ MINE }/${ open.id }`, ana.headers );
		expect( view.item ).toMatchObject( {
			status: 'available',
			text: 'Words',
		} );

		await json( await send( 'DELETE', `${ OCCASIONS }/${ occasion.id }` ) );
		view = await get( `${ MINE }/${ open.id }`, ana.headers );
		expect( view.item ).toMatchObject( {
			label: 'Poster',
			status: 'removed',
		} );
		expect( await errorCode( await publishTask( ana, open ), 409 ) ).toBe(
			'rest_marketing_task_item_unavailable'
		);
		expect( ( await get( `${ TASKS }/${ done.id }` ) ).completed ).toBe(
			true
		);
		// Detached, it is an ordinary task again.
		const detached = await json(
			await send( 'PUT', `${ TASKS }/${ open.id }`, {
				deliverable_id: null,
			} )
		);
		expect( detached.item ).toBeNull();
	} );

	test( 'instruction-only tasks are completed by hand, by the assignee or an organizer', async () => {
		const ana = await createAssignee( 'Asta' );
		const task = await createTask( ana.memberId );
		expect( task ).toMatchObject( { completed: false, item: null } );

		const mine = `${ MINE }/${ task.id }`;
		await json(
			await send(
				'PUT',
				`${ mine }/completion`,
				{ completed: true },
				ana.headers
			)
		);
		expect( ( await get( mine, ana.headers ) ).completed ).toBe( true );
		expect( ( await get( MINE, ana.headers ) ).tasks ).toEqual( [
			expect.objectContaining( { id: task.id, completed: true } ),
		] );

		const completion = `${ TASKS }/${ task.id }/completion`;
		await json( await send( 'PUT', completion, { completed: false } ) );
		expect( ( await get( mine, ana.headers ) ).completed ).toBe( false );
		await json( await send( 'PUT', completion, { completed: true } ) );
		expect( ( await get( `${ TASKS }/${ task.id }` ) ).completed ).toBe(
			true
		);

		const { id } = await createEventDate( api, eventDateIds );
		const item = await readyItem( eventBase( id ), 'Story', 'Words' );
		const attached = await createTask( ana.memberId, {
			deliverable_id: item.id,
		} );
		expect(
			await errorCode(
				await send( 'PUT', `${ TASKS }/${ attached.id }/completion`, {
					completed: true,
				} ),
				409
			)
		).toBe( 'rest_marketing_task_needs_publication' );
	} );
} );
