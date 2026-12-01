/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';

/**
 * Load the site-wide signup blocks.
 *
 * @return {Promise<{content: string, questions_available: boolean}>} Saved markup, and whether Fair Form questions can render.
 */
export function loadSharedSignupBlocks() {
	return apiFetch( { path: '/fair-events/v1/shared-signup-blocks' } );
}

/**
 * Save the site-wide signup blocks. An empty string removes them all.
 *
 * @param {string} content Serialized block markup.
 * @return {Promise<{content: string, questions_available: boolean}>} The markup as stored.
 */
export function saveSharedSignupBlocks( content ) {
	return apiFetch( {
		path: '/fair-events/v1/shared-signup-blocks',
		method: 'PUT',
		data: { content },
	} );
}
