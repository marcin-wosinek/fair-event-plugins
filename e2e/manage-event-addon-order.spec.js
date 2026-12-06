/**
 * E2E: an organizer arranges add-ons in the "Reorder add-ons" popup of the
 * Prices tab (#1765). Dragging and the arrow buttons both move an add-on, the
 * editor follows at once, and nothing is saved until Save changes. After a
 * reload the editor and the signup form show the saved order, and an earlier
 * signup keeps the add-on it picked. The popup also works by touch at mobile
 * width.
 */

import { test, expect, request } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import { addonEditorNames, openAddonEditor } from './support/addon-editor.js';
import { loginAsAdmin } from './support/wp-cli.js';
import {
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveFreeTickets,
} from './support/event-fixtures.js';

test.describe( 'Manage Event — reorder add-ons in a popup', () => {
	test.describe.configure( { mode: 'serial' } );
	test.setTimeout( 90_000 );

	let adminContext;
	let adminPage;
	const fixtures = eventFixtures();
	let eventDateId;
	let signupPageId;
	let signupId;
	let hikeId;
	const stamp = Date.now();
	const buyerEmail = `addon-order-e2e-${ stamp }@example.test`;

	const openAddons = ( page ) => openAddonEditor( page, eventDateId );
	const editorNames = addonEditorNames;
	const openPopup = async ( page ) => {
		await page.getByRole( 'button', { name: 'Reorder add-ons' } ).click();
		const dialog = page.getByRole( 'dialog', { name: 'Reorder add-ons' } );
		await expect( dialog ).toBeVisible();
		// The popup slides in; row positions are only final once it rests.
		await ( await dialog.elementHandle() ).waitForElementState( 'stable' );
		return dialog;
	};
	const popupNames = ( dialog ) =>
		dialog.getByRole( 'listitem' ).allInnerTexts();
	const handleCentre = async ( dialog, name ) => {
		const box = await dialog
			.getByRole( 'listitem' )
			.filter( { hasText: name } )
			.locator( '.fair-events-reorder-addons__handle' )
			.boundingBox();
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	};
	const rowBox = ( dialog, name ) =>
		dialog
			.getByRole( 'listitem' )
			.filter( { hasText: name } )
			.boundingBox();
	const saveTickets = async ( page ) => {
		await page.getByRole( 'button', { name: 'Save changes' } ).click();
		await expect(
			page
				.locator( '.components-notice' )
				.getByText( 'Tickets saved successfully.' )
		).toBeVisible();
	};
	const signupFormAddons = async ( browser ) => {
		const visitor = await browser.newContext();
		const page = await visitor.newPage();
		await page.goto( `/?page_id=${ signupPageId }` );
		await expect(
			page
				.locator(
					'.fair-events-get-tickets-form input[name="ticket_option_ids[]"]'
				)
				.first()
		).toBeVisible();
		const names = await page
			.locator(
				'.fair-events-get-tickets-form input[name="ticket_option_ids[]"]'
			)
			.evaluateAll( ( inputs ) =>
				inputs.map( ( input ) =>
					input.closest( 'label' ).textContent.trim()
				)
			);
		await visitor.close();
		return names;
	};

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		fixtures.participantEmail( `%-${ stamp }@example.test` );
		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Add-on order e2e ${ stamp }`,
			date: {
				start_date: '2039-04-04',
				start_time: '10:00:00',
				end_date: '2039-04-04',
				end_time: '12:00:00',
			},
		} );
		eventDateId = eventDate.id;

		const tickets = await saveFreeTickets( adminPage, eventDateId, {
			types: [
				{
					name: 'Standard',
					activities_enabled: true,
					maximum_activities: null,
				},
			],
			salePeriodName: 'Always',
			options: [ 'Yoga', 'Dinner', 'Hike', 'Sauna' ].map( ( name ) => ( {
				name,
				price: 0,
				capacity: null,
			} ) ),
		} );
		hikeId = Number( tickets.options[ 2 ].id );

		// An earlier signup that picked the add-on about to move, bought as
		// an anonymous visitor.
		const visitor = await request.newContext( {
			baseURL: test.info().project.use.baseURL,
		} );
		const buyRes = await visitor.post(
			'/wp-json/fair-events/v1/get-tickets',
			{
				data: {
					_honeypot: '',
					event_date_id: eventDateId,
					name: `Addon order ${ stamp }`,
					email: buyerEmail,
					ticket_type_id: tickets.ticket_types[ 0 ].id,
					ticket_option_ids: [ hikeId ],
				},
			}
		);
		const buyBody = await buyRes.json();
		await visitor.dispose();
		expect( buyRes.status(), JSON.stringify( buyBody ) ).toBe( 200 );
		const signups = await apiFetch( adminPage, {
			path: `/fair-events/v1/get-tickets?event_date=${ eventDateId }`,
		} );
		signupId = signups.find( ( row ) => row.email === buyerEmail ).id;

		signupPageId = (
			await createSignupPage(
				adminPage,
				fixtures,
				`Add-on order page ${ stamp }`,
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

	test( 'drag and keyboard moves are saved by Save changes and used by the signup form', async ( {
		browser,
	} ) => {
		const saveRequests = [];
		adminPage.on( 'request', ( req ) => {
			if (
				req.method() !== 'GET' &&
				/\/tickets(\?|$)/.test( req.url() )
			) {
				saveRequests.push( req.url() );
			}
		} );

		await openAddons( adminPage );
		expect( await editorNames( adminPage ) ).toEqual( [
			'Yoga',
			'Dinner',
			'Hike',
			'Sauna',
		] );

		const dialog = await openPopup( adminPage );
		expect( await popupNames( dialog ) ).toEqual( [
			'Yoga',
			'Dinner',
			'Hike',
			'Sauna',
		] );
		await expect(
			dialog.getByText( 'Select Save changes to save this order.', {
				exact: false,
			} )
		).toBeVisible();

		// Drag Sauna from the bottom to the very top.
		const start = await handleCentre( dialog, 'Sauna' );
		const top = await rowBox( dialog, 'Yoga' );
		await adminPage.mouse.move( start.x, start.y );
		await adminPage.mouse.down();
		await adminPage.mouse.move( start.x, top.y + 2, { steps: 12 } );
		await adminPage.mouse.up();
		await expect
			.poll( () => popupNames( dialog ) )
			.toEqual( [ 'Sauna', 'Yoga', 'Dinner', 'Hike' ] );

		// Drag Yoga into the middle: below Dinner, above Hike.
		const yoga = await handleCentre( dialog, 'Yoga' );
		const dinner = await rowBox( dialog, 'Dinner' );
		await adminPage.mouse.move( yoga.x, yoga.y );
		await adminPage.mouse.down();
		await adminPage.mouse.move( yoga.x, dinner.y + dinner.height / 2 + 4, {
			steps: 8,
		} );
		await adminPage.mouse.up();
		await expect
			.poll( () => popupNames( dialog ) )
			.toEqual( [ 'Sauna', 'Dinner', 'Yoga', 'Hike' ] );

		// Keyboard: Hike up twice with the arrow button, without re-focusing.
		const hikeUp = dialog.getByRole( 'button', { name: 'Move Hike up' } );
		await hikeUp.focus();
		await adminPage.keyboard.press( 'Enter' );
		await expect( hikeUp ).toBeFocused();
		await adminPage.keyboard.press( 'Enter' );
		await expect( hikeUp ).toBeFocused();
		await expect
			.poll( () => popupNames( dialog ) )
			.toEqual( [ 'Sauna', 'Hike', 'Dinner', 'Yoga' ] );
		await expect( dialog.getByRole( 'status' ) ).toHaveText(
			'Hike moved to position 2 of 4.'
		);

		// Escape closes the popup, keeps the draft order, and saves nothing.
		await adminPage.keyboard.press( 'Escape' );
		await expect( dialog ).toBeHidden();
		expect( await editorNames( adminPage ) ).toEqual( [
			'Sauna',
			'Hike',
			'Dinner',
			'Yoga',
		] );
		expect( saveRequests ).toEqual( [] );
		expect( await signupFormAddons( browser ) ).toEqual( [
			'Yoga',
			'Dinner',
			'Hike',
			'Sauna',
		] );

		await saveTickets( adminPage );
		expect( saveRequests ).toHaveLength( 1 );

		// The editor and the popup reopen in the saved order.
		await openAddons( adminPage );
		expect( await editorNames( adminPage ) ).toEqual( [
			'Sauna',
			'Hike',
			'Dinner',
			'Yoga',
		] );
		expect( await popupNames( await openPopup( adminPage ) ) ).toEqual( [
			'Sauna',
			'Hike',
			'Dinner',
			'Yoga',
		] );

		// The signup form offers the add-ons in the saved order.
		expect( await signupFormAddons( browser ) ).toEqual( [
			'Sauna',
			'Hike',
			'Dinner',
			'Yoga',
		] );

		// The earlier signup still has the add-on it picked.
		const state = await apiFetch( adminPage, {
			path: `/fair-e2e/v1/ticket-activities/state?signup_ids[]=${ signupId }`,
		} );
		expect(
			state.tickets.map( ( ticket ) =>
				ticket.activities.map( ( a ) => Number( a.ticket_option_id ) )
			)
		).toEqual( [ [ hikeId ] ] );
	} );

	test( 'the popup reorders by touch and stays usable at tablet and mobile widths', async ( {
		browser,
	} ) => {
		const context = await browser.newContext( {
			viewport: { width: 375, height: 812 },
			hasTouch: true,
			isMobile: true,
		} );
		const page = await context.newPage();
		await loginAsAdmin( page );
		await openAddons( page );
		const before = await editorNames( page );
		const dialog = await openPopup( page );
		expect( await popupNames( dialog ) ).toEqual( before );

		// Every control is inside the viewport: no sideways scrolling.
		const fitsViewport = async () => {
			const width = page.viewportSize().width;
			const boxes = await dialog
				.locator(
					'.fair-events-reorder-addons__handle, li button, button:has-text("Done")'
				)
				.evaluateAll( ( nodes ) =>
					nodes.map( ( node ) => {
						const box = node.getBoundingClientRect();
						return [ box.left, box.right, box.width, box.height ];
					} )
				);
			expect( boxes ).toHaveLength( before.length * 3 + 1 );
			for ( const [ left, right, w, h ] of boxes ) {
				expect( left ).toBeGreaterThanOrEqual( 0 );
				expect( right ).toBeLessThanOrEqual( width );
				expect( w ).toBeGreaterThanOrEqual( 24 );
				expect( h ).toBeGreaterThanOrEqual( 24 );
			}
		};
		await fitsViewport();

		// Touch-drag the first add-on to the bottom.
		const from = await handleCentre( dialog, before[ 0 ] );
		const last = await rowBox( dialog, before[ before.length - 1 ] );
		const to = { x: from.x, y: last.y + last.height - 2 };
		const cdp = await context.newCDPSession( page );
		const touch = ( type, point ) =>
			cdp.send( 'Input.dispatchTouchEvent', {
				type,
				touchPoints: point ? [ { x: point.x, y: point.y } ] : [],
			} );
		await touch( 'touchStart', from );
		const steps = 12;
		for ( let step = 1; step <= steps; step++ ) {
			await touch( 'touchMove', {
				x: from.x,
				y: from.y + ( ( to.y - from.y ) * step ) / steps,
			} );
		}
		// Rest at the drop point before lifting, as a finger does. A lift
		// mid-motion reads as a fling on Linux Chromium, which then swallows
		// the click of the next button tap.
		for ( let i = 0; i < 5; i++ ) {
			await touch( 'touchMove', { x: from.x, y: to.y } );
			await page.waitForTimeout( 50 );
		}
		await touch( 'touchEnd' );

		const moved = [ ...before.slice( 1 ), before[ 0 ] ];
		await expect.poll( () => popupNames( dialog ) ).toEqual( moved );

		// The arrow buttons respond to a tap.
		await dialog
			.getByRole( 'button', { name: `Move ${ before[ 0 ] } up` } )
			.tap();
		const tapped = [
			...before.slice( 1, -1 ),
			before[ 0 ],
			before[ before.length - 1 ],
		];
		await expect.poll( () => popupNames( dialog ) ).toEqual( tapped );

		// Tablet width keeps the same controls reachable.
		await page.setViewportSize( { width: 768, height: 1024 } );
		await fitsViewport();
		await page.setViewportSize( { width: 375, height: 812 } );

		await dialog.getByRole( 'button', { name: 'Done' } ).tap();
		await expect( dialog ).toBeHidden();
		expect( await editorNames( page ) ).toEqual( tapped );

		await saveTickets( page );
		await openAddons( page );
		expect( await editorNames( page ) ).toEqual( tapped );
		await context.close();
	} );

	test( 'add-ons are edited, saved and reloaded without collaborator assignments (#1793)', async () => {
		const participantRequests = [];
		const savedBodies = [];
		adminPage.on( 'request', ( req ) => {
			if ( /fair-audience\/v1\/participants/.test( req.url() ) ) {
				participantRequests.push( req.url() );
			}
			if (
				req.method() !== 'GET' &&
				/\/tickets(\?|$)/.test( req.url() )
			) {
				savedBodies.push( req.postDataJSON() );
			}
		} );

		// No collaborator column or participant selector at any viewport.
		for ( const viewport of [
			{ width: 375, height: 812 },
			{ width: 768, height: 1024 },
			{ width: 1280, height: 900 },
		] ) {
			await adminPage.setViewportSize( viewport );
			await openAddons( adminPage );
			await expect(
				adminPage.getByText( 'Collaborator(s)' )
			).toHaveCount( 0 );
			await expect(
				adminPage.getByPlaceholder( 'Add participants' )
			).toHaveCount( 0 );
		}

		// Edit an existing add-on and add a new one.
		const before = await editorNames( adminPage );
		await adminPage
			.getByPlaceholder( 'Add-on name' )
			.first()
			.fill( `${ before[ 0 ] } deluxe` );
		await adminPage.getByRole( 'button', { name: '+ Add Option' } ).click();
		await adminPage
			.getByPlaceholder( 'Add-on name' )
			.last()
			.fill( 'Massage' );
		const expected = [
			`${ before[ 0 ] } deluxe`,
			...before.slice( 1 ),
			'Massage',
		];

		await saveTickets( adminPage );
		expect( savedBodies ).toHaveLength( 1 );
		expect( savedBodies[ 0 ].options.map( ( o ) => o.name ) ).toEqual(
			expected
		);
		savedBodies[ 0 ].options.forEach( ( option ) =>
			expect( option ).not.toHaveProperty( 'collaborator_ids' )
		);

		// The saved add-ons come back in order after a reload.
		await openAddons( adminPage );
		expect( await editorNames( adminPage ) ).toEqual( expected );
		const stored = await apiFetch( adminPage, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/tickets`,
		} );
		expect( stored.options.map( ( o ) => o.name ) ).toEqual( expected );
		stored.options.forEach( ( option ) =>
			expect( option ).not.toHaveProperty( 'collaborator_ids' )
		);
		expect( participantRequests ).toEqual( [] );

		// The earlier signup still has the add-on it picked.
		const state = await apiFetch( adminPage, {
			path: `/fair-e2e/v1/ticket-activities/state?signup_ids[]=${ signupId }`,
		} );
		expect(
			state.tickets.map( ( ticket ) =>
				ticket.activities.map( ( a ) => Number( a.ticket_option_id ) )
			)
		).toEqual( [ [ hikeId ] ] );
	} );
} );
