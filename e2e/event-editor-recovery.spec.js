import { test, expect } from '@playwright/test';
import { loginAsAdmin, runScript } from './support/wp-cli.js';
import { dismissWelcomeGuide } from './support/wp-admin.js';

// Each load of post-new.php, the reload included, opens its own auto-draft,
// and the editor links an event date to it.
let draftIds = [];

async function rememberDraft( page ) {
	await page.waitForFunction(
		() => window.wp?.data?.select( 'core/editor' )?.getCurrentPostId() > 0
	);
	const id = await page.evaluate( () =>
		window.wp.data.select( 'core/editor' ).getCurrentPostId()
	);
	draftIds.push( id );
	return id;
}

// Runs even when an assertion fails after a draft was opened, so no draft or
// linked event date leaks into later specs.
test.afterEach( () => {
	for ( const id of draftIds ) {
		runScript( 'cleanup-event.php', 'E2E_CLEANUP', `${ id } 0` );
	}
	draftIds = [];
} );

test( 'a new event post can recover event data without saving or reloading', async ( {
	page,
} ) => {
	test.setTimeout( 60_000 );
	await loginAsAdmin( page );

	await page.addInitScript( () => {
		Object.defineProperty( window, 'fairEventsMetaBox', {
			configurable: true,
			set( value ) {
				Object.defineProperty( window, 'fairEventsMetaBox', {
					configurable: true,
					writable: true,
					value: { ...value, eventDateId: 0 },
				} );
			},
		} );
	} );

	let lookupCount = 0;
	await page.route(
		'**/wp-json/fair-events/v1/event-dates?event_id=*',
		( route ) => {
			lookupCount += 1;
			return route.fulfill( {
				status: 200,
				contentType: 'application/json',
				body: '[]',
			} );
		}
	);

	await page.goto( '/wp-admin/post-new.php?post_type=fair_event' );
	const postId = await rememberDraft( page );
	await dismissWelcomeGuide( page );
	const createButton = page.getByRole( 'button', {
		name: 'Create New Event',
	} );
	await expect( createButton ).toBeVisible( { timeout: 10_000 } );
	await expect.poll( () => lookupCount ).toBe( 3 );

	await createButton.click();
	await expect(
		page.getByRole( 'button', { name: 'Save Event' } )
	).toBeVisible();
	await page.unroute( '**/wp-json/fair-events/v1/event-dates?event_id=*' );

	const linkedDates = await page.evaluate(
		( id ) =>
			window.wp.apiFetch( {
				path: `/fair-events/v1/event-dates?event_id=${ id }`,
			} ),
		postId
	);
	expect( linkedDates ).toHaveLength( 1 );

	await page.reload();
	await rememberDraft( page );
	await dismissWelcomeGuide( page );
	await expect(
		page.getByRole( 'button', { name: 'Save Event' } )
	).toBeVisible();
} );
