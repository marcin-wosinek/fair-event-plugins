/**
 * Snapshot and teardown of the API specs that create fixtures and change
 * settings (#2553): one WP-CLI run each, through
 * `e2e/mu-plugins/scripts/api-spec-teardown.php`, whatever the number of
 * tracked records. Follows the marketing specs' teardown (#2538).
 */

import { CLEANUP_TIMEOUT_MS, runWp, validIds } from './marketing-fixtures.js';

/** Time limit of the specs' `afterAll` hooks, which run the teardown. */
export const TEARDOWN_HOOK_TIMEOUT_MS = 45_000;

const SCRIPT = 'wp-content/mu-plugins/scripts/api-spec-teardown.php';
const encode = ( payload ) =>
	Buffer.from( JSON.stringify( payload ) ).toString( 'base64' );

/**
 * Read the state a spec is about to change, before its first mutation.
 * Keep the result in memory only: it can hold secrets.
 *
 * @param {Object}   what
 * @param {string[]} [what.options]    Option names.
 * @param {string[]} [what.transients] Transient names.
 * @param {Object[]} [what.userMeta]   `{ login, key }` pairs.
 * @param {Object}   [what.cron]       `{ hook, keys }`.
 * @param {Object}   [what.deliveries] `{ table_suffix }`.
 * @return {Promise<Object>} Snapshot, passed back to `teardownSpec`.
 */
export async function snapshotSpecState( {
	options,
	transients,
	userMeta,
	cron,
	deliveries,
} ) {
	const out = await runWp( [
		'eval-file',
		SCRIPT,
		'snapshot',
		encode( {
			options,
			transients,
			user_meta: userMeta,
			cron,
			deliveries,
		} ),
	] );
	const match = out.match( /E2E_API_SPEC_SNAPSHOT:(.*)/ );
	if ( ! match ) {
		throw new Error( 'Spec state snapshot failed.' );
	}
	return JSON.parse( match[ 1 ] );
}

/**
 * Remove the records a spec tracked and restore what it changed, in one
 * WP-CLI run. Request contexts are disposed of whatever happens.
 *
 * @param {Object}   fixtures
 * @param {string}   fixtures.label        Spec name for failure messages.
 * @param {Array}    [fixtures.eventDateIds] Event dates, occurrences included.
 * @param {Array}    [fixtures.postIds]    Posts.
 * @param {Array}    [fixtures.signupIds]  Signup rows.
 * @param {Array}    [fixtures.userIds]    Users, reassigned to user 1.
 * @param {Object}   [fixtures.options]    Option → `{ exists, value?, autoload? }`.
 * @param {Object}   [fixtures.snapshot]   `snapshotSpecState()` result.
 * @param {Object}   [fixtures.cron]       `{ hook, removeKeys, restoreKeys }`.
 * @param {Object}   [fixtures.deliveries] `{ table_suffix, config_ids, providers }`.
 * @param {Object[]} [fixtures.contexts]   Request contexts to dispose of.
 * @return {Promise<void>} Rejects naming every failed step.
 */
export async function teardownSpec( {
	label,
	eventDateIds,
	postIds,
	signupIds,
	userIds,
	options = {},
	snapshot = {},
	cron,
	deliveries,
	contexts = [],
} ) {
	const restore = { ...options };
	for ( const [ name, state ] of Object.entries( snapshot.options || {} ) ) {
		restore[ name ] = state;
	}
	const payload = {
		event_dates: validIds( eventDateIds ),
		posts: validIds( postIds ),
		signups: validIds( signupIds ),
		users: validIds( userIds ),
		options: restore,
		transients: snapshot.transients,
		user_meta: snapshot.user_meta,
	};
	if ( cron ) {
		payload.cron = {
			hook: cron.hook,
			remove_keys: [ ...new Set( cron.removeKeys ) ],
			restore_keys: cron.restoreKeys,
			restore: snapshot.cron?.restore || [],
		};
	}
	if ( deliveries ) {
		payload.deliveries = {
			...deliveries,
			after_id: snapshot.deliveries?.after_id ?? 0,
		};
	}

	let out;
	let failure;
	const started = Date.now();
	try {
		out = await runWp(
			[ 'eval-file', SCRIPT, 'teardown', encode( payload ) ],
			{ timeout: CLEANUP_TIMEOUT_MS }
		);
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
	if ( process.env.FAIR_E2E_TEARDOWN_STATS ) {
		// eslint-disable-next-line no-console
		console.log(
			`TEARDOWN_STATS ${ label } ${ JSON.stringify( {
				ms: Date.now() - started,
				records: payload.event_dates.length + payload.posts.length,
			} ) }`
		);
	}

	const result = out.match( /E2E_API_SPEC_TEARDOWN:(.*)/ );
	if ( ! result ) {
		const steps = [ ...out.matchAll( /E2E_API_SPEC_STEP:(.*)/g ) ];
		const step = steps.length
			? steps[ steps.length - 1 ][ 1 ]
			: 'before the first step';
		const reason = failure?.killed
			? `timed out after ${ CLEANUP_TIMEOUT_MS / 1000 } s`
			: 'failed';
		// The message is not quoted: it could hold an option value.
		throw new Error( `${ label } teardown ${ reason } at "${ step }".` );
	}

	const { errors } = JSON.parse( result[ 1 ] );
	if ( errors.length ) {
		throw new Error(
			`${ label } teardown failed:\n${ errors
				.map(
					( { step, id, message } ) =>
						`- ${ step }${ null === id ? '' : ` ${ id }` }: ${ message }`
				)
				.join( '\n' ) }`
		);
	}
}

/**
 * Option state for a key a spec creates: absent before, so absent after.
 *
 * @param {string[]} names Option names.
 * @return {Object} Option → `{ exists: false }`.
 */
export const absentOptions = ( names ) =>
	Object.fromEntries( names.map( ( name ) => [ name, { exists: false } ] ) );
