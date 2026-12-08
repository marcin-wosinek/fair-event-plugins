import { test, expect } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import {
	closeContexts,
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveTickets,
} from './support/event-fixtures.js';

/**
 * Event Signup: an A la carta ticket, from the organizer to the buyer (#2600).
 *
 * An organizer adds an A la carta ticket in Manage Event next to a standard
 * ticket, offering two of the event's activities at their own prices. A
 * visitor then sees only those activities with the ticket, pays the base
 * price once plus the chosen activities, and, when the organizer changes a
 * price while the form is open, has to confirm the new price by submitting
 * again. The standard ticket keeps the event-wide activity prices.
 */

const fixtures = eventFixtures();
const visitorContexts = [];

test.describe( 'Event Signup — A la carta ticket', () => {
	// The later tests use the ticket the first one adds.
	test.describe.configure( { mode: 'serial' } );
	test.setTimeout( 180_000 );

	let adminContext;
	let adminPage;
	let eventDateId;
	let signupPageId;
	const stamp = Date.now();

	const pricesUrl = () =>
		`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=prices`;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `A la carta e2e ${ stamp }`,
			date: {
				title: `A la carta e2e ${ stamp }`,
				start_date: '2037-03-03',
				start_time: '10:00:00',
				end_date: '2037-03-03',
				end_time: '12:00:00',
			},
		} );
		eventDateId = eventDate.id;

		await saveTickets( adminPage, eventDateId, {
			types: [ { name: 'Regular' } ],
			prices: [ 4 ],
			options: [
				{ name: 'Dinner', price: 5 },
				{ name: 'Workshop', price: 6 },
				{ name: 'Gala', price: 9 },
			],
		} );

		const signupPage = await createSignupPage(
			adminPage,
			fixtures,
			`A la carta page ${ stamp }`,
			eventDateId
		);
		signupPageId = signupPage.id;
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

	const openVisitor = async ( browser ) => {
		const context = await browser.newContext();
		visitorContexts.push( context );
		const page = await context.newPage();
		await page.goto( `/?page_id=${ signupPageId }` );
		const form = page.locator( 'form.fair-events-get-tickets-form' );
		await expect( form ).toBeVisible();
		return { page, form };
	};

	// Read the body as the response arrives: a paid purchase navigates to
	// checkout, after which Playwright can no longer return it.
	const submitPurchase = async ( page, form ) => {
		await form.locator( 'input[name="name"]' ).fill( 'Carta Buyer' );
		await form
			.locator( 'input[name="email"]' )
			.fill( `a-la-carta-e2e-${ stamp }-${ Date.now() }@example.test` );
		const settled = new Promise( ( resolve ) => {
			page.route(
				( url ) =>
					url.pathname.endsWith( '/fair-events/v1/get-tickets' ),
				async ( route ) => {
					if ( route.request().method() !== 'POST' ) {
						return route.fallback();
					}
					const res = await route.fetch();
					const text = await res.text();
					let body = null;
					try {
						body = JSON.parse( text );
					} catch {
						// Left null; the status still tells what happened.
					}
					resolve( { status: res.status(), body } );
					return route.fulfill( { response: res, body: text } );
				}
			);
		} );
		await form.locator( 'button[type="submit"]' ).click();
		return settled;
	};

	const total = ( form ) =>
		form.locator( '.fair-events-signup-checkout-total' );

	test( 'an organizer adds the ticket and a buyer pays its base price and chosen activities', async ( {
		browser,
	} ) => {
		await adminPage.goto( pricesUrl() );
		await adminPage
			.getByRole( 'button', { name: '+ Add A la carta ticket' } )
			.click();
		await adminPage
			.getByPlaceholder( 'Type name' )
			.last()
			.fill( 'Pick and mix' );
		await adminPage
			.getByRole( 'button', { name: 'Ticket settings: Pick and mix' } )
			.click();
		await adminPage
			.getByRole( 'checkbox', { name: 'Dinner' } )
			.first()
			.check();
		await adminPage
			.getByRole( 'checkbox', { name: 'Workshop' } )
			.first()
			.check();
		await adminPage.getByLabel( 'Price of Pick and mix' ).fill( '10' );
		await adminPage
			.getByLabel( 'Price of Dinner in Always available' )
			.fill( '15' );
		await adminPage
			.getByLabel( 'Price of Workshop in Always available' )
			.fill( '20' );
		await adminPage.getByRole( 'button', { name: 'Save changes' } ).click();
		await expect( adminPage.getByText( /saved/i ).first() ).toBeVisible();

		// The prices come back as saved.
		await adminPage.reload();
		await adminPage
			.getByRole( 'button', { name: 'Ticket settings: Pick and mix' } )
			.click();
		await expect(
			adminPage.getByLabel( 'Price of Dinner in Always available' )
		).toHaveValue( '15' );
		await expect(
			adminPage.getByLabel( 'Price of Workshop in Always available' )
		).toHaveValue( '20' );

		const { page, form } = await openVisitor( browser );
		await form
			.locator( 'input[name="ticket_type_id"][data-kind="a_la_carta"]' )
			.check();

		// Only the activities the ticket offers, each at its own price.
		const activities = form.locator( '.fair-events-ticket-options' );
		await expect(
			activities.locator( 'label:not([hidden]) input[type="checkbox"]' )
		).toHaveCount( 2 );
		await expect(
			activities.locator(
				'input[value]:visible[data-option-name="Gala"]'
			)
		).toHaveCount( 0 );
		await expect( total( form ) ).toHaveAttribute( 'data-amount', '10.00' );

		await activities.getByLabel( 'Dinner' ).check();
		await expect( total( form ) ).toHaveAttribute( 'data-amount', '25.00' );
		await activities.getByLabel( 'Workshop' ).check();
		await expect( total( form ) ).toHaveAttribute( 'data-amount', '45.00' );
		await expect(
			activities.locator( '.fair-events-a-la-carta-subtotal' )
		).toContainText( '45' );

		const { status, body } = await submitPurchase( page, form );
		expect( status, JSON.stringify( body ) ).toBe( 200 );
		expect( Number( body.amount ) ).toBe( 45 );
	} );

	test( 'a price changed while the form is open must be confirmed by submitting again', async ( {
		browser,
	} ) => {
		const tickets = await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
		} );
		const aLaCarta = tickets.ticket_types.find(
			( { kind } ) => kind === 'a_la_carta'
		);
		const dinner = tickets.options.find(
			( { name } ) => name === 'Dinner'
		);

		const { page, form } = await openVisitor( browser );
		await form
			.locator( 'input[name="ticket_type_id"][data-kind="a_la_carta"]' )
			.check();
		await form
			.locator( '.fair-events-ticket-options' )
			.getByLabel( 'Dinner' )
			.check();
		await expect( total( form ) ).toHaveAttribute( 'data-amount', '25.00' );

		// The organizer raises the Dinner after the form was drawn.
		await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			method: 'PUT',
			data: {
				ticket_types: tickets.ticket_types,
				sale_periods: tickets.sale_periods,
				prices: tickets.prices.map( ( row ) => ( {
					ticket_type_id: row.ticket_type_id,
					ticket_type_index: tickets.ticket_types.findIndex(
						( { id } ) => id === row.ticket_type_id
					),
					sale_period_index: tickets.sale_periods.findIndex(
						( { id } ) => id === row.sale_period_id
					),
					price: row.price,
				} ) ),
				options: tickets.options,
				ticket_type_activities: tickets.ticket_type_activities,
				activity_prices: tickets.activity_prices.map( ( row ) =>
					row.ticket_type_id === aLaCarta.id &&
					row.ticket_option_id === dinner.id
						? { ...row, price: 18 }
						: row
				),
				settings: {},
			},
		} );

		// The first submit is refused and nothing is bought.
		const refused = await submitPurchase( page, form );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'quote_changed' );
		await expect( total( form ) ).toHaveAttribute( 'data-amount', '28.00' );
		await expect( form.locator( 'input[name="name"]' ) ).toHaveValue(
			'Carta Buyer'
		);

		// Submitting again buys at the price now shown.
		const accepted = await submitPurchase( page, form );
		expect( accepted.status, JSON.stringify( accepted.body ) ).toBe( 200 );
		expect( Number( accepted.body.amount ) ).toBe( 28 );
	} );

	test( 'a standard ticket keeps the event-wide activities and prices', async ( {
		browser,
	} ) => {
		const { page, form } = await openVisitor( browser );
		await form
			.locator( 'input[name="ticket_type_id"][data-kind="standard"]' )
			.check();

		const activities = form.locator( '.fair-events-ticket-options' );
		await expect(
			activities.locator( 'label:not([hidden]) input[type="checkbox"]' )
		).toHaveCount( 3 );
		await activities.getByLabel( 'Gala' ).check();
		await expect( total( form ) ).toHaveAttribute( 'data-amount', '13.00' );

		const { status, body } = await submitPurchase( page, form );
		expect( status, JSON.stringify( body ) ).toBe( 200 );
		expect( Number( body.amount ) ).toBe( 13 );
	} );
} );
