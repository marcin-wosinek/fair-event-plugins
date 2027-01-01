/**
 * Playwright API tests for giving one ticket to another participant (#1535):
 * POST fair-audience/v1/event-dates/{event_date_id}/tickets/{ticket_id}/assign.
 *
 * Covers permissions, a ticket on another event date, the purchaser and
 * assignee named by ticket responses, assignment to an existing and to a new
 * participant, email conflicts, sibling tickets and the purchase left alone,
 * a purchaser left holding none of their tickets and getting them back,
 * checked-in tickets, tickets awaiting payment and terminal ones, payment
 * staying with the purchaser, capacity, a moved purchase, and a whole-series
 * pass held by someone else.
 *
 * Holder changes (#2133): the transfer history (previous and new holder,
 * administrator, UTC time) through repeated changes and back to the
 * purchaser, a repeated request recording nothing, a change confirmed
 * against an outdated holder refused with nothing written, a failed history
 * write rolling the whole change back, a new holder needing an email,
 * sibling tickets and payment links left alone, anonymization detaching the
 * history's identities, and the history going with a deleted purchase.
 *
 * Saved by Fair Events together with Fair Audience's records (#2956): every
 * record is compared before and after a failure at each step, a lost answer
 * is repeated without a second effect, competing requests take turns, and
 * each date's relationship follows the tickets a former holder has left.
 * Faults and records come from fair-e2e-ticket-moves.php.
 */

import { randomUUID } from 'node:crypto';

import { test, expect, request } from '@playwright/test';
import {
	createTicketedEvent,
	requestSender,
	scopedTypes,
	trackInto,
} from '../../../../e2e/support/ticketed-event.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

const basicAuth = ( user, password ) => ( {
	Authorization:
		'Basic ' +
		Buffer.from( `${ user }:${ password }` ).toString( 'base64' ),
} );

const adminHeaders = basicAuth( ADMIN_USER, ADMIN_PASSWORD );

const uniqueEmail = ( label ) =>
	`ticket-assign-${ label }-${ Date.now() }-${ Math.random()
		.toString( 36 )
		.slice( 2 ) }@example.test`;

test.describe.serial( 'Assign one ticket (#1535)', () => {
	let api;
	const createdPostIds = [];
	const createdEventDateIds = [];
	const createdParticipantIds = [];

	let eventDateId;
	let otherEventDateId;
	let regularId;
	let paidId;
	let buyerEmail;
	let buyerId;
	let buyerSignupId;
	let ticketOne;
	let ticketTwo;
	let ticketThree;
	let companionId;
	let companionEmail;
	let newcomerId;

	async function createEvent( { ticketTypes, rrule, capacity = null } ) {
		const title = `Ticket assign ${ Date.now() }-${ Math.random()
			.toString( 36 )
			.slice( 2 ) }`;
		const event = await createTicketedEvent(
			requestSender( api, adminHeaders ),
			{
				title,
				date: rrule ? { rrule } : {},
				track: trackInto( createdPostIds, createdEventDateIds ),
				tickets: {
					capacity,
					types: scopedTypes( ticketTypes ),
					activities: undefined,
				},
			}
		);
		createdEventDateIds.push(
			...event.occurrenceIds.filter( ( id ) => id !== event.eventDateId )
		);

		return {
			eventDateId: event.eventDateId,
			occurrenceIds: event.occurrenceIds,
			typeIds: event.typeIds,
		};
	}

	// Each purchase is a separate visitor, so no audience session carries
	// over from one buyer to the next.
	async function buy( data ) {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
			data: { name: 'Assign Buyer', _honeypot: '', ...data },
		} );
		const body = await res.json();
		await visitor.dispose();
		expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
		return body;
	}

	async function signups( dateId ) {
		const res = await api.get( '/wp-json/fair-events/v1/get-tickets', {
			headers: adminHeaders,
			params: { event_date: dateId },
		} );
		expect( res.ok() ).toBeTruthy();
		return res.json();
	}

	async function signupOf( dateId, email ) {
		return ( await signups( dateId ) ).find(
			( row ) => row.email === email
		);
	}

	async function fixture( path, data ) {
		const res = await api.post(
			`/wp-json/fair-e2e/v1/ticket-capacity/${ path }`,
			{ headers: adminHeaders, data }
		);
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return body;
	}

	// The signup row and its ticket rows, straight from the tables.
	async function purchase( signupId ) {
		const res = await api.get(
			`/wp-json/fair-e2e/v1/ticket-capacity/signup?signup_id=${ signupId }`,
			{ headers: adminHeaders }
		);
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return {
			signup: body.signup,
			tickets: Object.fromEntries(
				body.tickets.map( ( ticket ) => [
					Number( ticket.id ),
					{
						holder: Number( ticket.holder_participant_id ),
						purchaser: Number( ticket.purchaser_participant_id ),
						type: Number( ticket.ticket_type_id ),
						status: ticket.status,
						attended: ticket.attended_at,
					},
				] )
			),
		};
	}

	async function assign(
		ticketId,
		data,
		dateId = eventDateId,
		headers = adminHeaders
	) {
		const res = await api.post(
			`/wp-json/fair-audience/v1/event-dates/${ dateId }/tickets/${ ticketId }/assign`,
			{ headers, data: { request_id: randomUUID(), ...data } }
		);
		return { status: res.status(), body: await res.json() };
	}

	// The Audience list of an event date, keyed by participant ID.
	async function audience( dateId = eventDateId ) {
		const res = await api.get(
			`/wp-json/fair-audience/v1/event-dates/${ dateId }/participants`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return Object.fromEntries(
			( await res.json() ).map( ( row ) => [
				Number( row.participant_id ),
				{
					...row,
					ticketIds: row.tickets.map( ( ticket ) => ticket.id ),
				},
			] )
		);
	}

	async function createParticipant( data ) {
		const res = await api.post( '/wp-json/fair-audience/v1/participants', {
			headers: adminHeaders,
			data,
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		createdParticipantIds.push( body.id );
		return body.id;
	}

	async function participantsMatching( search ) {
		const res = await api.get( '/wp-json/fair-audience/v1/participants', {
			headers: adminHeaders,
			params: { search, per_page: 0 },
		} );
		expect( res.ok() ).toBeTruthy();
		return res.json();
	}

	async function eventDatePlaces( dateId ) {
		const res = await api.get(
			`/wp-json/fair-e2e/v1/ticket-capacity?event_date_ids[]=${ dateId }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() ).event_dates[ dateId ];
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular' }, { name: 'Paid', price: 10 } ],
		} );
		eventDateId = event.eventDateId;
		[ regularId, paidId ] = event.typeIds;

		otherEventDateId = (
			await createEvent( { ticketTypes: [ { name: 'Elsewhere' } ] } )
		).eventDateId;

		// One purchase of three tickets.
		buyerEmail = uniqueEmail( 'buyer' );
		await buy( {
			event_date_id: eventDateId,
			email: buyerEmail,
			ticket_type_id: regularId,
			quantity: 3,
		} );
		const signup = await signupOf( eventDateId, buyerEmail );
		buyerSignupId = signup.id;
		buyerId = Number( signup.participant_id );
		[ ticketOne, ticketTwo, ticketThree ] = signup.tickets.map(
			( ticket ) => ticket.id
		);

		companionEmail = uniqueEmail( 'companion' );
		companionId = await createParticipant( {
			name: 'Casey',
			surname: 'Companion',
			email: companionEmail,
		} );
	} );

	test.afterAll( async () => {
		for ( const dateId of createdEventDateIds ) {
			for ( const signup of await signups( dateId ) ) {
				await api.delete(
					`/wp-json/fair-events/v1/get-tickets/${ signup.id }`,
					{ headers: adminHeaders }
				);
			}
		}
		for ( const id of createdParticipantIds ) {
			await api.delete(
				`/wp-json/fair-audience/v1/participants/${ id }`,
				{
					headers: adminHeaders,
				}
			);
		}
		for ( const id of createdPostIds ) {
			await api.delete( `/wp-json/wp/v2/fair_event/${ id }?force=true`, {
				headers: adminHeaders,
			} );
		}
		await api.dispose();
	} );

	test( 'requires an administrator, a ticket on the event date and one assignee', async () => {
		const anonymous = await request.newContext( { baseURL: BASE_URL } );
		const anonRes = await anonymous.post(
			`/wp-json/fair-audience/v1/event-dates/${ eventDateId }/tickets/${ ticketOne }/assign`,
			{
				data: {
					participant_id: companionId,
					request_id: randomUUID(),
				},
			}
		);
		expect( anonRes.status() ).toBe( 401 );
		await anonymous.dispose();

		const username = `ticket-assign-subscriber-${ Date.now() }`;
		const password = 'Ticket-assign-test-1535!';
		const userRes = await api.post( '/wp-json/wp/v2/users', {
			headers: adminHeaders,
			data: {
				username,
				password,
				email: `${ username }@example.test`,
				roles: [ 'subscriber' ],
			},
		} );
		expect( userRes.ok() ).toBeTruthy();
		const userId = ( await userRes.json() ).id;
		const forbidden = await assign(
			ticketOne,
			{ participant_id: companionId },
			eventDateId,
			basicAuth( username, password )
		);
		expect( forbidden.status ).toBe( 403 );
		await api.delete(
			`/wp-json/wp/v2/users/${ userId }?force=true&reassign=1`,
			{ headers: adminHeaders }
		);

		const wrongDate = await assign(
			ticketOne,
			{ participant_id: companionId },
			otherEventDateId
		);
		expect( wrongDate.status ).toBe( 404 );
		expect( wrongDate.body.code ).toBe( 'ticket_not_found' );
		expect(
			( await assign( 999999999, { participant_id: companionId } ) )
				.status
		).toBe( 404 );

		for ( const data of [
			{},
			{
				participant_id: companionId,
				participant: { name: 'Both At Once' },
			},
		] ) {
			const refused = await assign( ticketOne, data );
			expect( refused.status ).toBe( 400 );
			expect( refused.body.code ).toBe( 'invalid_assignee' );
		}

		const unknown = await assign( ticketOne, {
			participant_id: 999999999,
		} );
		expect( unknown.status ).toBe( 404 );
		expect( unknown.body.code ).toBe( 'invalid_participant' );

		const state = await purchase( buyerSignupId );
		for ( const id of [ ticketOne, ticketTwo, ticketThree ] ) {
			expect( state.tickets[ id ].holder ).toBe( buyerId );
		}
	} );

	test( 'ticket responses name the purchaser and the current assignee', async () => {
		const buyer = {
			participant_id: buyerId,
			name: 'Assign Buyer',
			email: buyerEmail,
		};

		const res = await api.get(
			`/wp-json/fair-audience/v1/event-dates/${ eventDateId }/tickets/${ ticketOne }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		const single = ( await res.json() ).ticket;
		expect( single.purchaser ).toEqual( buyer );
		expect( single.assignee ).toEqual( buyer );
		expect( single.participant_name ).toBe( 'Assign Buyer' );

		const row = ( await audience() )[ buyerId ];
		// A participant without a surname is named without trailing space.
		expect( row.participant_name ).toBe( 'Assign Buyer' );
		expect( row.ticketIds ).toEqual( [
			ticketOne,
			ticketTwo,
			ticketThree,
		] );
		for ( const ticket of row.tickets ) {
			expect( ticket.purchaser ).toEqual( buyer );
			expect( ticket.assignee ).toEqual( buyer );
		}
		expect( row.assigned_away_ticket_count ).toBe( 0 );
	} );

	test( 'assigns one ticket to an existing participant and leaves the rest of the purchase alone', async () => {
		const before = await purchase( buyerSignupId );

		const assigned = await assign( ticketTwo, {
			participant_id: companionId,
		} );
		expect( assigned.status, JSON.stringify( assigned.body ) ).toBe( 200 );
		expect( assigned.body.id ).toBe( ticketTwo );
		expect( assigned.body.purchaser ).toMatchObject( {
			participant_id: buyerId,
			email: buyerEmail,
		} );
		expect( assigned.body.assignee ).toEqual( {
			participant_id: companionId,
			name: 'Casey Companion',
			email: companionEmail,
		} );

		const after = await purchase( buyerSignupId );
		expect( after.signup ).toEqual( before.signup );
		expect( after.tickets[ ticketTwo ] ).toEqual( {
			...before.tickets[ ticketTwo ],
			holder: companionId,
		} );
		expect( after.tickets[ ticketOne ] ).toEqual(
			before.tickets[ ticketOne ]
		);
		expect( after.tickets[ ticketThree ] ).toEqual(
			before.tickets[ ticketThree ]
		);

		// The ticket is listed under its new holder, who counts as signed
		// up; the purchaser keeps the other two.
		const rows = await audience();
		expect( rows[ companionId ].ticketIds ).toEqual( [ ticketTwo ] );
		expect( rows[ companionId ].label ).toBe( 'signed_up' );
		expect(
			rows[ companionId ].tickets[ 0 ].purchaser.participant_id
		).toBe( buyerId );
		expect( rows[ buyerId ].ticketIds ).toEqual( [
			ticketOne,
			ticketThree,
		] );
		expect( rows[ buyerId ].label ).toBe( 'signed_up' );
		expect( rows[ buyerId ].assigned_away_ticket_count ).toBe( 1 );

		// The existing identity was reused, not copied.
		expect( await participantsMatching( companionEmail ) ).toHaveLength(
			1
		);
	} );

	test( 'creates a participant and assigns the ticket in one step', async () => {
		const email = uniqueEmail( 'newcomer' );
		const assigned = await assign( ticketThree, {
			participant: { name: 'Nico', surname: 'Newcomer', email },
		} );
		expect( assigned.status, JSON.stringify( assigned.body ) ).toBe( 200 );
		newcomerId = assigned.body.assignee.participant_id;
		createdParticipantIds.push( newcomerId );
		expect( assigned.body.assignee ).toEqual( {
			participant_id: newcomerId,
			name: 'Nico Newcomer',
			email,
		} );
		expect( assigned.body.purchaser.participant_id ).toBe( buyerId );

		const created = await participantsMatching( email );
		expect( created ).toHaveLength( 1 );
		expect( created[ 0 ] ).toMatchObject( {
			id: newcomerId,
			name: 'Nico',
			surname: 'Newcomer',
			email_profile: 'minimal',
		} );

		const state = await purchase( buyerSignupId );
		expect( state.tickets[ ticketThree ] ).toMatchObject( {
			holder: newcomerId,
			purchaser: buyerId,
		} );
		expect( state.tickets[ ticketOne ].holder ).toBe( buyerId );
		expect( state.tickets[ ticketTwo ].holder ).toBe( companionId );

		const rows = await audience();
		expect( rows[ newcomerId ].ticketIds ).toEqual( [ ticketThree ] );
		expect( rows[ newcomerId ].label ).toBe( 'signed_up' );
	} );

	test( 'a purchase registered with a surname names its purchaser and new holder in full (#2216)', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Named' } ],
		} );
		const email = uniqueEmail( 'named-buyer' );
		await buy( {
			event_date_id: event.eventDateId,
			name: 'Lucía',
			surname: 'Ortega Díaz',
			email,
			ticket_type_id: event.typeIds[ 0 ],
			quantity: 2,
		} );
		const signup = await signupOf( event.eventDateId, email );
		expect( signup ).toMatchObject( {
			name: 'Lucía',
			surname: 'Ortega Díaz',
			full_name: 'Lucía Ortega Díaz',
		} );
		const purchaserId = Number( signup.participant_id );
		createdParticipantIds.push( purchaserId );
		const purchaser = {
			participant_id: purchaserId,
			name: 'Lucía Ortega Díaz',
			email,
		};

		const holderEmail = uniqueEmail( 'named-holder' );
		const assigned = await assign(
			signup.tickets[ 1 ].id,
			{
				participant: {
					name: 'Jean-Luc',
					surname: 'Ó Briain',
					email: holderEmail,
				},
			},
			event.eventDateId
		);
		expect( assigned.status, JSON.stringify( assigned.body ) ).toBe( 200 );
		const holderId = assigned.body.assignee.participant_id;
		createdParticipantIds.push( holderId );
		expect( assigned.body.purchaser ).toEqual( purchaser );
		expect( assigned.body.assignee ).toEqual( {
			participant_id: holderId,
			name: 'Jean-Luc Ó Briain',
			email: holderEmail,
		} );

		const rows = await audience( event.eventDateId );
		expect( rows[ purchaserId ].participant_name ).toBe(
			'Lucía Ortega Díaz'
		);
		expect( rows[ holderId ].participant_name ).toBe( 'Jean-Luc Ó Briain' );
		expect( rows[ holderId ].tickets[ 0 ].purchaser ).toEqual( purchaser );
	} );

	test( 'refuses unusable new-participant details and creates nothing', async () => {
		const marker = `Conflict${ Date.now() }`;

		const conflict = await assign( ticketOne, {
			participant: { name: marker, email: companionEmail },
		} );
		expect( conflict.status ).toBe( 409 );
		expect( conflict.body.code ).toBe( 'email_exists' );
		// The refusal names the existing identity so it can be chosen.
		expect( conflict.body.data.participant ).toEqual( {
			participant_id: companionId,
			name: 'Casey Companion',
			email: companionEmail,
		} );

		const emailless = await assign( ticketOne, {
			participant: { name: marker, surname: 'Noemail' },
		} );
		expect( emailless.status ).toBe( 400 );
		expect( emailless.body.code ).toBe( 'participant_email_required' );

		const nameless = await assign( ticketOne, {
			participant: { name: '  ', email: uniqueEmail( 'nameless' ) },
		} );
		expect( nameless.status ).toBe( 400 );
		expect( nameless.body.code ).toBe( 'participant_name_required' );

		const badEmail = await assign( ticketOne, {
			participant: { name: marker, email: 'not-an-email' },
		} );
		expect( badEmail.status ).toBe( 400 );
		expect( badEmail.body.code ).toBe( 'invalid_email' );

		expect( await participantsMatching( marker ) ).toHaveLength( 0 );
		expect( await participantsMatching( companionEmail ) ).toHaveLength(
			1
		);
		expect(
			( await purchase( buyerSignupId ) ).tickets[ ticketOne ].holder
		).toBe( buyerId );
	} );

	test( 'a purchaser holding none of their tickets is not listed as attending, and can get one back', async () => {
		const before = await purchase( buyerSignupId );
		const placesBefore = await eventDatePlaces( eventDateId );

		const away = await assign( ticketOne, { participant_id: companionId } );
		expect( away.status, JSON.stringify( away.body ) ).toBe( 200 );

		let rows = await audience();
		expect( rows[ buyerId ].ticketIds ).toEqual( [] );
		expect( rows[ buyerId ].label ).toBe( 'interested' );
		expect( rows[ buyerId ].assigned_away_ticket_count ).toBe( 3 );
		expect( rows[ companionId ].ticketIds ).toEqual( [
			ticketOne,
			ticketTwo,
		] );

		// The purchase is still the purchaser's, and still three places.
		let state = await purchase( buyerSignupId );
		expect( state.signup ).toEqual( before.signup );
		expect( Number( state.signup.participant_id ) ).toBe( buyerId );
		for ( const id of [ ticketOne, ticketTwo, ticketThree ] ) {
			expect( state.tickets[ id ].purchaser ).toBe( buyerId );
		}
		expect( await eventDatePlaces( eventDateId ) ).toBe( placesBefore );

		// Back to the purchaser, twice: the second time changes nothing.
		for ( let i = 0; i < 2; i++ ) {
			const back = await assign( ticketOne, { participant_id: buyerId } );
			expect( back.status, JSON.stringify( back.body ) ).toBe( 200 );
			expect( back.body.assignee.participant_id ).toBe( buyerId );
			expect( back.body.purchaser.participant_id ).toBe( buyerId );
		}

		rows = await audience();
		expect( rows[ buyerId ].ticketIds ).toEqual( [ ticketOne ] );
		expect( rows[ buyerId ].label ).toBe( 'signed_up' );
		expect( rows[ buyerId ].assigned_away_ticket_count ).toBe( 2 );
		// The previous holder's relationship stays; they keep ticket two.
		expect( rows[ companionId ].ticketIds ).toEqual( [ ticketTwo ] );

		state = await purchase( buyerSignupId );
		expect( state.tickets[ ticketTwo ].holder ).toBe( companionId );
		expect( state.tickets[ ticketThree ].holder ).toBe( newcomerId );
		expect( await eventDatePlaces( eventDateId ) ).toBe( placesBefore );
	} );

	test( 'someone left without a ticket stays listed but is no longer signed up', async () => {
		// The newcomer's only ticket goes back to the purchaser.
		const back = await assign( ticketThree, { participant_id: buyerId } );
		expect( back.status, JSON.stringify( back.body ) ).toBe( 200 );

		const rows = await audience();
		expect( rows[ newcomerId ].ticketIds ).toEqual( [] );
		expect( rows[ newcomerId ].label ).toBe( 'interested' );
		expect( rows[ newcomerId ].assigned_away_ticket_count ).toBe( 0 );
		expect( rows[ buyerId ].ticketIds ).toEqual( [
			ticketOne,
			ticketThree,
		] );
	} );

	test( 'refuses a checked-in ticket until its check-in is cleared', async () => {
		const ticketUrl = `/wp-json/fair-audience/v1/event-dates/${ eventDateId }/tickets/${ ticketThree }`;
		expect(
			(
				await api.put( ticketUrl, {
					headers: adminHeaders,
					data: { attended: true },
				} )
			).ok()
		).toBeTruthy();

		const refused = await assign( ticketThree, {
			participant_id: companionId,
		} );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'ticket_checked_in' );
		let state = await purchase( buyerSignupId );
		expect( state.tickets[ ticketThree ].holder ).toBe( buyerId );
		expect( state.tickets[ ticketThree ].attended ).not.toBeNull();

		expect(
			(
				await api.put( ticketUrl, {
					headers: adminHeaders,
					data: { attended: false },
				} )
			).ok()
		).toBeTruthy();
		const assigned = await assign( ticketThree, {
			participant_id: companionId,
		} );
		expect( assigned.status, JSON.stringify( assigned.body ) ).toBe( 200 );
		state = await purchase( buyerSignupId );
		expect( state.tickets[ ticketThree ].holder ).toBe( companionId );
	} );

	test( 'assigns a ticket awaiting payment and keeps the payment with its purchaser', async () => {
		const payerEmail = uniqueEmail( 'payer' );
		const pending = await buy( {
			event_date_id: eventDateId,
			email: payerEmail,
			ticket_type_id: paidId,
			quantity: 2,
		} );
		expect( pending.status ).toBe( 'payment_required' );
		const signup = await signupOf( eventDateId, payerEmail );
		const payerId = Number( signup.participant_id );
		const [ paidOne, paidTwo ] = signup.tickets.map(
			( ticket ) => ticket.id
		);

		async function payment() {
			const state = await purchase( signup.id );
			const res = await api.get(
				`/wp-json/fair-e2e/v1/transaction-participants/state?transaction_id=${ state.signup.transaction_id }&signup_ids[]=${ signup.id }`,
				{ headers: adminHeaders }
			);
			expect( res.ok() ).toBeTruthy();
			return res.json();
		}
		const paymentBefore = await payment();
		expect( paymentBefore.participant_id ).toBe( payerId );

		const assigned = await assign( paidTwo, {
			participant_id: companionId,
		} );
		expect( assigned.status, JSON.stringify( assigned.body ) ).toBe( 200 );
		expect( assigned.body.status ).toBe( 'pending_payment' );

		let state = await purchase( signup.id );
		expect( state.signup.status ).toBe( 'pending_payment' );
		expect( state.tickets[ paidTwo ] ).toMatchObject( {
			holder: companionId,
			purchaser: payerId,
			status: 'pending_payment',
		} );
		expect( state.tickets[ paidOne ].holder ).toBe( payerId );
		expect( await payment() ).toEqual( paymentBefore );

		// The payment confirms both tickets; each stays with its holder,
		// and the transaction and its payment link stay with the purchaser.
		await fixture( 'pay', { signup_id: signup.id } );
		state = await purchase( signup.id );
		expect( state.tickets[ paidOne ] ).toMatchObject( {
			holder: payerId,
			status: 'confirmed',
		} );
		expect( state.tickets[ paidTwo ] ).toMatchObject( {
			holder: companionId,
			purchaser: payerId,
			status: 'confirmed',
		} );
		const paymentAfter = await payment();
		expect( paymentAfter.participant_id ).toBe( payerId );
		expect( paymentAfter.signups ).toEqual( paymentBefore.signups );
		expect(
			paymentAfter.links.map( ( row ) => row.participant_id )
		).toEqual( [ payerId ] );

		const rows = await audience();
		expect( rows[ payerId ].ticketIds ).toEqual( [ paidOne ] );
		expect( rows[ companionId ].ticketIds ).toContain( paidTwo );
	} );

	test( 'refuses a ticket whose payment lapsed, failed or was cancelled or refunded', async () => {
		const lapsedEmail = uniqueEmail( 'lapsed' );
		await buy( {
			event_date_id: eventDateId,
			email: lapsedEmail,
			ticket_type_id: paidId,
			quantity: 1,
		} );
		const lapsedSignup = await signupOf( eventDateId, lapsedEmail );
		const lapsedTicket = lapsedSignup.tickets[ 0 ].id;
		await fixture( 'lapse', { signup_id: lapsedSignup.id } );

		const lapsed = await assign( lapsedTicket, {
			participant_id: companionId,
		} );
		expect( lapsed.status ).toBe( 409 );
		expect( lapsed.body.code ).toBe( 'ticket_payment_expired' );

		for ( const status of [
			'failed',
			'expired',
			'cancelled',
			'refunded',
		] ) {
			await fixture( 'unit-status', {
				signup_id: lapsedSignup.id,
				position: 1,
				status,
			} );
			const refused = await assign( lapsedTicket, {
				participant_id: companionId,
			} );
			expect( refused.status, status ).toBe( 409 );
			expect( refused.body.code, status ).toBe( 'ticket_inactive' );
		}

		const state = await purchase( lapsedSignup.id );
		expect( state.tickets[ lapsedTicket ].holder ).toBe(
			Number( lapsedSignup.participant_id )
		);
	} );

	test( 'a hand-added participant given a ticket uses its place', async () => {
		const event = await createEvent( {
			capacity: 10,
			ticketTypes: [ { name: 'Standard' } ],
		} );
		const email = uniqueEmail( 'door' );
		await buy( {
			event_date_id: event.eventDateId,
			email,
			ticket_type_id: event.typeIds[ 0 ],
			quantity: 2,
		} );
		const signup = await signupOf( event.eventDateId, email );

		// Someone added by hand as signed up, with no purchase of their own.
		const { participant_id: handAddedId } = await fixture(
			'legacy-admission',
			{
				event_date_id: event.eventDateId,
				ticket_type_id: event.typeIds[ 0 ],
				email: uniqueEmail( 'hand-added' ),
			}
		);
		createdParticipantIds.push( handAddedId );
		// A relationship with no purchase takes no place (#2251).
		expect( await eventDatePlaces( event.eventDateId ) ).toBe( 2 );

		// Given one of the two tickets, they use that place, not a third.
		const assigned = await assign(
			signup.tickets[ 1 ].id,
			{ participant_id: handAddedId },
			event.eventDateId
		);
		expect( assigned.status, JSON.stringify( assigned.body ) ).toBe( 200 );
		expect( await eventDatePlaces( event.eventDateId ) ).toBe( 2 );

		// Their own relationship was reused as it was.
		const rows = await audience( event.eventDateId );
		expect( rows[ handAddedId ].label ).toBe( 'signed_up' );
		expect( rows[ handAddedId ].ticket_type_id ).toBe( event.typeIds[ 0 ] );
		expect( rows[ handAddedId ].ticketIds ).toEqual( [
			signup.tickets[ 1 ].id,
		] );
	} );

	test( 'keeps an assigned holder listed when the purchase moves to another date', async () => {
		const series = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=3',
			ticketTypes: [ { name: 'One date', scope: 'single_instance' } ],
		} );
		const [ , second, third ] = series.occurrenceIds;
		const email = uniqueEmail( 'mover' );
		await buy( {
			event_date_id: second,
			email,
			ticket_type_id: series.typeIds[ 0 ],
			quantity: 2,
		} );
		const signup = await signupOf( second, email );
		const moverId = Number( signup.participant_id );
		const givenTicket = signup.tickets[ 1 ].id;

		expect(
			(
				await assign(
					givenTicket,
					{ participant_id: companionId },
					second
				)
			).status
		).toBe( 200 );

		const moveRes = await api.put(
			`/wp-json/fair-events/v1/get-tickets/${ signup.id }`,
			{ headers: adminHeaders, data: { event_date_id: third } }
		);
		expect( moveRes.ok(), JSON.stringify( await moveRes.json() ) ).toBe(
			true
		);

		const rows = await audience( third );
		expect( rows[ moverId ].ticketIds ).toEqual( [
			signup.tickets[ 0 ].id,
		] );
		expect( rows[ companionId ].ticketIds ).toEqual( [ givenTicket ] );
		expect( rows[ companionId ].label ).toBe( 'signed_up' );
	} );

	test( 'a whole-series pass given to someone else admits its holder on each date', async () => {
		const series = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=3',
			ticketTypes: [ { name: 'Whole series', scope: 'whole_series' } ],
		} );
		const [ master, second ] = series.occurrenceIds;
		const email = uniqueEmail( 'pass' );
		await buy( {
			event_date_id: master,
			email,
			ticket_type_id: series.typeIds[ 0 ],
			quantity: 1,
		} );
		const signup = await signupOf( master, email );
		const passBuyerId = Number( signup.participant_id );

		let rows = await audience( second );
		expect( rows[ passBuyerId ].is_series_pass ).toBe( true );
		expect( rows[ companionId ] ).toBeUndefined();

		expect(
			(
				await assign(
					signup.tickets[ 0 ].id,
					{ participant_id: companionId },
					master
				)
			).status
		).toBe( 200 );

		rows = await audience( second );
		expect( rows[ passBuyerId ] ).toBeUndefined();
		expect( rows[ companionId ] ).toMatchObject( {
			is_series_pass: true,
			label: 'signed_up',
			ticket_type_id: series.typeIds[ 0 ],
		} );
	} );
	async function transferState( ticketIds, signupId = 0 ) {
		const params = ticketIds.map( ( id ) => `ticket_ids[]=${ id }` );
		if ( signupId ) {
			params.push( `signup_id=${ signupId }` );
		}
		const res = await api.get(
			`/wp-json/fair-e2e/v1/ticket-transfers?${ params.join( '&' ) }`,
			{ headers: adminHeaders }
		);
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return body;
	}

	async function ticketDetails( ticketId, dateId = eventDateId ) {
		const res = await api.get(
			`/wp-json/fair-audience/v1/event-dates/${ dateId }/tickets/${ ticketId }`,
			{ headers: adminHeaders }
		);
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return body.ticket;
	}

	test.describe.serial( 'holder changes (#2133)', () => {
		let paidSignupId;
		let payerId;
		let payerEmail;
		let transferOne;
		let transferTwo;
		let middleId;

		test( 'records each change with its administrator and UTC time, and keeps the purchaser and the payment', async () => {
			payerEmail = uniqueEmail( 'transfer-payer' );
			await buy( {
				event_date_id: eventDateId,
				email: payerEmail,
				ticket_type_id: paidId,
				quantity: 2,
			} );
			const signup = await signupOf( eventDateId, payerEmail );
			paidSignupId = signup.id;
			payerId = Number( signup.participant_id );
			[ transferOne, transferTwo ] = signup.tickets.map(
				( ticket ) => ticket.id
			);
			await fixture( 'pay', { signup_id: paidSignupId } );

			const meRes = await api.get( '/wp-json/wp/v2/users/me', {
				headers: adminHeaders,
				params: { context: 'edit' },
			} );
			const me = await meRes.json();

			const before = await purchase( paidSignupId );
			const linksBefore = ( await transferState( [], paidSignupId ) )
				.links;
			const startedAt = Date.now() - 2000;

			// Payer → companion.
			let res = await assign( transferOne, {
				participant_id: companionId,
				expected_holder_participant_id: payerId,
			} );
			expect( res.status, JSON.stringify( res.body ) ).toBe( 200 );

			// A retried request for the same holder changes and records nothing.
			res = await assign( transferOne, {
				participant_id: companionId,
				expected_holder_participant_id: payerId,
			} );
			expect( res.status, JSON.stringify( res.body ) ).toBe( 200 );
			expect( res.body.assignee.participant_id ).toBe( companionId );

			// Companion → a new participant → back to the payer.
			const newEmail = uniqueEmail( 'transfer-new' );
			res = await assign( transferOne, {
				participant: {
					name: 'Tess',
					surname: 'Transfer',
					email: newEmail,
				},
				expected_holder_participant_id: companionId,
			} );
			expect( res.status, JSON.stringify( res.body ) ).toBe( 200 );
			middleId = res.body.assignee.participant_id;
			createdParticipantIds.push( middleId );
			res = await assign( transferOne, {
				participant_id: payerId,
				expected_holder_participant_id: middleId,
			} );
			expect( res.status, JSON.stringify( res.body ) ).toBe( 200 );
			expect( res.body.purchaser.participant_id ).toBe( payerId );
			const finishedAt = Date.now() + 2000;

			const stored = (
				await transferState( [ transferOne, transferTwo ] )
			).transfers;
			expect(
				stored.map( ( row ) => [
					row.ticket_id,
					row.from_participant_id,
					row.to_participant_id,
					row.user_id,
				] )
			).toEqual( [
				[ transferOne, payerId, companionId, me.id ],
				[ transferOne, companionId, middleId, me.id ],
				[ transferOne, middleId, payerId, me.id ],
			] );
			for ( const row of stored ) {
				const at = Date.parse(
					`${ row.created_at.replace( ' ', 'T' ) }Z`
				);
				expect( at ).toBeGreaterThanOrEqual( startedAt );
				expect( at ).toBeLessThanOrEqual( finishedAt );
			}

			// The ticket details list the history, with people read from
			// their current profiles.
			const details = await ticketDetails( transferOne );
			expect( details.purchaser.participant_id ).toBe( payerId );
			expect( details.assignee.participant_id ).toBe( payerId );
			expect(
				details.transfers.map( ( transfer ) => [
					transfer.from.participant_id,
					transfer.to.participant_id,
					transfer.by,
				] )
			).toEqual( [
				[ payerId, companionId, me.name ],
				[ companionId, middleId, me.name ],
				[ middleId, payerId, me.name ],
			] );
			expect( details.transfers[ 1 ].to ).toEqual( {
				participant_id: middleId,
				name: 'Tess Transfer',
				email: newEmail,
			} );
			expect( details.transfers[ 0 ].transferred_at ).toMatch(
				/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/
			);

			// The sibling, the purchase and its payment links are untouched.
			const after = await purchase( paidSignupId );
			expect( after.signup ).toEqual( before.signup );
			expect( after.tickets[ transferTwo ] ).toEqual(
				before.tickets[ transferTwo ]
			);
			expect( after.tickets[ transferOne ] ).toEqual(
				before.tickets[ transferOne ]
			);
			expect( ( await transferState( [], paidSignupId ) ).links ).toEqual(
				linksBefore
			);
			expect( ( await ticketDetails( transferTwo ) ).transfers ).toEqual(
				[]
			);
		} );

		test( 'refuses a change confirmed against an outdated holder, and writes nothing', async () => {
			const moved = await assign( transferTwo, {
				participant_id: companionId,
				expected_holder_participant_id: payerId,
			} );
			expect( moved.status, JSON.stringify( moved.body ) ).toBe( 200 );

			// A second administrator still saw the payer holding it.
			const staleEmail = uniqueEmail( 'transfer-stale' );
			for ( const data of [
				{ participant_id: middleId },
				{ participant: { name: 'Stale', email: staleEmail } },
			] ) {
				const stale = await assign( transferTwo, {
					...data,
					expected_holder_participant_id: payerId,
				} );
				expect( stale.status ).toBe( 409 );
				expect( stale.body.code ).toBe( 'ticket_holder_changed' );
				// The refusal carries the ticket as it is now, for a fresh
				// review.
				expect( stale.body.data.ticket.assignee.participant_id ).toBe(
					companionId
				);
				expect( stale.body.data.ticket.purchaser.participant_id ).toBe(
					payerId
				);
			}

			expect(
				( await purchase( paidSignupId ) ).tickets[ transferTwo ].holder
			).toBe( companionId );
			expect( await participantsMatching( staleEmail ) ).toHaveLength(
				0
			);
			expect(
				( await transferState( [ transferTwo ] ) ).transfers
			).toHaveLength( 1 );
		} );

		test( 'rolls the whole change back when its history cannot be recorded', async () => {
			const email = uniqueEmail( 'transfer-rollback' );
			await failTransferHistory( true );
			try {
				const failed = await assign( transferTwo, {
					participant: { name: 'Rolled', surname: 'Back', email },
					expected_holder_participant_id: companionId,
				} );
				expect( failed.status ).toBe( 500 );
				expect( failed.body.code ).toBe( 'assignment_failed' );
			} finally {
				await failTransferHistory( false );
			}

			expect(
				( await purchase( paidSignupId ) ).tickets[ transferTwo ].holder
			).toBe( companionId );
			expect( await participantsMatching( email ) ).toHaveLength( 0 );
			expect(
				( await transferState( [ transferTwo ] ) ).transfers
			).toHaveLength( 1 );
		} );

		test( 'detaches an anonymized participant from the history, which outlives a deleted paid registration', async () => {
			// The new participant held the first ticket in between; erase them.
			const res = await api.post(
				'/wp-json/fair-e2e/v1/ticket-transfers/anonymize',
				{ headers: adminHeaders, data: { participant_id: middleId } }
			);
			expect( res.ok(), await res.text() ).toBeTruthy();

			const stored = ( await transferState( [ transferOne ] ) ).transfers;
			expect(
				stored.map( ( row ) => [
					row.from_participant_id,
					row.to_participant_id,
				] )
			).toEqual( [
				[ payerId, companionId ],
				[ companionId, null ],
				[ null, payerId ],
			] );
			const details = await ticketDetails( transferOne );
			expect( details.transfers[ 1 ].to ).toBeNull();
			expect( details.transfers[ 2 ].from ).toBeNull();
			expect( details.purchaser.participant_id ).toBe( payerId );

			// Deleting a paid registration removes only its attendance: the
			// tickets and their transfers stay as purchase history.
			const before = (
				await transferState( [ transferOne, transferTwo ] )
			).transfers;
			expect( before ).toHaveLength( 4 );
			const deleted = await api.delete(
				`/wp-json/fair-events/v1/get-tickets/${ paidSignupId }`,
				{ headers: adminHeaders }
			);
			expect( deleted.ok(), await deleted.text() ).toBeTruthy();
			expect( ( await deleted.json() ).outcome ).toBe(
				'attendance_removed'
			);
			expect(
				( await transferState( [ transferOne, transferTwo ] ) )
					.transfers
			).toEqual( before );
		} );
	} );

	const withFault = ( fault ) => ( {
		...adminHeaders,
		'X-Fair-E2E-Ticket-Move-Fault': fault,
	} );

	// Every record a change of holder may touch, on the given dates.
	async function records( ticketId, dateIds ) {
		const params = new URLSearchParams( { ticket_id: ticketId } );
		dateIds.forEach( ( id ) => params.append( 'event_date_ids[]', id ) );
		const res = await api.get(
			`/wp-json/fair-e2e/v1/ticket-moves?${ params }`,
			{ headers: adminHeaders }
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	}

	const storedLabels = ( state, dateId ) =>
		Object.fromEntries(
			state.relationships[ dateId ].map( ( row ) => [
				Number( row.participant_id ),
				row.label,
			] )
		);

	// A new event with one purchase; see createEvent() for the options.
	async function purchaseOn( {
		quantity = 1,
		price,
		email = uniqueEmail( 'owner' ),
		...options
	} = {} ) {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular', price } ],
			...options,
		} );
		await buy( {
			event_date_id: event.eventDateId,
			email,
			ticket_type_id: event.typeIds[ 0 ],
			quantity,
		} );
		const signup = await signupOf( event.eventDateId, email );
		return {
			...event,
			email,
			signupId: signup.id,
			ownerId: Number( signup.participant_id ),
			ticketIds: signup.tickets.map( ( ticket ) => ticket.id ),
		};
	}

	test.describe( 'one transaction with the relationships (#2956)', () => {
		test( 'each holder’s stored relationship follows the tickets they hold, there and back', async () => {
			const {
				eventDateId: date,
				ownerId,
				ticketIds,
			} = await purchaseOn( { quantity: 2 } );
			const [ one, two ] = ticketIds;
			const start = await records( one, [ date ] );
			expect( storedLabels( start, date ) ).toEqual( {
				[ ownerId ]: 'signed_up',
			} );

			// Keeping a ticket keeps the purchaser signed up.
			let res = await assign(
				one,
				{ participant_id: companionId },
				date
			);
			expect( res.status, JSON.stringify( res.body ) ).toBe( 200 );
			expect( res.body.assignment ).toMatchObject( {
				event_date_id: date,
				from_participant_id: ownerId,
				to_participant_id: companionId,
				changed: true,
				replayed: false,
			} );
			expect(
				storedLabels( await records( one, [ date ] ), date )
			).toEqual( {
				[ ownerId ]: 'signed_up',
				[ companionId ]: 'interested',
			} );

			// Without one they stay listed; the ticket decides the rest.
			res = await assign( two, { participant_id: companionId }, date );
			expect( res.status ).toBe( 200 );
			expect(
				storedLabels( await records( one, [ date ] ), date )
			).toEqual( {
				[ ownerId ]: 'interested',
				[ companionId ]: 'interested',
			} );

			for ( const ticketId of ticketIds ) {
				res = await assign(
					ticketId,
					{ participant_id: ownerId },
					date
				);
				expect( res.status ).toBe( 200 );
			}
			const back = await records( one, [ date ] );
			expect( storedLabels( back, date ) ).toEqual( {
				[ ownerId ]: 'signed_up',
				[ companionId ]: 'interested',
			} );
			expect( back.transfers ).toHaveLength( 2 );
			expect( back.assignments ).toHaveLength( 2 );
			expect( back.signup ).toEqual( start.signup );
			expect( back.payment_links ).toEqual( start.payment_links );
			expect( await eventDatePlaces( date ) ).toBe( 2 );
		} );

		test( 'an independent participation survives giving a ticket away', async () => {
			const { eventDateId: date, ticketIds } = await purchaseOn();
			const manualId = await createParticipant( {
				name: 'Manual',
				email: uniqueEmail( 'manual' ),
			} );
			const added = await api.post(
				`/wp-json/fair-audience/v1/event-dates/${ date }/participants`,
				{
					headers: adminHeaders,
					data: {
						participant_id: manualId,
						label: 'signed_up',
						request_id: randomUUID(),
					},
				}
			);
			expect( added.ok(), await added.text() ).toBeTruthy();
			const own = ( await added.json() ).admission.ticket_id;

			for ( const ticketId of [ ticketIds[ 0 ], own ] ) {
				for ( const holder of [ manualId, companionId ] ) {
					const res = await assign(
						ticketId,
						{ participant_id: holder },
						date
					);
					expect( res.status, JSON.stringify( res.body ) ).toBe(
						200
					);
				}
			}
			expect(
				storedLabels( await records( own, [ date ] ), date )[ manualId ]
			).toBe( 'signed_up' );
			expect( await eventDatePlaces( date ) ).toBe( 2 );
		} );

		test( 'a later edit of the purchaser never cancels the ticket someone else holds', async () => {
			const { eventDateId: date } = await createEvent( {
				ticketTypes: [ { name: 'Regular' } ],
			} );
			const manualId = await createParticipant( {
				name: 'Edited',
				email: uniqueEmail( 'edited' ),
			} );
			const participantUrl = `/wp-json/fair-audience/v1/event-dates/${ date }/participants`;
			const added = await api.post( participantUrl, {
				headers: adminHeaders,
				data: { participant_id: manualId, label: 'signed_up' },
			} );
			const ticketId = ( await added.json() ).admission.ticket_id;
			expect(
				(
					await assign(
						ticketId,
						{ participant_id: companionId },
						date
					)
				).status
			).toBe( 200 );

			// Their purchase follows their relationship (E1), but no longer
			// decides about the ticket. Nor does signing them up again.
			for ( const data of [
				{ label: 'interested' },
				{ label: 'signed_up', attended: true },
			] ) {
				const edited = await api.put(
					`${ participantUrl }/${ manualId }`,
					{ headers: adminHeaders, data }
				);
				expect( edited.ok(), await edited.text() ).toBeTruthy();
				// The purchase follows at the end of that request.
				await expect
					.poll(
						async () =>
							( await records( ticketId, [] ) ).signup.status
					)
					.toBe( 'confirmed' );
				expect(
					( await records( ticketId, [] ) ).ticket
				).toMatchObject( {
					status: 'confirmed',
					holder_participant_id: String( companionId ),
					attended_at: null,
				} );
			}
			expect( await eventDatePlaces( date ) ).toBe( 1 );
		} );

		test( 'a series pass keeps or ends admission on every date it covers', async () => {
			const series = await createEvent( {
				rrule: 'FREQ=WEEKLY;COUNT=3',
				ticketTypes: [
					{ name: 'Whole series', scope: 'whole_series' },
					{ name: 'One date', scope: 'single_instance' },
				],
			} );
			const [ master, second, third ] = series.occurrenceIds;
			const email = uniqueEmail( 'pass-single' );
			await buy( {
				event_date_id: master,
				email,
				ticket_type_id: series.typeIds[ 0 ],
				quantity: 1,
			} );
			const pass = await signupOf( master, email );
			const ownerId = Number( pass.participant_id );
			const visitorBuys = async ( date ) => {
				const token = await api.post(
					'/wp-json/fair-e2e/v1/event-signup/participant-token',
					{
						headers: adminHeaders,
						data: { participant_id: ownerId, event_date_id: date },
					}
				);
				await buy( {
					event_date_id: date,
					email,
					participant_token: ( await token.json() ).token,
					ticket_type_id: series.typeIds[ 1 ],
					quantity: 1,
				} );
				return ( await signupOf( date, email ) ).tickets[ 0 ].id;
			};
			const secondTicket = await visitorBuys( second );
			await visitorBuys( third );
			const dates = [ master, second, third ];
			const ownerLabels = async () => {
				const state = await records( pass.tickets[ 0 ].id, dates );
				return dates.map(
					( date ) => storedLabels( state, date )[ ownerId ]
				);
			};
			expect( await ownerLabels() ).toEqual( [
				'signed_up',
				'signed_up',
				'signed_up',
			] );
			const places = await Promise.all( dates.map( eventDatePlaces ) );

			// The pass still admits them on the second date.
			expect(
				(
					await assign(
						secondTicket,
						{ participant_id: companionId },
						second
					)
				).status
			).toBe( 200 );
			expect( await ownerLabels() ).toEqual( [
				'signed_up',
				'signed_up',
				'signed_up',
			] );

			// Without the pass only their own ticket for the third is left.
			expect(
				(
					await assign(
						pass.tickets[ 0 ].id,
						{ participant_id: companionId },
						master
					)
				).status
			).toBe( 200 );
			expect( await ownerLabels() ).toEqual( [
				'interested',
				'interested',
				'signed_up',
			] );
			expect( await Promise.all( dates.map( eventDatePlaces ) ) ).toEqual(
				places
			);
		} );

		test( 'a purchaser who gave their unpaid ticket away is not signed up by its payment', async () => {
			const {
				eventDateId: date,
				ownerId,
				signupId,
				ticketIds,
			} = await purchaseOn( { price: 10 } );
			const res = await assign(
				ticketIds[ 0 ],
				{ participant_id: companionId },
				date
			);
			expect( res.status, JSON.stringify( res.body ) ).toBe( 200 );
			expect(
				storedLabels( await records( ticketIds[ 0 ], [ date ] ), date )[
					ownerId
				]
			).toBe( 'pending_payment' );

			// Also when the provider reports the payment twice.
			for ( let i = 0; i < 2; i++ ) {
				await fixture( 'pay', { signup_id: signupId } );
				expect(
					storedLabels(
						await records( ticketIds[ 0 ], [ date ] ),
						date
					)
				).toEqual( {
					[ ownerId ]: 'interested',
					[ companionId ]: 'interested',
				} );
			}
			expect( ( await audience( date ) )[ companionId ].label ).toBe(
				'signed_up'
			);
		} );

		test( 'a failure at any step undoes the holder, profile, history, receipt and both relationships', async () => {
			const {
				eventDateId: date,
				ownerId,
				ticketIds,
			} = await purchaseOn();
			const [ ticketId ] = ticketIds;
			const before = await records( ticketId, [ date ] );
			const email = uniqueEmail( 'undone' );
			const data = {
				participant: { name: 'Una', surname: 'Done', email },
				expected_holder_participant_id: ownerId,
				request_id: randomUUID(),
			};

			for ( const [ fault, code ] of [
				[ 'insert-participant', 'assignment_failed' ],
				[ 'insert-transfer', 'assignment_failed' ],
				[ 'complete-assignment-receipt', 'assignment_failed' ],
				// The new holder, then the former one.
				[ 'insert-relationship', 'relationship_update_failed' ],
				[ 'update-relationship', 'relationship_update_failed' ],
				[ 'failed-commit', 'capacity_commit_uncertain' ],
				[ 'dropped-connection', null ],
			] ) {
				const res = await api.post(
					`/wp-json/fair-audience/v1/event-dates/${ date }/tickets/${ ticketId }/assign`,
					{ headers: withFault( fault ), data }
				);
				expect( res.status(), fault ).toBeGreaterThanOrEqual( 500 );
				if ( code ) {
					const body = await res.json();
					expect( body.code, fault ).toBe( code );
					expect( body.message, fault ).toMatch( /[Tt]ry again/ );
				}
				expect( await records( ticketId, [ date ] ), fault ).toEqual(
					before
				);
				expect( await participantsMatching( email ), fault ).toEqual(
					[]
				);
			}

			// The same request then succeeds, once.
			const retried = await assign( ticketId, data, date );
			expect( retried.status, JSON.stringify( retried.body ) ).toBe(
				200
			);
			expect( retried.body.assignment.replayed ).toBe( false );
			createdParticipantIds.push( retried.body.assignee.participant_id );
			const after = await records( ticketId, [ date ] );
			expect( after.transfers ).toHaveLength( 1 );
			expect( after.assignments ).toHaveLength( 1 );
			expect( after.relationships[ date ] ).toHaveLength( 2 );
		} );

		test( 'a repeated request returns the saved change without repeating it', async () => {
			const {
				eventDateId: date,
				ownerId,
				ticketIds,
			} = await purchaseOn();
			const [ ticketId ] = ticketIds;
			const email = uniqueEmail( 'replayed' );
			const data = {
				participant: { name: 'Rhea', surname: 'Play', email },
				expected_holder_participant_id: ownerId,
				request_id: randomUUID(),
			};

			// Saved, but the server never learns that the commit went through.
			const lost = await assign(
				ticketId,
				data,
				date,
				withFault( 'lost-commit' )
			);
			expect( lost.status ).toBe( 503 );
			expect( lost.body.code ).toBe( 'capacity_commit_uncertain' );
			const saved = await records( ticketId, [ date ] );
			const newId = Number( saved.ticket.holder_participant_id );
			createdParticipantIds.push( newId );

			const replayed = await assign( ticketId, data, date );
			expect( replayed.status, JSON.stringify( replayed.body ) ).toBe(
				200
			);
			expect( replayed.body.assignee.participant_id ).toBe( newId );
			expect( replayed.body.assignment ).toMatchObject( {
				from_participant_id: ownerId,
				to_participant_id: newId,
				changed: true,
				replayed: true,
			} );
			expect( await records( ticketId, [ date ] ) ).toEqual( saved );
			expect( await participantsMatching( email ) ).toHaveLength( 1 );

			// The ID stands for that one change only.
			for ( const changed of [
				{ participant: { ...data.participant, name: 'Other' } },
				{ expected_holder_participant_id: 0 },
				{ participant: undefined, participant_id: companionId },
			] ) {
				const refused = await assign(
					ticketId,
					{ ...data, ...changed },
					date
				);
				expect( refused.status ).toBe( 409 );
				expect( refused.body.code ).toBe( 'request_id_reused' );
			}

			// Given on since: the first request still names its own change,
			// and the ticket stays with its later holder.
			expect(
				(
					await assign(
						ticketId,
						{ participant_id: companionId },
						date
					)
				).status
			).toBe( 200 );
			const later = await records( ticketId, [ date ] );
			const delayed = await assign( ticketId, data, date );
			expect( delayed.status ).toBe( 200 );
			expect( delayed.body.assignee.participant_id ).toBe( companionId );
			expect( delayed.body.assignment ).toMatchObject( {
				to_participant_id: newId,
				replayed: true,
			} );
			expect( await records( ticketId, [ date ] ) ).toEqual( later );

			for ( const requestId of [ undefined, 'short' ] ) {
				const malformed = await assign(
					ticketId,
					{ participant_id: ownerId, request_id: requestId },
					date
				);
				expect( malformed.status ).toBe( 400 );
			}
		} );

		test( 'competing organizers take turns, and a request sent twice counts once', async () => {
			const {
				eventDateId: date,
				ownerId,
				ticketIds,
			} = await purchaseOn();
			const [ ticketId ] = ticketIds;

			// Two people reviewed the same change of the same holder.
			const competing = await Promise.all(
				[ companionId, newcomerId ].map( ( id ) =>
					assign(
						ticketId,
						{
							participant_id: id,
							expected_holder_participant_id: ownerId,
						},
						date,
						withFault( 'pause' )
					)
				)
			);
			expect( competing.map( ( { status } ) => status ).sort() ).toEqual(
				[ 200, 409 ]
			);
			const refused = competing.find( ( { status } ) => status === 409 );
			expect( refused.body.code ).toBe( 'ticket_holder_changed' );
			expect( ( await records( ticketId, [] ) ).transfers ).toHaveLength(
				1
			);

			const data = { participant_id: ownerId, request_id: randomUUID() };
			const twice = await Promise.all(
				[ 1, 2 ].map( () =>
					assign( ticketId, data, date, withFault( 'pause' ) )
				)
			);
			expect(
				twice
					.map( ( { status, body } ) => [
						status,
						body.assignment?.replayed,
					] )
					.sort()
			).toEqual( [
				[ 200, false ],
				[ 200, true ],
			] );
			expect( ( await records( ticketId, [] ) ).transfers ).toHaveLength(
				2
			);
		} );

		test( 'handing over a ticket while someone buys the last place takes and frees nothing', async () => {
			const event = await purchaseOn( { quantity: 2, capacity: 3 } );
			const date = event.eventDateId;
			const visitor = await request.newContext( { baseURL: BASE_URL } );
			const checkout = () =>
				visitor.post( '/wp-json/fair-events/v1/get-tickets', {
					data: {
						event_date_id: date,
						name: 'Last Place',
						email: uniqueEmail( 'last' ),
						ticket_type_id: event.typeIds[ 0 ],
						quantity: 1,
						_honeypot: '',
					},
				} );
			const [ assigned, bought ] = await Promise.all( [
				assign(
					event.ticketIds[ 0 ],
					{ participant_id: companionId },
					date,
					withFault( 'pause' )
				),
				checkout(),
			] );
			expect( assigned.status, JSON.stringify( assigned.body ) ).toBe(
				200
			);
			expect( bought.status(), await bought.text() ).toBe( 200 );
			expect( await eventDatePlaces( date ) ).toBe( 3 );

			// A full date accepts no purchase, but tickets still change hands.
			expect( ( await checkout() ).ok() ).toBeFalsy();
			const full = await assign(
				event.ticketIds[ 1 ],
				{ participant_id: companionId },
				date
			);
			expect( full.status ).toBe( 200 );
			expect( await eventDatePlaces( date ) ).toBe( 3 );
			expect(
				( await records( event.ticketIds[ 1 ], [] ) ).overrides
			).toEqual( [] );
			await visitor.dispose();
		} );

		test( 'refuses to change anything on an installation that cannot undo it', async () => {
			const { eventDateId: date, ticketIds } = await purchaseOn();
			const [ ticketId ] = ticketIds;
			const data = {
				participant_id: companionId,
				request_id: randomUUID(),
			};
			const before = await records( ticketId, [ date ] );

			for ( const fault of [ 'old-events', 'pending-upgrade' ] ) {
				const refused = await assign(
					ticketId,
					data,
					date,
					withFault( fault )
				);
				expect( refused.status ).toBe( 503 );
				expect( refused.body.code ).toBe( 'fair_events_unavailable' );
				const offered = await api.get(
					`/wp-json/fair-audience/v1/event-dates/${ date }/tickets/${ ticketId }`,
					{ headers: withFault( fault ) }
				);
				expect(
					( await offered.json() ).ticket.assign_unavailable
				).toContain( 'install or update Fair Events' );
			}
			expect(
				( await ticketDetails( ticketId, date ) ).assign_unavailable
			).toBeNull();

			const setEngine = async ( engine ) => {
				const res = await api.post(
					'/wp-json/fair-e2e/v1/ticket-moves/engine',
					{
						headers: adminHeaders,
						data: { engine, table: 'relationships' },
					}
				);
				expect( await res.json() ).toEqual( { changed: true } );
			};
			await setEngine( 'MyISAM' );
			try {
				const refused = await assign( ticketId, data, date );
				expect( refused.status ).toBe( 503 );
				expect( refused.body.code ).toBe( 'atomic_save_unavailable' );
			} finally {
				await setEngine( 'InnoDB' );
			}
			expect( await records( ticketId, [ date ] ) ).toEqual( before );

			// A site from before receipts, once upgraded.
			await api.post( '/wp-json/fair-e2e/v1/ticket-moves/downgrade', {
				headers: adminHeaders,
			} );
			expect( ( await assign( ticketId, data, date ) ).status ).toBe(
				200
			);
		} );
	} );

	async function failTransferHistory( enabled ) {
		const res = await api.post(
			'/wp-json/fair-e2e/v1/ticket-transfers/fail',
			{ headers: adminHeaders, data: { enabled } }
		);
		expect( res.ok() ).toBeTruthy();
	}
} );
