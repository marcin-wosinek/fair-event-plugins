/**
 * Copy button of the operator weekly-summary page.
 *
 * The summary text is server-rendered into an editable textarea, so the
 * operator can adjust this week's message before copying it. One model per
 * copy section holds the text and the copy phase: input updates the text,
 * the button copies exactly the text at the time of the click, and the
 * status message and selection render from the model. Editing clears an
 * earlier copy result, which no longer describes the text. When the
 * clipboard can't be written, the text is selected instead so the operator
 * can copy it with the device's own command. Edits stay in the open page:
 * reloading shows the generated message again.
 */

import './weekly-summary.css';

export const ROOT_SELECTOR = '.fair-weekly-summary__copy';

/**
 * Write text to the clipboard.
 *
 * @param {string} text Text to copy.
 * @return {Promise<void>} Resolves once copied; rejects when unavailable or denied.
 */
function writeClipboard( text ) {
	if ( ! window.navigator.clipboard?.writeText ) {
		return Promise.reject( new Error( 'Clipboard unavailable' ) );
	}
	return window.navigator.clipboard.writeText( text );
}

/**
 * Wire one copy section.
 *
 * @param {HTMLElement} root Copy section.
 * @return {{ copy: Function, model: Object }|null} Controls, or null when the markup is incomplete.
 */
export function setup( root ) {
	const button = root.querySelector( '.fair-weekly-summary__button' );
	const status = root.querySelector( '.fair-weekly-summary__status' );
	const textarea = root.querySelector( '.fair-weekly-summary__text' );
	if ( ! button || ! status || ! textarea ) {
		return null;
	}

	const model = {
		text: textarea.value,
		// 'idle' | 'copying' | 'copied' | 'failed'.
		phase: 'idle',
		messages: {
			copied: root.dataset.copiedMessage || '',
			failed: root.dataset.failedMessage || '',
		},
	};

	function render() {
		button.disabled = model.phase === 'copying';
		button.setAttribute(
			'aria-busy',
			model.phase === 'copying' ? 'true' : 'false'
		);
		status.textContent = model.messages[ model.phase ] || '';
		status.classList.toggle( 'is-error', model.phase === 'failed' );
		if ( model.phase === 'failed' ) {
			textarea.focus();
			textarea.select();
		}
	}

	function edit() {
		if ( textarea.value === model.text ) {
			return;
		}
		model.text = textarea.value;
		if ( model.phase !== 'idle' ) {
			model.phase = 'idle';
			render();
		}
	}

	async function copy() {
		if ( model.phase === 'copying' ) {
			return;
		}
		// The box is the source of the text; catch any change not yet seen.
		edit();
		model.phase = 'copying';
		render();
		const copied = model.text;
		let phase;
		try {
			await writeClipboard( copied );
			phase = 'copied';
		} catch {
			phase = 'failed';
		}
		// An edit made while copying already cleared the result.
		if ( model.phase === 'copying' && model.text === copied ) {
			model.phase = phase;
			render();
		}
	}

	button.addEventListener( 'click', copy );
	textarea.addEventListener( 'input', edit );
	render();

	return { copy, edit, model };
}

function init() {
	document.querySelectorAll( ROOT_SELECTOR ).forEach( setup );
}

if ( document.readyState === 'loading' ) {
	document.addEventListener( 'DOMContentLoaded', init );
} else {
	init();
}
