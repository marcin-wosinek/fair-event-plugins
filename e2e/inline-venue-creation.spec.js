import { test, expect } from '@playwright/test';
import { apiFetch, openAdminApi } from './support/wp-admin.js';

/**
 * Verifies (#1622) that an organizer can create a venue inline from the
 * calendar's Quick Add Event form — without leaving the event workflow —
 * and that the newly created venue is selected and persisted with the
 * saved event.
 */

test.describe( 'Calendar Quick Add — inline venue creation', () => {
	test( 'creates a venue inline while adding an event and saves the event with it selected', async ( {
		page,
	} ) => {
		test.setTimeout( 60_000 );

		const suffix = Date.now();
		const eventTitle = `E2E Inline Venue Event ${ suffix }`;
		const venueName = `E2E Inline Venue ${ suffix }`;

		let createdEventDateId;
		let createdVenueId;

		await openAdminApi(
			page,
			'/wp-admin/admin.php?page=fair-events-calendar'
		);

		try {
			// Other calendar controls are also named "Add event";
			// scope to the page header so the click stays strict (#2748).
			await page
				.locator( '.fair-events-calendar-page-header' )
				.getByRole( 'button', { name: 'Add event', exact: true } )
				.click();

			const modal = page.getByRole( 'dialog', {
				name: 'Quick Add Event',
			} );
			await expect( modal ).toBeVisible();

			await modal.getByLabel( 'Title' ).fill( eventTitle );

			await modal
				.getByLabel( 'Venue' )
				.selectOption( { label: 'Add new venue' } );

			await modal.getByLabel( 'Venue name' ).fill( venueName );
			await modal.getByLabel( 'Address' ).fill( 'Gran Via 1, Valencia' );
			await modal.getByRole( 'button', { name: 'Create venue' } ).click();

			// The inline form closes and the new venue is auto-selected.
			await expect( modal.getByLabel( 'Venue name' ) ).toHaveCount( 0 );
			const venueSelect = modal.getByLabel( 'Venue' );
			const newVenueValue = await venueSelect
				.locator( 'option', { hasText: venueName } )
				.getAttribute( 'value' );
			await expect( venueSelect ).toHaveValue( newVenueValue );

			await modal.getByRole( 'button', { name: 'Create Event' } ).click();

			await expect(
				page
					.locator( '#fair-events-calendar-root' )
					.getByText( `Event "${ eventTitle }" created.` )
			).toBeVisible();

			const venues = await apiFetch( page, {
				path: '/fair-events/v1/venues',
			} );
			const createdVenue = venues.find( ( v ) => v.name === venueName );
			expect( createdVenue ).toBeTruthy();
			createdVenueId = createdVenue.id;

			const manageLink = page.getByRole( 'link', {
				name: 'Manage Event',
			} );
			const manageHref = await manageLink.getAttribute( 'href' );
			createdEventDateId = new URL(
				manageHref,
				'http://example.test'
			).searchParams.get( 'event_date_id' );
			expect( createdEventDateId ).toBeTruthy();

			const eventDate = await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ createdEventDateId }`,
			} );
			expect( eventDate.venue_id ).toBe( createdVenueId );
		} finally {
			if ( createdEventDateId ) {
				await apiFetch( page, {
					path: `/fair-events/v1/event-dates/${ createdEventDateId }`,
					method: 'DELETE',
				} ).catch( () => {} );
			}
			if ( createdVenueId ) {
				await apiFetch( page, {
					path: `/fair-events/v1/venues/${ createdVenueId }`,
					method: 'DELETE',
				} ).catch( () => {} );
			}
		}
	} );
} );
