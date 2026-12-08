/**
 * E2E: fair-payments-connector simple-payment block — full purchase lifecycle.
 *
 * The PaymentEndpoint's security checks are covered by API specs; this drives
 * the real browser flow: the block renders its Pay Now button (Mollie
 * configured via the e2e dummy key), the click fetches a fresh nonce and
 * creates a payment, the Mollie double's checkout link sends the buyer
 * straight back to the callback URL, and — as in production — Mollie's
 * webhook flips the transaction to paid, which the block's status poller
 * picks up and renders as the confirmed message.
 *
 * The access token that gates the status read never travels in a URL
 * (#858): the browser keeps it in session storage and sends it in a header,
 * so the spec checks every request, navigation and Referer for it.
 *
 * This is the spec that caught the render.php blockId clobbering (the button
 * submitted a per-render wp_unique_id() instead of the saved blockId
 * attribute, so the endpoint's amount verification 403'd every purchase):
 * the API specs only covered the rejection paths, never a successful buy.
 */

import { test, expect } from '@playwright/test';
import { runScript } from '../support/wp-cli.js';

let seed;

test.beforeAll( () => {
	seed = runScript( 'seed-payment-page.php', 'E2E_PAYMENT_PAGE', '12.50' );
} );

test.afterAll( () => {
	if ( seed ) {
		runScript(
			'cleanup-payment-page.php',
			'E2E_PAYMENT_CLEANUP',
			String( seed.pageId )
		);
	}
} );

test.describe( 'simple-payment block purchase', () => {
	test( 'pay → callback → webhook → confirmed message and paid transaction', async ( {
		page,
	} ) => {
		// Everything the browser sends: request URLs, their Referer headers,
		// and top-level navigations.
		const sent = [];
		page.on( 'request', ( req ) => {
			sent.push( req.url() );
			const referer = req.headers().referer;
			if ( referer ) {
				sent.push( referer );
			}
		} );
		page.on( 'framenavigated', ( frame ) => sent.push( frame.url() ) );

		await page.goto( seed.pageUrl );

		// Mollie is configured (dummy e2e key), so the button renders — not the
		// "gateway is not configured" fallback.
		const payButton = page.locator( '.fair-payments-connector-button' );
		await expect( payButton ).toBeVisible();
		await expect(
			page.locator( '.fair-payments-connector-not-configured' )
		).toHaveCount( 0 );

		// Click → nonce fetch + POST /payments → redirect through the Mollie
		// double back to ?fair_payment_callback=true&transaction_id=…&token=….
		// Wait for the rendered processing state rather than the navigation
		// itself (waitForURL can abort when a redirect supersedes it — see
		// ticket-purchase-confirmation.spec.js), then assert the URL by polling.
		await payButton.click();
		await expect(
			page.locator( '.fair-payments-connector-processing' )
		).toBeVisible( { timeout: 30000 } );
		await expect( page ).toHaveURL( /fair_payment_callback=true/ );

		const url = new URL( page.url() );
		const transactionId = url.searchParams.get( 'transaction_id' );
		expect( transactionId ).toBeTruthy();
		expect( url.searchParams.has( 'token' ) ).toBe( false );

		// The token the block stored before leaving for checkout.
		const accessToken = await page.evaluate(
			( id ) =>
				window.sessionStorage.getItem(
					`fairPaymentsConnector.accessToken.${ id }`
				),
			transactionId
		);
		expect( accessToken ).toBeTruthy();

		let tx = runScript(
			'transaction-state.php',
			'E2E_TX_STATE',
			transactionId
		);
		expect( tx.found ).toBe( true );
		expect( tx.post_id ).toBe( seed.pageId );
		expect( tx.amount ).toBe( seed.amount );
		expect( tx.mollie_payment_id ).toBeTruthy();

		// Simulate Mollie's webhook call (production path): the handler fetches
		// the payment from the double, which reports it paid.
		const webhookResponse = await page.request.post(
			'/wp-json/fair-payments-connector/v1/webhook',
			{ form: { id: tx.mollie_payment_id } }
		);
		expect( webhookResponse.ok() ).toBe( true );

		// The block's poller flips the UI to the confirmed message.
		await expect(
			page.getByText( 'Your payment has been received and confirmed', {
				exact: false,
			} )
		).toBeVisible( { timeout: 30000 } );

		// Server-side: the transaction row is paid, in test mode.
		tx = runScript(
			'transaction-state.php',
			'E2E_TX_STATE',
			transactionId
		);
		expect( tx.status ).toBe( 'paid' );
		expect( tx.testmode ).toBe( true );

		// A reload in the same tab still verifies, from the stored token.
		await page.reload();
		await expect(
			page.locator( '.fair-payments-connector-success' )
		).toBeVisible( { timeout: 30000 } );

		expect( sent.length ).toBeGreaterThan( 0 );
		for ( const sentUrl of sent ) {
			expect( sentUrl ).not.toContain( accessToken );
		}
	} );

	test( 'a return page without the stored token says it cannot verify, not that payment failed', async ( {
		page,
	} ) => {
		// A paid transaction this browser never started, so it holds no token.
		const transaction = runScript(
			'seed-callback-transaction.php',
			'E2E_CALLBACK_TX',
			'paid'
		);
		const callbackUrl = new URL( seed.pageUrl );
		callbackUrl.searchParams.set( 'fair_payment_callback', 'true' );
		callbackUrl.searchParams.set(
			'transaction_id',
			String( transaction.transactionId )
		);

		try {
			await page.goto( callbackUrl.toString() );

			await expect(
				page.locator( '.fair-payments-connector-unverified' )
			).toBeVisible( { timeout: 30000 } );
			await expect(
				page.locator( '.fair-payments-connector-failed' )
			).toBeHidden();
			await expect(
				page.locator( '.fair-payments-connector-success' )
			).toBeHidden();
			await expect(
				page.locator( '.fair-payments-connector-restart' )
			).toBeHidden();
		} finally {
			runScript(
				'cleanup-callback-transaction.php',
				'E2E_CALLBACK_TX_CLEANUP',
				String( transaction.transactionId )
			);
		}

		await expect(
			page.locator( '.fair-payments-connector-unverified' )
		).toBeVisible( { timeout: 30000 } );
		await expect(
			page.locator( '.fair-payments-connector-failed' )
		).toBeHidden();
		await expect(
			page.locator( '.fair-payments-connector-restart' )
		).toBeHidden();
	} );

	test( 'rejects a submitted amount below the block-configured amount with 422', async ( {
		page,
	} ) => {
		const nonceRes = await page.request.get(
			'/wp-json/fair-payments-connector/v1/nonce'
		);
		const { nonce } = await nonceRes.json();

		const res = await page.request.post(
			'/wp-json/fair-payments-connector/v1/payments',
			{
				data: {
					amount: '1.00',
					currency: 'EUR',
					post_id: seed.pageId,
					block_id: seed.blockId,
					nonce,
				},
			}
		);

		expect( res.status() ).toBe( 422 );
		const body = await res.json();
		expect( body.code ).toBe( 'amount_too_low' );
	} );

	test( 'rejects an empty block_id with 403 (regression guard)', async ( {
		page,
	} ) => {
		const nonceRes = await page.request.get(
			'/wp-json/fair-payments-connector/v1/nonce'
		);
		const { nonce } = await nonceRes.json();

		const res = await page.request.post(
			'/wp-json/fair-payments-connector/v1/payments',
			{
				data: {
					amount: String( seed.amount ),
					currency: 'EUR',
					post_id: seed.pageId,
					block_id: '',
					nonce,
				},
			}
		);

		expect( res.status() ).toBe( 403 );
		const body = await res.json();
		expect( body.code ).toBe( 'invalid_block' );
	} );

	test( 'rejects a client-tampered amount and does not reach Mollie checkout', async ( {
		page,
	} ) => {
		await page.goto( seed.pageUrl );

		const payButton = page.locator( '.fair-payments-connector-button' );
		await expect( payButton ).toBeVisible();

		// The server derives the authoritative amount from the saved block, so a
		// tampered data-amount must be rejected rather than trusted.
		await payButton.evaluate( ( button ) =>
			button.setAttribute( 'data-amount', '0.01' )
		);
		await payButton.click();

		await expect(
			page.locator( '.fair-payments-connector-error' )
		).toBeVisible( { timeout: 15000 } );
		await expect( page ).not.toHaveURL( /fair_payment_callback=true/ );
	} );
} );
