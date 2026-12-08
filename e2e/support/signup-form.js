/**
 * Helpers for specs that drive the Event Signup form on a seeded event page.
 */

import { expect } from '@playwright/test';

/**
 * Open a seeded event's checkout page and fill in the buyer and ticket.
 *
 * @param {import('@playwright/test').Page} page      Page.
 * @param {object}                          event     Seeded event.
 * @param {string}                          name      Buyer name.
 * @param {string}                          email     Buyer email.
 * @return {Promise<object>} form and submit locators.
 */
export async function fillSignupForm( page, event, name, email ) {
	await page.goto( event.pageUrl );
	const form = page.locator( '.fair-events-get-tickets-form' );
	await expect( form ).toBeVisible();
	await form.locator( 'input[name="name"]' ).fill( name );
	await form.locator( 'input[name="email"]' ).fill( email );
	await form
		.locator(
			`input[name="ticket_type_id"][value="${ event.ticketTypeId }"]`
		)
		.check();

	// The viewer-context fetch releases the submit button once it settled.
	const submit = form.locator( 'button[type="submit"]' );
	await expect( submit ).toBeEnabled();

	return { form, submit };
}
