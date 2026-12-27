/**
 * Render the calculated report as Markdown. Only numbers, enumerated values,
 * file paths, workflow and job names and public links are printed: never
 * titles, comment text or other free text.
 */

import { issueUrl, pullUrl } from './records.mjs';

const day = ( iso ) => iso.slice( 0, 10 );
const issueLink = ( number ) => `[#${ number }](${ issueUrl( number ) })`;
const pullLink = ( number ) => `[PR #${ number }](${ pullUrl( number ) })`;
const pullLinks = ( numbers ) => numbers.map( pullLink ).join( ', ' );

export function rate( count, total ) {
	return total === 0
		? 'N/A (0 of 0)'
		: `${ ( ( count / total ) * 100 ).toFixed( 1 ) }% (${ count } of ${ total })`;
}

function table( headings, rows ) {
	return [
		`| ${ headings.join( ' | ' ) } |`,
		`| ${ headings.map( () => '---' ).join( ' | ' ) } |`,
		...rows.map( ( row ) => `| ${ row.join( ' | ' ) } |` ),
	].join( '\n' );
}

const list = ( items ) => items.map( ( item ) => `- ${ item }` ).join( '\n' );

/** A heading with its blocks; empty blocks are dropped. */
function section( heading, blocks ) {
	return [ heading, ...blocks.filter( Boolean ) ].join( '\n\n' );
}

function flagged( label, items ) {
	return items.length > 0 ? `${ label }\n\n${ list( items ) }` : '';
}

function isPrelaunch( { week, pilotStart } ) {
	return ! pilotStart || day( week.end ) <= pilotStart;
}

function renderCorrections( report ) {
	const { tickets, rounds, reasons, unmatchedReopens, problems } =
		report.corrections;
	return section( '## Corrections', [
		list( [
			`Distinct tickets corrected: ${ tickets }`,
			`Correction rounds: ${ rounds.length }`,
			`GitHub reopens without a corrective plan: ${ unmatchedReopens.length }`,
		] ),
		isPrelaunch( report ) &&
			'Reasons were not recorded before the pilot. Follow-up plans recognised by their opening paragraph count as unclassified; others may be missing.',
		table(
			[ 'Reason', 'Rounds' ],
			reasons.map( ( { reason, count } ) => [
				reason,
				isPrelaunch( report ) && count === 0 ? 'not recorded' : count,
			] )
		),
		rounds.length > 0 &&
			table(
				[ 'Ticket', 'Corrective plan', 'Reason', 'Original PR' ],
				rounds.map( ( round ) => [
					issueLink( round.issue ),
					`[${ day( round.at ) }](${ round.url })`,
					round.recorded
						? round.reason
						: `${ round.reason } (no record)`,
					round.originalPull
						? pullLink( round.originalPull )
						: 'unknown',
				] )
			),
		flagged(
			'Reopens to review:',
			unmatchedReopens.map(
				( reopen ) =>
					`${ issueLink( reopen.issue ) } reopened ${ reopen.at }`
			)
		),
		flagged(
			'Records to review:',
			problems.map(
				( { issue, url, problem } ) =>
					`${ issueLink( issue ) }: [round](${ url }) ${ problem }.`
			)
		),
	] );
}

function renderFollowUps( { week, followUps } ) {
	const { total, followed, complete, unresolved, hints } = followUps;
	const cohort = `merged ${ day( week.prior ) } to ${ day( week.start ) } (exclusive)`;
	return section( '## Fixes within seven days', [
		list( [
			`Implementation PRs ${ cohort }: ${ total }`,
			`Followed by a merged, linked fix within 168 hours: ${ followed.length }`,
			complete
				? `Rate: ${ rate( followed.length, total ) }`
				: `Rate: withheld until every observation window closes on ${ day( week.end ) } 00:00 UTC`,
		] ),
		followed.length > 0 &&
			table(
				[ 'Original PR', 'Fixes' ],
				followed.map( ( original ) => [
					pullLink( original.number ),
					original.fixes
						.map(
							( fix ) =>
								`${ pullLink( fix.number ) } after ${ fix.hours.toFixed( 1 ) } h`
						)
						.join( ', ' ),
				] )
			),
		flagged(
			'Fixes whose original PR could not be resolved, so the rate may be too low:',
			unresolved.map( ( { fix } ) => pullLink( fix ) )
		),
		flagged(
			'Follow-up mentions without a corrective link, not counted:',
			hints.map(
				( { fix, original } ) =>
					`${ pullLink( fix ) } mentions ${ pullLink( original ) }`
			)
		),
	] );
}

function renderCi( { ci } ) {
	const outcome = ( result ) => {
		const name = result.workflow ?? 'opening revision';
		const label = result.url ? `[${ name }](${ result.url })` : name;
		return result.reason ? `${ label }: ${ result.reason }` : label;
	};
	const cell = ( results, kind ) =>
		results
			.filter( ( result ) => result.outcome === kind )
			.map( outcome )
			.join( '<br>' ) || '–';
	return section( '## First-attempt CI on the opening revision', [
		list( [
			`PRs opened: ${ ci.opened }${ ci.notApplicable > 0 ? `, ${ ci.notApplicable } without an applicable workflow` : '' }`,
			`PRs with a failed first attempt: ${ ci.failed }`,
			`Failure rate among PRs with a conclusive result: ${ rate( ci.failed, ci.conclusive ) }`,
			`PRs with a missing run: ${ ci.missing }`,
			`PRs with a cancelled run: ${ ci.cancelled }`,
			`PRs with an unknown result: ${ ci.unknown }`,
			`PRs in more than one of these four groups: ${ ci.overlapping }`,
		] ),
		'A result is conclusive when a first attempt failed or every applicable one passed.',
		ci.details.length > 0 &&
			table(
				[ 'PR', 'Failed', 'Missing', 'Cancelled', 'Unknown' ],
				ci.details.map( ( { pull, results } ) => [
					pullLink( pull ),
					...[ 'failed', 'missing', 'cancelled', 'unknown' ].map(
						( kind ) => cell( results, kind )
					),
				] )
			),
	] );
}

function renderSharedFiles( { sharedFiles } ) {
	const { merged, pairs, carried, files, ambiguous, withoutTicket } =
		sharedFiles;
	const name = ( group ) =>
		group.ticket
			? issueLink( group.ticket )
			: `ambiguous (${ group.candidates.map( issueLink ).join( ', ' ) })`;
	const describe = ( group ) =>
		`${ name( group ) } (${ pullLinks( group.pulls ) })`;
	return section( '## Source files shared by consecutive tickets', [
		list( [
			`PRs merged, without automated ones: ${ merged }`,
			`Consecutive ticket pairs: ${ pairs }`,
			`Carried in from the prior week: ${ carried ? describe( carried ) : 'none' }`,
			`Shared source files: ${ files.length }`,
		] ),
		'Repeated changes can be planned sequences of work; review the pairs before drawing conclusions.',
		files.length > 0 &&
			table(
				[ 'File', 'Pairs', 'Tickets' ],
				files.map( ( entry ) => [
					`\`${ entry.file }\``,
					entry.pairs.length,
					entry.pairs
						.map(
							( [ first, second ] ) =>
								`${ describe( first ) } → ${ describe( second ) }`
						)
						.join( '<br>' ),
				] )
			),
		flagged(
			'PRs naming several tickets, kept as separate groups:',
			ambiguous.map( describe )
		),
		flagged(
			'PRs naming no ticket, left out of the sequence:',
			withoutTicket.map( pullLink )
		),
	] );
}

const COVERAGE_LABELS = {
	confirmed: 'confirmed',
	mismatch: 'confirmation does not match the records',
	missing: 'missing confirmation',
	prelaunch: 'not recorded before the pilot',
};

function interventionCount( ticket ) {
	const count = ticket.recorded.length;
	if ( ticket.coverage === 'confirmed' ) {
		return String( count );
	}
	return count === 0 ? 'unknown' : `at least ${ count }`;
}

function interventionCoverage( ticket ) {
	const label = COVERAGE_LABELS[ ticket.coverage ];
	const linked = ticket.confirmationUrl
		? `[${ label }](${ ticket.confirmationUrl })`
		: label;
	return ticket.invalid > 0
		? `${ linked }, ${ ticket.invalid } invalid record(s)`
		: linked;
}

function renderInterventions( { interventions } ) {
	const { closed, total, confirmed, confirmedTotal, tickets } = interventions;
	const incomplete = confirmed < closed;
	const noData = incomplete && total === 0;
	return section( '## Human interventions on closed tickets', [
		list( [
			`Tickets closed: ${ closed }`,
			`Tickets with confirmed coverage: ${ rate( confirmed, closed ) }`,
			`Interventions recorded: ${ noData ? 'none; incomplete coverage, not a zero' : `${ total }${ incomplete ? ' (incomplete coverage)' : '' }` }`,
			`Interventions per ticket with confirmed coverage: ${
				confirmed === 0
					? 'N/A'
					: `${ ( confirmedTotal / confirmed ).toFixed( 2 ) } (${ confirmedTotal } on ${ confirmed })`
			}`,
		] ),
		tickets.length > 0 &&
			table(
				[ 'Ticket', 'Interventions', 'Records', 'Coverage' ],
				tickets.map( ( ticket ) => [
					issueLink( ticket.issue ),
					interventionCount( ticket ),
					ticket.recorded
						.map(
							( record ) => `[${ record.type }](${ record.url })`
						)
						.join( ', ' ) || '–',
					interventionCoverage( ticket ),
				] )
			),
	] );
}

export function renderReport( report ) {
	const { week, now, pilotStart, gaps } = report;
	const lastDay = day( new Date( Date.parse( week.end ) - 1 ).toISOString() );
	const notes = [];
	if ( ! pilotStart ) {
		notes.push( 'The pilot has no recorded start date.' );
	} else if ( isPrelaunch( report ) ) {
		notes.push( `This week precedes the pilot start on ${ pilotStart }.` );
	}
	if ( Date.parse( now ) < Date.parse( week.end ) ) {
		notes.push( 'This week has not ended; every count is provisional.' );
	}
	return `${ [
		`# Rework report: ${ day( week.start ) } to ${ lastDay }`,
		list( [
			`Reporting week: ${ week.start } inclusive to ${ week.end } exclusive`,
			`Generated: ${ now }`,
			`Pilot start: ${ pilotStart ?? 'not recorded' }`,
			...notes,
		] ),
		renderCorrections( report ),
		renderFollowUps( report ),
		renderCi( report ),
		renderSharedFiles( report ),
		renderInterventions( report ),
		section( '## Data gaps', [
			gaps.length > 0
				? list( gaps )
				: 'Every requested GitHub record was read. Gaps in manual records are listed in their sections.',
		] ),
	].join( '\n\n' ) }\n`;
}
