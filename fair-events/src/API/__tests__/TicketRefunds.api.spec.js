/**
 * Organizer-initiated ticket refunds (#2469).
 *
 * GET/POST /fair-events/v1/tickets/{id}/refund preview and request a refund
 * of one ticket's base price through its original Mollie payment;
 * POST /fair-events/v1/ticket-refunds/{id}/refresh checks its outcome.
 *
 * Purchases are real get-tickets checkouts paid through the Mollie double
 * (e2e/mu-plugins/lib/mollie-http-double.php), whose refunds and the
 * connection's refund scopes are steered by fair-e2e-ticket-refunds.php.
 * Check-in goes through Fair Audience's ticket update, the only check-in
 * path.
 *
 * Covers authorization, missing scopes, eligibility (single and uniform
 * multi-ticket purchases, paid extras, a checked-in ticket), the admission
 * hold while the outcome is unknown, duplicate submissions, a lost answer
 * found again by its operation, success counted once with every ticket and
 * its places left as they were, and failure and refusal lifting the hold.
 *
 * Revocation (#2929): POST /fair-events/v1/tickets/{id}/revoke and
 * /ticket-sessions/{id}/revoke end an admission or a booking, and nothing
 * else does. The contract is in TICKET_PAYMENT_LIFECYCLE.md.
 *
 * Sessions (#2637): GET /fair-events/v1/get-tickets/{date}/tickets/{id}
 * reads one ticket with its sessions, and
 * GET/POST /fair-events/v1/ticket-sessions/{id}/refund refund one
 * reservation for the net amount its checkout recorded. Covered: the
 * authorization and event scope of both, the whole-ticket block and stale
 * confirmation while a session refund is undecided, success releasing only
 * that reservation, the remainder after it, failure keeping everything, one
 * winner between concurrent submissions, isolation between sessions and
 * purchases without recorded amounts.
 *
 * Workshop dates (#2637): a ticket of a multiple-instances purchase lists
 * the occurrences selected in that purchase, whichever ticket is opened,
 * and nothing else: not an unselected date, not another purchase by the
 * same person, not another event's. A purchase without payment links
 * shows the date of the ticket opened.
 *
 * Session times (#2967): each session shows the start and end of its one
 * linked schedule item; an empty or zero end is left out, and a session
 * with no linked item, or several, has no time.
 */

import { test, expect, request } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
	createTicketedEvent,
	requestSender,
} from '../../../../e2e/support/ticketed-event.js';
import {
	notify,
	setConnector,
	storedTransactions,
	takeMollieRequests,
} from '../../../../e2e/support/standalone-payments.js';
import { runScriptAsync } from '../../../../e2e/support/wp-cli.js';
import { takenPlaces } from './helpers/checkout-records.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
const GET_TICKETS = '/wp-json/fair-events/v1/get-tickets';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

test.describe( 'Ticket refunds (#2469)', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	const createdPostIds = [];
	const createdEventDateIds = [];
	let event;

	async function steer( data ) {
		const res = await api.post( '/wp-json/fair-e2e/v1/ticket-refunds', {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	}

	async function doubleState() {
		const res = await api.get( '/wp-json/fair-e2e/v1/ticket-refunds', {
			headers: adminHeaders,
		} );
		expect( res.ok() ).toBeTruthy();
		return res.json();
	}

	async function createEvent( { price, activityPrice, activities } ) {
		const created = await createTicketedEvent(
			requestSender( api, adminHeaders ),
			{
				title: `Ticket refunds ${ Date.now() } ${ Math.random() }`,
				date: { start_date: '2035-12-01' },
				tickets: {
					types: [ { name: 'Standard', capacity: 10, price } ],
					activities:
						activities ||
						( undefined === activityPrice
							? []
							: [ { name: 'Workshop', price: activityPrice } ] ),
				},
				track: {
					post: ( id ) => createdPostIds.push( id ),
					eventDate: ( id ) => createdEventDateIds.push( id ),
				},
			}
		);
		return {
			...created,
			ticketTypeId: created.typeIds[ 0 ],
			optionId: created.optionIds.Workshop,
			optionIds: created.optionIds,
		};
	}

	// A paid purchase: an anonymous checkout, then the payment synced from
	// the double, which reports it paid.
	async function buy( target, quantity, extra = {} ) {
		const email =
			extra.email ||
			`refunds-${ Date.now() }-${ Math.random()
				.toString( 36 )
				.slice( 2 ) }@example.test`;
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( GET_TICKETS, {
			data: {
				event_date_id: target.eventDateId,
				ticket_type_id: target.ticketTypeId,
				name: 'Refund Buyer',
				email,
				quantity,
				_honeypot: '',
				...extra,
			},
		} );
		const body = await res.json();
		await visitor.dispose();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		expect( body.status ).toBe( 'payment_required' );

		const sync = await api.post(
			`/wp-json/fair-payments-connector/v1/transactions/${ body.transaction_id }/sync-mollie`,
			{ headers: adminHeaders }
		);
		expect( sync.ok(), await sync.text() ).toBeTruthy();

		// A multiple-instances purchase is listed on its own first date.
		const listedOn = extra.event_date_ids?.[ 0 ] ?? target.eventDateId;
		const signup = ( await list( listedOn ) ).find(
			( row ) => row.email === email
		);
		expect( signup.status ).toBe( 'confirmed' );
		return signup;
	}

	async function list( eventDateId ) {
		const res = await api.get( GET_TICKETS, {
			headers: adminHeaders,
			params: { event_date: eventDateId },
		} );
		expect( res.ok() ).toBeTruthy();
		return res.json();
	}

	async function signupById( eventDateId, signupId ) {
		return ( await list( eventDateId ) ).find(
			( row ) => row.id === signupId
		);
	}

	async function preview( ticketId ) {
		const res = await api.get(
			`/wp-json/fair-events/v1/tickets/${ ticketId }/refund`,
			{ headers: adminHeaders }
		);
		expect( res.status() ).toBe( 200 );
		return res.json();
	}

	async function refund( ticketId ) {
		const res = await api.post(
			`/wp-json/fair-events/v1/tickets/${ ticketId }/refund`,
			{ headers: adminHeaders }
		);
		return { status: res.status(), body: await res.json() };
	}

	async function refresh( refundId ) {
		const res = await api.post(
			`/wp-json/fair-events/v1/ticket-refunds/${ refundId }/refresh`,
			{ headers: adminHeaders }
		);
		expect( res.status(), await res.text() ).toBe( 200 );
		return res.json();
	}

	async function ticketDetail( eventDateId, ticketId ) {
		const res = await api.get(
			`${ GET_TICKETS }/${ eventDateId }/tickets/${ ticketId }`,
			{ headers: adminHeaders }
		);
		expect( res.status(), await res.text() ).toBe( 200 );
		return res.json();
	}

	async function sessionPreview( activityId ) {
		const res = await api.get(
			`/wp-json/fair-events/v1/ticket-sessions/${ activityId }/refund`,
			{ headers: adminHeaders }
		);
		expect( res.status() ).toBe( 200 );
		return res.json();
	}

	async function sessionRefund( activityId, data ) {
		const res = await api.post(
			`/wp-json/fair-events/v1/ticket-sessions/${ activityId }/refund`,
			{ headers: adminHeaders, data }
		);
		return { status: res.status(), body: await res.json() };
	}

	async function revoke( kind, id, headers = adminHeaders ) {
		const res = await api.post(
			`/wp-json/fair-events/v1/${ kind }/${ id }/revoke`,
			{ headers }
		);
		return { status: res.status(), body: await res.json() };
	}
	const revokeTicket = ( id, headers ) => revoke( 'tickets', id, headers );
	const revokeSession = ( id, headers ) =>
		revoke( 'ticket-sessions', id, headers );

	const taken = ( eventDateId ) =>
		takenPlaces( api, adminHeaders, { eventDateId } );

	async function sessionPlaces( optionId, eventDateId ) {
		const pair = `${ optionId }:${ eventDateId }`;
		const res = await api.get( '/wp-json/fair-e2e/v1/ticket-capacity', {
			headers: adminHeaders,
			params: { 'options[]': pair },
		} );
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() ).ticket_options[ pair ];
	}

	// The provider reports the same paid payment again.
	async function replayPayment( signup ) {
		const res = await api.post(
			`/wp-json/fair-payments-connector/v1/transactions/${ signup.transaction_id }/sync-mollie`,
			{ headers: adminHeaders }
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
	}

	// How Fair Audience lists the buyer on the date.
	async function relationship( eventDateId, email ) {
		const res = await api.get(
			`/wp-json/fair-audience/v1/event-dates/${ eventDateId }/participants`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() ).find(
			( row ) => row.participant_email === email
		);
	}

	async function checkIn( eventDateId, ticketId ) {
		const res = await api.put(
			`/wp-json/fair-audience/v1/event-dates/${ eventDateId }/tickets/${ ticketId }`,
			{ headers: adminHeaders, data: { attended: true } }
		);
		return { status: res.status(), body: await res.json() };
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		await steer( { reset: true, scopes: 'granted', status: 'pending' } );
		event = await createEvent( { price: 15 } );
	} );

	test.afterAll( async () => {
		await steer( { reset: true } );
		for ( const dateId of createdEventDateIds ) {
			for ( const signup of await list( dateId ) ) {
				await api.delete( `${ GET_TICKETS }/${ signup.id }`, {
					headers: adminHeaders,
				} );
			}
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ dateId }`,
				{
					headers: adminHeaders,
				}
			);
		}
		for ( const postId of createdPostIds ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
		await api.dispose();
	} );

	test( 'only administrators can preview or request a refund', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;
		const anonymous = await request.newContext( { baseURL: BASE_URL } );

		const read = await anonymous.get(
			`/wp-json/fair-events/v1/tickets/${ ticketId }/refund`
		);
		expect( read.status() ).toBe( 401 );
		const write = await anonymous.post(
			`/wp-json/fair-events/v1/tickets/${ ticketId }/refund`
		);
		expect( write.status() ).toBe( 401 );
		await anonymous.dispose();

		expect( ( await doubleState() ).creates ).toBe( 0 );
	} );

	test( 'a connection without both refund scopes needs reauthorization', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;
		await steer( { scopes: 'write_only' } );

		try {
			const shown = await preview( ticketId );
			expect( shown.eligible ).toBe( false );
			expect( shown.reason ).toBe( 'reauthorization_required' );
			expect( shown.message ).toContain( 'reconnect Mollie' );

			const refused = await refund( ticketId );
			expect( refused.status ).toBe( 409 );
			expect( refused.body.data.reason ).toBe(
				'reauthorization_required'
			);
			expect( ( await doubleState() ).creates ).toBe( 0 );
		} finally {
			await steer( { scopes: 'granted' } );
		}
	} );

	test( 'a completed refund counts once and leaves admission, places and siblings as they were', async () => {
		const signup = await buy( event, 2 );
		const [ first, sibling ] = signup.tickets;
		const createsBefore = ( await doubleState() ).creates;

		const shown = await preview( first.id );
		expect( shown ).toMatchObject( {
			eligible: true,
			amount: '15.00',
			currency: 'EUR',
			refund: null,
		} );
		expect( shown.transaction ).toMatchObject( {
			id: Number( signup.transaction_id ),
			amount: 30,
			currency: 'EUR',
			mode: 'test',
		} );

		await steer( { status: 'pending' } );
		const requested = await refund( first.id );
		expect( requested.status, JSON.stringify( requested.body ) ).toBe(
			201
		);
		expect( requested.body ).toMatchObject( {
			ticket_id: first.id,
			signup_id: Number( signup.id ),
			transaction_id: Number( signup.transaction_id ),
			amount: 15,
			currency: 'EUR',
			status: 'pending',
			holds_admission: true,
			provider_status: 'pending',
		} );

		// Mollie got the operation identifier with the refund.
		const state = await doubleState();
		expect( state.creates ).toBe( createsBefore + 1 );
		const sent = state.refunds[ state.refunds.length - 1 ];
		expect( sent.amount ).toEqual( { currency: 'EUR', value: '15.00' } );
		expect( sent.metadata.ticket_id ).toBe( first.id );
		expect( sent.metadata.operation_id ).toMatch( /^[0-9a-f-]{36}$/ );

		// A repeated submission sends nothing.
		const again = await refund( first.id );
		expect( again.status ).toBe( 409 );
		expect( again.body.data.reason ).toBe( 'refund_in_progress' );
		expect( ( await doubleState() ).creates ).toBe( createsBefore + 1 );

		// Refund pending: no check-in, the ticket still holds its place.
		const blocked = await checkIn( event.eventDateId, first.id );
		expect( blocked.status ).toBe( 409 );
		expect( blocked.body.code ).toBe( 'ticket_refund_pending' );
		let listed = await signupById( event.eventDateId, signup.id );
		let ticket = listed.tickets.find( ( t ) => t.id === first.id );
		expect( ticket.status ).toBe( 'confirmed' );
		expect( ticket.attended_at ).toBeNull();
		expect( ticket.refund.status ).toBe( 'pending' );

		// Still processing: nothing changes.
		await steer( { status: 'processing' } );
		expect( ( await refresh( requested.body.id ) ).status ).toBe(
			'pending'
		);

		listed = await signupById( event.eventDateId, signup.id );
		expect( listed.payment_history ).toMatchObject( {
			refunded_amount: 0,
			pending_refund_amount: 15,
			refund_state: 'none',
		} );
		const placesBefore = await taken( event.eventDateId );

		// Completed: the money is counted once, and nothing else changes.
		await steer( { status: 'refunded' } );
		const done = await refresh( requested.body.id );
		expect( done.status ).toBe( 'refunded' );
		expect( done.holds_admission ).toBe( false );
		expect( ( await refresh( requested.body.id ) ).status ).toBe(
			'refunded'
		);
		expect( ( await doubleState() ).creates ).toBe( createsBefore + 1 );

		listed = await signupById( event.eventDateId, signup.id );
		ticket = listed.tickets.find( ( t ) => t.id === first.id );
		expect( ticket.status ).toBe( 'confirmed' );
		expect( ticket.refund.status ).toBe( 'refunded' );
		expect( listed.status ).toBe( 'confirmed' );
		expect( await taken( event.eventDateId ) ).toBe( placesBefore );
		expect(
			( await relationship( event.eventDateId, signup.email ) ).label
		).toBe( 'signed_up' );

		// An older notification can't reopen it.
		await steer( { status: 'pending' } );
		expect( ( await refresh( requested.body.id ) ).status ).toBe(
			'refunded'
		);

		// The payment history keeps the charge and shows the refund.
		expect( listed.payment_history.payments ).toHaveLength( 1 );
		expect( listed.payment_history.payments[ 0 ] ).toMatchObject( {
			transaction_id: Number( signup.transaction_id ),
			role: 'charge',
			allocated_amount: 30,
		} );
		expect( listed.payment_history ).toMatchObject( {
			paid_amount: 30,
			refunded_amount: 15,
			pending_refund_amount: 0,
			refund_state: 'partial',
		} );
		expect( listed.payment_history.refunds ).toHaveLength( 1 );
		expect( listed.payment_history.refunds[ 0 ] ).toMatchObject( {
			ticket_id: first.id,
			status: 'refunded',
			amount: 15,
		} );

		// The sibling is untouched and admits its holder.
		const siblingRow = listed.tickets.find( ( t ) => t.id === sibling.id );
		expect( siblingRow.status ).toBe( 'confirmed' );
		expect( siblingRow.refund ).toBeNull();
		const siblingCheckIn = await checkIn( event.eventDateId, sibling.id );
		expect(
			siblingCheckIn.status,
			JSON.stringify( siblingCheckIn.body )
		).toBe( 200 );

		// A refunded ticket can't be refunded again; the checked-in
		// sibling can't be refunded at all.
		expect( ( await preview( first.id ) ).reason ).toBe(
			'already_refunded'
		);
		expect( ( await preview( sibling.id ) ).reason ).toBe( 'checked_in' );

		// The refunded ticket still admits its holder.
		const admitted = await checkIn( event.eventDateId, first.id );
		expect( admitted.status, JSON.stringify( admitted.body ) ).toBe( 200 );
	} );

	test( 'only a revocation ends admission, once, and replayed notifications restore nothing', async () => {
		const own = await createEvent( { price: 15 } );
		const signup = await buy( own, 2 );
		const [ first, sibling ] = signup.tickets;
		const createsBefore = ( await doubleState() ).creates;

		// An organizer's entry for the money received.
		const entries = '/wp-json/fair-finance/v1/financial-entries';
		const created = await api.post( entries, {
			headers: adminHeaders,
			data: {
				amount: 30,
				entry_type: 'income',
				entry_date: '2035-08-01',
				description: `Ticket refunds ${ Date.now() }`,
			},
		} );
		expect( created.ok(), await created.text() ).toBeTruthy();
		const entryUrl = `${ entries }/${ ( await created.json() ).id }`;
		const matched = await api.post( `${ entryUrl }/match`, {
			headers: adminHeaders,
			data: { transaction_ids: [ Number( signup.transaction_id ) ] },
		} );
		expect( matched.ok(), await matched.text() ).toBeTruthy();
		const accounts = async () => {
			const [ entry, all ] = await Promise.all( [
				api.get( entryUrl, { headers: adminHeaders } ),
				api.get( entries, { headers: adminHeaders } ),
			] );
			return {
				entry: await entry.json(),
				total: ( await all.json() ).total,
			};
		};
		const accountsBefore = await accounts();
		expect( accountsBefore.total ).toBeGreaterThan( 0 );

		// A refund in progress blocks it.
		await steer( { status: 'pending' } );
		const requested = await refund( first.id );
		expect( requested.status ).toBe( 201 );
		const early = await revokeTicket( first.id );
		expect( early.status ).toBe( 409 );
		expect( early.body.code ).toBe( 'ticket_refund_pending' );
		expect( await taken( own.eventDateId ) ).toBe( 2 );

		await steer( { status: 'refunded' } );
		await refresh( requested.body.id );
		expect( await taken( own.eventDateId ) ).toBe( 2 );
		const before = await signupById( own.eventDateId, signup.id );

		const revoked = await revokeTicket( first.id );
		expect( revoked.status, JSON.stringify( revoked.body ) ).toBe( 200 );
		expect( revoked.body ).toEqual( {
			ticket_id: first.id,
			status: 'cancelled',
			changed: true,
		} );
		expect( await taken( own.eventDateId ) ).toBe( 1 );
		expect( ( await checkIn( own.eventDateId, first.id ) ).body.code ).toBe(
			'ticket_inactive'
		);

		// The purchase, its payment and its refund are as they were, and
		// nothing more was sent to Mollie.
		const after = await signupById( own.eventDateId, signup.id );
		expect( after.payment_history ).toEqual( before.payment_history );
		expect( after.status ).toBe( 'confirmed' );
		expect( ( await doubleState() ).creates ).toBe( createsBefore + 1 );

		// Repeating it, the refund's completion or the payment changes
		// nothing.
		const again = await revokeTicket( first.id );
		expect( again.status ).toBe( 200 );
		expect( again.body.changed ).toBe( false );
		await refresh( requested.body.id );
		await replayPayment( signup );
		await replayPayment( signup );
		const replayed = await signupById( own.eventDateId, signup.id );
		expect(
			replayed.tickets.map( ( { id, status } ) => [ id, status ] )
		).toEqual( [
			[ first.id, 'cancelled' ],
			[ sibling.id, 'confirmed' ],
		] );
		expect( replayed.payment_history ).toEqual( before.payment_history );
		expect( await taken( own.eventDateId ) ).toBe( 1 );

		// The buyer stays signed up while a ticket still admits them.
		expect(
			( await relationship( own.eventDateId, signup.email ) ).label
		).toBe( 'signed_up' );
		expect( ( await revokeTicket( sibling.id ) ).status ).toBe( 200 );
		expect(
			( await relationship( own.eventDateId, signup.email ) ).label
		).toBe( 'interested' );
		expect( await taken( own.eventDateId ) ).toBe( 0 );

		// Refunds, revocations and replays wrote nothing to the accounts.
		expect( await accounts() ).toEqual( accountsBefore );
		await api.delete( entryUrl, { headers: adminHeaders } );
	} );

	test( 'revocation is for administrators and existing, confirmed tickets', async () => {
		const own = await createEvent( {
			price: 15,
			activities: [ { name: 'Pottery', price: 5 } ],
		} );
		const signup = await buy( own, 1, {
			ticket_option_ids: [ own.optionIds.Pottery ],
		} );
		const ticketId = signup.tickets[ 0 ].id;
		const [ pottery ] = ( await ticketDetail( own.eventDateId, ticketId ) )
			.sessions;

		expect( ( await revokeTicket( ticketId, {} ) ).status ).toBe( 401 );
		expect( ( await revokeSession( pottery.id, {} ) ).status ).toBe( 401 );
		expect( ( await revokeTicket( 999999999 ) ).status ).toBe( 404 );
		expect( ( await revokeSession( 999999999 ) ).status ).toBe( 404 );

		// Once the ticket is revoked, its sessions have nothing to revoke.
		expect( ( await revokeTicket( ticketId ) ).status ).toBe( 200 );
		const late = await revokeSession( pottery.id );
		expect( late.status ).toBe( 409 );
		expect( late.body.code ).toBe( 'ticket_inactive' );
	} );

	for ( const outcome of [ 'failed', 'canceled' ] ) {
		test( `a ${ outcome } refund clears its pending amount and keeps an earlier completed one`, async () => {
			const own = await createEvent( { price: 15 } );
			const signup = await buy( own, 2 );
			const [ first, second ] = signup.tickets;
			await steer( { status: 'refunded' } );
			expect( ( await refund( first.id ) ).body.status ).toBe(
				'refunded'
			);

			// Mollie calls no webhook for a cancelled refund, so reading it
			// again is what settles it.
			await steer( { status: 'pending' } );
			const requested = await refund( second.id );
			expect(
				( await signupById( own.eventDateId, signup.id ) )
					.payment_history
			).toMatchObject( {
				refunded_amount: 15,
				pending_refund_amount: 15,
			} );
			expect(
				( await checkIn( own.eventDateId, second.id ) ).body.code
			).toBe( 'ticket_refund_pending' );

			await steer( { status: outcome } );
			expect( ( await refresh( requested.body.id ) ).status ).toBe(
				outcome
			);
			const after = await signupById( own.eventDateId, signup.id );
			expect( after.payment_history ).toMatchObject( {
				refunded_amount: 15,
				pending_refund_amount: 0,
				refund_state: 'partial',
			} );
			expect( after.tickets.map( ( t ) => t.status ) ).toEqual( [
				'confirmed',
				'confirmed',
			] );
			expect( await taken( own.eventDateId ) ).toBe( 2 );
			expect( ( await preview( second.id ) ).eligible ).toBe( true );
			expect(
				( await checkIn( own.eventDateId, second.id ) ).status
			).toBe( 200 );
		} );
	}

	test( 'deleting the provider transaction keeps the purchase, its refund and its ticket', async () => {
		const own = await createEvent( { price: 15 } );
		const signup = await buy( own, 1 );
		const ticketId = signup.tickets[ 0 ].id;
		await steer( { status: 'refunded' } );
		const refunded = await refund( ticketId );
		expect( refunded.body.status ).toBe( 'refunded' );
		expect(
			( await signupById( own.eventDateId, signup.id ) ).payment_history
				.refund_state
		).toBe( 'full' );

		const deleted = await api.delete(
			`/wp-json/fair-payments-connector/v1/transactions/${ signup.transaction_id }`,
			{ headers: adminHeaders }
		);
		expect( deleted.ok(), await deleted.text() ).toBeTruthy();

		const after = await signupById( own.eventDateId, signup.id );
		expect( after.status ).toBe( 'confirmed' );
		expect( after.tickets[ 0 ].status ).toBe( 'confirmed' );
		expect( after.payment_history.payments ).toHaveLength( 1 );
		expect( after.payment_history.payments[ 0 ] ).toMatchObject( {
			transaction_id: Number( signup.transaction_id ),
			allocated_amount: 15,
			transaction_missing: true,
		} );
		// What was paid can no longer be read, so it isn't called partial.
		expect( after.payment_history ).toMatchObject( {
			refunded_amount: 15,
			refund_state: null,
		} );
		expect( after.payment_history.refunds[ 0 ] ).toMatchObject( {
			id: refunded.body.id,
			status: 'refunded',
			amount: 15,
		} );
		expect( await taken( own.eventDateId ) ).toBe( 1 );
		expect( ( await revokeTicket( ticketId ) ).status ).toBe( 200 );
	} );

	test( 'a failed refund lifts the hold without releasing the ticket', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;

		await steer( { status: 'pending' } );
		const requested = await refund( ticketId );
		expect( requested.status ).toBe( 201 );

		await steer( { status: 'failed' } );
		const failed = await refresh( requested.body.id );
		expect( failed.status ).toBe( 'failed' );
		expect( failed.holds_admission ).toBe( false );

		const ticket = ( await signupById( event.eventDateId, signup.id ) )
			.tickets[ 0 ];
		expect( ticket.status ).toBe( 'confirmed' );
		expect( ticket.refund.status ).toBe( 'failed' );
		expect( ( await checkIn( event.eventDateId, ticketId ) ).status ).toBe(
			200
		);
	} );

	test( 'a refund Mollie refuses is not created and can be requested again', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;

		await steer( { create: 'reject' } );
		try {
			const refused = await refund( ticketId );
			expect( refused.status ).toBe( 201 );
			expect( refused.body.status ).toBe( 'not_created' );
			expect( refused.body.holds_admission ).toBe( false );
			expect( refused.body.error_code ).toBe( 'refund_request_failed' );
		} finally {
			await steer( { create: 'ok', status: 'pending' } );
		}

		expect( ( await preview( ticketId ) ).eligible ).toBe( true );
		const retried = await refund( ticketId );
		expect( retried.status ).toBe( 201 );
		expect( retried.body.status ).toBe( 'pending' );
	} );

	test( 'a lost answer keeps the hold and is found again, never sent twice', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;
		const createsBefore = ( await doubleState() ).creates;

		await steer( { create: 'uncertain', status: 'pending' } );
		let requested;
		try {
			requested = await refund( ticketId );
		} finally {
			await steer( { create: 'ok' } );
		}
		expect( requested.status ).toBe( 201 );
		expect( requested.body.status ).toBe( 'uncertain' );
		expect( requested.body.holds_admission ).toBe( true );

		expect( ( await refund( ticketId ) ).status ).toBe( 409 );
		expect( ( await checkIn( event.eventDateId, ticketId ) ).status ).toBe(
			409
		);

		const found = await refresh( requested.body.id );
		expect( found.status ).toBe( 'pending' );
		expect( found.error_code ).toBeNull();
		expect( ( await doubleState() ).creates ).toBe( createsBefore + 1 );

		await steer( { status: 'refunded' } );
		expect( ( await refresh( requested.body.id ) ).status ).toBe(
			'refunded'
		);
		const ticket = ( await signupById( event.eventDateId, signup.id ) )
			.tickets[ 0 ];
		expect( ticket.status ).toBe( 'confirmed' );
		expect( ticket.refund.status ).toBe( 'refunded' );
	} );

	test( 'a purchase deleted under a refund in progress is refused', async () => {
		const signup = await buy( event, 1 );
		await steer( { status: 'pending' } );
		const requested = await refund( signup.tickets[ 0 ].id );
		expect( requested.status ).toBe( 201 );

		const deleted = await api.delete( `${ GET_TICKETS }/${ signup.id }`, {
			headers: adminHeaders,
		} );
		expect( deleted.status() ).toBe( 409 );
		expect( ( await deleted.json() ).code ).toBe( 'refund_in_progress' );

		// Let the cleanup delete it.
		await steer( { status: 'failed' } );
		await refresh( requested.body.id );
	} );

	test( 'a purchase without recorded session amounts keeps paid extras out of reach', async () => {
		const withWorkshop = await createEvent( {
			price: 15,
			activityPrice: 5,
		} );
		const signup = await buy( withWorkshop, 1, {
			ticket_option_ids: [ withWorkshop.optionId ],
		} );
		const forget = await api.post(
			'/wp-json/fair-e2e/v1/ticket-refunds/forget-session-charges',
			{
				headers: adminHeaders,
				data: { transaction_id: Number( signup.transaction_id ) },
			}
		);
		expect( forget.ok(), await forget.text() ).toBeTruthy();

		const shown = await preview( signup.tickets[ 0 ].id );
		expect( shown.eligible ).toBe( false );
		expect( shown.reason ).toBe( 'paid_extras' );
		expect( shown.transaction.id ).toBe( Number( signup.transaction_id ) );
		expect( ( await refund( signup.tickets[ 0 ].id ) ).status ).toBe( 409 );

		// The session shows every booked session, refundable by none.
		const detail = await ticketDetail(
			withWorkshop.eventDateId,
			signup.tickets[ 0 ].id
		);
		expect( detail.sessions ).toHaveLength( 1 );
		expect( detail.sessions[ 0 ].refundable.eligible ).toBe( false );
		expect( detail.sessions[ 0 ].refundable.reason ).toBe(
			'session_amount_unknown'
		);
		expect(
			( await sessionRefund( detail.sessions[ 0 ].id ) ).status
		).toBe( 409 );
	} );

	test( 'a checked-in ticket is not refundable', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;
		expect( ( await checkIn( event.eventDateId, ticketId ) ).status ).toBe(
			200
		);

		expect( ( await preview( ticketId ) ).reason ).toBe( 'checked_in' );
		const refused = await refund( ticketId );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.data.reason ).toBe( 'checked_in' );
	} );

	test( 'a session refund holds its reservation, blocks a stale whole-ticket refund and then offers the rest', async () => {
		const sessions = await createEvent( {
			price: 70,
			activities: [
				{ name: 'Pottery', price: 30 },
				{ name: 'Dinner', price: 0 },
			],
		} );
		const signup = await buy( sessions, 2, {
			ticket_activities: [
				[ sessions.optionIds.Pottery, sessions.optionIds.Dinner ],
				[ sessions.optionIds.Pottery ],
			],
		} );
		const [ first, sibling ] = signup.tickets;
		let detail = await ticketDetail( sessions.eventDateId, first.id );
		const pottery = detail.sessions.find(
			( row ) => row.name === 'Pottery'
		);
		const dinner = detail.sessions.find( ( row ) => row.name === 'Dinner' );

		// Both sessions are listed; only the priced one can be refunded.
		expect( detail.sessions ).toHaveLength( 2 );
		expect( detail.purchaser.name ).toBe( 'Refund Buyer' );
		expect( pottery.refundable ).toMatchObject( {
			eligible: true,
			amount: '30.00',
			currency: 'EUR',
		} );
		expect( dinner.refundable.eligible ).toBe( false );
		expect( detail.refund ).toMatchObject( {
			eligible: true,
			amount: '100.00',
			refunded_amount: '0.00',
		} );

		// A stale amount is refused before anything is sent.
		const createsBefore = ( await doubleState() ).creates;
		const stale = await sessionRefund( pottery.id, {
			expected_amount: '25.00',
		} );
		expect( stale.status ).toBe( 409 );
		expect( stale.body.code ).toBe( 'refund_changed' );
		expect( stale.body.data.preview.amount ).toBe( '30.00' );
		expect( ( await doubleState() ).creates ).toBe( createsBefore );

		await steer( { status: 'pending' } );
		const requested = await sessionRefund( pottery.id, {
			expected_amount: '30.00',
		} );
		expect( requested.status, JSON.stringify( requested.body ) ).toBe(
			201
		);
		expect( requested.body ).toMatchObject( {
			scope: 'activity',
			activity_id: pottery.id,
			ticket_id: first.id,
			amount: 30,
			status: 'pending',
			holds_admission: false,
			holds_session: true,
		} );
		const sent = ( await doubleState() ).refunds.slice( -1 )[ 0 ];
		expect( sent.amount ).toEqual( { currency: 'EUR', value: '30.00' } );
		expect( sent.metadata.activity_id ).toBe( pottery.id );

		// Pending keeps the capacity and the ticket's admission; a repeated
		// or stale whole-ticket request sends nothing.
		expect( ( await sessionRefund( pottery.id ) ).status ).toBe( 409 );
		const whole = await refund( first.id );
		expect( whole.status ).toBe( 409 );
		expect( whole.body.data.reason ).toBe( 'session_refund_in_progress' );
		expect( ( await preview( first.id ) ).reason ).toBe(
			'session_refund_in_progress'
		);
		expect( ( await doubleState() ).creates ).toBe( createsBefore + 1 );
		detail = await ticketDetail( sessions.eventDateId, first.id );
		expect(
			detail.sessions.find( ( row ) => row.id === pottery.id ).status
		).toBe( 'confirmed' );
		let listed = await signupById( sessions.eventDateId, signup.id );
		expect( listed.tickets[ 0 ].refund ).toBeNull();
		expect( listed.tickets[ 0 ].confirmed_activity_ids ).toContain(
			sessions.optionIds.Pottery
		);

		// Another session of the ticket and the sibling keep their own state.
		expect(
			( await checkIn( sessions.eventDateId, sibling.id ) ).status
		).toBe( 200 );

		const early = await revokeSession( pottery.id );
		expect( early.status ).toBe( 409 );
		expect( early.body.code ).toBe( 'session_refund_pending' );
		const potteryPlaces = () =>
			sessionPlaces( sessions.optionIds.Pottery, sessions.eventDateId );
		expect( await potteryPlaces() ).toBe( 2 );

		// Completed: the money is returned and the session stays booked.
		await steer( { status: 'refunded' } );
		const done = await refresh( requested.body.id );
		expect( done.status ).toBe( 'refunded' );
		expect( ( await refresh( requested.body.id ) ).status ).toBe(
			'refunded'
		);
		detail = await ticketDetail( sessions.eventDateId, first.id );
		expect(
			detail.sessions.find( ( row ) => row.id === pottery.id )
		).toMatchObject( {
			status: 'confirmed',
			refund: { status: 'refunded' },
		} );
		expect( await potteryPlaces() ).toBe( 2 );
		expect(
			detail.sessions.find( ( row ) => row.id === dinner.id ).status
		).toBe( 'confirmed' );
		expect( detail.status ).toBe( 'confirmed' );
		listed = await signupById( sessions.eventDateId, signup.id );
		expect( listed.tickets[ 0 ].status ).toBe( 'confirmed' );
		expect( listed.tickets[ 0 ].refund ).toBeNull();
		expect( listed.tickets[ 0 ].confirmed_activity_ids ).toContain(
			sessions.optionIds.Pottery
		);

		// Revoking it releases that one place, once.
		for ( const changed of [ true, false ] ) {
			const released = await revokeSession( pottery.id );
			expect( released.status ).toBe( 200 );
			expect( released.body ).toEqual( {
				session_id: pottery.id,
				ticket_id: first.id,
				status: 'cancelled',
				changed,
			} );
		}
		expect( await potteryPlaces() ).toBe( 1 );
		await refresh( requested.body.id );
		await replayPayment( signup );
		expect( await potteryPlaces() ).toBe( 1 );
		detail = await ticketDetail( sessions.eventDateId, first.id );
		expect( detail.status ).toBe( 'confirmed' );
		expect(
			detail.sessions.find( ( row ) => row.id === pottery.id ).status
		).toBe( 'cancelled' );
		expect( listed.payment_history.refunded_amount ).toBe( 30 );
		expect( listed.payment_history.refunds[ 0 ] ).toMatchObject( {
			scope: 'activity',
			activity_name: 'Pottery',
			status: 'refunded',
		} );

		// The ticket now offers what is left, and refunds it as a whole.
		expect( detail.refund ).toMatchObject( {
			eligible: true,
			amount: '70.00',
			refunded_amount: '30.00',
		} );
		const staleWhole = await api.post(
			`/wp-json/fair-events/v1/tickets/${ first.id }/refund`,
			{ headers: adminHeaders, data: { expected_amount: '100.00' } }
		);
		expect( staleWhole.status() ).toBe( 409 );
		expect( ( await staleWhole.json() ).code ).toBe( 'refund_changed' );
		const final = await api.post(
			`/wp-json/fair-events/v1/tickets/${ first.id }/refund`,
			{ headers: adminHeaders, data: { expected_amount: '70.00' } }
		);
		expect( final.status() ).toBe( 201 );
		const finalBody = await final.json();
		expect( finalBody ).toMatchObject( { scope: 'ticket', amount: 70 } );
		expect( ( await refresh( finalBody.id ) ).status ).toBe( 'refunded' );
		listed = await signupById( sessions.eventDateId, signup.id );
		expect( listed.payment_history ).toMatchObject( {
			refunded_amount: 100,
			refund_state: 'partial',
		} );
		expect( listed.tickets.map( ( t ) => t.status ) ).toEqual( [
			'confirmed',
			'confirmed',
		] );
	} );

	test( 'several partial refunds that return the whole price keep admission until revocation', async () => {
		const sessions = await createEvent( {
			price: 70,
			activities: [ { name: 'Pottery', price: 30 } ],
		} );
		const signup = await buy( sessions, 1, {
			ticket_option_ids: [ sessions.optionIds.Pottery ],
		} );
		const ticketId = signup.tickets[ 0 ].id;
		const [ pottery ] = (
			await ticketDetail( sessions.eventDateId, ticketId )
		).sessions;
		const potteryPlaces = () =>
			sessionPlaces( sessions.optionIds.Pottery, sessions.eventDateId );

		await steer( { status: 'refunded' } );
		expect( ( await sessionRefund( pottery.id ) ).body.amount ).toBe( 30 );
		expect( ( await refund( ticketId ) ).body.amount ).toBe( 70 );

		const full = await signupById( sessions.eventDateId, signup.id );
		expect( full.payment_history ).toMatchObject( {
			paid_amount: 100,
			refunded_amount: 100,
			pending_refund_amount: 0,
			refund_state: 'full',
		} );
		expect( full.payment_history.payments[ 0 ].allocated_amount ).toBe(
			100
		);
		expect( full.tickets[ 0 ].status ).toBe( 'confirmed' );
		expect( await taken( sessions.eventDateId ) ).toBe( 1 );
		expect( await potteryPlaces() ).toBe( 1 );

		// Revoking the ticket releases its place and its session's.
		expect( ( await revokeTicket( ticketId ) ).status ).toBe( 200 );
		expect( await taken( sessions.eventDateId ) ).toBe( 0 );
		expect( await potteryPlaces() ).toBe( 0 );
	} );

	test( 'a failed session refund keeps the booking and the ticket offers the full amount again', async () => {
		const sessions = await createEvent( {
			price: 70,
			activities: [ { name: 'Pottery', price: 30 } ],
		} );
		const signup = await buy( sessions, 1, {
			ticket_option_ids: [ sessions.optionIds.Pottery ],
		} );
		const ticketId = signup.tickets[ 0 ].id;
		const detail = await ticketDetail( sessions.eventDateId, ticketId );
		const pottery = detail.sessions[ 0 ];

		await steer( { status: 'pending' } );
		const requested = await sessionRefund( pottery.id );
		expect( requested.status ).toBe( 201 );
		await steer( { status: 'failed' } );
		const failed = await refresh( requested.body.id );
		expect( failed.status ).toBe( 'failed' );

		const after = await ticketDetail( sessions.eventDateId, ticketId );
		expect( after.sessions[ 0 ].status ).toBe( 'confirmed' );
		expect( after.sessions[ 0 ].refund.status ).toBe( 'failed' );
		expect( after.sessions[ 0 ].refundable.eligible ).toBe( true );
		expect( after.refund ).toMatchObject( {
			eligible: true,
			amount: '100.00',
			refunded_amount: '0.00',
		} );
	} );

	test( 'concurrent session and whole-ticket refunds cannot both proceed', async () => {
		const sessions = await createEvent( {
			price: 70,
			activities: [ { name: 'Pottery', price: 30 } ],
		} );
		const signup = await buy( sessions, 1, {
			ticket_option_ids: [ sessions.optionIds.Pottery ],
		} );
		const ticketId = signup.tickets[ 0 ].id;
		const pottery = ( await ticketDetail( sessions.eventDateId, ticketId ) )
			.sessions[ 0 ];
		await steer( { status: 'pending' } );
		const createsBefore = ( await doubleState() ).creates;

		const results = await Promise.all( [
			sessionRefund( pottery.id ),
			refund( ticketId ),
			sessionRefund( pottery.id ),
		] );
		expect(
			results.filter( ( result ) => 201 === result.status )
		).toHaveLength( 1 );
		expect( ( await doubleState() ).creates ).toBe( createsBefore + 1 );

		// Release it for the cleanup.
		await steer( { status: 'failed' } );
		for ( const result of results ) {
			if ( 201 === result.status ) {
				await refresh( result.body.id );
			}
		}
	} );

	test( 'a session refund is isolated from the sessions of the same ticket and from other tickets', async () => {
		const sessions = await createEvent( {
			price: 20,
			activities: [
				{ name: 'Pottery', price: 30 },
				{ name: 'Weaving', price: 25 },
			],
		} );
		const signup = await buy( sessions, 2, {
			ticket_activities: [
				[ sessions.optionIds.Pottery, sessions.optionIds.Weaving ],
				[ sessions.optionIds.Pottery ],
			],
		} );
		const [ first, second ] = signup.tickets;
		const firstDetail = await ticketDetail(
			sessions.eventDateId,
			first.id
		);
		const secondDetail = await ticketDetail(
			sessions.eventDateId,
			second.id
		);
		const firstPottery = firstDetail.sessions.find(
			( s ) => 'Pottery' === s.name
		);
		const weaving = firstDetail.sessions.find(
			( s ) => 'Weaving' === s.name
		);
		const secondPottery = secondDetail.sessions[ 0 ];
		expect( firstPottery.id ).not.toBe( secondPottery.id );
		expect( weaving.refundable.amount ).toBe( '25.00' );

		await steer( { status: 'refunded' } );
		const done = await sessionRefund( firstPottery.id );
		expect( done.status ).toBe( 201 );
		expect( done.body.status ).toBe( 'refunded' );

		// Its siblings still have their own refunds.
		expect( ( await sessionPreview( weaving.id ) ).eligible ).toBe( true );
		expect( ( await sessionPreview( secondPottery.id ) ).eligible ).toBe(
			true
		);
		expect( ( await sessionPreview( firstPottery.id ) ).reason ).toBe(
			'session_already_refunded'
		);
		const second2 = await sessionRefund( secondPottery.id );
		expect( second2.status ).toBe( 201 );
		const third = await sessionRefund( weaving.id );
		expect( third.status ).toBe( 201 );

		// Everything on the first ticket is refunded: the remainder is the
		// ticket's own price.
		const after = await ticketDetail( sessions.eventDateId, first.id );
		expect( after.refund ).toMatchObject( {
			eligible: true,
			amount: '20.00',
			refunded_amount: '55.00',
		} );
	} );

	// A weekly series of three dates selling one multiple-instances type.
	async function createWorkshopSeries( label ) {
		const created = await createTicketedEvent(
			requestSender( api, adminHeaders ),
			{
				title: `${ label } ${ Date.now() } ${ Math.random() }`,
				date: {
					start_date: '2035-12-04',
					rrule: 'FREQ=WEEKLY;COUNT=3',
				},
				tickets: {
					types: [
						{
							name: 'Pick your workshops',
							capacity: 10,
							price: 10,
							recurrence_scope: 'multiple_instances',
							minimum_instances: 1,
						},
					],
				},
				track: {
					post: ( id ) => createdPostIds.push( id ),
					eventDate: ( id ) => createdEventDateIds.push( id ),
				},
			}
		);
		expect( created.occurrenceIds ).toHaveLength( 3 );
		return { ...created, ticketTypeId: created.typeIds[ 0 ] };
	}

	// The ticket a purchase holds on one of its dates.
	async function ticketOn( eventDateId, email ) {
		const signup = ( await list( eventDateId ) ).find(
			( row ) => row.email === email
		);
		return signup.tickets[ 0 ];
	}

	const datesOf = ( detail ) =>
		detail.occurrences.map( ( occurrence ) => occurrence.event_date_id );

	test( 'a multi-date ticket lists the workshop dates selected in its purchase, not others', async () => {
		const series = await createWorkshopSeries( 'Workshop dates' );
		const [ first, second, third ] = series.occurrenceIds;
		const email = `workshop-dates-${ Date.now() }@example.test`;
		await buy( series, 1, { event_date_ids: [ first, third ], email } );

		// Opening either ticket of the purchase shows both selected dates.
		for ( const opened of [ first, third ] ) {
			const ticket = await ticketOn( opened, email );
			const detail = await ticketDetail( opened, ticket.id );
			expect( datesOf( detail ) ).toEqual( [ first, third ] );
			expect( detail.occurrences[ 0 ] ).toMatchObject( {
				date: '2035-12-04',
				start_time: '10:00:00',
				end_time: '12:00:00',
			} );
			expect( detail.occurrences[ 1 ].date ).toBe( '2035-12-18' );
		}

		// A later purchase for the remaining date is a different purchase,
		// even under the same name.
		const later = await buy( series, 1, { event_date_ids: [ second ] } );
		const ticket = await ticketOn( first, email );
		expect( datesOf( await ticketDetail( first, ticket.id ) ) ).toEqual( [
			first,
			third,
		] );
		expect(
			datesOf( await ticketDetail( second, later.tickets[ 0 ].id ) )
		).toEqual( [ second ] );

		// Another event's date doesn't expose the ticket or its dates.
		const elsewhere = await api.get(
			`${ GET_TICKETS }/${ event.eventDateId }/tickets/${ ticket.id }`,
			{ headers: adminHeaders }
		);
		expect( elsewhere.status() ).toBe( 404 );
	} );

	test( 'a single-date ticket has no workshop dates, and an older purchase shows its own date', async () => {
		const plain = await buy( event, 1 );
		const plainDetail = await ticketDetail(
			event.eventDateId,
			plain.tickets[ 0 ].id
		);
		expect( plainDetail.occurrences ).toEqual( [] );

		const series = await createWorkshopSeries( 'Older workshop booking' );
		const [ first, , third ] = series.occurrenceIds;
		const email = `workshop-older-${ Date.now() }@example.test`;
		const signup = await buy( series, 1, {
			event_date_ids: [ first, third ],
			email,
		} );

		// A purchase made before payment links were recorded.
		await promisify( execFile )(
			'npx',
			[
				'wp-env',
				'run',
				'tests-cli',
				'wp',
				'eval',
				`global $wpdb; $wpdb->delete( \\FairEvents\\Models\\SignupPaymentLink::table(), array( 'signup_id' => ${ Number(
					signup.id
				) } ) );`,
			],
			{ cwd: new URL( '../../../../', import.meta.url ) }
		);

		const detail = await ticketDetail( first, signup.tickets[ 0 ].id );
		expect( datesOf( detail ) ).toEqual( [ first ] );
	} );

	test( 'ticket session end times come from the one linked schedule item', async () => {
		const day = '2035-12-01';
		const names = [
			'Same day',
			'Overnight',
			'Empty end',
			'Zero end',
			'Unlinked',
			'Shared one',
			'Shared two',
		];
		const target = await createEvent( {
			price: 15,
			activities: names.map( ( name ) => ( { name, price: 0 } ) ),
		} );
		const { eventDateId, optionIds } = target;
		const signup = await buy( target, 1, {
			ticket_option_ids: names.map( ( name ) => optionIds[ name ] ),
		} );
		const ticketId = signup.tickets[ 0 ].id;

		const sessionTimes = ( action, data ) =>
			runScriptAsync( 'ticket-session-times.php', 'E2E_SESSION_TIMES', [
				action,
				JSON.stringify( { eventDateId, ...data } ),
			] );
		const item = ( name, start, end ) => ( {
			optionId: optionIds[ name ],
			title: name,
			start,
			end,
		} );
		const timesByName = ( sessions ) =>
			Object.fromEntries(
				sessions.map( ( { name, start, end } ) => [
					name,
					{ start, end },
				] )
			);

		// Scheduled after the booking: an existing ticket shows the times too.
		const seeded = await sessionTimes( 'seed', {
			items: [
				item( 'Same day', `${ day } 10:00:00`, `${ day } 11:30:00` ),
				item( 'Overnight', `${ day } 22:00:00`, '2035-12-02 01:00:00' ),
				item( 'Empty end', `${ day } 12:00:00`, '' ),
				item( 'Zero end', `${ day } 13:00:00`, '0000-00-00 00:00:00' ),
				item( 'Shared one', `${ day } 14:00:00`, `${ day } 15:00:00` ),
				item( 'Shared two', `${ day } 16:00:00`, `${ day } 17:00:00` ),
			],
		} );
		expect( seeded.ids.every( Boolean ) ).toBe( true );

		const expected = {
			'Same day': {
				start: `${ day } 10:00:00`,
				end: `${ day } 11:30:00`,
			},
			Overnight: {
				start: `${ day } 22:00:00`,
				end: '2035-12-02 01:00:00',
			},
			'Empty end': { start: `${ day } 12:00:00`, end: null },
			'Zero end': { start: `${ day } 13:00:00`, end: null },
			Unlinked: { start: null, end: null },
			'Shared one': {
				start: `${ day } 14:00:00`,
				end: `${ day } 15:00:00`,
			},
			'Shared two': {
				start: `${ day } 16:00:00`,
				end: `${ day } 17:00:00`,
			},
		};
		const detail = await ticketDetail( eventDateId, ticketId );
		expect( timesByName( detail.sessions ) ).toEqual( expected );

		// The table can't store an empty string as an end, or two items for
		// one option, so the fixture supplies those rows while reading.
		const read = await sessionTimes( 'read', {
			ticketId,
			emptyEndOptionId: optionIds[ 'Empty end' ],
			sharedOptionIds: [
				optionIds[ 'Shared one' ],
				optionIds[ 'Shared two' ],
			],
		} );
		expect( read.status ).toBe( 200 );
		expect( timesByName( read.sessions ) ).toEqual( {
			...expected,
			'Shared one': { start: null, end: null },
			'Shared two': { start: null, end: null },
		} );
	} );

	test( 'only administrators open a ticket or refund a session, and only through its own event', async () => {
		const sessions = await createEvent( {
			price: 10,
			activities: [ { name: 'Pottery', price: 5 } ],
		} );
		const signup = await buy( sessions, 1, {
			ticket_option_ids: [ sessions.optionIds.Pottery ],
		} );
		const ticketId = signup.tickets[ 0 ].id;
		const pottery = ( await ticketDetail( sessions.eventDateId, ticketId ) )
			.sessions[ 0 ];
		const anonymous = await request.newContext( { baseURL: BASE_URL } );

		for ( const res of [
			await anonymous.get(
				`${ GET_TICKETS }/${ sessions.eventDateId }/tickets/${ ticketId }`
			),
			await anonymous.get(
				`/wp-json/fair-events/v1/ticket-sessions/${ pottery.id }/refund`
			),
			await anonymous.post(
				`/wp-json/fair-events/v1/ticket-sessions/${ pottery.id }/refund`
			),
		] ) {
			expect( res.status() ).toBe( 401 );
		}
		await anonymous.dispose();

		// Another event's date doesn't expose the ticket.
		const other = await api.get(
			`${ GET_TICKETS }/${ event.eventDateId }/tickets/${ ticketId }`,
			{ headers: adminHeaders }
		);
		expect( other.status() ).toBe( 404 );
		const missing = await api.get(
			'/wp-json/fair-events/v1/ticket-sessions/999999999/refund',
			{ headers: adminHeaders }
		);
		expect( missing.status() ).toBe( 404 );
	} );

	// Purchases started through the Connector are finished and refunded by
	// Fair Events once it is gone, on the same records (#2739).
	test( 'tickets bought through the Connector are refunded after it is deactivated', async () => {
		test.setTimeout( 180 * 1000 );
		const own = await createEvent( { price: 15 } );
		const paid = await buy( own, 1 );

		const email = `refunds-pending-${ Date.now() }@example.test`;
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const checkout = await visitor.post( GET_TICKETS, {
			data: {
				event_date_id: own.eventDateId,
				ticket_type_id: own.ticketTypeId,
				name: 'Pending Buyer',
				email,
				quantity: 1,
				_honeypot: '',
			},
		} );
		expect( checkout.ok(), await checkout.text() ).toBeTruthy();
		const { transaction_id: pendingId } = await checkout.json();
		await visitor.dispose();

		await takeMollieRequests( api );
		const [ stored ] = await storedTransactions( [ pendingId ] );
		expect( stored.status ).toBe( 'pending_payment' );
		try {
			await setConnector( false );
			expect(
				( await notify( api, stored.mollie_payment_id ) ).status()
			).toBe( 200 );
			const pending = ( await list( own.eventDateId ) ).find(
				( row ) => row.email === email
			);
			expect( pending.status ).toBe( 'confirmed' );

			// An answer lost on the way is found by its operation.
			await steer( { status: 'pending', create: 'uncertain' } );
			const lost = await refund( paid.tickets[ 0 ].id );
			expect( lost.body.status, JSON.stringify( lost.body ) ).toBe(
				'uncertain'
			);
			expect( lost.body.holds_admission ).toBe( true );
			await steer( { create: 'ok' } );
			const found = await refresh( lost.body.id );
			expect( found.status ).toBe( 'pending' );

			// Without both refund scopes nothing is sent.
			await steer( { scopes: 'write_only' } );
			const refused = await preview( pending.tickets[ 0 ].id );
			expect( refused.reason ).toBe( 'reauthorization_required' );
			expect( refused.message ).toContain( 'reconnect Mollie' );
			expect( refused.message ).not.toContain( 'Connector' );
			await steer( { scopes: 'granted' } );

			const requested = await refund( pending.tickets[ 0 ].id );
			expect( requested.status, JSON.stringify( requested.body ) ).toBe(
				201
			);
			await steer( { status: 'refunded' } );

			const operations = [];
			for ( const [ purchase, refundId ] of [
				[ paid, lost.body.id ],
				[ pending, requested.body.id ],
			] ) {
				expect( ( await refresh( refundId ) ).status ).toBe(
					'refunded'
				);
				const listed = await signupById( own.eventDateId, purchase.id );
				expect( listed.tickets[ 0 ].status ).toBe( 'confirmed' );
				expect( listed.payment_history.refunded_amount ).toBe( 15 );
				expect( listed.payment_history.refunds[ 0 ] ).toMatchObject( {
					transaction_id: Number( purchase.transaction_id ),
					status: 'refunded',
					amount: 15,
				} );
				const sent = ( await doubleState() ).refunds.find(
					( row ) =>
						row.metadata.ticket_id === purchase.tickets[ 0 ].id
				);
				operations.push( sent.metadata.operation_id );
			}

			// Revoking works without the Connector and asks Mollie nothing.
			expect(
				( await revokeTicket( paid.tickets[ 0 ].id ) ).body.status
			).toBe( 'cancelled' );

			const requests = await takeMollieRequests( api );
			expect(
				requests
					.filter( ( { method } ) => 'POST' === method )
					.map( ( sent ) => sent.idempotency_key )
			).toEqual( operations );
			for ( const sent of requests ) {
				expect( sent.testmode, sent.path ).toBe( true );
			}
		} finally {
			await setConnector( true );
			await steer( {
				scopes: 'granted',
				create: 'ok',
				status: 'pending',
			} );
		}
	} );

	test( 'an unknown ticket is not found', async () => {
		const res = await api.get(
			'/wp-json/fair-events/v1/tickets/999999999/refund',
			{ headers: adminHeaders }
		);
		expect( res.status() ).toBe( 404 );
	} );
} );
