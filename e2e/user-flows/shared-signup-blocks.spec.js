/**
 * E2E: site-wide Event Signup blocks (#2577).
 *
 * An administrator configures a paragraph and a required phone question once,
 * in Fair Events → Settings → Event Signup. Both appear first in an event's
 * form saved before the configuration (which keeps its own phone question)
 * and in an event created after it. The shared phone question is enforced in
 * the browser, its normalized answer is stored with the signup under the
 * shared key next to the event's own answer, an optional shared question can
 * be left blank, and removing the shared blocks takes them off the forms
 * while earlier answers stay.
 */

import { test, expect } from '@playwright/test';
import { loginAsAdmin, runScript, wpCli } from '../support/wp-cli.js';

const OPTION = 'fair_events_shared_signup_blocks';
// The shared question is keyed `mobile`, like the existing event's own
// phone question; it answers under its effective key.
const SHARED_KEY = 'shared_mobile';
const SHARED_TEXT = 'Your mobile';
const INTRO = 'Please share a phone number for last-minute changes.';

/**
 * Answers stored for an event date's signups.
 *
 * @param {number} eventDateId Event date ID.
 * @return {Array<Object>} Submissions, each with `answers`.
 */
function storedSubmissions(eventDateId) {
	return runScript(
		'shared-signup-answers.php',
		'E2E_SHARED_ANSWERS',
		String(eventDateId)
	).submissions;
}

/**
 * Signups stored for an event date.
 *
 * @param {number} eventDateId Event date ID.
 * @return {Array<Object>} Signup rows.
 */
function storedSignups(eventDateId) {
	return runScript(
		'get-tickets-state.php',
		'E2E_GT_STATE',
		String(eventDateId)
	).signups;
}

/**
 * Open the block inserter of the Settings editor and insert a block.
 *
 * @param {import('@playwright/test').Page} page   Admin page.
 * @param {string}                          search Inserter search term.
 * @param {RegExp|string}                   name   Block title to pick.
 */
async function insertBlock(page, search, name) {
	await page
		.locator(
			'.fair-events-shared-signup-editor .block-editor-button-block-appender'
		)
		.last()
		.click();
	await page.getByRole('searchbox', { name: 'Search' }).fill(search);
	await page
		.locator('.block-editor-block-types-list__item')
		.filter({ hasText: name })
		.first()
		.click();
}

/**
 * Fill and submit a signup form as a visitor.
 *
 * @param {import('@playwright/test').Locator} form   The signup form.
 * @param {string}                             email  Visitor email.
 * @param {Object}                             phones Phone values by question key.
 */
async function fillSignup(form, email, phones) {
	await form.locator('input[name="name"]').fill('Shared Blocks Visitor');
	await form.locator('input[name="email"]').fill(email);
	for (const [key, value] of Object.entries(phones)) {
		await form
			.locator(`[data-question-key="${key}"] input[type="tel"]`)
			.fill(value);
	}
}

test.describe.serial('site-wide Event Signup blocks', () => {
	let existingEvent;
	let newEvent;

	test.beforeAll(() => {
		wpCli(`option delete ${OPTION}`, { allowFailure: true });
		// Saved before the configuration, with its own phone question.
		existingEvent = runScript(
			'seed-event.php',
			'E2E_SEED',
			`free '${JSON.stringify({ block: 'unified-with-phone' })}'`
		);
	});

	test.afterAll(() => {
		wpCli(`option delete ${OPTION}`, { allowFailure: true });
		for (const event of [existingEvent, newEvent].filter(Boolean)) {
			runScript(
				'cleanup-event.php',
				'E2E_CLEANUP',
				`${event.eventId} ${event.eventDateId} ${event.venueId || 0}`
			);
		}
	});

	test('an administrator configures a paragraph and a required phone question', async ({
		page,
	}) => {
		await loginAsAdmin(page);
		await page.goto(
			'/wp-admin/admin.php?page=fair-events-settings&tab=event-signup'
		);

		await insertBlock(page, 'phone', 'Phone');
		await page.keyboard.type(SHARED_TEXT);
		await page.getByLabel('Question key').fill('mobile');
		await page.getByLabel('Required').check();
		await insertBlock(page, 'paragraph', /^Paragraph$/);
		await page.keyboard.type(INTRO);

		// Reorder: the paragraph goes above the question.
		const blockTools = page.getByRole('toolbar', { name: 'Block tools' });
		await blockTools.getByRole('button', { name: 'Move up' }).click();
		const canvasBlocks = page.locator(
			'.fair-events-shared-signup-blocks-root > [data-type]'
		);
		await expect(canvasBlocks.first()).toHaveAttribute(
			'data-type',
			'core/paragraph'
		);

		await expect(
			page.locator('.fair-events-shared-signup-status', {
				hasText: 'You have unsaved changes.',
			})
		).toBeVisible();
		await page
			.getByRole('button', { name: 'Save shared signup blocks' })
			.click();
		await expect(
			page.locator('.components-notice', {
				hasText: 'Shared signup blocks saved.',
			})
		).toBeVisible();

		// The saved configuration comes back on reload.
		await page.reload();
		await expect(
			page.locator('.fair-events-shared-signup-status', {
				hasText: 'No unsaved changes.',
			})
		).toBeVisible();
		const canvas = page.locator(
			'.fair-events-shared-signup-editor__canvas'
		);
		await expect(canvas).toContainText(INTRO);
		await expect(canvas.getByText(SHARED_TEXT)).toBeVisible();
	});

	test('both blocks come first in an existing and a newly created event', async ({
		page,
	}) => {
		newEvent = runScript('seed-event.php', 'E2E_SEED', 'free');

		for (const event of [existingEvent, newEvent]) {
			await page.goto(event.pageUrl);
			const form = page.locator('.fair-events-get-tickets-form');
			const intro = form.getByText(INTRO);
			const shared = form.locator(`[data-question-key="${SHARED_KEY}"]`);
			await expect(intro).toBeVisible();
			await expect(shared).toBeVisible();
			await expect(shared).toContainText(SHARED_TEXT);

			// Configured order: the paragraph, then the phone question.
			const introBox = await intro.boundingBox();
			const sharedBox = await shared.boundingBox();
			expect(introBox.y).toBeLessThan(sharedBox.y);
		}

		// The existing event's own question stays, after the shared blocks.
		await page.goto(existingEvent.pageUrl);
		const form = page.locator('.fair-events-get-tickets-form');
		const own = form.locator('[data-question-key="mobile"]');
		await expect(own).toBeVisible();
		const sharedBox = await form
			.locator(`[data-question-key="${SHARED_KEY}"]`)
			.boundingBox();
		expect(sharedBox.y).toBeLessThan((await own.boundingBox()).y);
	});

	test('a required shared phone blocks empty and malformed values and stores a valid one', async ({
		page,
	}) => {
		const email = `shared.blocks.${Date.now()}@example.test`;
		await page.goto(existingEvent.pageUrl);
		const form = page.locator('.fair-events-get-tickets-form');
		const sharedInput = form.locator(
			`[data-question-key="${SHARED_KEY}"] input[type="tel"]`
		);

		await fillSignup(form, email, { mobile: '+49 170 123 45 67' });
		await form.locator('.form-button').click();
		await expect(sharedInput).toHaveJSProperty(
			'validity.valueMissing',
			true
		);

		await sharedInput.fill('12345');
		await form.locator('.form-button').click();
		await expect(sharedInput).toHaveJSProperty(
			'validity.patternMismatch',
			true
		);
		expect(storedSignups(existingEvent.eventDateId)).toHaveLength(0);

		await sharedInput.fill('+34 612 34 56 78');
		await form.locator('.form-button').click();
		await expect(
			page.getByText('You have successfully registered', {
				exact: false,
			})
		).toBeVisible();

		const [submission] = storedSubmissions(existingEvent.eventDateId);
		const answers = Object.fromEntries(
			submission.answers.map((a) => [a.question_key, a.answer_value])
		);
		// Both phone answers survive, each under its own key, normalized.
		expect(answers[SHARED_KEY]).toBe('+34612345678');
		expect(answers.mobile).toBe('+491701234567');
	});

	test('an optional shared phone can be left blank', async ({ page }) => {
		wpCli(
			`option update ${OPTION} '<!-- wp:fair-form/fair-form-phone {"questionText":"Your mobile","questionKey":"mobile"} /-->'`
		);

		await page.goto(newEvent.pageUrl);
		const form = page.locator('.fair-events-get-tickets-form');
		await expect(
			form.locator(`[data-question-key="${SHARED_KEY}"]`)
		).toHaveAttribute('data-required', '0');
		await fillSignup(
			form,
			`shared.optional.${Date.now()}@example.test`,
			{}
		);
		await form.locator('.form-button').click();
		await expect(
			page.getByText('You have successfully registered', {
				exact: false,
			})
		).toBeVisible();
	});

	test('a form whose own key matches a shared effective key cannot submit', async ({
		page,
	}) => {
		const clash = runScript(
			'seed-event.php',
			'E2E_SEED',
			`free '${JSON.stringify({ block: 'unified-with-shared-prefix-key' })}'`
		);
		try {
			await page.goto(clash.pageUrl);
			const form = page.locator('.fair-events-get-tickets-form');
			await expect(
				form.locator('.fair-events-signup-question-key-conflict')
			).toContainText(SHARED_KEY);
			await fillSignup(
				form,
				`shared.clash.${Date.now()}@example.test`,
				{}
			);
			// Still unavailable once the viewer context has settled.
			await page.waitForLoadState('networkidle');
			await expect(form.locator('.form-button')).toBeDisabled();
			await form.locator('.form-button').click({ force: true });
			expect(storedSignups(clash.eventDateId)).toHaveLength(0);
		} finally {
			runScript(
				'cleanup-event.php',
				'E2E_CLEANUP',
				`${clash.eventId} ${clash.eventDateId} 0`
			);
		}
	});

	test('removing the shared blocks takes them off the forms and keeps past answers', async ({
		page,
	}) => {
		await loginAsAdmin(page);
		await page.goto(
			'/wp-admin/admin.php?page=fair-events-settings&tab=event-signup'
		);
		await expect(
			page.locator('.fair-events-shared-signup-status', {
				hasText: 'No unsaved changes.',
			})
		).toBeVisible();
		// Delete the only shared block (the optional phone question).
		await page
			.locator(
				'.fair-events-shared-signup-editor [data-type="fair-form/fair-form-phone"]'
			)
			.click();
		await page
			.getByRole('toolbar', { name: 'Block tools' })
			.getByRole('button', { name: 'Options' })
			.click();
		await page.getByRole('menuitem', { name: /^Delete/ }).click();
		await expect(
			page.locator(
				'.fair-events-shared-signup-editor [data-type="fair-form/fair-form-phone"]'
			)
		).toHaveCount(0);
		await page
			.getByRole('button', { name: 'Save shared signup blocks' })
			.click();
		await expect(
			page.locator('.components-notice', {
				hasText: 'Shared signup blocks saved.',
			})
		).toBeVisible();
		expect(
			wpCli(`option get ${OPTION}`, { allowFailure: true })
		).not.toContain('fair-form');

		await page.goto(existingEvent.pageUrl);
		const form = page.locator('.fair-events-get-tickets-form');
		await expect(
			form.locator('[data-question-key="mobile"]')
		).toBeVisible();
		await expect(
			form.locator(`[data-question-key="${SHARED_KEY}"]`)
		).toHaveCount(0);

		const [submission] = storedSubmissions(existingEvent.eventDateId);
		expect(submission.answers.map((a) => a.question_key)).toContain(
			SHARED_KEY
		);
	});
});
