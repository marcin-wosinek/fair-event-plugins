/**
 * Fair Finance transfer tags (#2478): a transfer is created with a typed
 * tag, reopened to pick an existing tag from the suggestions with the
 * keyboard, and cleared. After each save the Entries tag filter finds the
 * transfer once under its current tag, and under "No tag" once cleared.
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
const NAME = `E2E transfer tags ${ STAMP }`;
const NEW_TAG = `e2e-xfer-sound-${ STAMP }`;
const EXISTING_TAG = `e2e-xfer-catering-${ STAMP }`;
const DATE = '2032-06-02';
const ENTRIES_PAGE = '/wp-admin/admin.php?page=fair-finance-entries';

test.describe( 'Fair Finance transfer tags', () => {
	let api;
	const ids = { entries: [] };

	const adminRequest = async ( method, path, data ) => {
		const res = await api[ method ]( `${ API }${ path }`, {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	};

	/** The saved transfer's tags: parent first, then both legs. */
	const savedTags = async () => {
		const [ entry ] = (
			await adminRequest(
				'get',
				`/financial-entries?entry_id=${ ids.transfer }`
			)
		).entries;
		return [ entry.tag, ...entry.children.map( ( leg ) => leg.tag ) ];
	};

	test.beforeAll( async ( { baseURL } ) => {
		api = await request.newContext( { baseURL } );
		ids.source = (
			await adminRequest( 'post', '/budgets', {
				name: `E2E tags source ${ STAMP }`,
			} )
		).id;
		ids.target = (
			await adminRequest( 'post', '/budgets', {
				name: `E2E tags target ${ STAMP }`,
			} )
		).id;
		// Makes EXISTING_TAG one of the suggested tags.
		ids.entries.push(
			(
				await adminRequest( 'post', '/financial-entries', {
					amount: 15,
					entry_type: 'cost',
					entry_date: DATE,
					description: `E2E tags catering ${ STAMP }`,
					tag: EXISTING_TAG,
				} )
			).id
		);
	} );

	test.afterAll( async () => {
		for ( const id of [ ids.transfer, ...ids.entries ] ) {
			if ( id ) {
				await api.delete( `${ API }/financial-entries/${ id }`, {
					headers: adminHeaders,
				} );
			}
		}
		for ( const id of [ ids.source, ids.target ] ) {
			if ( id ) {
				await api.delete( `${ API }/budgets/${ id }`, {
					headers: adminHeaders,
				} );
			}
		}
		await api.dispose();
	} );

	test( 'creates, retags and clears a transfer tag, found by the tag filter', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( ENTRIES_PAGE );

		const notice = ( text ) =>
			page
				.locator( '.components-notice__content' )
				.filter( { hasText: text } );
		const transferRows = page.getByRole( 'row', {
			name: new RegExp( NAME ),
		} );
		const filterByTag = async ( label ) => {
			const control = page.getByRole( 'combobox', { name: 'Tag' } );
			if ( ! ( await control.isVisible() ) ) {
				await page
					.getByRole( 'button', { name: /^More filters/ } )
					.click();
			}
			await control.selectOption( { label } );
		};

		// Keep the lists short: only the fixture date.
		await page.getByRole( 'button', { name: /^More filters/ } ).click();
		await page.getByLabel( 'From Date' ).fill( DATE );
		await page.getByLabel( 'To Date' ).fill( DATE );

		// Create with a typed tag.
		await page
			.getByRole( 'button', { name: 'Transfer', exact: true } )
			.click();
		let dialog = page.getByRole( 'dialog', { name: 'New Transfer' } );
		await dialog.getByLabel( 'Amount' ).fill( '45' );
		await dialog.getByLabel( 'Accounting date' ).fill( DATE );
		await dialog.getByLabel( 'Description' ).fill( NAME );
		await dialog
			.getByLabel( 'From Budget (Source)' )
			.selectOption( String( ids.source ) );
		await dialog
			.getByLabel( 'To Budget (Target)' )
			.selectOption( String( ids.target ) );
		await dialog.getByRole( 'textbox', { name: 'Tag' } ).fill( NEW_TAG );
		await dialog.getByRole( 'button', { name: 'Create Transfer' } ).click();
		await expect( dialog ).toHaveCount( 0 );
		await expect(
			notice( 'Transfer created successfully.' )
		).toBeVisible();

		const created = await adminRequest(
			'get',
			`/financial-entries?tag=${ encodeURIComponent( NEW_TAG ) }`
		);
		expect( created.entries ).toHaveLength( 1 );
		ids.transfer = created.entries[ 0 ].id;
		expect( await savedTags() ).toEqual( [ NEW_TAG, NEW_TAG, NEW_TAG ] );

		// The new tag is offered by the filter without a reload, and finds
		// the transfer once.
		await filterByTag( NEW_TAG );
		await expect( transferRows ).toHaveCount( 1 );
		await expect( transferRows ).toContainText( `Tag: ${ NEW_TAG }` );

		// Reopen: the saved tag is shown; pick an existing one by keyboard.
		await transferRows
			.getByRole( 'button', { name: 'Edit', exact: true } )
			.click();
		dialog = page.getByRole( 'dialog', { name: 'Edit Transfer' } );
		const tagField = dialog.getByRole( 'textbox', { name: 'Tag' } );
		await expect( tagField ).toHaveValue( NEW_TAG );
		await tagField.fill( 'e2e-xfer-cater' );
		const suggestion = dialog.getByRole( 'button', {
			name: EXISTING_TAG,
		} );
		await expect( suggestion ).toBeVisible();
		await page.keyboard.press( 'Tab' );
		await expect( suggestion ).toBeFocused();
		await page.keyboard.press( 'Enter' );
		await expect( tagField ).toHaveValue( EXISTING_TAG );
		await expect( dialog ).toBeVisible();
		await dialog.getByRole( 'button', { name: 'Update Transfer' } ).click();
		await expect( dialog ).toHaveCount( 0 );
		await expect(
			notice( 'Transfer updated successfully.' )
		).toBeVisible();
		expect( await savedTags() ).toEqual( [
			EXISTING_TAG,
			EXISTING_TAG,
			EXISTING_TAG,
		] );

		await filterByTag( EXISTING_TAG );
		await expect( transferRows ).toHaveCount( 1 );
		await expect(
			page.getByRole( 'row', {
				name: new RegExp( `E2E tags catering ${ STAMP }` ),
			} )
		).toHaveCount( 1 );

		// Clear it: the transfer moves under "No tag".
		await transferRows
			.getByRole( 'button', { name: 'Edit', exact: true } )
			.click();
		await expect( tagField ).toHaveValue( EXISTING_TAG );
		await tagField.fill( '' );
		await dialog.getByRole( 'button', { name: 'Update Transfer' } ).click();
		await expect( dialog ).toHaveCount( 0 );
		expect( await savedTags() ).toEqual( [ null, null, null ] );

		await expect( transferRows ).toHaveCount( 0 );
		await filterByTag( 'No tag' );
		await expect( transferRows ).toHaveCount( 1 );
		await expect( transferRows ).not.toContainText( 'Tag:' );
	} );
} );
