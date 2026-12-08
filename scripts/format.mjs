#!/usr/bin/env node
/**
 * Root-owned formatter runner.
 *
 * Every formatting entry point (root `npm run format*`, workspace
 * `npm run format`, and the Claude/Codex edit hooks) goes through this module,
 * so the same files get the same formatter, configuration and exclusions.
 *
 *   node scripts/format.mjs [--check] [--group js|css|php] [paths...]
 *
 * Without paths the runner enumerates the tracked files under the current
 * directory (the whole repository from the root, one workspace from inside it).
 * Explicit paths are filtered through the same policy, so files that are not
 * tracked yet can be formatted before they are staged.
 *
 * The policy is documented in FORMATTING.md.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveGit } from './version-stamp.mjs';

/** Path segments that mark generated, vendored or foreign copies. */
export const EXCLUDED_SEGMENTS = [
	'build',
	'dist',
	'node_modules',
	'svn',
	'vendor',
	'wordpress',
	'legacy-shared',
];

/** File names (matched on the basename) that are never formatted. */
export const EXCLUDED_FILE_PATTERNS = [
	/\.min\.(?:js|css)$/i,
	/^package-lock\.json$/,
];

const PRETTIER_EXTENSIONS = {
	js: new Set( [
		'.js',
		'.jsx',
		'.ts',
		'.tsx',
		'.mjs',
		'.cjs',
		'.json',
		'.yml',
		'.yaml',
	] ),
	css: new Set( [ '.css', '.scss' ] ),
};
const PHP_EXTENSIONS = new Set( [ '.php' ] );

export const GROUPS = [ 'js', 'css', 'php' ];

const BATCH_SIZE = 200;

function toPosix( file ) {
	return file.split( path.sep ).join( '/' );
}

/** Whether a repository-relative path is outside the formatting policy. */
export function isExcluded( relative ) {
	const parts = toPosix( relative ).split( '/' );
	if ( parts.some( ( part ) => EXCLUDED_SEGMENTS.includes( part ) ) ) {
		return true;
	}
	const base = parts[ parts.length - 1 ];
	return EXCLUDED_FILE_PATTERNS.some( ( pattern ) => pattern.test( base ) );
}

/** The formatter group a path belongs to, or null when it is not formatted. */
export function groupFor( relative ) {
	if ( isExcluded( relative ) ) {
		return null;
	}
	const extension = path.extname( relative ).toLowerCase();
	if ( PRETTIER_EXTENSIONS.js.has( extension ) ) {
		return 'js';
	}
	if ( PRETTIER_EXTENSIONS.css.has( extension ) ) {
		return 'css';
	}
	if ( PHP_EXTENSIONS.has( extension ) ) {
		return 'php';
	}
	return null;
}

export function findRepositoryRoot( cwd = process.cwd() ) {
	const result = spawnSync(
		resolveGit(),
		[ 'rev-parse', '--show-toplevel' ],
		{
			cwd,
			encoding: 'utf8',
		}
	);
	return realpathSync( result.status === 0 ? result.stdout.trim() : cwd );
}

/** Tracked files (repository-relative, POSIX separators). */
export function listTrackedFiles( root, scope = '' ) {
	const args = [ 'ls-files', '-z', '--cached', '--', scope || '.' ];
	const result = spawnSync( resolveGit(), args, {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024,
	} );
	if ( result.status !== 0 ) {
		throw new Error( `git ls-files failed: ${ result.stderr }` );
	}
	return result.stdout.split( '\0' ).filter( Boolean );
}

/**
 * Resolve the files to process.
 *
 * @param {Object}   options
 * @param {string}   options.root   Repository root.
 * @param {string}   [options.cwd]  Directory the run is scoped to.
 * @param {string[]} [options.paths] Explicit paths; defaults to tracked files.
 * @param {string}   [options.group] Restrict to one formatter group.
 * @return {{js: string[], css: string[], php: string[]}} Relative paths per group.
 */
export function selectFiles( { root, cwd = root, paths, group } ) {
	const absoluteRoot = realpathSync( root );
	let candidates;
	if ( paths && paths.length > 0 ) {
		candidates = paths.flatMap( ( entry ) => {
			const absolute = path.resolve( cwd, entry );
			if ( ! existsSync( absolute ) ) {
				return [];
			}
			if ( statSync( absolute ).isDirectory() ) {
				return listTrackedFiles(
					absoluteRoot,
					path.relative( absoluteRoot, absolute )
				);
			}
			return [ toPosix( path.relative( absoluteRoot, absolute ) ) ];
		} );
	} else {
		candidates = listTrackedFiles(
			absoluteRoot,
			path.relative( absoluteRoot, path.resolve( cwd ) )
		);
	}

	const selected = { js: [], css: [], php: [] };
	for ( const relative of new Set( candidates ) ) {
		if ( relative === '' || relative.startsWith( '..' ) ) {
			continue;
		}
		const fileGroup = groupFor( relative );
		if ( ! fileGroup || ( group && fileGroup !== group ) ) {
			continue;
		}
		if ( ! existsSync( path.join( absoluteRoot, relative ) ) ) {
			continue;
		}
		selected[ fileGroup ].push( relative );
	}
	for ( const key of GROUPS ) {
		selected[ key ].sort();
	}
	return selected;
}

function batches( files ) {
	const result = [];
	for ( let index = 0; index < files.length; index += BATCH_SIZE ) {
		result.push( files.slice( index, index + BATCH_SIZE ) );
	}
	return result;
}

function run( command, args, root ) {
	return spawnSync( command, args, {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 256 * 1024 * 1024,
	} );
}

function prettierBinary( root ) {
	return path.join( root, 'node_modules', '.bin', 'prettier' );
}

function prettierArgs( root, mode ) {
	return [
		mode === 'check' ? '--list-different' : '--write',
		'--config',
		path.join( root, '.prettierrc' ),
		'--ignore-path',
		path.join( root, '.prettierignore' ),
		// --log-level warn would also silence the --list-different output.
		...( mode === 'check' ? [] : [ '--log-level', 'warn' ] ),
	];
}

/** Run wp-prettier over CSS/JS/JSON/YAML files. */
export function runPrettier( { root, files, mode } ) {
	const problems = [];
	const failures = [];
	for ( const batch of batches( files ) ) {
		const result = run(
			prettierBinary( root ),
			[ ...prettierArgs( root, mode ), ...batch ],
			root
		);
		if ( result.error || result.status === null ) {
			failures.push(
				`prettier could not run: ${ result.error?.message ?? 'killed' }`
			);
			continue;
		}
		if ( result.status === 0 ) {
			continue;
		}
		const output = `${ result.stdout }${ result.stderr }`;
		if ( mode === 'check' && result.status === 1 ) {
			// --list-different prints one drifted path per stdout line.
			const listed = result.stdout
				.split( '\n' )
				.map( ( line ) => line.trim() )
				.filter( Boolean );
			if ( listed.length === 0 ) {
				failures.push( output.trim() || 'prettier exited 1' );
			}
			problems.push( ...listed );
			continue;
		}
		failures.push( output.trim() || `prettier exited ${ result.status }` );
	}
	return { drift: problems, failures };
}

function phpStandard( root ) {
	return `--standard=${ path.join( root, 'phpcs.xml' ) }`;
}

/**
 * Run PHPCBF (write) or a PHPCS fixability scan (check) over PHP files.
 *
 * Check mode reports only violations PHPCBF can fix as drift. Other findings
 * are counted as `unfixable` and never fail the run: manual lint cleanup is
 * outside the formatting policy.
 */
export function runPhp( { root, files, mode } ) {
	const drift = [];
	const failures = [];
	let unfixable = 0;
	const binary = path.join( root, 'vendor', 'bin' );
	if ( ! existsSync( path.join( binary, 'phpcs' ) ) ) {
		return {
			drift,
			unfixable,
			failures: [ 'vendor/bin/phpcs is missing; run composer install.' ],
		};
	}

	for ( const batch of batches( files ) ) {
		if ( mode === 'write' ) {
			const result = run(
				path.join( binary, 'phpcbf' ),
				[
					phpStandard( root ),
					'--extensions=php',
					'--parallel=8',
					'-q',
					...batch,
				],
				root
			);
			// 0: clean, 1: all fixed, 2: some fixed and some remain.
			if ( ! [ 0, 1, 2 ].includes( result.status ) ) {
				failures.push(
					`${ `${ result.stdout }${ result.stderr }`.trim() }\nphpcbf exited ${ result.status }`.trim()
				);
			}
			continue;
		}

		const result = run(
			path.join( binary, 'phpcs' ),
			[
				phpStandard( root ),
				'--extensions=php',
				'--parallel=8',
				'--report=json',
				'-q',
				...batch,
			],
			root
		);
		let report;
		try {
			report = JSON.parse( result.stdout );
		} catch {
			failures.push(
				`phpcs produced no JSON report (exit ${ result.status }): ${ result.stderr.trim() }`
			);
			continue;
		}
		for ( const [ file, data ] of Object.entries( report.files ?? {} ) ) {
			const messages = data.messages ?? [];
			const fixable = messages.filter( ( message ) => message.fixable );
			unfixable += messages.length - fixable.length;
			if ( fixable.length > 0 ) {
				drift.push( toPosix( path.relative( root, file ) ) );
			}
		}
	}
	return { drift, unfixable, failures };
}

/**
 * Format or check a selection of files.
 *
 * @return {{status: number, drift: string[], failures: string[], unfixable: number, counts: Object}}
 */
export function formatFiles( { root, selected, mode } ) {
	const drift = [];
	const failures = [];
	let unfixable = 0;

	const prettierFiles = [ ...selected.js, ...selected.css ];
	if ( prettierFiles.length > 0 ) {
		const result = runPrettier( { root, files: prettierFiles, mode } );
		drift.push( ...result.drift );
		failures.push( ...result.failures );
	}
	if ( selected.php.length > 0 ) {
		const result = runPhp( { root, files: selected.php, mode } );
		drift.push( ...result.drift );
		failures.push( ...result.failures );
		unfixable += result.unfixable;
	}

	return {
		status: failures.length > 0 || drift.length > 0 ? 1 : 0,
		drift,
		failures,
		unfixable,
		counts: {
			js: selected.js.length,
			css: selected.css.length,
			php: selected.php.length,
		},
	};
}

export function parseArguments( argv ) {
	const options = { mode: 'write', group: undefined, paths: [] };
	for ( let index = 0; index < argv.length; index += 1 ) {
		const argument = argv[ index ];
		if ( argument === '--check' ) {
			options.mode = 'check';
		} else if ( argument === '--group' ) {
			options.group = argv[ ( index += 1 ) ];
		} else if ( argument.startsWith( '--group=' ) ) {
			options.group = argument.slice( '--group='.length );
		} else if ( argument.startsWith( '--' ) ) {
			throw new Error( `Unknown option: ${ argument }` );
		} else {
			options.paths.push( argument );
		}
	}
	if ( options.group && ! GROUPS.includes( options.group ) ) {
		throw new Error(
			`Unknown group "${ options.group }"; use ${ GROUPS.join( ', ' ) }.`
		);
	}
	return options;
}

function main() {
	const options = parseArguments( process.argv.slice( 2 ) );
	const cwd = process.cwd();
	const root = findRepositoryRoot( cwd );
	const selected = selectFiles( {
		root,
		cwd,
		paths: options.paths,
		group: options.group,
	} );
	const result = formatFiles( { root, selected, mode: options.mode } );

	const total = result.counts.js + result.counts.css + result.counts.php;
	const verb = options.mode === 'check' ? 'Checked' : 'Formatted';
	process.stdout.write(
		`${ verb } ${ total } files (js/json/yaml ${ result.counts.js }, css ${ result.counts.css }, php ${ result.counts.php }).\n`
	);
	if ( result.drift.length > 0 ) {
		process.stderr.write(
			`Formatting drift in ${ result.drift.length } files:\n${ result.drift
				.map( ( file ) => `  ${ file }` )
				.join( '\n' ) }\nRun \`npm run format\` to fix.\n`
		);
	}
	for ( const failure of result.failures ) {
		process.stderr.write( `Formatter error: ${ failure }\n` );
	}
	if ( result.unfixable > 0 ) {
		process.stdout.write(
			`${ result.unfixable } PHPCS findings need manual cleanup (not formatting; reported by vendor/bin/phpcs).\n`
		);
	}
	process.exitCode = result.status;
}

if (
	process.argv[ 1 ] &&
	realpathSync( process.argv[ 1 ] ) === fileURLToPath( import.meta.url )
) {
	try {
		main();
	} catch ( error ) {
		process.stderr.write( `${ error.message }\n` );
		process.exitCode = 1;
	}
}
