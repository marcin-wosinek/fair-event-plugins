/**
 * Saved Mollie settlements (#1694): an administrator imports a settlement
 * from a CSV export and from Mollie, sees both converge on one record,
 * recovers an interrupted import, and reopens saved settlements while Mollie
 * is disconnected. Existing reconciliation stays usable.
 *
 * Mollie is served by lib/mollie-http-double.php and steered through the
 * helper routes in fair-e2e-settlements.php, so no request leaves the host.
 */
import { request } from '@playwright/test';
import { test, expect } from './support/plugin-state.js';
import { loginAsAdmin, ADMIN_USER, ADMIN_PASSWORD } from './support/wp-cli.js';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const PAGE = '/wp-admin/admin.php?page=fair-finance-settlements';
const HELPERS = '/wp-json/fair-e2e/v1/settlements';

// The same payout the double reports as stl_e2e0001.
const CSV = [
	'Date,Payment method,Currency,Amount,Status,ID,Description,Consumer name,Consumer bank account,Consumer BIC,Settlement currency,Settlement amount,Settlement reference,Amount refunded',
	'2026-05-01 10:00:00,ideal,EUR,25.00,paid,tr_e2estl01a,Ticket A,Jane Example,NL00BANK0123456789,,EUR,25.00,E2E.2605.01,',
	'2026-05-01 10:00:00,ideal,EUR,15.00,paid,tr_e2estl01b,Ticket B,,,,EUR,15.00,E2E.2605.01,',
	',,EUR,-1.45,,,Transaction fees ideal,,,,EUR,-1.45,E2E.2605.01,',
	'',
].join( '\n' );

test.describe( 'Fair Finance settlements', () => {
	let api;

	const setState = async ( data ) => {
		const res = await api.post( `${ HELPERS }/state`, {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	};

	const mollieRequests = async () => {
		const res = await api.get( `${ HELPERS }/state`, {
			headers: adminHeaders,
		} );
		return ( await res.json() ).requests;
	};

	const setConnected = async ( connected ) => {
		const res = await api.post( '/wp-json/fair-e2e/v1/mollie-connection', {
			headers: adminHeaders,
			data: { connected },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	};

	// Notices are also announced in a live region outside the app, so text
	// is looked up inside the app itself.
	const inApp = ( page ) => page.locator( '#fair-finance-settlements-root' );

	// Following a link by clicking stalls rendering of the next page in
	// headless Chromium on this WordPress build, so the link's address is
	// checked and opened directly.
	const follow = async ( page, link ) => {
		const href = await link.getAttribute( 'href' );
		expect( href ).toMatch( /^admin\.php\?page=fair-finance-/ );
		await page.goto( `/wp-admin/${ href }` );
	};

	const list = ( page ) =>
		page.getByRole( 'region', { name: 'Saved settlements' } );

	const rowFor = ( page, name ) =>
		list( page )
			.getByRole( 'row' )
			.filter( {
				has: page.getByRole( 'link', { name, exact: true } ),
			} );

	// Every saved payout is one link in the list.
	const payoutLinks = ( page ) => list( page ).getByRole( 'link' );

	const importCsv = async ( accountLabel, reference, paymentId ) => {
		const res = await api.post(
			'/wp-json/fair-payments-connector/v1/settlements/csv/import',
			{
				headers: adminHeaders,
				multipart: {
					file: {
						name: 'settlement.csv',
						mimeType: 'text/csv',
						buffer: Buffer.from(
							[
								CSV.split( '\n' )[ 0 ],
								`2026-04-01 10:00:00,ideal,EUR,25.00,paid,${ paymentId },Ticket,,,,EUR,25.00,${ reference },`,
								'',
							].join( '\n' ),
							'utf8'
						),
					},
					account_label: accountLabel,
				},
			}
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
	};

	const fitsScreen = ( page ) =>
		page.evaluate(
			() =>
				document.documentElement.scrollWidth <=
				document.documentElement.clientWidth
		);

	test.beforeAll( async ( { baseURL } ) => {
		api = await request.newContext( { baseURL } );
	} );

	test.beforeEach( async () => {
		const res = await api.post( `${ HELPERS }/reset`, {
			headers: adminHeaders,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	} );

	test.afterAll( async () => {
		await api.post( `${ HELPERS }/reset`, {
			headers: adminHeaders,
			data: { restore: true },
		} );
		await api.dispose();
	} );

	test( 'saves a settlement from a CSV and from Mollie, converges them, and reopens it while disconnected', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( PAGE );
		// Clicking an admin menu link stalls rendering in headless Chromium,
		// so the menu entry is checked and pages are opened directly.
		await expect(
			page
				.locator( '#adminmenu' )
				.getByRole( 'link', { name: 'Settlements' } )
		).toHaveAttribute( 'href', /page=fair-finance-settlements/ );
		await expect(
			page.getByRole( 'heading', { name: 'Settlements', level: 1 } )
		).toBeVisible();
		await expect(
			inApp( page ).getByText( 'No settlements are saved yet.' )
		).toBeVisible();

		// 1. CSV import, with nothing saved from Mollie yet.
		await page
			.getByRole( 'button', { name: 'Import settlement CSV' } )
			.click();
		const dialog = page.getByRole( 'dialog', {
			name: 'Import settlement CSV',
		} );
		await expect(
			dialog.getByText( 'Choose a file first.' )
		).toBeVisible();
		await dialog.getByLabel( 'Settlement file' ).setInputFiles( {
			name: 'settlement.csv',
			mimeType: 'text/csv',
			buffer: Buffer.from( CSV, 'utf8' ),
		} );
		await expect(
			dialog.getByText(
				'The file is valid. A new settlement will be saved.'
			)
		).toBeVisible();
		await expect( dialog.getByText( 'E2E.2605.01' ) ).toBeVisible();
		await expect(
			dialog.getByText( 'Name the account first.' )
		).toBeVisible();
		await dialog.getByLabel( 'Account name' ).fill( 'Old exports' );
		await dialog
			.getByRole( 'button', { name: 'Import settlement' } )
			.click();
		await expect(
			dialog.getByText( 'The settlement was saved.' )
		).toBeVisible();
		await follow(
			page,
			dialog.getByRole( 'link', { name: 'Open settlement' } )
		);

		// The saved file: what it does not state stays unknown.
		await expect( page ).toHaveURL( /settlement=\d+/ );
		const fileUrl = page.url();
		await expect(
			page.getByRole( 'heading', { name: /Settlement E2E\.2605\.01/ } )
		).toBeVisible();
		await expect(
			inApp( page ).getByText(
				'This settlement comes from an uploaded file.',
				{
					exact: false,
				}
			)
		).toBeVisible();
		await expect(
			page.locator( '.fair-finance-settlements-facts div', {
				hasText: 'Payout amount',
			} )
		).toContainText( 'Unknown' );
		await expect( inApp( page ).getByText( 'tr_e2estl01a' ) ).toBeVisible();
		await expect(
			inApp( page ).getByText( 'Transaction fees ideal' )
		).toBeVisible();
		await expect( inApp( page ).getByText( 'Jane Example' ) ).toHaveCount(
			0
		);
		expect( await mollieRequests() ).toBe( 0 );

		// 2. Load from Mollie: every page, in steps, with progress.
		await page.goto( PAGE );
		await page
			.getByRole( 'button', { name: 'Load new', exact: true } )
			.click();
		await expect(
			inApp( page ).getByText( 'Loaded 3 new settlements from Mollie.' )
		).toBeVisible( { timeout: 30000 } );

		// The file's account is not confirmed, so its settlement stays apart.
		await expect( payoutLinks( page ) ).toHaveCount( 4 );
		await expect(
			page.getByRole( 'link', { name: 'E2E.2605.01', exact: true } )
		).toHaveCount( 2 );
		await expect( rowFor( page, 'E2E.2605.02' ) ).toContainText(
			'50.00 EUR'
		);
		await expect( rowFor( page, 'stl_e2e0003' ) ).toContainText( 'open' );

		// 3. Cancelling the confirmation keeps both records.
		const confirmIt = page.getByRole( 'button', {
			name: 'Confirm it is org_e2e0001',
		} );
		await confirmIt.click();
		await page
			.getByRole( 'dialog' )
			.getByRole( 'button', { name: 'Cancel' } )
			.click();
		await expect( page.getByRole( 'dialog' ) ).toHaveCount( 0 );
		await expect( payoutLinks( page ) ).toHaveCount( 4 );

		// Confirm the account: both sources become one record.
		await confirmIt.click();
		await page.getByRole( 'button', { name: 'Confirm account' } ).click();
		await expect(
			inApp( page ).getByText( 'Old exports is now confirmed.', {
				exact: false,
			} )
		).toBeVisible();
		await expect( payoutLinks( page ) ).toHaveCount( 3 );
		const merged = rowFor( page, 'E2E.2605.01' );
		await expect( merged ).toContainText( 'Mollie API and file' );
		await expect( merged ).toContainText( '38.55 EUR' );
		await expect( merged ).toContainText( 'Adds up to payout' );

		// 4. Disconnect Mollie: saved settlements still open, without a request.
		const requests = await mollieRequests();
		await setConnected( false );
		await page.reload();
		await expect(
			inApp( page ).getByText(
				'Saved settlements and CSV import keep working.',
				{
					exact: false,
				}
			)
		).toBeVisible();
		await expect(
			page.getByRole( 'button', { name: 'Load new', exact: true } )
		).toBeDisabled();

		await follow(
			page,
			rowFor( page, 'E2E.2605.01' ).getByRole( 'link', {
				name: 'E2E.2605.01',
			} )
		);
		await expect(
			page.getByRole( 'heading', { name: /Settlement E2E\.2605\.01/ } )
		).toBeVisible();
		await expect(
			page.locator( '.fair-finance-settlements-facts div', {
				hasText: 'Payout amount',
			} )
		).toContainText( '38.55 EUR' );
		await expect( inApp( page ).getByText( 'stl_e2e0001' ) ).toBeVisible();
		const payment = page.locator( 'tr', { hasText: 'tr_e2estl01b' } );
		await expect( payment ).toContainText( '15.00 EUR' );
		await expect( payment ).toContainText( 'Mollie API and file' );
		await expect( payment ).toContainText( 'Not imported yet' );

		// Mollie IDs open the dashboard of the settlement's own organization,
		// even though no organization is connected any more. Mollie has no
		// page per settlement, so its ID opens the settlements report.
		const settlementId = page.getByRole( 'link', { name: 'stl_e2e0001' } );
		await expect( settlementId ).toHaveAttribute(
			'href',
			'https://my.mollie.com/dashboard/org_e2e0001/reports/settlements'
		);
		await expect( settlementId ).toHaveAttribute( 'target', '_blank' );
		await expect(
			payment.getByRole( 'link', { name: 'tr_e2estl01b' } )
		).toHaveAttribute(
			'href',
			'https://my.mollie.com/dashboard/org_e2e0001/payments/tr_e2estl01b'
		);
		// The two payments add up; the fee row is listed apart and left out.
		await expect(
			page.locator( '.fair-finance-settlements-totals' )
		).toContainText( '40.00 EUR' );

		await expect(
			page.getByRole( 'button', { name: 'Refresh from Mollie' } )
		).toBeDisabled();
		expect( await mollieRequests() ).toBe( requests );

		// The file-only record was folded into Mollie's; its own address
		// says so instead of showing stale data.
		await page.goto( fileUrl );
		await expect(
			inApp( page ).getByText(
				'This settlement is not saved on this site.'
			)
		).toBeVisible();
	} );

	test( 'pages through saved settlements and filters them by account', async ( {
		page,
	} ) => {
		// 21 payouts in one account and 2 in another: 23 in all.
		for ( let n = 1; n <= 21; n++ ) {
			const number = String( n ).padStart( 2, '0' );
			await importCsv(
				'Old exports',
				`E2EOLD.${ number }`,
				`tr_e2eold${ number }`
			);
		}
		await importCsv( 'New exports', 'E2ENEW.01', 'tr_e2enew01' );
		await importCsv( 'New exports', 'E2ENEW.02', 'tr_e2enew02' );

		await page.setViewportSize( { width: 375, height: 812 } );
		await loginAsAdmin( page );
		await page.goto( PAGE );
		await expect( payoutLinks( page ) ).toHaveCount( 20 );
		await expect( list( page ) ).toContainText( 'of 2' );
		// Seven columns scroll inside the list, never the page.
		expect( await fitsScreen( page ) ).toBe( true );

		// Paging by keyboard keeps focus on the pagination.
		const next = page.getByRole( 'button', { name: 'Next page' } );
		await next.focus();
		await page.keyboard.press( 'Enter' );
		await expect( payoutLinks( page ) ).toHaveCount( 3 );
		await expect( rowFor( page, 'E2EOLD.01' ) ).toBeVisible();
		await expect( next ).toBeFocused();

		// Another account starts at page 1 with its own total.
		const account = page.getByLabel( 'Mollie account' );
		await account.selectOption( { label: 'Old exports' } );
		await expect( payoutLinks( page ) ).toHaveCount( 20 );
		await expect( rowFor( page, 'E2EOLD.21' ) ).toBeVisible();
		await expect( rowFor( page, 'E2ENEW.02' ) ).toHaveCount( 0 );
		await expect(
			list( page ).getByRole( 'combobox', { name: 'Current page' } )
		).toHaveText( '1' );
		await next.click();
		await expect( payoutLinks( page ) ).toHaveCount( 1 );

		await account.selectOption( { label: 'New exports' } );
		await expect( payoutLinks( page ) ).toHaveCount( 2 );
		await expect( next ).toHaveCount( 0 );

		await follow(
			page,
			rowFor( page, 'E2ENEW.01' ).getByRole( 'link', {
				name: 'E2ENEW.01',
			} )
		);
		await expect(
			page.getByRole( 'heading', { name: /Settlement E2ENEW\.01/ } )
		).toBeVisible();
		await follow(
			page,
			page.getByRole( 'link', { name: '← All settlements' } )
		);
		await expect( payoutLinks( page ) ).toHaveCount( 20 );
	} );

	test( 'asks for Fair Payments Connector while it is inactive', async ( {
		page,
		pluginState,
	} ) => {
		pluginState.deactivate( 'fair-payments-connector' );

		await loginAsAdmin( page );
		await page.goto( PAGE );

		await expect(
			inApp( page ).getByText(
				'Saved settlements are kept by Fair Payments Connector.',
				{ exact: false }
			)
		).toBeVisible();
		await expect( list( page ) ).toHaveCount( 0 );
	} );

	test( 'continues an interrupted import after the page is reopened', async ( {
		page,
	} ) => {
		await setState( {
			fail_match: 'stl_e2e0001/payments?from=tr_e2estl01b',
		} );

		await loginAsAdmin( page );
		await page.goto( PAGE );
		await page
			.getByRole( 'button', { name: 'Load new', exact: true } )
			.click();
		await expect(
			inApp( page ).getByText( 'A “Load new” import did not finish.' )
		).toBeVisible( { timeout: 30000 } );

		// The half-loaded settlement is marked, not presented as complete.
		const partial = rowFor( page, 'E2E.2605.01' );
		await expect( partial ).toContainText( 'Incomplete' );
		await expect( partial ).toContainText( 'Last load failed' );

		await setState( { fail_match: '' } );
		await page.reload();
		await expect(
			inApp( page ).getByText( 'A “Load new” import did not finish.' )
		).toBeVisible();
		await page.getByRole( 'button', { name: 'Continue import' } ).click();
		await expect(
			inApp( page ).getByText( 'Loaded 3 new settlements from Mollie.' )
		).toBeVisible( { timeout: 30000 } );

		const complete = rowFor( page, 'E2E.2605.01' );
		await expect( complete ).toContainText( 'Adds up to payout' );
		await expect( complete ).not.toContainText( 'Last load failed' );
		await expect( payoutLinks( page ) ).toHaveCount( 3 );
	} );

	test( 'loads only what is new, and everything again on request', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( PAGE );

		// Load new is the main action; Reload all is the lesser one.
		const loadNew = page.getByRole( 'button', {
			name: 'Load new',
			exact: true,
		} );
		const reloadAll = page.getByRole( 'button', {
			name: 'Reload all',
			exact: true,
		} );
		await expect( loadNew ).toHaveClass( /is-primary/ );
		await expect( reloadAll ).not.toHaveClass( /is-primary/ );

		await loadNew.click();
		await expect(
			inApp( page ).getByText( 'Loaded 3 new settlements from Mollie.' )
		).toBeVisible( { timeout: 30000 } );
		const afterFirst = await mollieRequests();

		// Nothing new: only the two list pages are read again.
		await loadNew.click();
		await expect(
			inApp( page ).getByText(
				'Nothing new: all 3 settlements Mollie lists are already saved.'
			)
		).toBeVisible( { timeout: 30000 } );
		expect( ( await mollieRequests() ) - afterFirst ).toBe( 2 );
		await expect( payoutLinks( page ) ).toHaveCount( 3 );

		await reloadAll.click();
		await expect(
			inApp( page ).getByText( 'Loaded 3 settlements from Mollie.' )
		).toBeVisible( { timeout: 30000 } );
		expect( ( await mollieRequests() ) - afterFirst ).toBeGreaterThan( 4 );
		await expect( payoutLinks( page ) ).toHaveCount( 3 );
	} );

	test( 'shows what a refresh changed and keeps the earlier data on failure', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( PAGE );
		await page
			.getByRole( 'button', { name: 'Load new', exact: true } )
			.click();
		await expect(
			inApp( page ).getByText( 'Loaded 3 new settlements from Mollie.' )
		).toBeVisible( { timeout: 30000 } );

		await follow(
			page,
			rowFor( page, 'E2E.2605.01' ).getByRole( 'link', {
				name: 'E2E.2605.01',
			} )
		);
		const payout = page.locator( '.fair-finance-settlements-facts div', {
			hasText: 'Payout amount',
		} );
		await expect( payout ).toContainText( '38.55 EUR' );

		// Mollie reports new amounts, but the refresh fails half-way.
		await setState( {
			variant: 'changed',
			fail_match: 'stl_e2e0001/payments?from=tr_e2estl01b',
		} );
		await page
			.getByRole( 'button', { name: 'Refresh from Mollie' } )
			.click();
		await expect(
			page.getByRole( 'button', { name: 'Try again' } )
		).toBeVisible( { timeout: 30000 } );
		await expect( payout ).toContainText( '38.55 EUR' );

		await setState( { fail_match: '' } );
		await page.getByRole( 'button', { name: 'Try again' } ).click();
		await expect(
			inApp( page ).getByText( 'Refreshed from Mollie.' )
		).toBeVisible( {
			timeout: 30000,
		} );
		await expect( payout ).toContainText( '37.55 EUR' );
		await expect(
			inApp( page ).getByText(
				'Mollie reported different data for this settlement on a later refresh.',
				{ exact: false }
			)
		).toBeVisible();
	} );

	test( 'totals the movements and links parent payments on a phone', async ( {
		page,
	} ) => {
		await page.setViewportSize( { width: 375, height: 812 } );
		await loginAsAdmin( page );
		await page.goto( PAGE );
		await page
			.getByRole( 'button', { name: 'Load new', exact: true } )
			.click();
		await expect(
			inApp( page ).getByText( 'Loaded 3 new settlements from Mollie.' )
		).toBeVisible( { timeout: 30000 } );

		await follow(
			page,
			rowFor( page, 'E2E.2605.02' ).getByRole( 'link', {
				name: 'E2E.2605.02',
			} )
		);

		// A refund keeps its own ID and links the payment it belongs to.
		const refund = page.locator( 'tr', { hasText: 're_e2estl02a' } );
		await expect(
			refund.getByRole( 'link', { name: 're_e2estl02a' } )
		).toHaveCount( 0 );
		const parent = refund.getByRole( 'link', { name: 'tr_e2estl02b' } );
		await expect( parent ).toBeVisible();
		await expect( parent ).toHaveAttribute(
			'href',
			'https://my.mollie.com/dashboard/org_e2e0001/payments/tr_e2estl02b'
		);

		// 30.00 + 36.80 + 30.00 - 10.00 - 6.80, as shown, deductions included.
		const totals = page.locator( '.fair-finance-settlements-totals' );
		await expect(
			totals.getByRole( 'rowheader', { name: 'Totals' } )
		).toBeVisible();
		const settled = totals.locator( 'td[data-label="Settled"]' );
		await expect( settled ).toBeVisible();
		await expect( settled ).toContainText( '80.00 EUR' );
		await expect( totals ).not.toContainText( 'Partial' );

		// The stacked layout fits the screen without sideways scrolling.
		expect(
			await page.evaluate(
				() =>
					document.documentElement.scrollWidth <=
					document.documentElement.clientWidth
			)
		).toBe( true );
	} );

	// Synthetic report: 0.7545 + 1.5300 + 1.3700 + 0.2500 - 0.0045 = 3.9000.
	test( 'explains a settlement from the Mollie report at full precision on a phone', async ( {
		page,
	} ) => {
		await setState( { variant: 'precise' } );
		await page.setViewportSize( { width: 375, height: 812 } );
		await loginAsAdmin( page );
		await page.goto( PAGE );
		await page
			.getByRole( 'button', { name: 'Load new', exact: true } )
			.click();
		await expect(
			inApp( page ).getByText( 'Loaded 3 new settlements from Mollie.' )
		).toBeVisible( { timeout: 30000 } );

		await follow(
			page,
			rowFor( page, 'E2E.2605.01' ).getByRole( 'link', {
				name: 'E2E.2605.01',
			} )
		);

		const report = page.locator( '.fair-finance-settlements-report' );
		const summaryRow = ( label ) =>
			report.locator( '.fair-finance-settlements-summary > div', {
				has: page.getByText( label, { exact: true } ),
			} );
		const checkSummary = async () => {
			await expect(
				report.getByRole( 'heading', { name: 'Settlement summary' } )
			).toBeVisible();
			await expect( report ).toContainText( 'Source: Mollie API.' );
			await expect( summaryRow( 'Revenue reported' ) ).toContainText(
				'40.00 EUR'
			);
			// Fractional cents are kept, not rounded to -3.90.
			await expect( summaryRow( 'Costs and adjustments' ) ).toContainText(
				'-3.9000 EUR'
			);
			await expect( summaryRow( 'Report net' ) ).toContainText(
				'36.1000 EUR'
			);
			await expect( summaryRow( 'Payout' ) ).toContainText( '36.10 EUR' );
			await expect(
				summaryRow( 'Difference from payout' )
			).toContainText( '0.0000 EUR' );
			await expect(
				report.getByText( 'The report net equals the payout exactly.' )
			).toBeVisible();
		};
		await checkSummary();
		// Nothing is unknown any more and nothing needs review.
		await expect( inApp( page ) ).not.toContainText( 'To review' );
		await expect( report ).not.toContainText( 'Unknown' );

		// The breakdown opens on request, grouped by period.
		const breakdown = report.getByRole( 'button', {
			name: 'Show Mollie report breakdown',
		} );
		await expect( breakdown ).toHaveAttribute( 'aria-expanded', 'false' );
		await breakdown.click();
		await expect(
			report.getByRole( 'heading', { name: 'Period 2026-05' } )
		).toBeVisible();
		await expect( report ).toContainText( 'Mollie invoice: 2026.10001' );

		const rounding = report.locator( 'tr', {
			hasText: 'Rounding difference',
		} );
		await expect(
			rounding.locator( 'td[data-label="Gross amount"]' )
		).toContainText( '-0.0045 EUR' );
		// A negative cost increases the payout.
		await expect(
			rounding.locator( 'td[data-label="Effect on payout"]' )
		).toContainText( '0.0045 EUR' );
		await expect(
			rounding.locator( 'td[data-label="Count"]' )
		).toContainText( 'Not provided by Mollie' );

		// Net, VAT and rates are a line's own labelled details.
		await report
			.getByRole( 'button', { name: 'Show details of Credit card' } )
			.click();
		const details = report.locator(
			'.fair-finance-settlements-line-details'
		);
		await expect( details ).toHaveCount( 1 );
		await expect( details ).toContainText( 'Net amount' );
		await expect( details ).toContainText( '1.2645 EUR' );
		await expect( details ).toContainText( '0.2655 EUR' );
		await expect( details ).toContainText( 'Fixed fee rate' );
		await expect( details ).toContainText( '0.25 EUR' );
		await expect( details ).toContainText( '1.8%' );

		// The movements total still adds up the movements, not the report.
		const settled = page.locator(
			'.fair-finance-settlements-totals td[data-label="Settled"]'
		);
		await expect( settled ).toContainText( '40.00 EUR' );
		await expect( settled ).not.toContainText( '36.10' );

		// Opened breakdown and details fit the screen without sideways scrolling.
		expect(
			await page.evaluate(
				() =>
					document.documentElement.scrollWidth <=
					document.documentElement.clientWidth
			)
		).toBe( true );

		// The saved report reopens while Mollie is disconnected.
		const before = await mollieRequests();
		await setConnected( false );
		await page.reload();
		await checkSummary();
		expect( await mollieRequests() ).toBe( before );
	} );

	test( 'loads report details of a settlement saved earlier on refresh', async ( {
		page,
	} ) => {
		await setState( { variant: 'precise' } );
		await loginAsAdmin( page );
		await page.goto( PAGE );
		await page
			.getByRole( 'button', { name: 'Load new', exact: true } )
			.click();
		await expect(
			inApp( page ).getByText( 'Loaded 3 new settlements from Mollie.' )
		).toBeVisible( { timeout: 30000 } );
		// As saved before report details were kept.
		await setState( { forget_reports: true } );

		await follow(
			page,
			rowFor( page, 'E2E.2605.01' ).getByRole( 'link', {
				name: 'E2E.2605.01',
			} )
		);

		const report = page.locator( '.fair-finance-settlements-report' );
		await expect(
			report.getByText( 'Refresh to load report details' )
		).toBeVisible();
		await expect( report ).not.toContainText( 'Report net' );
		// The earlier record stays readable.
		await expect(
			page.locator( '.fair-finance-settlements-facts div', {
				hasText: 'Payout amount',
			} )
		).toContainText( '36.10 EUR' );

		await page
			.getByRole( 'button', { name: 'Refresh from Mollie' } )
			.click();
		await expect(
			inApp( page ).getByText( 'Refreshed from Mollie.' )
		).toBeVisible( { timeout: 30000 } );

		await expect(
			report.locator( '.fair-finance-settlements-summary > div', {
				hasText: 'Report net',
			} )
		).toContainText( '36.1000 EUR' );
		await expect(
			report.getByText( 'Refresh to load report details' )
		).toHaveCount( 0 );
		// Gaining report details is not reported as Mollie changing its data.
		await expect( inApp( page ) ).not.toContainText(
			'Mollie reported different data'
		);
	} );

	test( 'keeps reconciliation usable and links it to saved settlements', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto(
			'/wp-admin/admin.php?page=fair-finance-reconciliation'
		);
		await expect(
			page.getByRole( 'heading', { name: 'Reconciliation', level: 1 } )
		).toBeVisible();

		// The existing settlement-matching import is still there.
		await page
			.getByRole( 'button', { name: 'Import settlement CSV' } )
			.click();
		const legacy = page.getByRole( 'dialog' );
		await expect( legacy ).toBeVisible();
		await legacy
			.getByRole( 'button', { name: /Cancel|Close/ } )
			.first()
			.click();

		await follow(
			page,
			page.getByRole( 'link', { name: 'Saved settlements' } )
		);
		await expect( page ).toHaveURL( /page=fair-finance-settlements/ );
		await expect(
			page.getByRole( 'heading', { name: 'Settlements', level: 1 } )
		).toBeVisible();
	} );
	for ( const origin of [ 'api', 'csv' ] ) {
		test( `reconciles a saved ${ origin } settlement locally, completes Partial, and flags later changes`, async ( {
			page,
		} ) => {
			const cleanup = await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: { action: 'cleanup' },
			} );
			expect( cleanup.ok() ).toBeTruthy();
			const response = await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: { origin, missing: true },
			} );
			const fixture = await response.json();
			await loginAsAdmin( page );
			await page.goto(
				`${ PAGE }&settlement=${ fixture.settlement_id }`
			);
			await expect(
				page.getByRole( 'link', { name: 'Reconcile', exact: true } )
			).toHaveAttribute(
				'href',
				`admin.php?page=fair-finance-reconciliation&settlement=${ fixture.settlement_id }`
			);
			const before = await mollieRequests();
			await setConnected( false );
			await page.goto(
				`/wp-admin/admin.php?page=fair-finance-reconciliation&settlement=${ fixture.settlement_id }`
			);
			await expect(
				page.getByRole( 'heading', {
					name: 'Reconcile settlement RECONCILE.2605.01',
				} )
			).toBeVisible();
			// The default filter shows Mollie transfers; the fixture's
			// description is matched by its payout reference instead.
			await page
				.getByLabel( 'Filter by description' )
				.fill( 'RECONCILE.2605.01' );
			await page
				.getByLabel( 'Bank entry', { exact: true } )
				.selectOption( String( fixture.entry_id ) );
			// Narrowing or clearing the filter keeps the chosen entry.
			const bankEntry = page.getByLabel( 'Bank entry', { exact: true } );
			await page
				.getByLabel( 'Filter by description' )
				.fill( 'no such entry' );
			await expect( bankEntry ).toHaveValue( String( fixture.entry_id ) );
			await page.getByRole( 'button', { name: 'Reset search' } ).click();
			await expect(
				page.getByLabel( 'Filter by description' )
			).toHaveValue( '' );
			await expect( bankEntry ).toHaveValue( String( fixture.entry_id ) );
			await page.getByLabel( 'Bank entry currency' ).fill( 'EUR' );
			await page.getByLabel( /I confirm this bank entry/ ).check();
			await page
				.getByRole( 'button', { name: 'Refresh local preview' } )
				.click();
			await expect(
				page.getByRole( 'button', { name: 'Save as Partial' } )
			).toBeEnabled();
			await expect(
				page.getByRole( 'button', { name: 'Confirm Fully reconciled' } )
			).toBeDisabled();
			await page
				.getByRole( 'button', { name: 'Save as Partial' } )
				.click();
			await page
				.getByRole( 'dialog' )
				.getByRole( 'button', { name: 'Save reconciliation decision' } )
				.click();
			await expect( page.getByRole( 'dialog' ) ).toHaveCount( 0 );
			await expect(
				page.locator( '.fair-finance-saved-review > p strong' )
			).toHaveText( 'Partial' );
			await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: { action: 'arrive' },
			} );
			await page
				.getByRole( 'button', { name: 'Refresh local preview' } )
				.click();
			await expect(
				page.getByRole( 'button', { name: 'Confirm Fully reconciled' } )
			).toBeEnabled();
			await page
				.getByRole( 'button', { name: 'Confirm Fully reconciled' } )
				.click();
			await page
				.getByRole( 'dialog' )
				.getByRole( 'button', { name: 'Save reconciliation decision' } )
				.click();
			await expect(
				page.locator( '.fair-finance-saved-review > p strong' )
			).toHaveText( 'Fully reconciled' );
			await page.reload();
			await expect(
				page.locator( '.fair-finance-saved-review > p strong' )
			).toHaveText( 'Fully reconciled' );
			expect( await mollieRequests() ).toBe( before );
			await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: {
					action: 'source_change',
					settlement_id: fixture.settlement_id,
				},
			} );
			await page
				.getByRole( 'button', { name: 'Refresh local preview' } )
				.click();
			await expect(
				page.locator( '.fair-finance-saved-review > p strong' )
			).toHaveText( 'Needs review' );
			await page.setViewportSize( { width: 375, height: 812 } );
			expect(
				await page.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						document.documentElement.clientWidth
				)
			).toBe( true );
			await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: { action: 'cleanup' },
			} );
		} );
	}

	test( 'opens the selected local transaction from settlement review', async ( {
		page,
	} ) => {
		await api.post( `${ HELPERS }/reconciliation`, {
			headers: adminHeaders,
			data: { action: 'cleanup' },
		} );
		try {
			const response = await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: { origin: 'csv' },
			} );
			expect( response.ok(), await response.text() ).toBeTruthy();
			const fixture = await response.json();
			const [ , second ] = fixture.transaction_ids;
			await loginAsAdmin( page );
			await page.goto(
				`/wp-admin/admin.php?page=fair-finance-reconciliation&settlement=${ fixture.settlement_id }`
			);
			const link = page.getByRole( 'link', {
				name: `#${ second }`,
				exact: true,
			} );
			const href = `admin.php?page=fair-payments-connector-transaction&transaction_id=${ second }`;
			await expect( link ).toHaveAttribute( 'href', href );
			// Clicking stalls headless rendering here; open the address directly.
			await page.goto( `/wp-admin/${ href }` );
			await expect(
				page.getByRole( 'heading', {
					level: 1,
					name: new RegExp( `^Transaction #\\s*${ second }\\b` ),
				} )
			).toBeVisible();
			await expect(
				page.getByText( 'Reconcile fixture payment 2' )
			).toBeVisible();
		} finally {
			await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: { action: 'cleanup' },
			} );
		}
	} );

	test( 'splits a fee-bearing payout alike from settlement review and from the bank-transfer screen', async ( {
		page,
	} ) => {
		const seed = async () => {
			await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: { action: 'cleanup' },
			} );
			// Another saved settlement listing the same payments would make
			// the manual match's settlement evidence ambiguous.
			await api.post( `${ HELPERS }/reset`, {
				headers: adminHeaders,
				data: {},
			} );
			const res = await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: { origin: 'csv' },
			} );
			expect( res.ok() ).toBeTruthy();
			return res.json();
		};
		const children = async ( entryId ) => {
			const res = await api.get(
				'/wp-json/fair-finance/v1/financial-entries?per_page=100',
				{ headers: adminHeaders }
			);
			const parent = ( await res.json() ).entries.find(
				( entry ) => entry.id === entryId
			);
			return ( parent.children || [] ).map( ( child ) => [
				child.amount,
				child.description,
				child.budget_id,
				child.event_url,
			] );
		};
		try {
			let fixture = await seed();
			await loginAsAdmin( page );
			await page.goto(
				`/wp-admin/admin.php?page=fair-finance-reconciliation&settlement=${ fixture.settlement_id }&entry_id=${ fixture.entry_id }`
			);
			await page.getByLabel( 'Bank entry currency' ).fill( 'EUR' );
			await page.getByLabel( /I confirm this bank entry/ ).check();
			await page
				.getByRole( 'button', { name: 'Refresh local preview' } )
				.click();
			const proposal = page.locator(
				'.fair-finance-allocation-proposal'
			);
			const fee = proposal.locator( 'tr', {
				hasText: 'Reconcile fixture aggregate fees',
			} );
			await expect( fee ).toContainText( '-1.45 EUR' );
			await expect( fee ).toContainText(
				'Settlement-level fee or adjustment'
			);
			await expect(
				page.getByLabel( 'Create the supported movement allocations' )
			).toHaveCount( 0 );
			await page
				.getByRole( 'button', { name: 'Confirm Fully reconciled' } )
				.click();
			await expect( page.getByRole( 'dialog' ) ).toContainText(
				'also split into the proposed allocations'
			);
			await page
				.getByRole( 'dialog' )
				.getByRole( 'button', { name: 'Save reconciliation decision' } )
				.click();
			await expect(
				page.locator( '.fair-finance-saved-review > p strong' )
			).toHaveText( 'Fully reconciled' );
			await expect( proposal ).toContainText(
				'This bank entry is already split.'
			);
			const fromSettlement = await children( fixture.entry_id );
			expect( fromSettlement.map( ( [ amount ] ) => amount ) ).toEqual( [
				25, 15, -1.45,
			] );

			fixture = await seed();
			await page.goto(
				'/wp-admin/admin.php?page=fair-finance-reconciliation'
			);
			await page
				.getByLabel( 'Filter by description' )
				.fill( 'Reconcile fixture RECONCILE' );
			await page
				.locator( 'tr', {
					has: page.getByRole( 'link', {
						name: `Entry #${ fixture.entry_id }, 2026-05-02`,
					} ),
				} )
				.getByRole( 'button', { name: 'Select' } )
				.click();
			for ( const description of [
				'Reconcile fixture payment 1',
				'Reconcile fixture payment 2',
			] ) {
				await page
					.locator( 'tr', { hasText: description } )
					.getByRole( 'checkbox' )
					.check();
			}
			await expect(
				page
					.locator( '.fair-finance-allocation-proposal tr', {
						hasText: 'Reconcile fixture aggregate fees',
					} )
					.first()
			).toContainText( '-1.45 EUR' );
			await page.getByRole( 'button', { name: 'Confirm Match' } ).click();
			await expect(
				page
					.locator( '.components-notice__content' )
					.getByText(
						'Transactions matched and the entry was split into 3 allocations.'
					)
			).toBeVisible();
			expect( await children( fixture.entry_id ) ).toEqual(
				fromSettlement
			);
			await page.setViewportSize( { width: 375, height: 812 } );
			expect(
				await page.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						document.documentElement.clientWidth
				)
			).toBe( true );
		} finally {
			await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: { action: 'cleanup' },
			} );
		}
	} );

	test( 'reconciles a new compensated settlement at net payment amounts', async ( {
		page,
	} ) => {
		const fixtureCall = async ( data ) => {
			const res = await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data,
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
			return res.json();
		};
		const children = async ( entryId ) => {
			const res = await api.get(
				'/wp-json/fair-finance/v1/financial-entries?per_page=100',
				{ headers: adminHeaders }
			);
			const parent = ( await res.json() ).entries.find(
				( entry ) => entry.id === entryId
			);
			return parent.children || [];
		};
		try {
			await fixtureCall( { action: 'cleanup' } );
			// Fees recorded on every payment plus an invoice compensation (#2344).
			const fixture = await fixtureCall( {
				origin: 'api',
				variant: 'compensation',
				transaction_fees: true,
			} );
			await loginAsAdmin( page );
			await page.goto(
				`/wp-admin/admin.php?page=fair-finance-reconciliation&settlement=${ fixture.settlement_id }&entry_id=${ fixture.entry_id }`
			);
			await page.getByLabel( 'Bank entry currency' ).fill( 'EUR' );
			await page.getByLabel( /I confirm this bank entry/ ).check();
			await page
				.getByRole( 'button', { name: 'Refresh local preview' } )
				.click();
			const proposal = page.locator(
				'.fair-finance-allocation-proposal'
			);
			await expect( proposal ).toContainText( '24.10 EUR' );
			await expect( proposal ).toContainText( '14.45 EUR' );
			await expect(
				proposal.locator( 'tr', {
					hasText: 'Reconcile fixture invoice compensation',
				} )
			).toContainText( '0.02 EUR' );
			for ( const width of [ 375, 768 ] ) {
				await page.setViewportSize( { width, height: 900 } );
				expect(
					await page.evaluate(
						() =>
							document.documentElement.scrollWidth <=
							document.documentElement.clientWidth
					)
				).toBe( true );
			}
			await page.setViewportSize( { width: 1280, height: 900 } );
			await page
				.getByRole( 'button', { name: 'Confirm Fully reconciled' } )
				.click();
			await page
				.getByRole( 'dialog' )
				.getByRole( 'button', { name: 'Save reconciliation decision' } )
				.click();
			await expect(
				page.locator( '.fair-finance-saved-review > p strong' )
			).toHaveText( 'Fully reconciled' );
			expect(
				( await children( fixture.entry_id ) ).map(
					( child ) => child.amount
				)
			).toEqual( [ 24.1, 14.45, 0.02 ] );
		} finally {
			await fixtureCall( { action: 'cleanup' } );
		}
	} );

	test( 'a completed split offers no recalculation and keeps its saved split after an ordinary edit', async ( {
		page,
	} ) => {
		const fixtureCall = async ( data ) => {
			const res = await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data,
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
			return res.json();
		};
		const ROOT = '/wp-json/fair-finance/v1/reconciliation/settlements';
		const children = async ( entryId ) => {
			const res = await api.get(
				'/wp-json/fair-finance/v1/financial-entries?per_page=100',
				{ headers: adminHeaders }
			);
			const parent = ( await res.json() ).entries.find(
				( entry ) => entry.id === entryId
			);
			return parent.children || [];
		};
		try {
			await fixtureCall( { action: 'cleanup' } );
			const fixture = await fixtureCall( {
				origin: 'api',
				variant: 'compensation',
			} );
			const selection = {
				entry_id: fixture.entry_id,
				currency: 'EUR',
				account_id: fixture.account_id,
			};
			const preview = await (
				await api.post(
					`${ ROOT }/${ fixture.settlement_id }/preview`,
					{
						headers: adminHeaders,
						data: selection,
					}
				)
			).json();
			const confirmed = await api.post(
				`${ ROOT }/${ fixture.settlement_id }/confirm`,
				{
					headers: adminHeaders,
					data: {
						...selection,
						fingerprint: preview.fingerprint,
						state: 'full',
					},
				}
			);
			expect( confirmed.ok(), await confirmed.text() ).toBeTruthy();
			const before = await children( fixture.entry_id );
			await fixtureCall( {
				action: 'categorize',
				entry_id: before[ 0 ].id,
				tag: 'workshop',
			} );
			await fixtureCall( {
				action: 'categorize',
				entry_id: before[ 2 ].id,
				tag: 'fees',
			} );
			await fixtureCall( { action: 'record_fees' } );

			// An ordinary edit in the split editor (#2344).
			await loginAsAdmin( page );
			await page.goto(
				`/wp-admin/admin.php?page=fair-finance-entries&entry_id=${ fixture.entry_id }`
			);
			await page.getByRole( 'button', { name: /^Edit split/ } ).click();
			const editor = page.getByRole( 'dialog', { name: 'Edit Split' } );
			await editor
				.getByLabel( 'Description' )
				.first()
				.fill( 'Workshop ticket' );
			await editor
				.getByRole( 'button', { name: 'Update Split' } )
				.click();
			await expect( editor ).toHaveCount( 0 );
			const saved = await children( fixture.entry_id );
			expect(
				saved.map( ( child ) => [
					child.id,
					child.amount,
					child.tag,
					child.description,
				] )
			).toEqual( [
				[ before[ 0 ].id, 25, 'workshop', 'Workshop ticket' ],
				[
					before[ 1 ].id,
					15,
					before[ 1 ].tag,
					before[ 1 ].description,
				],
				[ before[ 2 ].id, -1.43, 'fees', before[ 2 ].description ],
			] );

			await page.goto(
				`/wp-admin/admin.php?page=fair-finance-reconciliation&settlement=${ fixture.settlement_id }`
			);
			// Recording the fees changed the evidence, which asks for review
			// but never re-proposes the existing split.
			await expect(
				page.locator( '.fair-finance-saved-review > p strong' )
			).toHaveText( 'Needs review' );
			await expect(
				page.locator( '.fair-finance-allocation-proposal' )
			).toContainText( 'This bank entry is already split.' );
			await expect(
				page.getByRole( 'button', { name: /recalculation/i } )
			).toHaveCount( 0 );
			// Newer fee evidence never rewrites the completed split.
			expect(
				( await children( fixture.entry_id ) ).map( ( child ) => [
					child.id,
					child.amount,
					child.tag,
				] )
			).toEqual( [
				[ before[ 0 ].id, 25, 'workshop' ],
				[ before[ 1 ].id, 15, before[ 1 ].tag ],
				[ before[ 2 ].id, -1.43, 'fees' ],
			] );
		} finally {
			await fixtureCall( { action: 'cleanup' } );
		}
	} );

	test( 'suggests a saved settlement for a bank entry, reviews it with that entry, and shows the association', async ( {
		page,
	} ) => {
		await api.post( `${ HELPERS }/reconciliation`, {
			headers: adminHeaders,
			data: { action: 'cleanup' },
		} );
		const response = await api.post( `${ HELPERS }/reconciliation`, {
			headers: adminHeaders,
			data: { origin: 'csv', missing: true },
		} );
		const fixture = await response.json();
		// A failed step must not leave a decision behind for other tests.
		try {
			const before = await mollieRequests();
			await setConnected( false );
			await loginAsAdmin( page );
			await page.goto(
				'/wp-admin/admin.php?page=fair-finance-reconciliation'
			);
			await page
				.getByLabel( 'Filter by description' )
				.fill( 'Reconcile fixture RECONCILE' );
			const row = page.locator( 'tr', {
				has: page.getByRole( 'link', {
					name: `Entry #${ fixture.entry_id }, 2026-05-02`,
				} ),
			} );
			await row.getByRole( 'button', { name: 'Select' } ).click();
			const suggestion = page.locator(
				'.fair-finance-settlement-suggestions > li',
				{ hasText: 'RECONCILE.2605.01' }
			);
			await expect( suggestion ).toContainText(
				'Payout reference appears in the bank description.'
			);
			await expect( suggestion ).toContainText( 'Not reconciled' );
			// The transaction workflow is still alongside.
			await expect( page.getByText( 'Matching entry:' ) ).toBeVisible();
			await suggestion
				.getByRole( 'button', { name: 'Review settlement' } )
				.click();
			await expect(
				page.getByRole( 'heading', {
					name: 'Reconcile settlement RECONCILE.2605.01',
				} )
			).toBeVisible();
			await expect( page ).toHaveURL(
				new RegExp(
					`settlement=${ fixture.settlement_id }&entry_id=${ fixture.entry_id }`
				)
			);
			// Carried over even though the default filter hides it.
			await expect(
				page.getByLabel( 'Bank entry', { exact: true } )
			).toHaveValue( String( fixture.entry_id ) );
			await page.getByLabel( 'Bank entry currency' ).fill( 'EUR' );
			await page.getByLabel( /I confirm this bank entry/ ).check();
			await page
				.getByRole( 'button', { name: 'Refresh local preview' } )
				.click();
			await page
				.getByRole( 'button', { name: 'Save as Partial' } )
				.click();
			await page
				.getByRole( 'dialog' )
				.getByRole( 'button', { name: 'Save reconciliation decision' } )
				.click();
			await expect(
				page.locator( '.fair-finance-saved-review > p strong' )
			).toHaveText( 'Partial' );

			await page.goto(
				'/wp-admin/admin.php?page=fair-finance-reconciliation'
			);
			await page
				.getByRole( 'button', { name: /^Matched Entries/ } )
				.click();
			const matched = page
				.locator( 'div', {
					has: page.getByRole( 'link', {
						name: `Entry #${ fixture.entry_id }, 2026-05-02`,
					} ),
				} )
				.last();
			await expect( matched ).toContainText(
				'Settlement RECONCILE.2605.01 · 38.55 EUR · Partial'
			);
			await expect(
				matched.getByRole( 'button', { name: 'Unmatch All' } )
			).toHaveCount( 0 );
			await page.setViewportSize( { width: 375, height: 812 } );
			expect(
				await page.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						document.documentElement.clientWidth
				)
			).toBe( true );
			expect( await mollieRequests() ).toBe( before );
		} finally {
			await api.post( `${ HELPERS }/reconciliation`, {
				headers: adminHeaders,
				data: { action: 'cleanup' },
			} );
		}
	} );
} );
