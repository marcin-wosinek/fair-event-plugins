import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	renameSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
	findProblems,
	MANIFEST,
	screenshotTargets,
	validate,
} from '../validate-e2e-placement.mjs';

const WORKSPACES = [ 'fair-events', 'fair-audience' ];
const GENERATOR = {
	workspace: 'fair-events',
	script: 'screenshots',
	target: 'fair-events/e2e/wordpress-org.spec.js',
};
const LEGACY = 'fair-audience/e2e/participant-deletion.spec.js';

function check( {
	files,
	screenshots = [ GENERATOR ],
	exceptions = [],
	baseExceptions = [ LEGACY ],
	baseFiles = [ LEGACY ],
} ) {
	return findProblems( {
		workspaces: WORKSPACES,
		// The registered generator exists in every fixture.
		files: [ GENERATOR.target, ...files ],
		screenshots,
		exceptions,
		base: {
			exceptions: baseExceptions,
			hasFile: ( file ) => baseFiles.includes( file ),
		},
	} );
}

test( 'screenshot targets come only from screenshots scripts', () => {
	assert.deepEqual(
		screenshotTargets( 'fair-events', {
			screenshots: 'playwright test e2e/wordpress-org.spec.js',
			'screenshots:es':
				'SCREENSHOT_LOCALE=es_ES playwright test e2e/wordpress-org.spec.js --project=chromium',
			'playwright:run': 'playwright test --headed',
			'test:api': 'playwright test src/API/__tests__/',
		} ),
		[
			{
				script: 'screenshots',
				target: 'fair-events/e2e/wordpress-org.spec.js',
			},
			{
				script: 'screenshots:es',
				target: 'fair-events/e2e/wordpress-org.spec.js',
			},
		]
	);
} );

test( 'root behavioral, workspace API specs and registered generators pass', () => {
	assert.deepEqual(
		check( {
			files: [
				'e2e/smoke.spec.js',
				'fair-audience/src/API/__tests__/participants.api.spec.js',
				'fair-events/src/API/__tests__/nested/dates.api.spec.js',
				GENERATOR.target,
				'fair-events/e2e/support/admin.js',
			],
			baseExceptions: [],
		} ),
		[]
	);
} );

test( 'a new workspace behavioral spec fails with the root path and command', () => {
	const problems = check( {
		files: [ 'fair-events/e2e/new-flow.spec.js' ],
		baseExceptions: [],
	} );
	assert.equal( problems.length, 1 );
	assert.match( problems[ 0 ], /fair-events\/e2e\/new-flow\.spec\.js/ );
	assert.match( problems[ 0 ], /e2e\/new-flow\.spec\.js/ );
	assert.match( problems[ 0 ], /npm run test:e2e:local -- e2e\/new-flow/ );
} );

test( 'spec variants and other workspace folders are checked too', () => {
	const problems = check( {
		files: [
			'fair-events/tests/flow.spec.ts',
			'fair-audience/e2e/flow.spec.mjs',
		],
		baseExceptions: [],
	} );
	assert.equal( problems.length, 2 );
} );

test( 'an API spec outside src/API/__tests__ names its supported path', () => {
	const problems = check( {
		files: [ 'fair-audience/e2e/participants.api.spec.js' ],
		baseExceptions: [],
	} );
	assert.equal( problems.length, 1 );
	assert.match(
		problems[ 0 ],
		/fair-audience\/src\/API\/__tests__\/participants\.api\.spec\.js/
	);
} );

test( 'an unregistered screenshot lookalike gets no exemption', () => {
	const problems = check( {
		files: [ 'fair-audience/e2e/wordpress-org.spec.js' ],
		baseExceptions: [],
	} );
	assert.equal( problems.length, 1 );
	assert.match(
		problems[ 0 ],
		/fair-audience\/e2e\/wordpress-org\.spec\.js/
	);
} );

test( 'a screenshot script must name an existing spec file', () => {
	const problems = check( {
		files: [ 'fair-events/e2e/flow.spec.js' ],
		screenshots: [
			{
				workspace: 'fair-events',
				script: 'screenshots',
				target: 'fair-events/e2e',
			},
		],
		baseExceptions: [],
	} );
	// A directory target exempts nothing: both specs under it still fail.
	assert.equal( problems.length, 3 );
	assert.match(
		problems[ 0 ],
		/"screenshots" script targets fair-events\/e2e/
	);
} );

test( 'a grandfathered spec at its exact path passes', () => {
	assert.deepEqual(
		check( { files: [ LEGACY ], exceptions: [ LEGACY ] } ),
		[]
	);
} );

test( 'a manifest addition is rejected once the base has the manifest', () => {
	const added = 'fair-events/e2e/new-flow.spec.js';
	const problems = check( {
		files: [ LEGACY, added ],
		exceptions: [ LEGACY, added ],
		baseFiles: [ LEGACY, added ],
	} );
	assert.equal( problems.length, 1 );
	assert.match( problems[ 0 ], /adds fair-events\/e2e\/new-flow\.spec\.js/ );
	assert.match( problems[ 0 ], /repository-root e2e\// );
} );

test( 'a renamed grandfathered spec cannot carry its exception', () => {
	const renamed = 'fair-audience/e2e/participant-removal.spec.js';
	const problems = check( {
		files: [ renamed ],
		exceptions: [ LEGACY, renamed ],
	} );
	assert.equal( problems.length, 2 );
	assert.ok(
		problems.some( ( p ) =>
			/lists .*participant-deletion.*no longer exists/.test( p )
		)
	);
	assert.ok(
		problems.some( ( p ) => /adds .*participant-removal/.test( p ) )
	);
} );

test( 'during rollout only specs on the base can be grandfathered', () => {
	const added = 'fair-events/e2e/new-flow.spec.js';
	const problems = check( {
		files: [ LEGACY, added ],
		exceptions: [ LEGACY, added ],
		baseExceptions: null,
		baseFiles: [ LEGACY ],
	} );
	assert.equal( problems.length, 1 );
	assert.match(
		problems[ 0 ],
		/new-flow\.spec\.js, which does not exist on the base/
	);
} );

test( 'a moved spec leaves a stale entry until it is removed', () => {
	const moved = [ 'e2e/participant-deletion.spec.js' ];
	const stale = check( { files: moved, exceptions: [ LEGACY ] } );
	assert.equal( stale.length, 1 );
	assert.match(
		stale[ 0 ],
		/participant-deletion\.spec\.js, which no longer exists/
	);
	assert.match( stale[ 0 ], /Remove the stale entry/ );

	assert.deepEqual( check( { files: moved, exceptions: [] } ), [] );
} );

test( 'entries for API specs, generators or duplicates are rejected', () => {
	const api = 'fair-audience/src/API/__tests__/participants.api.spec.js';
	const problems = check( {
		files: [ LEGACY, api, GENERATOR.target ],
		exceptions: [ LEGACY, LEGACY, api, GENERATOR.target ],
		baseExceptions: [ LEGACY, api, GENERATOR.target ],
	} );
	assert.equal( problems.length, 3 );
	assert.match( problems[ 0 ], /more than once/ );
	assert.match( problems[ 1 ], /needs no exception/ );
	assert.match( problems[ 2 ], /needs no exception/ );
} );

function git( cwd, ...args ) {
	return execFileSync( 'git', args, { cwd, encoding: 'utf8' } );
}

function write( root, file, content ) {
	mkdirSync( path.dirname( path.join( root, file ) ), { recursive: true } );
	writeFileSync( path.join( root, file ), content );
}

function fixtureRepo( { withManifest } ) {
	const root = mkdtempSync( path.join( tmpdir(), 'e2e-placement-' ) );
	git( root, 'init', '-q', '-b', 'main' );
	git( root, 'config', 'user.email', 'test@example.com' );
	git( root, 'config', 'user.name', 'Test' );
	write(
		root,
		'package.json',
		JSON.stringify( { workspaces: [ 'fair-audience' ] } )
	);
	write( root, LEGACY, '' );
	if ( withManifest ) {
		write( root, MANIFEST, JSON.stringify( { exceptions: [ LEGACY ] } ) );
	}
	git( root, 'add', '-A' );
	git( root, 'commit', '-q', '-m', 'base' );
	git( root, 'checkout', '-q', '-b', 'topic' );
	return root;
}

test( 'the rollout PR may seed the manifest from specs on the base', ( t ) => {
	const root = fixtureRepo( { withManifest: false } );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	write( root, MANIFEST, JSON.stringify( { exceptions: [ LEGACY ] } ) );
	assert.deepEqual( validate( { root, base: 'main' } ).problems, [] );
} );

test( 'a moved spec with its entry removed passes against the base', ( t ) => {
	const root = fixtureRepo( { withManifest: true } );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	mkdirSync( path.join( root, 'e2e' ) );
	renameSync(
		path.join( root, LEGACY ),
		path.join( root, 'e2e/participant-deletion.spec.js' )
	);
	assert.equal( validate( { root, base: 'main' } ).problems.length, 1 );

	write( root, MANIFEST, JSON.stringify( { exceptions: [] } ) );
	assert.deepEqual( validate( { root, base: 'main' } ).problems, [] );
} );

test( 'an untracked new workspace spec fails against the base', ( t ) => {
	const root = fixtureRepo( { withManifest: true } );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	write( root, 'fair-audience/e2e/new-flow.spec.js', '' );
	const { problems } = validate( { root, base: 'main' } );
	assert.equal( problems.length, 1 );
	assert.match( problems[ 0 ], /fair-audience\/e2e\/new-flow\.spec\.js/ );
} );

test( 'an unresolvable base fails with fetch instructions', ( t ) => {
	const root = fixtureRepo( { withManifest: true } );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	assert.throws(
		() => validate( { root, base: 'origin/main' } ),
		/Cannot resolve the base origin\/main.*git fetch origin main.*fetch-depth: 0/
	);
} );
