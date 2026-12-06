/**
 * WordPress dependencies
 */
import apiFetch from '@wordpress/api-fetch';

/**
 * Load the site-wide signup blocks.
 *
 * @return {Promise<{content: string, questions_available: boolean, languages: Array<{slug: string, name: string, content: string|null}>}>} Saved markup, whether Fair Form questions can render, and each Polylang language with its own blocks (null when it uses the site-wide ones).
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

/**
 * Path of one language's variant.
 *
 * @param {string} language Polylang language slug.
 * @return {string} REST path.
 */
function languagePath( language ) {
	return `/fair-events/v1/shared-signup-blocks/languages/${ encodeURIComponent(
		language
	) }`;
}

/**
 * Save one language's own shared blocks. An empty string keeps the language
 * without shared blocks (it does not fall back to the site-wide ones).
 *
 * @param {string} language Polylang language slug.
 * @param {string} content  Serialized block markup.
 * @return {Promise<{slug: string, name: string, content: string|null, questions_available: boolean}>} The language as stored.
 */
export function saveLanguageSharedSignupBlocks( language, content ) {
	return apiFetch( {
		path: languagePath( language ),
		method: 'PUT',
		data: { content },
	} );
}

/**
 * Remove one language's own shared blocks, so it uses the site-wide ones.
 *
 * @param {string} language Polylang language slug.
 * @return {Promise<{slug: string, name: string, content: null, questions_available: boolean}>} The language as stored.
 */
export function clearLanguageSharedSignupBlocks( language ) {
	return apiFetch( {
		path: languagePath( language ),
		method: 'DELETE',
	} );
}
