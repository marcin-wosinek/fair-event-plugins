/**
 * Playwright API tests for payments whose creation was never answered
 * (#3071).
 *
 * The Mollie double keeps the payments it creates while the lost-payment
 * fixtures are armed (fair-e2e-lost-payments.php): it lists them like Mollie,
 * ties idempotency keys to one access token, and can lose an answer, the
 * save of a created payment, or a lookup. Whatever is lost, a purchase gets
 * one payment, whichever plugin handles payments.
 */

import { randomUUID } from 'node:crypto';
import { test, expect, request } from '@playwright/test';
import {
	createTicketedEvent,
	requestSender,
	trackInto,
} from '../../../../e2e/support/ticketed-event';
import { setConnector } from '../../../../e2e/support/standalone-payments.js';
import { ADMIN_BASIC_AUTH_HEADERS as adminHeaders } from '../../../../e2e/support/wp-cli.js';
import {
	checkoutState,
	removeCheckoutFixtures,
	takenPlaces,
} from './helpers/checkout-records';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const GET_TICKETS = '/wp-json/fair-events/v1/get-tickets';
const LEDGER = '/wp-json/fair-e2e/v1/lost-payments';

test.describe.serial( 'Lost Mollie answers', () => {
	test.describe.configure( { timeout: 240 * 1000 } );

	let api;
	const postIds = [];
	const eventDateIds = [];
	const visitors = [];

	async function call( method, path, data ) {
		const res = await api[ method ]( path, {
			headers: adminHeaders,
			data,
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return body;
	}

	const arm = ( faults = {} ) => call( 'put', LEDGER, faults );
	const ledger = () => call( 'get', LEDGER );
	const changePayment = ( id, changes ) =>
		call( 'put', `${ LEDGER }/payment`, { id, changes } );
	const stored = ( id ) => call( 'get', `${ LEDGER }/transactions/${ id }` );
	const setKey = ( id, key ) =>
		call( 'put', `${ LEDGER }/transactions/${ id }`, {
			attempt_key: key,
		} );
	const hookCount = ( all, hook, id ) =>
		all.hooks.filter(
			( entry ) => entry.hook === hook && entry.transaction_id === id
		).length;

	async function send( visitor, path, data ) {
		const res = await visitor.post( path, { data } );
		return { status: res.status(), body: await res.json() };
	}

	/**
	 * A new event with one paid ticket type, and a buyer ready to buy it.
	 *
	 * @return {Promise<Object>} eventDateId, and the buyer's requests: buy()
	 *                           repeats one purchase, retry() its payment.
	 */
	async function newSale() {
		const event = await createTicketedEvent(
			requestSender( api, adminHeaders ),
			{
				title: `Lost payment ${ Date.now() } ${ Math.random() }`,
				date: {},
				tickets: {
					capacity: 5,
					types: [ { name: 'Standard', price: 20 } ],
				},
				track: trackInto( postIds, eventDateIds ),
			}
		);
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		visitors.push( visitor );
		const purchase = {
			event_date_id: event.eventDateId,
			ticket_type_id: event.typeIds[ 0 ],
			quantity: 1,
			name: 'Lost Answer',
			email: `lost-${ randomUUID() }@example.test`,
			idempotency_key: randomUUID(),
			_honeypot: '',
		};
		return {
			eventDateId: event.eventDateId,
			buy: () => send( visitor, GET_TICKETS, purchase ),
			retry: ( transactionId, token ) =>
				send( visitor, `${ GET_TICKETS }/retry-payment`, {
					transaction_id: transactionId,
					token,
				} ),
			records: () =>
				checkoutState( api, adminHeaders, event.eventDateId ),
			taken: () =>
				takenPlaces( api, adminHeaders, {
					eventDateId: event.eventDateId,
				} ),
		};
	}

	/**
	 * A sale whose first request left a payment at Mollie that the site
	 * doesn't know about.
	 *
	 * @param {Object} [faults] Faults of the first request.
	 * @return {Promise<Object>} The sale, its transaction ID and payment.
	 */
	async function lostSale( faults = { lose_answers: 1 } ) {
		const sale = await newSale();
		await arm( faults );
		const first = await sale.buy();
		expect( first.status, JSON.stringify( first.body ) ).toBeGreaterThan(
			399
		);
		const { payments } = await ledger();
		expect( payments ).toHaveLength( 1 );
		const transaction = ( await sale.records() ).transactions[ 0 ];
		expect( transaction ).toMatchObject( {
			status: 'draft',
			mollie_payment_id: '',
		} );
		return {
			...sale,
			transactionId: transaction.id,
			payment: payments[ 0 ],
		};
	}

	/**
	 * A sale whose payment failed, and whose retry's answer was lost.
	 *
	 * @return {Promise<Object>} The sale, the failed attempt's ID and token,
	 *                           the retry's transaction ID and its payment.
	 */
	async function lostRetry() {
		const sale = await newSale();
		const first = await sale.buy();
		expect( first.status, JSON.stringify( first.body ) ).toBe( 200 );
		const [ signup ] = ( await sale.records() ).signups;
		await call( 'post', '/wp-json/fair-e2e/v1/ticket-capacity/fail', {
			signup_id: signup.id,
		} );
		const token = new URL( first.body.checkout_url ).searchParams.get(
			'token'
		);
		await arm( { lose_answers: 1 } );
		const lost = await sale.retry( first.body.transaction_id, token );
		expect( lost.status ).toBeGreaterThan( 399 );
		const { payments } = await ledger();
		expect( payments ).toHaveLength( 2 );
		const [ moved ] = ( await sale.records() ).signups;
		expect( moved.transaction_id ).not.toBe( first.body.transaction_id );
		return {
			...sale,
			firstId: first.body.transaction_id,
			token,
			retryId: moved.transaction_id,
			payment: payments[ 1 ],
		};
	}

	/**
	 * Expect a repeated request to lead to the payment created first.
	 *
	 * @param {Object} result        Response.
	 * @param {Object} payment       Payment at Mollie.
	 * @param {number} transactionId Its transaction.
	 * @param {number} [count]       Payments that exist at Mollie in all.
	 */
	async function expectContinued(
		result,
		payment,
		transactionId,
		count = 1
	) {
		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
		expect( result.body ).toMatchObject( {
			status: 'payment_required',
			checkout_url: payment._links.checkout.href,
			transaction_id: transactionId,
		} );
		const all = await ledger();
		expect( all.payments ).toHaveLength( count );
		expect(
			hookCount( all, 'fair_payment_payment_initiated', transactionId )
		).toBe( 1 );
		const transaction = await stored( transactionId );
		expect( transaction.mollie_payment_id ).toBe( payment.id );
		// A sync stores Mollie's own name for an unfinished payment.
		expect( [ 'pending_payment', 'open' ] ).toContain( transaction.status );
	}

	async function expectUnavailable( result, count ) {
		expect( result.status, JSON.stringify( result.body ) ).toBe( 503 );
		expect( result.body.code ).toBe( 'payments_unavailable' );
		expect( ( await ledger() ).payments ).toHaveLength( count );
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.beforeEach( async () => {
		await call( 'delete', LEDGER );
		await arm();
	} );

	test.afterAll( async () => {
		// Several requests per purchase the whole file made.
		test.setTimeout( 120000 );
		await setConnector( true );
		await call( 'delete', LEDGER );
		await Promise.all( visitors.map( ( visitor ) => visitor.dispose() ) );
		await removeCheckoutFixtures(
			api,
			adminHeaders,
			eventDateIds,
			postIds
		);
		await api.dispose();
	} );

	for ( const withConnector of [ true, false ] ) {
		const suffix = withConnector
			? 'with the Connector'
			: 'without the Connector';

		test.describe( suffix, () => {
			test.beforeAll( async () => {
				await setConnector( withConnector );
			} );

			test( `a purchase gets one payment, found without a lookup, ${ suffix }`, async () => {
				const sale = await newSale();
				const first = await sale.buy();
				const again = await sale.buy();
				const all = await ledger();
				expect( all.lookups ).toBe( 0 );
				await expectContinued(
					again,
					all.payments[ 0 ],
					first.body.transaction_id
				);
				expect( again.body ).toEqual( first.body );
			} );

			for ( const [ what, faults ] of [
				[ 'answer', { lose_answers: 1 } ],
				[ 'save', { fail_saves: 1 } ],
			] ) {
				test( `a lost ${ what } is made good by repeating the purchase ${ suffix }`, async () => {
					const sale = await lostSale( faults );
					await expectContinued(
						await sale.buy(),
						sale.payment,
						sale.transactionId
					);
				} );
			}

			test( `a renewed access token doesn't create a second payment ${ suffix }`, async () => {
				const sale = await lostSale();
				await arm( { token: 'renewed' } );
				await expectContinued(
					await sale.buy(),
					sale.payment,
					sale.transactionId
				);
			} );

			test( `nothing is created while Mollie can't be searched ${ suffix }`, async () => {
				const sale = await lostSale();
				await arm( { fail_lookups: 1, token: 'renewed' } );
				await expectUnavailable( await sale.buy(), 1 );
				await expectContinued(
					await sale.buy(),
					sale.payment,
					sale.transactionId
				);
			} );

			test( `a refused payment leaves nothing to look for ${ suffix }`, async () => {
				const sale = await newSale();
				await arm( { refuse_creates: 1 } );
				expect( ( await sale.buy() ).status ).toBeGreaterThan( 399 );
				const [ { id } ] = ( await sale.records() ).transactions;
				expect( ( await stored( id ) ).provider_attempt_key ).toBe(
					''
				);
				expect( ( await sale.buy() ).status ).toBe( 200 );
				const all = await ledger();
				expect( all.payments ).toHaveLength( 1 );
				expect( all.lookups ).toBe( 0 );
			} );

			test( `another site's payment is never taken over ${ suffix }`, async () => {
				const sale = await lostSale();
				await changePayment( sale.payment.id, {
					metadata: { attempt_ref: 'f'.repeat( 64 ) },
				} );
				await arm( { token: 'renewed' } );
				const again = await sale.buy();
				const { payments } = await ledger();
				expect( payments ).toHaveLength( 2 );
				await expectContinued(
					again,
					payments[ 1 ],
					sale.transactionId,
					2
				);
			} );

			test( `a payment with other terms is never taken over ${ suffix }`, async () => {
				const sale = await lostSale();
				for ( const changes of [
					{ mode: 'live' },
					{ mode: 'test', amount: { value: '19.00' } },
					{ amount: { value: '20.00', currency: 'USD' } },
				] ) {
					await changePayment( sale.payment.id, changes );
					await expectUnavailable( await sale.buy(), 1 );
				}
				await changePayment( sale.payment.id, {
					amount: { currency: 'EUR' },
				} );
				await expectContinued(
					await sale.buy(),
					sale.payment,
					sale.transactionId
				);
			} );

			test( `a purchase from before the update is looked up first ${ suffix }`, async () => {
				const sale = await lostSale();
				await setKey( sale.transactionId, 'unknown' );
				await changePayment( sale.payment.id, {
					metadata: { attempt_ref: null },
					redirectUrl: sale.payment.redirectUrl.replace(
						/^https?:\/\/[^/]+/,
						'https://copy.example.test'
					),
				} );
				await expectUnavailable( await sale.buy(), 1 );
				await changePayment( sale.payment.id, {
					redirectUrl: sale.payment.redirectUrl,
				} );
				await expectContinued(
					await sale.buy(),
					sale.payment,
					sale.transactionId
				);

				// One Mollie never heard of is started as usual.
				await call( 'delete', LEDGER );
				await arm( { refuse_creates: 1 } );
				const other = await newSale();
				await other.buy();
				const [ { id } ] = ( await other.records() ).transactions;
				await setKey( id, 'unknown' );
				expect( ( await other.buy() ).status ).toBe( 200 );
				const all = await ledger();
				expect( all.payments ).toHaveLength( 1 );
				expect( all.lookups ).toBe( 1 );
			} );

			test( `a payment found paid confirms the purchase once ${ suffix }`, async () => {
				const sale = await lostSale();
				await changePayment( sale.payment.id, { status: 'paid' } );
				for ( let repeat = 0; repeat < 2; repeat++ ) {
					const result = await sale.buy();
					expect( result.status, JSON.stringify( result.body ) ).toBe(
						200
					);
					expect( result.body.status ).toBe( 'confirmed' );
				}
				const all = await ledger();
				expect( all.payments ).toHaveLength( 1 );
				for ( const hook of [
					'fair_payment_payment_initiated',
					'fair_payment_paid',
				] ) {
					expect( hookCount( all, hook, sale.transactionId ) ).toBe(
						1
					);
				}
				const { signups } = await sale.records();
				expect( signups ).toHaveLength( 1 );
				expect( signups[ 0 ].status ).toBe( 'confirmed' );
				expect( await sale.taken() ).toBe( 1 );
			} );

			test( `a payment found failed ends the purchase ${ suffix }`, async () => {
				const sale = await lostSale();
				await changePayment( sale.payment.id, { status: 'failed' } );
				const result = await sale.buy();
				expect( result.status ).toBe( 409 );
				expect( result.body.code ).toBe( 'checkout_closed' );
				expect( ( await ledger() ).payments ).toHaveLength( 1 );
				expect( await sale.taken() ).toBe( 0 );
			} );

			test( `two simultaneous repeats share one payment ${ suffix }`, async () => {
				const sale = await newSale();
				await arm( { refuse_creates: 1 } );
				await sale.buy();
				await arm( { create_delay_ms: 1500 } );
				const results = await Promise.all( [ sale.buy(), sale.buy() ] );
				const { payments } = await ledger();
				expect( payments ).toHaveLength( 1 );
				for ( const { status, body } of results ) {
					expect( status, JSON.stringify( body ) ).toBe( 200 );
					expect( body.checkout_url ).toBe(
						payments[ 0 ]._links.checkout.href
					);
				}
			} );

			test( `a lost retry is continued by retrying again ${ suffix }`, async () => {
				const sale = await lostRetry();
				await arm( { token: 'renewed' } );
				await expectContinued(
					await sale.retry( sale.firstId, sale.token ),
					sale.payment,
					sale.retryId,
					2
				);
				// Still open: the same checkout again.
				await expectContinued(
					await sale.retry( sale.firstId, sale.token ),
					sale.payment,
					sale.retryId,
					2
				);
				expect( await sale.taken() ).toBe( 1 );
			} );

			test( `a lost retry is continued by repeating the purchase ${ suffix }`, async () => {
				const sale = await lostRetry();
				await expectContinued(
					await sale.buy(),
					sale.payment,
					sale.retryId,
					2
				);
			} );

			test( `a lost retry found paid is confirmed ${ suffix }`, async () => {
				const sale = await lostRetry();
				await changePayment( sale.payment.id, { status: 'paid' } );
				for ( let repeat = 0; repeat < 2; repeat++ ) {
					const result = await sale.retry( sale.firstId, sale.token );
					expect( result.status, JSON.stringify( result.body ) ).toBe(
						200
					);
					expect( result.body ).toMatchObject( {
						status: 'confirmed',
						state: 'confirmed',
						lifecycle_status: 'confirmed',
						transaction_id: sale.retryId,
					} );
				}
				const all = await ledger();
				expect( all.payments ).toHaveLength( 2 );
				expect(
					hookCount( all, 'fair_payment_paid', sale.retryId )
				).toBe( 1 );
			} );

			test( `a lost retry found failed gives way to a new payment ${ suffix }`, async () => {
				const sale = await lostRetry();
				await changePayment( sale.payment.id, { status: 'failed' } );
				const result = await sale.retry( sale.firstId, sale.token );
				const { payments } = await ledger();
				expect( payments ).toHaveLength( 3 );
				expect( result.body.transaction_id ).not.toBe( sale.retryId );
				await expectContinued(
					result,
					payments[ 2 ],
					result.body.transaction_id,
					3
				);
			} );

			test( `two simultaneous retries share one payment ${ suffix }`, async () => {
				const sale = await newSale();
				const first = await sale.buy();
				const [ signup ] = ( await sale.records() ).signups;
				await call(
					'post',
					'/wp-json/fair-e2e/v1/ticket-capacity/fail',
					{ signup_id: signup.id }
				);
				const token = new URL(
					first.body.checkout_url
				).searchParams.get( 'token' );
				await arm( { create_delay_ms: 1500 } );
				const results = await Promise.all( [
					sale.retry( first.body.transaction_id, token ),
					sale.retry( first.body.transaction_id, token ),
				] );
				const { payments } = await ledger();
				expect( payments ).toHaveLength( 2 );
				for ( const { status, body } of results ) {
					expect( status, JSON.stringify( body ) ).toBe( 200 );
					expect( body.checkout_url ).toBe(
						payments[ 1 ]._links.checkout.href
					);
				}
			} );
		} );
	}

	for ( const before of [ true, false ] ) {
		test( `a payment lost while the Connector was ${
			before ? 'on' : 'off'
		} is found after switching it ${ before ? 'off' : 'on' }`, async () => {
			await setConnector( before );
			const sale = await lostSale();
			await setConnector( ! before );
			await expectContinued(
				await sale.buy(),
				sale.payment,
				sale.transactionId
			);
		} );
	}
} );
