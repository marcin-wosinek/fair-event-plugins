/**
 * E2E: the Event Signup form shows one checkout total above the submit
 * button, only while the purchase can be made, and series tickets explain
 * the dates they cover and their total (#1768).
 */

import { test, expect } from '../support/plugin-state.js';
import { apiFetch, openAdminApi } from '../support/wp-admin.js';
import {
	closeContexts,
	createEventDate,
	createSignupPage,
	eventFixtures,
	runTeardown,
	saveTickets,
} from '../support/event-fixtures.js';

test( 'shows one checkout total above the submit button only while it is enabled', async ( {
	page,
	browser,
	pluginState,
} ) => {
	test.setTimeout( 60_000 );
	const fixtures = eventFixtures();
	pluginState.activate( 'fair-events-experimental' );
	await openAdminApi( page );

	const contexts = [];
	try {
		const eventDate = await createEventDate( page, fixtures, {
			title: `Checkout total e2e ${ Date.now() }`,
			start_date: '2039-01-01',
			start_time: '10:00:00',
			end_date: '2039-01-01',
			end_time: '12:00:00',
		} );
		const activityType = ( name, minimumActivities ) => ( {
			name,
			activities_enabled: true,
			minimum_activities: minimumActivities,
			maximum_activities: null,
		} );
		await saveTickets( page, eventDate.id, {
			types: [
				activityType( 'Standard', 0 ),
				activityType( 'Volunteer', 0 ),
				activityType( 'Supporter', 1 ),
			],
			prices: [ 15, 0, 25 ],
			salePeriodName: 'Always',
			options: [ { name: 'Workshop', price: 5.5 } ],
		} );
		const signupPage = await createSignupPage(
			page,
			fixtures,
			`Checkout total page ${ Date.now() }`,
			eventDate.id
		);

		// An anonymous visitor, so no viewer-context personalization applies.
		const context = await browser.newContext( {
			baseURL: test.info().project.use.baseURL,
		} );
		contexts.push( context );
		const visitor = await context.newPage();

		// Hold viewer-context hydration back so the loading state is
		// observable: the server markup alone must keep the total hidden.
		let releaseViewerContext;
		const viewerContextHeld = new Promise( ( resolve ) => {
			releaseViewerContext = resolve;
		} );
		await visitor.route(
			/get-tickets(\/|%2F)viewer-context/,
			async ( route ) => {
				await viewerContextHeld;
				await route.continue();
			}
		);
		await visitor.goto( `/?page_id=${ signupPage.id }` );

		const form = visitor.locator( '.fair-events-get-tickets-form' );
		const submit = form.locator( 'button[type="submit"]' );
		const total = form.locator( '.fair-events-signup-checkout-total' );
		const amount = total.locator(
			'.fair-events-signup-checkout-total-amount'
		);
		const expectAmount = async ( value ) => {
			await expect( total ).toHaveAttribute( 'data-amount', value );
			await expect( total ).toHaveAttribute( 'data-currency', 'EUR' );
		};
		const expectTotal = async ( value ) => {
			await expect( submit ).toBeEnabled();
			await expect( total ).toBeVisible();
			await expectAmount( value );
			await expect( amount ).toHaveText( `${ value } EUR` );
		};
		const expectHiddenTotal = async ( value ) => {
			await expect( submit ).toBeDisabled();
			await expect( total ).toBeHidden();
			await expectAmount( value );
		};

		// Exactly one total, directly before the submit row; the old
		// contextual totals are gone.
		await expect( total ).toHaveCount( 1 );
		expect(
			await total.evaluate( ( el ) =>
				el.nextElementSibling.classList.contains( 'form-submit' )
			)
		).toBe( true );
		await expect(
			form.locator(
				'.fair-events-ticket-options-total, .fair-events-instance-picker-total'
			)
		).toHaveCount( 0 );

		// While the viewer's pricing is still loading the button is disabled
		// and no total is shown, but tracking can already read the baseline.
		await expectHiddenTotal( '15.00' );
		expect(
			await total.evaluate( ( el ) => el.getBoundingClientRect().height )
		).toBe( 0 );

		// Once loaded, the paid default appears with the enabled button.
		releaseViewerContext();
		await expectTotal( '15.00' );

		await visitor.getByLabel( 'Workshop' ).check();
		await expectTotal( '20.50' );

		await visitor.getByLabel( /Volunteer/ ).check();
		await expectTotal( '5.50' );

		await visitor.getByLabel( 'Workshop' ).uncheck();
		await expectTotal( '0.00' );

		// A ticket type whose required activity is not chosen disables the
		// button and hides the total, while the amount stays current.
		await visitor.getByLabel( /Supporter/ ).check();
		await expectHiddenTotal( '25.00' );

		await visitor.getByLabel( 'Workshop' ).check();
		await expectTotal( '30.50' );

		await visitor.getByLabel( 'Workshop' ).uncheck();
		await expectHiddenTotal( '25.00' );

		// Persists while the visitor fills in the rest of the form.
		await form.locator( 'input[name="name"]' ).fill( 'Checkout Tester' );
		await form
			.locator( 'input[name="email"]' )
			.fill( 'checkout-total@example.test' );
		await visitor.getByLabel( /Standard/ ).check();
		await expectTotal( '15.00' );
	} finally {
		await runTeardown( [
			[ 'close visitor contexts', () => closeContexts( contexts ) ],
			[ 'remove fixtures', () => fixtures.remove() ],
		] );
	}
} );

test( 'explains each series ticket’s dates and total, and buys the choice made last (#1768)', async ( {
	page,
	browser,
} ) => {
	test.setTimeout( 90_000 );
	const fixtures = eventFixtures();
	const stamp = Date.now();
	fixtures.participantEmail( `%-${ stamp }@example.test` );
	await openAdminApi( page );

	const contexts = [];
	try {
		const series = await createEventDate( page, fixtures, {
			title: `Series coverage e2e ${ stamp }`,
			start_date: '2039-03-01',
			start_time: '18:00:00',
			end_date: '2039-03-01',
			end_time: '19:30:00',
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const [ first, second, third ] = [
			series.id,
			...series.generated_occurrences.map(
				( occurrence ) => occurrence.id
			),
		];
		const tickets = await saveTickets( page, series.id, {
			extra: { capacity: 1 },
			types: [
				{ name: 'Drop-in' },
				{
					name: 'Class pack',
					recurrence_scope: 'multiple_instances',
					minimum_instances: 2,
				},
				{ name: 'Season pass', recurrence_scope: 'whole_series' },
			],
			prices: [ 12, 10, 40 ],
			salePeriodName: 'Always',
		} );
		// The second date's only place is held by a purchase awaiting payment.
		await apiFetch( page, {
			path: '/fair-events/v1/get-tickets',
			method: 'POST',
			data: {
				event_date_id: second,
				ticket_type_id: tickets.ticket_types[ 0 ].id,
				name: 'Place Holder',
				email: `series-holder-${ stamp }@example.test`,
				quantity: 1,
				_honeypot: '',
			},
		} );
		const signupPage = await createSignupPage(
			page,
			fixtures,
			`Series coverage page ${ stamp }`,
			series.id
		);

		const context = await browser.newContext( {
			baseURL: test.info().project.use.baseURL,
		} );
		contexts.push( context );
		const visitor = await context.newPage();
		await visitor.goto( `/?page_id=${ signupPage.id }` );

		const form = visitor.locator( '.fair-events-get-tickets-form' );
		const submit = form.locator( 'button[type="submit"]' );
		const total = form.locator( '.fair-events-signup-checkout-total' );
		const summary = form.locator( '.fair-events-signup-coverage-summary' );
		const heading = summary.locator(
			'.fair-events-signup-coverage-summary-heading'
		);
		const reason = summary.locator(
			'.fair-events-signup-coverage-summary-reason'
		);
		const dateBox = ( id ) =>
			form.locator( `input[name="event_date_ids[]"][value="${ id }"]` );

		// Each ticket says what it covers before it is chosen.
		const fieldset = form.locator( '.fair-events-ticket-fieldset' );
		await expect( fieldset ).toContainText( 'One date' );
		await expect( fieldset ).toContainText( 'Selected dates' );
		await expect( fieldset ).toContainText( 'Whole series' );
		await expect( fieldset ).toContainText( 'for the whole series' );

		// One date: the dropdown follows the ticket choices, the full date
		// is listed but can't be chosen.
		await expect( submit ).toBeEnabled();
		await expect( heading ).toHaveText( 'Drop-in covers 1 date:' );
		await expect( total ).toHaveAttribute( 'data-amount', '12.00' );
		const select = form.locator( 'select[name="event_date_id_single"]' );
		await expect( select ).toBeVisible();
		await expect(
			select.locator( `option[value="${ second }"]` )
		).toBeDisabled();
		await expect(
			select.locator( `option[value="${ second }"]` )
		).toContainText( 'full' );

		// Selected dates: the minimum is explained until it is met.
		await visitor.getByLabel( /Class pack/ ).check();
		await expect( reason ).toHaveText(
			'No dates selected yet. Choose at least 2 dates.'
		);
		await expect( total ).toBeHidden();
		await expect( submit ).toBeDisabled();
		await expect( dateBox( second ) ).toBeDisabled();
		await dateBox( first ).check();
		await expect( reason ).toHaveText(
			'Choose at least 2 dates to continue.'
		);
		await dateBox( third ).check();
		await expect( heading ).toHaveText( 'Class pack covers 2 dates:' );
		await expect( reason ).toBeHidden();
		await expect( total ).toHaveAttribute( 'data-amount', '20.00' );
		await expect( submit ).toBeEnabled();

		// Whole series: a full date leaves no whole series to sell, so the
		// season pass is listed as sold out and cannot be chosen.
		const seasonPass = visitor.getByLabel( /Season pass/ );
		await expect( seasonPass ).toBeDisabled();
		await expect(
			form.locator( 'label', { has: seasonPass } )
		).toContainText( 'Sold out' );

		// Back to one date, then selected dates again: the purchase is the
		// one shown last.
		await visitor.getByLabel( /Drop-in/ ).check();
		await expect( total ).toHaveAttribute( 'data-amount', '12.00' );
		await visitor.getByLabel( /Class pack/ ).check();
		await dateBox( first ).check();
		await dateBox( third ).check();
		await expect( total ).toHaveAttribute( 'data-amount', '20.00' );
		await form.locator( 'input[name="name"]' ).fill( 'Series Buyer' );
		await form
			.locator( 'input[name="email"]' )
			.fill( `series-buyer-${ stamp }@example.test` );

		const purchase = visitor.waitForRequest(
			( req ) =>
				req.method() === 'POST' &&
				/get-tickets(\?|$|&)|get-tickets%2F?$|get-tickets$/.test(
					req.url().split( '?rest_route=' ).pop()
				) &&
				! /viewer-context/.test( req.url() )
		);
		await submit.click();
		const sent = JSON.parse( ( await purchase ).postData() );
		expect( sent ).toMatchObject( {
			ticket_type_id: tickets.ticket_types[ 1 ].id,
			event_date_ids: [ first, third ],
			quantity: 1,
		} );
	} finally {
		await runTeardown( [
			[ 'close visitor contexts', () => closeContexts( contexts ) ],
			[ 'remove fixtures', () => fixtures.remove() ],
		] );
	}
} );
