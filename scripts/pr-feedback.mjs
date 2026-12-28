#!/usr/bin/env node
/* eslint-disable no-console */

/**
 * Feedback time, runner minutes and queue delays of pull request CI runs,
 * across every Actions workflow of the PR's head revision (#2890):
 *
 *   node scripts/pr-feedback.mjs --pr=<number> [--pr=<number> …]
 *
 * Prints one Markdown row per PR and the medians. scripts/shard-timings.mjs
 * compares the shards of one suite; this covers the whole PR. Needs `gh`.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { median } from './shard-timings.mjs';

const execFileAsync = promisify( execFile );
const REPOSITORY = 'marcin-wosinek/fair-event-plugins';

export function parseOptions( args ) {
	const prs = args.map(
		( argument ) => /^--pr=(\d+)$/.exec( argument )?.[ 1 ]
	);
	if ( ! prs.length || prs.includes( undefined ) ) {
		throw new Error(
			'Usage: pr-feedback.mjs --pr=<number> [--pr=<number> …]'
		);
	}
	return prs;
}

/**
 * Figures of one PR revision, in minutes.
 *
 * Feedback runs from the earliest workflow creation to the last job's end.
 * Runner minutes add up every job. A job is created once the jobs it needs
 * are done, so its queue delay is creation to start: dependency waits are
 * not included. Skipped jobs never used a runner and are left out.
 *
 * Reruns distort all three figures, so `reruns` counts workflows with more
 * than one attempt; exclude such a PR from a benchmark.
 *
 * @param {Object[]} runs Workflow runs (REST API).
 * @param {Object[]} jobs Jobs of all those runs (REST API).
 * @return {Object} Figures.
 */
export function feedbackFigures( runs, jobs ) {
	const minutes = ( from, to ) =>
		( Date.parse( to ) - Date.parse( from ) ) / 60000;
	const ran = jobs.filter(
		( job ) =>
			job.started_at && job.completed_at && job.conclusion !== 'skipped'
	);
	if ( ! ran.length ) {
		throw new Error( 'No finished jobs.' );
	}
	const created = Math.min(
		...runs.map( ( run ) => Date.parse( run.created_at ) )
	);
	const end = Math.max(
		...ran.map( ( job ) => Date.parse( job.completed_at ) )
	);
	const last = ran.find( ( job ) => Date.parse( job.completed_at ) === end );
	const queues = ran.map( ( job ) =>
		Math.max( 0, minutes( job.created_at, job.started_at ) )
	);
	const sum = ( values ) => values.reduce( ( a, b ) => a + b, 0 );
	return {
		complete: runs.every( ( run ) => run.status === 'completed' ),
		failed: runs.filter(
			( run ) => ! [ 'success', 'skipped' ].includes( run.conclusion )
		).length,
		reruns: runs.filter( ( run ) => run.run_attempt > 1 ).length,
		apiShards: ran.filter( ( job ) =>
			/API shard \d+\/\d+$/.test( job.name )
		).length,
		e2eShards: ran.filter( ( job ) =>
			/E2E shard \d+\/\d+$/.test( job.name )
		).length,
		feedback: ( end - created ) / 60000,
		last: last.name,
		runnerMinutes: sum(
			ran.map( ( job ) => minutes( job.started_at, job.completed_at ) )
		),
		queueTotal: sum( queues ),
		queueMax: Math.max( ...queues ),
	};
}

export function formatFeedback( rows ) {
	const middle = ( name ) =>
		median( rows.map( ( { figures } ) => figures[ name ] ) ).toFixed( 1 );
	return [
		'| PR | Head | Tested tree | Shards API/E2E | Result | Feedback | Last job | Runner min | Queue, sum | Queue, longest |',
		'| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
		...rows.map( ( { pr, head, tree, figures } ) => {
			const result = [
				figures.complete ? '' : 'unfinished',
				figures.failed ? `${ figures.failed } not successful` : '',
				figures.reruns ? `${ figures.reruns } rerun` : '',
			]
				.filter( Boolean )
				.join( ', ' );
			return `| #${ pr } | ${ head.slice( 0, 9 ) } | ${ tree.slice( 0, 9 ) } | ${
				figures.apiShards
			}/${ figures.e2eShards } | ${
				result || 'success'
			} | ${ figures.feedback.toFixed( 1 ) } | ${
				figures.last
			} | ${ figures.runnerMinutes.toFixed(
				1
			) } | ${ figures.queueTotal.toFixed(
				1
			) } | ${ figures.queueMax.toFixed( 1 ) } |`;
		} ),
		`| **Median** | | | | | ${ middle( 'feedback' ) } | | ${ middle(
			'runnerMinutes'
		) } | ${ middle( 'queueTotal' ) } | ${ middle( 'queueMax' ) } |`,
	].join( '\n' );
}

async function api( path, list ) {
	const args = [ 'api', `repos/${ REPOSITORY }/${ path }` ];
	const { stdout } = await execFileAsync(
		'gh',
		list ? [ ...args, '--paginate', '--slurp' ] : args,
		{ maxBuffer: 64 * 1024 * 1024 }
	);
	const data = JSON.parse( stdout );
	return list ? data.flatMap( ( page ) => page[ list ] ) : data;
}

async function loadPullRequest( pr ) {
	const { head, merge_commit_sha: merge } = await api( `pulls/${ pr }` );
	// Two benchmark PRs can share a head commit, so the branch is needed too.
	const runs = await api(
		`actions/runs?event=pull_request&head_sha=${
			head.sha
		}&branch=${ encodeURIComponent( head.ref ) }&per_page=100`,
		'workflow_runs'
	);
	const [ { tree }, ...jobs ] = await Promise.all( [
		// The merge commits of a pair differ, but their trees must not.
		api( `git/commits/${ merge }` ),
		...runs.map( ( run ) =>
			api(
				`actions/runs/${ run.id }/jobs?filter=all&per_page=100`,
				'jobs'
			)
		),
	] );
	return {
		pr,
		head: head.sha,
		tree: tree.sha,
		figures: feedbackFigures( runs, jobs.flat() ),
	};
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) {
	try {
		const rows = await Promise.all(
			parseOptions( process.argv.slice( 2 ) ).map( loadPullRequest )
		);
		console.log( formatFeedback( rows ) );
	} catch ( error ) {
		console.error( error.message );
		process.exitCode = 1;
	}
}
