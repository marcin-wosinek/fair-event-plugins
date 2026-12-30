/**
 * Helpers for the mailing request API specs (#2950).
 */

import { wpCli } from './signup-fixtures.js';

/**
 * Run one action of e2e/mu-plugins/scripts/mailing-requests-fixture.php.
 *
 * @param {...string} args Action and its arguments.
 * @return {Promise<Object>} The action's result.
 */
export async function mailingRequests( ...args ) {
	const stdout = await wpCli(
		'eval-file',
		'wp-content/mu-plugins/scripts/mailing-requests-fixture.php',
		...args
	);
	const match = stdout.match( /E2E_MAILING_REQUESTS:(\{.*\})/ );
	if ( ! match ) {
		throw new Error(
			`Expected E2E_MAILING_REQUESTS in output:\n${ stdout }`
		);
	}
	return JSON.parse( match[ 1 ] );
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
