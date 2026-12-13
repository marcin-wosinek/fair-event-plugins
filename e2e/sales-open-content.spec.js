import { test, expect } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import {
	createLinkedEvent,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveTickets,
} from './support/event-fixtures.js';

/**
 * Sales Open Content block: nested content is public only while the event's
 * ticket sales are open (#2674).
 *
 * One event and one published page. Before sales open, an editor inserts
 * the container, adds nested content, picks the event, and publishes; the
 * nested content stays editable after reopening the editor. A logged-out
 * visitor then reloads the same URL while the same event's schedule moves
 * from upcoming to active to ended. Gaps between periods, sold-out tickets,
 * unresolved events, and generated occurrences are covered by the ticket's
 * WP-CLI checks: the tickets endpoint rejects gapped schedules.
 */

const NESTED_TEXT = 'E2E sales open content: book your place below.';
const BLOCK_SELECTOR = '.wp-block-fair-events-sales-open-content';

const fixtures = eventFixtures();

/**
 * Tickets with one free type in a single sale period.
 *
 * @param {string} name      Sale period name.
 * @param {string} saleStart Start, `Y-m-d H:i:s`.
 * @param {string} saleEnd   End, `Y-m-d H:i:s`.
 * @return {Object} `saveTickets` config.
 */
const singlePeriod = ( name, saleStart, saleEnd ) => ( {
	types: [ { name: 'Regular' } ],
	salePeriods: [ { name, sale_start: saleStart, sale_end: saleEnd } ],
	options: undefined,
} );

test.describe( 'Sales Open Content block', () => {
	let adminContext;
	let adminPage;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );
	} );

	// The visitor is the logged-out default `page`, closed by Playwright.
	test.afterAll( () =>
		runTeardown( [
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	/**
	 * Open the page in the block editor with the Welcome Guide off.
	 *
	 * @param {number} pageId Page ID.
	 * @return {Promise<import('@playwright/test').FrameLocator>} Editor canvas.
	 */
	async function openEditor( pageId ) {
		await adminPage.goto(
			`/wp-admin/post.php?post=${ pageId }&action=edit`
		);
		const canvas = adminPage.frameLocator( '[name="editor-canvas"]' );
		await canvas.locator( '.block-editor-iframe__body' ).waitFor();
		await adminPage.evaluate( () =>
			window.wp.data
				.dispatch( 'core/preferences' )
				.set( 'core/edit-post', 'welcomeGuide', false )
		);
		await adminPage.evaluate( () =>
			window.wp.data
				.dispatch( 'core/preferences' )
				.set( 'core', 'enableChoosePatternModal', false )
		);
		const welcomeGuide = adminPage.locator( '.components-guide' );
		if ( await welcomeGuide.isVisible().catch( () => false ) ) {
			await adminPage
				.getByRole( 'button', { name: 'Close' } )
				.first()
				.click();
		}
		return canvas;
	}

	async function savePost() {
		await adminPage.evaluate( () =>
			window.wp.data.dispatch( 'core/editor' ).savePost()
		);
		await adminPage.waitForFunction(
			() =>
				! window.wp.data.select( 'core/editor' ).isSavingPost() &&
				! window.wp.data.select( 'core/editor' ).isEditedPostDirty()
		);
	}

	function selectContainer() {
		return adminPage.evaluate( () => {
			const { dispatch, select } = window.wp.data;
			const block = select( 'core/block-editor' )
				.getBlocks()
				.find(
					( { name } ) => name === 'fair-events/sales-open-content'
				);
			dispatch( 'core/block-editor' ).selectBlock( block.clientId );
			dispatch( 'core/edit-post' ).openGeneralSidebar(
				'edit-post/block'
			);
		} );
	}

	test( 'shows nested content only during the event’s active sale period', async ( {
		page: visitorPage,
	} ) => {
		test.setTimeout( 180_000 );
		const suffix = Date.now();
		const eventTitle = `Sales open content e2e ${ suffix }`;

		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: eventTitle,
			date: {
				title: eventTitle,
				start_date: '2036-01-01',
				start_time: '10:00:00',
				end_date: '2036-01-01',
				end_time: '12:00:00',
			},
		} );
		await saveTickets(
			adminPage,
			eventDate.id,
			singlePeriod(
				'Not open yet',
				'2098-01-01 00:00:00',
				'2099-01-01 00:00:00'
			)
		);

		const bookingPage = await apiFetch( adminPage, {
			path: '/wp/v2/pages',
			method: 'POST',
			data: {
				title: `Sales open content page ${ suffix }`,
				status: 'publish',
				// Non-empty, so the editor's starter-pattern modal stays shut.
				content:
					'<!-- wp:paragraph -->\n<p>Spring workshop details.</p>\n<!-- /wp:paragraph -->',
			},
		} );
		fixtures.post( bookingPage.id );

		// Before sales open: insert the container, add nested content, pick
		// the event, and publish.
		let canvas = await openEditor( bookingPage.id );
		await adminPage.evaluate( () => {
			const { dispatch } = window.wp.data;
			const block = window.wp.blocks.createBlock( 'core/paragraph' );
			dispatch( 'core/block-editor' ).insertBlock( block );
			dispatch( 'core/block-editor' ).selectBlock( block.clientId );
		} );
		await canvas
			.locator( '[data-type="core/paragraph"][contenteditable="true"]' )
			.last()
			.focus();
		await adminPage.keyboard.type( '/Sales Open Content' );
		await expect(
			adminPage.getByRole( 'option', {
				name: /Sales Open Content$/,
				selected: true,
			} )
		).toBeVisible();
		await adminPage.keyboard.press( 'Enter' );

		const container = canvas.locator(
			'[data-type="fair-events/sales-open-content"]'
		);
		await expect( container ).toHaveCount( 1 );
		const nestedParagraph = container.locator(
			'[data-type="core/paragraph"]'
		);
		await nestedParagraph.first().click();
		await adminPage.keyboard.type( NESTED_TEXT );

		await selectContainer();
		const eventPicker = adminPage.getByRole( 'combobox', {
			name: 'Event',
		} );
		await expect( eventPicker ).toHaveValue( 'Current event' );
		await eventPicker.click();
		await eventPicker.fill( eventTitle );
		await adminPage
			.getByRole( 'option', { name: new RegExp( `^${ eventTitle }` ) } )
			.click();

		await savePost();
		const saved = await apiFetch( adminPage, {
			path: `/wp/v2/pages/${ bookingPage.id }?context=edit`,
		} );
		expect( saved.content.raw ).toContain(
			`<!-- wp:fair-events/sales-open-content {"eventDateId":${ eventDate.id }} -->`
		);
		expect( saved.content.raw ).toContain( NESTED_TEXT );

		// Reopen: the nested content is still there and editable.
		canvas = await openEditor( bookingPage.id );
		const reopenedParagraph = canvas
			.locator( '[data-type="fair-events/sales-open-content"]' )
			.locator( '[data-type="core/paragraph"]', {
				hasText: NESTED_TEXT,
			} );
		await expect( reopenedParagraph ).toHaveAttribute(
			'contenteditable',
			'true'
		);
		await selectContainer();
		await expect(
			adminPage.getByRole( 'combobox', { name: 'Event' } )
		).toHaveValue( new RegExp( `^${ eventTitle }` ) );

		const block = visitorPage.locator( BLOCK_SELECTOR );
		const body = visitorPage.locator( 'body' );

		// Before sales open: neither content nor wrapper.
		await visitorPage.goto( `/?page_id=${ bookingPage.id }` );
		await expect( body ).toContainText(
			`Sales open content page ${ suffix }`
		);
		await expect( block ).toHaveCount( 0 );
		await expect( body ).not.toContainText( NESTED_TEXT );

		// During an active sale period: the content appears.
		await saveTickets(
			adminPage,
			eventDate.id,
			singlePeriod(
				'Open now',
				'2020-01-01 00:00:00',
				'2099-01-01 00:00:00'
			)
		);
		await visitorPage.reload();
		await expect( block ).toHaveCount( 1 );
		await expect( block ).toContainText( NESTED_TEXT );

		// After sales close: both disappear again.
		await saveTickets(
			adminPage,
			eventDate.id,
			singlePeriod(
				'Ended',
				'2020-01-01 00:00:00',
				'2020-02-01 00:00:00'
			)
		);
		await visitorPage.reload();
		await expect( body ).toContainText(
			`Sales open content page ${ suffix }`
		);
		await expect( block ).toHaveCount( 0 );
		await expect( body ).not.toContainText( NESTED_TEXT );
	} );
} );
