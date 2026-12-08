/**
 * Track the WordPress records and options a spec creates or changes, and
 * remove or restore them through WP-CLI when the test ends, whether it
 * passed or failed and whatever state the browser is in.
 *
 * Only the tracked IDs are deleted and only the named options restored, so
 * other specs' data and earlier site settings survive a run.
 *
 * Usage, test-scoped (cleanup after each test):
 *   import { test, expect } from './support/fixture-records.js';
 *   test('…', async ({ page, records }) => {
 *     records.keepOptions(['fair_events_organizer']);
 *     const created = records.post(await apiFetch(page, { … }));
 *   });
 *
 * For records shared by several tests, create a tracker with
 * `recordTracker()` and call its `cleanup()` from `afterAll`.
 */

import { test as base, expect } from '@playwright/test';
import { runScript } from './wp-cli.js';

const SCRIPT = 'fixture-records.php';

/**
 * Encode a payload for the shell: base64 of its JSON.
 *
 * @param {*} payload JSON-serializable value.
 * @return {string} Base64 string.
 */
function encode( payload ) {
	return Buffer.from( JSON.stringify( payload ) ).toString( 'base64' );
}

/**
 * Read the current state of options, for restoring them later.
 *
 * @param {string[]} names Option names.
 * @return {Object} Name → { exists, value }.
 */
export function readOptions( names ) {
	return runScript( SCRIPT, 'E2E_OPTIONS', `options ${ encode( names ) }` );
}

/**
 * Create an empty tracker.
 *
 * Each tracking method takes a REST response (or a bare ID) and returns it,
 * so it can wrap the call that created the record.
 *
 * @return {Object} Tracking methods and cleanup().
 */
export function recordTracker() {
	let records = emptyRecords();

	const idOf = ( record ) =>
		'object' === typeof record && null !== record
			? Number( record.id )
			: Number( record );
	const add = ( key ) => ( record ) => {
		records[ key ].push( idOf( record ) );
		return record;
	};

	return {
		/** Event date (its tickets and generated occurrences go too). */
		eventDate: add( 'eventDates' ),
		/** Any post type: page, fair_event, wp_block (pattern). */
		post: add( 'posts' ),
		/** WordPress user, whose content is reassigned to user 1. */
		user: add( 'users' ),
		/** Fair Events venue. */
		venue: add( 'venues' ),

		/**
		 * Track a term.
		 *
		 * @param {Object|number} record   Term or term ID.
		 * @param {string}        taxonomy Taxonomy, `category` by default.
		 * @return {Object|number} The record passed.
		 */
		term( record, taxonomy = 'category' ) {
			records.terms.push( { taxonomy, id: idOf( record ) } );
			return record;
		},

		/**
		 * Remember options as they are now; cleanup puts them back, or
		 * deletes the ones that did not exist. An option is read once, so
		 * the first state seen is the one restored.
		 *
		 * @param {string[]} names Option names.
		 * @return {Object} Name → { exists, value } as first read.
		 */
		keepOptions( names ) {
			const unread = names.filter(
				( name ) => ! ( name in records.options )
			);
			if ( unread.length ) {
				Object.assign( records.options, readOptions( unread ) );
			}
			return Object.fromEntries(
				names.map( ( name ) => [ name, records.options[ name ] ] )
			);
		},

		/**
		 * Delete every tracked record and restore the kept options, then
		 * start over empty.
		 *
		 * @return {Object} Counts per record kind.
		 */
		cleanup() {
			const pending = records;
			records = emptyRecords();
			const tracked =
				Object.keys( pending.options ).length ||
				[ 'eventDates', 'posts', 'terms', 'users', 'venues' ].some(
					( key ) => pending[ key ].length
				);
			return tracked
				? runScript(
						SCRIPT,
						'E2E_CLEANUP',
						`cleanup ${ encode( pending ) }`
					)
				: {};
		},
	};
}

function emptyRecords() {
	return {
		eventDates: [],
		posts: [],
		terms: [],
		users: [],
		venues: [],
		options: {},
	};
}

export const test = base.extend( {
	/**
	 * Test-scoped tracker, cleaned up after the test.
	 *
	 * @param {Object}   _   Unused fixtures bag.
	 * @param {Function} use Playwright fixture callback.
	 */
	records: async ( {}, use ) => {
		const tracker = recordTracker();
		await use( tracker );
		tracker.cleanup();
	},
} );

export { expect };
