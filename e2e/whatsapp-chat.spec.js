/**
 * WhatsApp chat page (#2783): a public form that copies a message and opens
 * the WhatsApp chat for a number, where the user pastes and sends it.
 *
 * WhatsApp is never contacted: requests to wa.me are answered locally, and
 * the clipboard is replaced by a recorder (or a refusal) so every copy the
 * page makes is observed exactly.
 *
 * Needs a current `npm run build` in fair-events-experimental.
 */
import { test, expect } from '@playwright/test';

const PATH = '/fair-events-whatsapp-chat/';
const PHONE = '+34 600 000 000';
const DIGITS = '34600000000';
const MESSAGE =
	' Prueba 🧪, please ignore\n¿Qué tal? Zażółć gęślą jaźń\n\n日本語 👩🏽‍💻 ';

const link = ( params ) =>
	`${ PATH }?${ Object.entries( params )
		.map(
			( [ name, value ] ) => `${ name }=${ encodeURIComponent( value ) }`
		)
		.join( '&' ) }`;

/**
 * Record clipboard writes and chat-link requests for a page.
 *
 * @param {import('@playwright/test').Page} page    Page.
 * @param {Object}                          options Options.
 * @param {boolean}                         options.refuse Make clipboard writes fail.
 * @return {Promise<{copies: string[], chats: string[]}>} Live records.
 */
async function observe( page, { refuse = false } = {} ) {
	const records = { copies: [], chats: [] };
	await page.exposeFunction( 'fairRecordCopy', ( text ) =>
		records.copies.push( text )
	);
	await page.addInitScript( ( shouldRefuse ) => {
		Object.defineProperty( navigator, 'clipboard', {
			configurable: true,
			value: {
				writeText( text ) {
					if ( shouldRefuse ) {
						return Promise.reject(
							new DOMException( 'Denied', 'NotAllowedError' )
						);
					}
					return window.fairRecordCopy( text );
				},
			},
		} );
	}, refuse );
	await page.route( 'https://wa.me/**', ( route ) => {
		records.chats.push( route.request().url() );
		return route.fulfill( {
			contentType: 'text/html',
			body: '<!DOCTYPE html><title>WhatsApp stub</title><p>Chat</p>',
		} );
	} );
	return records;
}

const phoneField = ( page ) => page.getByLabel( 'Phone number' );
const messageField = ( page ) => page.getByLabel( 'Message', { exact: true } );
const continueButton = ( page ) =>
	page.getByRole( 'button', { name: 'Continue' } );

test.describe( 'Fair Events Experimental — WhatsApp chat page', () => {
	test( 'opens directly with empty, usable fields', async ( { page } ) => {
		const records = await observe( page );
		const response = await page.goto( PATH );

		expect( response.status() ).toBe( 200 );
		await expect( phoneField( page ) ).toHaveValue( '' );
		await expect( messageField( page ) ).toHaveValue( '' );
		await expect( continueButton( page ) ).toBeEnabled();
		expect( records.copies ).toEqual( [] );
	} );

	test( 'prefills each field independently from the link', async ( {
		page,
	} ) => {
		const records = await observe( page );

		await page.goto( link( { phone: PHONE } ) );
		await expect( phoneField( page ) ).toHaveValue( PHONE );
		await expect( messageField( page ) ).toHaveValue( '' );

		await page.goto( link( { message: MESSAGE } ) );
		await expect( phoneField( page ) ).toHaveValue( '' );
		await expect( messageField( page ) ).toHaveValue( MESSAGE );

		expect( records.copies ).toEqual( [] );
		expect( records.chats ).toEqual( [] );
	} );

	test( 'prefills both fields without copying or opening WhatsApp', async ( {
		page,
	} ) => {
		const records = await observe( page );

		await page.goto( link( { phone: PHONE, message: MESSAGE } ) );

		// The encoded leading plus sign, Unicode and line breaks survive.
		await expect( phoneField( page ) ).toHaveValue( PHONE );
		await expect( messageField( page ) ).toHaveValue( MESSAGE );
		await expect( page.getByRole( 'status' ) ).toHaveText( '' );
		await page.waitForLoadState( 'networkidle' );
		expect( new URL( page.url() ).pathname ).toBe( PATH );
		expect( records.copies ).toEqual( [] );
		expect( records.chats ).toEqual( [] );
	} );

	test( 'Continue copies the edited message and opens the chat for the number', async ( {
		page,
	} ) => {
		const records = await observe( page );
		await page.goto( link( { phone: '+48 111 111 111', message: 'Old' } ) );

		await phoneField( page ).fill( '+34-600-000-000' );
		await messageField( page ).fill( MESSAGE );
		await continueButton( page ).click();

		await page.waitForURL( `https://wa.me/${ DIGITS }` );
		expect( records.copies ).toEqual( [ MESSAGE ] );
		// The chat link carries only the number.
		expect( records.chats ).toEqual( [ `https://wa.me/${ DIGITS }` ] );
	} );

	test( 'invalid input keeps the user on the form and the clipboard untouched', async ( {
		page,
	} ) => {
		const records = await observe( page );
		await page.goto( link( { phone: '0600 000 000', message: '  \n ' } ) );

		await continueButton( page ).click();

		await expect( phoneField( page ) ).toHaveAttribute(
			'aria-invalid',
			'true'
		);
		await expect(
			page.getByText(
				'Start with the country code, for example +34, not 0 or 00.'
			)
		).toBeVisible();
		await expect(
			page.getByText( 'Enter the message to send.' )
		).toBeVisible();
		await expect( phoneField( page ) ).toBeFocused();
		await expect( phoneField( page ) ).toHaveValue( '0600 000 000' );
		await expect( messageField( page ) ).toHaveValue( '  \n ' );

		await phoneField( page ).fill( '' );
		await messageField( page ).fill( MESSAGE );
		await continueButton( page ).click();
		await expect(
			page.getByText( 'Enter the phone number with its country code.' )
		).toBeVisible();
		await expect( messageField( page ) ).toHaveValue( MESSAGE );

		expect( new URL( page.url() ).pathname ).toBe( PATH );
		expect( records.copies ).toEqual( [] );
		expect( records.chats ).toEqual( [] );
	} );

	test( 'a clipboard failure explains itself and offers the chat link', async ( {
		page,
	} ) => {
		const records = await observe( page, { refuse: true } );
		await page.goto( link( { phone: PHONE, message: MESSAGE } ) );

		await continueButton( page ).click();

		await expect( page.getByRole( 'status' ) ).toContainText(
			'Couldn’t copy the message automatically.'
		);
		await expect( phoneField( page ) ).toHaveValue( PHONE );
		await expect( messageField( page ) ).toHaveValue( MESSAGE );
		await expect( messageField( page ) ).toBeFocused();
		expect( new URL( page.url() ).pathname ).toBe( PATH );
		expect( records.chats ).toEqual( [] );

		const open = page.getByRole( 'link', { name: 'Open WhatsApp' } );
		await expect( open ).toHaveAttribute(
			'href',
			`https://wa.me/${ DIGITS }`
		);
		await open.click();
		await page.waitForURL( `https://wa.me/${ DIGITS }` );
		expect( records.chats ).toEqual( [ `https://wa.me/${ DIGITS }` ] );
	} );
} );
