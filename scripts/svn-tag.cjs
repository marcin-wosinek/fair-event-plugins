#!/usr/bin/env node

const childProcess = require( 'child_process' );
const fs = require( 'fs' );
const os = require( 'os' );
const path = require( 'path' );
const { verify: verifyDistArchive } = require( './verify-dist-archive.cjs' );

/**
 * Prepares a WordPress.org SVN tag (and, in reuse mode, trunk) from a plugin's
 * dist archive.
 *
 * Usage:
 *   node scripts/svn-tag.cjs <plugin> [--version <x.y.z>] [--mode <reuse|rebuild>] [--root <dir>] [--tag-only]
 *
 * - `--root` is the repository checkout holding the plugin source, its
 *   `dist/` and its `svn/` working copy. It defaults to this script's
 *   repository. The publish workflow runs this script from the workflow
 *   revision against the tagged release checkout, so older tags get the
 *   current hardening (#2505).
 * - `--version` is the release the caller expects. It must match the
 *   plugin's package.json version, which is the default.
 * - `--mode rebuild` (the default) installs production Composer dependencies,
 *   builds `dist/<plugin>.<version>.zip` with `wp dist-archive` and restores
 *   the dev dependencies afterwards. The workflow's `svn:copy` step then
 *   refreshes trunk and assets from source.
 * - `--mode reuse` ships the existing `dist/<plugin>.<version>.zip` (the CI
 *   `build-<version>` release asset, #729) without installing or building,
 *   and also refreshes trunk from it. `SVN_TAG_REUSE_ZIP=1` still selects
 *   reuse when no `--mode` is given.
 * - `--tag-only` backfills a missing historical tag, in either mode. It only
 *   adds `tags/<version>`: trunk is never touched and an existing tag is
 *   never replaced. The version must be older than the stable tag that
 *   trunk's readme.txt names, and that tag must exist (#2891).
 *
 * Every input is validated before any filesystem change or subprocess. Tools
 * run through execFileSync with argument arrays, so values stay data. The
 * archive is checked and extracted to a temporary directory before the tag
 * is replaced, and only `<plugin>/svn/tags/<version>` (and, in reuse mode,
 * the contents of `<plugin>/svn/trunk`) are ever removed. See #2503.
 */

// Plugins with a local `svn:tag:<plugin>` entry in the root package.json.
// The publish workflow offers a subset of these (DEPLOYMENT.md).
const SUPPORTED_PLUGINS = [
	'fair-events',
	'fair-audience',
	'fair-timetable',
	'fair-finance',
	'fair-payments-connector',
	'fair-calendar-button',
];

const MODES = [ 'reuse', 'rebuild' ];

// Same MAJOR.MINOR.PATCH format the publish workflow validates.
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

const USAGE =
	'Usage: node scripts/svn-tag.cjs <plugin> [--version <x.y.z>] [--mode <reuse|rebuild>] [--root <dir>] [--tag-only]';

class SvnTagError extends Error {}

/**
 * Parses the command-line arguments. Values are only shape-checked here;
 * `resolveOptions` validates them against the plugin.
 *
 * @param {string[]} argv Arguments after the script path.
 * @return {{plugin: string, version: string|null, mode: string|null, root: string|null, tagOnly: boolean}}
 */
function parseArgs( argv ) {
	const result = {
		plugin: null,
		version: null,
		mode: null,
		root: null,
		tagOnly: false,
	};
	for ( let i = 0; i < argv.length; i++ ) {
		const arg = argv[ i ];
		const match = arg.match( /^--(version|mode|root)(?:=(.*))?$/s );
		if ( match ) {
			const name = match[ 1 ];
			let value = match[ 2 ];
			if ( value === undefined ) {
				value = argv[ ++i ];
			}
			if ( value === undefined || value === '' ) {
				throw new SvnTagError(
					`Missing value for --${ name }.\n${ USAGE }`
				);
			}
			if ( result[ name ] !== null ) {
				throw new SvnTagError(
					`--${ name } was given more than once.`
				);
			}
			result[ name ] = value;
		} else if ( arg === '--tag-only' ) {
			result.tagOnly = true;
		} else if ( arg.startsWith( '-' ) ) {
			throw new SvnTagError( `Unknown option.\n${ USAGE }` );
		} else if ( result.plugin === null ) {
			result.plugin = arg;
		} else {
			throw new SvnTagError( `Unexpected extra argument.\n${ USAGE }` );
		}
	}
	if ( result.plugin === null ) {
		throw new SvnTagError( USAGE );
	}
	return result;
}

/**
 * Validates the request and resolves every path the preparation touches,
 * without changing the filesystem or running anything.
 *
 * @param {object}   options
 * @param {string}   options.rootDir Repository root.
 * @param {string}   options.plugin
 * @param {?string}  options.version Expected release version.
 * @param {?string}  options.mode    `reuse` or `rebuild`.
 * @param {boolean}  options.tagOnly Only add a missing historical tag.
 * @param {object}   options.env     Environment (for SVN_TAG_REUSE_ZIP).
 * @param {string[]} options.plugins Supported plugin slugs.
 */
function resolveOptions( {
	rootDir,
	plugin,
	version,
	mode,
	tagOnly,
	env,
	plugins,
} ) {
	// Never echo an unsupported value: it may carry terminal or workflow
	// command sequences.
	if ( ! plugins.includes( plugin ) ) {
		throw new SvnTagError(
			`Unsupported plugin. Expected one of: ${ plugins.join( ', ' ) }.`
		);
	}
	if ( mode !== null && ! MODES.includes( mode ) ) {
		throw new SvnTagError( 'The --mode option must be reuse or rebuild.' );
	}
	if ( version !== null && ! VERSION_PATTERN.test( version ) ) {
		throw new SvnTagError(
			'The --version option must be MAJOR.MINOR.PATCH, for example 1.2.3.'
		);
	}

	const pluginDir = path.join( rootDir, plugin );
	const packageJsonPath = path.join( pluginDir, 'package.json' );
	if ( ! isRealDirectory( pluginDir ) ) {
		throw new SvnTagError( `Plugin directory not found: ${ pluginDir }` );
	}
	if ( ! fs.existsSync( packageJsonPath ) ) {
		throw new SvnTagError( `package.json not found: ${ packageJsonPath }` );
	}

	let packageVersion;
	try {
		packageVersion = JSON.parse(
			fs.readFileSync( packageJsonPath, 'utf8' )
		).version;
	} catch ( error ) {
		throw new SvnTagError( `${ packageJsonPath } is not valid JSON.` );
	}
	if (
		typeof packageVersion !== 'string' ||
		! VERSION_PATTERN.test( packageVersion )
	) {
		throw new SvnTagError(
			`${ packageJsonPath } must declare a MAJOR.MINOR.PATCH version.`
		);
	}
	if ( version !== null && version !== packageVersion ) {
		throw new SvnTagError(
			`Version mismatch: expected ${ version }, but ${ plugin }/package.json declares ${ packageVersion }.`
		);
	}

	const svnDir = path.join( pluginDir, 'svn' );
	if ( ! fs.existsSync( svnDir ) ) {
		throw new SvnTagError(
			`SVN directory not found: ${ svnDir }\nPlease run "npm run svn:checkout" first`
		);
	}
	const tagsDir = path.join( svnDir, 'tags' );
	const tagDir = path.join( tagsDir, packageVersion );
	const trunkDir = path.join( svnDir, 'trunk' );
	const resolvedMode =
		mode || ( env.SVN_TAG_REUSE_ZIP === '1' ? 'reuse' : 'rebuild' );

	assertSafeDirectory( svnDir, pluginDir );
	assertSafeDirectory( tagsDir, svnDir, { optional: true } );
	assertSafeDirectory( tagDir, tagsDir, { optional: true } );
	if ( resolvedMode === 'reuse' ) {
		assertSafeDirectory( trunkDir, svnDir, { optional: true } );
	}

	const target = {
		plugin,
		version: packageVersion,
		mode: resolvedMode,
		tagOnly,
		rootDir,
		pluginDir,
		svnDir,
		tagsDir,
		tagDir,
		trunkDir,
		composerJsonPath: path.join( pluginDir, 'composer.json' ),
		zipFile: path.join(
			rootDir,
			'dist',
			`${ plugin }.${ packageVersion }.zip`
		),
	};
	if ( tagOnly ) {
		assertBackfillEligible( target );
	}
	return target;
}

/** Compares two MAJOR.MINOR.PATCH versions, like a sort callback. */
function compareVersions( a, b ) {
	const left = a.split( '.' ).map( Number );
	const right = b.split( '.' ).map( Number );
	const index = left.findIndex( ( part, i ) => part !== right[ i ] );
	return index === -1 ? 0 : left[ index ] - right[ index ];
}

/**
 * Reads the published stable version from trunk's readme.txt, which is where
 * WordPress.org resolves it from. The value is never echoed when malformed.
 */
function readStableVersion( trunkDir ) {
	const readme = path.join( trunkDir, 'readme.txt' );
	let stat;
	try {
		stat = fs.lstatSync( readme );
	} catch ( error ) {
		throw new SvnTagError( `Cannot read ${ readme }: ${ error.code }` );
	}
	if ( ! stat.isFile() ) {
		throw new SvnTagError( `${ readme } is not a regular file.` );
	}
	const match = fs
		.readFileSync( readme, 'utf8' )
		.match( /^[ \t]*Stable tag[ \t]*:(.*)$/im );
	const stable = match ? match[ 1 ].trim() : '';
	if ( ! VERSION_PATTERN.test( stable ) ) {
		throw new SvnTagError(
			`${ readme } must declare a MAJOR.MINOR.PATCH stable tag for tag-only publishing.`
		);
	}
	return stable;
}

/**
 * Checks that adding `tags/<version>` cannot change what WordPress.org
 * serves: the tag is missing, and an existing newer tag is the stable one.
 */
function assertBackfillEligible( {
	version,
	svnDir,
	tagsDir,
	tagDir,
	trunkDir,
} ) {
	assertSafeDirectory( tagDir, tagsDir, { optional: true } );
	if ( fs.existsSync( tagDir ) ) {
		throw new SvnTagError(
			`tags/${ version } already exists; tag-only publishing never replaces a tag.`
		);
	}
	assertSafeDirectory( trunkDir, svnDir );
	const stable = readStableVersion( trunkDir );
	if ( compareVersions( version, stable ) >= 0 ) {
		throw new SvnTagError(
			`Tag-only publishing needs a version older than the stable tag ${ stable }; got ${ version }.`
		);
	}
	const stableDir = path.join( tagsDir, stable );
	if ( ! fs.existsSync( stableDir ) ) {
		throw new SvnTagError(
			`The stable tag directory tags/${ stable } does not exist.`
		);
	}
	assertSafeDirectory( stableDir, tagsDir );
}

function isRealDirectory( dir ) {
	try {
		return fs.lstatSync( dir ).isDirectory();
	} catch ( error ) {
		return false;
	}
}

/**
 * Rejects a directory that is a symlink, is not a directory, or does not
 * resolve to a direct child of its (already checked) parent.
 */
function assertSafeDirectory( dir, parent, { optional = false } = {} ) {
	let stat;
	try {
		stat = fs.lstatSync( dir );
	} catch ( error ) {
		if ( optional && error.code === 'ENOENT' ) {
			return;
		}
		throw new SvnTagError( `Cannot read ${ dir }: ${ error.code }` );
	}
	if ( stat.isSymbolicLink() ) {
		throw new SvnTagError( `Refusing to use symlinked path ${ dir }` );
	}
	if ( ! stat.isDirectory() ) {
		throw new SvnTagError( `Expected a directory at ${ dir }` );
	}
	const real = fs.realpathSync( dir );
	const realParent = fs.realpathSync( parent );
	if ( path.dirname( real ) !== realParent ) {
		throw new SvnTagError( `${ dir } resolves outside ${ parent }` );
	}
}

/**
 * Lists a ZIP's entries with their type, after checking its integrity.
 *
 * @return {{name: string, type: string}[]}
 */
function listArchive( zipFile, exec ) {
	try {
		exec( 'unzip', [ '-tqq', zipFile ], { stdio: 'pipe' } );
	} catch ( error ) {
		throw new SvnTagError( `${ zipFile } failed the ZIP integrity check.` );
	}
	const options = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 };
	const names = exec( 'unzip', [ '-Z1', zipFile ], options )
		.split( '\n' )
		.filter( ( line ) => line !== '' );
	// zipinfo's default format with sortable dates: the first character of
	// the mode is the entry type and the name follows the date column.
	const typed = exec( 'unzip', [ '-Z', '-T', zipFile ], options )
		.split( '\n' )
		.map( ( line ) =>
			line.match(
				/^(\S)\S*\s+\S+\s+\S+\s+\d+\s+\S+\s+\S+\s+\d{8}\.\d{6}\s(.*)$/
			)
		)
		.filter( Boolean );
	if (
		typed.length !== names.length ||
		typed.some( ( match, index ) => match[ 2 ] !== names[ index ] )
	) {
		throw new SvnTagError(
			`${ zipFile } has entries that cannot be listed.`
		);
	}
	return names.map( ( name, index ) => ( {
		name,
		type: typed[ index ][ 1 ],
	} ) );
}

/**
 * Checks that every entry is a regular file or directory inside the
 * `<plugin>/` directory, with no traversal, and that the main file exists.
 */
function checkArchiveEntries( entries, { plugin, zipFile } ) {
	const prefix = `${ plugin }/`;
	const errors = [];
	for ( const { name, type } of entries ) {
		const segments = name.replace( /\/$/, '' ).split( '/' );
		const unsafeName =
			! name.startsWith( prefix ) ||
			name.includes( '\\' ) ||
			name.includes( '\0' ) ||
			segments.some(
				( segment ) =>
					segment === '' || segment === '.' || segment === '..'
			);
		if ( unsafeName ) {
			errors.push( `unsafe entry path ${ JSON.stringify( name ) }` );
		} else if ( type !== '-' && type !== 'd' ) {
			errors.push( `unsupported entry type for ${ name }` );
		} else if ( type === 'd' && ! name.endsWith( '/' ) ) {
			errors.push( `unsupported entry type for ${ name }` );
		}
	}
	if (
		! entries.some( ( { name } ) => name === `${ prefix }${ plugin }.php` )
	) {
		errors.push( `missing ${ prefix }${ plugin }.php` );
	}
	if ( errors.length > 0 ) {
		throw new SvnTagError(
			`${ zipFile } is not a valid ${ plugin } archive:\n  - ${ errors.join( '\n  - ' ) }`
		);
	}
}

/** Fails on anything other than plain files and directories under `dir`. */
function assertOnlyFilesAndDirectories( dir ) {
	for ( const entry of fs.readdirSync( dir, { withFileTypes: true } ) ) {
		const full = path.join( dir, entry.name );
		if ( entry.isDirectory() ) {
			assertOnlyFilesAndDirectories( full );
		} else if ( ! entry.isFile() ) {
			throw new SvnTagError( `Extracted archive contains ${ full }` );
		}
	}
}

/** Replaces `dest` (a checked, non-symlinked path) with a copy of `src`. */
function replaceDirectory( src, dest ) {
	fs.rmSync( dest, { recursive: true, force: true } );
	fs.cpSync( src, dest, { recursive: true } );
}

/** Replaces everything in trunk except its `.svn` metadata. */
function refreshTrunk( src, trunkDir ) {
	if ( fs.existsSync( trunkDir ) ) {
		for ( const entry of fs.readdirSync( trunkDir ) ) {
			if ( entry !== '.svn' ) {
				fs.rmSync( path.join( trunkDir, entry ), {
					recursive: true,
					force: true,
				} );
			}
		}
	} else {
		fs.mkdirSync( trunkDir );
	}
	for ( const entry of fs.readdirSync( src ) ) {
		fs.cpSync( path.join( src, entry ), path.join( trunkDir, entry ), {
			recursive: true,
		} );
	}
}

function buildArchive( target, exec, log ) {
	if ( fs.existsSync( target.composerJsonPath ) ) {
		log( 'Installing production dependencies (--no-dev) in plugin...' );
		try {
			exec(
				'composer',
				[ 'install', '--no-dev', '--optimize-autoloader' ],
				{
					cwd: target.pluginDir,
					stdio: 'inherit',
				}
			);
		} catch ( error ) {
			throw new SvnTagError(
				'composer install --no-dev failed; aborting before packaging a broken zip.'
			);
		}
	}

	// Always rebuild the archive so .distignore is respected.
	if ( fs.existsSync( target.zipFile ) ) {
		log( 'Removing old dist archive to ensure fresh build...' );
		fs.rmSync( target.zipFile );
	}

	log( 'Creating dist archive...' );
	exec(
		'wp',
		[ 'dist-archive', target.plugin, 'dist', '--create-target-dir' ],
		{
			cwd: target.rootDir,
			stdio: 'inherit',
		}
	);
	if ( ! fs.existsSync( target.zipFile ) ) {
		throw new SvnTagError(
			`wp dist-archive did not produce ${ target.zipFile }; check that the plugin header version is ${ target.version }.`
		);
	}
}

function restoreDevDependencies( target, exec, log, stdio ) {
	if ( ! fs.existsSync( target.composerJsonPath ) ) {
		return;
	}
	log( '\nRestoring dev dependencies for local development...' );
	try {
		exec( 'composer', [ 'install' ], { cwd: target.pluginDir, stdio } );
	} catch ( error ) {
		log(
			'Warning: Failed to restore dev dependencies. Run "composer install" manually in the plugin directory.'
		);
	}
}

/**
 * Prepares the SVN tag. Options other than `plugin` exist for tests.
 *
 * @return {Promise<object>} The resolved target paths and mode.
 */
async function prepareSvnTag( {
	plugin,
	version = null,
	mode = null,
	tagOnly = false,
	rootDir = path.join( __dirname, '..' ),
	env = process.env,
	exec = childProcess.execFileSync,
	plugins = SUPPORTED_PLUGINS,
	log = console.log,
} ) {
	const target = resolveOptions( {
		rootDir,
		plugin,
		version,
		mode,
		tagOnly,
		env,
		plugins,
	} );
	log(
		`Creating SVN tag for ${ target.plugin } version ${ target.version } (${ target.mode }${ tagOnly ? ', tag only' : '' })...`
	);

	let extractDir = null;
	let succeeded = false;
	try {
		if ( target.mode === 'reuse' ) {
			if ( ! fs.existsSync( target.zipFile ) ) {
				throw new SvnTagError(
					`Reuse mode needs a pre-built archive at ${ target.zipFile }`
				);
			}
			log( `Reusing pre-built dist archive: ${ target.zipFile }` );
		} else {
			buildArchive( target, exec, log );
		}
		if ( ! fs.lstatSync( target.zipFile ).isFile() ) {
			throw new SvnTagError(
				`${ target.zipFile } is not a regular file.`
			);
		}

		const entries = listArchive( target.zipFile, exec );
		checkArchiveEntries( entries, target );
		const blockDocs = await import( './block-docs-archive.mjs' );
		const verifyErrors = verifyDistArchive(
			target.plugin,
			target.zipFile,
			blockDocs,
			rootDir
		);
		if ( verifyErrors.length > 0 ) {
			throw new SvnTagError(
				`Dist archive verification failed:\n  - ${ verifyErrors.join( '\n  - ' ) }`
			);
		}

		extractDir = fs.mkdtempSync( path.join( os.tmpdir(), 'svn-tag-' ) );
		log( 'Extracting archive to a temporary directory...' );
		exec( 'unzip', [ '-q', target.zipFile, '-d', extractDir ], {
			stdio: 'inherit',
		} );
		assertOnlyFilesAndDirectories( extractDir );
		const extracted = path.join( extractDir, target.plugin );
		const extractedEntries = fs.readdirSync( extractDir );
		if (
			extractedEntries.length !== 1 ||
			extractedEntries[ 0 ] !== target.plugin
		) {
			throw new SvnTagError(
				`Extracted archive must contain only ${ target.plugin }/.`
			);
		}

		// Re-check right before mutating: nothing may have swapped a path
		// for a symlink while the archive was built or checked.
		assertSafeDirectory( target.svnDir, target.pluginDir );
		if ( ! fs.existsSync( target.tagsDir ) ) {
			fs.mkdirSync( target.tagsDir );
		}
		assertSafeDirectory( target.tagsDir, target.svnDir );
		assertSafeDirectory( target.tagDir, target.tagsDir, {
			optional: true,
		} );

		if ( tagOnly ) {
			assertBackfillEligible( target );
			log( `Adding tags/${ target.version }...` );
			// Not recursive: fails if the directory has appeared meanwhile.
			fs.mkdirSync( target.tagDir );
			fs.cpSync( extracted, target.tagDir, { recursive: true } );
		} else {
			log( `Replacing tags/${ target.version }...` );
			replaceDirectory( extracted, target.tagDir );
		}

		// Reuse mode also refreshes trunk from the same build, so trunk
		// matches exactly what is tagged (#727). The rebuild path refreshes
		// trunk from source with the workspace's `svn:copy`.
		if ( target.mode === 'reuse' && ! tagOnly ) {
			assertSafeDirectory( target.trunkDir, target.svnDir, {
				optional: true,
			} );
			log( 'Refreshing trunk/ from the extracted build...' );
			refreshTrunk( extracted, target.trunkDir );
		}
		succeeded = true;
	} finally {
		if ( extractDir ) {
			fs.rmSync( extractDir, { recursive: true, force: true } );
		}
		// Only the rebuild path switches to --no-dev.
		if ( target.mode === 'rebuild' ) {
			restoreDevDependencies(
				target,
				exec,
				log,
				succeeded ? 'inherit' : 'pipe'
			);
		}
	}

	log(
		`\n✓ Successfully created SVN tag ${ target.version } for ${ target.plugin }`
	);
	log( `  Location: ${ target.tagDir }` );
	log(
		`\nNext steps:\n  cd ${ target.plugin }/svn\n  svn add tags/${ target.version }\n  svn ci ${ tagOnly ? `tags/${ target.version } ` : '' }-m "Tagging version ${ target.version }"`
	);
	return target;
}

async function main() {
	const { root, ...args } = parseArgs( process.argv.slice( 2 ) );
	if ( root !== null ) {
		args.rootDir = path.resolve( root );
		if ( ! isRealDirectory( args.rootDir ) ) {
			throw new SvnTagError(
				`Root directory not found: ${ args.rootDir }`
			);
		}
	}
	await prepareSvnTag( args );
}

module.exports = {
	MODES,
	SUPPORTED_PLUGINS,
	SvnTagError,
	parseArgs,
	prepareSvnTag,
};

if ( require.main === module ) {
	main().catch( ( error ) => {
		console.error( `Error: ${ error.message }` );
		process.exit( 1 );
	} );
}
