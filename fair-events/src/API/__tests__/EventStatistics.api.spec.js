/**
 * Live API coverage for event sales statistics: the canonical fair-events
 * route and the fair-audience path it moved from (#1726), and the capacity
 * figures it reports beside them (#1711). Tickets and revenue come from
 * Fair Events purchases and their payment links alone (#2251): a Fair
 * Audience relationship, its participant-scope activities and its ledger
 * never count.
 */

import { test, expect, request } from '@playwright/test';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { timingFields, startOf } from '../../../../e2e/support/event-timing.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

async function login( api, user, password ) {
	await api.post( '/wp-login.php', {
		form: { log: user, pwd: password, rememberme: 'forever' },
	} );
	const nonce = await api.get( '/wp-admin/admin-ajax.php?action=rest-nonce' );
	expect( nonce.ok() ).toBeTruthy();
	return { 'X-WP-Nonce': await nonce.text() };
}

function dateInTimezone( timezone ) {
	const parts = new Intl.DateTimeFormat( 'en-CA', {
		timeZone: timezone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
	} ).formatToParts( new Date() );
	const value = ( type ) =>
		parts.find( ( part ) => part.type === type ).value;
	return `${ value( 'year' ) }-${ value( 'month' ) }-${ value( 'day' ) }`;
}

function addDays( date, days ) {
	const value = new Date( `${ date }T12:00:00Z` );
	value.setUTCDate( value.getUTCDate() + days );
	return value.toISOString().slice( 0, 10 );
}

const daysBetween = ( from, to ) =>
	Math.round(
		( Date.parse( `${ to }T12:00:00Z` ) -
			Date.parse( `${ from }T12:00:00Z` ) ) /
			86400000
	);

// First day of the calendar week containing a date (0 = Sunday).
const weekStart = ( date, startOfWeek ) =>
	addDays(
		date,
		-(
			( new Date( `${ date }T12:00:00Z` ).getUTCDay() -
				startOfWeek +
				7 ) %
			7
		)
	);

// What `weekly_series` must list, worked out from the sales themselves.
function expectedWeeks( {
	sales,
	eventStart,
	eventEnd,
	today,
	historyDays,
	startOfWeek,
} ) {
	const windowStart = addDays( eventStart, -historyDays );
	const eventWeek = weekStart( eventEnd, startOfWeek );
	const weeks = [];
	for (
		let start = weekStart( windowStart, startOfWeek );
		start <= eventWeek;
		start = addDays( start, 7 )
	) {
		const end = addDays( start, 6 );
		const isEventWeek = start === eventWeek;
		if ( ! isEventWeek && ( start < windowStart || end >= today ) ) {
			continue;
		}
		const inWeek = sales.filter(
			( { date } ) => date >= start && date <= end && date <= today
		);
		weeks.push( {
			start_date: start,
			end_date: end,
			label: expect.any( String ),
			is_event_week: isEventWeek,
			// These events have no sale periods.
			sale_periods: [],
			tickets: inWeek.length,
			amount: inWeek.reduce( ( sum, { amount } ) => sum + amount, 0 ),
		} );
	}
	return weeks;
}

function runFixture( script, args, marker ) {
	const output = execFileSync(
		'npx',
		[
			'wp-env',
			'run',
			'tests-cli',
			'wp',
			'eval-file',
			`wp-content/mu-plugins/scripts/${ script }`,
			...args,
		],
		{ cwd: new URL( '../../../../', import.meta.url ), encoding: 'utf8' }
	);
	const match = output.match( new RegExp( `${ marker }:(\\{.*\\})` ) );
	if ( ! match ) {
		throw new Error( `Expected ${ marker } output, got:\n${ output }` );
	}
	return JSON.parse( match[ 1 ] );
}

function ticketFixture( action, data ) {
	return runFixture(
		'seed-event-statistics-tickets.php',
		[ action, JSON.stringify( data ) ],
		'E2E_EVENT_STATISTICS_TICKETS'
	);
}

// runFixture without blocking the event loop. A long run of blocking
// fixture calls leaves the server time to close the idle keep-alive
// connections unnoticed, and the next request then fails with "socket hang
// up".
async function runFixtureAsync( script, args, marker ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[
			'wp-env',
			'run',
			'tests-cli',
			'wp',
			'eval-file',
			`wp-content/mu-plugins/scripts/${ script }`,
			...args,
		],
		{ cwd: new URL( '../../../../', import.meta.url ), encoding: 'utf8' }
	);
	const match = stdout.match( new RegExp( `${ marker }:(\\{.*\\})` ) );
	if ( ! match ) {
		throw new Error( `Expected ${ marker } output, got:\n${ stdout }` );
	}
	return JSON.parse( match[ 1 ] );
}

function ticketFixtureAsync( action, data ) {
	return runFixtureAsync(
		'seed-event-statistics-tickets.php',
		[ action, JSON.stringify( data ) ],
		'E2E_EVENT_STATISTICS_TICKETS'
	);
}

// Connector transactions and payment links, written directly.
async function paymentFixtureAsync( action, data ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[
			'wp-env',
			'run',
			'tests-cli',
			'wp',
			'eval-file',
			'wp-content/mu-plugins/scripts/payment-readers.php',
			action,
			JSON.stringify( data ),
		],
		{ cwd: new URL( '../../../../', import.meta.url ), encoding: 'utf8' }
	);
	const match = stdout.match( /E2E_PAYMENT_READERS:(\{.*\})/ );
	if ( ! match ) {
		throw new Error( `Expected fixture output, got:\n${ stdout }` );
	}
	return JSON.parse( match[ 1 ] );
}

const NAMESPACES = [ 'fair-events/v1', 'fair-audience/v1' ];

const statisticsPath = ( namespace, eventDateId ) =>
	`/wp-json/${ namespace }/event-dates/${ eventDateId }/statistics`;

const confirmed = ( ...activities ) => ( {
	status: 'confirmed',
	activities,
} );

test.describe( 'EventStatisticsController', () => {
	// Several tests seed through a dozen or more sequential WP-CLI fixture
	// calls, each taking seconds, which overruns the default 30s budget.
	test.describe.configure( { timeout: 120 * 1000 } );

	let api;
	let anonymousApi;
	let subscriberApi;
	let subscriberHeaders;
	let adminHeaders;
	let originalTimezone;
	let testTimezone;
	let originalStartOfWeek;
	let currencyPinned = false;
	let originalCurrency;
	let today;
	const eventIds = [];
	const participantIds = [];
	const transactionIds = [];
	const occurrences = {};
	let series;
	const username = `statistics-subscriber-${ Date.now() }`;
	const password = 'Statistics-test-1514!';

	async function createOccurrence(
		name,
		startOffset,
		endOffset = startOffset
	) {
		const post = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: {
				title: `Statistics ${ name } ${ Date.now() }`,
				status: 'publish',
			},
		} );
		expect( post.ok() ).toBeTruthy();
		const eventId = ( await post.json() ).id;
		eventIds.push( eventId );

		const date = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Statistics ${ name } date`,
				...timingFields(
					`${ addDays( today, startOffset ) } 10:00:00`,
					`${ addDays( today, endOffset ) } 22:00:00`
				),
			},
		} );
		expect( date.ok() ).toBeTruthy();
		const eventDateId = ( await date.json() ).id;
		const link = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{ headers: adminHeaders, data: { event_id: eventId } }
		);
		expect( link.ok() ).toBeTruthy();
		return { eventId, eventDateId };
	}

	// A one-ticket Events purchase made on a day, as an offset from today.
	function purchase( eventDateId, offset, extra = {} ) {
		return ticketFixture( 'signup', {
			eventDateId,
			quantity: 1,
			createdAt: `${ addDays( today, offset ) } 12:00:00`,
			units: [ confirmed() ],
			...extra,
		} ).signupId;
	}

	// A Connector attempt, linked to purchases with the amount each gets.
	async function payment( allocations, date, options = {} ) {
		const createdAt = `${ date } 12:00:00`;
		const total =
			options.total ??
			allocations.reduce( ( sum, [ , amount ] ) => sum + amount, 0 );
		const { transactionId } = await paymentFixtureAsync( 'transaction', {
			amount: total,
			currency: options.currency ?? 'EUR',
			status: options.status ?? 'paid',
			createdAt,
		} );
		transactionIds.push( transactionId );
		for ( const [ signupId, amount ] of allocations ) {
			await paymentFixtureAsync( 'link', {
				signupId,
				transactionId,
				amount,
				currency: options.currency ?? 'EUR',
				createdAt,
			} );
		}
		return transactionId;
	}

	async function addRelationship( eventDateId, label = 'signed_up' ) {
		const participant = await api.post(
			'/wp-json/fair-audience/v1/participants',
			{
				headers: adminHeaders,
				data: {
					name: 'Statistics ticket holder',
					email: `statistics-ticket-${ Date.now() }-${
						participantIds.length
					}@example.test`,
				},
			}
		);
		expect( participant.ok() ).toBeTruthy();
		const participantId = ( await participant.json() ).id;
		participantIds.push( participantId );
		if ( ! eventDateId ) {
			return { participantId };
		}
		// Written directly, as a registration from before the migration: the
		// organizer route would give it a Fair Events purchase (#2253).
		const { relationshipId } = await ticketFixtureAsync( 'relationship', {
			eventDateId,
			participantId,
			label,
		} );
		expect( relationshipId ).toBeGreaterThan( 0 );
		return { participantId, relationshipId };
	}

	// Every assertion runs against the canonical route; the compatibility
	// alias must answer with the same body.
	async function getStatistics( eventDateId ) {
		const [ canonical, legacy ] = await Promise.all(
			NAMESPACES.map( async ( namespace ) => {
				const response = await api.get(
					statisticsPath( namespace, eventDateId ),
					{ headers: adminHeaders }
				);
				expect( response.ok() ).toBeTruthy();
				return response.json();
			} )
		);
		expect( legacy ).toEqual( canonical );
		return canonical;
	}

	// One answer for a history range, the same on both namespaces.
	async function getRange( eventDateId, days ) {
		const [ canonical, legacy ] = await Promise.all(
			NAMESPACES.map( async ( namespace ) => {
				const response = await api.get(
					`${ statisticsPath( namespace, eventDateId ) }?history_days=${ days }`,
					{ headers: adminHeaders }
				);
				expect( response.ok() ).toBeTruthy();
				return response.json();
			} )
		);
		expect( legacy ).toEqual( canonical );
		return canonical;
	}

	async function updateSettings( data ) {
		const response = await api.post( '/wp-json/wp/v2/settings', {
			headers: adminHeaders,
			data,
		} );
		expect( response.ok() ).toBeTruthy();
	}

	// One-ticket purchases at exact site-local times, each paid that day.
	async function seedSales( eventDateId, sales ) {
		for ( const sale of sales ) {
			const { signupId } = await ticketFixtureAsync( 'signup', {
				eventDateId,
				quantity: 1,
				createdAt: `${ sale.date } ${ sale.time ?? '12:00:00' }`,
				units: [ confirmed() ],
			} );
			await payment( [ [ signupId, sale.amount ] ], sale.date );
		}
	}

	// What TicketCapacity itself counts, through the test-only route.
	async function capacityCounts( {
		eventDateIds = [],
		ticketTypeIds = [],
		options = [],
	} ) {
		const params = new URLSearchParams();
		eventDateIds.forEach( ( id ) =>
			params.append( 'event_date_ids[]', id )
		);
		ticketTypeIds.forEach( ( id ) =>
			params.append( 'ticket_type_ids[]', id )
		);
		options.forEach( ( pair ) => params.append( 'options[]', pair ) );
		const response = await api.get(
			`/wp-json/fair-e2e/v1/ticket-capacity?${ params }`,
			{ headers: adminHeaders }
		);
		expect( response.ok() ).toBeTruthy();
		return response.json();
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		anonymousApi = await request.newContext( { baseURL: BASE_URL } );
		adminHeaders = await login( api, ADMIN_USER, ADMIN_PASSWORD );

		const settingsResponse = await api.get( '/wp-json/wp/v2/settings', {
			headers: adminHeaders,
		} );
		expect( settingsResponse.ok() ).toBeTruthy();
		const settings = await settingsResponse.json();
		originalTimezone = settings.timezone;
		originalStartOfWeek = settings.start_of_week;
		const utcHour = new Date().getUTCHours();
		testTimezone = utcHour < 10 ? 'Pacific/Honolulu' : 'Pacific/Kiritimati';
		await updateSettings( { timezone: testTimezone } );
		today = dateInTimezone( testTimezone );
		expect( today ).not.toBe( new Date().toISOString().slice( 0, 10 ) );

		// Revenue sums only the site currency, and the rows here are EUR:
		// pin it, whatever an earlier spec in the shard left behind.
		originalCurrency = (
			await paymentFixtureAsync( 'currency', { currency: 'EUR' } )
		).previous;
		currencyPinned = true;

		occurrences.upcoming = await createOccurrence( 'upcoming', 10 );
		occurrences.farFuture = await createOccurrence( 'far future', 40 );
		occurrences.ongoing = await createOccurrence( 'ongoing', -2, 2 );
		occurrences.completed = await createOccurrence( 'completed', -5, -3 );
		occurrences.qualifying = await createOccurrence( 'qualifying', 12 );
		occurrences.tickets = await createOccurrence( 'tickets', 10 );
		occurrences.capacity = await createOccurrence( 'capacity', 10 );

		occurrences.upcoming.firstSignupId = purchase(
			occurrences.upcoming.eventDateId,
			-20
		);
		occurrences.upcoming.secondSignupId = purchase(
			occurrences.upcoming.eventDateId,
			0
		);
		// One confirmed purchase; unpaid purchases and every kind of Fair
		// Audience relationship never count.
		purchase( occurrences.qualifying.eventDateId, -1 );
		purchase( occurrences.qualifying.eventDateId, -1, {
			status: 'pending_payment',
			units: [ { status: 'pending_payment' } ],
			holdMinutes: 15,
		} );
		purchase( occurrences.qualifying.eventDateId, -1, {
			status: 'failed',
			units: [ { status: 'failed' } ],
		} );
		for ( const label of [ 'signed_up', 'interested', 'collaborator' ] ) {
			await addRelationship( occurrences.qualifying.eventDateId, label );
		}

		const user = await api.post( '/wp-json/wp/v2/users', {
			headers: adminHeaders,
			data: {
				username,
				password,
				email: `${ username }@example.test`,
				roles: [ 'subscriber' ],
			},
		} );
		expect( user.ok() ).toBeTruthy();
		subscriberApi = await request.newContext( { baseURL: BASE_URL } );
		subscriberHeaders = await login( subscriberApi, username, password );
	} );

	test( 'aggregates payment history and excludes inconsistent currencies', async () => {
		const first = occurrences.upcoming.firstSignupId;
		const second = occurrences.upcoming.secondSignupId;
		// One payment shared by both purchases counts once, as its
		// allocations.
		await payment(
			[
				[ first, 4 ],
				[ second, 6 ],
			],
			addDays( today, -25 )
		);
		await payment( [ [ first, 7.5 ] ], addDays( today, -5 ) );
		// A failed attempt and a refund-labelled record never count.
		await payment( [ [ first, 99 ] ], addDays( today, -1 ), {
			status: 'failed',
		} );
		const refund = await payment( [], addDays( today, -2 ), {
			total: 2.5,
		} );
		await paymentFixtureAsync( 'link', {
			signupId: first,
			transactionId: refund,
			amount: 0,
			role: 'legacy_refund_record',
			createdAt: `${ addDays( today, -2 ) } 12:00:00`,
		} );
		await payment( [ [ first, 30 ] ], today, { currency: 'USD' } );

		const body = await getStatistics( occurrences.upcoming.eventDateId );
		expect( body.currency ).toBe( 'EUR' );
		expect( body.total_sales ).toBe( 2 );
		expect( body.revenue_state ).toBe( 'available' );
		expect( body.total_sales_amount ).toBe( 17.5 );
		expect( body.excluded_currencies ).toEqual( [ 'USD' ] );
		expect( body ).not.toHaveProperty( 'payment_readers' );
		expect( body.amount_series.map( ( point ) => point.date ) ).toEqual(
			body.series.map( ( point ) => point.date )
		);
		expect( body.amount_series.map( ( point ) => point.label ) ).toEqual(
			body.series.map( ( point ) => point.label )
		);
		expect( body.amount_series[ 0 ].amount ).toBe( 10 );
		expect(
			body.amount_series.find(
				( point ) => point.date === addDays( today, -5 )
			).amount
		).toBe( 17.5 );
		expect(
			body.amount_series.find(
				( point ) => point.date === addDays( today, -2 )
			).amount
		).toBe( 17.5 );
		expect(
			body.amount_series.findLast(
				( point ) => typeof point.amount === 'number'
			).amount
		).toBe( body.total_sales_amount );
		expect( body.amount_series.at( -1 ).amount ).toBeNull();
	} );

	test.afterAll( async () => {
		// First, over WP-CLI: a failing request below must not leave the
		// site currency pinned for the rest of the shard.
		if ( currencyPinned ) {
			await paymentFixtureAsync( 'currency', {
				currency: originalCurrency,
			} );
		}
		if ( transactionIds.length ) {
			await paymentFixtureAsync( 'cleanup', { transactionIds } );
		}
		await ticketFixtureAsync( 'cleanup', {
			eventDateIds: Object.values( occurrences ).map(
				( occurrence ) => occurrence.eventDateId
			),
			configuredEventDateIds: occurrences.capacity
				? [ occurrences.capacity.eventDateId ]
				: [],
		} );
		if ( series ) {
			await ticketFixtureAsync( 'cleanup', {
				eventDateIds: series.occurrenceIds,
			} );
			await runFixtureAsync(
				'cleanup-event.php',
				[ String( series.eventId ), String( series.eventDateId ) ],
				'E2E_CLEANUP'
			);
		}
		if ( adminHeaders && originalTimezone !== undefined ) {
			await api.post( '/wp-json/wp/v2/settings', {
				headers: adminHeaders,
				data: {
					timezone: originalTimezone,
					start_of_week: originalStartOfWeek,
				},
			} );
		}
		for ( const id of participantIds ) {
			await api.delete(
				`/wp-json/fair-audience/v1/participants/${ id }`,
				{
					headers: adminHeaders,
				}
			);
		}
		const users = await api.get( '/wp-json/wp/v2/users', {
			headers: adminHeaders,
			params: { search: username },
		} );
		if ( users.ok() ) {
			for ( const user of await users.json() ) {
				await api.delete( `/wp-json/wp/v2/users/${ user.id }`, {
					headers: adminHeaders,
					params: { force: 'true', reassign: '1' },
				} );
			}
		}
		for ( const eventId of eventIds ) {
			await api.delete( `/wp-json/wp/v2/fair_event/${ eventId }`, {
				headers: adminHeaders,
				params: { force: 'true' },
			} );
		}
		await api?.dispose();
		await anonymousApi?.dispose();
		await subscriberApi?.dispose();
	} );

	test( 'counts confirmed tickets, unbackfilled purchases, and per-ticket activities, never relationships', async () => {
		const eventDateId = occurrences.tickets.eventDateId;
		const at = ( offset, time = '12:00:00' ) =>
			`${ addDays( today, offset ) } ${ time }`;
		const signup = ( participantId, createdAt, units, extra = {} ) =>
			ticketFixture( 'signup', {
				eventDateId,
				participantId,
				quantity: units.length,
				createdAt,
				units,
				...extra,
			} );
		const yoga = { optionId: 900001, name: 'Yoga' };
		const acro = { optionId: 900002, name: 'Acro' };
		const thai = { optionId: 900003, name: 'Thai' };
		const otherYoga = { optionId: 900005, name: 'Yoga' };

		// One participant, two purchases: three tickets, then one more.
		const buyer = await addRelationship( eventDateId );
		const threeTickets = signup( buyer.participantId, at( -6 ), [
			confirmed( yoga, acro ),
			confirmed( yoga ),
			confirmed(),
		] );
		const oneMore = signup( buyer.participantId, at( -4 ), [
			confirmed( acro ),
		] );
		// A refunded sibling and a pending activity hold do not count; an
		// activity with the same name but another ID stays separate.
		signup(
			( await addRelationship( eventDateId ) ).participantId,
			at( -4 ),
			[
				confirmed( otherYoga, { ...thai, status: 'pending_payment' } ),
				{ status: 'refunded', activities: [ acro ] },
			]
		);
		// Pending, failed and expired tickets are not confirmed sales.
		const unpaid = ( await addRelationship( eventDateId ) ).participantId;
		signup( unpaid, at( -5 ), [
			{ status: 'pending_payment' },
			{ status: 'failed' },
		] );
		signup( unpaid, at( -5 ), [ { status: 'expired' } ] );
		signup( unpaid, at( -5 ), [], {
			quantity: 1,
			status: 'pending_payment',
		} );
		// Historical signups without ticket rows count by quantity: before
		// the chart window, with no activities...
		signup( null, at( -30 ), [], { quantity: 2 } );
		// ...and the same with one and with two tickets, whose holders also
		// hold participant-scope activities in Fair Audience, which never
		// count.
		const single = await addRelationship( eventDateId );
		signup( single.participantId, at( -2 ), [], { quantity: 1 } );
		ticketFixture( 'participant-option', {
			relationshipId: single.relationshipId,
			...yoga,
		} );
		const ambiguous = await addRelationship( eventDateId );
		signup( ambiguous.participantId, at( -2 ), [], { quantity: 2 } );
		ticketFixture( 'participant-option', {
			relationshipId: ambiguous.relationshipId,
			...acro,
		} );
		// A partial backfill counts its rows only, at a late local hour.
		signup( null, at( -1, '23:30:00' ), [ confirmed(), confirmed() ], {
			quantity: 3,
		} );
		// A relationship with no purchase behind it and its activity are
		// not an admission or an activity.
		const legacy = await addRelationship( eventDateId );
		ticketFixture( 'participant-option', {
			relationshipId: legacy.relationshipId,
			...thai,
		} );

		let body = await getStatistics( eventDateId );
		expect( body.total_tickets ).toBe( 12 );
		expect( body.total_sales ).toBe( body.total_tickets );
		expect( body.revenue_state ).toBe( 'available' );
		expect( body.total_sales_amount ).toBe( 0 );
		expect( body ).not.toHaveProperty(
			'tickets_without_activity_assignment'
		);
		expect( body.incomplete_ticket_backfills ).toBe( 1 );
		const totalOn = ( offset ) =>
			body.series.find(
				( point ) => point.date === addDays( today, offset )
			).total;
		expect( body.series[ 0 ].total ).toBe( 2 );
		expect( totalOn( -6 ) ).toBe( 5 );
		expect( totalOn( -5 ) ).toBe( 5 );
		expect( totalOn( -4 ) ).toBe( 7 );
		expect( totalOn( -3 ) ).toBe( 7 );
		expect( totalOn( -2 ) ).toBe( 10 );
		expect( totalOn( -1 ) ).toBe( 12 );
		expect( totalOn( 0 ) ).toBe( 12 );
		expect( body.tickets_per_activity ).toEqual( [
			{ id: 900002, name: 'Acro', count: 2 },
			{ id: 900001, name: 'Yoga', count: 2 },
			{ id: 900005, name: 'Yoga', count: 1 },
		] );
		expect( body.activities_per_ticket ).toEqual( [
			{ activities: 0, tickets: 8 },
			{ activities: 1, tickets: 3 },
			{ activities: 2, tickets: 1 },
		] );
		// Capacity counts the same purchases: the relationship takes no
		// place.
		expect( body.event_capacity.taken ).toBe( body.total_tickets );
		expect( JSON.stringify( body ) ).not.toMatch( /@example\.test/ );

		// A transfer changes nothing; each cancellation or refund removes one.
		const second = await addRelationship( null );
		ticketFixture( 'transfer', {
			ticketId: threeTickets.ticketIds[ 1 ],
			holderParticipantId: second.participantId,
		} );
		expect( ( await getStatistics( eventDateId ) ).total_tickets ).toBe(
			12
		);
		ticketFixture( 'ticket-status', {
			ticketId: threeTickets.ticketIds[ 2 ],
			status: 'cancelled',
		} );
		body = await getStatistics( eventDateId );
		expect( body.total_tickets ).toBe( 11 );
		expect( body.activities_per_ticket[ 0 ] ).toEqual( {
			activities: 0,
			tickets: 7,
		} );
		ticketFixture( 'ticket-status', {
			ticketId: oneMore.ticketIds[ 0 ],
			status: 'refunded',
		} );
		body = await getStatistics( eventDateId );
		expect( body.total_tickets ).toBe( 10 );
		expect( body.total_sales_amount ).toBe( 0 );
		expect(
			body.tickets_per_activity.find( ( row ) => row.id === 900002 ).count
		).toBe( 1 );
	} );

	test( 'counts whole-series tickets once on each applicable occurrence', async () => {
		series = runFixture(
			'seed-event.php',
			[ 'three-ticket-scopes', JSON.stringify( { omitMulti: true } ) ],
			'E2E_SEED'
		);
		const [ masterId, firstId, secondId ] = series.occurrenceIds;
		const starts = {};
		for ( const id of series.occurrenceIds ) {
			const response = await api.get(
				`/wp-json/fair-events/v1/event-dates/${ id }`,
				{ headers: adminHeaders }
			);
			expect( response.ok() ).toBeTruthy();
			starts[ id ] = startOf( await response.json() );
		}
		const [ wholeSeriesTypeId ] = series.extraTypeIds;
		const hourAfter = ( datetime ) =>
			datetime.replace(
				/ (\d\d):/,
				( _, hour ) =>
					` ${ String( Number( hour ) + 1 ).padStart( 2, '0' ) }:`
			);
		const dayBefore = ( datetime ) =>
			`${ addDays( datetime.slice( 0, 10 ), -1 ) } 12:00:00`;

		// Bought before the series starts: applies to every occurrence.
		ticketFixture( 'signup', {
			eventDateId: masterId,
			participantId: ( await addRelationship( null ) ).participantId,
			ticketTypeId: wholeSeriesTypeId,
			quantity: 2,
			createdAt: dayBefore( starts[ masterId ] ),
			units: [
				confirmed( { optionId: 900001, name: 'Yoga' } ),
				confirmed(),
			],
		} );
		// Bought from the second occurrence after it started: third only.
		ticketFixture( 'signup', {
			eventDateId: firstId,
			participantId: ( await addRelationship( null ) ).participantId,
			ticketTypeId: wholeSeriesTypeId,
			quantity: 1,
			createdAt: hourAfter( starts[ firstId ] ),
			units: [ confirmed() ],
		} );
		// A single-session ticket stays on its own occurrence.
		ticketFixture( 'signup', {
			eventDateId: firstId,
			participantId: ( await addRelationship( null ) ).participantId,
			ticketTypeId: series.ticketTypeId,
			quantity: 1,
			createdAt: dayBefore( starts[ masterId ] ),
			units: [ confirmed() ],
		} );

		const master = await getStatistics( masterId );
		const first = await getStatistics( firstId );
		const second = await getStatistics( secondId );
		expect( master.total_tickets ).toBe( 2 );
		expect( first.total_tickets ).toBe( 3 );
		expect( second.total_tickets ).toBe( 3 );
		expect( second.tickets_per_activity ).toEqual( [
			{ id: 900001, name: 'Yoga', count: 1 },
		] );
		expect( second.activities_per_ticket ).toEqual( [
			{ activities: 0, tickets: 2 },
			{ activities: 1, tickets: 1 },
		] );

		// Capacity (#1711): limits are configured on the series master. The
		// event and activity limits apply to each date on its own; a ticket
		// type's limit is one pool for the whole series.
		const [ workshopId ] = ticketFixture( 'configure', {
			eventDateId: masterId,
			eventCapacity: 3,
			options: [ { name: 'Series workshop', capacity: 2 } ],
		} ).optionIds;
		ticketFixture( 'ticket-type-limit', {
			ticketTypeId: wholeSeriesTypeId,
			capacity: 2,
		} );
		const workshop = { optionId: workshopId, name: 'Series workshop' };
		// Another pass bought before the series starts: every date.
		ticketFixture( 'signup', {
			eventDateId: masterId,
			participantId: null,
			ticketTypeId: wholeSeriesTypeId,
			quantity: 1,
			createdAt: dayBefore( starts[ masterId ] ),
			units: [ confirmed( workshop ) ],
		} );
		// A single-session ticket on the second date.
		ticketFixture( 'signup', {
			eventDateId: firstId,
			participantId: null,
			ticketTypeId: series.ticketTypeId,
			quantity: 1,
			createdAt: dayBefore( starts[ masterId ] ),
			units: [ confirmed( workshop ) ],
		} );
		// A single-session ticket on the third date, held for payment.
		ticketFixture( 'signup', {
			eventDateId: secondId,
			participantId: null,
			ticketTypeId: series.ticketTypeId,
			quantity: 1,
			status: 'pending_payment',
			holdMinutes: 30,
			createdAt: dayBefore( starts[ masterId ] ),
			units: [ { status: 'pending_payment', activities: [ workshop ] } ],
		} );

		const counts = await capacityCounts( {
			eventDateIds: series.occurrenceIds,
			ticketTypeIds: [ series.ticketTypeId, wholeSeriesTypeId ],
			options: series.occurrenceIds.map(
				( id ) => `${ workshopId }:${ id }`
			),
		} );
		const expectedEvent = {
			[ masterId ]: { taken: 3, capacity: 3, remaining: 0, over: 0 },
			[ firstId ]: { taken: 5, capacity: 3, remaining: 0, over: 2 },
			[ secondId ]: { taken: 5, capacity: 3, remaining: 0, over: 2 },
		};
		const expectedWorkshop = {
			[ masterId ]: { taken: 1, capacity: 2, remaining: 1, over: 0 },
			[ firstId ]: { taken: 2, capacity: 2, remaining: 0, over: 0 },
			[ secondId ]: { taken: 2, capacity: 2, remaining: 0, over: 0 },
		};
		for ( const id of series.occurrenceIds ) {
			const body = await getStatistics( id );
			expect( body.event_capacity ).toEqual( expectedEvent[ id ] );
			expect( body.event_capacity.taken ).toBe(
				counts.event_dates[ id ]
			);
			// The same shared pools, whichever date is selected.
			expect( body.ticket_type_capacity ).toEqual( [
				{
					id: series.ticketTypeId,
					name: 'Single Session',
					series_wide: true,
					taken: 3,
					capacity: null,
					remaining: null,
					over: 0,
				},
				{
					id: wholeSeriesTypeId,
					name: 'Full Series Pass',
					series_wide: true,
					taken: 4,
					capacity: 2,
					remaining: 0,
					over: 2,
				},
			] );
			for ( const row of body.ticket_type_capacity ) {
				expect( row.taken ).toBe( counts.ticket_types[ row.id ] );
			}
			expect( body.activity_capacity ).toEqual( [
				{
					id: workshopId,
					name: 'Series workshop',
					...expectedWorkshop[ id ],
				},
			] );
			expect( body.activity_capacity[ 0 ].taken ).toBe(
				counts.ticket_options[ `${ workshopId }:${ id }` ]
			);
		}
	} );

	test( 'reports places taken against event, ticket type, and activity limits', async () => {
		const eventDateId = occurrences.capacity.eventDateId;
		const createdAt = `${ addDays( today, -1 ) } 12:00:00`;
		const {
			ticketTypeIds: [ limitedId, openId ],
			optionIds: [ workshopId, floorId ],
		} = await ticketFixtureAsync( 'configure', {
			eventDateId,
			eventCapacity: 5,
			ticketTypes: [
				{ name: 'Limited', capacity: 3 },
				{ name: 'Open', capacity: null },
			],
			options: [
				{ name: 'Workshop', capacity: 2 },
				{ name: 'Open floor', capacity: null },
			],
		} );
		const workshop = { optionId: workshopId, name: 'Workshop' };
		const floor = { optionId: floorId, name: 'Open floor' };
		const signup = ( ticketTypeId, units, extra = {} ) =>
			ticketFixtureAsync( 'signup', {
				eventDateId,
				participantId: null,
				ticketTypeId,
				quantity: units.length,
				createdAt,
				units,
				...extra,
			} );

		// Two tickets of one purchase choosing the same activity take one
		// place each.
		const pair = await signup( limitedId, [
			confirmed( workshop ),
			confirmed( workshop ),
		] );
		// A running payment hold takes its places; a lapsed one does not.
		await signup(
			limitedId,
			[ { status: 'pending_payment', activities: [ floor ] } ],
			{ status: 'pending_payment', holdMinutes: 30 }
		);
		await signup(
			limitedId,
			[ { status: 'pending_payment', activities: [ workshop ] } ],
			{ status: 'pending_payment', holdMinutes: -5 }
		);
		// Cancelled and refunded tickets release their places.
		await signup( openId, [
			confirmed(),
			{ status: 'cancelled', activities: [ workshop ] },
			{ status: 'refunded' },
		] );
		// A booking past the activity's and the event's limit, and an
		// activity hold that ran out.
		await signup( openId, [
			confirmed( workshop ),
			confirmed( {
				...workshop,
				status: 'pending_payment',
				holdMinutes: -5,
			} ),
		] );

		let body = await getStatistics( eventDateId );
		// Confirmed sales leave the payment hold out; capacity counts it.
		expect( body.total_tickets ).toBe( 5 );
		expect( body.event_capacity ).toEqual( {
			taken: 6,
			capacity: 5,
			remaining: 0,
			over: 1,
		} );
		expect( body.ticket_type_capacity ).toEqual( [
			{
				id: limitedId,
				name: 'Limited',
				series_wide: false,
				taken: 3,
				capacity: 3,
				remaining: 0,
				over: 0,
			},
			{
				id: openId,
				name: 'Open',
				series_wide: false,
				taken: 3,
				capacity: null,
				remaining: null,
				over: 0,
			},
		] );
		expect( body.activity_capacity ).toEqual( [
			{
				id: workshopId,
				name: 'Workshop',
				taken: 3,
				capacity: 2,
				remaining: 0,
				over: 1,
			},
			{
				id: floorId,
				name: 'Open floor',
				taken: 1,
				capacity: null,
				remaining: null,
				over: 0,
			},
		] );

		// The figures are the capacity service's own counts.
		const counts = await capacityCounts( {
			eventDateIds: [ eventDateId ],
			ticketTypeIds: [ limitedId, openId ],
			options: [ workshopId, floorId ].map(
				( id ) => `${ id }:${ eventDateId }`
			),
		} );
		expect( body.event_capacity.taken ).toBe(
			counts.event_dates[ eventDateId ]
		);
		for ( const row of body.ticket_type_capacity ) {
			expect( row.taken ).toBe( counts.ticket_types[ row.id ] );
		}
		for ( const row of body.activity_capacity ) {
			expect( row.taken ).toBe(
				counts.ticket_options[ `${ row.id }:${ eventDateId }` ]
			);
		}

		// Aggregates only: no buyer details.
		expect( JSON.stringify( body ) ).not.toMatch(
			/@example\.test|Statistics buyer/
		);

		// Cancelling a ticket releases its event, type and activity places.
		await ticketFixtureAsync( 'ticket-status', {
			ticketId: pair.ticketIds[ 0 ],
			status: 'cancelled',
		} );
		body = await getStatistics( eventDateId );
		expect( body.event_capacity ).toEqual( {
			taken: 5,
			capacity: 5,
			remaining: 0,
			over: 0,
		} );
		expect( body.ticket_type_capacity[ 0 ] ).toMatchObject( {
			taken: 2,
			remaining: 1,
			over: 0,
		} );
		expect( body.activity_capacity[ 0 ] ).toMatchObject( {
			taken: 2,
			remaining: 0,
			over: 0,
		} );
	} );

	test( 'reports unlimited, empty capacity for an event without limits', async () => {
		const body = await getStatistics( occurrences.farFuture.eventDateId );
		expect( body.event_capacity ).toEqual( {
			taken: 0,
			capacity: null,
			remaining: null,
			over: 0,
		} );
		expect( body.ticket_type_capacity ).toEqual( [] );
		expect( body.activity_capacity ).toEqual( [] );
	} );

	test( 'includes the event display name for chart labels', async () => {
		const body = await getStatistics( occurrences.upcoming.eventDateId );
		expect( typeof body.event_name ).toBe( 'string' );
		expect( body.event_name ).toMatch( /^Statistics upcoming/ );
		expect( body.event_name ).toBe( body.event_name.trim() );
	} );

	for ( const namespace of NAMESPACES ) {
		test( `rejects anonymous and insufficient-capability requests on ${ namespace }`, async () => {
			const endpoint = statisticsPath(
				namespace,
				occurrences.upcoming.eventDateId
			);
			expect( ( await anonymousApi.get( endpoint ) ).status() ).toBe(
				401
			);
			expect(
				(
					await subscriberApi.get( endpoint, {
						headers: subscriberHeaders,
					} )
				).status()
			).toBe( 403 );
		} );

		test( `returns 404 for a missing occurrence on ${ namespace }`, async () => {
			const response = await api.get(
				statisticsPath( namespace, 999999999 ),
				{ headers: adminHeaders }
			);
			expect( response.status() ).toBe( 404 );
		} );

		test( `registers a single GET handler on ${ namespace }`, async () => {
			const response = await api.get( `/wp-json/${ namespace }`, {
				headers: adminHeaders,
			} );
			expect( response.ok() ).toBeTruthy();
			const { routes } = await response.json();
			const route =
				routes[
					`/${ namespace }/event-dates/(?P<event_date_id>\\d+)/statistics`
				];
			expect( route ).toBeDefined();
			expect(
				route.endpoints.filter( ( endpoint ) =>
					endpoint.methods.includes( 'GET' )
				)
			).toHaveLength( 1 );
		} );
	}

	test( 'keeps an upcoming event horizon with null future totals', async () => {
		const body = await getStatistics( occurrences.upcoming.eventDateId );
		expect( body.start_date ).toBe( addDays( today, 10 ) );
		expect( body.end_date ).toBe( addDays( today, 10 ) );
		expect( body.history_days ).toBe( 30 );
		expect( body.series[ 0 ].date ).toBe( addDays( today, -20 ) );
		expect( body.series[ 0 ].total ).toBe( 1 );
		const lastRecorded = body.series.findLast(
			( point ) => typeof point.total === 'number'
		);
		expect( lastRecorded ).toMatchObject( {
			date: today,
			total: 2,
		} );
		expect( lastRecorded.label ).toContain( '10 days before' );
		expect( body.series.at( -1 ) ).toMatchObject( {
			date: addDays( today, 10 ),
			label: 'Day of the event',
			total: null,
		} );
		expect( body.total_sales ).toBe( 2 );
		expect( lastRecorded.total ).toBe( body.total_sales );
		expect(
			body.series
				.filter( ( point ) => point.date > today )
				.every( ( point ) => point.total === null )
		).toBe( true );
	} );

	test( 'charts each history range with opening balances and empty days', async () => {
		occurrences.history = await createOccurrence( 'history', 10 );
		const { eventDateId } = occurrences.history;
		// Sales 95, 60, 30 and 13 days before the event, which starts in 10.
		const sales = [
			{ offset: -85, amount: 10 },
			{ offset: -50, amount: 20 },
			{ offset: -20, amount: 30 },
			{ offset: -3, amount: 40 },
		];
		for ( const sale of sales ) {
			const { signupId } = await ticketFixtureAsync( 'signup', {
				eventDateId,
				quantity: 1,
				createdAt: `${ addDays( today, sale.offset ) } 12:00:00`,
				units: [ confirmed() ],
			} );
			await payment(
				[ [ signupId, sale.amount ] ],
				addDays( today, sale.offset )
			);
		}

		// Each range's first point, as an offset from today.
		const firstOffsets = { 30: -20, 60: -50, 90: -80, 180: -170 };
		const byDefault = await getStatistics( eventDateId );
		for ( const [ days, firstOffset ] of Object.entries( firstOffsets ) ) {
			const body = await getRange( eventDateId, days );
			expect( body.history_days ).toBe( Number( days ) );
			expect( body.series ).toHaveLength( Number( days ) + 1 );
			expect( body.series[ 0 ] ).toMatchObject( {
				date: addDays( today, firstOffset ),
				label: `${ days } days before the event`,
			} );
			expect( body.series.at( -1 ) ).toMatchObject( {
				date: addDays( today, 10 ),
				label: 'Day of the event',
				total: null,
			} );
			expect( body.amount_series.map( ( point ) => point.date ) ).toEqual(
				body.series.map( ( point ) => point.date )
			);

			// Every recorded point holds all sales up to its day, those
			// before the window included and each counted once; days without
			// sales repeat the running total. Future points stay null.
			body.series.forEach( ( point, index ) => {
				const upTo = sales.filter(
					( sale ) => addDays( today, sale.offset ) <= point.date
				);
				const recorded = point.date <= today;
				expect( {
					date: point.date,
					total: point.total,
					amount: body.amount_series[ index ].amount,
				} ).toEqual( {
					date: point.date,
					total: recorded ? upTo.length : null,
					amount: recorded
						? upTo.reduce( ( sum, sale ) => sum + sale.amount, 0 )
						: null,
				} );
			} );
			expect(
				body.series.findLast(
					( point ) => typeof point.total === 'number'
				).total
			).toBe( 4 );
			expect( body.total_tickets ).toBe( 4 );
			expect( body.total_sales_amount ).toBe( 100 );
			if ( Number( days ) === 30 ) {
				expect( body ).toEqual( byDefault );
			}
		}

		// A sale on the window's first day counts once, not also in the
		// opening balance.
		const sixty = await getRange( eventDateId, 60 );
		expect( sixty.series[ 0 ].total ).toBe( 2 );
		expect( sixty.series[ 1 ].total ).toBe( 2 );
	} );

	for ( const namespace of NAMESPACES ) {
		test( `rejects unsupported history ranges on ${ namespace }`, async () => {
			const endpoint = statisticsPath(
				namespace,
				occurrences.upcoming.eventDateId
			);
			for ( const value of [
				'0',
				'27',
				'45',
				'365',
				'-30',
				'60.5',
				'abc',
			] ) {
				const response = await api.get(
					`${ endpoint }?history_days=${ value }`,
					{ headers: adminHeaders }
				);
				expect( { value, status: response.status() } ).toEqual( {
					value,
					status: 400,
				} );
				expect( ( await response.json() ).code ).toBe(
					'rest_invalid_param'
				);
			}
		} );
	}

	test( 'weekly sales list completed weeks per range and start of week, then the event week', async () => {
		occurrences.weekly = await createOccurrence( 'weekly', 10 );
		const { eventDateId } = occurrences.weekly;
		const eventDay = addDays( today, 10 );
		// The last second of one week and the first of the next, for Monday
		// and Sunday starts; a sale today, in an unfinished week unless the
		// event is in it; and one before the shorter windows.
		const monday = weekStart( addDays( today, -8 ), 1 );
		const sales = [
			{ date: addDays( today, -60 ), amount: 5 },
			{ date: addDays( monday, -2 ), time: '23:59:59', amount: 1.1 },
			{ date: addDays( monday, -1 ), time: '00:00:00', amount: 2.2 },
			{ date: addDays( monday, -1 ), time: '23:59:59', amount: 4.4 },
			{ date: monday, time: '00:00:00', amount: 8.8 },
			{ date: today, amount: 16 },
		];
		await seedSales( eventDateId, sales );

		try {
			for ( const startOfWeek of [ 1, 0 ] ) {
				await updateSettings( { start_of_week: startOfWeek } );
				for ( const historyDays of [ 30, 60, 90, 180 ] ) {
					const body = await getRange( eventDateId, historyDays );
					const expected = expectedWeeks( {
						sales,
						eventStart: eventDay,
						eventEnd: eventDay,
						today,
						historyDays,
						startOfWeek,
					} );
					expect( body.weekly_series ).toEqual(
						expected.map( ( week ) => ( {
							...week,
							amount: expect.closeTo( week.amount, 5 ),
						} ) )
					);
					// Upcoming, always last and the only one labelled.
					const last = body.weekly_series.at( -1 );
					expect( last.is_event_week ).toBe( true );
					expect( last.end_date >= eventDay ).toBe( true );
					// The cumulative view keeps counting everything.
					expect( body.total_tickets ).toBe( sales.length );
				}
			}
		} finally {
			await updateSettings( { start_of_week: originalStartOfWeek } );
		}
	} );

	test( 'weekly sales show a running event week with recorded sales only', async () => {
		occurrences.weeklyOngoing = await createOccurrence(
			'weekly ongoing',
			-9,
			0
		);
		const { eventDateId } = occurrences.weeklyOngoing;
		const sales = [
			{ date: addDays( today, -9 ), amount: 3 },
			{ date: today, amount: 7 },
			// Dated in the future: not recorded yet.
			{ date: addDays( today, 1 ), amount: 90 },
		];
		await seedSales( eventDateId, sales );
		const body = await getRange( eventDateId, 30 );
		expect( body.weekly_series ).toEqual(
			expectedWeeks( {
				sales,
				eventStart: addDays( today, -9 ),
				eventEnd: today,
				today,
				historyDays: 30,
				startOfWeek: originalStartOfWeek,
			} )
		);
		const last = body.weekly_series.at( -1 );
		expect( last ).toMatchObject( { is_event_week: true, tickets: 1 } );
		expect( last.start_date <= today && last.end_date >= today ).toBe(
			true
		);
	} );

	test( 'weekly sales of a finished event stay fixed on its final day’s week, across a clock change', async () => {
		// Europe/Madrid left daylight saving time on Sunday 26 October
		// 2025; the event ran from Thursday 30 October to Wednesday 5
		// November.
		const eventStart = '2025-10-30';
		const eventEnd = '2025-11-05';
		const sales = [
			// Before the first complete week.
			{ date: '2025-10-05', amount: 1 },
			{ date: '2025-10-26', time: '23:59:59', amount: 2 },
			{ date: '2025-10-27', time: '00:00:00', amount: 4 },
			{ date: '2025-11-03', amount: 8 },
			// After the event, within its week, then the week after.
			{ date: '2025-11-09', time: '23:59:59', amount: 16 },
			{ date: '2025-11-10', time: '00:00:00', amount: 32 },
		];
		try {
			await updateSettings( {
				timezone: 'Europe/Madrid',
				start_of_week: 1,
			} );
			occurrences.weeklyFinished = await createOccurrence(
				'weekly finished',
				daysBetween( today, eventStart ),
				daysBetween( today, eventEnd )
			);
			const { eventDateId } = occurrences.weeklyFinished;
			await seedSales( eventDateId, sales );
			const body = await getRange( eventDateId, 30 );
			expect(
				body.weekly_series.map( ( week ) => [
					week.start_date,
					week.end_date,
					week.tickets,
					week.amount,
					week.is_event_week,
				] )
			).toEqual( [
				[ '2025-10-06', '2025-10-12', 0, 0, false ],
				[ '2025-10-13', '2025-10-19', 0, 0, false ],
				[ '2025-10-20', '2025-10-26', 1, 2, false ],
				[ '2025-10-27', '2025-11-02', 1, 4, false ],
				[ '2025-11-03', '2025-11-09', 2, 24, true ],
			] );
			expect( body.weekly_series[ 3 ].label ).toBe(
				'27 Oct – 2 Nov 2025'
			);
		} finally {
			await updateSettings( {
				timezone: testTimezone,
				start_of_week: originalStartOfWeek,
			} );
		}
	} );

	test( 'weekly sales name the sale periods running in each week', async () => {
		occurrences.weeklyPeriods = await createOccurrence(
			'weekly periods',
			10
		);
		const { eventDateId } = occurrences.weeklyPeriods;
		const eventDay = addDays( today, 10 );
		const monday = weekStart( addDays( today, -8 ), 1 );
		const setPeriods = ( salePeriods ) =>
			runFixtureAsync(
				'fresh-install.php',
				[
					'seed',
					JSON.stringify( {
						eventDateId,
						ticketTypeId: 0,
						salePeriods,
					} ),
				],
				'E2E_FRESH_INSTALL'
			);
		const namesByWeek = async () =>
			( await getRange( eventDateId, 60 ) ).weekly_series.map(
				( week ) => [ week.start_date, week.sale_periods ]
			);

		try {
			await updateSettings( { start_of_week: 1 } );
			// Early ends as a week starts; the last period's end is left to
			// the event. Only one week has a sale.
			await seedSales( eventDateId, [ { date: monday, amount: 6 } ] );
			await setPeriods( [
				{
					name: 'Early',
					start: `${ addDays( monday, -7 ) } 00:00:00`,
					end: `${ monday } 00:00:00`,
				},
				{
					name: 'Regular',
					start: `${ monday } 00:00:00`,
					end: `${ eventDay } 00:00:00`,
				},
				{ name: 'Event day', start: `${ eventDay } 00:00:00` },
			] );
			const eventWeek = weekStart( eventDay, 1 );
			const configured = await namesByWeek();
			expect( configured.length ).toBeGreaterThan( 4 );
			for ( const [ start, names ] of configured ) {
				const expected = [];
				if ( start === addDays( monday, -7 ) ) {
					expected.push( 'Early' );
				}
				if ( start >= monday && start < eventDay ) {
					expected.push( 'Regular' );
				}
				if ( start === eventWeek ) {
					expected.push( 'Event day' );
				}
				expect( { start, names } ).toEqual( {
					start,
					names: expected,
				} );
			}
			expect(
				( await getRange( eventDateId, 60 ) ).weekly_series.reduce(
					( sum, week ) => sum + week.tickets,
					0
				)
			).toBe( 1 );

			// With both ends automatic, sales run from the event's creation
			// today: no finished week has the period.
			await setPeriods( [ { name: 'Automatic' } ] );
			const automatic = await namesByWeek();
			expect( automatic.at( -1 )[ 1 ] ).toEqual( [ 'Automatic' ] );
			expect(
				automatic.slice( 0, -1 ).flatMap( ( [ , names ] ) => names )
			).toEqual( [] );
		} finally {
			await setPeriods( [] );
			await updateSettings( { start_of_week: originalStartOfWeek } );
		}
	} );

	test( 'weekly sales keep the whole-series ticket and revenue rules', async () => {
		const weeklySeries = runFixture(
			'seed-event.php',
			[ 'three-ticket-scopes', JSON.stringify( { omitMulti: true } ) ],
			'E2E_SEED'
		);
		try {
			const [ masterId, firstId ] = weeklySeries.occurrenceIds;
			// Eight days ago: always in a completed week. The series starts
			// weeks ahead, so only a 60-day period reaches back to it.
			const date = addDays( today, -8 );
			const sell = async ( eventDateId, ticketTypeId, amount ) => {
				const { signupId } = await ticketFixtureAsync( 'signup', {
					eventDateId,
					ticketTypeId,
					quantity: 1,
					createdAt: `${ date } 12:00:00`,
					units: [ confirmed() ],
				} );
				await payment( [ [ signupId, amount ] ], date );
			};
			// Sale periods belong to the series, not to its generated dates.
			await runFixtureAsync(
				'fresh-install.php',
				[
					'seed',
					JSON.stringify( {
						eventDateId: masterId,
						ticketTypeId: weeklySeries.ticketTypeId,
						salePeriods: [
							{
								name: 'Series sale',
								start: `${ date } 00:00:00`,
								end: `${ today } 00:00:00`,
							},
						],
					} ),
				],
				'E2E_FRESH_INSTALL'
			);
			await sell( masterId, weeklySeries.extraTypeIds[ 0 ], 80 );
			await sell( firstId, weeklySeries.ticketTypeId, 20 );

			const weekOf = ( body ) =>
				body.weekly_series.find(
					( week ) => week.start_date <= date && week.end_date >= date
				);
			// The pass counts on both dates, its money on the master only.
			expect( weekOf( await getRange( masterId, 60 ) ) ).toMatchObject( {
				tickets: 1,
				amount: 80,
				sale_periods: [ 'Series sale' ],
			} );
			const first = await getRange( firstId, 60 );
			expect( weekOf( first ) ).toMatchObject( {
				tickets: 2,
				amount: 20,
				sale_periods: [ 'Series sale' ],
			} );
			expect( first.series_pass_revenue ).toBe( 80 );
		} finally {
			await ticketFixtureAsync( 'cleanup', {
				eventDateIds: weeklySeries.occurrenceIds,
			} );
			await runFixtureAsync(
				'cleanup-event.php',
				[
					String( weeklySeries.eventId ),
					String( weeklySeries.eventDateId ),
				],
				'E2E_CLEANUP'
			);
		}
	} );

	test( 'starts a far-future range today and ends on the event day', async () => {
		const body = await getStatistics( occurrences.farFuture.eventDateId );
		expect( body.total_sales ).toBe( 0 );
		expect( body.series[ 0 ] ).toEqual( {
			date: today,
			label: '40 days before the event',
			total: 0,
		} );
		expect( body.series.at( -1 ) ).toEqual( {
			date: addDays( today, 40 ),
			label: 'Day of the event',
			total: null,
		} );
		expect( body.series ).toHaveLength( 41 );
		// Weekly lists only the event's own week.
		expect( body.weekly_series ).toEqual( [
			expect.objectContaining( {
				is_event_week: true,
				tickets: 0,
				amount: 0,
			} ),
		] );
	} );

	test( 'keeps remaining ongoing event days as null points', async () => {
		const body = await getStatistics( occurrences.ongoing.eventDateId );
		expect( body.end_date ).toBe( addDays( today, 2 ) );
		const lastRecorded = body.series.findLast(
			( point ) => typeof point.total === 'number'
		);
		expect( lastRecorded.date ).toBe( today );
		expect( lastRecorded.label ).toContain( '3rd day' );
		expect( lastRecorded.total ).toBe( body.total_sales );
		expect( body.series.at( -1 ) ).toMatchObject( {
			date: addDays( today, 2 ),
			label: '5th day of the event',
			total: null,
		} );
	} );

	test( 'keeps a completed event through its configured final day', async () => {
		const body = await getStatistics( occurrences.completed.eventDateId );
		expect( body.end_date ).toBe( addDays( today, -3 ) );
		expect( body.series.at( -1 ).date ).toBe( addDays( today, -3 ) );
		expect( body.series.at( -1 ).label ).toContain( '3rd day' );
		expect( body.series.at( -1 ).total ).toBe( body.total_sales );
	} );

	test( 'counts only confirmed purchases, never relationships, and preserves the final total', async () => {
		const body = await getStatistics( occurrences.qualifying.eventDateId );
		expect( body.total_sales ).toBe( 1 );
		expect(
			body.series.findLast( ( point ) => typeof point.total === 'number' )
				.total
		).toBe( body.total_sales );
	} );
} );
