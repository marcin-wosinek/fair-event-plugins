import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { selectSuites, WORKSPACES } from '../integration-suites.mjs';

const script = fileURLToPath(
	new URL( '../integration-suites.mjs', import.meta.url )
);

const BOTH = { api: true, e2e: true };
const API = { api: true, e2e: false };
const E2E = { api: false, e2e: true };
const NONE = { api: false, e2e: false };

// Representative changes and the suites each must select on its own. Paths
// are whitespace-separated so the table stays one literal per scenario.
const SCENARIOS = [
	[
		'backend logic outside src/API and shared code run both suites',
		BOTH,
		`fair-events/src/API/EventsController.php
		fair-events/src/Services/EventDateService.php
		fair-audience/src/Database/ParticipantRepository.php
		fair-form/src/Hooks/SubmissionHooks.php
		fair-audience/src/Admin/participants/index.js
		fair-events-shared/php/src/Links/Token.php
		fair-events-shared/src/components/ConfirmModal.js
		fair-events-shared/webpack.example.config.cjs
		fair-payments-connector-experimental/src/Core/Plugin.php`,
	],
	[
		'root manifests, lockfiles and the test environment run both suites',
		BOTH,
		`package.json package-lock.json composer.json composer.lock
		.wp-env.json
		e2e/mu-plugins/fair-test-helpers.php
		e2e/drop-ins/db.php`,
	],
	[
		'workspace build inputs and unclassified files run both suites',
		BOTH,
		`fair-events/src/blocks/events-list/docs/guide.md
		fair-events/src/blocks/events-list/docs/doc.json
		fair-events/src/blocks/events-list/docs/examples/minimal.html
		fair-events-shared/babel.config.cjs
		fair-events/playwright.config.js
		fair-events/docs/campaign-facts/openapi.v1.json
		fair-events/.babelrc
		fair-events/src/Services/Example.spec.js
		fair-events/tests/helper.js`,
	],
	[
		'shared and unclear integration helpers and fixtures run both suites',
		BOTH,
		`e2e/support/event-fixtures.js
		e2e/support/event-timing.js
		e2e/support/ticketed-event.js
		e2e/support/wp-admin.js
		e2e/support/wp-cli.js
		e2e/support/new-helper.js
		e2e/fixtures/new-fixture.json
		e2e/mu-plugins/scripts/seed-event.php
		e2e/mu-plugins/lib/legacy-shared/README.md
		fair-events/__tests__/fixtures/meetup/event-page-317238692.html`,
	],
	[
		'API specs with their helpers and fixtures run only API',
		API,
		`fair-events/src/API/__tests__/CampaignFacts.api.spec.js
		fair-events/src/API/__tests__/nested/Example.api.spec.js
		fair-events/src/API/__tests__/helpers/checkout-records.js
		fair-audience/src/API/__tests__/support/signup-fixtures.js
		fair-platform/src/API/__tests__/platform-connections-fixture.js
		fair-audience-experimental/src/API/__tests__/fixtures/entradium-valid.xlsx
		scripts/verify-oauth-proxy.mjs`,
	],
	[
		'browser specs with their helpers and fixtures run only E2E',
		E2E,
		`e2e/user-flows/compare-events.spec.js
		e2e/screenshots/manage-event-tabs.js
		e2e/global-setup.js
		e2e/global-teardown.js
		e2e/support/signup-form.js
		e2e/support/plugin-state.js
		fair-events/e2e/wordpress-org.spec.js
		fair-finance/src/Admin/entries/__tests__/fixtures/bank-entries.xlsx
		scripts/wordpress-pin.mjs`,
	],
	[
		'unit tests with their helpers, fixtures and configuration run nothing',
		NONE,
		`fair-events/__tests__/Services/EventDateServiceTest.php
		fair-events/__tests__/API/ExampleTest.php
		fair-events/__tests__/bootstrap.php
		fair-events/__tests__/Notifications/fakes/FakeProvider.php
		fair-events/__tests__/fixtures/meetup/event-page.html
		fair-calendar-button/__tests__/example.test.js
		fair-events-shared/src/calendar/__tests__/labels.js
		fair-finance/src/Admin/entries/__tests__/helpers/entriesList.js
		fair-finance/src/Admin/entries/__tests__/fixtures/bank-entries.xls
		fair-payments-connector/src/Admin/transactions/components/ImportTransactionsModal.test.jsx
		fair-events/jest.config.cjs fair-events/jest.setup.js
		fair-events/phpunit.xml`,
	],
	[
		'standalone workspace and E2E documentation runs nothing',
		NONE,
		`fair-events/CHANGELOG.md fair-events/readme.txt
		fair-events-shared/README.md
		fair-events-shared/src/calendar/README.md
		fair-events-experimental/docs/instagram.md
		fair-calendar-button/assets/README.md
		e2e/README.md`,
	],
	[
		'shared preparation and lifecycle tooling run both suites',
		BOTH,
		`scripts/api-test-runner.mjs
		scripts/prepared-outputs.mjs
		scripts/integration-build.mjs
		scripts/integration-suites.mjs
		scripts/block-docs.mjs
		scripts/block-docs-archive.mjs
		scripts/php-diagnostics.mjs
		scripts/shard-assignment.mjs
		scripts/shard-timings.mjs
		scripts/shard-timings/api.json
		scripts/shard-timings/e2e.json
		scripts/check-e2e-shards.mjs
		scripts/__tests__/prepared-outputs.test.mjs
		scripts/__tests__/block-docs.test.mjs
		.github/workflows/integration-tests.yml`,
	],
	[
		'API test infrastructure runs only API',
		API,
		`scripts/check-api-shards.mjs
		scripts/__tests__/check-api-shards.test.mjs
		.github/workflows/api-tests.yml`,
	],
	[
		'E2E test infrastructure runs only E2E',
		E2E,
		`e2e/smoke.spec.js
		playwright.config.js
		scripts/workspace-e2e-runner.mjs
		scripts/__tests__/check-e2e-shards.test.mjs
		.github/workflows/e2e.yml`,
	],
	[
		'root documentation and unrelated tooling run nothing',
		NONE,
		`TESTING.md README.md docs/notes.md
		scripts/lint-docs.js
		.github/workflows/continuous-integration.yml`,
	],
];

const paths = ( list ) => list.trim().split( /\s+/ );

function assertEachSelects( files, expected ) {
	for ( const file of files ) {
		assert.deepEqual( selectSuites( [ file ] ), expected, file );
	}
}

test( 'every workspace in the root package.json is classified', () => {
	const workspaces = JSON.parse(
		readFileSync( new URL( '../../package.json', import.meta.url ), 'utf8' )
	).workspaces;
	assert.deepEqual( WORKSPACES, workspaces );
	assert.ok( workspaces.includes( 'fair-payments-connector-experimental' ) );
	const files = paths(
		`plugin.php src/Services/Example.php package.json composer.json
		composer.lock webpack.config.cjs`
	);
	for ( const workspace of workspaces ) {
		assertEachSelects(
			files.map( ( file ) => `${ workspace }/${ file }` ),
			BOTH
		);
		assertEachSelects(
			[ `${ workspace }/src/API/__tests__/Example.api.spec.js` ],
			API
		);
		assertEachSelects(
			[
				`${ workspace }/__tests__/ExampleTest.php`,
				`${ workspace }/src/Admin/__tests__/Example.test.js`,
				`${ workspace }/README.md`,
			],
			NONE
		);
	}
} );

for ( const [ name, expected, list ] of SCENARIOS ) {
	test( name, () => assertEachSelects( paths( list ), expected ) );
}

const API_SPEC = 'fair-events/src/API/__tests__/CampaignFacts.api.spec.js';
const E2E_SPEC = 'e2e/smoke.spec.js';
const UNIT_TEST = 'fair-events/__tests__/Services/ExampleTest.php';
const RUNTIME = 'fair-events/src/Services/Example.php';
const DOCS = 'fair-events/README.md';

// Mixed change sets need every suite any of their files needs. A move lists
// both paths, because the workflow diffs with --no-renames.
const CHANGE_SETS = [
	[ 'no files', NONE, [] ],
	[ 'documentation only', NONE, [ 'TESTING.md', DOCS, 'e2e/README.md' ] ],
	[ 'unit tests and documentation', NONE, [ UNIT_TEST, DOCS ] ],
	[ 'API and E2E specs', BOTH, [ API_SPEC, E2E_SPEC ] ],
	[ 'an API spec, a unit test and docs', API, [ DOCS, UNIT_TEST, API_SPEC ] ],
	[ 'an E2E spec, a unit test and docs', E2E, [ DOCS, UNIT_TEST, E2E_SPEC ] ],
	[ 'runtime code and documentation', BOTH, [ RUNTIME, DOCS ] ],
	[ 'runtime code and an API spec', BOTH, [ API_SPEC, RUNTIME ] ],
	[
		'a shared helper and an E2E spec',
		BOTH,
		[ E2E_SPEC, 'e2e/support/wp-cli.js' ],
	],
	[ 'a unit test moved to an API spec', API, [ UNIT_TEST, API_SPEC ] ],
	[ 'an API spec moved to an E2E spec', BOTH, [ API_SPEC, E2E_SPEC ] ],
	[
		'runtime code moved to a unit helper',
		BOTH,
		[ RUNTIME, 'fair-events/__tests__/Example.php' ],
	],
];

for ( const [ name, expected, files ] of CHANGE_SETS ) {
	test( `change set: ${ name }`, () => {
		assert.deepEqual( selectSuites( files ), expected );
		assert.deepEqual( selectSuites( [ ...files ].reverse() ), expected );
	} );
}

const root = fileURLToPath( new URL( '../../', import.meta.url ) );

const isFile = ( path ) =>
	statSync( root + path, { throwIfNoEntry: false } )?.isFile() ?? false;

/**
 * Repository files a source file names in a string: relative imports and
 * fixture paths, and paths under WP_PLUGIN_DIR ('/fair-events/…').
 */
function referencedFiles( file ) {
	const found = [];
	const source = readFileSync( root + file, 'utf8' );
	for ( const [ , path ] of source.matchAll(
		/['"`]((?:\.{1,2}\/|\/fair-)[^'"`\s]+)['"`]/g
	) ) {
		const target = path.startsWith( '/' )
			? path.slice( 1 )
			: posix.join( posix.dirname( file ), path );
		found.push( ...[ target, `${ target }.js` ].filter( isFile ) );
	}
	return found;
}

/** Everything the entry files reach, keyed to the file that names it. */
function reachableFiles( entries ) {
	const reached = new Map( entries.map( ( file ) => [ file, 'entry' ] ) );
	for ( const file of reached.keys() ) {
		if ( ! /\.(js|mjs|cjs|php)$/.test( file ) ) {
			continue;
		}
		for ( const target of referencedFiles( file ) ) {
			if ( ! reached.has( target ) ) {
				reached.set( target, file );
			}
		}
	}
	return reached;
}

test( 'every file a suite uses selects that suite', () => {
	const tracked = execFileSync( 'git', [ 'ls-files', '-z' ], {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024,
	} )
		.split( '\0' )
		.filter( isFile );
	const environment = tracked.filter( ( file ) =>
		/^e2e\/mu-plugins\/(?!lib\/legacy-shared\/).*\.php$/.test( file )
	);
	const suites = {
		api: tracked.filter( ( file ) =>
			/^[^/]+\/src\/API\/__tests__\/.*\.api\.spec\.js$/.test( file )
		),
		e2e: tracked.filter( ( file ) =>
			/^e2e\/(.*\.spec|global-setup|global-teardown)\.js$/.test( file )
		),
	};
	const audited = {};
	for ( const [ suite, specs ] of Object.entries( suites ) ) {
		assert.ok( specs.length > 0, suite );
		audited[ suite ] = reachableFiles( [ ...specs, ...environment ] );
		for ( const [ file, source ] of audited[ suite ] ) {
			assert.ok(
				selectSuites( [ file ] )[ suite ],
				`${ file } (used by ${ source }) must select ${ suite }`
			);
		}
	}
	// The audit follows helper chains and fixture paths, not just imports.
	assert.ok( audited.api.has( 'e2e/support/wp-admin.js' ) );
	assert.ok(
		audited.e2e.has(
			'fair-finance/src/Admin/entries/__tests__/fixtures/bank-entries.xlsx'
		)
	);
	assert.ok(
		audited.api.has(
			'fair-events/__tests__/fixtures/meetup/event-page-317238692.html'
		)
	);
} );

test( 'push and pull_request share these filters, with no event path filters', () => {
	const workflow = readFileSync(
		new URL(
			'../../.github/workflows/integration-tests.yml',
			import.meta.url
		),
		'utf8'
	);
	const triggers = workflow.slice(
		workflow.indexOf( '\non:\n' ),
		workflow.indexOf( '\njobs:\n' )
	);
	assert.match( triggers, /\n {4}push:\n {8}branches: \[main\]\n/ );
	assert.match( triggers, /\n {4}pull_request:\n {8}branches: \[main\]\n/ );
	assert.doesNotMatch( triggers, /paths(-ignore)?:/ );
	assert.match(
		workflow,
		/\| node scripts\/integration-suites\.mjs \| tee -a "\$GITHUB_OUTPUT"/
	);
} );

function run( args, input ) {
	return new Promise( ( resolve, reject ) => {
		const child = execFile(
			process.execPath,
			[ script, ...args ],
			( error, stdout ) => ( error ? reject( error ) : resolve( stdout ) )
		);
		child.stdin.end( input );
	} );
}

test( 'the CLI prints GitHub outputs from stdin or --all', async () => {
	assert.equal( await run( [], 'README.md\n' ), 'api=false\ne2e=false\n' );
	assert.equal(
		await run( [], 'e2e/smoke.spec.js\n' ),
		'api=false\ne2e=true\n'
	);
	assert.equal(
		await run( [], 'fair-events/src/Services/Example.php\n' ),
		'api=true\ne2e=true\n'
	);
	assert.equal( await run( [], `${ API_SPEC }\n` ), 'api=true\ne2e=false\n' );
	assert.equal(
		await run( [], `${ UNIT_TEST }\n${ DOCS }\n` ),
		'api=false\ne2e=false\n'
	);
	assert.equal(
		await run( [], `${ DOCS }\n${ API_SPEC }\n${ E2E_SPEC }\n` ),
		'api=true\ne2e=true\n'
	);
	assert.equal( await run( [], '' ), 'api=false\ne2e=false\n' );
	assert.equal( await run( [ '--all' ], '' ), 'api=true\ne2e=true\n' );
} );
