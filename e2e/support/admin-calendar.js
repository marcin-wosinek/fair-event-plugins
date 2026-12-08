/**
 * Shared helpers for the admin calendar E2E specs: `wp.apiFetch`
 * calls, URL parameters, and category/event-date fixtures with cleanup.
 */
import { timingFields } from './event-timing.js';
import { loginAsAdmin } from './wp-cli.js';
import { apiFetch } from './wp-admin.js';

export { apiFetch };

export const CALENDAR_PATH = '/wp-admin/admin.php?page=fair-events-calendar';

/**
 * Log in and open the calendar so `wp.apiFetch` is available.
 *
 * @param {import('@playwright/test').Page} page Page.
 */
export async function openCalendar( page ) {
	await loginAsAdmin( page );
	await page.goto( CALENDAR_PATH );
	await page.waitForFunction( () => window.wp?.apiFetch );
}

export function searchParam( page, name ) {
	return new URL( page.url() ).searchParams.get( name );
}

/**
 * Fixture tracker: create categories and event dates, then delete them all.
 *
 * @param {import('@playwright/test').Page} page Page with `wp.apiFetch`.
 * @return {Object} createCategory, createEventDate and cleanup.
 */
export function calendarFixtures( page ) {
	const categories = [];
	const eventDates = [];

	return {
		async createCategory( name ) {
			const category = await apiFetch( page, {
				path: '/wp/v2/categories',
				method: 'POST',
				data: { name },
			} );
			categories.push( category );
			return category;
		},
		async createEventDate( title, start, end, categoryIds = [] ) {
			const eventDate = await apiFetch( page, {
				path: '/fair-events/v1/event-dates',
				method: 'POST',
				data: {
					title,
					...timingFields( start, end ),
					link_type: 'none',
					categories: categoryIds,
				},
			} );
			eventDates.push( eventDate );
			return eventDate;
		},
		async cleanup() {
			for ( const eventDate of eventDates ) {
				await apiFetch( page, {
					path: `/fair-events/v1/event-dates/${ eventDate.id }`,
					method: 'DELETE',
				} ).catch( () => {} );
			}
			for ( const category of categories ) {
				await apiFetch( page, {
					path: `/wp/v2/categories/${ category.id }?force=true`,
					method: 'DELETE',
				} ).catch( () => {} );
			}
		},
	};
}
