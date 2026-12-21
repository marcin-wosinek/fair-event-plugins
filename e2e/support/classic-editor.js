/**
 * Helpers for the classic WordPress editor (TinyMCE with a Code view).
 */

import { expect } from '@playwright/test';

/**
 * Select text in the Code view right after switching to it from Visual.
 *
 * When Visual held a caret or selection, WordPress carries it over: 100 ms
 * after a mouse click on the Code tab it blurs and focuses the textarea, and
 * in a following 0 ms timer restores the range (`selectTextInTextArea()` in
 * wp-admin/js/editor.js). A range set earlier is lost, and a quicktag then
 * inserts a lone opening tag at the restored caret. Wait for that focus and
 * its timer before selecting.
 *
 * Call it directly after the click, without focusing or filling the textarea
 * first. If Visual had no caret, WordPress never focuses the textarea and
 * this fails.
 *
 * @param {import('@playwright/test').Locator} code The editor's textarea.
 * @param {string}                             text Text to select.
 */
export async function selectAfterSwitchToCode( code, text ) {
	await expect( code ).toBeFocused();
	await code.evaluate( async ( el, wanted ) => {
		// WordPress queued its timer before focusing, so it runs first.
		await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
		const start = el.value.indexOf( wanted );
		if ( start === -1 ) {
			throw new Error( `"${ wanted }" is not in the Code view.` );
		}
		el.setSelectionRange( start, start + wanted.length );
	}, text );
	expect(
		await code.evaluate( ( el ) =>
			el.value.slice( el.selectionStart, el.selectionEnd )
		)
	).toBe( text );
}
