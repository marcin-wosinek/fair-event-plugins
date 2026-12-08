/**
 * Reads GitHub Actions workflow steps for tooling tests: a step's lines,
 * its `run:` script, `if:` condition, `env:` and `working-directory`.
 * Deliberately line-based, matching how the workflows are formatted.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const ROOT = new URL( '../../../', import.meta.url ).pathname;

export function workflowText( name ) {
	return readFileSync(
		join( ROOT, `.github/workflows/${ name }.yml` ),
		'utf8'
	);
}

/** Returns the lines of the step whose `- name:` is exactly `stepName`. */
export function stepLines( workflow, stepName ) {
	const lines = workflowText( workflow ).split( '\n' );
	const start = lines.findIndex(
		( line ) => line.trim() === `- name: ${ stepName }`
	);
	assert.notEqual(
		start,
		-1,
		`${ workflow }: no step named "${ stepName }"`
	);
	const indent = lines[ start ].indexOf( '-' );
	let end = start + 1;
	while ( end < lines.length ) {
		const line = lines[ end ];
		const lineIndent = line.length - line.trimStart().length;
		if ( line.trim() !== '' && lineIndent <= indent ) {
			break;
		}
		end++;
	}
	return lines.slice( start, end );
}

/** Extracts the block-literal `run: |` scripts from lines of a workflow. */
export function runBlocks( lines ) {
	const blocks = [];
	for ( let i = 0; i < lines.length; i++ ) {
		const match = lines[ i ].match( /^(\s*)run: \|\s*$/ );
		if ( ! match ) {
			continue;
		}
		const runIndent = match[ 1 ].length;
		const body = [];
		let j = i + 1;
		for ( ; j < lines.length; j++ ) {
			const line = lines[ j ];
			const lineIndent = line.length - line.trimStart().length;
			if ( line.trim() !== '' && lineIndent <= runIndent ) {
				break;
			}
			body.push( line );
		}
		const bodyIndent = Math.min(
			...body
				.filter( ( line ) => line.trim() !== '' )
				.map( ( line ) => line.length - line.trimStart().length )
		);
		blocks.push(
			body.map( ( line ) => line.slice( bodyIndent ) ).join( '\n' )
		);
		i = j - 1;
	}
	return blocks;
}

export function stepScript( workflow, stepName ) {
	const lines = stepLines( workflow, stepName );
	const inline = lines.find( ( line ) => /^\s*run: [^|]/.test( line ) );
	if ( inline ) {
		return inline.replace( /^\s*run: /, '' );
	}
	const [ script ] = runBlocks( lines );
	assert.ok(
		script,
		`${ workflow }: step "${ stepName }" has no run script`
	);
	return script;
}

export function stepText( workflow, stepName ) {
	return stepLines( workflow, stepName ).join( '\n' );
}

/** Names of a workflow's job steps, in order. */
export function stepNames( workflow ) {
	return [
		...workflowText( workflow ).matchAll( /^ {12}- name: (.+)$/gm ),
	].map( ( match ) => match[ 1 ] );
}

/**
 * Parses one step's metadata: `{name, uses, condition, workingDirectory,
 * env, script}`. `condition` is the expression inside `if: ${{ }}`; `env`
 * maps names to their raw values.
 */
export function stepInfo( workflow, name ) {
	const lines = stepLines( workflow, name );
	const field = ( key ) => {
		const line = lines.find( ( l ) =>
			new RegExp( `^\\s+(?:- )?${ key }: ` ).test( l )
		);
		return line
			? line.replace( new RegExp( `^\\s+(?:- )?${ key }: ` ), '' )
			: null;
	};
	const condition = field( 'if' );
	const env = {};
	const envIndex = lines.findIndex( ( l ) => /^\s+env:\s*$/.test( l ) );
	if ( envIndex !== -1 ) {
		const indent = lines[ envIndex ].search( /\S/ );
		for ( const line of lines.slice( envIndex + 1 ) ) {
			if ( line.trim() === '' ) {
				continue;
			}
			if ( line.search( /\S/ ) <= indent ) {
				break;
			}
			const match = line.trim().match( /^([A-Z_][A-Z0-9_]*): (.*)$/ );
			if ( match ) {
				env[ match[ 1 ] ] = match[ 2 ];
			}
		}
	}
	const uses = field( 'uses' );
	return {
		name,
		uses,
		condition: condition && condition.replace( /^\$\{\{ (.*) \}\}$/, '$1' ),
		workingDirectory: field( 'working-directory' ),
		env,
		script: uses ? null : stepScript( workflow, name ),
	};
}
