/**
 * Playwright API tests for creating a transfer between budgets (#1802):
 *   POST /fair-finance/v1/financial-entries/transfer
 *
 * Sends the payload the Create Transfer dialog on Fair Audience's Fee Detail
 * sends: with a description, and with the description left out when the
 * field is empty. Also covers who may create a transfer and that both sides
 * must be different budgets.
 *
 * Two budgets are created through the admin REST API; they and the transfers
 * are removed at the end of the suite.
 */

import { test, expect, request } from '@playwright/test';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const TRANSFER_ROUTE = '/wp-json/fair-finance/v1/financial-entries/transfer';

test.describe( 'FinancialEntryController: creating a transfer', () => {
	let api;
	let sourceBudgetId;
	let targetBudgetId;
	const entryIds = [];

	const createBudget = async ( name ) => {
		const res = await api.post( '/wp-json/fair-finance/v1/budgets', {
			headers: adminHeaders,
			data: { name },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return ( await res.json() ).id;
	};

	/** The dialog's payload; `overrides` adds or replaces fields. */
	const transferPayload = ( overrides = {} ) => ( {
		amount: 25,
		entry_date: '2026-10-12',
		source_budget_id: sourceBudgetId,
		target_budget_id: targetBudgetId,
		participant_id: 101,
		...overrides,
	} );

	const postTransfer = ( data, headers = adminHeaders ) =>
		api.post( TRANSFER_ROUTE, { headers, data } );

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		const stamp = Date.now();
		sourceBudgetId = await createBudget( `Transfer Source ${ stamp }` );
		targetBudgetId = await createBudget( `Transfer Target ${ stamp }` );
	} );

	test.afterAll( async () => {
		for ( const id of entryIds ) {
			await api.delete(
				`/wp-json/fair-finance/v1/financial-entries/${ id }`,
				{ headers: adminHeaders }
			);
		}
		for ( const id of [ sourceBudgetId, targetBudgetId ] ) {
			if ( id ) {
				await api.delete( `/wp-json/fair-finance/v1/budgets/${ id }`, {
					headers: adminHeaders,
				} );
			}
		}
		await api.dispose();
	} );

	test( 'only an administrator can create a transfer', async () => {
		const anonymous = await postTransfer( transferPayload(), {} );
		expect( anonymous.status() ).toBe( 401 );
	} );

	test( 'a transfer with a description moves the amount from the source to the target budget', async () => {
		const res = await postTransfer(
			transferPayload( { description: 'Membership 2026 — Ada Example' } )
		);
		expect( res.status(), await res.text() ).toBe( 201 );

		const entry = await res.json();
		entryIds.push( entry.id );
		expect( entry.entry_type ).toBe( 'transfer' );
		expect( Number( entry.amount ) ).toBe( 25 );
		expect( entry.description ).toBe( 'Membership 2026 — Ada Example' );
		expect( Number( entry.participant_id ) ).toBe( 101 );

		const side = ( type ) =>
			entry.children.find( ( child ) => child.entry_type === type );
		expect( entry.children ).toHaveLength( 2 );
		expect( Number( side( 'cost' ).budget_id ) ).toBe( sourceBudgetId );
		expect( Number( side( 'income' ).budget_id ) ).toBe( targetBudgetId );
		expect( Number( side( 'cost' ).amount ) ).toBe( 25 );
		expect( Number( side( 'income' ).amount ) ).toBe( 25 );
	} );

	test( 'a transfer without a description is created', async () => {
		const res = await postTransfer( transferPayload() );
		expect( res.status(), await res.text() ).toBe( 201 );

		const entry = await res.json();
		entryIds.push( entry.id );
		expect( entry.entry_type ).toBe( 'transfer' );
		expect( entry.description || '' ).toBe( '' );
		expect( entry.children ).toHaveLength( 2 );
	} );

	test( 'the same budget on both sides is rejected', async () => {
		const res = await postTransfer(
			transferPayload( { target_budget_id: sourceBudgetId } )
		);
		expect( res.status() ).toBe( 400 );
		expect( ( await res.json() ).code ).toBe( 'rest_same_budget' );
	} );
} );

/**
 * Creation metadata (#2447): who created a transfer and when. The server
 * records the authenticated user and the UTC instant on create, keeps both
 * through edits (including accounting-date changes), ignores any creation
 * fields in submitted data, and returns the creator's current display name
 * and a site-local creation time. A deleted creator reads back as unknown.
 *
 * The site timezone is set to Europe/Madrid for the suite and restored.
 */
test.describe( 'FinancialEntryController: transfer creation metadata', () => {
	const ENTRIES_ROUTE = '/wp-json/fair-finance/v1/financial-entries';
	const SITE_TIMEZONE = 'Europe/Madrid';
	const PASSWORD = 'Transfer-creator-2447!';

	let api;
	let sourceBudgetId;
	let targetBudgetId;
	let originalTimezone;
	const entryIds = [];
	const userIds = [];

	const basicAuth = ( user, password ) => ( {
		Authorization:
			'Basic ' +
			Buffer.from( `${ user }:${ password }` ).toString( 'base64' ),
	} );

	const adminRequest = async ( method, path, data ) => {
		const res = await api[ method ]( path, {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};

	/** A synthetic administrator; returns its ID, headers and display name. */
	const createAdministrator = async ( label ) => {
		const username = `transfer-${ label }-${ Date.now() }`;
		const name = `Synthetic ${ label } admin`;
		const user = await adminRequest( 'post', '/wp-json/wp/v2/users', {
			username,
			password: PASSWORD,
			email: `${ username }@example.test`,
			name,
			roles: [ 'administrator' ],
		} );
		userIds.push( user.id );
		return {
			id: user.id,
			name,
			headers: basicAuth( username, PASSWORD ),
		};
	};

	const deleteUser = ( id ) =>
		api.delete( `/wp-json/wp/v2/users/${ id }?force=true&reassign=1`, {
			headers: adminHeaders,
		} );

	const payload = ( overrides = {} ) => ( {
		amount: 40,
		entry_date: '2026-01-15',
		source_budget_id: sourceBudgetId,
		target_budget_id: targetBudgetId,
		description: 'Synthetic creation-metadata transfer',
		...overrides,
	} );

	/** Forged creation fields a client might try to submit. */
	const FORGED = {
		created_by: 1,
		created_by_name: 'Forged Name',
		created_at: '2001-01-01 00:00:00',
		created_at_local: '2001-01-01 01:00:00',
	};

	/** "Y-m-d H:i:s" UTC string → epoch ms. */
	const utcMs = ( value ) => Date.parse( `${ value.replace( ' ', 'T' ) }Z` );

	/** Format a UTC "Y-m-d H:i:s" as naive wall-clock time in a timezone. */
	const toZone = ( value, timeZone ) => {
		const parts = Object.fromEntries(
			new Intl.DateTimeFormat( 'en-CA', {
				timeZone,
				hourCycle: 'h23',
				year: 'numeric',
				month: '2-digit',
				day: '2-digit',
				hour: '2-digit',
				minute: '2-digit',
				second: '2-digit',
			} )
				.formatToParts( new Date( utcMs( value ) ) )
				.map( ( part ) => [ part.type, part.value ] )
		);
		return `${ parts.year }-${ parts.month }-${ parts.day } ${ parts.hour }:${ parts.minute }:${ parts.second }`;
	};

	const budgetCost = async ( budgetId ) => {
		const totals = await adminRequest(
			'get',
			`${ ENTRIES_ROUTE }/totals?budget_id=${ budgetId }`
		);
		return Number( totals.total_cost );
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		const settings = await adminRequest( 'get', '/wp-json/wp/v2/settings' );
		originalTimezone = settings.timezone;
		await adminRequest( 'post', '/wp-json/wp/v2/settings', {
			timezone: SITE_TIMEZONE,
		} );
		const stamp = Date.now();
		sourceBudgetId = (
			await adminRequest( 'post', '/wp-json/fair-finance/v1/budgets', {
				name: `Creator Source ${ stamp }`,
			} )
		).id;
		targetBudgetId = (
			await adminRequest( 'post', '/wp-json/fair-finance/v1/budgets', {
				name: `Creator Target ${ stamp }`,
			} )
		).id;
	} );

	test.afterAll( async () => {
		for ( const id of entryIds ) {
			await api.delete( `${ ENTRIES_ROUTE }/${ id }`, {
				headers: adminHeaders,
			} );
		}
		for ( const id of [ sourceBudgetId, targetBudgetId ] ) {
			if ( id ) {
				await api.delete( `/wp-json/fair-finance/v1/budgets/${ id }`, {
					headers: adminHeaders,
				} );
			}
		}
		for ( const id of userIds ) {
			await deleteUser( id );
		}
		await api.post( '/wp-json/wp/v2/settings', {
			headers: adminHeaders,
			data: { timezone: originalTimezone ?? '' },
		} );
		await api.dispose();
	} );

	test( 'the creator and creation time are recorded by the server and kept through edits by another administrator', async () => {
		const creator = await createAdministrator( 'creator' );
		const editor = await createAdministrator( 'editor' );
		const costBefore = await budgetCost( sourceBudgetId );

		const startedAt = Date.now();
		const created = await api.post( TRANSFER_ROUTE, {
			headers: creator.headers,
			data: payload( FORGED ),
		} );
		expect( created.status(), await created.text() ).toBe( 201 );
		const entry = await created.json();
		entryIds.push( entry.id );

		// Server-derived: the authenticated creator and the actual instant,
		// not the forged values or the past accounting date.
		expect( Number( entry.created_by ) ).toBe( creator.id );
		expect( entry.created_by_name ).toBe( creator.name );
		expect( entry.entry_date ).toBe( '2026-01-15' );
		expect(
			Math.abs( utcMs( entry.created_at ) - startedAt )
		).toBeLessThan( 120000 );
		expect( entry.created_at_local ).toBe(
			toZone( entry.created_at, SITE_TIMEZONE )
		);
		expect( entry.created_at_local ).not.toBe( entry.created_at );

		// Another administrator moves the accounting date and forges again.
		const updated = await api.put( `${ TRANSFER_ROUTE }/${ entry.id }`, {
			headers: editor.headers,
			data: payload( {
				...FORGED,
				created_by: editor.id,
				entry_date: '2025-12-31',
			} ),
		} );
		expect( updated.status(), await updated.text() ).toBe( 200 );
		const afterEdit = await updated.json();
		expect( afterEdit.entry_date ).toBe( '2025-12-31' );
		expect( Number( afterEdit.created_by ) ).toBe( creator.id );
		expect( afterEdit.created_by_name ).toBe( creator.name );
		expect( afterEdit.created_at ).toBe( entry.created_at );
		expect( afterEdit.created_at_local ).toBe( entry.created_at_local );

		// Subsequent reads: the entries list and the budget-filtered list,
		// where the transfer arrives as the parent of its cost allocation.
		const list = await adminRequest(
			'get',
			`${ ENTRIES_ROUTE }?entry_type=transfer&per_page=100`
		);
		const listed = list.entries.find(
			( row ) => Number( row.id ) === entry.id
		);
		expect( listed.created_by_name ).toBe( creator.name );
		expect( listed.created_at ).toBe( entry.created_at );

		const filtered = await adminRequest(
			'get',
			`${ ENTRIES_ROUTE }?budget_id=${ sourceBudgetId }&per_page=100`
		);
		const allocation = filtered.entries.find(
			( row ) => Number( row.parent_entry_id ) === entry.id
		);
		expect( allocation.parent.created_by_name ).toBe( creator.name );
		expect( allocation.parent.created_at ).toBe( entry.created_at );
		expect( allocation.parent.created_at_local ).toBe(
			entry.created_at_local
		);

		// The transfer counts once against the source budget.
		expect( await budgetCost( sourceBudgetId ) ).toBeCloseTo(
			costBefore + 40,
			2
		);
	} );

	test( 'a transfer whose creator was deleted keeps its creation time and shows no creator', async () => {
		const creator = await createAdministrator( 'departed' );
		const created = await api.post( TRANSFER_ROUTE, {
			headers: creator.headers,
			data: payload(),
		} );
		expect( created.status(), await created.text() ).toBe( 201 );
		const entry = await created.json();
		entryIds.push( entry.id );

		const deleted = await deleteUser( creator.id );
		expect( deleted.ok(), await deleted.text() ).toBeTruthy();

		const list = await adminRequest(
			'get',
			`${ ENTRIES_ROUTE }?entry_type=transfer&per_page=100`
		);
		const listed = list.entries.find(
			( row ) => Number( row.id ) === entry.id
		);
		expect( Number( listed.created_by ) ).toBe( creator.id );
		expect( listed.created_by_name ).toBeNull();
		expect( listed.created_at ).toBe( entry.created_at );
		expect( listed.created_at_local ).toBe( entry.created_at_local );

		// An edit by the remaining administrator keeps that state.
		const updated = await adminRequest(
			'put',
			`${ TRANSFER_ROUTE }/${ entry.id }`,
			payload( { amount: 41 } )
		);
		expect( Number( updated.created_by ) ).toBe( creator.id );
		expect( updated.created_by_name ).toBeNull();
		expect( updated.created_at ).toBe( entry.created_at );
	} );
} );

/**
 * Editing a transfer (#2479): the Edit Transfer dialog sends one amount and
 * both budgets. The server updates the existing cost and income legs in
 * place, so their IDs survive, both carry the same positive amount, and any
 * optional detail the request leaves out (tag, event link, participant,
 * description) keeps its stored value. A site without Fair Events sends no
 * event fields at all.
 */
test.describe( 'FinancialEntryController: editing a transfer', () => {
	const ENTRIES_ROUTE = '/wp-json/fair-finance/v1/financial-entries';
	const EVENT_URL = 'https://example.test/events/scholarship-gala';

	let api;
	let sourceBudgetId;
	let targetBudgetId;
	let otherBudgetId;
	const entryIds = [];

	const adminRequest = async ( method, path, data ) => {
		const res = await api[ method ]( path, {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};

	const legs = ( entry ) => ( {
		cost: entry.children.find( ( child ) => child.entry_type === 'cost' ),
		income: entry.children.find(
			( child ) => child.entry_type === 'income'
		),
	} );

	/** A saved transfer with every optional detail filled in. */
	const createDetailedTransfer = async () => {
		const entry = await adminRequest( 'post', TRANSFER_ROUTE, {
			amount: 60,
			entry_date: '2026-11-20',
			source_budget_id: sourceBudgetId,
			target_budget_id: targetBudgetId,
			description: 'Scholarship top-up',
			event_url: EVENT_URL,
			participant_id: 101,
			tag: 'Scholarships',
		} );
		entryIds.push( entry.id );
		return entry;
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		const stamp = Date.now();
		const budget = async ( name ) =>
			(
				await adminRequest(
					'post',
					'/wp-json/fair-finance/v1/budgets',
					{
						name: `${ name } ${ stamp }`,
					}
				)
			).id;
		sourceBudgetId = await budget( 'Edit Source' );
		targetBudgetId = await budget( 'Edit Target' );
		otherBudgetId = await budget( 'Edit Other' );
	} );

	test.afterAll( async () => {
		for ( const id of entryIds ) {
			await api.delete( `${ ENTRIES_ROUTE }/${ id }`, {
				headers: adminHeaders,
			} );
		}
		for ( const id of [ sourceBudgetId, targetBudgetId, otherBudgetId ] ) {
			if ( id ) {
				await api.delete( `/wp-json/fair-finance/v1/budgets/${ id }`, {
					headers: adminHeaders,
				} );
			}
		}
		await api.dispose();
	} );

	test( 'an amount change updates both legs in place and keeps details the dialog leaves out', async () => {
		const entry = await createDetailedTransfer();
		const before = legs( entry );

		// The payload of an older caller on a site without Fair Events: no
		// event fields and no tag.
		const updated = await adminRequest(
			'put',
			`${ TRANSFER_ROUTE }/${ entry.id }`,
			{
				amount: 75,
				entry_date: '2026-11-20',
				source_budget_id: sourceBudgetId,
				target_budget_id: targetBudgetId,
				description: 'Scholarship top-up',
				participant_id: 101,
			}
		);

		expect( Number( updated.amount ) ).toBe( 75 );
		expect( updated.tag ).toBe( 'Scholarships' );
		expect( Number( updated.participant_id ) ).toBe( 101 );
		expect( updated.children ).toHaveLength( 2 );

		const after = legs( updated );
		for ( const side of [ 'cost', 'income' ] ) {
			expect( after[ side ].id ).toBe( before[ side ].id );
			expect( Number( after[ side ].amount ) ).toBe( 75 );
			expect( after[ side ].event_url ).toBe( EVENT_URL );
			expect( after[ side ].tag ).toBe( 'Scholarships' );
			expect( after[ side ].description ).toBe( 'Scholarship top-up' );
			expect( after[ side ].entry_date ).toBe( '2026-11-20' );
		}
		expect( Number( after.cost.budget_id ) ).toBe( sourceBudgetId );
		expect( Number( after.income.budget_id ) ).toBe( targetBudgetId );

		// A later read returns the same legs.
		const focused = await adminRequest(
			'get',
			`${ ENTRIES_ROUTE }?entry_id=${ before.income.id }`
		);
		const leg = focused.entries.find(
			( row ) => Number( row.id ) === Number( before.income.id )
		);
		expect( Number( leg.amount ) ).toBe( 75 );
		expect( leg.parent.entry_type ).toBe( 'transfer' );
		expect( Number( leg.parent.amount ) ).toBe( 75 );
	} );

	test( 'details the user edits are saved, and a cleared event link is removed', async () => {
		const entry = await createDetailedTransfer();
		const before = legs( entry );

		const updated = await adminRequest(
			'put',
			`${ TRANSFER_ROUTE }/${ entry.id }`,
			{
				amount: 60,
				entry_date: '2026-11-21',
				source_budget_id: otherBudgetId,
				target_budget_id: targetBudgetId,
				description: 'Scholarship top-up, corrected',
				event_url: null,
				event_date_id: null,
				participant_id: null,
			}
		);

		expect( updated.entry_date ).toBe( '2026-11-21' );
		expect( updated.description ).toBe( 'Scholarship top-up, corrected' );
		expect( updated.participant_id ).toBeNull();
		expect( updated.tag ).toBe( 'Scholarships' );

		const after = legs( updated );
		expect( after.cost.id ).toBe( before.cost.id );
		expect( after.income.id ).toBe( before.income.id );
		expect( Number( after.cost.budget_id ) ).toBe( otherBudgetId );
		for ( const side of [ 'cost', 'income' ] ) {
			expect( Number( after[ side ].amount ) ).toBe( 60 );
			expect( after[ side ].event_url ).toBeNull();
			expect( after[ side ].entry_date ).toBe( '2026-11-21' );
			expect( after[ side ].description ).toBe(
				'Scholarship top-up, corrected'
			);
		}
	} );
} );

test.describe( 'FinancialEntryController: tagging a transfer (#2478)', () => {
	const ENTRIES_ROUTE = '/wp-json/fair-finance/v1/financial-entries';
	// A date range no other spec uses keeps the totals and lists isolated.
	const DATE = '2033-03-15';
	const RANGE = `date_from=${ DATE }&date_to=${ DATE }`;

	let api;
	let sourceBudgetId;
	let targetBudgetId;
	let stamp;
	const entryIds = [];

	const adminRequest = async ( method, path, data ) => {
		const res = await api[ method ]( path, {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};

	const createEntry = async ( data ) => {
		const entry = await adminRequest( 'post', ENTRIES_ROUTE, {
			entry_date: DATE,
			...data,
		} );
		entryIds.push( entry.id );
		return { ...entry, id: Number( entry.id ) };
	};

	const createTransfer = async ( extra = {} ) => {
		const entry = await adminRequest( 'post', TRANSFER_ROUTE, {
			amount: 30,
			entry_date: DATE,
			source_budget_id: sourceBudgetId,
			target_budget_id: targetBudgetId,
			description: `Tagged transfer ${ stamp }`,
			...extra,
		} );
		entryIds.push( entry.id );
		return { ...entry, id: Number( entry.id ) };
	};

	const updateTransfer = ( id, extra ) =>
		adminRequest( 'put', `${ TRANSFER_ROUTE }/${ id }`, {
			amount: 30,
			entry_date: DATE,
			source_budget_id: sourceBudgetId,
			target_budget_id: targetBudgetId,
			description: `Tagged transfer ${ stamp }`,
			...extra,
		} );

	// IDs listed by the Entries list for the given extra query.
	const listedIds = async ( query ) => {
		const body = await adminRequest(
			'get',
			`${ ENTRIES_ROUTE }?${ RANGE }&per_page=100&${ query }`
		);
		const ids = body.entries.map( ( row ) => Number( row.id ) );
		expect( body.total ).toBe( ids.length );
		return ids;
	};

	const tagQuery = ( tag ) => `tag=${ encodeURIComponent( tag ) }`;

	// Everything a tag change must leave untouched.
	const accountingSnapshot = async ( transferId ) => {
		const stats = await adminRequest(
			'get',
			'/wp-json/fair-finance/v1/budgets/stats'
		);
		const totals = await adminRequest(
			'get',
			`${ ENTRIES_ROUTE }/totals?${ RANGE }`
		);
		const [ transfer ] = (
			await adminRequest(
				'get',
				`${ ENTRIES_ROUTE }?entry_id=${ transferId }`
			)
		).entries;
		return {
			source: stats[ sourceBudgetId ],
			target: stats[ targetBudgetId ],
			totals,
			amount: Number( transfer.amount ),
			legs: transfer.children
				.map( ( child ) => ( {
					id: Number( child.id ),
					type: child.entry_type,
					amount: Number( child.amount ),
					budget: Number( child.budget_id ),
				} ) )
				.sort( ( a, b ) => a.id - b.id ),
		};
	};

	const savedTags = ( entry ) => [
		entry.tag,
		...entry.children.map( ( child ) => child.tag ),
	];

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		stamp = Date.now().toString( 36 );
		const budget = async ( name ) =>
			(
				await adminRequest(
					'post',
					'/wp-json/fair-finance/v1/budgets',
					{ name: `${ name } ${ stamp }` }
				)
			).id;
		sourceBudgetId = await budget( 'Tag Source' );
		targetBudgetId = await budget( 'Tag Target' );
	} );

	test.afterAll( async () => {
		for ( const id of entryIds ) {
			await api.delete( `${ ENTRIES_ROUTE }/${ id }`, {
				headers: adminHeaders,
			} );
		}
		for ( const id of [ sourceBudgetId, targetBudgetId ] ) {
			if ( id ) {
				await api.delete( `/wp-json/fair-finance/v1/budgets/${ id }`, {
					headers: adminHeaders,
				} );
			}
		}
		await api.dispose();
	} );

	test( 'an untagged transfer is tagged, retagged and cleared, listed once and with unchanged accounting', async () => {
		const venue = `Venue ${ stamp }`;
		const sound = `Sound ${ stamp }`;
		const ordinary = await createEntry( {
			amount: 12,
			entry_type: 'cost',
			description: `Hall deposit ${ stamp }`,
			tag: venue,
		} );

		// Created without a tag, as by an older caller.
		const transfer = await createTransfer();
		expect( savedTags( transfer ) ).toEqual( [ null, null, null ] );
		const legIds = transfer.children.map( ( child ) => Number( child.id ) );
		const baseline = await accountingSnapshot( transfer.id );

		// "No tag" lists the transfer once, by its parent.
		expect(
			( await listedIds( 'tag=none' ) ).filter( ( id ) =>
				[ transfer.id, ...legIds ].includes( id )
			)
		).toEqual( [ transfer.id ] );

		// Tag it: the parent and both legs carry the tag.
		let updated = await updateTransfer( transfer.id, { tag: venue } );
		expect( savedTags( updated ) ).toEqual( [ venue, venue, venue ] );
		expect( ( await listedIds( tagQuery( venue ) ) ).sort() ).toEqual(
			[ ordinary.id, transfer.id ].sort()
		);
		expect( await listedIds( 'tag=none' ) ).not.toContain( transfer.id );
		expect( await accountingSnapshot( transfer.id ) ).toEqual( baseline );

		// A caller that omits the tag keeps it.
		updated = await adminRequest(
			'put',
			`${ TRANSFER_ROUTE }/${ transfer.id }`,
			{
				amount: 30,
				entry_date: DATE,
				source_budget_id: sourceBudgetId,
				target_budget_id: targetBudgetId,
			}
		);
		expect( savedTags( updated ) ).toEqual( [ venue, venue, venue ] );

		// Replace it.
		updated = await updateTransfer( transfer.id, { tag: sound } );
		expect( savedTags( updated ) ).toEqual( [ sound, sound, sound ] );
		expect( await listedIds( tagQuery( venue ) ) ).toEqual( [
			ordinary.id,
		] );
		expect( await listedIds( tagQuery( sound ) ) ).toEqual( [
			transfer.id,
		] );
		expect( await accountingSnapshot( transfer.id ) ).toEqual( baseline );

		// A budget-scoped view lists the matching leg, not the parent.
		const costLeg = updated.children.find(
			( child ) => child.entry_type === 'cost'
		);
		expect(
			await listedIds(
				`budget_id=${ sourceBudgetId }&${ tagQuery( sound ) }`
			)
		).toEqual( [ Number( costLeg.id ) ] );
		expect(
			await listedIds( `budget_id=${ sourceBudgetId }&tag=none` )
		).toEqual( [] );

		// Clear it with an explicit null.
		updated = await updateTransfer( transfer.id, { tag: null } );
		expect( savedTags( updated ) ).toEqual( [ null, null, null ] );
		expect( await listedIds( tagQuery( sound ) ) ).toEqual( [] );
		expect(
			( await listedIds( 'tag=none' ) ).filter( ( id ) =>
				[ transfer.id, ...legIds ].includes( id )
			)
		).toEqual( [ transfer.id ] );
		expect(
			await listedIds( `budget_id=${ targetBudgetId }&tag=none` )
		).toEqual( [
			Number(
				updated.children.find(
					( child ) => child.entry_type === 'income'
				).id
			),
		] );
		expect( await accountingSnapshot( transfer.id ) ).toEqual( baseline );
	} );

	test( 'the tag chart counts only income and expenses, never transfers', async () => {
		const shared = `Chart shared ${ stamp }`;
		const transferOnly = `Chart transfer only ${ stamp }`;
		await createEntry( {
			amount: 50,
			entry_type: 'income',
			description: `Ticket sales ${ stamp }`,
			tag: shared,
		} );
		await createEntry( {
			amount: 20,
			entry_type: 'cost',
			description: `Flyers ${ stamp }`,
			tag: shared,
		} );
		const chartBefore = await adminRequest(
			'get',
			`${ ENTRIES_ROUTE }/totals-by-tag`
		);

		await createTransfer( { tag: shared } );
		await createTransfer( { tag: transferOnly } );
		await createTransfer();

		const chart = await adminRequest(
			'get',
			`${ ENTRIES_ROUTE }/totals-by-tag`
		);
		expect( chart[ shared ] ).toMatchObject( {
			total_income: 50,
			total_cost: 20,
			income_count: 1,
			cost_count: 1,
			total_count: 2,
			balance: 30,
		} );
		expect( chart ).not.toHaveProperty( transferOnly );
		// An untagged transfer does not join the untagged bucket either.
		expect( chart.untagged ).toEqual( chartBefore.untagged );

		// The transfer-only tag is still offered as a suggestion.
		expect(
			await adminRequest( 'get', `${ ENTRIES_ROUTE }/tags` )
		).toContain( transferOnly );
	} );
} );
