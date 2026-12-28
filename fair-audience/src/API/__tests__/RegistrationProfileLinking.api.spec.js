/**
 * Playwright API tests for the contract in REGISTRATION_PROFILE_LINKING.md
 * (#2928): which profile a registration is linked to, whose answers and
 * confirmation it carries, and that an empty link is never filled later.
 *
 * Registrations go through the public fair-events/v1/get-tickets route.
 * Links are read from the database with registration-links.php, so they can
 * be read while Fair Audience is inactive.
 */

import { randomUUID } from 'node:crypto';
import { test, expect, request } from '@playwright/test';
import { eventFixtures } from '../../../../e2e/support/event-fixtures.js';
import {
	createTicketedEvent,
	requestSender,
} from '../../../../e2e/support/ticketed-event.js';
import {
	ADMIN_BASIC_AUTH_HEADERS as adminHeaders,
	runScriptAsync,
	wpCliAsync,
} from '../../../../e2e/support/wp-cli.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';

test.describe( 'Registrations and participant profiles (#2928)', () => {
	test.describe.configure( { timeout: 120_000 } );

	let api;
	let send;
	const fixtures = eventFixtures();
	const browsers = [];
	const stamp = `${ Date.now() }-${ Math.random().toString( 36 ).slice( 2 ) }`;

	const newEmail = ( who ) => {
		const email = `linking-${ who }-${ stamp }@example.test`;
		fixtures.participantEmail( email );
		return email;
	};
	const newBrowser = async () => {
		const browser = await request.newContext( { baseURL: BASE_URL } );
		browsers.push( browser );
		return browser;
	};
	const createEvent = ( { price = 0, capacity = 10 } = {} ) =>
		createTicketedEvent( send, {
			title: `Registration linking ${ stamp }`,
			date: { start_date: '2035-09-01' },
			tickets: { types: [ { name: 'Standard', capacity, price } ] },
			track: fixtures,
		} );
	const checkout = async ( browser, event, email, extra = {} ) => {
		const res = await browser.post( '/wp-json/fair-events/v1/get-tickets', {
			data: {
				event_date_id: event.eventDateId,
				ticket_type_id: event.typeIds[ 0 ],
				name: 'Robin',
				surname: 'Tester',
				email,
				quantity: 1,
				idempotency_key: randomUUID(),
				_honeypot: '',
				...extra,
			},
		} );
		return { status: res.status(), body: await res.json() };
	};
	const register = async ( ...args ) => {
		const { status, body } = await checkout( ...args );
		expect( status, JSON.stringify( body ) ).toBe( 200 );
		expect( body.status ).toBe( 'confirmed' );
	};
	const links = ( ...args ) =>
		runScriptAsync(
			'registration-links.php',
			'E2E_REGISTRATION_LINKS',
			args.map( String )
		);
	const stateOf = ( event ) => links( 'state', event.eventDateId );
	const profiles = async ( email ) =>
		(
			await send(
				'GET',
				`/fair-audience/v1/participants?search=${ encodeURIComponent( email ) }`
			)
		).filter( ( row ) => row.email === email );
	const confirmations = async ( email ) =>
		(
			await send(
				'GET',
				`/fair-e2e/v1/captured-mail?to=${ encodeURIComponent( email ) }`
			)
		).filter( ( mail ) => mail.subject.startsWith( 'Signup confirmed' ) );
	const seedHistorical = async ( event, email, signups ) =>
		(
			await send( 'POST', '/fair-e2e/v1/ticket-units/legacy-signups', {
				event_date_id: event.eventDateId,
				email,
				signups,
			} )
		).signup_ids;
	const setAudience = async ( active ) => {
		// The companion needs Fair Audience: it goes first and returns last.
		const plugins = [ 'fair-audience-experimental', 'fair-audience' ];
		for ( const plugin of active ? plugins.reverse() : plugins ) {
			await wpCliAsync( [
				'plugin',
				active ? 'activate' : 'deactivate',
				plugin,
			] );
		}
	};
	const reactivateAudience = async () => {
		await setAudience( false );
		await setAudience( true );
	};
	const answer = ( value ) => ( {
		questionnaire_answers: [
			{
				question_key: 'diet',
				question_text: 'Dietary needs?',
				question_type: 'short_text',
				answer_value: value,
				display_order: 0,
			},
		],
	} );

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		send = requestSender( api, adminHeaders );
	} );

	test.afterAll( async () => {
		await wpCliAsync( [
			'plugin',
			'activate',
			'fair-audience',
			'fair-audience-experimental',
		] );
		for ( const browser of [ api, ...browsers ] ) {
			await browser.dispose();
		}
		fixtures.remove();
	} );

	test( 'answers, purchaser and confirmation belong to the registered person, for oneself and for someone else', async () => {
		const event = await createEvent();
		const browser = await newBrowser();
		const self = newEmail( 'self' );
		const other = newEmail( 'other' );

		await register( browser, event, self, answer( 'Vegan' ) );
		await register( browser, event, other, {
			name: 'Sam',
			surname: 'Guest',
			register_another_person: true,
			...answer( 'Halal' ),
		} );

		const state = await stateOf( event );
		expect( state.signups ).toHaveLength( 2 );
		expect( state.tickets ).toHaveLength( 2 );
		expect( state.submissions ).toHaveLength( 2 );
		expect( state.relationships ).toHaveLength( 2 );

		const listed = await send(
			'GET',
			`/fair-events/v1/get-tickets?event_date=${ event.eventDateId }&include_answers=true`
		);
		for ( const [ index, email, name, diet ] of [
			[ 0, self, 'Robin', 'Vegan' ],
			[ 1, other, 'Sam', 'Halal' ],
		] ) {
			const found = await profiles( email );
			expect( found ).toHaveLength( 1 );
			const [ { id } ] = found;
			const signup = state.signups[ index ];
			expect( signup ).toMatchObject( {
				participant_id: id,
				name,
				email,
			} );
			expect( state.tickets[ index ] ).toMatchObject( {
				signup_id: signup.id,
				purchaser_participant_id: id,
				holder_participant_id: id,
			} );
			expect( state.submissions[ index ] ).toMatchObject( {
				participant_id: id,
				ticket_id: state.tickets[ index ].id,
			} );
			expect( state.relationships[ index ] ).toMatchObject( {
				participant_id: id,
				label: 'signed_up',
			} );
			expect(
				listed
					.find( ( row ) => Number( row.id ) === signup.id )
					.answers.map( ( row ) => row.answer_value )
			).toEqual( [ diet ] );
			expect( await confirmations( email ) ).toHaveLength( 1 );
		}

		// The browser is still remembered as the person who used it.
		const viewer = await (
			await browser.get(
				'/wp-json/fair-events/v1/get-tickets/viewer-context',
				{ params: { event_date_id: event.eventDateId } }
			)
		).json();
		expect( viewer.prefill_email ).toBe( self );
	} );

	test( 'a repeated payment confirmation keeps every link and adds nothing', async () => {
		const event = await createEvent( { price: 15 } );
		const email = newEmail( 'replayed' );
		const { body } = await checkout( await newBrowser(), event, email );
		expect( body.status, JSON.stringify( body ) ).toBe(
			'payment_required'
		);
		const [ { id: signupId } ] = ( await stateOf( event ) ).signups;
		const pay = () =>
			send( 'POST', '/fair-e2e/v1/ticket-capacity/pay', {
				signup_id: signupId,
			} );

		await pay();
		const first = await stateOf( event );
		expect( first.signups[ 0 ].status ).toBe( 'confirmed' );
		expect( first.relationships ).toEqual( [
			expect.objectContaining( {
				participant_id: first.signups[ 0 ].participant_id,
				label: 'signed_up',
			} ),
		] );

		await pay();
		expect( await stateOf( event ) ).toEqual( first );
		expect( await profiles( email ) ).toHaveLength( 1 );
		expect( await confirmations( email ) ).toHaveLength( 1 );
	} );

	test( 'upgrades, synchronization and reactivation leave every historical link as it was', async () => {
		const event = await createEvent();
		const email = newEmail( 'historical' );
		const { id: profileId } = await send(
			'POST',
			'/fair-audience/v1/participants',
			{ name: 'Robin', surname: 'Tester', email }
		);
		// A populated link, one of unknown origin, one never linked, and one
		// cleared on purpose: the last three can't be told apart by looking.
		const [ populated, , , cleared ] = await seedHistorical( event, email, [
			{ participant_id: profileId },
			{},
			{ status: 'expired' },
			{ participant_id: profileId },
		] );
		await links( 'clear', cleared );

		const before = await stateOf( event );
		expect(
			before.signups
				.filter( ( row ) => row.participant_id !== null )
				.map( ( row ) => row.id )
		).toEqual( [ populated ] );
		expect( before.relationships ).toEqual( [] );

		for ( let run = 0; run < 2; run++ ) {
			expect(
				( await links( 'upgrade' ) ).fair_audience_db_version
			).not.toBe( '1.39.0' );
			await reactivateAudience();
			expect( await stateOf( event ) ).toEqual( before );
		}
	} );

	for ( const [ outcome, retire ] of [
		[
			'deleted',
			( id ) =>
				send( 'DELETE', `/fair-audience/v1/participants/${ id }` ),
		],
		[
			'anonymized',
			( id ) =>
				send( 'POST', '/fair-e2e/v1/ticket-units/transition', {
					action: 'anonymize',
					participant_id: id,
				} ),
		],
	] ) {
		test( `after a profile is ${ outcome }, only a new registration with its email gets a link`, async () => {
			const event = await createEvent();
			const email = newEmail( outcome );
			await register( await newBrowser(), event, email );
			const [ { id: oldId } ] = await profiles( email );
			const [ cleared ] = await seedHistorical( event, email, [
				{ participant_id: oldId },
			] );
			await links( 'clear', cleared );

			await retire( oldId );
			const before = await stateOf( event );
			expect( await profiles( email ) ).toHaveLength( 0 );

			await links( 'upgrade' );
			await reactivateAudience();
			expect( await stateOf( event ) ).toEqual( before );

			// The same address registers afresh, from another browser.
			await register( await newBrowser(), event, email );
			const [ profile, ...rest ] = await profiles( email );
			expect( rest ).toEqual( [] );
			expect( profile.id ).not.toBe( oldId );

			await links( 'upgrade' );
			await reactivateAudience();
			const after = await stateOf( event );
			expect( after.signups.slice( 0, -1 ) ).toEqual( before.signups );
			expect( after.signups.at( -1 ).participant_id ).toBe( profile.id );
			expect(
				after.relationships.filter(
					( row ) => row.participant_id === profile.id
				)
			).toHaveLength( 1 );
		} );
	}

	test( 'a registration made without Fair Audience works in full and stays unlinked when it returns', async () => {
		const event = await createEvent( { capacity: 1 } );
		const email = newEmail( 'inactive' );
		await send( 'POST', '/fair-audience/v1/participants', {
			name: 'Robin',
			surname: 'Tester',
			email,
		} );

		let during;
		await setAudience( false );
		try {
			await register( await newBrowser(), event, email );
			during = await stateOf( event );
			expect( during.signups ).toEqual( [
				expect.objectContaining( {
					participant_id: null,
					name: 'Robin',
					surname: 'Tester',
					email,
					status: 'confirmed',
				} ),
			] );
			expect( during.tickets ).toEqual( [
				expect.objectContaining( {
					purchaser_participant_id: null,
					holder_participant_id: null,
					status: 'confirmed',
				} ),
			] );
			// The one place is taken.
			const full = await checkout(
				await newBrowser(),
				event,
				newEmail( 'late' )
			);
			expect( full.status, JSON.stringify( full.body ) ).toBe( 409 );
		} finally {
			await setAudience( true );
		}

		expect( await profiles( email ) ).toHaveLength( 1 );
		expect( await stateOf( event ) ).toEqual( during );
		expect( during.relationships ).toEqual( [] );
	} );
} );
