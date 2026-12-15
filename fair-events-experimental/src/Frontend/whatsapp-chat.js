/**
 * WhatsApp chat page: copy a message, then open the number's chat.
 *
 * One model per form holds the field values, their errors and the handoff
 * phase; inputs and the clipboard result update it, and the DOM renders
 * from it. Optional `phone` and `message` query parameters prefill the
 * fields on load, and only that: nothing is copied and nothing opens until
 * the user presses Continue. Continue validates both fields, copies the
 * message exactly as typed, and only after the copy succeeds opens
 * `https://wa.me/<digits>` in the same tab. The link carries only the
 * number; the user pastes and sends the message in WhatsApp. When the
 * clipboard can't be written, the form stays, the message is selected for a
 * manual copy, and an Open WhatsApp link takes the user on. The values are
 * never stored or sent anywhere by this page.
 */

import './whatsapp-chat.css';

export const ROOT_SELECTOR = '.fair-whatsapp-chat__form';

/**
 * Check a phone number entered with its country code.
 *
 * Accepts digits with spaces, hyphens, dots, brackets and one leading plus
 * sign, as people commonly write numbers.
 *
 * @param {string} raw Phone number as typed.
 * @return {{ digits: string }|{ error: string }} Digits for the link, or an error key.
 */
export function validatePhone( raw ) {
	const value = raw.trim();
	if ( value === '' ) {
		return { error: 'phoneEmpty' };
	}
	if ( ! /^\+?[\d\s\-().]+$/.test( value ) ) {
		return { error: 'phoneChars' };
	}
	const digits = value.replace( /\D/g, '' );
	if ( digits.startsWith( '0' ) ) {
		return { error: 'phoneTrunk' };
	}
	if ( digits.length < 8 || digits.length > 15 ) {
		return { error: 'phoneLength' };
	}
	return { digits };
}

/**
 * WhatsApp Click to Chat link for a number; it carries nothing else.
 *
 * @param {string} digits Phone number digits, country code first.
 * @return {string} Link.
 */
export function chatUrl( digits ) {
	return `https://wa.me/${ digits }`;
}

/**
 * Field values a link prefills; a parameter that is absent prefills nothing.
 *
 * @param {string} search Query string, e.g. `location.search`.
 * @return {{ phone?: string, message?: string }} Prefilled values.
 */
export function prefill( search ) {
	const params = new URLSearchParams( search );
	const values = {};
	[ 'phone', 'message' ].forEach( ( name ) => {
		if ( params.has( name ) ) {
			values[ name ] = params.get( name );
		}
	} );
	return values;
}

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
 * Read the translated messages the page renders on the form.
 *
 * @param {HTMLElement} form Form.
 * @return {Object<string,string>} Messages by key.
 */
function readMessages( form ) {
	try {
		return JSON.parse( form.dataset.messages || '{}' );
	} catch {
		return {};
	}
}

/**
 * Wire one form.
 *
 * @param {HTMLFormElement}        form             Form.
 * @param {Object}                 options          Options.
 * @param {string}                 options.search   Query string to prefill from.
 * @param {function(string): void} options.navigate Opens a URL in this tab.
 * @return {{ submit: function(): Promise<void>, model: Object }|null} Controls, or null when the markup is incomplete.
 */
export function setup(
	form,
	{
		search = window.location.search,
		navigate = ( url ) => window.location.assign( url ),
	} = {}
) {
	const phoneInput = form.querySelector( '.fair-whatsapp-chat__phone' );
	const messageInput = form.querySelector( '.fair-whatsapp-chat__message' );
	const phoneError = form.querySelector( '#fair-whatsapp-chat-phone-error' );
	const messageError = form.querySelector(
		'#fair-whatsapp-chat-message-error'
	);
	const button = form.querySelector( '.fair-whatsapp-chat__button' );
	const status = form.querySelector( '.fair-whatsapp-chat__status' );
	const handoff = form.querySelector( '.fair-whatsapp-chat__handoff' );
	const openLink = form.querySelector( '.fair-whatsapp-chat__open' );
	if (
		! phoneInput ||
		! messageInput ||
		! phoneError ||
		! messageError ||
		! button ||
		! status ||
		! handoff ||
		! openLink
	) {
		return null;
	}

	const values = prefill( search );
	const model = {
		phone: values.phone ?? phoneInput.value,
		message: values.message ?? messageInput.value,
		errors: { phone: '', message: '' },
		// 'idle' | 'copying' | 'copied' | 'failed'.
		phase: 'idle',
		// Chat link of the current attempt, once it got past validation.
		url: '',
		// Counts attempts, so a copy result an edit made stale is dropped.
		attempt: 0,
		messages: readMessages( form ),
	};

	const text = ( key ) => ( key ? model.messages[ key ] || key : '' );

	function renderError( input, element, key ) {
		input.setAttribute( 'aria-invalid', key ? 'true' : 'false' );
		element.textContent = text( key );
		element.hidden = ! key;
	}

	function render() {
		renderError( phoneInput, phoneError, model.errors.phone );
		renderError( messageInput, messageError, model.errors.message );

		const pending = model.phase === 'copying';
		button.disabled = pending;
		button.setAttribute( 'aria-busy', pending ? 'true' : 'false' );

		status.textContent = model.phase === 'idle' ? '' : text( model.phase );
		status.classList.toggle( 'is-error', model.phase === 'failed' );

		const showLink =
			( model.phase === 'copied' || model.phase === 'failed' ) &&
			model.url !== '';
		handoff.hidden = ! showLink;
		openLink.href = showLink ? model.url : '#';
	}

	// Prefilled values go into the fields once; from then on the fields are
	// the user's, and edits flow back into the model.
	phoneInput.value = model.phone;
	messageInput.value = model.message;

	function edit( name, value ) {
		if ( model[ name ] === value ) {
			return;
		}
		model[ name ] = value;
		model.errors[ name ] = '';
		// An earlier or pending result no longer describes the edited form.
		if ( model.phase !== 'idle' ) {
			model.phase = 'idle';
			model.url = '';
			model.attempt++;
		}
		render();
	}

	function sync() {
		edit( 'phone', phoneInput.value );
		edit( 'message', messageInput.value );
	}

	async function submit() {
		if ( model.phase === 'copying' ) {
			return;
		}
		// The fields are the source of the values; catch any change not yet seen.
		sync();

		const phone = validatePhone( model.phone );
		model.errors = {
			phone: phone.error || '',
			message: model.message.trim() === '' ? 'messageEmpty' : '',
		};
		if ( model.errors.phone || model.errors.message ) {
			model.phase = 'idle';
			model.url = '';
			render();
			( model.errors.phone ? phoneInput : messageInput ).focus();
			return;
		}

		const url = chatUrl( phone.digits );
		const attempt = ++model.attempt;
		model.phase = 'copying';
		model.url = url;
		render();

		let phase;
		try {
			await writeClipboard( model.message );
			phase = 'copied';
		} catch {
			phase = 'failed';
		}

		// An edit made while copying already reset the attempt.
		if ( attempt !== model.attempt ) {
			return;
		}
		model.phase = phase;
		render();
		if ( phase === 'copied' ) {
			navigate( url );
		} else {
			messageInput.focus();
			messageInput.select();
		}
	}

	form.addEventListener( 'submit', ( event ) => {
		event.preventDefault();
		// submit() handles its own failures; nothing waits for it.
		void submit();
	} );
	phoneInput.addEventListener( 'input', () =>
		edit( 'phone', phoneInput.value )
	);
	messageInput.addEventListener( 'input', () =>
		edit( 'message', messageInput.value )
	);
	render();

	return { submit, model };
}

function init() {
	document.querySelectorAll( ROOT_SELECTOR ).forEach( ( form ) => {
		setup( form );
	} );
}

if ( document.readyState === 'loading' ) {
	document.addEventListener( 'DOMContentLoaded', init );
} else {
	init();
}
