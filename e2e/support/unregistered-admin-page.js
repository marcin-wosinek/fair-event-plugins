/**
 * WordPress's answer for an `admin.php?page=` slug no plugin registers, such
 * as a retired page or one whose bundle is off.
 *
 * WordPress 7.2 answers 404 with "The requested page does not exist.";
 * earlier releases answered 403 with "Sorry, you are not allowed to access
 * this page." (#2504). Keep that knowledge here so a core change touches one
 * place. A real capability check still answers 403 with the "not allowed"
 * message, so specs for those keep asserting it directly.
 */

import { expect } from '@playwright/test';

export const UNREGISTERED_PAGE_STATUS = 404;
export const UNREGISTERED_PAGE_MESSAGE = 'The requested page does not exist.';

/**
 * Open an admin URL and check WordPress answers as for an unregistered page.
 *
 * @param {import('@playwright/test').Page} page Logged-in page.
 * @param {string}                          url  The admin.php URL.
 */
export async function expectUnregisteredAdminPage( page, url ) {
	const response = await page.goto( url );
	expect( response.status() ).toBe( UNREGISTERED_PAGE_STATUS );
	await expect( page.getByText( UNREGISTERED_PAGE_MESSAGE ) ).toBeVisible();
}
