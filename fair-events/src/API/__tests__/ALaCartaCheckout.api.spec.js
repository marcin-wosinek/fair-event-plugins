/**
 * Playwright API tests for buying an "A la carta" ticket (#2600): the base
 * price is charged once per ticket and each chosen activity at the price the
 * ticket sets for it, from the quote the buyer was shown.
 *
 * Purchases go through the public get-tickets route against the Mollie
 * double from e2e/mu-plugins; the saved amounts and ledger lines are read
 * back with the test-only fair-e2e/v1/line-item-totals route.
 */

import { test, expect, request } from '@playwright/test';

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

const uniqueEmail = ( label ) =>
	`a-la-carta-${ label }-${ Date.now() }-${ Math.random()
		.toString( 36 )
		.slice( 2 ) }@example.test`;

test.describe( 'A la carta checkout (#2600)', () => {
	let api;
	const eventDateIds = [];

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterAll( async () => {
		for ( const id of eventDateIds ) {
			const res = await api.get( GET_TICKETS, {
				headers: adminHeaders,
				params: { event_date: id },
			} );
			for ( const signup of res.ok() ? await res.json() : [] ) {
				await api.delete( `${ GET_TICKETS }/${ signup.id }`, {
					headers: adminHeaders,
				} );
			}
			await api.delete( `/wp-json/fair-events/v1/event-dates/${ id }`, {
				headers: adminHeaders,
			} );
		}
		await api.dispose();
	} );

	const ticketsUrl = ( id ) =>
		`/wp-json/fair-events/v1/event-dates/${ id }/tickets`;

	/**
	 * An event with one always-on sale period, an A la carta ticket (base
	 * 10) offering Dinner (15) and Workshop (20), a Tour offered at 0, a
	 * Brunch offered with no price, and a Gala the ticket does not offer.
	 *
	 * @param {Object} [options]
	 * @param {number} [options.capacity] Capacity of the Dinner.
	 * @return {Promise<Object>} eventDateId, typeId and the option IDs by name.
	 */
	async function createEvent( { capacity = null } = {} ) {
		const created = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `A la carta checkout ${ Date.now() }`,
				start_date: '2038-01-01',
				start_time: '10:00:00',
				end_date: '2038-01-01',
				end_time: '12:00:00',
			},
		} );
		expect( created.ok() ).toBeTruthy();
		const eventDateId = ( await created.json() ).id;
		eventDateIds.push( eventDateId );

		const saved = await api.put( ticketsUrl( eventDateId ), {
			headers: adminHeaders,
			data: {
				ticket_types: [
					{
						name: 'A la carta',
						kind: 'a_la_carta',
						recurrence_scope: 'single_instance',
						activities_enabled: true,
					},
					{ name: 'Standard', recurrence_scope: 'single_instance' },
				],
				sale_periods: [
					{
						name: 'Always',
						sale_start: '2020-01-01 00:00:00',
						sale_end: '2099-01-01 00:00:00',
					},
				],
				prices: [
					{ ticket_type_index: 0, sale_period_index: 0, price: 10 },
					{ ticket_type_index: 1, sale_period_index: 0, price: 4 },
				],
				options: [
					{ name: 'Dinner', price: 5, capacity },
					{ name: 'Workshop', price: 6 },
					{ name: 'Tour', price: 7 },
					{ name: 'Brunch', price: 8 },
					{ name: 'Gala', price: 9 },
				],
				ticket_type_activities: [
					{ ticket_type_index: 0, option_index: 0 },
					{ ticket_type_index: 0, option_index: 1 },
					{ ticket_type_index: 0, option_index: 2 },
					{ ticket_type_index: 0, option_index: 3 },
				],
				activity_prices: [
					{
						ticket_type_index: 0,
						option_index: 0,
						sale_period_index: 0,
						price: 15,
					},
					{
						ticket_type_index: 0,
						option_index: 1,
						sale_period_index: 0,
						price: 20,
					},
					{
						ticket_type_index: 0,
						option_index: 2,
						sale_period_index: 0,
						price: 0,
					},
					// Offered, but with no price: unavailable.
					{
						ticket_type_index: 0,
						option_index: 3,
						sale_period_index: 0,
						price: '',
					},
				],
				settings: {},
			},
		} );
		const body = await saved.json();
		expect( saved.ok(), JSON.stringify( body ) ).toBeTruthy();

		const option = ( name ) =>
			body.options.find( ( row ) => row.name === name ).id;
		return {
			eventDateId,
			typeId: body.ticket_types.find( ( t ) => t.kind === 'a_la_carta' )
				.id,
			standardId: body.ticket_types.find( ( t ) => t.kind === 'standard' )
				.id,
			options: {
				dinner: option( 'Dinner' ),
				workshop: option( 'Workshop' ),
				tour: option( 'Tour' ),
				brunch: option( 'Brunch' ),
				gala: option( 'Gala' ),
			},
		};
	}

	/**
	 * Change the Dinner's price on the A la carta ticket.
	 *
	 * @param {Object} event Result of createEvent().
	 * @param {number} price New Dinner price.
	 */
	async function repriceDinner( event, price ) {
		const current = await (
			await api.get( ticketsUrl( event.eventDateId ), {
				headers: adminHeaders,
			} )
		).json();
		const response = await api.put( ticketsUrl( event.eventDateId ), {
			headers: adminHeaders,
			data: {
				ticket_types: current.ticket_types,
				sale_periods: current.sale_periods,
				prices: current.prices.map( ( row ) => ( {
					ticket_type_id: row.ticket_type_id,
					ticket_type_index: current.ticket_types.findIndex(
						( type ) => type.id === row.ticket_type_id
					),
					sale_period_index: current.sale_periods.findIndex(
						( period ) => period.id === row.sale_period_id
					),
					price: row.price,
				} ) ),
				options: current.options,
				ticket_type_activities: current.ticket_type_activities,
				activity_prices: current.activity_prices.map( ( row ) =>
					row.ticket_option_id === event.options.dinner
						? { ...row, price }
						: row
				),
				settings: {},
			},
		} );
		expect( response.ok(), await response.text() ).toBeTruthy();
	}

	/**
	 * The quote the signup block hydrates, as an anonymous visitor gets it.
	 *
	 * @param {Object} event Result of createEvent().
	 * @return {Promise<Object>} The A la carta ticket's public quote.
	 */
	async function quoteOf( event ) {
		const res = await api.get( `${ GET_TICKETS }/viewer-context`, {
			params: { event_date_id: event.eventDateId },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		const body = await res.json();
		return body.a_la_carta_quotes[ event.typeId ];
	}

	/**
	 * Buy as a fresh, anonymous visitor.
	 *
	 * @param {Object} data Request payload.
	 * @return {Promise<{status: number, body: Object}>} Response.
	 */
	async function buy( data ) {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		try {
			const res = await visitor.post( GET_TICKETS, {
				data: {
					name: 'Carta Buyer',
					email: uniqueEmail( 'buyer' ),
					quantity: 1,
					_honeypot: '',
					...data,
				},
			} );
			const text = await res.text();
			let body;
			try {
				body = JSON.parse( text );
			} catch ( error ) {
				body = { raw: text.slice( 0, 300 ) };
			}
			return { status: res.status(), body };
		} finally {
			await visitor.dispose();
		}
	}

	async function stored( event ) {
		const res = await api.get(
			`/wp-json/fair-e2e/v1/line-item-totals?event_date_ids[]=${ event.eventDateId }`,
			{ headers: adminHeaders }
		);
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return body;
	}

	/**
	 * Buy the A la carta ticket at the current quote.
	 *
	 * @param {Object} event Result of createEvent().
	 * @param {Object} data  Extra request fields.
	 */
	async function buyQuoted( event, data ) {
		const quote = await quoteOf( event );
		return buy( {
			event_date_id: event.eventDateId,
			ticket_type_id: event.typeId,
			quote_revision: quote.revision,
			...data,
		} );
	}

	test( 'shows the base price and the offered, priced activities in the quote', async () => {
		const event = await createEvent();
		const quote = await quoteOf( event );

		expect( quote.base_price ).toBe( '10.00' );
		// The zero price is offered; the blank and the unoffered ones are not.
		expect( quote.activities ).toEqual( {
			[ event.options.dinner ]: '15.00',
			[ event.options.workshop ]: '20.00',
			[ event.options.tour ]: '0.00',
		} );
		expect( quote.revision ).toMatch( /^[0-9a-f]{16}$/ );
	} );

	test( 'charges the base with one activity, both, and none', async () => {
		const event = await createEvent();
		const { dinner, workshop } = event.options;

		for ( const [ activities, amount ] of [
			[ [ dinner ], 25 ],
			[ [ dinner, workshop ], 45 ],
			[ [], 10 ],
		] ) {
			const result = await buyQuoted( event, {
				ticket_option_ids: activities,
			} );
			expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
			expect( result.body.status ).toBe( 'payment_required' );
			expect( Number( result.body.amount ) ).toBe( amount );
		}
	} );

	test( 'saves one line per ticket and per activity for several tickets', async () => {
		const event = await createEvent();
		const { dinner, workshop } = event.options;

		const result = await buyQuoted( event, {
			quantity: 2,
			ticket_activities: [ [ dinner ], [ dinner, workshop ] ],
		} );
		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
		// 2 × 10 for the tickets, 2 × 15 Dinner, 1 × 20 Workshop.
		expect( Number( result.body.amount ) ).toBe( 70 );

		const { signups, transactions } = await stored( event );
		expect( signups ).toHaveLength( 1 );
		expect( signups[ 0 ].amount ).toBe( '70.00' );
		expect( transactions ).toHaveLength( 1 );
		expect(
			transactions[ 0 ].line_items.map( ( line ) => [
				String( line.quantity ),
				line.unit_amount,
			] )
		).toEqual( [
			[ '2', '10.00' ],
			[ '2', '15.00' ],
			[ '1', '20.00' ],
		] );
	} );

	test( 'lets a zero-priced activity be chosen at no charge', async () => {
		const event = await createEvent();
		const result = await buyQuoted( event, {
			ticket_option_ids: [ event.options.tour ],
		} );
		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
		expect( Number( result.body.amount ) ).toBe( 10 );
	} );

	test( 'refuses an activity without a price or one the ticket does not offer', async () => {
		const event = await createEvent();

		const blank = await buyQuoted( event, {
			ticket_option_ids: [ event.options.brunch ],
		} );
		expect( blank.status ).toBe( 409 );
		expect( blank.body.code ).toBe( 'ticket_option_unavailable' );

		const unoffered = await buyQuoted( event, {
			ticket_option_ids: [ event.options.gala ],
		} );
		expect( unoffered.status ).toBe( 400 );
		expect( unoffered.body.code ).toBe( 'ticket_option_not_offered' );

		expect( ( await stored( event ) ).signups ).toEqual( [] );
	} );

	test( 'refuses a changed quote with the new one and creates nothing', async () => {
		const event = await createEvent();
		const shown = await quoteOf( event );

		await repriceDinner( event, 18 );

		const refused = await buy( {
			event_date_id: event.eventDateId,
			ticket_type_id: event.typeId,
			quote_revision: shown.revision,
			ticket_option_ids: [ event.options.dinner ],
		} );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'quote_changed' );
		expect(
			refused.body.data.quote.activities[ event.options.dinner ]
		).toBe( '18.00' );
		expect( ( await stored( event ) ).signups ).toEqual( [] );

		// Submitting again with the refreshed quote buys at the new price.
		const again = await buy( {
			event_date_id: event.eventDateId,
			ticket_type_id: event.typeId,
			quote_revision: refused.body.data.quote.revision,
			ticket_option_ids: [ event.options.dinner ],
		} );
		expect( again.status, JSON.stringify( again.body ) ).toBe( 200 );
		expect( Number( again.body.amount ) ).toBe( 28 );
	} );

	test( 'requires the quote revision', async () => {
		const event = await createEvent();
		const result = await buy( {
			event_date_id: event.eventDateId,
			ticket_type_id: event.typeId,
		} );
		expect( result.status ).toBe( 409 );
		expect( result.body.code ).toBe( 'quote_changed' );
	} );

	test( 'refuses tickets competing for the last place without a partial booking', async () => {
		const event = await createEvent( { capacity: 1 } );
		const { dinner } = event.options;

		const result = await buyQuoted( event, {
			quantity: 2,
			ticket_activities: [ [ dinner ], [ dinner ] ],
		} );
		expect( result.status, JSON.stringify( result.body ) ).toBe( 409 );

		const { signups, transactions } = await stored( event );
		expect( signups ).toEqual( [] );
		expect( transactions ).toEqual( [] );
	} );

	test( 'keeps the event-wide activity prices for a standard ticket', async () => {
		const event = await createEvent();

		// A standard ticket is neither held to a quote nor to the offered list.
		const result = await buy( {
			event_date_id: event.eventDateId,
			ticket_type_id: event.standardId,
			ticket_option_ids: [ event.options.gala ],
		} );
		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
		// 4 for the ticket and 9 for the Gala, whatever the A la carta ticket sets.
		expect( Number( result.body.amount ) ).toBe( 13 );
	} );
} );
