/**
 * Playwright API tests for archiving budgets (#2884):
 *   POST /fair-finance/v1/budgets/{id}/archive
 *   POST /fair-finance/v1/budgets/{id}/reactivate
 *
 * Covers who may archive, keeping or transferring a positive, negative or zero
 * balance, a stale confirmation, invalid targets, rollback when a write after
 * the transfer fails, and that no entry change can alter an archived budget's
 * balance until it is reactivated. Refusals compare every affected row, not
 * only the response.
 *
 * The failing write comes from e2e/mu-plugins/fair-e2e-budget-archive.php.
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

const BUDGETS = '/wp-json/fair-finance/v1/budgets';
const ENTRIES = '/wp-json/fair-finance/v1/financial-entries';
const DATE = '2034-05-06';

// Each refusal compares all affected rows before and after, over many requests.
test.describe.configure( { timeout: 90_000 } );

let api;
const budgetIds = [];
const entryIds = [];

const send = ( method, path, data, headers = adminHeaders ) =>
	api[ method ]( path, { headers, data } );

const ok = async ( method, path, data ) => {
	const res = await send( method, path, data );
	expect( res.ok(), await res.text() ).toBeTruthy();
	return res.json();
};

const createBudget = async ( name ) => {
	const budget = await ok( 'post', BUDGETS, {
		name: `${ name } ${ Date.now() }-${ budgetIds.length }`,
	} );
	budgetIds.push( budget.id );
	return budget;
};

const createEntry = async ( budgetId, amount, type = 'income', extra = {} ) => {
	const entry = await ok( 'post', ENTRIES, {
		amount,
		entry_type: type,
		entry_date: DATE,
		description: 'Archive spec entry',
		budget_id: budgetId,
		...extra,
	} );
	entryIds.push( entry.id );
	return entry;
};

const createTransfer = async ( source, target, amount ) => {
	const entry = await ok( 'post', `${ ENTRIES }/transfer`, {
		amount,
		entry_date: DATE,
		source_budget_id: source,
		target_budget_id: target,
		description: 'Archive spec transfer',
	} );
	entryIds.push( entry.id );
	return entry;
};

const stats = async ( id ) =>
	( await ok( 'get', `${ BUDGETS }/stats` ) )[ id ] ?? {
		balance: 0,
		total_count: 0,
	};

const balance = async ( id ) => Number( ( await stats( id ) ).balance );

const archive = ( id, confirmed, target ) =>
	send( 'post', `${ BUDGETS }/${ id }/archive`, {
		balance: confirmed,
		...( target ? { target_budget_id: target } : {} ),
	} );

/** Archive with the current balance, keeping it unless a target is given. */
const archiveNow = async ( id, target ) => {
	const res = await archive( id, await balance( id ), target );
	expect( res.status(), await res.text() ).toBe( 200 );
	const body = await res.json();
	if ( body.transfer_id ) {
		entryIds.push( body.transfer_id );
	}
	return body;
};

const reactivate = ( id ) => ok( 'post', `${ BUDGETS }/${ id }/reactivate` );

const getEntry = async ( id ) =>
	( await ok( 'get', `${ ENTRIES }?entry_id=${ id }` ) ).entries[ 0 ];

/** Everything a refused change must leave alone, read in one round trip. */
const snapshot = async ( ids, entries = [] ) => {
	const [ allStats, budgets, budgetEntries, rows ] = await Promise.all( [
		ok( 'get', `${ BUDGETS }/stats` ),
		Promise.all( ids.map( ( id ) => ok( 'get', `${ BUDGETS }/${ id }` ) ) ),
		Promise.all(
			ids.map( ( id ) =>
				ok( 'get', `${ ENTRIES }?budget_id=${ id }&per_page=100` )
			)
		),
		Promise.all( entries.map( getEntry ) ),
	] );
	return {
		budgets: Object.fromEntries(
			ids.map( ( id, i ) => [
				id,
				[ budgets[ i ], allStats[ id ], budgetEntries[ i ].entries ],
			] )
		),
		entries: rows,
	};
};

/** Send a change that must be refused, naming the budget, and change nothing. */
const expectRefused = async ( { change, budgets, entries, names } ) => {
	const before = await snapshot( budgets, entries );
	const res = await change();
	const body = await res.json();
	expect( res.status(), JSON.stringify( body ) ).toBe( 409 );
	expect( body.code ).toBe( 'rest_budget_archived' );
	for ( const name of names ) {
		expect( body.message ).toContain( name );
	}
	expect( body.message ).toMatch( /Reactivate (it|them) first/ );
	expect( await snapshot( budgets, entries ) ).toEqual( before );
	return body;
};

test.beforeAll( async () => {
	api = await request.newContext( { baseURL: BASE_URL } );
} );

test.afterAll( async () => {
	// An archived budget refuses to lose entries, so reactivate first.
	for ( const id of budgetIds ) {
		await send( 'post', `${ BUDGETS }/${ id }/reactivate` );
	}
	for ( const id of entryIds ) {
		await send( 'delete', `${ ENTRIES }/${ id }` );
	}
	for ( const id of budgetIds ) {
		await send( 'delete', `${ BUDGETS }/${ id }` );
	}
	await api.dispose();
} );

test.describe( 'BudgetController: archiving a budget', () => {
	test( 'only an administrator can archive or reactivate', async () => {
		const budget = await createBudget( 'Permissions' );
		const username = `archive-subscriber-${ Date.now() }`;
		const password = 'Archive-test-2884!';
		const user = await ok( 'post', '/wp-json/wp/v2/users', {
			username,
			password,
			email: `${ username }@example.test`,
			roles: [ 'subscriber' ],
		} );
		const subscriber = {
			Authorization:
				'Basic ' +
				Buffer.from( `${ username }:${ password }` ).toString(
					'base64'
				),
		};

		try {
			for ( const action of [ 'archive', 'reactivate' ] ) {
				const path = `${ BUDGETS }/${ budget.id }/${ action }`;
				const data = { balance: 0 };
				expect(
					( await send( 'post', path, data, {} ) ).status()
				).toBe( 401 );
				expect(
					( await send( 'post', path, data, subscriber ) ).status()
				).toBe( 403 );
			}
		} finally {
			await send(
				'delete',
				`/wp-json/wp/v2/users/${ user.id }?force=true&reassign=1`
			);
		}

		expect(
			( await ok( 'get', `${ BUDGETS }/${ budget.id }` ) ).is_active
		).toBe( true );
	} );

	test( 'a new budget is active; keeping the balance archives it with its history', async () => {
		const budget = await createBudget( 'Keep' );
		expect( budget.is_active ).toBe( true );
		const entry = await createEntry( budget.id, 80.1 );
		await createEntry( budget.id, 30.05, 'cost' );
		const before = await snapshot( [ budget.id ] );

		const result = await archiveNow( budget.id );
		expect( result.transfer_id ).toBeNull();
		expect( result.budget.is_active ).toBe( false );

		// Same entries and totals, still readable.
		const after = await snapshot( [ budget.id ] );
		expect( after.budgets[ budget.id ][ 1 ] ).toEqual(
			before.budgets[ budget.id ][ 1 ]
		);
		expect( after.budgets[ budget.id ][ 2 ] ).toEqual(
			before.budgets[ budget.id ][ 2 ]
		);
		expect( ( await getEntry( entry.id ) ).budget_id ).toBe( budget.id );

		// Listed for reporting, left out of new choices.
		const ids = async ( query ) =>
			( await ok( 'get', `${ BUDGETS }${ query }` ) ).map(
				( { id } ) => id
			);
		expect( await ids( '' ) ).toContain( budget.id );
		expect( await ids( '?active_only=true' ) ).not.toContain( budget.id );

		const again = await archive( budget.id, 50.05 );
		expect( again.status() ).toBe( 409 );
		expect( ( await again.json() ).code ).toBe(
			'rest_budget_already_archived'
		);
	} );

	for ( const [ label, type, source ] of [
		[ 'surplus moves to the target', 'income', 'archived' ],
		[ 'deficit is covered by the target', 'cost', 'target' ],
	] ) {
		test( `a ${ label } and the transfer stays identifiable`, async () => {
			const budget = await createBudget( 'Balance' );
			const target = await createBudget( 'Receiver' );
			// 0.1 + 0.2 checks that cents, not floats, are compared.
			await createEntry( budget.id, 0.1, type );
			await createEntry( budget.id, 0.2, type );
			const sign = type === 'income' ? 1 : -1;
			expect( await balance( budget.id ) ).toBeCloseTo( sign * 0.3, 5 );

			const { transfer_id: transferId } = await archiveNow(
				budget.id,
				target.id
			);

			expect( await balance( budget.id ) ).toBeCloseTo( 0, 5 );
			expect( await balance( target.id ) ).toBeCloseTo( sign * 0.3, 5 );

			const transfer = await getEntry( transferId );
			expect( transfer.entry_type ).toBe( 'transfer' );
			expect( Number( transfer.amount ) ).toBe( 0.3 );
			expect( transfer.archive_budget_id ).toBe( budget.id );
			expect( transfer.description ).toContain( budget.name );
			const leg = ( kind ) =>
				transfer.children.find( ( c ) => c.entry_type === kind )
					.budget_id;
			const [ from, to ] =
				source === 'archived'
					? [ budget.id, target.id ]
					: [ target.id, budget.id ];
			expect( leg( 'cost' ) ).toBe( from );
			expect( leg( 'income' ) ).toBe( to );

			// Reactivating reverses nothing, and editing the note keeps the marker.
			await reactivate( budget.id );
			expect( await balance( budget.id ) ).toBeCloseTo( 0, 5 );
			const edited = await ok(
				'put',
				`${ ENTRIES }/transfer/${ transferId }`,
				{
					amount: 0.3,
					entry_date: transfer.entry_date,
					source_budget_id: from,
					target_budget_id: to,
					description: 'Renamed note',
				}
			);
			expect( edited.description ).toBe( 'Renamed note' );
			expect( edited.archive_budget_id ).toBe( budget.id );
		} );
	}

	test( 'a zero balance creates no transfer even with a target', async () => {
		const budget = await createBudget( 'Zero' );
		const target = await createBudget( 'Zero receiver' );
		await createEntry( budget.id, 25 );
		await createEntry( budget.id, 25, 'cost' );

		const result = await archiveNow( budget.id, target.id );
		expect( result.transfer_id ).toBeNull();
		expect( result.budget.is_active ).toBe( false );
		expect( ( await stats( target.id ) ).total_count ).toBe( 0 );
	} );

	test( 'a balance that changed needs a new confirmation', async () => {
		const budget = await createBudget( 'Stale' );
		const target = await createBudget( 'Stale receiver' );
		await createEntry( budget.id, 100 );
		await createEntry( budget.id, 15, 'cost' );
		const before = await snapshot( [ budget.id, target.id ] );

		const stale = await archive( budget.id, 100, target.id );
		expect( stale.status() ).toBe( 409 );
		const body = await stale.json();
		expect( body.code ).toBe( 'rest_budget_balance_changed' );
		expect( body.data.balance ).toBe( 85 );
		expect( await snapshot( [ budget.id, target.id ] ) ).toEqual( before );

		const confirmed = await archive(
			budget.id,
			body.data.balance,
			target.id
		);
		expect( confirmed.status() ).toBe( 200 );
		entryIds.push( ( await confirmed.json() ).transfer_id );
		expect( await balance( target.id ) ).toBe( 85 );
	} );

	test( 'an invalid target leaves the budget active', async () => {
		const budget = await createBudget( 'Targets' );
		const inactive = await createBudget( 'Inactive target' );
		await createEntry( budget.id, 40 );
		await archiveNow( inactive.id );
		const before = await snapshot( [ budget.id, inactive.id ] );

		for ( const [ target, status, code ] of [
			[ budget.id, 400, 'rest_same_budget' ],
			[ 999999999, 400, 'rest_invalid_target_budget' ],
			[ inactive.id, 409, 'rest_budget_archived' ],
		] ) {
			const res = await archive( budget.id, 40, target );
			expect( res.status() ).toBe( status );
			expect( ( await res.json() ).code ).toBe( code );
		}
		expect( await snapshot( [ budget.id, inactive.id ] ) ).toEqual(
			before
		);

		for ( const action of [ 'archive', 'reactivate' ] ) {
			const missing = await send(
				'post',
				`${ BUDGETS }/999999999/${ action }`,
				{ balance: 0 }
			);
			expect( missing.status() ).toBe( 404 );
		}
		const unconfirmed = await send(
			'post',
			`${ BUDGETS }/${ budget.id }/archive`,
			{}
		);
		expect( unconfirmed.status() ).toBe( 400 );
	} );

	test( 'a failure after the transfer rolls the transfer back too', async () => {
		const budget = await createBudget( 'Rollback' );
		const target = await createBudget( 'Rollback receiver' );
		await createEntry( budget.id, 60 );
		const before = await snapshot( [ budget.id, target.id ] );

		const res = await send(
			'post',
			`${ BUDGETS }/${ budget.id }/archive`,
			{ balance: 60, target_budget_id: target.id },
			{ ...adminHeaders, 'X-Fair-E2E-Archive-Fault': '1' }
		);
		expect( res.status() ).toBe( 500 );
		expect( await snapshot( [ budget.id, target.id ] ) ).toEqual( before );

		// The same request succeeds once the fault is gone.
		await archiveNow( budget.id, target.id );
		expect( await balance( target.id ) ).toBe( 60 );
	} );

	test( 'an archived budget can be deleted, keeping its entries unbudgeted', async () => {
		const budget = await createBudget( 'Delete archived' );
		const entry = await createEntry( budget.id, 12 );
		await archiveNow( budget.id );

		await ok( 'delete', `${ BUDGETS }/${ budget.id }` );
		budgetIds.splice( budgetIds.indexOf( budget.id ), 1 );
		expect( ( await getEntry( entry.id ) ).budget_id ).toBeNull();
	} );
} );

test.describe( 'FinancialEntryController: entries of an archived budget', () => {
	const entryPayload = ( entry, changes = {} ) => ( {
		amount: entry.amount,
		entry_type: entry.entry_type,
		entry_date: entry.entry_date,
		description: entry.description,
		budget_id: entry.budget_id,
		tag: entry.tag,
		...changes,
	} );

	test( 'balance changes are refused, notes and tags are saved, and reactivation allows both', async () => {
		const budget = await createBudget( 'Protected' );
		const other = await createBudget( 'Other' );
		const entry = await createEntry( budget.id, 70 );
		const outside = await createEntry( other.id, 9 );
		await archiveNow( budget.id );

		const path = `${ ENTRIES }/${ entry.id }`;
		const outsidePath = `${ ENTRIES }/${ outside.id }`;
		const changes = {
			create: () =>
				send( 'post', ENTRIES, {
					amount: 5,
					entry_type: 'cost',
					entry_date: DATE,
					budget_id: budget.id,
				} ),
			amount: () =>
				send( 'put', path, entryPayload( entry, { amount: 71 } ) ),
			type: () =>
				send(
					'put',
					path,
					entryPayload( entry, { entry_type: 'cost' } )
				),
			'move out': () =>
				send(
					'put',
					path,
					entryPayload( entry, { budget_id: other.id } )
				),
			'clear budget': () =>
				send( 'put', path, entryPayload( entry, { budget_id: null } ) ),
			'move in': () =>
				send(
					'put',
					outsidePath,
					entryPayload( outside, { budget_id: budget.id } )
				),
			delete: () => send( 'delete', path ),
		};
		for ( const [ name, change ] of Object.entries( changes ) ) {
			await test.step( name, () =>
				expectRefused( {
					change,
					budgets: [ budget.id, other.id ],
					entries: [ entry.id, outside.id ],
					names: [ budget.name ],
				} )
			);
		}

		const noted = await ok(
			'put',
			path,
			entryPayload( entry, {
				description: 'Corrected note',
				tag: 'archive-spec',
			} )
		);
		expect( noted.description ).toBe( 'Corrected note' );
		expect( noted.tag ).toBe( 'archive-spec' );
		expect( await balance( budget.id ) ).toBe( 70 );

		await reactivate( budget.id );
		const changed = await changes.amount();
		expect( changed.status() ).toBe( 200 );
		expect( await balance( budget.id ) ).toBe( 71 );
		expect( ( await changes.delete() ).status() ).toBe( 200 );
		expect( await balance( budget.id ) ).toBe( 0 );
	} );

	test( 'splitting, resplitting and unsplitting respect an archived budget', async () => {
		const budget = await createBudget( 'Split archived' );
		const other = await createBudget( 'Split other' );
		const plain = await createEntry( null, 50 );
		const split = await createEntry( null, 30 );
		const allocation = ( budgetId, amount, extra = {} ) => ( {
			budget_id: budgetId,
			amount,
			description: 'Part',
			...extra,
		} );
		const { children } = await ok(
			'post',
			`${ ENTRIES }/${ split.id }/split`,
			{
				allocations: [
					allocation( budget.id, 10 ),
					allocation( other.id, 20 ),
				],
			}
		);
		await archiveNow( budget.id );

		const splitPath = `${ ENTRIES }/${ split.id }/split`;
		const [ first, second ] = children;
		const resplit = ( a, b, extra = {} ) =>
			send( 'put', splitPath, {
				allocations: [
					allocation( first.budget_id, a, {
						id: first.id,
						...extra,
					} ),
					allocation( second.budget_id, b, { id: second.id } ),
				],
			} );
		const changes = {
			'split into it': () =>
				send( 'post', `${ ENTRIES }/${ plain.id }/split`, {
					allocations: [
						allocation( budget.id, 25 ),
						allocation( other.id, 25 ),
					],
				} ),
			'change amounts': () => resplit( 12, 18 ),
			// Same total for the budget, but its entry is replaced by two.
			'replace the allocation': () =>
				send( 'put', splitPath, {
					allocations: [
						allocation( budget.id, 4 ),
						allocation( budget.id, 6 ),
						allocation( other.id, 20, { id: second.id } ),
					],
				} ),
			unsplit: () => send( 'delete', splitPath ),
			'delete the allocation': () =>
				send( 'delete', `${ ENTRIES }/${ first.id }` ),
		};
		for ( const [ name, change ] of Object.entries( changes ) ) {
			await test.step( name, () =>
				expectRefused( {
					change,
					budgets: [ budget.id, other.id ],
					entries: [ plain.id, split.id ],
					names: [ budget.name ],
				} )
			);
		}

		const noted = await resplit( 10, 20, { tag: 'archive-spec' } );
		expect( noted.status(), await noted.text() ).toBe( 200 );

		await reactivate( budget.id );
		expect( ( await resplit( 12, 18 ) ).status() ).toBe( 200 );
		expect( await balance( budget.id ) ).toBe( 12 );
		expect( ( await changes.unsplit() ).status() ).toBe( 200 );
		expect( await balance( budget.id ) ).toBe( 0 );
	} );

	test( 'a correction after reactivation is offered for transfer again', async () => {
		const budget = await createBudget( 'Correction' );
		const target = await createBudget( 'Correction receiver' );
		const entry = await createEntry( budget.id, 100 );
		await archiveNow( budget.id, target.id );

		await reactivate( budget.id );
		await ok(
			'put',
			`${ ENTRIES }/${ entry.id }`,
			entryPayload( entry, { amount: 130 } )
		);
		expect( await balance( budget.id ) ).toBe( 30 );

		const second = await archiveNow( budget.id, target.id );
		expect(
			Number( ( await getEntry( second.transfer_id ) ).amount )
		).toBe( 30 );
		expect( await balance( budget.id ) ).toBe( 0 );
		expect( await balance( target.id ) ).toBe( 130 );
	} );
} );

test.describe( 'FinancialEntryController: transfers with archived budgets', () => {
	const cases = [
		[ 'an archived source', [ 'source' ] ],
		[ 'an archived destination', [ 'target' ] ],
		[ 'both budgets archived', [ 'source', 'target' ] ],
	];

	for ( const [ label, archivedRoles ] of cases ) {
		test( `${ label }: changes are refused with both budgets unchanged, and succeed after reactivation`, async () => {
			const source = await createBudget( 'Transfer source' );
			const target = await createBudget( 'Transfer target' );
			const third = await createBudget( 'Transfer third' );
			const roles = { source, target };
			const archived = archivedRoles.map( ( role ) => roles[ role ] );
			const transfer = await createTransfer( source.id, target.id, 40 );
			for ( const budget of archived ) {
				await archiveNow( budget.id );
			}

			const path = `${ ENTRIES }/transfer/${ transfer.id }`;
			const payload = ( changes = {} ) => ( {
				amount: 40,
				entry_date: DATE,
				source_budget_id: source.id,
				target_budget_id: target.id,
				description: 'Archive spec transfer',
				...changes,
			} );
			const roleField = `${ archivedRoles[ 0 ] }_budget_id`;
			const changes = {
				create: () =>
					send( 'post', `${ ENTRIES }/transfer`, payload() ),
				amount: () => send( 'put', path, payload( { amount: 41 } ) ),
				delete: () => send( 'delete', `${ ENTRIES }/${ transfer.id }` ),
			};
			const scope = {
				budgets: [ source.id, target.id, third.id ],
				entries: [ transfer.id ],
			};
			for ( const [ name, change ] of Object.entries( changes ) ) {
				await test.step( name, () =>
					expectRefused( {
						...scope,
						change,
						names: archived.map( ( { name: n } ) => n ),
					} )
				);
			}
			await test.step( 'reassign the archived side', () =>
				expectRefused( {
					...scope,
					change: () =>
						send(
							'put',
							path,
							payload( { [ roleField ]: third.id } )
						),
					names: [ archived[ 0 ].name ],
				} ) );

			const noted = await ok(
				'put',
				path,
				payload( { description: 'Note', tag: 'archive-spec' } )
			);
			expect( noted.description ).toBe( 'Note' );
			expect( noted.children.map( ( { tag } ) => tag ) ).toEqual( [
				'archive-spec',
				'archive-spec',
			] );

			for ( const budget of archived ) {
				await reactivate( budget.id );
			}
			expect( ( await changes.amount() ).status() ).toBe( 200 );
			expect( await balance( source.id ) ).toBe( -41 );
			expect( await balance( target.id ) ).toBe( 41 );
			expect( ( await changes.delete() ).status() ).toBe( 200 );
			expect( await balance( source.id ) ).toBe( 0 );
			expect( await balance( target.id ) ).toBe( 0 );
		} );
	}
} );
