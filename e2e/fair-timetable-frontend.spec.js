import { test, expect } from './support/plugin-state.js';
import { loginAsAdmin } from './support/wp-cli.js';

/**
 * Frontend Timetable behaviour for visitors. Fair Timetable is mounted but not
 * activated by .wp-env.json; the `pluginState` fixture activates it and
 * restores its status afterwards.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-timetable-frontend.spec.js`.
 */

const LONG_TITLE =
	'Hands-on workshop: building accessible schedules for very long conference programmes';

function slot( title, start, end ) {
	return `<!-- wp:fair-timetable/time-slot {"startTime":"${ start }","endTime":"${ end }"} -->
<div class="wp-block-fair-timetable-time-slot"><div class="time-slot-content"><!-- wp:heading {"level":3} -->
<h3 class="wp-block-heading">${ title }</h3>
<!-- /wp:heading --></div></div>
<!-- /wp:fair-timetable/time-slot -->`;
}

const CONTENT = `<!-- wp:fair-timetable/timetable -->
<div class="wp-block-fair-timetable-timetable timetable-container"><div class="timetable-content"><!-- wp:fair-timetable/time-column -->
<div class="wp-block-fair-timetable-time-column time-column-container"><div class="time-column-content"><!-- wp:heading -->
<h2 class="wp-block-heading">Main stage</h2>
<!-- /wp:heading -->

<!-- wp:fair-timetable/time-column-body -->
<div class="wp-block-fair-timetable-time-column-body"><div class="time-column-body-content">${ slot(
	LONG_TITLE,
	'09:00',
	'09:30'
) }

${ slot( 'Lunch', '12:00', '13:00' ) }</div></div>
<!-- /wp:fair-timetable/time-column-body --></div></div>
<!-- /wp:fair-timetable/time-column --></div></div>
<!-- /wp:fair-timetable/timetable -->`;

async function apiFetch( page, options ) {
	return page.evaluate( ( opts ) => window.wp.apiFetch( opts ), options );
}

test.describe( 'Timetable frontend', () => {
	test.beforeEach( async ( { pluginState } ) => {
		pluginState.activate( 'fair-timetable' );
	} );

	test( 'long titles remain reachable', async ( { page } ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/post-new.php' );
		await page.waitForFunction( () => window.wp?.apiFetch );
		const post = await apiFetch( page, {
			path: '/wp/v2/posts',
			method: 'POST',
			data: {
				title: 'Timetable long titles',
				status: 'publish',
				content: CONTENT,
			},
		} );

		try {
			await page.goto( post.link );
			const slots = page.locator( '.time-slot-container' );
			const longTitle = slots.nth( 0 ).locator( 'h3' );
			const fitting = slots.nth( 1 ).locator( 'h3' );

			// The long title is visibly shortened and the title that fits is
			// left alone and out of the tab order.
			await expect( longTitle ).toHaveClass( /is-truncated/ );
			// The ellipsis is inline text, right after the last visible word.
			await expect(
				slots.nth( 0 ).locator( '.time-slot-title-text' )
			).toHaveText( /\u2026$/ );
			await expect( fitting ).not.toHaveClass( /is-truncated/ );
			await expect( fitting ).not.toHaveAttribute( 'tabindex', /.*/ );

			// Assistive technology still gets the full heading.
			await expect(
				page.getByRole( 'heading', { name: LONG_TITLE } )
			).toHaveCount( 1 );

			// The slot keeps the geometry of its duration: half an hour.
			const geometry = await slots.nth( 0 ).evaluate( ( el ) => {
				const hour = parseFloat(
					getComputedStyle( el ).getPropertyValue(
						'--hour-height'
					) ||
						getComputedStyle(
							el.closest( '.timetable-container' )
						).getPropertyValue( '--hour-height' )
				);
				return {
					height: el.getBoundingClientRect().height,
					expected: hour * 0.5 * 16,
				};
			} );
			expect( geometry.height ).toBeCloseTo( geometry.expected, 0 );

			const reveal = page.locator( '.time-slot-title-reveal' );

			// Mouse.
			await longTitle.hover();
			await expect( reveal ).toBeVisible();
			await expect( reveal ).toHaveText( LONG_TITLE );
			await page.mouse.move( 0, 0 );
			await expect( reveal ).toBeHidden();

			// Keyboard.
			await longTitle.focus();
			await expect( reveal ).toBeVisible();
			await page.keyboard.press( 'Escape' );
			await expect( reveal ).toBeHidden();
			await longTitle.blur();

			// Tap (click without hover).
			await longTitle.dispatchEvent( 'click' );
			await expect( reveal ).toBeVisible();
			await expect( reveal ).toHaveText( LONG_TITLE );
		} finally {
			await page.goto( '/wp-admin/post-new.php' );
			await page.waitForFunction( () => window.wp?.apiFetch );
			await apiFetch( page, {
				path: `/wp/v2/posts/${ post.id }?force=true`,
				method: 'DELETE',
			} );
		}
	} );
} );
