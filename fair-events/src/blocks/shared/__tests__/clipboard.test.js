/**
 * Tests for the shared clipboard operation used by the Calendar and Week
 * blocks.
 */

import { copyText } from '../clipboard.js';

describe( 'copyText', () => {
	let copiedTexts;

	beforeEach( () => {
		copiedTexts = [];
		// jsdom doesn't implement execCommand; record what the fallback copies.
		document.execCommand = jest.fn( () => {
			copiedTexts.push( document.activeElement.value );
			return true;
		} );
	} );

	afterEach( () => {
		delete navigator.clipboard;
		delete document.execCommand;
	} );

	function setClipboard( writeText ) {
		Object.defineProperty( navigator, 'clipboard', {
			value: { writeText },
			configurable: true,
		} );
	}

	it( 'uses the Clipboard API when it is available', async () => {
		const writeText = jest.fn( () => Promise.resolve() );
		setClipboard( writeText );

		await expect(
			copyText( 'https://example.test/feed.ics' )
		).resolves.toBe( true );
		expect( writeText ).toHaveBeenCalledWith(
			'https://example.test/feed.ics'
		);
		expect( document.execCommand ).not.toHaveBeenCalled();
	} );

	it( 'falls back when the Clipboard API is unavailable', async () => {
		await expect( copyText( 'Week summary' ) ).resolves.toBe( true );

		expect( document.execCommand ).toHaveBeenCalledWith( 'copy' );
		expect( copiedTexts ).toEqual( [ 'Week summary' ] );
		expect( document.querySelector( 'textarea' ) ).toBeNull();
	} );

	it( 'falls back when the Clipboard API rejects the write', async () => {
		setClipboard(
			jest.fn( () => Promise.reject( new Error( 'denied' ) ) )
		);

		await expect( copyText( 'Week summary' ) ).resolves.toBe( true );

		expect( copiedTexts ).toEqual( [ 'Week summary' ] );
		expect( document.querySelector( 'textarea' ) ).toBeNull();
	} );

	it( 'reports failure when the fallback command returns false', async () => {
		document.execCommand = jest.fn( () => false );

		await expect( copyText( 'Week summary' ) ).resolves.toBe( false );
		expect( document.querySelector( 'textarea' ) ).toBeNull();
	} );

	it( 'reports failure and cleans up when the fallback throws', async () => {
		document.execCommand = jest.fn( () => {
			throw new Error( 'not allowed' );
		} );

		await expect( copyText( 'Week summary' ) ).resolves.toBe( false );
		expect( document.querySelector( 'textarea' ) ).toBeNull();
	} );
} );
