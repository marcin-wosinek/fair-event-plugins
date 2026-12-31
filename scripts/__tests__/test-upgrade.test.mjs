import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import {
	DEFAULT_SCENARIO,
	createExecutor,
	parseArguments,
	runUpgradeTest,
} from '../test-upgrade.mjs';
import { readVersions } from '../upgrade-test/archives.mjs';
import { loadScenario } from '../upgrade-test/scenario.mjs';
import {
	createProjectName,
	createSite,
	parseResponse,
	parseResult,
	validateComposeConfig,
} from '../upgrade-test/site.mjs';

const ROOT = resolve( import.meta.dirname, '../..' );
const PROJECT = 'fair-upgrade-test';
const ARCHIVE = Buffer.from( 'starting release' );
const ARCHIVE_SHA256 = createHash( 'sha256' ).update( ARCHIVE ).digest( 'hex' );
const OK = { code: 0, stdout: '', stderr: '' };

async function temporaryDirectory( t ) {
	const directory = await mkdtemp( join( tmpdir(), 'test-upgrade-' ) );
	t.after( () => rm( directory, { recursive: true, force: true } ) );
	return directory;
}

// A scenario of its own release and dataset, as a later ticket would add.
async function writeScenario(
	directory,
	{ manifest = {}, release = {} } = {}
) {
	await mkdir( join( directory, 'dataset' ), { recursive: true } );
	for ( const script of [ 'seed.php', 'baseline.php', 'verify.php' ] ) {
		await writeFile( join( directory, 'dataset', script ), '<?php' );
	}
	await writeFile(
		join( directory, 'release.json' ),
		JSON.stringify( {
			version: '2.8.0',
			url: 'https://example.test/fair-events.2.8.0.zip',
			sha256: ARCHIVE_SHA256,
			...release,
		} )
	);
	const path = join( directory, 'scenario.json' );
	await writeFile(
		path,
		JSON.stringify( {
			name: 'Second scenario',
			startingRelease: './release.json',
			dataset: './dataset',
			observeOptions: [ 'second_option' ],
			options: { second: true },
			...manifest,
		} )
	);
	return path;
}

// Answers for the host commands; `unzip -d` writes the plugin's main file.
function fakeExecutor( versions = {} ) {
	const header = { starting: '2.8.0', candidate: '9.0.0', ...versions };
	return {
		async run( command, args ) {
			if ( command === 'unzip' && args[ 0 ] === '-Z1' ) {
				return { ...OK, stdout: 'fair-events/fair-events.php\n' };
			}
			if ( command === 'unzip' ) {
				const destination = args.at( -1 );
				const version = destination.endsWith( 'starting' )
					? header.starting
					: header.candidate;
				await mkdir( join( destination, 'fair-events' ) );
				await writeFile(
					join( destination, 'fair-events/fair-events.php' ),
					`<?php\n/**\n * Version: ${ version }\n */\ndefine( 'FAIR_EVENTS_VERSION', '${ version }' );\n`
				);
			}
			return OK;
		},
	};
}

function fakeSite( overrides = {} ) {
	const calls = [];
	let installed = null;
	const record =
		( name, answer = () => undefined ) =>
		async ( ...args ) => {
			calls.push( [ name, args[ 0 ] ].filter( Boolean ).join( ':' ) );
			return answer( ...args );
		};
	const passed = { checks: [ { label: 'Holds', passed: true } ], data: {} };
	const site = {
		assertLocalEngine: record( 'local' ),
		assertIsolated: record( 'isolated' ),
		assertUnused: record( 'unused' ),
		start: record( 'start' ),
		installFiles: record( 'files', ( name ) => ( installed = name ) ),
		activate: record( 'activate' ),
		request: record( 'request', () => ( {
			status: 200,
			loadedVersion: installed === 'starting' ? '2.8.0' : '9.0.0',
		} ) ),
		runStep: record( 'step', ( step ) =>
			step === 'observe'
				? {
						checks: [],
						data: {
							activePlugins: [ 'fair-events/fair-events.php' ],
							options: { second_option: 'x' },
						},
					}
				: ( overrides.steps?.[ step ]?.() ?? passed )
		),
		logs: record( 'logs', () => '' ),
		remove: record( 'remove', () => overrides.left ?? [] ),
	};
	return {
		calls,
		factory: ( input ) => {
			site.input = input;
			return Object.assign( site, overrides.site );
		},
		site,
	};
}

async function run( t, { site = fakeSite(), scenario, ...overrides } = {} ) {
	const directory = await temporaryDirectory( t );
	const output = [];
	const code = await runUpgradeTest( {
		options: {
			scenario: await writeScenario( directory, scenario ),
			candidate: join( directory, 'candidate.zip' ),
		},
		rootDirectory: ROOT,
		env: {},
		executor: fakeExecutor(),
		fetchImpl: async () => new Response( ARCHIVE ),
		siteFactory: site.factory,
		projectName: PROJECT,
		logger: ( line ) => output.push( line ),
		errorLogger: ( line ) => output.push( line ),
		...overrides,
	} );
	return { code, calls: site.calls, output: output.join( '\n' ), site };
}

test( 'accepts only a scenario and a candidate', () => {
	assert.deepEqual(
		parseArguments( [ '--', '--scenario', 'a.json', '--candidate=b.zip' ] ),
		{ scenario: 'a.json', candidate: 'b.zip', help: false }
	);
	for ( const target of [
		'--url=https://example.test',
		'--path=/var/www',
		'--ssh=user@example.test',
		'--db-host=db.example.test',
		'--volume=existing',
		'https://example.test',
	] ) {
		assert.throws( () => parseArguments( [ target ] ), {
			exitCode: 2,
			message: /only uses its own disposable site/,
		} );
	}
	assert.throws( () => parseArguments( [ '--scenario' ] ), /needs a value/ );
} );

test( 'loads the shipped scenarios', async () => {
	const smoke = await loadScenario( join( ROOT, DEFAULT_SCENARIO ) );
	assert.equal( smoke.startingRelease.version, '2.7.0' );
	assert.equal( smoke.changesBaseline, true );
	assert.deepEqual( smoke.options, {} );
	for ( const [ variant, options ] of [
		[ 'smoke-missing-signup', { omitSignup: true } ],
		[ 'smoke-missing-add-on', { deleteAddOn: true } ],
	] ) {
		const scenario = await loadScenario(
			join( ROOT, `tests/upgrade/scenarios/${ variant }.json` )
		);
		assert.deepEqual( scenario.options, options );
		assert.equal( scenario.dataset, smoke.dataset );
	}
} );

test( 'refuses manifests that name another target or an unpinned release', async ( t ) => {
	const directory = await temporaryDirectory( t );
	for ( const [ input, message ] of [
		[ { manifest: { siteUrl: 'https://example.test' } }, /siteUrl/ ],
		[ { manifest: { database: 'db.example.test' } }, /database/ ],
		[ { manifest: { dataset: './missing' } }, /no seed\.php/ ],
		[ { release: { sha256: 'latest' } }, /sha256/ ],
		[ { release: { url: 'http://example.test/a.zip' } }, /https/ ],
	] ) {
		await assert.rejects(
			loadScenario( await writeScenario( directory, input ) ),
			( error ) => error.exitCode === 2 && message.test( error.message )
		);
	}
} );

test( 'the Compose file uses the development images', () => {
	const images = ( path ) =>
		[
			...readFileSync( join( ROOT, path ), 'utf8' ).matchAll(
				/image: (\S+)/g
			),
		]
			.map( ( [ , image ] ) => image )
			.filter( ( image ) => ! image.startsWith( 'phpmyadmin' ) )
			.sort();
	assert.deepEqual(
		images( 'tests/upgrade/compose.yml' ),
		images( 'compose.yml' )
	);
} );

test( 'refuses a Compose file that reaches outside the run', () => {
	const config = () => ( {
		name: PROJECT,
		services: {
			db: { volumes: [ { type: 'volume', source: 'db' } ] },
			wpcli: {
				volumes: [ { type: 'bind', source: '/run', read_only: true } ],
			},
		},
		networks: { isolated: { internal: true } },
		volumes: { db: { name: `${ PROJECT }_db` } },
	} );
	validateComposeConfig( config(), PROJECT, [ '/run' ] );

	for ( const [ change, message ] of [
		[ ( c ) => ( c.services.db.ports = [ {} ] ), /publishes ports/ ],
		[ ( c ) => ( c.services.db.network_mode = 'host' ), /network mode/ ],
		[ ( c ) => ( c.networks.isolated.internal = false ), /not internal/ ],
		[ ( c ) => ( c.volumes.db.external = true ), /volume "db"/ ],
		[
			( c ) => ( c.volumes.db.name = 'fair-event-plugins_db' ),
			/volume "db"/,
		],
		[
			( c ) => ( c.services.wpcli.volumes[ 0 ].source = '/site' ),
			/\/site/,
		],
		[
			( c ) => ( c.services.wpcli.volumes[ 0 ].read_only = false ),
			/\/run/,
		],
		[ ( c ) => ( c.name = 'fair-event-plugins' ), /project name/ ],
	] ) {
		const changed = config();
		change( changed );
		assert.throws(
			() => validateComposeConfig( changed, PROJECT, [ '/run' ] ),
			( error ) => error.exitCode === 2 && message.test( error.details )
		);
	}
} );

function dockerSite( respond, env = {} ) {
	const commands = [];
	const executor = {
		async run( command, args ) {
			commands.push( args.join( ' ' ) );
			return { ...OK, ...respond( args.join( ' ' ) ) };
		},
	};
	const site = createSite( {
		projectName: PROJECT,
		supportDirectory: '/support',
		runDirectory: '/run',
		dataset: '/dataset',
		executor,
		cleanupExecutor: executor,
		env,
	} );
	return { site, commands };
}

test( 'refuses remote engines and existing Compose projects', async () => {
	assert.notEqual( createProjectName(), createProjectName() );

	const remoteHost = dockerSite( () => ( {} ), {
		DOCKER_HOST: 'ssh://example.test',
	} );
	await assert.rejects( remoteHost.site.assertLocalEngine(), {
		exitCode: 2,
	} );
	const remoteContext = dockerSite( () => ( {
		stdout: 'tcp://example.test:2376',
	} ) );
	await assert.rejects( remoteContext.site.assertLocalEngine(), {
		exitCode: 2,
	} );

	const existing = dockerSite( ( args ) =>
		args.startsWith( 'volume ls' ) ? { stdout: 'someone_db\n' } : {}
	);
	await assert.rejects(
		existing.site.assertUnused(),
		( error ) => error.exitCode === 2 && /someone_db/.test( error.details )
	);
} );

test( 'cleanup reports what Docker still holds', async () => {
	const { site, commands } = dockerSite( ( args ) =>
		args.startsWith( 'ps' ) ? { stdout: 'abc\n' } : {}
	);
	assert.deepEqual( await site.remove(), [ 'container abc' ] );
	assert.equal(
		commands.filter( ( args ) => args.includes( 'down --volumes' ) ).length,
		2
	);
} );

test( 'logs leave out Apache notices and health checks', async () => {
	const { site } = dockerSite( () => ( {
		stdout: [
			'[core:notice] AH00094: Command line',
			'127.0.0.1 "GET /license.txt HTTP/1.1" 200',
			'[php:notice] upgrade: schedule item 2',
		].join( '\n' ),
	} ) );
	assert.equal( await site.logs(), '[php:notice] upgrade: schedule item 2' );
} );

test( 'a step without a result line, or with an error, fails', async () => {
	assert.deepEqual(
		parseResult( 'Notice\nUPGRADE_RESULT:{"checks":[],"data":1}\n' ),
		{ checks: [], data: 1 }
	);
	const dead = dockerSite( () => ( {
		code: 255,
		stderr: 'PHP Fatal error',
	} ) );
	await assert.rejects( dead.site.runStep( 'seed' ), {
		message: /without a result/,
		details: 'PHP Fatal error',
	} );
	const thrown = dockerSite( () => ( {
		stdout: 'UPGRADE_RESULT:{"checks":[],"data":null,"error":"No event"}',
	} ) );
	await assert.rejects( thrown.site.runStep( 'seed' ), /No event/ );
} );

test( 'reads versions from the plugin file and the response', () => {
	assert.deepEqual(
		readVersions(
			"<?php\n/**\n * Version: 2.9.0-3-gabc\n */\ndefine( 'FAIR_EVENTS_VERSION', '2.9.0' );"
		),
		{ version: '2.9.0-3-gabc', loadedVersion: '2.9.0' }
	);
	assert.throws( () => readVersions( '<?php' ), /no version header/ );
	assert.deepEqual(
		parseResponse( 'HTTP/1.1 200 OK\r\nX-Fair-Events-Loaded: 2.7.0\r\n' ),
		{ status: 200, loadedVersion: '2.7.0' }
	);
	assert.deepEqual( parseResponse( '' ), { status: 0, loadedVersion: null } );
} );

test( 'runs a second scenario through every stage in order', async ( t ) => {
	const { code, calls, output, site } = await run( t );
	assert.equal( code, 0, output );
	assert.deepEqual( calls, [
		'local',
		'isolated',
		'unused',
		'start',
		'step:isolation',
		'files:starting',
		'activate',
		'request',
		'step:observe',
		'step:seed',
		'step:baseline',
		'files:candidate',
		'request',
		'step:observe',
		'step:verify',
		'remove',
	] );
	assert.match( output, /PASSED: Second scenario, 2\.8\.0 → 9\.0\.0/ );
	assert.equal( existsSync( site.site.input.runDirectory ), false );
} );

test( 'an unavailable archive fails before any container starts', async ( t ) => {
	for ( const fetchImpl of [
		async () => new Response( 'Gone', { status: 404 } ),
		async () => {
			throw new TypeError( 'fetch failed' );
		},
	] ) {
		const { code, calls, output } = await run( t, { fetchImpl } );
		assert.equal( code, 1 );
		assert.match( output, /Stage: +Starting release/ );
		assert.match( output, /Starting version: +2\.8\.0/ );
		assert.match( output, /Candidate version: +9\.0\.0/ );
		assert.match( output, /unavailable/ );
		assert.deepEqual( calls, [ 'local', 'isolated', 'unused' ] );
	}
} );

test( 'a checksum mismatch fails before the archive is unpacked', async ( t ) => {
	const { code, calls, output } = await run( t, {
		fetchImpl: async () => new Response( 'tampered' ),
	} );
	assert.equal( code, 1 );
	assert.match( output, /fails its checksum/ );
	assert.match( output, new RegExp( `Expected ${ ARCHIVE_SHA256 }` ) );
	assert.ok( ! calls.includes( 'start' ) );
} );

test( 'an archive of another version fails', async ( t ) => {
	const { code, output } = await run( t, {
		executor: fakeExecutor( { starting: '2.6.0' } ),
	} );
	assert.equal( code, 1 );
	assert.match( output, /holds version 2\.6\.0, not 2\.8\.0/ );
} );

const failedCheck = () => ( {
	checks: [ { label: 'Signup kept', passed: false, detail: 'Found: []' } ],
	data: null,
} );

test( 'an invalid baseline stops before the candidate and cleans up', async ( t ) => {
	const { code, calls, output } = await run( t, {
		site: fakeSite( { steps: { baseline: failedCheck } } ),
	} );
	assert.equal( code, 1 );
	assert.match( output, /Stage: +Baseline check/ );
	assert.match( output, /✗ Signup kept\n +Found: \[\]/ );
	assert.ok( ! calls.includes( 'files:candidate' ) );
	assert.equal( calls.at( -1 ), 'remove' );
} );

test( 'a failed upgrade check fails although WordPress answers', async ( t ) => {
	const { code, output } = await run( t, {
		site: fakeSite( { steps: { verify: failedCheck } } ),
	} );
	assert.equal( code, 1 );
	assert.match( output, /Stage: +Upgrade check/ );
	assert.match( output, /Candidate version: +9\.0\.0/ );
} );

test( 'a check that asserts nothing fails', async ( t ) => {
	const { code, output } = await run( t, {
		site: fakeSite( {
			steps: { verify: () => ( { checks: [], data: null } ) },
		} ),
	} );
	assert.equal( code, 1 );
	assert.match( output, /recorded no assertions/ );
} );

test( 'a candidate that does not load fails', async ( t ) => {
	const { code, output } = await run( t, {
		site: fakeSite( {
			site: {
				request: async () => ( {
					status: 200,
					loadedVersion: '2.8.0',
				} ),
			},
		} ),
	} );
	assert.equal( code, 1 );
	assert.match( output, /Stage: +Candidate startup/ );
	assert.match( output, /Loaded: 2\.8\.0/ );
} );

test( 'a collision leaves the existing project alone', async ( t ) => {
	const { code, calls } = await run( t, {
		site: fakeSite( {
			site: {
				assertUnused: async () => {
					throw new Error( 'exists' );
				},
			},
		} ),
	} );
	assert.equal( code, 1 );
	assert.ok( ! calls.includes( 'remove' ) );
} );

test( 'failed cleanup fails a passing run', async ( t ) => {
	const { code, output } = await run( t, {
		site: fakeSite( { left: [ 'volume fair_db' ] } ),
	} );
	assert.equal( code, 1 );
	assert.match( output, /Stage: +Cleanup/ );
	assert.match( output, /volume fair_db/ );
} );

test( 'an interruption cleans up and reports the signal', async ( t ) => {
	const controller = new AbortController();
	const { code, calls, output } = await run( t, {
		signal: controller.signal,
		site: fakeSite( {
			steps: { seed: () => controller.abort( 'SIGINT' ) },
		} ),
	} );
	assert.equal( code, 130 );
	assert.match( output, /Interrupted by SIGINT/ );
	assert.match( output, /Stage: +Dataset/ );
	assert.ok( ! calls.includes( 'step:baseline' ) );
	assert.equal( calls.at( -1 ), 'remove' );
} );

test( 'the executor stops the running command when interrupted', async () => {
	const controller = new AbortController();
	const executor = createExecutor( {
		cwd: ROOT,
		env: process.env,
		signal: controller.signal,
	} );
	const running = executor.run( process.execPath, [
		'-e',
		'setTimeout( () => {}, 60000 )',
	] );
	controller.abort( 'SIGTERM' );
	assert.notEqual( ( await running ).code, 0 );
	assert.equal(
		( await executor.run( process.execPath, [ '-v' ] ) ).stderr,
		'Interrupted.'
	);
	const missing = createExecutor( { cwd: ROOT, env: process.env } );
	assert.equal( ( await missing.run( 'no-such-command', [] ) ).code, 127 );
} );
