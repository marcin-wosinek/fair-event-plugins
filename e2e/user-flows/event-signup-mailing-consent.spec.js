/**
 * E2E: with Fair Audience inactive, a registrant's mailing consent is stored
 * with the signup, shown on the Manage Event list, and filterable there.
 */

import { test, expect } from '../support/plugin-state.js';
import { openAdminApi } from '../support/wp-admin.js';
import {
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	runTeardown,
	saveFreeTickets,
} from '../support/event-fixtures.js';

async function submitSignup( browser, signupPageId, name, email, optedIn ) {
	const context = await browser.newContext();
	const page = await context.newPage();
	await page.goto( `/?page_id=${ signupPageId }` );
	const form = page.locator( '.fair-events-get-tickets-form' );
	await expect( form ).toBeVisible();
	await form.locator( 'input[name="ticket_type_id"]' ).first().check();
	await form.locator( 'input[name="name"]' ).fill( name );
	await form.locator( 'input[name="email"]' ).fill( email );
	if ( optedIn ) {
		await form.locator( 'input[name="mailing_opt_in"]' ).check();
	}
	await form.locator( 'button[type="submit"]' ).click();
	await expect( page.getByRole( 'alert' ) ).toContainText(
		'You have successfully registered!'
	);
	await context.close();
}

test( 'mailing consent survives signup, display, and filtering', async ( {
	page,
	browser,
	pluginState,
} ) => {
	test.setTimeout( 60_000 );
	const unique = Date.now();
	const uncheckedEmail = `mailing-unchecked-${ unique }@example.test`;
	const checkedEmail = `mailing-checked-${ unique }@example.test`;
	const fixtures = eventFixtures();
	fixtures.participantEmail( `%-${ unique }@example.test` );

	// pluginState restores both after the test; Audience Experimental
	// requires Audience, so it goes first.
	pluginState.deactivate( 'fair-audience-experimental' );
	pluginState.deactivate( 'fair-audience' );
	await openAdminApi( page );

	try {
		const { eventDate } = await createLinkedEvent( page, fixtures, {
			title: `Mailing consent e2e ${ unique }`,
			date: {
				start_date: '2036-01-01',
				start_time: '10:00:00',
				end_date: '2036-01-01',
				end_time: '12:00:00',
			},
		} );
		await saveFreeTickets( page, eventDate.id, {
			types: [ { name: 'Free admission' } ],
		} );
		const signupPage = await createSignupPage(
			page,
			fixtures,
			`Mailing consent signup ${ unique }`,
			eventDate.id
		);

		await submitSignup(
			browser,
			signupPage.id,
			'Unchecked Mailing Signup',
			uncheckedEmail,
			false
		);
		await submitSignup(
			browser,
			signupPage.id,
			'Checked Mailing Signup',
			checkedEmail,
			true
		);

		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDate.id }`
		);
		await page.getByRole( 'tab', { name: 'List' } ).click();
		// The List names each ticket holder without their email; match the
		// name cell exactly, as one name contains the other.
		const rowOf = ( name ) =>
			page
				.getByRole( 'row' )
				.filter( {
					has: page.getByRole( 'cell', { name, exact: true } ),
				} );
		const uncheckedRow = rowOf( 'Unchecked Mailing Signup' );
		const checkedRow = rowOf( 'Checked Mailing Signup' );
		await expect( uncheckedRow ).toContainText( 'No' );
		await expect( checkedRow ).toContainText( 'Yes' );

		await page
			.getByRole( 'checkbox', {
				name: 'Registration mailing opt-ins only',
			} )
			.check();
		await expect( uncheckedRow ).toHaveCount( 0 );
		await expect( checkedRow ).toBeVisible();
	} finally {
		await runTeardown( [ [ 'remove fixtures', () => fixtures.remove() ] ] );
	}
} );
