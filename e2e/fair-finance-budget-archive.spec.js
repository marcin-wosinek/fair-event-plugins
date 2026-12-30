/**
 * Archiving budgets in Fair Finance (#2884): an administrator archives a
 * budget and moves its surplus to another one, still reads its history, is
 * refused a balance change without losing the edit, reactivates it, corrects
 * the entry, and archives it again with the new balance. Archived budgets sit
 * in a collapsed group. Archive and Delete are reached from the overflow menu
 * with the keyboard.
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
const NAME = `E2E archive ${ STAMP }`;
const TARGET = `E2E reserve ${ STAMP }`;
const ENTRY = `E2E archive income ${ STAMP }`;
const BUDGETS_PAGE = '/wp-admin/admin.php?page=fair-finance-budgets';

test.describe( 'Fair Finance budget archiving', () => {
	let api;
	const ids = {};

	const adminRequest = async ( method, path, data ) => {
		const res = await api[ method ]( `${ API }${ path }`, {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};

	test.beforeAll( async ( { baseURL } ) => {
		api = await request.newContext( { baseURL } );
		ids.budget = (
			await adminRequest( 'post', '/budgets', { name: NAME } )
		).id;
		ids.target = (
			await adminRequest( 'post', '/budgets', { name: TARGET } )
		).id;
		await adminRequest( 'post', '/financial-entries', {
			amount: 120,
			entry_type: 'income',
			entry_date: '2032-07-04',
			description: ENTRY,
			budget_id: ids.budget,
		} );
	} );

	test.afterAll( async () => {
		const options = { headers: adminHeaders };
		const budgetIds = [ ids.budget, ids.target ].filter( Boolean );
		// An archived budget refuses to lose entries, so reactivate first.
		for ( const id of budgetIds ) {
			await api.post( `${ API }/budgets/${ id }/reactivate`, options );
		}
		for ( const id of budgetIds ) {
			const { entries = [] } = await (
				await api.get(
					`${ API }/financial-entries?budget_id=${ id }&per_page=100`,
					options
				)
			).json();
			for ( const entry of entries ) {
				await api.delete(
					`${ API }/financial-entries/${ entry.parent_entry_id || entry.id }`,
					options
				);
			}
			await api.delete( `${ API }/budgets/${ id }`, options );
		}
		await api.dispose();
	} );

	test( 'archives with a transfer, protects the history, and archives again after a correction', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( BUDGETS_PAGE );

		const row = ( name ) =>
			page
				.getByRole( 'row' )
				.filter( { has: page.getByText( name, { exact: true } ) } );
		const notice = ( text ) =>
			page
				.locator( '.components-notice__content' )
				.filter( { hasText: text } );
		const openArchive = async () => {
			await page
				.getByRole( 'button', {
					name: `More actions for “${ NAME }”`,
				} )
				.click();
			await page.getByRole( 'menuitem', { name: 'Archive' } ).click();
		};
		// Other specs may leave archived budgets, so any count will do.
		const group = page.getByRole( 'button', {
			name: /^Archived budgets \(\d+\)$/,
		} );
		const expandArchived = async () => {
			await expect( group ).toHaveAttribute( 'aria-expanded', 'false' );
			await expect( row( NAME ) ).toHaveCount( 0 );
			await group.click();
			await expect( group ).toHaveAttribute( 'aria-expanded', 'true' );
		};
		const archiveWithTransfer = async ( balance ) => {
			await openArchive();
			const dialog = page.getByRole( 'dialog', {
				name: `Archive budget — ${ NAME }`,
			} );
			await expect(
				dialog.getByText( balance, { exact: true } )
			).toBeVisible();
			await expect(
				dialog.getByLabel( 'Keep it in the archived budget' )
			).toBeChecked();
			await dialog
				.getByLabel( 'Transfer it to another active budget' )
				.check();
			const confirm = dialog.getByRole( 'button', {
				name: 'Archive budget',
			} );
			await expect( confirm ).toBeDisabled();
			await dialog
				.getByLabel( 'Budget that receives it' )
				.selectOption( { label: TARGET } );
			await expect(
				dialog.getByText(
					`${ balance } moves from “${ NAME }” to “${ TARGET }”.`
				)
			).toBeVisible();
			await confirm.click();
			await expect( dialog ).toHaveCount( 0 );
			await expect(
				notice( `Budget “${ NAME }” archived.` )
			).toBeVisible();
		};

		// Cancelling changes nothing.
		await openArchive();
		await page
			.getByRole( 'dialog' )
			.getByRole( 'button', { name: 'Cancel' } )
			.click();
		await expect( row( NAME ) ).toContainText( '€120.00' );
		await expect( row( NAME ) ).not.toContainText( 'Archived' );

		await archiveWithTransfer( '€120.00' );
		await expandArchived();
		await expect( row( NAME ) ).toContainText( 'Archived' );
		await expect( row( NAME ) ).toContainText( '€0.00' );
		await expect( row( NAME ) ).toContainText( 'Income: €120.00' );
		await expect( row( TARGET ) ).toContainText( '€120.00' );

		// Reporting: the archived budget still lists its history.
		await row( NAME ).getByRole( 'link', { name: 'View' } ).click();
		await expect(
			page.getByLabel( 'Budget', { exact: true } )
		).toHaveValue( String( ids.budget ) );
		await expect(
			page.getByRole( 'row' ).filter( { hasText: ENTRY } )
		).toBeVisible();
		await expect(
			page
				.getByText( `Balance transfer from archiving “${ NAME }”` )
				.first()
		).toBeVisible();

		// A balance change is refused, and the typed amount is kept.
		const edit = async ( amount ) => {
			await page
				.getByRole( 'row' )
				.filter( { hasText: ENTRY } )
				.getByRole( 'button', { name: /^Edit/ } )
				.click();
			const dialog = page.getByRole( 'dialog', {
				name: 'Edit Financial Entry',
			} );
			await dialog.getByLabel( 'Amount' ).fill( amount );
			await dialog
				.getByRole( 'button', { name: 'Update Entry' } )
				.click();
			return dialog;
		};
		const refused = await edit( '150' );
		await expect(
			refused
				.locator( '.components-notice__content' )
				.filter( { hasText: `The budget “${ NAME }” is archived` } )
		).toBeVisible();
		await expect( refused.getByLabel( 'Amount' ) ).toHaveValue( '150' );
		await refused.getByRole( 'button', { name: 'Cancel' } ).click();

		// Reactivating leaves the transfer; the correction is then saved.
		await page.goto( BUDGETS_PAGE );
		await expandArchived();
		await page
			.getByRole( 'button', { name: `Reactivate “${ NAME }”` } )
			.click();
		await expect(
			notice( `Budget “${ NAME }” reactivated.` )
		).toBeVisible();
		await expect( row( NAME ) ).toContainText( '€0.00' );
		await row( NAME ).getByRole( 'link', { name: 'View' } ).click();
		await expect( await edit( '150' ) ).toHaveCount( 0 );

		// Archiving again offers only the difference.
		await page.goto( BUDGETS_PAGE );
		await archiveWithTransfer( '€30.00' );
		await expect( row( TARGET ) ).toContainText( '€150.00' );

		// The group opens and closes with the keyboard and from its row, and
		// the total counts its budgets either way.
		const total = page.locator( 'tfoot' );
		const collapsedTotal = await total.textContent();
		await group.focus();
		await page.keyboard.press( 'Enter' );
		await expect( row( NAME ) ).toBeVisible();
		await expect( total ).toHaveText( collapsedTotal );
		await page.keyboard.press( 'Space' );
		await expect( row( NAME ) ).toHaveCount( 0 );
		await page
			.getByRole( 'row' )
			.filter( { has: group } )
			.getByText( /^Income:/ )
			.click();
		await expect( row( NAME ) ).toBeVisible();
	} );

	test( 'reaches Archive and Delete from the overflow menu with the keyboard', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( BUDGETS_PAGE );

		const more = page.getByRole( 'button', {
			name: `More actions for “${ TARGET }”`,
		} );
		const archive = page.getByRole( 'menuitem', { name: 'Archive' } );
		const remove = page.getByRole( 'menuitem', { name: 'Delete' } );
		const cancel = async ( title ) => {
			const dialog = page.getByRole( 'dialog', { name: title } );
			await expect( dialog ).toBeVisible();
			await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
			await expect( more ).toBeFocused();
		};

		await more.focus();
		await page.keyboard.press( 'Enter' );
		await expect( archive ).toBeFocused();
		await page.keyboard.press( 'Enter' );
		await cancel( `Archive budget — ${ TARGET }` );

		await page.keyboard.press( 'Enter' );
		await expect( archive ).toBeFocused();
		await page.keyboard.press( 'ArrowDown' );
		await expect( remove ).toBeFocused();
		await page.keyboard.press( 'Enter' );
		await cancel( `Delete budget — ${ TARGET }` );
	} );
} );
