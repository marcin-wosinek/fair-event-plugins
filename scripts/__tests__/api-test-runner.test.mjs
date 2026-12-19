import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
	createProcessExecutor,
	formatTimings,
	parseArguments,
	resolveTestsPort,
	runApiTests,
	runTests,
	runnerEnvironment,
} from '../api-test-runner.mjs';
import { ADAPTER_PATH, preparedStartEnvironment } from '../wp-env-images.mjs';
import { SHIM_PATH } from '../wp-env-pinned-core.cjs';
import { playwrightArguments } from '../workspace-e2e-runner.mjs';

const workspaceConfig = {
	workspaces: [ 'fair-events', 'fair-timetable', 'fair-events-shared' ],
	suiteWorkspaces: {
		api: [ 'fair-events' ],
		e2e: [ 'fair-events', 'fair-timetable' ],
	},
};

function createExecutor( responses = {}, onRun ) {
	const calls = [];
	const terminations = [];
	return {
		calls,
		terminations,
		async run( command, args, options ) {
			const call = { command, args, options };
			calls.push( call );
			onRun?.( call );
			const key = `${ command } ${ args.join( ' ' ) }`;
			return responses[ key ] ?? { code: 0, stdout: '' };
		},
		terminate( signal ) {
			terminations.push( signal );
		},
	};
}

const shardFiles = {
	e2e: [
		{ id: 'e2e/a.spec.js', listPath: 'a.spec.js', workspace: undefined },
	],
	api: [
		{
			id: 'fair-events/src/API/__tests__/A.api.spec.js',
			listPath: 'src/API/__tests__/A.api.spec.js',
			workspace: 'fair-events',
		},
		{
			id: 'fair-audience/src/API/__tests__/B.api.spec.js',
			listPath: 'src/API/__tests__/B.api.spec.js',
			workspace: 'fair-audience',
		},
	],
};

// Stands in for the duration-based assignment, which lists the real suite.
function stubPlanner( files = shardFiles ) {
	return async ( { suite } ) => ( { files: files[ suite ], lines: [] } );
}

async function stubListWriter( files ) {
	return new Map(
		files.map( ( file ) => [
			file.workspace,
			`/lists/${ file.workspace ?? 'root' }.txt`,
		] )
	);
}

function makeOptions( overrides = {} ) {
	return {
		reuse: false,
		suite: 'api',
		workspace: undefined,
		forwarded: [],
		...overrides,
	};
}

function stoppedStatus() {
	return {
		'npx wp-env status --json': {
			code: 0,
			stdout: JSON.stringify( { status: 'stopped' } ),
		},
	};
}

async function run(
	executor,
	runOptions = makeOptions(),
	signalSource = new EventEmitter(),
	browserValidator = async () => {}
) {
	return runApiTests( {
		options: runOptions,
		executor,
		workspaceConfig,
		logger() {},
		signalSource,
		browserValidator,
		shardPlanner: stubPlanner(),
		testListWriter: stubListWriter,
	} );
}

test( 'owned success prepares, starts, waits, tests all workspaces, and stops', async () => {
	const executor = createExecutor( stoppedStatus() );
	assert.equal( await run( executor ), 0 );
	assert.deepEqual(
		executor.calls.map( ( call ) =>
			[ call.command, ...call.args ].join( ' ' )
		),
		[
			'npx wp-env status --json',
			'npm run build',
			'npm run composer:install:prod',
			'npx wp-env start',
			'npx wp-env run tests-cli wp rewrite structure /%postname%/ --hard',
			'npx wp-env run tests-cli wp core update-db',
			'npx wp-env run tests-cli wp core is-installed',
			'npx wp-env run tests-cli wp core version',
			'npm run test:api --workspace=fair-events',
			'npx wp-env stop',
		]
	);
} );

test( 'readiness failure remains non-zero and cleans up an owned environment', async () => {
	const executor = createExecutor( {
		...stoppedStatus(),
		'npx wp-env run tests-cli wp core is-installed': { code: 17 },
	} );
	assert.equal( await run( executor ), 17 );
	assert.equal( executor.calls.at( -1 ).args.join( ' ' ), 'wp-env stop' );
} );

test( 'startup failure is returned and cleans up a partial start', async () => {
	const executor = createExecutor( {
		...stoppedStatus(),
		'npx wp-env start': { code: 19 },
	} );
	assert.equal( await run( executor ), 19 );
	assert.deepEqual(
		executor.calls
			.slice( -2 )
			.map( ( call ) => [ call.command, ...call.args ].join( ' ' ) ),
		[ 'npx wp-env start', 'npx wp-env stop' ]
	);
} );

test( 'startup failure keeps its status when cleanup also fails', async () => {
	const executor = createExecutor( {
		...stoppedStatus(),
		'npx wp-env start': { code: 19 },
		'npx wp-env stop': { code: 31 },
	} );
	assert.equal( await run( executor ), 19 );
	assert.equal( executor.calls.at( -1 ).args.join( ' ' ), 'wp-env stop' );
} );

test( 'interrupted startup cleans up and returns signal status', async () => {
	const signalSource = new EventEmitter();
	const executor = createExecutor(
		{
			...stoppedStatus(),
			'npx wp-env start': { code: 130 },
		},
		( call ) => {
			if ( call.args.join( ' ' ) === 'wp-env start' ) {
				signalSource.emit( 'SIGINT' );
			}
		}
	);
	assert.equal( await run( executor, makeOptions(), signalSource ), 130 );
	assert.deepEqual( executor.terminations, [ 'SIGINT' ] );
	assert.deepEqual(
		executor.calls
			.slice( -2 )
			.map( ( call ) => [ call.command, ...call.args ].join( ' ' ) ),
		[ 'npx wp-env start', 'npx wp-env stop' ]
	);
} );

test( 'interrupt between steps starts no further steps', async () => {
	const signalSource = new EventEmitter();
	// The build exits cleanly, as if the signal arrived just after it.
	const executor = createExecutor( stoppedStatus(), ( call ) => {
		if ( call.args.join( ' ' ) === 'run build' ) {
			signalSource.emit( 'SIGTERM' );
		}
	} );
	assert.equal( await run( executor, makeOptions(), signalSource ), 143 );
	assert.deepEqual(
		executor.calls.map( ( call ) =>
			[ call.command, ...call.args ].join( ' ' )
		),
		[ 'npx wp-env status --json', 'npm run build' ]
	);
} );

test( 'API failure remains the final status and still cleans up', async () => {
	const executor = createExecutor( {
		...stoppedStatus(),
		'npm run test:api --workspace=fair-events': { code: 23 },
	} );
	assert.equal( await run( executor ), 23 );
	assert.equal( executor.calls.at( -1 ).args.join( ' ' ), 'wp-env stop' );
} );

test( 'interrupt terminates the active child, cleans up, and returns signal status', async () => {
	for ( const [ signal, exitCode ] of [
		[ 'SIGINT', 130 ],
		[ 'SIGTERM', 143 ],
	] ) {
		const signalSource = new EventEmitter();
		let emitted = false;
		const executor = createExecutor(
			{
				...stoppedStatus(),
				'npx wp-env stop': { code: 31 },
			},
			( call ) => {
				if (
					call.args.join( ' ' ) ===
						'run test:api --workspace=fair-events' &&
					! emitted
				) {
					emitted = true;
					signalSource.emit( signal );
				}
			}
		);
		assert.equal(
			await run( executor, makeOptions(), signalSource ),
			exitCode
		);
		assert.deepEqual( executor.terminations, [ signal ] );
		assert.equal( executor.calls.at( -1 ).args.join( ' ' ), 'wp-env stop' );
	}
} );

test( 'pre-existing environment is rejected and never stopped', async () => {
	const executor = createExecutor( {
		'npx wp-env status --json': {
			code: 0,
			stdout: JSON.stringify( { status: 'running' } ),
		},
	} );
	assert.equal( await run( executor ), 2 );
	assert.equal( executor.calls.length, 1 );
} );

test( 'reuse skips status, build, startup, and teardown', async () => {
	const executor = createExecutor();
	assert.equal( await run( executor, makeOptions( { reuse: true } ) ), 0 );
	assert.deepEqual(
		executor.calls.map( ( call ) => call.args.join( ' ' ) ),
		[
			'wp-env run tests-cli wp core is-installed',
			'wp-env run tests-cli wp core version',
			'run test:api --workspace=fair-events',
		]
	);
} );

test( 'workspace and remaining Playwright arguments are forwarded', async () => {
	const executor = createExecutor();
	const parsed = parseArguments( [
		'--reuse',
		'--workspace=fair-events',
		'--',
		'GetTickets.api.spec.js',
		'--grep',
		'happy path',
	] );
	assert.equal( await run( executor, parsed ), 0 );
	assert.deepEqual( executor.calls.at( -1 ).args, [
		'run',
		'test:api',
		'--workspace=fair-events',
		'--',
		'GetTickets.api.spec.js',
		'--grep',
		'happy path',
	] );
} );

test( 'invalid and non-API workspaces fail before provisioning', async () => {
	for ( const workspace of [ 'missing', 'fair-events-shared' ] ) {
		const executor = createExecutor();
		assert.equal( await run( executor, makeOptions( { workspace } ) ), 2 );
		assert.equal( executor.calls.length, 0 );
	}
} );

test( 'owned root E2E mode validates Chromium and runs only the root suite', async () => {
	const executor = createExecutor( stoppedStatus() );
	let browserChecks = 0;
	assert.equal(
		await run(
			executor,
			makeOptions( { suite: 'e2e' } ),
			new EventEmitter(),
			async () => {
				browserChecks++;
			}
		),
		0
	);
	assert.equal( browserChecks, 1 );
	assert.equal(
		executor.calls.filter( ( call ) => call.args[ 1 ] === 'test:e2e' )
			.length,
		1
	);
	assert.deepEqual( executor.calls.at( -2 ).args, [ 'run', 'test:e2e' ] );
} );

test( 'owned root E2E mode runs the shard as an explicit test list', async () => {
	const executor = createExecutor( stoppedStatus() );
	const parsed = parseArguments( [ '--suite=e2e', '--', '--shard=2/4' ] );
	assert.equal(
		await run( executor, parsed, new EventEmitter(), async () => {} ),
		0
	);
	assert.deepEqual( executor.calls.at( -2 ).args, [
		'run',
		'test:e2e',
		'--',
		'--test-list=/lists/root.txt',
	] );
	assert.deepEqual( executor.calls.at( -1 ).args, [ 'wp-env', 'stop' ] );
} );

test( 'workspace E2E mode forwards specs and Playwright options unchanged', async () => {
	const executor = createExecutor();
	const parsed = parseArguments( [
		'--suite=e2e',
		'--reuse',
		'--workspace=fair-events',
		'--',
		'e2e/example.spec.js',
		'--headed',
		'--grep',
		'checkout',
	] );
	assert.equal( await run( executor, parsed ), 0 );
	assert.deepEqual( executor.calls.at( -1 ).args, [
		'run',
		'test:e2e',
		'--workspace=fair-events',
		'--',
		'e2e/example.spec.js',
		'--headed',
		'--grep',
		'checkout',
	] );
} );

test( 'workspace E2E defaults to e2e discovery but a spec replaces that filter', () => {
	assert.deepEqual( playwrightArguments( [ '--headed' ] ), [
		'test',
		'e2e/',
		'--headed',
	] );
	assert.deepEqual(
		playwrightArguments( [ 'e2e/example.spec.js', '--grep', 'checkout' ] ),
		[ 'test', 'e2e/example.spec.js', '--grep', 'checkout' ]
	);
} );

test( 'missing Chromium fails before environment inspection or startup', async () => {
	const executor = createExecutor( stoppedStatus() );
	assert.equal(
		await run(
			executor,
			makeOptions( { suite: 'e2e' } ),
			new EventEmitter(),
			async () => {
				throw new Error( 'missing' );
			}
		),
		2
	);
	assert.equal( executor.calls.length, 0 );
} );

test( 'invalid E2E workspace fails before browser validation and provisioning', async () => {
	const executor = createExecutor();
	let browserChecks = 0;
	assert.equal(
		await run(
			executor,
			makeOptions( { suite: 'e2e', workspace: 'fair-events-shared' } ),
			new EventEmitter(),
			async () => {
				browserChecks++;
			}
		),
		2
	);
	assert.equal( browserChecks, 0 );
	assert.equal( executor.calls.length, 0 );
} );

test( 'cleanup failure wins only after a successful E2E run', async () => {
	const success = createExecutor( {
		...stoppedStatus(),
		'npx wp-env stop': { code: 31 },
	} );
	assert.equal( await run( success, makeOptions( { suite: 'e2e' } ) ), 31 );

	const failure = createExecutor( {
		...stoppedStatus(),
		'npm run test:e2e': { code: 29 },
		'npx wp-env stop': { code: 31 },
	} );
	assert.equal( await run( failure, makeOptions( { suite: 'e2e' } ) ), 29 );
} );

function commandLines( executor ) {
	return executor.calls.map( ( call ) =>
		[ call.command, ...call.args ].join( ' ' )
	);
}

async function runPrepared(
	executor,
	{ options = {}, missing = [], signalSource, logger = () => {} } = {}
) {
	let checks = 0;
	const status = await runApiTests( {
		options: makeOptions( { prepared: true, ...options } ),
		executor,
		workspaceConfig,
		logger,
		signalSource: signalSource ?? new EventEmitter(),
		browserValidator: async () => {},
		shardPlanner: stubPlanner(),
		testListWriter: stubListWriter,
		outputChecker: async () => {
			checks++;
			return missing;
		},
	} );
	return { status, checks };
}

test( '--prepared is parsed and refuses to combine with --reuse', () => {
	assert.equal( parseArguments( [ '--prepared' ] ).prepared, true );
	assert.equal( parseArguments( [] ).prepared, false );
	assert.equal(
		parseArguments( [ '--suite=e2e', '--prepared', 'e2e/smoke.spec.js' ] )
			.prepared,
		true
	);
	assert.throws(
		() => parseArguments( [ '--prepared', '--reuse' ] ),
		/--prepared and --reuse options cannot be combined/
	);
} );

test( 'prepared API run checks outputs instead of building, and still owns the environment', async () => {
	const executor = createExecutor( stoppedStatus() );
	const { status, checks } = await runPrepared( executor );
	assert.equal( status, 0 );
	assert.equal( checks, 1 );
	assert.deepEqual( commandLines( executor ), [
		'npx wp-env status --json',
		'npx wp-env start',
		'npx wp-env run tests-cli wp rewrite structure /%postname%/ --hard',
		'npx wp-env run tests-cli wp core update-db',
		'npx wp-env run tests-cli wp core is-installed',
		'npx wp-env run tests-cli wp core version',
		'npm run test:api --workspace=fair-events',
		'npx wp-env stop',
	] );
} );

test( 'prepared E2E run skips build and install and cleans up', async () => {
	const executor = createExecutor( stoppedStatus() );
	const { status } = await runPrepared( executor, {
		options: { suite: 'e2e', forwarded: [ 'e2e/smoke.spec.js' ] },
	} );
	assert.equal( status, 0 );
	assert.deepEqual( commandLines( executor ), [
		'npx wp-env status --json',
		'npx wp-env start',
		'npx wp-env run tests-cli wp rewrite structure /%postname%/ --hard',
		'npx wp-env run tests-cli wp core update-db',
		'npx wp-env run tests-cli wp core is-installed',
		'npx wp-env run tests-cli wp core version',
		'npm run test:e2e -- e2e/smoke.spec.js',
		'npx wp-env stop',
	] );
} );

test( 'missing prepared outputs fail clearly before startup', async () => {
	const executor = createExecutor( stoppedStatus() );
	const logs = [];
	const { status } = await runPrepared( executor, {
		missing: [
			{
				workspace: 'fair-form',
				missing: [ 'fair-form/vendor/autoload.php' ],
				commands: [
					'npm run composer:install:prod --workspace=fair-form',
				],
			},
		],
		logger: ( line ) => logs.push( line ),
	} );
	assert.equal( status, 2 );
	assert.deepEqual( commandLines( executor ), [
		'npx wp-env status --json',
	] );
	assert.ok( logs.includes( '  - fair-form/vendor/autoload.php' ) );
	assert.ok(
		logs.includes( '  npm run composer:install:prod --workspace=fair-form' )
	);
} );

test( 'prepared run refuses a running instance without checking or stopping it', async () => {
	const executor = createExecutor( {
		'npx wp-env status --json': {
			code: 0,
			stdout: JSON.stringify( { status: 'running' } ),
		},
	} );
	const { status, checks } = await runPrepared( executor );
	assert.equal( status, 2 );
	assert.equal( checks, 0 );
	assert.deepEqual( commandLines( executor ), [
		'npx wp-env status --json',
	] );
} );

test( 'prepared run cleans up after failed startup, provisioning and tests', async () => {
	for ( const [ failing, code ] of [
		[ 'npx wp-env start', 19 ],
		[
			'npx wp-env run tests-cli wp rewrite structure /%postname%/ --hard',
			21,
		],
		[ 'npx wp-env run tests-cli wp core update-db', 22 ],
		[ 'npx wp-env run tests-cli wp core is-installed', 17 ],
		[ 'npx wp-env run tests-cli wp core version', 24 ],
		[ 'npm run test:api --workspace=fair-events', 23 ],
	] ) {
		const executor = createExecutor( {
			...stoppedStatus(),
			[ failing ]: { code },
		} );
		const { status } = await runPrepared( executor );
		assert.equal( status, code, failing );
		assert.equal(
			commandLines( executor ).at( -1 ),
			'npx wp-env stop',
			failing
		);
		assert.ok(
			! commandLines( executor ).some( ( line ) =>
				/run build|composer:install/.test( line )
			),
			failing
		);
	}
} );

test( 'interrupted prepared run cleans up and returns signal status', async () => {
	const signalSource = new EventEmitter();
	const executor = createExecutor( stoppedStatus(), ( call ) => {
		if (
			call.args.join( ' ' ) === 'run test:api --workspace=fair-events'
		) {
			signalSource.emit( 'SIGTERM' );
		}
	} );
	const { status } = await runPrepared( executor, { signalSource } );
	assert.equal( status, 143 );
	assert.equal( commandLines( executor ).at( -1 ), 'npx wp-env stop' );
} );

test( 'prepared run keeps exit-code precedence over a failed cleanup', async () => {
	const failed = createExecutor( {
		...stoppedStatus(),
		'npm run test:api --workspace=fair-events': { code: 23 },
		'npx wp-env stop': { code: 31 },
	} );
	assert.equal( ( await runPrepared( failed ) ).status, 23 );

	const passed = createExecutor( {
		...stoppedStatus(),
		'npx wp-env stop': { code: 31 },
	} );
	assert.equal( ( await runPrepared( passed ) ).status, 31 );
} );

test( 'default runs never consult the prepared-output check', async () => {
	for ( const options of [ makeOptions(), makeOptions( { reuse: true } ) ] ) {
		let checks = 0;
		const executor = createExecutor( stoppedStatus() );
		await runApiTests( {
			options,
			executor,
			workspaceConfig,
			logger() {},
			signalSource: new EventEmitter(),
			outputChecker: async () => {
				checks++;
				return [];
			},
		} );
		assert.equal( checks, 0 );
	}
} );

async function withConfig( files, callback ) {
	const directory = await mkdtemp( join( tmpdir(), 'wp-env-port-' ) );
	try {
		for ( const [ name, config ] of Object.entries( files ) ) {
			await writeFile(
				join( directory, name ),
				JSON.stringify( config )
			);
		}
		return await callback( directory );
	} finally {
		await rm( directory, { recursive: true, force: true } );
	}
}

test( 'tests port defaults to 8889 without configuration', async () => {
	await withConfig(
		{ '.wp-env.json': { plugins: [] } },
		async ( directory ) => {
			assert.equal( await resolveTestsPort( directory, {} ), 8889 );
		}
	);
} );

test( 'tests port follows the override file over .wp-env.json', async () => {
	await withConfig(
		{
			'.wp-env.json': { testsPort: 8899 },
			'.wp-env.override.json': { port: 8890, testsPort: 8891 },
		},
		async ( directory ) => {
			assert.equal( await resolveTestsPort( directory, {} ), 8891 );
		}
	);
	await withConfig(
		{ '.wp-env.json': { testsPort: 8899 } },
		async ( directory ) => {
			assert.equal( await resolveTestsPort( directory, {} ), 8899 );
		}
	);
} );

test( 'tests port accepts the env.tests.port form', async () => {
	await withConfig(
		{
			'.wp-env.json': { testsPort: 8899 },
			'.wp-env.override.json': { env: { tests: { port: 8893 } } },
		},
		async ( directory ) => {
			assert.equal( await resolveTestsPort( directory, {} ), 8893 );
		}
	);
	await withConfig(
		{
			'.wp-env.json': { env: { tests: { port: 8897 } } },
			'.wp-env.override.json': { testsPort: 8891 },
		},
		async ( directory ) => {
			assert.equal( await resolveTestsPort( directory, {} ), 8897 );
		}
	);
} );

test( 'WP_ENV_TESTS_PORT wins over both files', async () => {
	await withConfig(
		{ '.wp-env.override.json': { testsPort: 8891 } },
		async ( directory ) => {
			assert.equal(
				await resolveTestsPort( directory, {
					WP_ENV_TESTS_PORT: '8895',
				} ),
				8895
			);
		}
	);
} );

const twoApiWorkspaces = {
	workspaces: [ 'fair-events', 'fair-audience', 'fair-events-shared' ],
	suiteWorkspaces: {
		api: [ 'fair-events', 'fair-audience' ],
		e2e: [],
	},
};

async function runTwo( executor, runOptions, extra = {} ) {
	return runApiTests( {
		options: runOptions,
		executor,
		workspaceConfig: twoApiWorkspaces,
		logger() {},
		signalSource: new EventEmitter(),
		shardPlanner: stubPlanner(),
		testListWriter: stubListWriter,
		...extra,
	} );
}

function testCalls( executor ) {
	return executor.calls
		.filter( ( call ) => call.args[ 1 ] === 'test:api' )
		.map( ( call ) => call.args.join( ' ' ) );
}

test( 'every API workspace runs explicitly, and a failure does not stop the next', async () => {
	const executor = createExecutor( {
		...stoppedStatus(),
		'npm run test:api --workspace=fair-events': { code: 23 },
		'npm run test:api --workspace=fair-audience': { code: 5 },
	} );
	assert.equal( await runTwo( executor, makeOptions() ), 23 );
	assert.deepEqual( testCalls( executor ), [
		'run test:api --workspace=fair-events',
		'run test:api --workspace=fair-audience',
	] );
	assert.equal( executor.calls.at( -1 ).args.join( ' ' ), 'wp-env stop' );
} );

test( 'an API shard gives every workspace its own test list and keeps options', async () => {
	const executor = createExecutor();
	const parsed = parseArguments( [
		'--reuse',
		'--shard=2/4',
		'--grep',
		'x',
	] );
	assert.deepEqual( parsed.shard, { current: 2, total: 4 } );
	assert.deepEqual( parsed.forwarded, [ '--grep', 'x' ] );
	const requests = [];
	assert.equal(
		await runTwo( executor, parsed, {
			shardPlanner: async ( request ) => {
				requests.push( request );
				return { files: shardFiles.api, lines: [] };
			},
		} ),
		0
	);
	assert.deepEqual( requests, [
		{
			suite: 'api',
			shard: { current: 2, total: 4 },
			workspaces: [ 'fair-events', 'fair-audience' ],
		},
	] );
	assert.deepEqual( testCalls( executor ), [
		'run test:api --workspace=fair-events -- --test-list=/lists/fair-events.txt --grep x',
		'run test:api --workspace=fair-audience -- --test-list=/lists/fair-audience.txt --grep x',
	] );
} );

test( 'an API workspace with no files in the shard is skipped, not run unfiltered', async () => {
	const executor = createExecutor();
	const parsed = parseArguments( [ '--reuse', '--shard=3/4' ] );
	assert.equal(
		await runTwo( executor, parsed, {
			shardPlanner: stubPlanner( { api: shardFiles.api.slice( 1 ) } ),
		} ),
		0
	);
	assert.deepEqual( testCalls( executor ), [
		'run test:api --workspace=fair-audience -- --test-list=/lists/fair-audience.txt',
	] );
} );

test( 'a focused API workspace runs only its part of the balanced shard', async () => {
	const executor = createExecutor();
	const parsed = parseArguments( [
		'--reuse',
		'--workspace=fair-audience',
		'--shard=1/4',
	] );
	assert.equal( await runTwo( executor, parsed ), 0 );
	assert.deepEqual( testCalls( executor ), [
		'run test:api --workspace=fair-audience -- --test-list=/lists/fair-audience.txt',
	] );
} );

test( 'an empty shard runs nothing and starts no environment', async () => {
	const executor = createExecutor( stoppedStatus() );
	const logs = [];
	assert.equal(
		await runTwo( executor, parseArguments( [ '--shard=4/4' ] ), {
			shardPlanner: stubPlanner( { api: [] } ),
			logger: ( line ) => logs.push( line ),
		} ),
		0
	);
	assert.deepEqual( executor.calls, [] );
	assert.ok(
		logs.some( ( line ) => /has no assigned spec files/.test( line ) )
	);
} );

test( 'a failed shard assignment stops before any build or container start', async () => {
	const executor = createExecutor( stoppedStatus() );
	const logs = [];
	assert.equal(
		await runTwo( executor, parseArguments( [ '--shard=1/4' ] ), {
			shardPlanner: async () => {
				throw new Error( 'Playwright reported listing errors' );
			},
			logger: ( line ) => logs.push( line ),
		} ),
		1
	);
	assert.deepEqual( executor.calls, [] );
	assert.ok( logs.some( ( line ) => /listing errors/.test( line ) ) );
} );

test( 'a shard after the workspace separator is still owned by the runner', () => {
	const parsed = parseArguments( [
		'--workspace=fair-events',
		'--',
		'--shard=1/2',
	] );
	assert.deepEqual( parsed.shard, { current: 1, total: 2 } );
	assert.deepEqual( parsed.forwarded, [] );
} );

test( 'the runner owns an E2E shard instead of forwarding it to Playwright', () => {
	const parsed = parseArguments( [
		'--suite=e2e',
		'--shard=3/4',
		'--retries=0',
	] );
	assert.deepEqual( parsed.shard, { current: 3, total: 4 } );
	assert.deepEqual( parsed.forwarded, [ '--retries=0' ] );
} );

test( 'invalid shard and results options are rejected', () => {
	for ( const args of [
		[ '--shard=0/4' ],
		[ '--shard=5/4' ],
		[ '--shard=1' ],
		[ '--shard=a/b' ],
		[ '--shard=1/2', '--shard=2/2' ],
		[ '--shard', '1/4' ],
		[ '--shard=1/4', '--test-list=mine.txt' ],
		[ '--shard=1/4', '--test-list-invert=mine.txt' ],
		[ '--suite=e2e', '--workspace=fair-events', '--shard=1/4' ],
		[ '--results-dir=' ],
		[ '--suite=e2e', '--results-dir=out' ],
	] ) {
		assert.throws(
			() => parseArguments( args ),
			undefined,
			args.join( ' ' )
		);
	}
} );

test( 'a results directory adds a JSON report per workspace without dropping annotations', async () => {
	const executor = createExecutor();
	const parsed = parseArguments( [
		'--reuse',
		'--shard=1/4',
		'--results-dir=/tmp/api-results',
	] );
	assert.equal( await runTwo( executor, parsed ), 0 );
	const calls = executor.calls.filter(
		( call ) => call.args[ 1 ] === 'test:api'
	);
	assert.deepEqual(
		calls.map( ( call ) => call.args.slice( 3 ) ),
		[
			[
				'--',
				'--test-list=/lists/fair-events.txt',
				'--reporter=github,html,json',
			],
			[
				'--',
				'--test-list=/lists/fair-audience.txt',
				'--reporter=github,html,json',
			],
		]
	);
	assert.deepEqual(
		calls.map( ( call ) => call.options.env.PLAYWRIGHT_JSON_OUTPUT_FILE ),
		[
			'/tmp/api-results/fair-events.json',
			'/tmp/api-results/fair-audience.json',
		]
	);
} );

test( 'phase timings are recorded for preparation, each workspace and cleanup', async () => {
	let now = 0;
	const executor = createExecutor( stoppedStatus(), () => {
		now += 1500;
	} );
	const written = [];
	const parsed = makeOptions( { shard: { current: 1, total: 4 } } );
	assert.equal(
		await runTwo( executor, parsed, {
			clock: () => now,
			writeTimings: async ( timings ) => written.push( timings ),
		} ),
		0
	);
	assert.equal( written.length, 1 );
	assert.deepEqual( written[ 0 ].shard, { current: 1, total: 4 } );
	assert.deepEqual(
		written[ 0 ].phases.map( ( entry ) => [ entry.name, entry.seconds ] ),
		[
			[ 'Shard selection', 0 ],
			[ 'Build', 1.5 ],
			[ 'Composer install', 1.5 ],
			[ 'wp-env start', 1.5 ],
			[ 'WordPress readiness', 6 ],
			[ 'API tests: fair-events', 1.5 ],
			[ 'API tests: fair-audience', 1.5 ],
			[ 'wp-env stop', 1.5 ],
		]
	);
	const summary = formatTimings( written[ 0 ] );
	assert.match( summary, /### API shard 1\/4 timings/ );
	assert.match( summary, /\| API tests: fair-events \| 1\.5 s \| ok \|/ );
} );

test( 'timings are still written when a workspace fails', async () => {
	const executor = createExecutor( {
		'npm run test:api --workspace=fair-audience': { code: 1 },
	} );
	const written = [];
	assert.equal(
		await runTwo( executor, makeOptions( { reuse: true } ), {
			writeTimings: async ( timings ) => written.push( timings ),
		} ),
		1
	);
	assert.deepEqual(
		written[ 0 ].phases.map( ( entry ) => entry.code ),
		[ 0, 0, 1 ]
	);
	assert.match(
		formatTimings( written[ 0 ] ),
		/fair-audience \| .* \| exit 1 \|/
	);
} );

test( 'an interrupt during one workspace starts no further workspaces', async () => {
	const signalSource = new EventEmitter();
	const executor = createExecutor( stoppedStatus(), ( call ) => {
		if (
			call.args.join( ' ' ) === 'run test:api --workspace=fair-events'
		) {
			signalSource.emit( 'SIGINT' );
		}
	} );
	assert.equal(
		await runTwo( executor, makeOptions(), { signalSource } ),
		130
	);
	assert.deepEqual( testCalls( executor ), [
		'run test:api --workspace=fair-events',
	] );
	assert.equal( executor.calls.at( -1 ).args.join( ' ' ), 'wp-env stop' );
} );

test( 'a prepared environment starts wp-env from the prepared images', async () => {
	const executor = createExecutor( stoppedStatus() );
	const env = { FAIR_WP_ENV_IMAGE_MANIFEST: '/r.json', NODE_OPTIONS: '-r x' };
	const code = await runApiTests( {
		options: makeOptions(),
		executor,
		workspaceConfig,
		logger() {},
		signalSource: new EventEmitter(),
		shardPlanner: stubPlanner(),
		testListWriter: stubListWriter,
		startEnvironment: async () => ( { env } ),
	} );
	assert.equal( code, 0 );
	const start = executor.calls.find(
		( call ) => call.args.join( ' ' ) === 'wp-env start'
	);
	assert.deepEqual( start.options, { env } );
} );

test( 'a failed environment preparation starts nothing and runs no tests', async () => {
	const executor = createExecutor( stoppedStatus() );
	const logs = [];
	const code = await runApiTests( {
		options: makeOptions(),
		executor,
		workspaceConfig,
		logger: ( line ) => logs.push( line ),
		signalSource: new EventEmitter(),
		shardPlanner: stubPlanner(),
		testListWriter: stubListWriter,
		startEnvironment: async () => ( {
			error: 'Environment preparation failed during build: curl: (55).',
		} ),
	} );
	assert.equal( code, 2 );
	const commands = executor.calls.map( ( call ) => call.args.join( ' ' ) );
	assert.ok( ! commands.includes( 'wp-env start' ) );
	assert.ok(
		! commands.some( ( command ) => command.startsWith( 'run test:' ) )
	);
	assert.ok( ! commands.includes( 'wp-env stop' ), 'owns nothing to stop' );
	assert.ok(
		logs.includes(
			'Environment preparation failed during build: curl: (55). No tests were run.'
		)
	);
} );

test( 'every runner child process gets the pinned-core shim, keeping NODE_OPTIONS', async () => {
	const shim = `--require=${ SHIM_PATH }`;
	const env = runnerEnvironment(
		{ PATH: process.env.PATH, NODE_OPTIONS: '--max-old-space-size=4096' },
		{ CI: '1' }
	);
	assert.equal( env.CI, '1' );
	assert.equal( env.NODE_OPTIONS, `--max-old-space-size=4096 ${ shim }` );
	assert.equal( runnerEnvironment( env ).NODE_OPTIONS, env.NODE_OPTIONS );

	// Plain steps and steps with their own variables both inherit it.
	const executor = createProcessExecutor( { cwd: process.cwd(), env } );
	const print = [
		'-e',
		'process.stdout.write(process.env.NODE_OPTIONS ?? "")',
	];
	for ( const options of [
		{ capture: true },
		{ capture: true, env: { PLAYWRIGHT_JSON_OUTPUT_FILE: 'x.json' } },
	] ) {
		const result = await executor.run( process.execPath, print, options );
		assert.equal( result.code, 0 );
		assert.equal( result.stdout, env.NODE_OPTIONS );
	}

	// In CI, the prepared start loads the image adapter alongside the shim.
	const directory = await mkdtemp( join( tmpdir(), 'runner-env-' ) );
	try {
		const resultPath = join( directory, 'result.json' );
		await writeFile( resultPath, JSON.stringify( { status: 'ready' } ) );
		const prepared = await preparedStartEnvironment( {
			...env,
			FAIR_WP_ENV_PREPARED: resultPath,
		} );
		assert.equal(
			prepared.env.NODE_OPTIONS,
			`--max-old-space-size=4096 ${ shim } --require=${ ADAPTER_PATH }`
		);
	} finally {
		await rm( directory, { recursive: true, force: true } );
	}
} );

const siteCleanup = {
	label: 'Cleaning the site',
	command: [ 'npx', [ 'site-cleanup' ] ],
	failureHint: 'Retried later.',
};

async function runWithSiteCleanup( {
	responses = {},
	onRun,
	options = {},
	signalSource = new EventEmitter(),
} ) {
	const executor = createExecutor(
		{ ...stoppedStatus(), ...responses },
		onRun
	);
	const lines = [];
	const status = await runTests( {
		options: makeOptions( { suite: 'e2e', ...options } ),
		executor,
		workspaceConfig,
		logger: ( line ) => lines.push( line ),
		signalSource,
		browserValidator: async () => {},
		siteCleanup,
	} );
	return {
		status,
		lines,
		terminations: executor.terminations,
		commands: executor.calls.map( ( call ) =>
			[ call.command, ...call.args ].join( ' ' )
		),
	};
}

test( 'site cleanup runs after the tests and before an owned stop', async () => {
	for ( const code of [ 0, 1 ] ) {
		const result = await runWithSiteCleanup( {
			responses: { 'npm run test:e2e': { code, stdout: '' } },
		} );
		assert.equal( result.status, code );
		assert.deepEqual( result.commands.slice( -3 ), [
			'npm run test:e2e',
			'npx site-cleanup',
			'npx wp-env stop',
		] );
	}
} );

test( 'an interrupted run still cleans the site, ignoring a repeated signal', async () => {
	for ( const [ signal, code ] of [
		[ 'SIGINT', 130 ],
		[ 'SIGTERM', 143 ],
	] ) {
		const signalSource = new EventEmitter();
		const result = await runWithSiteCleanup( {
			signalSource,
			options: { reuse: true },
			onRun: ( { args } ) => {
				if (
					args.includes( 'test:e2e' ) ||
					args.includes( 'site-cleanup' )
				) {
					signalSource.emit( signal );
				}
			},
		} );
		assert.equal( result.status, code );
		assert.equal( result.commands.at( -1 ), 'npx site-cleanup' );
		assert.deepEqual( result.terminations, [ signal ] );
		assert.equal( signalSource.listenerCount( signal ), 0 );
	}
} );

test( 'site cleanup is skipped when no test ran, and its failure fails the run', async () => {
	const unstarted = await runWithSiteCleanup( {
		responses: { 'npx wp-env start': { code: 1, stdout: '' } },
	} );
	assert.equal( unstarted.commands.includes( 'npx site-cleanup' ), false );

	const failed = await runWithSiteCleanup( {
		responses: { 'npx site-cleanup': { code: 1, stdout: '' } },
	} );
	assert.equal( failed.status, 1 );
	assert.equal( failed.commands.at( -1 ), 'npx wp-env stop' );
	assert.ok(
		failed.lines.some( ( line ) => line.includes( 'Retried later.' ) )
	);
} );
