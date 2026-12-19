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
import { wpCli } from './wp-cli.js';

let unregisteredPage;

/**
 * The answer the tests site's WordPress version gives. Cached per worker.
 *
 * @return {{ status: number, message: string }} Expected status and text.
 */
export function unregisteredPageResponse() {
	if ( ! unregisteredPage ) {
		const [ major, minor ] = wpCli( 'core version' )
			.trim()
			.split( '.' )
			.map( ( part ) => Number.parseInt( part, 10 ) );
		unregisteredPage =
			major > 7 || ( major === 7 && minor >= 2 )
				? {
						status: 404,
						message: 'The requested page does not exist.',
					}
				: {
						status: 403,
						message:
							'Sorry, you are not allowed to access this page.',
					};
	}
	return unregisteredPage;
}

/**
 * Open an admin URL and check WordPress answers as for an unregistered page.
 *
 * @param {import('@playwright/test').Page} page Logged-in page.
 * @param {string}                          url  The admin.php URL.
 */
export async function expectUnregisteredAdminPage( page, url ) {
	const { status, message } = unregisteredPageResponse();
	const response = await page.goto( url );
	expect( response.status() ).toBe( status );
	await expect( page.getByText( message ) ).toBeVisible();
}
