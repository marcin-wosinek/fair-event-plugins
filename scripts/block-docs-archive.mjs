/**
 * Block documentation checks for a built plugin archive.
 *
 * Split from block-docs.mjs, which re-exports everything here, so that
 * release tooling (svn-tag.cjs, verify-dist-archive.cjs) can check an
 * archive with node built-ins only. The WordPress.org publish workflow runs
 * it from a bare checkout without installing npm dependencies (#2505).
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_VERSION = 1;
export const OUTPUT_DIR = 'block-docs';

const DEFAULT_ROOT = join( dirname( fileURLToPath( import.meta.url ) ), '..' );

/**
 * Discover the workspaces that supply block documentation: every workspace
 * in the root package.json with a block.json or a docs/doc.json under
 * src/blocks/.
 *
 * @param {string} rootDir Repository root.
 * @return {string[]} Plugin (workspace) names.
 */
export function findDocumentedPlugins( rootDir = DEFAULT_ROOT ) {
	const pkg = JSON.parse(
		readFileSync( join( rootDir, 'package.json' ), 'utf8' )
	);
	return ( pkg.workspaces || [] ).filter( ( name ) => {
		const blocksDir = join( rootDir, name, 'src', 'blocks' );
		if ( ! existsSync( blocksDir ) ) {
			return false;
		}
		return readdirSync( blocksDir, { withFileTypes: true } ).some(
			( entry ) =>
				entry.isDirectory() &&
				( existsSync( join( blocksDir, entry.name, 'block.json' ) ) ||
					existsSync(
						join( blocksDir, entry.name, 'docs', 'doc.json' )
					) )
		);
	} );
}

/**
 * Read the Version header of a plugin's main PHP file.
 *
 * @param {string} phpSource Contents of the main plugin file.
 * @return {string|null} The version, or null when absent.
 */
export function parsePluginVersion( phpSource ) {
	const match = phpSource.match( /^[ \t/*#@]*Version:\s*(\S+)/im );
	return match ? match[ 1 ] : null;
}

/**
 * Verify a plugin archive ships complete, release-matched block docs.
 *
 * @param {object}   options
 * @param {string}   options.pluginName Workspace name.
 * @param {string[]} options.entries    Every file path in the archive.
 * @param {Function} options.readEntry  Reads one archive path as text.
 * @return {string[]} Errors.
 */
export function verifyArchiveDocs( { pluginName, entries, readEntry } ) {
	const errors = [];
	const files = new Set( entries );
	const prefix = `${ pluginName }/`;
	const indexPath = `${ prefix }${ OUTPUT_DIR }/index.json`;

	if ( ! files.has( indexPath ) ) {
		return [ `${ pluginName }: archive is missing ${ indexPath }` ];
	}

	let index;
	try {
		index = JSON.parse( readEntry( indexPath ) );
	} catch ( error ) {
		return [
			`${ pluginName }: ${ indexPath } is not valid JSON (${ error.message })`,
		];
	}

	if ( index.schemaVersion !== SCHEMA_VERSION ) {
		errors.push(
			`${ pluginName }: ${ indexPath } has schemaVersion ${ index.schemaVersion }, expected ${ SCHEMA_VERSION }`
		);
	}
	if ( index.plugin !== pluginName ) {
		errors.push(
			`${ pluginName }: ${ indexPath } names plugin "${ index.plugin }"`
		);
	}

	const phpPath = `${ prefix }${ pluginName }.php`;
	const shippedVersion = files.has( phpPath )
		? parsePluginVersion( readEntry( phpPath ) )
		: null;
	if ( ! shippedVersion ) {
		errors.push(
			`${ pluginName }: cannot read the Version header of ${ phpPath }`
		);
	} else if ( index.pluginVersion !== shippedVersion ) {
		errors.push(
			`${ pluginName }: ${ indexPath } records version ${ index.pluginVersion }, but the plugin ships ${ shippedVersion }`
		);
	}

	const requirePath = ( path, what ) => {
		if ( ! path || ! files.has( `${ prefix }${ path }` ) ) {
			errors.push(
				`${ pluginName }: ${ what } "${ path }" referenced by ${ indexPath } is not in the archive`
			);
		}
	};

	const documentedMetadata = new Set();
	const items = [ ...( index.blocks || [] ), ...( index.variations || [] ) ];
	if ( ! Array.isArray( index.blocks ) || index.blocks.length === 0 ) {
		errors.push( `${ pluginName }: ${ indexPath } lists no blocks` );
	}

	for ( const item of items ) {
		const label =
			item.name || `${ item.block } variation ${ item.variation }`;
		if ( ! item.status || ! item.registration ) {
			errors.push(
				`${ pluginName }: ${ label } has no status or registration in ${ indexPath }`
			);
		}
		if ( item.name !== undefined ) {
			if ( item.ownerPlugin !== pluginName ) {
				errors.push(
					`${ pluginName }: ${ label } is owned by "${ item.ownerPlugin }" in ${ indexPath }`
				);
			}
			if ( item.metadata !== null ) {
				requirePath( item.metadata, `${ label } metadata` );
				documentedMetadata.add( `${ prefix }${ item.metadata }` );
				if ( files.has( `${ prefix }${ item.metadata }` ) ) {
					const shipped = JSON.parse(
						readEntry( `${ prefix }${ item.metadata }` )
					);
					if ( shipped.name !== item.name ) {
						errors.push(
							`${ pluginName }: ${ item.metadata } declares "${ shipped.name }", but ${ indexPath } maps it to "${ item.name }"`
						);
					}
				}
			}
		}
		requirePath( item.guide, `${ label } guide` );
		if ( ! Array.isArray( item.examples ) || item.examples.length === 0 ) {
			errors.push(
				`${ pluginName }: ${ label } has no examples in ${ indexPath }`
			);
		} else {
			if (
				! item.examples.some(
					( example ) => example.name === 'minimal'
				)
			) {
				errors.push(
					`${ pluginName }: ${ label } has no minimal example in ${ indexPath }`
				);
			}
			for ( const example of item.examples ) {
				requirePath( example.path, `${ label } example` );
			}
		}
	}

	const blockJsonPattern = new RegExp(
		`^${ prefix.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' ) }build/blocks/[^/]+/block\\.json$`
	);
	for ( const path of entries ) {
		if (
			blockJsonPattern.test( path ) &&
			! documentedMetadata.has( path )
		) {
			errors.push(
				`${ pluginName }: ${ path } ships without block documentation in ${ indexPath }`
			);
		}
	}

	return errors;
}
