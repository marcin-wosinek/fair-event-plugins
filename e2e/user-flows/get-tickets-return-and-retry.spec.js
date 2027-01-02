/**
 * E2E: return-from-payment states and retry in the get-tickets block (#1244).
 *
 * Covers the failed → retry → confirmed path: a payment that Mollie reports
 * as failed by the time the buyer returns shows the retry card (server-
 * resolved on that very first render — SignupPaymentState's "sync before you
 * read" runs on every render of a callback/session-resolved transaction, and
 * the connector only re-checks Mollie while a transaction is still in its
 * freshly-initiated 'pending_payment' state, so this is the one point where
 * the double's canned status actually lands); retrying creates a fresh
 * transaction and, once Mollie reports it paid, confirms in the same way.
 *
 * Uses the Mollie double's settable GET status (set-mollie-status.php,
 * #1244 Decisions #8) rather than driving a real checkout, mirroring
 * get-tickets-purchase.spec.js's use of the webhook double for the
 * already-covered straight-through paid path. The retry's replacement
 * transaction must link the event post even when the original predates that
 * link (#1467). Runs with fair-audience active
 * (the .wp-env.json default, and the only signup path since #1245) — its
 * render-context/render-slot enrichment doesn't touch this anonymous
 * return/retry path, so no deactivation is needed here anymore.
 *
 * A retry whose payment was created but whose answer was lost shows an error;
 * retrying again finds that payment, and confirms when it was paid (#3071).
 *
 * The ticket buyer email setting (#1484) is on for the first attempt and
 * turned off before the retry: each payment follows the setting in force
 * when it is initiated, and the buyer's email stays local throughout.
 */

import { test, expect } from '../support/fixtures.js';
import {
	ADMIN_BASIC_AUTH_HEADERS,
	runScript,
	wpCli,
	ticketBuyerEmailSharing,
	setTicketBuyerEmailSharing,
} from '../support/wp-cli.js';

test.describe( 'get-tickets block: return and retry', () => {
	let originalEmailSharing;

	test.beforeAll( () => {
		originalEmailSharing = ticketBuyerEmailSharing();
	} );

	test.afterAll( () => {
		setTicketBuyerEmailSharing( originalEmailSharing );
	} );

	test.afterEach( () => {
		// Leave the double reporting "paid" for every other spec's assumption.
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'paid' );
	} );

	test( 'a failed payment shows a retry card, and retrying it can succeed', async ( {
		page,
		seedEvent,
	} ) => {
		const event = seedEvent( 'paid', { block: 'get-tickets' } );

		const stamp = Date.now();
		const email = `get-tickets.retry.${ stamp }@example.test`;

		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'failed' );
		setTicketBuyerEmailSharing( true );

		await page.goto( event.pageUrl );

		const form = page.locator( '.fair-events-get-tickets-form' );
		await expect( form ).toBeVisible();
		await form
			.locator( 'input[name="name"]' )
			.fill( `Retry Buyer ${ stamp }` );
		await form.locator( 'input[name="email"]' ).fill( email );
		await form
			.locator(
				`input[name="ticket_type_id"][value="${ event.ticketTypeId }"]`
			)
			.check();
		await form.locator( 'button[type="submit"]' ).click();

		const retryCard = page.locator(
			'.fair-events-get-tickets-callback-retry'
		);
		await expect( retryCard ).toBeVisible( { timeout: 30000 } );
		await expect(
			page.getByText( "Your payment didn't go through" )
		).toBeVisible();

		let state = runScript(
			'get-tickets-state.php',
			'E2E_GT_STATE',
			String( event.eventDateId )
		);
		expect( state.signups ).toHaveLength( 1 );
		expect( state.signups[ 0 ].status ).toBe( 'failed' );
		expect( state.signups[ 0 ].transaction_status ).toBe( 'failed' );
		const originalTransactionId = state.signups[ 0 ].transaction_id;
		expect( state.mollie_payload.metadata.email ).toBe( email );
		expect( state.mollie_payload.metadata.transaction_id ).toBe(
			originalTransactionId
		);

		// Simulate a transaction created before #1467 linked the event post:
		// the retry must still link its replacement transaction.
		wpCli(
			`db query "UPDATE wp_fair_payment_transactions SET post_id = NULL WHERE id = ${ originalTransactionId }"`
		);
		expect(
			runScript(
				'transaction-state.php',
				'E2E_TX_STATE',
				String( originalTransactionId )
			).post_id
		).toBeNull();

		// The buyer's card works this time. Meanwhile the site stopped
		// sending buyer emails to the payment provider.
		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'paid' );
		setTicketBuyerEmailSharing( false );

		await retryCard
			.locator( '.fair-events-get-tickets-callback-retry-button' )
			.click();

		await expect(
			page.locator( '.fair-events-get-tickets-callback-confirmed' )
		).toBeVisible( { timeout: 30000 } );
		await expect( page.getByText( 'Payment confirmed' ) ).toBeVisible();

		// Same signup row, now re-pointed at the retry's new (paid) transaction.
		state = runScript(
			'get-tickets-state.php',
			'E2E_GT_STATE',
			String( event.eventDateId )
		);
		expect( state.signups ).toHaveLength( 1 );
		expect( state.signups[ 0 ].email ).toBe( email );
		expect( state.signups[ 0 ].status ).toBe( 'confirmed' );
		expect( state.signups[ 0 ].transaction_status ).toBe( 'paid' );
		expect( state.mollie_payload.metadata ).not.toHaveProperty( 'email' );
		expect( state.mollie_payload.metadata.retry_of_transaction_id ).toBe(
			originalTransactionId
		);
		expect( state.mollie_payload.metadata.transaction_id ).toBe(
			state.signups[ 0 ].transaction_id
		);
		expect( state.mollie_payload.metadata.signup_ids ).toEqual( [
			state.signups[ 0 ].id,
		] );

		const retryTransaction = runScript(
			'transaction-state.php',
			'E2E_TX_STATE',
			String( state.signups[ 0 ].transaction_id )
		);
		expect( retryTransaction.id ).not.toBe( originalTransactionId );
		expect( retryTransaction.post_id ).toBe( event.eventId );
		expect( retryTransaction.metadata.email ).toBe( email );
	} );

	test( 'retrying again after a lost answer confirms the payment that was made', async ( {
		page,
		request,
		seedEvent,
	} ) => {
		const LEDGER = '/wp-json/fair-e2e/v1/lost-payments';
		const ledger = async ( method, path = '', data = undefined ) => {
			const res = await request[ method ]( `${ LEDGER }${ path }`, {
				headers: ADMIN_BASIC_AUTH_HEADERS,
				data,
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
			return res.json();
		};
		const event = seedEvent( 'paid', { block: 'get-tickets' } );
		const stamp = Date.now();

		runScript( 'set-mollie-status.php', 'E2E_MOLLIE_STATUS', 'failed' );
		await page.goto( event.pageUrl );
		const form = page.locator( '.fair-events-get-tickets-form' );
		await form
			.locator( 'input[name="name"]' )
			.fill( `Lost Answer ${ stamp }` );
		await form
			.locator( 'input[name="email"]' )
			.fill( `get-tickets.lost.${ stamp }@example.test` );
		await form
			.locator(
				`input[name="ticket_type_id"][value="${ event.ticketTypeId }"]`
			)
			.check();
		await form.locator( 'button[type="submit"]' ).click();

		const retryCard = page.locator(
			'.fair-events-get-tickets-callback-retry'
		);
		const retryButton = retryCard.locator(
			'.fair-events-get-tickets-callback-retry-button'
		);
		await expect( retryButton ).toBeVisible( { timeout: 30000 } );

		try {
			await ledger( 'put', '', { lose_answers: 1 } );
			await retryButton.click();
			// showMessage() replaces the message element's classes.
			await expect(
				retryCard.locator( '[class*="message-error"]' )
			).toBeVisible( { timeout: 30000 } );

			const { payments } = await ledger( 'get' );
			expect( payments ).toHaveLength( 1 );
			await ledger( 'put', '/payment', {
				id: payments[ 0 ].id,
				changes: { status: 'paid' },
			} );

			await retryButton.click();
			await expect(
				page.locator( '.fair-events-get-tickets-callback-confirmed' )
			).toBeVisible( { timeout: 30000 } );
			await expect( page.getByText( 'Payment confirmed' ) ).toBeVisible();
			expect( ( await ledger( 'get' ) ).payments ).toHaveLength( 1 );
		} finally {
			await ledger( 'delete' );
		}

		const state = runScript(
			'get-tickets-state.php',
			'E2E_GT_STATE',
			String( event.eventDateId )
		);
		expect( state.signups ).toHaveLength( 1 );
		expect( state.signups[ 0 ].status ).toBe( 'confirmed' );
	} );
} );
