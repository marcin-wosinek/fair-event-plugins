/**
 * E2E: an empty first sale-period start means the day the event was created
 * (#1841). The admin Prices tab, the public Event Prices block and the
 * event's JSON-LD offers agree on that date, also once the period has ended,
 * while explicit starts keep their own dates.
 *
 * The fixture moves the event's creation back in the database; dates are
 * then derived from the site's own "today" so the spec holds in any site
 * timezone.
 */

import { test, expect } from '@playwright/test';
import { runScript } from '../support/wp-cli.js';
import { apiFetch } from '../support/wp-admin.js';
import {
	createEventDate,
	createLinkedEvent,
	eventFixtures,
	openAdminPage,
	runTeardown,
} from '../support/event-fixtures.js';

const DAYS_SINCE_CREATION = 20;

/**
 * Shift a Y-m-d date by whole days, without any timezone conversion.
 *
 * @param {string} date Y-m-d date.
 * @param {number} days Days to add (may be negative).
 * @return {string} Shifted Y-m-d date.
 */
function shiftDate( date, days ) {
	const shifted = new Date( `${ date }T00:00:00Z` );
	shifted.setUTCDate( shifted.getUTCDate() + days );
	return shifted.toISOString().slice( 0, 10 );
}

const ticketType = {
	name: 'Regular',
	capacity: null,
	minimum_activities: 0,
	disable_at: null,
	recurrence_scope: 'single_instance',
	group_ids: [],
};

test.describe( 'Sale periods — empty first start uses the creation day', () => {
	test.setTimeout( 120_000 );

	let adminContext;
	let adminPage;
	const fixtures = eventFixtures();
	let eventPost;
	let eventDateId;
	let creation;
	const stamp = Date.now();

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } = await openAdminPage(
			browser,
			{ locale: 'en-US' }
		) );

		let eventDate;
		( { post: eventPost, eventDate } = await createLinkedEvent(
			adminPage,
			fixtures,
			{
				title: `Sale start from creation e2e ${ stamp }`,
				content: '<!-- wp:fair-events/event-prices /-->',
				date: {
					start_date: '2036-05-10',
					start_time: '18:00:00',
					end_date: '2036-05-10',
					end_time: '22:00:00',
				},
			}
		) );
		eventDateId = eventDate.id;

		creation = runScript(
			'event-date-creation-fixture.php',
			'E2E_CREATION',
			`${ eventDateId } ${ DAYS_SINCE_CREATION }`
		);
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	const saveTickets = ( salePeriods, prices, multiple ) =>
		apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [ ticketType ],
				sale_periods: salePeriods,
				prices: prices.map( ( price, index ) => ( {
					ticket_type_index: 0,
					sale_period_index: index,
					price,
				} ) ),
				options: [],
				settings: { multiple_pricing_periods: multiple },
			},
		} );

	const openSalePeriods = async () => {
		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=prices`
		);
		await adminPage.getByRole( 'button', { name: 'Sale Periods' } ).click();
	};

	// The "Sale start at:" line above the sale-period editor.
	const saleStartSummary = () =>
		adminPage
			.locator( 'div', {
				has: adminPage.getByText( 'Sale start at:', { exact: true } ),
			} )
			.last();

	// The admin summary's own wording of a date (see EventTickets.js).
	const adminDateLabel = ( date ) =>
		adminPage.evaluate(
			( value ) =>
				new Intl.DateTimeFormat( undefined, {
					weekday: 'long',
					day: 'numeric',
					month: 'long',
				} ).format( new Date( `${ value }T00:00:00` ) ),
			date
		);

	const readJsonLd = async ( page ) => {
		await page.goto( eventPost.link );
		const scripts = await page
			.locator( 'script[type="application/ld+json"]' )
			.allTextContents();
		return scripts
			.map( ( raw ) => JSON.parse( raw ) )
			.find( ( data ) => 'Event' === data[ '@type' ] );
	};

	test( 'admin, public prices and JSON-LD agree on the creation-day start', async ( {
		browser,
	} ) => {
		const { createdDate, createdLabel, today } = creation;
		expect( createdDate ).toBe( shiftDate( today, -DAYS_SINCE_CREATION ) );

		const saved = await saveTickets(
			[ { name: '', sale_start: '', sale_end: shiftDate( today, 10 ) } ],
			[ 15 ],
			false
		);
		// The inferred start is never stored, and the response reports the
		// creation day it is derived from.
		expect( saved.sale_periods[ 0 ].sale_start ).toBeFalsy();
		expect( saved.created_date ).toBe( createdDate );

		await openSalePeriods();
		await expect( saleStartSummary() ).toContainText(
			await adminDateLabel( createdDate )
		);
		const fromInput = adminPage.getByLabel( 'From', { exact: true } );
		await expect( fromInput ).toHaveValue( '' );
		await expect( fromInput ).toHaveAttribute( 'placeholder', createdDate );

		const visitor = await browser.newContext();
		const visitorPage = await visitor.newPage();
		try {
			const data = await readJsonLd( visitorPage );
			await expect(
				visitorPage.locator(
					'.wp-block-fair-events-event-prices__period-dates'
				)
			).toContainText( createdLabel );

			expect( data.offers ).toHaveLength( 1 );
			expect( data.offers[ 0 ].validFrom ).toMatch(
				new RegExp( `^${ createdDate }T00:00:00` )
			);
		} finally {
			await visitor.close();
		}
	} );

	test( 'an ended first period keeps its range; the next one keeps its explicit start', async ( {
		browser,
	} ) => {
		const { createdDate, createdLabel, today } = creation;
		const switchDate = shiftDate( today, -5 );

		await saveTickets(
			[
				{ name: 'Early', sale_start: '', sale_end: switchDate },
				{
					name: 'Regular',
					sale_start: switchDate,
					sale_end: shiftDate( today, 10 ),
				},
			],
			[ 10, 15 ],
			true
		);

		await openSalePeriods();
		// The calendar is shown only once every boundary has resolved.
		await expect(
			adminPage.getByText( 'Event day', { exact: true } )
		).toBeVisible();
		await expect( saleStartSummary() ).toContainText(
			await adminDateLabel( createdDate )
		);
		await expect(
			adminPage.locator(
				`input[type="date"][placeholder="${ createdDate }"]`
			)
		).toHaveCount( 1 );

		const visitor = await browser.newContext();
		const visitorPage = await visitor.newPage();
		try {
			const data = await readJsonLd( visitorPage );
			const ranges = visitorPage.locator(
				'.wp-block-fair-events-event-prices__period-dates'
			);
			await expect( ranges ).toHaveCount( 2 );
			await expect( ranges.first() ).toContainText( createdLabel );

			// The ended period is not advertised; the active one is, from
			// its explicit start.
			expect( data.offers ).toHaveLength( 1 );
			expect( data.offers[ 0 ].price ).toBe( '15' );
			expect( data.offers[ 0 ].validFrom ).toMatch(
				new RegExp( `^${ switchDate }T00:00:00` )
			);
		} finally {
			await visitor.close();
		}
	} );

	test( "a series occurrence uses its series' creation day", async () => {
		const series = await createEventDate( adminPage, fixtures, {
			title: `Sale start series e2e ${ stamp }`,
			start_date: '2036-06-03',
			start_time: '18:00:00',
			end_date: '2036-06-03',
			end_time: '20:00:00',
		} );

		await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ series.id }`,
			method: 'PUT',
			data: { rrule: 'FREQ=WEEKLY;COUNT=3' },
		} );
		const seriesCreation = runScript(
			'event-date-creation-fixture.php',
			'E2E_CREATION',
			`${ series.id } ${ DAYS_SINCE_CREATION }`
		);

		const master = await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ series.id }`,
		} );
		const occurrence = master.generated_occurrences.at( -1 );
		expect( occurrence ).toBeTruthy();

		const tickets = await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ occurrence.id }/tickets`,
		} );
		expect( tickets.created_date ).toBe( seriesCreation.createdDate );
	} );
} );
