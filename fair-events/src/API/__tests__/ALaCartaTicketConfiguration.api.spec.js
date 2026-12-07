/**
 * Playwright API tests for the "A la carta" ticket configuration (#2600):
 * ticket kind, offered activities and per-period activity prices stored by
 * the protected tickets endpoint.
 */

import { test, expect, request } from '@playwright/test';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

test.describe( 'A la carta ticket configuration (#2600)', () => {
	let api;
	const eventDateIds = [];

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterAll( async () => {
		for ( const id of eventDateIds ) {
			await api.delete( `/wp-json/fair-events/v1/event-dates/${ id }`, {
				headers: adminHeaders,
			} );
		}
		await api.dispose();
	} );

	const createEvent = async () => {
		const response = await api.post(
			'/wp-json/fair-events/v1/event-dates',
			{
				headers: adminHeaders,
				data: {
					title: `A la carta ${ Date.now() }`,
					start_date: '2038-01-01',
					start_time: '10:00:00',
					end_date: '2038-01-01',
					end_time: '12:00:00',
				},
			}
		);
		expect( response.ok() ).toBeTruthy();
		const id = ( await response.json() ).id;
		eventDateIds.push( id );
		return id;
	};

	const ticketsUrl = ( id, suffix = '' ) =>
		`/wp-json/fair-events/v1/event-dates/${ id }/tickets${ suffix }`;

	const save = ( id, data, method = 'put', suffix = '' ) =>
		api[ method ]( ticketsUrl( id, suffix ), {
			headers: adminHeaders,
			data,
		} );

	const payload = ( overrides = {} ) => ( {
		ticket_types: [
			{
				name: 'A la carta',
				kind: 'a_la_carta',
				recurrence_scope: 'single_instance',
				activities_enabled: true,
			},
		],
		sale_periods: [
			{ name: 'Early', sale_end: '2037-06-01 00:00:00' },
			{ name: 'Late', sale_start: '2037-06-01 00:00:00' },
		],
		prices: [
			{ ticket_type_index: 0, sale_period_index: 0, price: 10 },
			{ ticket_type_index: 0, sale_period_index: 1, price: 12 },
		],
		options: [ { name: 'Dinner' }, { name: 'Workshop' } ],
		ticket_type_activities: [
			{ ticket_type_index: 0, option_index: 0 },
			{ ticket_type_index: 0, option_index: 1 },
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
				option_index: 0,
				sale_period_index: 1,
				price: 0,
			},
			{
				ticket_type_index: 0,
				option_index: 1,
				sale_period_index: 0,
				price: 20,
			},
			// Blank: the workshop is unavailable in the late period.
			{
				ticket_type_index: 0,
				option_index: 1,
				sale_period_index: 1,
				price: '',
			},
		],
		settings: {},
		...overrides,
	} );

	const activityPrice = ( body, typeId, optionName, periodName ) => {
		const option = body.options.find( ( o ) => o.name === optionName );
		const period = body.sale_periods.find( ( p ) => p.name === periodName );
		return body.activity_prices.find(
			( row ) =>
				row.ticket_type_id === typeId &&
				row.ticket_option_id === option.id &&
				row.sale_period_id === period.id
		);
	};

	test( 'saves and reopens base prices, a zero price and a blank price', async () => {
		const id = await createEvent();
		const response = await save( id, payload() );
		const body = await response.json();
		expect( response.ok(), JSON.stringify( body ) ).toBeTruthy();

		const reopened = await (
			await api.get( ticketsUrl( id ), { headers: adminHeaders } )
		).json();
		const type = reopened.ticket_types[ 0 ];
		expect( type.kind ).toBe( 'a_la_carta' );
		expect(
			reopened.prices.map( ( p ) => Number( p.price ) ).sort()
		).toEqual( [ 10, 12 ] );
		expect(
			reopened.ticket_type_activities.filter(
				( row ) => row.ticket_type_id === type.id
			)
		).toHaveLength( 2 );
		expect(
			Number(
				activityPrice( reopened, type.id, 'Dinner', 'Early' ).price
			)
		).toBe( 15 );
		// An explicit zero is stored; a blank price stores nothing.
		expect(
			Number( activityPrice( reopened, type.id, 'Dinner', 'Late' ).price )
		).toBe( 0 );
		expect(
			activityPrice( reopened, type.id, 'Workshop', 'Early' ).price
		).toBe( 20 );
		expect(
			activityPrice( reopened, type.id, 'Workshop', 'Late' )
		).toBeUndefined();
	} );

	test( 'keeps tickets without a kind standard with no activity rows', async () => {
		const id = await createEvent();
		const response = await save( id, {
			ticket_types: [ { name: 'General' } ],
			sale_periods: [],
			prices: [],
			options: [ { name: 'Dinner', price: 5 } ],
			settings: {},
		} );
		const body = await response.json();
		expect( response.ok(), JSON.stringify( body ) ).toBeTruthy();
		expect( body.ticket_types[ 0 ].kind ).toBe( 'standard' );
		expect( body.ticket_type_activities ).toEqual( [] );
		expect( body.activity_prices ).toEqual( [] );
	} );

	test( 'keeps the kind when a later save leaves it out', async () => {
		const id = await createEvent();
		const first = await ( await save( id, payload() ) ).json();
		const typeId = first.ticket_types[ 0 ].id;

		const next = payload();
		next.ticket_types = [
			{
				id: typeId,
				name: 'Renamed',
				recurrence_scope: 'single_instance',
			},
		];
		next.sale_periods = first.sale_periods;
		next.options = first.options;
		next.ticket_type_activities = first.ticket_type_activities;
		next.activity_prices = first.activity_prices;
		next.prices = first.prices.map( ( p ) => ( {
			ticket_type_id: typeId,
			ticket_type_index: 0,
			sale_period_index: first.sale_periods.findIndex(
				( period ) => period.id === p.sale_period_id
			),
			price: p.price,
		} ) );
		const response = await save( id, next );
		const body = await response.json();
		expect( response.ok(), JSON.stringify( body ) ).toBeTruthy();
		expect( body.ticket_types[ 0 ].kind ).toBe( 'a_la_carta' );
		expect( body.activity_prices ).toHaveLength( 3 );
	} );

	test( 'removes prices when an activity or a period is removed', async () => {
		const id = await createEvent();
		const first = await ( await save( id, payload() ) ).json();
		const typeId = first.ticket_types[ 0 ].id;
		const dinner = first.options.find( ( o ) => o.name === 'Dinner' );
		const early = first.sale_periods.find( ( p ) => p.name === 'Early' );

		const next = {
			ticket_types: [
				{
					id: typeId,
					name: 'A la carta',
					kind: 'a_la_carta',
					recurrence_scope: 'single_instance',
				},
			],
			sale_periods: [ early ],
			prices: [
				{ ticket_type_index: 0, sale_period_index: 0, price: 10 },
			],
			options: [ dinner ],
			ticket_type_activities: [
				{ ticket_type_id: typeId, ticket_option_id: dinner.id },
			],
			activity_prices: [
				{
					ticket_type_id: typeId,
					ticket_option_id: dinner.id,
					sale_period_id: early.id,
					price: 15,
				},
			],
			settings: {},
		};
		const response = await save( id, next );
		const body = await response.json();
		expect( response.ok(), JSON.stringify( body ) ).toBeTruthy();
		expect( body.ticket_type_activities ).toEqual( [
			{ ticket_type_id: typeId, ticket_option_id: dinner.id },
		] );
		expect( body.activity_prices ).toHaveLength( 1 );
		expect( Number( body.activity_prices[ 0 ].price ) ).toBe( 15 );
	} );

	test( 'rejects invalid configuration without changing storage', async () => {
		const id = await createEvent();
		const saved = await ( await save( id, payload() ) ).json();

		const cases = {
			'a negative price': payload( {
				activity_prices: [
					{
						ticket_type_index: 0,
						option_index: 0,
						sale_period_index: 0,
						price: -1,
					},
				],
			} ),
			'a price for an activity the ticket does not offer': payload( {
				ticket_type_activities: [
					{ ticket_type_index: 0, option_index: 0 },
				],
				activity_prices: [
					{
						ticket_type_index: 0,
						option_index: 1,
						sale_period_index: 0,
						price: 5,
					},
				],
			} ),
			'a sale period from another event': payload( {
				activity_prices: [
					{
						ticket_type_index: 0,
						option_index: 0,
						sale_period_id: 999999999,
						price: 5,
					},
				],
			} ),
			'an activity from another event': payload( {
				ticket_type_activities: [
					{ ticket_type_index: 0, ticket_option_id: 999999999 },
				],
				activity_prices: [],
			} ),
			'a standard ticket offering activities': payload( {
				ticket_types: [ { name: 'General', kind: 'standard' } ],
			} ),
			'an unknown kind': payload( {
				ticket_types: [ { name: 'X', kind: 'bundle' } ],
			} ),
			'a whole-series A la carta ticket': payload( {
				ticket_types: [
					{
						name: 'Series',
						kind: 'a_la_carta',
						recurrence_scope: 'whole_series',
					},
				],
			} ),
			'a negative base price': payload( {
				prices: [
					{ ticket_type_index: 0, sale_period_index: 0, price: -5 },
				],
			} ),
		};

		for ( const [ label, data ] of Object.entries( cases ) ) {
			const response = await save( id, data );
			expect( response.status(), label ).toBe( 400 );
			expect( ( await response.json() ).code, label ).toBe(
				'rest_invalid_a_la_carta'
			);
		}

		const after = await (
			await api.get( ticketsUrl( id ), { headers: adminHeaders } )
		).json();
		expect( after.activity_prices ).toEqual( saved.activity_prices );
		expect( after.ticket_type_activities ).toEqual(
			saved.ticket_type_activities
		);
	} );

	test( 'requires an authorized user', async () => {
		const id = await createEvent();
		const response = await api.put( ticketsUrl( id ), {
			data: payload(),
		} );
		expect( [ 401, 403 ] ).toContain( response.status() );
	} );

	test( 'import replaces the configuration and round-trips it', async () => {
		const id = await createEvent();
		const response = await save( id, payload(), 'post', '/import' );
		const body = await response.json();
		expect( response.ok(), JSON.stringify( body ) ).toBeTruthy();

		const type = body.ticket_types[ 0 ];
		expect( type.kind ).toBe( 'a_la_carta' );
		expect( body.ticket_type_activities ).toHaveLength( 2 );
		expect(
			Number( activityPrice( body, type.id, 'Dinner', 'Early' ).price )
		).toBe( 15 );
		expect(
			activityPrice( body, type.id, 'Workshop', 'Late' )
		).toBeUndefined();

		// Importing again replaces, not appends.
		const again = await (
			await save( id, payload(), 'post', '/import' )
		).json();
		expect( again.ticket_type_activities ).toHaveLength( 2 );
		expect( again.activity_prices ).toHaveLength( 3 );
	} );
} );
