/**
 * Read everything the weekly rework report needs from GitHub, through the
 * authenticated `gh` CLI. Only reads: REST GET requests and GraphQL queries.
 *
 * A failed list request aborts the report. A single record that cannot be
 * read, or a page that does not add up, becomes an entry in `gaps`.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import {
	CI_WORKFLOWS,
	namedOriginals,
	openingRevision,
	openingRuns,
} from './calculations.mjs';
import { parseFixLinks, parsePilotStart } from './records.mjs';

const OWNER = 'marcin-wosinek';
const NAME = 'fair-event-plugins';
const REPO = `${ OWNER }/${ NAME }`;
export const EVALUATION_TICKET = 2959;
const REQUEST_TIMEOUT_MS = 60 * 1000;
const PAGE_SIZE = 100;
/** GitHub returns at most this many results for one search or run filter. */
const RESULT_LIMIT = 1000;
const CONCURRENCY = 6;
const DAY_MS = 24 * 60 * 60 * 1000;
const TRUSTED = new Set( [ 'OWNER', 'MEMBER', 'COLLABORATOR' ] );

const execute = promisify( execFile );

async function ghApi( args ) {
	const { stdout } = await execute( 'gh', [ 'api', ...args ], {
		timeout: REQUEST_TIMEOUT_MS,
		maxBuffer: 64 * 1024 * 1024,
	} );
	return JSON.parse( stdout );
}

/** Retry once: a week needs a few hundred requests, and some just time out. */
async function request( api, args ) {
	try {
		return await api( args );
	} catch ( error ) {
		if ( /HTTP 4\d\d/.test( String( error.stderr ) ) ) {
			throw error;
		}
		return api( args );
	}
}

async function mapLimited( items, callback ) {
	const results = [];
	let next = 0;
	const worker = async () => {
		while ( next < items.length ) {
			const index = next;
			next += 1;
			results[ index ] = await callback( items[ index ] );
		}
	};
	await Promise.all( Array.from( { length: CONCURRENCY }, worker ) );
	return results;
}

const PAGE_INFO = 'pageInfo { hasNextPage endCursor }';
const CONNECTIONS = {
	comments:
		'nodes { databaseId url createdAt authorAssociation body } totalCount',
	labels: 'nodes { name } totalCount',
	timelineItems: `nodes {
		... on ClosedEvent { type: __typename at: createdAt }
		... on ReopenedEvent { type: __typename at: createdAt }
	} totalCount`,
	files: 'nodes { path } totalCount',
	commits: 'nodes { commit { oid } } totalCount',
};
const ISSUE_EVENTS = 'itemTypes: [CLOSED_EVENT, REOPENED_EVENT]';

function connection( name, args = 'first: 100' ) {
	return `${ name }(${ args }) { ${ PAGE_INFO } ${ CONNECTIONS[ name ] } }`;
}

const ISSUES_QUERY = `query($cursor: String, $since: DateTime!) {
	repository(owner: "${ OWNER }", name: "${ NAME }") {
		list: issues(first: 25, after: $cursor, filterBy: { since: $since }) {
			${ PAGE_INFO }
			nodes {
				id number
				${ connection( 'labels' ) }
				${ connection( 'comments' ) }
				${ connection( 'timelineItems', `first: 100, ${ ISSUE_EVENTS }` ) }
			}
		}
	}
}`;

const PULLS_QUERY = `query($cursor: String, $search: String!) {
	list: search(type: ISSUE, first: 25, after: $cursor, query: $search) {
		${ PAGE_INFO }
		issueCount
		nodes {
			... on PullRequest {
				id number body createdAt mergedAt baseRefName headRefName headRefOid
				author { type: __typename }
				${ connection( 'files' ) }
				${ connection( 'commits' ) }
				forcePushes: timelineItems(first: 100, itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT]) {
					nodes { ... on HeadRefForcePushedEvent { beforeCommit { oid } } }
				}
			}
		}
	}
}`;

export function createCollector( { api = ghApi } = {} ) {
	const gaps = [];

	async function graphql( query, variables ) {
		const args = [ 'graphql', '-f', `query=${ query }` ];
		for ( const [ key, value ] of Object.entries( variables ) ) {
			if ( value !== null && value !== undefined ) {
				args.push( '-f', `${ key }=${ value }` );
			}
		}
		return ( await request( api, args ) ).data;
	}

	const rest = ( path ) => request( api, [ `repos/${ REPO }/${ path }` ] );

	/** A single record: an unreadable one is a gap, not a failed report. */
	async function optional( label, path ) {
		try {
			return await rest( path );
		} catch {
			gaps.push( `${ label } could not be read.` );
			return null;
		}
	}

	async function listAll( query, variables ) {
		const nodes = [];
		let cursor = null;
		let count = null;
		do {
			const data = await graphql( query, { ...variables, cursor } );
			const list = data.list ?? data.repository.list;
			nodes.push( ...list.nodes );
			count = list.issueCount ?? null;
			cursor = list.pageInfo.hasNextPage ? list.pageInfo.endCursor : null;
		} while ( cursor );
		return { nodes, count };
	}

	/** All nodes of a nested connection, fetching the pages after the first. */
	async function completeNodes( record, type, name, args ) {
		const nodes = [ ...record[ name ].nodes ];
		let { pageInfo } = record[ name ];
		while ( pageInfo.hasNextPage ) {
			const paging = `first: 100, after: $cursor${ args ? `, ${ args }` : '' }`;
			const data = await graphql(
				`query($id: ID!, $cursor: String) { node(id: $id) { ... on ${ type } { ${ connection( name, paging ) } } } }`,
				{ id: record.id, cursor: pageInfo.endCursor }
			);
			nodes.push( ...data.node[ name ].nodes );
			pageInfo = data.node[ name ].pageInfo;
		}
		const expected = record[ name ].totalCount;
		if ( name !== 'timelineItems' && nodes.length < expected ) {
			gaps.push(
				`#${ record.number }: only ${ nodes.length } of ${ expected } ${ name } could be read.`
			);
		}
		return nodes;
	}

	function toComment( { id, url, createdAt, association, body } ) {
		return {
			id: String( id ),
			url,
			createdAt,
			trusted: TRUSTED.has( association ),
			body,
		};
	}

	async function collectIssues( since ) {
		const { nodes } = await listAll( ISSUES_QUERY, { since } );
		return mapLimited( nodes, async ( node ) => ( {
			number: node.number,
			labels: ( await completeNodes( node, 'Issue', 'labels' ) ).map(
				( label ) => label.name
			),
			comments: ( await completeNodes( node, 'Issue', 'comments' ) ).map(
				( comment ) =>
					toComment( {
						...comment,
						id: comment.databaseId,
						association: comment.authorAssociation,
					} )
			),
			events: (
				await completeNodes(
					node,
					'Issue',
					'timelineItems',
					ISSUE_EVENTS
				)
			).map( ( event ) => ( {
				type: event.type === 'ClosedEvent' ? 'closed' : 'reopened',
				at: event.at,
			} ) ),
		} ) );
	}

	async function searchPulls( qualifier, start, end ) {
		const last = new Date( Date.parse( end ) - 1000 ).toISOString();
		const { nodes, count } = await listAll( PULLS_QUERY, {
			search: `repo:${ REPO } is:pr ${ qualifier }:${ start }..${ last }`,
		} );
		if ( nodes.length < count ) {
			gaps.push(
				`Only ${ nodes.length } of ${ count } PRs (${ qualifier } in the period) could be read.`
			);
		}
		return nodes;
	}

	async function collectPulls( week ) {
		const found = (
			await Promise.all( [
				searchPulls( 'base:main merged', week.prior, week.end ),
				searchPulls( 'created', week.start, week.end ),
			] )
		).flat();
		const nodes = [
			...new Map(
				found.map( ( node ) => [ node.number, node ] )
			).values(),
		];
		return mapLimited( nodes, async ( node ) => ( {
			number: node.number,
			body: node.body,
			createdAt: node.createdAt,
			mergedAt: node.mergedAt,
			base: node.baseRefName,
			headRef: node.headRefName,
			bot: node.author?.type === 'Bot',
			files: ( await completeNodes( node, 'PullRequest', 'files' ) ).map(
				( file ) => file.path
			),
			revisions: [
				node.headRefOid,
				...(
					await completeNodes( node, 'PullRequest', 'commits' )
				).map( ( { commit } ) => commit.oid ),
				...node.forcePushes.nodes.map(
					( event ) => event.beforeCommit?.oid
				),
			].filter( Boolean ),
		} ) );
	}

	/** Runs of one day; the filter of a whole week could exceed the limit. */
	async function collectDayRuns( from, to ) {
		const runs = [];
		let total = 0;
		let page = 1;
		let size = 0;
		do {
			const result = await rest(
				`actions/runs?event=pull_request&created=${ from }..${ to }&per_page=${ PAGE_SIZE }&page=${ page }`
			);
			total = result.total_count;
			size = result.workflow_runs.length;
			runs.push( ...result.workflow_runs );
			page += 1;
		} while (
			size === PAGE_SIZE &&
			runs.length < Math.min( total, RESULT_LIMIT )
		);
		if ( runs.length < total ) {
			gaps.push(
				`Only ${ runs.length } of ${ total } workflow runs of ${ from.slice( 0, 10 ) } could be read.`
			);
		}
		return runs;
	}

	function toRun( run ) {
		const refs = ( run.referenced_workflows ?? [] )
			.map( ( item ) => /^refs\/pull\/(\d+)\//.exec( item.ref ?? '' ) )
			.filter( Boolean )
			.map( ( match ) => Number( match[ 1 ] ) );
		return {
			id: run.id,
			url: run.html_url,
			path: run.path,
			event: run.event,
			branch: run.head_branch,
			sha: run.head_sha,
			createdAt: run.created_at,
			committedAt: run.head_commit?.timestamp,
			attempt: run.run_attempt,
			status: run.status,
			conclusion: run.conclusion,
			// `pull_requests` names the PR now open on the branch, not the one
			// that triggered the run. Only the ref of a reusable workflow does.
			pulls: [ ...new Set( refs ) ],
		};
	}

	async function collectRuns( week ) {
		const days = [];
		// One more day covers PRs opened just before the week ends.
		for (
			let day = Date.parse( week.start );
			day <= Date.parse( week.end );
			day += DAY_MS
		) {
			days.push( day );
		}
		const stamp = ( ms ) =>
			new Date( ms ).toISOString().replace( '.000Z', 'Z' );
		const found = await mapLimited( days, ( day ) =>
			collectDayRuns( stamp( day ), stamp( day + DAY_MS - 1000 ) )
		);
		return [
			...new Map(
				found.flat().map( ( run ) => [ run.id, toRun( run ) ] )
			).values(),
		];
	}

	async function collectAttempt( run ) {
		const label = `First attempt of run ${ run.id }`;
		const attempt =
			run.attempt > 1
				? await optional( label, `actions/runs/${ run.id }/attempts/1` )
				: run;
		if ( ! attempt ) {
			return null;
		}
		const passed = attempt.conclusion === 'success';
		const jobs = passed
			? null
			: await optional(
					`Jobs of run ${ run.id }`,
					`actions/runs/${ run.id }/attempts/1/jobs?per_page=${ PAGE_SIZE }`
				);
		return {
			conclusion: attempt.conclusion,
			failedJobs: ( jobs?.jobs ?? [] )
				.filter( ( job ) => job.conclusion === 'failure' )
				.map( ( job ) => job.name ),
		};
	}

	async function collectWorkflows( sha ) {
		const blobs = CI_WORKFLOWS.map(
			( path, index ) =>
				`w${ index }: object(expression: "${ sha }:${ path }") { ... on Blob { text } }`
		);
		const data = await graphql(
			`query { repository(owner: "${ OWNER }", name: "${ NAME }") { revision: object(oid: "${ sha }") { oid } ${ blobs.join( ' ' ) } } }`,
			{}
		);
		if ( ! data.repository.revision ) {
			return null;
		}
		return Object.fromEntries(
			CI_WORKFLOWS.map( ( path, index ) => [
				path,
				data.repository[ `w${ index }` ]?.text ?? null,
			] )
		);
	}

	async function collectCi( pulls, runs, week ) {
		const attempts = {};
		const workflows = {};
		const opened = pulls.filter(
			( pull ) =>
				pull.base === 'main' &&
				Date.parse( pull.createdAt ) >= Date.parse( week.start ) &&
				Date.parse( pull.createdAt ) < Date.parse( week.end )
		);
		await mapLimited( opened, async ( pull ) => {
			const { sha } = openingRevision( pull, runs );
			if ( ! sha ) {
				return;
			}
			workflows[ pull.number ] = await collectWorkflows( sha );
			for ( const run of openingRuns( pull, sha, runs ).values() ) {
				attempts[ run.id ] = await collectAttempt( run );
			}
		} );
		return { attempts, workflows };
	}

	/** Linked comments on issues that were not updated in the period. */
	async function collectExtraComments( issues, pulls ) {
		const known = new Set(
			issues.flatMap( ( issue ) =>
				issue.comments.map( ( comment ) => comment.id )
			)
		);
		const missing = new Set(
			pulls
				.flatMap( ( pull ) => parseFixLinks( pull.body ).comments )
				.filter( ( id ) => ! known.has( id ) )
		);
		const comments = await mapLimited( [ ...missing ], ( id ) =>
			optional(
				`Linked issue comment ${ id }`,
				`issues/comments/${ id }`
			)
		);
		return comments.filter( Boolean ).map( ( comment ) =>
			toComment( {
				id: comment.id,
				url: comment.html_url,
				createdAt: comment.created_at,
				association: comment.author_association,
				body: comment.body,
			} )
		);
	}

	async function verifyPulls( data ) {
		const known = new Set( data.pulls.map( ( pull ) => pull.number ) );
		const unknown = [ ...namedOriginals( data ) ].filter(
			( number ) => ! known.has( number )
		);
		const found = await mapLimited( unknown, ( number ) =>
			optional( `Original PR #${ number }`, `pulls/${ number }` )
		);
		return found.filter( Boolean ).map( ( pull ) => pull.number );
	}

	return async function collect( week, now ) {
		const [ evaluation, issues, pulls, runs ] = await Promise.all( [
			rest( `issues/${ EVALUATION_TICKET }` ),
			collectIssues( week.prior ),
			collectPulls( week ),
			collectRuns( week ),
		] );
		const [ ci, extraComments ] = await Promise.all( [
			collectCi( pulls, runs, week ),
			collectExtraComments( issues, pulls ),
		] );
		const data = { issues, pulls, extraComments };
		return {
			...data,
			runs,
			...ci,
			verifiedPulls: await verifyPulls( data ),
			pilotStart: parsePilotStart( evaluation.body ),
			week,
			now,
			gaps,
		};
	};
}
