/**
 * Payment Transactions — search and filters (#1753).
 *
 * The list follows the filters on its own (#2828). An organizer narrows it with
 * search and an amount range, exports the rows selected in the displayed
 * results, sees the empty state for a query with no matches, and resets to the
 * Paid / Live defaults. Rows are seeded under a per-run key by the test-only
 * fair-e2e/v1/transaction-filters routes.
 *
 * Run: `npm run test:e2e:local -- e2e/payment-transactions-filters.spec.js`.
 */

import { readFile } from 'node:fs/promises';
import { test, expect, request } from '@playwright/test';
import { ADMIN_USER, ADMIN_PASSWORD, loginAsAdmin } from './support/wp-cli.js';

const PAGE_PATH =
	'/wp-admin/admin.php?page=fair-payments-connector-transactions';
const SEED = '/wp-json/fair-e2e/v1/transaction-filters/seed';
const KEY = `e${ Date.now().toString( 36 ) }`;

const adminAuth = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const LIST_ROUTE =
	/fair-payments-connector(\/|%2F)v1(\/|%2F)transactions(\?|&)/;

const filterForm = ( page ) =>
	page.getByRole( 'form', { name: 'Filter transactions' } );

const resultCount = ( page ) =>
	page.locator( '.fair-admin-list-toolbar__count' );

const list = ( page ) =>
	page.getByRole( 'region', { name: 'Payment transactions' } );

const sortBy = async ( page, column, direction ) => {
	await list( page )
		.getByRole( 'columnheader', { name: column } )
		.getByRole( 'button' )
		.press( 'Enter' );
	await page
		.getByRole( 'menuitemradio', { name: `Sort ${ direction }` } )
		.click();
};

test.describe( 'Payment Transactions filters', () => {
	let api;

	test.beforeAll( async ( { baseURL } ) => {
		api = await request.newContext( { baseURL } );
		const res = await api.post( SEED, {
			headers: adminAuth,
			data: {
				key: KEY,
				participants: [ { name: 'Ines', surname: `Buyer${ KEY }` } ],
				transactions: [
					{
						amount: 5,
						status: 'paid',
						description: `${ KEY } sticker`,
						created_at: '2026-06-01 10:00:00',
					},
					{
						amount: 15,
						status: 'paid',
						description: `${ KEY } poster`,
						created_at: '2026-06-02 10:00:00',
						participant: 0,
					},
					{
						amount: 40,
						status: 'paid',
						description: `${ KEY } hoodie`,
						created_at: '2026-06-03 10:00:00',
					},
					{
						amount: 40,
						status: 'failed',
						description: `${ KEY } failed hoodie`,
						created_at: '2026-06-04 10:00:00',
					},
				],
			},
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	} );

	test.afterAll( async () => {
		await api.delete( SEED, { headers: adminAuth, params: { key: KEY } } );
		await api.dispose();
	} );

	test( 'an organizer searches, filters, exports and resets', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( PAGE_PATH );

		const form = filterForm( page );
		const search = form.getByLabel( 'Search', { exact: true } );
		const minimum = form.getByLabel( 'Minimum amount' );
		const maximum = form.getByLabel( 'Maximum amount' );
		const exportButton = list( page ).getByRole( 'button', {
			name: 'Export',
			exact: true,
		} );
		const count = resultCount( page );
		// Dates and amounts are under More filters.
		const more = form.getByRole( 'button', { name: /^More filters/ } );

		await expect( page.getByText( 'Status: Paid' ) ).toBeVisible();
		await expect( page.getByText( 'Mode: Live' ) ).toBeVisible();

		// Typing is enough: one request once it pauses, not one per letter.
		await expect( count ).toBeVisible();
		const searches = [];
		page.on( 'request', ( req ) => {
			if ( LIST_ROUTE.test( req.url() ) ) {
				searches.push( req.url() );
			}
		} );
		await search.pressSequentially( KEY, { delay: 20 } );
		await expect( count ).toHaveText( '3 transactions' );
		await expect( page.getByText( `Search: ${ KEY }` ) ).toBeVisible();
		expect( searches ).toHaveLength( 1 );
		await expect( page.getByText( `${ KEY } failed hoodie` ) ).toHaveCount(
			0
		);

		// A choice reloads at once and keeps the search.
		await form.getByLabel( 'Status' ).selectOption( 'failed' );
		await expect( count ).toHaveText( '1 transaction' );
		await expect(
			page.getByText( `${ KEY } failed hoodie` )
		).toBeVisible();
		await form.getByLabel( 'Status' ).selectOption( 'paid' );
		await expect( count ).toHaveText( '3 transactions' );

		// The person shown on a row is searchable.
		await search.fill( `Ines Buyer${ KEY }` );
		await expect( count ).toHaveText( '1 transaction' );
		await expect( page.getByText( `${ KEY } poster` ) ).toBeVisible();
		await search.fill( KEY );
		await expect( count ).toHaveText( '3 transactions' );

		// A reversed range is explained; the rows stay, named by the last
		// valid filters.
		await expect( more ).toHaveAttribute( 'aria-expanded', 'false' );
		await more.click();
		await minimum.fill( '10' );
		await expect( count ).toHaveText( '2 transactions' );
		await maximum.fill( '5' );
		await expect(
			page.getByText(
				'The maximum amount must not be less than the minimum amount.'
			)
		).toBeVisible();
		await expect( page.getByText( /Still showing:$/ ) ).toBeVisible();
		await expect( page.getByText( 'Amount at least 10' ) ).toBeVisible();
		await expect( page.getByText( 'Amount at most 5' ) ).toHaveCount( 0 );
		await expect( count ).toHaveText( '2 transactions' );

		// Select both displayed rows, then narrow the list: the selection is
		// dropped, so only what is selected afterwards is exported.
		await list( page )
			.getByRole( 'columnheader' )
			.getByRole( 'checkbox', { name: 'Select all' } )
			.click();
		await expect( page.getByText( '2 items selected' ) ).toBeVisible();
		await expect( exportButton ).toBeVisible();

		await maximum.fill( '20' );
		await expect( count ).toHaveText( '1 transaction' );
		await expect( page.getByText( 'Applied filters:' ) ).toBeVisible();
		await expect( exportButton ).toHaveCount( 0 );

		await list( page )
			.getByRole( 'checkbox', { name: /^Select #\d+$/ } )
			.click();
		const [ download ] = await Promise.all( [
			page.waitForEvent( 'download' ),
			exportButton.click(),
		] );
		expect( download.suggestedFilename() ).toBe( 'transactions.json' );
		const exported = JSON.parse(
			await readFile( await download.path(), 'utf8' )
		);
		expect( exported ).toHaveLength( 1 );
		expect( exported[ 0 ] ).toMatchObject( {
			description: `${ KEY } poster`,
			amount: 15,
			mollie_payment_id: `tr_tf${ KEY }n1`,
		} );

		// A valid query with no matches is an empty state, not an error.
		await search.fill( `${ KEY } nothing like this` );
		await expect(
			page.getByText( 'No transactions match these filters.' )
		).toBeVisible();
		await expect( count ).toHaveCount( 0 );
		await expect(
			page.locator( '.components-notice.is-error' )
		).toHaveCount( 0 );

		// Reset wins over text that was still being typed.
		await search.fill( `${ KEY } pending` );
		await form.getByRole( 'button', { name: 'Reset filters' } ).click();
		await expect( search ).toHaveValue( '' );
		await expect( maximum ).toHaveValue( '' );
		await expect( form.getByLabel( 'Status' ) ).toHaveValue( 'paid' );
		await expect( form.getByLabel( 'Mode' ) ).toHaveValue( 'live' );
		await expect( page.getByText( 'Status: Paid' ) ).toBeVisible();
		await expect( page.getByText( 'Mode: Live' ) ).toBeVisible();
		await expect( count ).toBeVisible();
		await expect( page.getByText( `Search: ${ KEY }` ) ).toHaveCount( 0 );
	} );

	test( 'rows sort from the keyboard and link to the transaction', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( PAGE_PATH );

		await filterForm( page )
			.getByLabel( 'Search', { exact: true } )
			.fill( KEY );
		// The unfiltered list can also hold three transactions, so wait for the
		// search to apply: its reload would close the sort menu opened below.
		await expect( page.getByText( `Search: ${ KEY }` ) ).toBeVisible();
		await expect( resultCount( page ) ).toHaveText( '3 transactions' );

		const amountHeader = list( page ).getByRole( 'columnheader', {
			name: 'Amount',
		} );
		const rows = list( page ).locator( 'tbody tr' );

		// The header menu sorts from the keyboard, the order is announced and
		// focus comes back to the header.
		await amountHeader.getByRole( 'button' ).focus();
		await page.keyboard.press( 'Enter' );
		await expect(
			page.getByRole( 'menuitemradio', { name: 'Sort ascending' } )
		).toBeFocused();
		await page.keyboard.press( 'Enter' );
		await expect( amountHeader ).toHaveAttribute(
			'aria-sort',
			'ascending'
		);
		await expect( rows.first() ).toContainText( `${ KEY } sticker` );
		await expect( amountHeader.getByRole( 'button' ) ).toBeFocused();
		await sortBy( page, 'Amount', 'descending' );
		await expect( amountHeader ).toHaveAttribute(
			'aria-sort',
			'descending'
		);
		await expect( rows.first() ).toContainText( `${ KEY } hoodie` );

		// Select-all and per-row checkboxes are named.
		await list( page )
			.getByRole( 'columnheader' )
			.getByRole( 'checkbox', { name: 'Select all' } )
			.click();
		const boxes = list( page ).getByRole( 'checkbox', {
			name: /^Select #\d+$/,
		} );
		await expect( boxes ).toHaveCount( 3 );
		for ( const box of await boxes.all() ) {
			await expect( box ).toBeChecked();
		}

		// View details opens the same transaction as the reference link.
		const row = rows.filter( { hasText: `${ KEY } sticker` } );
		const href = await row
			.getByRole( 'link', { name: /^#\d+$/ } )
			.first()
			.getAttribute( 'href' );
		await row.getByRole( 'button', { name: 'View details' } ).click();
		await expect( page ).toHaveURL(
			new RegExp( `${ href.split( '?' )[ 1 ] }$` )
		);
		await expect(
			page.getByText( `${ KEY } sticker` ).first()
		).toBeVisible();
	} );

	test( 'a phone keeps every value, sorting, selection and actions', async ( {
		page,
	} ) => {
		await page.setViewportSize( { width: 375, height: 812 } );
		await loginAsAdmin( page );
		await page.goto( PAGE_PATH );

		await filterForm( page )
			.getByLabel( 'Search', { exact: true } )
			.fill( `Ines Buyer${ KEY }` );
		await expect( resultCount( page ) ).toHaveText( '1 transaction' );

		// The table scrolls inside its surface, never the page.
		const row = list( page ).locator( 'tbody tr' ).first();
		for ( const text of [
			`${ KEY } poster`,
			'15.00',
			'Mollie fee:',
			'Integration fee:',
			'Paid',
			'Live mode',
			`Ines Buyer${ KEY }`,
		] ) {
			const value = row.getByText( text ).first();
			await value.scrollIntoViewIfNeeded();
			await expect( value, text ).toBeInViewport();
		}
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth
		);
		expect( overflow ).toBeLessThanOrEqual( 0 );

		await row.getByRole( 'button', { name: 'Actions' } ).click();
		for ( const name of [ 'View details', 'Export' ] ) {
			await expect(
				page.getByRole( 'menuitem', { name } )
			).toBeVisible();
		}
		await page.keyboard.press( 'Escape' );

		await sortBy( page, 'Amount', 'ascending' );
		await expect(
			list( page ).getByRole( 'columnheader', { name: 'Amount' } )
		).toHaveAttribute( 'aria-sort', 'ascending' );
		await expect( resultCount( page ) ).toHaveText( '1 transaction' );

		await list( page )
			.getByRole( 'columnheader' )
			.getByRole( 'checkbox', { name: 'Select all' } )
			.click();
		await expect( page.getByText( '1 item selected' ) ).toBeVisible();
	} );

	for ( const [ name, viewport ] of [
		[ 'tablet', { width: 768, height: 1024 } ],
		[ 'mobile', { width: 375, height: 812 } ],
	] ) {
		test( `the filter controls fit a ${ name } screen`, async ( {
			page,
		} ) => {
			await page.setViewportSize( viewport );
			await loginAsAdmin( page );
			await page.goto( PAGE_PATH );

			const form = filterForm( page );
			await expect(
				form.getByRole( 'button', { name: 'Reset filters' } )
			).toBeVisible();

			await form.getByRole( 'button', { name: /^More filters/ } ).click();
			const formBox = await form.boundingBox();
			expect( formBox.x ).toBeGreaterThanOrEqual( 0 );
			expect( formBox.x + formBox.width ).toBeLessThanOrEqual(
				viewport.width
			);
			for ( const label of [
				'Search',
				'Status',
				'Mode',
				'From date',
				'To date',
				'Minimum amount',
				'Maximum amount',
			] ) {
				const box = await form
					.getByLabel( label, { exact: true } )
					.boundingBox();
				expect( box.x, label ).toBeGreaterThanOrEqual( formBox.x );
				expect( box.x + box.width, label ).toBeLessThanOrEqual(
					formBox.x + formBox.width + 1
				);
			}
		} );
	}
} );
