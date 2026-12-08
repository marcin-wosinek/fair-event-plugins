/**
 * Verifies the events-calendar "Subscribe to calendar" dropdown (#1154):
 * a single outline trigger button that opens a dropdown with Google
 * Calendar, Outlook, Apple Calendar (webcal), and Copy feed URL entries,
 * all reflecting the block's category filter.
 */

import { test, expect } from './support/fixture-records.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';

/**
 * Publish a page holding a calendar, removed after the test.
 *
 * @param {import('@playwright/test').Page} page    Admin page.
 * @param {Object}                          records Fixture records.
 * @param {string}                          title   Page title.
 * @param {string}                          content Block markup.
 * @return {Promise<Object>} Created page.
 */
async function createCalendarPage( page, records, title, content ) {
	return records.post(
		await apiFetch( page, {
			path: '/wp/v2/pages',
			method: 'POST',
			data: {
				title: `${ title } ${ Date.now() }`,
				status: 'publish',
				content,
			},
		} )
	);
}

test.describe( 'Events Calendar — Subscribe dropdown', () => {
	test( 'shows a single trigger that opens a dropdown with all subscription options', async ( {
		page,
		context,
		records,
	} ) => {
		test.setTimeout( 60_000 );

		await context.grantPermissions( [
			'clipboard-read',
			'clipboard-write',
		] );

		await page.setViewportSize( { width: 1200, height: 900 } );
		await openAdminApi( page );

		const calendarPage = await createCalendarPage(
			page,
			records,
			'Subscribe Calendar',
			'<!-- wp:fair-events/events-calendar /-->'
		);

		await page.goto(
			calendarPage.link || `/?page_id=${ calendarPage.id }`
		);
		// Mark the document so the checks below prove the controls work
		// after client-side period navigation, not after a full reload.
		await page.evaluate( () => {
			window.__fairNavigationDocument = document;
		} );
		const initialHeading = await page
			.locator( '.navigation-title' )
			.textContent();
		await page.locator( '.nav-next' ).click();
		await expect( page.locator( '.navigation-title' ) ).not.toHaveText(
			initialHeading.trim()
		);
		expect(
			await page.evaluate(
				() => window.__fairNavigationDocument === document
			)
		).toBe( true );

		const trigger = page.locator( '.fair-events-subscribe-trigger' );
		await expect( trigger ).toBeVisible();
		await expect( trigger ).toHaveText( 'Subscribe to calendar' );
		await expect( trigger ).toHaveAttribute( 'aria-expanded', 'false' );

		// No leftover elements from the old three-element stack: the old
		// always-visible link is gone, and the note is only inside the
		// (closed) dropdown panel, not visible on the page.
		await expect(
			page.locator( '.fair-events-subscribe-link' )
		).toHaveCount( 0 );

		const panel = page.locator( '.fair-events-subscribe-panel' );
		await expect( panel ).toBeHidden();
		await expect(
			panel.locator( '.fair-events-subscribe-note' )
		).toBeHidden();

		await trigger.click();
		await expect( trigger ).toHaveAttribute( 'aria-expanded', 'true' );
		await expect( panel ).toBeVisible();

		const entries = panel.locator( '.fair-events-subscribe-entry' );
		await expect( entries ).toHaveCount( 4 );

		const googleEntry = panel.getByRole( 'menuitem', {
			name: 'Google Calendar',
		} );
		await expect( googleEntry ).toHaveAttribute( 'target', '_blank' );
		const googleHref = await googleEntry.getAttribute( 'href' );
		expect( googleHref ).toContain( 'calendar.google.com/calendar/r?cid=' );
		expect( decodeURIComponent( googleHref ) ).toContain(
			'/fair-events/v1/calendar.ics'
		);

		const outlookEntry = panel.getByRole( 'menuitem', { name: 'Outlook' } );
		await expect( outlookEntry ).toHaveAttribute( 'target', '_blank' );
		const outlookHref = await outlookEntry.getAttribute( 'href' );
		expect( outlookHref ).toContain(
			'outlook.live.com/calendar/0/addfromweb'
		);
		expect( decodeURIComponent( outlookHref ) ).toContain(
			'/fair-events/v1/calendar.ics'
		);

		const appleEntry = panel.getByRole( 'menuitem', {
			name: 'Apple Calendar',
		} );
		const appleHref = await appleEntry.getAttribute( 'href' );
		expect( appleHref ).toMatch( /^webcal:\/\// );
		expect( appleHref ).toContain( '/fair-events/v1/calendar.ics' );

		await expect(
			panel.locator( '.fair-events-subscribe-note' )
		).toHaveText(
			"Subscribed calendars refresh on your calendar app's own schedule (often hours, not instant)."
		);

		// Copy entry copies the feed URL and shows the confirmation.
		const copyButton = panel.locator( '.fair-events-subscribe-entry-copy' );
		await copyButton.click();
		await expect( copyButton ).toHaveText( '✓' );

		const clipboardText = await page.evaluate( () =>
			navigator.clipboard.readText()
		);
		expect( clipboardText ).toMatch( /^https?:\/\// );
		expect( clipboardText ).toContain( '/fair-events/v1/calendar.ics' );

		await expect( copyButton ).toHaveText( 'Copy feed URL', {
			timeout: 3000,
		} );

		// Escape closes the dropdown.
		await page.keyboard.press( 'Escape' );
		await expect( panel ).toBeHidden();
		await expect( trigger ).toHaveAttribute( 'aria-expanded', 'false' );

		// Outside click closes the dropdown (click the calendar navigation
		// title — on-page but outside the admin bar and the dropdown).
		await trigger.click();
		await expect( panel ).toBeVisible();
		await page.locator( '.navigation-title' ).click();
		await expect( panel ).toBeHidden();

		// Selecting the Apple Calendar entry closes the dropdown.
		await trigger.click();
		await expect( panel ).toBeVisible();
		await appleEntry.click();
		await expect( panel ).toBeHidden();
	} );

	test( 'reflects the category filter in the feed URLs', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 60_000 );

		await page.setViewportSize( { width: 1200, height: 900 } );
		await openAdminApi( page );

		// The spec's own category, so the filter case runs on a site with
		// only the default category.
		const category = records.term(
			await apiFetch( page, {
				path: '/wp/v2/categories',
				method: 'POST',
				data: { name: `Subscribe Filter ${ Date.now() }` },
			} )
		);

		const calendarPage = await createCalendarPage(
			page,
			records,
			'Subscribe Calendar Filtered',
			`<!-- wp:fair-events/events-calendar {"categories":[${ category.id }]} /-->`
		);

		await page.goto(
			calendarPage.link || `/?page_id=${ calendarPage.id }`
		);

		await page.locator( '.fair-events-subscribe-trigger' ).click();
		const panel = page.locator( '.fair-events-subscribe-panel' );

		const googleHref = await panel
			.getByRole( 'menuitem', { name: 'Google Calendar' } )
			.getAttribute( 'href' );
		expect( decodeURIComponent( googleHref ) ).toContain(
			`categories=${ category.slug }`
		);

		const appleHref = await panel
			.getByRole( 'menuitem', { name: 'Apple Calendar' } )
			.getAttribute( 'href' );
		expect( appleHref ).toContain( `categories=${ category.slug }` );
	} );
} );
