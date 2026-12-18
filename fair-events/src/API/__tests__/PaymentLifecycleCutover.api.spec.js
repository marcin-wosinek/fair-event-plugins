/**
 * The get-tickets lifecycle, with payment links authoritative (#2140,
 * stage 4 of #2111; PAYMENT_HISTORY_MIGRATION.md §8.11) and no cutover
 * activation recorded (#2251): attempts are
 * linked before the buyer pays, and payment notifications resolve their
 * purchases from those links: a late payment for a superseded attempt is
 * honoured, replays and concurrent notifications confirm once, delayed
 * failures change nothing they shouldn't, and an interrupted confirmation
 * is finished by the retry cron.
 *
 * Purchases go through the public route against the Mollie double; payment
 * notifications and the retry cron run through the payment-lifecycle.php
 * WP-CLI fixture, which also stashes any recorded activation for the suite
 * and restores it afterwards.
 *
 * Without Fair Payments Connector (#2739) the same purchases are paid and
 * confirmed once through Fair Events' own webhook and Mollie requests, keep
 * their payment mode, read the same in every report, and are finished by
 * the Connector once it is active again.
 */

import { randomUUID } from 'node:crypto';
import { test, expect, request } from '@playwright/test';
import {
	createTicketedEvent,
	requestSender,
} from '../../../../e2e/support/ticketed-event';
import {
	notify,
	setConnectionSettings,
	setConnector,
	setPaymentMode,
	storedTransactions,
	takeMollieRequests,
} from '../../../../e2e/support/standalone-payments.js';
import { runScriptAsync } from '../../../../e2e/support/wp-cli.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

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

// Fixtures run without blocking the event loop, so idle keep-alive
// connections aren't closed unnoticed between requests.
async function lifecycle( action, data = {} ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[
			'wp-env',
			'run',
			'tests-cli',
			'wp',
			'eval-file',
			'wp-content/mu-plugins/scripts/payment-lifecycle.php',
			action,
			JSON.stringify( data ),
		],
		{ cwd: new URL( '../../../../', import.meta.url ), encoding: 'utf8' }
	);
	const match = stdout.match( /E2E_PAYMENT_LIFECYCLE:(\{.*\})/ );
	if ( ! match ) {
		throw new Error(
			`Expected E2E_PAYMENT_LIFECYCLE output, got:\n${ stdout }`
		);
	}
	return JSON.parse( match[ 1 ] );
}

test.describe.serial( 'Payment lifecycle', () => {
	// Every check drives the site through WP-CLI calls that take seconds.
	test.describe.configure( { timeout: 180 * 1000 } );

	let api;
	let eventId;
	let eventDateId;
	let ticketTypeId;
	const signupIds = [];
	const transactionIds = [];
	const participantIds = [];
	const run = Date.now();

	async function signupFor( email ) {
		const res = await api.get(
			`/wp-json/fair-events/v1/get-tickets?event_date=${ eventDateId }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		const [ signup ] = ( await res.json() ).filter(
			( row ) => row.email === email
		);
		if ( ! signupIds.includes( Number( signup.id ) ) ) {
			signupIds.push( Number( signup.id ) );
			if ( signup.participant_id ) {
				participantIds.push( Number( signup.participant_id ) );
			}
		}
		return Number( signup.id );
	}

	// A paid checkout by a new buyer, in its own browser context.
	async function checkout( email ) {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
			data: {
				event_date_id: eventDateId,
				ticket_type_id: ticketTypeId,
				quantity: 1,
				name: 'Lifecycle Buyer',
				email,
				idempotency_key: randomUUID(),
				_honeypot: '',
			},
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
		expect( body.status ).toBe( 'payment_required' );
		transactionIds.push( body.transaction_id );
		return {
			visitor,
			transactionId: body.transaction_id,
			token: new URL( body.checkout_url ).searchParams.get( 'token' ),
			signupId: await signupFor( email ),
		};
	}

	async function retry( visitor, transactionId, token ) {
		const res = await visitor.post(
			'/wp-json/fair-events/v1/get-tickets/retry-payment',
			{ data: { transaction_id: transactionId, token } }
		);
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
		transactionIds.push( body.transaction_id );
		return {
			transactionId: body.transaction_id,
			token: new URL( body.checkout_url ).searchParams.get( 'token' ),
		};
	}

	async function state() {
		return lifecycle( 'state', { signupIds, transactionIds } );
	}

	function settle( transactionId, status, extra = {} ) {
		return lifecycle( 'settle', { transactionId, status, ...extra } );
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		const title = `Lifecycle cutover ${ run }`;
		const { typeIds } = await createTicketedEvent(
			requestSender( api, adminHeaders ),
			{
				title: title,
				date: { start_date: '2035-11-19' },
				tickets: {
					capacity: undefined,
					activities: undefined,
					types: [ { name: 'Standard', price: 20 } ],
				},
				track: {
					post: ( id ) => {
						eventId = id;
					},
					eventDate: ( id ) => {
						eventDateId = id;
					},
				},
			}
		);
		ticketTypeId = typeIds[ 0 ];

		expect( ( await lifecycle( 'clear' ) ).cutover ).toBe( false );
	} );

	test.afterAll( async () => {
		await lifecycle( 'restore' ).catch( () => {} );
		await lifecycle( 'cleanup', { signupIds, transactionIds } ).catch(
			() => {}
		);
		for ( const id of signupIds ) {
			await api.delete( `/wp-json/fair-events/v1/get-tickets/${ id }`, {
				headers: adminHeaders,
			} );
		}
		for ( const id of participantIds ) {
			await api.delete(
				`/wp-json/fair-audience/v1/participants/${ id }`,
				{ headers: adminHeaders }
			);
		}
		if ( eventId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ eventId }?force=true`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
	} );

	let late;

	test( 'a checkout records its attempt before the buyer pays', async () => {
		late = await checkout( `lifecycle-late-${ run }@example.test` );

		const after = await state();
		expect( after.transactions[ late.transactionId ].links ).toEqual( [
			{
				signup_id: String( late.signupId ),
				role: 'charge',
				allocated_amount: '20.00',
				attribution: 'live',
			},
		] );
		// Written by the request itself; nothing is left for the shadow writer.
		expect(
			after.transactions[ late.transactionId ].transaction_work
		).toBeNull();
		expect( after.signups[ late.signupId ].signup.status ).toBe(
			'pending_payment'
		);
	} );

	test( 'a late payment for a superseded attempt confirms the purchase once, and every paid attempt counts', async () => {
		const failed = await settle( late.transactionId, 'failed' );
		expect( failed.announcements ).toEqual( {
			confirmed: 0,
			failed: 1,
			applied: 0,
		} );

		const second = await retry(
			late.visitor,
			late.transactionId,
			late.token
		);
		await late.visitor.dispose();
		let after = await state();
		expect( after.transactions[ second.transactionId ].links ).toEqual( [
			expect.objectContaining( {
				signup_id: String( late.signupId ),
				role: 'charge',
				attribution: 'live',
			} ),
		] );
		expect( after.signups[ late.signupId ].signup ).toMatchObject( {
			status: 'pending_payment',
			transaction_id: String( second.transactionId ),
		} );

		// The first attempt is paid after all, although the purchase moved on.
		const paid = await settle( late.transactionId, 'paid' );
		expect( paid.announcements.confirmed ).toBe( 1 );
		after = await state();
		expect( after.signups[ late.signupId ].signup.status ).toBe(
			'confirmed'
		);
		expect( after.signups[ late.signupId ].confirmation_work ).toBeNull();

		// A replayed notification confirms nothing twice.
		expect(
			( await settle( late.transactionId, 'paid' ) ).announcements
		).toEqual( { confirmed: 0, failed: 0, applied: 0 } );

		// The retry is paid too: both are money received, and reported.
		expect(
			( await settle( second.transactionId, 'paid' ) ).announcements
				.confirmed
		).toBe( 0 );
		after = await state();
		expect( after.signups[ late.signupId ].multiple_paid_attempts ).toEqual(
			{
				status: 'open',
				detail: {
					role: 'charge',
					transaction_ids: [
						late.transactionId,
						second.transactionId,
					].sort( ( a, b ) => a - b ),
				},
			}
		);
		expect( after.transactions[ late.transactionId ].links ).toHaveLength(
			1
		);
		expect( after.transactions[ second.transactionId ].links ).toHaveLength(
			1
		);

		// A delayed failure never undoes the confirmation.
		const delayed = await settle( second.transactionId, 'failed' );
		expect( delayed.announcements.failed ).toBe( 0 );
		expect( ( await state() ).signups[ late.signupId ].signup.status ).toBe(
			'confirmed'
		);
	} );

	test( 'a delayed failure of an older attempt leaves the newer one alone, and cancelling releases it', async () => {
		const buyer = await checkout(
			`lifecycle-cancel-${ run }@example.test`
		);
		await settle( buyer.transactionId, 'failed' );
		const second = await retry(
			buyer.visitor,
			buyer.transactionId,
			buyer.token
		);

		const delayed = await settle( buyer.transactionId, 'failed' );
		expect( delayed.announcements.failed ).toBe( 0 );
		expect(
			( await state() ).signups[ buyer.signupId ].signup
		).toMatchObject( {
			status: 'pending_payment',
			transaction_id: String( second.transactionId ),
		} );

		// Cancelling syncs the payment first; the provider still has it open.
		await lifecycle( 'mollie-status', { status: 'open' } );
		let cancel;
		try {
			cancel = await buyer.visitor.post(
				'/wp-json/fair-events/v1/get-tickets/cancel-payment',
				{
					data: {
						transaction_id: second.transactionId,
						token: second.token,
					},
				}
			);
		} finally {
			await lifecycle( 'mollie-status' );
		}
		const cancelBody = await cancel.json();
		await buyer.visitor.dispose();
		expect( cancel.status(), JSON.stringify( cancelBody ) ).toBe( 200 );
		expect( cancelBody ).toEqual( { success: true } );
		const released = ( await state() ).signups[ buyer.signupId ].signup;
		expect( released.status ).toBe( 'failed' );
		expect( released.payment_expires_at ).toBeNull();
	} );

	test( 'concurrent paid notifications confirm the purchase once', async () => {
		const buyer = await checkout(
			`lifecycle-concurrent-${ run }@example.test`
		);
		await buyer.visitor.dispose();

		const { results } = await lifecycle( 'parallel', {
			runs: [ 0, 0, 0 ].map( () => ( {
				action: 'settle',
				data: { transactionId: buyer.transactionId, status: 'paid' },
			} ) ),
		} );
		expect(
			results.reduce(
				( sum, result ) => sum + result.announcements.confirmed,
				0
			)
		).toBe( 1 );
		const after = ( await state() ).signups[ buyer.signupId ];
		expect( after.signup.status ).toBe( 'confirmed' );
		expect( after.confirmation_work ).toBeNull();
	} );

	test( 'a confirmation interrupted before it was announced is finished by the retry cron', async () => {
		const buyer = await checkout(
			`lifecycle-interrupted-${ run }@example.test`
		);
		await buyer.visitor.dispose();

		const interrupted = await settle( buyer.transactionId, 'paid', {
			throwOnConfirmed: true,
		} );
		expect( interrupted.threw ).toBe( true );
		let after = ( await state() ).signups[ buyer.signupId ];
		expect( after.signup.status ).toBe( 'confirmed' );
		expect( after.confirmation_work ).toMatchObject( {
			kind: 'confirmation',
		} );

		// A replay doesn't drop the pending announcement.
		await settle( buyer.transactionId, 'paid' );
		expect(
			( await state() ).signups[ buyer.signupId ].confirmation_work
		).not.toBeNull();

		const due = await lifecycle( 'due' );
		expect( due.announcements.confirmed ).toBe( 1 );
		after = ( await state() ).signups[ buyer.signupId ];
		expect( after.confirmation_work ).toBeNull();

		// Finished work stays finished.
		expect( ( await lifecycle( 'due' ) ).announcements.confirmed ).toBe(
			0
		);
	} );
} );

/**
 * Fair Events takes ticket payments itself while Fair Payments Connector is
 * inactive, on the same records and webhook URL (#2739).
 */
test.describe.serial( 'Payment lifecycle without the Connector', () => {
	test.describe.configure( { timeout: 240 * 1000 } );

	let api;
	let event;
	let completed;
	let pending;
	let restoreSettings;
	const signupIds = [];
	const transactionIds = [];
	const legacySales = [];
	const run = Date.now();

	const alerts = ( action, data ) =>
		runScriptAsync( 'sale-alerts-fixture.php', 'E2E_SALE_ALERTS', [
			action,
			JSON.stringify( data ),
		] );

	async function steerRefunds( data ) {
		const res = await api.post( '/wp-json/fair-e2e/v1/ticket-refunds', {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok() ).toBeTruthy();
	}

	async function read( path ) {
		const res = await api.get( `/wp-json/${ path }`, {
			headers: adminHeaders,
		} );
		expect( res.status(), path ).toBe( 200 );
		return res.json();
	}

	const signups = () =>
		read( `fair-events/v1/get-tickets?event_date=${ event.eventDateId }` );

	const mailTo = ( email ) =>
		read( `fair-e2e/v1/captured-mail?to=${ encodeURIComponent( email ) }` );

	// A paid checkout by a new buyer, which stays pending.
	async function checkout( name ) {
		const email = `standalone-${ name }-${ run }@example.test`;
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
			data: {
				event_date_id: event.eventDateId,
				ticket_type_id: event.typeIds[ 0 ],
				quantity: 1,
				name: 'Standalone Buyer',
				email,
				idempotency_key: randomUUID(),
				_honeypot: '',
			},
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
		expect( body.status ).toBe( 'payment_required' );
		transactionIds.push( body.transaction_id );
		const [ stored ] = await storedTransactions( [ body.transaction_id ] );
		expect( stored.status ).toBe( 'pending_payment' );
		return {
			email,
			visitor,
			transactionId: body.transaction_id,
			paymentId: stored.mollie_payment_id,
			// The double's checkout sends the buyer straight back.
			returnUrl: body.checkout_url,
			token: new URL( body.checkout_url ).searchParams.get( 'token' ),
		};
	}

	async function expectConfirmedOnce( sale ) {
		const bought = ( await signups() ).filter(
			( row ) => row.email === sale.email
		);
		expect( bought ).toHaveLength( 1 );
		expect( bought[ 0 ].status ).toBe( 'confirmed' );
		expect( bought[ 0 ].tickets ).toHaveLength( 1 );
		expect( Number( bought[ 0 ].transaction_id ) ).toBe(
			sale.transactionId
		);
		expect( await mailTo( sale.email ) ).toHaveLength( 1 );
		signupIds.push( Number( bought[ 0 ].id ) );
		return bought[ 0 ];
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		event = await createTicketedEvent( requestSender( api, adminHeaders ), {
			title: `Standalone payments ${ run }`,
			date: { start_date: '2035-11-20' },
			tickets: { types: [ { name: 'Standard', price: 20 } ] },
		} );
		restoreSettings = await setConnectionSettings( false );
		await setConnector( false );
		await takeMollieRequests( api );
	} );

	test.afterAll( async () => {
		await setPaymentMode( api, 'test' );
		await setConnector( true );
		await restoreSettings?.();
		for ( const sale of legacySales ) {
			await alerts( 'legacy-cleanup', sale );
		}
		await lifecycle( 'cleanup', { signupIds, transactionIds } );
		for ( const id of signupIds ) {
			await api.delete( `/wp-json/fair-events/v1/get-tickets/${ id }`, {
				headers: adminHeaders,
			} );
		}
		await api.delete(
			`/wp-json/wp/v2/fair_event/${ event.eventId }?force=true`,
			{ headers: adminHeaders }
		);
		await api.dispose();
	} );

	test( 'a purchase is confirmed once, however often and wherever its payment is reported', async () => {
		completed = await checkout( 'completed' );
		const [ create ] = await takeMollieRequests( api );
		expect( create ).toMatchObject( {
			method: 'POST',
			path: '/v2/payments',
			testmode: true,
		} );
		expect( create.idempotency_key ).toBeTruthy();

		// The buyer returns while Mollie delivers its notification twice.
		const overlapping = await Promise.all( [
			notify( api, completed.paymentId ),
			completed.visitor.get( completed.returnUrl ),
			completed.visitor.get(
				`/wp-json/fair-events/v1/get-tickets/payment-state?transaction_id=${ completed.transactionId }&token=${ completed.token }`
			),
			notify( api, completed.paymentId ),
		] );
		for ( const response of overlapping ) {
			expect( response.status() ).toBe( 200 );
		}

		// Mollie repeats the notification later.
		const replay = await notify( api, completed.paymentId );
		expect( await replay.json() ).toEqual( {
			success: true,
			status: 'paid',
		} );

		const state = await (
			await completed.visitor.get(
				`/wp-json/fair-events/v1/get-tickets/payment-state?transaction_id=${ completed.transactionId }&token=${ completed.token }`
			)
		).json();
		expect( state.lifecycle_status ).toBe( 'confirmed' );
		await completed.visitor.dispose();

		const bought = await expectConfirmedOnce( completed );
		expect( bought.payment_history.payment_information ).toBe(
			'available'
		);
		expect( bought.payment_history.paid_amount ).toBe( 20 );
	} );

	test( 'the webhook takes nothing but a ticket payment of this site', async () => {
		expect( ( await notify( api, 'tr_unknown2739' ) ).status() ).toBe(
			404
		);
		expect( ( await notify( api, 'tr_<script>' ) ).status() ).toBe( 400 );
		expect( ( await notify( api, '' ) ).status() ).toBe( 400 );

		// A Connector payment that isn't for a ticket waits for it.
		const other = await runScriptAsync(
			'seed-callback-transaction.php',
			'E2E_CALLBACK_TX',
			[ 'pending_payment' ]
		);
		transactionIds.push( other.transactionId );
		const [ stored ] = await storedTransactions( [ other.transactionId ] );
		await takeMollieRequests( api );
		expect(
			( await notify( api, stored.mollie_payment_id ) ).status()
		).toBe( 404 );
		expect( await takeMollieRequests( api ) ).toEqual( [] );
		expect(
			( await storedTransactions( [ other.transactionId ] ) )[ 0 ].status
		).toBe( 'pending_payment' );
	} );

	test( 'a payment still open at Mollie keeps its purchase pending', async () => {
		pending = await checkout( 'pending' );
		await pending.visitor.dispose();

		await lifecycle( 'mollie-status', { status: 'open' } );
		try {
			const open = await notify( api, pending.paymentId );
			expect( await open.json() ).toEqual( {
				success: true,
				status: 'open',
			} );
		} finally {
			await lifecycle( 'mollie-status' );
		}
		const [ row ] = ( await signups() ).filter(
			( { email } ) => email === pending.email
		);
		expect( row.status ).toBe( 'pending_payment' );
	} );

	for ( const settings of [ true, false ] ) {
		test( `a test payment stays one after the site goes live, with the connection settings ${
			settings ? 'on' : 'off'
		}`, async () => {
			await setConnectionSettings( settings );
			const sale = await checkout( `mode-${ settings }` );
			await sale.visitor.dispose();
			await setPaymentMode( api, 'live' );
			await steerRefunds( { scopes: 'granted', status: 'refunded' } );
			try {
				expect( ( await notify( api, sale.paymentId ) ).status() ).toBe(
					200
				);
				const bought = await expectConfirmedOnce( sale );
				const refunded = await api.post(
					`/wp-json/fair-events/v1/tickets/${ bought.tickets[ 0 ].id }/refund`,
					{ headers: adminHeaders }
				);
				expect( refunded.status(), await refunded.text() ).toBe( 201 );
				const checked = await api.post(
					`/wp-json/fair-events/v1/ticket-refunds/${
						( await refunded.json() ).id
					}/refresh`,
					{ headers: adminHeaders }
				);
				expect( ( await checked.json() ).status ).toBe( 'refunded' );

				const requests = await takeMollieRequests( api );
				expect( requests.map( ( { method } ) => method ) ).toContain(
					'POST'
				);
				for ( const sent of requests ) {
					expect( sent.testmode, sent.path ).toBe( true );
				}
				const [ stored ] = await storedTransactions( [
					sale.transactionId,
				] );
				expect( stored ).toMatchObject( {
					testmode: '1',
					provider_mode: 'test',
				} );
				const [ listed ] = ( await signups() ).filter(
					( { id } ) => id === bought.id
				);
				expect( listed.payment_history.refunded_amount ).toBe( 20 );
				expect(
					(
						await alerts( 'alerts', {
							transactionIds: [ sale.transactionId ],
						} )
					).modes
				).toEqual( [ 'test' ] );
			} finally {
				await setPaymentMode( api, 'test' );
				await steerRefunds( { reset: true } );
			}
		} );
	}

	test( 'without a connected Mollie account a paid ticket is refused and nothing is kept', async () => {
		const connect = ( connected ) =>
			api.post( '/wp-json/fair-e2e/v1/mollie-connection', {
				headers: adminHeaders,
				data: { connected },
			} );
		const before = ( await signups() ).length;
		expect( ( await connect( false ) ).ok() ).toBeTruthy();
		try {
			const res = await api.post( '/wp-json/fair-events/v1/get-tickets', {
				data: {
					event_date_id: event.eventDateId,
					ticket_type_id: event.typeIds[ 0 ],
					quantity: 1,
					name: 'Refused Buyer',
					email: `standalone-refused-${ run }@example.test`,
					_honeypot: '',
				},
			} );
			expect( res.status() ).toBe( 503 );
			expect( ( await res.json() ).code ).toBe( 'payment_unavailable' );
		} finally {
			await connect( true );
		}
		expect( await signups() ).toHaveLength( before );
	} );

	test( 'a checkout started in live mode is live', async () => {
		await setPaymentMode( api, 'live' );
		try {
			const sale = await checkout( 'live' );
			await sale.visitor.dispose();
			const [ stored ] = await storedTransactions( [
				sale.transactionId,
			] );
			expect( stored ).toMatchObject( {
				testmode: '0',
				provider_mode: 'live',
			} );
			await setPaymentMode( api, 'test' );
			expect( ( await notify( api, sale.paymentId ) ).status() ).toBe(
				200
			);
			await expectConfirmedOnce( sale );
		} finally {
			await setPaymentMode( api, 'test' );
		}
	} );

	test( 'a reactivated Connector finishes the pending payment on the same records', async () => {
		await setConnector( true );
		await takeMollieRequests( api );
		for ( let delivery = 0; delivery < 2; delivery++ ) {
			expect( ( await notify( api, pending.paymentId ) ).status() ).toBe(
				200
			);
		}
		await expectConfirmedOnce( pending );
		await expectConfirmedOnce( completed );
		// The Connector asked Mollie itself.
		expect( await takeMollieRequests( api ) ).toEqual( [] );

		for ( const sale of [ completed, pending ] ) {
			const listed = await read(
				`fair-payments-connector/v1/transactions/${ sale.transactionId }`
			);
			expect( listed ).toMatchObject( {
				id: sale.transactionId,
				mollie_payment_id: sale.paymentId,
				status: 'paid',
			} );
		}
		const { transactions } = await read(
			`fair-payments-connector/v1/transactions?event_date_id=${ event.eventDateId }&per_page=100`
		);
		const ids = transactions.map( ( { id } ) => Number( id ) );
		expect( ids ).toEqual(
			expect.arrayContaining( [
				completed.transactionId,
				pending.transactionId,
			] )
		);
	} );

	test( 'reports read the same with the Connector and without it', async () => {
		for ( const providerMode of [ 'live', undefined ] ) {
			legacySales.push(
				await alerts( 'legacy-sale', {
					eventDateId: event.eventDateId,
					providerMode,
				} )
			);
		}

		const reports = async () => ( {
			statistics: await read(
				`fair-events/v1/event-dates/${ event.eventDateId }/statistics`
			),
			finance: await read(
				`fair-events/v1/event-dates/${ event.eventDateId }/finance-summary`
			),
			history: ( await signups() ).map(
				( { id, payment_history: history } ) => ( { id, history } )
			),
			summaries: await alerts( 'summary', {
				eventDateId: event.eventDateId,
			} ),
			telegram: await alerts( 'alerts', {
				transactionIds: [
					...legacySales.map(
						( { transactionId } ) => transactionId
					),
					completed.transactionId,
					pending.transactionId,
				],
			} ),
		} );

		const before = await reports();
		expect( before.telegram.modes ).toEqual( [
			'production',
			'unknown',
			'test',
			'test',
		] );
		for ( const cadence of [ 'daily', 'weekly' ] ) {
			const { modes, html } = before.summaries[ cadence ];
			expect( modes.unknown.period_revenue.total ).toBe( 15 );
			// The live checkout and the Production record.
			expect( modes.production.period_revenue.total ).toBe( 35 );
			expect( modes.production.total_revenue.total ).toBe( 35 );
			expect( modes.test.period_revenue.total ).toBeGreaterThanOrEqual(
				40
			);
			expect( html ).toContain( 'Unknown payment mode' );
		}
		expect( before.statistics.revenue_state ).toBe( 'available' );

		await setConnector( false );
		expect( await reports() ).toEqual( before );
	} );
} );
