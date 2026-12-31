/**
 * The two plugin archives of `npm run test:upgrade`: the pinned starting
 * release and the candidate. Everything here runs on the host, because the
 * test containers have no network.
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import {
	describePluginTag,
	resolveGit,
	stampBuildVersions,
} from '../version-stamp.mjs';
import { UpgradeTestError, must } from './errors.mjs';

export const PLUGIN = 'fair-events';
const MAIN_FILE = `${ PLUGIN }/${ PLUGIN }.php`;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const REQUIRED_BUILD_OUTPUT = [ 'build', 'vendor/autoload.php' ];
// Never packaged, and slow to copy.
const UNSTAGED_DIRECTORIES = new Set( [ 'node_modules', 'svn' ] );

/**
 * Download a release and check it against its pinned digest.
 *
 * @param {Object}      options
 * @param {Object}      options.release   Release descriptor.
 * @param {string}      options.target    File to write.
 * @param {Function}    options.fetchImpl fetch().
 * @param {AbortSignal} options.signal    Interrupts the download.
 */
export async function downloadRelease( {
	release,
	target,
	fetchImpl,
	signal,
} ) {
	let content;
	try {
		const response = await fetchImpl( release.url, {
			signal: AbortSignal.any( [
				signal,
				AbortSignal.timeout( DOWNLOAD_TIMEOUT_MS ),
			] ),
		} );
		if ( ! response.ok ) {
			throw new Error( `HTTP ${ response.status }` );
		}
		content = Buffer.from( await response.arrayBuffer() );
	} catch ( error ) {
		throw new UpgradeTestError(
			`The starting release is unavailable: ${ release.url }`,
			{ details: error.cause?.message ?? error.message }
		);
	}

	const digest = createHash( 'sha256' ).update( content ).digest( 'hex' );
	if ( digest !== release.sha256 ) {
		throw new UpgradeTestError(
			`The starting release fails its checksum: ${ release.url }`,
			{ details: `Expected ${ release.sha256 }\nReceived ${ digest }` }
		);
	}
	await writeFile( target, content );
}

/**
 * The header version, and the version the code reports once loaded. They
 * differ in a stamped build, which only changes the header.
 *
 * @param {string} source Content of the plugin's main file.
 * @return {{version: string, loadedVersion: string}} Both versions.
 */
export function readVersions( source ) {
	const version = /^[ \t/*#@]*Version:\s*(\S+)/im.exec( source )?.[ 1 ];
	const loadedVersion =
		/define\(\s*'FAIR_EVENTS_VERSION',\s*'([^']+)'\s*\)/.exec(
			source
		)?.[ 1 ];
	if ( ! version || ! loadedVersion ) {
		throw new UpgradeTestError(
			`${ MAIN_FILE } has no version header or no FAIR_EVENTS_VERSION.`
		);
	}
	return { version, loadedVersion };
}

/**
 * Unpack a plugin archive and read its versions.
 *
 * @param {Object} options
 * @param {string} options.zip         Archive path.
 * @param {string} options.destination Directory to create.
 * @param {Object} options.executor    Command executor.
 * @return {Promise<Object>} { version, loadedVersion }.
 */
export async function extractPlugin( { zip, destination, executor } ) {
	const listing = await must(
		`Not a readable ZIP archive: ${ zip }`,
		executor.run( 'unzip', [ '-Z1', zip ] )
	);
	const foreign = listing.stdout
		.split( '\n' )
		.filter(
			( entry ) =>
				entry &&
				( ! entry.startsWith( `${ PLUGIN }/` ) ||
					entry.split( '/' ).includes( '..' ) )
		);
	if ( foreign.length ) {
		throw new UpgradeTestError(
			`The archive must hold only ${ PLUGIN }/: ${ zip }`,
			{ details: foreign.slice( 0, 5 ).join( '\n' ) }
		);
	}
	await mkdir( destination, { recursive: true } );
	await must(
		`Could not unpack ${ zip }`,
		executor.run( 'unzip', [ '-q', zip, '-d', destination ] )
	);
	const mainFile = join( destination, MAIN_FILE );
	if ( ! existsSync( mainFile ) ) {
		throw new UpgradeTestError(
			`The archive has no ${ MAIN_FILE }: ${ zip }`
		);
	}
	return readVersions( await readFile( mainFile, 'utf8' ) );
}

/**
 * The checkout the default candidate is packaged from.
 *
 * @param {string} rootDirectory Repository root.
 * @param {Object} executor      Command executor.
 * @return {Promise<Object>} { version, commit }; both name uncommitted changes.
 */
export async function describeCheckout( rootDirectory, executor ) {
	const git = async ( ...args ) =>
		(
			await must(
				'Could not read the Git state of the checkout.',
				executor.run( resolveGit(), [ '-C', rootDirectory, ...args ] )
			)
		).stdout.trim();
	const commit = await git( 'rev-parse', 'HEAD' );
	const changes = await git( 'status', '--porcelain', '--', PLUGIN );
	const { version: packageVersion } = JSON.parse(
		await readFile( join( rootDirectory, PLUGIN, 'package.json' ), 'utf8' )
	);
	const version =
		describePluginTag( rootDirectory, PLUGIN ) ?? packageVersion;
	return changes
		? {
				version: `${ version }-dirty`,
				commit: `${ commit } with uncommitted changes`,
			}
		: { version, commit };
}

/**
 * Package the checkout the way releases are packaged, from a copy, so neither
 * the working tree nor dist/ changes and parallel runs don't meet.
 *
 * @param {Object} options
 * @param {string} options.rootDirectory Repository root.
 * @param {string} options.directory     Empty working directory.
 * @param {string} options.version       Version to stamp.
 * @param {Object} options.executor      Command executor.
 * @return {Promise<string>} Path of the archive.
 */
export async function packageCheckout( {
	rootDirectory,
	directory,
	version,
	executor,
} ) {
	const source = join( rootDirectory, PLUGIN );
	const missing = REQUIRED_BUILD_OUTPUT.filter(
		( path ) => ! existsSync( join( source, path ) )
	);
	if ( missing.length ) {
		throw new UpgradeTestError(
			'Fair Events is not built. Run `npm run build -w fair-events` and `npm run composer:install:prod -w fair-events`, or pass --candidate <zip>.',
			{ details: `Missing: ${ missing.join( ', ' ) }` }
		);
	}

	await cp( source, join( directory, PLUGIN ), {
		recursive: true,
		dereference: true,
		filter: ( path ) =>
			! UNSTAGED_DIRECTORIES.has(
				relative( source, path ).split( sep )[ 0 ]
			),
	} );
	const errors = stampBuildVersions( {
		rootDir: directory,
		plugins: [
			{
				name: PLUGIN,
				phpFile: MAIN_FILE,
				readmeFile: `${ PLUGIN }/readme.txt`,
				packageVersion: version,
			},
		],
		describe: () => version,
		log: () => {},
	} );
	if ( errors.length ) {
		throw new UpgradeTestError( 'Could not stamp the candidate version.', {
			details: errors.join( '\n' ),
		} );
	}

	const zip = join( directory, `${ PLUGIN }.zip` );
	await must(
		'Could not package Fair Events. `wp dist-archive` needs WP-CLI with wp-cli/dist-archive-command.',
		executor.run( 'wp', [ 'dist-archive', join( directory, PLUGIN ), zip ] )
	);
	return zip;
}

export async function verifyCandidate( { rootDirectory, zip, executor } ) {
	await must(
		`The candidate archive is incomplete: ${ zip }`,
		executor.run( process.execPath, [
			join( rootDirectory, 'scripts/verify-dist-archive.cjs' ),
			PLUGIN,
			zip,
			'--root',
			rootDirectory,
		] )
	);
}
