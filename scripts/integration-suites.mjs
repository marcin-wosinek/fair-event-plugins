/**
 * Decide which integration suites a change needs, for the integration-tests
 * workflow (#2326). The workflow runs on every push to main and every pull
 * request, then this script classifies each changed file and runs every suite
 * at least one of them needs.
 *
 *   git diff --name-only <base> <head> | node scripts/integration-suites.mjs
 *   node scripts/integration-suites.mjs --all
 *
 * Prints `api=true|false` and `e2e=true|false` lines for $GITHUB_OUTPUT. With
 * `--all`, or when the changed-file list could not be computed (pass
 * `--all` then), both suites run.
 */

import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Every workspace in the root package.json (#2327). Business logic, hooks,
 * bootstrap files, shared PHP and JavaScript, manifests, lockfiles and build
 * configuration can all change what a suite exercises, so a workspace is
 * covered as soon as it is listed.
 */
export const WORKSPACES = JSON.parse(
	readFileSync( new URL( '../package.json', import.meta.url ), 'utf8' )
).workspaces;

const inWorkspaces = ( ...patterns ) =>
	WORKSPACES.flatMap( ( workspace ) =>
		patterns.map( ( pattern ) => `${ workspace }/${ pattern }` )
	);

const BOTH = { api: true, e2e: true };
const API = { api: true, e2e: false };
const E2E = { api: false, e2e: true };
const NONE = { api: false, e2e: false };

/**
 * Ordered rules (#2888): the first one matching a file decides its suites.
 * Integration code comes before the unit-test and documentation exclusions.
 * A file no rule matches runs both suites inside a workspace or e2e/, and
 * neither elsewhere.
 *
 * The narrow rules rest on who uses each file.
 * scripts/__tests__/integration-suites.test.mjs audits the imports and
 * fixture paths of both suites against them.
 */
const RULES = [
	// Shared by both suites: the root manifests and lockfiles, the test
	// environment (wp-env config, mu-plugins and what they read, the db.php
	// drop-in), and the coordinator, preparation and lifecycle tooling with
	// the local scripts they import or the builds run.
	[
		BOTH,
		[
			'package.json',
			'package-lock.json',
			'composer.json',
			'composer.lock',
			'.wp-env.json',
			'e2e/mu-plugins/**',
			'e2e/drop-ins/**',
			// Served by e2e/mu-plugins/lib/meetup-page-http-double.php.
			'fair-events/__tests__/fixtures/meetup/event-page-317238692.html',
			'scripts/api-test-runner.mjs',
			'scripts/__tests__/api-test-runner.test.mjs',
			'scripts/prepared-outputs.mjs',
			'scripts/__tests__/prepared-outputs.test.mjs',
			'scripts/integration-build.mjs',
			'scripts/__tests__/integration-build.test.mjs',
			'scripts/integration-suites.mjs',
			'scripts/__tests__/integration-suites.test.mjs',
			'scripts/wp-env-images.mjs',
			'scripts/wp-env-image-adapter.cjs',
			'scripts/wp-env-locate.cjs',
			'scripts/__tests__/wp-env-images.test.mjs',
			'scripts/wp-env-pinned-core.cjs',
			'scripts/__tests__/wp-env-pinned-core.test.mjs',
			'.github/actions/prepare-wp-env/**',
			'scripts/php-diagnostics.mjs',
			'scripts/__tests__/php-diagnostics.test.mjs',
			'scripts/block-docs.mjs',
			'scripts/block-docs-archive.mjs',
			'scripts/__tests__/block-docs.test.mjs',
			'scripts/shard-assignment.mjs',
			'scripts/shard-timings.mjs',
			'scripts/shard-timings/**',
			'scripts/__tests__/shard-assignment.test.mjs',
			'scripts/__tests__/shard-timings.test.mjs',
			'scripts/__tests__/fixtures/test-list/**',
			// check-api-shards.mjs imports the E2E inventory helpers.
			'scripts/check-e2e-shards.mjs',
			'.github/workflows/integration-tests.yml',
		],
	],
	[
		API,
		[
			// Specs with their helpers and fixtures; no browser spec uses them.
			...inWorkspaces( 'src/API/__tests__/**' ),
			// Imported by fair-platform's Health.api.spec.js.
			'scripts/verify-oauth-proxy.mjs',
			'scripts/check-api-shards.mjs',
			'scripts/__tests__/check-api-shards.test.mjs',
			'.github/workflows/api-tests.yml',
		],
	],
	[
		E2E,
		[
			'e2e/**/*.spec.js',
			'e2e/global-setup.js',
			'e2e/global-teardown.js',
			'e2e/screenshots/**',
			// Helpers no API spec imports, directly or through another
			// helper. The rest of e2e/support/ is shared.
			...[
				'addon-editor',
				'admin-calendar',
				'block-docs-api-fetch',
				'calendar-button',
				'classic-editor',
				'contested-ticket',
				'core-pin',
				'cron-diagnostics',
				'event-team-fixtures',
				'experimental-features',
				'fixture-records',
				'fixtures',
				'plugin-state',
				'signup-form',
				'statistics-layout',
				'ticket-refund-double',
				'unregistered-admin-page',
				'weekly-feeds',
			].map( ( name ) => `e2e/support/${ name }.js` ),
			...inWorkspaces( 'e2e/**/*.spec.js' ),
			// Uploaded by e2e/fair-finance-imports.spec.js.
			'fair-finance/src/Admin/entries/__tests__/fixtures/bank-entries.xlsx',
			// Imported by e2e/support/core-pin.js.
			'scripts/wordpress-pin.mjs',
			'playwright.config.js',
			'scripts/workspace-e2e-runner.mjs',
			'scripts/__tests__/check-e2e-shards.test.mjs',
			'.github/workflows/e2e.yml',
		],
	],
	// Block documentation is a build input (scripts/block-docs.mjs), even
	// though it is Markdown.
	[ BOTH, inWorkspaces( 'src/**/docs/**' ) ],
	// Unit tests with their helpers, fixtures and runner configuration, and
	// standalone documentation.
	[
		NONE,
		[
			...inWorkspaces(
				'__tests__/**',
				'src/**/__tests__/**',
				'src/**/*.test.{js,jsx}',
				'jest.config.{js,cjs}',
				'jest.setup.{js,cjs}',
				'phpunit.xml',
				'**/*.md',
				'readme.txt'
			),
			'e2e/README.md',
		],
	],
];

// Whatever is left of these directories runs both suites.
const COVERED_DIRECTORIES = [ ...WORKSPACES, 'e2e' ];

/**
 * @param {string} file Changed repository-relative path.
 * @return {{api: boolean, e2e: boolean}} Suites that file needs.
 */
function classify( file ) {
	const rule = RULES.find( ( [ , patterns ] ) =>
		patterns.some( ( pattern ) => matchesGlob( file, pattern ) )
	);
	if ( rule ) {
		return rule[ 0 ];
	}
	// Not a glob: `**` skips dotfiles such as a workspace's .babelrc.
	return COVERED_DIRECTORIES.some( ( directory ) =>
		file.startsWith( `${ directory }/` )
	)
		? BOTH
		: NONE;
}

/**
 * @param {string[]} files Changed repository-relative paths.
 * @return {{api: boolean, e2e: boolean}} Suites to run: every suite any of
 *                                        the files needs.
 */
export function selectSuites( files ) {
	const needs = files.map( classify );
	return {
		api: needs.some( ( { api } ) => api ),
		e2e: needs.some( ( { e2e } ) => e2e ),
	};
}

async function readStdin() {
	let text = '';
	for await ( const chunk of process.stdin ) {
		text += chunk;
	}
	return text;
}

async function main() {
	const suites = process.argv.includes( '--all' )
		? { api: true, e2e: true }
		: selectSuites(
				( await readStdin() )
					.split( '\n' )
					.map( ( line ) => line.trim() )
					.filter( Boolean )
			);
	console.log( `api=${ suites.api }` );
	console.log( `e2e=${ suites.e2e }` );
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) {
	await main();
}
