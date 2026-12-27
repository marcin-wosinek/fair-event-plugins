/**
 * Read the structured records of the ticket workflow from issue comments and
 * PR descriptions. The formats are documented in REWORK_PILOT.md. Nothing here
 * returns free text: only numbers, IDs, enumerated values and links.
 */

import { isExcluded } from '../format.mjs';

export const REASONS = [
	'missed-requirement',
	'incorrect-assumption',
	'regression',
	'integration-gap',
	'visual-issue',
	'test-infrastructure',
];
export const UNCLASSIFIED = 'unclassified';
export const INTERVENTION_TYPES = [ 'unblock', 'redo' ];

export const CORRECTION_HEADING = '### Correction record';
export const INTERVENTION_HEADING = '### Intervention record';
export const COVERAGE_HEADING = '### Intervention coverage';

const PLAN_HEADING = '## Implementation plan';
const REPO_URL = 'https://github.com/marcin-wosinek/fair-event-plugins';

const LOCKFILES = new Set( [
	'package-lock.json',
	'composer.lock',
	'yarn.lock',
	'pnpm-lock.yaml',
] );
const GENERATED_FILES = [
	/^\.changeset\//,
	/(?:^|\/)CHANGELOG\.md$/,
	/^scripts\/shard-timings\//,
	/\.(?:png|jpe?g|gif|webp)$/i,
];
const CATALOGS = [ /\.(?:po|pot|mo)$/, /(?:^|\/)languages\// ];

/** Whether a changed path is hand-written source for the shared-file ranking. */
export function isSourceFile( file ) {
	const base = file.split( '/' ).pop();
	return ! (
		isExcluded( file ) ||
		LOCKFILES.has( base ) ||
		[ ...GENERATED_FILES, ...CATALOGS ].some( ( pattern ) =>
			pattern.test( file )
		)
	);
}

function lines( text ) {
	return ( text ?? '' ).split( /\r?\n/ );
}

/** Markdown lines outside fenced code blocks, where examples may live. */
function proseLines( text ) {
	let fenced = false;
	return lines( text ).filter( ( line ) => {
		if ( line.trimStart().startsWith( '```' ) ) {
			fenced = ! fenced;
			return false;
		}
		return ! fenced;
	} );
}

/** Read each `- Key: value` list under every occurrence of a heading. */
function sections( body, heading ) {
	const found = [];
	let current = null;
	for ( const line of proseLines( body ) ) {
		if ( line.startsWith( '#' ) ) {
			current = line.trim() === heading ? {} : null;
			if ( current ) {
				found.push( current );
			}
		} else if ( current && line.startsWith( '- ' ) ) {
			const colon = line.indexOf( ':' );
			if ( colon > 0 ) {
				const key = line.slice( 2, colon ).trim().toLowerCase();
				current[ key ] = line
					.slice( colon + 1 )
					.replaceAll( '`', '' )
					.trim();
			}
		}
	}
	return found;
}

function unique( values ) {
	return [ ...new Set( values ) ];
}

function numbersIn( text, pattern ) {
	return unique(
		[ ...text.matchAll( pattern ) ].map( ( match ) => Number( match[ 1 ] ) )
	);
}

/** PR numbers written as `PR #12` or as a pull request URL. */
function pullReferences( text ) {
	return unique( [
		...numbersIn( text, /\bPR #(\d+)/gi ),
		...numbersIn( text, /fair-event-plugins\/pull\/(\d+)/g ),
	] );
}

function bareOrPullReferences( text ) {
	return unique( [
		...numbersIn( text, /(?:^|[\s([,])#(\d+)/g ),
		...pullReferences( text ),
	] );
}

/** The first paragraph after the plan heading, where follow-ups say so. */
function planIntroduction( body ) {
	const rest = body.trimStart().slice( PLAN_HEADING.length ).trimStart();
	return rest.split( /\r?\n\s*\r?\n/ )[ 0 ];
}

function isHistoricalFollowUp( body ) {
	const introduction = planIntroduction( body );
	return (
		/follow-?up/i.test( introduction ) &&
		/\btesting\b|existing implementation/i.test( introduction )
	);
}

/**
 * The correction round an issue comment publishes, or null when it is no
 * corrective plan. Plans from before the pilot have no record; they are
 * recognised by their opening paragraph and stay unclassified.
 */
export function parseCorrection( comment ) {
	const body = comment.body ?? '';
	if ( ! comment.trusted || ! body.trimStart().startsWith( PLAN_HEADING ) ) {
		return null;
	}
	const base = { at: comment.createdAt, url: comment.url };
	const [ record ] = sections( body, CORRECTION_HEADING );
	if ( ! record ) {
		if ( ! isHistoricalFollowUp( body ) ) {
			return null;
		}
		const pulls = pullReferences( body );
		return {
			...base,
			// The same text posted twice is one retried publication.
			round: `text:${ body.trim() }`,
			reason: UNCLASSIFIED,
			originalPull: pulls.length === 1 ? pulls[ 0 ] : null,
			recorded: false,
			problems: [],
		};
	}
	const problems = [];
	const reason = record.reason ?? '';
	const known = REASONS.includes( reason ) || reason === UNCLASSIFIED;
	if ( ! known ) {
		problems.push( 'has no valid reason; counted as unclassified' );
	}
	const round = /^[\w.-]+$/.test( record.round ?? '' ) ? record.round : null;
	if ( ! round ) {
		problems.push( 'has no valid round ID; retries cannot be matched' );
	}
	const pulls = bareOrPullReferences( record[ 'original pr' ] ?? '' );
	return {
		...base,
		round: round ?? `comment:${ comment.id }`,
		reason: known ? reason : UNCLASSIFIED,
		originalPull: pulls.length === 1 ? pulls[ 0 ] : null,
		recorded: true,
		problems,
	};
}

/** Intervention records in one comment, valid or not. */
export function parseInterventions( comment ) {
	if ( ! comment.trusted ) {
		return [];
	}
	return sections( comment.body, INTERVENTION_HEADING ).map( ( record ) => ( {
		id: record.id || null,
		type: INTERVENTION_TYPES.includes( record.type ) ? record.type : null,
		at: comment.createdAt,
		url: comment.url,
	} ) );
}

/** The maintainer's coverage confirmation in one comment, or null. */
export function parseCoverage( comment ) {
	if ( ! comment.trusted ) {
		return null;
	}
	const record = sections( comment.body, COVERAGE_HEADING ).pop();
	if ( ! record ) {
		return null;
	}
	const value = record[ 'confirmed interventions' ] ?? '';
	return {
		count: /^\d+$/.test( value ) ? Number( value ) : null,
		at: comment.createdAt,
		url: comment.url,
	};
}

const TICKET_KEYWORD =
	/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\b:?\s+((?:#\d+(?:,\s*|\s+and\s+)?)+)/gi;

/**
 * The ticket a PR belongs to: its `Primary ticket: #N` line, or else the only
 * issue its Refs/Closes keywords name.
 */
export function primaryTicket( body ) {
	const prose = proseLines( body );
	const explicit = prose
		.filter( ( line ) => /^Primary ticket:/i.test( line.trim() ) )
		.join( ' ' );
	const candidates = explicit
		? numbersIn( explicit, /#(\d+)/g )
		: unique(
				[ ...prose.join( '\n' ).matchAll( TICKET_KEYWORD ) ].flatMap(
					( match ) => numbersIn( match[ 1 ], /#(\d+)/g )
				)
			);
	return {
		ticket: candidates.length === 1 ? candidates[ 0 ] : null,
		candidates,
	};
}

function correctiveComments( text ) {
	return unique(
		[
			...text.matchAll(
				/fair-event-plugins\/issues\/\d+#issuecomment-(\d+)/g
			),
		].map( ( match ) => match[ 1 ] )
	);
}

/**
 * How a PR description names what it corrects. `corrects*` come from its
 * `Corrects:` lines. `comments` are all linked issue comments: a link to a
 * corrective plan is explicit too. `followUps` are PRs or issues in a
 * "Follow-up to #N" phrase, which on its own is only a hint.
 */
export function parseFixLinks( body ) {
	const prose = proseLines( body );
	const corrects = prose
		.filter( ( line ) => /^Corrects:/i.test( line.trim() ) )
		.join( '\n' );
	const followUps = prose.filter( ( line ) =>
		/\bfollow-?up (?:to|of|from|on)\b/i.test( line )
	);
	return {
		declared: corrects !== '',
		correctsPulls: bareOrPullReferences( corrects ),
		correctsComments: correctiveComments( corrects ),
		comments: correctiveComments( prose.join( '\n' ) ),
		followUps: bareOrPullReferences( followUps.join( '\n' ) ),
	};
}

/** The pilot start date recorded in the evaluation ticket, or null. */
export function parsePilotStart( body ) {
	for ( const line of proseLines( body ) ) {
		const match = line.match( /^- Pilot start: (\d{4}-\d{2}-\d{2})\s*$/ );
		if ( match ) {
			return match[ 1 ];
		}
	}
	return null;
}

export const issueUrl = ( number ) => `${ REPO_URL }/issues/${ number }`;
export const pullUrl = ( number ) => `${ REPO_URL }/pull/${ number }`;
