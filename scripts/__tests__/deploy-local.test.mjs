/**
 * Regression check for the local deploy summary (#2711): the output must not
 * disclose the SSH account, hostname, port or remote path, while the
 * configured destination keeps driving the rsync and ssh calls.
 *
 * The script runs from a temporary copy with a dummy `.deploy/<env>.env`, a
 * placeholder plugin ZIP and stub `rsync`, `ssh` and `unzip` commands that
 * only record their arguments. Nothing here contacts a server.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	chmodSync,
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve( dirname( fileURLToPath( import.meta.url ) ), '..', '..' );
const SCRIPTS = [
	'deploy-local.js',
	'plugin-workspaces.mjs',
	'version-stamp.mjs',
	'block-docs.mjs',
	'block-docs-archive.mjs',
];

const ACCOUNT = 'dummyaccount';
const HOST = 'dummy-host.invalid';
const PORT = '2222';
const REMOTE_PATH = '/srv/dummy/wp-content/plugins';
const PLUGIN = 'fair-events';
const SEP = '\u001e';
const ARG_SEP = '\u001f';

const STUB = `#!/bin/bash
{
	printf '%s' "$(basename "$0")"
	for arg in "$@"; do printf '\\037%s' "$arg"; done
	printf '\\036'
} >> "$STUB_LOG"
`;

// Stands in for unzip: creates the extracted plugin directory.
const UNZIP_STUB = `#!/bin/bash
mkdir -p "\${@: -1}/${ PLUGIN }"
`;

function runDeploy( extraArgs ) {
	const dir = mkdtempSync( join( tmpdir(), 'deploy-local-' ) );
	try {
		const scriptsDir = join( dir, 'scripts' );
		mkdirSync( scriptsDir );
		for ( const file of SCRIPTS )
			copyFileSync(
				join( ROOT, 'scripts', file ),
				join( scriptsDir, file )
			);
		symlinkSync(
			join( ROOT, 'node_modules' ),
			join( dir, 'node_modules' )
		);
		writeFileSync(
			join( dir, 'package.json' ),
			JSON.stringify( { name: 'fixture', workspaces: [ PLUGIN ] } )
		);

		mkdirSync( join( dir, '.deploy' ) );
		writeFileSync(
			join( dir, '.deploy', 'testenv.env' ),
			[
				`SSH_HOST=${ HOST }`,
				`SSH_PORT=${ PORT }`,
				`SSH_USER=${ ACCOUNT }`,
				`WORDPRESS_PLUGINS_PATH=${ REMOTE_PATH }`,
				`PLUGINS_TO_DEPLOY=${ PLUGIN }`,
			].join( '\n' )
		);
		mkdirSync( join( dir, 'dist' ) );
		writeFileSync( join( dir, 'dist', `${ PLUGIN }.zip` ), 'placeholder' );

		const bin = join( dir, 'bin' );
		mkdirSync( bin );
		for ( const name of [ 'rsync', 'ssh' ] ) {
			writeFileSync( join( bin, name ), STUB );
			chmodSync( join( bin, name ), 0o755 );
		}
		writeFileSync( join( bin, 'unzip' ), UNZIP_STUB );
		chmodSync( join( bin, 'unzip' ), 0o755 );

		const log = join( dir, 'stub.log' );
		writeFileSync( log, '' );
		const result = spawnSync(
			process.execPath,
			[
				join( scriptsDir, 'deploy-local.js' ),
				'--env=testenv',
				'--skip-build',
				...extraArgs,
			],
			{
				cwd: dir,
				encoding: 'utf8',
				env: {
					...process.env,
					PATH: `${ bin }:${ process.env.PATH }`,
					STUB_LOG: log,
				},
			}
		);
		const calls = readFileSync( log, 'utf8' )
			.split( SEP )
			.filter( Boolean )
			.map( ( call ) => call.split( ARG_SEP ) );
		return {
			status: result.status,
			output: `${ result.stdout }${ result.stderr }`,
			rsync: calls.filter( ( [ name ] ) => name === 'rsync' ),
			ssh: calls.filter( ( [ name ] ) => name === 'ssh' ),
		};
	} finally {
		rmSync( dir, { recursive: true, force: true } );
	}
}

function assertSanitized( output ) {
	assert.match( output, /testenv/ );
	assert.match( output, new RegExp( PLUGIN ) );
	for ( const secret of [ ACCOUNT, HOST, PORT, REMOTE_PATH ] )
		assert.ok(
			! output.includes( secret ),
			`output discloses ${ secret }:\n${ output }`
		);
}

test( 'normal deploy hides SSH details but still uses them', () => {
	const run = runDeploy( [] );
	assert.equal( run.status, 0, run.output );
	assertSanitized( run.output );

	assert.equal( run.rsync.length, 1 );
	assert.ok( ! run.rsync[ 0 ].includes( '--dry-run' ) );
	assert.ok(
		run.rsync[ 0 ].includes(
			`${ ACCOUNT }@${ HOST }:${ REMOTE_PATH }/${ PLUGIN }/`
		)
	);
	assert.ok(
		run.rsync[ 0 ].some( ( arg ) => arg.includes( `-p ${ PORT }` ) )
	);

	assert.equal( run.ssh.length, 1 );
	assert.ok( run.ssh[ 0 ].includes( `${ ACCOUNT }@${ HOST }` ) );
	assert.equal( run.ssh[ 0 ][ run.ssh[ 0 ].indexOf( '-p' ) + 1 ], PORT );
} );

test( 'dry run hides SSH details, keeps the destination, skips ssh', () => {
	const run = runDeploy( [ '--dry-run' ] );
	assert.equal( run.status, 0, run.output );
	assertSanitized( run.output );
	assert.match( run.output, /Dry run: yes/ );

	assert.equal( run.rsync.length, 1 );
	assert.ok( run.rsync[ 0 ].includes( '--dry-run' ) );
	assert.ok(
		run.rsync[ 0 ].includes(
			`${ ACCOUNT }@${ HOST }:${ REMOTE_PATH }/${ PLUGIN }/`
		)
	);
	assert.ok(
		run.rsync[ 0 ].some( ( arg ) => arg.includes( `-p ${ PORT }` ) )
	);
	assert.equal( run.ssh.length, 0 );
} );
