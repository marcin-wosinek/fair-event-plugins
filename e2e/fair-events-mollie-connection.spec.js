/**
 * E2E: connecting Mollie from Fair Events' Settings → Payments (#2741).
 *
 * Each describe block installs its own WordPress next to the shared tests
 * site (e2e/drop-ins/db.php, e2e/support/fresh-site.js), and the browser
 * selects it with the X-Fair-E2E-Site header. Those sites use their stored
 * Mollie grant (`fair_e2e_mollie_real_grant`) instead of the fake
 * connection the other specs force. The browser's trip to the OAuth
 * service is simulated with a route that sends it straight back with a
 * handoff code; e2e/mu-plugins/fair-e2e-fair-events-mollie.php answers the
 * server-to-server redemption and records outgoing requests.
 *
 * - Fair Events only: a fresh site connects in test mode, then the
 *   organizer switches to live mode after a confirmation.
 * - With Fair Payments Connector: the tab shows the Connector's connection,
 *   links to its settings, offers no connect button and calls nothing.
 */

import { randomBytes } from 'node:crypto';
import { test, expect, request } from '@playwright/test';
import { installFreshSite, dropFreshSite } from './support/fresh-site.js';
import { ADMIN_USER, ADMIN_PASSWORD } from './support/wp-cli.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8889';
const PAYMENTS_PATH =
	'/wp-admin/admin.php?page=fair-events-settings&tab=payments';
const CONTROL = '/wp-json/fair-e2e/v1/fe-mollie';

/**
 * Log in through the page's own request context, so the session cookies
 * and the fresh-site header are the browser's.
 *
 * @param {import('@playwright/test').Page} page Page.
 */
async function login( page ) {
	const api = page.context().request;
	await api.get( '/wp-login.php' );
	const response = await api.post( '/wp-login.php', {
		form: { log: ADMIN_USER, pwd: ADMIN_PASSWORD, testcookie: '1' },
		maxRedirects: 0,
	} );
	expect( response.status() ).toBe( 302 );
}

/**
 * A notice on the page, not its copy in the screen reader announcement.
 *
 * @param {import('@playwright/test').Page} page Page.
 * @param {string}                          text Notice text.
 * @return {import('@playwright/test').Locator} The notice.
 */
function notice( page, text ) {
	return page.locator( '.components-notice__content', { hasText: text } );
}

/**
 * A fresh site using its stored grant, with the feature on.
 *
 * @param {string}   name    Fresh site name.
 * @param {string[]} plugins Plugins to activate.
 * @return {Promise<Object>} `{ site, control }`.
 */
async function prepare( name, plugins ) {
	const site = await installFreshSite( name, plugins );
	await site.wp( [ 'option', 'update', 'fair_e2e_mollie_real_grant', '1' ] );
	await site.wp( [
		'option',
		'update',
		'fair_events_features',
		'{"mollie-connection":true}',
		'--format=json',
	] );
	const control = await request.newContext( {
		baseURL: BASE_URL,
		extraHTTPHeaders: {
			...site.headers,
			Authorization: `Basic ${ Buffer.from(
				`${ ADMIN_USER }:${ ADMIN_PASSWORD }`
			).toString( 'base64' ) }`,
		},
	} );
	return { site, control };
}

/**
 * Read or change the stored grant through the test control.
 *
 * @param {Object}      api  Admin request context.
 * @param {Object|null} data Changes, or null to read.
 * @return {Promise<Object>} The stored grant.
 */
async function grant( api, data = null ) {
	const response = data
		? await api.post( CONTROL, { data } )
		: await api.get( CONTROL );
	expect( response.status(), await response.text() ).toBe( 200 );
	return response.json();
}

test.describe( 'Mollie connection from Fair Events without the Connector (#2741)', () => {
	test.describe.configure( { mode: 'serial', timeout: 180 * 1000 } );
	test.use( { extraHTTPHeaders: { 'X-Fair-E2E-Site': 'mollie-ui-solo' } } );

	let control;

	test.beforeAll( async () => {
		( { control } = await prepare( 'mollie-ui-solo', [ 'fair-events' ] ) );
	} );

	test.afterAll( async () => {
		await control?.dispose();
		await dropFreshSite( 'mollie-ui-solo' );
	} );

	test( 'an organizer connects in test mode, then switches to live mode', async ( {
		page,
	} ) => {
		await login( page );

		// The OAuth service: queue the redemption for this attempt, then
		// send the browser back with a handoff code and the site's state.
		await page.route(
			'https://fair-event-plugins.com/oauth/authorize**',
			async ( route ) => {
				const requested = new URL( route.request().url() );
				await grant( control, {
					redeem: {
						challenge:
							requested.searchParams.get( 'code_challenge' ),
						credentials: {
							access_token: 'access_ui_connected',
							refresh_token: 'refresh_ui_connected',
							expires_in: 3600,
							scope: 'payments.read payments.write refunds.read refunds.write',
							organization_id: 'org_uiconnected',
							profile_id: 'pfl_uiconnected',
							test_mode: false,
						},
					},
				} );
				const back = new URL(
					requested.searchParams.get( 'return_url' )
				);
				back.searchParams.set(
					'mollie_handoff',
					randomBytes( 32 ).toString( 'base64url' )
				);
				back.searchParams.set(
					'state',
					requested.searchParams.get( 'state' )
				);
				return route.fulfill( {
					status: 200,
					contentType: 'text/html',
					body: `<script>window.location.replace(${ JSON.stringify(
						back.toString()
					) });</script>`,
				} );
			}
		);

		await page.goto( PAYMENTS_PATH );
		await expect(
			page.getByText( 'Not connected to Mollie.' )
		).toBeVisible();
		await page.getByRole( 'button', { name: 'Connect to Mollie' } ).click();

		await expect(
			notice( page, 'Connected to Mollie in test mode.' )
		).toBeVisible();
		await expect( page.getByText( 'pfl_uiconnected' ) ).toBeVisible();
		await expect( page ).not.toHaveURL( /mollie_handoff|state=/ );
		await expect(
			page.getByRole( 'radio', { name: 'Test' } )
		).toBeChecked();
		await expect(
			page.getByRole( 'button', { name: 'Reconnect to Mollie' } )
		).toBeVisible();
		expect( ( await grant( control ) ).mode ).toBe( 'test' );

		await page.getByRole( 'radio', { name: 'Live' } ).check();
		await page.getByRole( 'button', { name: 'Save payment mode' } ).click();

		const dialog = page.getByRole( 'dialog', {
			name: 'Switch Mollie payments to live mode',
		} );
		await expect( dialog ).toContainText( 'charge buyers real money' );
		await dialog
			.getByRole( 'button', { name: 'Switch to live mode' } )
			.click();

		await expect( dialog ).toBeHidden();
		await expect(
			notice( page, 'Mollie payments are now in live mode.' )
		).toBeVisible();
		await expect(
			page.getByRole( 'radio', { name: 'Live' } )
		).toBeChecked();
		expect( ( await grant( control ) ).mode ).toBe( 'live' );
	} );
} );

test.describe( 'Mollie connection in Fair Events with the Connector (#2741)', () => {
	test.describe.configure( { mode: 'serial', timeout: 180 * 1000 } );
	test.use( { extraHTTPHeaders: { 'X-Fair-E2E-Site': 'mollie-ui-both' } } );

	let control;

	test.beforeAll( async () => {
		( { control } = await prepare( 'mollie-ui-both', [
			'fair-events',
			'fair-payments-connector',
		] ) );
		// A Connector connection whose access token looks expired.
		await grant( control, {
			tokens: {
				access_token: 'access_ui_connector',
				refresh_token: 'refresh_ui_connector',
			},
			expires: -60,
			reset_http: true,
		} );
	} );

	test.afterAll( async () => {
		await control?.dispose();
		await dropFreshSite( 'mollie-ui-both' );
	} );

	test( 'shows the Connector connection and links to its settings', async ( {
		page,
	} ) => {
		await login( page );
		await grant( control, { reset_http: true } );

		await page.goto( PAYMENTS_PATH );
		await expect(
			page.getByText(
				'Fair Payments Connector manages the Mollie connection on this site. It is connected.'
			)
		).toBeVisible();
		await expect( page.getByText( 'pfl_e2eseeded' ) ).toBeVisible();

		const settingsLink = page.getByRole( 'link', {
			name: 'Open Fair Payments Connector settings',
		} );
		await expect( settingsLink ).toHaveAttribute(
			'href',
			/page=fair-payments-connector-settings/
		);
		await expect(
			page.getByRole( 'button', { name: /Connect to Mollie|Reconnect/ } )
		).toHaveCount( 0 );
		await expect( page.getByRole( 'radio' ) ).toHaveCount( 0 );

		expect( ( await grant( control ) ).http ).toEqual( [] );
	} );
} );
