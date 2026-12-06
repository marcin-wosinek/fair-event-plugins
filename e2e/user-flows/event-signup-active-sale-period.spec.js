import { test, expect } from '@playwright/test';
import { apiFetch } from '../support/wp-admin.js';
import {
	closeContexts,
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	runTeardown,
} from '../support/event-fixtures.js';

const fixtures = eventFixtures();
const visitorContexts = [];

const ticketType = ( name ) => ( {
	name,
	recurrence_scope: 'single_instance',
	capacity: null,
	minimum_activities: 0,
	disable_at: null,
	group_ids: [],
} );

/**
 * Tickets payload with one free "Regular" type in a single sale period.
 *
 * @param {string} name      Sale period name.
 * @param {string} saleStart Start, `Y-m-d H:i:s`.
 * @param {string} saleEnd   End, `Y-m-d H:i:s`.
 * @return {Object} The payload.
 */
const singlePeriodTickets = ( name, saleStart, saleEnd ) => ( {
	ticket_types: [ ticketType( 'Regular' ) ],
	sale_periods: [ { name, sale_start: saleStart, sale_end: saleEnd } ],
	prices: [ { ticket_type_index: 0, sale_period_index: 0, price: 0 } ],
	settings: {},
} );

/**
 * E2E coverage for #1393: the Event Signup form's ticket-type selector must
 * only list types that are actually purchasable under the currently active
 * sale period — not every type ever configured for the event date.
 *
 * Covers the three acceptance-criteria scenarios by loading the actual
 * rendered block page:
 *   - all configured types priced for the active period → all shown.
 *   - only one type priced for the active period → only that one shown.
 *   - no sale period active at all → the form is hidden and treated as
 *     temporarily unavailable, not shown with unpriced/selectable types.
 *
 * And #1824: once every sale period has ended, the block explains that
 * online sales have closed instead of asking the visitor to check back —
 * while a period that hasn't opened yet keeps the temporary wording.
 */

/**
 * Creates a published event date + page rendering the Event Signup block,
 * with the given tickets payload (ticket_types/sale_periods/prices).
 * Records them for cleanup and returns a visitor Page loaded on the signup
 * page.
 */
async function setUpSignupPage( adminPage, browser, label, ticketsPayload ) {
	const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
		title: `${ label } ${ Date.now() }`,
		date: {
			title: label,
			start_date: '2036-01-01',
			start_time: '10:00:00',
			end_date: '2036-01-01',
			end_time: '12:00:00',
		},
	} );

	await apiFetch( adminPage, {
		path: `/fair-events/v1/event-dates/${ eventDate.id }/tickets`,
		method: 'PUT',
		data: ticketsPayload,
	} );

	const signupPage = await createSignupPage(
		adminPage,
		fixtures,
		`${ label } page ${ Date.now() }`,
		eventDate.id
	);

	const visitorContext = await browser.newContext();
	visitorContexts.push( visitorContext );
	const visitorPage = await visitorContext.newPage();
	await visitorPage.goto( `/?page_id=${ signupPage.id }` );

	return { visitorPage };
}

test.describe( 'Event Signup — hide ticket types outside their active sale period', () => {
	let adminContext;
	let adminPage;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );
	} );

	test.afterAll( () =>
		runTeardown( [
			[
				'close visitor contexts',
				() => closeContexts( visitorContexts ),
			],
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	test( 'all configured types priced for the active period are all shown', async ( {
		browser,
	} ) => {
		const resources = await setUpSignupPage(
			adminPage,
			browser,
			'All types active e2e',
			{
				ticket_types: [
					ticketType( 'Early bird' ),
					ticketType( 'Regular' ),
				],
				sale_periods: [
					{
						name: 'Always on',
						sale_start: '2020-01-01 00:00:00',
						sale_end: '2099-01-01 00:00:00',
					},
				],
				// Free, so this scenario isn't gated by whether a payment
				// connector happens to be configured — it isolates sale-period
				// visibility, covered separately by the payments-unavailable spec.
				prices: [
					{ ticket_type_index: 0, sale_period_index: 0, price: 0 },
					{ ticket_type_index: 1, sale_period_index: 0, price: 0 },
				],
				settings: {},
			}
		);

		const fieldset = resources.visitorPage.locator(
			'.fair-events-ticket-fieldset'
		);
		await expect( fieldset ).toBeVisible();
		await expect(
			fieldset.locator( '.fair-events-ticket-option' )
		).toHaveCount( 2 );
		await expect( fieldset ).toContainText( 'Early bird' );
		await expect( fieldset ).toContainText( 'Regular' );
	} );

	test( 'only the type priced for the active period is shown', async ( {
		browser,
	} ) => {
		const resources = await setUpSignupPage(
			adminPage,
			browser,
			'One type active e2e',
			{
				ticket_types: [
					ticketType( 'Early bird' ),
					ticketType( 'Regular' ),
				],
				sale_periods: [
					{
						name: 'Early bird window (closed)',
						sale_start: '2020-01-01 00:00:00',
						sale_end: '2020-02-01 00:00:00',
					},
					{
						name: 'Regular window (active)',
						sale_start: '2020-02-01 00:00:00',
						sale_end: '2099-01-01 00:00:00',
					},
				],
				// Free, so this scenario isn't gated by whether a payment
				// connector happens to be configured.
				prices: [
					// Early bird is only priced for the closed period.
					{ ticket_type_index: 0, sale_period_index: 0, price: 0 },
					// Regular is only priced for the active period.
					{ ticket_type_index: 1, sale_period_index: 1, price: 0 },
				],
				settings: {},
			}
		);

		const fieldset = resources.visitorPage.locator(
			'.fair-events-ticket-fieldset'
		);
		await expect( fieldset ).toBeVisible();
		await expect(
			fieldset.locator( '.fair-events-ticket-option' )
		).toHaveCount( 1 );
		await expect( fieldset ).toContainText( 'Regular' );
		await expect( fieldset ).not.toContainText( 'Early bird' );
	} );

	test( 'no active sale period hides the ticket-type section and blocks signup', async ( {
		browser,
	} ) => {
		const resources = await setUpSignupPage(
			adminPage,
			browser,
			'No period active e2e',
			{
				ticket_types: [ ticketType( 'Early bird' ) ],
				// No sale periods configured at all — nothing is ever purchasable.
				sale_periods: [],
				prices: [],
				settings: {},
			}
		);

		await expect(
			resources.visitorPage.locator( '.fair-events-get-tickets-form' )
		).toHaveCount( 0 );
		await expect(
			resources.visitorPage.locator( '.message-container.message-error' )
		).toContainText( 'Ticket sales are temporarily unavailable' );
		// Missing configuration is not a confirmed end of sales.
		await expect(
			resources.visitorPage.locator( 'body' )
		).not.toContainText(
			'Online ticket sales for this event have closed.'
		);
	} );

	test( 'ended sale periods explain that online sales have closed', async ( {
		browser,
	} ) => {
		const resources = await setUpSignupPage(
			adminPage,
			browser,
			'Sales closed e2e',
			singlePeriodTickets(
				'Advance sale (ended)',
				'2020-01-01 00:00:00',
				'2020-02-01 00:00:00'
			)
		);

		const block = resources.visitorPage.locator(
			'.fair-events-get-tickets'
		);
		await expect(
			block.locator( '.message-container.message-neutral' )
		).toHaveText( 'Online ticket sales for this event have closed.' );
		await expect(
			block.locator( '.fair-events-get-tickets-form' )
		).toHaveCount( 0 );
		await expect( block.locator( 'button' ) ).toHaveCount( 0 );
		await expect( block ).not.toContainText(
			'Ticket sales are temporarily unavailable'
		);
	} );

	test( 'a sale period that has not opened yet is not reported as closed', async ( {
		browser,
	} ) => {
		const resources = await setUpSignupPage(
			adminPage,
			browser,
			'Sales upcoming e2e',
			// One period only: the tickets endpoint rejects a gap between
			// periods, so that case stays in the PHP unit tests.
			singlePeriodTickets(
				'Advance sale (not open yet)',
				'2098-01-01 00:00:00',
				'2099-01-01 00:00:00'
			)
		);

		const block = resources.visitorPage.locator(
			'.fair-events-get-tickets'
		);
		await expect(
			block.locator( '.message-container.message-error' )
		).toContainText( 'Ticket sales are temporarily unavailable' );
		await expect( block ).not.toContainText(
			'Online ticket sales for this event have closed.'
		);
	} );
} );
