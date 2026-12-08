/**
 * Run the payment-history-findings.php fixture (seed, set-transactions,
 * state, cleanup) on the tests site and parse its output. Shared by the
 * payment history reconciliation E2E and API specs.
 *
 * It runs asynchronously: a blocking WP-CLI call would stall the Playwright
 * request contexts those specs keep open.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * @param {string} action Fixture action.
 * @param {Object} [data] JSON argument.
 * @return {Promise<Object>} The `E2E_PAYMENT_FINDINGS` payload.
 */
export async function paymentHistoryFindings( action, data = {} ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[
			'wp-env',
			'run',
			'tests-cli',
			'wp',
			'eval-file',
			'wp-content/mu-plugins/scripts/payment-history-findings.php',
			action,
			JSON.stringify( data ),
		],
		{
			cwd: new URL( '../../', import.meta.url ),
			encoding: 'utf8',
			maxBuffer: 16 * 1024 * 1024,
		}
	);
	const match = stdout.match( /E2E_PAYMENT_FINDINGS:(\{.*\})/ );
	if ( ! match ) {
		throw new Error(
			`Expected E2E_PAYMENT_FINDINGS output, got:\n${ stdout }`
		);
	}
	return JSON.parse( match[ 1 ] );
}
