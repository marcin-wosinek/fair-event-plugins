/**
 * Playwright API tests for team members' private notification preferences
 * (#2608): issuing and replacing links, access with the link's token only,
 * the defaults, saving, WhatsApp consent and opt-outs, and pairing a
 * Telegram chat.
 *
 * Nothing reaches Telegram or Meta; see the doubles in e2e/mu-plugins/lib.
 */

import { test, expect } from '@playwright/test';
import {
	FEATURES,
	contexts,
	restore,
	snapshot,
	steps,
} from './memberNotificationsFixture.js';

const MEMBERS = '/wp-json/fair-events/v1/team-members';
const PATH = '/wp-json/fair-events-experimental/v1/notification-preferences';
const TELEGRAM = '/wp-json/fair-events-experimental/v1/telegram';
const TOKEN_HEADER = 'X-Fair-Notification-Preferences-Token';
const BOT = '700100200';
const CHAT = 990011;

const CHOICES = { email: false, whatsapp: false, telegram: false, hour: 9 };

test.describe( 'Notification preferences API', () => {
	test.describe.configure( { mode: 'serial' } );

	let saved;
	let admin;
	let visitor;
	let ana;
	let bea;
	const created = { memberIds: [] };

	const linkPath = ( id ) => `${ MEMBERS }/${ id }/preferences-link`;
	const tokenOf = ( url ) =>
		decodeURIComponent( new URL( url ).hash.slice( 1 ) );
	const withToken = ( token ) => ( { headers: { [ TOKEN_HEADER ]: token } } );

	/** Issue or replace a member's link and return its token. */
	async function issue( id ) {
		const res = await admin.post( linkPath( id ), {
			data: { replace: true },
		} );
		expect( res.status() ).toBe( 200 );
		return tokenOf( ( await res.json() ).url );
	}

	async function read( token ) {
		const res = await visitor.get( PATH, withToken( token ) );
		expect( res.status() ).toBe( 200 );
		return res.json();
	}

	const save = ( token, data ) =>
		visitor.put( PATH, {
			...withToken( token ),
			data: { ...CHOICES, ...data },
		} );

	/** The start message a member's Telegram app sends. */
	const startUpdate = ( challenge, overrides = {} ) => ( {
		update_id: 1,
		message: {
			message_id: 1,
			chat: { id: CHAT, type: 'private' },
			from: {
				id: CHAT,
				is_bot: false,
				first_name: 'Ana\u202e',
				last_name: 'Demo',
				username: 'ana_demo',
			},
			text: `/start ${ challenge }`,
			...overrides,
		},
	} );

	let secret;
	const webhook = ( update, header = secret ) =>
		visitor.post( `${ TELEGRAM }/webhook`, {
			headers: header
				? { 'X-Telegram-Bot-Api-Secret-Token': header }
				: {},
			data: update,
		} );

	async function startPairing( token ) {
		const res = await visitor.post(
			`${ PATH }/telegram`,
			withToken( token )
		);
		expect( res.status() ).toBe( 201 );
		const url = new URL( ( await res.json() ).url );
		expect( url.origin + url.pathname ).toBe(
			`https://t.me/e2e_${ BOT }_bot`
		);
		const challenge = url.searchParams.get( 'start' );
		expect( challenge ).toMatch( /^[A-Za-z0-9_-]{43}$/ );
		return challenge;
	}

	test.beforeAll( async () => {
		saved = await snapshot();
		await steps( [
			'option',
			FEATURES,
			{ ...saved[ FEATURES ], 'team-members': true, whatsapp: true },
		] );
		( { admin, visitor } = await contexts() );
		[ , ana, bea ] = await steps(
			[ 'connect' ],
			[
				'member',
				{
					name: 'Ana',
					surname: 'Demo',
					email: 'ana@example.com',
					phone: '+34 600 000 501',
				},
			],
			[
				'member',
				{ name: 'Bea', surname: 'Demo', email: 'broken', phone: '' },
			]
		);
		created.memberIds.push( ana, bea );
	} );

	test.afterAll( async () => {
		await steps( [ 'cleanup', created ] );
		await restore( saved );
		await admin.dispose();
		await visitor.dispose();
	} );

	test( 'only administrators see, issue and replace links', async () => {
		for ( const method of [ 'get', 'post' ] ) {
			const res = await visitor[ method ]( linkPath( ana ) );
			expect( res.status() ).toBe( 401 );
		}
		expect( ( await admin.get( linkPath( 999999999 ) ) ).status() ).toBe(
			404
		);

		const before = await ( await admin.get( linkPath( ana ) ) ).json();
		expect( before ).toMatchObject( { state: 'none', url: null, hour: 9 } );

		const issued = await admin.post( linkPath( ana ) );
		expect( issued.status() ).toBe( 200 );
		expect( issued.headers()[ 'cache-control' ] ).toContain( 'no-store' );
		const link = await issued.json();
		expect( link.state ).toBe( 'active' );
		expect( new URL( link.url ).search ).toBe(
			'?fair_notification_preferences=link'
		);

		// Reading it again gives the same link; a second one must be asked for.
		expect(
			( await ( await admin.get( linkPath( ana ) ) ).json() ).url
		).toBe( link.url );
		const again = await admin.post( linkPath( ana ) );
		expect( again.status() ).toBe( 409 );

		const replaced = await issue( ana );
		expect( replaced ).not.toBe( tokenOf( link.url ) );
		expect(
			(
				await visitor.get( PATH, withToken( tokenOf( link.url ) ) )
			).status()
		).toBe( 403 );
		await read( replaced );
	} );

	test( 'a new member has every channel off at 09:00', async () => {
		const res = await visitor.get( PATH, withToken( await issue( ana ) ) );
		expect( res.headers()[ 'cache-control' ] ).toContain( 'no-store' );
		const body = await res.json();
		expect( body ).toMatchObject( { name: 'Ana', hour: 9 } );
		expect( body.channels.email ).toMatchObject( {
			enabled: false,
			ready: false,
			destination: 'a•••@example.com',
		} );
		expect( body.channels.whatsapp.enabled ).toBe( false );
		expect( body.channels.telegram.enabled ).toBe( false );
		// Contact details stay masked.
		expect( JSON.stringify( body ) ).not.toMatch( /ana@example|600000501/ );
	} );

	test( 'every kind of invalid link gets the same refusal', async () => {
		const token = await issue( ana );
		const [ expired ] = await steps( [ 'expired-token', ana ] );
		const tampered =
			token.slice( 0, -2 ) + ( token.endsWith( 'AA' ) ? 'BB' : 'AA' );
		const answers = [];
		for ( const headers of [
			{},
			{ [ TOKEN_HEADER ]: '' },
			{ [ TOKEN_HEADER ]: 'nonsense' },
			{ [ TOKEN_HEADER ]: tampered },
			{ [ TOKEN_HEADER ]: expired },
		] ) {
			const got = await visitor.get( PATH, { headers } );
			const put = await visitor.put( PATH, {
				headers,
				data: { ...CHOICES, email: true },
			} );
			expect( [ got.status(), put.status() ] ).toEqual( [ 403, 403 ] );
			expect( got.headers()[ 'cache-control' ] ).toContain( 'no-store' );
			answers.push( await got.text(), await put.text() );
		}
		expect( new Set( answers ).size ).toBe( 1 );
		expect( ( await read( token ) ).channels.email.enabled ).toBe( false );
	} );

	test( 'choices persist and only change the link’s member', async () => {
		const anaToken = await issue( ana );
		const beaToken = await issue( bea );
		const res = await save( anaToken, {
			email: true,
			hour: 17,
			// Ignored: identity comes from the token.
			member_id: bea,
			id: bea,
		} );
		expect( res.status() ).toBe( 200 );
		expect( await read( anaToken ) ).toMatchObject( {
			hour: 17,
			channels: { email: { enabled: true, ready: true } },
		} );
		expect( await read( beaToken ) ).toMatchObject( {
			hour: 9,
			channels: { email: { enabled: false } },
		} );

		// A chosen channel without an address stays chosen but not ready.
		await save( beaToken, { email: true } );
		expect( ( await read( beaToken ) ).channels.email ).toMatchObject( {
			enabled: true,
			ready: false,
			reason: 'no_address',
		} );

		for ( const hour of [ -1, 24, 9.5, 'nine' ] ) {
			expect( ( await save( anaToken, { hour } ) ).status() ).toBe( 400 );
		}
	} );

	test( 'a form opened before the link was replaced saves nothing', async () => {
		const stale = await issue( ana );
		await save( stale, { email: true, hour: 8 } );
		const current = await issue( ana );
		expect( ( await save( stale, { hour: 20 } ) ).status() ).toBe( 403 );
		expect( await read( current ) ).toMatchObject( {
			hour: 8,
			channels: { email: { enabled: true } },
		} );
	} );

	test( 'WhatsApp needs consent for the number and sender shown', async () => {
		const token = await issue( ana );
		let shown = await read( token );
		expect( shown.channels.whatsapp ).toMatchObject( {
			reason: 'needs_consent',
			sender: 'Fair Events E2E',
		} );
		const key = shown.channels.whatsapp.consent_key;

		await save( token, { whatsapp: true } );
		expect( ( await read( token ) ).channels.whatsapp.ready ).toBe( false );
		expect(
			(
				await save( token, { whatsapp: true, whatsapp_consent: 'x' } )
			).status()
		).toBe( 409 );
		await save( token, { whatsapp: true, whatsapp_consent: key } );
		expect( ( await read( token ) ).channels.whatsapp.ready ).toBe( true );

		// Another number, and then the same one again, needs a new consent.
		for ( const phone of [ '+34 600 000 502', '+34 600 000 501' ] ) {
			const put = await admin.put( `${ MEMBERS }/${ ana }`, {
				data: { phone },
			} );
			expect( put.status() ).toBe( 200 );
		}
		shown = await read( token );
		expect( shown.channels.whatsapp ).toMatchObject( {
			enabled: true,
			ready: false,
			reason: 'needs_consent',
		} );

		// So does another sender.
		await save( token, { whatsapp: true, whatsapp_consent: key } );
		await steps( [ 'sender', '200000000000009' ], [ 'connect' ] );
		expect( ( await read( token ) ).channels.whatsapp.reason ).toBe(
			'needs_consent'
		);
	} );

	test( 'STOP turns WhatsApp off, and only for older consent', async () => {
		const token = await issue( ana );
		const { consent_key: key } = ( await read( token ) ).channels.whatsapp;
		const agree = () =>
			save( token, { whatsapp: true, whatsapp_consent: key } );
		const incoming = ( text, seconds = 0 ) => [
			'incoming',
			{
				id: 'wamid.E2E',
				from: '34600000501',
				text,
				timestamp: Math.floor( Date.now() / 1000 ) + seconds,
				phone_number_id: '200000000000002',
			},
		];
		await agree();
		await steps(
			incoming( 'Please don’t stop sending these', 5 ),
			// A repeated callback from before the consent.
			incoming( 'STOP', -3600 )
		);
		expect( ( await read( token ) ).channels.whatsapp.ready ).toBe( true );
		await steps( incoming( ' Stop. ', 5 ) );
		expect( ( await read( token ) ).channels.whatsapp ).toMatchObject( {
			enabled: false,
			reason: 'needs_consent',
		} );

		// A form opened before the opt-out cannot bring the consent back.
		await save( token, { whatsapp: true } );
		expect( ( await read( token ) ).channels.whatsapp.ready ).toBe( false );
		await save( token, {} );
	} );

	test( 'the bot token is checked, stored encrypted and never returned', async () => {
		expect( ( await visitor.get( TELEGRAM ) ).status() ).toBe( 401 );
		expect(
			(
				await visitor.post( TELEGRAM, { data: { bot_token: 'x' } } )
			).status()
		).toBe( 401 );
		for ( const id of [ 'nonsense', '401401401' ] ) {
			const refused = await admin.post( TELEGRAM, {
				data: { bot_token: `${ id }:e2e-telegram-token-0123456789` },
			} );
			expect( refused.status() ).toBe( 400 );
		}
		expect(
			( await ( await admin.get( TELEGRAM ) ).json() ).connected
		).toBe( false );

		// Without HTTPS the bot can send but members cannot connect.
		await steps( [ 'option', 'fair_e2e_telegram_plain_http', 1 ] );
		const plain = await admin.post( TELEGRAM, {
			data: { bot_token: `${ BOT }:e2e-telegram-token-0123456789` },
		} );
		expect( await plain.json() ).toMatchObject( {
			connected: true,
			pairing: false,
			error: 'https_required',
		} );
		await steps( [ 'option', 'fair_e2e_telegram_plain_http', null ] );
		const checked = await admin.post( `${ TELEGRAM }/check` );
		const body = await checked.text();
		expect( JSON.parse( body ) ).toMatchObject( {
			connected: true,
			pairing: true,
			error: '',
			bot: { username: `e2e_${ BOT }_bot` },
		} );
		expect( body ).not.toContain( 'e2e-telegram-token' );
		const [ token, raw ] = await steps(
			[ 'telegram-secret' ],
			[ 'raw-secrets' ]
		);
		secret = token;
		expect( body ).not.toContain( secret );
		expect( JSON.stringify( raw ) ).not.toContain( 'e2e-telegram-token' );
		expect( JSON.stringify( raw ) ).not.toContain( secret );
	} );

	test( 'a chat is paired once, from a private chat, and then confirmed', async () => {
		const token = await issue( ana );
		await save( token, { telegram: true } );
		expect( ( await read( token ) ).channels.telegram ).toMatchObject( {
			enabled: true,
			ready: false,
			reason: 'not_connected',
			candidate: null,
		} );

		const challenge = await startPairing( token );
		const update = startUpdate( challenge );
		expect( ( await webhook( update, '' ) ).status() ).toBe( 401 );
		expect( ( await webhook( update, 'wrong' ) ).status() ).toBe( 401 );
		for ( const overrides of [
			{ chat: { id: -100200300, type: 'supergroup' } },
			{ chat: { id: CHAT + 1, type: 'private' } },
			{ text: challenge },
		] ) {
			const ignored = await webhook(
				startUpdate( challenge, overrides )
			);
			expect( ignored.status() ).toBe( 200 );
			expect( await ignored.json() ).toEqual( {} );
		}
		expect(
			( await read( token ) ).channels.telegram.candidate
		).toBeNull();

		const accepted = await webhook( update );
		expect( await accepted.json() ).toMatchObject( {
			method: 'sendMessage',
			chat_id: CHAT,
		} );
		const { channels } = await read( token );
		expect( channels.telegram.ready ).toBe( false );
		// The mark that would reorder the text after it is gone.
		expect( channels.telegram.candidate.label ).toBe(
			'Ana Demo (@ana_demo)'
		);

		// Replayed from another chat, the challenge changes nothing.
		await webhook(
			startUpdate( challenge, {
				chat: { id: 77, type: 'private' },
				from: { id: 77, is_bot: false, first_name: 'Mallory' },
			} )
		);
		expect( ( await read( token ) ).channels.telegram.candidate ).toEqual(
			channels.telegram.candidate
		);

		const confirm = ( candidate, useToken = token ) =>
			visitor.post( `${ PATH }/telegram/confirm`, {
				...withToken( useToken ),
				data: { candidate },
			} );
		expect( ( await confirm( 'other' ) ).status() ).toBe( 409 );
		const confirmed = await confirm( channels.telegram.candidate.key );
		expect( ( await confirmed.json() ).channels.telegram ).toMatchObject( {
			ready: true,
			destination: 'Ana Demo (@ana_demo)',
			candidate: null,
		} );
		expect(
			( await confirm( channels.telegram.candidate.key ) ).status()
		).toBe( 409 );
	} );

	test( 'expired challenges and replaced links end a pairing', async () => {
		const token = await issue( ana );
		// The confirmed chat survives a new link.
		expect( ( await read( token ) ).channels.telegram.ready ).toBe( true );
		await visitor.delete( `${ PATH }/telegram`, withToken( token ) );
		expect( ( await read( token ) ).channels.telegram ).toMatchObject( {
			enabled: false,
			reason: 'not_connected',
		} );

		const late = await startPairing( token );
		await steps( [ 'expire-challenge', ana ] );
		await webhook( startUpdate( late ) );
		expect(
			( await read( token ) ).channels.telegram.candidate
		).toBeNull();

		// Connecting again replaces the previous challenge.
		const first = await startPairing( token );
		const second = await startPairing( token );
		await webhook( startUpdate( first ) );
		expect(
			( await read( token ) ).channels.telegram.candidate
		).toBeNull();

		// A link replaced before the start message voids the challenge, and
		// one replaced after it voids the candidate.
		let next = await issue( ana );
		await webhook( startUpdate( second ) );
		expect( ( await read( next ) ).channels.telegram.candidate ).toBeNull();
		await webhook( startUpdate( await startPairing( next ) ) );
		const { key } = ( await read( next ) ).channels.telegram.candidate;
		const stale = next;
		next = await issue( ana );
		for ( const useToken of [ stale, next ] ) {
			const res = await visitor.post( `${ PATH }/telegram/confirm`, {
				...withToken( useToken ),
				data: { candidate: key },
			} );
			expect( res.status() ).toBe( useToken === stale ? 403 : 409 );
		}
		expect( ( await read( next ) ).channels.telegram.ready ).toBe( false );
	} );

	test( 'another bot drops chats connected to the previous one', async () => {
		await steps( [ 'choose', ana, { telegram: true, chat: CHAT } ] );
		const token = await issue( ana );
		expect( ( await read( token ) ).channels.telegram.ready ).toBe( true );
		// Also when the first bot comes back.
		await steps( [ 'bot', '700100201' ], [ 'bot', BOT ] );
		expect( ( await read( token ) ).channels.telegram ).toMatchObject( {
			enabled: true,
			ready: false,
			reason: 'not_connected',
		} );
		expect( ( await admin.delete( TELEGRAM ) ).status() ).toBe( 200 );
		expect( ( await read( token ) ).channels.telegram ).toMatchObject( {
			reason: 'telegram_unavailable',
			connectable: false,
		} );
		expect(
			(
				await visitor.post( `${ PATH }/telegram`, withToken( token ) )
			).status()
		).toBe( 409 );
	} );

	test( 'deleting the member or turning the directory off ends access', async () => {
		const token = await issue( bea );
		await read( token );
		await steps( [
			'option',
			FEATURES,
			{ ...saved[ FEATURES ], 'team-members': false },
		] );
		expect(
			( await visitor.get( PATH, withToken( token ) ) ).status()
		).toBe( 404 );
		expect(
			(
				await visitor.get( '/?fair_notification_preferences=link' )
			).status()
		).toBe( 404 );
		await steps( [
			'option',
			FEATURES,
			{ ...saved[ FEATURES ], 'team-members': true, whatsapp: true },
		] );
		await read( token );
		expect(
			( await admin.delete( `${ MEMBERS }/${ bea }` ) ).status()
		).toBe( 200 );
		expect(
			( await visitor.get( PATH, withToken( token ) ) ).status()
		).toBe( 403 );
	} );
} );
