/**
 * Marketing occasion page - model
 *
 * Page state for the read-only occasion a signed-in team member opens:
 * the load phase, the occasion, and the outcome of each copy. Rendering
 * reads only from this state.
 *
 * @package FairEventsExperimental
 */

import apiFetch from '@wordpress/api-fetch';

export const LOADING = 'loading';
export const READY = 'ready';
export const FAILED = 'failed';

export const initialState = () => ( {
	phase: LOADING,
	occasion: null,
	error: '',
	copied: {},
} );

/**
 * Page reducer.
 *
 * @param {Object} state  State.
 * @param {Object} action Action.
 * @return {Object} State.
 */
export function reducer( state, action ) {
	switch ( action.type ) {
		case 'loaded':
			return { ...state, phase: READY, occasion: action.occasion };
		case 'failed':
			return { ...state, phase: FAILED, error: action.message };
		case 'copied':
			return {
				...state,
				copied: { ...state.copied, [ action.assetId ]: action.result },
			};
		default:
			return state;
	}
}

/**
 * REST path of an occasion.
 *
 * @param {number} occasionId Occasion ID.
 * @return {string} Path.
 */
export const occasionPath = ( occasionId ) =>
	`/fair-events/v1/marketing-occasions/${ occasionId }`;

/**
 * Path of an asset's image.
 *
 * @param {number}  occasionId Occasion ID.
 * @param {number}  assetId    Asset ID.
 * @param {boolean} download   Whether to ask for a download.
 * @return {string} Path.
 */
export const imagePath = ( occasionId, assetId, download = false ) =>
	`${ occasionPath( occasionId ) }/assets/${ assetId }/image${
		download ? '?download=1' : ''
	}`;

/**
 * Load the occasion into the page state.
 *
 * @param {number}   occasionId Occasion ID.
 * @param {Function} dispatch   Reducer dispatch.
 * @param {string}   fallback   Message for an error without one.
 * @return {Promise<void>} Resolves when the state is updated.
 */
export async function loadOccasion( occasionId, dispatch, fallback ) {
	try {
		const occasion = await apiFetch( { path: occasionPath( occasionId ) } );
		dispatch( { type: 'loaded', occasion } );
	} catch ( err ) {
		dispatch( { type: 'failed', message: err?.message || fallback } );
	}
}

/**
 * Whether text has a character that is not whitespace, a separator, a
 * control or a formatting character.
 *
 * @param {string} text Text.
 * @return {boolean} True when there is text to copy.
 */
export function hasMeaningfulText( text ) {
	return /[^\s\p{Z}\p{Cc}\p{Cf}]/u.test( text || '' );
}

/**
 * The text a reader sees in sanitized HTML.
 *
 * @param {string} html HTML.
 * @return {string} Text.
 */
export function readableText( html ) {
	// DOMParser builds an inert document: nothing in it loads or runs.
	const doc = new window.DOMParser().parseFromString(
		html || '',
		'text/html'
	);
	return doc.body.textContent || '';
}

/**
 * Copy an asset's text: plain text as is, HTML as rich text with a plain
 * fallback.
 *
 * @param {Object} asset Asset, `{ text, text_format }`.
 * @return {Promise<void>} Resolves once copied.
 */
export function copyText( asset ) {
	const clipboard = window.navigator.clipboard;
	if ( 'html' !== asset.text_format ) {
		return clipboard?.writeText
			? clipboard.writeText( asset.text )
			: Promise.reject( new Error( 'Clipboard unavailable' ) );
	}
	if ( ! clipboard?.write || typeof window.ClipboardItem !== 'function' ) {
		return Promise.reject( new Error( 'Clipboard unavailable' ) );
	}
	return clipboard.write( [
		new window.ClipboardItem( {
			'text/html': new window.Blob( [ asset.text ], {
				type: 'text/html',
			} ),
			'text/plain': new window.Blob( [ readableText( asset.text ) ], {
				type: 'text/plain',
			} ),
		} ),
	] );
}

/**
 * Fetch an asset's image as a blob through the authenticated route.
 *
 * @param {number}  occasionId Occasion ID.
 * @param {number}  assetId    Asset ID.
 * @param {boolean} download   Whether to ask for a download.
 * @return {Promise<Blob>} Image bytes.
 */
export async function fetchImage( occasionId, assetId, download = false ) {
	const response = await apiFetch( {
		path: imagePath( occasionId, assetId, download ),
		parse: false,
	} );
	return response.blob();
}

/**
 * Save a blob through a temporary link.
 *
 * @param {Blob}   blob     Bytes.
 * @param {string} filename File name.
 */
export function saveBlob( blob, filename ) {
	const url = window.URL.createObjectURL( blob );
	const link = document.createElement( 'a' );
	link.href = url;
	link.download = filename;
	document.body.appendChild( link );
	link.click();
	link.remove();
	window.setTimeout( () => window.URL.revokeObjectURL( url ), 1000 );
}
