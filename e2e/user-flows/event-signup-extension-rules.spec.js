/**
 * E2E: a ticket type that limits its extensions disables the others once
 * the limit is reached, and switching to a full-pass ticket hides and
 * clears them.
 */

import { test, expect } from '../support/plugin-state.js';
import { openAdminApi } from '../support/wp-admin.js';
import {
	createEventDate,
	createSignupPage,
	eventFixtures,
	runTeardown,
	saveFreeTickets,
} from '../support/event-fixtures.js';

test( 'switches between pick-your-extensions and full-pass tickets', async ( {
	page,
	pluginState,
} ) => {
	test.setTimeout( 60_000 );
	const fixtures = eventFixtures();
	pluginState.activate( 'fair-events-experimental' );
	await openAdminApi( page );

	try {
		const eventDate = await createEventDate( page, fixtures, {
			title: `Extension rules e2e ${ Date.now() }`,
			start_date: '2039-01-01',
			start_time: '10:00:00',
			end_date: '2039-01-01',
			end_time: '12:00:00',
		} );
		await saveFreeTickets( page, eventDate.id, {
			types: [
				{
					name: 'Pick your extensions',
					activities_enabled: true,
					minimum_activities: 1,
					maximum_activities: 1,
				},
				{
					name: 'Full pass',
					activities_enabled: false,
					maximum_activities: null,
				},
			],
			salePeriodName: 'Always',
			options: [
				{ name: 'Workshop', price: 5 },
				{ name: 'Show', price: 7 },
			],
		} );
		const signupPage = await createSignupPage(
			page,
			fixtures,
			`Extension rules page ${ Date.now() }`,
			eventDate.id
		);

		await page.goto( `/?page_id=${ signupPage.id }` );
		const extensions = page.locator( '.fair-events-ticket-options' );
		await expect( extensions ).toBeVisible();
		const choices = extensions.locator( 'input[type="checkbox"]' );
		await choices.first().check();
		await expect( choices.nth( 1 ) ).toBeDisabled();
		await expect( extensions ).toContainText( 'at most 1 extension' );

		await page.getByLabel( 'Full pass' ).check();
		await expect( extensions ).toBeHidden();
		await expect( choices.first() ).not.toBeChecked();

		await page.getByLabel( 'Pick your extensions' ).check();
		await expect( extensions ).toBeVisible();
		await expect( page.locator( 'button[type="submit"]' ) ).toBeDisabled();
	} finally {
		await runTeardown( [ [ 'remove fixtures', () => fixtures.remove() ] ] );
	}
} );
