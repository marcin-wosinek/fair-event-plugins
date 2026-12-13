import { test, expect } from '@playwright/test';
import { apiFetch } from './support/wp-admin.js';
import { runScript } from './support/wp-cli.js';
import {
	closeContexts,
	createLinkedEvent,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	runTeardown,
	saveTickets,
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
 *
 * Defaults from Settings → Event Signup (#2672): an administrator saves a
 * site-wide default and one per language (test-only Polylang stubs from
 * fair-e2e-support.php), and two translated pages show their own language's
 * pattern. A block override takes precedence; clearing it restores the
 * page's language default. The fallbacks for deleted patterns and inactive
 * Polylang are covered by ClosedSalesPatterns.api.spec.js.
 */

const STANDARD_NOTICE = 'Online ticket sales for this event have closed.';
const PATTERN_A_TEXT = 'E2E closed sales pattern A: join the waitlist.';
const PATTERN_B_TEXT = 'E2E closed sales pattern B: tickets at the door.';

const EN_DEFAULT_TEXT = 'E2E closed sales English default: join the waitlist.';
const ES_DEFAULT_TEXT = 'E2E closed sales Spanish default: lista de espera.';
const SITE_DEFAULT_TEXT = 'E2E closed sales site-wide default: door sale.';
const OVERRIDE_TEXT = 'E2E closed sales block override: sold out.';

const fixtures = eventFixtures();
const visitorContexts = [];
// Language pages from closed-sales-language-pages.php, removed with the
// defaults and the Polylang stubs.
const languagePageIds = [];

const paragraph = ( text ) =>
	`<!-- wp:paragraph -->\n<p>${ text }</p>\n<!-- /wp:paragraph -->`;

/**
 * Create a published synced pattern and record it for cleanup.
 *
 * @param {import('@playwright/test').Page} page  Admin page.
 * @param {string}                          title Pattern title.
 * @param {string}                          text  Paragraph text.
 * @return {Promise<Object>} The pattern record.
 */
async function createSyncedPattern( page, title, text ) {
	const pattern = await apiFetch( page, {
		path: '/wp/v2/blocks',
		method: 'POST',
		data: { title, status: 'publish', content: paragraph( text ) },
	} );
	fixtures.post( pattern.id );
	return pattern;
}

test.describe( 'Event Signup — closed sales pattern', () => {
	let adminContext;
	let adminPage;

	test.beforeAll( async ( { browser } ) => {
		( { context: adminContext, page: adminPage } =
			await openAdminPage( browser ) );
	} );

	test.afterAll( () =>
		runTeardown( [
			[
				'close visitor contexts',
				() => closeContexts( visitorContexts ),
			],
			[
				'remove language pages and defaults',
				() =>
					runScript(
						'closed-sales-language-pages.php',
						'E2E_CLOSED_SALES_PAGES',
						`cleanup ${ languagePageIds.join( ' ' ) }`
					),
			],
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	test( 'editors select, switch and clear the pattern visitors see after sales close', async ( {
		browser,
	} ) => {
		test.setTimeout( 180_000 );
		const suffix = Date.now();

		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Closed sales pattern e2e ${ suffix }`,
			date: {
				title: 'Closed sales pattern e2e',
				start_date: '2036-01-01',
				start_time: '10:00:00',
				end_date: '2036-01-01',
				end_time: '12:00:00',
			},
		} );
		await saveTickets( adminPage, eventDate.id, {
			types: [ { name: 'Regular' } ],
			salePeriods: [
				{
					name: 'Ended',
					sale_start: '2020-01-01 00:00:00',
					sale_end: '2020-02-01 00:00:00',
				},
			],
			options: undefined,
		} );

		const patternA = await createSyncedPattern(
			adminPage,
			`Closed sales A ${ suffix }`,
			PATTERN_A_TEXT
		);
		const patternB = await createSyncedPattern(
			adminPage,
			`Closed sales B ${ suffix }`,
			PATTERN_B_TEXT
		);
		const signupPage = await createSignupPage(
			adminPage,
			fixtures,
			`Closed sales pattern page ${ suffix }`,
			eventDate.id
		);

		const visitorContext = await browser.newContext();
		visitorContexts.push( visitorContext );
		const visitorPage = await visitorContext.newPage();
		const signupBlock = visitorPage.locator(
			'.wp-block-fair-events-event-signup'
		);

		// Before any selection: the standard notice.
		await visitorPage.goto( `/?page_id=${ signupPage.id }` );
		await expect( signupBlock ).toContainText( STANDARD_NOTICE );

		const openPatternSelect = async () => {
			await adminPage.goto(
				`/wp-admin/post.php?post=${ signupPage.id }&action=edit`
			);
			await adminPage.waitForFunction(
				() =>
					window.wp?.data?.select( 'core/block-editor' )?.getBlocks()
						?.length > 0
			);
			await adminPage.evaluate( () => {
				const { dispatch, select } = window.wp.data;
				dispatch( 'core/preferences' ).set(
					'core/edit-post',
					'welcomeGuide',
					false
				);
				const block = select( 'core/block-editor' )
					.getBlocks()
					.find(
						( { name } ) => name === 'fair-events/event-signup'
					);
				dispatch( 'core/block-editor' ).selectBlock( block.clientId );
				dispatch( 'core/edit-post' ).openGeneralSidebar(
					'edit-post/block'
				);
			} );
			const select = adminPage.getByRole( 'combobox', {
				name: 'Closed sales pattern',
			} );
			// Options arrive once the pattern list resolves.
			await expect(
				select.locator( `option[value="${ patternB.id }"]` )
			).toHaveCount( 1 );
			return select;
		};

		const selectAndSave = async ( select, value, expectedRaw ) => {
			await select.selectOption( String( value ) );
			await adminPage.evaluate( () =>
				window.wp.data.dispatch( 'core/editor' ).savePost()
			);
			await adminPage.waitForFunction(
				() =>
					! window.wp.data.select( 'core/editor' ).isSavingPost() &&
					! window.wp.data.select( 'core/editor' ).isEditedPostDirty()
			);
			const saved = await apiFetch( adminPage, {
				path: `/wp/v2/pages/${ signupPage.id }?context=edit`,
			} );
			expectedRaw( saved.content.raw );
		};

		// Select A and publish: visitors see A in the block's place.
		let select = await openPatternSelect();
		await expect( select ).toHaveValue( '0' );
		await selectAndSave( select, patternA.id, ( raw ) =>
			expect( raw ).toContain( `"closedSalesPatternId":${ patternA.id }` )
		);
		await visitorPage.reload();
		await expect( signupBlock ).toContainText( PATTERN_A_TEXT );
		await expect( signupBlock ).not.toContainText( STANDARD_NOTICE );

		// Reopen: A persisted. Switch to B: B replaces A.
		select = await openPatternSelect();
		await expect( select ).toHaveValue( String( patternA.id ) );
		await selectAndSave( select, patternB.id, ( raw ) =>
			expect( raw ).toContain( `"closedSalesPatternId":${ patternB.id }` )
		);
		await visitorPage.reload();
		await expect( signupBlock ).toContainText( PATTERN_B_TEXT );
		await expect( signupBlock ).not.toContainText( PATTERN_A_TEXT );

		// Reopen: B persisted. Clear: the standard notice returns.
		select = await openPatternSelect();
		await expect( select ).toHaveValue( String( patternB.id ) );
		await selectAndSave( select, 0, ( raw ) =>
			expect( raw ).not.toContain( 'closedSalesPatternId' )
		);
		await visitorPage.reload();
		await expect( signupBlock ).toContainText( STANDARD_NOTICE );
		await expect( signupBlock ).not.toContainText( PATTERN_B_TEXT );

		select = await openPatternSelect();
		await expect( select ).toHaveValue( '0' );
	} );
	test( 'administrators save language defaults and editors restore inheritance', async ( {
		browser,
	} ) => {
		test.setTimeout( 240_000 );
		const suffix = Date.now();

		const { eventDate } = await createLinkedEvent( adminPage, fixtures, {
			title: `Closed sales defaults e2e ${ suffix }`,
			date: {
				title: 'Closed sales defaults e2e',
				start_date: '2036-01-01',
				start_time: '10:00:00',
				end_date: '2036-01-01',
				end_time: '12:00:00',
			},
		} );
		await saveTickets( adminPage, eventDate.id, {
			types: [ { name: 'Regular' } ],
			salePeriods: [
				{
					name: 'Ended',
					sale_start: '2020-01-01 00:00:00',
					sale_end: '2020-02-01 00:00:00',
				},
			],
			options: undefined,
		} );

		const english = await createSyncedPattern(
			adminPage,
			`Defaults EN ${ suffix }`,
			EN_DEFAULT_TEXT
		);
		const spanish = await createSyncedPattern(
			adminPage,
			`Defaults ES ${ suffix }`,
			ES_DEFAULT_TEXT
		);
		const siteWide = await createSyncedPattern(
			adminPage,
			`Defaults site ${ suffix }`,
			SITE_DEFAULT_TEXT
		);
		const override = await createSyncedPattern(
			adminPage,
			`Defaults override ${ suffix }`,
			OVERRIDE_TEXT
		);

		const pages = runScript(
			'closed-sales-language-pages.php',
			'E2E_CLOSED_SALES_PAGES',
			`setup ${ eventDate.id }`
		);
		languagePageIds.push( pages.en.id, pages.es.id );

		const visitorContext = await browser.newContext();
		visitorContexts.push( visitorContext );
		const visitorPage = await visitorContext.newPage();
		const shows = async ( languagePage, text ) => {
			await visitorPage.goto( languagePage.url );
			const block = visitorPage.locator(
				'.wp-block-fair-events-event-signup'
			);
			await expect( block ).toContainText( text );
			await expect( block ).not.toContainText( STANDARD_NOTICE );
		};

		// No defaults yet: the standard notice on both pages.
		await visitorPage.goto( pages.en.url );
		await expect(
			visitorPage.locator( '.wp-block-fair-events-event-signup' )
		).toContainText( STANDARD_NOTICE );

		const openSettings = async () => {
			await adminPage.goto(
				'/wp-admin/admin.php?page=fair-events-settings&tab=event-signup'
			);
			const site = adminPage.getByRole( 'combobox', {
				name: 'Site-wide default',
			} );
			// Options arrive once the pattern list resolves.
			await expect(
				site.locator( `option[value="${ override.id }"]` )
			).toHaveCount( 1 );
			return {
				site,
				en: adminPage.getByRole( 'combobox', {
					name: 'English pages',
				} ),
				es: adminPage.getByRole( 'combobox', {
					name: 'Español pages',
				} ),
			};
		};
		const saveSettings = async () => {
			await adminPage
				.getByRole( 'button', { name: 'Save closed sales patterns' } )
				.click();
			await expect(
				adminPage
					.locator( '.fair-events-closed-sales-patterns' )
					.getByText( 'Closed sales patterns saved.' )
			).toBeVisible();
		};

		// Save a site-wide default and one per language, then reload.
		let selects = await openSettings();
		await expect( selects.site ).toHaveValue( '0' );
		await expect( selects.en ).toHaveValue( '0' );
		await selects.site.selectOption( String( siteWide.id ) );
		await selects.en.selectOption( String( english.id ) );
		await selects.es.selectOption( String( spanish.id ) );
		await saveSettings();

		selects = await openSettings();
		await expect( selects.site ).toHaveValue( String( siteWide.id ) );
		await expect( selects.en ).toHaveValue( String( english.id ) );
		await expect( selects.es ).toHaveValue( String( spanish.id ) );

		await shows( pages.en, EN_DEFAULT_TEXT );
		await shows( pages.es, ES_DEFAULT_TEXT );

		// Change one language: English uses the site-wide default again,
		// Spanish keeps its own.
		await selects.en.selectOption( '0' );
		await saveSettings();
		selects = await openSettings();
		await expect( selects.en ).toHaveValue( '0' );
		await expect( selects.es ).toHaveValue( String( spanish.id ) );
		await shows( pages.en, SITE_DEFAULT_TEXT );
		await shows( pages.es, ES_DEFAULT_TEXT );

		// A block override wins; clearing it restores the language default.
		const openBlockSelect = async () => {
			await adminPage.goto(
				`/wp-admin/post.php?post=${ pages.es.id }&action=edit`
			);
			await adminPage.waitForFunction(
				() =>
					window.wp?.data?.select( 'core/block-editor' )?.getBlocks()
						?.length > 0
			);
			await adminPage.evaluate( () => {
				const { dispatch, select } = window.wp.data;
				dispatch( 'core/preferences' ).set(
					'core/edit-post',
					'welcomeGuide',
					false
				);
				const block = select( 'core/block-editor' )
					.getBlocks()
					.find(
						( { name } ) => name === 'fair-events/event-signup'
					);
				dispatch( 'core/block-editor' ).selectBlock( block.clientId );
				dispatch( 'core/edit-post' ).openGeneralSidebar(
					'edit-post/block'
				);
			} );
			const select = adminPage.getByRole( 'combobox', {
				name: 'Closed sales pattern',
			} );
			await expect(
				select.locator( `option[value="${ override.id }"]` )
			).toHaveCount( 1 );
			return select;
		};
		const saveBlock = async ( select, value ) => {
			await select.selectOption( String( value ) );
			await adminPage.evaluate( () =>
				window.wp.data.dispatch( 'core/editor' ).savePost()
			);
			await adminPage.waitForFunction(
				() =>
					! window.wp.data.select( 'core/editor' ).isSavingPost() &&
					! window.wp.data.select( 'core/editor' ).isEditedPostDirty()
			);
		};

		let blockSelect = await openBlockSelect();
		await expect( blockSelect ).toHaveValue( '0' );
		await expect( blockSelect.locator( 'option[value="0"]' ) ).toHaveText(
			'Use defaults'
		);
		await saveBlock( blockSelect, override.id );
		await shows( pages.es, OVERRIDE_TEXT );

		blockSelect = await openBlockSelect();
		await expect( blockSelect ).toHaveValue( String( override.id ) );
		await saveBlock( blockSelect, 0 );
		await shows( pages.es, ES_DEFAULT_TEXT );
		await shows( pages.en, SITE_DEFAULT_TEXT );
	} );
} );
