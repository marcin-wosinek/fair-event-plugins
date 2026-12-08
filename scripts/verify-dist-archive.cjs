#!/usr/bin/env node

const { execFileSync } = require( 'child_process' );
const fs = require( 'fs' );
const path = require( 'path' );

/**
 * Verifies a built plugin ZIP includes its Composer-generated
 * vendor/autoload.php. Every plugin with a composer.json depends on
 * that file being present: most require it unconditionally from their
 * main entry point and fatal on activation if it's missing; the rest
 * (e.g. fair-payments-connector) guard the require with file_exists()
 * and instead silently lose all Composer-dependent functionality — a
 * ZIP missing vendor/ is a bug either way (see #1434).
 *
 * For plugins that supply blocks, also verifies the ZIP ships complete,
 * release-matched block documentation (block-docs/index.json and every
 * guide, example, and block.json it references, recording the version in
 * the shipped plugin header; see scripts/block-docs-archive.mjs and #1682).
 *
 * For the plugins in DEV_ARTIFACT_PLUGINS, also rejects development test
 * artifacts — test suites, PHPUnit configuration, and test-result caches —
 * outside the production vendor/ directory (see #2001).
 *
 * Usage:
 *   node scripts/verify-dist-archive.cjs <plugin> <zipPath>   # targeted
 *   node scripts/verify-dist-archive.cjs                      # every dist/*.zip
 *
 * `--root <dir>` points either form at another checkout of the repository,
 * whose plugin source (and `dist/`) is checked instead of this script's own.
 * The publish workflow uses it to check a tagged release with the workflow
 * revision's verifier (#2505).
 */

const rootDir = path.join( __dirname, '..' );
const USAGE =
	'Usage: node scripts/verify-dist-archive.cjs [<plugin> <zipPath>] [--root <dir>]';

const DEV_ARTIFACT_PLUGINS = [
	'fair-events-experimental',
	'fair-payments-connector-experimental',
];
const DEV_ARTIFACT_DIRECTORIES = [
	'__tests__',
	'tests',
	'e2e',
	'.phpunit.cache',
	'test-results',
	'playwright-report',
];
const DEV_ARTIFACT_FILES = [
	'phpunit.xml',
	'phpunit.xml.dist',
	'.phpunit.result.cache',
];

/**
 * @param {string}   pluginName
 * @param {string}   zipPath
 * @param {string[]} entries    Every file path in the archive.
 * @returns {string[]} error messages, one per offending entry.
 */
function verifyNoDevArtifacts( pluginName, zipPath, entries ) {
	if ( ! DEV_ARTIFACT_PLUGINS.includes( pluginName ) ) {
		return [];
	}

	const errors = [];
	for ( const entry of entries ) {
		const segments = entry.split( '/' );
		// Match against paths inside the plugin directory. Production
		// Composer dependencies keep whatever their packages ship.
		const pluginSegments =
			segments[ 0 ] === pluginName ? segments.slice( 1 ) : segments;
		if ( pluginSegments[ 0 ] === 'vendor' ) {
			continue;
		}
		const fileName = pluginSegments[ pluginSegments.length - 1 ];
		if (
			DEV_ARTIFACT_FILES.includes( fileName ) ||
			pluginSegments
				.slice( 0, -1 )
				.some( ( segment ) =>
					DEV_ARTIFACT_DIRECTORIES.includes( segment )
				)
		) {
			errors.push(
				`${ pluginName }: ${ zipPath } contains development artifact ${ entry }`
			);
		}
	}

	if ( errors.length === 0 ) {
		console.log(
			`${ pluginName }: ${ zipPath } contains no development test artifacts.`
		);
	}
	return errors;
}

/**
 * @param {string} pluginName
 * @param {string} zipPath
 * @returns {string|null} an error message, or null if the archive passes.
 */
function verifyComposer( pluginName, zipPath, entries, root = rootDir ) {
	const composerJsonPath = path.join( root, pluginName, 'composer.json' );
	if ( ! fs.existsSync( composerJsonPath ) ) {
		console.log( `${ pluginName }: no composer.json, skipping.` );
		return null;
	}

	const requiredEntry = `${ pluginName }/vendor/autoload.php`;
	if ( ! entries.includes( requiredEntry ) ) {
		return `${ pluginName }: ${ zipPath } is missing ${ requiredEntry } (composer.json exists, so the plugin's entry point requires it unconditionally)`;
	}

	console.log( `${ pluginName }: ${ zipPath } contains ${ requiredEntry }.` );

	// Plugins bundling the shared library load its selection bootstrap from
	// their main file, and the selection reads the copy's version from its
	// composer.json (#2181).
	const composerJson = JSON.parse(
		fs.readFileSync( composerJsonPath, 'utf8' )
	);
	if (
		composerJson.require &&
		composerJson.require[ 'fair-events/shared' ]
	) {
		for ( const file of [ 'bootstrap.php', 'composer.json' ] ) {
			const sharedEntry = `${ pluginName }/vendor/fair-events/shared/${ file }`;
			if ( ! entries.includes( sharedEntry ) ) {
				return `${ pluginName }: ${ zipPath } is missing ${ sharedEntry } (the shared library's selection needs it)`;
			}
		}
		console.log(
			`${ pluginName }: ${ zipPath } contains the shared library bootstrap.`
		);
	}
	return null;
}

/**
 * @param {string}   pluginName
 * @param {string}   zipPath
 * @param {string[]} entries    Every file path in the archive.
 * @param {object}   blockDocs  The scripts/block-docs-archive.mjs module.
 * @param {string}   root       Repository root holding the plugin source.
 * @returns {string[]} error messages.
 */
function verifyBlockDocs( pluginName, zipPath, entries, blockDocs, root ) {
	if ( ! blockDocs.findDocumentedPlugins( root ).includes( pluginName ) ) {
		return [];
	}

	const errors = blockDocs.verifyArchiveDocs( {
		pluginName,
		entries,
		readEntry: ( entry ) =>
			execFileSync( 'unzip', [ '-p', zipPath, entry ], {
				encoding: 'utf8',
				maxBuffer: 64 * 1024 * 1024,
			} ),
	} );
	if ( errors.length === 0 ) {
		console.log(
			`${ pluginName }: ${ zipPath } contains complete block documentation.`
		);
	}
	return errors;
}

/**
 * @param {string} pluginName
 * @param {string} zipPath
 * @param {object} blockDocs The scripts/block-docs-archive.mjs module.
 * @param {string} root      Repository root holding the plugin source.
 * @returns {string[]} error messages.
 */
function verify( pluginName, zipPath, blockDocs, root = rootDir ) {
	if ( ! fs.existsSync( zipPath ) ) {
		return [ `${ pluginName }: archive not found at ${ zipPath }` ];
	}

	const entries = execFileSync( 'unzip', [ '-Z1', zipPath ], {
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024,
	} )
		.split( '\n' )
		.map( ( line ) => line.trim() )
		.filter( ( line ) => line && ! line.endsWith( '/' ) );

	const errors = [];
	const composerError = verifyComposer( pluginName, zipPath, entries, root );
	if ( composerError ) {
		errors.push( composerError );
	}
	errors.push(
		...verifyBlockDocs( pluginName, zipPath, entries, blockDocs, root )
	);
	errors.push( ...verifyNoDevArtifacts( pluginName, zipPath, entries ) );
	return errors;
}

/**
 * Infers the plugin slug from a dist/*.zip filename by matching it
 * against every top-level plugin directory (one with a package.json). wp
 * dist-archive names files "<plugin>.<version>.zip", but the version
 * itself can contain dots and dashes (e.g. git-describe output), so a
 * naive split on the first "." isn't reliable.
 */
function inferPlugin( zipFileName, root = rootDir ) {
	const candidates = fs
		.readdirSync( root, { withFileTypes: true } )
		.filter( ( entry ) => entry.isDirectory() )
		.map( ( entry ) => entry.name )
		.filter( ( name ) =>
			fs.existsSync( path.join( root, name, 'package.json' ) )
		)
		// Longest first, so "fair-events-experimental.1.0.0.zip" is not
		// claimed by "fair-events".
		.sort( ( a, b ) => b.length - a.length );

	return (
		candidates.find( ( name ) => zipFileName.startsWith( `${ name }.` ) ) ||
		null
	);
}

/**
 * @param {string[]} argv Arguments after the script path.
 * @return {{plugin: ?string, zipPath: ?string, root: string}|null} null when
 *         the arguments are invalid.
 */
function parseArgs( argv ) {
	const positional = [];
	let root = null;
	for ( let i = 0; i < argv.length; i++ ) {
		const match = argv[ i ].match( /^--root(?:=(.*))?$/s );
		if ( match ) {
			const value = match[ 1 ] === undefined ? argv[ ++i ] : match[ 1 ];
			if ( ! value || root !== null ) {
				return null;
			}
			root = value;
		} else if ( argv[ i ].startsWith( '-' ) ) {
			return null;
		} else {
			positional.push( argv[ i ] );
		}
	}
	if ( positional.length === 1 || positional.length > 2 ) {
		return null;
	}
	return {
		plugin: positional[ 0 ] || null,
		zipPath: positional[ 1 ] || null,
		root: root === null ? rootDir : path.resolve( root ),
	};
}

async function main() {
	const blockDocs = await import( './block-docs-archive.mjs' );
	const args = parseArgs( process.argv.slice( 2 ) );
	if ( ! args ) {
		console.error( USAGE );
		process.exit( 1 );
	}
	const { plugin: pluginArg, zipPath: zipArg, root } = args;
	if ( ! fs.existsSync( path.join( root, 'package.json' ) ) ) {
		console.error( `Error: no repository checkout at ${ root }` );
		process.exit( 1 );
	}
	const distDir = path.join( root, 'dist' );

	const errors = [];

	if ( pluginArg ) {
		errors.push( ...verify( pluginArg, zipArg, blockDocs, root ) );
	} else {
		if ( ! fs.existsSync( distDir ) ) {
			console.error( `Error: dist directory not found: ${ distDir }` );
			process.exit( 1 );
		}
		const zipFiles = fs
			.readdirSync( distDir )
			.filter( ( name ) => name.endsWith( '.zip' ) );

		if ( zipFiles.length === 0 ) {
			console.error( `Error: no *.zip files found in ${ distDir }` );
			process.exit( 1 );
		}

		for ( const zipFile of zipFiles ) {
			const pluginName = inferPlugin( zipFile, root );
			if ( ! pluginName ) {
				errors.push(
					`${ zipFile }: could not infer plugin name from filename`
				);
				continue;
			}
			errors.push(
				...verify(
					pluginName,
					path.join( distDir, zipFile ),
					blockDocs,
					root
				)
			);
		}
	}

	if ( errors.length > 0 ) {
		console.error( '\nDist archive verification failed:' );
		for ( const error of errors ) {
			console.error( `  - ${ error }` );
		}
		process.exit( 1 );
	}

	console.log( '\n✓ Dist archive verification passed.' );
}

module.exports = { parseArgs, verify };

if ( require.main === module ) {
	main().catch( ( error ) => {
		console.error( error );
		process.exit( 1 );
	} );
}
