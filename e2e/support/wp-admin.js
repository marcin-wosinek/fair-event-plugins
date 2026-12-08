/**
 * wp-admin helpers shared by the Fair Events admin specs: `wp.apiFetch`
 * calls from the page, logging in as any user, opening an admin page that
 * exposes `wp.apiFetch`, and dismissing the block editor's welcome guide.
 */
import { expect } from '@playwright/test';
import { loginAsAdmin } from './wp-cli.js';

/**
 * Call `wp.apiFetch` in the page and fail with the route and error details.
 *
 * @param {import('@playwright/test').Page} page    Admin page.
 * @param {Object}                          options apiFetch options.
 * @return {Promise<*>} Response data.
 */
export async function apiFetch( page, options ) {
	const result = await page.evaluate( async ( opts ) => {
		try {
			return { ok: true, data: await window.wp.apiFetch( opts ) };
		} catch ( err ) {
			return {
				ok: false,
				error: {
					message: err && err.message,
					code: err && err.code,
					data: err && err.data,
				},
			};
		}
	}, options );
	if ( ! result.ok ) {
		throw new Error(
			`apiFetch ${ options.method || 'GET' } ${
				options.path
			} failed: ${ JSON.stringify( result.error ) }`
		);
	}
	return result.data;
}

/**
 * Log in as the given user through the wp-admin login redirect. Use
 * `loginAsAdmin` for the administrator.
 *
 * @param {import('@playwright/test').Page} page     Page.
 * @param {string}                          username User login.
 * @param {string}                          password User password.
 */
export async function loginAs( page, username, password ) {
	await page.goto( '/wp-admin' );
	if ( page.url().includes( 'wp-login.php' ) ) {
		await page.fill( '#user_login', username );
		await page.fill( '#user_pass', password );
		await page.click( '#wp-submit' );
	}
	await page.waitForSelector( '#wpadminbar' );
}

/**
 * Log in as the administrator and open an admin page once `wp.apiFetch` is
 * available.
 *
 * @param {import('@playwright/test').Page} page Page.
 * @param {string}                          path Admin page path.
 */
export async function openAdminApi(
	page,
	path = '/wp-admin/admin.php?page=fair-events-all-events'
) {
	await loginAsAdmin( page );
	await page.goto( path );
	await page.waitForFunction( () => window.wp?.apiFetch );
}

/**
 * Dismiss the block editor's welcome guide. In a fresh admin session it is a
 * modal that hides the rest of the editor from role queries.
 *
 * @param {import('@playwright/test').Page} page Block editor page.
 */
export async function dismissWelcomeGuide( page ) {
	await page.waitForFunction( () =>
		window.wp?.data?.select( 'core/editor' )
	);
	await page.evaluate( () => {
		window.wp.data
			.dispatch( 'core/preferences' )
			.set( 'core/edit-post', 'welcomeGuide', false );
	} );
	await expect(
		page.getByRole( 'dialog', { name: 'Welcome to the editor' } )
	).toHaveCount( 0 );
}
