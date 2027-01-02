/**
 * Playwright API tests for the get-tickets return-from-payment routes
 * (#1244): payment-state, retry-payment, cancel-payment.
 *
 * The dev stack this suite runs against has no payment connector configured
 * (same assumption as GetTicketsPaymentUnavailable.api.spec.js), so a real
 * paid/failed transaction can't be produced by driving the actual create/
 * checkout flow here — that's covered by the e2e return-and-retry spec,
 * which runs against a Mollie double. What IS testable at this layer,
 * without any payment provider, is the ownership boundary every one of
 * these routes shares: SignupPaymentSession::get() resolve_transaction_from_request()
 * must 404 — never a more specific error — for any transaction_id it can't
 * verify, so an anonymous caller can't enumerate other visitors' payments.
 *
 * "Cancel and start over" on an owned attempt (#1707) is covered below with
 * attempts seeded through the test-only fair-e2e/v1/payment-attempts routes
 * (e2e/mu-plugins/fair-e2e-payment-attempts.php): a Mollie-backed
 * transaction whose status the Mollie double reports on the forced sync.
 * What a retry creates, and the draft it can leave, start from a purchase
 * made through the public route (#2914).
 */

import { test, expect, request } from '@playwright/test';
import {
	createEventDate,
	createEventPost,
	createTicketedEvent,
	requestSender,
	trackInto,
} from '../../../../e2e/support/ticketed-event';
import {
	checkoutState,
	removeCheckoutFixtures,
} from './helpers/checkout-records';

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

// Astronomically unlikely to collide with a real row in the test DB.
const BOGUS_TRANSACTION_ID = 999999999;

test.describe( 'GetTicketsController — payment-state / retry-payment / cancel-payment', () => {
	let api;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterAll( async () => {
		await api.dispose();
	} );

	test( 'payment-state with no transaction_id and no session cookie 404s', async () => {
		const res = await api.get(
			'/wp-json/fair-events/v1/get-tickets/payment-state'
		);
		expect( res.status() ).toBe( 404 );
		expect( ( await res.json() ).code ).toBe( 'transaction_not_found' );
	} );

	test( 'payment-state with an unknown transaction_id 404s', async () => {
		const res = await api.get(
			'/wp-json/fair-events/v1/get-tickets/payment-state',
			{ params: { transaction_id: BOGUS_TRANSACTION_ID, token: 'wrong' } }
		);
		expect( res.status() ).toBe( 404 );
		expect( ( await res.json() ).code ).toBe( 'transaction_not_found' );
	} );

	test( 'retry-payment requires a transaction_id', async () => {
		const res = await api.post(
			'/wp-json/fair-events/v1/get-tickets/retry-payment',
			{ data: {} }
		);
		expect( res.status() ).toBe( 400 );
	} );

	test( 'retry-payment with an unknown transaction_id 404s, never a more specific error', async () => {
		const res = await api.post(
			'/wp-json/fair-events/v1/get-tickets/retry-payment',
			{ data: { transaction_id: BOGUS_TRANSACTION_ID, token: 'wrong' } }
		);
		expect( res.status() ).toBe( 404 );
		expect( ( await res.json() ).code ).toBe( 'transaction_not_found' );
	} );

	test( 'cancel-payment requires a transaction_id', async () => {
		const res = await api.post(
			'/wp-json/fair-events/v1/get-tickets/cancel-payment',
			{ data: {} }
		);
		expect( res.status() ).toBe( 400 );
	} );

	test( 'cancel-payment with an unknown transaction_id 404s, never a more specific error', async () => {
		const res = await api.post(
			'/wp-json/fair-events/v1/get-tickets/cancel-payment',
			{ data: { transaction_id: BOGUS_TRANSACTION_ID, token: 'wrong' } }
		);
		expect( res.status() ).toBe( 404 );
		expect( ( await res.json() ).code ).toBe( 'transaction_not_found' );
	} );

	test( 'admins get the same 404 as anyone else for an unknown transaction_id', async () => {
		// signup_payment_permissions_check() has no manage_options carve-out
		// (unlike PaymentEndpoint's own status check) — ownership of a
		// get-tickets signup is never an admin concern, so this stays a
		// plain 404 even for an authenticated admin.
		const res = await api.get(
			'/wp-json/fair-events/v1/get-tickets/payment-state',
			{
				headers: adminHeaders,
				params: { transaction_id: BOGUS_TRANSACTION_ID },
			}
		);
		expect( res.status() ).toBe( 404 );
	} );
} );

test.describe( 'GetTicketsController — cancel-payment and retry-payment on an owned attempt', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let eventPostId;
	let eventDateId;
	const transactionIds = [];

	async function setMollieStatus( status ) {
		const res = await api.put( '/wp-json/fair-e2e/v1/mollie-status', {
			headers: adminHeaders,
			data: { status },
		} );
		expect( res.ok() ).toBeTruthy();
	}

	async function seedAttempt( transactionStatus, signupStatuses, source ) {
		const res = await api.post( '/wp-json/fair-e2e/v1/payment-attempts', {
			headers: adminHeaders,
			data: {
				event_date_id: eventDateId,
				transaction_status: transactionStatus,
				signup_statuses: signupStatuses,
				source,
			},
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		transactionIds.push( body.transaction_id );
		return body;
	}

	async function attemptState( transactionId ) {
		const res = await api.get(
			`/wp-json/fair-e2e/v1/payment-attempts/${ transactionId }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return res.json();
	}

	// Each call is a fresh anonymous visitor holding only the callback token.
	async function act( route, attempt ) {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post(
			`/wp-json/fair-events/v1/get-tickets/${ route }`,
			{
				data: {
					transaction_id: attempt.transaction_id,
					token: attempt.token,
				},
			}
		);
		const body = await res.json();
		const clearsSession = res
			.headersArray()
			.some(
				( { name, value } ) =>
					name.toLowerCase() === 'set-cookie' &&
					value.startsWith( 'fair_events_signup_payment=' )
			);
		await visitor.dispose();
		return { status: res.status(), body, clearsSession };
	}

	const cancel = ( attempt ) => act( 'cancel-payment', attempt );
	const retry = ( attempt ) => act( 'retry-payment', attempt );

	/**
	 * Expect a request to be refused without changing the attempt.
	 *
	 * @param {Function} action  cancel or retry.
	 * @param {Object}   attempt Result of seedAttempt().
	 * @param {number}   status  HTTP status.
	 * @param {string}   code    Error code.
	 */
	async function expectRefused( action, attempt, status, code ) {
		const before = await attemptState( attempt.transaction_id );
		const result = await action( attempt );
		expect( result.status, JSON.stringify( result.body ) ).toBe( status );
		expect( result.body.code ).toBe( code );
		expect( result.clearsSession ).toBe( false );
		expect( before.retries ).toBe( 0 );
		expect( await attemptState( attempt.transaction_id ) ).toEqual(
			before
		);
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		const postRes = await createEventPost(
			requestSender( api, adminHeaders ),
			{ title: `Cancel payment ${ Date.now() }` }
		);
		eventPostId = postRes.id;

		const dateBody = await createEventDate(
			requestSender( api, adminHeaders ),
			{
				title: 'Cancel payment',
				start_date: '2035-10-01',
				start_time: '10:00:00',
				end_date: '2035-10-01',
				end_time: '12:00:00',
				link_type: 'post',
			}
		);
		eventDateId = dateBody.id;
	} );

	test.afterEach( async () => {
		// Leave the double reporting "paid" for every other spec's assumption.
		await setMollieStatus( 'paid' );
	} );

	test.afterAll( async () => {
		for ( const transactionId of transactionIds ) {
			await api.delete(
				`/wp-json/fair-e2e/v1/payment-attempts/${ transactionId }`,
				{ headers: adminHeaders }
			);
		}
		if ( eventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{ headers: adminHeaders }
			);
		}
		if ( eventPostId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ eventPostId }?force=true`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
	} );

	for ( const providerStatus of [ 'failed', 'canceled', 'expired' ] ) {
		test( `a payment the provider marked ${ providerStatus } is released and the session cleared`, async () => {
			await setMollieStatus( providerStatus );
			// The payment hook already failed the signup; its hold is still set.
			const attempt = await seedAttempt( providerStatus, [ 'failed' ] );
			expect( attempt.signups[ 0 ].payment_expires_at ).toBeTruthy();

			const result = await cancel( attempt );

			expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
			expect( result.body ).toEqual( { success: true } );
			expect( result.clearsSession ).toBe( true );

			const state = await attemptState( attempt.transaction_id );
			expect( state.signups ).toHaveLength( 1 );
			expect( state.signups[ 0 ].status ).toBe( 'failed' );
			expect( state.signups[ 0 ].payment_expires_at ).toBeNull();

			// The released attempt can no longer be retried.
			const visitor = await request.newContext( { baseURL: BASE_URL } );
			const retry = await visitor.post(
				'/wp-json/fair-events/v1/get-tickets/retry-payment',
				{
					data: {
						transaction_id: attempt.transaction_id,
						token: attempt.token,
					},
				}
			);
			expect( retry.status() ).toBe( 409 );
			await visitor.dispose();

			// Cancelling again is harmless.
			const again = await cancel( attempt );
			expect( again.status ).toBe( 200 );
		} );
	}

	test( 'a payment the provider failed after the card rendered is released', async () => {
		// Locally still open; the provider reports failure on the forced sync.
		await setMollieStatus( 'failed' );
		const attempt = await seedAttempt( 'open', [ 'pending_payment' ] );

		const result = await cancel( attempt );

		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
		expect( result.body ).toEqual( { success: true } );
		const state = await attemptState( attempt.transaction_id );
		expect( state.transaction_status ).toBe( 'failed' );
		expect( state.signups[ 0 ].status ).toBe( 'failed' );
		expect( state.signups[ 0 ].payment_expires_at ).toBeNull();
		expect( state.signups[ 0 ].ticket_statuses ).toEqual( [ 'failed' ] );
	} );

	test( 'every row of a multi-row payment is released together', async () => {
		await setMollieStatus( 'open' );
		const attempt = await seedAttempt( 'open', [
			'pending_payment',
			'pending_payment',
		] );

		const result = await cancel( attempt );

		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
		const state = await attemptState( attempt.transaction_id );
		for ( const signup of state.signups ) {
			expect( signup.status ).toBe( 'failed' );
			expect( signup.payment_expires_at ).toBeNull();
		}
	} );

	test( 'a payment that became paid is confirmed, never cancelled', async () => {
		await setMollieStatus( 'paid' );
		const attempt = await seedAttempt( 'open', [ 'pending_payment' ] );

		const result = await cancel( attempt );

		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
		expect( result.body.lifecycle_status ).toBe( 'confirmed' );
		expect( result.clearsSession ).toBe( true );
		const state = await attemptState( attempt.transaction_id );
		expect( state.transaction_status ).toBe( 'paid' );
		expect( state.signups[ 0 ].status ).toBe( 'confirmed' );
	} );

	test( 'a row confirmed while cancelling keeps the whole payment confirmed', async () => {
		// The paid notification confirmed one row; the provider still
		// reports the payment open to this request.
		await setMollieStatus( 'open' );
		const attempt = await seedAttempt( 'open', [
			'pending_payment',
			'confirmed',
		] );

		const result = await cancel( attempt );

		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
		expect( result.body.state ).toBe( 'confirmed' );
		expect( result.body.lifecycle_status ).toBe( 'confirmed' );
		const state = await attemptState( attempt.transaction_id );
		expect( state.signups.map( ( s ) => s.status ) ).toEqual( [
			'pending_payment',
			'confirmed',
		] );
		expect( state.signups[ 0 ].payment_expires_at ).toBeTruthy();
	} );

	test( 'an unsafe multi-row release changes nothing and can be retried', async () => {
		await setMollieStatus( 'open' );
		const attempt = await seedAttempt( 'open', [
			'pending_payment',
			'cancelled',
		] );

		const result = await cancel( attempt );

		expect( result.status ).toBe( 409 );
		expect( result.body.code ).toBe( 'invalid_cancel_state' );
		expect( result.clearsSession ).toBe( false );
		const state = await attemptState( attempt.transaction_id );
		expect( state.signups.map( ( s ) => s.status ) ).toEqual( [
			'pending_payment',
			'cancelled',
		] );
		expect( state.signups[ 0 ].payment_expires_at ).toBeTruthy();
		expect( state.signups[ 0 ].ticket_statuses ).toEqual( [
			'pending_payment',
		] );

		// The recovery state is intact: the visitor can still act on it.
		const again = await cancel( attempt );
		expect( again.status ).toBe( 409 );
		expect( again.body.code ).toBe( 'invalid_cancel_state' );
	} );

	test( 'a failed payment whose hold expired is not retried', async () => {
		const attempt = await seedAttempt( 'failed', [ 'failed' ] );
		const res = await api.post(
			'/wp-json/fair-e2e/v1/ticket-capacity/lapse',
			{
				headers: adminHeaders,
				data: { signup_id: attempt.signups[ 0 ].id },
			}
		);
		expect( res.ok() ).toBeTruthy();

		await expectRefused( retry, attempt, 409, 'retry_window_expired' );
	} );

	for ( const [ status, signupStatus ] of [
		[ 'paid', 'confirmed' ],
		[ 'pending', 'pending_payment' ],
	] ) {
		test( `a payment known to be ${ status } is not retried`, async () => {
			const attempt = await seedAttempt( status, [ signupStatus ] );
			await expectRefused( retry, attempt, 409, 'invalid_retry_state' );
		} );
	}

	test( 'a transaction from another source is neither retried nor cancelled', async () => {
		const attempt = await seedAttempt(
			'failed',
			[ 'failed' ],
			'another-feature'
		);
		await expectRefused( retry, attempt, 400, 'invalid_retry_source' );
		await expectRefused( cancel, attempt, 400, 'invalid_retry_source' );
	} );

	test( 'an open payment without a checkout URL is not retried while Mollie is unreachable', async () => {
		await setMollieStatus( 'unreachable' );
		const attempt = await seedAttempt( 'open', [ 'pending_payment' ] );
		await expectRefused(
			retry,
			attempt,
			503,
			'payment_status_unavailable'
		);
	} );

	test( 'an open payment is not cancelled while Mollie is unreachable', async () => {
		await setMollieStatus( 'unreachable' );
		const attempt = await seedAttempt( 'open', [ 'pending_payment' ] );
		await expectRefused(
			cancel,
			attempt,
			502,
			'payment_status_unavailable'
		);
	} );
} );

test.describe( 'GetTicketsController — what a retry creates', () => {
	const GET_TICKETS = '/wp-json/fair-events/v1/get-tickets';
	const FBP = 'fb.1.1700000000000.123456789';

	let api;
	const postIds = [];
	const eventDateIds = [];

	async function fixture( path, data, method = 'post' ) {
		const res = await api[ method ]( `/wp-json/fair-e2e/v1/${ path }`, {
			headers: adminHeaders,
			data,
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return body;
	}

	// Each call is a fresh anonymous visitor.
	async function send( path, data ) {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( path, { data } );
		const body = await res.json();
		await visitor.dispose();
		return { status: res.status(), body };
	}

	const records = ( sale ) =>
		checkoutState( api, adminHeaders, sale.eventDateId );

	/**
	 * A paid purchase with an activity, whose payment failed.
	 *
	 * @return {Promise<Object>} eventDateId, email, and the failed attempt's
	 *                           signup and transaction.
	 */
	async function failedSale() {
		const title = `Retry ${ Date.now() } ${ Math.random() }`;
		const event = await createTicketedEvent(
			requestSender( api, adminHeaders ),
			{
				title,
				tickets: {
					types: [ { name: 'Standard', price: 12.5 } ],
					activities: [ { name: 'Workshop', price: 5 } ],
				},
				track: trackInto( postIds, eventDateIds ),
			}
		);
		const sale = {
			eventDateId: event.eventDateId,
			email: `retry-${ Date.now() }-${ Math.random()
				.toString( 36 )
				.slice( 2 ) }@example.test`,
		};
		const bought = await send( GET_TICKETS, {
			event_date_id: event.eventDateId,
			ticket_type_id: event.typeIds[ 0 ],
			ticket_option_ids: [ event.optionIds.Workshop ],
			quantity: 1,
			name: 'Retry Buyer',
			email: sale.email,
			marketing_consent: true,
			meta_fbp: FBP,
			_honeypot: '',
		} );
		expect( bought.status, JSON.stringify( bought.body ) ).toBe( 200 );
		const [ signup ] = ( await records( sale ) ).signups;
		await fixture( 'ticket-capacity/fail', { signup_id: signup.id } );
		const { signups, transactions } = await records( sale );
		expect( transactions[ 0 ].status ).toBe( 'failed' );
		return {
			...sale,
			signup: signups[ 0 ],
			transaction: transactions[ 0 ],
		};
	}

	const act = ( route, { id, access_token: token } ) =>
		send( `${ GET_TICKETS }/${ route }`, { transaction_id: id, token } );

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterEach( async () => {
		await fixture( 'checkout-keys/faults', {}, 'put' );
		await fixture( 'checkout-keys/hooks', { record: false }, 'put' );
	} );

	test.afterAll( async () => {
		await removeCheckoutFixtures(
			api,
			adminHeaders,
			eventDateIds,
			postIds
		);
		await api.dispose();
	} );

	test( 'retrying a failed payment answers with a new transaction for the same purchase', async () => {
		const sale = await failedSale();
		const failed = sale.transaction;
		expect( failed.participant_id ).toBeTruthy();
		expect( failed.metadata.session_charges ).toHaveLength( 1 );

		await fixture( 'checkout-keys/hooks', { record: true }, 'put' );
		const result = await act( 'retry-payment', failed );

		const { signups, transactions } = await records( sale );
		expect( signups ).toEqual( [
			{
				...sale.signup,
				status: 'pending_payment',
				ticket_statuses: [ 'pending_payment' ],
				transaction_id: expect.any( Number ),
			},
		] );
		expect( transactions ).toHaveLength( 1 );
		const [ retried ] = transactions;
		expect( retried.id ).not.toBe( failed.id );

		// The stored amount is a string here, unlike in the checkout's answer.
		expect( result ).toEqual( {
			status: 200,
			body: {
				status: 'payment_required',
				checkout_url: expect.any( String ),
				transaction_id: retried.id,
				amount: '17.50',
				currency: 'EUR',
			},
		} );
		const params = new URL( result.body.checkout_url ).searchParams;
		expect( params.get( 'fair_payment_callback' ) ).toBe( 'true' );
		expect( params.get( 'transaction_id' ) ).toBe( String( retried.id ) );
		expect( params.get( 'token' ) ).toBe( retried.access_token );

		expect( retried ).toEqual( {
			...failed,
			id: retried.id,
			status: 'pending_payment',
			mollie_payment_id: expect.stringMatching( /^tr_/ ),
			access_token: expect.any( String ),
			metadata: {
				source: 'fair-events-get-tickets',
				event_date_id: sale.eventDateId,
				signup_ids: [ sale.signup.id ],
				retry_of_transaction_id: failed.id,
				email: sale.email,
				meta_consent: true,
				meta_fbp: FBP,
				session_charges: failed.metadata.session_charges,
			},
		} );
		expect( retried.access_token ).not.toBe( failed.access_token );
		expect( retried.mollie_payment_id ).not.toBe(
			failed.mollie_payment_id
		);
		expect( retried.line_items ).toEqual( [
			{
				name: expect.any( String ),
				quantity: 1,
				unit_amount: 12.5,
			},
			{
				name: expect.stringContaining( 'Workshop' ),
				quantity: 1,
				unit_amount: 5,
			},
		] );

		// The purchase hook isn't repeated, and the payment starts last.
		expect(
			await fixture( 'checkout-keys/hooks', undefined, 'get' )
		).toEqual( [
			expect.objectContaining( {
				hook: 'transaction_created',
				args: [ retried.id, [ sale.signup.id ] ],
				payment_started: false,
			} ),
		] );
	} );

	test( 'the draft of an unanswered retry is not cancelled', async () => {
		const sale = await failedSale();
		await fixture(
			'checkout-keys/faults',
			{ fail_mollie_creates: 1 },
			'put'
		);
		const lost = await act( 'retry-payment', sale.transaction );
		expect( lost.status ).toBeGreaterThanOrEqual( 400 );

		const before = await records( sale );
		expect( before.transactions ).toHaveLength( 1 );
		const [ draft ] = before.transactions;
		expect( draft ).toMatchObject( {
			status: 'draft',
			mollie_payment_id: '',
		} );
		expect( draft.metadata.retry_of_transaction_id ).toBe(
			sale.transaction.id
		);

		const result = await act( 'cancel-payment', draft );
		expect( result.status ).toBe( 409 );
		expect( result.body.code ).toBe( 'invalid_cancel_state' );
		expect( await records( sale ) ).toEqual( before );
	} );
} );
