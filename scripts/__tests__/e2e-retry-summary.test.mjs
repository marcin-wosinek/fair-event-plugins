import assert from 'node:assert/strict';
import test from 'node:test';

import {
	collectRecovered,
	latestShardFolders,
	renderSummary,
} from '../e2e-retry-summary.mjs';

const report = {
	suites: [
		{
			title: 'a.spec.js',
			specs: [
				{
					title: 'steady',
					tests: [
						{
							status: 'expected',
							results: [ { status: 'passed', retry: 0 } ],
						},
					],
				},
			],
			suites: [
				{
					title: 'group',
					specs: [
						{
							title: 'recovers',
							tests: [
								{
									status: 'flaky',
									results: [
										{
											status: 'failed',
											retry: 0,
											error: {
												message:
													'\u001b[31mfirst | line\u001b[39m\nmore',
											},
										},
										{ status: 'passed', retry: 1 },
									],
								},
							],
						},
						{
							title: 'broken',
							tests: [
								{
									status: 'unexpected',
									results: [ { status: 'failed', retry: 0 } ],
								},
							],
						},
					],
				},
			],
		},
	],
};

test( 'collectRecovered lists only tests that recovered on retry', () => {
	assert.deepEqual( collectRecovered( report ), [
		{
			title: 'a.spec.js › group › recovers',
			retries: 1,
			error: 'first | line',
		},
	] );
} );

test( 'latestShardFolders keeps the latest attempt of each shard', () => {
	const latest = latestShardFolders( [
		'playwright-report-shard-1-of-4-attempt-1',
		'playwright-report-shard-1-of-4-attempt-2',
		'playwright-report-shard-2-of-4-attempt-1',
		'wp-env-prepare-e2e-shard-1-of-4-attempt-1',
	] );
	assert.deepEqual( Object.fromEntries( latest ), {
		'1/4': 'playwright-report-shard-1-of-4-attempt-2',
		'2/4': 'playwright-report-shard-2-of-4-attempt-1',
	} );
} );

test( 'renderSummary escapes table cells and names missing shards', () => {
	const text = renderSummary(
		new Map( [
			[ '1/4', collectRecovered( report ) ],
			[ '2/4', [] ],
		] ),
		[ '3/4' ]
	);
	assert.match( text, /1 test\(s\) failed a first attempt/ );
	assert.match( text, /first \\\| line/ );
	assert.match( text, /shard\(s\): 3\/4/ );
	assert.match(
		renderSummary( new Map( [ [ '1/4', [] ] ] ) ),
		/No test needed a retry/
	);
} );
