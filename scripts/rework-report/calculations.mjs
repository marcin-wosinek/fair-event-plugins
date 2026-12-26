/**
 * Pure calculations of the weekly rework report. Every input is already
 * fetched (see collect.mjs), and every timestamp is an ISO 8601 UTC string.
 */

import { matchesGlob } from 'node:path';

import {
	REASONS,
	UNCLASSIFIED,
	isSourceFile,
	parseCorrection,
	parseCoverage,
	parseFixLinks,
	parseInterventions,
	primaryTicket,
} from './records.mjs';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const FOLLOW_UP_MS = 168 * HOUR_MS;
/** How long after opening a PR its first workflow runs may be created. */
export const OPENING_WINDOW_MS = 5 * 60 * 1000;

const WORKFLOW_DIR = '.github/workflows';
/** Workflows whose first attempt counts. The last two ran alone until #2326. */
export const CI_WORKFLOWS = [
	`${ WORKFLOW_DIR }/continuous-integration.yml`,
	`${ WORKFLOW_DIR }/integration-tests.yml`,
	`${ WORKFLOW_DIR }/api-tests.yml`,
	`${ WORKFLOW_DIR }/e2e.yml`,
];

const time = ( iso ) => Date.parse( iso );
const within = ( iso, start, end ) =>
	time( iso ) >= time( start ) && time( iso ) < time( end );
const byTime = ( a, b ) => time( a.at ) - time( b.at );

/** Monday 00:00 UTC to the next Monday, plus the start of the prior week. */
export function reportingWeek( monday ) {
	const start = /^\d{4}-\d{2}-\d{2}$/.test( monday ?? '' )
		? new Date( `${ monday }T00:00:00.000Z` )
		: new Date( Number.NaN );
	if (
		Number.isNaN( start.getTime() ) ||
		start.toISOString().slice( 0, 10 ) !== monday
	) {
		throw new Error( 'The week must be a date written as YYYY-MM-DD.' );
	}
	if ( start.getUTCDay() !== 1 ) {
		throw new Error( `${ monday } is not a Monday.` );
	}
	const shifted = ( days ) =>
		new Date( start.getTime() + days * DAY_MS ).toISOString();
	return { start: shifted( 0 ), end: shifted( 7 ), prior: shifted( -7 ) };
}

/** Automated PRs carry no ticket work: bots and the release branch. */
export function isAutomated( pull ) {
	return pull.bot || pull.headRef.startsWith( 'changeset-release/' );
}

/** Correction rounds of one issue, one per round ID, in posting order. */
export function correctionRounds( issue ) {
	const rounds = new Map();
	const corrections = issue.comments
		.map( parseCorrection )
		.filter( Boolean )
		.sort( byTime );
	for ( const correction of corrections ) {
		const first = rounds.get( correction.round );
		if ( ! first ) {
			rounds.set( correction.round, {
				...correction,
				issue: issue.number,
				problems: [ ...correction.problems ],
			} );
		} else if ( first.reason !== correction.reason ) {
			first.problems.push(
				`was published again with another reason (${ correction.reason }); the first one counts`
			);
		}
	}
	return [ ...rounds.values() ];
}

function unmatchedReopens( issue, rounds, week ) {
	const closes = issue.events.filter( ( event ) => event.type === 'closed' );
	return issue.events
		.filter(
			( event ) =>
				event.type === 'reopened' &&
				within( event.at, week.start, week.end )
		)
		.filter( ( reopen ) => {
			// A plan is posted just before its reopen, so the cycle starts at
			// the preceding close and ends at the next one.
			const from = closes
				.filter( ( close ) => time( close.at ) <= time( reopen.at ) )
				.pop();
			const to = closes.find(
				( close ) => time( close.at ) > time( reopen.at )
			);
			return ! rounds.some(
				( round ) =>
					( ! from || time( round.at ) >= time( from.at ) ) &&
					( ! to || time( round.at ) < time( to.at ) )
			);
		} )
		.map( ( reopen ) => ( { issue: issue.number, at: reopen.at } ) );
}

export function calculateCorrections( { issues, week } ) {
	const rounds = [];
	const reopens = [];
	const problems = [];
	for ( const issue of issues ) {
		const all = correctionRounds( issue );
		reopens.push( ...unmatchedReopens( issue, all, week ) );
		for ( const round of all ) {
			if ( ! within( round.at, week.start, week.end ) ) {
				continue;
			}
			rounds.push( round );
			const issueProblems = [ ...round.problems ];
			if (
				round.recorded &&
				round.reason !== UNCLASSIFIED &&
				! issue.labels.includes( round.reason )
			) {
				issueProblems.push(
					`has no matching \`${ round.reason }\` label on its ticket`
				);
			}
			problems.push(
				...issueProblems.map( ( problem ) => ( {
					issue: issue.number,
					url: round.url,
					problem,
				} ) )
			);
		}
	}
	return {
		tickets: new Set( rounds.map( ( round ) => round.issue ) ).size,
		rounds: rounds.sort( byTime ),
		reasons: [ ...REASONS, UNCLASSIFIED ].map( ( reason ) => ( {
			reason,
			count: rounds.filter( ( round ) => round.reason === reason ).length,
		} ) ),
		unmatchedReopens: reopens.sort( byTime ),
		problems,
	};
}

/**
 * Original PRs a PR says it fixes. Returns null when the description neither
 * declares a correction nor links a corrective plan.
 */
function fixTargets( pull, corrections ) {
	const links = parseFixLinks( pull.body );
	const plans = links.comments
		.map( ( id ) => corrections.get( id ) )
		.filter( Boolean );
	if ( ! links.declared && plans.length === 0 ) {
		return null;
	}
	const targets = new Set( links.correctsPulls );
	for ( const plan of plans ) {
		if ( plan.originalPull ) {
			targets.add( plan.originalPull );
		}
	}
	const unresolved = links.correctsComments.some(
		( id ) => ! corrections.get( id )
	);
	return { targets, unresolved };
}

/** Corrective plans by comment ID; other comments map to null. */
export function correctionsByComment( { issues, extraComments } ) {
	const corrections = new Map();
	for ( const comment of [
		...issues.flatMap( ( issue ) => issue.comments ),
		...extraComments,
	] ) {
		corrections.set( String( comment.id ), parseCorrection( comment ) );
	}
	return corrections;
}

/** Every PR number the fixes in `pulls` name as an original. */
export function namedOriginals( data ) {
	const corrections = correctionsByComment( data );
	return new Set(
		data.pulls.flatMap( ( pull ) => [
			...( fixTargets( pull, corrections )?.targets ?? [] ),
		] )
	);
}

export function calculateFollowUps( data ) {
	const { pulls, verifiedPulls, week, now } = data;
	const corrections = correctionsByComment( data );
	const merged = pulls.filter( ( pull ) => pull.mergedAt );
	const originals = new Map(
		merged
			.filter(
				( pull ) =>
					within( pull.mergedAt, week.prior, week.start ) &&
					! isAutomated( pull ) &&
					pull.files.some( isSourceFile )
			)
			.map( ( pull ) => [ pull.number, { ...pull, fixes: [] } ] )
	);
	const known = new Set( [
		...pulls.map( ( pull ) => pull.number ),
		...verifiedPulls,
	] );
	const unresolved = [];
	const hints = [];
	const inWindow = ( original, fix ) => {
		if ( ! original ) {
			return false;
		}
		const elapsed = time( fix.mergedAt ) - time( original.mergedAt );
		return elapsed > 0 && elapsed <= FOLLOW_UP_MS;
	};
	for ( const pull of merged ) {
		const fix = fixTargets( pull, corrections );
		const followUps = parseFixLinks( pull.body ).followUps.filter(
			( number ) => known.has( number ) && number !== pull.number
		);
		if ( ! fix ) {
			hints.push(
				...followUps
					.filter( ( number ) =>
						inWindow( originals.get( number ), pull )
					)
					.map( ( number ) => ( {
						fix: pull.number,
						original: number,
					} ) )
			);
			continue;
		}
		const targets = new Set( [ ...fix.targets, ...followUps ] );
		targets.delete( pull.number );
		if (
			fix.unresolved ||
			! [ ...targets ].some( ( number ) => known.has( number ) )
		) {
			unresolved.push( { fix: pull.number } );
		}
		for ( const number of targets ) {
			const original = originals.get( number );
			if ( inWindow( original, pull ) ) {
				original.fixes.push( {
					number: pull.number,
					hours:
						( time( pull.mergedAt ) - time( original.mergedAt ) ) /
						HOUR_MS,
				} );
			}
		}
	}
	const all = [ ...originals.values() ].sort(
		( a, b ) => a.number - b.number
	);
	return {
		total: all.length,
		followed: all.filter( ( original ) => original.fixes.length > 0 ),
		// The last window of this cohort closes when the week does.
		complete: time( now ) >= time( week.end ),
		unresolved,
		hints,
	};
}

/** PRs named by the refs of the runs on one revision. */
function pullsOfRevision( sha, runs ) {
	return new Set(
		runs
			.filter( ( run ) => run.sha === sha )
			.flatMap( ( run ) => run.pulls )
	);
}

function belongsTo( pull, run, runs ) {
	const pulls = run.pulls.length
		? new Set( run.pulls )
		: pullsOfRevision( run.sha, runs );
	return pulls.size === 0 || pulls.has( pull.number );
}

/**
 * The revision a PR was opened with, from the workflow runs its opening
 * triggered. Branch, creation time and commit time select the candidates. The
 * PR ref of a run on that revision, or else the PR's own history, corroborates
 * them: history alone misses revisions that a later force-push replaced.
 */
export function openingRevision( pull, runs ) {
	const openedAt = time( pull.createdAt );
	const candidates = runs.filter( ( run ) => {
		const delay = time( run.createdAt ) - openedAt;
		return (
			run.event === 'pull_request' &&
			run.branch === pull.headRef &&
			delay >= 0 &&
			delay <= OPENING_WINDOW_MS &&
			time( run.committedAt ) <= openedAt &&
			belongsTo( pull, run, runs )
		);
	} );
	const revisions = [ ...new Set( candidates.map( ( run ) => run.sha ) ) ];
	if ( revisions.length === 0 ) {
		return { sha: null, reason: 'no run identifies the opening revision' };
	}
	if ( revisions.length > 1 ) {
		return { sha: null, reason: 'several revisions match the opening' };
	}
	const [ sha ] = revisions;
	if (
		! pull.revisions.includes( sha ) &&
		! pullsOfRevision( sha, runs ).has( pull.number )
	) {
		return {
			sha: null,
			reason: 'nothing ties the revision of the opening runs to the PR',
		};
	}
	return { sha, reason: null };
}

/** The first pull_request run of each counted workflow on one revision. */
export function openingRuns( pull, sha, runs ) {
	const first = new Map();
	for ( const run of runs ) {
		if (
			run.event !== 'pull_request' ||
			run.sha !== sha ||
			run.branch !== pull.headRef ||
			! CI_WORKFLOWS.includes( run.path ) ||
			! belongsTo( pull, run, runs )
		) {
			continue;
		}
		const known = first.get( run.path );
		if ( ! known || time( run.createdAt ) < time( known.createdAt ) ) {
			first.set( run.path, run );
		}
	}
	return first;
}

/**
 * The `pull_request` trigger of a workflow file: null when it has none, else
 * its path filters. Reads the two layouts these workflows have used, so no
 * YAML dependency is needed.
 */
export function pullRequestTrigger( source ) {
	const rows = ( source ?? '' ).split( '\n' );
	const start = rows.findIndex( ( row ) => /^ {4}pull_request:/.test( row ) );
	if ( start === -1 ) {
		return null;
	}
	const paths = [];
	let inPaths = false;
	for ( const row of rows.slice( start + 1 ) ) {
		if ( /^ {0,4}\S/.test( row ) ) {
			break;
		}
		if ( /^ {8}\S/.test( row ) ) {
			inPaths = row.trim() === 'paths:';
		} else if ( inPaths && row.trim().startsWith( '- ' ) ) {
			paths.push( row.trim().slice( 2 ).replaceAll( /['"]/g, '' ) );
		}
	}
	return { paths };
}

function isApplicable( pull, source ) {
	const trigger = pullRequestTrigger( source );
	if ( ! trigger ) {
		return false;
	}
	return (
		trigger.paths.length === 0 ||
		pull.files.some( ( file ) =>
			trigger.paths.some( ( pattern ) => matchesGlob( file, pattern ) )
		)
	);
}

const FAILED = [ 'failure', 'timed_out', 'startup_failure' ];

function runOutcome( attempt ) {
	const conclusion = attempt?.conclusion;
	if ( FAILED.includes( conclusion ) ) {
		return 'failed';
	}
	if ( conclusion === 'success' || conclusion === 'cancelled' ) {
		return conclusion === 'success' ? 'passed' : 'cancelled';
	}
	// Runs of the release bot wait for an approval and never start.
	if ( [ 'action_required', 'skipped', 'neutral' ].includes( conclusion ) ) {
		return 'missing';
	}
	return 'unknown';
}

function unfinishedReason( attempt ) {
	return attempt
		? ( attempt.conclusion ?? 'not finished' )
		: 'attempt unavailable';
}

/** First-attempt outcomes of one PR's opening revision. */
export function initialCi( pull, { runs, attempts, workflows } ) {
	if ( pull.base !== 'main' ) {
		return { pull: pull.number, applicable: false, results: [] };
	}
	const opening = openingRevision( pull, runs );
	const sources = workflows[ pull.number ];
	if ( ! opening.sha || ! sources ) {
		return {
			pull: pull.number,
			applicable: true,
			results: [
				{
					outcome: 'unknown',
					reason:
						opening.reason ??
						'the workflow files of the opening revision are unavailable',
				},
			],
		};
	}
	const started = openingRuns( pull, opening.sha, runs );
	const results = CI_WORKFLOWS.filter(
		( path ) => started.has( path ) || isApplicable( pull, sources[ path ] )
	).map( ( path ) => {
		const workflow = path.slice( WORKFLOW_DIR.length + 1 );
		const run = started.get( path );
		if ( ! run ) {
			return { workflow, outcome: 'missing', reason: 'no run found' };
		}
		const attempt = attempts[ run.id ];
		const outcome = runOutcome( attempt );
		return {
			workflow,
			outcome,
			url: `${ run.url }/attempts/1`,
			reason:
				outcome === 'failed'
					? attempt.failedJobs?.join( ', ' )
					: unfinishedReason( attempt ),
		};
	} );
	return { pull: pull.number, applicable: results.length > 0, results };
}

export function calculateCi( { pulls, runs, attempts, workflows, week } ) {
	const opened = pulls
		.filter( ( pull ) => within( pull.createdAt, week.start, week.end ) )
		.sort( ( a, b ) => a.number - b.number )
		.map( ( pull ) => initialCi( pull, { runs, attempts, workflows } ) );
	const having = ( outcome ) =>
		opened.filter( ( pull ) =>
			pull.results.some( ( result ) => result.outcome === outcome )
		);
	const passed = opened.filter(
		( pull ) =>
			pull.applicable &&
			pull.results.every( ( result ) => result.outcome === 'passed' )
	);
	const kinds = [ 'failed', 'missing', 'cancelled', 'unknown' ];
	return {
		opened: opened.length,
		notApplicable: opened.filter( ( pull ) => ! pull.applicable ).length,
		conclusive: having( 'failed' ).length + passed.length,
		passed: passed.length,
		...Object.fromEntries(
			kinds.map( ( kind ) => [ kind, having( kind ).length ] )
		),
		overlapping: opened.filter(
			( pull ) =>
				kinds.filter( ( kind ) =>
					pull.results.some( ( result ) => result.outcome === kind )
				).length > 1
		).length,
		details: opened
			.map( ( pull ) => ( {
				pull: pull.pull,
				results: pull.results.filter(
					( result ) => result.outcome !== 'passed'
				),
			} ) )
			.filter( ( pull ) => pull.results.length > 0 ),
	};
}

/** Adjacent merged PRs of the same ticket, in merge order. */
export function ticketGroups( pulls ) {
	const groups = [];
	const ordered = [ ...pulls ].sort(
		( a, b ) =>
			time( a.mergedAt ) - time( b.mergedAt ) || a.number - b.number
	);
	for ( const pull of ordered ) {
		const { ticket, candidates } = primaryTicket( pull.body );
		if ( candidates.length === 0 ) {
			continue;
		}
		const last = groups.at( -1 );
		const files = pull.files.filter( isSourceFile );
		if ( ticket && last?.ticket === ticket ) {
			last.pulls.push( pull.number );
			files.forEach( ( file ) => last.files.add( file ) );
		} else {
			groups.push( {
				ticket,
				candidates,
				pulls: [ pull.number ],
				files: new Set( files ),
			} );
		}
	}
	return groups;
}

export function calculateSharedFiles( { pulls, week } ) {
	const eligible = pulls.filter(
		( pull ) => pull.mergedAt && ! isAutomated( pull )
	);
	const mergedIn = ( start, end ) =>
		eligible.filter( ( pull ) => within( pull.mergedAt, start, end ) );
	const merged = mergedIn( week.start, week.end );
	const carried = ticketGroups( mergedIn( week.prior, week.start ) ).at( -1 );
	const carriedPulls = carried
		? eligible.filter( ( pull ) => carried.pulls.includes( pull.number ) )
		: [];
	const groups = ticketGroups( [ ...carriedPulls, ...merged ] );
	const files = new Map();
	groups.slice( 1 ).forEach( ( group, index ) => {
		const previous = groups[ index ];
		for ( const file of group.files ) {
			if ( previous.files.has( file ) ) {
				const pairs = files.get( file ) ?? [];
				pairs.push( [ previous, group ] );
				files.set( file, pairs );
			}
		}
	} );
	return {
		merged: merged.length,
		pairs: Math.max( 0, groups.length - 1 ),
		carried: carried ?? null,
		files: [ ...files ]
			.map( ( [ file, pairs ] ) => ( { file, pairs } ) )
			.sort(
				( a, b ) =>
					b.pairs.length - a.pairs.length ||
					a.file.localeCompare( b.file, 'en' )
			),
		ambiguous: groups.filter( ( group ) => ! group.ticket ),
		withoutTicket: merged
			.filter(
				( pull ) => primaryTicket( pull.body ).candidates.length === 0
			)
			.map( ( pull ) => pull.number ),
	};
}

/** The part of an issue's life around its closures of the week. */
function closingCycle( issue, week ) {
	const closures = issue.events.filter(
		( event ) =>
			event.type === 'closed' && within( event.at, week.start, week.end )
	);
	if ( closures.length === 0 ) {
		return null;
	}
	const reopens = issue.events.filter(
		( event ) => event.type === 'reopened'
	);
	const lastClosure = closures.at( -1 );
	const from = reopens
		.filter( ( event ) => time( event.at ) <= time( closures[ 0 ].at ) )
		.pop();
	const to = reopens.find(
		( event ) => time( event.at ) > time( lastClosure.at )
	);
	return {
		closedAt: lastClosure.at,
		lastReopen: reopens
			.filter( ( event ) => time( event.at ) <= time( lastClosure.at ) )
			.pop(),
		contains: ( at ) =>
			( ! from || time( at ) >= time( from.at ) ) &&
			( ! to || time( at ) < time( to.at ) ),
	};
}

function ticketInterventions( issue, cycle, prelaunch ) {
	const comments = issue.comments.filter( ( comment ) =>
		cycle.contains( comment.createdAt )
	);
	const records = new Map();
	let invalid = 0;
	for ( const record of comments.flatMap( parseInterventions ) ) {
		if ( record.id && record.type ) {
			if ( ! records.has( record.id ) ) {
				records.set( record.id, record );
			}
		} else {
			invalid += 1;
		}
	}
	const recorded = [ ...records.values() ].sort( byTime );
	// Work after a reopen is not covered by an earlier confirmation.
	const confirmation = comments
		.map( parseCoverage )
		.filter(
			( coverage ) =>
				coverage &&
				( ! cycle.lastReopen ||
					time( coverage.at ) >= time( cycle.lastReopen.at ) )
		)
		.sort( byTime )
		.at( -1 );
	let coverage = prelaunch ? 'prelaunch' : 'missing';
	if ( confirmation ) {
		coverage =
			confirmation.count === recorded.length && invalid === 0
				? 'confirmed'
				: 'mismatch';
	}
	return {
		issue: issue.number,
		recorded,
		invalid,
		coverage,
		confirmedCount: confirmation?.count ?? null,
		confirmationUrl: confirmation?.url ?? null,
	};
}

export function calculateInterventions( { issues, week, pilotStart } ) {
	const tickets = [];
	for ( const issue of issues ) {
		const cycle = closingCycle( issue, week );
		if ( cycle ) {
			const prelaunch =
				! pilotStart ||
				time( cycle.closedAt ) < time( `${ pilotStart }T00:00:00Z` );
			tickets.push( ticketInterventions( issue, cycle, prelaunch ) );
		}
	}
	const confirmed = tickets.filter(
		( ticket ) => ticket.coverage === 'confirmed'
	);
	const sum = ( list ) =>
		list.reduce( ( total, ticket ) => total + ticket.recorded.length, 0 );
	return {
		closed: tickets.length,
		total: sum( tickets ),
		confirmed: confirmed.length,
		confirmedTotal: sum( confirmed ),
		tickets: tickets.sort( ( a, b ) => a.issue - b.issue ),
	};
}

export function calculateReport( data ) {
	return {
		week: data.week,
		now: data.now,
		pilotStart: data.pilotStart,
		gaps: data.gaps,
		corrections: calculateCorrections( data ),
		followUps: calculateFollowUps( data ),
		ci: calculateCi( data ),
		sharedFiles: calculateSharedFiles( data ),
		interventions: calculateInterventions( data ),
	};
}
