#!/usr/bin/env node
/* eslint-disable no-console */

// Standard CI runs browser specs only from the repository-root e2e/ suite
// and REST API specs only from each workspace's src/API/__tests__/ (#2572).
// A behavioral spec under a workspace's e2e/ can pass locally while never
// running in CI. This check fails when a workspace holds a Playwright spec
// (`*.spec.js` and its variants) that is none of:
//
// - a REST API spec at <workspace>/src/API/__tests__/**/*.api.spec.js;
// - a dedicated screenshot generator: the exact file a workspace
//   `screenshots` / `screenshots:*` script passes to `playwright test`;
// - an existing behavioral spec listed in the migration manifest
//   (scripts/e2e-placement-exceptions.json), pending its move to root e2e/.
//
// The manifest may only shrink. Compared with the base branch: when the base
// already has the manifest, no entry may be added; before that (the rollout
// PR), each entry must name a spec that exists on the base. Entries whose
// spec moved or was deleted are stale and must be removed.
//
// Usage: node scripts/validate-e2e-placement.mjs [--base=<ref>]
// The base defaults to origin/$GITHUB_BASE_REF, else origin/main.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveGit } from './version-stamp.mjs';

export const ROOT = path.resolve(
	path.dirname( fileURLToPath( import.meta.url ) ),
	'..'
);
export const MANIFEST = 'scripts/e2e-placement-exceptions.json';

const SPEC_PATTERN = /\.spec\.[cm]?[jt]sx?$/;
const SCREENSHOT_SCRIPT = /^screenshots(?::.+)?$/;

/**
 * The workspace a repository-relative path belongs to, or null.
 *
 * @param {string}   file       Repository-relative path.
 * @param {string[]} workspaces Workspace directories.
 * @return {string|null} Workspace.
 */
export function workspaceOf( file, workspaces ) {
	return (
		workspaces.find( ( workspace ) =>
			file.startsWith( `${ workspace }/` )
		) ?? null
	);
}

/**
 * Whether a path is a workspace REST API spec at its supported location.
 *
 * @param {string} file      Repository-relative path.
 * @param {string} workspace Its workspace.
 * @return {boolean} Supported API spec.
 */
export function isApiSpec( file, workspace ) {
	const rest = file.slice( workspace.length + 1 );
	return (
		rest.startsWith( 'src/API/__tests__/' ) &&
		rest.endsWith( '.api.spec.js' )
	);
}

/**
 * Files passed to `playwright test` by a workspace's screenshot scripts.
 *
 * @param {string} workspace Workspace directory.
 * @param {Object} scripts   The workspace package.json `scripts`.
 * @return {{script: string, target: string}[]} Repository-relative targets.
 */
export function screenshotTargets( workspace, scripts = {} ) {
	const targets = [];
	for ( const [ name, command ] of Object.entries( scripts ) ) {
		if ( ! SCREENSHOT_SCRIPT.test( name ) ) {
			continue;
		}
		const tokens = command.split( /\s+/ ).filter( Boolean );
		const start = tokens.findIndex(
			( token, i ) => token === 'playwright' && tokens[ i + 1 ] === 'test'
		);
		if ( start === -1 ) {
			continue;
		}
		for ( const token of tokens.slice( start + 2 ) ) {
			if ( /^[;&|]/.test( token ) ) {
				break;
			}
			if ( ! token.startsWith( '-' ) ) {
				targets.push( {
					script: name,
					target: path.posix.normalize( `${ workspace }/${ token }` ),
				} );
			}
		}
	}
	return targets;
}

/**
 * Placement problems for a repository state.
 *
 * @param {Object}                        input
 * @param {string[]}                      input.workspaces  Workspace directories.
 * @param {string[]}                      input.files       Repository-relative files present.
 * @param {{script: string, target: string, workspace: string}[]} input.screenshots
 *                                                          Registered screenshot targets.
 * @param {string[]}                      input.exceptions  Manifest entries.
 * @param {Object}                        input.base
 * @param {string[]|null}                 input.base.exceptions Base manifest entries, or null when the base has none.
 * @param {function(string): boolean}     input.base.hasFile    Whether a path exists on the base.
 * @return {string[]} Problems.
 */
export function findProblems( {
	workspaces,
	files,
	screenshots,
	exceptions,
	base,
} ) {
	const problems = [];
	const present = new Set( files );
	const generators = new Set();

	for ( const { workspace, script, target } of screenshots ) {
		if ( ! SPEC_PATTERN.test( target ) || ! present.has( target ) ) {
			problems.push(
				`${ workspace }'s "${ script }" script targets ${ target }, which is not a spec file. Screenshot scripts must name the exact generator spec file, not a directory or pattern.`
			);
			continue;
		}
		generators.add( target );
	}

	const isWorkspaceSpec = ( file ) =>
		SPEC_PATTERN.test( file ) && workspaceOf( file, workspaces ) !== null;
	const isAllowed = ( file ) =>
		isApiSpec( file, workspaceOf( file, workspaces ) ) ||
		generators.has( file );

	const listed = new Set();
	for ( const entry of exceptions ) {
		if ( listed.has( entry ) ) {
			problems.push( `${ MANIFEST } lists ${ entry } more than once.` );
			continue;
		}
		listed.add( entry );
		if ( ! isWorkspaceSpec( entry ) ) {
			problems.push(
				`${ MANIFEST } lists ${ entry }, which is not a spec file in a workspace. Remove the entry.`
			);
		} else if ( ! present.has( entry ) ) {
			problems.push(
				`${ MANIFEST } lists ${ entry }, which no longer exists. Remove the stale entry: a moved spec needs no exception.`
			);
		} else if ( isAllowed( entry ) ) {
			problems.push(
				`${ MANIFEST } lists ${ entry }, which is a REST API spec or a registered screenshot generator and needs no exception. Remove the entry.`
			);
		} else if ( base.exceptions !== null ) {
			if ( ! base.exceptions.includes( entry ) ) {
				problems.push(
					`${ MANIFEST } adds ${ entry }. The manifest only tracks existing specs until they move and may only shrink. Move the spec under the repository-root e2e/ instead.`
				);
			}
		} else if ( ! base.hasFile( entry ) ) {
			problems.push(
				`${ MANIFEST } lists ${ entry }, which does not exist on the base branch. Only specs that already exist there can be grandfathered; put a new spec under the repository-root e2e/.`
			);
		}
	}

	for ( const file of files ) {
		if (
			! isWorkspaceSpec( file ) ||
			isAllowed( file ) ||
			listed.has( file )
		) {
			continue;
		}
		const workspace = workspaceOf( file, workspaces );
		const name = path.posix.basename( file ).replace( SPEC_PATTERN, '' );
		problems.push(
			file.endsWith( '.api.spec.js' )
				? `${ file } is a REST API spec outside src/API/__tests__/, so the API suite never runs it. Move it to ${ workspace }/src/API/__tests__/${ name }.spec.js.`
				: `${ file } is a workspace Playwright spec, which standard CI does not run. Move it to the repository-root e2e/ (for example e2e/${ name }.spec.js) and run it with \`npm run test:e2e:local -- e2e/${ name }.spec.js\`. See TESTING.md § Spec placement check.`
		);
	}

	return problems;
}

// git from a fixed location, not PATH (SonarCloud S4036).
function git( root, args ) {
	return execFileSync( resolveGit(), args, {
		cwd: root,
		encoding: 'utf8',
		stdio: [ 'ignore', 'pipe', 'pipe' ],
	} ).trim();
}

function readJson( file ) {
	return JSON.parse( readFileSync( file, 'utf8' ) );
}

/**
 * Parse manifest JSON text into its entries.
 *
 * @param {string} text   Manifest JSON.
 * @param {string} source Where it came from, for errors.
 * @return {string[]} Entries.
 */
export function parseManifest( text, source ) {
	const { exceptions } = JSON.parse( text );
	if (
		! Array.isArray( exceptions ) ||
		exceptions.some( ( entry ) => typeof entry !== 'string' )
	) {
		throw new Error(
			`${ source }: "exceptions" must be an array of paths.`
		);
	}
	return exceptions;
}

/**
 * Collect the repository state and validate it.
 *
 * @param {Object} options
 * @param {string} options.root Repository root.
 * @param {string} options.base Base ref.
 * @return {{problems: string[], summary: Object}} Result.
 */
export function validate( { root, base } ) {
	let mergeBase;
	try {
		mergeBase = git( root, [ 'merge-base', base, 'HEAD' ] );
	} catch {
		throw new Error(
			`Cannot resolve the base ${ base } for the E2E placement check. Fetch it with \`git fetch origin ${ base.replace(
				/^origin\//,
				''
			) }\`, or pass --base=<ref>; in CI, check out full history (fetch-depth: 0).`
		);
	}

	const { workspaces } = readJson( path.join( root, 'package.json' ) );
	const files = git( root, [
		'ls-files',
		'--cached',
		'--others',
		'--exclude-standard',
		'--',
		...workspaces,
	] )
		.split( '\n' )
		.filter( ( file ) => file && existsSync( path.join( root, file ) ) );

	const screenshots = [];
	for ( const workspace of workspaces ) {
		const file = path.join( root, workspace, 'package.json' );
		if ( existsSync( file ) ) {
			for ( const target of screenshotTargets(
				workspace,
				readJson( file ).scripts
			) ) {
				screenshots.push( { workspace, ...target } );
			}
		}
	}

	const manifestPath = path.join( root, MANIFEST );
	const exceptions = existsSync( manifestPath )
		? parseManifest( readFileSync( manifestPath, 'utf8' ), MANIFEST )
		: [];

	let baseText = null;
	try {
		baseText = git( root, [ 'show', `${ mergeBase }:${ MANIFEST }` ] );
	} catch {
		baseText = null;
	}
	const baseExceptions =
		baseText === null
			? null
			: parseManifest( baseText, `${ MANIFEST } on ${ base }` );
	const hasFile = ( file ) => {
		try {
			git( root, [ 'cat-file', '-e', `${ mergeBase }:${ file }` ] );
			return true;
		} catch {
			return false;
		}
	};

	const problems = findProblems( {
		workspaces,
		files,
		screenshots,
		exceptions,
		base: { exceptions: baseExceptions, hasFile },
	} );
	return {
		problems,
		summary: {
			apiSpecs: files.filter(
				( file ) =>
					SPEC_PATTERN.test( file ) &&
					workspaceOf( file, workspaces ) &&
					isApiSpec( file, workspaceOf( file, workspaces ) )
			).length,
			generators: new Set( screenshots.map( ( { target } ) => target ) )
				.size,
			exceptions: exceptions.length,
		},
	};
}

function main( argv ) {
	const baseArg = argv.find( ( arg ) => arg.startsWith( '--base=' ) );
	const base = baseArg
		? baseArg.slice( '--base='.length )
		: `origin/${ process.env.GITHUB_BASE_REF || 'main' }`;

	let result;
	try {
		result = validate( { root: ROOT, base } );
	} catch ( error ) {
		console.error( `✗ ${ error.message }` );
		process.exit( 1 );
	}
	if ( result.problems.length > 0 ) {
		for ( const problem of result.problems ) {
			console.error( `✗ ${ problem }` );
		}
		process.exit( 1 );
	}
	const { apiSpecs, generators, exceptions } = result.summary;
	console.log(
		`✓ E2E placement: ${ apiSpecs } workspace API specs, ${ generators } screenshot generator targets, ${ exceptions } behavioral specs pending a move to root e2e/.`
	);
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) {
	main( process.argv.slice( 2 ) );
}
