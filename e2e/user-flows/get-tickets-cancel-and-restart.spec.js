/**
 * E2E: abandoning a payment and starting over (fair-events get-tickets block).
 *
 * Rewritten for #1244: the base get-tickets form has its own direct-
 * navigation fallback (FairEvents\Services\SignupPaymentSession, a
 * short-lived signed cookie set when create_signup() returns
 * payment_required) — a buyer who abandons Mollie's checkout and navigates
 * straight back to the event page (no provider redirect) sees the same
 * resume card the return-from-payment callback would show, within the
 * 15-minute hold window, and "Cancel and start over" clears it server-side
 * so a fresh purchase isn't blocked by the stale card resurrecting. Runs with
 * fair-audience active (the .wp-env.json default, and the only signup path
 * since #1245) — its render-context/render-slot enrichment doesn't touch this
 * anonymous-abandon path, so no deactivation is needed here anymore.
 *
 * Uses the Mollie double's settable GET status (set-mollie-status.php,
 * #1244 Decisions #8) to report "open" — a checkout link that was created
 * but never completed — so SignupPaymentState resolves 'resume' both on the
 * initial callback render and via the cookie fallback.
 */

import { test, expect } from '../support/fixtures.js';
import { runScript } from '../support/wp-cli.js';

test.describe( 'get-tickets block: abandon and restart', () => {
	test.beforeEach( () => {
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'open' );
	} );

	test.afterEach( () => {
		// Leave the double reporting "paid" for every other spec's assumption.
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'paid' );
	} );

	test( 'abandoning checkout shows a resume card even via direct navigation, and canceling allows a fresh purchase', async ( {
		page,
		seedEvent,
	} ) => {
		const event = seedEvent( 'paid', { block: 'get-tickets' } );

		const stamp = Date.now();
		const abandonedEmail = `get-tickets.abandoned.${ stamp }@example.test`;

		await page.goto( event.pageUrl );

		const form = page.locator( '.fair-events-get-tickets-form' );
		await expect( form ).toBeVisible();

		await form
			.locator( 'input[name="name"]' )
			.fill( `Abandoned ${ stamp }` );
		await form.locator( 'input[name="email"]' ).fill( abandonedEmail );
		await form
			.locator(
				`input[name="ticket_type_id"][value="${ event.ticketTypeId }"]`
			)
			.check();

		// Submit → redirected through the Mollie double to the callback URL;
		// render.php syncs on that first load, pulls "open" (checkout created,
		// never finished) from the double, and shows the resume card.
		await form.locator( 'button[type="submit"]' ).click();
		const resumeCard = page.locator(
			'.fair-events-get-tickets-callback-resume'
		);
		await expect( resumeCard ).toBeVisible( { timeout: 30000 } );
		await expect(
			resumeCard.getByText( 'Continue payment' )
		).toBeVisible();

		// The buyer gives up and navigates straight back to the plain event
		// page — no fair_payment_callback/transaction_id/token in the URL at
		// all. The session cookie set at checkout time is what recognises
		// them now.
		await page.goto( event.pageUrl );

		await expect(
			page.locator( '.fair-events-get-tickets-callback-resume' )
		).toBeVisible( { timeout: 15000 } );
		await expect(
			page.locator( '.fair-events-get-tickets-form' )
		).toHaveCount( 0 );

		// Cancel and start over: clears the hold + cookie server-side, then
		// strips any callback params and reloads to a plain form.
		await page
			.getByRole( 'link', { name: 'Cancel and start over' } )
			.click();

		const freshForm = page.locator( '.fair-events-get-tickets-form' );
		await expect( freshForm ).toBeVisible( { timeout: 15000 } );
		await expect(
			page.locator( '.fair-events-get-tickets-callback' )
		).toHaveCount( 0 );

		// A completely fresh purchase (different buyer identity) works, and
		// this time Mollie confirms it outright.
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'paid' );
		const buyerEmail = `get-tickets.fresh.${ stamp }@example.test`;
		await freshForm
			.locator( 'input[name="name"]' )
			.fill( `Fresh Buyer ${ stamp }` );
		await freshForm.locator( 'input[name="email"]' ).fill( buyerEmail );
		await freshForm
			.locator(
				`input[name="ticket_type_id"][value="${ event.ticketTypeId }"]`
			)
			.check();
		await freshForm.locator( 'button[type="submit"]' ).click();
		await expect(
			page.locator( '.fair-events-get-tickets-callback-confirmed' )
		).toBeVisible( { timeout: 30000 } );

		const state = runScript(
			'get-tickets-state.php',
			'E2E_GT_STATE',
			String( event.eventDateId )
		);
		// The abandoned attempt was canceled (failed), the fresh purchase confirmed.
		expect( state.signups ).toHaveLength( 2 );
		const abandoned = state.signups.find(
			( s ) => s.email === abandonedEmail
		);
		const fresh = state.signups.find( ( s ) => s.email === buyerEmail );
		expect( abandoned.status ).toBe( 'failed' );
		expect( fresh.status ).toBe( 'confirmed' );
	} );

	test( 'a processing payment can be canceled and restarted', async ( {
		page,
		seedEvent,
	} ) => {
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'pending' );
		const event = seedEvent( 'paid', { block: 'get-tickets' } );
		const stamp = Date.now();
		const processingEmail = `get-tickets.processing.${ stamp }@example.test`;

		await page.goto( event.pageUrl );
		const form = page.locator( '.fair-events-get-tickets-form' );
		await form
			.locator( 'input[name="name"]' )
			.fill( `Processing ${ stamp }` );
		await form.locator( 'input[name="email"]' ).fill( processingEmail );
		await form
			.locator(
				`input[name="ticket_type_id"][value="${ event.ticketTypeId }"]`
			)
			.check();
		await form.locator( 'button[type="submit"]' ).click();

		const processingCard = page.locator(
			'.fair-events-get-tickets-callback-processing'
		);
		await expect( processingCard ).toBeVisible( { timeout: 30000 } );
		await expect(
			processingCard.getByRole( 'link', {
				name: 'Cancel and start over',
			} )
		).toBeVisible();
		expect(
			new URL( page.url() ).searchParams.get( 'transaction_id' )
		).toBeTruthy();
		if ( process.env.PR_SCREENSHOTS === '1' ) {
			const viewports = {
				desktop: { width: 1280, height: 900 },
				tablet: { width: 768, height: 1024 },
				mobile: { width: 375, height: 812 },
			};
			for ( const [ name, viewport ] of Object.entries( viewports ) ) {
				await page.setViewportSize( viewport );
				await page.addStyleTag( {
					content:
						'.fair-events-get-tickets-callback-cancel,.fair-events-get-tickets-callback-message,.fair-events-get-tickets-callback-status-retry{display:none!important}',
				} );
				await processingCard.screenshot( {
					path: `before-processing-${ name }.png`,
				} );
				await page
					.locator( 'style' )
					.last()
					.evaluate( ( style ) => style.remove() );
				await processingCard.screenshot( {
					path: `after-processing-${ name }.png`,
				} );
			}
		}

		await processingCard
			.getByRole( 'link', { name: 'Cancel and start over' } )
			.click();
		await expect(
			page.locator( '.fair-events-get-tickets-form' )
		).toBeVisible( {
			timeout: 15000,
		} );
		const cleanedUrl = new URL( page.url() );
		expect( cleanedUrl.searchParams.has( 'fair_payment_callback' ) ).toBe(
			false
		);
		expect( cleanedUrl.searchParams.has( 'transaction_id' ) ).toBe( false );
		expect( cleanedUrl.searchParams.has( 'token' ) ).toBe( false );

		const state = runScript(
			'get-tickets-state.php',
			'E2E_GT_STATE',
			String( event.eventDateId )
		);
		const canceled = state.signups.find(
			( signup ) => signup.email === processingEmail
		);
		expect( canceled.status ).toBe( 'failed' );
	} );

	test( 'a failed payment can be canceled and restarted (#1707)', async ( {
		page,
		seedEvent,
	} ) => {
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'failed' );
		const event = seedEvent( 'paid', { block: 'get-tickets' } );
		const stamp = Date.now();
		const failedEmail = `get-tickets.failed.${ stamp }@example.test`;

		await page.goto( event.pageUrl );
		const form = page.locator( '.fair-events-get-tickets-form' );
		await form.locator( 'input[name="name"]' ).fill( `Failed ${ stamp }` );
		await form.locator( 'input[name="email"]' ).fill( failedEmail );
		await form
			.locator(
				`input[name="ticket_type_id"][value="${ event.ticketTypeId }"]`
			)
			.check();
		await form.locator( 'button[type="submit"]' ).click();

		// The callback render synced "failed": the payment hook has already
		// failed the signup, and the visitor sees the failed-payment card.
		const retryCard = page.locator(
			'.fair-events-get-tickets-callback-retry'
		);
		await expect( retryCard ).toBeVisible( { timeout: 30000 } );

		await retryCard
			.getByRole( 'link', { name: 'Cancel and start over' } )
			.click();

		const freshForm = page.locator( '.fair-events-get-tickets-form' );
		await expect( freshForm ).toBeVisible( { timeout: 15000 } );
		await expect(
			page.locator( '.fair-events-get-tickets-callback' )
		).toHaveCount( 0 );
		const cleanedUrl = new URL( page.url() );
		expect( cleanedUrl.searchParams.has( 'transaction_id' ) ).toBe( false );
		expect( cleanedUrl.searchParams.has( 'token' ) ).toBe( false );

		// A reload doesn't bring the old attempt back.
		await page.reload();
		await expect(
			page.locator( '.fair-events-get-tickets-form' )
		).toBeVisible( { timeout: 15000 } );

		const state = runScript(
			'get-tickets-state.php',
			'E2E_GT_STATE',
			String( event.eventDateId )
		);
		const released = state.signups.find(
			( signup ) => signup.email === failedEmail
		);
		expect( released.status ).toBe( 'failed' );
		expect( released.transaction_status ).toBe( 'failed' );
		expect( released.hold_expires ).toBeNull();
	} );

	test( 'a payment that completes while canceling stays confirmed (#1707)', async ( {
		page,
		seedEvent,
	} ) => {
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'pending' );
		const event = seedEvent( 'paid', { block: 'get-tickets' } );
		const stamp = Date.now();
		const raceEmail = `get-tickets.race.${ stamp }@example.test`;

		await page.goto( event.pageUrl );
		const form = page.locator( '.fair-events-get-tickets-form' );
		await form.locator( 'input[name="name"]' ).fill( `Race ${ stamp }` );
		await form.locator( 'input[name="email"]' ).fill( raceEmail );
		await form
			.locator(
				`input[name="ticket_type_id"][value="${ event.ticketTypeId }"]`
			)
			.check();
		await form.locator( 'button[type="submit"]' ).click();

		const processingCard = page.locator(
			'.fair-events-get-tickets-callback-processing'
		);
		await expect( processingCard ).toBeVisible( { timeout: 30000 } );

		// The bank completes the payment after the card rendered, just as the
		// visitor gives up on it.
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'paid' );
		await processingCard
			.getByRole( 'link', { name: 'Cancel and start over' } )
			.click();

		await expect(
			page.locator( '.fair-events-get-tickets-callback-confirmed' )
		).toBeVisible( { timeout: 15000 } );
		await expect(
			page.locator( '.fair-events-get-tickets-form' )
		).toHaveCount( 0 );

		const state = runScript(
			'get-tickets-state.php',
			'E2E_GT_STATE',
			String( event.eventDateId )
		);
		const confirmed = state.signups.find(
			( signup ) => signup.email === raceEmail
		);
		expect( confirmed.status ).toBe( 'confirmed' );
		expect( confirmed.transaction_status ).toBe( 'paid' );
	} );
} );
