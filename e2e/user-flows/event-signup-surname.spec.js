/**
 * E2E: a registrant gives a name and an optional surname, which survive a
 * rejected checkout, and the organizer sees and edits them on the List
 * (#2215).
 *
 * Storage, compatibility and idempotency are covered by
 * GetTicketsSurname.api.spec.js.
 */

import { test, expect } from '@playwright/test';
import { apiFetch } from '../support/wp-admin.js';
import {
	contestedCheckout,
	isPurchase,
	takeFrontRow,
} from '../support/contested-ticket.js';

test( 'a registrant’s name and surname survive a rejected checkout and the organizer edits them', async ( {
	page,
	browser,
} ) => {
	test.setTimeout( 120_000 );
	const checkout = contestedCheckout( test.info().project.use.baseURL );
	const email = `surname-e2e-${ checkout.stamp }@example.test`;
	const otherEmail = `surname-e2e-other-${ checkout.stamp }@example.test`;

	try {
		const { eventDate, frontRowId, visitor } = await checkout.open(
			page,
			browser,
			{
				title: `Surname e2e ${ checkout.stamp }`,
				date: '2039-03-01',
			}
		);

		const form = visitor.locator( '.fair-events-get-tickets-form' );
		const submit = form.locator( 'button[type="submit"]' );
		const nameField = form.getByLabel( 'Your Name' );
		const surnameField = form.getByLabel( 'Surname', { exact: true } );
		await expect( form.locator( 'label[for$="-surname"]' ) ).toHaveText(
			'Surname'
		);
		await expect( surnameField ).toHaveAttribute(
			'autocomplete',
			'family-name'
		);
		await expect( surnameField ).not.toHaveAttribute( 'required', '' );
		await nameField.fill( 'María José' );
		await surnameField.fill( 'García de la Vega' );
		await form.getByLabel( 'Your Email' ).fill( email );
		await visitor.getByLabel( /Front row/ ).check();

		// Someone else takes the front row first.
		const other = await checkout.newContext( browser );
		const taken = await takeFrontRow( other, {
			eventDateId: eventDate.id,
			frontRowId,
			email: otherEmail,
		} );
		expect( taken.ok(), await taken.text() ).toBeTruthy();

		const [ rejected ] = await Promise.all( [
			visitor.waitForResponse( isPurchase ),
			submit.click(),
		] );
		expect( rejected.status() ).toBe( 409 );
		await expect(
			visitor.locator( '.fair-events-get-tickets-message-error' )
		).toBeVisible();
		await expect( nameField ).toHaveValue( 'María José' );
		await expect( surnameField ).toHaveValue( 'García de la Vega' );

		await visitor.getByLabel( /Standing/ ).check();
		const [ accepted ] = await Promise.all( [
			visitor.waitForResponse( isPurchase ),
			submit.click(),
		] );
		expect( accepted.status(), await accepted.text() ).toBe( 200 );
		const sent = accepted.request().postDataJSON();
		expect( sent ).toMatchObject( {
			name: 'María José',
			surname: 'García de la Vega',
		} );

		// The organizer sees the complete name and edits its parts.
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDate.id }&tab=list`
		);
		const row = page
			.locator( 'tr.fair-events-signups__ticket' )
			.filter( { hasText: 'María José García de la Vega' } );
		await expect( row ).toBeVisible();

		await row.getByRole( 'button', { name: 'Edit name' } ).click();
		const dialog = page.getByRole( 'dialog' );
		await expect(
			dialog.getByLabel( 'Name', { exact: true } )
		).toHaveValue( 'María José' );
		await dialog.getByLabel( 'Surname', { exact: true } ).fill( 'García' );
		await dialog.getByRole( 'button', { name: 'Save name' } ).click();
		await expect( dialog ).toBeHidden();

		await expect(
			page
				.locator( 'tr.fair-events-signups__ticket' )
				.filter( { hasText: 'María José García' } )
		).toBeVisible();
		await expect(
			page.locator( 'tr.fair-events-signups__ticket', {
				hasText: 'García de la Vega',
			} )
		).toHaveCount( 0 );

		const signup = (
			await apiFetch( page, {
				path: `/fair-events/v1/get-tickets?event_date=${ eventDate.id }`,
			} )
		).find( ( row2 ) => row2.email === email );
		expect( signup ).toMatchObject( {
			name: 'María José',
			surname: 'García',
			full_name: 'María José García',
		} );
	} finally {
		await checkout.teardown();
	}
} );
