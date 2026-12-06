/**
 * E2E: the Event Signup block renders its HTML anchor as the wrapper's id,
 * whether Fair Audience is active or not, and only on the block that has
 * one.
 */

import { test, expect } from '../support/plugin-state.js';
import { apiFetch } from '../support/wp-admin.js';
import {
	createLinkedEvent,
	eventFixtures,
	openAdminPage,
	pluginStatusSnapshot,
	runTeardown,
} from '../support/event-fixtures.js';

test.describe( 'Event Signup — HTML anchor', () => {
	test.setTimeout( 60_000 );

	let adminContext;
	let signupPageId;
	const fixtures = eventFixtures();

	test.beforeAll( async ( { browser } ) => {
		expect( pluginStatusSnapshot()[ 'fair-audience' ] ).toBeDefined();

		let adminPage;
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );

		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Event Signup anchor e2e ${ Date.now() }`,
			date: {
				title: 'Event Signup anchor e2e',
				start_date: '2036-01-01',
				start_time: '10:00:00',
				end_date: '2036-01-01',
				end_time: '12:00:00',
			},
		} );

		const signupPage = await apiFetch( adminPage, {
			path: '/wp/v2/pages',
			method: 'POST',
			data: {
				title: `Event Signup anchor page ${ Date.now() }`,
				status: 'publish',
				content: [
					`<!-- wp:fair-events/event-signup {"eventDateId":${ eventDate.id },"anchor":"signup-here"} /-->`,
					`<!-- wp:fair-events/event-signup {"eventDateId":${ eventDate.id }} /-->`,
				].join( '\n' ),
			},
		} );
		fixtures.post( signupPage.id );
		signupPageId = signupPage.id;
	} );

	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	for ( const audienceStatus of [ 'inactive', 'active' ] ) {
		test( `renders the anchor with fair-audience ${ audienceStatus }`, async ( {
			page,
			pluginState,
		} ) => {
			// pluginState restores both plugins after the test. Audience
			// Experimental requires Audience, so it goes first.
			if ( audienceStatus === 'active' ) {
				pluginState.activate( 'fair-audience' );
			} else {
				pluginState.deactivate( 'fair-audience-experimental' );
				pluginState.deactivate( 'fair-audience' );
			}
			await page.goto( `/?page_id=${ signupPageId }` );

			const wrappers = page.locator( '.fair-events-get-tickets' );
			await expect( wrappers ).toHaveCount( 2 );
			await expect( wrappers.nth( 0 ) ).toHaveAttribute(
				'id',
				'signup-here'
			);
			await expect( wrappers.nth( 1 ) ).not.toHaveAttribute( 'id' );
		} );
	}
} );
