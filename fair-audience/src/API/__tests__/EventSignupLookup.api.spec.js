/**
 * Playwright API tests for the event, occurrence and participant lookup the
 * three signup actions share (#2772): create (POST event-signup),
 * add-activities (POST event-signup/add-activities) and cancel (DELETE
 * event-signup).
 *
 * The admin account is linked to participant A, so an authenticated request
 * without a token acts on A. Participant tokens from the test-only
 * fair-e2e/v1 route identify other participants. Ticketless admissions are
 * written by the test-only legacy-admission route; a signup through the
 * create action is ticket-backed (#2251).
 */

import { test, expect, request } from '@playwright/test';
import {
	BASE_URL,
	EVENT_SIGNUP,
	authHeaders,
	createAdminParticipant,
	createTicketedEvent,
} from './support/signup-fixtures.js';

const ADD_ACTIVITIES = `${ EVENT_SIGNUP }/add-activities`;
const INVALID_TOKEN = 'not-a-valid-participant-token';
const MISSING_EVENT_ID = 2147480000;

test.describe
	.serial( 'Signup actions share event, occurrence and participant lookup', () => {
	let api;
	let participantA;
	const participantIds = [];
	const eventIds = [];
	const eventDateIds = [];
	let ordinaryPostId;

	async function createParticipant( name ) {
		const res = await api.post( '/wp-json/fair-audience/v1/participants', {
			headers: authHeaders,
			data: {
				name,
				email: `signup-lookup-${ Date.now() }-${ Math.floor(
					Math.random() * 1e6
				) }@example.test`,
			},
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		const id = ( await res.json() ).id;
		participantIds.push( id );
		return id;
	}

	async function tokenFor( participantId, eventDateId ) {
		const res = await api.post(
			'/wp-json/fair-e2e/v1/event-signup/participant-token',
			{
				headers: authHeaders,
				data: {
					participant_id: participantId,
					event_date_id: eventDateId,
				},
			}
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
		return ( await res.json() ).token;
	}

	// A published event with one free activity; a series when given an rrule.
	async function createEvent( title, rrule ) {
		const event = await createTicketedEvent( api, {
			title: `${ title } ${ Date.now() }`,
			activities: [ { name: 'Workshop', price: 0 } ],
			rrule,
		} );
		eventIds.push( event.eventId );
		eventDateIds.push( ...event.occurrenceIds );
		return { ...event, workshopId: event.optionIds.Workshop };
	}

	// Ticketless admissions, as an older release or an organizer left them.
	// The participants batch route now records tickets, so the test-only
	// route writes the relationship row directly.
	async function admit( eventDateId, ids ) {
		for ( const participantId of ids ) {
			const res = await api.post(
				'/wp-json/fair-e2e/v1/ticket-capacity/legacy-admission',
				{
					headers: authHeaders,
					data: {
						event_date_id: eventDateId,
						participant_id: participantId,
					},
				}
			);
			expect( res.ok(), await res.text() ).toBeTruthy();
		}
	}

	async function row( eventDateId, participantId ) {
		const res = await api.get(
			`/wp-json/fair-audience/v1/event-dates/${ eventDateId }/participants`,
			{ headers: authHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() ).find(
			( p ) => Number( p.participant_id ) === participantId
		);
	}

	async function activityIds( eventDateId, participantId ) {
		return ( await row( eventDateId, participantId ) )?.ticket_option_ids;
	}

	// The three actions, each sent as the signed-in admin.
	const actions = {
		create: ( data ) =>
			api.post( EVENT_SIGNUP, { headers: authHeaders, data } ),
		addActivities: ( data ) =>
			api.post( ADD_ACTIVITIES, { headers: authHeaders, data } ),
		cancel: ( data ) =>
			api.delete( EVENT_SIGNUP, { headers: authHeaders, data } ),
	};

	async function send( action, data ) {
		const res = await actions[ action ]( data );
		return { status: res.status(), body: await res.json() };
	}

	function expectOk( result ) {
		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
	}

	function expectError( result, status, code ) {
		expect( result.status, JSON.stringify( result.body ) ).toBe( status );
		expect( result.body.code ).toBe( code );
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		participantA = await createAdminParticipant(
			api,
			'Signup Lookup Account',
			'signup-lookup-account'
		);
		participantIds.push( participantA );
	} );

	test.afterAll( async () => {
		for ( const eventDateId of eventDateIds ) {
			const res = await api.get(
				`/wp-json/fair-events/v1/get-tickets?event_date=${ eventDateId }`,
				{ headers: authHeaders }
			);
			const signups = res.ok() ? await res.json() : [];
			for ( const signup of signups ) {
				if (
					participantIds.includes( Number( signup.participant_id ) )
				) {
					await api.delete(
						`/wp-json/fair-events/v1/get-tickets/${ signup.id }`,
						{ headers: authHeaders }
					);
				}
			}
		}
		for ( const id of participantIds ) {
			await api.delete(
				`/wp-json/fair-audience/v1/participants/${ id }`,
				{
					headers: authHeaders,
				}
			);
		}
		for ( const id of eventIds ) {
			await api.delete( `/wp-json/wp/v2/fair_event/${ id }`, {
				headers: authHeaders,
				params: { force: 'true' },
			} );
		}
		if ( ordinaryPostId ) {
			await api.delete( `/wp-json/wp/v2/posts/${ ordinaryPostId }`, {
				headers: authHeaders,
				params: { force: 'true' },
			} );
		}
		await api.dispose();
	} );

	test( 'each action targets an explicit occurrence or defaults to the primary date', async () => {
		const series = await createEvent(
			'Signup lookup series',
			'FREQ=WEEKLY;COUNT=3'
		);
		const primary = series.eventDateId;
		const generated = series.occurrenceIds.find( ( id ) => id !== primary );
		expect( generated, 'a generated occurrence' ).toBeTruthy();
		await admit( primary, [ participantA ] );
		await admit( generated, [ participantA ] );

		// Add activities: explicit occurrence, then the default.
		expectOk(
			await send( 'addActivities', {
				event_id: series.eventId,
				event_date_id: generated,
				ticket_option_ids: [ series.workshopId ],
			} )
		);
		expect( await activityIds( generated, participantA ) ).toContain(
			series.workshopId
		);
		expect( await activityIds( primary, participantA ) ).not.toContain(
			series.workshopId
		);
		expectOk(
			await send( 'addActivities', {
				event_id: series.eventId,
				ticket_option_ids: [ series.workshopId ],
			} )
		);
		expect( await activityIds( primary, participantA ) ).toContain(
			series.workshopId
		);

		// Cancel: explicit occurrence, then the default.
		expectOk(
			await send( 'cancel', {
				event_id: series.eventId,
				event_date_id: generated,
			} )
		);
		expect( await row( generated, participantA ) ).toBeUndefined();
		expect( await row( primary, participantA ) ).toBeTruthy();
		expectOk( await send( 'cancel', { event_id: series.eventId } ) );
		expect( await row( primary, participantA ) ).toBeUndefined();

		// Create: explicit occurrence, then the default.
		const explicit = await send( 'create', {
			event_id: series.eventId,
			event_date_id: generated,
		} );
		expectOk( explicit );
		expect( explicit.body.status ).toBe( 'signed_up' );
		expect( ( await row( generated, participantA ) )?.label ).toBe(
			'signed_up'
		);
		expect( await row( primary, participantA ) ).toBeUndefined();
		const omitted = await send( 'create', { event_id: series.eventId } );
		expectOk( omitted );
		expect( omitted.body.status ).toBe( 'signed_up' );
		expect( ( await row( primary, participantA ) )?.label ).toBe(
			'signed_up'
		);
	} );

	test( 'add-activities: a token takes precedence over the signed-in account', async () => {
		const event = await createEvent( 'Signup lookup add activities' );
		const participantB = await createParticipant( 'Signup Lookup Token' );
		await admit( event.eventDateId, [ participantA, participantB ] );
		const data = {
			event_id: event.eventId,
			ticket_option_ids: [ event.workshopId ],
		};

		expectError(
			await send( 'addActivities', {
				...data,
				participant_token: INVALID_TOKEN,
			} ),
			400,
			'no_participant'
		);
		expect(
			await activityIds( event.eventDateId, participantA )
		).not.toContain( event.workshopId );
		expect(
			await activityIds( event.eventDateId, participantB )
		).not.toContain( event.workshopId );

		expectOk(
			await send( 'addActivities', {
				...data,
				participant_token: await tokenFor(
					participantB,
					event.eventDateId
				),
			} )
		);
		expect(
			await activityIds( event.eventDateId, participantB )
		).toContain( event.workshopId );
		expect(
			await activityIds( event.eventDateId, participantA )
		).not.toContain( event.workshopId );

		expectOk( await send( 'addActivities', data ) );
		expect(
			await activityIds( event.eventDateId, participantA )
		).toContain( event.workshopId );
	} );

	test( 'cancel: a token takes precedence over the signed-in account', async () => {
		const event = await createEvent( 'Signup lookup cancel' );
		const participantB = await createParticipant( 'Signup Lookup Token' );
		await admit( event.eventDateId, [ participantA, participantB ] );
		const data = { event_id: event.eventId };

		expectError(
			await send( 'cancel', {
				...data,
				participant_token: INVALID_TOKEN,
			} ),
			400,
			'no_participant'
		);
		expect( await row( event.eventDateId, participantA ) ).toBeTruthy();
		expect( await row( event.eventDateId, participantB ) ).toBeTruthy();

		expectOk(
			await send( 'cancel', {
				...data,
				participant_token: await tokenFor(
					participantB,
					event.eventDateId
				),
			} )
		);
		expect( await row( event.eventDateId, participantB ) ).toBeUndefined();
		expect( await row( event.eventDateId, participantA ) ).toBeTruthy();

		expectOk( await send( 'cancel', data ) );
		expect( await row( event.eventDateId, participantA ) ).toBeUndefined();
	} );

	test( 'create: a token takes precedence over the signed-in account', async () => {
		const event = await createEvent( 'Signup lookup create' );
		const participantB = await createParticipant( 'Signup Lookup Token' );
		const data = { event_id: event.eventId };

		expectError(
			await send( 'create', {
				...data,
				participant_token: INVALID_TOKEN,
			} ),
			400,
			'no_participant'
		);
		expect( await row( event.eventDateId, participantA ) ).toBeUndefined();
		expect( await row( event.eventDateId, participantB ) ).toBeUndefined();

		expectOk(
			await send( 'create', {
				...data,
				participant_token: await tokenFor(
					participantB,
					event.eventDateId
				),
			} )
		);
		expect( ( await row( event.eventDateId, participantB ) )?.label ).toBe(
			'signed_up'
		);
		expect( await row( event.eventDateId, participantA ) ).toBeUndefined();

		expectOk( await send( 'create', data ) );
		expect( ( await row( event.eventDateId, participantA ) )?.label ).toBe(
			'signed_up'
		);
	} );

	test( 'every action rejects a missing event or an ordinary post before the participant', async () => {
		const postRes = await api.post( '/wp-json/wp/v2/posts', {
			headers: authHeaders,
			data: { title: `Not an event ${ Date.now() }`, status: 'publish' },
		} );
		expect( postRes.ok(), await postRes.text() ).toBeTruthy();
		ordinaryPostId = ( await postRes.json() ).id;

		for ( const action of Object.keys( actions ) ) {
			for ( const eventId of [ MISSING_EVENT_ID, ordinaryPostId ] ) {
				for ( const token of [ undefined, INVALID_TOKEN ] ) {
					const result = await send( action, {
						event_id: eventId,
						ticket_option_ids: [ 1 ],
						...( token ? { participant_token: token } : {} ),
					} );
					expect(
						result.status,
						`${ action } on ${ eventId } with token ${ token }: ${ JSON.stringify(
							result.body
						) }`
					).toBe( 404 );
					expect( result.body.code ).toBe( 'invalid_event' );
				}
			}
		}
	} );

	test( 'each action keeps its own eligibility checks', async () => {
		const event = await createEvent( 'Signup lookup eligibility' );
		const ticketless = await createParticipant(
			'Signup Lookup Ticketless'
		);
		const unadmitted = await createParticipant(
			'Signup Lookup Unadmitted'
		);
		await admit( event.eventDateId, [ ticketless ] );

		// The create action records a ticket-backed admission for A.
		expectOk( await send( 'create', { event_id: event.eventId } ) );
		expect( ( await row( event.eventDateId, participantA ) )?.label ).toBe(
			'signed_up'
		);

		// Ticketless admission: cancelled.
		expectOk(
			await send( 'cancel', {
				event_id: event.eventId,
				participant_token: await tokenFor(
					ticketless,
					event.eventDateId
				),
			} )
		);
		expect( await row( event.eventDateId, ticketless ) ).toBeUndefined();

		// Ticket-backed admission: refused and kept.
		expectError(
			await send( 'cancel', { event_id: event.eventId } ),
			409,
			'signup_has_tickets'
		);
		expect( ( await row( event.eventDateId, participantA ) )?.label ).toBe(
			'signed_up'
		);

		// No admission: activities refused, nothing recorded.
		expectError(
			await send( 'addActivities', {
				event_id: event.eventId,
				ticket_option_ids: [ event.workshopId ],
				participant_token: await tokenFor(
					unadmitted,
					event.eventDateId
				),
			} ),
			400,
			'not_signed_up'
		);
		expect( await row( event.eventDateId, unadmitted ) ).toBeUndefined();
	} );
} );
