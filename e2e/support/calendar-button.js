/**
 * Block-editor helpers shared by the Fair Calendar Button specs.
 */

export const CALENDAR_BUTTON_BLOCK = 'fair-calendar-button/calendar-button';

/**
 * Call `wp.apiFetch` in the page and fail with the route and error code.
 *
 * @param {import('@playwright/test').Page} page    Admin page.
 * @param {Object}                          options apiFetch options.
 * @return {Promise<*>} Response data.
 */
export async function apiFetch( page, options ) {
	const result = await page.evaluate( async ( opts ) => {
		try {
			const res = await window.wp.apiFetch( opts );
			return { ok: true, data: res };
		} catch ( err ) {
			return {
				ok: false,
				error: {
					message: err && err.message,
					code: err && err.code,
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
 * Open the block editor once the Calendar Button block is registered, and
 * dismiss the welcome guide that covers it in a fresh admin session.
 *
 * @param {import('@playwright/test').Page} page Admin page.
 * @param {string}                          url  Editor URL.
 */
export async function openEditor( page, url ) {
	await page.goto( url );
	await page.waitForFunction(
		( name ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId() &&
			window.wp.blocks.getBlockType( name ),
		CALENDAR_BUTTON_BLOCK
	);
	await page.evaluate( () => {
		window.wp.data
			.dispatch( 'core/preferences' )
			.set( 'core/edit-post', 'welcomeGuide', false );
	} );
}

/**
 * Select the first Calendar Button block and open its settings sidebar.
 *
 * @param {import('@playwright/test').Page} page Editor page.
 */
export async function selectCalendarButton( page ) {
	await page.evaluate( ( name ) => {
		const { select, dispatch } = window.wp.data;
		const block = select( 'core/block-editor' )
			.getBlocks()
			.find( ( candidate ) => candidate.name === name );
		dispatch( 'core/block-editor' ).selectBlock( block.clientId );
		dispatch( 'core/edit-post' ).openGeneralSidebar( 'edit-post/block' );
	}, CALENDAR_BUTTON_BLOCK );
}
