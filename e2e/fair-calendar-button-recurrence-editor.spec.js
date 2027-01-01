import { test, expect } from './support/plugin-state.js';
import { loginAsAdmin } from './support/wp-cli.js';
import {
	apiFetch,
	openEditor,
	selectCalendarButton,
} from './support/calendar-button.js';

const CALENDAR_BUTTON = 'fair-calendar-button';
const FAIR_EVENTS = 'fair-events';
// Fair Events and the plugin that requires it, deactivated for the test:
// the experimental plugin first, so Fair Events is never required while off.
const FAIR_EVENTS_PLUGINS = [ 'fair-events-experimental', FAIR_EVENTS ];

/**
 * Regression for #1456: the Calendar Button recurrence editor builds its rule
 * and occurrence preview with the shared recurrence logic bundled into the
 * plugin, so it works with Fair Events inactive and includes a timed
 * occurrence that falls on the "Until Date".
 *
 * Runs in a browser timezone behind UTC, where a date-only string parsed as
 * UTC would land on the previous day (UI_GUIDELINES.md "Dates and times").
 * The browser clock is fixed, so the result doesn't depend on when the test
 * runs or on the timezone of the machine running it.
 *
 * The `pluginState` fixture deactivates the active Fair Events plugins and
 * activates Calendar Button through WP-CLI, and restores every original
 * status afterwards, even when the test fails.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-calendar-button-recurrence-editor.spec.js`.
 */
test.use( { timezoneId: 'America/Los_Angeles' } );

// 23:30 on 31 December 2026 in Los Angeles (PST, UTC-8), when it is already
// January in UTC.
const NOW = new Date( '2026-12-31T23:30:00-08:00' );
// A weekly event that evening, repeating until the day two weeks later: three
// occurrences, the last one on the until date itself.
const START_DAY = '2026-12-31';
const UNTIL_DAY = '2027-01-14';
const EXPECTED_RRULE = 'FREQ=WEEKLY;UNTIL=20270114';

function calendarButtonBlocks( page ) {
	return page.evaluate( () =>
		// eslint-disable-next-line no-undef
		wp.data
			.select( 'core/block-editor' )
			.getBlocks()
			.filter(
				( block ) =>
					block.name === 'fair-calendar-button/calendar-button'
			)
			.map( ( block ) => ( {
				isValid: block.isValid,
				attributes: block.attributes,
			} ) )
	);
}

/**
 * Move the occurrence calendar, which opens on the current month, the given
 * number of months ahead and return the highlighted days.
 */
async function occurrenceDaysInMonth( page, monthsAhead ) {
	const calendar = page.locator( '.recurring-events-calendar' );
	for ( let i = 0; i < monthsAhead; i++ ) {
		await calendar.getByRole( 'button', { name: 'Next month' } ).click();
	}
	return calendar.locator( '.calendar-day.has-event' ).allTextContents();
}

test.describe( 'Calendar Button recurrence editor', () => {
	test( 'builds and previews a rule with Fair Events inactive', async ( {
		page,
		pluginState,
	} ) => {
		await page.clock.setFixedTime( NOW );

		for ( const plugin of FAIR_EVENTS_PLUGINS ) {
			if ( pluginState.status( plugin ) === 'active' ) {
				pluginState.deactivate( plugin );
			}
		}
		pluginState.activate( CALENDAR_BUTTON );
		expect( pluginState.status( FAIR_EVENTS ) ).toBe( 'inactive' );

		await loginAsAdmin( page );
		let postId = null;

		try {
			await openEditor( page, '/wp-admin/post-new.php' );
			expect(
				await page.evaluate(
					() =>
						// eslint-disable-next-line no-undef
						!! wp.blocks.getBlockType( 'fair-events/event-dates' )
				)
			).toBe( false );

			await page.evaluate(
				( { start, end } ) => {
					// eslint-disable-next-line no-undef
					const { dispatch } = wp.data;
					dispatch( 'core/editor' ).editPost( {
						title: 'Calendar Button recurrence E2E',
						status: 'publish',
					} );
					dispatch( 'core/block-editor' ).insertBlock(
						// eslint-disable-next-line no-undef
						wp.blocks.createBlock(
							'fair-calendar-button/calendar-button',
							{
								start,
								end,
							}
						)
					);
				},
				{ start: `${ START_DAY }T22:30`, end: `${ START_DAY }T23:30` }
			);
			await selectCalendarButton( page );

			// Edit the recurrence through the block's own controls.
			await page.getByLabel( 'Recurring Event' ).check();
			await page.getByLabel( 'Frequency' ).selectOption( 'WEEKLY' );
			await page.getByLabel( 'Until Date' ).fill( UNTIL_DAY );

			const calendar = page.locator( '.recurring-events-calendar' );
			await expect( calendar ).toBeVisible();
			expect( await occurrenceDaysInMonth( page, 0 ) ).toEqual( [
				'31',
			] );
			expect( await occurrenceDaysInMonth( page, 1 ) ).toEqual( [
				'7',
				'14',
			] );
			// The until day is both an occurrence and the end date.
			await expect(
				calendar.locator( '.calendar-day.has-event.is-end-date' )
			).toHaveText( '14' );

			postId = await page.evaluate( async () => {
				// eslint-disable-next-line no-undef
				await wp.data.dispatch( 'core/editor' ).savePost();
				// eslint-disable-next-line no-undef
				return wp.data.select( 'core/editor' ).getCurrentPostId();
			} );

			// Reopen: the saved attributes carry the shared rule.
			await openEditor(
				page,
				`/wp-admin/post.php?post=${ postId }&action=edit`
			);
			const blocks = await calendarButtonBlocks( page );
			expect( blocks ).toHaveLength( 1 );
			expect( blocks[ 0 ].isValid ).toBe( true );
			expect( blocks[ 0 ].attributes ).toMatchObject( {
				recurring: true,
				recurrence: {
					frequency: 'WEEKLY',
					count: null,
					until: UNTIL_DAY,
				},
				rRule: EXPECTED_RRULE,
			} );

			await selectCalendarButton( page );
			await expect( page.getByLabel( 'Until Date' ) ).toHaveValue(
				UNTIL_DAY
			);
			expect( await occurrenceDaysInMonth( page, 1 ) ).toEqual( [
				'7',
				'14',
			] );
			await expect(
				calendar.locator( '.calendar-day.has-event.is-end-date' )
			).toHaveText( '14' );

			// The published block hands the saved rule to the calendar links.
			await page.goto( `/?p=${ postId }` );
			const button = page.locator( '.calendar-button-container' );
			await expect( button ).toHaveAttribute( 'data-recurring', 'true' );
			await expect( button ).toHaveAttribute(
				'data-rrule',
				EXPECTED_RRULE
			);
		} finally {
			// Plugin statuses are restored by the fixture, independently of
			// this cleanup.
			if ( postId ) {
				await page.goto( '/wp-admin/post-new.php' );
				await page.waitForFunction( () => window.wp?.apiFetch );
				await apiFetch( page, {
					path: `/wp/v2/posts/${ postId }?force=true`,
					method: 'DELETE',
				} );
			}
		}
	} );
} );
