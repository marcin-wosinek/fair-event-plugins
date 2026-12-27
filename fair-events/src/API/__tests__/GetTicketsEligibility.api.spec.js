/**
 * Playwright API tests pinning down which tickets a buyer may purchase
 * through fair-events/v1/get-tickets, and which refusal wins when several
 * apply (#2912).
 *
 * Every refusal is compared with its complete body (code, message and data),
 * and leaves no signup, transaction or checkout key behind. Two cases live
 * elsewhere: restrictions while group membership can't be verified in
 * GetTicketsGroupRestrictionUnavailable, and activity capacity in the
 * TicketCapacity and ALaCartaCheckout specs.
 */

import { randomUUID } from 'node:crypto';
import { test, expect, request } from '@playwright/test';
import {
	ALWAYS_ON,
	createTicketedEvent,
	requestSender,
	saveTickets,
	trackInto,
} from '../../../../e2e/support/ticketed-event';
import {
	checkoutState,
	removeCheckoutFixtures,
} from './helpers/checkout-records';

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

// No group or record has this ID.
const MISSING_ID = 987654321;

const refusal = ( status, code, message, data = {} ) => ( {
	status,
	body: { code, message, data: { status, ...data } },
} );

const MISMATCH = refusal(
	400,
	'activity_selection_mismatch',
	'Choose the activities for each ticket.'
);
const AMBIGUOUS = refusal(
	400,
	'ambiguous_activity_selection',
	'Send activities either for each ticket or for a single ticket, not both.'
);
const NO_EVENT = refusal( 404, 'invalid_event_date', 'Event date not found.' );
const INVALID_TYPE = refusal(
	400,
	'invalid_ticket_type',
	'Invalid ticket type.'
);
const DISABLED = refusal(
	409,
	'ticket_type_disabled',
	'This ticket type is no longer available.'
);
const RESTRICTED = refusal(
	403,
	'ticket_type_restricted',
	'This ticket type is not available for your account.'
);
const UNAVAILABLE = refusal(
	409,
	'ticket_type_unavailable',
	'This ticket type is not currently on sale.'
);
const NO_OCCURRENCES = refusal(
	400,
	'no_occurrences_selected',
	'Please select at least one occurrence.'
);
const INVALID_OCCURRENCE = refusal(
	400,
	'invalid_occurrence',
	'One of the selected occurrences is not valid for this ticket.'
);
const TOO_FEW_OCCURRENCES = refusal(
	400,
	'minimum_instances_not_met',
	'Please select at least 2 occurrences.'
);
const INVALID_OPTION = refusal(
	400,
	'invalid_ticket_option',
	'One of the selected activities is not available for this event.'
);
const ACTIVITIES_DISABLED = refusal(
	400,
	'activities_disabled',
	'Extensions are not available for the selected ticket type.'
);
const TOO_MANY_ACTIVITIES = refusal(
	400,
	'maximum_activities_exceeded',
	'Please select no more than 1 extension.'
);
const TOO_FEW_ACTIVITIES = refusal(
	400,
	'minimum_activities_not_met',
	'Please select at least 1 activity to sign up.'
);

test.describe( 'Ticket eligibility at checkout (#2912)', () => {
	let api;
	let main;
	let other;
	let series;
	const postIds = [];
	const eventDateIds = [];

	/**
	 * Create an event whose ticket types are looked up by name. A type
	 * without a `price` has no price in the open sale period.
	 *
	 * @param {Object}   options
	 * @param {Object[]} options.types        Ticket types.
	 * @param {string[]} [options.activities] Names of free activities.
	 * @param {string}   [options.rrule]      Recurrence rule for a series.
	 * @return {Promise<Object>} Fixture with `types` (IDs by name).
	 */
	async function createEvent( { types, activities = [], rrule } ) {
		const aLaCarta = types.flatMap( ( type, index ) =>
			type.kind === 'a_la_carta' ? [ index ] : []
		);
		const fixture = await createTicketedEvent(
			requestSender( api, adminHeaders ),
			{
				title: `Eligibility ${ randomUUID() }`,
				date: { rrule },
				tickets: {
					types,
					prices: types.flatMap( ( { price }, index ) =>
						price === undefined
							? []
							: [
									{
										ticket_type_index: index,
										sale_period_index: 0,
										price,
									},
								]
					),
					activities: activities.map( ( name ) => ( { name } ) ),
					extra: {
						ticket_type_activities: aLaCarta.map( ( index ) => ( {
							ticket_type_index: index,
							option_index: 0,
						} ) ),
						activity_prices: aLaCarta.map( ( index ) => ( {
							ticket_type_index: index,
							option_index: 0,
							sale_period_index: 0,
							price: 0,
						} ) ),
					},
				},
				track: trackInto( postIds, eventDateIds ),
			}
		);
		return {
			...fixture,
			types: Object.fromEntries(
				fixture.tickets.ticket_types.map( ( { name, id } ) => [
					name,
					id,
				] )
			),
		};
	}

	/**
	 * Buy as a visitor with a browser of their own: fair-audience remembers
	 * a buyer by the session their purchase opens.
	 *
	 * @param {Object} data Request payload.
	 * @return {Promise<{status: number, body: Object}>} Response.
	 */
	async function buy( data ) {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		try {
			const res = await visitor.post( GET_TICKETS, {
				data: {
					name: 'Eligibility Buyer',
					email: `eligibility-${ randomUUID() }@example.test`,
					...data,
				},
			} );
			return { status: res.status(), body: await res.json() };
		} finally {
			await visitor.dispose();
		}
	}

	const allDates = () => [
		main.eventDateId,
		other.eventDateId,
		...series.occurrenceIds,
	];
	const records = async ( dates = allDates() ) => {
		const { signups, transactions, keys } = await checkoutState(
			api,
			adminHeaders,
			dates
		);
		return { signups, transactions, keys };
	};

	async function expectRefused( data, expected ) {
		const before = await records();
		expect(
			await buy( { idempotency_key: randomUUID(), ...data } )
		).toEqual( expected );
		expect( await records() ).toEqual( before );
	}

	async function expectConfirmed( data ) {
		const before = ( await records() ).signups.map( ( { id } ) => id );
		const result = await buy( data );
		expect( result.status, JSON.stringify( result.body ) ).toBe( 200 );
		expect( result.body.status ).toBe( 'confirmed' );
		return ( await records() ).signups
			.filter( ( { id } ) => ! before.includes( id ) )
			.sort( ( a, b ) => a.id - b.id );
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		const restricted = { group_ids: [ MISSING_ID ] };
		const pick = {
			recurrence_scope: 'multiple_instances',
			minimum_instances: 2,
		};

		main = await createEvent( {
			activities: [ 'Talk', 'Walk' ],
			types: [
				{ name: 'Open', price: 0 },
				{ name: 'Unpriced' },
				{ name: 'Disabled', disabled: true, ...restricted },
				{ name: 'Restricted', ...restricted },
				{ name: 'No activities', price: 0, activities_enabled: false },
				{
					name: 'One activity',
					price: 0,
					minimum_activities: 1,
					maximum_activities: 1,
				},
				{ name: 'Carta', kind: 'a_la_carta', price: 0 },
				{ name: 'Carta unpriced', kind: 'a_la_carta' },
				{
					name: 'Carta restricted',
					kind: 'a_la_carta',
					price: 0,
					...restricted,
				},
			],
		} );
		other = await createEvent( {
			activities: [ 'Elsewhere' ],
			types: [ { name: 'Foreign', price: 0, disabled: true } ],
		} );
		series = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=3',
			activities: [ 'Series talk' ],
			types: [
				{ name: 'One date', price: 0 },
				{ name: 'Pick', price: 0, ...pick },
				{ name: 'Pick unpriced', ...pick },
				{ name: 'Pick disabled', disabled: true, ...pick },
				{ name: 'Pick restricted', ...restricted, ...pick },
			],
		} );
		expect( series.occurrenceIds ).toHaveLength( 3 );
	} );

	test.afterAll( async () => {
		await removeCheckoutFixtures(
			api,
			adminHeaders,
			[ ...eventDateIds, ...( series?.occurrenceIds || [] ) ],
			postIds
		);
		await api.dispose();
	} );

	// Purchases of the main event: request fields and the refusal they get.
	const talk = () => main.optionIds.Talk;
	const walk = () => main.optionIds.Walk;
	const foreign = () => other.optionIds.Elsewhere;
	for ( const [ title, type, fields, expected ] of [
		// Sale period and ticket type.
		[ 'a type without a price right now', 'Unpriced', {}, UNAVAILABLE ],
		[ 'a disabled type, before its restriction', 'Disabled', {}, DISABLED ],
		[
			'a restricted type, before its missing price',
			'Restricted',
			{},
			RESTRICTED,
		],
		[
			'an unavailable price, before an activity of another event',
			'Unpriced',
			{ ticket_option_ids: [ foreign ] },
			UNAVAILABLE,
		],
		// A la carta quotes.
		[
			'an A la carta restriction, before its stale quote',
			'Carta restricted',
			{ quote_revision: 'stale' },
			RESTRICTED,
		],
		[
			'an A la carta type without a base price, before its stale quote',
			'Carta unpriced',
			{ quote_revision: 'stale' },
			UNAVAILABLE,
		],
		// Malformed selections, refused before the ticket type is read.
		[
			'both selection fields at once',
			'Disabled',
			{ ticket_option_ids: [ talk ], ticket_activities: [ [ talk ] ] },
			AMBIGUOUS,
		],
		[
			'both selection fields, before their mismatched count',
			'Open',
			{
				quantity: 2,
				ticket_option_ids: [ talk ],
				ticket_activities: [ [ talk ] ],
			},
			AMBIGUOUS,
		],
		[
			'fewer selections than tickets',
			'Disabled',
			{ quantity: 2, ticket_activities: [ [ talk ] ] },
			MISMATCH,
		],
		[
			'more selections than tickets',
			'Open',
			{ ticket_activities: [ [ talk ], [] ] },
			MISMATCH,
		],
		[
			'one shared selection for several tickets',
			'Open',
			{ quantity: 2, ticket_option_ids: [ talk ] },
			MISMATCH,
		],
		// Activities.
		[
			'an activity of another event',
			'Open',
			{ ticket_option_ids: [ foreign ] },
			INVALID_OPTION,
		],
		[
			'an activity of another event, before activities being disabled',
			'No activities',
			{ ticket_option_ids: [ foreign ] },
			INVALID_OPTION,
		],
		[
			"a later ticket's unknown activity, before an earlier ticket's rule",
			'One activity',
			{ quantity: 2, ticket_activities: [ [ talk, walk ], [ foreign ] ] },
			INVALID_OPTION,
		],
		[
			'activities on a type without them',
			'No activities',
			{ ticket_option_ids: [ talk ] },
			ACTIVITIES_DISABLED,
		],
		[ 'too few activities', 'One activity', {}, TOO_FEW_ACTIVITIES ],
		[
			'too many activities',
			'One activity',
			{ ticket_option_ids: [ talk, walk ] },
			TOO_MANY_ACTIVITIES,
		],
		[
			"the first ticket's selection, before the second's (too many first)",
			'One activity',
			{ quantity: 2, ticket_activities: [ [ talk, walk ], [] ] },
			TOO_MANY_ACTIVITIES,
		],
		[
			"the first ticket's selection, before the second's (too few first)",
			'One activity',
			{ quantity: 2, ticket_activities: [ [], [ talk, walk ] ] },
			TOO_FEW_ACTIVITIES,
		],
	] ) {
		test( `refuses ${ title }`, async () => {
			// Fixture IDs exist only once the test runs.
			const resolve = ( value ) => {
				if ( Array.isArray( value ) ) {
					return value.map( resolve );
				}
				return typeof value === 'function' ? value() : value;
			};
			await expectRefused(
				{
					event_date_id: main.eventDateId,
					ticket_type_id: main.types[ type ],
					...Object.fromEntries(
						Object.entries( fields ).map( ( [ key, value ] ) => [
							key,
							resolve( value ),
						] )
					),
				},
				expected
			);
		} );
	}

	test( 'refuses a malformed selection before looking up the event', async () => {
		await expectRefused(
			{ event_date_id: MISSING_ID, ticket_type_id: MISSING_ID },
			NO_EVENT
		);
		await expectRefused(
			{
				event_date_id: MISSING_ID,
				quantity: 2,
				ticket_option_ids: [ talk() ],
			},
			MISMATCH
		);
	} );

	test( 'refuses a missing type and one of another event, before its disabled state', async () => {
		for ( const typeId of [ MISSING_ID, other.types.Foreign ] ) {
			await expectRefused(
				{ event_date_id: main.eventDateId, ticket_type_id: typeId },
				INVALID_TYPE
			);
		}
	} );

	test( 'answers a stale quote with the current one, before its activities', async () => {
		const res = await api.get( `${ GET_TICKETS }/viewer-context`, {
			params: { event_date_id: main.eventDateId },
		} );
		const typeId = main.types.Carta;
		const quote = ( await res.json() ).a_la_carta_quotes[ typeId ];
		expect( quote.revision ).toMatch( /^[0-9a-f]{16}$/ );

		await expectRefused(
			{
				event_date_id: main.eventDateId,
				ticket_type_id: typeId,
				quote_revision: 'stale',
				ticket_option_ids: [ foreign() ],
			},
			refusal(
				409,
				'quote_changed',
				'The prices changed while you were filling in the form. Check the updated prices and submit again.',
				{ quote: { ticket_type_id: typeId, ...quote } }
			)
		);

		const [ signup ] = await expectConfirmed( {
			event_date_id: main.eventDateId,
			ticket_type_id: typeId,
			quote_revision: quote.revision,
			ticket_option_ids: [ talk() ],
		} );
		expect( Number( signup.ticket_type_id ) ).toBe( typeId );
	} );

	test( 'accepts repeated activities, a selection per ticket and no ticket type', async () => {
		// A repeated ID counts once, so the maximum of one is not exceeded.
		await expectConfirmed( {
			event_date_id: main.eventDateId,
			ticket_type_id: main.types[ 'One activity' ],
			ticket_option_ids: [ talk(), talk(), 0 ],
		} );
		await expectConfirmed( {
			event_date_id: main.eventDateId,
			ticket_type_id: main.types[ 'One activity' ],
			quantity: 3,
			ticket_activities: [ [ talk() ], [ talk() ], [ walk() ] ],
		} );
		await expectConfirmed( {
			event_date_id: main.eventDateId,
			ticket_option_ids: [ walk() ],
		} );
	} );

	test( "sells a series date with its master's types and activities", async () => {
		const [ , child ] = series.occurrenceIds;
		const [ signup ] = await expectConfirmed( {
			event_date_id: child,
			ticket_type_id: series.types[ 'One date' ],
			ticket_option_ids: [ series.optionIds[ 'Series talk' ] ],
		} );
		expect( Number( signup.event_date_id ) ).toBe( child );

		await expectRefused(
			{
				event_date_id: child,
				ticket_type_id: series.types[ 'One date' ],
				ticket_option_ids: [ foreign() ],
			},
			INVALID_OPTION
		);
	} );

	for ( const [ title, type, dates, expected ] of [
		[ 'no chosen date', 'Pick', () => [], NO_OCCURRENCES ],
		[ 'only empty dates', 'Pick', () => [ 0 ], NO_OCCURRENCES ],
		[
			'a missing date',
			'Pick',
			( [ first ] ) => [ first, MISSING_ID ],
			INVALID_OCCURRENCE,
		],
		[
			'a date of another event, before the minimum and the price',
			'Pick unpriced',
			() => [ other.eventDateId ],
			INVALID_OCCURRENCE,
		],
		[
			'too few dates, before the price',
			'Pick unpriced',
			( [ first ] ) => [ first ],
			TOO_FEW_OCCURRENCES,
		],
		[
			'a repeated date counted once',
			'Pick',
			( [ first ] ) => [ first, first ],
			TOO_FEW_OCCURRENCES,
		],
		[
			'valid dates without a price',
			'Pick unpriced',
			( ids ) => ids,
			UNAVAILABLE,
		],
		[
			'a disabled type, before its dates',
			'Pick disabled',
			() => [],
			DISABLED,
		],
		[
			'a restricted type, before its dates',
			'Pick restricted',
			() => [ MISSING_ID ],
			RESTRICTED,
		],
	] ) {
		test( `refuses several dates with ${ title }`, async () => {
			await expectRefused(
				{
					event_date_id: series.eventDateId,
					ticket_type_id: series.types[ type ],
					event_date_ids: dates( series.occurrenceIds ),
				},
				expected
			);
		} );
	}

	test( 'sells several dates in the submitted order, from any date of the series', async () => {
		const [ first, second, third ] = series.occurrenceIds;
		const signups = await expectConfirmed( {
			event_date_id: second,
			ticket_type_id: series.types.Pick,
			event_date_ids: [ third, first, third ],
		} );
		expect(
			signups.map( ( signup ) => Number( signup.event_date_id ) )
		).toEqual( [ third, first ] );
	} );

	test( 'counts an attempt before checking the chosen dates, not before the type', async () => {
		const attempts = async () => {
			const res = await api.get( '/wp-json/fair-e2e/v1/rate-limit', {
				headers: adminHeaders,
			} );
			return ( await res.json() ).ip.count;
		};
		const before = await attempts();
		const purchase = {
			event_date_id: series.eventDateId,
			event_date_ids: [ MISSING_ID ],
		};

		await expectRefused(
			{ ...purchase, ticket_type_id: series.types[ 'Pick restricted' ] },
			RESTRICTED
		);
		expect( await attempts() ).toBe( before );

		await expectRefused(
			{ ...purchase, ticket_type_id: series.types.Pick },
			INVALID_OCCURRENCE
		);
		expect( await attempts() ).toBe( before + 1 );
	} );

	test( 'replays a known key after its type stopped being sold', async () => {
		const event = await createEvent( {
			types: [ { name: 'Soon gone', price: 0 } ],
		} );
		const purchase = {
			event_date_id: event.eventDateId,
			ticket_type_id: event.types[ 'Soon gone' ],
			email: `eligibility-${ randomUUID() }@example.test`,
			idempotency_key: randomUUID(),
		};
		const first = await buy( purchase );
		expect( first.status, JSON.stringify( first.body ) ).toBe( 200 );

		await saveTickets(
			requestSender( api, adminHeaders ),
			event.eventDateId,
			{
				types: [
					{ ...event.tickets.ticket_types[ 0 ], disabled: true },
				],
				typeDefaults: {},
				salePeriods: [
					{ ...event.tickets.sale_periods[ 0 ], ...ALWAYS_ON },
				],
			}
		);

		const saved = await records( [ event.eventDateId ] );
		expect( await buy( purchase ) ).toEqual( first );
		expect(
			await buy( {
				...purchase,
				email: `eligibility-${ randomUUID() }@example.test`,
				idempotency_key: randomUUID(),
			} )
		).toEqual( DISABLED );
		expect( await records( [ event.eventDateId ] ) ).toEqual( saved );
	} );
} );
