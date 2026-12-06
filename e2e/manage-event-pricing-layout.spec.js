/**
 * E2E: the Prices table keeps each ticket's extension rules and sales
 * deadline in a collapsed "Ticket settings" panel beneath its row (#2062).
 * Names and prices stay directly editable, settings edits survive
 * collapse/reopen and a reorder, everything is saved, and a wide table
 * scrolls inside its wrapper instead of the page. Each sale period column
 * shows its days on sale beneath its name (#2634).
 */

import { test, expect } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import {
	eventFixtures,
	openAdminPage,
	runTeardown,
} from './support/event-fixtures.js';

test.describe( 'Manage Event — pricing editor layout', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	let eventDateId;
	const fixtures = eventFixtures();
	const stamp = Date.now();
	const longName = `General admission with access to every workshop ${ stamp }`;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } = await openAdminPage(
			browser,
			{
				viewport: { width: 1024, height: 900 },
			}
		) );

		const eventDate = await apiFetch( adminPage, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Pricing layout e2e ${ stamp }`,
				link_type: 'none',
				start_date: '2039-05-05',
				start_time: '10:00:00',
				end_date: '2039-05-05',
				end_time: '12:00:00',
			},
		} );
		eventDateId = eventDate.id;
		fixtures.eventDate( eventDateId );

		const ticketType = ( name ) => ( {
			name,
			capacity: null,
			activities_enabled: true,
			minimum_activities: 0,
			maximum_activities: null,
			recurrence_scope: 'single_instance',
			group_ids: [],
		} );
		const periods = [
			[ 'Early bird', '2020-01-01', '2039-01-01' ],
			[ 'Advance', '2039-01-01', '2039-03-01' ],
			[ 'Regular', '2039-03-01', '2039-04-20' ],
			[ 'Last minute', '2039-04-20', '2039-05-06' ],
		];
		await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [
					ticketType( longName ),
					ticketType( 'Supporter' ),
				],
				sale_periods: periods.map( ( [ name, start, end ] ) => ( {
					name,
					sale_start: `${ start } 00:00:00`,
					sale_end: `${ end } 00:00:00`,
				} ) ),
				prices: [ 0, 1 ].flatMap( ( t ) =>
					periods.map( ( _period, p ) => ( {
						ticket_type_index: t,
						sale_period_index: p,
						price: 10 * ( t + 1 ) + p,
					} ) )
				),
				options: [ { name: 'Lunch', price: 5 } ],
				settings: {
					multiple_pricing_periods: true,
					show_ticket_type_end_date: true,
				},
			},
		} );
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	test( 'settings collapse, follow their ticket, save, and the table scrolls in place', async () => {
		const page = adminPage;
		const openEditor = () =>
			page.goto(
				`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=prices`
			);
		const typeNames = () =>
			page
				.getByPlaceholder( 'Type name' )
				.evaluateAll( ( inputs ) => inputs.map( ( i ) => i.value ) );
		const toggle = ( name ) =>
			page.getByRole( 'button', { name: `Ticket settings: ${ name }` } );
		// The settings row directly follows its ticket's main row.
		const settingsOf = ( name ) =>
			page.locator( 'tbody.fair-events-tickets__ticket-group' ).filter( {
				has: toggle( name ),
			} );

		await openEditor();
		await expect.poll( typeNames ).toEqual( [ longName, 'Supporter' ] );

		// Collapsed initially; names and prices are editable in place.
		await expect( toggle( longName ) ).toHaveAttribute(
			'aria-expanded',
			'false'
		);
		await expect( page.getByLabel( 'Minimum selections' ) ).toHaveCount(
			0
		);
		const nameInput = page.getByPlaceholder( 'Type name' ).first();
		expect(
			( await nameInput.boundingBox() ).width
		).toBeGreaterThanOrEqual( 200 );
		const supporterGroup = settingsOf( 'Supporter' );
		await supporterGroup
			.getByRole( 'spinbutton', { name: 'Price' } )
			.first()
			.fill( '25' );

		// The wide table scrolls inside its wrapper, not the page.
		const overflow = await page.evaluate( () => {
			const wrapper = document.querySelector(
				'.fair-events-tickets__prices-scroll'
			);
			return {
				wrapper: wrapper.scrollWidth > wrapper.clientWidth,
				page:
					document.documentElement.scrollWidth >
					document.documentElement.clientWidth,
			};
		} );
		expect( overflow ).toEqual( { wrapper: true, page: false } );

		// Edit Supporter's settings, collapse, reopen: values are kept.
		await toggle( 'Supporter' ).click();
		await supporterGroup.getByLabel( 'Maximum selections' ).fill( '1' );
		await supporterGroup
			.getByLabel( 'Stop selling on' )
			.fill( '2039-05-01T18:00' );
		await toggle( 'Supporter' ).click();
		await expect(
			supporterGroup.getByLabel( 'Maximum selections' )
		).toHaveCount( 0 );
		await toggle( 'Supporter' ).click();
		await expect(
			supporterGroup.getByLabel( 'Maximum selections' )
		).toHaveValue( '1' );

		// Reorder: the open panel and its values move with the ticket.
		await supporterGroup
			.getByRole( 'button', { name: 'Move to top' } )
			.click();
		await expect.poll( typeNames ).toEqual( [ 'Supporter', longName ] );
		await expect( toggle( 'Supporter' ) ).toHaveAttribute(
			'aria-expanded',
			'true'
		);
		await expect( toggle( longName ) ).toHaveAttribute(
			'aria-expanded',
			'false'
		);
		await expect(
			supporterGroup.getByLabel( 'Stop selling on' )
		).toHaveValue( '2039-05-01T18:00' );

		await page.getByRole( 'button', { name: 'Save tickets' } ).click();
		await expect(
			page
				.locator( '.components-notice' )
				.getByText( 'Tickets saved successfully.' )
		).toBeVisible();

		await page.reload();
		await expect.poll( typeNames ).toEqual( [ 'Supporter', longName ] );
		await expect( toggle( 'Supporter' ) ).toHaveAttribute(
			'aria-expanded',
			'false'
		);
		await toggle( 'Supporter' ).click();
		await expect(
			supporterGroup.getByLabel( 'Maximum selections' )
		).toHaveValue( '1' );
		await expect(
			supporterGroup.getByLabel( 'Stop selling on' )
		).toHaveValue( '2039-05-01T18:00' );
		await expect(
			supporterGroup.getByRole( 'spinbutton', { name: 'Price' } ).first()
		).toHaveValue( '25' );
	} );
	test( 'sale period date ranges update and persist', async () => {
		const page = adminPage;
		// Automatic first start and last end; one saved shared boundary.
		const rangeEvent = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Sale period dates e2e ${ stamp }`,
				link_type: 'none',
				start_date: '2039-05-05',
				start_time: '10:00:00',
				end_date: '2039-05-05',
				end_time: '12:00:00',
			},
		} );
		fixtures.eventDate( rangeEvent.id );
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ rangeEvent.id }/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [
					{
						name: 'Standard',
						capacity: null,
						activities_enabled: true,
						minimum_activities: 0,
						maximum_activities: null,
						recurrence_scope: 'single_instance',
						group_ids: [],
					},
				],
				sale_periods: [
					{
						name: 'Early bird',
						sale_start: null,
						sale_end: '2039-03-16 00:00:00',
					},
					{
						name: 'Regular',
						sale_start: '2039-03-16 00:00:00',
						sale_end: null,
					},
				],
				prices: [
					{ ticket_type_index: 0, sale_period_index: 0, price: 10 },
					{ ticket_type_index: 0, sale_period_index: 1, price: 15 },
				],
				settings: { multiple_pricing_periods: true },
			},
		} );

		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ rangeEvent.id }&tab=prices`
		);
		const datesUnder = ( name ) =>
			page
				.locator( '.fair-events-tickets__prices-table th' )
				.filter( {
					has: page.locator( '.fair-events-tickets__period-name', {
						hasText: name,
					} ),
				} )
				.locator( '.fair-events-tickets__period-dates' );
		// Expected labels use the browser's own locale, like the editor.
		const range = ( start, end ) =>
			page.evaluate(
				( [ a, b ] ) => {
					const day = ( s ) => {
						const [ y, m, d ] = s.split( '-' ).map( Number );
						return new Date( y, m - 1, d );
					};
					return new Intl.DateTimeFormat( undefined, {
						year: 'numeric',
						month: 'short',
						day: 'numeric',
					} ).formatRange( day( a ), day( b ) );
				},
				[ start, end ]
			);
		const siteToday = await page.evaluate(
			() => window.fairEventsManageEventData.siteToday
		);

		// Visible without hovering: the automatic start is the creation
		// day (today) and the automatic end leaves the event day on sale.
		const expectRanges = async ( earlyEnd, regularStart ) => {
			await expect( datesUnder( 'Early bird' ) ).toBeVisible();
			await expect( datesUnder( 'Early bird' ) ).toHaveText(
				await range( siteToday, earlyEnd )
			);
			await expect( datesUnder( 'Regular' ) ).toHaveText(
				await range( regularStart, '2039-05-05' )
			);
		};
		await expectRanges( '2039-03-15', '2039-03-16' );

		// Editing the shared boundary updates both labels.
		await page.getByRole( 'button', { name: 'Sale Periods' } ).click();
		await page
			.locator( 'table' )
			.filter( {
				has: page.getByRole( 'columnheader', {
					name: 'Until',
					exact: true,
				} ),
			} )
			.locator( 'tbody tr' )
			.first()
			.locator( 'input[type="date"]' )
			.nth( 1 )
			.fill( '2039-03-31' );
		await expectRanges( '2039-03-31', '2039-04-01' );

		await page.getByRole( 'button', { name: 'Save tickets' } ).click();
		await expect(
			page
				.locator( '.components-notice' )
				.getByText( 'Tickets saved successfully.' )
		).toBeVisible();
		await page.reload();
		await expectRanges( '2039-03-31', '2039-04-01' );

		// Narrow screens: the last price column scrolls into reach inside
		// the table wrapper; the page itself never scrolls sideways.
		await page.setViewportSize( { width: 375, height: 812 } );
		await page
			.locator( '.fair-events-tickets__prices-scroll' )
			.evaluate( ( wrapper ) => {
				window.scrollTo(
					0,
					wrapper.getBoundingClientRect().top + window.scrollY
				);
				wrapper.scrollLeft = wrapper.scrollWidth;
			} );
		await expect( datesUnder( 'Regular' ) ).toBeInViewport();
		expect(
			await page.evaluate(
				() =>
					document.documentElement.scrollWidth >
					document.documentElement.clientWidth
			)
		).toBe( false );
	} );
} );
