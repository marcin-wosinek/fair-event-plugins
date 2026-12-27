import assert from 'node:assert/strict';
import test from 'node:test';

import {
	calculateCi,
	calculateCorrections,
	calculateFollowUps,
	calculateInterventions,
	calculateReport,
	calculateSharedFiles,
	openingRevision,
	pullRequestTrigger,
	reportingWeek,
} from '../rework-report/calculations.mjs';
import { createCollector } from '../rework-report/collect.mjs';
import {
	isSourceFile,
	parseCorrection,
	parseFixLinks,
	parsePilotStart,
	primaryTicket,
} from '../rework-report/records.mjs';
import { rate, renderReport } from '../rework-report/render.mjs';
import { reworkReport } from '../rework-report.mjs';

const REPO = 'https://github.com/marcin-wosinek/fair-event-plugins';
const week = reportingWeek( '2027-01-11' );
const CI = '.github/workflows/continuous-integration.yml';
const INTEGRATION = '.github/workflows/integration-tests.yml';
const E2E = '.github/workflows/e2e.yml';

let nextId = 1;
function comment( body, createdAt = '2027-01-12T10:00:00Z', extra = {} ) {
	const id = String( nextId++ );
	return {
		id,
		url: `${ REPO }/issues/1#issuecomment-${ id }`,
		createdAt,
		trusted: true,
		body,
		...extra,
	};
}

function plan( round, reason, original = 'unknown' ) {
	return `## Implementation plan\n\nFollow-up based on testing.\n\n### Correction record\n\n- Round: ${ round }\n- Reason: \`${ reason }\`\n- Original PR: ${ original }\n\n## Decisions\n\n- Reason: nothing to parse here`;
}

function issue( number, { comments = [], events = [], labels = [] } = {} ) {
	return {
		number,
		comments,
		labels,
		events: events.map( ( [ type, at ] ) => ( { type, at } ) ),
	};
}

function pull( number, extra = {} ) {
	return {
		number,
		body: `Refs #${ number + 1000 }`,
		createdAt: '2027-01-12T10:00:00Z',
		mergedAt: null,
		base: 'main',
		headRef: `branch-${ number }`,
		bot: false,
		files: [ 'fair-events/src/A.php' ],
		revisions: [ `sha-${ number }` ],
		...extra,
	};
}

function run( id, number, path, extra = {} ) {
	return {
		id,
		url: `${ REPO }/actions/runs/${ id }`,
		path,
		event: 'pull_request',
		branch: `branch-${ number }`,
		sha: `sha-${ number }`,
		createdAt: '2027-01-12T10:00:03Z',
		committedAt: '2027-01-12T09:59:00Z',
		attempt: 1,
		pulls: [],
		...extra,
	};
}

const WORKFLOWS = {
	[ CI ]: 'on:\n    pull_request:\n        branches: [main]\n',
	[ INTEGRATION ]: 'on:\n    pull_request:\n        branches: [main]\n',
	[ E2E ]: 'on:\n    workflow_call:\n        inputs:\n',
};

function data( extra = {} ) {
	return {
		issues: [],
		pulls: [],
		runs: [],
		attempts: {},
		workflows: {},
		extraComments: [],
		verifiedPulls: [],
		pilotStart: '2027-01-04',
		week,
		now: '2027-01-18T08:00:00Z',
		gaps: [],
		...extra,
	};
}

const reasonCount = ( result, reason ) =>
	result.reasons.find( ( entry ) => entry.reason === reason ).count;

test( 'accepts only Mondays written as real dates', () => {
	assert.deepEqual( week, {
		start: '2027-01-11T00:00:00.000Z',
		end: '2027-01-18T00:00:00.000Z',
		prior: '2027-01-04T00:00:00.000Z',
	} );
	assert.throws( () => reportingWeek( '2027-01-12' ), /not a Monday/ );
	for ( const invalid of [ undefined, '2027-1-11', '2027-02-30', 'x' ] ) {
		assert.throws( () => reportingWeek( invalid ), /YYYY-MM-DD/ );
	}
} );

test( 'counts a retried publication once, in the week it was first posted', () => {
	const issues = [
		issue( 5, {
			labels: [ 'regression' ],
			comments: [
				comment( plan( '5-1', 'regression' ) ),
				comment( plan( '5-1', 'regression' ), '2027-01-12T10:01:00Z' ),
			],
		} ),
		issue( 6, {
			labels: [ 'regression' ],
			comments: [
				comment( plan( '6-1', 'regression' ), '2027-01-10T23:59:59Z' ),
				comment( plan( '6-1', 'regression' ), '2027-01-11T00:00:01Z' ),
			],
		} ),
	];
	const result = calculateCorrections( { issues, week } );
	assert.equal( result.tickets, 1 );
	assert.equal( result.rounds.length, 1 );
	assert.deepEqual( result.problems, [] );
} );

test( 'keeps the reason of each round on open and closed tickets', () => {
	const issues = [
		issue( 5, {
			labels: [ 'regression', 'visual-issue' ],
			comments: [
				comment( plan( '5-1', 'regression' ) ),
				comment(
					plan( '5-2', 'visual-issue' ),
					'2027-01-14T10:00:00Z'
				),
			],
		} ),
		issue( 6, {
			comments: [ comment( plan( '6-1', 'unclassified' ) ) ],
			events: [
				[ 'closed', '2027-01-11T10:00:00Z' ],
				[ 'reopened', '2027-01-12T10:00:05Z' ],
			],
		} ),
	];
	const result = calculateCorrections( { issues, week } );
	assert.equal( result.tickets, 2 );
	assert.equal( result.rounds.length, 3 );
	assert.equal( reasonCount( result, 'regression' ), 1 );
	assert.equal( reasonCount( result, 'visual-issue' ), 1 );
	assert.equal( reasonCount( result, 'unclassified' ), 1 );
	assert.deepEqual( result.unmatchedReopens, [] );
	assert.deepEqual( result.problems, [] );
} );

test( 'flags invalid, conflicting and unlabelled correction records', () => {
	const issues = [
		issue( 5, {
			comments: [
				comment( plan( '5-1', 'regression' ) ),
				comment(
					plan( '5-1', 'visual-issue' ),
					'2027-01-12T11:00:00Z'
				),
				comment( plan( '', 'bad luck' ), '2027-01-13T11:00:00Z' ),
			],
		} ),
	];
	const result = calculateCorrections( { issues, week } );
	assert.equal( result.rounds.length, 2 );
	assert.equal( reasonCount( result, 'regression' ), 1 );
	assert.equal( reasonCount( result, 'unclassified' ), 1 );
	const problems = result.problems.map( ( entry ) => entry.problem );
	assert.equal( problems.length, 4 );
	assert.match( problems[ 0 ], /another reason \(visual-issue\)/ );
	assert.match( problems[ 1 ], /no matching `regression` label/ );
	assert.match( problems[ 2 ], /no valid reason/ );
	assert.match( problems[ 3 ], /no valid round ID/ );
} );

test( 'recognises historical follow-ups and ignores other comments', () => {
	const parse = ( body, extra ) =>
		parseCorrection( comment( body, undefined, extra ) );
	const historical = parse(
		'## Implementation plan\n\nThis follow-up addresses a gap found while testing PR #12.\n\n## Decisions'
	);
	assert.equal( historical.reason, 'unclassified' );
	assert.equal( historical.recorded, false );
	assert.equal( historical.originalPull, 12 );
	assert.equal(
		parse( plan( '5-1', 'regression' ), { trusted: false } ),
		null
	);
	assert.equal( parse( `Quoting: ${ plan( '5-1', 'regression' ) }` ), null );
	assert.equal(
		parse(
			'## Implementation plan\n\nThis follow-up builds on the earlier plan.\n\nRun the testing steps.'
		),
		null
	);
} );

test( 'matches a reopen only to a plan of the same close and reopen cycle', () => {
	const events = [
		[ 'closed', '2027-01-11T08:00:00Z' ],
		[ 'reopened', '2027-01-11T09:00:00Z' ],
		[ 'closed', '2027-01-12T08:00:00Z' ],
		[ 'reopened', '2027-01-12T10:00:05Z' ],
		[ 'closed', '2027-01-13T08:00:00Z' ],
	];
	const result = calculateCorrections( {
		week,
		issues: [
			issue( 5, {
				events,
				labels: [ 'regression' ],
				comments: [ comment( plan( '5-1', 'regression' ) ) ],
			} ),
			issue( 6, { events: [ [ 'reopened', '2027-01-18T00:00:00Z' ] ] } ),
		],
	} );
	assert.deepEqual( result.unmatchedReopens, [
		{ issue: 5, at: '2027-01-11T09:00:00Z' },
	] );
} );

test( 'includes Monday 00:00 UTC and excludes the next one', () => {
	const at = ( createdAt, id ) =>
		issue( id, {
			labels: [ 'regression' ],
			comments: [
				comment( plan( `${ id }-1`, 'regression' ), createdAt ),
			],
		} );
	const result = calculateCorrections( {
		week,
		issues: [
			at( '2027-01-10T23:59:59Z', 1 ),
			at( '2027-01-11T00:00:00Z', 2 ),
			at( '2027-01-17T23:59:59Z', 3 ),
			at( '2027-01-18T00:00:00Z', 4 ),
		],
	} );
	assert.deepEqual(
		result.rounds.map( ( round ) => round.issue ),
		[ 2, 3 ]
	);
} );

test( 'counts an original once for fixes up to exactly seven days later', () => {
	const pulls = [
		pull( 1, { mergedAt: '2027-01-05T10:00:00Z' } ),
		pull( 2, { mergedAt: '2027-01-06T10:00:00Z' } ),
		pull( 3, { mergedAt: '2027-01-07T10:00:00Z' } ),
		pull( 11, { mergedAt: '2027-01-12T10:00:00Z', body: 'Corrects: #1' } ),
		pull( 12, { mergedAt: '2027-01-06T12:00:00Z', body: 'Corrects: #1' } ),
		pull( 13, { mergedAt: '2027-01-13T10:00:01Z', body: 'Corrects: #2' } ),
		// Merged before the PR it names.
		pull( 14, { mergedAt: '2027-01-07T09:00:00Z', body: 'Corrects: #3' } ),
		pull( 15, { body: 'Corrects: #3' } ),
	];
	const result = calculateFollowUps( data( { pulls } ) );
	// The three originals, and the fixes that merged in the same week.
	assert.equal( result.total, 5 );
	assert.deepEqual(
		result.followed.map( ( original ) => [
			original.number,
			original.fixes.map( ( fix ) => fix.number ),
		] ),
		[ [ 1, [ 11, 12 ] ] ]
	);
	assert.equal( result.complete, true );
} );

test( 'resolves fixes through corrective comments and shows the rest', () => {
	const identified = comment( plan( '5-1', 'regression', '#1' ) );
	const unidentified = comment( plan( '6-1', 'regression' ) );
	const ordinary = comment( 'A decision.' );
	const link = ( target ) =>
		`Refs #5 ([plan](${ REPO }/issues/5#issuecomment-${ target.id }))`;
	const fix = ( number, body ) =>
		pull( number, { mergedAt: '2027-01-11T10:00:00Z', body } );
	const pulls = [
		pull( 1, { mergedAt: '2027-01-05T10:00:00Z' } ),
		pull( 2, { mergedAt: '2027-01-05T10:00:00Z' } ),
		fix( 11, link( identified ) ),
		fix( 12, link( unidentified ) ),
		fix( 13, link( ordinary ) ),
		fix( 14, 'Follow-up to #2.' ),
		fix( 15, 'Corrects: #999' ),
		fix( 16, `Corrects: ${ link( ordinary ) }` ),
		fix( 17, 'Corrects: #500' ),
	];
	const result = calculateFollowUps(
		data( {
			pulls,
			issues: [ issue( 5, { comments: [ identified, ordinary ] } ) ],
			extraComments: [ unidentified ],
			verifiedPulls: [ 500 ],
		} )
	);
	assert.deepEqual(
		result.followed.map( ( original ) => original.number ),
		[ 1 ]
	);
	assert.deepEqual(
		result.unresolved.map( ( entry ) => entry.fix ),
		[ 12, 15, 16 ]
	);
	assert.deepEqual( result.hints, [ { fix: 14, original: 2 } ] );
} );

test( 'leaves automated and non-source PRs out of the implementation cohort', () => {
	const mergedAt = '2027-01-05T10:00:00Z';
	const result = calculateFollowUps(
		data( {
			pulls: [
				pull( 1, { mergedAt } ),
				pull( 2, { mergedAt, bot: true } ),
				pull( 3, { mergedAt, headRef: 'changeset-release/main' } ),
				pull( 4, { mergedAt, files: [ 'fair-form/languages/a.po' ] } ),
			],
			now: '2027-01-17T23:59:59Z',
		} )
	);
	assert.equal( result.total, 1 );
	assert.equal( result.complete, false );
} );

test( 'reads only the first attempt on the opening revision', () => {
	const pulls = [ pull( 1, { revisions: [ 'sha-1', 'later' ] } ) ];
	const runs = [
		run( 10, 1, CI, { attempt: 2 } ),
		run( 11, 1, INTEGRATION ),
		// A later revision, a rerun on the same one, and a manual run.
		run( 12, 1, INTEGRATION, {
			sha: 'later',
			createdAt: '2027-01-12T10:00:50Z',
			committedAt: '2027-01-12T10:00:30Z',
		} ),
		run( 13, 1, CI, { createdAt: '2027-01-12T10:03:00Z' } ),
		run( 14, 1, INTEGRATION, { event: 'workflow_dispatch' } ),
	];
	const result = calculateCi(
		data( {
			pulls,
			runs,
			attempts: {
				10: { conclusion: 'failure', failedJobs: [ 'build' ] },
				11: { conclusion: 'success' },
				12: { conclusion: 'failure' },
				13: { conclusion: 'success' },
				14: { conclusion: 'failure' },
			},
			workflows: { 1: WORKFLOWS },
		} )
	);
	assert.equal( result.failed, 1 );
	assert.equal( result.conclusive, 1 );
	assert.deepEqual( result.details, [
		{
			pull: 1,
			results: [
				{
					workflow: 'continuous-integration.yml',
					outcome: 'failed',
					url: `${ REPO }/actions/runs/10/attempts/1`,
					reason: 'build',
				},
			],
		},
	] );
} );

test( 'keeps failed, missing, cancelled and unknown runs apart', () => {
	const both = ( number, first, second ) => ( {
		runs: [
			run( number * 10, number, CI ),
			...( second
				? [ run( number * 10 + 1, number, INTEGRATION ) ]
				: [] ),
		],
		attempts: {
			[ number * 10 ]: { conclusion: first },
			[ number * 10 + 1 ]: second && { conclusion: second },
		},
	} );
	const cases = [
		both( 1, 'failure', 'failure' ),
		both( 2, 'failure', 'cancelled' ),
		both( 3, 'success', null ),
		both( 4, 'success', 'action_required' ),
		both( 5, 'success', 'success' ),
		both( 6, null, 'success' ),
		{ runs: [], attempts: {} },
	];
	const numbers = [ 1, 2, 3, 4, 5, 6, 7 ];
	const result = calculateCi(
		data( {
			pulls: [
				...numbers.map( ( number ) => pull( number ) ),
				pull( 8, { base: 'other' } ),
			],
			runs: cases.flatMap( ( entry ) => entry.runs ),
			attempts: Object.assign(
				{},
				...cases.map( ( entry ) => entry.attempts )
			),
			workflows: Object.fromEntries(
				numbers.map( ( number ) => [ number, WORKFLOWS ] )
			),
		} )
	);
	assert.equal( result.opened, 8 );
	assert.equal( result.notApplicable, 1 );
	assert.equal( result.failed, 2 );
	assert.equal( result.cancelled, 1 );
	assert.equal( result.missing, 2 );
	assert.equal( result.unknown, 2 );
	assert.equal( result.passed, 1 );
	assert.equal( result.conclusive, 3 );
	assert.equal( result.overlapping, 1 );
} );

test( 'identifies the opening revision only from corroborated evidence', () => {
	const opened = pull( 1 );
	const sha = ( runs, subject = opened ) =>
		openingRevision( subject, runs ).sha;
	assert.equal( sha( [ run( 1, 1, CI ) ] ), 'sha-1' );
	// A force-push removed the revision, but one run names the PR.
	const replaced = pull( 1, { revisions: [ 'other' ] } );
	assert.equal( sha( [ run( 1, 1, CI ) ], replaced ), null );
	assert.equal(
		sha(
			[ run( 1, 1, CI ), run( 2, 1, INTEGRATION, { pulls: [ 1 ] } ) ],
			replaced
		),
		'sha-1'
	);
	// The branch name was reused by another PR.
	assert.equal(
		sha( [ run( 1, 1, CI ), run( 2, 1, INTEGRATION, { pulls: [ 9 ] } ) ] ),
		null
	);
	assert.match(
		openingRevision( opened, [
			run( 1, 1, CI ),
			run( 2, 1, CI, { sha: 'sha-b' } ),
		] ).reason,
		/several revisions/
	);
	assert.equal(
		sha( [ run( 1, 1, CI, { createdAt: '2027-01-12T10:05:01Z' } ) ] ),
		null
	);
} );

test( 'applies the path filters of historical standalone suites', () => {
	const source =
		"on:\n    push:\n        paths:\n            - 'docs/**'\n    pull_request:\n        branches: [main]\n        paths:\n            - 'fair-events/**'\n            - 'e2e/**'\n    # Manual runs\n    workflow_dispatch:\n";
	assert.deepEqual( pullRequestTrigger( source ), {
		paths: [ 'fair-events/**', 'e2e/**' ],
	} );
	assert.equal( pullRequestTrigger( WORKFLOWS[ E2E ] ), null );
	const missing = ( files ) =>
		calculateCi(
			data( {
				pulls: [ pull( 1, { files } ) ],
				runs: [ run( 10, 1, CI ) ],
				attempts: { 10: { conclusion: 'success' } },
				workflows: { 1: { [ CI ]: WORKFLOWS[ CI ], [ E2E ]: source } },
			} )
		).missing;
	assert.equal( missing( [ 'fair-events/a.php' ] ), 1 );
	assert.equal( missing( [ 'README.md' ] ), 0 );
} );

test( 'ranks files shared by consecutive tickets and groups adjacent PRs', () => {
	const merged = ( number, day, ticket, files, extra ) =>
		pull( number, {
			mergedAt: `2027-01-${ day }T10:00:00Z`,
			body: ticket,
			files,
			...extra,
		} );
	const result = calculateSharedFiles(
		data( {
			pulls: [
				merged( 1, '08', 'Refs #100', [ 'old.php' ] ),
				merged( 2, '09', 'Refs #101', [ 'a.php' ] ),
				merged( 3, '11', 'Refs #101', [ 'b.php' ] ),
				merged( 4, '12', 'Closes #102', [
					'a.php',
					'package-lock.json',
				] ),
				merged( 5, '12', 'none', [ 'b.php' ], { bot: true } ),
				merged( 6, '12', 'Closes #102', [
					'b.php',
					'package-lock.json',
					'old.php',
				] ),
				merged( 7, '14', 'Refs #103\nRefs #104', [ 'b.php' ] ),
				merged( 8, '15', 'No ticket', [ 'b.php' ] ),
				merged( 9, '16', 'Refs #102', [ 'a.php' ] ),
			],
		} )
	);
	assert.deepEqual( result.carried.pulls, [ 2 ] );
	assert.deepEqual(
		result.files.map( ( { file, pairs } ) => [
			file,
			pairs.map( ( pair ) => pair.map( ( group ) => group.pulls ) ),
		] ),
		[
			[
				'b.php',
				[
					[
						[ 2, 3 ],
						[ 4, 6 ],
					],
					[ [ 4, 6 ], [ 7 ] ],
				],
			],
			[
				'a.php',
				[
					[
						[ 2, 3 ],
						[ 4, 6 ],
					],
				],
			],
		]
	);
	assert.deepEqual( result.ambiguous[ 0 ].candidates, [ 103, 104 ] );
	assert.deepEqual( result.withoutTicket, [ 8 ] );
} );

test( 'excludes generated files, lockfiles and catalogs from source files', () => {
	for ( const file of [
		'fair-events/build/a.js',
		'composer.lock',
		'fair-events/languages/fair-events-es_ES.po',
		'.changeset/one.md',
		'fair-events/CHANGELOG.md',
		'scripts/shard-timings/api.json',
		'fair-events/assets/screenshot-1.png',
	] ) {
		assert.equal( isSourceFile( file ), false, file );
	}
	assert.equal( isSourceFile( 'fair-events/src/Core/Plugin.php' ), true );
	assert.equal( isSourceFile( 'TICKETS.md' ), true );
} );

test( 'reads the ticket and correction links of a PR description', () => {
	assert.equal(
		primaryTicket( 'Primary ticket: #5\n\nRefs #6, closes #7' ).ticket,
		5
	);
	assert.equal( primaryTicket( 'Refs #6.\n\nCloses #6' ).ticket, 6 );
	assert.deepEqual(
		primaryTicket( 'Refs #6, #7 and #8' ).candidates,
		[ 6, 7, 8 ]
	);
	assert.deepEqual( primaryTicket( '```\nRefs #6\n```' ).candidates, [] );
	assert.deepEqual( primaryTicket( null ).candidates, [] );
	const links = parseFixLinks(
		`Corrects: #12, ${ REPO }/issues/5#issuecomment-77`
	);
	assert.deepEqual( links.correctsPulls, [ 12 ] );
	assert.deepEqual( links.correctsComments, [ '77' ] );
} );

const intervention = ( id, type ) =>
	`### Intervention record\n\n- ID: ${ id }\n- Type: ${ type }`;
const coverage = ( count ) =>
	`### Intervention coverage\n\n- Confirmed interventions: ${ count }`;

test( 'separates confirmed zero, mismatched and missing interventions', () => {
	const events = [ [ 'closed', '2027-01-13T10:00:00Z' ] ];
	const closed = ( number, ...bodies ) =>
		issue( number, {
			events,
			comments: bodies.map( ( body ) => comment( body ) ),
		} );
	const result = calculateInterventions( {
		week,
		pilotStart: '2027-01-04',
		issues: [
			closed( 1, coverage( 0 ) ),
			closed(
				2,
				intervention( '2-1', 'unblock' ),
				intervention( '2-1', 'unblock' ),
				intervention( '2-2', 'redo' ),
				coverage( 2 )
			),
			closed( 3, intervention( '3-1', 'redo' ) ),
			closed( 4, intervention( '4-1', 'approval' ), coverage( 0 ) ),
			closed( 5 ),
			issue( 6, { comments: [ comment( coverage( 0 ) ) ] } ),
		],
	} );
	assert.deepEqual(
		result.tickets.map( ( ticket ) => [
			ticket.issue,
			ticket.recorded.length,
			ticket.coverage,
		] ),
		[
			[ 1, 0, 'confirmed' ],
			[ 2, 2, 'confirmed' ],
			[ 3, 1, 'missing' ],
			[ 4, 0, 'mismatch' ],
			[ 5, 0, 'missing' ],
		]
	);
	assert.equal( result.closed, 5 );
	assert.equal( result.total, 3 );
	assert.equal( result.confirmedTotal, 2 );
} );

test( 'counts interventions of the current closing cycle only', () => {
	const result = calculateInterventions( {
		week,
		pilotStart: '2027-01-04',
		issues: [
			issue( 1, {
				events: [
					[ 'closed', '2027-01-06T10:00:00Z' ],
					[ 'reopened', '2027-01-07T10:00:00Z' ],
					[ 'closed', '2027-01-13T10:00:00Z' ],
				],
				comments: [
					comment( coverage( 1 ), '2027-01-06T10:00:00Z' ),
					comment(
						intervention( '1-1', 'redo' ),
						'2027-01-05T10:00:00Z'
					),
					comment(
						intervention( '1-2', 'redo' ),
						'2027-01-08T10:00:00Z'
					),
				],
			} ),
		],
	} );
	assert.equal( result.tickets[ 0 ].recorded.length, 1 );
	assert.equal( result.tickets[ 0 ].coverage, 'missing' );
} );

test( 'renders an empty week with undefined rates as N/A', () => {
	const report = renderReport( calculateReport( data() ) );
	assert.match( report, /Rework report: 2027-01-11 to 2027-01-17/ );
	assert.match( report, /Rate: N\/A \(0 of 0\)/ );
	assert.match( report, /conclusive result: N\/A \(0 of 0\)/ );
	assert.match( report, /confirmed coverage: N\/A\n/ );
	assert.equal( rate( 1, 3 ), '33.3% (1 of 3)' );
	assert.doesNotMatch( report, /undefined|null|NaN|false/ );
} );

test( 'renders unrecorded weeks as gaps, withheld rates and read failures', () => {
	const input = data( {
		pilotStart: null,
		now: '2027-01-14T08:00:00Z',
		gaps: [ 'Run 1 could not be read.' ],
		issues: [
			issue( 5, { events: [ [ 'closed', '2027-01-13T10:00:00Z' ] ] } ),
		],
	} );
	const report = renderReport( calculateReport( input ) );
	assert.match( report, /no recorded start date/ );
	assert.match( report, /\| regression \| not recorded \|/ );
	assert.match( report, /Rate: withheld/ );
	assert.match( report, /incomplete coverage, not a zero/ );
	assert.match( report, /\| unknown \| – \| not recorded before the pilot/ );
	assert.match( report, /- Run 1 could not be read\./ );
	assert.equal(
		parsePilotStart( '- Pilot start: 2027-01-04' ),
		'2027-01-04'
	);
	assert.equal( parsePilotStart( 'To be filled in at launch' ), null );
} );

test( 'never prints comment text or record values', () => {
	const issues = [
		issue( 5, {
			comments: [
				comment(
					`${ plan( '5-1', 'secret reason' ) }\n\nprivate chat`
				),
				comment( intervention( 'private-id', 'redo' ) ),
			],
			events: [ [ 'closed', '2027-01-13T10:00:00Z' ] ],
		} ),
	];
	assert.doesNotMatch(
		renderReport( calculateReport( data( { issues } ) ) ),
		/secret|private/
	);
} );

const connection = ( nodes, extra = {} ) => ( {
	nodes,
	totalCount: nodes.length,
	pageInfo: { hasNextPage: false, endCursor: null },
	...extra,
} );

test( 'collects with paging and records what could not be read', async () => {
	const calls = [];
	const apiComment = ( databaseId, body ) => ( {
		databaseId,
		url: `${ REPO }/issues/5#issuecomment-${ databaseId }`,
		createdAt: '2027-01-12T10:00:00Z',
		authorAssociation: 'OWNER',
		body,
	} );
	const respond = ( [ target, ...args ] ) => {
		const query = args.join( ' ' );
		if ( target !== 'graphql' ) {
			if ( target.endsWith( 'issues/2959' ) ) {
				return { body: '- Pilot start: 2027-01-04' };
			}
			if ( target.includes( 'actions/runs?' ) ) {
				return { total_count: 1, workflow_runs: [] };
			}
			throw Object.assign( new Error( 'gone' ), { stderr: 'HTTP 404' } );
		}
		if ( query.includes( 'node(id: $id)' ) ) {
			return {
				data: {
					node: {
						comments: connection( [
							apiComment( 2, plan( '5-1', 'regression' ) ),
						] ),
					},
				},
			};
		}
		if ( query.includes( 'list: issues' ) ) {
			return {
				data: {
					repository: {
						list: connection( [
							{
								id: 'I5',
								number: 5,
								labels: connection( [
									{ name: 'regression' },
								] ),
								comments: connection(
									[ apiComment( 1, 'x' ) ],
									{
										totalCount: 3,
										pageInfo: {
											hasNextPage: true,
											endCursor: 'next',
										},
									}
								),
								timelineItems: connection( [] ),
							},
						] ),
					},
				},
			};
		}
		return {
			data: {
				list: connection(
					[
						{
							id: 'P9',
							number: 9,
							body: `Corrects: ${ REPO }/issues/3#issuecomment-404`,
							createdAt: '2027-01-08T10:00:00Z',
							mergedAt: '2027-01-12T10:00:00Z',
							baseRefName: 'main',
							headRefName: 'fix',
							headRefOid: 'sha',
							author: { type: 'User' },
							files: connection( [ { path: 'a.php' } ] ),
							commits: connection( [] ),
							forcePushes: { nodes: [ { beforeCommit: null } ] },
						},
					],
					{ issueCount: 1 }
				),
			},
		};
	};
	const collect = createCollector( {
		api: async ( args ) => {
			calls.push( args );
			return respond( args );
		},
	} );
	const result = await collect( week, '2027-01-18T08:00:00Z' );
	assert.equal( result.pilotStart, '2027-01-04' );
	assert.equal( result.issues[ 0 ].comments.length, 2 );
	assert.equal( result.pulls.length, 1 );
	const gaps = result.gaps.join( '\n' );
	assert.match( gaps, /#5: only 2 of 3 comments/ );
	assert.match( gaps, /Only 0 of 1 workflow runs of 2027-01-11/ );
	assert.match( gaps, /Linked issue comment 404 could not be read/ );
	// Only reads: no method flags, no REST fields, no mutations.
	for ( const [ target, ...args ] of calls ) {
		assert.equal( args.length > 0, target === 'graphql' );
		assert.doesNotMatch( args.join( ' ' ), /mutation|--method|-X/ );
	}
	const report = calculateReport( result );
	assert.equal( report.corrections.rounds.length, 1 );
	assert.deepEqual( report.followUps.unresolved, [ { fix: 9 } ] );
} );

test( 'validates the command line before reading GitHub', async () => {
	const collect = () => assert.fail( 'must not collect' );
	const now = new Date( '2027-01-14T08:00:00Z' );
	const call = ( ...argv ) => reworkReport( { argv, now, collect } );
	await assert.rejects( call(), /Usage/ );
	await assert.rejects( call( '--week', '2027-01-12' ), /not a Monday/ );
	await assert.rejects( call( '--week', '2027-01-18' ), /has not started/ );
	const report = await reworkReport( {
		argv: [ '--week', '2027-01-11' ],
		now,
		collect: async ( period, generated ) =>
			data( { week: period, now: generated } ),
	} );
	assert.match( report, /counts? is provisional/ );
} );
