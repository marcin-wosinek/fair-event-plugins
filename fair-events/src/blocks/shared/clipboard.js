/**
 * Shared clipboard operation for the public Fair Events blocks.
 *
 * The Calendar's "Copy feed URL" entry and the Week block's "Copy summary"
 * button both copy text through this helper. Each block keeps its own
 * copy feedback in its own Interactivity API context.
 */

/**
 * Copy text via the throwaway-textarea + execCommand trick, for
 * browsers/contexts (plain HTTP, non-localhost) where the Clipboard API
 * isn't available or rejects the write.
 *
 * @param {string} text Text to copy.
 * @return {boolean} Whether the copy succeeded.
 */
function fallbackCopy( text ) {
	const textarea = document.createElement( 'textarea' );
	textarea.value = text;
	textarea.style.position = 'fixed';
	textarea.style.opacity = '0';
	document.body.appendChild( textarea );

	try {
		textarea.focus();
		textarea.select();
		return document.execCommand( 'copy' ) === true;
	} catch {
		return false;
	} finally {
		textarea.remove();
	}
}

/**
 * Copy text to the clipboard.
 *
 * Tries the asynchronous Clipboard API first and falls back to
 * `document.execCommand( 'copy' )` when the API is unavailable or rejects
 * the write. Never rejects.
 *
 * @param {string} text Text to copy.
 * @return {Promise<boolean>} Whether the copy succeeded.
 */
export async function copyText( text ) {
	if ( navigator.clipboard?.writeText ) {
		try {
			await navigator.clipboard.writeText( text );
			return true;
		} catch {
			return fallbackCopy( text );
		}
	}

	return fallbackCopy( text );
}
