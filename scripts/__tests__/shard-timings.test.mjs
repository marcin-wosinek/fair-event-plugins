import assert from 'node:assert/strict';
import test from 'node:test';

import {
	aggregateSamples,
	fileSamples,
	formatReport,
	jobSpeeds,
	latestShardFolders,
	median,
	parseOptions,
	otherSuiteJob,
	runFigures,
} from '../shard-timings.mjs';

const at = ( seconds ) =>
	new Date( Date.UTC( 2026, 10, 9, 10, 0, seconds ) ).toISOString();

function result( startSecond, durationSeconds, retry = 0 ) {
	return {
		startTime: at( startSecond ),
		duration: durationSeconds * 1000,
		retry,
	};
}

const report = {
	config: {
		configFile: '/ci/repo/playwright.config.js',
		rootDir: '/ci/repo/e2e',
	},
	stats: { duration: 120000, flaky: 1, unexpected: 0 },
	suites: [
		{
			file: 'clean.spec.js',
			specs: [
				{
					tests: [
						{ status: 'expected', results: [ result( 0, 4 ) ] },
					],
				},
			],
			suites: [
				{
					specs: [
						{
							tests: [
								{
									status: 'skipped',
									results: [ result( 5, 0 ) ],
								},
								{
									status: 'expected',
									results: [ result( 6, 4 ) ],
								},
							],
						},
					],
				},
			],
		},
		{
			file: 'flaky.spec.js',
			specs: [
				{
					tests: [
						{
							status: 'flaky',
							results: [ result( 20, 5 ), result( 30, 5, 1 ) ],
						},
					],
				},
			],
		},
		{
			file: 'unrun.spec.js',
			specs: [ { tests: [ { status: 'skipped', results: [] } ] } ],
		},
	],
};

test( 'a clean file spans its first test start to its last test end', () => {
	const [ clean, flaky, unrun ] = fileSamples( report );
	assert.deepEqual( clean, {
		id: 'e2e/clean.spec.js',
		seconds: 10,
		clean: true,
		retries: 0,
		failures: 0,
	} );
	// Retries and failures are kept visible instead of counting as timings.
	assert.equal( flaky.clean, false );
	assert.equal( flaky.retries, 1 );
	assert.equal( flaky.failures, 1 );
	assert.equal( unrun.clean, false );
} );

test( 'API samples are named by workspace', () => {
	const apiReport = {
		config: {
			configFile: '/ci/repo/fair-form/playwright.config.js',
			rootDir: '/ci/repo/fair-form',
		},
		suites: [
			{
				file: 'src/API/__tests__/A.api.spec.js',
				specs: [
					{
						tests: [
							{ status: 'expected', results: [ result( 0, 2 ) ] },
						],
					},
				],
			},
		],
	};
	assert.equal(
		fileSamples( apiReport, 'fair-form' )[ 0 ].id,
		'fair-form/src/API/__tests__/A.api.spec.js'
	);
} );

test( 'timings are the median of clean samples; excluded ones stay counted', () => {
	const sample = ( id, seconds, clean = true ) => ( { id, seconds, clean } );
	const files = aggregateSamples( [
		[ sample( 'b', 10 ), sample( 'a', 30, false ) ],
		[ sample( 'b', 14 ), sample( 'a', 50, false ) ],
		[ sample( 'b', 99, false ), sample( 'a', 40, false ) ],
	] );
	assert.deepEqual( Object.keys( files ), [ 'a', 'b' ] );
	assert.deepEqual( files.b, { seconds: 12, samples: 2, excluded: 1 } );
	// Never clean: keeps its observed cost, marked with samples: 0.
	assert.deepEqual( files.a, { seconds: 40, samples: 0, excluded: 3 } );
	assert.equal( median( [] ), undefined );
} );

const FILE_SECONDS = { a: 40, b: 30, c: 20, d: 10 };
const job = ( speed, ids ) =>
	[ ...ids ].map( ( id ) => ( {
		id,
		seconds: FILE_SECONDS[ id ] * speed,
		clean: true,
	} ) );

test( 'runner speed is told apart from file duration across assignments', () => {
	// Shard ab always got a slow runner; the second assignment reveals it.
	const jobs = [
		job( 1.2, 'ab' ),
		job( 0.8, 'cd' ),
		job( 1.2, 'ab' ),
		job( 0.8, 'cd' ),
		job( 1, 'ac' ),
		job( 1, 'bd' ),
	];
	const { speeds, linked } = jobSpeeds( jobs );
	assert.equal( linked, true );
	[ 1.2, 0.8, 1.2, 0.8, 1, 1 ].forEach( ( speed, index ) =>
		assert.ok(
			Math.abs( speeds[ index ] - speed ) < 1e-6,
			`job ${ index }: ${ speeds[ index ] }`
		)
	);
} );

test( 'retried samples and empty files do not affect runner speed', () => {
	const { speeds } = jobSpeeds( [
		[
			...job( 1, 'ab' ),
			{ id: 'c', seconds: 900, clean: false },
			{ id: 'd', seconds: 0, clean: true },
		],
		job( 1, 'abcd' ),
	] );
	assert.deepEqual( speeds, [ 1, 1 ] );
} );

test( 'runs sharing one assignment cannot separate speed from duration', () => {
	const { speeds, linked } = jobSpeeds( [
		job( 1.2, 'ab' ),
		job( 0.8, 'cd' ),
		job( 1.2, 'ab' ),
		job( 0.8, 'cd' ),
	] );
	assert.equal( linked, false );
	assert.ok( speeds.every( Number.isFinite ) );
} );

test( 'only the latest attempt of each shard artifact is read', () => {
	assert.deepEqual(
		[
			...latestShardFolders(
				[
					'api-report-shard-2-of-4-attempt-1',
					'api-report-shard-1-of-4-attempt-2',
					'api-report-shard-1-of-4-attempt-1',
					'api-inventory-attempt-1',
				],
				'api'
			),
		],
		[
			[ 1, 'api-report-shard-1-of-4-attempt-2' ],
			[ 2, 'api-report-shard-2-of-4-attempt-1' ],
		]
	);
	assert.deepEqual(
		[
			...latestShardFolders(
				[ 'playwright-report-shard-3-of-4-attempt-1' ],
				'e2e'
			),
		],
		[ [ 3, 'playwright-report-shard-3-of-4-attempt-1' ] ]
	);
} );

test( 'a combined run keeps one suite and the shared preparation', () => {
	const metadata = {
		conclusion: 'success',
		attempt: 1,
		jobs: [
			{
				name: 'Select suites',
				startedAt: at( 0 ),
				completedAt: at( 60 ),
			},
			{
				name: 'Prepare integration build',
				startedAt: at( 60 ),
				completedAt: at( 300 ),
			},
			{
				name: 'API / API shard 1/2',
				startedAt: at( 300 ),
				completedAt: at( 900 ),
			},
			{
				name: 'E2E / E2E shard 1/2',
				startedAt: at( 300 ),
				completedAt: at( 1500 ),
			},
			{ name: 'API Tests', startedAt: at( 900 ), completedAt: at( 960 ) },
			{ name: 'E2E', startedAt: at( 1500 ), completedAt: at( 1560 ) },
		],
	};
	assert.equal(
		otherSuiteJob( { name: 'E2E / E2E shard 1/2' }, 'api' ),
		true
	);
	assert.equal( otherSuiteJob( { name: 'API Tests' }, 'e2e' ), true );
	assert.equal(
		otherSuiteJob( { name: 'Prepare integration build' }, 'e2e' ),
		false
	);

	const api = runFigures( metadata, [ { reports: [] } ], 'api' );
	// From the suite selection to the API status job.
	assert.equal( api.elapsed, 16 );
	// Selection 1 + preparation 4 + shard 10 + status 1.
	assert.equal( api.runnerMinutes, 16 );

	const e2e = runFigures( metadata, [ { reports: [] } ], 'e2e' );
	assert.equal( e2e.elapsed, 26 );
	// Selection 1 + preparation 4 + shard 20 + status 1.
	assert.equal( e2e.criticalPath, 26 );
} );

test( 'run figures exclude queue time and use per-shard test time', () => {
	const metadata = {
		conclusion: 'success',
		attempt: 1,
		jobs: [
			{
				name: 'API shard inventory',
				startedAt: at( 0 ),
				completedAt: at( 60 ),
			},
			{
				name: 'API shard 1/2',
				startedAt: at( 60 ),
				completedAt: at( 660 ),
			},
			{
				name: 'API shard 2/2',
				startedAt: at( 60 ),
				completedAt: at( 360 ),
			},
			{ name: 'API Tests', startedAt: null, completedAt: null },
		],
	};
	const apiShards = [
		{
			reports: [ { report: { stats: { flaky: 2, unexpected: 1 } } } ],
			timings: {
				phases: [
					{ name: 'Build', seconds: 600 },
					{ name: 'API tests: a', seconds: 240 },
					{ name: 'API tests: b', seconds: 120 },
				],
			},
		},
		{
			reports: [],
			timings: { phases: [ { name: 'API tests: a', seconds: 60 } ] },
		},
	];
	const figures = runFigures( metadata, apiShards, 'api' );
	assert.equal( figures.elapsed, 11 );
	assert.equal( figures.runnerMinutes, 16 );
	// Inventory (1) + slowest shard (10); the status job never started.
	assert.equal( figures.criticalPath, 11 );
	assert.deepEqual( figures.shardMinutes, [ 6, 1 ] );
	assert.equal( figures.gap, 5 );
	assert.equal( figures.flaky, 2 );
	assert.equal( figures.failed, 1 );

	const e2e = runFigures( metadata, [ { reports: [ { report } ] } ], 'e2e' );
	assert.deepEqual( e2e.shardMinutes, [ 2 ] );

	assert.equal( figures.adjustedGap, undefined );
	const adjusted = runFigures( metadata, apiShards, 'api', [ 1.5, 0.5 ] );
	assert.deepEqual( adjusted.adjusted, [ 4, 2 ] );
	assert.equal( adjusted.gap, 5 );
	assert.match(
		formatReport( 'After', [ { run: '1', figures: adjusted } ] ),
		/\| Fastest-to-slowest gap, speed-adjusted \| 2\.0 \(2\.0–2\.0\) \|/
	);

	const markdown = formatReport( 'After', [
		{ run: '1', figures },
		{ run: '2', figures: { ...figures, attempt: 2 } },
	] );
	assert.match(
		markdown,
		/\| 2 \| success \(attempt 2\) \| 11\.0 \| 11\.0 \| 6\.0 \| 1\.0 \|/
	);
	assert.match(
		markdown,
		/\| Slowest shard, test time \| 6\.0 \(6\.0–6\.0\) \|/
	);
	assert.doesNotMatch( markdown, /speed-adjusted/ );
} );

test( 'options name a command, a suite and at least one run', () => {
	assert.deepEqual(
		parseOptions( [
			'report',
			'--suite=api',
			'--run=1',
			'--run=2',
			'--label=Before',
		] ),
		{
			command: 'report',
			suite: 'api',
			runs: [ '1', '2' ],
			referenceRuns: [],
			label: 'Before',
		}
	);
	assert.deepEqual(
		parseOptions( [
			'report',
			'--suite=e2e',
			'--run=1',
			'--reference-run=3',
		] ).referenceRuns,
		[ '3' ]
	);
	for ( const args of [
		[],
		[ 'refresh', '--suite=unit', '--run=1' ],
		[ 'refresh', '--suite=e2e' ],
		[ 'refresh', '--suite=e2e', '--run=abc' ],
		[ 'report', '--suite=e2e', '--run=1', '--reference-run=abc' ],
	] ) {
		assert.throws(
			() => parseOptions( args ),
			undefined,
			args.join( ' ' )
		);
	}
} );
