/**
 * Shared admin helpers for the Fair Audience E2E specs.
 */

const WP_ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const WP_ADMIN_PASS = process.env.WP_ADMIN_PASS || 'password';

/**
 * Calls the REST API through the page's `wp.apiFetch`, throwing with the
 * method, path and error code when the request fails.
 *
 * @param {import('@playwright/test').Page} page    Admin page.
 * @param {Object}                          options apiFetch options.
 * @return {Promise<*>} Response data.
 */
export async function apiFetch( page, options ) {
	const result = await page.evaluate( async ( opts ) => {
		try {
			const data = await wp.apiFetch( opts );
			return { ok: true, data };
		} catch ( error ) {
			return { ok: false, error: { code: error?.code } };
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
 * Logs in as the test admin, unless the session already is.
 *
 * @param {import('@playwright/test').Page} page Page to log in with.
 */
export async function login( page ) {
	await page.goto( '/wp-admin' );
	if ( page.url().includes( 'wp-login.php' ) ) {
		await page.fill( '#user_login', WP_ADMIN_USER );
		await page.fill( '#user_pass', WP_ADMIN_PASS );
		await page.click( '#wp-submit' );
	}
	await page.waitForSelector( '#wpadminbar' );
}
