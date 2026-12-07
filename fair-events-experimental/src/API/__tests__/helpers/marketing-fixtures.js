/**
 * Shared fixtures of the marketing asset API specs (#2396, #2430): WP-CLI
 * on the tests instance, Basic Auth headers, the bundle switch and the
 * teardown (#2538).
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
export const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
export const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

export const EVENT_DATES_PATH = '/wp-json/fair-events/v1/event-dates';
export const FEATURES_OPTION = 'fair_events_experimental_features';

export const basic = ( user, password ) => ( {
	Authorization:
		'Basic ' +
		Buffer.from( `${ user }:${ password }` ).toString( 'base64' ),
} );
export const adminHeaders = basic( ADMIN_USER, ADMIN_PASSWORD );

export const assetsPath = ( id ) =>
	`${ EVENT_DATES_PATH }/${ id }/marketing-assets`;

/**
 * Run WP-CLI on the tests instance without blocking the event loop.
 *
 * @param {...string} args WP-CLI arguments.
 * @return {Promise<string>} Standard output.
 */
export async function wp( ...args ) {
	return runWp( args );
}

/**
 * Run WP-CLI on the tests instance.
 *
 * @param {string[]} args    WP-CLI arguments.
 * @param {Object}   options Extra `execFile` options, e.g. `timeout`.
 * @return {Promise<string>} Standard output.
 */
export async function runWp( args, options = {} ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[ 'wp-env', 'run', 'tests-cli', 'wp', ...args ],
		{
			cwd: new URL( '../../../../../', import.meta.url ),
			encoding: 'utf8',
			...options,
		}
	);
	return stdout;
}

/**
 * Evaluate PHP and parse the JSON it echoes after `JSON:`.
 *
 * @param {string} php PHP code.
 * @return {Promise<*>} Parsed value.
 */
export async function evalJson( php ) {
	const out = await wp( 'eval', php );
	return JSON.parse( out.slice( out.indexOf( 'JSON:' ) + 5 ).trim() );
}

/**
 * Store the experimental bundles. Omitted keys keep their stored value.
 *
 * @param {Object} bundles Bundle → enabled.
 * @return {Promise<string>} WP-CLI output.
 */
export const setBundles = ( bundles ) =>
	wp(
		'option',
		'update',
		FEATURES_OPTION,
		JSON.stringify( bundles ),
		'--format=json'
	);

/** Time limit of the specs' `afterAll` hooks, which run the teardown. */
export const CLEANUP_HOOK_TIMEOUT_MS = 45_000;

/**
 * Deadline of the teardown's WP-CLI process: shorter than the hook limit,
 * so a stalled teardown reports its step instead of a hook timeout.
 */
export const CLEANUP_TIMEOUT_MS = 35_000;

const CLEANUP_SCRIPT =
	'wp-content/mu-plugins/scripts/marketing-fixtures-cleanup.php';

/**
 * Positive integer IDs, deduplicated; anything else (e.g. the ID of a
 * fixture whose creation failed) is skipped.
 *
 * @param {Array} list Tracked IDs.
 * @return {number[]} IDs.
 */
export const validIds = ( list = [] ) => [
	...new Set(
		list.map( Number ).filter( ( id ) => Number.isInteger( id ) && id > 0 )
	),
];

/**
 * Remove the records a marketing spec created and turn the
 * `marketing-assets` and `team-members` bundles off, in one WP-CLI run
 * (see `e2e/mu-plugins/scripts/marketing-fixtures-cleanup.php`). Request
 * contexts are disposed of whatever happens.
 *
 * @param {Object}   fixtures
 * @param {Array}    [fixtures.eventDateIds]  Event dates, occurrences included.
 * @param {Array}    [fixtures.postIds]       Posts.
 * @param {Array}    [fixtures.attachmentIds] Attachments, some maybe gone.
 * @param {Array}    [fixtures.memberIds]     Team member profiles.
 * @param {Array}    [fixtures.userIds]       Users.
 * @param {Object[]} [fixtures.contexts]      Request contexts to dispose of.
 * @return {Promise<void>} Rejects naming every failed step.
 */
export async function cleanupMarketingFixtures( {
	eventDateIds,
	postIds,
	attachmentIds,
	memberIds,
	userIds,
	contexts = [],
} = {} ) {
	const args = Object.entries( {
		event_dates: eventDateIds,
		posts: postIds,
		attachments: attachmentIds,
		members: memberIds,
		users: userIds,
	} )
		.map( ( [ key, list ] ) => [ key, validIds( list ) ] )
		.filter( ( [ , ids ] ) => ids.length )
		.map( ( [ key, ids ] ) => `${ key }=${ ids.join( ',' ) }` );

	let out;
	let failure;
	try {
		out = await runWp( [ 'eval-file', CLEANUP_SCRIPT, ...args ], {
			timeout: CLEANUP_TIMEOUT_MS,
		} );
	} catch ( error ) {
		failure = error;
		out = error.stdout || '';
	} finally {
		await Promise.all(
			contexts
				.filter( Boolean )
				.map( ( context ) => context.dispose().catch( () => {} ) )
		);
	}

	const result = out.match( /E2E_MARKETING_CLEANUP:(.*)/ );
	if ( ! result ) {
		const steps = [ ...out.matchAll( /E2E_MARKETING_CLEANUP_STEP:(.*)/g ) ];
		const step = steps.length
			? steps[ steps.length - 1 ][ 1 ]
			: 'before the first step';
		const reason = failure?.killed
			? `timed out after ${ CLEANUP_TIMEOUT_MS / 1000 } s`
			: 'failed';
		throw new Error(
			`Marketing fixture cleanup ${ reason } at "${ step }": ${
				failure?.stderr || failure?.message || out
			}`
		);
	}

	const { errors } = JSON.parse( result[ 1 ] );
	if ( errors.length ) {
		throw new Error(
			`Marketing fixture cleanup failed:\n${ errors
				.map(
					( { step, id, message } ) =>
						`- ${ step }${ null === id ? '' : ` ${ id }` }: ${ message }`
				)
				.join( '\n' ) }`
		);
	}
}
