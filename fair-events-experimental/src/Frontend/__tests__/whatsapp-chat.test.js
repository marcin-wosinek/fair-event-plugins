import {
	ROOT_SELECTOR,
	chatUrl,
	prefill,
	setup,
	validatePhone,
} from '../whatsapp-chat.js';

jest.mock( '../whatsapp-chat.css', () => ( {} ) );

const MESSAGES = {
	phoneEmpty: 'Enter the phone number.',
	phoneChars: 'Use only digits.',
	phoneTrunk: 'Start with the country code.',
	phoneLength: 'Wrong length.',
	messageEmpty: 'Enter the message.',
	copying: 'Copying…',
	copied: 'Message copied.',
	failed: 'Couldn’t copy.',
};

const MESSAGE = ' Hola 👋\n¿Qué tal?\n\nZażółć gęślą jaźń ';

function render() {
	document.body.innerHTML = `
		<form class="fair-whatsapp-chat__form" novalidate>
			<input class="fair-whatsapp-chat__phone">
			<p id="fair-whatsapp-chat-phone-error" hidden></p>
			<textarea class="fair-whatsapp-chat__message"></textarea>
			<p id="fair-whatsapp-chat-message-error" hidden></p>
			<button type="submit" class="fair-whatsapp-chat__button">Continue</button>
			<p class="fair-whatsapp-chat__status" role="status"></p>
			<p class="fair-whatsapp-chat__handoff" hidden>
				<a class="fair-whatsapp-chat__open" href="#">Open WhatsApp</a>
			</p>
		</form>
	`;
	const form = document.querySelector( ROOT_SELECTOR );
	form.dataset.messages = JSON.stringify( MESSAGES );
	return form;
}

function setClipboard( writeText ) {
	Object.defineProperty( window.navigator, 'clipboard', {
		value: writeText ? { writeText } : undefined,
		configurable: true,
	} );
}

const $ = ( selector ) => document.querySelector( selector );
const phone = () => $( '.fair-whatsapp-chat__phone' );
const message = () => $( '.fair-whatsapp-chat__message' );
const status = () => $( '.fair-whatsapp-chat__status' );
const handoff = () => $( '.fair-whatsapp-chat__handoff' );
const phoneError = () => $( '#fair-whatsapp-chat-phone-error' );
const messageError = () => $( '#fair-whatsapp-chat-message-error' );

function type( input, value ) {
	input.value = value;
	input.dispatchEvent( new Event( 'input', { bubbles: true } ) );
}

describe( 'validatePhone', () => {
	it.each( [
		[ '+34 600 000 000', '34600000000' ],
		[ '+34-600-000-000', '34600000000' ],
		[ '  34 (600) 000.000 ', '34600000000' ],
		[ '+48123456789', '48123456789' ],
	] )( 'accepts %p', ( raw, digits ) => {
		expect( validatePhone( raw ) ).toEqual( { digits } );
	} );

	it.each( [
		[ '', 'phoneEmpty' ],
		[ '   ', 'phoneEmpty' ],
		[ '+34 600 abc', 'phoneChars' ],
		[ '34+600000000', 'phoneChars' ],
		[ '0034 600 000 000', 'phoneTrunk' ],
		[ '+34 600', 'phoneLength' ],
		[ '+1234567890123456', 'phoneLength' ],
	] )( 'rejects %p', ( raw, error ) => {
		expect( validatePhone( raw ) ).toEqual( { error } );
	} );
} );

describe( 'chatUrl and prefill', () => {
	it( 'links only the digits', () => {
		expect( chatUrl( '34600000000' ) ).toBe( 'https://wa.me/34600000000' );
	} );

	it( 'reads each parameter independently', () => {
		expect( prefill( '' ) ).toEqual( {} );
		expect( prefill( '?phone=%2B34600000000' ) ).toEqual( {
			phone: '+34600000000',
		} );
		expect(
			prefill( `?message=${ encodeURIComponent( MESSAGE ) }` )
		).toEqual( { message: MESSAGE } );
	} );
} );

describe( 'WhatsApp chat form', () => {
	afterEach( () => {
		setClipboard( undefined );
	} );

	it( 'prefills the fields without copying or navigating', () => {
		const writeText = jest.fn().mockResolvedValue();
		setClipboard( writeText );
		const navigate = jest.fn();
		setup( render(), {
			search: `?phone=%2B34%20600%20000%20000&message=${ encodeURIComponent(
				MESSAGE
			) }`,
			navigate,
		} );

		expect( phone().value ).toBe( '+34 600 000 000' );
		expect( message().value ).toBe( MESSAGE );
		expect( writeText ).not.toHaveBeenCalled();
		expect( navigate ).not.toHaveBeenCalled();
		expect( status().textContent ).toBe( '' );
	} );

	it( 'copies the current message verbatim, then opens the chat', async () => {
		const writeText = jest.fn().mockResolvedValue();
		setClipboard( writeText );
		const navigate = jest.fn();
		const controls = setup( render(), {
			search: '?phone=%2B34%20600%20000%20000&message=old',
			navigate,
		} );
		type( phone(), '+48 123-456-789' );
		type( message(), MESSAGE );

		await controls.submit();

		expect( writeText ).toHaveBeenCalledWith( MESSAGE );
		expect( navigate ).toHaveBeenCalledWith( 'https://wa.me/48123456789' );
		expect( status().textContent ).toBe( 'Message copied.' );
		expect( phone().value ).toBe( '+48 123-456-789' );
	} );

	it( 'shows field errors and leaves the clipboard alone', async () => {
		const writeText = jest.fn().mockResolvedValue();
		setClipboard( writeText );
		const navigate = jest.fn();
		const controls = setup( render(), { search: '', navigate } );
		type( phone(), '0600 000 000' );
		type( message(), '  \n ' );

		await controls.submit();

		expect( writeText ).not.toHaveBeenCalled();
		expect( navigate ).not.toHaveBeenCalled();
		expect( phoneError().hidden ).toBe( false );
		expect( phoneError().textContent ).toBe(
			'Start with the country code.'
		);
		expect( phone().getAttribute( 'aria-invalid' ) ).toBe( 'true' );
		expect( messageError().textContent ).toBe( 'Enter the message.' );
		expect( phone().value ).toBe( '0600 000 000' );
		expect( message().value ).toBe( '  \n ' );
		expect( document.activeElement ).toBe( phone() );

		type( phone(), '+34 600 000 000' );
		expect( phoneError().hidden ).toBe( true );
		expect( messageError().hidden ).toBe( false );
	} );

	it( 'keeps the form and offers the chat link when copying fails', async () => {
		setClipboard( jest.fn().mockRejectedValue( new Error( 'denied' ) ) );
		const navigate = jest.fn();
		const controls = setup( render(), {
			search: `?phone=%2B34600000000&message=${ encodeURIComponent(
				MESSAGE
			) }`,
			navigate,
		} );

		await controls.submit();

		expect( navigate ).not.toHaveBeenCalled();
		expect( status().textContent ).toBe( 'Couldn’t copy.' );
		expect( status().classList.contains( 'is-error' ) ).toBe( true );
		expect( handoff().hidden ).toBe( false );
		expect( $( '.fair-whatsapp-chat__open' ).getAttribute( 'href' ) ).toBe(
			'https://wa.me/34600000000'
		);
		expect( document.activeElement ).toBe( message() );
		expect( message().value ).toBe( MESSAGE );
		expect( phone().value ).toBe( '+34600000000' );

		// The link describes the number it was made for; an edit hides it.
		type( phone(), '+34 611 111 111' );
		expect( handoff().hidden ).toBe( true );
		expect( status().textContent ).toBe( '' );
	} );

	it( 'treats a missing clipboard as a failure', async () => {
		setClipboard( undefined );
		const navigate = jest.fn();
		const controls = setup( render(), {
			search: '?phone=%2B34600000000&message=Hi',
			navigate,
		} );

		await controls.submit();

		expect( navigate ).not.toHaveBeenCalled();
		expect( status().textContent ).toBe( 'Couldn’t copy.' );
	} );

	it( 'runs one attempt at a time and drops a result an edit made stale', async () => {
		let finish;
		const writeText = jest.fn(
			() => new Promise( ( resolve ) => ( finish = resolve ) )
		);
		setClipboard( writeText );
		const navigate = jest.fn();
		const controls = setup( render(), {
			search: '?phone=%2B34600000000&message=Hi',
			navigate,
		} );
		const button = $( '.fair-whatsapp-chat__button' );

		const pending = controls.submit();
		expect( button.disabled ).toBe( true );
		expect( status().textContent ).toBe( 'Copying…' );
		await controls.submit();
		expect( writeText ).toHaveBeenCalledTimes( 1 );

		type( message(), 'Hi there' );
		finish();
		await pending;

		expect( navigate ).not.toHaveBeenCalled();
		expect( button.disabled ).toBe( false );
		expect( status().textContent ).toBe( '' );
	} );
} );
