/**
 * Helpers for the mailing request and consent log specs (#2950, #2942).
 */

import { runScriptAsync } from './wp-cli.js';

/**
 * Run one action of e2e/mu-plugins/scripts/mailing-requests-fixture.php.
 *
 * @param {...string} args Action and its arguments.
 * @return {Promise<Object>} The action's result.
 */
export function mailingRequests( ...args ) {
	return runScriptAsync(
		'mailing-requests-fixture.php',
		'E2E_MAILING_REQUESTS',
		args
	);
}

/**
 * Addresses of one spec run, remembered for cleanup.
 *
 * @param {string} prefix Address prefix.
 * @return {{ email: Function, cleanup: Function }} Address maker and cleanup.
 */
export function testAddresses( prefix ) {
	const suffix = Date.now();
	const emails = [];
	return {
		email( label ) {
			const address = `${ prefix }-${ label }-${ suffix }@example.test`;
			emails.push( address );
			return address;
		},
		cleanup: () => mailingRequests( 'cleanup', emails.join( ',' ) ),
	};
}
