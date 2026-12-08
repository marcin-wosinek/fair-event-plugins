/**
 * Test-scoped plugin activation for specs that need a plugin the tests site
 * mounts but does not activate (Fair Calendar Button, Fair Timetable), or
 * need an active plugin turned off.
 *
 * The `pluginState` fixture changes plugins through WP-CLI and records each
 * plugin's status before its first change. Its teardown restores those
 * statuses in reverse order, whatever happened to the test, the browser or
 * the test's own cleanup: it needs no page, attempts every restoration, and
 * fails with all errors together. The fixture has its own timeout, so a test
 * that used up its budget still restores the site for the next spec.
 *
 * Usage:
 *   import { test, expect } from './support/plugin-state.js';
 *   test('…', async ({ page, pluginState }) => {
 *     pluginState.activate('fair-calendar-button');
 *   });
 */

import { test as base, expect } from './fixtures.js';
import { wpCli } from './wp-cli.js';

/** Teardown budget: one WP-CLI call takes a few seconds under wp-env. */
const RESTORE_TIMEOUT = 60_000;

/**
 * Read the status of every installed plugin.
 *
 * @return {Object<string, string>} Status (`active`, `inactive`, …) by slug.
 */
export function pluginStatuses() {
	const plugins = JSON.parse(
		wpCli( 'plugin list --fields=name,status --format=json' )
	);
	return Object.fromEntries(
		plugins.map( ( { name, status } ) => [ name, status ] )
	);
}

/**
 * Set one plugin's status with WP-CLI.
 *
 * @param {string}  plugin Plugin slug.
 * @param {boolean} active Whether the plugin should be active.
 */
function setActive( plugin, active ) {
	wpCli( `plugin ${ active ? 'activate' : 'deactivate' } ${ plugin }` );
}

export const test = base.extend( {
	pluginState: [
		async ( {}, use ) => {
			// Original status of each changed plugin, in order of first change.
			const originals = new Map();

			const change = ( plugin, active ) => {
				if ( ! originals.has( plugin ) ) {
					const status = pluginStatuses()[ plugin ];
					if ( ! status ) {
						throw new Error(
							`Plugin ${ plugin } is not installed`
						);
					}
					originals.set( plugin, status );
				}
				setActive( plugin, active );
			};

			await use( {
				/** @param {string} plugin Plugin slug to activate. */
				activate: ( plugin ) => change( plugin, true ),
				/** @param {string} plugin Plugin slug to deactivate. */
				deactivate: ( plugin ) => change( plugin, false ),
				/**
				 * @param {string} plugin Plugin slug.
				 * @return {string|undefined} Current status from WP-CLI.
				 */
				status: ( plugin ) => pluginStatuses()[ plugin ],
			} );

			// Reverse order: a dependency deactivated after its dependent is
			// restored before it.
			const errors = [];
			for ( const [ plugin, status ] of [ ...originals ].reverse() ) {
				try {
					setActive( plugin, status === 'active' );
				} catch ( err ) {
					errors.push(
						new Error(
							`Restoring ${ plugin } to ${ status } failed: ${ err.message }`
						)
					);
				}
			}
			if ( errors.length ) {
				throw new AggregateError(
					errors,
					errors.map( ( { message } ) => message ).join( '\n' )
				);
			}
		},
		{ timeout: RESTORE_TIMEOUT },
	],
} );

export { expect };
