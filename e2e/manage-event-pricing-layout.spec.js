/**
 * E2E: the Prices table keeps each ticket's extension rules and sales
 * deadline in a collapsed "Ticket settings" panel beneath its row (#2062).
 * Names and prices stay directly editable, settings edits survive
 * collapse/reopen and a reorder, everything is saved, and a wide table
 * scrolls inside its wrapper instead of the page. Each sale period column
 * shows its days on sale beneath its name (#2634). Groups live in the
 * ticket settings, each price cell pairs its amount with availability, and
 * one Save changes beside the Prices heading persists group, amount and
 * availability edits together (#2653).
 */

import { test, expect } from '@playwright/test';
import {
	createEventDate,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveTickets,
} from './support/event-fixtures.js';
import { apiFetch } from './support/wp-admin.js';

/** An unlinked event date on 2039-05-05, after every sale period starts. */
const NO_LINK_DATE = {
	link_type: 'none',
	start_date: '2039-05-05',
	start_time: '10:00:00',
	end_date: '2039-05-05',
	end_time: '12:00:00',
};

/**
 * A ticket type with activities on, in the shape the editor saves.
 *
 * @param {string} name Ticket type name.
 * @return {Object} Ticket type fields.
 */
const ticketType = ( name ) => ( {
	name,
	activities_enabled: true,
	maximum_activities: null,
	disable_at: undefined,
} );

test.describe( 'Manage Event — pricing editor layout', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	let eventDateId;
	let groupId;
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

		const eventDate = await createEventDate( adminPage, fixtures, {
			title: `Pricing layout e2e ${ stamp }`,
			...NO_LINK_DATE,
		} );
		eventDateId = eventDate.id;

		const periods = [
			[ 'Early bird', '2020-01-01', '2039-01-01' ],
			[ 'Advance', '2039-01-01', '2039-03-01' ],
			[ 'Regular', '2039-03-01', '2039-04-20' ],
			[ 'Last minute', '2039-04-20', '2039-05-06' ],
		];
		await saveTickets( adminPage, eventDateId, {
			types: [ ticketType( longName ), ticketType( 'Supporter' ) ],
			salePeriods: periods.map( ( [ name, start, end ] ) => ( {
				name,
				sale_start: `${ start } 00:00:00`,
				sale_end: `${ end } 00:00:00`,
			} ) ),
			priceRows: [ 0, 1 ].flatMap( ( t ) =>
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
		} );
	} );

	test.afterAll( () =>
		runTeardown( [
			[
				'delete group',
				() =>
					groupId &&
					apiFetch( adminPage, {
						path: `/fair-audience/v1/groups/${ groupId }`,
						method: 'DELETE',
					} ),
			],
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
			.getByRole( 'spinbutton', {
				name: 'Price of Supporter in Early bird',
			} )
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

		await page.getByRole( 'button', { name: 'Save changes' } ).click();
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
			supporterGroup
				.getByRole( 'spinbutton', {
					name: 'Price of Supporter in Early bird',
				} )
				.first()
		).toHaveValue( '25' );
	} );
	test( 'sale period date ranges update and persist', async () => {
		const page = adminPage;
		// Automatic first start and last end; one saved shared boundary.
		const rangeEvent = await createEventDate( page, fixtures, {
			title: `Sale period dates e2e ${ stamp }`,
			...NO_LINK_DATE,
		} );
		await saveTickets( page, rangeEvent.id, {
			types: [ ticketType( 'Standard' ) ],
			salePeriods: [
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
			priceRows: [
				{ ticket_type_index: 0, sale_period_index: 0, price: 10 },
				{ ticket_type_index: 0, sale_period_index: 1, price: 15 },
			],
			settings: { multiple_pricing_periods: true },
			options: undefined,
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

		await page.getByRole( 'button', { name: 'Save changes' } ).click();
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

	test( 'group, amount and availability save together; limits survive extensions off', async () => {
		const page = adminPage;
		const groupName = `Pricing members ${ stamp }`;
		( { id: groupId } = await apiFetch( page, {
			path: '/fair-audience/v1/groups',
			method: 'POST',
			data: { name: groupName },
		} ) );
		const event = await createEventDate( page, fixtures, {
			title: `Pricing save e2e ${ stamp }`,
			...NO_LINK_DATE,
		} );
		const periods = [
			[ 'Early bird', '2020-01-01', '2039-03-01' ],
			[ 'Regular', '2039-03-01', '2039-05-06' ],
		];
		await saveTickets( page, event.id, {
			types: [
				{
					...ticketType( 'Members' ),
					minimum_activities: 1,
					maximum_activities: 2,
				},
				ticketType( 'Open' ),
			],
			salePeriods: periods.map( ( [ name, start, end ] ) => ( {
				name,
				sale_start: `${ start } 00:00:00`,
				sale_end: `${ end } 00:00:00`,
			} ) ),
			priceRows: [ 0, 1 ].flatMap( ( t ) =>
				periods.map( ( _period, p ) => ( {
					ticket_type_index: t,
					sale_period_index: p,
					price: 10 * ( t + 1 ) + p,
				} ) )
			),
			options: [
				{ name: 'Lunch', price: 5 },
				{ name: 'Dinner', price: 8 },
			],
			settings: { multiple_pricing_periods: true },
		} );

		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.id }&tab=prices`
		);
		const settingsToggle = page.getByRole( 'button', {
			name: 'Ticket settings: Members',
		} );
		const unsaved = page.getByRole( 'status' ).filter( {
			hasText: 'Unsaved changes',
		} );
		const membersEarly = page.getByRole( 'spinbutton', {
			name: 'Price of Members in Early bird',
		} );
		const openRegular = page.getByRole( 'checkbox', {
			name: 'Open available in Regular',
		} );

		// Valid periods start collapsed with their summary in the header.
		await expect(
			page.getByRole( 'button', { name: /^Sale Periods 2 periods · / } )
		).toHaveAttribute( 'aria-expanded', 'false' );
		await expect( unsaved ).toHaveCount( 0 );

		await settingsToggle.click();
		const groupInput = page.getByLabel( 'Limit to groups' );
		await groupInput.fill( groupName );
		await groupInput.press( 'Enter' );
		// Extensions off: the limits hide but keep their values.
		await page
			.getByRole( 'checkbox', { name: 'Enable extensions' } )
			.first()
			.uncheck();
		await expect( page.getByLabel( 'Minimum selections' ) ).toHaveCount(
			0
		);
		await settingsToggle.click();
		await expect(
			page.getByText( `Group: ${ groupName }`, { exact: true } )
		).toBeVisible();
		await membersEarly.fill( '33' );
		await openRegular.uncheck();
		await expect(
			page
				.locator( '.fair-events-tickets__price-cell', {
					has: openRegular,
				} )
				.getByText( 'Unavailable' )
		).toBeVisible();
		await expect( unsaved ).toBeVisible();

		await page.getByRole( 'button', { name: 'Save changes' } ).click();
		await expect(
			page
				.locator( '.components-notice' )
				.getByText( 'Tickets saved successfully.' )
		).toBeVisible();
		await expect( unsaved ).toHaveCount( 0 );

		await page.reload();
		await expect(
			page.getByText( `Group: ${ groupName }`, { exact: true } )
		).toBeVisible();
		await expect( membersEarly ).toHaveValue( '33' );
		await expect( openRegular ).not.toBeChecked();
		await expect(
			page.getByRole( 'spinbutton', {
				name: 'Price of Open in Regular',
			} )
		).toHaveCount( 0 );

		await settingsToggle.click();
		const extensions = page
			.getByRole( 'checkbox', { name: 'Enable extensions' } )
			.first();
		await expect( extensions ).not.toBeChecked();
		await extensions.check();
		await expect( page.getByLabel( 'Minimum selections' ) ).toHaveValue(
			'1'
		);
		await expect( page.getByLabel( 'Maximum selections' ) ).toHaveValue(
			'2'
		);
	} );
} );
