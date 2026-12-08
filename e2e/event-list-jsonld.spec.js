/**
 * Verifies the Schema.org `ItemList` JSON-LD emitted by the calendar/week
 * blocks: it parses, carries sequential positions/URLs for every seeded
 * event, and lists a multi-day event exactly once (the list is built from
 * the flat, deduplicated occurrence list, not the per-day grid).
 *
 * The blocks filter on a category of the spec's own, so other events on the
 * site never enter the list and none of them is touched.
 */

import { test, expect } from './support/fixture-records.js';
import { timingFields } from './support/event-timing.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';

async function getItemListJsonLd( page, url ) {
	await page.goto( url );
	const scripts = await page
		.locator( 'script[type="application/ld+json"]' )
		.allTextContents();
	for ( const raw of scripts ) {
		const data = JSON.parse( raw );
		if ( 'ItemList' === data[ '@type' ] ) {
			return data;
		}
	}
	return null;
}

test.describe( 'Fair Events calendar/week block ItemList JSON-LD', () => {
	test( 'emits one ItemList entry per event, with a multi-day event listed once', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 120_000 );

		await page.setViewportSize( { width: 1200, height: 900 } );
		await openAdminApi( page );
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

		const category = await apiFetch( page, {
			path: '/wp/v2/categories',
			method: 'POST',
			data: { name: `ItemList JSON-LD Category ${ Date.now() }` },
		} );
		records.term( category );

		const now = new Date();
		const iso = ( d ) => d.toISOString().slice( 0, 19 ).replace( 'T', ' ' );

		// A same-day standalone event, a few hours from now.
		const singleDay = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'ItemList JSON-LD Single Day Event',
				...timingFields(
					iso( new Date( now.getTime() + 2 * 60 * 60 * 1000 ) ),
					iso( new Date( now.getTime() + 3 * 60 * 60 * 1000 ) )
				),
				all_day: false,
				categories: [ category.id ],
			},
		} );
		records.eventDate( singleDay );

		// A multi-day event spanning today and tomorrow — must appear exactly
		// once in the ItemList, not once per day it's rendered on the grid.
		const multiDay = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'ItemList JSON-LD Multi Day Event',
				...timingFields(
					iso( new Date( now.getTime() + 4 * 60 * 60 * 1000 ) ),
					iso( new Date( now.getTime() + 28 * 60 * 60 * 1000 ) )
				),
				all_day: false,
				categories: [ category.id ],
			},
		} );
		records.eventDate( multiDay );

		const calendarPage = await apiFetch( page, {
			path: '/wp/v2/pages',
			method: 'POST',
			data: {
				title: 'ItemList JSON-LD Calendar',
				status: 'publish',
				content: `<!-- wp:fair-events/events-calendar {"categories":[${ category.id }]} /-->`,
			},
		} );
		records.post( calendarPage );

		const weekPage = await apiFetch( page, {
			path: '/wp/v2/pages',
			method: 'POST',
			data: {
				title: 'ItemList JSON-LD Week',
				status: 'publish',
				content: `<!-- wp:fair-events/events-week {"categories":[${ category.id }]} /-->`,
			},
		} );
		records.post( weekPage );

		const pageUrls = [
			calendarPage.link || `/?page_id=${ calendarPage.id }`,
			weekPage.link || `/?page_id=${ weekPage.id }`,
		];

		for ( const pageUrl of pageUrls ) {
			const itemList = await getItemListJsonLd( page, pageUrl );

			expect( itemList ).toBeTruthy();
			expect( itemList[ '@context' ] ).toBe( 'https://schema.org' );
			expect( itemList.itemListElement ).toHaveLength( 2 );

			const positions = itemList.itemListElement.map(
				( li ) => li.position
			);
			expect( positions ).toEqual( [ 1, 2 ] );

			const names = itemList.itemListElement.map(
				( li ) => li.item.name
			);
			expect( names ).toContain( 'ItemList JSON-LD Single Day Event' );
			expect( names ).toContain( 'ItemList JSON-LD Multi Day Event' );

			for ( const li of itemList.itemListElement ) {
				expect( li.item[ '@type' ] ).toBe( 'Event' );
				expect( li.item.startDate ).toBeTruthy();
			}
		}
	} );
} );
