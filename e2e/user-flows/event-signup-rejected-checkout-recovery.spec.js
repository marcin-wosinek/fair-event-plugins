/**
 * E2E: a buyer whose checkout keeps being rejected can still complete one
 * with the same email (#1769). Rejections that create no signup use up none
 * of the email's allowance, however many there are.
 *
 * The thresholds, windows and counting points are covered by
 * GetTicketsRateLimit.api.spec.js.
 */

import { test, expect } from '@playwright/test';
import { apiFetch } from '../support/wp-admin.js';
import {
	contestedCheckout,
	isPurchase,
	takeFrontRow,
} from '../support/contested-ticket.js';

// More than the ten checkouts an email may start within its window.
const REJECTIONS = 11;

test( 'a buyer completes a checkout with the same email after repeated rejections', async ( {
	page,
	browser,
} ) => {
	test.setTimeout( 120_000 );
	const checkout = contestedCheckout( test.info().project.use.baseURL );
	const email = `rejected-recovery-${ checkout.stamp }@example.test`;
	const otherEmail = `rejected-recovery-other-${ checkout.stamp }@example.test`;

	try {
		// The buyer opens the form while the front row still has its place.
		const { eventDate, frontRowId, visitor } = await checkout.open(
			page,
			browser,
			{
				title: `Rejected checkout e2e ${ checkout.stamp }`,
				date: '2039-02-01',
			}
		);

		const form = visitor.locator( '.fair-events-get-tickets-form' );
		const submit = form.locator( 'button[type="submit"]' );
		await form.locator( 'input[name="name"]' ).fill( 'Rejected Buyer' );
		await form.locator( 'input[name="email"]' ).fill( email );
		await visitor.getByLabel( /Front row/ ).check();
		await expect( submit ).toBeEnabled();

		// Someone else takes it first.
		const other = await checkout.newContext( browser );
		const taken = await takeFrontRow( other, {
			eventDateId: eventDate.id,
			frontRowId,
			email: otherEmail,
		} );
		expect( taken.ok(), await taken.text() ).toBeTruthy();

		// The form's attempt at the taken place is refused and saves nothing.
		// The form then shows the front row as sold out, so it cannot be
		// sent again from there.
		const [ rejected ] = await Promise.all( [
			visitor.waitForResponse( isPurchase ),
			submit.click(),
		] );
		expect( rejected.status() ).toBe( 409 );
		await expect(
			visitor.locator( '.fair-events-get-tickets-message-error' )
		).toBeVisible();
		await expect( visitor.getByLabel( /Front row/ ) ).toBeDisabled();

		// The same purchase, sent again and again, is refused every time.
		for ( let attempt = 2; attempt <= REJECTIONS; attempt++ ) {
			const response = await takeFrontRow( visitor.context(), {
				eventDateId: eventDate.id,
				frontRowId,
				email,
			} );
			expect( response.status(), `attempt ${ attempt }` ).toBe( 409 );
		}

		// With another ticket type the same email checks out.
		await visitor.getByLabel( /Standing/ ).check();
		await expect( submit ).toBeEnabled();
		const [ accepted ] = await Promise.all( [
			visitor.waitForResponse( isPurchase ),
			submit.click(),
		] );
		expect( accepted.status(), await accepted.text() ).toBe( 200 );
		await expect(
			visitor.locator( '.fair-events-get-tickets-message-success' )
		).toContainText( 'successfully registered' );

		const signups = (
			await apiFetch( page, {
				path: `/fair-e2e/v1/checkout-keys?event_date_ids[]=${ eventDate.id }`,
			} )
		).signups.filter( ( signup ) => signup.email === email );
		expect( signups ).toHaveLength( 1 );
		expect( signups[ 0 ].status ).toBe( 'confirmed' );

		// One checkout was created, so one was counted.
		const counters = await apiFetch( page, {
			path: `/fair-e2e/v1/rate-limit?email=${ encodeURIComponent(
				email
			) }`,
		} );
		expect( counters.email.count ).toBe( 1 );
	} finally {
		await checkout.teardown();
	}
} );
