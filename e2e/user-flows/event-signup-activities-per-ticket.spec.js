/**
 * E2E: a buyer of several tickets chooses the activities of each ticket,
 * with an explicit way to apply the first ticket's choice to all of them;
 * an administrator adding an activity past its limit on the Audience tab
 * must give a reason (#1697); moving an activity to the top in the Tickets
 * editor reorders the signup list without touching earlier selections (#1728).
 */

import { test, expect } from '@playwright/test';
import { wpCli } from '../support/wp-cli.js';
import { apiFetch } from '../support/wp-admin.js';
import {
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	pluginStatusSnapshot,
	restorePluginStatuses,
	runTeardown,
	saveFreeTickets,
} from '../support/event-fixtures.js';

test.describe( 'Event Signup — activities for each ticket', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	let eventDateId;
	let ticketTypeId;
	let signupPageId;
	let plugins;
	const fixtures = eventFixtures();
	const stamp = Date.now();
	const buyer = `Per ticket ${ stamp }`;
	const buyerEmail = `per-ticket-e2e-${ stamp }@example.test`;

	test.beforeAll( async ( { browser } ) => {
		fixtures.participantEmail( `%-${ stamp }@example.test` );
		plugins = pluginStatusSnapshot();
		wpCli( 'plugin activate fair-events-experimental' );
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Per ticket e2e ${ stamp }`,
			date: {
				start_date: '2039-02-02',
				start_time: '10:00:00',
				end_date: '2039-02-02',
				end_time: '12:00:00',
			},
		} );
		eventDateId = eventDate.id;

		const tickets = await saveFreeTickets( adminPage, eventDateId, {
			types: [
				{
					name: 'Regular',
					activities_enabled: true,
					maximum_activities: null,
				},
			],
			salePeriodName: 'Always',
			options: [
				{ name: 'Workshop', price: 0, capacity: 2 },
				{ name: 'Show', price: 0, capacity: null },
			],
		} );
		ticketTypeId = tickets.ticket_types[ 0 ].id;

		const signupPage = await createSignupPage(
			adminPage,
			fixtures,
			`Per ticket page ${ stamp }`,
			eventDateId
		);
		signupPageId = signupPage.id;
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[
				'restore plugins',
				() =>
					restorePluginStatuses( plugins, [
						'fair-events-experimental',
					] ),
			],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	test( 'a buyer of two tickets chooses each ticket’s activities', async ( {
		browser,
	} ) => {
		const visitor = await browser.newContext();
		const page = await visitor.newPage();
		await page.goto( `/?page_id=${ signupPageId }` );

		const form = page.locator( '.fair-events-get-tickets-form' );
		await form.locator( 'input[name="name"]' ).fill( buyer );
		await form.locator( 'input[name="email"]' ).fill( buyerEmail );
		await form.locator( 'input[name="quantity"]' ).fill( '2' );

		const first = form.getByRole( 'group', {
			name: 'Ticket 1: select activities',
		} );
		const second = form.getByRole( 'group', {
			name: 'Ticket 2: select activities',
		} );
		await expect( first ).toBeVisible();
		await expect( second ).toBeVisible();

		await first.getByRole( 'checkbox', { name: 'Workshop' } ).check();
		await expect(
			second.getByRole( 'checkbox', { name: 'Workshop' } )
		).not.toBeChecked();

		await form
			.getByRole( 'button', {
				name: 'Use the first ticket’s activities for all tickets',
			} )
			.click();
		await expect(
			second.getByRole( 'checkbox', { name: 'Workshop' } )
		).toBeChecked();
		await second.getByRole( 'checkbox', { name: 'Show' } ).check();

		await form.locator( 'button[type="submit"]' ).click();
		// The purchase creates the participant and sends its confirmation
		// email, which can take a while on a cold test instance.
		await expect( page.getByRole( 'alert' ) ).toContainText(
			'You have successfully registered!',
			{ timeout: 20_000 }
		);
		await visitor.close();

		const participants = await apiFetch( adminPage, {
			path: `/fair-audience/v1/event-dates/${ eventDateId }/participants?event_date_id=${ eventDateId }`,
		} );
		const holder = participants.find(
			( p ) => p.participant_email === buyerEmail
		);
		expect(
			holder.tickets.map( ( t ) => t.activity_names.sort() )
		).toEqual( [ [ 'Workshop' ], [ 'Show', 'Workshop' ] ] );
	} );

	test( 'an administrator adding a full activity must give a reason', async () => {
		// Both Workshop places are taken by the buyer's two tickets.
		const otherEmail = `per-ticket-other-${ stamp }@example.test`;
		await apiFetch( adminPage, {
			path: '/fair-events/v1/get-tickets',
			method: 'POST',
			data: {
				event_date_id: eventDateId,
				name: `Other ${ stamp }`,
				email: otherEmail,
				ticket_type_id: ticketTypeId,
			},
		} );

		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=audience`
		);
		const group = adminPage.locator( 'tbody', {
			has: adminPage.getByRole( 'link', { name: `Other ${ stamp }` } ),
		} );
		await expect( group ).toBeVisible();
		await group
			.getByRole( 'button', { name: /^Edit Ticket 1 — Regular/ } )
			.click();

		const dialog = adminPage.getByRole( 'dialog' );
		// The activity is shown as full before the administrator adds it.
		await dialog
			.getByRole( 'checkbox', { name: 'Workshop — Full' } )
			.check();
		await dialog.getByRole( 'button', { name: 'Save ticket' } ).click();

		await expect( dialog ).toContainText(
			'Workshop would have 3 of 2 places taken.'
		);
		const override = dialog.getByRole( 'button', {
			name: 'Save over capacity',
		} );
		await expect( override ).toBeDisabled();

		await dialog
			.getByLabel( 'Reason for going over capacity' )
			.fill( 'Extra chair' );
		await override.click();
		await expect( dialog ).toBeHidden();

		const participants = await apiFetch( adminPage, {
			path: `/fair-audience/v1/event-dates/${ eventDateId }/participants?event_date_id=${ eventDateId }`,
		} );
		const other = participants.find(
			( p ) => p.participant_email === otherEmail
		);
		expect( other.tickets[ 0 ].over_capacity_activity_ids ).toHaveLength(
			1
		);
	} );

	test( 'moving an activity to the top reorders the signup list', async ( {
		browser,
	} ) => {
		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=prices`
		);
		await adminPage.getByRole( 'button', { name: 'Add-ons' } ).click();
		const activityNames = () =>
			adminPage
				.getByPlaceholder( 'Add-on name' )
				.evaluateAll( ( inputs ) => inputs.map( ( i ) => i.value ) );
		await expect.poll( activityNames ).toEqual( [ 'Workshop', 'Show' ] );

		const rowOf = ( name ) =>
			adminPage.getByRole( 'row' ).filter( {
				has: adminPage.locator( `input[value="${ name }"]` ),
			} );
		await expect(
			rowOf( 'Workshop' ).getByRole( 'button', { name: 'Move to top' } )
		).toHaveCount( 0 );
		await rowOf( 'Show' )
			.getByRole( 'button', { name: 'Move to top' } )
			.click();
		await expect.poll( activityNames ).toEqual( [ 'Show', 'Workshop' ] );

		await adminPage.getByRole( 'button', { name: 'Save tickets' } ).click();
		await expect(
			adminPage
				.locator( '.components-notice' )
				.getByText( 'Tickets saved successfully.' )
		).toBeVisible();

		await adminPage.reload();
		await adminPage.getByRole( 'button', { name: 'Add-ons' } ).click();
		await expect.poll( activityNames ).toEqual( [ 'Show', 'Workshop' ] );

		const visitor = await browser.newContext();
		const page = await visitor.newPage();
		await page.goto( `/?page_id=${ signupPageId }` );
		const form = page.locator( '.fair-events-get-tickets-form' );
		const workshop = form.getByRole( 'checkbox', { name: /^Workshop/ } );
		const show = form.getByRole( 'checkbox', { name: /^Show/ } );
		await expect( show.first() ).toBeVisible();
		const [ showBox, workshopBox ] = await Promise.all( [
			show.first().boundingBox(),
			workshop.first().boundingBox(),
		] );
		expect( showBox.y ).toBeLessThan( workshopBox.y );
		await visitor.close();

		// The earlier buyer's selections are untouched by the reorder.
		const participants = await apiFetch( adminPage, {
			path: `/fair-audience/v1/event-dates/${ eventDateId }/participants?event_date_id=${ eventDateId }`,
		} );
		const holder = participants.find(
			( p ) => p.participant_email === buyerEmail
		);
		expect(
			holder.tickets.map( ( t ) => t.activity_names.sort() )
		).toEqual( [ [ 'Workshop' ], [ 'Show', 'Workshop' ] ] );
	} );
} );
