import { test, expect } from '@playwright/test';
import {
	closeContexts,
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveFreeTickets,
} from './support/event-fixtures.js';

/**
 * Event Signup: sold-out ticket types and the purchase limit (#2725).
 *
 * A weekly event of two dates with four places each sells an Early bird
 * ticket with a single place, and Regular and Late tickets without a limit
 * of their own. Once the Early bird place is taken on the first date, a buyer still sees the
 * tier, labelled Sold out, and can't choose it with a click or the keyboard.
 * The quantity follows the places of the chosen date. When another buyer
 * takes the last places of the buyer's date after the form loaded, checkout
 * refuses, the form shows the date as full, and the buyer submits again for
 * a date with places.
 */

const fixtures = eventFixtures();
const contexts = [];

test.describe( 'Event Signup — sold-out tickets and purchase limit', () => {
	test.describe.configure( { mode: 'serial' } );
	test.setTimeout( 180_000 );

	let adminContext;
	let adminPage;
	let firstDateId;
	let secondDateId;
	let typeIds;
	let signupPageId;
	const stamp = Date.now();
	const email = ( label ) =>
		`e2e-purchase-capacity-${ stamp }-${ label }@example.test`;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );
		fixtures.participantEmail( `e2e-purchase-capacity-${ stamp }-%` );

		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Purchase capacity e2e ${ stamp }`,
			date: {
				start_date: '2037-06-06',
				start_time: '10:00:00',
				end_date: '2037-06-06',
				end_time: '12:00:00',
				rrule: 'FREQ=WEEKLY;COUNT=2',
			},
		} );
		firstDateId = eventDate.id;
		secondDateId = eventDate.generated_occurrences[ 0 ].id;
		fixtures.eventDate( secondDateId );

		const saved = await saveFreeTickets( adminPage, firstDateId, {
			types: [
				{ name: 'Early bird', capacity: 1 },
				{ name: 'Regular' },
				{ name: 'Late' },
			],
			extra: { capacity: 4 },
		} );
		typeIds = saved.ticket_types.map( ( type ) => type.id );

		signupPageId = (
			await createSignupPage(
				adminPage,
				fixtures,
				`Purchase capacity page ${ stamp }`,
				firstDateId
			)
		).id;

		// The Early bird place goes, and two of the second date's four.
		await buyElsewhere( browser, {
			event_date_id: firstDateId,
			ticket_type_id: typeIds[ 0 ],
			email: email( 'early' ),
			quantity: 1,
		} );
		await buyElsewhere( browser, {
			event_date_id: secondDateId,
			ticket_type_id: typeIds[ 1 ],
			email: email( 'second-date' ),
			quantity: 2,
		} );
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'close visitor contexts', () => closeContexts( contexts ) ],
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	// A purchase by another visitor, in a browser of its own.
	async function buyElsewhere( browser, data ) {
		const context = await browser.newContext();
		contexts.push( context );
		const res = await context.request.post(
			'/wp-json/fair-events/v1/get-tickets',
			{ data: { name: 'Other Buyer', _honeypot: '', ...data } }
		);
		expect( res.status(), await res.text() ).toBe( 200 );
	}

	async function openVisitor( browser ) {
		const context = await browser.newContext();
		contexts.push( context );
		const page = await context.newPage();
		await page.goto( `/?page_id=${ signupPageId }` );
		const form = page.locator( 'form.fair-events-get-tickets-form' );
		await expect( form ).toBeVisible();
		// Hydration releases the submit button once availability is fresh.
		await expect( form.locator( 'button[type="submit"]' ) ).toBeEnabled();
		return { page, form };
	}

	const tier = ( form, index ) =>
		form.locator(
			`input[name="ticket_type_id"][value="${ typeIds[ index ] }"]`
		);

	test( 'a sold-out tier stays listed and can’t be chosen by touch or keyboard', async ( {
		browser,
	} ) => {
		const { form } = await openVisitor( browser );

		const early = tier( form, 0 ).locator( 'xpath=ancestor::label' );
		await expect( early ).toBeVisible();
		await expect( early ).toContainText( 'Early bird' );
		await expect( early ).toContainText( 'Sold out' );
		await expect( tier( form, 0 ) ).toBeDisabled();
		// The default skips the sold-out tier.
		await expect( tier( form, 1 ) ).toBeChecked();

		await early.click( { force: true } );
		await expect( tier( form, 0 ) ).not.toBeChecked();
		await expect( tier( form, 1 ) ).toBeChecked();

		// Arrow keys move between the tiers that can be chosen only.
		await tier( form, 1 ).focus();
		await tier( form, 1 ).press( 'ArrowUp' );
		await expect( tier( form, 0 ) ).not.toBeChecked();
		await expect( tier( form, 2 ) ).toBeChecked();
		await tier( form, 2 ).press( 'ArrowDown' );
		await expect( tier( form, 0 ) ).not.toBeChecked();
		await expect( tier( form, 1 ) ).toBeChecked();
	} );

	test( 'changing the date brings the quantity within its places', async ( {
		browser,
	} ) => {
		const { form } = await openVisitor( browser );
		const quantity = form.locator( 'input[name="quantity"]' );
		const select = form.locator( 'select[name="event_date_id_single"]' );

		await expect( select ).toHaveValue( String( firstDateId ) );
		// The Early bird purchase took one of the first date's four places.
		await expect( quantity ).toHaveAttribute( 'max', '3' );
		await quantity.fill( '3' );

		await select.selectOption( String( secondDateId ) );
		await expect( quantity ).toHaveValue( '2' );
		await expect( quantity ).toHaveAttribute( 'max', '2' );
		await expect( form.locator( '.fair-events-quantity-note' ) ).toHaveText(
			'Only 2 tickets are available for this choice, so the quantity was changed to 2.'
		);
	} );

	test( 'a buyer revises and submits after another purchase takes their date’s last places', async ( {
		browser,
	} ) => {
		const { page, form } = await openVisitor( browser );
		const select = form.locator( 'select[name="event_date_id_single"]' );
		await select.selectOption( String( secondDateId ) );
		await form.locator( 'input[name="quantity"]' ).fill( '2' );
		await form.locator( 'input[name="name"]' ).fill( 'Late Buyer' );
		await form.locator( 'input[name="email"]' ).fill( email( 'late' ) );

		// Someone else takes the second date's last two places meanwhile.
		await buyElsewhere( browser, {
			event_date_id: secondDateId,
			ticket_type_id: typeIds[ 2 ],
			email: email( 'meanwhile' ),
			quantity: 2,
		} );

		const submit = form.locator( 'button[type="submit"]' );
		await submit.click();
		// showMessage() gives the block's message container this class.
		const message = page.locator( '.fair-events-get-tickets-message' );
		await expect( message ).toContainText( 'fully booked' );

		// The form shows the date as full and moves to one with places.
		const fullOption = select.locator(
			`option[value="${ secondDateId }"]`
		);
		await expect( fullOption ).toBeDisabled();
		await expect( fullOption ).toContainText( 'full' );
		await expect( select ).toHaveValue( String( firstDateId ) );
		await expect( submit ).toBeEnabled();

		await submit.click();
		await expect( message ).toContainText( 'successfully registered' );
	} );
} );
