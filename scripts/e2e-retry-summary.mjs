#!/usr/bin/env node
/* eslint-disable no-console */

/**
 * Summarize the E2E tests that needed a retry in a run.
 *
 * CI retries failed tests, so a test that fails its first attempt and passes
 * on the retry leaves the run green. This reads the shard JSON reports the
 * Playwright config writes (e2e-results/results.json in each
 * playwright-report-shard-N-of-T-attempt-A artifact), keeps the latest attempt
 * of each shard, and lists every recovered ("flaky") test with the error of
 * its first attempt. It only reports: it never fails the run.
 *
 * Usage: node scripts/e2e-retry-summary.mjs --results=<artifact folder>
 */

import { appendFile, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Pick the latest attempt's folder for each shard.
 *
 * @param {string[]} folders Artifact folder names.
 * @return {Map<string, string>} Folder by `N/T` shard key.
 */
export function latestShardFolders( folders ) {
	const latest = new Map();
	for ( const folder of folders ) {
		const match =
			/^playwright-report-shard-(\d+)-of-(\d+)-attempt-(\d+)$/.exec(
				folder
			);
		if ( ! match ) {
			continue;
		}
		const key = `${ match[ 1 ] }/${ match[ 2 ] }`;
		const attempt = Number( match[ 3 ] );
		if ( attempt > ( latest.get( key )?.attempt ?? 0 ) ) {
			latest.set( key, { folder, attempt } );
		}
	}
	return new Map(
		[ ...latest ].map( ( [ key, { folder } ] ) => [ key, folder ] )
	);
}

/**
 * First line of the error a failed attempt reported, without color codes.
 *
 * @param {Object} result One Playwright test result.
 * @return {string} A short message, or an empty string.
 */
function firstError( result ) {
	const message =
		result.error?.message ?? result.errors?.[ 0 ]?.message ?? '';
	// eslint-disable-next-line no-control-regex
	const plain = message.replace( /\u001b\[[0-9;]*m/g, '' );
	return (
		plain
			.split( '\n' )
			.find( ( line ) => line.trim() )
			?.trim() ?? ''
	);
}

/**
 * Find the tests that failed an attempt and passed a later one.
 *
 * @param {Object} report Parsed `--reporter=json` output.
 * @return {{title: string, retries: number, error: string}[]} Recovered tests.
 */
export function collectRecovered( report ) {
	const recovered = [];
	const walk = ( suite, titles ) => {
		const path = suite.title ? [ ...titles, suite.title ] : titles;
		for ( const spec of suite.specs ?? [] ) {
			for ( const test of spec.tests ?? [] ) {
				if ( test.status !== 'flaky' ) {
					continue;
				}
				const results = test.results ?? [];
				const failed = results.find(
					( result ) =>
						result.status !== 'passed' &&
						result.status !== 'skipped'
				);
				recovered.push( {
					title: [ ...path, spec.title ].join( ' › ' ),
					retries: results.filter( ( result ) => result.retry > 0 )
						.length,
					error: failed ? firstError( failed ) : '',
				} );
			}
		}
		for ( const child of suite.suites ?? [] ) {
			walk( child, path );
		}
	};
	for ( const suite of report.suites ?? [] ) {
		walk( suite, [] );
	}
	return recovered;
}

/**
 * Render the Markdown summary.
 *
 * @param {Map<string, {title: string, retries: number, error: string}[]>} byShard Recovered tests by shard.
 * @param {string[]} missing Shards without a readable report.
 * @return {string} Markdown.
 */
export function renderSummary( byShard, missing = [] ) {
	const lines = [ '### E2E retry recoveries', '' ];
	const all = [ ...byShard ].flatMap( ( [ shard, tests ] ) =>
		tests.map( ( test ) => ( { shard, ...test } ) )
	);
	if ( all.length ) {
		lines.push(
			`${ all.length } test(s) failed a first attempt and passed on retry. The run is green, but each of these is hiding a first-attempt failure (#2667).`,
			'',
			'| Shard | Test | Retries | First failure |',
			'| --- | --- | --- | --- |'
		);
		for ( const test of all ) {
			const cell = ( text ) => text.replace( /\|/g, '\\|' );
			lines.push(
				`| ${ test.shard } | ${ cell( test.title ) } | ${ test.retries } | ${ cell( test.error ) || 'n/a' } |`
			);
		}
	} else {
		lines.push( 'No test needed a retry.' );
	}
	if ( missing.length ) {
		lines.push(
			'',
			`No readable report for shard(s): ${ missing.join( ', ' ) }.`
		);
	}
	return `${ lines.join( '\n' ) }\n`;
}

async function main() {
	const argument = process.argv.find( ( value ) =>
		value.startsWith( '--results=' )
	);
	if ( ! argument ) {
		throw new Error( 'Pass the artifact folder as --results=<folder>.' );
	}
	const results = argument.slice( '--results='.length );
	const byShard = new Map();
	const missing = [];
	const folders = latestShardFolders( await readdir( results ) );
	for ( const [ shard, folder ] of [ ...folders ].sort( ( [ a ], [ b ] ) =>
		a.localeCompare( b, undefined, { numeric: true } )
	) ) {
		try {
			const report = JSON.parse(
				await readFile(
					join( results, folder, 'e2e-results', 'results.json' ),
					'utf8'
				)
			);
			byShard.set( shard, collectRecovered( report ) );
		} catch {
			missing.push( shard );
		}
	}
	const summary = renderSummary( byShard, missing );
	console.log( summary );
	if ( process.env.GITHUB_STEP_SUMMARY ) {
		await appendFile( process.env.GITHUB_STEP_SUMMARY, summary );
	}
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) {
	main().catch( ( error ) => {
		// A summary problem must never fail the run it describes.
		console.error( `E2E retry summary unavailable: ${ error.message }` );
	} );
}
