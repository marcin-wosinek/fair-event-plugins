/**
 * External Updates (#1695): an administrator runs the Mollie and
 * connected-site imports from one page and reviews the persistent log.
 *
 * Mollie is served by lib/mollie-http-double.php and connected sites by
 * lib/connected-site-http-double.php, so no request leaves the host.
 */
import { test, expect, request } from '@playwright/test';
import {
	loginAsAdmin,
	runScript,
	wpCli,
	ADMIN_USER,
	ADMIN_PASSWORD,
} from './support/wp-cli.js';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const SITES = '/wp-json/fair-payments-connector/v1/admin/connected-sites';

test.describe( 'External Updates', () => {
	let api;
	const siteIds = [];

	const createSite = async ( label, host ) => {
		const res = await api.post( SITES, {
			headers: adminHeaders,
			data: {
				label,
				base_url: `https://${ host }.connected-site.e2e.test`,
				token: 'e2e-connected-site-token',
			},
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		const site = await res.json();
		siteIds.push( site.id );
		return site;
	};

	const cleanUp = async () => {
		wpCli(
			"db query \"DELETE FROM wp_fair_payment_transactions WHERE mollie_payment_id IN ('tr_e2emanualimport', 'tr_e2efeeload')\""
		);
		await api.delete(
			'/wp-json/fair-e2e/v1/external-updates/transactions?prefix=tr_e2ecs',
			{ headers: adminHeaders }
		);
	};

	test.beforeAll( async ( { baseURL } ) => {
		api = await request.newContext( { baseURL } );
		// A run left running by another spec would block this one.
		await api.post( '/wp-json/fair-e2e/v1/external-updates/age-running', {
			headers: adminHeaders,
		} );
		await cleanUp();
	} );

	test.afterAll( async () => {
		for ( const id of siteIds ) {
			await api.delete( `${ SITES }/${ id }`, { headers: adminHeaders } );
		}
		await cleanUp();
		await api.dispose();
	} );

	test( 'imports from Mollie and a connected site, and keeps the log after a reload', async ( {
		page,
	} ) => {
		const siteLabel = `E2E shop ${ Date.now() }`;
		await createSite( siteLabel, 'ok' );

		await loginAsAdmin( page );
		// Clicking an admin menu link stalls rendering in headless Chromium
		// on this WordPress build (existing pages too), so check the link
		// and navigate directly.
		await page.goto(
			'/wp-admin/admin.php?page=fair-payments-connector-external-updates'
		);
		await expect(
			page
				.locator( '#adminmenu' )
				.getByRole( 'link', { name: 'External Updates' } )
		).toHaveAttribute(
			'href',
			/page=fair-payments-connector-external-updates/
		);
		await expect(
			page.getByRole( 'heading', { name: 'External Updates', level: 1 } )
		).toBeVisible();

		// Mollie: find, select, import.
		const mollie = page.locator( '.components-card', {
			hasText: 'Mollie payments',
		} );
		await mollie.getByRole( 'button', { name: 'Find payments' } ).click();
		await mollie.getByLabel( 'E2E manual Mollie payment' ).check();
		await mollie
			.getByRole( 'button', { name: 'Import selected payments' } )
			.click();
		await expect(
			mollie.locator( '.components-notice.is-success' )
		).toHaveText( /Finished: 1 new\./ );
		await expect(
			mollie.getByLabel( 'E2E manual Mollie payment' )
		).toBeDisabled();

		const state = runScript(
			'transaction-state.php',
			'E2E_TX_STATE',
			'tr_e2emanualimport'
		);
		expect( state.mollie_payment_id ).toBe( 'tr_e2emanualimport' );
		expect( state.post_id ).toBeNull();
		expect( state.event_date_id ).toBeNull();

		// Connected site.
		const sites = page.locator( '.components-card', {
			hasText: 'Connected sites',
		} );
		await sites
			.getByRole( 'button', {
				name: `Import transactions from ${ siteLabel }`,
			} )
			.click();
		await expect(
			sites.locator( '.components-notice.is-success' )
		).toHaveText( /Finished: 2 new\./ );

		// The log survives a reload, newest first.
		await page.reload();
		const rows = page.locator( '.fair-external-updates__log tbody tr' );
		await expect( rows.nth( 0 ) ).toContainText( siteLabel );
		await expect( rows.nth( 0 ) ).toContainText( 'Import transactions' );
		await expect( rows.nth( 0 ) ).toContainText( 'Succeeded' );
		await expect( rows.nth( 0 ) ).toContainText( '2 new' );
		await expect( rows.nth( 0 ) ).toContainText( ADMIN_USER );
		await expect( rows.nth( 1 ) ).toContainText( 'Mollie (test)' );
		await expect( rows.nth( 1 ) ).toContainText( 'Import payments' );
		await expect( rows.nth( 1 ) ).toContainText( '1 new' );
	} );

	test( 'loads new settlements, logs the run, and lets Fair Finance continue it', async ( {
		page,
	} ) => {
		const settlementHelpers = '/wp-json/fair-e2e/v1/settlements';
		const post = async ( path, data = {} ) => {
			const res = await api.post( `${ settlementHelpers }${ path }`, {
				headers: adminHeaders,
				data,
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
		};

		await post( '/reset' );
		// The second payment page of one settlement fails.
		await post( '/state', {
			fail_match: 'stl_e2e0001/payments?from=tr_e2estl01b',
		} );

		try {
			await loginAsAdmin( page );
			await page.goto(
				'/wp-admin/admin.php?page=fair-payments-connector-external-updates'
			);

			// Fair Finance is active, so settlements can be loaded here.
			const settlements = page.locator( '.components-card', {
				hasText: 'Mollie settlements',
			} );
			await expect(
				settlements.getByRole( 'link', {
					name: 'Inspect or reload settlements in Fair Finance.',
				} )
			).toHaveAttribute( 'href', /page=fair-finance-settlements/ );
			await settlements
				.getByRole( 'button', { name: 'Load new settlements' } )
				.click();
			await expect(
				settlements.getByText(
					'“Load new settlements” did not finish.'
				)
			).toBeVisible( { timeout: 30000 } );
			// The page is free again for its other actions.
			await expect(
				page.getByRole( 'button', { name: 'Load missing Mollie fees' } )
			).toBeEnabled();

			// The log has the run, with what the server recorded so far.
			const logged = page
				.locator( '.fair-external-updates__log tbody tr' )
				.filter( { hasText: 'Settlement import #' } );
			await expect( logged ).toHaveCount( 1 );
			await expect( logged ).toContainText( 'Load new settlements' );
			await expect( logged ).toContainText( 'Partly completed' );
			await expect( logged ).toContainText(
				'Mollie could not be reached.'
			);
			await expect( logged ).toContainText( '2 new' );
			await expect( logged ).toContainText( ADMIN_USER );

			// Fair Finance finds the same unfinished import and continues it.
			await post( '/state', { fail_match: '' } );
			await page.goto(
				'/wp-admin/admin.php?page=fair-finance-settlements'
			);
			const finance = page.locator( '#fair-finance-settlements-root' );
			await expect(
				finance.getByText( 'A “Load new” import did not finish.' )
			).toBeVisible();
			await page
				.getByRole( 'button', { name: 'Continue import' } )
				.click();
			await expect(
				finance.getByText( 'Loaded 3 new settlements from Mollie.' )
			).toBeVisible( { timeout: 30000 } );

			// Still one log entry, now with the final outcome.
			await page.goto(
				'/wp-admin/admin.php?page=fair-payments-connector-external-updates'
			);
			await expect( logged ).toHaveCount( 1 );
			await expect( logged ).toContainText( 'Succeeded' );
			await expect( logged ).toContainText( '3 new' );
			await expect(
				settlements.getByRole( 'button', { name: 'Continue import' } )
			).toHaveCount( 0 );

			// Nothing new is said plainly, and logged as its own run.
			await settlements
				.getByRole( 'button', { name: 'Load new settlements' } )
				.click();
			await expect(
				settlements.getByText(
					'Nothing new: all 3 settlements Mollie lists are already saved.'
				)
			).toBeVisible( { timeout: 30000 } );
			await expect( logged ).toHaveCount( 2 );
			await expect( logged.nth( 0 ) ).toContainText( 'Succeeded' );
			await expect( logged.nth( 0 ) ).toContainText( '3 skipped' );
		} finally {
			await post( '/reset', { restore: true } );
		}
	} );

	test( 'reports a connected-site failure after partial progress, and the log keeps it', async ( {
		page,
	} ) => {
		const siteLabel = `E2E flaky shop ${ Date.now() }`;
		await createSite( siteLabel, 'partial' );

		await loginAsAdmin( page );
		await page.goto(
			'/wp-admin/admin.php?page=fair-payments-connector-external-updates'
		);

		const sites = page.locator( '.components-card', {
			hasText: 'Connected sites',
		} );
		await sites
			.getByRole( 'button', {
				name: `Import transactions from ${ siteLabel }`,
			} )
			.click();
		await expect(
			sites.locator( '.components-notice.is-warning' )
		).toHaveText(
			/Partly completed: 200 new\. The connected site could not be reached\./
		);

		await page.reload();
		const row = page
			.locator( '.fair-external-updates__log tbody tr' )
			.filter( { hasText: siteLabel } );
		await expect( row ).toContainText( 'Partly completed' );
		await expect( row ).toContainText(
			'The connected site could not be reached.'
		);
		await expect( row ).toContainText( '200 new' );
	} );

	test( 'loads missing Mollie fees from Transactions for the chosen mode, and logs the run', async ( {
		page,
	} ) => {
		wpCli(
			"db query \"INSERT INTO wp_fair_payment_transactions (mollie_payment_id, amount, currency, status, testmode, description) VALUES ('tr_e2efeeload', 10.00, 'EUR', 'paid', 1, 'E2E fee load')\""
		);

		await loginAsAdmin( page );
		await page.goto(
			'/wp-admin/admin.php?page=fair-payments-connector-transactions'
		);
		await page.getByLabel( 'Mode' ).selectOption( 'test' );
		await page.getByRole( 'button', { name: 'Apply filters' } ).click();
		await expect( page.getByText( 'E2E fee load' ) ).toBeVisible();

		const button = page.getByRole( 'button', {
			name: 'Load missing Mollie fees',
		} );
		await expect( button ).toBeVisible();
		await button.click();

		// The Mollie double has no balance data, so every fee lookup fails;
		// the server records the run as failed.
		await expect(
			page.locator( '.components-notice.is-error' )
		).toHaveText( /Failed\./ );
		await expect( button ).toBeEnabled();

		await page.goto(
			'/wp-admin/admin.php?page=fair-payments-connector-external-updates'
		);
		const row = page
			.locator( '.fair-external-updates__log tbody tr' )
			.nth( 0 );
		await expect( row ).toContainText( 'Mollie (test)' );
		await expect( row ).toContainText( 'Load missing fees' );
		await expect( row ).toContainText( 'Failed' );
		await expect( row ).toContainText( ADMIN_USER );
	} );
} );
