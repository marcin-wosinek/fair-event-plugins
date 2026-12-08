/**
 * E2E: a checkout submitted from a page whose WordPress session changed
 * (#2636, found while testing #2583).
 *
 * The buyer opens checkout signed in, signs out and back in from another tab
 * of the same browser, then submits from the original tab. WordPress rejects
 * the page's nonce. `apiFetch` used to refresh the nonce and silently re-send
 * the POST, so a rejected submission still reached the payment provider. The
 * Event Signup form now stops at the rejection, asks the buyer to refresh,
 * and sends nothing until they submit again on purpose.
 *
 * Runs against WordPress and the Connector with the Mollie double.
 */

import { test, expect } from '../support/fixtures.js';
import { request as playwrightRequest } from '@playwright/test';
import {
	loginAsAdmin,
	runScript,
	wpCli,
	ADMIN_USER,
	ADMIN_PASSWORD,
} from '../support/wp-cli.js';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const MOLLIE_PAYLOAD_OPTION = 'fair_e2e_mollie_last_create_payload';

const isPurchaseRequest = ( request ) =>
	request.method() === 'POST' &&
	/get-tickets(\?|$)/.test( decodeURIComponent( request.url() ) );

const isNonceRequest = ( request ) => /rest-nonce/.test( request.url() );

const diagnosticRows = () =>
	runScript(
		'checkout-diagnostics.php',
		'E2E_CHECKOUT_DIAGNOSTICS',
		"rows '{}'"
	).rows;

const molliePaymentCreated = () =>
	wpCli( `option get ${ MOLLIE_PAYLOAD_OPTION } --format=json`, {
		allowFailure: true,
	} ).trim() !== '';

test.describe( 'Event Signup form: stale checkout nonce', () => {
	test.beforeEach( () => {
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'pending' );
		runScript(
			'checkout-diagnostics.php',
			'E2E_CHECKOUT_DIAGNOSTICS',
			"reset '{}'"
		);
		wpCli( `option delete ${ MOLLIE_PAYLOAD_OPTION }`, {
			allowFailure: true,
		} );
	} );

	test.afterEach( () => {
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'paid' );
	} );

	async function openCheckout( page, event, label ) {
		const email = `stale-nonce.${ label }.${ Date.now() }@example.test`;
		await page.goto( event.pageUrl );
		const form = page.locator( '.fair-events-get-tickets-form' );
		await expect( form ).toBeVisible();
		await form
			.locator( 'input[name="name"]' )
			.fill( `Stale Nonce ${ label }` );
		await form.locator( 'input[name="email"]' ).fill( email );
		await form
			.locator(
				`input[name="ticket_type_id"][value="${ event.ticketTypeId }"]`
			)
			.check();
		const submit = form.locator( 'button[type="submit"]' );
		await expect( submit ).toBeEnabled();
		return { form, submit, email };
	}

	// A cookie-free client: browser cookies without a nonce would shadow the
	// Basic Auth credentials.
	async function checkoutState( baseURL, event ) {
		const api = await playwrightRequest.newContext( { baseURL } );
		const res = await api.get(
			`/wp-json/fair-e2e/v1/checkout-keys?event_date_ids[]=${ event.eventDateId }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		const state = await res.json();
		await api.dispose();
		return state;
	}

	test( 'a rejected nonce stops checkout; a deliberate retry after refreshing buys once', async ( {
		browser,
		baseURL,
		seedEvent,
	} ) => {
		const event = seedEvent( 'paid' );
		const context = await browser.newContext();
		const page = await context.newPage();
		await loginAsAdmin( page );

		const { submit } = await openCheckout( page, event, 'stale' );

		// Sign out and back in from "another tab" of the same browser: the
		// cookies move to a new session, so the open page's nonce is stale.
		const otherTab = await context.newPage();
		await context.clearCookies();
		await loginAsAdmin( otherTab );
		await otherTab.close();

		const purchases = [];
		const nonceRefreshes = [];
		const navigations = [];
		page.on( 'request', ( request ) => {
			if ( isPurchaseRequest( request ) ) {
				purchases.push( request );
			}
			if ( isNonceRequest( request ) ) {
				nonceRefreshes.push( request );
			}
		} );
		page.on( 'framenavigated', ( frame ) => {
			if ( frame === page.mainFrame() ) {
				navigations.push( frame.url() );
			}
		} );

		await submit.click();

		const error = page.locator( '.fair-events-get-tickets-message-error' );
		await expect( error ).toContainText( 'refresh the page' );
		const response = await purchases[ 0 ].response();
		expect( response.status() ).toBe( 403 );

		// Give a stray replay time to show up before asserting its absence.
		await page.waitForTimeout( 1500 );
		expect( purchases ).toHaveLength( 1 );
		expect( nonceRefreshes ).toHaveLength( 0 );
		expect( navigations ).toHaveLength( 0 );

		const rows = diagnosticRows();
		expect( rows ).toHaveLength( 1 );
		expect( rows[ 0 ].reason ).toBe( 'invalid_nonce' );
		expect( Number( rows[ 0 ].event_date_id ) ).toBe( event.eventDateId );

		let state = await checkoutState( baseURL, event );
		expect( state.signups ).toHaveLength( 0 );
		expect( state.transactions ).toHaveLength( 0 );
		expect( molliePaymentCreated() ).toBe( false );

		// Refresh and submit again on purpose.
		const retry = await openCheckout( page, event, 'stale-retry' );
		await retry.submit.click();
		await expect( page ).toHaveURL( /fair_payment_callback=true/, {
			timeout: 30000,
		} );

		state = await checkoutState( baseURL, event );
		expect( state.signups ).toHaveLength( 1 );
		expect( state.transactions ).toHaveLength( 1 );
		expect( molliePaymentCreated() ).toBe( true );

		await context.close();
	} );

	for ( const signedIn of [ true, false ] ) {
		test( `a fresh ${
			signedIn ? 'signed-in' : 'guest'
		} page reaches the payment checkout`, async ( {
			browser,
			baseURL,
			seedEvent,
		} ) => {
			const event = seedEvent( 'paid' );
			const context = await browser.newContext();
			const page = await context.newPage();
			if ( signedIn ) {
				await loginAsAdmin( page );
			}

			const { submit } = await openCheckout(
				page,
				event,
				signedIn ? 'fresh-user' : 'fresh-guest'
			);
			await submit.click();
			await expect( page ).toHaveURL( /fair_payment_callback=true/, {
				timeout: 30000,
			} );

			const state = await checkoutState( baseURL, event );
			expect( state.signups ).toHaveLength( 1 );
			expect( diagnosticRows() ).toHaveLength( 0 );

			await context.close();
		} );
	}
} );
