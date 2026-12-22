/**
 * E2E: Statistics belongs to Fair Events (#1726).
 *
 * With Fair Events Experimental deactivated, an administrator opens the
 * Statistics tab from Manage Event, and the old standalone Statistics URL
 * (fair-events-event-statistics, from existing bookmarks) opens the same view.
 * Both views offer the sales history range for the cumulative charts (#2063).
 * Experimental is reactivated afterwards so the rest of the suite keeps its
 * default plugin set.
 *
 * Statistics read Fair Events records with no reader activation recorded
 * (#2141, #2251): the tab works with Fair Audience deactivated and shows the
 * same results after it is reactivated, and with Fair Payments Connector
 * deactivated (#2739).
 *
 * The layout uses the available width (#2114): sales and activity charts
 * pair up on wide screens and stack otherwise, capacity bars span their
 * cards, and long activity names wrap without clipping or page scrolling.
 *
 * The Weekly view (#2789) shows the same sales per calendar week, with every
 * week's dates, sale periods and figures readable at each viewport.
 */

import { test, expect } from '../support/fixtures.js';
import { loginAsAdmin, runScript, wpCli } from '../support/wp-cli.js';
import {
	STATISTICS_VIEWPORTS,
	expectStatisticsLayout,
} from '../support/statistics-layout.js';

const LONG_ACTIVITY =
	'Contemporary dance workshop with live percussion accompaniment for intermediate and advanced dancers';

function siteLocal( daysAgo ) {
	const value = new Date();
	value.setUTCDate( value.getUTCDate() - daysAgo );
	return `${ value.toISOString().slice( 0, 10 ) } 12:00:00`;
}

const midnight = ( daysAgo ) => siteLocal( daysAgo ).replace( '12:', '00:' );

// Days since the Wednesday of the finished week that was running eight days
// ago: inside that week whichever day the site's weeks start on.
function daysSinceWednesday() {
	const weekday = new Date( Date.now() - 8 * 86400000 ).getUTCDay();
	return 8 + ( ( weekday + 6 ) % 7 ) - 2;
}

test.describe( 'Event Statistics without Experimental', () => {
	test.beforeAll( () => {
		wpCli( 'plugin deactivate fair-events-experimental' );
	} );

	test.afterAll( () => {
		wpCli( 'plugin activate fair-events-experimental' );
	} );

	test( 'opens Statistics from Manage Event and from the old standalone URL', async ( {
		page,
		seedEvent,
	} ) => {
		const event = seedEvent( 'free' );
		await loginAsAdmin( page );

		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.eventDateId }`
		);
		const statisticsTab = page.getByRole( 'tab', { name: 'Statistics' } );
		await expect( statisticsTab ).toHaveCount( 1 );
		await statisticsTab.click();
		await expect( page ).toHaveURL( /[?&]tab=statistics\b/ );
		await expect( page.getByText( '0 tickets' ) ).toBeVisible();
		await expect(
			page.getByRole( 'heading', { name: 'Cumulative tickets sold' } )
		).toBeVisible();

		// Both cumulative charts follow the sales history range (#2063).
		const salesHistory = page.getByRole( 'combobox', {
			name: 'Sales history',
		} );
		await expect( salesHistory ).toHaveValue( '30' );
		const salesCharts = page.locator(
			'.fair-event-statistics__sales-charts'
		);
		await expect(
			salesCharts.getByText( 'From 30 days before the event' )
		).toHaveCount( 2 );
		await expect(
			salesCharts
				.locator( 'svg' )
				.getByText( '30 days before the event', { exact: true } )
		).toHaveCount( 2 );
		const ninetyDays = page.waitForResponse(
			( response ) =>
				response.url().includes( 'history_days=90' ) && response.ok()
		);
		await salesHistory.selectOption( {
			label: 'From 90 days before the event',
		} );
		await ninetyDays;
		await expect(
			salesCharts.getByText( 'From 90 days before the event' )
		).toHaveCount( 2 );
		await expect(
			salesCharts
				.locator( 'svg' )
				.getByText( '90 days before the event', { exact: true } )
		).toHaveCount( 2 );
		await expect(
			page.getByRole( 'button', { name: 'Download PNG' } ).first()
		).toBeEnabled();

		// Capacity (#1711) loads without Experimental: the event and its
		// ticket type, and no activities, as none were configured.
		await expect(
			page.getByRole( 'heading', { name: 'Event capacity' } )
		).toBeVisible();
		const ticketTypes = page
			.locator( '.fair-event-statistics__chart-card' )
			.filter( {
				has: page.getByRole( 'heading', {
					name: 'Capacity by ticket type',
				} ),
			} );
		await expect( ticketTypes.getByText( 'Free Admission' ) ).toBeVisible();
		await expect( ticketTypes.getByText( 'Unlimited' ) ).toBeVisible();
		await expect(
			page.getByText( 'This event has no activities.' )
		).toBeVisible();

		await page.goto(
			`/wp-admin/admin.php?page=fair-events-event-statistics&event_date_id=${ event.eventDateId }`
		);
		await expect( page.getByText( '0 tickets' ) ).toBeVisible();
		await expect(
			page.getByRole( 'heading', { name: 'Cumulative tickets sold' } )
		).toBeVisible();
		await salesHistory.selectOption( {
			label: 'From 60 days before the event',
		} );
		await expect(
			salesCharts.getByText( 'From 60 days before the event' )
		).toHaveCount( 2 );
		await expect(
			salesCharts
				.locator( 'svg' )
				.getByText( '60 days before the event', { exact: true } )
		).toHaveCount( 2 );
	} );
} );

test.describe( 'Event Statistics on Fair Events records', () => {
	let audienceDeactivated = false;
	let connectorDeactivated = false;

	test.afterAll( () => {
		if ( audienceDeactivated ) {
			wpCli( 'plugin activate fair-audience' );
		}
		if ( connectorDeactivated ) {
			wpCli( 'plugin activate fair-payments-connector' );
		}
	} );

	test( 'works the same without Fair Audience or Fair Payments Connector', async ( {
		page,
		seedEvent,
	} ) => {
		const event = seedEvent( 'free' );
		await loginAsAdmin( page );
		const tab = `/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.eventDateId }&tab=statistics`;
		const summary = page.locator( '.fair-event-statistics__summary' );

		await page.goto( tab );
		await expect( summary.getByText( '0 tickets' ) ).toBeVisible();
		const before = await summary.innerText();

		wpCli( 'plugin deactivate fair-audience' );
		audienceDeactivated = true;
		await page.goto( tab );
		await expect(
			page.getByRole( 'tab', { name: 'Statistics' } )
		).toHaveCount( 1 );
		await expect( summary.getByText( '0 tickets' ) ).toBeVisible();
		expect( await summary.innerText() ).toBe( before );
		await expect(
			page.getByRole( 'button', { name: 'Download PNG' } ).first()
		).toBeEnabled();

		wpCli( 'plugin activate fair-audience' );
		audienceDeactivated = false;
		await page.goto( tab );
		await expect( summary.getByText( '0 tickets' ) ).toBeVisible();
		expect( await summary.innerText() ).toBe( before );

		wpCli( 'plugin deactivate fair-payments-connector' );
		connectorDeactivated = true;
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-event-statistics&event_date_id=${ event.eventDateId }`
		);
		await expect( summary.getByText( '0 tickets' ) ).toBeVisible();
		expect( await summary.innerText() ).toBe( before );

		wpCli( 'plugin activate fair-payments-connector' );
		connectorDeactivated = false;
	} );
} );

test.describe( 'Event Statistics layout', () => {
	test( 'pairs the charts, spans capacity bars and wraps long names at every viewport', async ( {
		page,
		seedEvent,
	} ) => {
		const event = seedEvent( 'free' );
		// Confirmed tickets with activities: one over capacity, one full,
		// one with room and one unlimited. Rows are removed with the event.
		const seed = {
			eventDateId: event.eventDateId,
			ticketTypeId: event.ticketTypeId,
			eventCapacity: 12,
			activities: [
				{ name: 'Morning yoga', capacity: 8 },
				{ name: LONG_ACTIVITY, capacity: 1 },
				{ name: 'Acrobatics', capacity: 2 },
				{ name: 'Open jam session' },
			],
			purchases: [
				{
					quantity: 3,
					createdAt: siteLocal( 9 ),
					activities: [ 0, 1, 1 ],
				},
				{
					quantity: 2,
					createdAt: siteLocal( 4 ),
					activities: [ 2, 2 ],
				},
				{
					quantity: 2,
					createdAt: siteLocal( 1 ),
					activities: [ 3, 0 ],
				},
			],
		};
		runScript(
			'fresh-install.php',
			'E2E_FRESH_INSTALL',
			`seed '${ JSON.stringify( seed ) }'`
		);
		await loginAsAdmin( page );

		const pages = [
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.eventDateId }&tab=statistics`,
			`/wp-admin/admin.php?page=fair-events-event-statistics&event_date_id=${ event.eventDateId }`,
		];
		for ( const viewport of STATISTICS_VIEWPORTS ) {
			await page.setViewportSize( {
				width: viewport.width,
				height: viewport.height,
			} );
			for ( const url of pages ) {
				await page.goto( url );
				await expect( page.getByText( '7 tickets' ) ).toBeVisible();
				const layout = await expectStatisticsLayout( page, viewport );

				// The long name is shown in full on the chart and in capacity.
				expect(
					layout.labels.map( ( label ) => label.text )
				).toContain( LONG_ACTIVITY );
				expect(
					layout.labels.find(
						( label ) => label.text === LONG_ACTIVITY
					).lines
				).toBeGreaterThan( 1 );
				const activities = page
					.locator( '.fair-event-statistics__chart-card' )
					.filter( {
						has: page.getByRole( 'heading', {
							name: 'Capacity by activity',
						} ),
					} );
				await expect(
					activities.getByText( LONG_ACTIVITY )
				).toBeVisible();
				await expect(
					activities.getByText( 'Over capacity by 1 place' )
				).toBeVisible();
				await expect( activities.getByText( 'Full' ) ).toBeVisible();
				await expect(
					activities.getByText( 'Unlimited' )
				).toBeVisible();
			}
		}
	} );
} );

test.describe( 'Event Statistics weekly view', () => {
	// Removing the event leaves its payments behind.
	let transactionIds = [];

	test.afterEach( () => {
		if ( transactionIds.length ) {
			runScript(
				'payment-readers.php',
				'E2E_PAYMENT_READERS',
				`cleanup '${ JSON.stringify( { transactionIds } ) }'`
			);
			transactionIds = [];
		}
	} );

	test( 'weekly sales show completed weeks with their sale periods', async ( {
		page,
		seedEvent,
	} ) => {
		test.slow();
		const event = seedEvent( 'free' );
		const periodChange = daysSinceWednesday();
		// Eight days ago is always in a finished week; 60 days ago only in
		// the longer periods.
		const seed = {
			eventDateId: event.eventDateId,
			ticketTypeId: event.ticketTypeId,
			// None until 45 days ago, then two that meet within a finished
			// week. The last one ends with the event.
			salePeriods: [
				{
					name: 'Early bird',
					start: midnight( 45 ),
					end: midnight( periodChange ),
				},
				{ name: 'Regular', start: midnight( periodChange ) },
			],
			purchases: [
				{ quantity: 2, createdAt: siteLocal( 60 ), paid: 20 },
				{ quantity: 3, createdAt: siteLocal( 8 ), paid: 37.5 },
			],
		};
		( { transactionIds } = runScript(
			'fresh-install.php',
			'E2E_FRESH_INSTALL',
			`seed '${ JSON.stringify( seed ) }'`
		) );
		await loginAsAdmin( page );

		const sales = page.locator( '.fair-event-statistics__sales-charts' );
		const history = page.getByRole( 'combobox', { name: 'Sales history' } );
		const card = ( title ) =>
			sales.locator( '.fair-event-statistics__chart-card' ).filter( {
				has: page.getByRole( 'heading', { name: title } ),
			} );
		// The figures of every week, in order, from the card's table.
		const figures = async ( title ) =>
			( await card( title ).locator( 'tbody td' ).allTextContents() ).map(
				( text ) => Number( text.replace( /[^0-9.]/g, '' ) )
			);
		const sum = ( values ) => values.reduce( ( a, b ) => a + b, 0 );

		for ( const url of [
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.eventDateId }&tab=statistics`,
			`/wp-admin/admin.php?page=fair-events-event-statistics&event_date_id=${ event.eventDateId }`,
		] ) {
			for ( const viewport of STATISTICS_VIEWPORTS ) {
				await page.setViewportSize( {
					width: viewport.width,
					height: viewport.height,
				} );
				await page.goto( url );
				await expect( page.getByText( '5 tickets' ) ).toBeVisible();
				await page
					.getByRole( 'button', { name: 'Weekly', exact: true } )
					.click();

				const tickets = card( 'Tickets sold per week' );
				const amounts = card( 'Sales amount per week' );
				await expect(
					tickets.locator( 'tbody tr' ).last()
				).toContainText( '(Regular)' );
				expect( sum( await figures( 'Tickets sold per week' ) ) ).toBe(
					3
				);
				expect( sum( await figures( 'Sales amount per week' ) ) ).toBe(
					37.5
				);
				const shortPeriod = await tickets.locator( 'tbody tr' ).count();

				// A longer period brings in the older sale.
				await history.selectOption( '90' );
				await expect(
					sales.getByText( 'From 90 days before the event' )
				).toHaveCount( 2 );
				await expect
					.poll( () => tickets.locator( 'tbody tr' ).count() )
					.toBeGreaterThan( shortPeriod );
				const weekly = await figures( 'Tickets sold per week' );
				expect( weekly.filter( Boolean ) ).toEqual( [ 2, 3 ] );
				expect( sum( await figures( 'Sales amount per week' ) ) ).toBe(
					57.5
				);

				// Each week's dates and value are drawn, zeros included, with
				// nothing cut off and no page scrolling.
				for ( const chart of [ tickets, amounts ] ) {
					// The same sale periods as text and on the chart, where a
					// long label wraps. The oldest weeks have none.
					const weeks = await chart
						.locator( 'tbody th' )
						.allTextContents();
					expect( weeks[ 0 ] ).not.toContain( '(' );
					expect(
						weeks.filter( ( week ) =>
							week.endsWith( '(Early bird / Regular)' )
						)
					).toHaveLength( 1 );
					const drawn = await chart
						.locator( 'svg text:has(tspan)' )
						.evaluateAll( ( texts ) =>
							texts.map( ( text ) =>
								[ ...text.querySelectorAll( 'tspan' ) ]
									.map( ( line ) => line.textContent )
									.join( ' ' )
							)
						);
					for ( const week of weeks ) {
						expect( drawn ).toContain(
							week.replace( /[()]/g, '' )
						);
					}
					await expect(
						chart.getByText( /event week/i )
					).toHaveCount( 0 );
					await expect(
						chart.locator( '.recharts-label-list text' )
					).toHaveCount( weekly.length );
				}
				const layout = await page.evaluate( () => ( {
					clipped: [
						...document.querySelectorAll(
							'.fair-event-statistics__weekly-chart svg.recharts-surface'
						),
					].flatMap( ( svg ) => {
						const frame = svg.getBoundingClientRect();
						return [ ...svg.querySelectorAll( 'text' ) ]
							.filter( ( text ) => {
								const box = text.getBoundingClientRect();
								return (
									box.left < frame.left - 1 ||
									box.right > frame.right + 1
								);
							} )
							.map( ( text ) => text.textContent );
					} ),
					overflow:
						document.documentElement.scrollWidth -
						document.documentElement.clientWidth,
				} ) );
				expect( layout.clipped ).toEqual( [] );
				expect( layout.overflow ).toBeLessThanOrEqual( 0 );

				// Back to cumulative with the period kept.
				await page
					.getByRole( 'button', { name: 'Cumulative', exact: true } )
					.click();
				await expect(
					page.getByRole( 'heading', {
						name: 'Cumulative tickets sold',
					} )
				).toBeVisible();
				await expect( history ).toHaveValue( '90' );
			}
		}
	} );
} );
