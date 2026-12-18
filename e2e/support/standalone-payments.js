/**
 * Ticket payments with Fair Payments Connector switched off and on (#2739),
 * shared by the payment lifecycle and ticket refund API specs.
 */

import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { ADMIN_BASIC_AUTH_HEADERS as headers, wpCliAsync } from './wp-cli.js';

const CONNECTOR = 'fair-payments-connector';
const FEATURES = 'fair_events_features';

/**
 * Switch the Connector on or off.
 *
 * @param {boolean} active Whether it should be active.
 */
export async function setConnector( active ) {
	await wpCliAsync( [
		'plugin',
		active ? 'activate' : 'deactivate',
		CONNECTOR,
	] );
}

/**
 * Turn Fair Events' Mollie connection settings on or off.
 *
 * @param {boolean} enabled Whether the `mollie-connection` feature is on.
 * @return {Promise<Function>} Puts the stored features back.
 */
export async function setConnectionSettings( enabled ) {
	const read = async () =>
		JSON.parse(
			(
				await wpCliAsync( [
					'eval',
					`echo 'FEATURES:' . wp_json_encode( get_option( '${ FEATURES }', null ) );`,
				] )
			).match( /FEATURES:(.*)/ )[ 1 ]
		);
	const write = ( value ) =>
		null === value
			? wpCliAsync( [ 'option', 'delete', FEATURES ] )
			: wpCliAsync( [
					'option',
					'update',
					FEATURES,
					JSON.stringify( value ),
					'--format=json',
				] );

	const stored = await read();
	await write( { ...stored, 'mollie-connection': enabled } );
	return () => write( stored );
}

/**
 * Deliver Mollie's notification about a payment.
 *
 * @param {Object} api       Playwright request context.
 * @param {string} paymentId Mollie payment ID.
 * @return {Promise<Object>} Response.
 */
export function notify( api, paymentId ) {
	return api.post( '/wp-json/fair-payments-connector/v1/webhook', {
		form: { id: paymentId },
	} );
}

/**
 * The stored transactions, in order, whichever plugin is active.
 *
 * @param {number[]} ids Transaction IDs.
 * @return {Promise<Object[]>} Rows.
 */
export async function storedTransactions( ids ) {
	const list = ids.map( Number ).join( ',' );
	const stdout = await wpCliAsync( [
		'eval',
		`global $wpdb; echo 'TRANSACTIONS:' . wp_json_encode( $wpdb->get_results( "SELECT id, mollie_payment_id, status, testmode, provider_mode, application_fee FROM {$wpdb->prefix}fair_payment_transactions WHERE id IN (${ list }) ORDER BY id" ) );`,
	] );
	return JSON.parse( stdout.match( /TRANSACTIONS:(.*)/ )[ 1 ] );
}

/**
 * Requests Fair Events sent to Mollie itself since the last call, which
 * are then forgotten.
 *
 * @param {Object} api Playwright request context.
 * @return {Promise<Object[]>} method, path, testmode and idempotency_key.
 */
export async function takeMollieRequests( api ) {
	const route = '/wp-json/fair-e2e/v1/mollie-wp-http';
	const listed = await api.get( route, { headers } );
	expect( listed.ok() ).toBeTruthy();
	const requests = await listed.json();
	expect( ( await api.delete( route, { headers } ) ).ok() ).toBeTruthy();
	return requests;
}

/**
 * Switch the site's payment mode.
 *
 * @param {Object} api  Playwright request context.
 * @param {string} mode 'live' or 'test'.
 */
export async function setPaymentMode( api, mode ) {
	const res = await api.post( '/wp-json/fair-e2e/v1/payment-mode', {
		headers,
		data: { mode },
	} );
	expect( ( await res.json() ).mode ).toBe( mode );
}

/**
 * Start a paid ticket checkout for a new buyer through the public route.
 * The purchase stays pending until Mollie's notification arrives.
 *
 * @param {Object} visitor           Playwright request context of the buyer.
 * @param {Object} sale              Purchase.
 * @param {number} sale.eventDateId  Event date ID.
 * @param {number} sale.ticketTypeId Ticket type ID.
 * @param {string} sale.email        Buyer email.
 * @param {string} sale.name         Buyer name.
 * @return {Promise<Object>} email, transactionId, paymentId, returnUrl (the
 *                           double's checkout sends the buyer straight back
 *                           there) and token.
 */
export async function buyTicket(
	visitor,
	{ eventDateId, ticketTypeId, email, name }
) {
	const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
		data: {
			event_date_id: eventDateId,
			ticket_type_id: ticketTypeId,
			quantity: 1,
			name,
			email,
			idempotency_key: randomUUID(),
			_honeypot: '',
		},
	} );
	const body = await res.json();
	expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
	expect( body.status ).toBe( 'payment_required' );
	const [ stored ] = await storedTransactions( [ body.transaction_id ] );
	expect( stored.status ).toBe( 'pending_payment' );
	return {
		email,
		transactionId: body.transaction_id,
		paymentId: stored.mollie_payment_id,
		returnUrl: body.checkout_url,
		token: new URL( body.checkout_url ).searchParams.get( 'token' ),
	};
}

/**
 * Expect the buyer's single purchase of an event date to be confirmed once:
 * one ticket, paid by the sale's transaction, and one confirmation email.
 *
 * @param {Object} api         Playwright request context.
 * @param {number} eventDateId Event date ID.
 * @param {Object} sale        As `buyTicket` returns it.
 * @return {Promise<Object>} The purchase as get-tickets lists it.
 */
export async function expectConfirmedOnce( api, eventDateId, sale ) {
	const read = async ( path ) => {
		const res = await api.get( `/wp-json/${ path }`, { headers } );
		expect( res.status(), path ).toBe( 200 );
		return res.json();
	};
	const bought = (
		await read( `fair-events/v1/get-tickets?event_date=${ eventDateId }` )
	).filter( ( row ) => row.email === sale.email );
	expect( bought ).toHaveLength( 1 );
	expect( bought[ 0 ].status ).toBe( 'confirmed' );
	expect( bought[ 0 ].tickets ).toHaveLength( 1 );
	expect( Number( bought[ 0 ].transaction_id ) ).toBe( sale.transactionId );
	expect(
		await read(
			`fair-e2e/v1/captured-mail?to=${ encodeURIComponent( sale.email ) }`
		)
	).toHaveLength( 1 );
	return bought[ 0 ];
}
