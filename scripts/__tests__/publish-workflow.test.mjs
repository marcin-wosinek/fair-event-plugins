/**
 * WordPress.org publish workflow, both branches end to end (#2505).
 *
 * Runs the job steps of .github/workflows/publish-to-svn.yml in order, with
 * their `if:` conditions, working directories and environment, in a
 * temporary workspace laid out like the runner's:
 *
 * - `tools/scripts/` holds this revision's release tooling, copied with no
 *   node_modules anywhere above it (the sparse "Checkout release tooling");
 * - `release/` is the shared synthetic release (fixtures/svn-release.mjs)
 *   with a temporary local SVN working copy, standing in for the tag.
 *
 * `gh` is a fake that serves release metadata and the fixture ZIP; `npm`,
 * `composer` and `wp` are recorders (`npm run svn:*` runs for real, `wp
 * dist-archive` writes the fixture ZIP). Action steps (`uses:`) and runner
 * provisioning steps are not run. No credentials are used and nothing is
 * published: the SVN repository is a local `file://` one. Dry runs assert
 * that its revision never moves; live runs commit only to it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	installFakeGh,
	releaseBody,
	writeReleaseAssetWrapper,
} from './fixtures/fake-gh.mjs';
import {
	LISTING_ASSETS,
	SIBLING_VERSION,
	STABLE_VERSION,
	VERSION,
	archiveFiles,
	assertArchiveTree,
	backfillSvn,
	createReleaseRoot,
	hasSvn,
	initialSvn,
	snapshot,
	svnStatus,
	writeArchive,
} from './fixtures/svn-release.mjs';
import { ROOT, stepInfo, stepNames } from './fixtures/workflow-steps.mjs';

const WORKFLOW = 'publish-to-svn';
// A dispatchable plugin: the real CLIs only accept supported slugs.
const PLUGIN = 'fair-calendar-button';
const ASSET = `${ PLUGIN }.${ VERSION }.zip`;
const TOOLS = [
	'release-asset.mjs',
	'svn-tag.cjs',
	'verify-dist-archive.cjs',
	'block-docs-archive.mjs',
];
// Runner provisioning; the test environment already has svn and needs no
// real WP-CLI.
const PROVISIONING = [
	'Install Subversion',
	'Install WP-CLI',
	'Install WP-CLI dist-archive command',
];
const svn = { skip: hasSvn() ? false : 'svn and svnadmin are not installed' };

const REAL_NPM = spawnSync( 'sh', [ '-c', 'command -v npm' ], {
	encoding: 'utf8',
} ).stdout.trim();

/** Records `<name> args...` as one JSON line; `npm run svn:*` really runs. */
const RECORDER = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const name = path.basename(process.argv[1]);
const args = process.argv.slice(2);
fs.appendFileSync(process.env.TOOL_LOG, JSON.stringify({ name, args, cwd: process.cwd() }) + '\\n');
if (name === 'npm' && args[0] === 'run' && /^svn:/.test(args[1] || '')) {
	const result = spawnSync(process.env.REAL_NPM, args, { stdio: 'inherit' });
	process.exit(result.status === null ? 1 : result.status);
}
if (name === 'wp' && args[0] === 'dist-archive') {
	fs.mkdirSync(args[2], { recursive: true });
	fs.copyFileSync(process.env.WP_ARCHIVE, path.join(args[2], args[1] + '.' + process.env.VERSION + '.zip'));
}
`;

/** A tag's own release helpers, from before #2503. Running them fails. */
const PREDATING_HELPER = `require('node:fs').writeFileSync(require('node:path').join(__dirname, '..', 'PREDATING_HELPER_RAN'), '');
console.error('Usage: node scripts/svn-tag.cjs <plugin>');
process.exit(1);
`;

/**
 * Builds the workspace. `scenario({zip, size})` returns the fake gh
 * scenario; `zip` is the CI-built fixture archive.
 */
function createWorkspace( scenario, { servedZip, svnFiles } = {} ) {
	const work = realpathSync(
		mkdtempSync( join( tmpdir(), 'publish-workflow-' ) )
	);
	const toolsDir = join( work, 'tools', 'scripts' );
	mkdirSync( toolsDir, { recursive: true } );
	for ( const file of TOOLS ) {
		copyFileSync( join( ROOT, 'scripts', file ), join( toolsDir, file ) );
	}
	// The lookup runs gh only from fixed system paths. The step's
	// `tools/scripts/release-asset.mjs` runs the copied module with the fake.
	copyFileSync(
		join( toolsDir, 'release-asset.mjs' ),
		join( toolsDir, 'release-asset-module.mjs' )
	);

	const fixture = createReleaseRoot( {
		root: join( work, 'release' ),
		plugin: PLUGIN,
		svnFiles,
		pluginScripts: {
			'svn:checkout': 'test -d svn/.svn',
			'svn:copy': `cp -r readme.txt ${ PLUGIN }.php src languages CHANGELOG.md svn/trunk; cp assets/* svn/assets`,
		},
	} );
	mkdirSync( join( fixture.root, 'scripts' ) );
	for ( const file of [ 'svn-tag.cjs', 'verify-dist-archive.cjs' ] ) {
		writeFileSync(
			join( fixture.root, 'scripts', file ),
			PREDATING_HELPER
		);
	}

	const bin = join( work, 'bin' );
	mkdirSync( bin );
	writeReleaseAssetWrapper( join( toolsDir, 'release-asset.mjs' ), {
		modulePath: join( toolsDir, 'release-asset-module.mjs' ),
		gh: installFakeGh( bin ),
	} );
	for ( const name of [ 'npm', 'composer', 'wp' ] ) {
		writeFileSync( join( bin, name ), RECORDER );
		chmodSync( join( bin, name ), 0o755 );
	}

	// What CI built and uploaded, and what `wp dist-archive` would build.
	const built = writeArchive(
		join( work, 'ci-build.zip' ),
		archiveFiles( PLUGIN ),
		{
			plugin: PLUGIN,
		}
	);
	const zip = servedZip ? servedZip( work ) : built;
	const scenarioFile = join( work, 'gh-scenario.json' );
	writeFileSync(
		scenarioFile,
		JSON.stringify( scenario( { zip, size: statSync( zip ).size } ) )
	);
	for ( const name of [ 'github-output', 'gh-log', 'tool-log' ] ) {
		writeFileSync( join( work, name ), '' );
	}
	mkdirSync( join( work, 'runner-temp' ) );
	mkdirSync( join( work, 'home' ) );
	return { work, fixture, bin, built, scenarioFile };
}

function evaluateCondition( condition, state ) {
	if ( condition === null ) {
		return true;
	}
	if ( condition.includes( ' && ' ) ) {
		return condition
			.split( ' && ' )
			.every( ( part ) => evaluateCondition( part, state ) );
	}
	let match = condition.match( /^steps\.asset\.outputs\.mode == '(\w+)'$/ );
	if ( match ) {
		return state.mode === match[ 1 ];
	}
	match = condition.match( /^inputs\.dry_run == (true|false)$/ );
	if ( match ) {
		return String( state.dryRun ) === match[ 1 ];
	}
	match = condition.match( /^inputs\.tag_only == (true|false)$/ );
	if ( match ) {
		return String( state.tagOnly ) === match[ 1 ];
	}
	throw new Error( `Unsupported condition: ${ condition }` );
}

function evaluateValue( value, state, workspace ) {
	return value.replace( /\$\{\{ ([^}]+) \}\}/g, ( whole, expression ) => {
		switch ( expression ) {
			case 'github.token':
				return 'fake-actions-token';
			case 'runner.temp':
				return join( workspace.work, 'runner-temp' );
			case 'steps.asset.outputs.mode':
				return state.mode || '';
			case 'inputs.plugin':
				return PLUGIN;
			case 'secrets.WPORG_SVN_USERNAME':
			case 'secrets.WPORG_SVN_PASSWORD':
				return 'fake';
			default:
				throw new Error( `Unsupported expression: ${ whole }` );
		}
	} );
}

/**
 * Runs the job's steps in order until one fails, as a dry run by default.
 * `beforeStep( name )` can change the workspace right before a step runs.
 *
 * @return {{steps: object[], mode: ?string, failed: ?string, tools: object[], gh: string[][]}}
 */
function runWorkflow(
	workspace,
	{ dryRun = true, tagOnly = false, beforeStep = () => {} } = {}
) {
	const state = { mode: null, dryRun, tagOnly };
	const steps = [];
	let failed = null;
	const output = join( workspace.work, 'github-output' );
	for ( const name of stepNames( WORKFLOW ) ) {
		const info = stepInfo( WORKFLOW, name );
		const runs = evaluateCondition( info.condition, state );
		const entry = { name, runs, executed: false };
		steps.push( entry );
		if ( ! runs || info.uses || PROVISIONING.includes( name ) ) {
			continue;
		}
		const env = {
			PATH: `${ workspace.bin }:${ process.env.PATH }`,
			HOME: join( workspace.work, 'home' ),
			GITHUB_OUTPUT: output,
			GITHUB_REPOSITORY: 'example/repo',
			PLUGIN,
			VERSION,
			TAG_ONLY: String( tagOnly ),
			REAL_NPM,
			TOOL_LOG: join( workspace.work, 'tool-log' ),
			WP_ARCHIVE: workspace.built,
			FAKE_GH_SCENARIO: workspace.scenarioFile,
			FAKE_GH_LOG: join( workspace.work, 'gh-log' ),
		};
		for ( const [ key, value ] of Object.entries( info.env ) ) {
			env[ key ] = evaluateValue( value, state, workspace );
		}
		const cwd = info.workingDirectory
			? join(
					workspace.work,
					evaluateValue( info.workingDirectory, state, workspace )
				)
			: workspace.work;
		beforeStep( name );
		const result = spawnSync(
			'bash',
			[ '--noprofile', '--norc', '-eo', 'pipefail', '-c', info.script ],
			{ cwd, env, encoding: 'utf8' }
		);
		entry.executed = true;
		entry.status = result.status;
		entry.stdout = result.stdout;
		entry.stderr = result.stderr;
		if ( name === 'Look up pre-built release archive' ) {
			const line = readFileSync( output, 'utf8' ).match( /^mode=(.*)$/m );
			state.mode = line ? line[ 1 ] : null;
		}
		if ( result.status !== 0 ) {
			failed = name;
			break;
		}
	}
	const lines = ( file ) =>
		readFileSync( join( workspace.work, file ), 'utf8' )
			.split( '\n' )
			.filter( Boolean )
			.map( ( line ) => JSON.parse( line ) );
	return {
		steps,
		mode: state.mode,
		failed,
		tools: lines( 'tool-log' ).map( ( { name, args, cwd } ) => ( {
			call: [ name, ...args ],
			cwd: cwd.slice( workspace.work.length + 1 ),
		} ) ),
		gh: lines( 'gh-log' ),
	};
}

function executed( run ) {
	return run.steps
		.filter( ( step ) => step.executed )
		.map( ( step ) => step.name );
}

function svnRevision( svnDir ) {
	return execFileSync(
		'svn',
		[ 'info', '--show-item', 'revision', '-r', 'HEAD' ],
		{
			cwd: svnDir,
			encoding: 'utf8',
		}
	).trim();
}

function initialTree( prefix ) {
	return Object.fromEntries(
		Object.entries( initialSvn( PLUGIN ) )
			.filter( ( [ file ] ) => file.startsWith( `${ prefix }/` ) )
			.map( ( [ file, content ] ) => [
				file.slice( prefix.length + 1 ),
				content,
			] )
	);
}

/** Shared expectations for a completed dry run. */
function assertDryRun( run, workspace ) {
	const { fixture } = workspace;
	assert.equal(
		run.failed,
		null,
		JSON.stringify( run.steps.at( -1 ), null, 2 )
	);
	assert.ok( executed( run ).includes( 'Stage SVN changes' ) );
	assert.ok( executed( run ).includes( 'Dry-run notice' ) );
	assert.equal(
		run.steps.find(
			( step ) => step.name === 'Commit to WordPress.org SVN'
		).runs,
		false
	);
	assert.equal( svnRevision( fixture.svnDir ), '1', 'nothing was committed' );
	assert.equal(
		existsSync( join( fixture.root, 'PREDATING_HELPER_RAN' ) ),
		false,
		'the tag’s own release helpers never run'
	);
	assertArchiveTree(
		join( fixture.svnDir, 'tags', VERSION ),
		'the tag holds the archive',
		PLUGIN
	);
	assert.deepEqual(
		snapshot( join( fixture.svnDir, 'tags', SIBLING_VERSION ) ),
		initialTree( `tags/${ SIBLING_VERSION }` ),
		'sibling tags are preserved'
	);
	assert.deepEqual( snapshot( join( fixture.svnDir, 'assets' ) ), {
		...LISTING_ASSETS,
	} );
	const status = svnStatus( fixture.svnDir );
	const tag = `tags/${ VERSION }`;
	for ( const file of Object.keys( archiveFiles( PLUGIN ) ) ) {
		assert.ok(
			status.includes( `A       ${ tag }/${ file }` ),
			`${ file } is staged in the tag:\n${ status.join( '\n' ) }`
		);
	}
	assert.ok(
		status.includes( `!       ${ tag }/stale.txt` ),
		status.join( '\n' )
	);
	assert.ok( status.includes( 'M       assets/banner-772x250.png' ) );
	assert.ok( status.includes( 'A       assets/screenshot-1.png' ) );
	assert.ok(
		! status.some( ( line ) => line.includes( SIBLING_VERSION ) ),
		'the sibling tag is not touched'
	);
	return status;
}

function cleanup( workspace ) {
	rmSync( workspace.work, { recursive: true, force: true } );
}

const LOOKUP = [
	'api',
	'--include',
	'-H',
	'Accept: application/vnd.github+json',
	`repos/example/repo/releases/tags/build-${ VERSION }`,
];

function releaseWithAsset( { zip, size } ) {
	return {
		release: {
			status: 200,
			body: releaseBody( [
				{ id: 21, name: `fair-events.${ VERSION }.zip`, size: 1 },
				{ id: 22, name: ASSET, size },
			] ),
		},
		assets: { 22: { file: zip } },
	};
}

// --- Reuse -------------------------------------------------------------------

test(
	'reuse: ships the downloaded CI archive without installing or building',
	svn,
	() => {
		const workspace = createWorkspace( releaseWithAsset );
		try {
			const run = runWorkflow( workspace );
			assert.equal( run.mode, 'reuse' );
			const status = assertDryRun( run, workspace );

			assert.deepEqual( run.gh, [
				LOOKUP,
				[
					'api',
					'-H',
					'Accept: application/octet-stream',
					'repos/example/repo/releases/assets/22',
				],
			] );
			// No npm install, Composer, WP-CLI or build: only the SVN checkout.
			assert.deepEqual( run.tools, [
				{
					call: [ 'npm', 'run', 'svn:checkout', '-w', PLUGIN ],
					cwd: 'release',
				},
			] );
			assert.deepEqual( executed( run ), [
				'Validate inputs',
				'Look up pre-built release archive',
				'Checkout WordPress.org SVN repo',
				'Create SVN tag from dist archive',
				'Verify dist archive includes composer dependencies and block docs',
				'Refresh assets',
				'Stage SVN changes',
				'Dry-run notice',
			] );
			assert.ok(
				readFileSync( workspace.fixture.zipPath ).equals(
					readFileSync( workspace.built )
				),
				'the shipped ZIP is the CI build'
			);
			assertArchiveTree(
				join( workspace.fixture.svnDir, 'trunk' ),
				'trunk matches the tag',
				PLUGIN
			);
			assert.ok( status.includes( '!       trunk/old-trunk.txt' ) );
		} finally {
			cleanup( workspace );
		}
	}
);

// --- Rebuild -------------------------------------------------------------------

const ABSENT = {
	'the release is missing': () => ( {
		release: { status: 404, body: { message: 'Not Found' } },
	} ),
	'the release has no matching asset': () => ( {
		release: {
			status: 200,
			body: releaseBody( [
				{ id: 21, name: `fair-events.${ VERSION }.zip`, size: 1 },
				{
					id: 23,
					name: `${ PLUGIN }.${ VERSION }-4-gabc.zip`,
					size: 1,
				},
			] ),
		},
	} ),
};

for ( const [ label, scenario ] of Object.entries( ABSENT ) ) {
	test(
		`rebuild when ${ label }: script-free install, explicit build`,
		svn,
		() => {
			const workspace = createWorkspace( scenario );
			try {
				const run = runWorkflow( workspace );
				assert.equal( run.mode, 'rebuild' );
				const status = assertDryRun( run, workspace );

				assert.deepEqual( run.gh, [ LOOKUP ], 'nothing is downloaded' );
				assert.deepEqual( run.tools, [
					{
						call: [
							'npm',
							'ci',
							'--ignore-scripts',
							'--prefer-offline',
						],
						cwd: 'release',
					},
					{
						call: [ 'npm', 'run', 'composer:install:prod' ],
						cwd: 'release',
					},
					{
						call: [ 'npm', 'run', 'build', '-w', PLUGIN ],
						cwd: 'release',
					},
					{
						call: [ 'npm', 'run', 'svn:checkout', '-w', PLUGIN ],
						cwd: 'release',
					},
					{
						call: [
							'composer',
							'install',
							'--no-dev',
							'--optimize-autoloader',
						],
						cwd: `release/${ PLUGIN }`,
					},
					{
						call: [
							'wp',
							'dist-archive',
							PLUGIN,
							'dist',
							'--create-target-dir',
						],
						cwd: 'release',
					},
					{
						call: [ 'composer', 'install' ],
						cwd: `release/${ PLUGIN }`,
					},
					{
						call: [ 'npm', 'run', 'svn:copy', '-w', PLUGIN ],
						cwd: 'release',
					},
				] );
				assert.ok(
					readFileSync( workspace.fixture.zipPath ).equals(
						readFileSync( workspace.built )
					),
					'the tag archive is the rebuilt one'
				);
				// Trunk comes from source through svn:copy.
				const source = archiveFiles( PLUGIN );
				assert.deepEqual(
					snapshot( join( workspace.fixture.svnDir, 'trunk' ) ),
					{
						...initialTree( 'trunk' ),
						'readme.txt': source[ 'readme.txt' ],
						[ `${ PLUGIN }.php` ]: source[ `${ PLUGIN }.php` ],
						'CHANGELOG.md': source[ 'CHANGELOG.md' ],
						'src/Plugin.php': source[ 'src/Plugin.php' ],
						'src/blocks-source.jsx': 'export default null;\n',
						[ `languages/${ PLUGIN }-pl_PL.mo` ]: 'mo',
					}
				);
				assert.ok( status.includes( `A       trunk/${ PLUGIN }.php` ) );
				assert.ok(
					! executed( run ).includes( 'Refresh assets' ),
					'the reuse-only asset copy is skipped'
				);
			} finally {
				cleanup( workspace );
			}
		}
	);
}

// --- Failures stop before installing anything ----------------------------------

const FAILURES = {
	'an invalid token': () => ( {
		release: { status: 401, body: { message: 'Bad credentials' } },
	} ),
	'a rate limit': () => ( {
		release: {
			status: 403,
			headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1' },
			body: { message: 'API rate limit exceeded' },
		},
	} ),
	'a network error': () => ( {
		release: { network: 'error connecting to api.github.com' },
	} ),
	'an interrupted download': ( served ) => ( {
		...releaseWithAsset( served ),
		assets: { 22: { file: served.zip, bytes: 64, exit: 1 } },
	} ),
};

for ( const [ label, scenario ] of Object.entries( FAILURES ) ) {
	test( `${ label } stops the workflow before any install`, svn, () => {
		const workspace = createWorkspace( scenario );
		try {
			const before = snapshot( workspace.fixture.svnDir );
			const run = runWorkflow( workspace );
			assert.equal( run.failed, 'Look up pre-built release archive' );
			assert.equal( run.mode, null );
			assert.match( run.steps.at( -1 ).stdout, /^::error::/m );
			assert.deepEqual( run.tools, [], 'nothing is installed or built' );
			assert.deepEqual( snapshot( workspace.fixture.svnDir ), before );
			assert.equal( existsSync( workspace.fixture.zipPath ), false );
		} finally {
			cleanup( workspace );
		}
	} );
}

test( 'an invalid downloaded ZIP stops before the tag changes', svn, () => {
	const workspace = createWorkspace( releaseWithAsset, {
		servedZip: ( work ) => {
			const file = join( work, 'corrupt.zip' );
			writeFileSync( file, 'PK\u0003\u0004 this is not a ZIP archive' );
			return file;
		},
	} );
	try {
		const before = snapshot( workspace.fixture.svnDir );
		const run = runWorkflow( workspace );
		assert.equal( run.mode, 'reuse' );
		assert.equal( run.failed, 'Create SVN tag from dist archive' );
		assert.match(
			run.steps.at( -1 ).stderr,
			/failed the ZIP integrity check/
		);
		assert.deepEqual( snapshot( workspace.fixture.svnDir ), before );
		assert.deepEqual(
			run.tools.map( ( { call } ) => call[ 0 ] + ' ' + call[ 1 ] ),
			[ 'npm run' ],
			'only the SVN checkout ran'
		);
	} finally {
		cleanup( workspace );
	}
} );

// --- Tag only ------------------------------------------------------------------

const TAG = `tags/${ VERSION }`;
const noRelease = ABSENT[ 'the release is missing' ];

function svnCommand( cwd, ...args ) {
	return execFileSync( 'svn', args, { cwd, encoding: 'utf8' } );
}

/** Exports the repository's HEAD and returns its files. */
function publishedTree( workspace ) {
	const target = mkdtempSync( join( workspace.work, 'export-' ) );
	svnCommand(
		workspace.fixture.svnDir,
		'export',
		'-q',
		'--force',
		'-r',
		'HEAD',
		'^/',
		target
	);
	return snapshot( target );
}

function taggedFiles( files = archiveFiles( PLUGIN ) ) {
	return Object.fromEntries(
		Object.entries( files ).map( ( [ file, content ] ) => [
			`${ TAG }/${ file }`,
			content,
		] )
	);
}

function backfillWorkspace( scenario, options = {} ) {
	return createWorkspace( scenario, {
		svnFiles: backfillSvn( PLUGIN ),
		...options,
	} );
}

for ( const [ mode, scenario ] of [
	[ 'reuse', releaseWithAsset ],
	[ 'rebuild', noRelease ],
] ) {
	test( `tag only (${ mode }): a dry run stages only the tag`, svn, () => {
		const workspace = backfillWorkspace( scenario );
		try {
			const { svnDir } = workspace.fixture;
			const run = runWorkflow( workspace, { tagOnly: true } );
			assert.equal( run.failed, null, run.steps.at( -1 ).stderr );
			assert.equal( run.mode, mode );
			assert.equal( svnRevision( svnDir ), '1' );
			for ( const name of [
				'Refresh trunk and assets',
				'Refresh assets',
				'Commit to WordPress.org SVN',
			] ) {
				assert.ok( ! executed( run ).includes( name ), name );
			}
			assertArchiveTree( join( svnDir, TAG ), 'tag', PLUGIN );
			const status = svnStatus( svnDir );
			for ( const line of status ) {
				assert.ok(
					line === `A       ${ TAG }` ||
						line.startsWith( `A       ${ TAG }/` ),
					line
				);
			}
			const stage = run.steps.find(
				( step ) => step.name === 'Stage SVN changes'
			);
			for ( const line of status ) {
				assert.ok( stage.stdout.includes( line ), line );
			}
		} finally {
			cleanup( workspace );
		}
	} );
}

test( 'tag only: a live run commits just the new tag, once', svn, () => {
	// `.o` matches SVN's default ignores and must still be published.
	const files = { ...archiveFiles( PLUGIN ), 'vendor/data.o': 'data' };
	const workspace = backfillWorkspace( releaseWithAsset, {
		servedZip: ( work ) =>
			writeArchive( join( work, 'served.zip' ), files, {
				plugin: PLUGIN,
			} ),
	} );
	try {
		const run = runWorkflow( workspace, { tagOnly: true, dryRun: false } );
		assert.equal( run.failed, null, run.steps.at( -1 ).stderr );
		assert.equal( svnRevision( workspace.fixture.svnDir ), '2' );
		assert.deepEqual( publishedTree( workspace ), {
			...backfillSvn( PLUGIN ),
			...taggedFiles( files ),
		} );
	} finally {
		cleanup( workspace );
	}
} );

test( 'tag only: ineligible versions stop before staging', svn, () => {
	const cases = [
		[
			{ ...backfillSvn( PLUGIN ), [ `${ TAG }/old.txt` ]: 'old' },
			/already exists/,
		],
		[
			{
				...backfillSvn( PLUGIN ),
				'trunk/readme.txt': `Stable tag: ${ VERSION }\n`,
			},
			/older than the stable tag/,
		],
	];
	for ( const [ svnFiles, pattern ] of cases ) {
		const workspace = createWorkspace( releaseWithAsset, { svnFiles } );
		try {
			const run = runWorkflow( workspace, {
				tagOnly: true,
				dryRun: false,
			} );
			assert.equal( run.failed, 'Create SVN tag from dist archive' );
			assert.match( run.steps.at( -1 ).stderr, pattern );
			assert.equal( svnRevision( workspace.fixture.svnDir ), '1' );
			assert.deepEqual( svnStatus( workspace.fixture.svnDir ), [] );
		} finally {
			cleanup( workspace );
		}
	}
} );

test( 'tag only: any other working-copy change blocks the commit', svn, () => {
	const changes = {
		'modified trunk': ( dir ) =>
			writeFileSync( join( dir, 'trunk/readme.txt' ), 'changed' ),
		'untracked asset': ( dir ) =>
			writeFileSync( join( dir, 'assets/new.png' ), 'new' ),
		'missing stable tag': ( dir ) =>
			rmSync( join( dir, 'tags', STABLE_VERSION ), { recursive: true } ),
		'tag with a similar name': ( dir ) =>
			mkdirSync( join( dir, `${ TAG }0` ) ),
		'missing file in the new tag': ( dir ) => {
			svnCommand( dir, 'add', '-q', TAG );
			rmSync( join( dir, TAG, 'readme.txt' ) );
		},
	};
	for ( const [ label, change ] of Object.entries( changes ) ) {
		const workspace = backfillWorkspace( releaseWithAsset );
		try {
			const { svnDir } = workspace.fixture;
			const run = runWorkflow( workspace, {
				tagOnly: true,
				dryRun: false,
				beforeStep: ( name ) => {
					if ( name === 'Stage SVN changes' ) {
						change( svnDir );
					}
				},
			} );
			assert.equal( run.failed, 'Stage SVN changes', label );
			assert.match(
				run.steps.at( -1 ).stdout,
				/^::error::Tag-only publishing may only add/m,
				label
			);
			assert.equal( svnRevision( svnDir ), '1', label );
		} finally {
			cleanup( workspace );
		}
	}
} );

test( 'tag only: losing a race for the same tag fails the run', svn, () => {
	const workspace = backfillWorkspace( releaseWithAsset );
	try {
		const { svnDir } = workspace.fixture;
		const url = svnCommand( svnDir, 'info', '--show-item', 'url' ).trim();
		const run = runWorkflow( workspace, {
			tagOnly: true,
			dryRun: false,
			beforeStep: ( name ) => {
				if ( name === 'Commit to WordPress.org SVN' ) {
					svnCommand(
						svnDir,
						'mkdir',
						'-q',
						'-m',
						'Other publisher',
						`${ url }/${ TAG }`
					);
				}
			},
		} );
		assert.equal( run.failed, 'Commit to WordPress.org SVN' );
		assert.equal( svnRevision( svnDir ), '2', 'only the other commit' );
		assert.deepEqual( publishedTree( workspace ), {
			...backfillSvn( PLUGIN ),
		} );
	} finally {
		cleanup( workspace );
	}
} );

test(
	'a standard live run still commits trunk, assets and the tag',
	svn,
	() => {
		const workspace = createWorkspace( releaseWithAsset );
		try {
			const run = runWorkflow( workspace, { dryRun: false } );
			assert.equal( run.failed, null, run.steps.at( -1 ).stderr );
			assert.equal( svnRevision( workspace.fixture.svnDir ), '2' );
			const published = publishedTree( workspace );
			for ( const [ file, content ] of Object.entries( {
				...taggedFiles(),
				'trunk/readme.txt': archiveFiles( PLUGIN )[ 'readme.txt' ],
				'assets/banner-772x250.png':
					LISTING_ASSETS[ 'banner-772x250.png' ],
			} ) ) {
				assert.equal( published[ file ], content, file );
			}
		} finally {
			cleanup( workspace );
		}
	}
);
