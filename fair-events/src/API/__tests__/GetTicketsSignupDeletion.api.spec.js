/**
 * Playwright API tests for exact-ID signup deletion (#1464) and its effects
 * on the records of the other Fair plugins (#2927).
 */

import { test, expect, request } from '@playwright/test';
import { eventFixtures } from '../../../../e2e/support/event-fixtures.js';
import { notify } from '../../../../e2e/support/standalone-payments.js';
import {
	createTicketedEvent,
	requestSender,
} from '../../../../e2e/support/ticketed-event.js';
import { wpCliAsync } from '../../../../e2e/support/wp-cli.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

test.describe( 'GetTicketsController — signup deletion', () => {
	let api;
	let eventDateId;
	let firstSignupId;
	let secondSignupId;
	let sharedEmail;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		const eventDateResponse = await api.post(
			'/wp-json/fair-events/v1/event-dates',
			{
				headers: adminHeaders,
				data: {
					title: `Signup deletion test ${ Date.now() }`,
					start_date: '2035-07-01',
					start_time: '10:00:00',
					end_date: '2035-07-01',
					end_time: '12:00:00',
				},
			}
		);
		const eventDateBody = await eventDateResponse.json();
		expect(
			eventDateResponse.ok(),
			JSON.stringify( eventDateBody )
		).toBeTruthy();
		eventDateId = eventDateBody.id;

		sharedEmail = `shared-signup-${ Date.now() }-${ Math.random() }@example.test`;
		for ( const suffix of [ 'first', 'second' ] ) {
			const signupResponse = await api.post(
				'/wp-json/fair-events/v1/get-tickets',
				{
					data: {
						event_date_id: eventDateId,
						name: 'Shared Signup Person',
						email: sharedEmail,
						quantity: 1,
						_honeypot: '',
					},
				}
			);
			expect( signupResponse.ok(), suffix ).toBeTruthy();
		}

		const listResponse = await api.get(
			'/wp-json/fair-events/v1/get-tickets',
			{
				headers: adminHeaders,
				params: { event_date: eventDateId },
			}
		);
		expect( listResponse.ok() ).toBeTruthy();
		const matchingSignups = ( await listResponse.json() ).filter(
			( signup ) => signup.email === sharedEmail
		);
		expect( matchingSignups ).toHaveLength( 2 );
		[ firstSignupId, secondSignupId ] = matchingSignups.map(
			( signup ) => signup.id
		);
	} );

	test.afterAll( async () => {
		for ( const signupId of [ firstSignupId, secondSignupId ] ) {
			if ( signupId ) {
				await api.delete(
					`/wp-json/fair-events/v1/get-tickets/${ signupId }`,
					{ headers: adminHeaders }
				);
			}
		}
		if ( eventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
	} );

	test( 'rejects an unauthenticated deletion', async () => {
		const response = await api.delete(
			`/wp-json/fair-events/v1/get-tickets/${ firstSignupId }`
		);
		expect( response.status() ).toBe( 401 );
	} );

	test( 'returns 404 for a missing signup', async () => {
		const response = await api.delete(
			'/wp-json/fair-events/v1/get-tickets/2147483647',
			{ headers: adminHeaders }
		);
		expect( response.status() ).toBe( 404 );
	} );

	test( 'deletes a confirmed signup by exact ID and leaves its duplicate', async () => {
		const before = await api.get( '/wp-json/fair-events/v1/get-tickets', {
			headers: adminHeaders,
			params: { event_date: eventDateId },
		} );
		const beforeRows = await before.json();
		expect(
			beforeRows.find( ( signup ) => signup.id === firstSignupId ).status
		).toBe( 'confirmed' );

		const response = await api.delete(
			`/wp-json/fair-events/v1/get-tickets/${ firstSignupId }`,
			{ headers: adminHeaders }
		);
		expect( response.status() ).toBe( 200 );
		const result = await response.json();
		expect( result.deleted ).toBe( true );
		expect( result.signup.id ).toBe( firstSignupId );

		const after = await api.get( '/wp-json/fair-events/v1/get-tickets', {
			headers: adminHeaders,
			params: { event_date: eventDateId },
		} );
		const afterRows = await after.json();
		expect(
			afterRows.some( ( signup ) => signup.id === firstSignupId )
		).toBe( false );
		expect(
			afterRows.some( ( signup ) => signup.id === secondSignupId )
		).toBe( true );
	} );
} );

/**
 * What deleting a registration does to the records of every Fair plugin:
 * the contract in REGISTRATION_DELETION.md (#2927).
 */
test.describe( 'Registration deletion across Fair plugins (#2927)', () => {
	test.describe.configure( { timeout: 120_000 } );

	let api;
	const fixtures = eventFixtures();
	const entryIds = [];
	const stamp = `${ Date.now() }-${ Math.random().toString( 36 ).slice( 2 ) }`;

	const call = async ( method, route, data ) => {
		const res = await api.fetch( `/wp-json${ route }`, {
			method,
			headers: adminHeaders,
			...( data === undefined ? {} : { data } ),
		} );
		return { status: res.status(), body: await res.json() };
	};
	const expectOk = async ( ...args ) => {
		const { status, body } = await call( ...args );
		expect( status, JSON.stringify( body ) ).toBeLessThan( 300 );
		return body;
	};
	const steer = ( data ) =>
		expectOk( 'POST', '/fair-e2e/v1/ticket-refunds', data );
	const refundRequests = async () =>
		( await expectOk( 'GET', '/fair-e2e/v1/ticket-refunds' ) ).creates;
	const list = ( eventDateId, attendance = 'active' ) =>
		expectOk(
			'GET',
			`/fair-events/v1/get-tickets?event_date=${ eventDateId }&attendance=${ attendance }`
		);
	const remove = ( signupId ) =>
		call( 'DELETE', `/fair-events/v1/get-tickets/${ signupId }` );
	const setPlugins = ( action, ...plugins ) =>
		wpCliAsync( [ 'plugin', action, ...plugins ] );

	const createEvent = ( { price = 0, capacity = 10 } = {} ) =>
		createTicketedEvent( requestSender( api, adminHeaders ), {
			title: `Registration deletion ${ stamp }`,
			date: { start_date: '2035-08-01' },
			tickets: { types: [ { name: 'Standard', capacity, price } ] },
			track: fixtures,
		} );

	const newEmail = ( who ) => {
		const email = `${ who }-${ stamp }@example.test`;
		fixtures.participantEmail( email );
		return email;
	};

	// One browser per buyer: Fair Audience remembers who bought in it, and
	// holds back a known email typed in any other.
	const browsers = new Map();
	const browserOf = async ( email ) => {
		if ( ! browsers.has( email ) ) {
			browsers.set(
				email,
				await request.newContext( { baseURL: BASE_URL } )
			);
		}
		return browsers.get( email );
	};
	const checkout = async ( event, email, extra = {} ) => {
		const visitor = await browserOf( email );
		const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
			data: {
				event_date_id: event.eventDateId,
				ticket_type_id: event.typeIds[ 0 ],
				name: 'Deletion Tester',
				email,
				quantity: 1,
				_honeypot: '',
				...extra,
			},
		} );
		const body = await res.json();
		return { status: res.status(), body };
	};
	const register = async ( event, email, extra ) => {
		const { status, body } = await checkout( event, email, extra );
		expect( status, JSON.stringify( body ) ).toBe( 200 );
		expect( body.status ).toBe( 'confirmed' );
		const signups = ( await list( event.eventDateId ) ).filter(
			( row ) => row.email === email
		);
		return Math.max( ...signups.map( ( row ) => Number( row.id ) ) );
	};
	const sync = ( transactionId ) =>
		expectOk(
			'POST',
			`/fair-payments-connector/v1/transactions/${ transactionId }/sync-mollie`
		);
	const buy = async ( event, email ) => {
		const { body } = await checkout( event, email );
		expect( body.status, JSON.stringify( body ) ).toBe(
			'payment_required'
		);
		await sync( body.transaction_id );
		const signup = ( await list( event.eventDateId ) ).find(
			( row ) => row.email === email
		);
		expect( signup.status ).toBe( 'confirmed' );
		return signup;
	};

	// Every stored record the contract names, read from the database so it
	// can be read with any plugin inactive.
	const stored = async ( event, email ) => {
		const stdout = await wpCliAsync( [
			'eval',
			`global $wpdb; $p = $wpdb->prefix; $date = ${ Number(
				event.eventDateId
			) }; $email = '${ email }';
			$rows = static function ( $sql, ...$args ) { global $wpdb; return $wpdb->get_results( $wpdb->prepare( $sql, ...$args ), ARRAY_A ); };
			$profile = $rows( "SELECT * FROM {$p}fair_audience_participants WHERE email = %s", $email );
			$person = (int) ( $profile[0]['id'] ?? 0 );
			$signups = $rows( "SELECT * FROM {$p}fair_events_signups WHERE event_date_id = %d AND email = %s ORDER BY id", $date, $email );
			$ids = $signups ? implode( ',', array_map( 'intval', array_column( $signups, 'id' ) ) ) : '0';
			$transactions = $rows( "SELECT id, amount, currency, status, mollie_payment_id FROM {$p}fair_payment_transactions WHERE event_date_id = %d ORDER BY id", $date );
			$tx = $transactions ? implode( ',', array_map( 'intval', array_column( $transactions, 'id' ) ) ) : '0';
			echo 'STORED:' . wp_json_encode( array(
				'profile' => $profile,
				'consent' => $rows( "SELECT * FROM {$p}fair_audience_email_consent_log WHERE participant_id = %d ORDER BY id", $person ),
				'participation' => $rows( "SELECT label, origin, independent_label FROM {$p}fair_audience_event_participants WHERE event_date_id = %d AND participant_id = %d", $date, $person ),
				'signups' => $signups,
				'tickets' => $rows( "SELECT id, reference, status, attendance_removed_at FROM {$p}fair_events_tickets WHERE signup_id IN ({$ids}) AND %d ORDER BY id", 1 ),
				'links' => $rows( "SELECT * FROM {$p}fair_events_signup_payment_links WHERE signup_id IN ({$ids}) AND %d ORDER BY id", 1 ),
				'refunds' => $rows( "SELECT id, status, amount FROM {$p}fair_events_ticket_refunds WHERE signup_id IN ({$ids}) AND %d ORDER BY id", 1 ),
				'transactions' => $transactions,
				'entries' => $rows( "SELECT e.id, e.amount, e.entry_type, m.transaction_id FROM {$p}fair_payment_financial_entries e JOIN {$p}fair_payment_entry_transactions m ON m.entry_id = e.id WHERE m.transaction_id IN ({$tx}) AND %d ORDER BY e.id", 1 ),
				'pending' => $rows( "SELECT signup_id FROM {$p}fair_events_registration_removals WHERE event_date_id = %d", $date ),
			) );`,
		] );
		return JSON.parse( stdout.match( /STORED:(\{.*\})/ )[ 1 ] );
	};
	const money = ( { links, refunds, transactions, entries } ) => ( {
		links,
		refunds,
		transactions,
		entries,
	} );
	const setLabel = ( event, participantId, label ) =>
		expectOk(
			'PUT',
			`/fair-audience/v1/event-dates/${ event.eventDateId }/participants/${ participantId }`,
			{ label }
		);

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		await steer( { reset: true, scopes: 'granted', status: 'pending' } );
	} );

	test.afterAll( async () => {
		await wpCliAsync( [
			'plugin',
			'activate',
			'fair-payments-connector',
			'fair-finance',
			'fair-audience',
		] );
		await steer( { reset: true } );
		for ( const id of entryIds ) {
			await call(
				'DELETE',
				`/fair-finance/v1/financial-entries/${ id }`
			);
		}
		for ( const browser of [ api, ...browsers.values() ] ) {
			await browser.dispose();
		}
		fixtures.remove();
	} );

	test( 'participation created by registrations lasts until the last one is deleted', async () => {
		const event = await createEvent();
		const email = newEmail( 'derived' );
		const first = await register( event, email, { mailing_opt_in: true } );
		const second = await register( event, email );
		expect( second ).not.toBe( first );

		const before = await stored( event, email );
		expect( before.participation ).toEqual( [
			{
				label: 'signed_up',
				origin: 'registration',
				independent_label: null,
			},
		] );

		const deleted = await remove( first );
		expect( deleted.status ).toBe( 200 );
		expect( deleted.body.outcome ).toBe( 'deleted' );
		const afterFirst = await stored( event, email );
		expect( afterFirst.signups.map( ( row ) => Number( row.id ) ) ).toEqual(
			[ second ]
		);
		expect( afterFirst.tickets ).toHaveLength( 1 );
		expect( afterFirst.participation ).toEqual( before.participation );

		expect( ( await remove( second ) ).status ).toBe( 200 );
		const afterSecond = await stored( event, email );
		expect( afterSecond.signups ).toEqual( [] );
		expect( afterSecond.participation ).toEqual( [] );
		expect( afterSecond.pending ).toEqual( [] );

		// The person and what they agreed to stay exactly as they were.
		expect( before.profile ).toHaveLength( 1 );
		expect( afterSecond.profile ).toEqual( before.profile );
		expect( afterSecond.consent ).toEqual( before.consent );
	} );

	test( 'an independent role survives and stands again as it was', async () => {
		const event = await createEvent();
		const email = newEmail( 'independent' );
		const participant = await expectOk(
			'POST',
			'/fair-audience/v1/participants',
			{ name: 'Deletion', surname: 'Tester', email }
		);
		await expectOk(
			'POST',
			`/fair-audience/v1/event-dates/${ event.eventDateId }/participants`,
			{
				participant_id: participant.id,
				label: 'collaborator',
			}
		);
		// The personal link an email to a known participant carries.
		const token = (
			await wpCliAsync( [
				'eval',
				`echo 'TOKEN:' . \\FairAudience\\Services\\ParticipantToken::generate( ${ Number(
					participant.id
				) }, ${ Number( event.eventDateId ) } );`,
			] )
		).match( /TOKEN:(\S+)/ )[ 1 ];
		const signups = [
			await register( event, email, { participant_token: token } ),
			await register( event, email, { participant_token: token } ),
		];
		expect( ( await stored( event, email ) ).participation ).toEqual( [
			{
				label: 'signed_up',
				origin: 'independent',
				independent_label: 'collaborator',
			},
		] );

		await remove( signups[ 0 ] );
		expect(
			( await stored( event, email ) ).participation[ 0 ].label
		).toBe( 'signed_up' );
		await remove( signups[ 1 ] );
		expect( ( await stored( event, email ) ).participation ).toEqual( [
			{
				label: 'collaborator',
				origin: 'independent',
				independent_label: null,
			},
		] );
	} );

	test( 'a role an organizer gives a registered person outlives the registration', async () => {
		const event = await createEvent();
		const email = newEmail( 'promoted' );
		const signupId = await register( event, email );
		const [ profile ] = ( await stored( event, email ) ).profile;
		await setLabel( event, profile.id, 'collaborator' );

		await remove( signupId );
		expect( ( await stored( event, email ) ).participation ).toEqual( [
			{
				label: 'collaborator',
				origin: 'independent',
				independent_label: null,
			},
		] );
	} );

	test( 'participation of unknown origin is left exactly as it is', async () => {
		const event = await createEvent();
		const email = newEmail( 'unknown' );
		const signups = [
			await register( event, email ),
			await register( event, email ),
		];
		// As the upgrade leaves every participation recorded before it.
		await wpCliAsync( [
			'eval',
			`global $wpdb; $wpdb->update( $wpdb->prefix . 'fair_audience_event_participants', array( 'origin' => 'unknown' ), array( 'event_date_id' => ${ Number(
				event.eventDateId
			) } ) );`,
		] );
		const before = await stored( event, email );

		for ( const signupId of signups ) {
			expect( ( await remove( signupId ) ).status ).toBe( 200 );
		}
		const after = await stored( event, email );
		expect( after.signups ).toEqual( [] );
		expect( after.participation ).toEqual( before.participation );
		expect( after.participation[ 0 ].label ).toBe( 'signed_up' );
		expect( after.pending ).toEqual( [] );
		expect( after.profile ).toEqual( before.profile );
		expect( after.consent ).toEqual( before.consent );
	} );

	test( 'a paid registration loses its attendance and keeps its financial history', async () => {
		const event = await createEvent( { price: 15, capacity: 1 } );
		const email = newEmail( 'paid' );
		const signup = await buy( event, email );
		const ticketId = signup.tickets[ 0 ].id;
		const entry = await expectOk(
			'POST',
			'/fair-finance/v1/financial-entries',
			{
				amount: 15,
				entry_type: 'income',
				entry_date: '2035-08-01',
				description: `Registration deletion ${ stamp }`,
			}
		);
		entryIds.push( entry.id );
		await expectOk(
			'POST',
			`/fair-finance/v1/financial-entries/${ entry.id }/match`,
			{ transaction_ids: [ Number( signup.transaction_id ) ] }
		);
		const before = await stored( event, email );
		expect( before.links ).toHaveLength( 1 );
		expect( before.entries ).toHaveLength( 1 );
		const requestsBefore = await refundRequests();
		expect( ( await checkout( event, newEmail( 'full' ) ) ).status ).toBe(
			409
		);

		const deleted = await remove( signup.id );
		expect( deleted.status ).toBe( 200 );
		expect( deleted.body.outcome ).toBe( 'attendance_removed' );

		// Same payments, links, entries and refunds; nothing asked of Mollie.
		const after = await stored( event, email );
		expect( money( after ) ).toEqual( money( before ) );
		expect( await refundRequests() ).toBe( requestsBefore );
		expect( after.signups ).toHaveLength( 1 );
		expect( after.signups[ 0 ] ).toMatchObject( {
			id: before.signups[ 0 ].id,
			amount: before.signups[ 0 ].amount,
			transaction_id: before.signups[ 0 ].transaction_id,
			status: 'cancelled',
		} );
		expect( after.tickets ).toHaveLength( 1 );
		expect( after.tickets[ 0 ] ).toMatchObject( {
			id: before.tickets[ 0 ].id,
			reference: before.tickets[ 0 ].reference,
			status: 'cancelled',
		} );
		expect( after.participation ).toEqual( [] );

		// Off the List, and still readable as history.
		expect( await list( event.eventDateId ) ).toEqual( [] );
		const [ kept ] = await list( event.eventDateId, 'removed' );
		expect( kept.id ).toBe( signup.id );
		expect( kept.payment_history.payments ).toEqual(
			signup.payment_history.payments
		);
		expect( await list( event.eventDateId, 'all' ) ).toHaveLength( 1 );
		const detail = await expectOk(
			'GET',
			`/fair-events/v1/get-tickets/${ event.eventDateId }/tickets/${ ticketId }`
		);
		expect( detail.attendance_removed ).toBe( true );
		expect( detail.refund.eligible ).toBe( true );

		// The ticket admits nobody, and its place is free again.
		expect(
			(
				await call(
					'PUT',
					`/fair-audience/v1/event-dates/${ event.eventDateId }/tickets/${ ticketId }`,
					{ attended: true }
				)
			).status
		).toBe( 409 );
		await buy( event, newEmail( 'next' ) );

		// A payment notification that arrives again restores nothing, and
		// neither does deleting twice change anything.
		await sync( signup.transaction_id );
		await notify( api, before.transactions[ 0 ].mollie_payment_id );
		const again = await remove( signup.id );
		expect( again.status ).toBe( 200 );
		expect( again.body.outcome ).toBe( 'attendance_removed' );
		const settled = await stored( event, email );
		expect( settled.signups ).toEqual( after.signups );
		expect( settled.tickets ).toEqual( after.tickets );
		expect( settled.participation ).toEqual( [] );
	} );

	test( 'a deleted paid registration is refunded only when asked', async () => {
		const event = await createEvent( { price: 15 } );
		const email = newEmail( 'refunded' );
		const signup = await buy( event, email );
		const ticketId = signup.tickets[ 0 ].id;
		const refundRoute = `/fair-events/v1/tickets/${ ticketId }/refund`;

		// A refund in progress still blocks the deletion.
		await steer( { status: 'pending' } );
		const pending = await expectOk( 'POST', refundRoute );
		const refused = await remove( signup.id );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'refund_in_progress' );
		const untouched = await stored( event, email );
		expect( untouched.signups[ 0 ].status ).toBe( 'confirmed' );
		expect( untouched.participation ).toHaveLength( 1 );
		expect( untouched.pending ).toEqual( [] );
		await steer( { status: 'failed' } );
		await expectOk(
			'POST',
			`/fair-events/v1/ticket-refunds/${ pending.id }/refresh`
		);

		const requestsBefore = await refundRequests();
		expect( ( await remove( signup.id ) ).body.outcome ).toBe(
			'attendance_removed'
		);
		expect( await refundRequests() ).toBe( requestsBefore );

		await steer( { status: 'refunded' } );
		const refund = await expectOk( 'POST', refundRoute );
		const outcome =
			refund.status === 'refunded'
				? refund
				: await expectOk(
						'POST',
						`/fair-events/v1/ticket-refunds/${ refund.id }/refresh`
					);
		expect( outcome.status ).toBe( 'refunded' );
		expect( await refundRequests() ).toBe( requestsBefore + 1 );
		const after = await stored( event, email );
		expect( after.tickets[ 0 ].status ).toBe( 'cancelled' );
		expect( after.participation ).toEqual( [] );
		expect( ( await call( 'POST', refundRoute ) ).status ).toBe( 409 );
	} );

	test( 'a payment that completes after the deletion restores no attendance', async () => {
		const event = await createEvent( { price: 15 } );
		const email = newEmail( 'delayed' );
		const { body } = await checkout( event, email );
		expect( body.status ).toBe( 'payment_required' );
		const [ signup ] = await list( event.eventDateId );
		expect( signup.status ).toBe( 'pending_payment' );
		expect( ( await remove( signup.id ) ).body.outcome ).toBe(
			'attendance_removed'
		);

		await sync( body.transaction_id );
		const after = await stored( event, email );
		expect( after.transactions[ 0 ].status ).toBe( 'paid' );
		expect( after.links ).toHaveLength( 1 );
		expect( after.signups[ 0 ].status ).toBe( 'cancelled' );
		expect( after.tickets[ 0 ].status ).toBe( 'cancelled' );
		expect( after.participation ).toEqual( [] );
		expect( await list( event.eventDateId ) ).toEqual( [] );
		// The money can be returned.
		expect(
			(
				await expectOk(
					'GET',
					`/fair-events/v1/tickets/${ after.tickets[ 0 ].id }/refund`
				)
			).eligible
		).toBe( true );
	} );

	test( 'deletions made without Fair Audience are followed when it returns', async () => {
		const event = await createEvent();
		const gone = newEmail( 'inactive-gone' );
		const stays = newEmail( 'inactive-stays' );
		const goneId = await register( event, gone );
		const staysFirst = await register( event, stays );
		await register( event, stays );
		const before = await stored( event, gone );

		await setPlugins( 'deactivate', 'fair-audience-experimental' );
		await setPlugins( 'deactivate', 'fair-audience' );
		try {
			expect( ( await remove( goneId ) ).status ).toBe( 200 );
			expect( ( await remove( staysFirst ) ).status ).toBe( 200 );
			const during = await stored( event, gone );
			expect( during.signups ).toEqual( [] );
			expect( during.participation ).toEqual( before.participation );
			expect( during.pending ).toHaveLength( 2 );
		} finally {
			await setPlugins( 'activate', 'fair-audience' );
			await setPlugins( 'activate', 'fair-audience-experimental' );
		}

		const after = await stored( event, gone );
		expect( after.participation ).toEqual( [] );
		expect( after.pending ).toEqual( [] );
		expect( after.profile ).toEqual( before.profile );
		expect( after.consent ).toEqual( before.consent );
		expect( ( await stored( event, stays ) ).participation ).toHaveLength(
			1
		);
	} );

	test( 'deletion works without the payment and accounting plugins, and history returns with them', async () => {
		const event = await createEvent( { price: 15 } );
		const email = newEmail( 'no-payments' );
		const signup = await buy( event, email );
		const entry = await expectOk(
			'POST',
			'/fair-finance/v1/financial-entries',
			{
				amount: 15,
				entry_type: 'income',
				entry_date: '2035-08-01',
				description: `Registration deletion ${ stamp }`,
			}
		);
		entryIds.push( entry.id );
		await expectOk(
			'POST',
			`/fair-finance/v1/financial-entries/${ entry.id }/match`,
			{ transaction_ids: [ Number( signup.transaction_id ) ] }
		);
		const before = await stored( event, email );
		const optional = [
			'fair-payments-connector-experimental',
			'fair-finance',
			'fair-payments-connector',
		];

		await setPlugins( 'deactivate', ...optional );
		try {
			const deleted = await remove( signup.id );
			expect( deleted.status, JSON.stringify( deleted.body ) ).toBe(
				200
			);
			expect( deleted.body.outcome ).toBe( 'attendance_removed' );
			const during = await stored( event, email );
			expect( during.signups[ 0 ].status ).toBe( 'cancelled' );
			expect( during.participation ).toEqual( [] );
			expect( money( during ) ).toEqual( money( before ) );
		} finally {
			await setPlugins( 'activate', ...[ ...optional ].reverse() );
		}

		expect( money( await stored( event, email ) ) ).toEqual(
			money( before )
		);
		const [ kept ] = await list( event.eventDateId, 'removed' );
		expect( kept.payment_history.payments ).toEqual(
			signup.payment_history.payments
		);
		const matched = await expectOk(
			'GET',
			`/fair-finance/v1/financial-entries/${ entry.id }`
		);
		expect( Number( matched.amount ) ).toBe( 15 );
	} );
} );
