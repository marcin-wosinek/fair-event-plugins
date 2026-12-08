/**
 * Check that the tests site runs the WordPress release `.wp-env.json` pins
 * (#2616), once before the E2E suite and once after it.
 *
 * mu-plugins/fair-e2e-pinned-core.php turns off automatic updates, so a
 * mismatch at setup means a kept site updated itself before that existed,
 * and one at teardown means something updated core during the run. In CI
 * either fails the run; locally it only warns, since a kept site can be
 * reset whenever convenient.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pinnedVersion } from '../../scripts/wordpress-pin.mjs';
import { wpCli } from './wp-cli.js';

const ROOT = fileURLToPath( new URL( '../../', import.meta.url ) );

/** The effective root `core`, resolved the way wp-env does. */
function effectiveCore() {
	if ( process.env.WP_ENV_CORE ) {
		return process.env.WP_ENV_CORE;
	}
	for ( const file of [ '.wp-env.override.json', '.wp-env.json' ] ) {
		try {
			const core = JSON.parse(
				readFileSync( `${ ROOT }${ file }`, 'utf8' )
			)?.core;
			if ( core !== undefined ) {
				return core;
			}
		} catch {
			// Missing or unreadable: try the next file.
		}
	}
	return undefined;
}

/**
 * Compare the loaded core version with the pin.
 *
 * @param {'setup'|'teardown'} when Which end of the run this is.
 */
export function checkCorePin( when ) {
	let expected;
	try {
		expected = pinnedVersion( effectiveCore() );
	} catch {
		// No exact pin (a nightly, a branch): nothing to compare.
		return;
	}
	const loaded = wpCli( 'core version' ).trim();
	if ( loaded === expected ) {
		// eslint-disable-next-line no-console -- run log for CI.
		console.log( `WordPress ${ loaded } matches the pin at ${ when }.` );
		return;
	}
	const message = `The tests site runs WordPress ${ loaded } at ${ when }, but the pin is ${ expected }. Reinstall it with "npx wp-env destroy" and a new start (TESTING.md § WordPress release).`;
	if ( process.env.CI ) {
		throw new Error( message );
	}
	// eslint-disable-next-line no-console -- local warning only.
	console.warn( `Warning: ${ message }` );
}
