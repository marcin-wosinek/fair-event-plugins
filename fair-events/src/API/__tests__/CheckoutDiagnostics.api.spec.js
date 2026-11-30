/**
 * Playwright API tests for the blocked checkout diagnostics (#2583).
 *
 * Covers what gets recorded (WordPress's cookie/nonce rejection of a
 * checkout before its handler runs, in both REST URL styles; the spam trap;
 * the per-IP and per-email rate limits apart) and what does not (ordinary
 * validation, successful purchases, idempotent retries, other routes);
 * the administrator-only read endpoint with its filters, counts and
 * pagination; the stored fields, retention and the storage cap; and that
 * checkout answers as before when a record can't be written.
 *
 * Rows are inspected and driven through checkout-diagnostics.php; rate
 * limit counters through the test-only fair-e2e/v1 rate-limit routes.
 */

import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test, expect, request } from '@playwright/test';
import {
	BASE_URL,
	adminHeaders,
	basic,
} from './helpers/event-message-requests.js';

const GET_TICKETS = '/wp-json/fair-events/v1/get-tickets';
const DIAGNOSTICS = '/wp-json/fair-events/v1/checkout-diagnostics';
const RATE_LIMITED_MESSAGE = 'Too many requests. Please try again later.';

const uniqueEmail = ( label ) =>
	`diagnostics-${ label }-${ Date.now() }-${ Math.random()
		.toString( 36 )
		.slice( 2 ) }@example.test`;

// Fixtures run without blocking the event loop, so idle keep-alive
// connections aren't closed unnoticed between requests.
async function diagnostics( action, data = {} ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[
			'wp-env',
			'run',
			'tests-cli',
			'wp',
			'eval-file',
			'wp-content/mu-plugins/scripts/checkout-diagnostics.php',
			action,
			JSON.stringify( data ),
		],
		{
			cwd: new URL( '../../../../', import.meta.url ),
			encoding: 'utf8',
			maxBuffer: 16 * 1024 * 1024,
		}
	);
	const match = stdout.match( /E2E_CHECKOUT_DIAGNOSTICS:(\{.*\})/ );
	if ( ! match ) {
		throw new Error(
			`Expected E2E_CHECKOUT_DIAGNOSTICS output, got:\n${ stdout }`
		);
	}
	return JSON.parse( match[ 1 ] );
}

test.describe.serial( 'Checkout diagnostics', () => {
	test.describe.configure( { timeout: 240 * 1000 } );

	let api;
	let event;
	const postIds = [];
	const eventDateIds = [];
	const userIds = [];
	const contexts = [];

	async function newContext() {
		const context = await request.newContext( { baseURL: BASE_URL } );
		contexts.push( context );
		return context;
	}

	async function createUser( role ) {
		const login = `diagnostics-${ role }-${ Date.now() }`;
		const password = `Test-password-${ randomUUID() }`;
		const res = await api.post( '/wp-json/wp/v2/users', {
			headers: adminHeaders,
			data: {
				username: login,
				email: `${ login }@example.com`,
				password,
				roles: [ role ],
			},
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		userIds.push( ( await res.json() ).id );
		return { login, password };
	}

	/**
	 * A browser signed in with a WordPress account: requests carry its
	 * login cookie, so the REST API checks their nonce.
	 *
	 * @param {Object} user Login and password.
	 * @return {Promise<Object>} Request context.
	 */
	async function signedInBrowser( user ) {
		const browser = await newContext();
		await browser.get( '/wp-login.php' );
		const res = await browser.post( '/wp-login.php', {
			form: {
				log: user.login,
				pwd: user.password,
				'wp-submit': 'Log In',
				redirect_to: `${ BASE_URL }/wp-admin/`,
				testcookie: '1',
			},
			maxRedirects: 0,
		} );
		expect( res.status() ).toBe( 302 );
		const cookies = ( await browser.storageState() ).cookies.map(
			( cookie ) => cookie.name
		);
		expect(
			cookies.some( ( name ) =>
				name.startsWith( 'wordpress_logged_in_' )
			)
		).toBe( true );
		return browser;
	}

	async function createEvent( { series = false } = {} ) {
		const title = `Diagnostics ${ Date.now() } ${ Math.random() }`;
		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title, status: 'publish' },
		} );
		expect( postRes.ok() ).toBeTruthy();
		const postId = ( await postRes.json() ).id;
		postIds.push( postId );

		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title,
				link_type: 'post',
				start_date: '2035-11-01',
				start_time: '10:00:00',
				end_date: '2035-11-01',
				end_time: '12:00:00',
				...( series ? { rrule: 'FREQ=WEEKLY;COUNT=3' } : {} ),
			},
		} );
		const edBody = await edRes.json();
		expect( edRes.ok(), JSON.stringify( edBody ) ).toBeTruthy();
		const occurrenceIds = ( edBody.generated_occurrences || [] ).map(
			( o ) => o.id
		);
		eventDateIds.push( edBody.id, ...occurrenceIds );

		const linkRes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ edBody.id }`,
			{ headers: adminHeaders, data: { event_id: postId } }
		);
		expect( linkRes.ok() ).toBeTruthy();

		const ticketsRes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ edBody.id }/tickets`,
			{
				headers: adminHeaders,
				data: {
					capacity: null,
					ticket_types: [
						{
							name: 'Entry',
							capacity: null,
							minimum_activities: 0,
							disable_at: null,
							recurrence_scope: 'single_instance',
							minimum_instances: 1,
							group_ids: [],
						},
					],
					sale_periods: [
						{
							name: 'Always on',
							sale_start: '2020-01-01 00:00:00',
							sale_end: '2099-01-01 00:00:00',
						},
					],
					prices: [
						{
							ticket_type_index: 0,
							sale_period_index: 0,
							price: 0,
						},
					],
					options: [],
					settings: {},
				},
			}
		);
		const ticketsBody = await ticketsRes.json();
		expect( ticketsRes.ok(), JSON.stringify( ticketsBody ) ).toBeTruthy();

		return {
			id: edBody.id,
			title,
			occurrenceIds,
			typeId: ticketsBody.ticket_types[ 0 ].id,
		};
	}

	async function buy( data, visitor ) {
		const context = visitor || ( await newContext() );
		const res = await context.post( GET_TICKETS, {
			data: {
				name: 'Diagnostics Buyer',
				_honeypot: '',
				quantity: 1,
				...data,
			},
		} );
		return { status: res.status(), body: await res.json() };
	}

	async function list( params = {}, headers = adminHeaders ) {
		const res = await api.get( DIAGNOSTICS, {
			headers,
			params: { period: '24h', ...params },
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return body;
	}

	async function rateLimit( data, method = 'put' ) {
		const res = await api[ method ]( '/wp-json/fair-e2e/v1/rate-limit', {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		event = await createEvent();
	} );

	test.beforeEach( async () => {
		await diagnostics( 'reset' );
		await rateLimit( {}, 'delete' );
	} );

	test.afterAll( async () => {
		await rateLimit( {}, 'delete' );
		await diagnostics( 'restore-table' );
		await diagnostics( 'reset' );
		for ( const id of eventDateIds ) {
			const res = await api.get( GET_TICKETS, {
				headers: adminHeaders,
				params: { event_date: id },
			} );
			for ( const signup of res.ok() ? await res.json() : [] ) {
				await api.delete( `${ GET_TICKETS }/${ signup.id }`, {
					headers: adminHeaders,
				} );
			}
		}
		for ( const id of postIds ) {
			await api.delete( `/wp-json/wp/v2/fair_event/${ id }?force=true`, {
				headers: adminHeaders,
			} );
		}
		for ( const id of userIds ) {
			await api.delete( `/wp-json/wp/v2/users/${ id }`, {
				headers: adminHeaders,
				params: { force: true, reassign: 1 },
			} );
		}
		for ( const context of contexts ) {
			await context.dispose();
		}
		await api.dispose();
	} );

	test( 'only administrators can read diagnostics', async () => {
		const anonymous = await api.get( DIAGNOSTICS );
		expect( anonymous.status() ).toBe( 401 );

		for ( const role of [ 'subscriber', 'editor' ] ) {
			const user = await createUser( role );
			const res = await api.get( DIAGNOSTICS, {
				headers: basic( user.login, user.password ),
			} );
			expect( res.status(), role ).toBe( 403 );
		}

		const body = await list();
		expect( body ).toEqual(
			expect.objectContaining( {
				items: [],
				total: 0,
				page: 1,
				per_page: 50,
				total_pages: 1,
				retention_days: 30,
				max_rows: 10000,
				counts: {
					invalid_nonce: 0,
					spam_trap: 0,
					rate_limit_ip: 0,
					rate_limit_email: 0,
				},
			} )
		);
	} );

	test( 'a checkout rejected by the cookie check is recorded before the handler, in both URL styles', async () => {
		const series = await createEvent( { series: true } );
		const occurrenceId = series.occurrenceIds[ 1 ];
		const browser = await signedInBrowser(
			await createUser( 'subscriber' )
		);
		const headers = { 'X-WP-Nonce': 'stale-nonce' };

		// Pretty permalinks, JSON body naming an occurrence of a series.
		const pretty = await browser.post( GET_TICKETS, {
			headers,
			data: {
				event_date_id: occurrenceId,
				name: 'Cookie Buyer',
				email: uniqueEmail( 'cookie' ),
				_honeypot: '',
			},
		} );
		expect( pretty.status() ).toBe( 403 );
		expect( await pretty.json() ).toEqual(
			expect.objectContaining( {
				code: 'rest_cookie_invalid_nonce',
				message: 'Cookie check failed',
			} )
		);

		// Plain permalinks, an empty body: rejected before field validation.
		const plain = await browser.post(
			'/?rest_route=/fair-events/v1/get-tickets',
			{ headers, data: {} }
		);
		expect( plain.status() ).toBe( 403 );
		expect( ( await plain.json() ).code ).toBe(
			'rest_cookie_invalid_nonce'
		);

		// The same rejection on other routes is not a checkout.
		const otherRoute = await browser.post( '/wp-json/wp/v2/posts', {
			headers,
			data: { title: 'x' },
		} );
		expect( otherRoute.status() ).toBe( 403 );
		const viewer = await browser.get(
			`${ GET_TICKETS }/viewer-context?event_date_id=${ event.id }`,
			{ headers }
		);
		expect( viewer.status() ).toBe( 403 );

		const body = await list();
		expect( body.total ).toBe( 2 );
		expect( body.counts.invalid_nonce ).toBe( 2 );
		const [ newest, oldest ] = body.items;
		expect( newest ).toEqual(
			expect.objectContaining( {
				stage: 'authentication',
				reason: 'invalid_nonce',
				event_date_id: null,
				occurrence_id: null,
				event: null,
			} )
		);
		expect( oldest ).toEqual(
			expect.objectContaining( {
				stage: 'authentication',
				reason: 'invalid_nonce',
				event_date_id: series.id,
				occurrence_id: occurrenceId,
			} )
		);
		expect( oldest.event.title ).toBe( series.title );
		expect( oldest.occurrence.id ).toBe( occurrenceId );
		expect( oldest.created_at ).toMatch(
			/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
		);
		expect( body.events ).toEqual( [
			expect.objectContaining( { id: series.id, count: 1 } ),
		] );
	} );

	test( 'a request naming an unknown or malformed event is recorded without one', async () => {
		const browser = await signedInBrowser(
			await createUser( 'subscriber' )
		);
		for ( const eventDateId of [ 999999999, 'abc', -4 ] ) {
			const res = await browser.post( GET_TICKETS, {
				headers: { 'X-WP-Nonce': 'stale-nonce' },
				data: { event_date_id: eventDateId },
			} );
			expect( res.status() ).toBe( 403 );
		}
		// Form-encoded, as a page without JavaScript would send it.
		const form = await browser.post( GET_TICKETS, {
			headers: { 'X-WP-Nonce': 'stale-nonce' },
			form: { event_date_id: String( event.id ) },
		} );
		expect( form.status() ).toBe( 403 );

		const body = await list();
		expect( body.total ).toBe( 4 );
		expect( body.items[ 0 ].event_date_id ).toBe( event.id );
		expect(
			body.items.slice( 1 ).map( ( item ) => item.event_date_id )
		).toEqual( [ null, null, null ] );
	} );

	test( 'the spam trap is recorded and still answers as before', async () => {
		const email = uniqueEmail( 'trap' );
		const res = await buy( {
			event_date_id: event.id,
			email,
			_honeypot: 'filled by a bot',
		} );
		expect( res.status ).toBe( 200 );
		expect( res.body ).toEqual( {
			status: 'confirmed',
			message: 'Thank you!',
		} );

		const body = await list();
		expect( body.items ).toEqual( [
			expect.objectContaining( {
				stage: 'checkout',
				reason: 'spam_trap',
				event_date_id: event.id,
				occurrence_id: event.id,
			} ),
		] );

		// Nothing was saved for the buyer.
		const signups = await api.get( GET_TICKETS, {
			headers: adminHeaders,
			params: { event_date: event.id },
		} );
		expect(
			( await signups.json() ).filter( ( s ) => s.email === email )
		).toHaveLength( 0 );
	} );

	test( 'the per-IP and per-email limits are recorded apart, with the same answer', async () => {
		const ipEmail = uniqueEmail( 'ip' );
		await rateLimit( { enforce_ip: true, ip_count: 20 } );
		const byIp = await buy( {
			event_date_id: event.id,
			email: ipEmail,
			idempotency_key: randomUUID(),
		} );
		expect( byIp.status ).toBe( 429 );
		expect( byIp.body.code ).toBe( 'rate_limited' );
		expect( byIp.body.message ).toBe( RATE_LIMITED_MESSAGE );

		// Both reached: the IP's limit is named, as it is checked first.
		const bothEmail = uniqueEmail( 'both' );
		await rateLimit( {
			enforce_ip: true,
			ip_count: 20,
			email: bothEmail,
			email_count: 10,
		} );
		const both = await buy( {
			event_date_id: event.id,
			email: bothEmail,
		} );
		expect( both.status ).toBe( 429 );

		await rateLimit( {}, 'delete' );
		const emailOnly = uniqueEmail( 'email' );
		await rateLimit( { email: emailOnly, email_count: 10 } );
		const byEmail = await buy( {
			event_date_id: event.id,
			email: emailOnly,
		} );
		expect( byEmail.status ).toBe( 429 );
		expect( byEmail.body ).toEqual( byIp.body );
		await rateLimit( { email: emailOnly }, 'delete' );

		const body = await list();
		expect( body.items.map( ( item ) => item.reason ) ).toEqual( [
			'rate_limit_email',
			'rate_limit_ip',
			'rate_limit_ip',
		] );
		expect( body.counts ).toEqual( {
			invalid_nonce: 0,
			spam_trap: 0,
			rate_limit_ip: 2,
			rate_limit_email: 1,
		} );
		for ( const item of body.items ) {
			expect( item.stage ).toBe( 'checkout' );
			expect( item.event_date_id ).toBe( event.id );
		}
	} );

	test( 'validation failures, purchases and idempotent retries are not recorded', async () => {
		const key = randomUUID();
		const visitor = await newContext();
		const purchase = {
			event_date_id: event.id,
			email: uniqueEmail( 'ok' ),
			ticket_type_id: event.typeId,
			idempotency_key: key,
		};
		const first = await buy( purchase, visitor );
		expect( first.status, JSON.stringify( first.body ) ).toBe( 200 );
		const replay = await buy( purchase, visitor );
		expect( replay.status ).toBe( 200 );

		const missingEmail = await buy( { event_date_id: event.id } );
		expect( missingEmail.status ).toBe( 400 );
		const unknownEvent = await buy( {
			event_date_id: 999999999,
			email: uniqueEmail( 'unknown' ),
		} );
		expect( unknownEvent.status ).toBe( 404 );
		const badType = await buy( {
			event_date_id: event.id,
			email: uniqueEmail( 'type' ),
			ticket_type_id: 999999999,
		} );
		expect( badType.status ).toBe( 400 );

		expect( ( await list() ).total ).toBe( 0 );
		expect( ( await diagnostics( 'count' ) ).count ).toBe( 0 );
	} );

	test( 'stored rows hold only the approved fields', async () => {
		await buy( {
			event_date_id: event.id,
			email: uniqueEmail( 'fields' ),
			_honeypot: 'bot',
		} );

		const { columns } = await diagnostics( 'columns' );
		expect( columns ).toEqual( [
			'id',
			'created_at',
			'stage',
			'reason',
			'event_date_id',
			'occurrence_id',
		] );
		const { rows } = await diagnostics( 'rows' );
		expect( rows ).toHaveLength( 1 );
		expect( Object.keys( rows[ 0 ] ).sort() ).toEqual(
			[ ...columns ].sort()
		);
		expect( JSON.stringify( rows ) ).not.toContain( '@example.test' );

		const [ item ] = ( await list() ).items;
		expect( Object.keys( item ).sort() ).toEqual(
			[
				'created_at',
				'event',
				'event_date_id',
				'id',
				'occurrence',
				'occurrence_id',
				'reason',
				'stage',
			].sort()
		);
	} );

	test( 'filters by time, event and reason, with counts and pages', async () => {
		const other = await createEvent();
		const hour = 3600;
		const day = 24 * hour;
		await diagnostics( 'seed', {
			rows: [
				{
					ageSeconds: 40 * day,
					stage: 'checkout',
					reason: 'spam_trap',
					eventDateId: event.id,
				},
				{
					ageSeconds: 10 * day,
					stage: 'checkout',
					reason: 'rate_limit_ip',
					eventDateId: event.id,
				},
				{
					ageSeconds: 2 * day,
					stage: 'authentication',
					reason: 'invalid_nonce',
					eventDateId: event.id,
				},
				{
					ageSeconds: 2 * day,
					stage: 'checkout',
					reason: 'rate_limit_email',
					eventDateId: other.id,
				},
				{
					ageSeconds: hour,
					stage: 'authentication',
					reason: 'invalid_nonce',
					eventDateId: event.id,
				},
				{
					ageSeconds: hour,
					stage: 'authentication',
					reason: 'invalid_nonce',
					eventDateId: 999999998,
				},
				{
					ageSeconds: 60,
					stage: 'authentication',
					reason: 'invalid_nonce',
				},
			],
		} );

		const lastDay = await list( { period: '24h' } );
		expect( lastDay.total ).toBe( 3 );
		const lastWeek = await list( { period: '7d' } );
		expect( lastWeek.total ).toBe( 5 );
		// Expired rows are left out even before the cleanup removes them.
		const lastMonth = await list( { period: '30d' } );
		expect( lastMonth.total ).toBe( 6 );
		expect( lastMonth.counts ).toEqual( {
			invalid_nonce: 4,
			spam_trap: 0,
			rate_limit_ip: 1,
			rate_limit_email: 1,
		} );
		expect( lastMonth.events ).toEqual( [
			expect.objectContaining( { id: event.id, count: 3 } ),
			expect.objectContaining( { id: 999999998, count: 1, event: null } ),
			expect.objectContaining( { id: other.id, count: 1 } ),
		] );

		// The event's own rows, and its counts whatever the reason filter.
		const forEvent = await list( {
			period: '30d',
			event_date_id: event.id,
			reason: 'invalid_nonce',
		} );
		expect( forEvent.total ).toBe( 2 );
		expect( forEvent.counts ).toEqual( {
			invalid_nonce: 2,
			spam_trap: 0,
			rate_limit_ip: 1,
			rate_limit_email: 0,
		} );

		// A deleted event keeps its ID.
		const deleted = await list( {
			period: '30d',
			event_date_id: 999999998,
		} );
		expect( deleted.items ).toEqual( [
			expect.objectContaining( {
				event_date_id: 999999998,
				event: null,
				occurrence: null,
			} ),
		] );

		// Newest first, paged.
		const page2 = await list( { period: '30d', per_page: 4, page: 2 } );
		expect( page2.total_pages ).toBe( 2 );
		expect( page2.items.map( ( item ) => item.reason ) ).toEqual( [
			'invalid_nonce',
			'rate_limit_ip',
		] );

		// Custom dates are whole days, the end day included.
		const today = new Date().toISOString().slice( 0, 10 );
		const fiveDaysAgo = new Date( Date.now() - 5 * day * 1000 )
			.toISOString()
			.slice( 0, 10 );
		const custom = await list( {
			period: 'custom',
			from: fiveDaysAgo,
			to: today,
		} );
		expect( custom.total ).toBe( 5 );

		const reversed = await api.get( DIAGNOSTICS, {
			headers: adminHeaders,
			params: { period: 'custom', from: today, to: fiveDaysAgo },
		} );
		expect( reversed.status() ).toBe( 400 );
		expect( ( await reversed.json() ).code ).toBe( 'invalid_date_range' );
		for ( const params of [
			{ period: 'custom', from: '2036-02-31' },
			{ period: 'year' },
			{ reason: 'other' },
			{ per_page: 101 },
		] ) {
			const res = await api.get( DIAGNOSTICS, {
				headers: adminHeaders,
				params,
			} );
			expect( res.status(), JSON.stringify( params ) ).toBe( 400 );
		}
	} );

	test( 'the daily cleanup removes expired rows and is scheduled', async () => {
		const day = 24 * 3600;
		await diagnostics( 'seed', {
			rows: [
				{
					ageSeconds: 31 * day,
					stage: 'checkout',
					reason: 'spam_trap',
				},
				{
					ageSeconds: 45 * day,
					stage: 'checkout',
					reason: 'spam_trap',
				},
				{
					ageSeconds: 29 * day,
					stage: 'checkout',
					reason: 'spam_trap',
				},
				{ ageSeconds: 60, stage: 'checkout', reason: 'spam_trap' },
			],
		} );
		const cleaned = await diagnostics( 'cleanup' );
		expect( cleaned.deleted ).toBe( 2 );
		expect( cleaned.count ).toBe( 2 );

		const schedule = await diagnostics( 'schedule' );
		expect( schedule.next ).toBeGreaterThan( 0 );
		expect( schedule.period ).toBe( 'daily' );
	} );

	test( 'a full log evicts its oldest rows and holds the cap under concurrent writes', async () => {
		const filled = await diagnostics( 'fill', {
			count: 10000,
			ageSeconds: 2 * 24 * 3600,
		} );
		expect( filled.count ).toBe( 10000 );

		const recorded = await diagnostics( 'record', {
			stage: 'checkout',
			reason: 'rate_limit_email',
			eventDateId: event.id,
		} );
		expect( recorded.recorded ).toBe( true );
		const afterOne = await diagnostics( 'count' );
		expect( afterOne.count ).toBe( 10000 );
		expect( afterOne.minId ).toBe( filled.minId + 1 );

		const parallel = await diagnostics( 'parallel', {
			runs: Array.from( { length: 6 }, () => ( {
				action: 'record',
				data: {
					stage: 'checkout',
					reason: 'rate_limit_ip',
					eventDateId: event.id,
				},
			} ) ),
		} );
		expect( parallel.count ).toBe( 10000 );
		expect(
			parallel.results.filter( ( result ) => result.recorded )
		).toHaveLength( 6 );

		const body = await list( { period: '24h', per_page: 10 } );
		expect( body.items.slice( 0, 7 ).map( ( i ) => i.reason ) ).toEqual( [
			...Array( 6 ).fill( 'rate_limit_ip' ),
			'rate_limit_email',
		] );
	} );

	test( 'a write that cannot get the lock is skipped', async () => {
		const result = await diagnostics( 'hold-lock-and-record' );
		expect( result.held ).toBe( true );
		expect( result.recorded ).toBe( false );
		expect( result.added ).toBe( 0 );
		expect( result.seconds ).toBeLessThan( 5 );
	} );

	test( 'checkout answers as before when the record cannot be written', async () => {
		await diagnostics( 'drop-table' );
		try {
			const trap = await buy( {
				event_date_id: event.id,
				email: uniqueEmail( 'broken-trap' ),
				_honeypot: 'bot',
			} );
			expect( trap.status ).toBe( 200 );
			expect( trap.body ).toEqual( {
				status: 'confirmed',
				message: 'Thank you!',
			} );

			const limited = uniqueEmail( 'broken-limit' );
			await rateLimit( { email: limited, email_count: 10 } );
			const byEmail = await buy( {
				event_date_id: event.id,
				email: limited,
			} );
			expect( byEmail.status ).toBe( 429 );
			expect( byEmail.body.code ).toBe( 'rate_limited' );
			expect( byEmail.body.message ).toBe( RATE_LIMITED_MESSAGE );
			await rateLimit( { email: limited }, 'delete' );

			const browser = await signedInBrowser(
				await createUser( 'subscriber' )
			);
			const nonce = await browser.post( GET_TICKETS, {
				headers: { 'X-WP-Nonce': 'stale-nonce' },
				data: { event_date_id: event.id },
			} );
			expect( nonce.status() ).toBe( 403 );
			expect( await nonce.json() ).toEqual(
				expect.objectContaining( {
					code: 'rest_cookie_invalid_nonce',
					message: 'Cookie check failed',
				} )
			);

			const purchase = await buy( {
				event_date_id: event.id,
				email: uniqueEmail( 'broken-ok' ),
				ticket_type_id: event.typeId,
				idempotency_key: randomUUID(),
			} );
			expect( purchase.status, JSON.stringify( purchase.body ) ).toBe(
				200
			);
		} finally {
			expect( ( await diagnostics( 'restore-table' ) ).exists ).toBe(
				true
			);
		}
	} );

	test( 'an upgraded site gets an empty log', async () => {
		await diagnostics( 'seed', {
			rows: [
				{ ageSeconds: 60, stage: 'checkout', reason: 'spam_trap' },
			],
		} );
		const upgraded = await diagnostics( 'upgrade' );
		expect( upgraded ).toEqual(
			expect.objectContaining( {
				availableBefore: false,
				version: '3.62.0',
				exists: true,
				count: 0,
			} )
		);
	} );
} );
