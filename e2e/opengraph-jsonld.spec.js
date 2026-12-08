/**
 * Verifies the Schema.org Event JSON-LD emitted on wp_head for singular
 * event posts: a `location` node is always present, and `offers` reflects
 * ticket types + active sale-period prices when present.
 */

import { test, expect } from './support/fixture-records.js';
import { timingFields } from './support/event-timing.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';

const HOUR = 60 * 60 * 1000;
const iso = ( d ) => d.toISOString().slice( 0, 19 ).replace( 'T', ' ' );

async function getJsonLd( page, url ) {
	await page.goto( url );
	const scripts = await page
		.locator( 'script[type="application/ld+json"]' )
		.allTextContents();
	for ( const raw of scripts ) {
		const data = JSON.parse( raw );
		if ( 'Event' === data[ '@type' ] ) {
			return data;
		}
	}
	return null;
}

async function getMetaContent( page, url, property ) {
	await page.goto( url );
	return page
		.locator( `meta[property="${ property }"]` )
		.getAttribute( 'content' );
}

/**
 * Create a two-hour event starting tomorrow and publish a post for it.
 *
 * @param {import('@playwright/test').Page} page    Admin page.
 * @param {Object}                          records Fixture records.
 * @param {string}                          title   Event title.
 * @param {Object}                          options Extra create fields, and
 *                                                  fields to update before
 *                                                  the post is created.
 * @return {Promise<{eventDateId: number, permalink: string}>} Created event.
 */
async function createPublishedEvent(
	page,
	records,
	title,
	{ create = {}, update = null } = {}
) {
	const start = new Date( Date.now() + 24 * HOUR );
	const eventDate = records.eventDate(
		await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title,
				...timingFields(
					iso( start ),
					iso( new Date( start.getTime() + 2 * HOUR ) )
				),
				all_day: false,
				...create,
			},
		} )
	);
	if ( update ) {
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDate.id }`,
			method: 'PUT',
			data: update,
		} );
	}

	const post = await apiFetch( page, {
		path: `/fair-events/v1/event-dates/${ eventDate.id }/create-post`,
		method: 'POST',
		data: { post_status: 'publish' },
	} );
	const postId = records.post( post.event_id || post.post_id );

	return {
		eventDateId: eventDate.id,
		permalink: post.link || `/?p=${ postId }`,
	};
}

/**
 * Save one ticket type priced in a sale period covering "now".
 *
 * @param {import('@playwright/test').Page} page        Admin page.
 * @param {number}                          eventDateId Event date ID.
 * @param {string}                          name        Ticket type name.
 * @param {number}                          price       Price.
 */
async function saveTicketOnSale( page, eventDateId, name, price ) {
	const now = Date.now();
	await saveTickets( page, eventDateId, {
		ticket_types: [ { name } ],
		sale_periods: [
			{
				name: 'Main sale',
				sale_start: iso( new Date( now - 24 * HOUR ) ),
				sale_end: iso( new Date( now + 24 * HOUR ) ),
			},
		],
		prices: [ { ticket_type_index: 0, sale_period_index: 0, price } ],
	} );
}

function saveTickets( page, eventDateId, tickets ) {
	return apiFetch( page, {
		path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
		method: 'PUT',
		data: tickets,
	} );
}

test.describe( 'Fair Events JSON-LD structured data', () => {
	test.beforeEach( async ( { page } ) => {
		test.setTimeout( 120_000 );
		await page.setViewportSize( { width: 1200, height: 900 } );
		await openAdminApi( page );
	} );

	test( 'emits location and offers for an event with a venue and ticket types', async ( {
		page,
		records,
	} ) => {
		records.keepOptions( [
			'fair_events_register_post_type',
			'fair_events_enabled_post_types',
		] );

		await apiFetch( page, {
			path: '/wp/v2/settings',
			method: 'POST',
			data: {
				fair_events_register_post_type: true,
				fair_events_enabled_post_types: [ 'fair_event' ],
			},
		} );

		const { eventDateId, permalink } = await createPublishedEvent(
			page,
			records,
			'JSON-LD Test Event With Tickets',
			{ update: { address: '123 Test Street, Testville' } }
		);

		// Active sale period covering "now" plus a public ticket type priced in it.
		await saveTicketOnSale( page, eventDateId, 'General Admission', 15 );

		const data = await getJsonLd( page, permalink );

		expect( data[ '@type' ] ).toBe( 'Event' );
		expect( data.location ).toBeTruthy();
		expect( data.location.address.name ).toBe(
			'123 Test Street, Testville'
		);
		expect( data.eventAttendanceMode ).toBe(
			'https://schema.org/OfflineEventAttendanceMode'
		);
		expect( data.offers ).toHaveLength( 1 );
		expect( data.offers[ 0 ].price ).toBe( '15' );
		expect( data.offers[ 0 ].priceCurrency ).toBeTruthy();
		// An active window's explicit start is still published (#1841).
		expect( data.offers[ 0 ].validFrom ).toMatch( /^\d{4}-\d{2}-\d{2}T/ );
		expect( data.isAccessibleForFree ).toBeUndefined();
	} );

	test( 'still emits a valid location with no offers for an event without ticket types', async ( {
		page,
		records,
	} ) => {
		const { permalink } = await createPublishedEvent(
			page,
			records,
			'JSON-LD Test Event Without Tickets'
		);

		const data = await getJsonLd( page, permalink );

		expect( data[ '@type' ] ).toBe( 'Event' );
		expect( data.location ).toBeTruthy();
		expect( data.location[ '@type' ] ).toBe( 'Place' );
		expect( data.offers ).toBeUndefined();
		expect( data.isAccessibleForFree ).toBeUndefined();
	} );

	test( 'emits isAccessibleForFree for an event with only a zero-price ticket type', async ( {
		page,
		records,
	} ) => {
		const { eventDateId, permalink } = await createPublishedEvent(
			page,
			records,
			'JSON-LD Test Free Event'
		);

		await saveTicketOnSale( page, eventDateId, 'Free Admission', 0 );

		const data = await getJsonLd( page, permalink );

		expect( data.offers ).toHaveLength( 1 );
		expect( data.offers[ 0 ].price ).toBe( '0' );
		expect( data.isAccessibleForFree ).toBe( true );
	} );

	test( 'emits no offer for a ticket type without a sale period or price row', async ( {
		page,
		records,
	} ) => {
		const { eventDateId, permalink } = await createPublishedEvent(
			page,
			records,
			'JSON-LD Test Free RSVP Event'
		);

		// A ticket type with no sale period and no price row is unavailable,
		// not free (#1624): it is never advertised, and never makes the event
		// accessible for free (#1841 decision).
		await saveTickets( page, eventDateId, {
			ticket_types: [ { name: 'Sign up' } ],
			sale_periods: [],
			prices: [],
		} );

		const data = await getJsonLd( page, permalink );

		expect( data.offers ).toBeUndefined();
		expect( data.isAccessibleForFree ).toBeUndefined();
	} );

	test( 'emits og:type "event" for an event page', async ( {
		page,
		records,
	} ) => {
		const { permalink } = await createPublishedEvent(
			page,
			records,
			'OG Type Test Event'
		);

		const ogType = await getMetaContent( page, permalink, 'og:type' );

		expect( ogType ).toBe( 'event' );
	} );

	test( 'emits a VirtualLocation node + OnlineEventAttendanceMode for an online event', async ( {
		page,
		records,
	} ) => {
		const { permalink } = await createPublishedEvent(
			page,
			records,
			'JSON-LD Test Online Event',
			{
				create: {
					attendance_mode: 'online',
					joining_link: 'https://example.com/meet',
				},
			}
		);

		const data = await getJsonLd( page, permalink );

		expect( data.eventAttendanceMode ).toBe(
			'https://schema.org/OnlineEventAttendanceMode'
		);
		expect( data.location[ '@type' ] ).toBe( 'VirtualLocation' );
		expect( data.location.url ).toBe( 'https://example.com/meet' );
	} );

	test( 'emits both a Place and a VirtualLocation node + MixedEventAttendanceMode for a hybrid event', async ( {
		page,
		records,
	} ) => {
		const hybrid = {
			attendance_mode: 'hybrid',
			address: '123 Test Street, Testville',
			joining_link: 'https://example.com/hybrid-meet',
		};
		// Creating an event date ignores `address`, and a partial update
		// resets the attendance mode, so update all three together.
		const { permalink } = await createPublishedEvent(
			page,
			records,
			'JSON-LD Test Hybrid Event',
			{ create: hybrid, update: hybrid }
		);

		const data = await getJsonLd( page, permalink );

		expect( data.eventAttendanceMode ).toBe(
			'https://schema.org/MixedEventAttendanceMode'
		);
		expect( Array.isArray( data.location ) ).toBe( true );
		expect( data.location ).toHaveLength( 2 );
		expect( data.location[ 0 ][ '@type' ] ).toBe( 'Place' );
		expect( data.location[ 0 ].address.name ).toBe(
			'123 Test Street, Testville'
		);
		expect( data.location[ 1 ][ '@type' ] ).toBe( 'VirtualLocation' );
		expect( data.location[ 1 ].url ).toBe(
			'https://example.com/hybrid-meet'
		);
	} );
} );
