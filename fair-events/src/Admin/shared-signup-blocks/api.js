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

/**
 * Load the default closed-sales patterns (#2672).
 *
 * @return {Promise<{pattern_id: number, languages: Array<{slug: string, name: string, pattern_id: number}>}>} The site-wide default and each Polylang language's own (0 for none).
 */
export function loadClosedSalesPatterns() {
	return apiFetch( { path: '/fair-events/v1/closed-sales-patterns' } );
}

/**
 * Save or clear one default closed-sales pattern.
 *
 * @param {string} language  Polylang language slug; '' for the site-wide default.
 * @param {number} patternId Pattern ID; 0 clears the choice.
 * @return {Promise<{pattern_id: number, languages: Array<{slug: string, name: string, pattern_id: number}>}>} Every default as stored.
 */
export function saveClosedSalesPattern( language, patternId ) {
	const path = language
		? `/fair-events/v1/closed-sales-patterns/languages/${ encodeURIComponent(
				language
			) }`
		: '/fair-events/v1/closed-sales-patterns/site';
	return patternId
		? apiFetch( {
				path,
				method: 'PUT',
				data: { pattern_id: patternId },
			} )
		: apiFetch( { path, method: 'DELETE' } );
}
