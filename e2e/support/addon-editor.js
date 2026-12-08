/**
 * The Prices tab's add-on editor, shared by the Manage Event add-on specs.
 */
import { expect } from '@playwright/test';

/**
 * Open an event date's Prices tab and expand its Add-ons panel, which
 * starts collapsed.
 *
 * @param {import('@playwright/test').Page} page        Admin page.
 * @param {number}                          eventDateId Event date.
 */
export async function openAddonEditor( page, eventDateId ) {
	await page.goto(
		`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=prices`
	);
	await page.getByRole( 'button', { name: 'Add-ons', exact: true } ).click();
	await expect(
		page.getByPlaceholder( 'Add-on name' ).first()
	).toBeVisible();
}

/**
 * The add-on names in the editor, in order.
 *
 * @param {import('@playwright/test').Page} page Admin page.
 * @return {Promise<string[]>} Names.
 */
export function addonEditorNames( page ) {
	return page
		.getByPlaceholder( 'Add-on name' )
		.evaluateAll( ( inputs ) => inputs.map( ( input ) => input.value ) );
}
