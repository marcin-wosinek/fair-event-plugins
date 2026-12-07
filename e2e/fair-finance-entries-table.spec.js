/**
 * Fair Finance Entries on the shared admin table (#2208): row menus work
 * from the keyboard, dialogs return focus to the row that opened them,
 * a deletion moves focus to the page heading, split and transfer
 * allocations name their entry, and the list stacks into labeled rows
 * without sideways scrolling at 375px. A transfer leg opened on its own
 * edits its transfer in the transfer editor (#2479).
 */
import { test, expect, request } from '@playwright/test';
import { loginAsAdmin, ADMIN_USER, ADMIN_PASSWORD } from './support/wp-cli.js';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const API = '/wp-json/fair-finance/v1';
const STAMP = Date.now().toString( 36 );
const NAMES = {
	ordinary: `E2E table cost ${ STAMP }`,
	split: `E2E table split ${ STAMP }`,
	transfer: `E2E table transfer ${ STAMP }`,
	removable: `E2E table removable ${ STAMP }`,
	budgetA: `E2E table budget A ${ STAMP }`,
	budgetB: `E2E table budget B ${ STAMP }`,
};
const ENTRIES_PAGE = '/wp-admin/admin.php?page=fair-finance-entries';

test.describe( 'Fair Finance entries table', () => {
	let api;
	const ids = {};
	const budgetIds = [];

	const post = async ( path, data ) => {
		const res = await api.post( `${ API }${ path }`, {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};

	const focusedPage = ( id ) => `${ ENTRIES_PAGE }&entry_id=${ id }`;

	test.beforeAll( async ( { baseURL } ) => {
		api = await request.newContext( { baseURL } );
		for ( const name of [ NAMES.budgetA, NAMES.budgetB ] ) {
			budgetIds.push( ( await post( '/budgets', { name } ) ).id );
		}
		const entry = ( description, amount ) =>
			post( '/financial-entries', {
				amount,
				description,
				entry_type: 'cost',
				entry_date: '2032-02-01',
			} );

		ids.ordinary = ( await entry( NAMES.ordinary, 45.5 ) ).id;
		ids.removable = ( await entry( NAMES.removable, 12 ) ).id;
		ids.split = ( await entry( NAMES.split, 300 ) ).id;
		await post( `/financial-entries/${ ids.split }/split`, {
			allocations: [
				{
					budget_id: budgetIds[ 0 ],
					amount: 200,
					description: `Allocation A ${ STAMP }`,
				},
				{
					budget_id: budgetIds[ 1 ],
					amount: 100,
					description: `Allocation B ${ STAMP }`,
				},
			],
		} );
		const transfer = await post( '/financial-entries/transfer', {
			amount: 120,
			entry_date: '2032-02-02',
			source_budget_id: budgetIds[ 0 ],
			target_budget_id: budgetIds[ 1 ],
			description: NAMES.transfer,
		} );
		ids.transfer = transfer.id;
		ids.transferLegs = Object.fromEntries(
			transfer.children.map( ( leg ) => [ leg.entry_type, leg.id ] )
		);
	} );

	test.afterAll( async () => {
		await api.delete( `${ API }/financial-entries/${ ids.split }/split`, {
			headers: adminHeaders,
		} );
		for ( const id of [
			ids.ordinary,
			ids.removable,
			ids.split,
			ids.transfer,
		] ) {
			if ( id ) {
				await api.delete( `${ API }/financial-entries/${ id }`, {
					headers: adminHeaders,
				} );
			}
		}
		for ( const id of budgetIds ) {
			await api.delete( `${ API }/budgets/${ id }`, {
				headers: adminHeaders,
			} );
		}
		await api.dispose();
	} );

	test( 'row menu and editor are keyboard operable and return focus', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( focusedPage( ids.ordinary ) );

		const row = page.getByRole( 'row', {
			name: new RegExp( NAMES.ordinary ),
		} );
		await expect( row ).toContainText( '€45.50' );

		// The menu opens from the keyboard, moves with arrows, and Escape
		// returns focus to its trigger.
		const trigger = row.getByRole( 'button', {
			name: `More actions for “${ NAMES.ordinary }”`,
		} );
		await trigger.focus();
		await page.keyboard.press( 'Enter' );
		const menu = page.getByRole( 'menu', {
			name: `More actions for “${ NAMES.ordinary }”`,
		} );
		await expect( menu.getByRole( 'menuitem' ) ).toHaveText( [
			'Split',
			'Match',
			'Delete',
		] );
		// Opening focuses the first item; arrows move through the menu.
		await expect(
			menu.getByRole( 'menuitem', { name: 'Split' } )
		).toBeFocused();
		await page.keyboard.press( 'ArrowDown' );
		await expect(
			menu.getByRole( 'menuitem', { name: 'Match' } )
		).toBeFocused();
		await page.keyboard.press( 'Escape' );
		await expect( menu ).toHaveCount( 0 );
		await expect( trigger ).toBeFocused();

		// The editor returns focus to the Edit action on cancel.
		const edit = row.getByRole( 'button', {
			name: `Edit “${ NAMES.ordinary }”`,
		} );
		await edit.focus();
		await page.keyboard.press( 'Enter' );
		const dialog = page.getByRole( 'dialog' );
		await expect( dialog ).toBeVisible();
		await page.keyboard.press( 'Escape' );
		await expect( dialog ).toHaveCount( 0 );
		await expect( edit ).toBeFocused();
	} );

	test( 'split and transfer rows keep their allocations and editors', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( focusedPage( ids.split ) );

		const splitRow = page
			.getByRole( 'row', {
				name: new RegExp( NAMES.split ),
			} )
			.first();
		await expect( splitRow ).toContainText( 'Split into 2 allocations' );
		const toggle = splitRow.getByRole( 'button', {
			name: 'Show 2 allocations',
		} );
		await expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );
		await toggle.click();
		await expect(
			splitRow.getByRole( 'button', { name: 'Hide 2 allocations' } )
		).toHaveAttribute( 'aria-expanded', 'true' );
		const allocation = page.getByRole( 'row', {
			name: new RegExp( `Allocation A ${ STAMP }` ),
		} );
		await expect( allocation ).toContainText(
			`Part of split entry “${ NAMES.split }”`
		);
		await expect( allocation ).toContainText( '€200.00' );
		await expect( allocation.getByRole( 'button' ) ).toHaveCount( 0 );

		// Deleting a split entry is unavailable, with the reason shown.
		await splitRow
			.getByRole( 'button', {
				name: `More actions for “${ NAMES.split }”`,
			} )
			.click();
		const blockedDelete = page.getByRole( 'menuitem', { name: /Delete/ } );
		await expect( blockedDelete ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		await expect( blockedDelete ).toContainText(
			'Unsplit this entry before deleting it.'
		);
		await page.keyboard.press( 'Escape' );

		// Edit split opens the split editor.
		await splitRow
			.getByRole( 'button', { name: `Edit split “${ NAMES.split }”` } )
			.click();
		await expect( page.getByRole( 'dialog' ) ).toBeVisible();
		await page.keyboard.press( 'Escape' );
		await expect( page.getByRole( 'dialog' ) ).toHaveCount( 0 );

		// A transfer shows both budgets and edits in the transfer editor.
		await page.goto( focusedPage( ids.transfer ) );
		const transferRow = page
			.getByRole( 'row', { name: new RegExp( NAMES.transfer ) } )
			.first();
		await expect( transferRow ).toContainText(
			`${ NAMES.budgetA } → ${ NAMES.budgetB }`
		);
		await transferRow
			.getByRole( 'button', { name: 'Show 2 allocations' } )
			.click();
		await expect(
			page.getByText( `Part of transfer “${ NAMES.transfer }”` )
		).toHaveCount( 2 );
		const editTransfer = transferRow.getByRole( 'button', {
			name: `Edit “${ NAMES.transfer }”`,
		} );
		await editTransfer.click();
		await expect(
			page.getByRole( 'dialog', { name: /transfer/i } )
		).toBeVisible();
		await page.keyboard.press( 'Escape' );
		await expect( editTransfer ).toBeFocused();
	} );

	test( 'a focused transfer leg edits its transfer, and a split allocation its split', async ( {
		page,
	} ) => {
		await page.setViewportSize( { width: 375, height: 812 } );
		await loginAsAdmin( page );

		const editorFor = async ( legId ) => {
			await page.goto( focusedPage( legId ) );
			const row = page
				.getByRole( 'row', { name: new RegExp( NAMES.transfer ) } )
				.first();
			await expect( row ).toContainText(
				`Part of transfer “${ NAMES.transfer }”`
			);
			await row
				.getByRole( 'button', {
					name: `Edit transfer “${ NAMES.transfer }”`,
				} )
				.click();
			const dialog = page.getByRole( 'dialog', {
				name: 'Edit Transfer',
			} );
			await expect( dialog ).toBeVisible();
			return dialog;
		};
		const expectTransfer = async ( dialog, amount ) => {
			await expect( dialog.getByLabel( 'Amount' ) ).toHaveValue( amount );
			await expect(
				dialog.getByLabel( 'From Budget (Source)' )
			).toHaveValue( String( budgetIds[ 0 ] ) );
			await expect(
				dialog.getByLabel( 'To Budget (Target)' )
			).toHaveValue( String( budgetIds[ 1 ] ) );
		};

		// Both legs show the transfer's direction and single amount, and
		// the dialog fits a 375px viewport.
		for ( const side of [ 'income', 'cost' ] ) {
			const dialog = await editorFor( ids.transferLegs[ side ] );
			await expectTransfer( dialog, '120' );
			const overflow = await dialog
				.locator( '.components-modal__content' )
				.evaluate( ( node ) => node.scrollWidth - node.clientWidth );
			expect( overflow ).toBeLessThanOrEqual( 0 );
			await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
			await expect( dialog ).toHaveCount( 0 );
		}

		// An edit that is cancelled leaves the transfer as it was.
		let dialog = await editorFor( ids.transferLegs.income );
		await dialog.getByLabel( 'Amount' ).fill( '999' );
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
		dialog = await editorFor( ids.transferLegs.income );
		await expectTransfer( dialog, '120' );

		// Saving a new amount updates both legs, which keep their IDs.
		await dialog.getByLabel( 'Amount' ).fill( '130' );
		await dialog.getByRole( 'button', { name: 'Update Transfer' } ).click();
		await expect( dialog ).toHaveCount( 0 );
		await expect(
			page
				.locator( '.components-notice__content' )
				.getByText( 'Transfer updated successfully.' )
		).toBeVisible();
		const res = await api.get(
			`${ API }/financial-entries?entry_id=${ ids.transfer }`,
			{ headers: adminHeaders }
		);
		const [ saved ] = ( await res.json() ).entries;
		expect( Number( saved.amount ) ).toBe( 130 );
		expect(
			Object.fromEntries(
				saved.children.map( ( leg ) => [
					leg.entry_type,
					[ leg.id, Number( leg.amount ) ],
				] )
			)
		).toEqual( {
			cost: [ ids.transferLegs.cost, 130 ],
			income: [ ids.transferLegs.income, 130 ],
		} );

		// A genuine split allocation still opens the split editor.
		const splitRes = await api.get(
			`${ API }/financial-entries?entry_id=${ ids.split }`,
			{ headers: adminHeaders }
		);
		const [ split ] = ( await splitRes.json() ).entries;
		await page.goto( focusedPage( split.children[ 0 ].id ) );
		await page
			.getByRole( 'button', { name: `Edit split “${ NAMES.split }”` } )
			.click();
		await expect(
			page.getByRole( 'dialog', { name: 'Edit Split' } )
		).toBeVisible();
	} );

	test( 'deleting from the row menu moves focus to the heading', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( focusedPage( ids.removable ) );

		await page
			.getByRole( 'button', {
				name: `More actions for “${ NAMES.removable }”`,
			} )
			.click();
		await page.getByRole( 'menuitem', { name: 'Delete' } ).click();
		const confirm = page.getByRole( 'dialog', {
			name: `Delete entry — ${ NAMES.removable }`,
		} );
		await expect( confirm ).toContainText( 'This cannot be undone.' );
		await confirm.getByRole( 'button', { name: 'Delete entry' } ).click();
		await expect( confirm ).toHaveCount( 0 );
		await expect(
			page
				.locator( '.components-notice__content' )
				.getByText( `Entry “${ NAMES.removable }” deleted.` )
		).toBeVisible();
		await expect(
			page.getByRole( 'heading', { name: 'Financial Entries' } )
		).toBeFocused();
		ids.removable = null;
	} );

	test( 'stacks into labeled rows without sideways scrolling on mobile', async ( {
		page,
	} ) => {
		await page.setViewportSize( { width: 375, height: 812 } );
		await loginAsAdmin( page );
		await page.goto( focusedPage( ids.split ) );

		const row = page
			.getByRole( 'row', { name: new RegExp( NAMES.split ) } )
			.first();
		await row.getByRole( 'button', { name: 'Show 2 allocations' } ).click();
		await expect( row.locator( 'td[data-label="Amount"]' ) ).toContainText(
			'€300.00'
		);

		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth
		);
		expect( overflow ).toBeLessThanOrEqual( 0 );

		// Empty desktop cells are hidden rather than shown as blank labels.
		const allocation = page.getByRole( 'row', {
			name: new RegExp( `Allocation A ${ STAMP }` ),
		} );
		await expect( allocation ).toContainText(
			`Part of split entry “${ NAMES.split }”`
		);
		const visibleEmpty = await allocation
			.locator( '.fair-finance-entries__empty-cell' )
			.evaluateAll(
				( cells ) =>
					cells.filter(
						( cell ) => getComputedStyle( cell ).display !== 'none'
					).length
			);
		expect( visibleEmpty ).toBe( 0 );
	} );
} );

test.describe( 'Fair Finance tag chart follows the entry filters (#2638)', () => {
	// A date no other spec uses keeps the chart to our entries.
	const DATE = '2034-03-04';
	const TAG = `e2e-chart-${ STAMP }`;
	const TAGGED_COUNT = 51;
	let api;
	const entryIds = [];

	const chart = ( page ) => page.locator( 'svg[aria-label="Tag chart"]' );
	const chartRequests = [];

	test.beforeAll( async ( { baseURL } ) => {
		api = await request.newContext( { baseURL } );
		const create = async ( data ) => {
			const res = await api.post( `${ API }/financial-entries`, {
				headers: adminHeaders,
				data: {
					entry_type: 'cost',
					entry_date: DATE,
					description: `E2E chart ${ STAMP }`,
					...data,
				},
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
			entryIds.push( ( await res.json() ).id );
		};
		// More tagged rows than fit on the first page of the list.
		for ( let i = 0; i < TAGGED_COUNT; i += 5 ) {
			await Promise.all(
				Array.from( { length: Math.min( 5, TAGGED_COUNT - i ) }, () =>
					create( { amount: 1, tag: TAG } )
				)
			);
		}
		await create( { amount: 3 } );
		await create( { amount: 3 } );
	} );

	test.afterAll( async () => {
		for ( const id of entryIds ) {
			await api.delete( `${ API }/financial-entries/${ id }`, {
				headers: adminHeaders,
			} );
		}
		await api.dispose();
	} );

	test( 'tag chart follows entry filters across pages and sorting', async ( {
		page,
	} ) => {
		page.on( 'request', ( req ) => {
			if ( req.url().includes( 'totals-by-tag' ) ) {
				chartRequests.push( req.url() );
			}
		} );
		await loginAsAdmin( page );
		await page.goto( ENTRIES_PAGE );

		await page.getByRole( 'button', { name: /^More filters/ } ).click();
		await page.getByLabel( 'From Date' ).fill( DATE );
		await page.getByLabel( 'To Date' ).fill( DATE );

		// Every row of the date, not just the first page, is in the chart.
		await expect( chart( page ) ).toContainText(
			`${ TAG } cost: ${ TAGGED_COUNT }.00`
		);
		await expect( chart( page ) ).toContainText( 'cost: 6.00' );

		// Add the tag filter: the untagged group leaves the chart.
		await page.getByLabel( 'Tag', { exact: true } ).selectOption( TAG );
		await expect( chart( page ) ).toContainText(
			`${ TAG } cost: ${ TAGGED_COUNT }.00`
		);
		await expect( chart( page ) ).not.toContainText( 'cost: 6.00' );

		// Paging and sorting leave the chart, and its requests, alone.
		const requestsBefore = chartRequests.length;
		await page
			.getByRole( 'navigation', { name: 'Entry pages' } )
			.getByRole( 'button', { name: 'Next page' } )
			.click();
		await page
			.getByRole( 'button', { name: /^Amount/ } )
			.first()
			.click();
		await expect( chart( page ) ).toContainText(
			`${ TAG } cost: ${ TAGGED_COUNT }.00`
		);
		expect( chartRequests ).toHaveLength( requestsBefore );

		// Clearing the tag brings the untagged group back.
		await page.getByLabel( 'Tag', { exact: true } ).selectOption( '' );
		await expect( chart( page ) ).toContainText( 'cost: 6.00' );
		await expect( chart( page ) ).toContainText(
			`${ TAG } cost: ${ TAGGED_COUNT }.00`
		);
	} );
} );
