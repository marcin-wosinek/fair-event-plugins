import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(
	dirname( fileURLToPath( import.meta.url ) ),
	'..',
	'verify-dist-archive.cjs'
);

const PLUGINS = [
	'fair-events-experimental',
	'fair-payments-connector-experimental',
];

/**
 * Files a clean experimental plugin ZIP ships: the entry point, the Composer
 * autoloader (both plugins have a composer.json), runtime source, built
 * assets, translations, and documentation — including production
 * dependencies whose own packages contain test-named files.
 */
function runtimeFiles( plugin ) {
	return [
		`${ plugin }.php`,
		'readme.txt',
		'CHANGELOG.md',
		'docs/weekly-summary.md',
		'vendor/autoload.php',
		'vendor/composer/autoload_real.php',
		'vendor/fair-events/shared/bootstrap.php',
		'vendor/fair-events/shared/composer.json',
		'vendor/fair-events/shared/tests/SharedTest.php',
		'vendor/fair-events/shared/phpunit.xml',
		'src/API/SourcesController.php',
		'src/Admin/settings/index.js',
		'build/admin/settings/index.js',
		'build/admin/settings/index.asset.php',
		`languages/${ plugin }-pl_PL.mo`,
	];
}

const DEV_ARTIFACTS = {
	'root test suite': '__tests__/bootstrap.php',
	'nested JS test suite': 'src/Admin/settings/__tests__/index.test.jsx',
	'tests directory': 'tests/Unit/ExampleTest.php',
	'nested e2e directory': 'src/e2e/flow.spec.js',
	'PHPUnit configuration': 'phpunit.xml',
	'PHPUnit dist configuration': 'phpunit.xml.dist',
	'PHPUnit result cache': '.phpunit.result.cache',
	'PHPUnit cache directory': '.phpunit.cache/test-results',
	'test results': 'test-results/.last-run.json',
	'Playwright report': 'playwright-report/index.html',
};

function makeZip( plugin, files ) {
	const dir = mkdtempSync( join( tmpdir(), 'verify-dist-archive-' ) );
	for ( const file of files ) {
		const full = join( dir, plugin, file );
		mkdirSync( dirname( full ), { recursive: true } );
		writeFileSync( full, '' );
	}
	const zipPath = join( dir, `${ plugin }.1.0.0.zip` );
	execFileSync( 'zip', [ '-qr', zipPath, plugin ], { cwd: dir } );
	return { dir, zipPath };
}

function verify( plugin, files ) {
	const { dir, zipPath } = makeZip( plugin, files );
	try {
		const result = spawnSync(
			process.execPath,
			[ SCRIPT, plugin, zipPath ],
			{
				encoding: 'utf8',
			}
		);
		return { ...result, zipPath };
	} finally {
		rmSync( dir, { recursive: true, force: true } );
	}
}

for ( const plugin of PLUGINS ) {
	test( `${ plugin }: accepts a clean archive with runtime files`, () => {
		const result = verify( plugin, runtimeFiles( plugin ) );

		assert.equal( result.status, 0, result.stderr );
		assert.match(
			result.stdout,
			new RegExp(
				`${ plugin }: .* contains no development test artifacts`
			)
		);
	} );

	for ( const [ category, artifact ] of Object.entries( DEV_ARTIFACTS ) ) {
		test( `${ plugin }: rejects ${ category }`, () => {
			const result = verify( plugin, [
				...runtimeFiles( plugin ),
				artifact,
			] );

			assert.equal( result.status, 1 );
			assert.ok(
				result.stderr.includes(
					`${ plugin }: ${ result.zipPath } contains development artifact ${ plugin }/${ artifact }`
				),
				result.stderr
			);
		} );
	}
}

test( 'does not apply the development-artifact rule to other plugins', () => {
	const result = verify( 'fair-platform', [
		'fair-platform.php',
		'vendor/autoload.php',
		'vendor/fair-events/shared/bootstrap.php',
		'vendor/fair-events/shared/composer.json',
		'__tests__/bootstrap.php',
		'phpunit.xml',
	] );

	assert.equal( result.status, 0, result.stderr );
	assert.doesNotMatch( result.stdout, /development test artifacts/ );
} );

test( 'rejects a shared-library consumer without the selection bootstrap', () => {
	const result = verify( 'fair-platform', [
		'fair-platform.php',
		'vendor/autoload.php',
		'vendor/fair-events/shared/composer.json',
	] );

	assert.equal( result.status, 1 );
	assert.match(
		result.stderr,
		/fair-platform\/vendor\/fair-events\/shared\/bootstrap\.php/
	);
} );

test( '--root checks the plugin source of another checkout', () => {
	const root = mkdtempSync( join( tmpdir(), 'verify-dist-archive-root-' ) );
	const { dir, zipPath } = makeZip( 'fair-example', [ 'fair-example.php' ] );
	try {
		writeFileSync(
			join( root, 'package.json' ),
			JSON.stringify( { workspaces: [ 'fair-example' ] } )
		);
		mkdirSync( join( root, 'fair-example' ) );
		writeFileSync( join( root, 'fair-example', 'composer.json' ), '{}' );

		// This repository has no fair-example/composer.json to require it.
		const own = spawnSync(
			process.execPath,
			[ SCRIPT, 'fair-example', zipPath ],
			{ encoding: 'utf8' }
		);
		assert.equal( own.status, 0, own.stderr );

		for ( const args of [ [ '--root', root ], [ `--root=${ root }` ] ] ) {
			const other = spawnSync(
				process.execPath,
				[ SCRIPT, 'fair-example', zipPath, ...args ],
				{ encoding: 'utf8' }
			);
			assert.equal( other.status, 1 );
			assert.match(
				other.stderr,
				/missing fair-example\/vendor\/autoload\.php/
			);
		}

		const missing = spawnSync(
			process.execPath,
			[ SCRIPT, 'fair-example', zipPath, '--root', join( root, 'none' ) ],
			{ encoding: 'utf8' }
		);
		assert.equal( missing.status, 1 );
		assert.match( missing.stderr, /no repository checkout/ );
	} finally {
		rmSync( root, { recursive: true, force: true } );
		rmSync( dir, { recursive: true, force: true } );
	}
} );

test( 'invalid arguments print the usage', () => {
	for ( const args of [
		[ 'fair-example' ],
		[ 'a', 'b', 'c' ],
		[ 'a', 'b', '--root' ],
		[ 'a', 'b', '--root', 'x', '--root', 'y' ],
		[ 'a', 'b', '--bogus' ],
	] ) {
		const result = spawnSync( process.execPath, [ SCRIPT, ...args ], {
			encoding: 'utf8',
		} );
		assert.equal( result.status, 1, JSON.stringify( args ) );
		assert.match( result.stderr, /^Usage: /m, JSON.stringify( args ) );
	}
} );
