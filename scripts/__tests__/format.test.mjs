import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { runHook } from '../agent-hook.mjs';
import {
	EXCLUDED_SEGMENTS,
	formatFiles,
	groupFor,
	isExcluded,
	parseArguments,
	selectFiles,
} from '../format.mjs';

const repositoryRoot = path.resolve(
	path.dirname( fileURLToPath( import.meta.url ) ),
	'..',
	'..'
);

const JS_UNFORMATTED = {
	'e2e/spec.js': 'const a = {b:1};\nfoo(a)\n',
	'scripts/tool.mjs': 'export const x = [1,2,3].map(n=>n*2)\n',
	'fair-events/src/view.css': '.a{color:red}\n',
	'fair-events/src/data.json': '{"a":1,\n"b":[1,2]}\n',
	'.github/workflows/ci.yml': 'on:   push\njobs: {}\n',
};

const PHP_UNFORMATTED = {
	'fair-events-shared/php/src/Thing.php':
		"<?php\nnamespace FairEventsShared;\nclass Thing{\npublic function run(){return array('a'=>1);}\n}\n",
};

// The tooling job installs npm packages only; PHPCBF-backed checks need vendor/.
const HAS_PHPCS = existsSync(
	path.join( repositoryRoot, 'vendor', 'bin', 'phpcs' )
);
const UNFORMATTED = {
	...JS_UNFORMATTED,
	...( HAS_PHPCS ? PHP_UNFORMATTED : {} ),
};

const EXCLUDED = {
	'fair-events/build/index.js': 'const   a=1\n',
	'e2e/mu-plugins/lib/legacy-shared/old/a.js': 'const   a=1\n',
	'fair-events/__tests__/fixtures/wordpress/wp-admin/x.php':
		'<?php\nfunction  x( ){return 1;}\n',
	'fair-events/assets/lib.min.js': 'var   a=1\n',
};

function git( root, ...args ) {
	const result = spawnSync( 'git', args, { cwd: root, encoding: 'utf8' } );
	assert.equal( result.status, 0, result.stderr );
}

function createRepository() {
	const root = realpathSync(
		mkdtempSync( path.join( tmpdir(), 'format-' ) )
	);
	for ( const file of [ '.prettierrc', '.prettierignore', 'phpcs.xml' ] ) {
		copyFileSync(
			path.join( repositoryRoot, file ),
			path.join( root, file )
		);
	}
	symlinkSync(
		path.join( repositoryRoot, 'node_modules' ),
		path.join( root, 'node_modules' )
	);
	symlinkSync(
		path.join( repositoryRoot, 'vendor' ),
		path.join( root, 'vendor' )
	);
	writeFileSync( path.join( root, '.gitignore' ), 'node_modules\nvendor\n' );
	for ( const [ file, content ] of Object.entries( {
		...JS_UNFORMATTED,
		...PHP_UNFORMATTED,
		...EXCLUDED,
	} ) ) {
		mkdirSync( path.dirname( path.join( root, file ) ), {
			recursive: true,
		} );
		writeFileSync( path.join( root, file ), content );
	}
	git( root, 'init', '-q' );
	git( root, 'add', '-A' );
	return root;
}

// Without vendor/bin/phpcs (the tooling job) only the JS and CSS groups run.
function selectFormattable( root, options = {} ) {
	const selected = selectFiles( { root, ...options } );
	return HAS_PHPCS ? selected : { ...selected, php: [] };
}

function read( root, file ) {
	return readFileSync( path.join( root, file ), 'utf8' );
}

function snapshot( root, files ) {
	return Object.fromEntries(
		files.map( ( file ) => [ file, read( root, file ) ] )
	);
}

test( 'classifies paths by group and exclusions', () => {
	assert.equal( groupFor( 'e2e/a.spec.js' ), 'js' );
	assert.equal( groupFor( 'scripts/a.mjs' ), 'js' );
	assert.equal( groupFor( '.github/workflows/a.yml' ), 'js' );
	assert.equal( groupFor( 'fair-events/src/a.scss' ), 'css' );
	assert.equal( groupFor( 'fair-events-shared/php/src/A.php' ), 'php' );
	assert.equal( groupFor( 'README.md' ), null );
	assert.equal( groupFor( 'fair-events/build/a.js' ), null );
	assert.equal( groupFor( 'fair-events/svn/trunk/a.php' ), null );
	assert.equal( groupFor( 'a/b/lib.min.css' ), null );
	assert.equal( groupFor( 'package-lock.json' ), null );
	assert.equal( groupFor( 'fair-events/package.json' ), 'js' );
	assert.equal(
		isExcluded( 'e2e/mu-plugins/lib/legacy-shared/x/a.php' ),
		true
	);
} );

test( 'keeps .prettierignore in step with the runner exclusions', () => {
	const ignore = readFileSync(
		path.join( repositoryRoot, '.prettierignore' ),
		'utf8'
	);
	for ( const segment of EXCLUDED_SEGMENTS ) {
		assert.match(
			ignore,
			new RegExp( `^\\*\\*/${ segment }/$`, 'm' ),
			`${ segment } missing from .prettierignore`
		);
	}
	assert.match( ignore, /^\*\*\/\*\.min\.js$/m );
	assert.match( ignore, /^package-lock\.json$/m );
} );

test( 'parses runner arguments', () => {
	assert.deepEqual(
		parseArguments( [ '--check', '--group', 'php', 'a.js' ] ),
		{
			mode: 'check',
			group: 'php',
			paths: [ 'a.js' ],
		}
	);
	assert.throws( () => parseArguments( [ '--group', 'md' ] ) );
	assert.throws( () => parseArguments( [ '--bogus' ] ) );
} );

test( 'selects tracked files, scopes to a workspace and honours exclusions', () => {
	const root = createRepository();
	try {
		const all = selectFiles( { root } );
		assert.deepEqual( all.js, [
			'.github/workflows/ci.yml',
			'e2e/spec.js',
			'fair-events/src/data.json',
			'scripts/tool.mjs',
		] );
		assert.deepEqual( all.css, [ 'fair-events/src/view.css' ] );
		assert.deepEqual( all.php, [ 'fair-events-shared/php/src/Thing.php' ] );

		const workspace = selectFiles( {
			root,
			cwd: path.join( root, 'fair-events' ),
		} );
		assert.deepEqual( workspace.js, [ 'fair-events/src/data.json' ] );
		assert.deepEqual( workspace.css, [ 'fair-events/src/view.css' ] );
		assert.deepEqual( workspace.php, [] );

		const onlyPhp = selectFiles( { root, group: 'php' } );
		assert.deepEqual( onlyPhp.js, [] );
		assert.equal( onlyPhp.php.length, 1 );
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );

test( 'selects untracked paths that are passed explicitly', () => {
	const root = createRepository();
	try {
		writeFileSync( path.join( root, 'e2e/new.js' ), 'const   a=1\n' );
		const selected = selectFiles( {
			root,
			paths: [ 'e2e/new.js', 'notes.md' ],
		} );
		assert.deepEqual( selected.js, [ 'e2e/new.js' ] );
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );

test( 'check mode is read-only, reports drift and fails', () => {
	const root = createRepository();
	try {
		const files = Object.keys( { ...UNFORMATTED, ...EXCLUDED } );
		const before = snapshot( root, files );
		const result = formatFiles( {
			root,
			selected: selectFormattable( root ),
			mode: 'check',
		} );
		assert.equal( result.status, 1 );
		assert.deepEqual( result.failures, [] );
		for ( const file of Object.keys( UNFORMATTED ) ) {
			assert.ok(
				result.drift.includes( file ),
				`${ file } not reported`
			);
		}
		for ( const file of Object.keys( EXCLUDED ) ) {
			assert.ok(
				! result.drift.includes( file ),
				`${ file } was checked`
			);
		}
		assert.deepEqual( snapshot( root, files ), before );
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );

test( 'write mode formats eligible files, skips excluded ones and is idempotent', () => {
	const root = createRepository();
	try {
		const result = formatFiles( {
			root,
			selected: selectFormattable( root ),
			mode: 'write',
		} );
		assert.equal( result.status, 0, result.failures.join( '\n' ) );
		for ( const [ file, original ] of Object.entries( UNFORMATTED ) ) {
			assert.notEqual(
				read( root, file ),
				original,
				`${ file } unchanged`
			);
		}
		for ( const [ file, original ] of Object.entries( EXCLUDED ) ) {
			assert.equal(
				read( root, file ),
				original,
				`${ file } was formatted`
			);
		}

		const formatted = snapshot( root, Object.keys( UNFORMATTED ) );
		const second = formatFiles( {
			root,
			selected: selectFormattable( root ),
			mode: 'write',
		} );
		assert.equal( second.status, 0 );
		assert.deepEqual(
			snapshot( root, Object.keys( UNFORMATTED ) ),
			formatted
		);

		const check = formatFiles( {
			root,
			selected: selectFormattable( root ),
			mode: 'check',
		} );
		assert.equal( check.status, 0, check.drift.join( '\n' ) );
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );

test( 'the edit hook, a workspace run and a bulk run produce identical bytes', () => {
	const root = createRepository();
	const hookRoot = createRepository();
	const workspaceRoot = createRepository();
	try {
		formatFiles( {
			root,
			selected: selectFormattable( root ),
			mode: 'write',
		} );

		const hookFiles = Object.keys( UNFORMATTED );
		runHook( {
			platform: 'codex',
			action: 'format',
			root: hookRoot,
			payload: {
				tool_input: {
					command: `*** Begin Patch\n${ hookFiles
						.map( ( file ) => `*** Update File: ${ file }` )
						.join( '\n' ) }\n*** End Patch`,
				},
			},
		} );
		assert.deepEqual(
			snapshot( hookRoot, hookFiles ),
			snapshot( root, hookFiles )
		);

		const workspaceFiles = [
			'fair-events/src/view.css',
			'fair-events/src/data.json',
		];
		formatFiles( {
			root: workspaceRoot,
			selected: selectFormattable( workspaceRoot, {
				cwd: path.join( workspaceRoot, 'fair-events' ),
			} ),
			mode: 'write',
		} );
		assert.deepEqual(
			snapshot( workspaceRoot, workspaceFiles ),
			snapshot( root, workspaceFiles )
		);
	} finally {
		for ( const dir of [ root, hookRoot, workspaceRoot ] ) {
			rmSync( dir, { recursive: true, force: true } );
		}
	}
} );

test( 'the edit hook formats a newly added file before it is staged', () => {
	const root = createRepository();
	try {
		writeFileSync(
			path.join( root, 'scripts/new.mjs' ),
			'export  const a=1\n'
		);
		runHook( {
			platform: 'claude',
			action: 'format',
			root,
			payload: { tool_input: { file_path: 'scripts/new.mjs' } },
		} );
		assert.equal(
			read( root, 'scripts/new.mjs' ),
			'export const a = 1;\n'
		);
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );

test( 'a tooling error fails both modes without hiding the file', () => {
	const root = createRepository();
	try {
		writeFileSync( path.join( root, 'e2e/broken.js' ), 'const = ;\n' );
		git( root, 'add', '-A' );
		for ( const mode of [ 'check', 'write' ] ) {
			const result = formatFiles( {
				root,
				selected: selectFiles( { root, group: 'js' } ),
				mode,
			} );
			assert.equal( result.status, 1, mode );
			assert.ok( result.failures.length > 0, mode );
		}
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );

test( 'a missing PHPCS install is reported as a tooling error', () => {
	const root = realpathSync(
		mkdtempSync( path.join( tmpdir(), 'format-' ) )
	);
	try {
		for ( const mode of [ 'check', 'write' ] ) {
			const result = formatFiles( {
				root,
				selected: { js: [], css: [], php: [ 'a.php' ] },
				mode,
			} );
			assert.equal( result.status, 1, mode );
			assert.match(
				result.failures[ 0 ],
				/vendor\/bin\/phpcs is missing/
			);
		}
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );
