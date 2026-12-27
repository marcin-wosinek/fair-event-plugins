#!/usr/bin/env node

/**
 * Weekly rework report of the AI-assisted ticket workflow (#2932).
 *
 *   npm run report:rework -- --week YYYY-MM-DD
 *
 * The week starts on the given Monday, 00:00 UTC. Prints Markdown and never
 * writes to GitHub. See REWORK_PILOT.md.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
	calculateReport,
	reportingWeek,
} from './rework-report/calculations.mjs';
import { createCollector } from './rework-report/collect.mjs';
import { renderReport } from './rework-report/render.mjs';

export async function reworkReport( {
	argv,
	now = new Date(),
	collect = createCollector(),
} ) {
	const { values } = parseArgs( {
		args: argv,
		options: { week: { type: 'string' } },
	} );
	if ( ! values.week ) {
		throw new Error( 'Usage: npm run report:rework -- --week YYYY-MM-DD' );
	}
	const week = reportingWeek( values.week );
	if ( Date.parse( week.start ) > now.getTime() ) {
		throw new Error( `The week of ${ values.week } has not started.` );
	}
	return renderReport(
		calculateReport( await collect( week, now.toISOString() ) )
	);
}

if (
	process.argv[ 1 ] &&
	path.resolve( process.argv[ 1 ] ) === fileURLToPath( import.meta.url )
) {
	try {
		process.stdout.write(
			await reworkReport( { argv: process.argv.slice( 2 ) } )
		);
	} catch ( error ) {
		process.stderr.write( `${ error.stderr || error.message }\n` );
		process.exitCode = 1;
	}
}
