/**
 * API tests for marketing tasks (#2605): the default-off bundle and its
 * Team Members dependency, organizer create/read/update with validation,
 * assignee list and detail access, reassignment, account unlinking and
 * relinking, deleted profiles, the site's "today", and the absence of
 * messaging or publishing side effects.
 */
import { test, expect, request } from '@playwright/test';
import {
	BASE_URL,
	CLEANUP_HOOK_TIMEOUT_MS,
	adminHeaders,
	cleanupMarketingFixtures,
	evalJson,
	setBundles,
	wp,
} from './helpers/marketing-fixtures.js';
import {
	createLinkedMember,
	createSubscriber,
} from './helpers/team-event-fixtures.js';

const USER_PASSWORD = 'Test-password-2605!';
const TASKS = '/wp-json/fair-events/v1/marketing-tasks';
const MINE = '/wp-json/fair-events/v1/my-marketing-tasks';
const MEMBERS = '/wp-json/fair-events/v1/team-members';
const SUMMARY_URL =
	'https://lamutable.es/fair-events-weekly-summary/la-mutable/';

/** Site-local date some days from the site's today, via WP-CLI. */
const siteDate = ( days ) =>
	evalJson( `
		echo 'JSON:' . wp_json_encode( wp_date( 'Y-m-d', time() + ${ Number(
			days
		) } * DAY_IN_SECONDS ) );
	` );

/** Counts that a message or a publication would change. */
const sideEffects = () =>
	evalJson( `
		global $wpdb;
		$cron = 0;
		foreach ( (array) _get_cron_array() as $hooks ) {
			$cron += is_array( $hooks ) ? count( $hooks ) : 0;
		}
		echo 'JSON:' . wp_json_encode( array(
			'posts' => (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$wpdb->posts}" ),
			'cron'  => $cron,
		) );
	` );

test.describe( 'MarketingTasksController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	let originalTimezone;
	const taskIds = [];
	const memberIds = [];
	const userIds = [];

	/** A signed-in user with a profile linked to their account. */
	const createAssignee = async ( name ) => {
		const user = await createSubscriber(
			'marketing-task',
			USER_PASSWORD,
			userIds
		);
		const memberId = await createLinkedMember(
			api,
			name,
			user.id,
			memberIds
		);
		return { ...user, memberId };
	};

	const createTask = async ( data ) => {
		const res = await api.post( TASKS, { headers: adminHeaders, data } );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		taskIds.push( body.id );
		return body;
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		anon = await request.newContext( { baseURL: BASE_URL } );
		originalTimezone = (
			await wp( 'option', 'get', 'timezone_string' )
		).trim();
	} );

	test.afterAll( async () => {
		test.setTimeout( CLEANUP_HOOK_TIMEOUT_MS );
		await wp( 'option', 'update', 'timezone_string', originalTimezone );
		const ids = taskIds.map( Number ).filter( Boolean ).join( ',' );
		if ( ids ) {
			await evalJson( `
				global $wpdb;
				$table = \\FairEventsExperimental\\Models\\MarketingTaskRepository::tasks_table();
				$wpdb->query( "DELETE FROM {$table} WHERE id IN (${ ids })" );
				echo 'JSON:' . wp_json_encode( true );
			` );
		}
		await setBundles( { 'marketing-tasks': false, 'team-members': true } );
		await cleanupMarketingFixtures( {
			memberIds,
			userIds,
			contexts: [ api, anon ],
		} );
	} );

	test( 'the bundle is off by default and needs Team members', async () => {
		await setBundles( { 'marketing-tasks': false, 'team-members': true } );
		const features = await evalJson( `
			echo 'JSON:' . wp_json_encode( \\FairEventsExperimental\\Core\\Features::registry()['marketing-tasks']['default'] );
		` );
		expect( features ).toBe( false );

		for ( const path of [ TASKS, `${ TASKS }/1`, MINE, `${ MINE }/1` ] ) {
			const res = await api.get( path, { headers: adminHeaders } );
			expect( res.status(), path ).toBe( 404 );
			expect( ( await res.json() ).code ).toBe( 'rest_no_route' );
		}
		const page = await anon.get( '/?fair_marketing_tasks=mine', {
			maxRedirects: 0,
		} );
		expect( page.status() ).toBe( 404 );

		await setBundles( { 'marketing-tasks': true, 'team-members': false } );
		const withoutTeam = await api.get( TASKS, { headers: adminHeaders } );
		expect( withoutTeam.status() ).toBe( 404 );
	} );

	test( 'organizers save WhatsApp group, Status and Instagram tasks with validation', async () => {
		await setBundles( { 'marketing-tasks': true, 'team-members': true } );
		const ana = await createAssignee( 'Ana' );
		const unlinked = await api.post( MEMBERS, {
			headers: adminHeaders,
			data: { name: 'Unlinked', surname: 'Task' },
		} );
		const unlinkedId = ( await unlinked.json() ).id;
		memberIds.push( unlinkedId );

		const assignees = await (
			await api.get( `${ TASKS }/assignees`, { headers: adminHeaders } )
		).json();
		expect( assignees.find( ( m ) => m.id === ana.memberId ) ).toEqual( {
			id: ana.memberId,
			name: 'Ana',
			surname: 'Production',
			assignable: true,
		} );
		expect(
			assignees.find( ( m ) => m.id === unlinkedId ).assignable
		).toBe( false );

		const due = await siteDate( 5 );
		const before = await sideEffects();
		const whatsapp = await createTask( {
			title: 'Share the weekly summary in WhatsApp groups',
			instructions: `Open ${ SUMMARY_URL }\nCopy the prepared message and share it with the relevant groups.`,
			due_date: due,
			member_id: ana.memberId,
		} );
		const status = await createTask( {
			title: 'Post a WhatsApp Status',
			instructions: 'Post the poster of Friday’s jam as a Status.',
			due_date: await siteDate( 1 ),
			member_id: ana.memberId,
		} );
		const instagram = await createTask( {
			title: 'Post on Instagram',
			instructions: 'Post the carousel with 100% of the photos.',
			due_date: await siteDate( 2 ),
			member_id: ana.memberId,
		} );
		expect( await sideEffects() ).toEqual( before );

		const reloaded = await (
			await api.get( `${ TASKS }/${ whatsapp.id }`, {
				headers: adminHeaders,
			} )
		).json();
		expect( reloaded ).toMatchObject( {
			id: whatsapp.id,
			title: 'Share the weekly summary in WhatsApp groups',
			due_date: due,
			member_id: ana.memberId,
			assignee: { id: ana.memberId, name: 'Ana', surname: 'Production' },
			needs_reassignment: false,
		} );
		expect( reloaded.instructions ).toContain( SUMMARY_URL );

		const list = await (
			await api.get( TASKS, { headers: adminHeaders } )
		).json();
		const mine = list.filter( ( t ) =>
			[ whatsapp.id, status.id, instagram.id ].includes( t.id )
		);
		expect( mine.map( ( t ) => t.id ) ).toEqual( [
			status.id,
			instagram.id,
			whatsapp.id,
		] );
		expect( mine[ 0 ] ).not.toHaveProperty( 'instructions' );
		expect( mine[ 1 ].instructions ).toBeUndefined();

		const invalid = await api.post( TASKS, {
			headers: adminHeaders,
			data: {
				title: '  ',
				instructions: '',
				due_date: '2026-02-30',
				member_id: unlinkedId,
			},
		} );
		expect( invalid.status() ).toBe( 400 );
		expect(
			Object.keys( ( await invalid.json() ).data.params ).sort()
		).toEqual( [ 'due_date', 'instructions', 'member_id', 'title' ] );

		const missingMember = await api.put( `${ TASKS }/${ status.id }`, {
			headers: adminHeaders,
			data: { member_id: 999999999 },
		} );
		expect( missingMember.status() ).toBe( 400 );
		expect( ( await missingMember.json() ).data.params ).toHaveProperty(
			'member_id'
		);

		const notFound = await api.get( `${ TASKS }/999999999`, {
			headers: adminHeaders,
		} );
		expect( notFound.status() ).toBe( 404 );
	} );

	test( 'only organizers manage tasks; logged-out visitors get 401', async () => {
		const subscriber = await createSubscriber(
			'marketing-task-other',
			USER_PASSWORD,
			userIds
		);
		for ( const [ method, path ] of [
			[ 'get', TASKS ],
			[ 'post', TASKS ],
			[ 'get', `${ TASKS }/assignees` ],
			[ 'put', `${ TASKS }/${ taskIds[ 0 ] }` ],
		] ) {
			const asSubscriber = await api[ method ]( path, {
				headers: subscriber.headers,
				data: { title: 'x' },
			} );
			expect( asSubscriber.status(), `${ method } ${ path }` ).toBe(
				403
			);
			const asAnon = await anon[ method ]( path, {
				data: { title: 'x' },
			} );
			expect( asAnon.status(), `${ method } ${ path }` ).toBe( 401 );
		}
		expect( ( await anon.get( MINE ) ).status() ).toBe( 401 );
		expect(
			( await anon.get( `${ MINE }/${ taskIds[ 0 ] }` ) ).status()
		).toBe( 401 );
		const page = await anon.get(
			`/?fair_marketing_tasks=${ taskIds[ 0 ] }`,
			{ maxRedirects: 0 }
		);
		expect( page.status() ).toBe( 302 );
		expect( page.headers().location ).toContain( 'wp-login.php' );
		expect( decodeURIComponent( page.headers().location ) ).toContain(
			`fair_marketing_tasks=${ taskIds[ 0 ] }`
		);
	} );

	test( 'reassigning moves list and direct access in one write', async () => {
		const a = await createAssignee( 'Alba' );
		const b = await createAssignee( 'Bruno' );
		const task = await createTask( {
			title: 'Reassigned task',
			instructions: `Share ${ SUMMARY_URL }`,
			due_date: await siteDate( 0 ),
			member_id: a.memberId,
		} );

		const aList = await (
			await api.get( MINE, { headers: a.headers } )
		).json();
		expect( aList.linked ).toBe( true );
		expect( aList.tasks ).toEqual( [
			{
				id: task.id,
				title: 'Reassigned task',
				due_date: task.due_date,
				completed: false,
			},
		] );
		const aDetail = await api.get( `${ MINE }/${ task.id }`, {
			headers: a.headers,
		} );
		expect( aDetail.status() ).toBe( 200 );
		expect( ( await aDetail.json() ).instructions ).toBe(
			`Share ${ SUMMARY_URL }`
		);

		expect(
			( await ( await api.get( MINE, { headers: b.headers } ) ).json() )
				.tasks
		).toEqual( [] );
		const bDenied = await api.get( `${ MINE }/${ task.id }`, {
			headers: b.headers,
		} );
		expect( bDenied.status() ).toBe( 404 );
		expect( ( await bDenied.json() ).code ).toBe(
			'rest_marketing_task_not_found'
		);
		const bPage = await api.get( `/?fair_marketing_tasks=${ task.id }`, {
			headers: b.headers,
			maxRedirects: 0,
		} );
		expect( bPage.status() ).toBe( 404 );

		const before = await sideEffects();
		const moved = await api.put( `${ TASKS }/${ task.id }`, {
			headers: adminHeaders,
			data: { member_id: b.memberId },
		} );
		expect( moved.status() ).toBe( 200 );
		expect( ( await moved.json() ).assignee.name ).toBe( 'Bruno' );
		expect( await sideEffects() ).toEqual( before );

		const organizerList = await (
			await api.get( TASKS, { headers: adminHeaders } )
		).json();
		expect(
			organizerList.find( ( t ) => t.id === task.id ).assignee.name
		).toBe( 'Bruno' );

		expect(
			(
				await api.get( `${ MINE }/${ task.id }`, {
					headers: a.headers,
				} )
			).status()
		).toBe( 404 );
		expect(
			( await ( await api.get( MINE, { headers: a.headers } ) ).json() )
				.tasks
		).toEqual( [] );
		const aPage = await api.get( `/?fair_marketing_tasks=${ task.id }`, {
			headers: a.headers,
			maxRedirects: 0,
		} );
		expect( aPage.status() ).toBe( 404 );

		expect(
			(
				await api.get( `${ MINE }/${ task.id }`, {
					headers: b.headers,
				} )
			).status()
		).toBe( 200 );
		const bPageNow = await api.get( `/?fair_marketing_tasks=${ task.id }`, {
			headers: b.headers,
			maxRedirects: 0,
		} );
		expect( bPageNow.status() ).toBe( 200 );
		expect( bPageNow.headers()[ 'cache-control' ] ).toContain( 'no-store' );
		expect( await bPageNow.text() ).toContain( 'data-task-id="' );
	} );

	test( 'unlinking, relinking and deleting a profile; flag off keeps tasks', async () => {
		const c = await createAssignee( 'Carla' );
		const other = await createSubscriber(
			'marketing-task-relink',
			USER_PASSWORD,
			userIds
		);
		const task = await createTask( {
			title: 'Relinked task',
			instructions: 'Do it',
			due_date: await siteDate( 9 ),
			member_id: c.memberId,
		} );

		await api.put( `${ MEMBERS }/${ c.memberId }`, {
			headers: adminHeaders,
			data: { user_id: null },
		} );
		const unlinkedList = await (
			await api.get( MINE, { headers: c.headers } )
		).json();
		expect( unlinkedList ).toMatchObject( { linked: false, tasks: [] } );
		expect(
			(
				await api.get( `${ MINE }/${ task.id }`, {
					headers: c.headers,
				} )
			).status()
		).toBe( 404 );
		const needs = await (
			await api.get( `${ TASKS }/${ task.id }`, {
				headers: adminHeaders,
			} )
		).json();
		expect( needs.needs_reassignment ).toBe( true );
		expect( needs.assignee.name ).toBe( 'Carla' );
		const keepUnlinked = await api.put( `${ TASKS }/${ task.id }`, {
			headers: adminHeaders,
			data: { title: 'Renamed' },
		} );
		expect( keepUnlinked.status() ).toBe( 400 );

		await api.put( `${ MEMBERS }/${ c.memberId }`, {
			headers: adminHeaders,
			data: { user_id: other.id },
		} );
		expect(
			(
				await api.get( `${ MINE }/${ task.id }`, {
					headers: other.headers,
				} )
			).status()
		).toBe( 200 );
		expect(
			(
				await api.get( `${ MINE }/${ task.id }`, {
					headers: c.headers,
				} )
			).status()
		).toBe( 404 );

		await setBundles( { 'marketing-tasks': false } );
		expect(
			(
				await api.get( `${ MINE }/${ task.id }`, {
					headers: other.headers,
				} )
			).status()
		).toBe( 404 );
		expect(
			(
				await api.get( `/?fair_marketing_tasks=${ task.id }`, {
					headers: other.headers,
					maxRedirects: 0,
				} )
			).status()
		).toBe( 404 );
		await setBundles( { 'marketing-tasks': true } );
		expect(
			(
				await api.get( `${ MINE }/${ task.id }`, {
					headers: other.headers,
				} )
			).status()
		).toBe( 200 );

		const deleted = await api.delete( `${ MEMBERS }/${ c.memberId }`, {
			headers: adminHeaders,
		} );
		expect( deleted.status() ).toBe( 200 );
		const orphan = await (
			await api.get( `${ TASKS }/${ task.id }`, {
				headers: adminHeaders,
			} )
		).json();
		expect( orphan ).toMatchObject( {
			id: task.id,
			title: 'Relinked task',
			assignee: null,
			needs_reassignment: true,
		} );
		expect(
			(
				await api.get( `${ MINE }/${ task.id }`, {
					headers: other.headers,
				} )
			).status()
		).toBe( 404 );
	} );

	test( "the assignee list uses the site's today, ahead of UTC", async () => {
		await wp( 'option', 'update', 'timezone_string', 'Pacific/Kiritimati' );
		const d = await createAssignee( 'Dario' );
		const offsets = [ -1, 0, 1, 7, 8, 400 ];
		for ( const days of offsets ) {
			await createTask( {
				title: `Due in ${ days }`,
				instructions: 'Check the groups',
				due_date: await siteDate( days ),
				member_id: d.memberId,
			} );
		}
		const body = await (
			await api.get( MINE, { headers: d.headers } )
		).json();
		expect( body.today ).toBe( await siteDate( 0 ) );
		expect( body.today ).toBe(
			await evalJson(
				`echo 'JSON:' . wp_json_encode( ( new DateTime( 'now', new DateTimeZone( 'Pacific/Kiritimati' ) ) )->format( 'Y-m-d' ) );`
			)
		);
		expect( body.tasks.map( ( t ) => t.title ) ).toEqual(
			offsets.map( ( days ) => `Due in ${ days }` )
		);
	} );
} );
