/**
 * Publish mode selection from the CI release archive (#2505).
 *
 * Runs scripts/release-asset.mjs as the workflow does, against a fake `gh`
 * (fixtures/fake-gh.mjs) that answers from a scenario file. Nothing contacts
 * GitHub.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	GH_CANDIDATES,
	parseArgs,
	parseIncludeOutput,
	resolveGh,
} from '../release-asset.mjs';
import {
	installFakeGh,
	releaseBody,
	writeReleaseAssetWrapper,
} from './fixtures/fake-gh.mjs';
import { VERSION, writeArchive } from './fixtures/svn-release.mjs';

const SCRIPT = new URL( '../release-asset.mjs', import.meta.url ).pathname;
const PLUGIN = 'fair-events';
const ASSET = `${ PLUGIN }.${ VERSION }.zip`;
const REPO = 'example/repo';

/**
 * Runs the CLI with a scenario. `scenario` may be a function receiving the
 * fixture ZIP path and size.
 */
function lookup( scenario, { args } = {} ) {
	const dir = mkdtempSync( join( tmpdir(), 'release-asset-' ) );
	try {
		const bin = join( dir, 'bin' );
		mkdirSync( bin );
		const wrapper = writeReleaseAssetWrapper(
			join( dir, 'release-asset.mjs' ),
			{
				modulePath: SCRIPT,
				gh: installFakeGh( bin ),
			}
		);
		const zip = writeArchive( join( dir, 'fixture.zip' ), undefined, {
			plugin: PLUGIN,
		} );
		const size = statSync( zip ).size;
		const scenarioFile = join( dir, 'scenario.json' );
		writeFileSync(
			scenarioFile,
			JSON.stringify(
				typeof scenario === 'function'
					? scenario( { zip, size } )
					: scenario
			)
		);
		const output = join( dir, 'github-output' );
		const log = join( dir, 'gh-log' );
		writeFileSync( output, '' );
		writeFileSync( log, '' );
		const dist = join( dir, 'release', 'dist' );
		const result = spawnSync(
			process.execPath,
			[
				wrapper,
				...( args || [
					'--repo',
					REPO,
					'--plugin',
					PLUGIN,
					'--version',
					VERSION,
					'--dir',
					dist,
				] ),
			],
			{
				cwd: dir,
				encoding: 'utf8',
				env: {
					PATH: process.env.PATH,
					GITHUB_OUTPUT: output,
					FAKE_GH_SCENARIO: scenarioFile,
					FAKE_GH_LOG: log,
				},
			}
		);
		return {
			status: result.status,
			stdout: result.stdout,
			stderr: result.stderr,
			output: readFileSync( output, 'utf8' ),
			gh: readFileSync( log, 'utf8' )
				.split( '\n' )
				.filter( Boolean )
				.map( ( line ) => JSON.parse( line ) ),
			dist: existsSync( dist ) ? readdirSync( dist ).sort() : [],
			downloaded: existsSync( join( dist, ASSET ) )
				? readFileSync( join( dist, ASSET ) )
				: null,
			fixture: readFileSync( zip ),
		};
	} finally {
		rmSync( dir, { recursive: true, force: true } );
	}
}

const LOOKUP_CALL = [
	'api',
	'--include',
	'-H',
	'Accept: application/vnd.github+json',
	`repos/${ REPO }/releases/tags/build-${ VERSION }`,
];

function withAsset( extra = {} ) {
	return ( { zip, size } ) => ( {
		release: {
			status: 200,
			body: releaseBody( [
				{
					id: 11,
					name: `${ PLUGIN }-experimental.${ VERSION }.zip`,
					size: 1,
				},
				{ id: 12, name: ASSET, size },
			] ),
		},
		assets: { 12: { file: zip, ...extra } },
	} );
}

function assertStopped( run, pattern ) {
	assert.equal( run.status, 1, run.stdout + run.stderr );
	assert.match( run.stdout, /^::error::/m );
	assert.match( run.stderr, pattern );
	assert.equal( run.output, '', 'no mode is selected' );
	assert.deepEqual( run.dist, [], 'no archive or partial file is left' );
}

// --- Selection ---------------------------------------------------------------

test( 'reuse: downloads the exact asset and selects reuse', () => {
	const run = lookup( withAsset() );
	assert.equal( run.status, 0, run.stderr );
	assert.equal( run.output, 'mode=reuse\n' );
	assert.match( run.stdout, /::notice::Mode reuse: downloaded fair-events/ );
	assert.deepEqual( run.gh, [
		LOOKUP_CALL,
		[
			'api',
			'-H',
			'Accept: application/octet-stream',
			`repos/${ REPO }/releases/assets/12`,
		],
	] );
	assert.deepEqual( run.dist, [ ASSET ] );
	assert.ok(
		run.downloaded.equals( run.fixture ),
		'byte-identical download'
	);
} );

test( 'rebuild: a confirmed missing release selects rebuild', () => {
	const run = lookup( {
		release: {
			status: 404,
			body: { message: 'Not Found', status: '404' },
		},
	} );
	assert.equal( run.status, 0, run.stderr );
	assert.equal( run.output, 'mode=rebuild\n' );
	assert.match(
		run.stdout,
		/release build-3\.4\.5 does not exist \(HTTP 404\)/
	);
	assert.deepEqual( run.gh, [ LOOKUP_CALL ] );
	assert.deepEqual( run.dist, [] );
} );

test( 'rebuild: a release without the exact asset selects rebuild', () => {
	const run = lookup( {
		release: {
			status: 200,
			body: releaseBody( [
				// Near misses never match: other plugins, other versions,
				// build-suffixed versions.
				{
					id: 1,
					name: `${ PLUGIN }-experimental.${ VERSION }.zip`,
					size: 1,
				},
				{ id: 2, name: `${ PLUGIN }.${ VERSION }-3-gabc.zip`, size: 1 },
				{ id: 3, name: `${ PLUGIN }.9.9.9.zip`, size: 1 },
				{ id: 4, name: `x${ ASSET }`, size: 1 },
			] ),
		},
	} );
	assert.equal( run.status, 0, run.stderr );
	assert.equal( run.output, 'mode=rebuild\n' );
	assert.match( run.stdout, /has no fair-events\.3\.4\.5\.zip asset/ );
	assert.deepEqual( run.gh, [ LOOKUP_CALL ] );
} );

// --- Failures stop the workflow ----------------------------------------------

test( 'an invalid token stops with a diagnostic', () => {
	const run = lookup( {
		release: { status: 401, body: { message: 'Bad credentials' } },
	} );
	assertStopped( run, /rejected the token \(HTTP 401\)/ );
} );

test( 'rate limits stop with the reset time', () => {
	const reset = 1893456000;
	for ( const [ status, headers ] of [
		[ 403, { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': reset } ],
		[ 429, { 'Retry-After': '60' } ],
	] ) {
		const run = lookup( {
			release: { status, headers, body: { message: 'rate limit' } },
		} );
		assertStopped(
			run,
			new RegExp( `rate limit was hit \\(HTTP ${ status }\\)` )
		);
		if ( status === 403 ) {
			assert.match( run.stderr, /resets at 2030-01-01T00:00:00\.000Z/ );
		}
	}
} );

test( 'a forbidden lookup without a rate limit names the permission', () => {
	const run = lookup( {
		release: {
			status: 403,
			headers: { 'X-RateLimit-Remaining': '4999' },
			body: { message: 'Resource not accessible by integration' },
		},
	} );
	assertStopped( run, /contents: read permission/ );
} );

test( 'server and network errors stop instead of rebuilding', () => {
	assertStopped(
		lookup( { release: { status: 502, body: 'Bad gateway' } } ),
		/answered HTTP 502/
	);
	assertStopped(
		lookup( {
			release: {
				network:
					'error connecting to api.github.com: dial tcp: i/o timeout',
			},
		} ),
		/without an HTTP response \(error connecting to api\.github\.com/
	);
} );

test( 'a malformed release response stops', () => {
	for ( const body of [
		'<html>proxy error</html>',
		{ id: 1 },
		{ id: 1, assets: [ { name: ASSET } ] },
		{ id: 1, assets: [ null ] },
	] ) {
		assertStopped(
			lookup( { release: { status: 200, body } } ),
			/not a release with an asset list/
		);
	}
} );

test( 'an asset that is not fully uploaded stops', () => {
	const run = lookup( ( { zip, size } ) => ( {
		release: {
			status: 200,
			body: releaseBody( [
				{ id: 12, name: ASSET, size, state: 'starter' },
			] ),
		},
		assets: { 12: { file: zip } },
	} ) );
	assertStopped( run, /not fully uploaded/ );
	assert.equal( run.gh.length, 1, 'nothing is downloaded' );
} );

test( 'a failed download after the lookup stops and leaves no file', () => {
	const run = lookup( withAsset( { bytes: 100, exit: 1 } ) );
	assertStopped(
		run,
		/Downloading fair-events\.3\.4\.5\.zip .* failed \(error: stream error/
	);
} );

test( 'an incomplete download stops even when gh reports success', () => {
	const run = lookup( withAsset( { bytes: 100 } ) );
	assertStopped( run, /was incomplete: got 100 of \d+ bytes/ );
} );

// --- Arguments -----------------------------------------------------------------

test( 'invalid arguments stop before calling gh, without echoing them', () => {
	const hostile = '1.2.3$(touch PWNED)';
	for ( const [ args, pattern ] of [
		[
			[
				'--repo',
				REPO,
				'--plugin',
				PLUGIN,
				'--version',
				hostile,
				'--dir',
				'd',
			],
			/MAJOR/,
		],
		[
			[
				'--repo',
				REPO,
				'--plugin',
				'../x',
				'--version',
				'1.2.3',
				'--dir',
				'd',
			],
			/plugin slug/,
		],
		[
			[
				'--repo',
				'a/b/c',
				'--plugin',
				PLUGIN,
				'--version',
				'1.2.3',
				'--dir',
				'd',
			],
			/<owner>\/<name>/,
		],
		[
			[ '--repo', REPO, '--plugin', PLUGIN, '--version', '1.2.3' ],
			/Missing --dir/,
		],
		[ [ '--repo', REPO, '--repo', REPO ], /more than once/ ],
		[ [ '--bogus' ], /Unknown argument/ ],
	] ) {
		const run = lookup( { release: { status: 404, body: {} } }, { args } );
		assert.equal( run.status, 1, JSON.stringify( args ) );
		assert.match( run.stderr, pattern, JSON.stringify( args ) );
		assert.ok( ! ( run.stdout + run.stderr ).includes( 'PWNED' ) );
		assert.deepEqual( run.gh, [], 'gh is never called' );
	}
	assert.deepEqual(
		parseArgs( [
			'--repo=o/r',
			'--plugin',
			'fair-events',
			'--version=1.2.3',
			'--dir',
			'd',
		] ),
		{ repo: 'o/r', plugin: 'fair-events', version: '1.2.3', dir: 'd' }
	);
} );

test( 'parseIncludeOutput reads the status, headers and body', () => {
	assert.deepEqual(
		parseIncludeOutput(
			'HTTP/2.0 200 OK\r\nX-RateLimit-Remaining: 5\r\n\r\n{"id":1}'
		),
		{
			status: 200,
			headers: { 'x-ratelimit-remaining': '5' },
			body: '{"id":1}',
		}
	);
	assert.equal( parseIncludeOutput( '' ).status, null );
	assert.equal( parseIncludeOutput( '{"status":"404"}' ).status, null );
} );

test( 'gh runs only from fixed system locations', () => {
	assert.ok( GH_CANDIDATES.every( ( path ) => path.startsWith( '/' ) ) );
	assert.ok(
		GH_CANDIDATES.includes( '/usr/bin/gh' ),
		'the Ubuntu runner path'
	);
	const dir = mkdtempSync( join( tmpdir(), 'release-asset-gh-' ) );
	try {
		const present = installFakeGh( dir );
		assert.equal(
			resolveGh( [ join( dir, 'missing' ), present ] ),
			present
		);
		assert.throws(
			() => resolveGh( [ join( dir, 'missing' ) ] ),
			/GitHub CLI was not found/
		);
	} finally {
		rmSync( dir, { recursive: true, force: true } );
	}
} );
