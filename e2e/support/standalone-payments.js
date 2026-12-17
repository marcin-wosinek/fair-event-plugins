/**
 * Ticket payments with Fair Payments Connector switched off and on (#2739),
 * shared by the payment lifecycle and ticket refund API specs.
 */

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
