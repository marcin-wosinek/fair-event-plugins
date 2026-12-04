/**
 * E2E: Manage Event → Prices warns about sale periods with no tickets on
 * sale (#1840). The warning names the affected period and its dates, goes
 * away as soon as the configuration is corrected (before saving), and stays
 * away after saving and reloading.
 *
 * The browser runs in a timezone far from the site's, so a date shifted by
 * browser-side conversion would show up in the warning's wording.
 */

import { test, expect } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import {
	createLinkedEvent,
	eventFixtures,
	openAdminPage,
	runTeardown,
} from './support/event-fixtures.js';

test.describe( 'Manage Event — sale periods with no tickets on sale', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	const fixtures = eventFixtures();
	let eventDateId;
	const stamp = Date.now();

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } = await openAdminPage(
			browser,
			{
				locale: 'en-US',
				timezoneId: 'Pacific/Kiritimati',
			}
		) );

		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Sale period gaps e2e ${ stamp }`,
			date: {
				start_date: '2036-05-10',
				start_time: '18:00:00',
				end_date: '2036-05-10',
				end_time: '22:00:00',
			},
		} );
		eventDateId = eventDate.id;

		// "Regular" is priced in the advance period only, so the event-day
		// period has no ticket on sale.
		await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [
					{
						name: 'Regular',
						capacity: null,
						minimum_activities: 0,
						disable_at: null,
						recurrence_scope: 'single_instance',
						group_ids: [],
					},
				],
				sale_periods: [
					{
						name: 'Advance ticket',
						sale_start: '2036-05-01 00:00:00',
						sale_end: '2036-05-10 00:00:00',
					},
					{
						name: 'Day of event',
						sale_start: '2036-05-10 00:00:00',
						sale_end: '2036-05-11 00:00:00',
					},
				],
				prices: [
					{
						ticket_type_index: 0,
						sale_period_index: 0,
						price: 10,
					},
				],
				options: [],
				settings: { multiple_pricing_periods: true },
			},
		} );
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	const openSalePeriods = async () => {
		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=prices`
		);
		await adminPage.getByRole( 'button', { name: 'Sale Periods' } ).click();
		// The calendar legend: the panel is open and the data has loaded.
		await expect(
			adminPage.getByText( 'Event day', { exact: true } )
		).toBeVisible();
	};

	const warning = () =>
		adminPage
			.locator( '.components-notice' )
			.filter( { hasText: 'no tickets on sale' } );
	const legendEntry = () =>
		adminPage.getByText( 'No tickets on sale', { exact: true } );

	test( 'warns about the period, and stops once a ticket is offered in it', async () => {
		await openSalePeriods();

		await expect( warning() ).toContainText(
			'Day of event: no tickets on sale on May 10, 2036.'
		);
		await expect( warning() ).not.toContainText( 'Advance ticket' );
		await expect( legendEntry() ).toBeVisible();

		// Offer "Regular" for free on the event day.
		const eventDayCell = adminPage
			.locator( 'tr', {
				has: adminPage.locator( 'input[value="Regular"]' ),
			} )
			.locator( 'td', {
				has: adminPage.getByRole( 'checkbox', { name: 'Available' } ),
			} )
			.nth( 1 );
		await eventDayCell
			.getByRole( 'checkbox', { name: 'Available' } )
			.check();
		await eventDayCell.locator( 'input[type="number"]' ).fill( '0' );

		// Gone before anything is saved.
		await expect( warning() ).toHaveCount( 0 );
		await expect( legendEntry() ).toHaveCount( 0 );

		await adminPage.getByRole( 'button', { name: 'Save tickets' } ).click();
		await expect(
			adminPage.getByText( 'Tickets saved successfully.' ).first()
		).toBeVisible();

		await openSalePeriods();
		await expect( warning() ).toHaveCount( 0 );
		await expect( legendEntry() ).toHaveCount( 0 );
	} );
} );
