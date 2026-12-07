/**
 * Steering for the Mollie refund double
 * (e2e/mu-plugins/fair-e2e-ticket-refunds.php), shared by the ticket and
 * session refund specs.
 */

import { expect } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER } from './wp-cli.js';

export const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

/**
 * Send steering data to the double.
 *
 * @param {Object} request Playwright request context.
 * @param {Object} data    Steering payload (e.g. `{ status: 'refunded' }`).
 */
export async function steer( request, data ) {
	const res = await request.post( '/wp-json/fair-e2e/v1/ticket-refunds', {
		headers: adminHeaders,
		data,
	} );
	expect( res.ok() ).toBeTruthy();
}

/**
 * Reset the double around each test: refund scopes granted, refunds pending
 * until steered, and a clean slate afterwards.
 *
 * @param {Object} test Playwright `test` object.
 */
export function resetRefundDoubleAround( test ) {
	test.beforeEach( async ( { request } ) => {
		await steer( request, {
			reset: true,
			scopes: 'granted',
			status: 'pending',
		} );
	} );

	test.afterEach( async ( { request } ) => {
		await request.post( '/wp-json/fair-e2e/v1/ticket-refunds', {
			headers: adminHeaders,
			data: { reset: true },
		} );
	} );
}
