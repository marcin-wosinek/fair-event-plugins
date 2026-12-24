/**
 * WordPress.org SVN release preparation (#2503).
 *
 * Runs scripts/svn-tag.cjs against the shared synthetic release fixture in a
 * temporary local SVN working copy. Composer and `wp dist-archive` are faked
 * and recorded; unzip runs for real. Nothing is published.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	ARCHIVE_FILES,
	BUILD_TOOLS,
	INITIAL_SVN,
	PLUGIN,
	SIBLING_VERSION,
	STABLE_VERSION,
	VERSION,
	archiveEntries,
	assertArchiveTree,
	backfillSvn,
	createReleaseRoot,
	hasSvn,
	releaseTools,
	snapshot,
	svnStatus,
	writeArchive,
	writeRawArchive,
} from './fixtures/svn-release.mjs';

const require = createRequire( import.meta.url );
const {
	parseArgs,
	prepareSvnTag,
	SUPPORTED_PLUGINS,
} = require( '../svn-tag.cjs' );

const ROOT = new URL( '../../', import.meta.url ).pathname;
const SCRIPT = join( ROOT, 'scripts', 'svn-tag.cjs' );
const svn = { skip: hasSvn() ? false : 'svn and svnadmin are not installed' };

function prepare( fixture, options = {}, toolOptions = {} ) {
	const tools = releaseTools( { root: fixture.root, ...toolOptions } );
	const logs = [];
	const run = prepareSvnTag( {
		plugin: PLUGIN,
		rootDir: fixture.root,
		plugins: [ PLUGIN ],
		env: {},
		exec: tools.exec,
		log: ( line ) => logs.push( line ),
		...options,
	} );
	return { run, calls: tools.calls, logs };
}

function initialTree( prefix ) {
	return Object.fromEntries(
		Object.entries( INITIAL_SVN )
			.filter( ( [ file ] ) => file.startsWith( `${ prefix }/` ) )
			.map( ( [ file, content ] ) => [
				file.slice( prefix.length + 1 ),
				content,
			] )
	);
}

/** Asserts that a rejected preparation left the checkout untouched. */
async function assertRejectedUnchanged( fixture, promise, pattern ) {
	const before = snapshot( fixture.svnDir );
	await assert.rejects( promise, pattern );
	assert.deepEqual( snapshot( fixture.svnDir ), before );
	assert.deepEqual( svnStatus( fixture.svnDir ), [] );
}

function usedBuildTools( calls ) {
	return calls.filter( ( [ command ] ) => BUILD_TOOLS.includes( command ) );
}

// --- Arguments ---------------------------------------------------------------

test( 'parseArgs: one argument keeps the package-version and mode defaults', () => {
	assert.deepEqual( parseArgs( [ 'fair-events' ] ), {
		plugin: 'fair-events',
		version: null,
		mode: null,
		root: null,
		tagOnly: false,
	} );
	assert.equal( parseArgs( [ 'fair-events', '--tag-only' ] ).tagOnly, true );
	assert.deepEqual(
		parseArgs( [
			'fair-events',
			'--version',
			'1.2.3',
			'--mode=reuse',
			'--root',
			'release',
		] ),
		{
			plugin: 'fair-events',
			version: '1.2.3',
			mode: 'reuse',
			root: 'release',
			tagOnly: false,
		}
	);
	for ( const argv of [
		[],
		[ 'fair-events', '--version' ],
		[ 'fair-events', '--mode=' ],
		[ 'fair-events', '--force' ],
		[ 'fair-events', 'extra' ],
		[ 'fair-events', '--mode', 'reuse', '--mode', 'rebuild' ],
		[ 'fair-events', '--root' ],
		[ 'fair-events', '--tag-only=false' ],
		[ 'fair-events', '--root', 'a', '--root=b' ],
	] ) {
		assert.throws( () => parseArgs( argv ), JSON.stringify( argv ) );
	}
} );

test( 'the supported plugins match the local svn:tag entries', () => {
	const scripts = JSON.parse(
		readFileSync( join( ROOT, 'package.json' ), 'utf8' )
	).scripts;
	const entries = Object.keys( scripts )
		.filter( ( name ) => name.startsWith( 'svn:tag:' ) )
		.map( ( name ) => name.slice( 'svn:tag:'.length ) );
	assert.deepEqual( entries, SUPPORTED_PLUGINS );
	for ( const plugin of entries ) {
		assert.equal(
			scripts[ `svn:tag:${ plugin }` ],
			`node scripts/svn-tag.cjs ${ plugin }`
		);
	}
} );

test( 'CLI: invalid input fails before any change, without echoing it', () => {
	const work = mkdtempSync( join( tmpdir(), 'svn-tag-cli-' ) );
	try {
		const cases = [
			[ [ '$(touch PWNED)' ], /Unsupported plugin/ ],
			[ [ '../fair-events' ], /Unsupported plugin/ ],
			[ [ 'fair-events', '--mode', 'publish' ], /--mode option must be/ ],
			[ [ 'fair-events', '--version', '1.2.3;touch PWNED' ], /MAJOR/ ],
			[ [ 'fair-events', '--version', 'v1.2.3' ], /MAJOR/ ],
			[ [ 'fair-events', '--version', '0.0.0' ], /Version mismatch/ ],
			[ [ 'fair-events', '--bogus' ], /Unknown option/ ],
			[
				[ 'fair-events', '--root', 'missing' ],
				/Root directory not found/,
			],
		];
		for ( const [ args, pattern ] of cases ) {
			const result = spawnSync( process.execPath, [ SCRIPT, ...args ], {
				cwd: work,
				encoding: 'utf8',
				// A PATH without tools: any subprocess would fail loudly.
				env: { PATH: '/nonexistent' },
			} );
			assert.equal( result.status, 1, JSON.stringify( args ) );
			assert.match( result.stderr, pattern, JSON.stringify( args ) );
			assert.ok( ! result.stderr.includes( 'PWNED' ), result.stderr );
			assert.equal( existsSync( join( work, 'PWNED' ) ), false );
		}
	} finally {
		rmSync( work, { recursive: true, force: true } );
	}
} );

// --- Both modes --------------------------------------------------------------

test(
	'reuse: ships the prebuilt ZIP to the tag and trunk without building',
	svn,
	async () => {
		const fixture = createReleaseRoot();
		try {
			writeArchive( fixture.zipPath );
			const { run, calls } = prepare( fixture, {
				version: VERSION,
				mode: 'reuse',
			} );
			const target = await run;

			assert.equal( target.mode, 'reuse' );
			assert.deepEqual( usedBuildTools( calls ), [] );
			assertArchiveTree( join( fixture.svnDir, 'tags', VERSION ), 'tag' );
			assertArchiveTree( join( fixture.svnDir, 'trunk' ), 'trunk' );
			assert.deepEqual(
				snapshot( join( fixture.svnDir, 'tags', SIBLING_VERSION ) ),
				initialTree( `tags/${ SIBLING_VERSION }` )
			);
			// Listing assets are the workflow's "Refresh assets" step.
			assert.deepEqual(
				snapshot( join( fixture.svnDir, 'assets' ) ),
				initialTree( 'assets' )
			);
			assert.ok( existsSync( join( fixture.svnDir, '.svn' ) ) );
			// The ZIP itself is untouched.
			assert.ok( existsSync( fixture.zipPath ) );
		} finally {
			fixture.cleanup();
		}
	}
);

test(
	'rebuild: builds the same archive and leaves trunk to svn:copy',
	svn,
	async () => {
		const fixture = createReleaseRoot();
		try {
			// A stale ZIP from an earlier build must not be shipped.
			writeArchive( fixture.zipPath, { [ `${ PLUGIN }.php` ]: 'stale' } );
			const { run, calls } = prepare( fixture, {
				version: VERSION,
				mode: 'rebuild',
			} );
			const target = await run;

			assert.equal( target.mode, 'rebuild' );
			assert.deepEqual( usedBuildTools( calls ), [
				[ 'composer', 'install', '--no-dev', '--optimize-autoloader' ],
				[ 'wp', 'dist-archive', PLUGIN, 'dist', '--create-target-dir' ],
				[ 'composer', 'install' ],
			] );
			assertArchiveTree( join( fixture.svnDir, 'tags', VERSION ), 'tag' );
			assert.deepEqual(
				snapshot( join( fixture.svnDir, 'trunk' ) ),
				initialTree( 'trunk' )
			);
			assert.deepEqual(
				snapshot( join( fixture.svnDir, 'tags', SIBLING_VERSION ) ),
				initialTree( `tags/${ SIBLING_VERSION }` )
			);
			assert.deepEqual(
				snapshot( join( fixture.svnDir, 'assets' ) ),
				initialTree( 'assets' )
			);
		} finally {
			fixture.cleanup();
		}
	}
);

test( 'both modes stage the same tag contents in SVN', svn, async () => {
	const statuses = {};
	for ( const mode of [ 'reuse', 'rebuild' ] ) {
		const fixture = createReleaseRoot();
		try {
			if ( mode === 'reuse' ) {
				writeArchive( fixture.zipPath );
			}
			await prepare( fixture, { mode } ).run;
			const tag = `tags/${ VERSION }`;
			spawnSync( 'svn', [ 'add', '-q', '--force', 'trunk', tag ], {
				cwd: fixture.svnDir,
			} );
			statuses[ mode ] = svnStatus( fixture.svnDir ).filter( ( line ) =>
				line.includes( tag )
			);
		} finally {
			fixture.cleanup();
		}
	}
	assert.deepEqual( statuses.reuse, statuses.rebuild );
	// The stale file in the replaced tag is gone from the working copy.
	assert.ok(
		statuses.reuse.some( ( line ) => /^!\s+.*stale\.txt$/.test( line ) ),
		statuses.reuse.join( '\n' )
	);
	for ( const file of Object.keys( ARCHIVE_FILES ) ) {
		assert.ok(
			statuses.reuse.some( ( line ) =>
				line.endsWith( `tags/${ VERSION }/${ file }` )
			),
			file
		);
	}
} );

test(
	'mode defaults: rebuild, SVN_TAG_REUSE_ZIP=1 selects reuse, --mode wins',
	svn,
	async () => {
		const cases = [
			[ {}, null, 'rebuild' ],
			[ { SVN_TAG_REUSE_ZIP: '1' }, null, 'reuse' ],
			[ { SVN_TAG_REUSE_ZIP: '1' }, 'rebuild', 'rebuild' ],
			[ { SVN_TAG_REUSE_ZIP: '0' }, 'reuse', 'reuse' ],
		];
		for ( const [ env, mode, expected ] of cases ) {
			const fixture = createReleaseRoot();
			try {
				writeArchive( fixture.zipPath );
				const target = await prepare( fixture, { env, mode } ).run;
				assert.equal(
					target.mode,
					expected,
					JSON.stringify( [ env, mode ] )
				);
				assert.equal( target.version, VERSION );
			} finally {
				fixture.cleanup();
			}
		}
	}
);

// --- Invalid input -----------------------------------------------------------

test(
	'a version mismatch or malformed package version fails before any tool runs',
	svn,
	async () => {
		const fixture = createReleaseRoot();
		try {
			writeArchive( fixture.zipPath );
			for ( const mode of [ 'reuse', 'rebuild' ] ) {
				const { run, calls } = prepare( fixture, {
					version: '3.4.6',
					mode,
				} );
				await assertRejectedUnchanged(
					fixture,
					run,
					/Version mismatch/
				);
				assert.deepEqual( calls, [] );
			}
			const packageJson = join( fixture.pluginDir, 'package.json' );
			for ( const version of [
				'3.4.5-beta',
				'$(touch PWNED)',
				undefined,
			] ) {
				writeFileSync( packageJson, JSON.stringify( { version } ) );
				const { run, calls } = prepare( fixture, { mode: 'rebuild' } );
				await assertRejectedUnchanged(
					fixture,
					run,
					/MAJOR\.MINOR\.PATCH/
				);
				assert.deepEqual( calls, [] );
			}
		} finally {
			fixture.cleanup();
		}
	}
);

test(
	'reuse: a missing or corrupt ZIP stops before SVN changes',
	svn,
	async () => {
		const fixture = createReleaseRoot();
		try {
			const missing = prepare( fixture, { mode: 'reuse' } );
			await assertRejectedUnchanged(
				fixture,
				missing.run,
				/pre-built archive/
			);
			assert.deepEqual( missing.calls, [] );

			mkdirSync( join( fixture.root, 'dist' ), { recursive: true } );
			writeFileSync( fixture.zipPath, 'PK\u0003\u0004 not really a zip' );
			const corrupt = prepare( fixture, { mode: 'reuse' } );
			await assertRejectedUnchanged( fixture, corrupt.run, /integrity/ );
			assert.deepEqual( usedBuildTools( corrupt.calls ), [] );
		} finally {
			fixture.cleanup();
		}
	}
);

test(
	'rebuild: a build that produces no ZIP fails and restores dev dependencies',
	svn,
	async () => {
		const fixture = createReleaseRoot();
		try {
			const { run, calls } = prepare(
				fixture,
				{ mode: 'rebuild' },
				{ wpWritesArchive: false }
			);
			await assertRejectedUnchanged( fixture, run, /did not produce/ );
			assert.deepEqual( calls.at( -1 ), [ 'composer', 'install' ] );
		} finally {
			fixture.cleanup();
		}
	}
);

test(
	'unsafe or unexpected archive entries are rejected before the tag is replaced',
	svn,
	async () => {
		const entries = archiveEntries();
		const without = ( name ) =>
			Object.fromEntries(
				Object.entries( entries ).filter(
					( [ entry ] ) => entry !== name
				)
			);
		const cases = [
			[ { ...entries, 'other/readme.txt': 'x' }, /unsafe entry path/ ],
			[
				{ ...entries, [ `${ PLUGIN }/../../escape.txt` ]: 'x' },
				/unsafe entry path/,
			],
			[ { ...entries, '/tmp/escape.txt': 'x' }, /unsafe entry path/ ],
			[
				without( `${ PLUGIN }/${ PLUGIN }.php` ),
				/missing fair-example\/fair-example\.php/,
			],
			[
				without( `${ PLUGIN }/vendor/autoload.php` ),
				/vendor\/autoload\.php/,
			],
		];
		for ( const [ archive, pattern ] of cases ) {
			const fixture = createReleaseRoot();
			try {
				writeRawArchive( fixture.zipPath, archive );
				const { run } = prepare( fixture, { mode: 'reuse' } );
				await assertRejectedUnchanged( fixture, run, pattern );
				assert.equal(
					existsSync( join( fixture.root, 'escape.txt' ) ),
					false
				);
			} finally {
				fixture.cleanup();
			}
		}

		const fixture = createReleaseRoot();
		try {
			writeRawArchive(
				fixture.zipPath,
				{ ...entries, [ `${ PLUGIN }/link` ]: '../../../outside' },
				{ symlinks: [ `${ PLUGIN }/link` ] }
			);
			const { run } = prepare( fixture, { mode: 'reuse' } );
			await assertRejectedUnchanged(
				fixture,
				run,
				/unsupported entry type/
			);
		} finally {
			fixture.cleanup();
		}
	}
);

// --- Cleanup boundary --------------------------------------------------------

test(
	'symlinked checkout, tags, version or trunk directories are refused',
	svn,
	async () => {
		const variants = {
			'version directory': ( fixture, outside ) => {
				const tag = join( fixture.svnDir, 'tags', VERSION );
				rmSync( tag, { recursive: true } );
				symlinkSync( outside, tag );
			},
			'tags directory': ( fixture, outside ) => {
				const tags = join( fixture.svnDir, 'tags' );
				renameSync( tags, join( outside, 'moved-tags' ) );
				symlinkSync( join( outside, 'moved-tags' ), tags );
			},
			'trunk directory': ( fixture, outside ) => {
				const trunk = join( fixture.svnDir, 'trunk' );
				rmSync( trunk, { recursive: true } );
				symlinkSync( outside, trunk );
			},
			'SVN checkout': ( fixture, outside ) => {
				renameSync( fixture.svnDir, join( outside, 'moved-svn' ) );
				symlinkSync( join( outside, 'moved-svn' ), fixture.svnDir );
			},
		};
		for ( const [ label, swap ] of Object.entries( variants ) ) {
			const fixture = createReleaseRoot();
			const outside = mkdtempSync( join( tmpdir(), 'svn-tag-outside-' ) );
			try {
				writeFileSync( join( outside, 'keep.txt' ), 'keep' );
				writeArchive( fixture.zipPath );
				swap( fixture, outside );
				const before = snapshot( outside );
				const { run, calls } = prepare( fixture, { mode: 'reuse' } );
				await assert.rejects( run, /symlinked path/, label );
				assert.deepEqual( snapshot( outside ), before, label );
				assert.deepEqual( calls, [], label );
			} finally {
				fixture.cleanup();
				rmSync( outside, { recursive: true, force: true } );
			}
		}
	}
);

test( 'a missing SVN checkout stops with the checkout hint', async () => {
	const fixture = createReleaseRoot( { svn: false } );
	try {
		const { run, calls } = prepare( fixture, { mode: 'rebuild' } );
		await assert.rejects( run, /svn:checkout/ );
		assert.deepEqual( calls, [] );
	} finally {
		fixture.cleanup();
	}
} );

// --- Tag only ------------------------------------------------------------------

for ( const mode of [ 'reuse', 'rebuild' ] ) {
	test(
		`tag only (${ mode }): adds the missing tag and nothing else`,
		svn,
		async () => {
			const fixture = createReleaseRoot( { svnFiles: backfillSvn() } );
			try {
				if ( mode === 'reuse' ) {
					writeArchive( fixture.zipPath );
				}
				const before = snapshot( fixture.svnDir );
				await prepare( fixture, { mode, tagOnly: true } ).run;
				const tag = `tags/${ VERSION }`;
				assertArchiveTree( join( fixture.svnDir, tag ), 'tag' );
				assert.deepEqual( svnStatus( fixture.svnDir ), [
					`?       ${ tag }`,
				] );
				rmSync( join( fixture.svnDir, tag ), { recursive: true } );
				assert.deepEqual( snapshot( fixture.svnDir ), before );
			} finally {
				fixture.cleanup();
			}
		}
	);
}

test(
	'tag only: ineligible versions and stable pointers fail before any tool runs',
	svn,
	async () => {
		const readme = ( stable ) => ( {
			...backfillSvn(),
			'trunk/readme.txt': `=== Fair Example ===\n${ stable }\n`,
		} );
		const without = ( prefix ) =>
			Object.fromEntries(
				Object.entries( backfillSvn() ).filter(
					( [ file ] ) => ! file.startsWith( prefix )
				)
			);
		const cases = {
			'existing tag': [
				{ ...backfillSvn(), [ `tags/${ VERSION }/old.txt` ]: 'old' },
				/already exists/,
			],
			'version equal to stable': [
				readme( `Stable tag: ${ VERSION }` ),
				/older than the stable tag/,
			],
			'version newer than stable': [
				readme( `Stable tag: ${ SIBLING_VERSION }` ),
				/older than the stable tag/,
			],
			'trunk as stable': [
				readme( 'Stable tag: trunk' ),
				/must declare a MAJOR/,
			],
			'no stable tag line': [ readme( '' ), /must declare a MAJOR/ ],
			'no trunk readme': [
				{ ...without( 'trunk/' ), 'trunk/other.txt': 'x' },
				/Cannot read .*readme\.txt/,
			],
			'missing stable tag directory': [
				without( `tags/${ STABLE_VERSION }/` ),
				/does not exist/,
			],
		};
		for ( const [ label, [ svnFiles, pattern ] ] of Object.entries(
			cases
		) ) {
			const fixture = createReleaseRoot( { svnFiles } );
			try {
				writeArchive( fixture.zipPath );
				for ( const mode of [ 'reuse', 'rebuild' ] ) {
					const { run, calls } = prepare( fixture, {
						mode,
						tagOnly: true,
					} );
					await assertRejectedUnchanged( fixture, run, pattern );
					assert.deepEqual( calls, [], label );
				}
			} finally {
				fixture.cleanup();
			}
		}
	}
);

test(
	'tag only: a tag that appears during preparation is not replaced',
	svn,
	async () => {
		const fixture = createReleaseRoot( { svnFiles: backfillSvn() } );
		try {
			writeArchive( fixture.zipPath );
			const tag = join( fixture.svnDir, 'tags', VERSION );
			const tools = releaseTools( { root: fixture.root } );
			const { run } = prepare( fixture, {
				mode: 'reuse',
				tagOnly: true,
				exec: ( command, args, options ) => {
					if ( args[ 0 ] === '-q' ) {
						mkdirSync( tag );
						writeFileSync( join( tag, 'other.txt' ), 'other' );
					}
					return tools.exec( command, args, options );
				},
			} );
			await assert.rejects( run, /already exists/ );
			assert.deepEqual( snapshot( tag ), { 'other.txt': 'other' } );
		} finally {
			fixture.cleanup();
		}
	}
);
