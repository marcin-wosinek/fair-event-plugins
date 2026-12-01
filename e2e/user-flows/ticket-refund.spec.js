/**
 * E2E: an organizer refunds one ticket from Manage Event (#2469).
 *
 * A visitor pays for two tickets through the Mollie double. In the List, the
 * organizer opens Refund ticket on the first one: the dialog names the
 * holder, the amount, the original payment and what happens to admission.
 * After confirming, the ticket shows Refund pending and has no Refund action,
 * while its sibling keeps its own. When Mollie reports the refund completed,
 * Check refund status says so and the refunded ticket leaves the List; the
 * sibling stays, and Finance's purchase attempt history lists the refund next to the
 * original charge. A refund Mollie reports failed lifts the hold: the ticket
 * can be refunded again.
 *
 * The connection's refund scopes and Mollie's refund outcomes are steered
 * through fair-e2e/v1/ticket-refunds (e2e/mu-plugins/fair-e2e-ticket-refunds.php).
 */

import { test, expect } from '../support/fixtures.js';
import { ADMIN_PASSWORD, ADMIN_USER, loginAsAdmin } from '../support/wp-cli.js';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from(`${ADMIN_USER}:${ADMIN_PASSWORD}`).toString('base64'),
};

test.describe('Refund one ticket from Manage Event', () => {
	test.beforeEach(async ({ request }) => {
		const res = await request.post('/wp-json/fair-e2e/v1/ticket-refunds', {
			headers: adminHeaders,
			data: { reset: true, scopes: 'granted', status: 'pending' },
		});
		expect(res.ok()).toBeTruthy();
	});

	test.afterEach(async ({ request }) => {
		await request.post('/wp-json/fair-e2e/v1/ticket-refunds', {
			headers: adminHeaders,
			data: { reset: true },
		});
	});

	// A paid two-ticket purchase, confirmed through the Mollie double.
	async function buyTwoTickets(
		{ playwright, baseURL, request },
		event,
		name
	) {
		const visitor = await playwright.request.newContext({ baseURL });
		const response = await visitor.post(
			'/wp-json/fair-events/v1/get-tickets',
			{
				data: {
					event_date_id: event.eventDateId,
					ticket_type_id: event.ticketTypeId,
					name,
					email: `refund-${Date.now()}@example.test`,
					quantity: 2,
					_honeypot: '',
				},
			}
		);
		const body = await response.json();
		await visitor.dispose();
		expect(response.ok(), JSON.stringify(body)).toBeTruthy();

		const synced = await request.post(
			`/wp-json/fair-payments-connector/v1/transactions/${body.transaction_id}/sync-mollie`,
			{ headers: adminHeaders }
		);
		expect(synced.ok()).toBeTruthy();
	}

	async function steer(request, data) {
		const res = await request.post('/wp-json/fair-e2e/v1/ticket-refunds', {
			headers: adminHeaders,
			data,
		});
		expect(res.ok()).toBeTruthy();
	}

	const ticketRows = (page) => page.locator('tr.fair-events-signups__ticket');

	test('a refund holds the ticket until it completes, leaving its sibling usable', async ({
		page,
		playwright,
		baseURL,
		request,
		seedEvent,
	}) => {
		const event = seedEvent('paid', { price: 15 });
		await buyTwoTickets(
			{ playwright, baseURL, request },
			event,
			'Rita Refund'
		);

		await loginAsAdmin(page);
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${event.eventDateId}&tab=list`
		);
		await expect(ticketRows(page)).toHaveCount(2);
		const [first, sibling] = [
			ticketRows(page).nth(0),
			ticketRows(page).nth(1),
		];

		await first.getByRole('button', { name: /^Refund Ticket 1/ }).click();
		const dialog = page.getByRole('dialog', { name: /^Refund Ticket 1/ });
		await expect(dialog).toContainText('Held by Rita Refund.');
		await expect(dialog).toContainText('€15.00');
		await expect(dialog).toContainText('€30.00');
		await expect(dialog).toContainText('(test payment)');
		await expect(dialog).toContainText(
			'Other tickets of this purchase aren’t affected.'
		);
		await dialog.getByRole('button', { name: 'Refund ticket' }).click();

		await expect(dialog).toBeHidden();
		await expect(page.locator('.components-notice').first()).toContainText(
			'Refund pending for Ticket 1'
		);
		await expect(first).toContainText('Refund pending');
		await expect(first).toContainText(
			'Can’t be checked in until Mollie confirms.'
		);
		await expect(
			first.getByRole('button', { name: /^Refund Ticket/ })
		).toHaveCount(0);
		await expect(
			sibling.getByRole('button', { name: /^Refund Ticket 2/ })
		).toBeVisible();

		await steer(request, { status: 'refunded' });
		await first
			.getByRole('button', { name: 'Check refund status' })
			.click();
		await expect(page.locator('.components-notice').first()).toContainText(
			'was refunded'
		);
		// The refunded ticket no longer admits anyone; its sibling does.
		await expect(ticketRows(page)).toHaveCount(1);
		await expect(ticketRows(page).first()).toContainText('Confirmed');

		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${event.eventDateId}&tab=finance`
		);
		await page.getByRole('button', { name: 'Purchase attempt history' }).click();
		const refundRow = page.locator(
			'tr.fair-events-purchase-payments__refund'
		);
		await expect(refundRow).toHaveCount(1);
		await expect(refundRow).toContainText('Refunded');
		await expect(refundRow).toContainText('−€15.00');
		await expect(
			page.getByRole('row', { name: /Rita Refund.*Tickets/ })
		).toContainText('€30.00');
	});

	test('a failed refund lifts the hold so the ticket can be refunded again', async ({
		page,
		playwright,
		baseURL,
		request,
		seedEvent,
	}) => {
		const event = seedEvent('paid', { price: 15 });
		await buyTwoTickets(
			{ playwright, baseURL, request },
			event,
			'Fay Failed'
		);

		await loginAsAdmin(page);
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${event.eventDateId}&tab=list`
		);
		const first = ticketRows(page).nth(0);
		await first.getByRole('button', { name: /^Refund Ticket 1/ }).click();
		const dialog = page.getByRole('dialog', { name: /^Refund Ticket 1/ });
		await dialog.getByRole('button', { name: 'Refund ticket' }).click();
		await expect(first).toContainText('Refund pending');

		await steer(request, { status: 'failed' });
		await first
			.getByRole('button', { name: 'Check refund status' })
			.click();

		await expect(page.locator('.components-notice').first()).toContainText(
			'Refund failed'
		);
		await expect(first).toContainText('Refund failed');
		await expect(first).toContainText('Nothing was refunded.');
		await expect(
			first.getByRole('button', { name: /^Refund Ticket 1/ })
		).toBeVisible();
		await expect(ticketRows(page)).toHaveCount(2);
	});
});
