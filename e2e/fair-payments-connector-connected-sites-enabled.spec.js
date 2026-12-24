import { test, expect, request } from '@playwright/test';
import { loginAsAdmin, ADMIN_USER, ADMIN_PASSWORD } from './support/wp-cli.js';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

test.describe( 'Connected Site availability (#1619)', () => {
	const LIST_PAGE =
		'/wp-admin/admin.php?page=fair-payments-connector-connected-sites';
	const SITES_ROUTE =
		'/wp-json/fair-payments-connector/v1/admin/connected-sites';
	let api;
	let siteId;
	let siteLabel;
	let otherId;
	let otherLabel;

	const createSite = async ( label ) => {
		const res = await api.post( SITES_ROUTE, {
			headers: adminHeaders,
			data: {
				label,
				base_url: 'https://e2e-connected-site.invalid',
				token: 'e2e-test-token',
			},
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return ( await res.json() ).id;
	};

	test.beforeAll( async ( { baseURL } ) => {
		api = await request.newContext( { baseURL } );
		siteLabel = `E2E toggle ${ Date.now() }`;
		otherLabel = `E2E paused ${ Date.now() }`;
		siteId = await createSite( siteLabel );
		otherId = await createSite( otherLabel );
		const res = await api.put( `${ SITES_ROUTE }/${ otherId }`, {
			headers: adminHeaders,
			data: { enabled: false },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	} );

	test.afterAll( async () => {
		for ( const id of [ siteId, otherId ].filter( Boolean ) ) {
			await api.delete( `${ SITES_ROUTE }/${ id }`, {
				headers: adminHeaders,
			} );
		}
		await api.dispose();
	} );

	test( 'a disabled site cannot be imported from External Updates, and re-enabling restores it (#1695)', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );

		const importButton = () =>
			page.getByRole( 'button', {
				name: `Import transactions from ${ siteLabel }`,
			} );

		// The newly created site is enabled by default and can be imported.
		await page.goto(
			'/wp-admin/admin.php?page=fair-payments-connector-external-updates'
		);
		await expect( importButton() ).toBeEnabled();

		// Disable it from the Connected Sites management page.
		await page.goto( LIST_PAGE );
		const row = page.locator( 'tr', { hasText: siteLabel } );
		await row.getByRole( 'button', { name: 'Disable' } ).click();
		await expect(
			row.getByText( 'Disabled', { exact: true } )
		).toBeVisible();

		// Only that site changed, and the change is stored.
		await page.reload();
		await expect(
			row.getByRole( 'button', { name: 'Enable' } )
		).toBeVisible();
		await expect(
			page
				.locator( 'tr', { hasText: otherLabel } )
				.getByText( 'Disabled', { exact: true } )
		).toBeVisible();

		// It stays listed with the reason, but cannot be imported.
		await page.goto(
			'/wp-admin/admin.php?page=fair-payments-connector-external-updates'
		);
		await expect( importButton() ).toBeDisabled();
		await expect(
			page
				.locator( 'li', { hasText: siteLabel } )
				.getByText(
					'Disabled. Enable it on the Connected Sites page to import from it.'
				)
		).toBeVisible();

		// Re-enable it and confirm it can be imported again.
		await page.goto( LIST_PAGE );
		await row.getByRole( 'button', { name: 'Enable' } ).click();
		await expect(
			row.getByText( 'Enabled', { exact: true } )
		).toBeVisible();

		await page.goto(
			'/wp-admin/admin.php?page=fair-payments-connector-external-updates'
		);
		await expect( importButton() ).toBeEnabled();
	} );

	test( 'actions stay in view on a phone, and dialogs and row changes keep keyboard focus (#2832)', async ( {
		page,
	} ) => {
		await page.setViewportSize( { width: 375, height: 812 } );
		await loginAsAdmin( page );
		await page.goto( LIST_PAGE );

		const row = page.locator( 'tr', { hasText: siteLabel } );
		const action = ( name ) => row.getByRole( 'button', { name } );
		await expect( action( 'Test' ) ).toBeVisible();
		// Scroll down only, so buttons cut off at the side still fail.
		await row.evaluate( ( element ) =>
			window.scrollBy( 0, element.getBoundingClientRect().top - 200 )
		);
		for ( const name of [ 'Test', 'Edit', 'Disable', 'Remove' ] ) {
			await expect( action( name ) ).toBeInViewport( { ratio: 1 } );
		}
		expect(
			await page.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth
			)
		).toBeLessThanOrEqual( 0 );

		// Closing a dialog returns to the button that opened it.
		await action( 'Edit' ).press( 'Enter' );
		await expect(
			page.getByRole( 'dialog', { name: 'Edit Connected Site' } )
		).toBeVisible();
		await page.keyboard.press( 'Escape' );
		await expect( action( 'Edit' ) ).toBeFocused();

		await action( 'Remove' ).press( 'Enter' );
		const dialog = page.getByRole( 'dialog', {
			name: `Remove connected site — ${ siteLabel }`,
		} );
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
		await expect( action( 'Remove' ) ).toBeFocused();

		// The table is inert while it reloads; focus comes back afterwards.
		await action( 'Disable' ).press( 'Enter' );
		await expect( action( 'Enable' ) ).toBeFocused();

		// The removed row takes its buttons along.
		await action( 'Remove' ).press( 'Enter' );
		await dialog.getByRole( 'button', { name: 'Remove site' } ).click();
		await expect( row ).toHaveCount( 0 );
		await expect(
			page.getByRole( 'button', { name: 'Add Site' } )
		).toBeFocused();
		siteId = null;
	} );
} );
