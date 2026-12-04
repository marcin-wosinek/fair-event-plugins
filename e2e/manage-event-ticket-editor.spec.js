/**
 * E2E: the List and Audience tabs open the same ticket editor (#1709). From
 * the List, an administrator gives one ticket of a two-ticket purchase
 * another type, an activity and a check-in in one save, going over the new
 * type's limit with a reason. The sibling ticket keeps its own state, the
 * List shows each ticket's own type, and the Audience tab's editor shows the
 * same ticket the same way. While a save runs, the editor cannot be
 * dismissed; Escape closes an idle editor and focus returns to its trigger
 * from either tab (#1934).
 */

import { test, expect, request } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import {
	createLinkedEvent,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveFreeTickets,
} from './support/event-fixtures.js';

// Buy as an anonymous visitor, so the admin's own participant (if any) is
// never taken for the buyer.
async function buy( data ) {
	const visitor = await request.newContext( {
		baseURL: test.info().project.use.baseURL,
	} );
	const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
		data: { _honeypot: '', ...data },
	} );
	const body = await res.json();
	await visitor.dispose();
	expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
}

test.describe( 'Manage Event — one ticket editor for List and Audience', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	const fixtures = eventFixtures();
	let eventDateId;
	const stamp = Date.now();
	const buyer = `Editor Pair ${ stamp }`;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		fixtures.participantEmail( `%-${ stamp }@example.test` );
		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Ticket editor e2e ${ stamp }`,
			date: {
				start_date: '2036-05-05',
				start_time: '10:00:00',
				end_date: '2036-05-05',
				end_time: '12:00:00',
			},
		} );
		eventDateId = eventDate.id;

		const tickets = await saveFreeTickets( adminPage, eventDateId, {
			types: [
				{ name: 'Regular', capacity: null },
				{ name: 'Reduced', capacity: 1 },
			],
			options: [ { name: 'Morning session', price: 0, capacity: null } ],
		} );
		const [ regular, reduced ] = tickets.ticket_types;

		await buy( {
			event_date_id: eventDateId,
			name: buyer,
			email: `editor-pair-e2e-${ stamp }@example.test`,
			ticket_type_id: regular.id,
			quantity: 2,
		} );
		// Someone else takes the only Reduced place.
		await buy( {
			event_date_id: eventDateId,
			name: `Reduced Holder ${ stamp }`,
			email: `editor-reduced-e2e-${ stamp }@example.test`,
			ticket_type_id: reduced.id,
			quantity: 1,
		} );
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	const openList = async () => {
		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=list`
		);
		await expect( adminPage.getByText( buyer ).first() ).toBeVisible();
	};

	const ticketRows = async () => {
		const signups = await apiFetch( adminPage, {
			path: `/fair-events/v1/get-tickets?event_date=${ eventDateId }`,
		} );
		const purchase = signups.find( ( row ) => row.name === buyer );
		return adminPage.locator(
			`tr.fair-events-signups__ticket[data-signup-id="${ purchase.id }"]`
		);
	};

	test( 'edits type, activity and check-in of one ticket from the List', async () => {
		await openList();
		const rows = await ticketRows();
		await expect( rows ).toHaveCount( 2 );
		await expect(
			adminPage.getByRole( 'button', { name: 'Change ticket type' } )
		).toHaveCount( 0 );

		await rows
			.nth( 1 )
			.getByRole( 'button', { name: /^Edit Ticket 2 \(/ } )
			.click();
		const dialog = adminPage.getByRole( 'dialog', {
			name: `Edit ticket — ${ buyer }`,
		} );
		await expect(
			dialog.getByText( /^Ticket 2 \([0-9A-F]{8}\)$/ )
		).toBeVisible();
		await expect( dialog.getByText( 'Status: Confirmed' ) ).toBeVisible();
		await expect(
			dialog.getByText(
				'The amount paid stays the same: no charge or refund is made for a price difference.'
			)
		).toBeVisible();

		await dialog
			.getByRole( 'combobox', { name: 'Ticket type' } )
			.selectOption( { label: 'Reduced — Full' } );
		await dialog
			.getByRole( 'checkbox', { name: 'Morning session' } )
			.check();
		await dialog.getByRole( 'checkbox', { name: 'Checked in' } ).check();
		await dialog.getByRole( 'button', { name: 'Save ticket' } ).click();

		// Reduced is full: the popup stays open with the edits and asks why.
		await expect(
			dialog.getByText( 'Reduced would have 2 of 1 place taken.' )
		).toBeVisible();
		await expect(
			dialog.getByRole( 'checkbox', { name: 'Morning session' } )
		).toBeChecked();
		const override = dialog.getByRole( 'button', {
			name: 'Save over capacity',
		} );
		await expect( override ).toBeDisabled();
		await dialog
			.getByRole( 'textbox', { name: 'Reason for going over capacity' } )
			.fill( 'Speaker guest' );
		await override.click();
		await expect( dialog ).toBeHidden();

		// Each ticket row shows its own type; the registration-wide
		// over-capacity flag shows on both.
		await expect( rows.nth( 1 ) ).toContainText( 'Reduced' );
		await expect( rows.nth( 0 ) ).toContainText( 'Regular' );
		await expect( rows.nth( 0 ) ).toContainText(
			'Confirmed — over capacity'
		);
	} );

	test( 'shows the same ticket the same way in the Audience tab, sibling unchanged', async () => {
		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=audience`
		);
		const group = adminPage.locator( 'tbody', {
			has: adminPage.getByRole( 'link', { name: buyer } ),
		} );
		await expect( group.locator( 'tr[data-ticket-id]' ) ).toHaveCount( 2 );

		await group
			.getByRole( 'button', { name: /^Edit Ticket 2 — Reduced/ } )
			.click();
		let dialog = adminPage.getByRole( 'dialog', {
			name: `Edit ticket — ${ buyer }`,
		} );
		await expect(
			dialog.getByText( /^Ticket 2 \([0-9A-F]{8}\)$/ )
		).toBeVisible();
		await expect(
			dialog.getByRole( 'combobox', { name: 'Ticket type' } )
		).toHaveValue( /\d+/ );
		await expect(
			dialog.getByRole( 'option', { name: 'Reduced (current)' } )
		).toHaveCount( 1 );
		await expect(
			dialog.getByRole( 'checkbox', { name: 'Morning session' } )
		).toBeChecked();
		await expect(
			dialog.getByRole( 'checkbox', { name: 'Checked in' } )
		).toBeChecked();
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
		await expect( dialog ).toBeHidden();

		await group
			.getByRole( 'button', { name: /^Edit Ticket 1 — Regular/ } )
			.click();
		dialog = adminPage.getByRole( 'dialog', {
			name: `Edit ticket — ${ buyer }`,
		} );
		await expect(
			dialog.getByRole( 'option', { name: 'Regular (current)' } )
		).toHaveCount( 1 );
		await expect(
			dialog.getByRole( 'checkbox', { name: 'Morning session' } )
		).not.toBeChecked();
		await expect(
			dialog.getByRole( 'checkbox', { name: 'Checked in' } )
		).not.toBeChecked();
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
	} );

	test( 'blocks dismissal while saving and returns focus to the trigger, from List and Audience', async () => {
		await openList();
		const rows = await ticketRows();
		const trigger = rows
			.nth( 0 )
			.getByRole( 'button', { name: /^Edit Ticket 1 \(/ } );
		const dialog = adminPage.getByRole( 'dialog', {
			name: `Edit ticket — ${ buyer }`,
		} );

		// Escape dismisses an idle editor and focus returns to its trigger.
		await trigger.click();
		await expect( dialog.getByText( 'Status: Confirmed' ) ).toBeVisible();
		await adminPage.keyboard.press( 'Escape' );
		await expect( dialog ).toBeHidden();
		await expect( trigger ).toBeFocused();

		// Hold the save to look at the pending editor.
		let release;
		const released = new Promise( ( resolve ) => {
			release = resolve;
		} );
		const saveRoute = /event-dates(\/|%2F)\d+(\/|%2F)tickets(\/|%2F)\d+/;
		await adminPage.route( saveRoute, async ( route ) => {
			const req = route.request();
			const isSave =
				req.method() === 'PUT' ||
				req.headers()[ 'x-http-method-override' ] === 'PUT';
			if ( isSave ) {
				await released;
			}
			await route.continue();
		} );

		await trigger.click();
		const checkedIn = dialog.getByRole( 'checkbox', {
			name: 'Checked in',
		} );
		await checkedIn.check();
		await dialog.getByRole( 'button', { name: 'Save ticket' } ).click();
		await expect(
			dialog.getByRole( 'button', { name: 'Cancel' } )
		).toBeDisabled();
		await expect( checkedIn ).toBeDisabled();
		await expect(
			dialog.getByRole( 'button', { name: 'Close' } )
		).toHaveCount( 0 );
		await adminPage.keyboard.press( 'Escape' );
		await expect( dialog ).toBeVisible();

		release();
		await expect( dialog ).toBeHidden();
		await adminPage.unroute( saveRoute );
		await expect(
			adminPage
				.locator( '.components-notice__content' )
				.getByText( 'Ticket saved.' )
		).toBeVisible();
		await expect( trigger ).toBeFocused();

		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=audience`
		);
		const group = adminPage.locator( 'tbody', {
			has: adminPage.getByRole( 'link', { name: buyer } ),
		} );
		const audienceTrigger = group.getByRole( 'button', {
			name: /^Edit Ticket 1 — Regular/,
		} );
		await audienceTrigger.click();
		await expect(
			dialog.getByRole( 'checkbox', { name: 'Checked in' } )
		).toBeChecked();
		await adminPage.keyboard.press( 'Escape' );
		await expect( dialog ).toBeHidden();
		await expect( audienceTrigger ).toBeFocused();
	} );
} );
