/**
 * E2E: an organizer refunds one ticket from Manage Event (#2469).
 *
 * A visitor pays for two tickets through the Mollie double. In the List, the
 * organizer opens Refund ticket on the first one: the dialog names the
 * holder, the amount, the original payment and what happens to admission.
 * After confirming, the ticket shows Refund pending and has no Refund action,
 * while its sibling keeps its own. When Mollie reports the refund completed,
 * Check refund status says so and the ticket stays on the List, because a
 * refund only returns money (#2929). Cancel ticket on its detail page takes
 * it off; the sibling stays, and Finance's purchase attempt history lists the refund next to the
 * original charge. A refund Mollie reports failed lifts the hold: the ticket
 * can be refunded again.
 *
 * With Fair Payments Connector deactivated (#2739) the same purchase, refund
 * and purchase history work, without links to the Connector's pages.
 *
 * The connection's refund scopes and Mollie's refund outcomes are steered
 * through fair-e2e/v1/ticket-refunds (e2e/mu-plugins/fair-e2e-ticket-refunds.php).
 */

import { test, expect } from '../support/fixtures.js';
import {
	notify,
	setConnector,
	storedTransactions,
} from '../support/standalone-payments.js';
import { loginAsAdmin } from '../support/wp-cli.js';
import {
	resetRefundDoubleAround,
	steer,
} from '../support/ticket-refund-double.js';

test.describe( 'Refund one ticket from Manage Event', () => {
	resetRefundDoubleAround( test );
	// A paid two-ticket purchase, confirmed by Mollie's notification.
	async function buyTwoTickets(
		{ playwright, baseURL, request },
		event,
		name
	) {
		const visitor = await playwright.request.newContext( { baseURL } );
		const response = await visitor.post(
			'/wp-json/fair-events/v1/get-tickets',
			{
				data: {
					event_date_id: event.eventDateId,
					ticket_type_id: event.ticketTypeId,
					name,
					email: `refund-${ Date.now() }@example.test`,
					quantity: 2,
					_honeypot: '',
				},
			}
		);
		const body = await response.json();
		await visitor.dispose();
		expect( response.ok(), JSON.stringify( body ) ).toBeTruthy();

		const [ { mollie_payment_id: paymentId } ] = await storedTransactions( [
			body.transaction_id,
		] );
		expect( ( await notify( request, paymentId ) ).status() ).toBe( 200 );
	}

	const ticketRows = ( page ) =>
		page.locator( 'tr.fair-events-signups__ticket' );

	// Open a listed ticket, cancel it there and return to the List.
	async function cancelFromDetail( page, row ) {
		await row.getByRole( 'button', { name: /^View Ticket/ } ).click();
		await expect(
			page.getByText( 'This ticket was refunded.' )
		).toBeVisible();
		await page.getByRole( 'button', { name: 'Cancel ticket' } ).click();
		const dialog = page.getByRole( 'dialog', { name: /^Cancel ticket / } );
		await expect( dialog ).toContainText( 'It was refunded already.' );
		await dialog.getByRole( 'button', { name: 'Cancel ticket' } ).click();
		await expect( dialog ).toBeHidden();
		await expect(
			page.locator( '.components-notice' ).first()
		).toContainText( 'was cancelled' );
		await page.getByRole( 'button', { name: '← Back to List' } ).click();
	}

	test( 'a refund returns the money, and cancelling the ticket releases it, leaving its sibling usable', async ( {
		page,
		playwright,
		baseURL,
		request,
		seedEvent,
	} ) => {
		const event = seedEvent( 'paid', { price: 15 } );
		await buyTwoTickets(
			{ playwright, baseURL, request },
			event,
			'Rita Refund'
		);

		await loginAsAdmin( page );
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.eventDateId }&tab=list`
		);
		await expect( ticketRows( page ) ).toHaveCount( 2 );
		const [ first, sibling ] = [
			ticketRows( page ).nth( 0 ),
			ticketRows( page ).nth( 1 ),
		];

		await first.getByRole( 'button', { name: /^Refund Ticket 1/ } ).click();
		const dialog = page.getByRole( 'dialog', { name: /^Refund Ticket 1/ } );
		await expect( dialog ).toContainText( 'Held by Rita Refund.' );
		await expect( dialog ).toContainText( '€15.00' );
		await expect( dialog ).toContainText( '€30.00' );
		await expect( dialog ).toContainText( '(test payment)' );
		await expect( dialog ).toContainText(
			'Other tickets of this purchase aren’t affected.'
		);
		await dialog.getByRole( 'button', { name: 'Refund ticket' } ).click();

		await expect( dialog ).toBeHidden();
		await expect(
			page.locator( '.components-notice' ).first()
		).toContainText( 'Refund pending for Ticket 1' );
		await expect( first ).toContainText( 'Refund pending' );
		await expect( first ).toContainText(
			'Can’t be checked in until Mollie confirms.'
		);
		await expect(
			first.getByRole( 'button', { name: /^Refund Ticket/ } )
		).toHaveCount( 0 );
		await expect(
			sibling.getByRole( 'button', { name: /^Refund Ticket 2/ } )
		).toBeVisible();

		await steer( request, { status: 'refunded' } );
		await first
			.getByRole( 'button', { name: 'Check refund status' } )
			.click();
		await expect(
			page.locator( '.components-notice' ).first()
		).toContainText( 'was refunded' );
		// A refund only returns money: both tickets stay on the List.
		await expect( ticketRows( page ) ).toHaveCount( 2 );
		await expect( first ).toContainText(
			'Still admits its holder until you cancel the ticket.'
		);

		// Cancelling the ticket is what takes it off.
		await cancelFromDetail( page, first );
		await expect( ticketRows( page ) ).toHaveCount( 1 );
		await expect( ticketRows( page ).first() ).toContainText( 'Confirmed' );

		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.eventDateId }&tab=finance`
		);
		await page
			.getByRole( 'button', { name: 'Purchase attempt history' } )
			.click();
		const refundRow = page.locator(
			'tr.fair-events-purchase-payments__refund'
		);
		await expect( refundRow ).toHaveCount( 1 );
		await expect( refundRow ).toContainText( 'Refunded' );
		await expect( refundRow ).toContainText( '−€15.00' );
		await expect(
			page.getByRole( 'row', { name: /Rita Refund.*Tickets/ } )
		).toContainText( '€30.00' );
	} );

	test( 'a failed refund lifts the hold so the ticket can be refunded again', async ( {
		page,
		playwright,
		baseURL,
		request,
		seedEvent,
	} ) => {
		const event = seedEvent( 'paid', { price: 15 } );
		await buyTwoTickets(
			{ playwright, baseURL, request },
			event,
			'Fay Failed'
		);

		await loginAsAdmin( page );
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.eventDateId }&tab=list`
		);
		const first = ticketRows( page ).nth( 0 );
		await first.getByRole( 'button', { name: /^Refund Ticket 1/ } ).click();
		const dialog = page.getByRole( 'dialog', { name: /^Refund Ticket 1/ } );
		await dialog.getByRole( 'button', { name: 'Refund ticket' } ).click();
		await expect( first ).toContainText( 'Refund pending' );

		await steer( request, { status: 'failed' } );
		await first
			.getByRole( 'button', { name: 'Check refund status' } )
			.click();

		await expect(
			page.locator( '.components-notice' ).first()
		).toContainText( 'Refund failed' );
		await expect( first ).toContainText( 'Refund failed' );
		await expect( first ).toContainText( 'Nothing was refunded.' );
		await expect(
			first.getByRole( 'button', { name: /^Refund Ticket 1/ } )
		).toBeVisible();
		await expect( ticketRows( page ) ).toHaveCount( 2 );
	} );

	test.describe( 'without Fair Payments Connector', () => {
		test.beforeAll( () => setConnector( false ) );
		test.afterAll( () => setConnector( true ) );

		test( 'a ticket is sold, refunded and listed in the purchase history', async ( {
			page,
			playwright,
			baseURL,
			request,
			seedEvent,
		} ) => {
			const event = seedEvent( 'paid', { price: 15 } );
			await buyTwoTickets(
				{ playwright, baseURL, request },
				event,
				'Stan Standalone'
			);

			await loginAsAdmin( page );
			await page.goto(
				`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ event.eventDateId }&tab=list`
			);
			await expect( ticketRows( page ) ).toHaveCount( 2 );
			const first = ticketRows( page ).nth( 0 );
			await first
				.getByRole( 'button', { name: /^Refund Ticket 1/ } )
				.click();
			const dialog = page.getByRole( 'dialog', {
				name: /^Refund Ticket 1/,
			} );
			await expect( dialog ).toContainText( '€15.00' );
			await expect( dialog ).toContainText( '(test payment)' );
			await dialog
				.getByRole( 'button', { name: 'Refund ticket' } )
				.click();
			await expect( first ).toContainText( 'Refund pending' );

			await steer( request, { status: 'refunded' } );
			await first
				.getByRole( 'button', { name: 'Check refund status' } )
				.click();
			await expect( first ).toContainText( 'Still admits its holder' );
			await cancelFromDetail( page, first );
			await expect( ticketRows( page ) ).toHaveCount( 1 );

			await page.getByRole( 'tab', { name: 'Finance' } ).click();
			await expect(
				page.getByRole( 'button', { name: 'Online payments' } )
			).toHaveCount( 0 );
			await page
				.getByRole( 'button', { name: 'Purchase attempt history' } )
				.click();
			const refundRow = page.locator(
				'tr.fair-events-purchase-payments__refund'
			);
			await expect( refundRow ).toContainText( 'Refunded' );
			await expect( refundRow ).toContainText( '−€15.00' );
			await expect(
				page.getByRole( 'row', { name: /Stan Standalone.*Tickets/ } )
			).toContainText( '€30.00' );
			await expect(
				page.locator( 'a[href*="fair-payments-connector"]' )
			).toHaveCount( 0 );
		} );
	} );
} );
