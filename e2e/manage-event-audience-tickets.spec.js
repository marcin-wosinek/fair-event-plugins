/**
 * E2E: on the Manage Event Audience tab each of a purchaser's two tickets
 * gets its own row; an administrator checks in and edits the activities of
 * one of them while the sibling keeps its own state (#1533, #1530). Totals
 * and the printed list count tickets, and participant-level history stays
 * apart from them. An organizer who signs someone up and never hears back
 * tries again without creating a second ticket (#2955).
 */

import { test, expect } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import {
	createLinkedEvent,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveFreeTickets,
} from './support/event-fixtures.js';

test.describe( 'Manage Event — per-ticket check-in and activities', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	const fixtures = eventFixtures();
	let eventDateId;
	const stamp = Date.now();
	const buyer = `Ticket Pair ${ stamp }`;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		fixtures.participantEmail( `%-${ stamp }@example.test` );
		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Ticket pair e2e ${ stamp }`,
			date: {
				start_date: '2036-04-04',
				start_time: '10:00:00',
				end_date: '2036-04-04',
				end_time: '12:00:00',
			},
		} );
		eventDateId = eventDate.id;

		const tickets = await saveFreeTickets( adminPage, eventDateId, {
			types: [ { name: 'Pair admission' } ],
			options: [
				{ name: 'Morning session', price: 0, capacity: null },
				{ name: 'Evening session', price: 0, capacity: null },
			],
		} );
		const ticketTypeId = tickets.ticket_types?.[ 0 ]?.id;
		expect( ticketTypeId ).toBeTruthy();

		// One purchase of two tickets: both held by the same participant.
		await apiFetch( adminPage, {
			path: '/fair-events/v1/get-tickets',
			method: 'POST',
			data: {
				event_date_id: eventDateId,
				name: buyer,
				email: `ticket-pair-e2e-${ stamp }@example.test`,
				ticket_type_id: ticketTypeId,
				quantity: 2,
			},
		} );
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	// The buyer's group: their participant row, one row per ticket, and any
	// history not tied to a ticket.
	const openAudience = async () => {
		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=audience`
		);
		const group = adminPage.locator( 'tbody', {
			has: adminPage.getByRole( 'link', { name: buyer } ),
		} );
		await expect( group ).toBeVisible();
		return group;
	};

	const totals = async ( label ) => {
		const row = adminPage.locator( 'tfoot tr', { hasText: label } );
		return row.locator( 'th[data-colname]' ).allTextContents();
	};

	test( 'shows each ticket as its own row under the purchaser', async () => {
		const group = await openAudience();
		await expect( group.locator( 'tr[data-ticket-id]' ) ).toHaveCount( 2 );
		await expect( group ).toContainText( '2 tickets' );
		await expect(
			group.getByRole( 'button', { name: 'Edit participant' } )
		).toHaveCount( 1 );
		await expect(
			group.getByRole( 'button', { name: /^Edit Ticket \d — / } )
		).toHaveCount( 2 );
	} );

	test( 'checks in one of two sibling tickets', async () => {
		let group = await openAudience();
		const first = group.getByRole( 'checkbox', {
			name: /^Checked in: Ticket 1 — Pair admission/,
		} );
		const second = group.getByRole( 'checkbox', {
			name: /^Checked in: Ticket 2 — Pair admission/,
		} );
		await expect( first ).not.toBeChecked();
		await expect( second ).not.toBeChecked();

		// apiFetch sends PUT as POST with an X-HTTP-Method-Override header.
		const saved = adminPage.waitForResponse(
			( response ) =>
				/\/fair-audience\/v1\/event-dates\/\d+\/tickets\/\d+/.test(
					decodeURIComponent( response.url() )
				) && response.request().method() !== 'GET'
		);
		await second.check();
		expect( ( await saved ).ok() ).toBeTruthy();

		group = await openAudience();
		await expect(
			group.getByRole( 'checkbox', {
				name: /^Checked in: Ticket 2 — Pair admission/,
			} )
		).toBeChecked();
		await expect(
			group.getByRole( 'checkbox', {
				name: /^Checked in: Ticket 1 — Pair admission/,
			} )
		).not.toBeChecked();
	} );

	test( 'edits one ticket’s activities without changing its sibling', async () => {
		let group = await openAudience();
		await group
			.getByRole( 'button', { name: /^Edit Ticket 1 — Pair admission/ } )
			.click();

		let dialog = adminPage.getByRole( 'dialog', {
			name: `Edit ticket — ${ buyer }`,
		} );
		await expect( dialog.getByText( /^Ticket 1 \(/ ) ).toBeVisible();
		await dialog
			.getByRole( 'checkbox', { name: 'Morning session' } )
			.check();
		await dialog.getByRole( 'button', { name: 'Save ticket' } ).click();
		await expect(
			adminPage
				.locator( '.components-snackbar' )
				.getByText( 'Ticket saved.' )
		).toBeVisible();
		await expect( dialog ).toBeHidden();

		group = await openAudience();
		await group
			.getByRole( 'button', { name: /^Edit Ticket 2 — Pair admission/ } )
			.click();
		dialog = adminPage.getByRole( 'dialog' );
		await expect(
			dialog.getByRole( 'checkbox', { name: 'Morning session' } )
		).not.toBeChecked();
		// The check-in from the previous test stays on the second ticket only.
		await expect(
			dialog.getByRole( 'checkbox', { name: 'Checked in' } )
		).toBeChecked();
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();

		group = await openAudience();
		await group
			.getByRole( 'button', { name: /^Edit Ticket 1 — Pair admission/ } )
			.click();
		dialog = adminPage.getByRole( 'dialog' );
		await expect(
			dialog.getByRole( 'checkbox', { name: 'Morning session' } )
		).toBeChecked();
		await expect(
			dialog.getByRole( 'checkbox', { name: 'Checked in' } )
		).not.toBeChecked();
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();

		// One ticket holds the morning session: the ticket total says one.
		expect( await totals( 'Total — tickets' ) ).toEqual( [ '1', '0' ] );
	} );

	test( 'prints one row per ticket under the purchaser', async () => {
		await openAudience();
		const [ popup ] = await Promise.all( [
			adminContext.waitForEvent( 'page' ),
			adminPage.getByRole( 'button', { name: 'Print list' } ).click(),
		] );
		const group = popup.locator( 'tbody', { hasText: buyer } );
		await expect( group.locator( 'tr' ) ).toHaveCount( 2 );
		await expect( group.locator( 'td.ticket' ) ).toHaveText( [
			/^Ticket 1 \(/,
			/^Ticket 2 \(/,
		] );
		await expect( group.locator( 'td.activities' ) ).toHaveText( [
			'Morning session',
			'',
		] );
		await popup.close();
	} );

	test( 'shows participant-level history apart from the tickets', async () => {
		const participants = await apiFetch( adminPage, {
			path: `/fair-audience/v1/event-dates/${ eventDateId }/participants`,
		} );
		const holder = participants.find(
			( p ) => p.participant_name.trim() === buyer
		);
		const { options } = await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
		} );
		const evening = options.find( ( o ) => o.name === 'Evening session' );
		// An activity recorded for the participant, not on either ticket.
		await apiFetch( adminPage, {
			path: `/fair-audience/v1/event-dates/${ eventDateId }/participants/${ holder.participant_id }`,
			method: 'PUT',
			data: { ticket_option_ids: [ evening.id ] },
		} );

		const group = await openAudience();
		const history = group.locator( 'tr', {
			hasText: 'Not tied to a ticket',
		} );
		await expect( history ).toBeVisible();
		await expect( history.locator( 'td.is-activity' ).nth( 1 ) ).toHaveText(
			'✓'
		);
		// Neither ticket gains the evening session.
		for ( const ticketRow of await group
			.locator( 'tr[data-ticket-id]' )
			.all() ) {
			await expect(
				ticketRow.locator( 'td.is-activity' ).nth( 1 )
			).toHaveText( '' );
		}
		expect( await totals( 'Total — tickets' ) ).toEqual( [ '1', '0' ] );
		expect( await totals( 'Total — not tied to a ticket' ) ).toEqual( [
			'0',
			'1',
		] );
	} );

	test( 'signs a participant up once when the first answer is lost', async () => {
		const name = `Added By Organizer ${ stamp }`;
		await apiFetch( adminPage, {
			path: '/fair-audience/v1/participants',
			method: 'POST',
			data: {
				name,
				surname: '',
				email: `organizer-added-${ stamp }@example.test`,
			},
		} );
		await openAudience();
		await adminPage
			.getByRole( 'button', { name: 'Add Participants' } )
			.click();
		const dialog = adminPage.getByRole( 'dialog', {
			name: 'Add Participants',
		} );
		await dialog.getByRole( 'checkbox', { name } ).check();

		// The server saves the ticket, but its answer never arrives.
		const requestIds = [];
		await adminPage.route( /participants(\/|%2F)batch/, async ( route ) => {
			requestIds.push( route.request().postDataJSON().request_id );
			if ( requestIds.length === 1 ) {
				await route.fetch();
				await route.abort();
			} else {
				await route.continue();
			}
		} );
		const submit = dialog.getByRole( 'button', {
			name: 'Add 1 participant',
		} );
		await submit.click();
		await expect(
			dialog.locator( '.components-notice.is-error' )
		).toBeVisible();
		await submit.click();
		await expect( dialog ).toBeHidden();
		await adminPage.unrouteAll();

		expect( requestIds ).toHaveLength( 2 );
		expect( requestIds[ 1 ] ).toBe( requestIds[ 0 ] );
		const group = adminPage.locator( 'tbody', {
			has: adminPage.getByRole( 'link', { name } ),
		} );
		await expect( group.locator( 'tr[data-ticket-id]' ) ).toHaveCount( 1 );
	} );
} );
