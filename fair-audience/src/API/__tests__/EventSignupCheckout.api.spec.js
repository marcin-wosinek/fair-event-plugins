/**
 * Checkout initiation shared by Fair Audience's paid signup paths (#2515):
 * single- and multi-occurrence signups, paid activity add-ons, series
 * upgrades and payment retries all open checkout the same way and answer
 * with the same payment_required response.
 *
 * Purchases go through the public routes against the Mollie double, which
 * returns the redirect URL it was given as the checkout link, so the signed
 * return link can be read straight from `checkout_url`. Payment
 * notifications, step faults and the purchase state come from the
 * payment-lifecycle.php WP-CLI fixture (see AudienceLifecycleCutover).
 */

import { test, expect, request } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
const EVENT_SIGNUP = '/wp-json/fair-audience/v1/event-signup';
const ADD_ACTIVITIES = `${ EVENT_SIGNUP }/add-activities`;

const authHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const cents = ( amount ) => Math.round( Number( amount ) * 100 );

// Fixtures run without blocking the event loop, so idle keep-alive
// connections aren't closed unnoticed between requests.
async function wp( ...args ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[ 'wp-env', 'run', 'tests-cli', 'wp', ...args ],
		{ cwd: new URL( '../../../../', import.meta.url ), encoding: 'utf8' }
	);
	return stdout;
}

async function lifecycle( action, data = {} ) {
	const stdout = await wp(
		'eval-file',
		'wp-content/mu-plugins/scripts/payment-lifecycle.php',
		action,
		JSON.stringify( data )
	);
	const match = stdout.match( /E2E_PAYMENT_LIFECYCLE:(\{.*\})/ );
	if ( ! match ) {
		throw new Error(
			`Expected E2E_PAYMENT_LIFECYCLE output, got:\n${ stdout }`
		);
	}
	return JSON.parse( match[ 1 ] );
}

// Whether the return link's signature is the one issued for this
// transaction and buyer.
async function signatureValid( signature, transactionId, participantId ) {
	const stdout = await wp(
		'eval',
		`echo 'E2E_SIG:' . ( \\FairAudience\\Services\\TransactionAccessToken::verify( ${ JSON.stringify(
			String( signature )
		) }, ${ Number( transactionId ) }, ${ Number(
			participantId
		) } ) ? 'valid' : 'invalid' );`
	);
	return /E2E_SIG:valid/.test( stdout );
}

test.describe.serial( 'Fair Audience checkout initiation', () => {
	// Every check drives the site through WP-CLI calls that take seconds.
	test.describe.configure( { timeout: 180 * 1000 } );

	let api;
	let participantId;
	const createdPostIds = [];
	const transactionIds = [];

	async function createEvent( { ticketTypes = [], activities = [], rrule } ) {
		const title = `Checkout initiation ${ Date.now() } ${ Math.random() }`;
		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: authHeaders,
			data: { title, status: 'publish' },
		} );
		expect( postRes.ok() ).toBeTruthy();
		const post = await postRes.json();
		createdPostIds.push( post.id );

		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: authHeaders,
			data: {
				title,
				link_type: 'post',
				start_date: '2035-12-01',
				start_time: '10:00:00',
				end_date: '2035-12-01',
				end_time: '12:00:00',
				...( rrule ? { rrule } : {} ),
			},
		} );
		const edBody = await edRes.json();
		expect( edRes.ok(), JSON.stringify( edBody ) ).toBeTruthy();
		const eventDateId = edBody.id;

		const linkRes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{ headers: authHeaders, data: { event_id: post.id } }
		);
		expect( linkRes.ok() ).toBeTruthy();

		const ticketsRes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			{
				headers: authHeaders,
				data: {
					capacity: null,
					ticket_types: ticketTypes.map( ( type ) => ( {
						name: type.name,
						capacity: null,
						minimum_activities: 0,
						disable_at: null,
						recurrence_scope: type.scope || 'single_instance',
						minimum_instances: 1,
						group_ids: [],
					} ) ),
					sale_periods: ticketTypes.length
						? [
								{
									name: 'Always on',
									sale_start: '2020-01-01 00:00:00',
									sale_end: '2099-01-01 00:00:00',
								},
							]
						: [],
					prices: ticketTypes.map( ( type, index ) => ( {
						ticket_type_index: index,
						sale_period_index: 0,
						price: type.price,
					} ) ),
					options: activities.map( ( activity ) => ( {
						name: activity.name,
						price: activity.price,
						capacity: null,
					} ) ),
					settings: {},
				},
			}
		);
		const ticketsBody = await ticketsRes.json();
		expect( ticketsRes.ok(), JSON.stringify( ticketsBody ) ).toBeTruthy();

		const optionIds = {};
		for ( const option of ticketsBody.options || [] ) {
			optionIds[ option.name ] = option.id;
		}
		return {
			eventId: post.id,
			link: post.link,
			eventDateId,
			occurrenceIds: [
				eventDateId,
				...( edBody.generated_occurrences || [] ).map( ( o ) => o.id ),
			].sort( ( a, b ) => a - b ),
			typeIds: ( ticketsBody.ticket_types || [] ).map(
				( type ) => type.id
			),
			optionIds,
		};
	}

	async function post( path, data ) {
		const res = await api.post( path, { headers: authHeaders, data } );
		const body = await res.json();
		return { status: res.status(), body, headers: res.headersArray() };
	}

	// A request that sends the buyer to pay; its attempt is tracked.
	async function startPayment( path, data ) {
		const result = await post( path, data );
		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
		expect( result.body.status ).toBe( 'payment_required' );
		transactionIds.push( Number( result.body.transaction_id ) );
		return result;
	}

	// The payment_required response every paid path answers with, sending
	// the buyer back to the event with a link signed for this attempt.
	async function expectCheckout( body, event, amount, currency ) {
		expect( body ).toEqual( {
			success: true,
			status: 'payment_required',
			message: expect.any( String ),
			checkout_url: expect.any( String ),
			transaction_id: expect.any( Number ),
			amount: expect.anything(),
			currency,
		} );
		expect( cents( body.amount ) ).toBe( cents( amount ) );

		const back = new URL( body.checkout_url );
		const eventLink = new URL( event.link );
		expect( back.origin + back.pathname ).toBe(
			eventLink.origin + eventLink.pathname
		);
		for ( const [ key, value ] of eventLink.searchParams ) {
			expect( back.searchParams.get( key ) ).toBe( value );
		}
		expect( back.searchParams.get( 'fair_payment_callback' ) ).toBe(
			'true'
		);
		expect( back.searchParams.get( 'fair_signup_tx' ) ).toBe(
			String( body.transaction_id )
		);
		expect(
			await signatureValid(
				back.searchParams.get( 'fst_sig' ),
				body.transaction_id,
				participantId
			)
		).toBe( true );
	}

	const state = () => lifecycle( 'state', { transactionIds } );
	const settle = ( transactionId, status ) =>
		lifecycle( 'settle', { transactionId, status } );
	const linksOf = ( current, transactionId ) =>
		current.transactions[ transactionId ].links;
	const purchaseOf = ( current, transactionId ) =>
		current.purchases[ linksOf( current, transactionId )[ 0 ].signup_id ];
	const activityStatuses = ( purchase ) =>
		Object.fromEntries(
			purchase.activities.map( ( row ) => [
				Number( row.ticket_option_id ),
				row.status,
			] )
		);

	let currency;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		const meRes = await api.get( '/wp-json/wp/v2/users/me', {
			headers: authHeaders,
		} );
		expect( meRes.ok() ).toBeTruthy();
		const participantRes = await api.post(
			'/wp-json/fair-audience/v1/participants',
			{
				headers: authHeaders,
				data: {
					name: 'Checkout Tester',
					email: `checkout-initiation-${ Date.now() }@example.test`,
					wp_user_id: ( await meRes.json() ).id,
				},
			}
		);
		expect(
			participantRes.ok(),
			'admin must not be pre-linked to a participant'
		).toBeTruthy();
		participantId = ( await participantRes.json() ).id;

		await lifecycle( 'clear' );
		await lifecycle( 'faults' );
	} );

	test.afterAll( async () => {
		await lifecycle( 'faults' );
		await wp( 'option', 'delete', 'fair_e2e_mollie_disconnected' ).catch(
			() => {}
		);
		await lifecycle( 'restore' );
		await lifecycle( 'cleanup', { signupIds: [], transactionIds } );
		if ( participantId ) {
			await api.delete(
				`/wp-json/fair-audience/v1/participants/${ participantId }`,
				{ headers: authHeaders }
			);
		}
		for ( const postId of createdPostIds ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{ headers: authHeaders }
			);
		}
		await api.dispose();
	} );

	let single;
	let ticketPurchaseTx;

	test( 'a single-occurrence paid signup opens checkout for its purchase', async () => {
		single = await createEvent( {
			ticketTypes: [ { name: 'Entry', price: 8 } ],
			activities: [
				{ name: 'Lunch', price: 6 },
				{ name: 'Workshop', price: 5 },
				{ name: 'Tour', price: 7 },
			],
		} );

		const { body } = await startPayment( EVENT_SIGNUP, {
			event_id: single.eventId,
			event_date_id: single.eventDateId,
			ticket_type_id: single.typeIds[ 0 ],
		} );
		ticketPurchaseTx = body.transaction_id;

		const current = await state();
		currency = current.transactions[ ticketPurchaseTx ].currency;
		await expectCheckout( body, single, 8, currency );

		expect( linksOf( current, ticketPurchaseTx ) ).toEqual( [
			expect.objectContaining( {
				role: 'charge',
				allocated_amount: '8.00',
			} ),
		] );
		const purchase = purchaseOf( current, ticketPurchaseTx );
		expect( Number( purchase.purchase.participant_id ) ).toBe(
			participantId
		);
		expect( Number( purchase.purchase.event_date_id ) ).toBe(
			single.eventDateId
		);
		expect( purchase.relationship.label ).toBe( 'pending_payment' );
	} );

	test( 'a multi-occurrence signup opens one checkout for every chosen occurrence', async () => {
		const series = await createEvent( {
			ticketTypes: [
				{
					name: 'Pick sessions',
					price: 10,
					scope: 'multiple_instances',
				},
			],
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const chosen = series.occurrenceIds.slice( 0, 2 );

		const { body, headers } = await startPayment( EVENT_SIGNUP, {
			event_id: series.eventId,
			event_date_id: series.eventDateId,
			ticket_type_id: series.typeIds[ 0 ],
			event_date_ids: chosen,
		} );
		await expectCheckout( body, series, 20, currency );

		// The buyer's audience session is started once checkout is open.
		expect(
			headers.some(
				( header ) =>
					header.name.toLowerCase() === 'set-cookie' &&
					header.value.startsWith( 'fair_audience_session=' )
			)
		).toBe( true );

		// One link per occurrence, each attributed to its own purchase.
		const current = await state();
		const links = linksOf( current, body.transaction_id );
		expect( links ).toHaveLength( 2 );
		const occurrences = links.map( ( link ) => {
			const purchase = current.purchases[ link.signup_id ];
			expect( link.role ).toBe( 'charge' );
			expect( cents( link.allocated_amount ) ).toBe( cents( 10 ) );
			expect( Number( purchase.purchase.participant_id ) ).toBe(
				participantId
			);
			expect( purchase.relationship.label ).toBe( 'pending_payment' );
			return Number( purchase.purchase.event_date_id );
		} );
		expect( occurrences.sort( ( a, b ) => a - b ) ).toEqual( chosen );
	} );

	test( 'a paid add-on opens checkout and holds the activity on the ticket', async () => {
		expect(
			( await settle( ticketPurchaseTx, 'paid' ) ).announcements.applied
		).toBe( 1 );

		// A confirmed add-on, to show unrelated activities are left alone.
		const lunch = await startPayment( ADD_ACTIVITIES, {
			event_id: single.eventId,
			event_date_id: single.eventDateId,
			ticket_option_ids: [ single.optionIds.Lunch ],
		} );
		await settle( lunch.body.transaction_id, 'paid' );

		const { body } = await startPayment( ADD_ACTIVITIES, {
			event_id: single.eventId,
			event_date_id: single.eventDateId,
			ticket_option_ids: [ single.optionIds.Workshop ],
		} );
		await expectCheckout( body, single, 5, currency );

		const current = await state();
		expect( linksOf( current, body.transaction_id ) ).toEqual( [
			expect.objectContaining( {
				role: 'additional_charge',
				allocated_amount: '5.00',
			} ),
		] );
		expect(
			activityStatuses( purchaseOf( current, ticketPurchaseTx ) )
		).toEqual( {
			[ single.optionIds.Lunch ]: 'confirmed',
			[ single.optionIds.Workshop ]: 'pending_payment',
		} );
	} );

	test( 'an add-on that cannot be created or recorded releases only its own ticket hold', async () => {
		const { mollie_creates: creates } = await lifecycle( 'faults', {
			unrecordable: 1,
		} );
		const addTour = () =>
			post( ADD_ACTIVITIES, {
				event_id: single.eventId,
				event_date_id: single.eventDateId,
				ticket_option_ids: [ single.optionIds.Tour ],
			} );

		const notRecorded = await addTour();
		expect( notRecorded.status, JSON.stringify( notRecorded.body ) ).toBe(
			503
		);
		expect( notRecorded.body.code ).toBe( 'payment_not_recorded' );
		// No payment was started at the provider.
		expect( ( await lifecycle( 'faults' ) ).mollie_creates ).toBe(
			creates
		);

		const expected = {
			[ single.optionIds.Lunch ]: 'confirmed',
			[ single.optionIds.Workshop ]: 'pending_payment',
		};
		expect(
			activityStatuses( purchaseOf( await state(), ticketPurchaseTx ) )
		).toEqual( expected );

		// A refused creation releases it the same way.
		await lifecycle( 'faults', { refuseCreates: 1 } );
		const notCreated = await addTour();
		expect( notCreated.status ).toBeGreaterThanOrEqual( 400 );
		expect( ( await lifecycle( 'faults' ) ).mollie_creates ).toBe(
			creates
		);
		expect(
			activityStatuses( purchaseOf( await state(), ticketPurchaseTx ) )
		).toEqual( expected );
	} );

	test( 'an add-on that cannot be recorded releases only its own participant hold', async () => {
		// A registration without tickets keeps its activities on the
		// relationship itself.
		const event = await createEvent( {
			activities: [
				{ name: 'Free Talk', price: 0 },
				{ name: 'Held Workshop', price: 20 },
				{ name: 'Failed Workshop', price: 9 },
			],
		} );
		const linkRes = await api.post(
			`/wp-json/fair-audience/v1/event-dates/${ event.eventDateId }/participants/batch`,
			{
				headers: authHeaders,
				data: {
					participant_ids: [ participantId ],
					label: 'signed_up',
				},
			}
		);
		expect( linkRes.ok(), await linkRes.text() ).toBeTruthy();
		const add = ( name ) =>
			post( ADD_ACTIVITIES, {
				event_id: event.eventId,
				event_date_id: event.eventDateId,
				ticket_option_ids: [ event.optionIds[ name ] ],
			} );
		const registration = async () => {
			const res = await api.get(
				`/wp-json/fair-audience/v1/event-dates/${ event.eventDateId }/participants`,
				{ headers: authHeaders }
			);
			expect( res.ok() ).toBeTruthy();
			return ( await res.json() ).find(
				( row ) => row.participant_id === participantId
			);
		};

		const free = await add( 'Free Talk' );
		expect( free.status, JSON.stringify( free.body ) ).toBe( 200 );
		expect( free.body.status ).toBe( 'activities_added' );

		const held = await startPayment( ADD_ACTIVITIES, {
			event_id: event.eventId,
			event_date_id: event.eventDateId,
			ticket_option_ids: [ event.optionIds[ 'Held Workshop' ] ],
		} );
		await expectCheckout( held.body, event, 20, currency );

		const { mollie_creates: creates } = await lifecycle( 'faults', {
			unrecordable: 1,
		} );
		const notRecorded = await add( 'Failed Workshop' );
		expect( notRecorded.status, JSON.stringify( notRecorded.body ) ).toBe(
			503
		);
		expect( notRecorded.body.code ).toBe( 'payment_not_recorded' );
		expect( ( await lifecycle( 'faults' ) ).mollie_creates ).toBe(
			creates
		);

		const row = await registration();
		expect( row.ticket_option_ids ).toEqual(
			expect.arrayContaining( [
				event.optionIds[ 'Free Talk' ],
				event.optionIds[ 'Held Workshop' ],
			] )
		);
		expect( row.ticket_option_ids ).not.toContain(
			event.optionIds[ 'Failed Workshop' ]
		);
		expect( row.confirmed_ticket_option_ids ).toEqual( [
			event.optionIds[ 'Free Talk' ],
		] );
	} );

	test( 'a series upgrade opens checkout for the difference and keeps the original signup', async () => {
		const series = await createEvent( {
			ticketTypes: [
				{ name: 'Drop-In', price: 8 },
				{ name: 'Series Pass', price: 20, scope: 'whole_series' },
			],
		} );
		const signup = {
			event_id: series.eventId,
			event_date_id: series.eventDateId,
		};
		const dropIn = await startPayment( EVENT_SIGNUP, {
			...signup,
			ticket_type_id: series.typeIds[ 0 ],
		} );
		await settle( dropIn.body.transaction_id, 'paid' );

		const { body } = await startPayment( EVENT_SIGNUP, {
			...signup,
			ticket_type_id: series.typeIds[ 1 ],
		} );
		await expectCheckout( body, series, 12, currency );

		const current = await state();
		const original = purchaseOf( current, dropIn.body.transaction_id );
		expect( linksOf( current, body.transaction_id ) ).toEqual( [
			expect.objectContaining( {
				role: 'upgrade',
				allocated_amount: '12.00',
				signup_id: original.purchase.id,
			} ),
		] );
		// Until the upgrade is paid, the original signup stays as it was.
		expect( original.purchase.status ).toBe( 'confirmed' );
		expect( Number( original.purchase.ticket_type_id ) ).toBe(
			series.typeIds[ 0 ]
		);
		expect( original.relationship.label ).toBe( 'signed_up' );
	} );

	test( 'a retry opens checkout for the original charge, signed for the new attempt', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Entry', price: 8 } ],
		} );
		const first = await startPayment( EVENT_SIGNUP, {
			event_id: event.eventId,
			event_date_id: event.eventDateId,
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const firstId = first.body.transaction_id;
		await lifecycle( 'status', {
			transactionId: firstId,
			status: 'failed',
		} );

		const { body } = await startPayment(
			`${ EVENT_SIGNUP }/retry-payment`,
			{
				transaction_id: firstId,
			}
		);
		expect( body.transaction_id ).not.toBe( firstId );

		const current = await state();
		const retry = current.transactions[ body.transaction_id ];
		const original = current.transactions[ firstId ];
		await expectCheckout( body, event, original.amount, original.currency );
		expect( retry.retry_of ).toBe( firstId );
		expect( retry.currency ).toBe( original.currency );
		expect( cents( retry.amount ) ).toBe( cents( original.amount ) );
		expect( retry.line_items ).toEqual( original.line_items );
		expect( linksOf( current, body.transaction_id ) ).toEqual( [
			expect.objectContaining( {
				role: 'charge',
				signup_id: linksOf( current, firstId )[ 0 ].signup_id,
			} ),
		] );
	} );

	test( 'a paid signup without a configured connector is refused before checkout', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Entry', price: 8 } ],
		} );
		const { mollie_creates: creates } = await lifecycle( 'faults' );
		await wp( 'option', 'update', 'fair_e2e_mollie_disconnected', '1' );
		try {
			const refused = await post( EVENT_SIGNUP, {
				event_id: event.eventId,
				event_date_id: event.eventDateId,
				ticket_type_id: event.typeIds[ 0 ],
			} );
			expect( refused.status, JSON.stringify( refused.body ) ).toBe(
				503
			);
			expect( refused.body.code ).toBe( 'payment_unavailable' );
		} finally {
			await wp( 'option', 'delete', 'fair_e2e_mollie_disconnected' );
		}
		expect( ( await lifecycle( 'faults' ) ).mollie_creates ).toBe(
			creates
		);
	} );
} );
