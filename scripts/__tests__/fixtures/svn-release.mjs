/**
 * Shared WordPress.org SVN release fixture (#2503, reused by #2505).
 *
 * One synthetic plugin and version, one expected archive manifest, and
 * helpers that build the prebuilt ZIP, a source tree for a rebuild, and a
 * temporary local SVN working copy. Nothing here needs credentials or the
 * network: the SVN repository is a local `file://` repository.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	readlinkSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PLUGIN = 'fair-example';
export const VERSION = '3.4.5';
export const SIBLING_VERSION = '3.4.4';

/**
 * Every file a release archive of `plugin` contains, relative to
 * `<plugin>/`. Workflow tests pass a dispatchable plugin slug, because the
 * real CLIs only accept supported plugins.
 */
export function archiveFiles( plugin = PLUGIN ) {
	return Object.freeze( {
		[ `${ plugin }.php` ]: `<?php\n/**\n * Plugin Name: Fair Example\n * Version: ${ VERSION }\n */\nrequire __DIR__ . '/vendor/autoload.php';\n`,
		'readme.txt': `=== Fair Example ===\nStable tag: ${ VERSION }\n`,
		'CHANGELOG.md': `# ${ plugin }\n\n## ${ VERSION }\n`,
		'build/index.js': 'console.log("built");\n',
		'build/index.asset.php': "<?php return array( 'version' => 'x' );\n",
		'src/Plugin.php': '<?php\nnamespace FairExample;\n',
		'vendor/autoload.php': '<?php // autoloader\n',
		[ `languages/${ plugin }-pl_PL.mo` ]: 'mo',
	} );
}

/** Every file the release archive contains, relative to `<plugin>/`. */
export const ARCHIVE_FILES = archiveFiles();

/** Source-only files a rebuild must leave out of the archive. */
export const SOURCE_ONLY_FILES = Object.freeze( {
	'.distignore': '__tests__\nnode_modules\nsvn\n',
	'__tests__/plugin.test.js': 'test();\n',
	'src/blocks-source.jsx': 'export default null;\n',
} );

/** WordPress.org listing assets, kept in the plugin's `assets/`. */
export const LISTING_ASSETS = Object.freeze( {
	'banner-772x250.png': 'banner',
	'screenshot-1.png': 'screenshot',
} );

/** What the SVN checkout of `plugin` holds before preparation. */
export function initialSvn( plugin = PLUGIN ) {
	return Object.freeze( {
		[ `tags/${ VERSION }/stale.txt` ]: 'stale tag content',
		[ `tags/${ SIBLING_VERSION }/${ plugin }.php` ]: 'sibling tag',
		'trunk/old-trunk.txt': 'old trunk',
		'assets/banner-772x250.png': 'old banner',
	} );
}

/** What the SVN checkout holds before preparation. */
export const INITIAL_SVN = initialSvn();

/** A stable release newer than VERSION, for tag-only backfills (#2891). */
export const STABLE_VERSION = '3.10.0';

/** An SVN checkout where VERSION was never tagged and a newer one is stable. */
export function backfillSvn( plugin = PLUGIN ) {
	return Object.freeze( {
		[ `tags/${ SIBLING_VERSION }/${ plugin }.php` ]: 'sibling tag',
		[ `tags/${ STABLE_VERSION }/${ plugin }.php` ]: 'stable tag',
		'trunk/readme.txt': `=== Fair Example ===\nStable tag: ${ STABLE_VERSION }\n`,
		'assets/banner-772x250.png': 'old banner',
	} );
}

function writeTree( dir, files ) {
	for ( const [ file, content ] of Object.entries( files ) ) {
		const full = join( dir, file );
		mkdirSync( dirname( full ), { recursive: true } );
		writeFileSync( full, content );
	}
}

/**
 * Returns `{relative path: content}` for every file and symlink below `dir`,
 * skipping `.svn` metadata. Symlinks map to `symlink:<target>`.
 */
export function snapshot( dir ) {
	const files = {};
	if ( ! existsSync( dir ) ) {
		return files;
	}
	const walk = ( current ) => {
		for ( const entry of readdirSync( current, { withFileTypes: true } ) ) {
			if ( entry.name === '.svn' ) {
				continue;
			}
			const full = join( current, entry.name );
			const key = relative( dir, full );
			if ( entry.isSymbolicLink() ) {
				files[ key ] = `symlink:${ readlinkSync( full ) }`;
			} else if ( entry.isDirectory() ) {
				walk( full );
			} else {
				files[ key ] = readFileSync( full, 'utf8' );
			}
		}
	};
	walk( dir );
	return files;
}

/** Asserts that `dir` holds exactly the release archive's files. */
export function assertArchiveTree( dir, message, plugin = PLUGIN ) {
	assert.deepEqual( snapshot( dir ), { ...archiveFiles( plugin ) }, message );
}

/**
 * Writes a ZIP whose entries live under `<plugin>/`. `files` defaults to the
 * release manifest.
 */
export function writeArchive(
	zipPath,
	files = ARCHIVE_FILES,
	{ plugin = PLUGIN } = {}
) {
	const staging = mkdtempSync( join( tmpdir(), 'svn-release-zip-' ) );
	try {
		writeTree( join( staging, plugin ), files );
		mkdirSync( dirname( zipPath ), { recursive: true } );
		rmSync( zipPath, { force: true } );
		execFileSync( 'zip', [ '-qr', zipPath, plugin ], { cwd: staging } );
	} finally {
		rmSync( staging, { recursive: true, force: true } );
	}
	return zipPath;
}

/**
 * Writes a ZIP with the given raw entry names (for unsafe names `zip` would
 * not store) using Python's zipfile module. `symlinks` lists entries stored
 * as Unix symlinks.
 */
export function writeRawArchive( zipPath, entries, { symlinks = [] } = {} ) {
	const script = `
import json, sys, zipfile
entries, symlinks = json.loads(sys.argv[2]), set(json.loads(sys.argv[3]))
with zipfile.ZipFile(sys.argv[1], 'w') as archive:
    for name, content in entries.items():
        info = zipfile.ZipInfo(name)
        info.create_system = 3
        info.external_attr = ((0o120777 if name in symlinks else 0o100644) << 16)
        archive.writestr(info, content)
`;
	mkdirSync( dirname( zipPath ), { recursive: true } );
	execFileSync( 'python3', [
		'-I',
		'-c',
		script,
		zipPath,
		JSON.stringify( entries ),
		JSON.stringify( symlinks ),
	] );
	return zipPath;
}

/** Entries of the release archive keyed by their full in-ZIP name. */
export function archiveEntries( files = ARCHIVE_FILES ) {
	return Object.fromEntries(
		Object.entries( files ).map( ( [ file, content ] ) => [
			`${ PLUGIN }/${ file }`,
			content,
		] )
	);
}

export function hasSvn() {
	try {
		execFileSync( 'svnadmin', [ '--version', '--quiet' ], {
			stdio: 'pipe',
		} );
		execFileSync( 'svn', [ '--version', '--quiet' ], { stdio: 'pipe' } );
		return true;
	} catch ( error ) {
		return false;
	}
}

/**
 * Creates a temporary repository root with the synthetic plugin's source
 * and a WordPress.org-style SVN working copy at `<plugin>/svn`, checked out
 * from a local repository holding `svnFiles` (INITIAL_SVN by default).
 *
 * @return {{root: string, pluginDir: string, svnDir: string, zipPath: string, cleanup: Function}}
 */
export function createReleaseRoot( {
	svn = true,
	plugin = PLUGIN,
	root = mkdtempSync( join( tmpdir(), 'svn-release-' ) ),
	pluginScripts,
	svnFiles = initialSvn( plugin ),
} = {} ) {
	mkdirSync( root, { recursive: true } );
	const pluginDir = join( root, plugin );
	writeFileSync(
		join( root, 'package.json' ),
		JSON.stringify( {
			name: 'root',
			private: true,
			workspaces: [ plugin ],
		} )
	);
	writeTree( pluginDir, {
		...archiveFiles( plugin ),
		...SOURCE_ONLY_FILES,
		'package.json': JSON.stringify( {
			name: plugin,
			version: VERSION,
			...( pluginScripts ? { scripts: pluginScripts } : {} ),
		} ),
		'composer.json': JSON.stringify( { name: `fair/${ plugin }` } ),
	} );
	writeTree( join( pluginDir, 'assets' ), LISTING_ASSETS );

	const svnDir = join( pluginDir, 'svn' );
	if ( svn ) {
		const repo = join( root, '.svn-repo' );
		const seed = join( root, '.svn-seed' );
		execFileSync( 'svnadmin', [ 'create', repo ] );
		writeTree( seed, svnFiles );
		execFileSync( 'svn', [
			'import',
			'-q',
			'-m',
			'Seed',
			seed,
			pathToFileURL( repo ).href,
		] );
		rmSync( seed, { recursive: true, force: true } );
		execFileSync( 'svn', [
			'checkout',
			'-q',
			pathToFileURL( repo ).href,
			svnDir,
		] );
	}

	return {
		root,
		pluginDir,
		svnDir,
		zipPath: join( root, 'dist', `${ plugin }.${ VERSION }.zip` ),
		cleanup: () => rmSync( root, { recursive: true, force: true } ),
	};
}

/**
 * Wraps execFileSync for the preparation command: records every call,
 * fakes Composer and `wp dist-archive` (which writes the release archive
 * from the manifest, as .distignore would), and runs everything else.
 */
export function releaseTools( { root, wpWritesArchive = true } = {} ) {
	const calls = [];
	const exec = ( command, args, options ) => {
		calls.push( [ command, ...args ] );
		if ( command === 'composer' ) {
			return '';
		}
		if ( command === 'wp' ) {
			if ( wpWritesArchive ) {
				writeArchive(
					join( root, 'dist', `${ PLUGIN }.${ VERSION }.zip` )
				);
			}
			return '';
		}
		return execFileSync( command, args, options );
	};
	return { exec, calls };
}

/** Commands that install dependencies or build. Reuse must run none. */
export const BUILD_TOOLS = [ 'composer', 'wp', 'npm', 'npx' ];

/** Short `svn status` lines for the working copy, sorted. */
export function svnStatus( svnDir ) {
	return execFileSync( 'svn', [ 'status' ], {
		cwd: svnDir,
		encoding: 'utf8',
	} )
		.split( '\n' )
		.filter( Boolean )
		.sort();
}

/** Asserts lstat says `path` is a symlink (so it was left untouched). */
export function isSymlink( path ) {
	return lstatSync( path ).isSymbolicLink();
}
