/**
 * E2E: an organizer defines the event program in the Schedule tab (#1767,
 * #2700). Standalone items and workshops linked to Prices have the same three
 * editable things: a title, a start and an end. The program can be defined
 * before any ticket option exists. A rejected save keeps what was typed, and
 * unsaved edits are marked on the tab, survive a tab switch and warn before
 * the page is left. The editor stays usable at mobile width.
 */

import { test, expect } from '@playwright/test';
import {
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveFreeTickets,
} from './support/event-fixtures.js';
import { apiFetch } from './support/wp-admin.js';

test.describe( 'Manage Event — workshop schedule', () => {
	test.describe.configure( { mode: 'serial' } );
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	const fixtures = eventFixtures();
	let eventDateId;
	let signupPageId;
	const stamp = Date.now();

	const manageUrl = ( tab ) =>
		`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=${ tab }`;
	const tab = ( page, name ) => page.getByRole( 'tab', { name } );
	const entry = ( page, name ) =>
		page
			.locator( '.fair-events-schedule-entry' )
			.filter( { has: page.getByRole( 'heading', { name } ) } );
	const entryNames = ( page ) =>
		page.locator( '.fair-events-schedule-entry h3' ).allInnerTexts();
	const switchLabel = 'Schedule';
	const turnOn = async ( page ) => {
		await page.getByRole( 'checkbox', { name: switchLabel } ).check();
	};
	const addWorkshop = async ( page, name ) => {
		await page
			.getByRole( 'button', { name: 'Add a workshop from Prices' } )
			.click();
		await page.getByRole( 'menuitem', { name } ).click();
		await expect( entry( page, name ) ).toBeVisible();
	};
	const saveSchedule = async ( page ) => {
		await page.getByRole( 'button', { name: 'Save schedule' } ).click();
		await expect(
			page.locator( '.components-notice' ).getByText( 'Schedule saved.' )
		).toBeVisible();
	};
	const signupFormAddons = async ( browser ) => {
		const visitor = await browser.newContext();
		const page = await visitor.newPage();
		await page.goto( `/?page_id=${ signupPageId }` );
		const inputs = page.locator(
			'.fair-events-get-tickets-form input[name="ticket_option_ids[]"]'
		);
		await expect( inputs.first() ).toBeVisible();
		const names = await inputs.evaluateAll( ( all ) =>
			all.map( ( input ) => input.closest( 'label' ).textContent.trim() )
		);
		await visitor.close();
		return names;
	};

	const schedulePath = () =>
		`/fair-events/v1/event-dates/${ eventDateId }/schedule`;
	// The stored schedule, reduced to what the editor changes.
	const savedSchedule = async ( page ) => {
		const data = await apiFetch( page, { path: schedulePath() } );
		return {
			schedule_enabled: data.schedule_enabled,
			items: data.items.map(
				( { id, title, start_datetime, end_datetime } ) => ( {
					id,
					title,
					start_datetime,
					end_datetime,
				} )
			),
		};
	};
	// Matches this event's schedule route with pretty or plain permalinks.
	const isScheduleRoute = ( url ) =>
		decodeURIComponent( url.toString() ).includes( schedulePath() );
	const rejectWrite = ( route ) =>
		[ 'PUT', 'POST' ].includes( route.request().method() )
			? route.fulfill( {
					status: 500,
					contentType: 'application/json',
					body: JSON.stringify( {
						code: 'schedule_save_failed',
						message:
							'The schedule could not be saved. Nothing was changed.',
						data: { status: 500 },
					} ),
				} )
			: route.fallback();

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		const title = `Schedule e2e ${ stamp }`;
		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title,
			date: {
				start_date: '2039-05-14',
				start_time: '09:00:00',
				end_date: '2039-05-15',
				end_time: '18:00:00',
			},
		} );
		eventDateId = eventDate.id;

		await saveFreeTickets( adminPage, eventDateId, {
			types: [
				{
					name: 'Standard',
					activities_enabled: true,
					maximum_activities: null,
				},
			],
			salePeriodName: 'Always',
			options: [ 'Acro', 'Handstands', 'Juggling' ].map( ( name ) => ( {
				name,
				price: 0,
				capacity: null,
			} ) ),
		} );

		signupPageId = (
			await createSignupPage(
				adminPage,
				fixtures,
				`Schedule page ${ stamp }`,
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

	test( 'defines a program before any ticket option exists', async () => {
		const page = adminPage;
		const { eventDate } = await createLinkedEvent( page, fixtures, {
			title: `Program only ${ stamp }`,
			date: {
				start_date: '2039-06-14',
				start_time: '09:00:00',
				end_date: '2039-06-14',
				end_time: '18:00:00',
			},
		} );
		const url = ( name ) =>
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDate.id }&tab=${ name }`;

		// The tab is there without ticketing, prices or options.
		await page.goto( url( 'schedule' ) );
		await expect( tab( page, 'Schedule' ) ).toBeVisible();
		await expect(
			page.getByRole( 'checkbox', { name: switchLabel } )
		).not.toBeChecked();
		await turnOn( page );
		await expect(
			page.getByRole( 'button', { name: 'Add workshop' } )
		).toHaveAttribute( 'aria-disabled', 'true' );

		await page.getByRole( 'button', { name: 'Add schedule item' } ).click();
		await entry( page, '(untitled item)' )
			.getByRole( 'textbox', { name: 'Title' } )
			.fill( 'Opening' );
		await entry( page, 'Opening' ).getByLabel( 'End time' ).fill( '09:45' );
		await saveSchedule( page );

		await page.reload();
		const opening = entry( page, 'Opening' );
		await expect( opening.getByLabel( 'Start time' ) ).toHaveValue(
			'09:00'
		);
		await expect( opening.getByLabel( 'End time' ) ).toHaveValue( '09:45' );

		await opening
			.getByRole( 'textbox', { name: 'Title' } )
			.fill( 'Welcome' );
		await expect( entry( page, 'Welcome' ) ).toBeVisible();
		await saveSchedule( page );
		await page.reload();
		await expect( entry( page, 'Welcome' ) ).toBeVisible();

		await page.getByRole( 'button', { name: 'Remove Welcome' } ).click();
		await page
			.getByRole( 'dialog' )
			.getByRole( 'button', { name: 'Remove from schedule' } )
			.click();
		await saveSchedule( page );
		await page.reload();
		await expect(
			page.getByText( 'Nothing is scheduled yet.' )
		).toBeVisible();
	} );

	test( 'adds and edits a schedule entry within the event window', async () => {
		const page = adminPage;
		const { eventDate } = await createLinkedEvent( page, fixtures, {
			title: `Schedule window ${ stamp }`,
			date: {
				start_date: '2039-07-14',
				start_time: '09:00:00',
				end_date: '2039-07-14',
				end_time: '18:00:00',
			},
		} );
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDate.id }&tab=schedule`
		);
		await turnOn( page );
		await page.getByRole( 'button', { name: 'Add schedule item' } ).click();

		const item = entry( page, '(untitled item)' );
		await item.getByRole( 'textbox', { name: 'Title' } ).fill( 'Workshop' );
		const block = entry( page, 'Workshop' );

		// The controls stop at the event's opening and closing times.
		await expect( block.getByLabel( 'Start time' ) ).toHaveAttribute(
			'min',
			'09:00'
		);
		await expect( block.getByLabel( 'End time' ) ).toHaveAttribute(
			'max',
			'18:00'
		);

		// A length sets the end from the start.
		await block.getByLabel( 'Length' ).selectOption( { label: '2 hours' } );
		await expect( block.getByLabel( 'End time' ) ).toHaveValue( '11:00' );
		await saveSchedule( page );

		await page.reload();
		await expect( block.getByLabel( 'End time' ) ).toHaveValue( '11:00' );
		await expect( block.getByLabel( 'Length' ) ).toHaveValue( '120' );

		// A manual end shows its custom length.
		await block.getByLabel( 'End time' ).fill( '11:20' );
		await expect(
			block.getByLabel( 'Length' ).locator( 'option:checked' )
		).toHaveText( '2 hours 20 minutes' );
		await saveSchedule( page );

		await page.reload();
		await expect( block.getByLabel( 'End time' ) ).toHaveValue( '11:20' );
		await expect(
			block.getByLabel( 'Length' ).locator( 'option:checked' )
		).toHaveText( '2 hours 20 minutes' );

		// An end past the event is named, and nothing is saved.
		await block.getByLabel( 'End time' ).fill( '18:30' );
		await expect(
			block.getByText(
				/The end is after the event ends \(2039-07-14 18:00\)/
			)
		).toBeVisible();
		await page.getByRole( 'button', { name: 'Save schedule' } ).click();
		await expect(
			page
				.locator( '.components-notice' )
				.getByText( 'Check the marked fields' )
		).toBeVisible();
	} );

	test( 'the schedule switch lives in the Schedule tab, not in Prices', async () => {
		const page = adminPage;
		await page.goto( manageUrl( 'prices' ) );
		await page
			.getByRole( 'button', { name: 'More options', exact: true } )
			.click();
		await expect( page.getByLabel( 'Workshop schedule' ) ).toHaveCount( 0 );

		await tab( page, 'Schedule' ).click();
		await expect( page ).toHaveURL( /tab=schedule/ );
		await expect(
			page.getByRole( 'checkbox', { name: switchLabel } )
		).not.toBeChecked();
		await turnOn( page );
		await expect(
			page.getByText( 'Nothing is scheduled yet.' )
		).toBeVisible();
		await saveSchedule( page );
		await expect( page.getByText( 'No unsaved changes.' ) ).toBeVisible();
	} );

	test( 'parallel workshops and a break are saved and found again after a reload', async ( {
		browser,
	} ) => {
		const page = adminPage;
		await page.goto( manageUrl( 'schedule' ) );

		await addWorkshop( page, 'Acro' );
		// A new entry starts when the event does.
		await expect(
			entry( page, 'Acro' ).getByLabel( 'Start date' )
		).toHaveValue( '2039-05-14' );
		await expect(
			entry( page, 'Acro' ).getByLabel( 'Start time' )
		).toHaveValue( '09:00' );
		await entry( page, 'Acro' ).getByLabel( 'Start time' ).fill( '10:00' );
		await entry( page, 'Acro' ).getByLabel( 'End time' ).fill( '11:30' );

		await addWorkshop( page, 'Handstands' );
		await entry( page, 'Handstands' )
			.getByLabel( 'Start time' )
			.fill( '10:30' );
		await entry( page, 'Handstands' )
			.getByLabel( 'End time' )
			.fill( '12:00' );

		await page.getByRole( 'button', { name: 'Add schedule item' } ).click();
		const untitled = entry( page, '(untitled item)' );
		await untitled
			.getByRole( 'textbox', { name: 'Title' } )
			.fill( 'Lunch break' );
		const lunch = entry( page, 'Lunch break' );
		await lunch.getByLabel( 'Start time' ).fill( '13:00' );
		await lunch.getByLabel( 'End time' ).fill( '14:00' );

		// Both item types offer the same fields, and nothing else.
		for ( const card of [ entry( page, 'Acro' ), lunch ] ) {
			for ( const label of [
				'Room or location',
				'Description',
				'Booking',
			] ) {
				await expect( card.getByLabel( label ) ).toHaveCount( 0 );
			}
			await expect( card.getByText( 'Collaborators' ) ).toHaveCount( 0 );
			await expect( card.getByText( 'Not bookable' ) ).toHaveCount( 0 );
			await expect(
				card.getByRole( 'textbox', { name: 'Title' } )
			).toBeVisible();
		}

		// Overlap is information, not an error.
		await expect(
			entry( page, 'Acro' ).getByText(
				'Runs at the same time as Handstands.'
			)
		).toBeVisible();
		await expect( tab( page, 'Schedule •' ) ).toBeVisible();

		await saveSchedule( page );
		await expect( tab( page, 'Schedule', { exact: true } ) ).toBeVisible();
		await expect( tab( page, 'Schedule •' ) ).toHaveCount( 0 );

		await page.reload();
		await expect( entry( page, 'Acro' ) ).toBeVisible();
		expect( await entryNames( page ) ).toEqual( [
			'Acro',
			'Handstands',
			'Lunch break',
		] );
		const acro = entry( page, 'Acro' );
		await expect( acro.getByLabel( 'Start date' ) ).toHaveValue(
			'2039-05-14'
		);
		await expect( acro.getByLabel( 'Start time' ) ).toHaveValue( '10:00' );
		await expect( acro.getByLabel( 'End time' ) ).toHaveValue( '11:30' );
		await expect(
			entry( page, 'Lunch break' ).getByLabel( 'Start time' )
		).toHaveValue( '13:00' );

		// Workshops stay ticket choices; the break is not one.
		expect( await signupFormAddons( browser ) ).toEqual( [
			'Acro',
			'Handstands',
			'Juggling',
		] );
	} );

	test( 'editing a workshop keeps its add-on and its booking eligibility', async ( {
		browser,
	} ) => {
		const page = adminPage;
		await page.goto( manageUrl( 'schedule' ) );
		// The heading follows the title, so keep hold of the first entry.
		const acro = page.locator( '.fair-events-schedule-entry' ).first();
		await expect( entry( page, 'Acro' ) ).toBeVisible();
		await acro
			.getByRole( 'textbox', { name: 'Title' } )
			.fill( 'Partner acrobatics' );
		await acro.getByLabel( 'Start time' ).fill( '10:15' );
		await saveSchedule( page );

		await page.reload();
		await expect( entry( page, 'Partner acrobatics' ) ).toBeVisible();
		await expect(
			entry( page, 'Partner acrobatics' ).getByLabel( 'Start time' )
		).toHaveValue( '10:15' );
		// The add-on in Prices keeps its name and stays bookable.
		expect( await signupFormAddons( browser ) ).toEqual( [
			'Acro',
			'Handstands',
			'Juggling',
		] );
		await page.goto( manageUrl( 'schedule' ) );
		await entry( page, 'Partner acrobatics' )
			.getByRole( 'textbox', { name: 'Title' } )
			.fill( 'Acro' );
		await saveSchedule( page );
	} );

	test( 'a rejected save marks the field and keeps what was typed', async () => {
		const page = adminPage;
		await page.goto( manageUrl( 'schedule' ) );
		const acro = page.locator( '.fair-events-schedule-entry' ).first();
		await expect( entry( page, 'Acro' ) ).toBeVisible();

		// What is stored before editing; every rejection must leave it alone.
		const baseline = await savedSchedule( page );
		expect( baseline.items.map( ( item ) => item.title ) ).toContain(
			'Acro'
		);

		// Count writes to this event's schedule, whatever method the wire
		// shows: the editor sends PUT, which can arrive as POST.
		const writes = [];
		const countWrite = ( request ) => {
			if (
				isScheduleRoute( request.url() ) &&
				[ 'PUT', 'POST' ].includes( request.method() )
			) {
				writes.push( request.method() );
			}
		};
		page.on( 'request', countWrite );

		try {
			// The browser refuses an end before the start; nothing is sent.
			await acro
				.getByRole( 'textbox', { name: 'Title' } )
				.fill( 'Garden' );
			await acro.getByLabel( 'End time' ).fill( '09:15' );
			await page.getByRole( 'button', { name: 'Save schedule' } ).click();
			await expect(
				page
					.locator( '.components-notice' )
					.getByText( 'The schedule was not saved.' )
			).toBeVisible();
			await expect(
				acro.getByText( 'The end must be after the start.' )
			).toBeVisible();
			await expect(
				acro.getByRole( 'textbox', { name: 'Title' } )
			).toHaveValue( 'Garden' );
			await expect( acro.getByLabel( 'End time' ) ).toHaveValue(
				'09:15'
			);
			await expect( tab( page, 'Schedule •' ) ).toBeVisible();
			expect( writes ).toEqual( [] );
			expect( await savedSchedule( page ) ).toEqual( baseline );

			// The server refuses a valid schedule; the entries stay as typed.
			await page.route( isScheduleRoute, rejectWrite );
			try {
				await acro.getByLabel( 'End time' ).fill( '11:45' );
				await expect(
					acro.getByText( 'The end must be after the start.' )
				).toHaveCount( 0 );
				await page
					.getByRole( 'button', { name: 'Save schedule' } )
					.click();
				await expect(
					page
						.locator( '.components-notice' )
						.getByText( 'The schedule could not be saved.' )
				).toBeVisible();
			} finally {
				await page.unroute( isScheduleRoute, rejectWrite );
			}
			expect( writes ).toHaveLength( 1 );
			await expect(
				acro.getByRole( 'textbox', { name: 'Title' } )
			).toHaveValue( 'Garden' );
			await expect( acro.getByLabel( 'End time' ) ).toHaveValue(
				'11:45'
			);
			await expect( tab( page, 'Schedule •' ) ).toBeVisible();
			expect( await savedSchedule( page ) ).toEqual( baseline );
		} finally {
			page.off( 'request', countWrite );
		}

		// Unsaved edits survive a visit to another tab.
		await tab( page, 'Event Details' ).click();
		await expect(
			page.getByRole( 'textbox', { name: 'Title', exact: true } )
		).toBeVisible();
		await tab( page, 'Schedule •' ).click();
		await expect(
			entry( page, 'Garden' ).getByLabel( 'End time' )
		).toHaveValue( '11:45' );

		// Leaving the page with unsaved edits asks first; staying keeps them.
		const dialogShown = page.waitForEvent( 'dialog' );
		const leaving = page
			.goto( '/wp-admin/admin.php?page=fair-events-all-events' )
			.then(
				() => 'left the page',
				() => 'stayed'
			);
		const dialog = await dialogShown;
		expect( dialog.type() ).toBe( 'beforeunload' );
		await dialog.dismiss();
		expect( await leaving ).toBe( 'stayed' );
		await expect( page ).toHaveURL( /tab=schedule/ );
		await expect( tab( page, 'Schedule •' ) ).toBeVisible();
		await expect(
			entry( page, 'Garden' ).getByLabel( 'End time' )
		).toHaveValue( '11:45' );

		// Saving afterwards stores exactly what was kept.
		await saveSchedule( page );
		await page.reload();
		await expect(
			entry( page, 'Garden' ).getByLabel( 'End time' )
		).toHaveValue( '11:45' );
		const garden = ( await savedSchedule( page ) ).items.find(
			( item ) => item.title === 'Garden'
		);
		expect( garden?.end_datetime ).toBe( '2039-05-14 11:45:00' );
	} );

	test( 'removing an entry asks first and the editor works at mobile width', async () => {
		const page = adminPage;
		await page.setViewportSize( { width: 375, height: 812 } );
		await page.goto( manageUrl( 'schedule' ) );
		const handstands = entry( page, 'Handstands' );
		await expect( handstands ).toBeVisible();

		// Nothing is cut off sideways.
		const overflow = await page.evaluate(
			() =>
				document.querySelector( '.fair-events-schedule' ).scrollWidth -
				document.querySelector( '.fair-events-schedule' ).clientWidth
		);
		expect( overflow ).toBeLessThanOrEqual( 1 );

		await page.getByRole( 'button', { name: 'Remove Handstands' } ).click();
		const dialog = page.getByRole( 'dialog' );
		await expect(
			dialog.getByText(
				'Its add-on in Prices and its bookings stay as they are.'
			)
		).toBeVisible();
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
		await expect( handstands ).toBeVisible();

		await page
			.getByRole( 'button', { name: 'Remove Lunch break' } )
			.click();
		await page
			.getByRole( 'dialog' )
			.getByRole( 'button', { name: 'Remove from schedule' } )
			.click();
		await expect( entry( page, 'Lunch break' ) ).toHaveCount( 0 );

		await saveSchedule( page );
		await page.reload();
		await expect( entry( page, 'Handstands' ) ).toBeVisible();
		expect( await entryNames( page ) ).toEqual( [
			'Garden',
			'Handstands',
		] );
		await page.setViewportSize( { width: 1200, height: 900 } );
	} );
} );
