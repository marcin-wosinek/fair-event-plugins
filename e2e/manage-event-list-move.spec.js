/**
 * E2E: on the Manage Event List tab an administrator moves a signup into a
 * full occurrence of its series. The save is refused until a reason is
 * given, then the signup shows as over capacity with that reason (#1532).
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

test.describe( 'Manage Event — move a signup over capacity', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	const fixtures = eventFixtures();
	let occurrenceIds = [];
	const stamp = Date.now();
	const mover = `Move Tester ${ stamp }`;
	const reason = 'Friend of the organizer';

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		fixtures.participantEmail( `%-${ stamp }@example.test` );
		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Move e2e ${ stamp }`,
			date: {
				start_date: '2036-03-03',
				start_time: '10:00:00',
				end_date: '2036-03-03',
				end_time: '12:00:00',
				rrule: 'FREQ=WEEKLY;COUNT=2',
			},
		} );
		occurrenceIds = [
			eventDate.id,
			...( eventDate.generated_occurrences || [] ).map( ( o ) => o.id ),
		].sort( ( a, b ) => a - b );
		expect( occurrenceIds ).toHaveLength( 2 );

		const tickets = await saveFreeTickets( adminPage, eventDate.id, {
			types: [ { name: 'Move e2e admission' } ],
			extra: { capacity: 1 },
		} );
		const ticketTypeId = tickets.ticket_types?.[ 0 ]?.id;
		expect( ticketTypeId ).toBeTruthy();

		// The first occurrence is full; the second holds the signup to move.
		const [ first, second ] = occurrenceIds;
		for ( const [ eventDateId, name ] of [
			[ first, `Early Bird ${ stamp }` ],
			[ second, mover ],
		] ) {
			await apiFetch( adminPage, {
				path: '/fair-events/v1/get-tickets',
				method: 'POST',
				data: {
					event_date_id: eventDateId,
					name,
					email: `move-e2e-${ eventDateId }-${ stamp }@example.test`,
					ticket_type_id: ticketTypeId,
					quantity: 1,
				},
			} );
		}
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	test( 'moves a signup into a full date once a reason is given', async () => {
		const [ first, second ] = occurrenceIds;

		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ second }&tab=list`
		);
		const row = adminPage.getByRole( 'row', { name: new RegExp( mover ) } );
		await row.getByRole( 'button', { name: 'Move' } ).click();

		const dialog = adminPage.getByRole( 'dialog', {
			name: `Move ${ mover } to another date`,
		} );
		const select = dialog.getByLabel( 'New date' );
		await expect( select.locator( 'option' ) ).toHaveCount( 2 );
		await expect( select.locator( 'option' ).nth( 1 ) ).toHaveText(
			/ — Full$/
		);
		await select.selectOption( String( first ) );
		await dialog.getByRole( 'button', { name: 'Move signup' } ).click();

		await expect( dialog ).toContainText(
			/would have 2 of 1 place taken\./
		);
		const exceed = dialog.getByRole( 'button', {
			name: 'Exceed capacity',
		} );
		await expect( exceed ).toBeDisabled();
		await expect( dialog ).toContainText(
			'Enter a reason to go over capacity.'
		);

		await dialog.getByLabel( 'Reason' ).fill( reason );
		await exceed.click();

		await expect( dialog ).toHaveCount( 0 );
		await expect(
			adminPage.getByRole( 'row', { name: new RegExp( mover ) } )
		).toHaveCount( 0 );

		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ first }&tab=list`
		);
		const moved = adminPage.getByRole( 'row', {
			name: new RegExp( mover ),
		} );
		await expect( moved ).toContainText( 'Confirmed — over capacity' );
		await moved.getByRole( 'button', { name: 'Details' } ).click();
		await expect( moved ).toContainText( `: ${ reason }` );
	} );
} );
