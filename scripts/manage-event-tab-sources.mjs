/**
 * Finds the Manage Event tabs registered in the source of every workspace,
 * for the check that each has a screenshot (#2816).
 *
 * A file takes part when its code (not a comment) holds the name of the tabs
 * hook. Its descriptors are the objects with an `isVisible` property, which
 * Manage Event requires to show a tab. Anything the search cannot follow is
 * an error naming the file, so a new way of registering tabs is never
 * skipped silently.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';
import traverseModule from '@babel/traverse';

const traverse = traverseModule.default ?? traverseModule;

export const TABS_HOOK = 'fairEvents.manageEvent.tabs';

const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const SKIPPED_DIRECTORIES = new Set( [ '__tests__', 'node_modules', 'build' ] );

function sourceFiles( directory ) {
	if ( ! existsSync( directory ) ) {
		return [];
	}
	return readdirSync( directory, { withFileTypes: true } ).flatMap(
		( entry ) => {
			const file = path.join( directory, entry.name );
			if ( entry.isDirectory() ) {
				return SKIPPED_DIRECTORIES.has( entry.name )
					? []
					: sourceFiles( file );
			}
			return SOURCE_FILE.test( entry.name ) &&
				! TEST_FILE.test( entry.name )
				? [ file ]
				: [];
		}
	);
}

function parseFile( file ) {
	return parse( readFileSync( file, 'utf8' ), {
		sourceType: 'module',
		plugins: /\.[cm]?tsx?$/.test( file )
			? [ 'typescript', 'jsx' ]
			: [ 'jsx' ],
	} );
}

function stringValue( node ) {
	if ( node?.type === 'StringLiteral' ) {
		return node.value;
	}
	if ( node?.type === 'TemplateLiteral' && ! node.expressions.length ) {
		return node.quasis[ 0 ].value.cooked;
	}
	return undefined;
}

/** String constants declared at the top level of a module, by name. */
function constants( ast, { exportedOnly } ) {
	const found = new Map();
	for ( const statement of ast.program.body ) {
		const exported = statement.type === 'ExportNamedDeclaration';
		const declaration = exported ? statement.declaration : statement;
		if (
			declaration?.type !== 'VariableDeclaration' ||
			declaration.kind !== 'const' ||
			( exportedOnly && ! exported )
		) {
			continue;
		}
		for ( const { id, init } of declaration.declarations ) {
			const value = stringValue( init );
			if ( id.type === 'Identifier' && value !== undefined ) {
				found.set( id.name, value );
			}
		}
	}
	return found;
}

/** A constant imported by name from a file given with a relative path. */
function importedConstant( ast, file, name ) {
	for ( const statement of ast.program.body ) {
		if (
			statement.type !== 'ImportDeclaration' ||
			! statement.source.value.startsWith( '.' )
		) {
			continue;
		}
		const specifier = statement.specifiers.find(
			( { type, local } ) =>
				type === 'ImportSpecifier' && local.name === name
		);
		if ( ! specifier ) {
			continue;
		}
		const target = path.resolve(
			path.dirname( file ),
			statement.source.value
		);
		const source = [ '', '.js', '.jsx', '.ts', '.tsx', '/index.js' ]
			.map( ( suffix ) => target + suffix )
			.find(
				( candidate ) =>
					SOURCE_FILE.test( candidate ) && existsSync( candidate )
			);
		return (
			source &&
			constants( parseFile( source ), { exportedOnly: true } ).get(
				specifier.imported.name ?? specifier.imported.value
			)
		);
	}
	return undefined;
}

/**
 * Names of the tabs one file registers.
 *
 * @param {string} file Absolute path.
 * @return {string[]} Tab names; empty when the file does not use the hook.
 */
function tabsInFile( file ) {
	if ( ! readFileSync( file, 'utf8' ).includes( TABS_HOOK ) ) {
		return [];
	}
	const ast = parseFile( file );
	const names = [];
	let usesHook = false;

	const readName = ( node ) => {
		const value =
			stringValue( node ) ??
			( node?.type === 'Identifier'
				? ( constants( ast, { exportedOnly: false } ).get(
						node.name
					) ?? importedConstant( ast, file, node.name ) )
				: undefined );
		if ( value === undefined ) {
			throw new Error(
				`${ file }: cannot read the name of a Manage Event tab${
					node?.type === 'Identifier' ? ` (${ node.name })` : ''
				}. Use a string, or a constant exported from a relative import.`
			);
		}
		return value;
	};
	const onString = ( { node } ) => {
		usesHook ||= stringValue( node ) === TABS_HOOK;
	};

	traverse( ast, {
		StringLiteral: onString,
		TemplateLiteral: onString,
		ObjectExpression( { node } ) {
			const property = ( key ) =>
				node.properties.find(
					( candidate ) =>
						candidate.type !== 'SpreadElement' &&
						! candidate.computed &&
						( candidate.key.name ?? candidate.key.value ) === key
				);
			if ( property( 'isVisible' ) ) {
				names.push( property( 'name' )?.value );
			}
		},
	} );

	if ( ! usesHook ) {
		return [];
	}
	if ( ! names.length ) {
		throw new Error(
			`${ file }: uses the ${ TABS_HOOK } hook, but no tab descriptor (an object with \`name\` and \`isVisible\`) was found in it.`
		);
	}
	return names.map( readName );
}

/**
 * Every Manage Event tab registered under the `src/` of the given workspaces.
 *
 * @param {string}   rootDirectory Repository root.
 * @param {string[]} workspaces    Workspace directories.
 * @return {string[]} Tab names.
 */
export function findRegisteredTabs( rootDirectory, workspaces ) {
	return workspaces.flatMap( ( workspace ) =>
		sourceFiles( path.join( rootDirectory, workspace, 'src' ) ).flatMap(
			tabsInFile
		)
	);
}
