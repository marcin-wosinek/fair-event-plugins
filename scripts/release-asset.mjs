#!/usr/bin/env node
/**
 * Selects the WordPress.org publish mode by looking up the CI-built release
 * archive before any build dependency is installed (#2505).
 *
 * Usage:
 *   node scripts/release-asset.mjs --repo <owner/name> --plugin <slug> \
 *       --version <x.y.z> --dir <download dir>
 *
 * Looks up the `build-<version>` release and its `<plugin>.<version>.zip`
 * asset through the GitHub CLI (GH_TOKEN), then:
 *
 * - downloads the asset into `<dir>` and selects `reuse`;
 * - selects `rebuild` only when the release is confirmed absent (HTTP 404)
 *   or its metadata lists no asset with that exact name;
 * - stops with a diagnostic on anything else: authentication, rate limits,
 *   network or server errors, a malformed response, or a failed or
 *   incomplete download after the asset was found.
 *
 * The mode is written to GITHUB_OUTPUT as `mode=<reuse|rebuild>`.
 */
import { spawnSync } from 'node:child_process';
import {
	appendFileSync,
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	renameSync,
	rmSync,
	statSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const OPTIONS = [ 'repo', 'plugin', 'version', 'dir' ];
const USAGE =
	'Usage: node scripts/release-asset.mjs --repo <owner/name> --plugin <slug> --version <x.y.z> --dir <dir>';

export class ReleaseAssetError extends Error {}

/**
 * Parses `--name value` / `--name=value` options. Every option is required.
 *
 * @param {string[]} argv
 * @return {{repo: string, plugin: string, version: string, dir: string}}
 */
export function parseArgs( argv ) {
	const result = {};
	for ( let i = 0; i < argv.length; i++ ) {
		const match = argv[ i ].match( /^--([a-z]+)(?:=(.*))?$/s );
		if ( ! match || ! OPTIONS.includes( match[ 1 ] ) ) {
			throw new ReleaseAssetError( `Unknown argument.\n${ USAGE }` );
		}
		const value = match[ 2 ] === undefined ? argv[ ++i ] : match[ 2 ];
		if ( value === undefined || value === '' ) {
			throw new ReleaseAssetError(
				`Missing value for --${ match[ 1 ] }.\n${ USAGE }`
			);
		}
		if ( match[ 1 ] in result ) {
			throw new ReleaseAssetError(
				`--${ match[ 1 ] } was given more than once.`
			);
		}
		result[ match[ 1 ] ] = value;
	}
	for ( const name of OPTIONS ) {
		if ( ! ( name in result ) ) {
			throw new ReleaseAssetError( `Missing --${ name }.\n${ USAGE }` );
		}
	}
	// Never echo a rejected value: it may carry workflow command sequences.
	if ( ! REPO_PATTERN.test( result.repo ) ) {
		throw new ReleaseAssetError(
			'The --repo option must be <owner>/<name>.'
		);
	}
	if ( ! SLUG_PATTERN.test( result.plugin ) ) {
		throw new ReleaseAssetError(
			'The --plugin option must be a plugin slug.'
		);
	}
	if ( ! VERSION_PATTERN.test( result.version ) ) {
		throw new ReleaseAssetError(
			'The --version option must be MAJOR.MINOR.PATCH, for example 1.2.3.'
		);
	}
	return result;
}

/**
 * Splits `gh api --include` output into the HTTP status and body. Returns a
 * null status when the output has no status line (gh failed before getting a
 * response, e.g. a network error).
 */
export function parseIncludeOutput( stdout ) {
	const match = stdout.match( /^HTTP\/[\d.]+ (\d{3})[^\n]*\n/ );
	if ( ! match ) {
		return { status: null, headers: {}, body: '' };
	}
	const separator = stdout.search( /\r?\n\r?\n/ );
	const head = separator === -1 ? stdout : stdout.slice( 0, separator );
	const body =
		separator === -1
			? ''
			: stdout.slice( separator ).replace( /^\r?\n\r?\n/, '' );
	const headers = {};
	for ( const line of head.split( /\r?\n/ ).slice( 1 ) ) {
		const colon = line.indexOf( ':' );
		if ( colon > 0 ) {
			headers[ line.slice( 0, colon ).trim().toLowerCase() ] = line
				.slice( colon + 1 )
				.trim();
		}
	}
	return { status: Number( match[ 1 ] ), headers, body };
}

function describeFailure( status, headers, stderr ) {
	if ( status === null ) {
		const detail = stderr.trim().split( '\n' ).pop() || 'no response';
		return `the GitHub API request failed without an HTTP response (${ detail })`;
	}
	if ( status === 401 ) {
		return 'GitHub rejected the token (HTTP 401); check GH_TOKEN';
	}
	if (
		status === 429 ||
		( status === 403 && headers[ 'x-ratelimit-remaining' ] === '0' )
	) {
		const reset = headers[ 'x-ratelimit-reset' ];
		const when = reset
			? `; the limit resets at ${ new Date( Number( reset ) * 1000 ).toISOString() }`
			: '';
		return `the GitHub API rate limit was hit (HTTP ${ status })${ when }`;
	}
	if ( status === 403 ) {
		return 'the token may not read this repository’s releases (HTTP 403); check the job’s contents: read permission';
	}
	return `the GitHub API answered HTTP ${ status }`;
}

// Fixed, root-owned locations of the GitHub CLI. Running it from one of
// these instead of searching PATH keeps a writable PATH entry from
// substituting another binary (SonarCloud S4036; same approach as
// resolveGit() in scripts/version-stamp.mjs). GitHub's Ubuntu runners have
// /usr/bin/gh.
export const GH_CANDIDATES = [
	'/usr/bin/gh',
	'/usr/local/bin/gh',
	'/opt/homebrew/bin/gh',
];

/**
 * Finds the GitHub CLI among fixed locations.
 *
 * @param {string[]} candidates Absolute paths to try, in order.
 * @return {string} The first existing path.
 */
export function resolveGh( candidates = GH_CANDIDATES ) {
	const gh = candidates.find( ( path ) => existsSync( path ) );
	if ( ! gh ) {
		throw new ReleaseAssetError(
			`The GitHub CLI was not found in ${ candidates.join( ', ' ) }.`
		);
	}
	return gh;
}

/**
 * Runners for the `gh` executable at `gh` (an absolute path): one capturing
 * output, one writing stdout to a file.
 */
export function createGh( gh ) {
	return {
		runGh( args ) {
			const result = spawnSync( gh, args, {
				encoding: 'utf8',
				maxBuffer: 64 * 1024 * 1024,
			} );
			return {
				status: result.error ? null : result.status,
				stdout: result.stdout || '',
				stderr: result.error
					? result.error.message
					: result.stderr || '',
			};
		},
		downloadGh( args, file ) {
			const fd = openSync( file, 'w' );
			try {
				const result = spawnSync( gh, args, {
					stdio: [ 'ignore', fd, 'pipe' ],
					encoding: 'utf8',
				} );
				return {
					status: result.error ? null : result.status,
					stderr: result.error
						? result.error.message
						: result.stderr || '',
				};
			} finally {
				closeSync( fd );
			}
		},
	};
}

/**
 * Looks up the release asset and, when it exists, downloads it.
 *
 * @param {object}   options
 * @param {string}   options.repo
 * @param {string}   options.plugin
 * @param {string}   options.version
 * @param {string}   options.dir         Download directory.
 * @param {Function} options.runGh       (args) => {status, stdout, stderr}
 * @param {Function} options.downloadGh  (args, file) => {status, stderr}
 *                                       Both default to createGh(resolveGh()).
 * @param {Function} options.log
 * @return {{mode: 'reuse'|'rebuild', file?: string, reason: string}}
 */
export function selectMode( {
	repo,
	plugin,
	version,
	dir,
	runGh,
	downloadGh,
	log = console.log,
} ) {
	if ( ! runGh || ! downloadGh ) {
		( { runGh, downloadGh } = createGh( resolveGh() ) );
	}
	const tag = `build-${ version }`;
	const assetName = `${ plugin }.${ version }.zip`;

	const lookup = runGh( [
		'api',
		'--include',
		'-H',
		'Accept: application/vnd.github+json',
		`repos/${ repo }/releases/tags/${ tag }`,
	] );
	const { status, headers, body } = parseIncludeOutput( lookup.stdout );
	if ( status === 404 ) {
		return {
			mode: 'rebuild',
			reason: `release ${ tag } does not exist (HTTP 404)`,
		};
	}
	if ( status !== 200 || lookup.status !== 0 ) {
		throw new ReleaseAssetError(
			`Could not look up release ${ tag }: ${ describeFailure( status, headers, lookup.stderr ) }.`
		);
	}

	let release;
	try {
		release = JSON.parse( body );
	} catch ( error ) {
		release = null;
	}
	if (
		! release ||
		! Array.isArray( release.assets ) ||
		release.assets.some(
			( asset ) =>
				! asset ||
				typeof asset.name !== 'string' ||
				! Number.isInteger( asset.id )
		)
	) {
		throw new ReleaseAssetError(
			`Could not look up release ${ tag }: the response is not a release with an asset list.`
		);
	}

	const asset = release.assets.find( ( { name } ) => name === assetName );
	if ( ! asset ) {
		return {
			mode: 'rebuild',
			reason: `release ${ tag } has no ${ assetName } asset`,
		};
	}
	if ( asset.state !== 'uploaded' || ! Number.isInteger( asset.size ) ) {
		throw new ReleaseAssetError(
			`Release ${ tag } lists ${ assetName }, but the asset is not fully uploaded.`
		);
	}

	mkdirSync( dir, { recursive: true } );
	const file = join( dir, assetName );
	const partial = `${ file }.part`;
	rmSync( file, { force: true } );
	log(
		`Downloading ${ assetName } (${ asset.size } bytes) from ${ tag }...`
	);
	let download;
	try {
		download = downloadGh(
			[
				'api',
				'-H',
				'Accept: application/octet-stream',
				`repos/${ repo }/releases/assets/${ asset.id }`,
			],
			partial
		);
		if ( download.status !== 0 ) {
			const detail = ( download.stderr || '' ).trim().split( '\n' ).pop();
			throw new ReleaseAssetError(
				`Downloading ${ assetName } from ${ tag } failed${ detail ? ` (${ detail })` : '' }.`
			);
		}
		const size = statSync( partial ).size;
		if ( size !== asset.size ) {
			throw new ReleaseAssetError(
				`Downloading ${ assetName } from ${ tag } was incomplete: got ${ size } of ${ asset.size } bytes.`
			);
		}
		renameSync( partial, file );
	} finally {
		rmSync( partial, { force: true } );
	}
	return {
		mode: 'reuse',
		file,
		reason: `downloaded ${ assetName } from release ${ tag }`,
	};
}

/**
 * Runs the command. `gh` is the GitHub CLI's absolute path; tests pass a
 * fake's.
 */
export function main( argv = process.argv.slice( 2 ), { gh } = {} ) {
	try {
		const options = parseArgs( argv );
		const result = selectMode( {
			...options,
			...createGh( gh || resolveGh() ),
		} );
		if ( process.env.GITHUB_OUTPUT ) {
			appendFileSync(
				process.env.GITHUB_OUTPUT,
				`mode=${ result.mode }\n`
			);
		}
		console.log( `::notice::Mode ${ result.mode }: ${ result.reason }.` );
	} catch ( error ) {
		const message =
			error instanceof ReleaseAssetError
				? error.message
				: String( error );
		console.log( `::error::${ message.split( '\n' )[ 0 ] }` );
		console.error( message );
		process.exit( 1 );
	}
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) {
	main();
}
