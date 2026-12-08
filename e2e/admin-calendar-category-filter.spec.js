import { test, expect } from '@playwright/test';
import {
	CALENDAR_PATH,
	apiFetch,
	calendarFixtures,
	openCalendar,
	searchParam,
} from './support/admin-calendar.js';

/**
 * Verifies the admin calendar's category filter (#1850): selecting and
 * clearing a category, keeping it through month navigation, restoring it from
 * the URL on reload and Back/Forward, the no-matches state, and that event
 * actions keep working on a filtered view. Also covers the empty-month
 * lookahead shortcut and Quick Add from an empty day (#2654).
 */

// A month far from any fixture data other specs create.
const MONTH = '2036-03';
const NEXT_MONTH = '2036-04';
// An empty December whose only matching event falls in the following March.
const EMPTY_MONTH = '2037-12';
const EVENT_MONTH = '2038-03';

test.describe( 'Admin calendar — category filter', () => {
	test( 'filters, keeps the selection through navigation, and restores it from the URL', async ( {
		page,
	} ) => {
		test.setTimeout( 90_000 );

		await openCalendar( page );

		const suffix = Date.now();
		const fixtures = calendarFixtures( page );

		try {
			const music = await fixtures.createCategory(
				`Music filter ${ suffix }`
			);
			const sports = await fixtures.createCategory(
				`Sports filter ${ suffix }`
			);
			const empty = await fixtures.createCategory(
				`Empty filter ${ suffix }`
			);

			const eventFixtures = [
				[ `Concert ${ suffix }`, '05', [ music.id ] ],
				[ `Match ${ suffix }`, '10', [ sports.id ] ],
				[ `Festival ${ suffix }`, '15', [ music.id, sports.id ] ],
				[ `Plain ${ suffix }`, '20', [] ],
				[ `April concert ${ suffix }`, '04', [ music.id ], NEXT_MONTH ],
			];
			for ( const [ title, day, categoryIds, month ] of eventFixtures ) {
				await fixtures.createEventDate(
					title,
					`${ month || MONTH }-${ day } 10:00:00`,
					`${ month || MONTH }-${ day } 12:00:00`,
					categoryIds
				);
			}

			const calendar = page.locator( '.fair-events-calendar-days' );
			const select = page.getByLabel( 'Category' );

			// Default view: All categories, every event.
			await page.goto( `${ CALENDAR_PATH }&month=${ MONTH }` );
			await expect( select ).toBeEnabled();
			await expect( select ).toHaveValue( '' );
			await expect( calendar ).toContainText( `Plain ${ suffix }` );
			await expect( calendar ).toContainText( `Match ${ suffix }` );

			// Selecting a category filters immediately and updates the URL.
			await select.selectOption( String( music.id ) );
			await expect( calendar ).toContainText( `Concert ${ suffix }` );
			await expect( calendar ).toContainText( `Festival ${ suffix }` );
			await expect( calendar ).not.toContainText( `Match ${ suffix }` );
			await expect( calendar ).not.toContainText( `Plain ${ suffix }` );
			expect( searchParam( page, 'category' ) ).toBe(
				String( music.id )
			);
			expect( searchParam( page, 'month' ) ).toBe( MONTH );

			// Existing event actions keep working on the filtered view.
			const concertLink = calendar.getByRole( 'link', {
				name: new RegExp( `Concert ${ suffix }` ),
			} );
			await expect( concertLink ).toHaveAttribute(
				'href',
				/page=fair-events-manage-event.*event_date_id=\d+/
			);

			// Next keeps the category.
			await page.getByRole( 'button', { name: 'Next' } ).click();
			await expect( calendar ).toContainText(
				`April concert ${ suffix }`
			);
			expect( searchParam( page, 'month' ) ).toBe( NEXT_MONTH );
			expect( searchParam( page, 'category' ) ).toBe(
				String( music.id )
			);

			// Back restores the previous month with the same category.
			await page.goBack();
			await expect( calendar ).toContainText( `Concert ${ suffix }` );
			expect( searchParam( page, 'month' ) ).toBe( MONTH );
			await expect( select ).toHaveValue( String( music.id ) );

			// Back again restores the unfiltered view in the same month.
			await page.goBack();
			await expect( select ).toHaveValue( '' );
			await expect( calendar ).toContainText( `Plain ${ suffix }` );

			// Forward re-applies the filter.
			await page.goForward();
			await expect( select ).toHaveValue( String( music.id ) );
			await expect( calendar ).not.toContainText( `Plain ${ suffix }` );

			// Reload restores both month and category.
			await page.reload();
			await expect( select ).toBeEnabled();
			await expect( select ).toHaveValue( String( music.id ) );
			await expect( calendar ).toContainText( `Festival ${ suffix }` );
			await expect( calendar ).not.toContainText( `Match ${ suffix }` );

			// A category without matches keeps the grid and says so.
			await select.selectOption( String( empty.id ) );
			await expect(
				page.getByText(
					`No events in "Empty filter ${ suffix }" are scheduled from March 1 through June 30.`
				)
			).toBeVisible();
			await expect(
				page.locator( '.fair-events-calendar-day' ).first()
			).toBeVisible();
			await expect(
				page.locator( '.fair-events-calendar-day' )
			).not.toHaveCount( 0 );

			// An empty day still opens the quick-add modal.
			await page
				.getByRole( 'button', { name: /^Add event on / } )
				.first()
				.click();
			await expect(
				page.getByRole( 'dialog', { name: 'Quick Add Event' } )
			).toBeVisible();
			await page.keyboard.press( 'Escape' );

			// Show all categories restores every event in the same month
			// and drops the URL parameter.
			await page
				.getByRole( 'button', { name: 'Show all categories' } )
				.click();
			await expect( calendar ).toContainText( `Plain ${ suffix }` );
			await expect( calendar ).toContainText( `Match ${ suffix }` );
			await expect( select ).toHaveValue( '' );
			expect( searchParam( page, 'category' ) ).toBeNull();
			expect( searchParam( page, 'month' ) ).toBe( MONTH );
			await expect(
				page.getByText( /No events in "Empty filter/ )
			).toHaveCount( 0 );

			// A deleted category in the URL falls back to All categories.
			await apiFetch( page, {
				path: `/wp/v2/categories/${ empty.id }?force=true`,
				method: 'DELETE',
			} );
			await page.goto(
				`${ CALENDAR_PATH }&month=${ MONTH }&category=${ empty.id }`
			);
			await expect( calendar ).toContainText( `Plain ${ suffix }` );
			await expect( select ).toHaveValue( '' );
			await expect
				.poll( () => searchParam( page, 'category' ) )
				.toBeNull();
			expect( searchParam( page, 'month' ) ).toBe( MONTH );
		} finally {
			// Already-deleted fixtures (the Empty category) are skipped.
			await fixtures.cleanup();
		}
	} );

	test( 'jumps to the next event month and opens Quick Add from an empty day', async ( {
		page,
	} ) => {
		test.setTimeout( 60_000 );

		await openCalendar( page );

		const suffix = Date.now();
		const fixtures = calendarFixtures( page );

		try {
			const category = await fixtures.createCategory(
				`Lookahead ${ suffix }`
			);
			await fixtures.createEventDate(
				`Spring show ${ suffix }`,
				`${ EVENT_MONTH }-17 10:00:00`,
				`${ EVENT_MONTH }-17 12:00:00`,
				[ category.id ]
			);

			await page.goto(
				`${ CALENDAR_PATH }&month=${ EMPTY_MONTH }&category=${ category.id }`
			);
			await expect(
				page.getByText(
					`No events in "Lookahead ${ suffix }" this month. The next event in "Lookahead ${ suffix }" is on March 17.`
				)
			).toBeVisible();

			// The shortcut keeps the category.
			await page
				.getByRole( 'button', { name: 'Go to March 2038' } )
				.click();
			await expect(
				page.locator( '.fair-events-calendar-days' )
			).toContainText( `Spring show ${ suffix }` );
			expect( searchParam( page, 'month' ) ).toBe( EVENT_MONTH );
			expect( searchParam( page, 'category' ) ).toBe(
				String( category.id )
			);

			// An empty March date opens Quick Add with that date.
			await page
				.getByRole( 'button', {
					name: /^Add event on .*March 9, 2038/,
				} )
				.click();
			const dialog = page.getByRole( 'dialog', {
				name: 'Quick Add Event',
			} );
			await expect( dialog ).toBeVisible();
			await expect( dialog.getByLabel( 'Start date' ) ).toHaveValue(
				`${ EVENT_MONTH }-09`
			);
			await page.keyboard.press( 'Escape' );
			await expect( dialog ).toHaveCount( 0 );
		} finally {
			await fixtures.cleanup();
		}
	} );
} );
