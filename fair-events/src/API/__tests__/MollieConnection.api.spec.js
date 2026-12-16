/**
 * Connecting Mollie from Fair Events (#2741), against a live WordPress.
 *
 * Each describe block runs on its own fresh site (e2e/support/fresh-site.js)
 * with the stored grant in use instead of the fake connection the other
 * specs force (`fair_e2e_mollie_real_grant`). The OAuth service's handoff
 * redemption and token refresh and Mollie's profile endpoint are doubled by
 * e2e/mu-plugins/fair-e2e-fair-events-mollie.php, which also records every
 * outgoing request.
 *
 * - Fair Events only: permissions, a fresh connection in test mode, replayed
 *   and wrong-user returns, cancellation, the organizer's payment mode, a
 *   refresh with rotation, a lost grant, and the Connector activated while
 *   an authorization is under way.
 * - Fair Events with the Connector: an upgraded site with a legacy
 *   plaintext Connector grant shows connected without setup and makes no
 *   provider calls; without the Connector, Fair Events converts and
 *   refreshes that grant, reconnects with the payment history kept, and the
 *   reactivated Connector reads the rotated grant.
 */

import { randomBytes } from 'node:crypto';
import { test, expect, request } from '@playwright/test';
import {
	installFreshSite,
	dropFreshSite,
} from '../../../../e2e/support/fresh-site.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
const SECOND_ADMIN_PASSWORD = 'mollie-second-admin';
const SUBSCRIBER_PASSWORD = 'mollie-subscriber';

const ROUTE = '/wp-json/fair-events/v1/mollie-connection';
const CONTROL = '/wp-json/fair-e2e/v1/fe-mollie';
const CONNECTOR_STATUS = '/wp-json/fair-payments-connector/v1/oauth/status';
const FULL_SCOPE = 'payments.read payments.write refunds.read refunds.write';

const basicAuth = ( user, password ) => ( {
	Authorization: `Basic ${ Buffer.from( `${ user }:${ password }` ).toString(
		'base64'
	) }`,
} );

/** A handoff code in the service's format. */
const handoffCode = () => randomBytes( 32 ).toString( 'base64url' );

/**
 * Prepare a fresh site: the stored grant in use, the feature on, a second
 * administrator and a subscriber.
 *
 * @param {string}   name    Fresh site name.
 * @param {string[]} plugins Plugins to activate.
 * @return {Promise<Object>} Site helpers and request contexts.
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
	await site.wp( [
		'user',
		'create',
		'second-admin',
		'second-admin@example.test',
		'--role=administrator',
		`--user_pass=${ SECOND_ADMIN_PASSWORD }`,
	] );
	await site.wp( [
		'user',
		'create',
		'mollie-subscriber',
		'mollie-subscriber@example.test',
		'--role=subscriber',
		`--user_pass=${ SUBSCRIBER_PASSWORD }`,
	] );

	const context = ( headers ) =>
		request.newContext( {
			baseURL: BASE_URL,
			extraHTTPHeaders: { ...site.headers, ...headers },
		} );

	return {
		site,
		admin: await context( basicAuth( ADMIN_USER, ADMIN_PASSWORD ) ),
		secondAdmin: await context(
			basicAuth( 'second-admin', SECOND_ADMIN_PASSWORD )
		),
		subscriber: await context(
			basicAuth( 'mollie-subscriber', SUBSCRIBER_PASSWORD )
		),
		anonymous: await context( {} ),
	};
}

/**
 * Read or change the stored grant through the test control.
 *
 * @param {Object}      api  Admin request context.
 * @param {Object|null} data Changes, or null to read.
 * @return {Promise<Object>} The stored grant.
 */
async function control( api, data = null ) {
	const response = data
		? await api.post( CONTROL, { data } )
		: await api.get( CONTROL );
	expect( response.status(), await response.text() ).toBe( 200 );
	return response.json();
}

/**
 * Start an authorization and queue the service's answer for it.
 *
 * @param {Object} api      Admin request context.
 * @param {Object} redeemed What the redemption returns.
 * @return {Promise<Object>} `{ url, state }`.
 */
async function startAuthorization( api, redeemed ) {
	const response = await api.post( `${ ROUTE }/authorize` );
	expect( response.status(), await response.text() ).toBe( 200 );
	const url = new URL( ( await response.json() ).authorize_url );
	await control( api, {
		redeem: {
			challenge: url.searchParams.get( 'code_challenge' ),
			credentials: redeemed,
		},
	} );
	return { url, state: url.searchParams.get( 'state' ) };
}

/**
 * Credentials the service hands over.
 *
 * @param {Object} overrides Values to change.
 * @return {Object} Credentials.
 */
function credentials( overrides = {} ) {
	return {
		access_token: 'access_fe_connected',
		refresh_token: 'refresh_fe_connected',
		expires_in: 3600,
		scope: FULL_SCOPE,
		organization_id: 'org_fe_connected',
		profile_id: 'pfl_feconnected',
		test_mode: false,
		...overrides,
	};
}

/**
 * Number of payment records on the site.
 *
 * @param {Object} site Fresh site helpers.
 * @return {Promise<number>} Transactions.
 */
async function transactionCount( site ) {
	const stdout = await site.wp( [
		'eval',
		'global $wpdb; echo "E2E_COUNT:" . (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i", $wpdb->prefix . "fair_payment_transactions" ) );',
	] );
	return Number( stdout.match( /E2E_COUNT:(\d+)/ )[ 1 ] );
}

test.describe.serial( 'Mollie connection with only Fair Events (#2741)', () => {
	test.describe.configure( { timeout: 240 * 1000 } );

	let ctx;
	let connected;

	test.beforeAll( async () => {
		ctx = await prepare( 'mollie-solo', [ 'fair-events' ] );
	} );

	test.afterAll( async () => {
		for ( const api of [
			ctx?.admin,
			ctx?.secondAdmin,
			ctx?.subscriber,
			ctx?.anonymous,
		] ) {
			await api?.dispose();
		}
		await dropFreshSite( 'mollie-solo' );
	} );

	test( 'only administrators read or change the connection', async () => {
		const calls = [
			[ 'get', ROUTE ],
			[ 'post', `${ ROUTE }/authorize` ],
			[ 'post', `${ ROUTE }/complete`, { state: 'x', handoff: 'y' } ],
			[ 'post', `${ ROUTE }/mode`, { mode: 'live' } ],
			[ 'post', `${ ROUTE }/check` ],
		];
		for ( const [ method, path, data ] of calls ) {
			expect(
				( await ctx.anonymous[ method ]( path, { data } ) ).status(),
				`${ method } ${ path } anonymously`
			).toBe( 401 );
			expect(
				( await ctx.subscriber[ method ]( path, { data } ) ).status(),
				`${ method } ${ path } as a subscriber`
			).toBe( 403 );
		}
	} );

	test( 'a fresh site connects in test mode and keeps tokens out of the browser', async () => {
		const before = await ctx.admin.get( ROUTE );
		expect( await before.json() ).toMatchObject( {
			owner: 'fair-events',
			connected: false,
			organization_id: '',
		} );

		const { url, state } = await startAuthorization(
			ctx.admin,
			credentials()
		);
		expect( url.origin + url.pathname ).toBe(
			'https://fair-event-plugins.com/oauth/authorize'
		);
		expect( url.searchParams.get( 'code_challenge' ) ).toMatch(
			/^[A-Za-z0-9_-]{43}$/
		);
		expect( url.searchParams.has( 'code_verifier' ) ).toBe( false );
		expect( url.searchParams.get( 'return_url' ) ).toContain(
			'page=fair-events-settings&tab=payments'
		);

		connected = { state, handoff: handoffCode() };
		const response = await ctx.admin.post( `${ ROUTE }/complete`, {
			data: connected,
		} );
		const body = await response.text();
		expect( response.status(), body ).toBe( 200 );
		expect( response.headers()[ 'cache-control' ] ).toContain( 'no-store' );
		expect( body ).not.toContain( 'access_fe_connected' );
		expect( body ).not.toContain( 'refresh_fe_connected' );
		// Mollie reported live mode; a new site still starts in test mode.
		expect( JSON.parse( body ) ).toMatchObject( {
			owner: 'fair-events',
			connected: true,
			credential_status: 'available',
			mode: 'test',
			profile_id: 'pfl_feconnected',
			organization_id: 'org_fe_connected',
			scopes_recorded: true,
			missing_scopes: [],
		} );

		const grant = await control( ctx.admin );
		expect( grant.mode ).toBe( 'test' );
		expect( grant.access_token ).toMatchObject( {
			encrypted: true,
			value: 'access_fe_connected',
		} );
		expect( grant.refresh_token ).toMatchObject( {
			encrypted: true,
			value: 'refresh_fe_connected',
		} );
		expect( grant.lock ).toBe( false );
	} );

	test( 'a replayed return or handoff code changes nothing', async () => {
		const replayed = await ctx.admin.post( `${ ROUTE }/complete`, {
			data: connected,
		} );
		expect( replayed.status() ).toBe( 400 );
		expect( ( await replayed.json() ).code ).toBe(
			'mollie_authorization_unknown'
		);

		// A new attempt carrying the used code: the service refuses it.
		const { state } = await startAuthorization(
			ctx.admin,
			credentials( { access_token: 'access_fe_replayed' } )
		);
		const reused = await ctx.admin.post( `${ ROUTE }/complete`, {
			data: { state, handoff: connected.handoff },
		} );
		expect( reused.status() ).toBe( 502 );
		expect( ( await reused.json() ).code ).toBe( 'mollie_handoff_failed' );

		expect( ( await control( ctx.admin ) ).access_token.value ).toBe(
			'access_fe_connected'
		);
	} );

	test( 'another administrator cannot complete an authorization', async () => {
		const { state } = await startAuthorization(
			ctx.admin,
			credentials( { access_token: 'access_fe_other_user' } )
		);
		const handoff = handoffCode();

		const other = await ctx.secondAdmin.post( `${ ROUTE }/complete`, {
			data: { state, handoff },
		} );
		expect( other.status() ).toBe( 400 );
		expect( ( await other.json() ).code ).toBe(
			'mollie_authorization_unknown'
		);
		expect( ( await control( ctx.admin ) ).access_token.value ).toBe(
			'access_fe_connected'
		);

		// The administrator who started it still can.
		const own = await ctx.admin.post( `${ ROUTE }/complete`, {
			data: { state, handoff },
		} );
		expect( own.status(), await own.text() ).toBe( 200 );
		expect( ( await control( ctx.admin ) ).access_token.value ).toBe(
			'access_fe_other_user'
		);
	} );

	test( 'a cancelled reconnect keeps the working grant', async () => {
		const { state } = await startAuthorization(
			ctx.admin,
			credentials( { access_token: 'access_fe_cancelled' } )
		);

		const cancelled = await ctx.admin.post( `${ ROUTE }/complete`, {
			data: { state, error: 'access_denied' },
		} );
		expect( cancelled.status() ).toBe( 400 );
		expect( ( await cancelled.json() ).code ).toBe(
			'mollie_authorization_cancelled'
		);

		const grant = await control( ctx.admin );
		expect( grant.connected ).toBe( true );
		expect( grant.access_token.value ).toBe( 'access_fe_other_user' );
	} );

	test( 'the organizer chooses the payment mode, and a reconnect keeps it', async () => {
		const invalid = await ctx.admin.post( `${ ROUTE }/mode`, {
			data: { mode: 'sandbox' },
		} );
		expect( invalid.status() ).toBe( 400 );

		const live = await ctx.admin.post( `${ ROUTE }/mode`, {
			data: { mode: 'live' },
		} );
		expect( live.status(), await live.text() ).toBe( 200 );
		expect( ( await live.json() ).mode ).toBe( 'live' );

		// Mollie reports test mode this time; the chosen mode stays.
		const { state } = await startAuthorization(
			ctx.admin,
			credentials( { test_mode: true } )
		);
		const reconnected = await ctx.admin.post( `${ ROUTE }/complete`, {
			data: { state, handoff: handoffCode() },
		} );
		expect( reconnected.status(), await reconnected.text() ).toBe( 200 );
		expect( ( await reconnected.json() ).mode ).toBe( 'live' );

		await ctx.admin.post( `${ ROUTE }/mode`, { data: { mode: 'test' } } );
		expect( ( await control( ctx.admin ) ).mode ).toBe( 'test' );
	} );

	test( 'reading the status makes no provider call; a check refreshes once and rotates', async () => {
		await control( ctx.admin, { expires: -60, reset_http: true } );

		const status = await ctx.admin.get( ROUTE );
		expect( status.status() ).toBe( 200 );
		expect( ( await control( ctx.admin ) ).http ).toEqual( [] );

		const check = await ctx.admin.post( `${ ROUTE }/check` );
		expect( check.status(), await check.text() ).toBe( 200 );
		expect( await check.json() ).toMatchObject( {
			profile_id: 'pfl_feconnected',
			profile_name: 'E2E Fair Events profile',
			mode: 'test',
			refreshed: true,
		} );

		const grant = await control( ctx.admin );
		expect( grant.http ).toEqual( [
			'POST https://fair-event-plugins.com/oauth/refresh',
			'GET https://api.mollie.com/v2/profiles/pfl_feconnected',
		] );
		expect( grant.refresh_token ).toMatchObject( {
			encrypted: true,
			value: 'refresh_fe_rotated_1',
		} );
		expect( grant.expires ).toBeGreaterThan( Date.now() / 1000 + 3000 );
		expect( grant.lock ).toBe( false );

		// A valid token is used as it is.
		await control( ctx.admin, { reset_http: true } );
		const again = await ctx.admin.post( `${ ROUTE }/check` );
		expect( ( await again.json() ).refreshed ).toBe( false );
		expect( ( await control( ctx.admin ) ).http ).toEqual( [
			'GET https://api.mollie.com/v2/profiles/pfl_feconnected',
		] );
	} );

	test( 'a lost grant asks for a reconnect, which restores it', async () => {
		await control( ctx.admin, { connected: false, reset_http: true } );

		const status = await ( await ctx.admin.get( ROUTE ) ).json();
		expect( status ).toMatchObject( {
			connected: false,
			organization_id: 'org_fe_connected',
		} );

		const check = await ctx.admin.post( `${ ROUTE }/check` );
		expect( check.status() ).toBe( 409 );
		expect( ( await check.json() ).code ).toBe(
			'mollie_reconnect_required'
		);
		expect( ( await control( ctx.admin ) ).http ).toEqual( [] );

		const { state } = await startAuthorization( ctx.admin, credentials() );
		const reconnected = await ctx.admin.post( `${ ROUTE }/complete`, {
			data: { state, handoff: handoffCode() },
		} );
		expect( reconnected.status(), await reconnected.text() ).toBe( 200 );
		expect( ( await reconnected.json() ).connected ).toBe( true );
	} );

	test( 'activating the Connector during an authorization hands it the connection', async () => {
		const { state } = await startAuthorization(
			ctx.admin,
			credentials( { access_token: 'access_fe_late' } )
		);

		await ctx.site.wp( [
			'plugin',
			'activate',
			'fair-payments-connector',
		] );
		try {
			await control( ctx.admin, { expires: -60, reset_http: true } );

			const late = await ctx.admin.post( `${ ROUTE }/complete`, {
				data: { state, handoff: handoffCode() },
			} );
			expect( late.status() ).toBe( 404 );
			for ( const path of [ 'authorize', 'mode', 'check' ] ) {
				expect(
					( await ctx.admin.post( `${ ROUTE }/${ path }` ) ).status(),
					path
				).toBe( 404 );
			}

			// Viewing the connection with an expired token calls nothing.
			const status = await ( await ctx.admin.get( ROUTE ) ).json();
			expect( status ).toMatchObject( {
				owner: 'connector',
				connected: true,
				profile_id: 'pfl_feconnected',
			} );
			expect( status.connector_settings_url ).toContain(
				'page=fair-payments-connector-settings'
			);

			const grant = await control( ctx.admin );
			expect( grant.http ).toEqual( [] );
			expect( grant.access_token.value ).toBe( 'access_fe_connected' );
		} finally {
			await ctx.site.wp( [
				'plugin',
				'deactivate',
				'fair-payments-connector',
			] );
		}
	} );
} );

test.describe
	.serial( 'Mollie connection after upgrading a Connector site (#2741)', () => {
	test.describe.configure( { timeout: 300 * 1000 } );

	let ctx;
	let transactions;

	test.beforeAll( async () => {
		ctx = await prepare( 'mollie-both', [
			'fair-events',
			'fair-payments-connector',
		] );

		// Payment history, recorded while the Connector took payments.
		const event = await ctx.site.seedEvent( 'paid' );
		await ctx.site.seed( {
			eventDateId: event.eventDateId,
			ticketTypeId: event.ticketTypeId,
			purchases: [
				{ quantity: 1, createdAt: '2026-01-10 12:00:00', paid: 20 },
				{ quantity: 2, createdAt: '2026-01-11 12:00:00', paid: 40 },
			],
		} );
		transactions = await transactionCount( ctx.site );

		// A Connector connection from before tokens were encrypted.
		await control( ctx.admin, {
			tokens: {
				access_token: 'unused',
				refresh_token: 'unused',
			},
			plaintext: {
				access_token: 'access_legacy_plain',
				refresh_token: 'refresh_legacy_plain',
			},
			expires: -60,
			reset_http: true,
		} );
		await ctx.site.wp( [
			'option',
			'update',
			'fair_payment_mode',
			'live',
		] );
		await ctx.site.wp( [
			'option',
			'delete',
			'fair_payment_mollie_scopes',
		] );
	} );

	test.afterAll( async () => {
		for ( const api of [
			ctx?.admin,
			ctx?.secondAdmin,
			ctx?.subscriber,
			ctx?.anonymous,
		] ) {
			await api?.dispose();
		}
		await dropFreshSite( 'mollie-both' );
	} );

	test( 'with the Connector active, Fair Events shows its connection and calls nothing', async () => {
		expect( transactions ).toBe( 2 );

		const status = await ctx.admin.get( ROUTE );
		expect( await status.json() ).toMatchObject( {
			owner: 'connector',
			connected: true,
			mode: 'live',
			profile_id: 'pfl_e2eseeded',
			scopes_recorded: false,
		} );
		expect( ( await ctx.admin.post( `${ ROUTE }/check` ) ).status() ).toBe(
			404
		);

		expect( ( await control( ctx.admin ) ).http ).toEqual( [] );
	} );

	test( 'without the Connector, Fair Events converts and refreshes the same grant', async () => {
		await ctx.site.wp( [
			'plugin',
			'deactivate',
			'fair-payments-connector',
		] );
		// The Connector encrypted the plaintext on its last request; put it
		// back, as on a site updated while the Connector was off.
		await control( ctx.admin, {
			plaintext: {
				access_token: 'access_legacy_plain',
				refresh_token: 'refresh_legacy_plain',
			},
			reset_http: true,
		} );

		const status = await ( await ctx.admin.get( ROUTE ) ).json();
		expect( status ).toMatchObject( {
			owner: 'fair-events',
			connected: true,
			credential_status: 'available',
			mode: 'live',
			profile_id: 'pfl_e2eseeded',
		} );

		const converted = await control( ctx.admin );
		expect( converted.access_token ).toMatchObject( {
			encrypted: true,
			value: 'access_legacy_plain',
		} );
		expect( converted.http ).toEqual( [] );

		const check = await ctx.admin.post( `${ ROUTE }/check` );
		expect( check.status(), await check.text() ).toBe( 200 );
		expect( ( await check.json() ).refreshed ).toBe( true );

		const refreshed = await control( ctx.admin );
		expect( refreshed.http[ 0 ] ).toBe(
			'POST https://fair-event-plugins.com/oauth/refresh'
		);
		expect( refreshed.refresh_token ).toMatchObject( {
			encrypted: true,
			value: 'refresh_fe_rotated_1',
		} );
	} );

	test( 'a reconnect from Fair Events keeps the payment history and the mode', async () => {
		const { state } = await startAuthorization(
			ctx.admin,
			credentials( {
				access_token: 'access_fe_reconnected',
				refresh_token: 'refresh_fe_reconnected',
				test_mode: true,
			} )
		);
		const response = await ctx.admin.post( `${ ROUTE }/complete`, {
			data: { state, handoff: handoffCode() },
		} );
		expect( response.status(), await response.text() ).toBe( 200 );
		expect( await response.json() ).toMatchObject( {
			connected: true,
			mode: 'live',
			scopes_recorded: true,
		} );

		expect( await transactionCount( ctx.site ) ).toBe( transactions );
	} );

	test( 'the reactivated Connector reads the grant Fair Events wrote', async () => {
		await ctx.site.wp( [
			'plugin',
			'activate',
			'fair-payments-connector',
		] );
		await control( ctx.admin, { reset_http: true } );

		const connector = await ctx.admin.get( CONNECTOR_STATUS );
		expect( connector.status(), await connector.text() ).toBe( 200 );
		expect( await connector.json() ).toMatchObject( {
			connected: true,
			credential_status: 'available',
			credentials_encrypted: true,
			scopes_known: true,
		} );

		const status = await ( await ctx.admin.get( ROUTE ) ).json();
		expect( status ).toMatchObject( {
			owner: 'connector',
			mode: 'live',
			profile_id: 'pfl_feconnected',
		} );

		const grant = await control( ctx.admin );
		expect( grant.access_token.value ).toBe( 'access_fe_reconnected' );
		expect( grant.http ).toEqual( [] );
		expect( await transactionCount( ctx.site ) ).toBe( transactions );
	} );
} );
