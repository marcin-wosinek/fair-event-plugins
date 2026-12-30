/**
 * Playwright API tests for event cash income and personally paid expenses
 * (#2272).
 *
 * Financial entries carry an optional payment source (event_cash or
 * personal_funds) and, for personal expenses, a payer name.
 * GET /fair-finance/v1/financial-entries/event-summary?event_date_id=N sums
 * them for one event date: cash income, event-cash expenses, net cash
 * movement, every expense once, and personally paid amounts by payer.
 */

import { test, expect, request } from '@playwright/test';
import { runScriptAsync } from '../../../../e2e/support/wp-cli.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

const basicAuth = ( user, password ) => ( {
	Authorization: `Basic ${ Buffer.from( `${ user }:${ password }` ).toString(
		'base64'
	) }`,
} );
const headers = basicAuth( ADMIN_USER, ADMIN_PASSWORD );

const ENTRIES = '/wp-json/fair-finance/v1/financial-entries';
const SUMMARY = `${ ENTRIES }/event-summary`;
const TOTALS = `${ ENTRIES }/totals`;
const DAY = '2031-05-16';

test.describe( 'FinancialEntry event cash', () => {
	let api;
	let postId;
	let eventDateId;
	let subscriber;
	const entryIds = [];
	const ids = {};

	const create = ( data ) =>
		api.post( ENTRIES, {
			headers,
			data: { entry_date: DAY, event_date_id: eventDateId, ...data },
		} );

	const createOk = async ( data ) => {
		const res = await create( data );
		expect( res.status() ).toBe( 201 );
		const body = await res.json();
		entryIds.push( body.id );
		return body;
	};

	const summary = async () => {
		const res = await api.get(
			`${ SUMMARY }?event_date_id=${ eventDateId }`,
			{
				headers,
			}
		);
		expect( res.ok() ).toBeTruthy();
		return res.json();
	};

	const expectFieldError = async ( res, field, message ) => {
		expect( res.status() ).toBe( 400 );
		const body = await res.json();
		expect( body.data.params[ field ] ).toBeTruthy();
		if ( message ) {
			expect( body.message ).toMatch( message );
		}
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		const suffix = `${ Date.now() }-${ Math.floor( Math.random() * 1e6 ) }`;

		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers,
			data: { title: `Event cash ${ suffix }`, status: 'publish' },
		} );
		expect( postRes.ok() ).toBeTruthy();
		postId = ( await postRes.json() ).id;
		const ensureRes = await api.post(
			'/wp-json/fair-events/v1/event-dates/ensure-for-post',
			{ headers, data: { post_id: postId } }
		);
		expect( ensureRes.ok() ).toBeTruthy();
		eventDateId = ( await ensureRes.json() ).id;

		const username = `event-cash-subscriber-${ suffix }`;
		const password = 'Event-cash-test-2272!';
		const userRes = await api.post( '/wp-json/wp/v2/users', {
			headers,
			data: {
				username,
				password,
				email: `${ username }@example.test`,
				roles: [ 'subscriber' ],
			},
		} );
		expect( userRes.ok() ).toBeTruthy();
		subscriber = {
			id: ( await userRes.json() ).id,
			headers: basicAuth( username, password ),
		};

		// €115 cash income, €20 event-cash expense, €30 personal expense.
		ids.income = (
			await createOk( {
				amount: 115,
				entry_type: 'income',
				description: 'Gate sales Friday',
				payment_source: 'event_cash',
			} )
		).id;
		ids.cash = (
			await createOk( {
				amount: 20,
				entry_type: 'cost',
				description: 'Change float top-up',
				payment_source: 'event_cash',
			} )
		).id;
		ids.personal = (
			await createOk( {
				amount: 30,
				entry_type: 'cost',
				description: 'Decorations',
				payment_source: 'personal_funds',
				payer_name: 'Anna',
			} )
		).id;
	} );

	test.afterAll( async () => {
		for ( const id of entryIds ) {
			await api.delete( `${ ENTRIES }/${ id }`, { headers } );
		}
		if ( eventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{ headers }
			);
		}
		if ( postId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{
					headers,
				}
			);
		}
		if ( subscriber ) {
			await api.delete(
				`/wp-json/wp/v2/users/${ subscriber.id }?force=true&reassign=1`,
				{ headers }
			);
		}
		await api.dispose();
	} );

	test( 'stores the source and payer and returns them', async () => {
		const res = await api.get( `${ ENTRIES }/${ ids.personal }`, {
			headers,
		} );
		const body = await res.json();
		expect( body ).toMatchObject( {
			amount: 30,
			entry_type: 'cost',
			event_date_id: eventDateId,
			payment_source: 'personal_funds',
			payer_name: 'Anna',
		} );
	} );

	test( 'sums €95 net cash movement, €50 expenses and €30 personally paid', async () => {
		expect( await summary() ).toEqual( {
			cash_income: 115,
			settled_cash_income: 0,
			event_cash_expenses: 20,
			net_cash_movement: 95,
			total_expenses: 50,
			personally_paid: 30,
			personally_paid_by_payer: [ { payer_name: 'Anna', amount: 30 } ],
			// Neither expense is a bank import or unclassified (#2398).
			bank_paid_expenses: 0,
			unclassified_expenses: 0,
		} );

		// Accounting counts every expense once.
		const totals = await (
			await api.get( `${ TOTALS }?event_date_id=${ eventDateId }`, {
				headers,
			} )
		).json();
		expect( totals.total_cost ).toBe( 50 );
		expect( totals.total_income ).toBe( 115 );
	} );

	test( 'lists only classified entries with the classified filter, independently of totals', async () => {
		const legacy = await createOk( {
			amount: 7,
			entry_type: 'cost',
			description: 'Unclassified legacy cost',
		} );
		try {
			const res = await api.get(
				`${ ENTRIES }?event_date_id=${ eventDateId }&classified=1&per_page=1`,
				{ headers }
			);
			const body = await res.json();
			expect( body.total ).toBe( 3 );
			expect( body.pages ).toBe( 3 );
			expect( body.entries ).toHaveLength( 1 );

			// Unclassified costs count in total expenses only, never as cash
			// or personally paid.
			const totals = await summary();
			expect( totals.total_expenses ).toBe( 57 );
			expect( totals.event_cash_expenses ).toBe( 20 );
			expect( totals.personally_paid ).toBe( 30 );
			expect( totals.net_cash_movement ).toBe( 95 );
			// Without bank evidence it is unclassified, never bank-paid.
			expect( totals.unclassified_expenses ).toBe( 7 );
			expect( totals.bank_paid_expenses ).toBe( 0 );
			expect( legacy.payment_source ).toBeNull();
			expect( legacy.payer_name ).toBeNull();
		} finally {
			await api.delete( `${ ENTRIES }/${ legacy.id }`, { headers } );
		}
	} );

	test( 'counts a split legacy cost once', async () => {
		const parent = await createOk( {
			amount: 40,
			entry_type: 'cost',
			description: 'Split legacy cost',
		} );
		try {
			const split = await api.post( `${ ENTRIES }/${ parent.id }/split`, {
				headers,
				data: {
					allocations: [
						{ amount: 25, event_date_id: eventDateId },
						{ amount: 15, event_date_id: eventDateId },
					],
				},
			} );
			expect( split.status() ).toBe( 201 );
			expect( ( await summary() ).total_expenses ).toBe( 90 );
		} finally {
			await api.delete( `${ ENTRIES }/${ parent.id }`, { headers } );
		}
	} );

	test( 'groups personal expenses by payer', async () => {
		const second = await createOk( {
			amount: 12.5,
			entry_type: 'cost',
			description: 'Snacks',
			payment_source: 'personal_funds',
			payer_name: 'anna ',
		} );
		const third = await createOk( {
			amount: 8,
			entry_type: 'cost',
			description: 'Tape',
			payment_source: 'personal_funds',
			payer_name: 'Bartek',
		} );
		try {
			const totals = await summary();
			expect( totals.personally_paid ).toBe( 50.5 );
			expect( totals.personally_paid_by_payer ).toEqual( [
				{ payer_name: 'Anna', amount: 42.5 },
				{ payer_name: 'Bartek', amount: 8 },
			] );
		} finally {
			await api.delete( `${ ENTRIES }/${ second.id }`, { headers } );
			await api.delete( `${ ENTRIES }/${ third.id }`, { headers } );
		}
	} );

	test( 'editing and deleting update the totals', async () => {
		const extra = await createOk( {
			amount: 10,
			entry_type: 'cost',
			description: 'Ice',
			payment_source: 'event_cash',
		} );
		expect( ( await summary() ).net_cash_movement ).toBe( 85 );

		// Moving it to personal funds: no longer a cash outflow.
		const put = await api.put( `${ ENTRIES }/${ extra.id }`, {
			headers,
			data: {
				amount: 10,
				entry_type: 'cost',
				entry_date: DAY,
				description: 'Ice',
				event_date_id: eventDateId,
				payment_source: 'personal_funds',
				payer_name: 'Bartek',
			},
		} );
		expect( put.status() ).toBe( 200 );
		let totals = await summary();
		expect( totals.net_cash_movement ).toBe( 95 );
		expect( totals.personally_paid ).toBe( 40 );
		expect( totals.total_expenses ).toBe( 60 );

		const del = await api.delete( `${ ENTRIES }/${ extra.id }`, {
			headers,
		} );
		expect( del.status() ).toBe( 200 );
		totals = await summary();
		expect( totals.total_expenses ).toBe( 50 );
		expect( totals.personally_paid ).toBe( 30 );
	} );

	test( 'keeps the source and payer when an update omits them', async () => {
		const put = await api.put( `${ ENTRIES }/${ ids.personal }`, {
			headers,
			data: {
				amount: 30,
				entry_type: 'cost',
				entry_date: '2031-05-17',
				description: 'Decorations and balloons',
				event_date_id: eventDateId,
			},
		} );
		expect( put.status() ).toBe( 200 );
		const body = await put.json();
		expect( body.payment_source ).toBe( 'personal_funds' );
		expect( body.payer_name ).toBe( 'Anna' );
		expect( body.event_date_id ).toBe( eventDateId );
		expect( body.entry_date ).toBe( '2031-05-17' );
	} );

	test( 'rejects an edit that would leave a classified entry invalid', async () => {
		// Clearing the note of a classified expense.
		await expectFieldError(
			await api.put( `${ ENTRIES }/${ ids.cash }`, {
				headers,
				data: {
					amount: 20,
					entry_type: 'cost',
					entry_date: DAY,
					description: '',
					event_date_id: eventDateId,
				},
			} ),
			'description'
		);
		// Unlinking it from the event.
		await expectFieldError(
			await api.put( `${ ENTRIES }/${ ids.cash }`, {
				headers,
				data: {
					amount: 20,
					entry_type: 'cost',
					entry_date: DAY,
					description: 'Change float top-up',
				},
			} ),
			'event_date_id'
		);
		// Turning a personal expense into income.
		await expectFieldError(
			await api.put( `${ ENTRIES }/${ ids.personal }`, {
				headers,
				data: {
					amount: 30,
					entry_type: 'income',
					entry_date: DAY,
					description: 'Decorations',
					event_date_id: eventDateId,
				},
			} ),
			'payment_source'
		);
		// The stored entry is unchanged.
		const body = await (
			await api.get( `${ ENTRIES }/${ ids.cash }`, { headers } )
		).json();
		expect( body.description ).toBe( 'Change float top-up' );
		expect( body.event_date_id ).toBe( eventDateId );
	} );

	test( 'validates new operations with field errors', async () => {
		await expectFieldError(
			await create( {
				amount: 30,
				entry_type: 'cost',
				description: 'No payer',
				payment_source: 'personal_funds',
			} ),
			'payer_name',
			/name of the person who paid/
		);
		await expectFieldError(
			await create( {
				amount: 30,
				entry_type: 'cost',
				description: 'Blank payer',
				payment_source: 'personal_funds',
				payer_name: '   ',
			} ),
			'payer_name'
		);
		await expectFieldError(
			await create( {
				amount: 20,
				entry_type: 'cost',
				description: '  ',
				payment_source: 'event_cash',
			} ),
			'description',
			/note/
		);
		await expectFieldError(
			await create( {
				amount: 20,
				entry_type: 'income',
				payment_source: 'personal_funds',
				payer_name: 'Anna',
			} ),
			'payment_source'
		);
		await expectFieldError(
			await create( {
				amount: 20,
				entry_type: 'income',
				payment_source: 'bank',
			} ),
			'payment_source'
		);
		for ( const amount of [ 0, -5, 'abc', 12.345, 100000000 ] ) {
			await expectFieldError(
				await create( {
					amount,
					entry_type: 'income',
					payment_source: 'event_cash',
				} ),
				'amount'
			);
		}
		for ( const entryDate of [ '2031-02-30', 'tomorrow' ] ) {
			await expectFieldError(
				await create( {
					amount: 5,
					entry_type: 'income',
					entry_date: entryDate,
					payment_source: 'event_cash',
				} ),
				'entry_date'
			);
		}
		await expectFieldError(
			await create( {
				amount: 5,
				entry_type: 'income',
				payment_source: 'event_cash',
				event_date_id: null,
			} ),
			'event_date_id'
		);
		await expectFieldError(
			await create( {
				amount: 5,
				entry_type: 'income',
				payment_source: 'event_cash',
				event_date_id: 999999999,
			} ),
			'event_date_id'
		);

		// None of the rejected requests created an entry.
		expect( ( await summary() ).cash_income ).toBe( 115 );
	} );

	test( 'refuses to split or match a classified entry', async () => {
		const split = await api.post( `${ ENTRIES }/${ ids.cash }/split`, {
			headers,
			data: {
				allocations: [ { amount: 10 }, { amount: 10 } ],
			},
		} );
		expect( split.status() ).toBe( 409 );
		expect( ( await split.json() ).code ).toBe( 'rest_entry_classified' );

		const match = await api.post( `${ ENTRIES }/${ ids.income }/match`, {
			headers,
			data: { transaction_id: 999999999 },
		} );
		expect( match.status() ).toBe( 409 );
		expect( ( await match.json() ).code ).toBe( 'rest_entry_classified' );
	} );

	test( 'refuses to classify a split entry', async () => {
		const parent = await createOk( {
			amount: 40,
			entry_type: 'cost',
			description: 'Split, then classified',
		} );
		try {
			const split = await api.post( `${ ENTRIES }/${ parent.id }/split`, {
				headers,
				data: {
					allocations: [
						{ amount: 25, event_date_id: eventDateId },
						{ amount: 15, event_date_id: eventDateId },
					],
				},
			} );
			expect( split.status() ).toBe( 201 );
			const put = await api.put( `${ ENTRIES }/${ parent.id }`, {
				headers,
				data: {
					amount: 40,
					entry_type: 'cost',
					entry_date: DAY,
					description: 'Split, then classified',
					event_date_id: eventDateId,
					payment_source: 'event_cash',
				},
			} );
			expect( put.status() ).toBe( 409 );
		} finally {
			await api.delete( `${ ENTRIES }/${ parent.id }`, { headers } );
		}
	} );

	test( 'returns 404 for a missing entry', async () => {
		const res = await api.put( `${ ENTRIES }/999999999`, {
			headers,
			data: {
				amount: 5,
				entry_type: 'income',
				entry_date: DAY,
				event_date_id: eventDateId,
				payment_source: 'event_cash',
			},
		} );
		expect( res.status() ).toBe( 404 );
	} );

	test( 'requires an event date for the summary', async () => {
		const res = await api.get( SUMMARY, { headers } );
		expect( res.status() ).toBe( 400 );
	} );

	test( 'keeps the summary and entries from unauthorized users', async () => {
		const anonymous = await request.newContext( { baseURL: BASE_URL } );
		try {
			const res = await anonymous.get(
				`${ SUMMARY }?event_date_id=${ eventDateId }`
			);
			expect( res.status() ).toBe( 401 );
		} finally {
			await anonymous.dispose();
		}

		const read = await api.get(
			`${ SUMMARY }?event_date_id=${ eventDateId }`,
			{ headers: subscriber.headers }
		);
		expect( read.status() ).toBe( 403 );
		expect( await read.text() ).not.toContain( 'Anna' );

		const list = await api.get(
			`${ ENTRIES }?event_date_id=${ eventDateId }&classified=1`,
			{ headers: subscriber.headers }
		);
		expect( list.status() ).toBe( 403 );

		const write = await api.post( ENTRIES, {
			headers: subscriber.headers,
			data: {
				amount: 5,
				entry_type: 'income',
				entry_date: DAY,
				event_date_id: eventDateId,
				payment_source: 'event_cash',
			},
		} );
		expect( write.status() ).toBe( 403 );

		const del = await api.delete( `${ ENTRIES }/${ ids.income }`, {
			headers: subscriber.headers,
		} );
		expect( del.status() ).toBe( 403 );
		expect( ( await summary() ).cash_income ).toBe( 115 );
	} );
} );

/**
 * Cash sales settled by a budget transfer (#2872): the sale counts once as
 * event income, only its transfer changes budgets and appears in Entries.
 */
test.describe( 'cash settlement', () => {
	test.describe.configure( { timeout: 90_000 } );

	const SALES = '/wp-json/fair-finance/v1/settled-sales';
	const BUDGETS = '/wp-json/fair-finance/v1/budgets';
	const EVENT_DATES = '/wp-json/fair-events/v1/event-dates';

	let api;
	let suffix;
	const postIds = [];
	const eventDates = [];
	const budgetIds = [];
	const entryIds = [];
	const saleIds = [];
	const archivedIds = new Set();

	const send = ( method, path, data, extra = {} ) =>
		api[ method ]( path, { headers: { ...headers, ...extra }, data } );

	const ok = async ( method, path, data ) => {
		const res = await send( method, path, data );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};

	const createEvent = async ( name ) => {
		const post = await ok( 'post', '/wp-json/wp/v2/fair_event', {
			title: `${ name } ${ suffix }`,
			status: 'publish',
		} );
		postIds.push( post.id );
		const { id } = await ok( 'post', `${ EVENT_DATES }/ensure-for-post`, {
			post_id: post.id,
		} );
		eventDates.push( id );
		return id;
	};

	const createBudget = async ( name ) => {
		const { id } = await ok( 'post', BUDGETS, {
			name: `${ name } ${ suffix }-${ budgetIds.length }`,
		} );
		budgetIds.push( id );
		return id;
	};

	const createEntry = async ( data ) => {
		const entry = await ok( 'post', ENTRIES, {
			entry_date: DAY,
			entry_type: 'income',
			...data,
		} );
		entryIds.push( entry.id );
		return entry;
	};

	const createTransfer = async ( source, target, amount, extra = {} ) => {
		const transfer = await ok( 'post', `${ ENTRIES }/transfer`, {
			amount,
			entry_date: DAY,
			source_budget_id: source,
			target_budget_id: target,
			description: 'Handed over',
			...extra,
		} );
		entryIds.push( transfer.id );
		return transfer;
	};

	/** A fresh event with a personal and an event budget. */
	const setup = async () => {
		const event = await createEvent( 'Settlement' );
		return {
			event,
			personal: await createBudget( 'Personal' ),
			target: await createBudget( 'Event' ),
		};
	};

	const saleData = ( { event, personal, target }, extra = {} ) => ( {
		event_date_id: event,
		amount: 100,
		entry_date: DAY,
		description: 'Gate sales',
		settlement: 'create',
		source_budget_id: personal,
		target_budget_id: target,
		...extra,
	} );

	const linkData = ( site, transferId, extra = {} ) => ( {
		...saleData( site ),
		settlement: 'link',
		source_budget_id: undefined,
		transfer_id: transferId,
		...extra,
	} );

	const settle = async ( data ) => {
		const res = await send( 'post', SALES, data );
		expect( res.status(), await res.text() ).toBe( 201 );
		const sale = await res.json();
		saleIds.push( sale.id );
		return sale;
	};

	const summary = ( event ) =>
		ok( 'get', `${ SUMMARY }?event_date_id=${ event }` );

	const eventResult = ( event ) =>
		ok( 'get', `${ EVENT_DATES }/${ event }/finance-summary` );

	const operations = ( event, type ) =>
		ok(
			'get',
			`${ ENTRIES }?event_date_id=${ event }&entry_type=${ type }&event_operations=1`
		);

	const balances = async ( ids ) => {
		const stats = await ok( 'get', `${ BUDGETS }/stats` );
		return ids.map( ( id ) => Number( stats[ id ]?.balance ?? 0 ) );
	};

	const getEntry = async ( id ) =>
		( await ok( 'get', `${ ENTRIES }?entry_id=${ id }` ) ).entries[ 0 ];

	const eligible = ( site, extra = {} ) =>
		ok(
			'get',
			`${ SALES }/eligible-transfers?${ new URLSearchParams( {
				event_date_id: site.event,
				amount: 100,
				target_budget_id: site.target,
				...extra,
			} ) }`
		);

	const archive = async ( id ) => {
		const [ balance ] = await balances( [ id ] );
		await ok( 'post', `${ BUDGETS }/${ id }/archive`, { balance } );
		archivedIds.add( id );
	};

	const reactivate = async ( id ) => {
		await ok( 'post', `${ BUDGETS }/${ id }/reactivate` );
		archivedIds.delete( id );
	};

	/** Everything a refused change must leave alone. */
	const snapshot = async ( site, transferIds = [] ) => {
		const [ budgets, totals, sales, transfers, listed ] = await Promise.all(
			[
				balances( [ site.personal, site.target ] ),
				summary( site.event ),
				operations( site.event, 'income' ),
				Promise.all( transferIds.map( getEntry ) ),
				ok( 'get', `${ ENTRIES }?budget_id=${ site.target }` ),
			]
		);
		return {
			balances: budgets,
			summary: totals,
			sales,
			transfers,
			listed: listed.total,
		};
	};

	const expectUnchanged = async ( site, transferIds, change, expected ) => {
		const before = await snapshot( site, transferIds );
		const res = await change();
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( expected.status );
		if ( expected.code ) {
			expect( body.code ).toBe( expected.code );
		}
		expect( await snapshot( site, transferIds ) ).toEqual( before );
		return body;
	};

	const CONFLICT = { status: 409, code: 'rest_transfer_settles_sale' };
	const ARCHIVED = { status: 409, code: 'rest_budget_archived' };
	const NOT_ELIGIBLE = { status: 409, code: 'rest_transfer_not_eligible' };

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		suffix = `${ Date.now() }-${ Math.floor( Math.random() * 1e6 ) }`;
	} );

	/** Delete in small batches: fast, without flooding the site. */
	const removeAll = async ( ids, path ) => {
		for ( let i = 0; i < ids.length; i += 4 ) {
			await Promise.all(
				ids
					.slice( i, i + 4 )
					.map( ( id ) => send( 'delete', path( id ) ) )
			);
		}
	};

	test.afterAll( async () => {
		test.setTimeout( 90_000 );
		for ( const id of archivedIds ) {
			await reactivate( id );
		}
		await removeAll( saleIds, ( id ) => `${ SALES }/${ id }` );
		await removeAll( entryIds, ( id ) => `${ ENTRIES }/${ id }` );
		await removeAll( budgetIds, ( id ) => `${ BUDGETS }/${ id }` );
		await removeAll( eventDates, ( id ) => `${ EVENT_DATES }/${ id }` );
		await removeAll(
			postIds,
			( id ) => `/wp-json/wp/v2/fair_event/${ id }?force=true`
		);
		await api.dispose();
	} );

	test( 'a created settlement counts the sale once and moves the money between budgets', async () => {
		const site = await setup();
		// What an upgraded site already has: ordinary cash income and an
		// unrelated transfer.
		const ordinary = await createEntry( {
			amount: 40,
			event_date_id: site.event,
			payment_source: 'event_cash',
		} );
		const unrelated = await createTransfer( site.personal, site.target, 7 );
		expect( await summary( site.event ) ).toMatchObject( {
			cash_income: 40,
			settled_cash_income: 0,
			net_cash_movement: 40,
			total_expenses: 0,
		} );
		const resultBefore = await eventResult( site.event );
		expect( await balances( [ site.personal, site.target ] ) ).toEqual( [
			-7, 7,
		] );

		const sale = await settle( saleData( site ) );
		expect( sale ).toMatchObject( {
			kind: 'settled_sale',
			amount: 100,
			entry_type: 'income',
			payment_source: 'event_cash',
			event_date_id: site.event,
			settlement: {
				origin: 'created',
				amount: 100,
				entry_date: DAY,
				source_budget: { id: site.personal, is_active: true },
				target_budget: { id: site.target, is_active: true },
			},
		} );

		// Event: €100 more sales and net result, no cash left behind.
		expect( await summary( site.event ) ).toMatchObject( {
			cash_income: 140,
			settled_cash_income: 100,
			net_cash_movement: 40,
			total_expenses: 0,
		} );
		const result = await eventResult( site.event );
		expect( result.sales.cash ).toBe( 140 );
		expect( result.sales.total - resultBefore.sales.total ).toBe( 100 );
		expect( result.net_result - resultBefore.net_result ).toBe( 100 );
		expect( result.cash ).toEqual( { settled: 100, net_movement: 40 } );

		// Budgets: −€100 / +€100.
		expect( await balances( [ site.personal, site.target ] ) ).toEqual( [
			-107, 107,
		] );

		// Entries has the transfer only; the event tab has the sale only.
		const { transfer_id: transferId } = sale.settlement;
		const transfer = await getEntry( transferId );
		expect( transfer ).toMatchObject( {
			entry_type: 'transfer',
			amount: 100,
			settled_sale: { id: sale.id, event_date_id: site.event },
		} );
		expect( ( await getEntry( unrelated.id ) ).settled_sale ).toBeNull();
		const listed = await ok(
			'get',
			`${ ENTRIES }?per_page=100&date_from=${ DAY }&date_to=${ DAY }`
		);
		expect(
			listed.entries
				.filter( ( { amount } ) => 100 === amount )
				.filter(
					( { id, settled_sale: link } ) =>
						id === transferId || link?.id === sale.id
				)
				.map( ( { id } ) => id )
		).toEqual( [ transferId ] );

		const incomes = await operations( site.event, 'income' );
		expect( incomes.total ).toBe( 2 );
		expect( incomes.entries.map( ( { id } ) => id ).sort() ).toEqual(
			[ sale.id, ordinary.id ].sort()
		);
		expect( ( await operations( site.event, 'cost' ) ).total ).toBe( 0 );
	} );

	test( 'linking an existing transfer changes no balance and never rewrites it', async () => {
		const site = await setup();
		const transfer = await createTransfer(
			site.personal,
			site.target,
			100,
			{
				event_date_id: site.event,
				tag: 'handover',
			}
		);
		const before = await balances( [ site.personal, site.target ] );
		const { settled_sale: unlinked, ...stored } = await getEntry(
			transfer.id
		);
		expect( unlinked ).toBeNull();

		const offered = await eligible( site );
		expect( offered.transfers.map( ( t ) => t.transfer_id ) ).toEqual( [
			transfer.id,
		] );

		const sale = await settle( linkData( site, transfer.id ) );
		expect( sale.settlement ).toMatchObject( {
			origin: 'existing',
			transfer_id: transfer.id,
		} );
		expect( await balances( [ site.personal, site.target ] ) ).toEqual(
			before
		);
		const { settled_sale: link, ...after } = await getEntry( transfer.id );
		expect( link.id ).toBe( sale.id );
		expect( after ).toEqual( stored );

		// Its legs, assigned to this event, add neither expense nor income.
		expect( await summary( site.event ) ).toMatchObject( {
			cash_income: 100,
			net_cash_movement: 0,
			total_expenses: 0,
		} );
		expect( ( await operations( site.event, 'cost' ) ).total ).toBe( 0 );

		// Linked once only.
		expect( ( await eligible( site ) ).total ).toBe( 0 );
		expect( ( await eligible( site, { sale_id: sale.id } ) ).total ).toBe(
			1
		);
		await expectUnchanged(
			site,
			[ transfer.id ],
			() => send( 'post', SALES, linkData( site, transfer.id ) ),
			{ status: 409, code: 'rest_transfer_already_linked' }
		);
	} );

	test( 'two simultaneous links of one transfer leave exactly one sale', async () => {
		const site = await setup();
		const transfer = await createTransfer(
			site.personal,
			site.target,
			100
		);
		const responses = await Promise.all(
			[ 1, 2, 3 ].map( () =>
				send( 'post', SALES, linkData( site, transfer.id ) )
			)
		);
		for ( const res of responses ) {
			if ( 201 === res.status() ) {
				saleIds.push( ( await res.json() ).id );
			}
		}
		expect(
			responses.filter( ( res ) => 201 === res.status() )
		).toHaveLength( 1 );
		expect( ( await summary( site.event ) ).cash_income ).toBe( 100 );
	} );

	test( 'refuses transfers that do not match, and lists the eligible ones in pages', async () => {
		const site = await setup();
		const otherEvent = await createEvent( 'Other settlement' );
		const mismatched = [
			await createTransfer( site.personal, site.target, 100.01 ),
			await createTransfer( site.target, site.personal, 100 ),
			await createTransfer( site.personal, site.target, 100, {
				event_date_id: otherEvent,
			} ),
			await createTransfer( site.personal, site.target, 100, {
				event_url: 'https://example.com/another-event',
			} ),
		];
		const income = await createEntry( {
			amount: 100,
			budget_id: site.target,
		} );
		expect( ( await eligible( site ) ).total ).toBe( 0 );
		for ( const { id } of [ ...mismatched, income, { id: 999999999 } ] ) {
			await expectUnchanged(
				site,
				[],
				() => send( 'post', SALES, linkData( site, id ) ),
				NOT_ELIGIBLE
			);
		}

		for ( let i = 0; i < 3; i++ ) {
			await createTransfer( site.personal, site.target, 100 );
		}
		const pages = await Promise.all(
			[ 1, 2 ].map( ( page ) => eligible( site, { per_page: 2, page } ) )
		);
		expect( pages[ 0 ] ).toMatchObject( { total: 3, pages: 2 } );
		expect(
			new Set(
				pages.flatMap( ( { transfers } ) =>
					transfers.map( ( t ) => t.transfer_id )
				)
			).size
		).toBe( 3 );
	} );

	test( 'validates new settlements and keeps them from unauthorized users', async () => {
		const site = await setup();
		for ( const [ data, field ] of [
			[ { amount: 0 }, 'amount' ],
			[ { amount: 12.345 }, 'amount' ],
			[ { entry_date: '2031-02-30' }, 'entry_date' ],
			[ { event_date_id: 999999999 }, 'event_date_id' ],
			[ { source_budget_id: undefined }, 'source_budget_id' ],
			[ { source_budget_id: site.target }, 'target_budget_id' ],
			[ { settlement: 'gift' }, 'settlement' ],
			[ { settlement: 'link' }, 'transfer_id' ],
		] ) {
			const res = await send( 'post', SALES, saleData( site, data ) );
			const body = await res.json();
			expect( res.status(), field ).toBe( 400 );
			expect( body.data.params[ field ] ).toBeTruthy();
		}
		const missing = await send(
			'post',
			SALES,
			saleData( site, { source_budget_id: 999999999 } )
		);
		expect( missing.status() ).toBe( 400 );
		expect( ( await summary( site.event ) ).cash_income ).toBe( 0 );

		const sale = await settle( saleData( site ) );
		const username = `settlement-subscriber-${ suffix }`;
		const password = 'Settlement-test-2872!';
		const user = await ok( 'post', '/wp-json/wp/v2/users', {
			username,
			password,
			email: `${ username }@example.test`,
			roles: [ 'subscriber' ],
		} );
		try {
			const lookup = `${ SALES }/eligible-transfers?event_date_id=${ site.event }&amount=100&target_budget_id=${ site.target }`;
			for ( const [ auth, status ] of [
				[ {}, 401 ],
				[ basicAuth( username, password ), 403 ],
			] ) {
				for ( const [ method, path, data ] of [
					[ 'post', SALES, saleData( site ) ],
					[ 'put', `${ SALES }/${ sale.id }`, saleData( site ) ],
					[ 'delete', `${ SALES }/${ sale.id }` ],
					[ 'get', lookup ],
				] ) {
					const res = await api[ method ]( path, {
						headers: auth,
						data,
					} );
					expect( res.status(), `${ method } ${ path }` ).toBe(
						status
					);
				}
			}
		} finally {
			await send(
				'delete',
				`/wp-json/wp/v2/users/${ user.id }?force=true&reassign=1`
			);
		}
		expect( ( await summary( site.event ) ).cash_income ).toBe( 100 );
	} );

	test( 'correcting and deleting a created settlement keeps its transfer in step', async () => {
		const site = await setup();
		const other = await createBudget( 'Other person' );
		const all = [ site.personal, other, site.target ];
		const sale = await settle( saleData( site ) );
		const transferId = sale.settlement.transfer_id;

		const corrected = await ok( 'put', `${ SALES }/${ sale.id }`, {
			...saleData( site ),
			amount: 80.5,
			entry_date: '2031-05-17',
			description: 'Recounted',
			source_budget_id: other,
		} );
		expect( corrected ).toMatchObject( {
			id: sale.id,
			amount: 80.5,
			settlement: {
				origin: 'created',
				transfer_id: transferId,
				amount: 80.5,
				entry_date: '2031-05-17',
				description: 'Recounted',
				source_budget: { id: other },
			},
		} );
		expect( await balances( all ) ).toEqual( [ 0, -80.5, 80.5 ] );
		expect( await summary( site.event ) ).toMatchObject( {
			cash_income: 80.5,
			net_cash_movement: 0,
		} );

		const deleted = await ok( 'delete', `${ SALES }/${ sale.id }` );
		expect( deleted ).toMatchObject( { transfer_deleted: true } );
		expect( await balances( all ) ).toEqual( [ 0, 0, 0 ] );
		expect( await getEntry( transferId ) ).toBeUndefined();
		expect( ( await summary( site.event ) ).cash_income ).toBe( 0 );
		const again = await send( 'delete', `${ SALES }/${ sale.id }` );
		expect( again.status() ).toBe( 404 );
		expect( ( await again.json() ).code ).toBe(
			'rest_settled_sale_not_found'
		);
	} );

	test( 'correcting a linked settlement needs a matching transfer, and deleting it releases the transfer', async () => {
		const site = await setup();
		const first = await createTransfer( site.personal, site.target, 100 );
		const second = await createTransfer( site.personal, site.target, 60 );
		const ids = [ first.id, second.id ];
		const sale = await settle( linkData( site, first.id ) );
		const path = `${ SALES }/${ sale.id }`;

		// A new amount without a transfer for it.
		await expectUnchanged(
			site,
			ids,
			() =>
				send( 'put', path, linkData( site, first.id, { amount: 60 } ) ),
			NOT_ELIGIBLE
		);
		// Its date and note don't depend on the transfer.
		await ok(
			'put',
			path,
			linkData( site, first.id, { description: 'Door' } )
		);
		expect( ( await getEntry( first.id ) ).description ).toBe(
			'Handed over'
		);

		const before = await balances( [ site.personal, site.target ] );
		const moved = await ok(
			'put',
			path,
			linkData( site, second.id, { amount: 60 } )
		);
		expect( moved.settlement ).toMatchObject( {
			origin: 'existing',
			transfer_id: second.id,
		} );
		expect( await balances( [ site.personal, site.target ] ) ).toEqual(
			before
		);
		expect( ( await getEntry( first.id ) ).settled_sale ).toBeNull();

		const deleted = await ok( 'delete', path );
		expect( deleted.transfer_deleted ).toBe( false );
		expect( await balances( [ site.personal, site.target ] ) ).toEqual(
			before
		);
		expect( ( await getEntry( second.id ) ).settled_sale ).toBeNull();
		expect( ( await eligible( site ) ).total ).toBe( 1 );
	} );

	test( 'a correction can switch between a created and an existing transfer', async () => {
		const site = await setup();
		const pair = [ site.personal, site.target ];
		const existing = await createTransfer( ...pair, 100 );
		const sale = await settle( saleData( site ) );
		expect( await balances( pair ) ).toEqual( [ -200, 200 ] );

		// Naming its own transfer keeps it the sale's own.
		const same = await ok(
			'put',
			`${ SALES }/${ sale.id }`,
			linkData( site, sale.settlement.transfer_id )
		);
		expect( same.settlement.origin ).toBe( 'created' );

		await ok(
			'put',
			`${ SALES }/${ sale.id }`,
			linkData( site, existing.id )
		);
		expect( await balances( pair ) ).toEqual( [ -100, 100 ] );
		expect( await getEntry( sale.settlement.transfer_id ) ).toBeUndefined();

		await ok( 'put', `${ SALES }/${ sale.id }`, saleData( site ) );
		expect( await balances( pair ) ).toEqual( [ -200, 200 ] );
		expect( ( await getEntry( existing.id ) ).settled_sale ).toBeNull();
	} );

	test( 'converts ordinary cash income atomically', async () => {
		const site = await setup();
		const income = await createEntry( {
			amount: 100,
			event_date_id: site.event,
			payment_source: 'event_cash',
			description: 'Gate sales',
			tag: 'gate',
		} );
		const replaces = { replaces_entry_id: income.id };

		// Linking would lose the tag; a failed write loses nothing.
		const existing = await createTransfer(
			site.personal,
			site.target,
			100
		);
		await expectUnchanged(
			site,
			[ income.id, existing.id ],
			() =>
				send( 'post', SALES, linkData( site, existing.id, replaces ) ),
			{ status: 409, code: 'rest_entry_has_links' }
		);
		await expectUnchanged(
			site,
			[ income.id ],
			() =>
				send( 'post', SALES, saleData( site, replaces ), {
					'X-Fair-E2E-Settled-Sale-Fault': '1',
				} ),
			{ status: 500 }
		);

		const sale = await settle( saleData( site, replaces ) );
		expect( await getEntry( income.id ) ).toBeUndefined();
		expect( ( await getEntry( sale.settlement.transfer_id ) ).tag ).toBe(
			'gate'
		);
		expect( await summary( site.event ) ).toMatchObject( {
			cash_income: 100,
			settled_cash_income: 100,
			net_cash_movement: 0,
		} );
	} );

	test( 'a sale converted after its participant was deleted stays without one', async () => {
		const site = await setup();
		const person = await ok(
			'post',
			'/wp-json/fair-audience/v1/participants',
			{ name: 'Synthetic', email: `settled-${ suffix }@example.test` }
		);
		const income = await createEntry( {
			amount: 100,
			event_date_id: site.event,
			payment_source: 'event_cash',
		} );
		const cleanup = ( action, input ) =>
			runScriptAsync(
				'participant-cleanup.php',
				'E2E_PARTICIPANT_CLEANUP',
				[ action, JSON.stringify( input ) ]
			);
		const stored = async ( id ) =>
			( await cleanup( 'state', { entries: [ id ] } ) ).entries[ 0 ];
		// Only older entries that aren't transfers name a participant.
		await cleanup( 'raw', [
			{
				kind: 'entries',
				id: income.id,
				participant_id: person.id,
				state: 'linked',
			},
		] );

		await ok(
			'delete',
			`/wp-json/fair-audience/v1/participants/${ person.id }`
		);
		const cleared = {
			participant_id: null,
			participant_link_state: 'cleared',
			amount: '100.00',
		};
		expect( await stored( income.id ) ).toMatchObject( cleared );

		const sale = await settle(
			saleData( site, { replaces_entry_id: income.id } )
		);
		expect( await stored( sale.settlement.transfer_id ) ).toMatchObject(
			cleared
		);
	} );

	test( 'refuses to convert anything but unlinked cash income of the event', async () => {
		const site = await setup();
		const otherEvent = await createEvent( 'Conversion' );
		const locked = await createBudget( 'Closed' );
		const cash = { amount: 100, payment_source: 'event_cash' };
		const unclassified = await createEntry( {
			amount: 100,
			event_date_id: site.event,
		} );
		const elsewhere = await createEntry( {
			...cash,
			event_date_id: otherEvent,
		} );
		const inArchived = await createEntry( {
			...cash,
			event_date_id: site.event,
			budget_id: locked,
		} );
		await archive( locked );

		for ( const [ entry, expected ] of [
			[
				unclassified,
				{ status: 409, code: 'rest_entry_not_cash_income' },
			],
			[ elsewhere, { status: 409, code: 'rest_entry_not_cash_income' } ],
			[ inArchived, ARCHIVED ],
			[
				{ id: 999999999 },
				{ status: 404, code: 'rest_entry_not_found' },
			],
		] ) {
			await expectUnchanged(
				site,
				[ entry.id ],
				() =>
					send(
						'post',
						SALES,
						saleData( site, { replaces_entry_id: entry.id } )
					),
				expected
			);
		}
	} );

	test( 'failed writes roll back the sale and its transfer together', async () => {
		const site = await setup();
		const fault = { 'X-Fair-E2E-Settled-Sale-Fault': '1' };
		const failed = { status: 500, code: 'rest_settled_sale_failed' };
		await expectUnchanged(
			site,
			[],
			() => send( 'post', SALES, saleData( site ), fault ),
			failed
		);

		const sale = await settle( saleData( site ) );
		const ids = [ sale.settlement.transfer_id ];
		const path = `${ SALES }/${ sale.id }`;
		await expectUnchanged(
			site,
			ids,
			() => send( 'put', path, saleData( site, { amount: 90 } ), fault ),
			failed
		);
		await expectUnchanged(
			site,
			ids,
			() => send( 'delete', path, undefined, fault ),
			failed
		);
	} );

	test( 'direct changes to a linked transfer are sent to the event; notes and tags stay editable', async () => {
		const site = await setup();
		const other = await createBudget( 'Other' );
		const otherEvent = await createEvent( 'Reassign' );
		const existing = await createTransfer(
			site.personal,
			site.target,
			100
		);
		const linked = await settle( linkData( site, existing.id ) );
		const created = await settle( saleData( site ) );

		for ( const { settlement } of [ linked, created ] ) {
			const id = settlement.transfer_id;
			const { children } = await getEntry( id );
			const leg = children.find( ( { entry_type: t } ) => 'cost' === t );
			const transfer = {
				amount: 100,
				entry_date: DAY,
				source_budget_id: site.personal,
				target_budget_id: site.target,
			};
			const legData = {
				amount: 100,
				entry_type: 'cost',
				entry_date: DAY,
				budget_id: site.personal,
				event_date_id: leg.event_date_id,
			};
			const allocations = children.map( ( child ) => ( {
				id: child.id,
				amount: 50,
			} ) );
			for ( const [ method, path, data ] of [
				[ 'put', `transfer/${ id }`, { ...transfer, amount: 90 } ],
				[
					'put',
					`transfer/${ id }`,
					{ ...transfer, entry_date: '2031-05-18' },
				],
				[
					'put',
					`transfer/${ id }`,
					{ ...transfer, source_budget_id: other },
				],
				[
					'put',
					`transfer/${ id }`,
					{ ...transfer, event_date_id: otherEvent },
				],
				[ 'put', `${ id }`, { ...legData, entry_type: 'income' } ],
				[ 'put', `${ leg.id }`, { ...legData, amount: 90 } ],
				[ 'put', `${ leg.id }`, { ...legData, budget_id: other } ],
				[ 'put', `${ id }/split`, { allocations } ],
				[ 'delete', `${ id }/split` ],
				[ 'delete', `${ leg.id }` ],
				[ 'delete', `${ id }` ],
			] ) {
				await expectUnchanged(
					site,
					[ id ],
					() => send( method, `${ ENTRIES }/${ path }`, data ),
					CONFLICT
				);
			}

			const noted = await ok( 'put', `${ ENTRIES }/transfer/${ id }`, {
				...transfer,
				description: 'Counted by two people',
				tag: 'counted',
			} );
			expect( noted ).toMatchObject( {
				description: 'Counted by two people',
				tag: 'counted',
			} );
		}

		// A note rewritten in Fair Finance survives a correction of the sale.
		const corrected = await ok(
			'put',
			`${ SALES }/${ created.id }`,
			saleData( site, { description: 'Gate sales, corrected' } )
		);
		expect( corrected.settlement.description ).toBe(
			'Counted by two people'
		);

		await expectUnchanged(
			site,
			[ existing.id ],
			() => send( 'delete', `${ BUDGETS }/${ site.target }` ),
			{ status: 409, code: 'rest_budget_settles_sales' }
		);
	} );

	for ( const [ name, pick ] of [
		[ 'source', ( site ) => [ site.personal ] ],
		[ 'destination', ( site ) => [ site.target ] ],
		[
			'source and destination',
			( site ) => [ site.personal, site.target ],
		],
	] ) {
		test( `keeps settled sales when the ${ name } is archived`, async () => {
			const site = await setup();
			const spare = await createBudget( 'Spare' );
			const history = await createTransfer(
				site.personal,
				site.target,
				100
			);
			const existing = await createTransfer(
				site.personal,
				site.target,
				100
			);
			const created = await settle( saleData( site ) );
			const linked = await settle( linkData( site, existing.id ) );
			const transferId = created.settlement.transfer_id;
			const ids = [ transferId, existing.id, history.id ];
			const before = await snapshot( site );

			const archived = pick( site );
			for ( const id of archived ) {
				await archive( id );
			}

			// History, links and totals stay as they were.
			const after = await snapshot( site );
			expect( after.summary ).toEqual( before.summary );
			expect( after.balances ).toEqual( before.balances );
			expect(
				after.sales.entries.map( ( { id, settlement } ) => [
					id,
					settlement.transfer_id,
				] )
			).toEqual(
				before.sales.entries.map( ( { id, settlement } ) => [
					id,
					settlement.transfer_id,
				] )
			);

			// No new transfer, and no correction that changes one.
			const path = `${ SALES }/${ created.id }`;
			for ( const change of [
				() => send( 'post', SALES, saleData( site ) ),
				() => send( 'put', path, saleData( site, { amount: 90 } ) ),
				() =>
					send(
						'put',
						path,
						saleData( site, {
							[ archived.includes( site.personal )
								? 'source_budget_id'
								: 'target_budget_id' ]: spare,
						} )
					),
				// Also when only the active side would change.
				() =>
					send(
						'put',
						path,
						saleData( site, {
							[ archived.includes( site.personal )
								? 'target_budget_id'
								: 'source_budget_id' ]: spare,
						} )
					),
				() => send( 'put', path, linkData( site, history.id ) ),
				() => send( 'delete', path ),
			] ) {
				const body = await expectUnchanged(
					site,
					ids,
					change,
					ARCHIVED
				);
				expect( body.message ).toMatch( /Reactivate (it|them) first/ );
			}

			// The note changes no balance.
			await ok(
				'put',
				path,
				saleData( site, { description: 'Note only' } )
			);

			// Linking and releasing historical transfers changes no balance.
			const extra = await settle( linkData( site, history.id ) );
			expect( await balances( [ site.personal, site.target ] ) ).toEqual(
				before.balances
			);
			await ok( 'delete', `${ SALES }/${ extra.id }` );
			await ok( 'delete', `${ SALES }/${ linked.id }` );
			expect( await balances( [ site.personal, site.target ] ) ).toEqual(
				before.balances
			);

			// The refused correction works once reactivated.
			for ( const id of archived ) {
				await reactivate( id );
			}
			await ok( 'put', path, saleData( site, { amount: 90 } ) );
			expect( await balances( [ site.personal, site.target ] ) ).toEqual(
				[ -290, 290 ]
			);
			await ok( 'delete', path );
		} );
	}

	test( 'transfers made by archiving a budget are neither offered nor accepted', async () => {
		const site = await setup();
		await createEntry( { amount: 100, budget_id: site.personal } );
		const res = await ok(
			'post',
			`${ BUDGETS }/${ site.personal }/archive`,
			{
				balance: 100,
				target_budget_id: site.target,
			}
		);
		archivedIds.add( site.personal );
		entryIds.push( res.transfer_id );

		expect( ( await eligible( site ) ).total ).toBe( 0 );
		await expectUnchanged(
			site,
			[ res.transfer_id ],
			() => send( 'post', SALES, linkData( site, res.transfer_id ) ),
			NOT_ELIGIBLE
		);
	} );

	test( 'deleting the event leaves the transfer as an ordinary one', async () => {
		const site = await setup();
		const sale = await settle( saleData( site ) );
		const id = sale.settlement.transfer_id;
		entryIds.push( id );
		const before = await balances( [ site.personal, site.target ] );

		await ok( 'delete', `${ EVENT_DATES }/${ site.event }` );
		expect( await balances( [ site.personal, site.target ] ) ).toEqual(
			before
		);
		expect( ( await getEntry( id ) ).settled_sale ).toBeNull();
		await ok( 'delete', `${ ENTRIES }/${ id }` );
	} );
} );
