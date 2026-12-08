/**
 * E2E: Meta Conversions API reporting for both payment modes (#1589).
 *
 * Before this ticket, a consented checkout/purchase was only ever queued for
 * delivery when the underlying transaction was in LIVE mode — but this wp-env
 * instance forces fair-payments-connector into Mollie "test" mode for every
 * spec (see fair-e2e-support.php §2), so the whole Meta Conversions feature
 * was previously untestable end to end and its outbox stayed permanently
 * empty here. This spec is the first to exercise it live: a consented
 * test-mode purchase must now enqueue and deliver both `InitiateCheckout` and
 * `Purchase` as production events, tagged `payment_mode: "test"`. A configured
 * Test Events code must not be attached to these routine Graph API requests.
 *
 * Consent and a valid Meta browser identifier are asserted client-side
 * (fair-events-experimental/src/Frontend/meta-attribution.js reads
 * `window.wp_has_consent('marketing')` and the `_fbp`/`_fbc` cookies) — no
 * consent-management plugin is installed here, so each test injects a stub
 * `wp_has_consent` and a synthetic `_fbp` cookie before navigating, exactly
 * mirroring what a real consent banner + the Meta Pixel would leave behind.
 *
 * No real Meta or Mollie call happens. lib/meta-http-double.php intercepts
 * every graph.facebook.com request (pre_http_request) and captures its body;
 * lib/mollie-http-double.php does the same for Mollie. Delivery is
 * asynchronous (a scheduled single event), so specs run the delivery hook
 * through WP-CLI before reading outbox state (support/cron-diagnostics.js
 * explains why not `--due-now`).
 */

import { test, expect } from '../support/fixtures.js';
import { wpCli, runScript } from '../support/wp-cli.js';
import { cronState, runScheduledHooks } from '../support/cron-diagnostics.js';

const DATASET_ID = '1234567890123456';
const ACCESS_TOKEN = 'e2e-meta-access-token';
const TEST_EVENT_CODE = 'TEST12345';
const DELIVERY_HOOK = 'fair_events_experimental_meta_deliver';

/** Set the `fair_events_experimental_features` option to a `{bundle: bool}` map. */
function setExperimentalFeatures( map ) {
	const json = JSON.stringify( map ).replace( /'/g, "'\\''" );
	wpCli(
		`option update fair_events_experimental_features '${ json }' --format=json`
	);
}

/**
 * Stub consent-API + Meta browser-identifier cookies before the page loads,
 * exactly what meta-attribution.js requires to attach attribution data.
 *
 * @param {import('@playwright/test').Page} page    Playwright page.
 * @param {string}                          pageUrl  Absolute event page URL (cookie scope).
 */
async function grantMarketingConsent( page, pageUrl ) {
	await page.addInitScript( () => {
		// eslint-disable-next-line camelcase -- matches the real consent API's global name.
		window.wp_has_consent = () => true;
	} );
	await page.context().addCookies( [
		{
			name: '_fbp',
			value: `fb.1.${ Date.now() }.e2emetaidentifier`,
			url: pageUrl,
		},
	] );
}

test.describe( 'Meta Conversions checkout/purchase reporting', () => {
	test.beforeAll( () => {
		setExperimentalFeatures( { 'meta-conversions': true } );
		wpCli(
			`option update fair_events_experimental_meta_dataset_id ${ DATASET_ID }`
		);
		wpCli(
			`option update fair_events_experimental_meta_access_token ${ ACCESS_TOKEN }`
		);
		wpCli(
			`option update fair_events_experimental_meta_test_event_code ${ TEST_EVENT_CODE }`
		);
	} );

	test.afterAll( () => {
		wpCli( 'option delete fair_events_experimental_features' );
		wpCli( 'option delete fair_events_experimental_meta_dataset_id' );
		wpCli( 'option delete fair_events_experimental_meta_access_token' );
		wpCli( 'option delete fair_events_experimental_meta_test_event_code' );
	} );

	test.beforeEach( () => {
		wpCli( 'option delete fair_e2e_meta_requests' );
		wpCli( 'option delete fair_e2e_meta_last_request' );
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'paid' );
	} );

	test.afterEach( () => {
		// Leave the double reporting "paid", the default every other spec assumes.
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'paid' );
	} );

	test( 'a consented test-mode purchase registers production InitiateCheckout and Purchase events', async ( {
		page,
		seedEvent,
	} ) => {
		const event = seedEvent( 'paid' );
		const stamp = Date.now();
		const email = `meta.consented.${ stamp }@example.test`;

		await grantMarketingConsent( page, event.pageUrl );
		await page.goto( event.pageUrl );

		const form = page.locator( '.fair-events-get-tickets-form' );
		await expect( form ).toBeVisible();
		await form.locator( 'input[name="ticket_type_id"]' ).check();
		await form
			.locator( 'input[name="name"]' )
			.fill( `E2E Meta ${ stamp }` );
		await form.locator( 'input[name="email"]' ).fill( email );
		await form.locator( '.form-button' ).click();

		// The Mollie double reports "paid" straight away, so the checkout
		// callback's sync-before-you-read confirms in place — the real
		// fair_payment_paid chain, including Conversions::payment_paid(),
		// fires from that render.
		await expect(
			page.getByText( 'Payment confirmed', { exact: false } )
		).toBeVisible( { timeout: 30000 } );

		const signup = runScript(
			'signup-state.php',
			'E2E_STATE',
			`${ email } ${ event.eventDateId }`
		);
		expect( signup.transaction_id ).toBeTruthy();

		// Delivery is deferred to a scheduled single event; run it.
		await runScheduledHooks( [ DELIVERY_HOOK ], {
			label: 'purchase',
			transactionId: signup.transaction_id,
			request: page.request,
		} );

		const state = runScript(
			'meta-conversions-state.php',
			'E2E_META_STATE',
			String( signup.transaction_id )
		);
		expect( state.rows.map( ( row ) => row.event_name ).sort() ).toEqual( [
			'InitiateCheckout',
			'Purchase',
		] );
		for ( const row of state.rows ) {
			expect( row.state ).toBe( 'received' );
			// wp-env forces fair-payments-connector into Mollie test mode for
			// every spec (fair-e2e-support.php §2) — this is the live
			// assertion that a test-mode transaction is still delivered, and
			// tagged as such, rather than silently dropped as it was before
			// this ticket.
			expect( row.payment_mode ).toBe( 'test' );
		}

		const purchaseRequest = state.requests.find(
			( request ) => request?.data?.[ 0 ]?.event_name === 'Purchase'
		);
		expect( purchaseRequest ).toBeTruthy();
		expect( purchaseRequest ).not.toHaveProperty( 'test_event_code' );
		expect( purchaseRequest.data[ 0 ].custom_data.payment_mode ).toBe(
			'test'
		);
		expect( purchaseRequest.data[ 0 ].custom_data.order_id ).toBe(
			String( signup.transaction_id )
		);

		const checkoutRequest = state.requests.find(
			( request ) =>
				request?.data?.[ 0 ]?.event_name === 'InitiateCheckout'
		);
		expect( checkoutRequest ).toBeTruthy();
		expect( checkoutRequest ).not.toHaveProperty( 'test_event_code' );

		// Both events identify the purchased event and occurrence (#1941).
		for ( const request of [ purchaseRequest, checkoutRequest ] ) {
			const custom = request.data[ 0 ].custom_data;
			expect( custom.content_ids ).toEqual( [ String( event.eventId ) ] );
			expect( custom.content_name ).toBeTruthy();
			expect( custom.event_date_id ).toBe( event.eventDateId );
			expect( custom.event_start_date ).toMatch( /^\d{4}-\d{2}-\d{2}$/ );
		}
	} );

	test( 'a failed payment does not register a Purchase event', async ( {
		page,
		seedEvent,
	} ) => {
		const event = seedEvent( 'paid' );
		const stamp = Date.now();
		const email = `meta.failed.${ stamp }@example.test`;

		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'failed' );

		await grantMarketingConsent( page, event.pageUrl );
		await page.goto( event.pageUrl );

		const form = page.locator( '.fair-events-get-tickets-form' );
		await expect( form ).toBeVisible();
		await form.locator( 'input[name="ticket_type_id"]' ).check();
		await form
			.locator( 'input[name="name"]' )
			.fill( `E2E Meta Failed ${ stamp }` );
		await form.locator( 'input[name="email"]' ).fill( email );
		await form.locator( '.form-button' ).click();

		// The checkout callback's sync-before-you-read resolves the failed
		// status on this first render and shows the retry screen.
		await expect(
			page.getByText( "Your payment didn't go through", { exact: false } )
		).toBeVisible( { timeout: 30000 } );

		const signup = runScript(
			'signup-state.php',
			'E2E_STATE',
			`${ email } ${ event.eventDateId }`
		);
		expect( signup.transaction_id ).toBeTruthy();

		await runScheduledHooks( [ DELIVERY_HOOK ], {
			label: 'failed-payment',
			transactionId: signup.transaction_id,
			request: page.request,
		} );

		const state = runScript(
			'meta-conversions-state.php',
			'E2E_META_STATE',
			String( signup.transaction_id )
		);
		// The checkout itself was still consented and eligible — InitiateCheckout
		// enqueues as soon as a checkout URL exists, before Mollie ever reports
		// an outcome — but a failed payment must never produce a Purchase event.
		expect( state.rows.map( ( row ) => row.event_name ) ).toEqual( [
			'InitiateCheckout',
		] );
	} );

	test( 'a repeated paid webhook notification does not duplicate the Purchase event', async ( {
		page,
		seedEvent,
	} ) => {
		const event = seedEvent( 'paid' );
		const stamp = Date.now();
		const email = `meta.duplicate.${ stamp }@example.test`;

		await grantMarketingConsent( page, event.pageUrl );
		await page.goto( event.pageUrl );

		const form = page.locator( '.fair-events-get-tickets-form' );
		await expect( form ).toBeVisible();
		await form.locator( 'input[name="ticket_type_id"]' ).check();
		await form
			.locator( 'input[name="name"]' )
			.fill( `E2E Meta Duplicate ${ stamp }` );
		await form.locator( 'input[name="email"]' ).fill( email );
		await form.locator( '.form-button' ).click();
		await expect(
			page.getByText( 'Payment confirmed', { exact: false } )
		).toBeVisible( { timeout: 30000 } );

		const signup = runScript(
			'signup-state.php',
			'E2E_STATE',
			`${ email } ${ event.eventDateId }`
		);
		await runScheduledHooks( [ DELIVERY_HOOK ], {
			label: 'first-webhook',
			transactionId: signup.transaction_id,
			request: page.request,
		} );

		const transaction = runScript(
			'transaction-state.php',
			'E2E_TX_STATE',
			String( signup.transaction_id )
		);
		expect( transaction.mollie_payment_id ).toBeTruthy();

		// Simulate Mollie re-sending the same "paid" webhook notification for a
		// transaction that's already paid — handle_payment_status_change() has
		// no guard against reprocessing, by design (a repeated legitimate
		// notification must still reconcile state), so the outbox's own
		// (transaction_id, event_name) uniqueness is what must prevent a
		// second conversion.
		const webhookResponse = await page.request.post(
			'/wp-json/fair-payments-connector/v1/webhook',
			{ form: { id: transaction.mollie_payment_id } }
		);
		expect( webhookResponse.ok() ).toBe( true );
		await runScheduledHooks( [ DELIVERY_HOOK ], {
			label: 'repeated-webhook',
			transactionId: signup.transaction_id,
			request: page.request,
		} );

		const state = runScript(
			'meta-conversions-state.php',
			'E2E_META_STATE',
			String( signup.transaction_id )
		);
		expect( state.rows.map( ( row ) => row.event_name ).sort() ).toEqual( [
			'InitiateCheckout',
			'Purchase',
		] );

		const purchaseRequests = state.requests.filter(
			( request ) =>
				request?.data?.[ 0 ]?.event_name === 'Purchase' &&
				request?.data?.[ 0 ]?.custom_data?.order_id ===
					String( signup.transaction_id )
		);
		expect( purchaseRequests ).toHaveLength( 1 );
	} );

	test( 'a purchase completes while delivery cannot be scheduled, and is delivered once it can (#1971)', async ( {
		page,
		seedEvent,
	} ) => {
		const event = seedEvent( 'paid' );
		const stamp = Date.now();
		const email = `meta.unscheduled.${ stamp }@example.test`;
		// Every WP-Cron write for delivery fails, and nothing runs behind
		// the test's back.
		wpCli( 'option update fair_e2e_meta_block_schedule 1' );
		wpCli( 'option update fair_e2e_meta_hold_cron 1' );
		try {
			await grantMarketingConsent( page, event.pageUrl );
			await page.goto( event.pageUrl );

			const form = page.locator( '.fair-events-get-tickets-form' );
			await expect( form ).toBeVisible();
			await form.locator( 'input[name="ticket_type_id"]' ).check();
			await form
				.locator( 'input[name="name"]' )
				.fill( `E2E Meta Unscheduled ${ stamp }` );
			await form.locator( 'input[name="email"]' ).fill( email );
			await form.locator( '.form-button' ).click();
			await expect(
				page.getByText( 'Payment confirmed', { exact: false } )
			).toBeVisible( { timeout: 30000 } );

			const signup = runScript(
				'signup-state.php',
				'E2E_STATE',
				`${ email } ${ event.eventDateId }`
			);
			const transaction = runScript(
				'transaction-state.php',
				'E2E_TX_STATE',
				String( signup.transaction_id )
			);
			expect( transaction.status ).toBe( 'paid' );

			const queued = runScript(
				'meta-conversions-state.php',
				'E2E_META_STATE',
				String( signup.transaction_id )
			);
			expect( queued.rows.map( ( row ) => row.state ) ).toEqual( [
				'pending',
				'pending',
			] );
			// Delivery really was blocked: the failed schedule is recorded.
			const blocked = await cronState( {
				transactionId: signup.transaction_id,
			} );
			expect( blocked.meta_failure.active ).toBe( true );
		} finally {
			wpCli( 'option delete fair_e2e_meta_block_schedule', {
				allowFailure: true,
			} );
		}

		const signup = runScript(
			'signup-state.php',
			'E2E_STATE',
			`${ email } ${ event.eventDateId }`
		);
		// The next WP-CLI request repairs the schedule; the worker then runs.
		const recovery = await runScheduledHooks( [ DELIVERY_HOOK ], {
			label: 'recovery',
			transactionId: signup.transaction_id,
			request: page.request,
		} );
		expect( recovery.before.scheduled ).toContain( DELIVERY_HOOK );
		expect( recovery.before.meta_failure.active ).toBe( false );
		wpCli( 'option delete fair_e2e_meta_hold_cron', {
			allowFailure: true,
		} );
		const delivered = runScript(
			'meta-conversions-state.php',
			'E2E_META_STATE',
			String( signup.transaction_id )
		);
		expect( delivered.rows.map( ( row ) => row.state ) ).toEqual( [
			'received',
			'received',
		] );
	} );
} );
