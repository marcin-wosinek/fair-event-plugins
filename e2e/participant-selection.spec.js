/**
 * E2E: the Add Participants dialogs of the Event Participants page and the
 * Manage Event Audience tab, built on the shared participant selectors
 * (#2837). Existing members aren't offered; a selection survives changing
 * the group filter and the search; the count matches what is submitted; and
 * the added people are still in the audience after a reload.
 */

import { test, expect } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import {
	createLinkedEvent,
	eventFixtures,
	openAdminPage,
	runTeardown,
} from './support/event-fixtures.js';

test.describe( 'Participant selection in the Add Participants dialogs', () => {
	// The second dialog offers only who the first one left out.
	test.describe.configure( { mode: 'serial' } );
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	let eventDateId;
	const fixtures = eventFixtures();
	const groupIds = [];
	const stamp = Date.now();
	const surname = `Picker ${ stamp }`;
	const person = ( name, group ) => ( {
		name,
		group,
		fullName: `${ name } ${ surname }`,
		email: `participant-selection-${ name.toLowerCase() }-${ stamp }@example.test`,
	} );
	const member = person( 'Member', null );
	const [ ana, bruno, carla, dario ] = [
		person( 'Ana', 0 ),
		person( 'Bruno', 0 ),
		person( 'Carla', 1 ),
		person( 'Dario', 1 ),
	];
	const groupNames = [ `Choir ${ stamp }`, `Band ${ stamp }` ];

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		fixtures.participantEmail(
			`participant-selection-%-${ stamp }@example.test`
		);
		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Participant selection e2e ${ stamp }`,
			date: {
				start_date: '2036-06-06',
				start_time: '18:00:00',
				end_date: '2036-06-06',
				end_time: '20:00:00',
			},
		} );
		eventDateId = eventDate.id;

		for ( const name of groupNames ) {
			const group = await apiFetch( adminPage, {
				path: '/fair-audience/v1/groups',
				method: 'POST',
				data: { name },
			} );
			groupIds.push( group.id );
		}

		for ( const p of [ member, ana, bruno, carla, dario ] ) {
			const created = await apiFetch( adminPage, {
				path: '/fair-audience/v1/participants',
				method: 'POST',
				data: { name: p.name, surname, email: p.email },
			} );
			p.id = created.id;
			if ( p.group !== null ) {
				await apiFetch( adminPage, {
					path: `/fair-audience/v1/groups/${ groupIds[ p.group ] }/participants`,
					method: 'POST',
					data: { participant_id: p.id },
				} );
			}
		}
		await apiFetch( adminPage, {
			path: `/fair-audience/v1/event-dates/${ eventDateId }/participants`,
			method: 'POST',
			data: { participant_id: member.id, label: 'signed_up' },
		} );
	} );

	test.afterAll( () =>
		runTeardown( [
			...groupIds.map( ( id ) => [
				`delete group ${ id }`,
				() =>
					apiFetch( adminPage, {
						path: `/fair-audience/v1/groups/${ id }`,
						method: 'DELETE',
					} ),
			] ),
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	const rowOf = ( dialog, p ) =>
		dialog.getByRole( 'checkbox', {
			name: `${ p.fullName } ${ p.email }`,
		} );

	const search = ( dialog, text ) =>
		dialog
			.getByRole( 'searchbox', { name: 'Search participants' } )
			.fill( text );

	const audienceRows = async () => {
		const rows = await apiFetch( adminPage, {
			path: `/fair-audience/v1/event-dates/${ eventDateId }/participants`,
		} );
		return Object.fromEntries(
			rows.map( ( row ) => [ row.participant_id, row.label ] )
		);
	};

	test( 'Event Participants: keeps the selection across groups and adds it', async () => {
		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-audience-event-participants&event_date_id=${ eventDateId }`
		);
		await adminPage
			.getByRole( 'button', { name: 'Add Interested' } )
			.click();
		const dialog = adminPage.getByRole( 'dialog', {
			name: /Interested/,
		} );
		await expect( dialog ).toBeVisible();

		await search( dialog, surname );
		await expect( dialog.getByRole( 'checkbox' ) ).toHaveCount( 4 );
		await expect( dialog.getByText( member.email ) ).toHaveCount( 0 );

		const group = dialog.getByRole( 'combobox', { name: 'Group' } );
		await group.selectOption( { label: groupNames[ 0 ] } );
		await expect( dialog.getByRole( 'checkbox' ) ).toHaveCount( 2 );
		await dialog.getByRole( 'button', { name: 'Select All' } ).click();
		await expect(
			dialog.getByText( '2 participants selected, 2 shown' )
		).toBeVisible();

		// Ana and Bruno, now hidden by the filter, stay selected.
		await group.selectOption( { label: groupNames[ 1 ] } );
		await rowOf( dialog, carla ).check();
		await expect(
			dialog.getByText( '3 participants selected, 2 shown' )
		).toBeVisible();

		await dialog
			.getByRole( 'button', { name: 'Add 3 participants' } )
			.click();
		await expect( dialog ).toBeHidden();

		await adminPage.reload();
		for ( const p of [ ana, bruno, carla ] ) {
			await expect(
				adminPage.getByText( p.fullName ).first()
			).toBeVisible();
		}
		const labels = await audienceRows();
		expect( labels ).toEqual( {
			[ member.id ]: 'signed_up',
			[ ana.id ]: 'interested',
			[ bruno.id ]: 'interested',
			[ carla.id ]: 'interested',
		} );
	} );

	test( 'Manage Event Audience: adds with the chosen role', async () => {
		await adminPage.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=audience`
		);
		await adminPage
			.getByRole( 'button', { name: 'Add Participants', exact: true } )
			.click();
		const dialog = adminPage.getByRole( 'dialog', {
			name: 'Add Participants',
		} );
		await expect( dialog ).toBeVisible();

		await search( dialog, surname );
		// Only Dario is left; everyone else is already in the audience.
		await expect( dialog.getByRole( 'checkbox' ) ).toHaveCount( 1 );
		await search( dialog, 'nobody-matches-this' );
		await expect(
			dialog.getByText( 'No participants match your search.' )
		).toBeVisible();
		await search( dialog, surname );

		await dialog
			.getByRole( 'combobox', { name: 'Role' } )
			.selectOption( 'collaborator' );
		await rowOf( dialog, dario ).check();
		await expect(
			dialog.getByText( '1 participant selected, 1 shown' )
		).toBeVisible();
		await dialog
			.getByRole( 'button', { name: 'Add 1 participant' } )
			.click();
		await expect( dialog ).toBeHidden();

		await adminPage.reload();
		await expect(
			adminPage.getByRole( 'link', { name: dario.fullName } )
		).toBeVisible();
		expect( ( await audienceRows() )[ dario.id ] ).toBe( 'collaborator' );
	} );
} );
