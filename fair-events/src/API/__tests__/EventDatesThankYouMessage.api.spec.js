/**
 * Playwright API tests for the post-event thank-you message (#2548):
 * GET/PUT /fair-events/v1/event-dates/{id}/thank-you-message, and the
 * worker that emails it to confirmed attendees after each event ends.
 *
 * - The route follows the booking message: editors of the event only,
 *   email-safe sanitization, one message per series edited on the series,
 *   and a `delivery` explanation (no end time, due time, ended).
 * - The worker runs at a controlled time through thank-you-fixture.php in
 *   a Europe/Madrid site. It sends only after the current local end, only
 *   to confirmed bookings holding a place on that date (whole-series
 *   passes, moved tickets and bookings without ticket rows included),
 *   never twice, and only for dates that ended after the message was
 *   saved. Definite mail failures are retried with backoff; a stopped
 *   worker's claimed rows are retried and its sending rows become
 *   uncertain and are not resent.
 *
 * Free bookings go through the public get-tickets route; other bookings are
 * inserted by the fixture. Mail is read back from fair-e2e/v1/captured-mail.
 */

import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test, expect, request } from '@playwright/test';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
const GET_TICKETS = '/wp-json/fair-events/v1/get-tickets';

const basic = ( user, password ) => ( {
	Authorization:
		'Basic ' +
		Buffer.from( `${ user }:${ password }` ).toString( 'base64' ),
} );

const adminHeaders = basic( ADMIN_USER, ADMIN_PASSWORD );

const messagePath = ( id ) =>
	`/wp-json/fair-events/v1/event-dates/${ id }/thank-you-message`;

const uniqueEmail = ( label ) =>
	`thank-you-${ label }-${ Date.now() }-${ Math.random()
		.toString( 36 )
		.slice( 2 ) }@example.test`;

// Unix time of a UTC wall-clock moment.
const utc = ( y, m, d, h = 0, min = 0 ) =>
	Date.UTC( y, m - 1, d, h, min ) / 1000;

// Fixtures run without blocking the event loop, so idle keep-alive
// connections aren't closed unnoticed between requests.
async function wpEval( file, args ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[
			'wp-env',
			'run',
			'tests-cli',
			'wp',
			'eval-file',
			`wp-content/mu-plugins/scripts/${ file }`,
			...args,
		],
		{ cwd: new URL( '../../../../', import.meta.url ), encoding: 'utf8' }
	);
	return stdout;
}

async function thankYou( action, data = {} ) {
	const stdout = await wpEval( 'thank-you-fixture.php', [
		action,
		JSON.stringify( data ),
	] );
	const match = stdout.match( /E2E_THANK_YOU:(\{.*\}|\[.*\])/ );
	if ( ! match ) {
		throw new Error( `Expected E2E_THANK_YOU output, got:\n${ stdout }` );
	}
	return JSON.parse( match[ 1 ] );
}

test.describe.serial( 'Post-event thank-you message', () => {
	test.describe.configure( { timeout: 240 * 1000 } );

	let api;
	let previousTimezone;
	const eventDateIds = [];
	const signupIds = [];
	const userIds = [];
	let subscriberHeaders;

	const createUser = async ( role ) => {
		const login = `thank-you-${ role }-${ Date.now() }`;
		const password = 'Test-password-2548!';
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
		return basic( login, password );
	};

	/**
	 * Create an event date, optionally a series and bookable for free.
	 *
	 * @param {Object}  options
	 * @param {Object}  [options.timing] Timing fields.
	 * @param {string}  [options.rrule]  Recurrence rule for a series.
	 * @param {boolean} [options.free]   Add a free ticket type.
	 * @param {string}  [options.scope]  Ticket type recurrence scope.
	 * @return {Promise<Object>} eventDateId, occurrenceIds, typeId, title.
	 */
	const createEvent = async ( {
		timing = {
			start_date: '2035-10-01',
			start_time: '10:00:00',
			end_date: '2035-10-01',
			end_time: '12:00:00',
		},
		rrule,
		free = false,
		scope = 'single_instance',
	} = {} ) => {
		const title = `Thank you ${ Date.now() } ${ Math.random() }`;
		const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: { title, ...timing, ...( rrule ? { rrule } : {} ) },
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		const occurrenceIds = ( body.generated_occurrences || [] ).map(
			( o ) => o.id
		);
		eventDateIds.push( body.id, ...occurrenceIds );

		let typeId = null;
		if ( free ) {
			const ticketsRes = await api.put(
				`/wp-json/fair-events/v1/event-dates/${ body.id }/tickets`,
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
								recurrence_scope: scope,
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
			expect(
				ticketsRes.ok(),
				JSON.stringify( ticketsBody )
			).toBeTruthy();
			typeId = ticketsBody.ticket_types[ 0 ].id;
		}

		return { eventDateId: body.id, occurrenceIds, typeId, title };
	};

	const saveMessage = async ( id, message, headers = adminHeaders ) =>
		api.put( messagePath( id ), { headers, data: { message } } );

	const book = async ( eventDateId, typeId, email ) => {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( GET_TICKETS, {
			data: {
				name: 'Thanks Buyer',
				_honeypot: '',
				email,
				event_date_id: eventDateId,
				ticket_type_id: typeId,
				quantity: 1,
				idempotency_key: randomUUID(),
			},
		} );
		const text = await res.text();
		await visitor.dispose();
		expect( res.ok(), text ).toBeTruthy();
		expect( JSON.parse( text ).status ).toBe( 'confirmed' );
	};

	const insertSignup = async ( data ) => {
		const { signupId } = await thankYou( 'signup', data );
		signupIds.push( signupId );
		return signupId;
	};

	const mailTo = async ( email ) => {
		const res = await api.get(
			`/wp-json/fair-e2e/v1/captured-mail?to=${ encodeURIComponent(
				email
			) }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return res.json();
	};

	// Captured thank-you emails to one address.
	const thanksTo = async ( email ) =>
		( await mailTo( email ) ).filter( ( mail ) =>
			mail.subject.startsWith( 'Thank you for joining' )
		);

	const rowsOf = async ( ids ) =>
		( await thankYou( 'rows', { eventDateIds: ids } ) ).rows;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		subscriberHeaders = await createUser( 'subscriber' );
		const stdout = await wpEval( 'set-site-timezone.php', [
			'Europe/Madrid',
		] );
		previousTimezone = JSON.parse(
			stdout.match( /E2E_SITE_TIMEZONE:(\{.*\})/ )[ 1 ]
		);
	} );

	test.afterAll( async () => {
		await thankYou( 'cleanup', { eventDateIds, signupIds } );
		for ( const id of eventDateIds ) {
			await api.delete( `/wp-json/fair-events/v1/event-dates/${ id }`, {
				headers: adminHeaders,
			} );
		}
		for ( const id of userIds ) {
			await api.delete(
				`/wp-json/wp/v2/users/${ id }?force=true&reassign=1`,
				{ headers: adminHeaders }
			);
		}
		if ( previousTimezone ) {
			await wpEval( 'set-site-timezone.php', [
				previousTimezone.timezoneString || '-',
				previousTimezone.gmtOffset,
			] );
		}
		await api.dispose();
	} );

	test( 'saves, edits and clears a message; a new event starts empty', async () => {
		const { eventDateId } = await createEvent();

		const fresh = await api.get( messagePath( eventDateId ), {
			headers: adminHeaders,
		} );
		expect( fresh.ok() ).toBeTruthy();
		const freshBody = await fresh.json();
		expect( freshBody ).toMatchObject( {
			message: '',
			series_event_date_id: null,
			delivery: {
				status: 'available',
				due_at: '2035-10-01T12:00:00+02:00',
				ended: false,
			},
		} );
		expect( freshBody.delivery.due_display ).toContain( '2035' );

		const saved = await saveMessage(
			eventDateId,
			'<p onclick="x()">Thanks for <strong>coming</strong>. <a href="javascript:alert(1)">bad</a></p><script>alert(2)</script>'
		);
		expect( saved.ok(), await saved.text() ).toBeTruthy();
		const { message } = await saved.json();
		expect( message ).toContain( 'Thanks for <strong>coming</strong>' );
		expect( message ).not.toMatch( /onclick|javascript:|script/ );

		const first = await thankYou( 'state', { eventDateId } );
		expect( first.thank_you_enabled_at ).not.toBeNull();

		// Editing keeps the time delivery was enabled.
		await thankYou( 'enable', {
			eventDateId,
			enabledAt: '2030-01-01 00:00:00',
		} );
		await saveMessage( eventDateId, '<p>Edited thanks</p>' );
		const edited = await thankYou( 'state', { eventDateId } );
		expect( edited.thank_you_message ).toBe( '<p>Edited thanks</p>' );
		expect( edited.thank_you_enabled_at ).toBe( '2030-01-01 00:00:00' );

		// An emptied editor clears it.
		const cleared = await saveMessage( eventDateId, '<p>&nbsp;</p>' );
		expect( ( await cleared.json() ).message ).toBe( '' );
		expect( await thankYou( 'state', { eventDateId } ) ).toMatchObject( {
			thank_you_message: null,
			thank_you_enabled_at: null,
		} );

		// Not part of the event date responses.
		const eventDate = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{ headers: adminHeaders }
		);
		expect( JSON.stringify( await eventDate.json() ) ).not.toContain(
			'thank_you'
		);
	} );

	test( 'explains a timed event without an end time', async () => {
		const { eventDateId } = await createEvent( {
			timing: {
				start_date: '2035-10-01',
				start_time: '10:00:00',
				end_date: '2035-10-01',
			},
		} );

		const res = await api.get( messagePath( eventDateId ), {
			headers: adminHeaders,
		} );
		expect( ( await res.json() ).delivery ).toEqual( {
			status: 'no_end_time',
			due_at: null,
			due_display: null,
			ended: false,
		} );
	} );

	test( 'rejects users who cannot manage events, and missing dates', async () => {
		const { eventDateId } = await createEvent();

		expect( ( await api.get( messagePath( eventDateId ) ) ).status() ).toBe(
			401
		);
		expect(
			(
				await saveMessage( eventDateId, '<p>x</p>', subscriberHeaders )
			).status()
		).toBe( 403 );
		expect(
			(
				await api.get( messagePath( 999999999 ), {
					headers: adminHeaders,
				} )
			).status()
		).toBe( 404 );
	} );

	test( 'a series date shows the series message and cannot override it', async () => {
		const { eventDateId: masterId, occurrenceIds } = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		await saveMessage( masterId, '<p>Series thanks</p>' );

		const res = await api.get( messagePath( occurrenceIds[ 0 ] ), {
			headers: adminHeaders,
		} );
		expect( await res.json() ).toMatchObject( {
			message: '<p>Series thanks</p>',
			series_event_date_id: masterId,
			delivery: { due_at: '2035-10-08T12:00:00+02:00' },
		} );

		const put = await saveMessage( occurrenceIds[ 0 ], '<p>Own</p>' );
		expect( put.status() ).toBe( 409 );
	} );

	test( 'emails confirmed bookings once, only after the local end', async () => {
		const { eventDateId, typeId, title } = await createEvent( {
			free: true,
		} );
		await saveMessage( eventDateId, '<p>Thanks for dancing!</p>' );

		const booked = uniqueEmail( 'booked' );
		await book( eventDateId, typeId, booked );
		const legacy = uniqueEmail( 'legacy' );
		await insertSignup( { eventDateId, email: legacy } );
		const pending = uniqueEmail( 'pending' );
		await insertSignup( {
			eventDateId,
			email: pending,
			status: 'pending_payment',
			tickets: [ { eventDateId, status: 'pending_payment' } ],
		} );
		const cancelled = uniqueEmail( 'cancelled' );
		await insertSignup( {
			eventDateId,
			email: cancelled,
			status: 'cancelled',
			tickets: [ { eventDateId, status: 'cancelled' } ],
		} );

		// 12:00 in Madrid is 10:00 UTC.
		await thankYou( 'run', { now: utc( 2035, 10, 1, 9, 59 ) } );
		expect( await rowsOf( [ eventDateId ] ) ).toEqual( [] );
		expect( await thanksTo( booked ) ).toEqual( [] );

		await thankYou( 'run', { now: utc( 2035, 10, 1, 10, 1 ) } );
		const rows = await rowsOf( [ eventDateId ] );
		expect( rows.map( ( row ) => row.state ) ).toEqual( [
			'sent',
			'sent',
		] );

		const [ mail ] = await thanksTo( booked );
		expect( mail.subject ).toBe( `Thank you for joining ${ title }` );
		expect( mail.body ).toContain( '<p>Thanks for dancing!</p>' );
		expect( mail.body ).toContain( 'Hi Thanks Buyer,' );
		expect( await thanksTo( legacy ) ).toHaveLength( 1 );
		expect( await thanksTo( pending ) ).toEqual( [] );
		expect( await thanksTo( cancelled ) ).toEqual( [] );

		// Later runs, and bookings confirmed after the list was taken,
		// send nothing more.
		const late = uniqueEmail( 'late' );
		await insertSignup( {
			eventDateId,
			email: late,
			tickets: [ { eventDateId } ],
		} );
		await thankYou( 'run', { now: utc( 2035, 10, 1, 11 ) } );
		await thankYou( 'run', { now: utc( 2035, 10, 2 ) } );
		expect( await thanksTo( booked ) ).toHaveLength( 1 );
		expect( await thanksTo( legacy ) ).toHaveLength( 1 );
		expect( await thanksTo( late ) ).toEqual( [] );
	} );

	test( 'an event without a message sends nothing', async () => {
		const { eventDateId } = await createEvent();
		const email = uniqueEmail( 'silent' );
		await insertSignup( {
			eventDateId,
			email,
			tickets: [ { eventDateId } ],
		} );

		await thankYou( 'run', { now: utc( 2035, 10, 2 ) } );

		expect( await rowsOf( [ eventDateId ] ) ).toEqual( [] );
		expect( await thanksTo( email ) ).toEqual( [] );
	} );

	test( 'series dates send after their own end, rescheduled ones later, passes and moved tickets included', async () => {
		const {
			eventDateId: masterId,
			occurrenceIds,
			typeId,
		} = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=3',
			free: true,
			scope: 'whole_series',
		} );
		const [ secondId, thirdId ] = occurrenceIds;
		await saveMessage( masterId, '<p>Series thanks</p>' );

		// The second date moves from 8 to 12 October before it is sent.
		const moved = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ secondId }`,
			{
				headers: adminHeaders,
				data: { start_date: '2035-10-12', end_date: '2035-10-12' },
			}
		);
		expect( moved.ok(), await moved.text() ).toBeTruthy();

		// A whole-series pass bought before the series started, stored on
		// the first date; a ticket moved from the first date to the third.
		const pass = uniqueEmail( 'pass' );
		await insertSignup( {
			eventDateId: masterId,
			email: pass,
			ticketTypeId: typeId,
			createdAt: '2035-09-01 08:00:00',
			tickets: [ { eventDateId: masterId } ],
		} );
		const movedTicket = uniqueEmail( 'moved' );
		await insertSignup( {
			eventDateId: masterId,
			email: movedTicket,
			tickets: [ { eventDateId: thirdId } ],
		} );

		// After the first date and the second date's former end.
		await thankYou( 'run', { now: utc( 2035, 10, 9 ) } );
		expect( await thanksTo( pass ) ).toHaveLength( 1 );
		expect( await thanksTo( movedTicket ) ).toEqual( [] );
		expect( await rowsOf( [ secondId ] ) ).toEqual( [] );

		// After the rescheduled second date.
		await thankYou( 'run', { now: utc( 2035, 10, 12, 10, 1 ) } );
		expect( await thanksTo( pass ) ).toHaveLength( 2 );
		expect( await thanksTo( movedTicket ) ).toEqual( [] );

		// After the third date.
		await thankYou( 'run', { now: utc( 2035, 10, 16 ) } );
		expect( await thanksTo( pass ) ).toHaveLength( 3 );
		expect( await thanksTo( movedTicket ) ).toHaveLength( 1 );
	} );

	test( 'dates that ended before the message was enabled are not emailed', async () => {
		const { eventDateId: masterId, occurrenceIds } = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		await saveMessage( masterId, '<p>Late thanks</p>' );
		// Enabled between the first date's end and the second's.
		await thankYou( 'enable', {
			eventDateId: masterId,
			enabledAt: '2035-10-03 00:00:00',
		} );
		const first = uniqueEmail( 'first' );
		await insertSignup( {
			eventDateId: masterId,
			email: first,
			tickets: [ { eventDateId: masterId } ],
		} );
		const second = uniqueEmail( 'second' );
		await insertSignup( {
			eventDateId: occurrenceIds[ 0 ],
			email: second,
			tickets: [ { eventDateId: occurrenceIds[ 0 ] } ],
		} );

		await thankYou( 'run', { now: utc( 2035, 10, 9 ) } );

		expect( await thanksTo( first ) ).toEqual( [] );
		expect( await thanksTo( second ) ).toHaveLength( 1 );
	} );

	test( 'retries a refused email with backoff and recovers a stopped worker', async () => {
		const { eventDateId } = await createEvent();
		await saveMessage( eventDateId, '<p>Retry thanks</p>' );
		const refused = uniqueEmail( 'refused' );
		await insertSignup( {
			eventDateId,
			email: refused,
			tickets: [ { eventDateId } ],
		} );
		const claimed = uniqueEmail( 'claimed' );
		await insertSignup( {
			eventDateId,
			email: claimed,
			tickets: [ { eventDateId } ],
		} );
		const interrupted = uniqueEmail( 'interrupted' );
		await insertSignup( {
			eventDateId,
			email: interrupted,
			tickets: [ { eventDateId } ],
		} );

		const now = utc( 2035, 10, 1, 11 );
		await thankYou( 'run', {
			now,
			failEmails: [ refused, claimed, interrupted ],
		} );
		let rows = await rowsOf( [ eventDateId ] );
		expect( rows.map( ( row ) => [ row.state, row.attempts ] ) ).toEqual( [
			[ 'queued', 1 ],
			[ 'queued', 1 ],
			[ 'queued', 1 ],
		] );
		expect( rows[ 0 ].reason ).toBe( 'mail_failed' );

		// Another worker holds one row, and one stopped while sending.
		await thankYou( 'force', {
			id: rows[ 1 ].id,
			state: 'claimed',
			updatedAt: '2035-10-01 11:05:00',
		} );
		await thankYou( 'force', {
			id: rows[ 2 ].id,
			state: 'sending',
			updatedAt: '2035-10-01 11:05:00',
		} );

		// Not retried before the backoff, nor the held rows.
		await thankYou( 'run', { now: now + 5 * 60 } );
		expect( await thanksTo( refused ) ).toEqual( [] );

		// After the backoff the refused one is sent; the held rows wait
		// until they are stale.
		await thankYou( 'run', { now: now + 16 * 60 } );
		expect( await thanksTo( refused ) ).toHaveLength( 1 );
		expect( await thanksTo( claimed ) ).toEqual( [] );

		// Stale: the claimed row is queued again and sent; the sending row
		// may have been accepted, so it becomes uncertain and is not resent.
		await thankYou( 'run', { now: now + 60 * 60 } );
		await thankYou( 'run', { now: now + 2 * 60 * 60 } );
		rows = await rowsOf( [ eventDateId ] );
		expect( rows.map( ( row ) => row.state ) ).toEqual( [
			'sent',
			'sent',
			'uncertain',
		] );
		expect( await thanksTo( refused ) ).toHaveLength( 1 );
		expect( await thanksTo( claimed ) ).toHaveLength( 1 );
		expect( await thanksTo( interrupted ) ).toEqual( [] );
	} );

	test( 'a message cleared before sending sends nothing', async () => {
		const { eventDateId } = await createEvent();
		await saveMessage( eventDateId, '<p>Soon gone</p>' );
		const email = uniqueEmail( 'cleared' );
		await insertSignup( {
			eventDateId,
			email,
			tickets: [ { eventDateId } ],
		} );
		const now = utc( 2035, 10, 1, 11 );
		await thankYou( 'run', { now, failEmails: [ email ] } );

		await saveMessage( eventDateId, '' );
		await thankYou( 'run', { now: now + 60 * 60 } );

		const [ row ] = await rowsOf( [ eventDateId ] );
		expect( row ).toMatchObject( {
			state: 'skipped',
			reason: 'message_cleared',
		} );
		expect( await thanksTo( email ) ).toEqual( [] );
	} );
} );
