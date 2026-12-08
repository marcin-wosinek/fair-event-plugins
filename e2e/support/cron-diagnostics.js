/**
 * Run the WP-Cron hooks a user flow scheduled, with diagnostics (#2616).
 *
 * Specs used to flush deferred work with `wp cron event run --due-now`.
 * Since WP-CLI 3.0, that command respects WordPress's `doing_cron` lock: while
 * a web-spawned `wp-cron.php` holds it (up to a minute), the flush prints
 * "A cron event run is already in progress; skipping." to stderr and exits
 * 0, so the queued Meta delivery and Fair Form notification never ran.
 * Running a named hook ignores that lock and executes every scheduled event
 * of that hook through its registered callback with its stored arguments,
 * which is what the specs need: the work the flow queued, not "everything
 * due". Web WP-Cron keeps running as on a real site; a run it takes first
 * only leaves nothing for the named run.
 *
 * Around the run, `runScheduledHooks()` records the scheduled hooks and due
 * times, the CLI, database and web clocks, the loaded core and WP-CLI
 * versions, update locks, the E2E cron switches, and the outbox or mail
 * counts (scripts/cron-flush-diagnostics.php), plus each command's exit
 * status, the hooks it reports executing and its warnings.
 *
 * Every field is allowlisted at collection time: no event arguments, no
 * addresses, message bodies, request payloads or tokens. Command output is
 * reduced to executed hook names, the summary line and WP-CLI/PHP warning
 * and error lines, with addresses and the test access token masked.
 *
 * Each record is attached to the test (HTML report), summarised in the job
 * log as `E2E_CRON_RUN`, and appended to `e2e-results/cron-diagnostics.jsonl`,
 * which CI uploads with the shard's report artifact.
 */

import { execSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from '@playwright/test';
import { runScript } from './wp-cli.js';

const ROOT = fileURLToPath( new URL( '../../', import.meta.url ) );
const RESULTS_DIR = `${ ROOT }e2e-results`;

/** Masks values that must never reach shared CI output. */
function scrub( line ) {
	return line
		.slice( 0, 300 )
		.split( ' ' )
		.map( ( word ) => ( word.includes( '@' ) ? '[email]' : word ) )
		.join( ' ' )
		.replaceAll( 'e2e-meta-access-token', '[token]' );
}

/**
 * Run one named hook and summarise only its allowlisted output.
 *
 * @param {string} hook Cron hook name.
 * @return {object} Exit status, executed hooks, summary and warnings.
 */
function runHook( hook ) {
	const started = Date.now();
	let status = 0;
	let output = '';
	try {
		// stderr is merged into stdout, so WP-CLI warnings are kept too.
		output = execSync(
			`npx wp-env run tests-cli wp cron event run ${ hook } 2>&1`,
			{ cwd: ROOT, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'pipe' ] }
		);
	} catch ( err ) {
		status = typeof err.status === 'number' ? err.status : -1;
		output = `${ err.stdout || '' }\n${ err.stderr || '' }`;
	}
	const lines = output.split( '\n' ).map( ( line ) => line.trim() );
	return {
		hook,
		status,
		duration_ms: Date.now() - started,
		executed: lines
			.map( ( line ) =>
				line.match( /^Executed the cron event '([^']+)'/ )
			)
			.filter( Boolean )
			.map( ( match ) => match[ 1 ] ),
		summary:
			lines
				.filter( ( line ) =>
					/^Success: Executed a total of/.test( line )
				)
				.map( scrub )[ 0 ] || null,
		warnings: lines
			.filter( ( line ) =>
				/^(Warning|Error|PHP (Fatal|Warning|Notice|Deprecated)|Fatal error)/.test(
					line
				)
			)
			.map( scrub )
			.slice( 0, 20 ),
	};
}

/**
 * Read the web container's clock from a response `Date` header.
 *
 * @param {import('@playwright/test').APIRequestContext|undefined} request
 * @return {Promise<string|null>} HTTP date, or null.
 */
async function webClock( request ) {
	if ( ! request ) {
		return null;
	}
	try {
		const response = await request.head( '/wp-json/', {
			failOnStatusCode: false,
		} );
		return response.headers().date || null;
	} catch {
		return null;
	}
}

/**
 * Snapshot cron and delivery state, as one side of a record.
 *
 * @param {number|undefined}                                    transactionId
 * @param {import('@playwright/test').APIRequestContext|undefined} request
 * @return {Promise<object>} Diagnostics, plus `scheduled` hook names.
 */
async function snapshot( transactionId, request ) {
	const state = runScript(
		'cron-flush-diagnostics.php',
		'E2E_CRON_DIAG',
		transactionId ? String( transactionId ) : ''
	);
	return {
		web_date: await webClock( request ),
		scheduled: [
			...new Set( state.cron_events.map( ( event ) => event.hook ) ),
		],
		...state,
	};
}

/**
 * Record cron and delivery state without running anything.
 *
 * @param {object}                                      options
 * @param {number}                                      [options.transactionId] Meta outbox rows to include.
 * @param {import('@playwright/test').APIRequestContext} [options.request]       Request context for the web clock.
 * @return {Promise<object>} The snapshot.
 */
export function cronState( { transactionId, request } = {} ) {
	return snapshot( transactionId, request );
}

/**
 * Run every scheduled event of the given hooks, recording diagnostics
 * before and after. Hooks with nothing scheduled are skipped.
 *
 * @param {string[]}                                    hooks                   Cron hooks the flow queues.
 * @param {object}                                      options
 * @param {string}                                      options.label           Which run in the test this is.
 * @param {number}                                      [options.transactionId] Meta outbox rows to include.
 * @param {import('@playwright/test').APIRequestContext} [options.request]       Request context for the web clock.
 * @return {Promise<object>} The record: `before`, `runs` and `after`.
 */
export async function runScheduledHooks(
	hooks,
	{ label, transactionId, request } = {}
) {
	const before = await snapshot( transactionId, request );
	const runs = hooks
		.filter( ( hook ) => before.scheduled.includes( hook ) )
		.map( runHook );
	const after = await snapshot( transactionId, request );
	const record = { label, hooks, before, runs, after };

	let info = null;
	try {
		info = test.info();
	} catch {
		// Called outside a test: no attachment, the JSONL file still records it.
	}
	if ( info ) {
		record.test = info.titlePath.join( ' › ' );
		record.retry = info.retry;
		await info.attach( `cron-diagnostics-${ label }`, {
			body: JSON.stringify( record, null, 2 ),
			contentType: 'application/json',
		} );
	}

	// A compact line in the job log; the full record is in the artifact.
	// eslint-disable-next-line no-console -- deliberate CI diagnostic output.
	console.log(
		`E2E_CRON_RUN ${ JSON.stringify( {
			label,
			wp_cli: before.wp_cli_version,
			core: [ before.core_version, after.core_version ],
			doing_cron: before.doing_cron,
			runs: runs.map( ( run ) => ( {
				hook: run.hook,
				status: run.status,
				executed: run.executed.length,
				warnings: run.warnings,
			} ) ),
			outbox: after.meta_outbox.map( ( row ) => row.state ),
			mail: [ before.captured_mail, after.captured_mail ],
		} ) }`
	);
	mkdirSync( RESULTS_DIR, { recursive: true } );
	appendFileSync(
		`${ RESULTS_DIR }/cron-diagnostics.jsonl`,
		`${ JSON.stringify( record ) }\n`
	);
	return record;
}
