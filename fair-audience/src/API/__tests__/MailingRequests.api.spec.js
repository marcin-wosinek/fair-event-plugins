/**
 * Playwright API tests for pending mailing requests (#2950): a request is
 * kept apart from permission until its link is confirmed.
 */

import { test, expect, request } from '@playwright/test';
import { authHeaders, BASE_URL } from './support/signup-fixtures.js';
import {
	mailingRequests,
	testAddresses,
} from '../../../../e2e/support/mailing-requests.js';

const PARTICIPANTS = '/wp-json/fair-audience/v1/participants';
const MAILING = '/wp-json/fair-audience/v1/mailing-signup';
const AUDIENCE = '/wp-json/fair-audience/v1/audience-signup';

test.describe( 'Mailing requests', () => {
	const { email, cleanup } = testAddresses( 'request' );
	let api;

	const state = ( address ) => mailingRequests( 'state', address );
	const create = async ( address, profile ) => {
		const res = await api.post( PARTICIPANTS, {
			headers: authHeaders,
			data: { name: 'Req', email: address, email_profile: profile },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return ( await res.json() ).id;
	};
	const ask = async ( address, data = {} ) => {
		const res = await api.post( MAILING, {
			data: { name: 'Req', surname: 'Tester', email: address, ...data },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	};
	const confirm = ( token ) =>
		api.post( `${ MAILING }/confirm`, { data: { token } } );
	const resend = ( id ) =>
		api.post( `${ PARTICIPANTS }/${ id }/resend-mailing-confirmation`, {
			headers: authHeaders,
		} );
	const detail = async ( id ) =>
		(
			await api.get( `${ PARTICIPANTS }/${ id }`, {
				headers: authHeaders,
			} )
		).json();

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterAll( async () => {
		await cleanup();
		await api.dispose();
	} );

	for ( const [ route, path, data ] of [
		[ 'mailing', MAILING, {} ],
		[ 'audience', AUDIENCE, { keep_informed: true } ],
		[ 'audience-unticked', AUDIENCE, { keep_informed: false } ],
	] ) {
		test( `an anonymous ${ route } signup answers the same for every address`, async () => {
			const addresses = { unknown: email( `${ route }-unknown` ) };
			for ( const profile of [ 'minimal', 'declined', 'marketing' ] ) {
				addresses[ profile ] = email( `${ route }-${ profile }` );
				await create( addresses[ profile ], profile );
			}

			const answers = {};
			for ( const [ kind, address ] of Object.entries( addresses ) ) {
				const visitor = await request.newContext( {
					baseURL: BASE_URL,
				} );
				const res = await visitor.post( path, {
					data: {
						name: 'Req',
						surname: 'Tester',
						email: address,
						...data,
					},
				} );
				answers[ kind ] = {
					status: res.status(),
					body: await res.json(),
					cookie: res.headers()[ 'set-cookie' ] ?? null,
				};
				await visitor.dispose();
			}

			expect( answers.unknown.status ).toBe( 200 );
			expect( answers.unknown.cookie ).toBeNull();
			for ( const kind of [ 'minimal', 'declined', 'marketing' ] ) {
				expect( answers[ kind ], kind ).toEqual( answers.unknown );
			}

			// What really happened is told only by email.
			const asks = route !== 'audience-unticked';
			for ( const kind of [ 'unknown', 'minimal', 'declined' ] ) {
				const stored = await state( addresses[ kind ] );
				expect( stored.participant ).toMatchObject( {
					email_profile: kind === 'declined' ? 'declined' : 'minimal',
					status: 'confirmed',
				} );
				expect( Boolean( stored.request ) ).toBe( asks );
				expect( stored.emails ).toEqual(
					asks ? [ 'send_confirmation_email' ] : []
				);
			}
			const subscriber = await state( addresses.marketing );
			expect( subscriber.participant.email_profile ).toBe( 'marketing' );
			expect( subscriber.request ).toBeNull();
			expect( subscriber.token ).toBeNull();
			expect( subscriber.emails ).toEqual(
				asks ? [ 'send_manage_subscription_link' ] : []
			);
		} );
	}

	test( 'confirming grants permission once and logs it', async () => {
		const address = email( 'confirm' );
		await create( address, 'declined' );
		await ask( address );
		const { token } = await state( address );

		expect( ( await confirm( token.token ) ).ok() ).toBeTruthy();

		const stored = await state( address );
		expect( stored.participant.email_profile ).toBe( 'marketing' );
		expect( stored.request ).toBeNull();
		expect( stored.token ).toBeNull();
		expect( stored.log ).toEqual( [
			{
				old_profile: null,
				new_profile: 'declined',
				source: 'admin_create',
			},
			{
				old_profile: 'declined',
				new_profile: 'marketing',
				source: 'email_confirmation',
			},
		] );
		expect( ( await confirm( token.token ) ).ok() ).toBeFalsy();
	} );

	test( 'withdrawing on the subscription page ends the request and its link', async () => {
		const address = email( 'withdraw' );
		const id = await create( address, 'minimal' );
		await ask( address );
		const { token } = await state( address );
		const { url } = await (
			await api.get( `${ PARTICIPANTS }/${ id }/subscription-url`, {
				headers: authHeaders,
			} )
		).json();

		const page = await api.post( url, {
			form: { email_profile: 'minimal' },
		} );
		expect( page.status() ).toBe( 200 );

		expect( ( await state( address ) ).request ).toBeNull();
		expect( ( await confirm( token.token ) ).ok() ).toBeFalsy();
		expect( ( await resend( id ) ).status() ).toBe( 409 );
		expect( ( await state( address ) ).participant.email_profile ).toBe(
			'minimal'
		);

		// Resubscribing there needs no link and leaves nothing pending.
		await ask( address );
		await api.post( url, { form: { email_profile: 'marketing' } } );
		const subscribed = await state( address );
		expect( subscribed.participant.email_profile ).toBe( 'marketing' );
		expect( subscribed.request ).toBeNull();
		expect( subscribed.token ).toBeNull();
		expect( subscribed.log ).toEqual( [
			{
				old_profile: 'minimal',
				new_profile: 'marketing',
				source: 'subscription_page',
			},
		] );
	} );

	test( 'a resend replaces the link and keeps the deadline; asking again renews it', async () => {
		const address = email( 'resend' );
		const id = await create( address, 'minimal' );
		await ask( address );
		const first = await state( address );

		// The link ran out, the request did not.
		await mailingRequests( 'expire', address, 'link' );
		expect( ( await confirm( first.token.token ) ).ok() ).toBeFalsy();
		expect( ( await resend( id ) ).ok() ).toBeTruthy();
		const second = await state( address );
		expect( second.request ).toEqual( first.request );
		expect( second.token.token ).not.toBe( first.token.token );

		// A profile edit neither renews nor ends it.
		const edit = await api.put( `${ PARTICIPANTS }/${ id }`, {
			headers: authHeaders,
			data: { name: 'Edited', email: address, email_profile: 'minimal' },
		} );
		expect( edit.ok(), await edit.text() ).toBeTruthy();
		expect( ( await state( address ) ).request ).toEqual( first.request );

		await ask( address );
		const renewed = await state( address );
		expect( renewed.request.revision ).not.toBe( first.request.revision );
		expect( ( await confirm( second.token.token ) ).ok() ).toBeFalsy();
		expect( ( await confirm( renewed.token.token ) ).ok() ).toBeTruthy();
	} );

	test( 'an expired request ends without changing permission and cannot be resent', async () => {
		const address = email( 'expired' );
		const id = await create( address, 'declined' );
		await ask( address );
		await mailingRequests( 'expire', address, 'request' );

		const stored = await state( address );
		expect( stored.request ).toBeNull();
		expect( stored.participant ).toMatchObject( {
			email_profile: 'declined',
			status: 'confirmed',
		} );
		// Only the profile's creation, nothing for the expiry.
		expect( stored.log ).toEqual( [
			{
				old_profile: null,
				new_profile: 'declined',
				source: 'admin_create',
			},
		] );
		expect( ( await resend( id ) ).status() ).toBe( 409 );
	} );

	test( 'organizers see and filter requests beside the permission', async () => {
		const address = email( 'listed' );
		const other = email( 'unlisted' );
		const id = await create( address, 'declined' );
		await create( other, 'declined' );
		const stats = async () =>
			(
				await api.get( `${ PARTICIPANTS }/stats`, {
					headers: authHeaders,
				} )
			).json();
		const before = await stats();
		await ask( address );

		for ( const orderby of [ 'surname', 'events_signed_up', 'groups' ] ) {
			const res = await api.get( PARTICIPANTS, {
				headers: authHeaders,
				params: {
					mailing_request: 'pending',
					search: 'request-',
					email_profile: 'declined',
					orderby,
					per_page: 100,
				},
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
			const rows = await res.json();
			const row = rows.find( ( item ) => item.email === address );
			expect( row, orderby ).toBeTruthy();
			expect( row.email_profile ).toBe( 'declined' );
			expect( row.mailing_request.source ).toBe( 'mailing_signup' );
			expect( rows.map( ( item ) => item.email ) ).not.toContain( other );
		}
		expect( ( await detail( id ) ).mailing_request ).toMatchObject( {
			source: 'mailing_signup',
		} );
		expect( ( await stats() ).pending ).toBeGreaterThan( before.pending );

		const anonymous = await api.post(
			`${ PARTICIPANTS }/${ id }/resend-mailing-confirmation`
		);
		expect( anonymous.status() ).toBe( 401 );
	} );

	test( 'an organizer grant or decline settles the request', async () => {
		for ( const profile of [ 'marketing', 'declined' ] ) {
			const address = email( `organizer-${ profile }` );
			const id = await create( address, 'minimal' );
			await ask( address );
			const { token } = await state( address );
			const res = await api.put( `${ PARTICIPANTS }/${ id }`, {
				headers: authHeaders,
				data: { name: 'Req', email: address, email_profile: profile },
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();

			const stored = await state( address );
			expect( stored.participant ).toMatchObject( {
				email_profile: profile,
				status: 'confirmed',
			} );
			expect( stored.request ).toBeNull();
			expect( stored.log.at( -1 ).source ).toBe( 'admin_edit' );
			expect( ( await confirm( token.token ) ).ok() ).toBeFalsy();
		}
	} );

	test( 'deleting a participant removes the request and its link', async () => {
		const address = email( 'deleted' );
		const id = await create( address, 'minimal' );
		await ask( address );
		const { token } = await state( address );
		const res = await api.delete( `${ PARTICIPANTS }/${ id }`, {
			headers: authHeaders,
		} );
		expect( res.ok() ).toBeTruthy();
		expect( ( await confirm( token.token ) ).ok() ).toBeFalsy();

		const again = email( 'deleted' );
		await create( again, 'minimal' );
		expect( ( await state( again ) ).request ).toBeNull();
	} );

	test( 'the earlier Fair Form sequence records a request and changes no permission', async () => {
		const address = email( 'old-form' );
		await create( address, 'declined' );

		// Even when the token could not be created.
		await mailingRequests( 'old-form', address, 'no-token' );
		let stored = await state( address );
		expect( stored.participant ).toMatchObject( {
			email_profile: 'declined',
			status: 'confirmed',
		} );
		expect( stored.request.source ).toBe( 'fair_form' );
		expect( stored.token ).toBeNull();

		const { token } = await mailingRequests( 'old-form', address );
		expect( ( await confirm( token ) ).ok() ).toBeTruthy();
		stored = await state( address );
		expect( stored.participant.email_profile ).toBe( 'marketing' );
		expect( stored.request ).toBeNull();
	} );
} );
