/**
 * E2E: the Manage Event List tab prints a gate sheet (#2212) — prices that
 * apply at the event start with currency, blank rows for registering people
 * at the gate, unchecked mailing boxes — even before anyone signed up, on
 * desktop, tablet and mobile, without sending a single write request.
 * Only ticket types available in the printed period are listed (#2467).
 */

import { test, expect } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import {
	createLinkedEvent,
	eventFixtures,
	openAdminPage,
	runTeardown,
} from './support/event-fixtures.js';

const VIEWPORTS = {
	desktop: { width: 1280, height: 900 },
	tablet: { width: 768, height: 1024 },
	mobile: { width: 375, height: 812 },
};

test.describe( 'Manage Event — gate sheet', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	const fixtures = eventFixtures();
	let eventDateId;
	const title = `Gate Sheet e2e ${ Date.now() }`;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title,
			date: {
				start_date: '2036-06-20',
				start_time: '18:00:00',
				end_date: '2036-06-20',
				end_time: '23:00:00',
			},
		} );
		eventDateId = eventDate.id;
		await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [
					{
						name: 'Gate Advance Only',
						capacity: null,
						minimum_activities: 0,
						disable_at: null,
						recurrence_scope: 'single_instance',
						group_ids: [],
					},
					{
						name: 'Gate Door Free',
						capacity: null,
						minimum_activities: 0,
						disable_at: null,
						recurrence_scope: 'single_instance',
						group_ids: [],
					},
				],
				sale_periods: [
					{
						name: 'Advance',
						sale_start: '2020-01-01 00:00:00',
						sale_end: '2036-06-20 00:00:00',
					},
					{
						name: 'Day of event',
						sale_start: '2036-06-20 00:00:00',
						sale_end: null,
					},
				],
				prices: [
					// Advance only: unchecked for the event day.
					{ ticket_type_index: 0, sale_period_index: 0, price: 20 },
					// Event day only, explicitly free.
					{ ticket_type_index: 1, sale_period_index: 1, price: 0 },
				],
				settings: { multiple_pricing_periods: true },
				options: [ { name: 'Gate Dinner', price: 14.5 } ],
			},
		} );
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	for ( const [ name, viewport ] of Object.entries( VIEWPORTS ) ) {
		test( `prints the gate sheet without signups on ${ name }`, async () => {
			await adminPage.setViewportSize( viewport );
			const writes = [];
			const recordWrites = ( request ) => {
				if (
					request.method() !== 'GET' &&
					request.url().includes( 'wp-json' )
				) {
					writes.push( `${ request.method() } ${ request.url() }` );
				}
			};
			adminContext.on( 'request', recordWrites );

			await adminPage.goto(
				`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=list`
			);
			await expect(
				adminPage.getByText( 'No confirmed registrations yet.' )
			).toBeVisible();
			const button = adminPage.getByRole( 'button', {
				name: 'Print gate sheet',
			} );
			await expect( button ).toBeVisible();
			await expect( button ).toBeEnabled();
			await expect(
				adminPage.getByRole( 'button', { name: 'Print list' } )
			).toBeDisabled();
			// The control fits the screen without horizontal scrolling.
			const box = await button.boundingBox();
			expect( box.x + box.width ).toBeLessThanOrEqual( viewport.width );

			const [ preview ] = await Promise.all( [
				adminContext.waitForEvent( 'page' ),
				button.click(),
			] );
			await preview.waitForLoadState();

			await expect( preview.locator( 'h1' ) ).toHaveText( title );
			await expect( preview.locator( '.period' ) ).toContainText(
				'Day of event (applies at the event start)'
			);
			const reference = preview.locator( 'table.reference' ).first();
			await expect( reference.locator( 'tbody tr' ) ).toHaveCount( 1 );
			await expect(
				reference.locator( 'tbody tr td' ).nth( 0 )
			).toHaveText( 'Gate Door Free' );
			await expect(
				reference.locator( 'tbody tr td' ).nth( 1 )
			).toHaveText( /^0\.00/ );
			await expect( reference ).not.toContainText( 'Gate Advance Only' );
			await expect( reference ).not.toContainText(
				'Price not configured'
			);
			await expect( preview.locator( '.warning' ) ).toHaveCount( 0 );
			await expect(
				preview.locator( 'table.reference' ).nth( 1 )
			).toContainText( '14.50' );
			await expect( preview.locator( 'table.sheet' ) ).toHaveCount( 2 );
			await expect(
				preview.locator( 'table.sheet' ).first().locator( 'thead th' )
			).toHaveText( [
				'Name',
				'Surname',
				'Email',
				'Mailing opt-in',
				'Ticket type',
				'Extra options',
				'Total',
				'Comments',
			] );
			await expect(
				preview.locator( 'table.sheet tbody tr' )
			).toHaveCount( 20 );
			await expect( preview.locator( 'td .box' ) ).toHaveCount( 20 );
			await expect(
				preview.getByRole( 'button', { name: 'Print' } )
			).toBeVisible();

			await preview.close();
			adminContext.off( 'request', recordWrites );
			expect( writes ).toEqual( [] );
		} );
	}
} );
