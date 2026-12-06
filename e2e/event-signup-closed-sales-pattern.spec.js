import { test, expect } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import {
	closeContexts,
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	runTeardown,
} from './support/event-fixtures.js';

/**
 * Event Signup block: an editor-chosen synced pattern replaces the standard
 * closed-sales notice once online sales have ended (#2621).
 *
 * With sales already closed, the page is published with pattern A, then
 * switched to pattern B, then cleared back to the standard notice. After
 * each save, a logged-out visitor reloads the public page. The selection is
 * also checked after reopening the editor. Fallbacks for unavailable
 * patterns and the other sale states are covered by ClosedSalesPatternTest
 * and the ticket's WP-CLI checks.
 */

const STANDARD_NOTICE = 'Online ticket sales for this event have closed.';
const PATTERN_A_TEXT = 'E2E closed sales pattern A: join the waitlist.';
const PATTERN_B_TEXT = 'E2E closed sales pattern B: tickets at the door.';

const fixtures = eventFixtures();
const visitorContexts = [];

const paragraph = (text) =>
	`<!-- wp:paragraph -->\n<p>${text}</p>\n<!-- /wp:paragraph -->`;

/**
 * Create a published synced pattern and record it for cleanup.
 *
 * @param {import('@playwright/test').Page} page  Admin page.
 * @param {string}                          title Pattern title.
 * @param {string}                          text  Paragraph text.
 * @return {Promise<Object>} The pattern record.
 */
async function createSyncedPattern(page, title, text) {
	const pattern = await apiFetch(page, {
		path: '/wp/v2/blocks',
		method: 'POST',
		data: { title, status: 'publish', content: paragraph(text) },
	});
	fixtures.post(pattern.id);
	return pattern;
}

test.describe('Event Signup — closed sales pattern', () => {
	let adminContext;
	let adminPage;

	test.beforeAll(async ({ browser }) => {
		({ context: adminContext, page: adminPage } =
			await openAdminPage(browser));
	});

	test.afterAll(() =>
		runTeardown([
			['close visitor contexts', () => closeContexts(visitorContexts)],
			['remove fixtures', () => fixtures.remove()],
			['close admin context', () => adminContext?.close()],
		])
	);

	test('editors select, switch and clear the pattern visitors see after sales close', async ({
		browser,
	}) => {
		test.setTimeout(180_000);
		const suffix = Date.now();

		const { eventDate } = await createLinkedEvent(adminPage, fixtures, {
			title: `Closed sales pattern e2e ${suffix}`,
			date: {
				title: 'Closed sales pattern e2e',
				start_date: '2036-01-01',
				start_time: '10:00:00',
				end_date: '2036-01-01',
				end_time: '12:00:00',
			},
		});
		await apiFetch(adminPage, {
			path: `/fair-events/v1/event-dates/${eventDate.id}/tickets`,
			method: 'PUT',
			data: {
				ticket_types: [
					{
						name: 'Regular',
						recurrence_scope: 'single_instance',
						capacity: null,
						minimum_activities: 0,
						disable_at: null,
						group_ids: [],
					},
				],
				sale_periods: [
					{
						name: 'Ended',
						sale_start: '2020-01-01 00:00:00',
						sale_end: '2020-02-01 00:00:00',
					},
				],
				prices: [
					{ ticket_type_index: 0, sale_period_index: 0, price: 0 },
				],
				settings: {},
			},
		});

		const patternA = await createSyncedPattern(
			adminPage,
			`Closed sales A ${suffix}`,
			PATTERN_A_TEXT
		);
		const patternB = await createSyncedPattern(
			adminPage,
			`Closed sales B ${suffix}`,
			PATTERN_B_TEXT
		);
		const signupPage = await createSignupPage(
			adminPage,
			fixtures,
			`Closed sales pattern page ${suffix}`,
			eventDate.id
		);

		const visitorContext = await browser.newContext();
		visitorContexts.push(visitorContext);
		const visitorPage = await visitorContext.newPage();
		const signupBlock = visitorPage.locator(
			'.wp-block-fair-events-event-signup'
		);

		// Before any selection: the standard notice.
		await visitorPage.goto(`/?page_id=${signupPage.id}`);
		await expect(signupBlock).toContainText(STANDARD_NOTICE);

		const openPatternSelect = async () => {
			await adminPage.goto(
				`/wp-admin/post.php?post=${signupPage.id}&action=edit`
			);
			await adminPage.waitForFunction(
				() =>
					window.wp?.data?.select('core/block-editor')?.getBlocks()
						?.length > 0
			);
			await adminPage.evaluate(() => {
				const { dispatch, select } = window.wp.data;
				dispatch('core/preferences').set(
					'core/edit-post',
					'welcomeGuide',
					false
				);
				const block = select('core/block-editor')
					.getBlocks()
					.find(({ name }) => name === 'fair-events/event-signup');
				dispatch('core/block-editor').selectBlock(block.clientId);
				dispatch('core/edit-post').openGeneralSidebar(
					'edit-post/block'
				);
			});
			const select = adminPage.getByRole('combobox', {
				name: 'Closed sales pattern',
			});
			// Options arrive once the pattern list resolves.
			await expect(
				select.locator(`option[value="${patternB.id}"]`)
			).toHaveCount(1);
			return select;
		};

		const selectAndSave = async (select, value, expectedRaw) => {
			await select.selectOption(String(value));
			await adminPage.evaluate(() =>
				window.wp.data.dispatch('core/editor').savePost()
			);
			await adminPage.waitForFunction(
				() =>
					!window.wp.data.select('core/editor').isSavingPost() &&
					!window.wp.data.select('core/editor').isEditedPostDirty()
			);
			const saved = await apiFetch(adminPage, {
				path: `/wp/v2/pages/${signupPage.id}?context=edit`,
			});
			expectedRaw(saved.content.raw);
		};

		// Select A and publish: visitors see A in the block's place.
		let select = await openPatternSelect();
		await expect(select).toHaveValue('0');
		await selectAndSave(select, patternA.id, (raw) =>
			expect(raw).toContain(`"closedSalesPatternId":${patternA.id}`)
		);
		await visitorPage.reload();
		await expect(signupBlock).toContainText(PATTERN_A_TEXT);
		await expect(signupBlock).not.toContainText(STANDARD_NOTICE);

		// Reopen: A persisted. Switch to B: B replaces A.
		select = await openPatternSelect();
		await expect(select).toHaveValue(String(patternA.id));
		await selectAndSave(select, patternB.id, (raw) =>
			expect(raw).toContain(`"closedSalesPatternId":${patternB.id}`)
		);
		await visitorPage.reload();
		await expect(signupBlock).toContainText(PATTERN_B_TEXT);
		await expect(signupBlock).not.toContainText(PATTERN_A_TEXT);

		// Reopen: B persisted. Clear: the standard notice returns.
		select = await openPatternSelect();
		await expect(select).toHaveValue(String(patternB.id));
		await selectAndSave(select, 0, (raw) =>
			expect(raw).not.toContain('closedSalesPatternId')
		);
		await visitorPage.reload();
		await expect(signupBlock).toContainText(STANDARD_NOTICE);
		await expect(signupBlock).not.toContainText(PATTERN_B_TEXT);

		select = await openPatternSelect();
		await expect(select).toHaveValue('0');
	});
});
