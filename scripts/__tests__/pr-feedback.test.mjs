import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
	feedbackFigures,
	formatFeedback,
	parseOptions,
} from '../pr-feedback.mjs';

const at = ( minute ) =>
	new Date( Date.UTC( 2026, 11, 28, 10, minute ) ).toISOString();
const job = ( name, created, started, completed, conclusion = 'success' ) => ( {
	name,
	created_at: at( created ),
	started_at: at( started ),
	completed_at: at( completed ),
	conclusion,
} );
const run = ( created, extra = {} ) => ( {
	created_at: at( created ),
	status: 'completed',
	conclusion: 'success',
	run_attempt: 1,
	...extra,
} );

test( 'figures span all workflows and keep queueing apart from dependencies', () => {
	const figures = feedbackFigures(
		[ run( 1 ), run( 0 ) ],
		[
			job( 'Select suites', 1, 3, 4 ),
			// Created when its dependency finished: 1 minute queued, not 4.
			job( 'API / API shard 1/2', 4, 5, 15 ),
			job( 'API / API shard 2/2', 4, 5, 25 ),
			job( 'E2E / E2E shard 1/1', 4, 4, 10 ),
			job( 'Repository validation', 0, 0, 7 ),
			job( 'Create Release PR', 30, 30, 30, 'skipped' ),
		]
	);
	assert.deepEqual( figures, {
		complete: true,
		failed: 0,
		reruns: 0,
		apiShards: 2,
		e2eShards: 1,
		feedback: 25,
		last: 'API / API shard 2/2',
		runnerMinutes: 44,
		queueTotal: 4,
		queueMax: 2,
	} );
} );

test( 'failed, unfinished and rerun workflows are visible in the table', () => {
	const jobs = [ job( 'API / API shard 1/1', 0, 0, 10 ) ];
	const row = ( pr, runs ) => ( {
		pr,
		head: 'a'.repeat( 40 ),
		tree: 'b'.repeat( 40 ),
		figures: feedbackFigures( runs, jobs ),
	} );
	const table = formatFeedback( [
		row( '1', [ run( 0 ) ] ),
		row( '2', [
			run( 0, { conclusion: 'failure', run_attempt: 2 } ),
			run( 0, { conclusion: null, status: 'in_progress' } ),
		] ),
	] );
	assert.match( table, /#1 .* \| success \| 10\.0 \|/ );
	assert.match( table, /#2 .* \| unfinished, 2 not successful, 1 rerun \|/ );
	assert.throws( () => feedbackFigures( [ run( 0 ) ], [] ), /No finished/ );
} );

test( 'options accept only PR numbers', () => {
	assert.deepEqual( parseOptions( [ '--pr=1', '--pr=22' ] ), [ '1', '22' ] );
	assert.throws( () => parseOptions( [] ), /Usage/ );
	assert.throws( () => parseOptions( [ '--pr=x' ] ), /Usage/ );
} );

test( 'the API shard count is set once, in integration-tests.yml', () => {
	const read = ( name ) =>
		readFileSync(
			new URL( `../../.github/workflows/${ name }`, import.meta.url ),
			'utf8'
		);
	assert.equal(
		read( 'integration-tests.yml' ).match( /API_SHARDS: /g ).length,
		1
	);
	assert.doesNotMatch(
		read( 'api-tests.yml' ),
		/--total=\d|shard \}\}\/\d|-of-\d|shard: \[/
	);
} );
