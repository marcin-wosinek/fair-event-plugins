/**
 * Weekly event feeds for the Fair Audience specs, through
 * `mu-plugins/scripts/weekly-feeds-fixture.php`.
 *
 * `seed` creates feeds A–D with their weekly email configurations, after
 * recording the site-wide notification options seeding changes. `cleanup`
 * removes the feeds, configurations and the given participants with their
 * captured mail, then fails if any of that mail is left or the
 * configuration index does not read back as it was. The bulk email summary
 * is derived from the configurations and recomputed by the fixture, so it
 * is put back to its earlier value and read back. `cleanup` does nothing
 * before a successful seed, so a teardown can always call it.
 *
 * Usage:
 *   const weekly = weeklyFeeds();
 *   test.beforeAll(async () => {
 *     ({ feeds } = await weekly.seed(suffix));
 *   });
 *   test.afterAll(() => weekly.cleanup([email]));
 */

import { optionSnapshot, restoreOptions } from './event-fixtures.js';
import { runScriptAsync } from './wp-cli.js';

const SCRIPT = 'weekly-feeds-fixture.php';
const MARKER = 'E2E_WEEKLY_FEEDS';

const INDEX_OPTION = 'fair_events_notification_configurations';
const SUMMARY_OPTION = 'fair_events_notification_bulk_email';

/**
 * Run one fixture step.
 *
 * @param {...string} args Step and its arguments.
 * @return {Promise<Object>} The step's output.
 */
export function weeklyFeedsFixture( ...args ) {
	return runScriptAsync( SCRIPT, MARKER, args );
}

/**
 * Track one seed of weekly feeds and clean it up.
 *
 * @return {Object} `seed(suffix)` and `cleanup(emails)`.
 */
export function weeklyFeeds() {
	let seeded = null;
	let before = null;

	return {
		/**
		 * @param {string} suffix Unique suffix for feed names and slugs.
		 * @return {Promise<{feeds: Object, configurations: Object}>} IDs by key.
		 */
		async seed( suffix ) {
			before = optionSnapshot( [ INDEX_OPTION, SUMMARY_OPTION ] );
			seeded = await weeklyFeedsFixture( 'seed', suffix );
			return seeded;
		},

		/**
		 * @param {string[]} emails Participant addresses to remove with their mail.
		 */
		async cleanup( emails = [] ) {
			if ( ! seeded ) {
				return;
			}
			const { feeds, configurations } = seeded;
			seeded = null;
			const result = await weeklyFeedsFixture(
				'cleanup',
				Object.values( feeds ).join( ',' ),
				Object.values( configurations ).join( ',' ),
				emails.join( ',' )
			);
			if ( result.mail_left !== 0 ) {
				throw new Error(
					`${ result.mail_left } captured messages to the fixture addresses are left`
				);
			}
			// The fixture saves the index even when it held no entry before.
			const index = ( snapshot ) =>
				JSON.stringify( snapshot[ INDEX_OPTION ] ?? [] );
			const after = optionSnapshot( [ INDEX_OPTION ] );
			if ( index( after ) !== index( before ) ) {
				throw new Error(
					`Weekly feed cleanup left ${ INDEX_OPTION } as ${ index( after ) }, was ${ index( before ) }`
				);
			}
			restoreOptions( { [ SUMMARY_OPTION ]: before[ SUMMARY_OPTION ] } );
		},
	};
}
