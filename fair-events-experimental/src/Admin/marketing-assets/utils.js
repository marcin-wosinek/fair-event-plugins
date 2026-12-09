/**
 * Marketing Assets admin page - helpers
 *
 * @package FairEventsExperimental
 */

export const FORMAT_PLAIN = 'plain';
export const FORMAT_HTML = 'html';

/**
 * Whether text has a character that is not whitespace, a separator, a
 * control or a formatting character. Mirrors the server's check.
 *
 * @param {string} text Text.
 * @return {boolean} True when the text says something.
 */
export function hasMeaningfulText( text ) {
	return /[^\s\p{Z}\p{Cc}\p{Cf}]/u.test( text || '' );
}

/**
 * Whether HTML source shows a visible character once tags are removed.
 *
 * @param {string} html HTML source.
 * @return {boolean} True when the HTML says something.
 */
export function hasReadableHtml( html ) {
	const doc = new window.DOMParser().parseFromString(
		html || '',
		'text/html'
	);
	doc.querySelectorAll( 'script, style, template' ).forEach( ( node ) =>
		node.remove()
	);
	return hasMeaningfulText( doc.body.textContent );
}

/**
 * The text a reader sees in HTML.
 *
 * @param {string} html HTML.
 * @return {string} Text.
 */
export function readableText( html ) {
	const doc = new window.DOMParser().parseFromString(
		html || '',
		'text/html'
	);
	return doc.body.textContent || '';
}

export const emptyForm = () => ( {
	label: '',
	text: '',
	textFormat: FORMAT_PLAIN,
	imageFile: null,
	removeImage: false,
} );

export const formFromAsset = ( asset ) => ( {
	label: asset.label,
	text: asset.text,
	textFormat: FORMAT_HTML === asset.text_format ? FORMAT_HTML : FORMAT_PLAIN,
	imageFile: null,
	removeImage: false,
} );

/**
 * Whether the form has changes against the stored asset (or against an
 * empty form for a new one).
 *
 * @param {Object}      form  Form.
 * @param {Object|null} asset Stored asset.
 * @return {boolean} True when unsaved.
 */
export function isDirty( form, asset ) {
	const base = asset ? formFromAsset( asset ) : emptyForm();
	return (
		form.label !== base.label ||
		form.text !== base.text ||
		form.textFormat !== base.textFormat ||
		!! form.imageFile ||
		form.removeImage
	);
}

/**
 * Whether the form can be saved, and why not.
 *
 * @param {Object}      form  Form.
 * @param {Object|null} asset Stored asset.
 * @return {string} Reason code: '' when saveable, 'label' or 'content'.
 */
export function blockedReason( form, asset ) {
	if ( ! hasMeaningfulText( form.label ) ) {
		return 'label';
	}
	const hasText =
		FORMAT_HTML === form.textFormat
			? hasReadableHtml( form.text )
			: hasMeaningfulText( form.text );
	const keepsImage =
		!! form.imageFile || ( !! asset?.image && ! form.removeImage );
	return hasText || keepsImage ? '' : 'content';
}

/**
 * Copy an asset's text: plain text as is, HTML as rich text with a plain
 * fallback.
 *
 * @param {Object} asset Asset, `{ text, text_format }`.
 * @return {Promise<void>} Resolves once copied.
 */
export function copyAssetText( asset ) {
	const clipboard = window.navigator.clipboard;
	if ( FORMAT_HTML !== asset.text_format ) {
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

/**
 * Link to an occasion's read-only page for team members.
 *
 * @param {string} base     Home URL.
 * @param {string} queryVar Query variable.
 * @param {number} id       Occasion ID.
 * @return {string} URL.
 */
export function occasionUrl( base, queryVar, id ) {
	return `${ base }${ base.includes( '?' ) ? '&' : '?' }${ queryVar }=${ id }`;
}

/**
 * Display name of a profile.
 *
 * @param {Object} member `{ name, surname }`.
 * @return {string} Name.
 */
export function memberName( member ) {
	return [ member.name, member.surname ]
		.map( ( part ) => ( part || '' ).trim() )
		.filter( Boolean )
		.join( ' ' );
}

/**
 * Whether an image file is within the limit and of an accepted type.
 *
 * @param {File}     file     File.
 * @param {number}   maxBytes Limit.
 * @param {string[]} types    Accepted MIME types.
 * @return {string} '' when fine, else 'type' or 'size'.
 */
export function imageProblem( file, maxBytes, types ) {
	if ( ! types.includes( file.type ) ) {
		return 'type';
	}
	return file.size > maxBytes ? 'size' : '';
}
