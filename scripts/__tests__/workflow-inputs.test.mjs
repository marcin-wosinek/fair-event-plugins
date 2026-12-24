/**
 * Script-injection regression checks for the performance, WordPress.org
 * publishing and release deployment workflows (#2383), and for the WordPress
 * release input of the integration workflow (#2818).
 *
 * Each test extracts a step's `run:` script from the workflow file and runs it
 * under the same bash options GitHub Actions uses, with the step's inputs in
 * environment variables and stub `npm`, `gh`, `svn` and `ssh` commands that
 * only record their arguments. Nothing here needs credentials or the network,
 * and no stub publishes, deploys or contacts a server.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArguments } from '../performance-runner.mjs';
import {
	ROOT,
	runBlocks,
	stepScript,
	stepText,
	workflowText,
} from './fixtures/workflow-steps.mjs';

const WORKFLOWS = [
	'performance',
	'publish-to-svn',
	'deploy-from-release',
	'deploy-to-environment',
];

const MARKER = 'PWNED';
const HOSTILE = [
	`$(touch ${ MARKER })`,
	`\`touch ${ MARKER }\``,
	`; touch ${ MARKER }`,
	`x && touch ${ MARKER }`,
	`x | touch ${ MARKER }`,
	`x\ntouch ${ MARKER }`,
	`x'; touch ${ MARKER }; echo '`,
	`x"; touch ${ MARKER }; echo "`,
];

const STUB = `#!/bin/bash
{
	printf '%s' "$(basename "$0")"
	for arg in "$@"; do printf '\\037%s' "$arg"; done
	printf '\\036'
} >> "$STUB_LOG"
exit "\${STUB_EXIT:-0}"
`;

/**
 * Runs a workflow step's script in a fresh directory and returns its exit
 * status, output, recorded stub calls and GITHUB_OUTPUT contents.
 */
function runStep( workflow, stepName, env = {}, { stubs = [], ssh } = {} ) {
	const dir = mkdtempSync( join( tmpdir(), 'workflow-inputs-' ) );
	try {
		const bin = join( dir, 'bin' );
		mkdirSync( bin );
		for ( const name of stubs ) {
			writeFileSync( join( bin, name ), STUB );
			chmodSync( join( bin, name ), 0o755 );
		}
		if ( ssh ) {
			writeFileSync( join( bin, 'ssh' ), ssh );
			chmodSync( join( bin, 'ssh' ), 0o755 );
		}
		const work = join( dir, 'work' );
		mkdirSync( work );
		const scriptFile = join( dir, 'step.sh' );
		writeFileSync( scriptFile, stepScript( workflow, stepName ) );
		const output = join( dir, 'github-output' );
		const log = join( dir, 'stub-log' );
		writeFileSync( output, '' );
		writeFileSync( log, '' );
		const result = spawnSync(
			'bash',
			[ '--noprofile', '--norc', '-eo', 'pipefail', scriptFile ],
			{
				cwd: work,
				encoding: 'utf8',
				env: {
					PATH: `${ bin }:${ process.env.PATH }`,
					HOME: dir,
					GITHUB_OUTPUT: output,
					GITHUB_STEP_SUMMARY: join( dir, 'summary' ),
					GITHUB_REPOSITORY: 'example/repo',
					STUB_LOG: log,
					...env,
				},
			}
		);
		const calls = readFileSync( log, 'utf8' )
			.split( '\x1e' )
			.filter( Boolean )
			.map( ( record ) => record.split( '\x1f' ) );
		return {
			status: result.status,
			stdout: result.stdout,
			stderr: result.stderr,
			calls,
			outputs: readFileSync( output, 'utf8' ),
			pwned: existsSync( join( work, MARKER ) ),
			dir,
		};
	} finally {
		rmSync( dir, { recursive: true, force: true } );
	}
}

function outputsOf( text ) {
	return Object.fromEntries(
		text
			.split( '\n' )
			.filter( Boolean )
			.map( ( line ) => line.split( /=(.*)/s ).slice( 0, 2 ) )
	);
}

// --- Every workflow ---------------------------------------------------------

test( 'no run script interpolates an expression into shell source', () => {
	for ( const workflow of WORKFLOWS ) {
		const lines = workflowText( workflow ).split( '\n' );
		const scripts = [
			...runBlocks( lines ),
			...lines
				.filter( ( line ) => /^\s*run: [^|]/.test( line ) )
				.map( ( line ) => line.replace( /^\s*run: /, '' ) ),
		];
		assert.ok( scripts.length > 0, workflow );
		for ( const script of scripts ) {
			assert.doesNotMatch(
				script,
				/\$\{\{/,
				`${ workflow }:\n${ script }`
			);
		}
	}
} );

// --- Performance ------------------------------------------------------------

const PERF_STEP = 'Run performance audit';
const REPORT_ARGS = [
	'--out=performance-report.md',
	'--json-out=performance-report.json',
];

test( 'performance: the inputs reach the step through the environment', () => {
	const text = stepText( 'performance', PERF_STEP );
	assert.match( text, /SAMPLES: \$\{\{ inputs\.samples \}\}/ );
	assert.match( text, /SCENARIO: \$\{\{ inputs\.scenario \}\}/ );
} );

test( 'performance: the default dispatch runs five samples of the full sweep', () => {
	const run = runStep(
		'performance',
		PERF_STEP,
		{ SAMPLES: '5', SCENARIO: '' },
		{ stubs: [ 'npm' ] }
	);
	assert.equal( run.status, 0, run.stderr );
	assert.deepEqual( run.calls, [
		[ 'npm', 'run', 'performance', '--', ...REPORT_ARGS, '--samples=5' ],
	] );
	assert.equal( parseArguments( run.calls[ 0 ].slice( 4 ) ).samples, 5 );
	assert.equal(
		parseArguments( run.calls[ 0 ].slice( 4 ) ).scenario,
		undefined
	);
} );

test( 'performance: a blank sample count keeps the runner default of five', () => {
	const run = runStep(
		'performance',
		PERF_STEP,
		{ SAMPLES: '', SCENARIO: '' },
		{ stubs: [ 'npm' ] }
	);
	assert.deepEqual( run.calls, [
		[ 'npm', 'run', 'performance', '--', ...REPORT_ARGS ],
	] );
	assert.equal( parseArguments( run.calls[ 0 ].slice( 4 ) ).samples, 5 );
} );

test( 'performance: a focused run passes the scenario as one argument', () => {
	const run = runStep(
		'performance',
		PERF_STEP,
		{ SAMPLES: '3', SCENARIO: 'fair-events' },
		{ stubs: [ 'npm' ] }
	);
	assert.deepEqual( run.calls, [
		[
			'npm',
			'run',
			'performance',
			'--',
			...REPORT_ARGS,
			'--samples=3',
			'--scenario=fair-events',
		],
	] );
	const options = parseArguments( run.calls[ 0 ].slice( 4 ) );
	assert.equal( options.samples, 3 );
	assert.equal( options.scenario, 'fair-events' );
} );

test( 'performance: hostile inputs stay single arguments and never execute', () => {
	for ( const value of HOSTILE ) {
		const run = runStep(
			'performance',
			PERF_STEP,
			{ SAMPLES: value, SCENARIO: value },
			{ stubs: [ 'npm' ] }
		);
		assert.equal( run.status, 0, run.stderr );
		assert.equal( run.pwned, false, value );
		assert.deepEqual( run.calls, [
			[
				'npm',
				'run',
				'performance',
				'--',
				...REPORT_ARGS,
				`--samples=${ value }`,
				`--scenario=${ value }`,
			],
		] );
		// The runner rejects the value before measuring anything, so the
		// step fails and the history publish never runs.
		assert.throws(
			() => parseArguments( run.calls[ 0 ].slice( 4 ) ),
			value
		);
	}
} );

test( 'performance: a failed audit skips the history publish', () => {
	const text = stepText(
		'performance',
		'Publish to performance-history branch'
	);
	assert.doesNotMatch( text, /if:/ );
} );

// --- WordPress.org publishing ----------------------------------------------

const PUBLISH_PLUGINS = [
	'fair-events',
	'fair-audience',
	'fair-timetable',
	'fair-payments-connector',
	'fair-calendar-button',
];

test( 'publish: validation runs first and covers every dispatch choice', () => {
	const text = workflowText( 'publish-to-svn' );
	const choices = text
		.slice( text.indexOf( 'options:' ), text.indexOf( 'version:' ) )
		.match( /- [a-z-]+/g )
		.map( ( option ) => option.slice( 2 ) );
	assert.deepEqual( choices, PUBLISH_PLUGINS );
	const steps = [ ...text.matchAll( /^ {12}- name: (.+)$/gm ) ].map(
		( m ) => m[ 1 ]
	);
	assert.equal( steps[ 0 ], 'Validate inputs' );
	assert.match( text, /PLUGIN: \$\{\{ inputs\.plugin \}\}/ );
	assert.match( text, /VERSION: \$\{\{ inputs\.version \}\}/ );
	// The DEPLOYMENT.md list matches the workflow's.
	const docs = readFileSync( join( ROOT, 'DEPLOYMENT.md' ), 'utf8' );
	const line = docs
		.split( '\n' )
		.find( ( l ) => l.startsWith( '- `plugin` —' ) );
	assert.deepEqual(
		[ ...line.matchAll( /`([a-z-]+)`/g ) ]
			.map( ( m ) => m[ 1 ] )
			.slice( 1 ),
		PUBLISH_PLUGINS
	);
} );

test( 'publish: valid plugins and versions pass validation', () => {
	for ( const plugin of PUBLISH_PLUGINS ) {
		for ( const version of [ '1.2.3', '0.0.1', '10.20.30' ] ) {
			const run = runStep( 'publish-to-svn', 'Validate inputs', {
				PLUGIN: plugin,
				VERSION: version,
			} );
			assert.equal(
				run.status,
				0,
				`${ plugin } ${ version }: ${ run.stdout }`
			);
		}
	}
} );

test( 'publish: invalid or hostile inputs fail validation without echoing them', () => {
	const badVersions = [
		...HOSTILE.map( ( value ) => `1.2.3${ value }` ),
		'1.2.3\n',
		'1.2',
		'v1.2.3',
		'1.2.3-beta',
		'',
	];
	for ( const version of badVersions ) {
		const run = runStep( 'publish-to-svn', 'Validate inputs', {
			PLUGIN: 'fair-events',
			VERSION: version,
		} );
		assert.equal( run.status, 1, JSON.stringify( version ) );
		assert.equal( run.pwned, false );
		assert.match( run.stdout, /^::error::The version input must be/m );
		if ( version.includes( MARKER ) ) {
			assert.ok(
				! run.stdout.includes( MARKER ),
				JSON.stringify( version )
			);
		}
	}
	for ( const plugin of [ ...HOSTILE, 'fair-finance', '', 'fair-events ' ] ) {
		const run = runStep( 'publish-to-svn', 'Validate inputs', {
			PLUGIN: plugin,
			VERSION: '1.2.3',
		} );
		assert.equal( run.status, 1, JSON.stringify( plugin ) );
		assert.equal( run.pwned, false );
		assert.match( run.stdout, /^::error::The plugin input must be/m );
	}
} );

test( 'publish: the release lookup passes the inputs as data', () => {
	for ( const value of [ 'fair-events', HOSTILE[ 0 ], HOSTILE[ 5 ] ] ) {
		const run = runStep(
			'publish-to-svn',
			'Look up pre-built release archive',
			{ PLUGIN: value, VERSION: value },
			{ stubs: [ 'node' ] }
		);
		assert.equal( run.status, 0, run.stderr );
		assert.equal( run.pwned, false, value );
		assert.deepEqual( run.calls, [
			[
				'node',
				'tools/scripts/release-asset.mjs',
				'--repo',
				'example/repo',
				'--plugin',
				value,
				'--version',
				value,
				'--dir',
				'release/dist',
			],
		] );
	}
	assert.match(
		stepText( 'publish-to-svn', 'Look up pre-built release archive' ),
		/id: asset\n\s+env:\n\s+GH_TOKEN: \$\{\{ github\.token \}\}/
	);
} );

test( 'publish: later steps quote every input even past validation', () => {
	const value = HOSTILE[ 0 ];
	const cases = [
		[ 'Build plugin assets', [ 'npm', 'run', 'build', '-w', value ] ],
		[
			'Checkout WordPress.org SVN repo',
			[ 'npm', 'run', 'svn:checkout', '-w', value ],
		],
		[
			'Create SVN tag from dist archive',
			[
				'node',
				'tools/scripts/svn-tag.cjs',
				value,
				'--version',
				value,
				'--mode',
				value,
				'--root',
				'release',
			],
		],
		[
			'Refresh trunk and assets',
			[ 'npm', 'run', 'svn:copy', '-w', value ],
		],
	];
	for ( const [ step, expected ] of cases ) {
		const run = runStep(
			'publish-to-svn',
			step,
			{ PLUGIN: value, VERSION: value, SVN_TAG_MODE: value },
			{ stubs: [ 'npm', 'node' ] }
		);
		assert.equal( run.pwned, false, step );
		assert.deepEqual( run.calls, [ expected ], step );
	}
	const stage = runStep(
		'publish-to-svn',
		'Stage SVN changes',
		{ PLUGIN: value, VERSION: value },
		{ stubs: [ 'svn' ] }
	);
	assert.equal( stage.pwned, false );
	assert.deepEqual( stage.calls[ 0 ], [
		'svn',
		'add',
		'--force',
		'trunk',
		'assets',
		`tags/${ value }`,
	] );
	const commit = runStep(
		'publish-to-svn',
		'Commit to WordPress.org SVN',
		{ PLUGIN: value, VERSION: value, SVN_USER: 'u', SVN_PASS: 'p' },
		{ stubs: [ 'svn' ] }
	);
	assert.equal( commit.pwned, false );
	assert.equal( commit.calls[ 0 ][ 3 ], `Release ${ value } ${ value }` );
} );

test( 'publish: the SVN tag step passes an explicit mode for each branch', () => {
	const text = stepText(
		'publish-to-svn',
		'Create SVN tag from dist archive'
	);
	assert.match(
		text,
		/SVN_TAG_MODE: \$\{\{ steps\.asset\.outputs\.mode \}\}/
	);
	assert.doesNotMatch( text, /SVN_TAG_REUSE_ZIP/ );
} );

/** `[name, if-condition or null, uses or null]` for every publish step. */
function publishSteps() {
	const text = workflowText( 'publish-to-svn' );
	return [ ...text.matchAll( /^ {12}- name: (.+)$/gm ) ].map(
		( [ , name ] ) => {
			const step = stepText( 'publish-to-svn', name );
			const condition = step.match( /^\s+if: \$\{\{ (.+) \}\}$/m );
			const uses = step.match( /^\s+uses: (\S+)/m );
			return [ name, condition && condition[ 1 ], uses && uses[ 1 ] ];
		}
	);
}

const REBUILD = "steps.asset.outputs.mode == 'rebuild'";
const REUSE = "steps.asset.outputs.mode == 'reuse'";
const NOT_TAG_ONLY = 'inputs.tag_only == false';

test( 'publish: the release lookup runs before any build dependency installs', () => {
	const steps = publishSteps();
	const names = steps.map( ( [ name ] ) => name );
	const lookup = names.indexOf( 'Look up pre-built release archive' );
	assert.ok( lookup > 0 );
	for ( const name of [
		'Install npm dependencies',
		'Setup PHP',
		'Install production PHP dependencies in all plugins',
		'Install WP-CLI',
		'Install WP-CLI dist-archive command',
		'Build plugin assets',
	] ) {
		assert.ok( names.indexOf( name ) > lookup, name );
		assert.equal(
			steps.find( ( [ step ] ) => step === name )[ 1 ],
			REBUILD,
			`${ name } runs only when rebuilding`
		);
	}
	assert.equal(
		steps.find( ( [ step ] ) => step === 'Refresh trunk and assets' )[ 1 ],
		`${ REBUILD } && ${ NOT_TAG_ONLY }`
	);
	assert.equal(
		steps.find( ( [ step ] ) => step === 'Refresh assets' )[ 1 ],
		`${ REUSE } && ${ NOT_TAG_ONLY }`
	);
	// Every other conditional step is one of the two dry-run gates.
	for ( const [ name, condition ] of steps ) {
		if ( condition ) {
			assert.match(
				condition,
				/^(steps\.asset\.outputs\.mode == '(reuse|rebuild)'( && inputs\.tag_only == false)?|inputs\.dry_run == (true|false))$/,
				name
			);
		}
	}
} );

test( 'publish: npm installs never run dependency lifecycle scripts', () => {
	const text = workflowText( 'publish-to-svn' );
	const scripts = [
		...runBlocks( text.split( '\n' ) ),
		...text
			.split( '\n' )
			.filter( ( line ) => /^\s*run: [^|]/.test( line ) )
			.map( ( line ) => line.replace( /^\s*run: /, '' ) ),
	];
	const installs = scripts
		.flatMap( ( script ) => script.split( '\n' ) )
		.filter( ( line ) => /\bnpm\s+(ci|install|i|add)\b/.test( line ) );
	assert.deepEqual( installs, [
		'npm ci --ignore-scripts --prefer-offline',
	] );
	assert.equal(
		stepScript( 'publish-to-svn', 'Build plugin assets' ),
		'npm run build -w "$PLUGIN"'
	);
} );

test( 'publish: the tag source and the tooling come from separate checkouts', () => {
	const tag = stepText(
		'publish-to-svn',
		'Checkout tag ${{ inputs.plugin }}@${{ inputs.version }}'
	);
	assert.match(
		tag,
		/ref: \$\{\{ inputs\.plugin \}\}@\$\{\{ inputs\.version \}\}/
	);
	assert.match( tag, /path: release\n/ );
	const tools = stepText( 'publish-to-svn', 'Checkout release tooling' );
	assert.doesNotMatch(
		tools,
		/ref:/,
		'the tooling is the workflow revision'
	);
	assert.match( tools, /path: tools\n/ );
	for ( const step of [ tag, tools ] ) {
		assert.match( step, /persist-credentials: false/ );
	}
	// Scripts load from tools/; npm and SVN steps run in the tagged checkout.
	const text = workflowText( 'publish-to-svn' );
	assert.doesNotMatch( text, /node scripts\// );
	for ( const name of [
		'Install npm dependencies',
		'Install production PHP dependencies in all plugins',
		'Build plugin assets',
		'Checkout WordPress.org SVN repo',
		'Refresh trunk and assets',
	] ) {
		assert.match(
			stepText( 'publish-to-svn', name ),
			/working-directory: release\n/,
			name
		);
	}
	for ( const name of [
		'Stage SVN changes',
		'Commit to WordPress.org SVN',
	] ) {
		assert.match(
			stepText( 'publish-to-svn', name ),
			/working-directory: release\/\$\{\{ inputs\.plugin \}\}\/svn\n/,
			name
		);
	}
} );

test( 'publish: tag-only is an optional input that defaults to off', () => {
	const text = workflowText( 'publish-to-svn' );
	assert.match(
		text,
		/tag_only:\n\s+description: .+\n\s+required: false\n\s+type: boolean\n\s+default: false/
	);
	assert.match( text, /TAG_ONLY: \$\{\{ inputs\.tag_only \}\}/ );
} );

test( 'publish: dry run stays the default and gates the SVN commit', () => {
	const text = workflowText( 'publish-to-svn' );
	assert.match(
		text,
		/dry_run:\n\s+description: .+\n\s+required: true\n\s+type: boolean\n\s+default: true/
	);
	assert.match(
		stepText( 'publish-to-svn', 'Commit to WordPress.org SVN' ),
		/if: \$\{\{ inputs\.dry_run == false \}\}/
	);
	const commits = runBlocks( text.split( '\n' ) ).filter( ( script ) =>
		/^\s*svn ci\b/m.test( script )
	);
	assert.deepEqual(
		commits,
		[ stepScript( 'publish-to-svn', 'Commit to WordPress.org SVN' ) ],
		'only the dry-run-gated step runs svn ci'
	);
} );

// --- Release deployment -----------------------------------------------------

const RESOLVE = 'Resolve release tag and version type';

test( 'deploy: the resolve step reads both tags from the environment', () => {
	const text = stepText( 'deploy-from-release', RESOLVE );
	assert.match(
		text,
		/RELEASE_EVENT_TAG: \$\{\{ github\.event\.release\.tag_name \}\}/
	);
	assert.match( text, /DISPATCH_TAG: \$\{\{ inputs\.release_tag \}\}/ );
} );

test( 'deploy: clean and commit-suffixed build tags resolve', () => {
	const cases = [
		[ 'release', 'build-1.2.3', 'true' ],
		[ 'release', 'build-1.2.3-4-gabc1234', 'false' ],
		[ 'workflow_dispatch', 'build-10.0.0', 'true' ],
		[ 'workflow_dispatch', 'build-1.2.3-12-g0f9e8d7c', 'false' ],
	];
	for ( const [ event, tag, clean ] of cases ) {
		const env =
			event === 'release'
				? {
						EVENT_NAME: event,
						RELEASE_EVENT_TAG: tag,
						DISPATCH_TAG: '',
					}
				: {
						EVENT_NAME: event,
						RELEASE_EVENT_TAG: '',
						DISPATCH_TAG: tag,
					};
		const run = runStep( 'deploy-from-release', RESOLVE, env );
		assert.equal( run.status, 0, run.stdout );
		assert.deepEqual( outputsOf( run.outputs ), {
			release_tag: tag,
			is_clean_version: clean,
		} );
	}
} );

test( 'deploy: an unrelated published release deploys nothing', () => {
	for ( const tag of [ 'fair-events@1.2.3', 'v1.0.0', ...HOSTILE ] ) {
		const run = runStep( 'deploy-from-release', RESOLVE, {
			EVENT_NAME: 'release',
			RELEASE_EVENT_TAG: tag,
			DISPATCH_TAG: '',
		} );
		assert.equal( run.status, 0, JSON.stringify( tag ) );
		assert.equal( run.pwned, false );
		assert.deepEqual( outputsOf( run.outputs ), {
			is_clean_version: 'false',
		} );
	}
} );

test( 'deploy: invalid manual tags fail before writing any output', () => {
	const bad = [
		...HOSTILE.map( ( value ) => `build-1.2.3${ value }` ),
		'build-1.2.3\nis_clean_version=true',
		'build-1.2.3-4-gXYZ',
		'build-1.2',
		'1.2.3',
		'',
	];
	for ( const tag of bad ) {
		const run = runStep( 'deploy-from-release', RESOLVE, {
			EVENT_NAME: 'workflow_dispatch',
			RELEASE_EVENT_TAG: '',
			DISPATCH_TAG: tag,
		} );
		assert.equal( run.status, 1, JSON.stringify( tag ) );
		assert.equal( run.pwned, false );
		assert.equal( run.outputs, '' );
		assert.match( run.stdout, /^::error::The release_tag input must be/m );
	}
} );

test( 'deploy: the auto-deploy gate keeps its decisions', () => {
	const cases = [
		[ { IS_MANUAL_DEPLOY: 'true', IS_CLEAN_VERSION: 'false' }, 'true' ],
		[ { IS_MANUAL_DEPLOY: 'false', IS_CLEAN_VERSION: 'true' }, 'false' ],
		[
			{
				IS_MANUAL_DEPLOY: 'false',
				IS_CLEAN_VERSION: 'true',
				AUTO_DEPLOY_ON_RELEASE: 'true',
			},
			'true',
		],
	];
	for ( const [ env, expected ] of cases ) {
		const run = runStep(
			'deploy-to-environment',
			'Check AUTO_DEPLOY_ON_RELEASE',
			{
				TARGET_ENVIRONMENT: `site ${ HOSTILE[ 0 ] }`,
				...env,
			}
		);
		assert.equal( run.status, 0 );
		assert.equal( run.pwned, false );
		assert.deepEqual( outputsOf( run.outputs ), {
			should_deploy: expected,
		} );
	}
} );

test( 'deploy: the reusable workflow downloads only valid build tags', () => {
	const good = runStep(
		'deploy-to-environment',
		'Download release assets',
		{ RELEASE_TAG: 'build-1.2.3-4-gabc1234' },
		{ stubs: [ 'gh' ] }
	);
	assert.equal( good.status, 0, good.stderr );
	assert.deepEqual( good.calls, [
		[
			'gh',
			'release',
			'download',
			'build-1.2.3-4-gabc1234',
			'--repo',
			'example/repo',
			'--pattern',
			'*.zip',
			'--dir',
			'./dist',
		],
	] );
	for ( const value of HOSTILE ) {
		const run = runStep(
			'deploy-to-environment',
			'Download release assets',
			{ RELEASE_TAG: `build-1.2.3${ value }` },
			{ stubs: [ 'gh' ] }
		);
		assert.equal( run.status, 1, value );
		assert.equal( run.pwned, false );
		assert.deepEqual( run.calls, [] );
	}
} );

test( 'deploy: the remote reactivation command quotes each value', () => {
	// The ssh stub runs the remote command in a local shell, the way the
	// server would, with a stub `wp`.
	const dir = mkdtempSync( join( tmpdir(), 'workflow-remote-' ) );
	try {
		const site = join( dir, `site ${ HOSTILE[ 0 ] }` );
		mkdirSync( join( site, 'wp-content', 'plugins' ), { recursive: true } );
		const wpBin = join( dir, 'wp-bin' );
		mkdirSync( wpBin );
		const wpLog = join( dir, 'wp-log' );
		writeFileSync(
			join( wpBin, 'wp' ),
			`#!/bin/bash\nprintf '%s|%s\\n' "$PWD" "$*" >> "${ wpLog }"\n`
		);
		chmodSync( join( wpBin, 'wp' ), 0o755 );
		const ssh = `#!/bin/bash
cd "${ dir }"
PATH="${ wpBin }:$PATH" bash -c "\${@: -1}"
`;
		const run = runStep(
			'deploy-to-environment',
			'Reactivate plugins via WP-CLI',
			{
				DEPLOYED_PLUGINS: ' fair-events fair-audience',
				SSH_PORT: '22',
				SSH_USER: 'deploy',
				SSH_HOST: 'example.test',
				WORDPRESS_PLUGINS_PATH: join( site, 'wp-content', 'plugins' ),
			},
			{ ssh }
		);
		assert.equal( run.status, 0, run.stderr );
		assert.equal( existsSync( join( dir, MARKER ) ), false );
		const calls = readFileSync( wpLog, 'utf8' ).trim().split( '\n' );
		assert.equal( calls.length, 4 );
		for ( const call of calls ) {
			assert.ok( call.startsWith( `${ site }|plugin ` ), call );
		}
	} finally {
		rmSync( dir, { recursive: true, force: true } );
	}
} );

test( 'deploy: known hosts are written verbatim', () => {
	const value = `example.test ssh-ed25519 AAAA ${ HOSTILE[ 0 ] }`;
	const text = stepScript( 'deploy-to-environment', 'Add SSH host key' );
	assert.match( text, /printf '%s\\n' "\$SSH_KNOWN_HOSTS"/ );
	const run = runStep( 'deploy-to-environment', 'Add SSH host key', {
		SSH_KNOWN_HOSTS: value,
	} );
	assert.equal( run.status, 0, run.stderr );
	assert.equal( run.pwned, false );
} );

// --- Integration tests ------------------------------------------------------

const CORE_STEP = 'Resolve WordPress core';

test( 'integration: a WordPress release becomes the wp-env core source', () => {
	for ( const [ version, core ] of [
		[ '', '' ],
		[ '7.0', 'WordPress/WordPress#7.0' ],
		[ '7.0.9', 'WordPress/WordPress#7.0.9' ],
	] ) {
		const run = runStep( 'integration-tests', CORE_STEP, {
			WORDPRESS_VERSION: version,
			GITHUB_SHA: 'abc1234',
		} );
		assert.equal( run.status, 0, run.stderr );
		assert.deepEqual( outputsOf( run.outputs ), { core } );
	}
} );

test( 'integration: anything but a stable release fails before the build', () => {
	for ( const version of [
		'7',
		'latest',
		'7.2-RC3',
		'7.0\ncore=x',
		...HOSTILE,
	] ) {
		const run = runStep( 'integration-tests', CORE_STEP, {
			WORDPRESS_VERSION: version,
			GITHUB_SHA: 'abc1234',
		} );
		assert.equal( run.status, 1, version );
		assert.equal( run.outputs, '', version );
		assert.ok( ! run.pwned, version );
	}
} );

test( 'integration: image preparation and every test run share the selected core', () => {
	const steps = {
		'api-tests': [
			'Prepare WordPress environment images',
			'Prepare environment and run API tests',
		],
		e2e: [
			'Prepare WordPress environment images',
			'Prepare environment and run E2E tests',
			'Prepare environment and run focused E2E repetitions',
		],
	};
	for ( const [ workflow, names ] of Object.entries( steps ) ) {
		for ( const name of names ) {
			assert.match(
				stepText( workflow, name ),
				/WP_ENV_CORE: \$\{\{ inputs\.wordpress_core \}\}/,
				`${ workflow }: ${ name }`
			);
		}
	}
	assert.equal(
		workflowText( 'integration-tests' ).match(
			/wordpress_core: \$\{\{ needs\.suites\.outputs\.wordpress-core \}\}/g
		)?.length,
		2
	);
} );
