/**
 * E2E: a registered attendee adding activities sees each activity on its own
 * row, with the checkbox beside the first line of a wrapping name, at mobile,
 * tablet, and desktop widths — and can still add a free activity (#1763).
 */

import { test, expect } from '@playwright/test';
import {
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveFreeTickets,
} from '../support/event-fixtures.js';

const VIEWPORTS = [
	{ name: 'mobile', width: 375, height: 812 },
	{ name: 'tablet', width: 768, height: 1024 },
	{ name: 'desktop', width: 1280, height: 900 },
];

const LONG_ACTIVITY =
	'Guided walk through the old town with a stop at the market hall and the riverside gardens';

async function signUp( page, signupPageId, { name, email, activity } ) {
	await page.goto( `/?page_id=${ signupPageId }` );
	const form = page.locator( '.fair-events-get-tickets-form' );
	await form.locator( 'input[name="name"]' ).fill( name );
	await form.locator( 'input[name="email"]' ).fill( email );
	if ( activity ) {
		await form.getByRole( 'checkbox', { name: activity } ).check();
	}
	await form.locator( 'button[type="submit"]' ).click();
	// The purchase creates the participant and sends its confirmation
	// email, which can take a while on a cold test instance.
	await expect(
		page.locator( '.fair-events-get-tickets-message-success' )
	).toBeVisible( { timeout: 20_000 } );
}

/**
 * Measure every add-activities row: the label box, its checkbox, and the
 * line boxes of its text.
 */
function measureRows( section ) {
	return section
		.locator( '.fair-events-ticket-option-item' )
		.evaluateAll( ( labels ) =>
			labels.map( ( label ) => {
				const box = label.getBoundingClientRect();
				const checkbox = label
					.querySelector( 'input[type="checkbox"]' )
					.getBoundingClientRect();
				const range = document.createRange();
				range.selectNodeContents( label );
				const lines = Array.from( range.getClientRects() )
					.filter(
						( rect ) =>
							rect.width > 1 &&
							Math.abs( rect.left - checkbox.left ) > 1
					)
					.map( ( rect ) => ( {
						left: rect.left,
						top: rect.top,
						bottom: rect.bottom,
					} ) );
				return {
					top: box.top,
					bottom: box.bottom,
					left: box.left,
					right: box.right,
					checkbox: {
						left: checkbox.left,
						right: checkbox.right,
						middle: ( checkbox.top + checkbox.bottom ) / 2,
					},
					lines,
				};
			} )
		);
}

test.describe( 'Event Signup — add-activities rows', () => {
	test.setTimeout( 120_000 );

	let adminContext;
	let signupPageId;
	const fixtures = eventFixtures();
	const stamp = Date.now();

	test.beforeAll( async ( { browser } ) => {
		fixtures.participantEmail( `%-${ stamp }@example.test` );
		let adminPage;
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Add rows e2e ${ stamp }`,
			date: {
				start_date: '2039-03-03',
				start_time: '10:00:00',
				end_date: '2039-03-03',
				end_time: '12:00:00',
			},
		} );

		await saveFreeTickets( adminPage, eventDate.id, {
			types: [
				{
					name: 'Regular',
					activities_enabled: true,
					maximum_activities: null,
				},
			],
			salePeriodName: 'Always',
			options: [
				{ name: 'Morning workshop', price: 0, capacity: null },
				{ name: LONG_ACTIVITY, price: 12.5, capacity: null },
				{ name: 'Evening gala dinner', price: 30, capacity: null },
				{ name: 'Backstage tour', price: 0, capacity: 1 },
			],
		} );

		const signupPage = await createSignupPage(
			adminPage,
			fixtures,
			`Add rows page ${ stamp }`,
			eventDate.id
		);
		signupPageId = signupPage.id;
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	test( 'each addable activity has its own row and can still be added', async ( {
		browser,
	} ) => {
		// Someone else takes the only Backstage tour place.
		const stranger = await browser.newContext();
		await signUp( await stranger.newPage(), signupPageId, {
			name: `Stranger ${ stamp }`,
			email: `add-rows-stranger-${ stamp }@example.test`,
			activity: /^Backstage tour/,
		} );
		await stranger.close();

		// The attendee holds a ticket with no activities yet.
		const attendee = await browser.newContext();
		const page = await attendee.newPage();
		await signUp( page, signupPageId, {
			name: `Attendee ${ stamp }`,
			email: `add-rows-attendee-${ stamp }@example.test`,
		} );
		await page.reload();

		const section = page.locator( '.fair-events-add-activities' );
		await expect( section ).toBeVisible();
		const rows = section.locator( '.fair-events-ticket-option-item' );
		await expect( rows ).toHaveCount( 4 );
		await expect( rows.nth( 1 ) ).toContainText( LONG_ACTIVITY );
		await expect( rows.nth( 1 ) ).toContainText( '12.50' );

		for ( const viewport of VIEWPORTS ) {
			await test.step( `rows at ${ viewport.name }`, async () => {
				await page.setViewportSize( {
					width: viewport.width,
					height: viewport.height,
				} );
				const fieldset = await section
					.locator( 'fieldset' )
					.boundingBox();
				const measured = await measureRows( section );

				measured.forEach( ( row, index ) => {
					// Every row starts at the same left edge, below the
					// previous one, and stays inside the fieldset.
					expect( row.left ).toBeCloseTo( measured[ 0 ].left, 0 );
					if ( index > 0 ) {
						expect( row.top ).toBeGreaterThanOrEqual(
							measured[ index - 1 ].bottom - 0.5
						);
					}
					expect( row.right ).toBeLessThanOrEqual(
						fieldset.x + fieldset.width + 0.5
					);

					// The checkbox leads the row, level with the first
					// line; no line of the name runs under it.
					expect( row.checkbox.left ).toBeCloseTo( row.left, 0 );
					expect( row.lines.length ).toBeGreaterThan( 0 );
					expect(
						Math.abs(
							row.checkbox.middle -
								( row.lines[ 0 ].top + row.lines[ 0 ].bottom ) /
									2
						)
					).toBeLessThanOrEqual( 3 );
					for ( const line of row.lines ) {
						expect( line.left ).toBeGreaterThan(
							row.checkbox.right
						);
					}
				} );

				if ( viewport.name === 'mobile' ) {
					// The long name really wraps here.
					expect( measured[ 1 ].lines.length ).toBeGreaterThan( 1 );
				}

				const overflow = await page.evaluate(
					() =>
						document.documentElement.scrollWidth -
						document.documentElement.clientWidth
				);
				expect( overflow ).toBeLessThanOrEqual( 0 );
			} );
		}

		const button = section.getByRole( 'button', {
			name: 'Add activities',
		} );
		await expect( button ).toBeDisabled();
		await expect(
			section.getByRole( 'checkbox', { name: /^Backstage tour/ } )
		).toBeDisabled();

		// Clicking the row, away from the checkbox, selects its activity.
		const workshop = section.getByRole( 'checkbox', {
			name: /^Morning workshop/,
		} );
		await rows.nth( 0 ).click();
		await expect( workshop ).toBeChecked();
		await expect( button ).toBeEnabled();

		// A free activity is added without checkout and survives a reload.
		// Plain permalinks carry the route URL-encoded in ?rest_route=.
		await Promise.all( [
			page.waitForResponse(
				( response ) =>
					decodeURIComponent( response.url() ).includes(
						'event-signup/add-activities'
					) && response.ok()
			),
			// The block reloads the page itself once the activity is saved.
			page.waitForEvent( 'load' ),
			button.click(),
		] );
		await page.goto( `/?page_id=${ signupPageId }` );
		await expect(
			page.locator( '.fair-events-signed-up-card' )
		).toContainText( 'Morning workshop' );
		await expect(
			page
				.locator( '.fair-events-add-activities' )
				.getByRole( 'checkbox', { name: /^Morning workshop/ } )
		).toHaveCount( 0 );
		await attendee.close();
	} );
} );
