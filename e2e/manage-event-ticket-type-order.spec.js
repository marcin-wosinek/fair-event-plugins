/**
 * E2E: an organizer moves a ticket type to the top in the Tickets editor
 * (#1757). The row moves immediately, the order is kept after Save tickets
 * and a reload, the signup form offers the ticket choices in that order, and
 * an earlier signup stays on the type it bought.
 */

import { test, expect, request } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import {
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveFreeTickets,
} from './support/event-fixtures.js';

test.describe( 'Manage Event — move a ticket type to the top', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	const fixtures = eventFixtures();
	let eventDateId;
	let signupPageId;
	let supporterId;
	const stamp = Date.now();
	const buyerEmail = `ticket-order-e2e-${ stamp }@example.test`;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		fixtures.participantEmail( `%-${ stamp }@example.test` );
		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Ticket order e2e ${ stamp }`,
			date: {
				start_date: '2039-03-03',
				start_time: '10:00:00',
				end_date: '2039-03-03',
				end_time: '12:00:00',
			},
		} );
		eventDateId = eventDate.id;

		const tickets = await saveFreeTickets( adminPage, eventDateId, {
			types: [ 'Standard', 'Student', 'Supporter' ].map( ( name ) => ( {
				name,
				activities_enabled: true,
				maximum_activities: null,
			} ) ),
			salePeriodName: 'Always',
		} );
		supporterId = tickets.ticket_types[ 2 ].id;

		// An earlier signup on the type that is about to move, bought as an
		// anonymous visitor.
		const visitor = await request.newContext( {
			baseURL: test.info().project.use.baseURL,
		} );
		const buyRes = await visitor.post(
			'/wp-json/fair-events/v1/get-tickets',
			{
				data: {
					_honeypot: '',
					event_date_id: eventDateId,
					name: `Ticket order ${ stamp }`,
					email: buyerEmail,
					ticket_type_id: supporterId,
				},
			}
		);
		const buyBody = await buyRes.json();
		await visitor.dispose();
		expect( buyRes.status(), JSON.stringify( buyBody ) ).toBe( 200 );

		signupPageId = (
			await createSignupPage(
				adminPage,
				fixtures,
				`Ticket order page ${ stamp }`,
				eventDateId
			)
		).id;
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	test( 'the new order is saved and used by the signup ticket choices', async ( {
		browser,
	} ) => {
		const openEditor = () =>
			adminPage.goto(
				`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=prices`
			);
		const typeNames = () =>
			adminPage
				.getByPlaceholder( 'Type name' )
				.evaluateAll( ( inputs ) => inputs.map( ( i ) => i.value ) );
		const rowOf = ( name ) =>
			adminPage.getByRole( 'row' ).filter( {
				has: adminPage.locator(
					`input[placeholder="Type name"][value="${ name }"]`
				),
			} );
		const moveToTop = ( name ) =>
			rowOf( name ).getByRole( 'button', { name: 'Move to top' } );

		await openEditor();
		await expect
			.poll( typeNames )
			.toEqual( [ 'Standard', 'Student', 'Supporter' ] );

		// Every type but the first can be moved.
		await expect( moveToTop( 'Standard' ) ).toHaveCount( 0 );
		await expect( moveToTop( 'Student' ) ).toBeVisible();

		await moveToTop( 'Supporter' ).click();
		await expect
			.poll( typeNames )
			.toEqual( [ 'Supporter', 'Standard', 'Student' ] );
		await expect( moveToTop( 'Supporter' ) ).toHaveCount( 0 );

		await adminPage.getByRole( 'button', { name: 'Save tickets' } ).click();
		await expect(
			adminPage
				.locator( '.components-notice' )
				.getByText( 'Tickets saved successfully.' )
		).toBeVisible();

		await adminPage.reload();
		await expect
			.poll( typeNames )
			.toEqual( [ 'Supporter', 'Standard', 'Student' ] );

		// The signup form offers the ticket choices in the saved order.
		const visitor = await browser.newContext();
		const page = await visitor.newPage();
		await page.goto( `/?page_id=${ signupPageId }` );
		const choices = page.locator(
			'.fair-events-get-tickets-form label.fair-events-ticket-option'
		);
		await expect( choices ).toHaveText( [
			/Supporter/,
			/Standard/,
			/Student/,
		] );
		await visitor.close();

		// The earlier signup is still on the type it bought.
		const signups = await apiFetch( adminPage, {
			path: `/fair-events/v1/get-tickets?event_date=${ eventDateId }`,
		} );
		const earlier = signups.find( ( row ) => row.email === buyerEmail );
		expect( Number( earlier.ticket_type_id ) ).toBe(
			Number( supporterId )
		);
		expect( earlier.ticket_type_name ).toBe( 'Supporter' );
	} );
} );
