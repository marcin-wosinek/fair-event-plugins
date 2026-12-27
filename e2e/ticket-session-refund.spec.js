/**
 * E2E: an organizer refunds one session of a ticket from its detail page
 * in Manage Event (#2637).
 *
 * A visitor pays €100 for one ticket (€40) with two €30 sessions through the
 * Mollie double. In the List the organizer opens View ticket, sees who signed
 * up and both sessions, and refunds one session: the dialog names the
 * session, €30.00 and the original payment. While Mollie hasn't confirmed,
 * Refund ticket is withheld with a reason. Once it completes, only that
 * session is refunded, it stays booked until Cancel session releases it
 * (#2929), and the ticket offers €70.00 with €30.00 already refunded; the
 * other session stays booked. A refund Mollie reports failed
 * leaves the booking in place and the ticket offers €100.00 again.
 *
 * Mollie's refund outcomes are steered through fair-e2e/v1/ticket-refunds
 * (e2e/mu-plugins/fair-e2e-ticket-refunds.php).
 */

import { test, expect } from './support/fixtures.js';
import { loginAsAdmin } from './support/wp-cli.js';
import {
	adminHeaders,
	resetRefundDoubleAround,
	steer,
} from './support/ticket-refund-double.js';

test.describe( 'Refund one session from a ticket in Manage Event', () => {
	resetRefundDoubleAround( test );

	// A paid purchase of one ticket with both sessions, confirmed through the
	// Mollie double.
	async function buy( { playwright, baseURL, request }, event, name ) {
		const visitor = await playwright.request.newContext( { baseURL } );
		const response = await visitor.post(
			'/wp-json/fair-events/v1/get-tickets',
			{
				data: {
					event_date_id: event.eventDateId,
					ticket_type_id: event.ticketTypeId,
					name,
					email: `session-refund-${ Date.now() }@example.test`,
					quantity: 1,
					ticket_option_ids: event.optionIds,
					_honeypot: '',
				},
			}
		);
		const body = await response.json();
		await visitor.dispose();
		expect( response.ok(), JSON.stringify( body ) ).toBeTruthy();

		const synced = await request.post(
			`/wp-json/fair-payments-connector/v1/transactions/${ body.transaction_id }/sync-mollie`,
			{ headers: adminHeaders }
		);
		expect( synced.ok() ).toBeTruthy();
	}

	async function openTicket( page, event ) {
		await loginAsAdmin( page );
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.eventDateId }&tab=list`
		);
		await page.getByRole( 'button', { name: /^View Ticket 1/ } ).click();
		await expect( page ).toHaveURL( /tab=list&ticket=\d+/ );
		await expect(
			page.getByRole( 'heading', { level: 2, name: /^Ticket / } )
		).toBeVisible();
	}

	const session = ( page, name ) =>
		page.locator( 'li[data-session-id]' ).filter( { hasText: name } );

	const seed = ( seedEvent ) =>
		seedEvent( 'paid-with-options', {
			price: 40,
			options: [ 'Pottery workshop', 'Dinner' ],
			optionPrice: 30,
		} );

	test( 'a session refund completes alone and the ticket then offers what is left', async ( {
		page,
		playwright,
		baseURL,
		request,
		seedEvent,
	} ) => {
		const event = seed( seedEvent );
		await buy( { playwright, baseURL, request }, event, 'Sasha Session' );
		await openTicket( page, event );

		await expect( page.getByText( 'Sasha Session' ) ).toBeVisible();
		await expect( session( page, 'Pottery workshop' ) ).toBeVisible();
		await expect( session( page, 'Dinner' ) ).toBeVisible();

		await session( page, 'Pottery workshop' )
			.getByRole( 'button', { name: /^Refund session/ } )
			.click();
		const dialog = page.getByRole( 'dialog', {
			name: /^Refund session Pottery workshop/,
		} );
		await expect( dialog ).toContainText( '€30.00 to refund' );
		await expect( dialog ).toContainText( 'Pottery workshop' );
		await expect( dialog ).toContainText( '€100.00' );
		await expect( dialog ).toContainText(
			'The ticket stays valid for its other sessions'
		);
		await dialog.getByRole( 'button', { name: 'Refund session' } ).click();
		await expect( dialog ).toBeHidden();

		// Pending: the booking stays, and the ticket can't be refunded whole.
		await expect( session( page, 'Pottery workshop' ) ).toContainText(
			'Refund pending'
		);
		await expect(
			page.locator( '.fair-events-ticket-detail__reason' )
		).toContainText(
			'A refund of one of this ticket’s sessions is in progress'
		);
		await expect(
			page.getByRole( 'button', { name: /^Refund ticket/ } )
		).toHaveCount( 0 );
		await expect(
			session( page, 'Dinner' ).getByRole( 'button', {
				name: /^Refund session/,
			} )
		).toBeVisible();

		await steer( request, { status: 'refunded' } );
		await session( page, 'Pottery workshop' )
			.getByRole( 'button', { name: 'Check refund status' } )
			.click();
		await expect( session( page, 'Pottery workshop' ) ).toContainText(
			'Refunded'
		);
		await expect(
			session( page, 'Dinner' ).getByRole( 'button', {
				name: /^Refund session/,
			} )
		).toBeVisible();

		// The session stays booked until it is cancelled on its own.
		await expect( session( page, 'Pottery workshop' ) ).toContainText(
			'stays booked and keeps its place until you cancel it'
		);
		await session( page, 'Pottery workshop' )
			.getByRole( 'button', { name: /^Cancel session/ } )
			.click();
		const cancelDialog = page.getByRole( 'dialog', {
			name: /^Cancel session Pottery workshop/,
		} );
		await expect( cancelDialog ).toContainText(
			'It was refunded already.'
		);
		await cancelDialog
			.getByRole( 'button', { name: 'Cancel session' } )
			.click();
		await expect( cancelDialog ).toBeHidden();
		await expect( session( page, 'Pottery workshop' ) ).toContainText(
			'Cancelled'
		);

		// The ticket offers the rest, naming what was refunded already.
		await expect(
			page.getByText( '€30.00 already refunded' )
		).toBeVisible();
		await page
			.getByRole( 'button', { name: /^Refund ticket \(€70\.00\)/ } )
			.click();
		const ticketDialog = page.getByRole( 'dialog', {
			name: /^Refund Ticket /,
		} );
		await expect( ticketDialog ).toContainText( '€70.00 to refund' );
		await expect( ticketDialog ).toContainText( '€30.00 already refunded' );
		await ticketDialog
			.getByRole( 'button', { name: 'Refund ticket' } )
			.click();
		await expect( ticketDialog ).toBeHidden();
		await expect(
			page.getByText( 'This ticket was refunded.' )
		).toContainText( 'It still admits its holder' );
	} );

	test( 'a failed session refund keeps the booking and the ticket offers the full amount again', async ( {
		page,
		playwright,
		baseURL,
		request,
		seedEvent,
	} ) => {
		const event = seed( seedEvent );
		await buy( { playwright, baseURL, request }, event, 'Fay Failed' );
		await openTicket( page, event );

		await session( page, 'Pottery workshop' )
			.getByRole( 'button', { name: /^Refund session/ } )
			.click();
		await page
			.getByRole( 'dialog', { name: /^Refund session/ } )
			.getByRole( 'button', { name: 'Refund session' } )
			.click();
		await expect( session( page, 'Pottery workshop' ) ).toContainText(
			'Refund pending'
		);

		await steer( request, { status: 'failed' } );
		await session( page, 'Pottery workshop' )
			.getByRole( 'button', { name: 'Check refund status' } )
			.click();
		await expect( session( page, 'Pottery workshop' ) ).toContainText(
			'Refund failed'
		);
		await expect(
			session( page, 'Pottery workshop' ).getByRole( 'button', {
				name: /^Refund session/,
			} )
		).toBeVisible();
		await expect(
			page.getByRole( 'button', { name: /^Refund ticket \(€100\.00\)/ } )
		).toBeVisible();
	} );

	test( 'shows the selected workshop dates', async ( {
		page,
		playwright,
		baseURL,
		request,
		seedEvent,
	} ) => {
		const event = seedEvent( 'multiple-instances' );
		expect( event.occurrenceIds ).toHaveLength( 3 );
		const [ first, skipped, third ] = event.occurrenceIds;

		const visitor = await playwright.request.newContext( { baseURL } );
		const response = await visitor.post(
			'/wp-json/fair-events/v1/get-tickets',
			{
				data: {
					event_date_id: event.eventDateId,
					ticket_type_id: event.ticketTypeId,
					event_date_ids: [ first, third ],
					name: 'Wanda Workshop',
					email: `workshop-dates-${ Date.now() }@example.test`,
					_honeypot: '',
				},
			}
		);
		const body = await response.json();
		await visitor.dispose();
		expect( response.ok(), JSON.stringify( body ) ).toBeTruthy();
		const synced = await request.post(
			`/wp-json/fair-payments-connector/v1/transactions/${ body.transaction_id }/sync-mollie`,
			{ headers: adminHeaders }
		);
		expect( synced.ok() ).toBeTruthy();

		await openTicket( page, { eventDateId: first } );

		const occurrences = page.locator( 'li[data-event-date-id]' );
		await expect( occurrences ).toHaveCount( 2 );
		await expect(
			page.locator( `li[data-event-date-id="${ first }"]` )
		).toBeVisible();
		await expect(
			page.locator( `li[data-event-date-id="${ third }"]` )
		).toBeVisible();
		await expect(
			page.locator( `li[data-event-date-id="${ skipped }"]` )
		).toHaveCount( 0 );
		await expect( occurrences.first() ).not.toContainText(
			'Date and time not set'
		);
		await expect(
			page.getByText( 'No sessions are booked on this ticket.' )
		).toHaveCount( 0 );
	} );

	test( 'the ticket page fits a narrow screen', async ( {
		page,
		playwright,
		baseURL,
		request,
		seedEvent,
	} ) => {
		const event = seed( seedEvent );
		await buy( { playwright, baseURL, request }, event, 'Nora Narrow' );
		await page.setViewportSize( { width: 375, height: 800 } );
		await openTicket( page, event );

		await expect( session( page, 'Pottery workshop' ) ).toBeVisible();
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth > window.innerWidth
		);
		expect( overflow ).toBe( false );
	} );
} );
