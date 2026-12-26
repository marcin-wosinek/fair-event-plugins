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
 *
 * Polylang language variants (#2635), with the test-only Polylang stubs in
 * e2e/mu-plugins/fair-e2e-support.php: an English and a Spanish page sell
 * the same event date. Each language gets its own shared blocks in Settings;
 * each page shows and requires only its own, before the event's own question,
 * on mobile and desktop. Spanish is then saved empty (only the event's
 * question remains) and finally returned to the site-wide blocks, whose later
 * edits it follows while English keeps its own.
 *
 * Copying, pasting and code editing (#2874): blocks travel by keyboard between
 * Settings and the post editor in both directions, a paste holding anything
 * unsupported is refused as a whole, markup from another site is edited as
 * code, each selection keeps its own unsaved (even invalid) markup, and saved
 * questions survive edits made while Fair Form is inactive.
 */

import { test, expect } from '../support/plugin-state.js';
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
function storedSubmissions( eventDateId ) {
	return runScript(
		'shared-signup-answers.php',
		'E2E_SHARED_ANSWERS',
		String( eventDateId )
	).submissions;
}

/**
 * Signups stored for an event date.
 *
 * @param {number} eventDateId Event date ID.
 * @return {Array<Object>} Signup rows.
 */
function storedSignups( eventDateId ) {
	return runScript(
		'get-tickets-state.php',
		'E2E_GT_STATE',
		String( eventDateId )
	).signups;
}

/**
 * Open the block inserter of the Settings editor and insert a block.
 *
 * @param {import('@playwright/test').Page} page   Admin page.
 * @param {string}                          search Inserter search term.
 * @param {RegExp|string}                   name   Block title to pick.
 */
async function insertBlock( page, search, name ) {
	await page
		.locator(
			'.fair-events-shared-signup-editor .block-editor-button-block-appender'
		)
		.last()
		.click();
	await page.getByRole( 'searchbox', { name: 'Search' } ).fill( search );
	await page
		.locator( '.block-editor-block-types-list__item' )
		.filter( { hasText: name } )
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
async function fillSignup( form, email, phones ) {
	await form.locator( 'input[name="name"]' ).fill( 'Shared Blocks Visitor' );
	await form.locator( 'input[name="email"]' ).fill( email );
	for ( const [ key, value ] of Object.entries( phones ) ) {
		await form
			.locator( `[data-question-key="${ key }"] input[type="tel"]` )
			.fill( value );
	}
}

test.describe.serial( 'site-wide Event Signup blocks', () => {
	let existingEvent;
	let newEvent;

	test.beforeAll( () => {
		wpCli( `option delete ${ OPTION }`, { allowFailure: true } );
		// Saved before the configuration, with its own phone question.
		existingEvent = runScript(
			'seed-event.php',
			'E2E_SEED',
			`free '${ JSON.stringify( { block: 'unified-with-phone' } ) }'`
		);
	} );

	test.afterAll( () => {
		wpCli( `option delete ${ OPTION }`, { allowFailure: true } );
		for ( const event of [ existingEvent, newEvent ].filter( Boolean ) ) {
			runScript(
				'cleanup-event.php',
				'E2E_CLEANUP',
				`${ event.eventId } ${ event.eventDateId } ${ event.venueId || 0 }`
			);
		}
	} );

	test( 'an administrator configures a paragraph and a required phone question', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto(
			'/wp-admin/admin.php?page=fair-events-settings&tab=event-signup'
		);

		await insertBlock( page, 'phone', 'Phone' );
		await page.keyboard.type( SHARED_TEXT );
		await page.getByLabel( 'Question key' ).fill( 'mobile' );
		await page.getByLabel( 'Required' ).check();
		await insertBlock( page, 'paragraph', /^Paragraph$/ );
		await page.keyboard.type( INTRO );

		// Reorder: the paragraph goes above the question.
		const blockTools = page.getByRole( 'toolbar', { name: 'Block tools' } );
		await blockTools.getByRole( 'button', { name: 'Move up' } ).click();
		const canvasBlocks = page.locator(
			'.fair-events-shared-signup-blocks-root > [data-type]'
		);
		await expect( canvasBlocks.first() ).toHaveAttribute(
			'data-type',
			'core/paragraph'
		);

		await expect(
			page.locator( '.fair-events-shared-signup-status', {
				hasText: 'You have unsaved changes.',
			} )
		).toBeVisible();
		await page
			.getByRole( 'button', { name: 'Save shared signup blocks' } )
			.click();
		await expect(
			page.locator( '.components-notice', {
				hasText: 'Shared signup blocks saved.',
			} )
		).toBeVisible();

		// The saved configuration comes back on reload.
		await page.reload();
		await expect(
			page.locator( '.fair-events-shared-signup-status', {
				hasText: 'No unsaved changes.',
			} )
		).toBeVisible();
		const canvas = page.locator(
			'.fair-events-shared-signup-editor__canvas'
		);
		await expect( canvas ).toContainText( INTRO );
		await expect( canvas.getByText( SHARED_TEXT ) ).toBeVisible();
	} );

	test( 'both blocks come first in an existing and a newly created event', async ( {
		page,
	} ) => {
		newEvent = runScript( 'seed-event.php', 'E2E_SEED', 'free' );

		for ( const event of [ existingEvent, newEvent ] ) {
			await page.goto( event.pageUrl );
			const form = page.locator( '.fair-events-get-tickets-form' );
			const intro = form.getByText( INTRO );
			const shared = form.locator(
				`[data-question-key="${ SHARED_KEY }"]`
			);
			await expect( intro ).toBeVisible();
			await expect( shared ).toBeVisible();
			await expect( shared ).toContainText( SHARED_TEXT );

			// Configured order: the paragraph, then the phone question.
			const introBox = await intro.boundingBox();
			const sharedBox = await shared.boundingBox();
			expect( introBox.y ).toBeLessThan( sharedBox.y );
		}

		// The existing event's own question stays, after the shared blocks.
		await page.goto( existingEvent.pageUrl );
		const form = page.locator( '.fair-events-get-tickets-form' );
		const own = form.locator( '[data-question-key="mobile"]' );
		await expect( own ).toBeVisible();
		const sharedBox = await form
			.locator( `[data-question-key="${ SHARED_KEY }"]` )
			.boundingBox();
		expect( sharedBox.y ).toBeLessThan( ( await own.boundingBox() ).y );
	} );

	test( 'a required shared phone blocks empty and malformed values and stores a valid one', async ( {
		page,
	} ) => {
		const email = `shared.blocks.${ Date.now() }@example.test`;
		await page.goto( existingEvent.pageUrl );
		const form = page.locator( '.fair-events-get-tickets-form' );
		const sharedInput = form.locator(
			`[data-question-key="${ SHARED_KEY }"] input[type="tel"]`
		);

		await fillSignup( form, email, { mobile: '+49 170 123 45 67' } );
		await form.locator( '.form-button' ).click();
		await expect( sharedInput ).toHaveJSProperty(
			'validity.valueMissing',
			true
		);

		await sharedInput.fill( '12345' );
		await form.locator( '.form-button' ).click();
		await expect( sharedInput ).toHaveJSProperty(
			'validity.patternMismatch',
			true
		);
		expect( storedSignups( existingEvent.eventDateId ) ).toHaveLength( 0 );

		await sharedInput.fill( '+34 612 34 56 78' );
		await form.locator( '.form-button' ).click();
		await expect(
			page.getByText( 'You have successfully registered', {
				exact: false,
			} )
		).toBeVisible();

		const [ submission ] = storedSubmissions( existingEvent.eventDateId );
		const answers = Object.fromEntries(
			submission.answers.map( ( a ) => [
				a.question_key,
				a.answer_value,
			] )
		);
		// Both phone answers survive, each under its own key, normalized.
		expect( answers[ SHARED_KEY ] ).toBe( '+34612345678' );
		expect( answers.mobile ).toBe( '+491701234567' );
	} );

	test( 'an optional shared phone can be left blank', async ( { page } ) => {
		wpCli(
			`option update ${ OPTION } '<!-- wp:fair-form/fair-form-phone {"questionText":"Your mobile","questionKey":"mobile"} /-->'`
		);

		await page.goto( newEvent.pageUrl );
		const form = page.locator( '.fair-events-get-tickets-form' );
		await expect(
			form.locator( `[data-question-key="${ SHARED_KEY }"]` )
		).toHaveAttribute( 'data-required', '0' );
		await fillSignup(
			form,
			`shared.optional.${ Date.now() }@example.test`,
			{}
		);
		await form.locator( '.form-button' ).click();
		await expect(
			page.getByText( 'You have successfully registered', {
				exact: false,
			} )
		).toBeVisible();
	} );

	test( 'a form whose own key matches a shared effective key cannot submit', async ( {
		page,
	} ) => {
		const clash = runScript(
			'seed-event.php',
			'E2E_SEED',
			`free '${ JSON.stringify( { block: 'unified-with-shared-prefix-key' } ) }'`
		);
		try {
			await page.goto( clash.pageUrl );
			const form = page.locator( '.fair-events-get-tickets-form' );
			await expect(
				form.locator( '.fair-events-signup-question-key-conflict' )
			).toContainText( SHARED_KEY );
			await fillSignup(
				form,
				`shared.clash.${ Date.now() }@example.test`,
				{}
			);
			// Still unavailable once the viewer context has settled.
			await page.waitForLoadState( 'networkidle' );
			await expect( form.locator( '.form-button' ) ).toBeDisabled();
			await form.locator( '.form-button' ).click( { force: true } );
			expect( storedSignups( clash.eventDateId ) ).toHaveLength( 0 );
		} finally {
			runScript(
				'cleanup-event.php',
				'E2E_CLEANUP',
				`${ clash.eventId } ${ clash.eventDateId } 0`
			);
		}
	} );

	test( 'removing the shared blocks takes them off the forms and keeps past answers', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto(
			'/wp-admin/admin.php?page=fair-events-settings&tab=event-signup'
		);
		await expect(
			page.locator( '.fair-events-shared-signup-status', {
				hasText: 'No unsaved changes.',
			} )
		).toBeVisible();
		// Delete the only shared block (the optional phone question).
		await page
			.locator(
				'.fair-events-shared-signup-editor [data-type="fair-form/fair-form-phone"]'
			)
			.click();
		await page
			.getByRole( 'toolbar', { name: 'Block tools' } )
			.getByRole( 'button', { name: 'Options' } )
			.click();
		await page.getByRole( 'menuitem', { name: /^Delete/ } ).click();
		await expect(
			page.locator(
				'.fair-events-shared-signup-editor [data-type="fair-form/fair-form-phone"]'
			)
		).toHaveCount( 0 );
		await page
			.getByRole( 'button', { name: 'Save shared signup blocks' } )
			.click();
		await expect(
			page.locator( '.components-notice', {
				hasText: 'Shared signup blocks saved.',
			} )
		).toBeVisible();
		expect(
			wpCli( `option get ${ OPTION }`, { allowFailure: true } )
		).not.toContain( 'fair-form' );

		await page.goto( existingEvent.pageUrl );
		const form = page.locator( '.fair-events-get-tickets-form' );
		await expect(
			form.locator( '[data-question-key="mobile"]' )
		).toBeVisible();
		await expect(
			form.locator( `[data-question-key="${ SHARED_KEY }"]` )
		).toHaveCount( 0 );

		const [ submission ] = storedSubmissions( existingEvent.eventDateId );
		expect( submission.answers.map( ( a ) => a.question_key ) ).toContain(
			SHARED_KEY
		);
	} );
} );

test.describe.serial( 'Polylang language variants of the shared blocks', () => {
	const SETTINGS =
		'/wp-admin/admin.php?page=fair-events-settings&tab=event-signup';
	const EN_KEY = 'shared_en_name';
	const ES_KEY = 'shared_es_name';
	let event;
	let pages;

	const status = ( page, text ) =>
		page.locator( '.fair-events-shared-signup-status', { hasText: text } );

	/**
	 * Open the Event Signup settings for one selection.
	 *
	 * @param {import('@playwright/test').Page} page  Admin page.
	 * @param {string}                          value '' for site-wide, or a language slug.
	 */
	async function openSettings( page, value ) {
		await page.goto( SETTINGS );
		await expect( status( page, 'No unsaved changes.' ) ).toBeVisible();
		await page.getByLabel( 'Edit shared blocks for' ).selectOption( value );
	}

	/**
	 * Delete every block of a type from the Settings editor.
	 *
	 * @param {import('@playwright/test').Page} page Admin page.
	 * @param {string}                          type Block name.
	 */
	async function deleteBlocks( page, type ) {
		const blocks = page.locator(
			`.fair-events-shared-signup-editor [data-type="${ type }"]`
		);
		while ( ( await blocks.count() ) > 0 ) {
			await blocks.first().click();
			await page
				.getByRole( 'toolbar', { name: 'Block tools' } )
				.getByRole( 'button', { name: 'Options' } )
				.click();
			await page.getByRole( 'menuitem', { name: /^Delete/ } ).click();
		}
	}

	/**
	 * Customize a language: start from the site-wide blocks, replace them
	 * with one required short-text question, and save.
	 *
	 * @param {import('@playwright/test').Page} page Admin page.
	 * @param {Object}                          lang { slug, name, key, text }.
	 */
	async function customizeLanguage( page, { slug, name, key, text } ) {
		await openSettings( page, slug );
		await expect(
			page.getByText( 'Using site-wide shared blocks', { exact: true } )
		).toBeVisible();
		await page
			.getByRole( 'button', { name: 'Customize for this language' } )
			.click();
		// The copy starts from the site-wide phone question.
		await expect(
			page.locator(
				'.fair-events-shared-signup-editor [data-type="fair-form/fair-form-phone"]'
			)
		).toHaveCount( 1 );
		// Add the language's own question, then drop the copied one (an
		// emptied editor shows no block appender).
		await insertBlock( page, 'short text', /^Short Text Question$/ );
		await page.keyboard.type( text );
		await page.getByLabel( 'Question key' ).fill( key );
		await page.getByLabel( 'Required' ).check();
		await deleteBlocks( page, 'fair-form/fair-form-phone' );
		await page
			.getByRole( 'button', {
				name: `Save shared signup blocks for ${ name }`,
			} )
			.click();
		await expect(
			page.locator( '.components-notice', {
				hasText: 'Shared signup blocks saved.',
			} )
		).toBeVisible();
	}

	test.beforeAll( () => {
		event = runScript( 'seed-event.php', 'E2E_SEED', 'free' );
		pages = runScript(
			'shared-signup-language-pages.php',
			'E2E_LANG_PAGES',
			`setup ${ event.eventDateId }`
		);
		wpCli(
			`option update ${ OPTION } '<!-- wp:fair-form/fair-form-phone {"questionText":"Site phone","questionKey":"site_phone","required":true} /-->'`
		);
	} );

	test.afterAll( () => {
		wpCli( `option delete ${ OPTION }`, { allowFailure: true } );
		if ( pages ) {
			runScript(
				'shared-signup-language-pages.php',
				'E2E_LANG_PAGES',
				`cleanup ${ pages.en.id } ${ pages.es.id }`
			);
		}
		if ( event ) {
			runScript(
				'cleanup-event.php',
				'E2E_CLEANUP',
				`${ event.eventId } ${ event.eventDateId } 0`
			);
		}
	} );

	test( 'an administrator saves a variant for each language', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await customizeLanguage( page, {
			slug: 'en',
			name: 'English',
			key: 'en_name',
			text: 'Your name in English',
		} );
		await customizeLanguage( page, {
			slug: 'es',
			name: 'Español',
			key: 'es_name',
			text: 'Tu nombre',
		} );

		// Both come back on reload, each with its own question.
		await openSettings( page, 'en' );
		const canvas = page.locator(
			'.fair-events-shared-signup-editor__canvas'
		);
		await expect(
			canvas.getByText( 'Your name in English' )
		).toBeVisible();
		await expect( canvas.getByText( 'Tu nombre' ) ).toHaveCount( 0 );
		await page.getByLabel( 'Edit shared blocks for' ).selectOption( 'es' );
		await expect( canvas.getByText( 'Tu nombre' ) ).toBeVisible();
		await page.getByLabel( 'Edit shared blocks for' ).selectOption( '' );
		await expect( canvas.getByText( 'Site phone' ) ).toBeVisible();
	} );

	for ( const viewport of [
		{ name: 'mobile', width: 390, height: 844 },
		{ name: 'desktop', width: 1280, height: 900 },
	] ) {
		test( `each translated page shows its own variant before the event question (${ viewport.name })`, async ( {
			page,
		} ) => {
			await page.setViewportSize( viewport );
			for ( const [ slug, own, other ] of [
				[ 'en', EN_KEY, ES_KEY ],
				[ 'es', ES_KEY, EN_KEY ],
			] ) {
				await page.goto( pages[ slug ].url );
				const form = page.locator( '.fair-events-get-tickets-form' );
				const shared = form.locator( `[data-question-key="${ own }"]` );
				const eventQuestion = form.locator(
					'[data-question-key="own_q"]'
				);
				await expect( shared ).toBeVisible();
				await expect( eventQuestion ).toBeVisible();
				await expect(
					form.locator( `[data-question-key="${ other }"]` )
				).toHaveCount( 0 );
				await expect(
					form.locator( '[data-question-key="shared_site_phone"]' )
				).toHaveCount( 0 );
				expect( ( await shared.boundingBox() ).y ).toBeLessThan(
					( await eventQuestion.boundingBox() ).y
				);
			}
		} );
	}

	test( 'a signup requires and stores only its own language’s question', async ( {
		page,
	} ) => {
		await page.goto( pages.en.url );
		const form = page.locator( '.fair-events-get-tickets-form' );
		await form.locator( 'input[name="name"]' ).fill( 'Language Visitor' );
		await form
			.locator( 'input[name="email"]' )
			.fill( `lang.variant.${ Date.now() }@example.test` );
		const sharedInput = form.locator(
			`[data-question-key="${ EN_KEY }"] input`
		);
		await form.locator( '.form-button' ).click();
		await expect( sharedInput ).toHaveJSProperty(
			'validity.valueMissing',
			true
		);

		await sharedInput.fill( 'Ada English' );
		await form.locator( '.form-button' ).click();
		await expect(
			page.getByText( 'You have successfully registered', {
				exact: false,
			} )
		).toBeVisible();

		const [ submission ] = storedSubmissions( event.eventDateId );
		const keys = submission.answers.map( ( a ) => a.question_key );
		expect( keys ).toContain( EN_KEY );
		expect( keys ).not.toContain( ES_KEY );
		expect( keys ).not.toContain( 'shared_site_phone' );
	} );

	test( 'an empty variant stays empty and its page submits with only the event question', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await openSettings( page, 'es' );
		await deleteBlocks( page, 'fair-form/fair-form-short-text' );
		await expect(
			page.getByText( 'No shared blocks for this language', {
				exact: true,
			} )
		).toBeVisible();
		await page
			.getByRole( 'button', {
				name: 'Save shared signup blocks for Español',
			} )
			.click();
		await expect(
			page.locator( '.components-notice', {
				hasText: 'Shared signup blocks saved.',
			} )
		).toBeVisible();

		await openSettings( page, 'es' );
		await expect(
			page.getByText( 'No shared blocks for this language', {
				exact: true,
			} )
		).toBeVisible();

		await page.context().clearCookies();
		await page.goto( pages.es.url );
		const form = page.locator( '.fair-events-get-tickets-form' );
		await expect(
			form.locator( '[data-question-key="own_q"]' )
		).toBeVisible();
		await expect(
			form.locator( '[data-question-key^="shared_"]' )
		).toHaveCount( 0 );
		await form
			.locator( 'input[name="name"]' )
			.fill( 'Empty Variant Visitor' );
		await form
			.locator( 'input[name="email"]' )
			.fill( `lang.empty.${ Date.now() }@example.test` );
		await form.locator( '.form-button' ).click();
		await expect(
			page.getByText( 'You have successfully registered', {
				exact: false,
			} )
		).toBeVisible();
	} );

	test( 'restoring the site-wide blocks follows later site-wide edits', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await openSettings( page, 'es' );
		await page
			.getByRole( 'button', { name: 'Use site-wide shared blocks' } )
			.click();
		await expect(
			status( page, 'You have unsaved changes.' )
		).toBeVisible();
		await page
			.getByRole( 'button', {
				name: 'Save shared signup blocks for Español',
			} )
			.click();
		await expect(
			page.locator( '.components-notice', {
				hasText: 'Shared signup blocks saved.',
			} )
		).toBeVisible();
		await openSettings( page, 'es' );
		await expect(
			page.getByText( 'Using site-wide shared blocks', { exact: true } )
		).toBeVisible();

		// A later site-wide edit reaches the Spanish page, not the English one.
		await openSettings( page, '' );
		await insertBlock( page, 'paragraph', /^Paragraph$/ );
		await page.keyboard.type( 'Site-wide note' );
		await page
			.getByRole( 'button', { name: 'Save shared signup blocks' } )
			.click();
		await expect(
			page.locator( '.components-notice', {
				hasText: 'Shared signup blocks saved.',
			} )
		).toBeVisible();

		await page.context().clearCookies();
		await page.goto( pages.es.url );
		const esForm = page.locator( '.fair-events-get-tickets-form' );
		await expect( esForm.getByText( 'Site-wide note' ) ).toBeVisible();
		await expect(
			esForm.locator( '[data-question-key="shared_site_phone"]' )
		).toBeVisible();

		await page.goto( pages.en.url );
		const enForm = page.locator( '.fair-events-get-tickets-form' );
		await expect(
			enForm.locator( `[data-question-key="${ EN_KEY }"]` )
		).toBeVisible();
		await expect( enForm.getByText( 'Site-wide note' ) ).toHaveCount( 0 );

		// The English answer given earlier is still stored.
		const keys = storedSubmissions( event.eventDateId ).flatMap( ( s ) =>
			s.answers.map( ( a ) => a.question_key )
		);
		expect( keys ).toContain( EN_KEY );
	} );
} );

test.describe( 'copying blocks and editing their code', () => {
	const SETTINGS =
		'/wp-admin/admin.php?page=fair-events-settings&tab=event-signup';
	const PARENT = 'fair-events/shared-signup-blocks';
	const CONDITIONAL = `<!-- wp:fair-form/fair-form-conditional {"conditionQuestionKey":"meal","conditionValue":"Vegan"} -->
<!-- wp:paragraph -->
<p>Tell us about allergies.</p>
<!-- /wp:paragraph -->
<!-- /wp:fair-form/fair-form-conditional -->`;
	const RADIO = `<!-- wp:fair-form/fair-form-radio {"questionText":"Meal","questionKey":"meal","required":true} -->
<!-- wp:fair-form/fair-form-option {"value":"Vegan"} /-->

<!-- wp:fair-form/fair-form-option {"value":"Fish"} /-->
<!-- /wp:fair-form/fair-form-radio -->`;
	const paragraph = ( text ) =>
		`<!-- wp:paragraph -->\n<p>${ text }</p>\n<!-- /wp:paragraph -->`;
	// Copied from another site: every kind of block, with nested content.
	const OTHER_SITE = `<!-- wp:heading {"level":3} -->
<h3 class="wp-block-heading">Before you sign up</h3>
<!-- /wp:heading -->

<!-- wp:list -->
<ul class="wp-block-list"><!-- wp:list-item -->
<li>Bring<!-- wp:list -->
<ul class="wp-block-list"><!-- wp:list-item -->
<li>Water</li>
<!-- /wp:list-item --></ul>
<!-- /wp:list --></li>
<!-- /wp:list-item --></ul>
<!-- /wp:list -->

${ RADIO }

${ CONDITIONAL }`;
	const KEYS = 'ControlOrMeta';
	let event;
	let pages;

	const editor = ( page ) =>
		page.locator( '.fair-events-shared-signup-editor__canvas' );
	const code = ( page ) => page.getByLabel( 'Block markup' );
	const view = ( page, name ) =>
		page
			.getByRole( 'group', { name: 'Editor view' } )
			.getByRole( 'button', { name } );
	const visibleNotice = ( page, text ) =>
		page.locator( '.fair-events-shared-signup-tab .components-notice', {
			hasText: text,
		} );
	const select = ( page, slug ) =>
		page.getByLabel( 'Edit shared blocks for' ).selectOption( slug );
	const saved = ( slug = '' ) =>
		wpCli(
			`option get ${ OPTION }${ slug ? `_lang_${ slug }` : '' }`
		).trim();

	/** Save the site-wide blocks directly. */
	const seed = ( markup ) =>
		wpCli( `option update ${ OPTION } '${ markup }'` );

	async function openSettings( page ) {
		await page.goto( SETTINGS );
		await expect(
			page.getByText( 'No unsaved changes.' ).first()
		).toBeVisible();
	}

	async function save( page, name = 'Save shared signup blocks' ) {
		await page.getByRole( 'button', { name, exact: true } ).click();
		await expect(
			visibleNotice( page, 'Shared signup blocks saved.' )
		).toBeVisible();
	}

	/** Replace the whole markup in the code editor. */
	async function writeCode( page, markup ) {
		await view( page, 'Code' ).click();
		await code( page ).fill( markup );
	}

	/** Select every shared block from the caret in the first one. */
	async function selectAll( page, text ) {
		await editor( page ).getByText( text ).click();
		await page.keyboard.press( `${ KEYS }+a` );
		await page.keyboard.press( `${ KEYS }+a` );
		await expect(
			editor( page ).locator( '.is-multi-selected' ).first()
		).toBeVisible();
	}

	/** Open the English page in the post editor, on its signup block. */
	async function openPostEditor( page ) {
		await page.goto(
			`/wp-admin/post.php?post=${ pages.en.id }&action=edit`
		);
		await page.waitForFunction( () =>
			window.wp?.data
				?.select( 'core/block-editor' )
				?.getBlocks()
				.some( ( { name } ) => name === 'fair-events/event-signup' )
		);
		await page.evaluate( () => {
			const { dispatch } = window.wp.data;
			dispatch( 'core/preferences' ).set(
				'core/edit-post',
				'welcomeGuide',
				false
			);
			dispatch( 'core/preferences' ).set(
				'core',
				'enableChoosePatternModal',
				false
			);
		} );
		return page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.locator( '[data-type="fair-events/event-signup"]' );
	}

	/** Markup of the blocks inside the signup block of the post editor. */
	const signupMarkup = ( page ) =>
		page.evaluate( () => {
			const { select: read } = window.wp.data;
			return window.wp.blocks.serialize(
				read( 'core/block-editor' )
					.getBlocks()
					.find( ( { name } ) => name === 'fair-events/event-signup' )
					.innerBlocks
			);
		} );

	test.beforeAll( () => {
		wpCli( `option delete ${ OPTION }`, { allowFailure: true } );
		event = runScript( 'seed-event.php', 'E2E_SEED', 'free' );
		pages = runScript(
			'shared-signup-language-pages.php',
			'E2E_LANG_PAGES',
			`setup ${ event.eventDateId }`
		);
	} );

	test.afterAll( () => {
		wpCli( `option delete ${ OPTION }`, { allowFailure: true } );
		if ( pages ) {
			runScript(
				'shared-signup-language-pages.php',
				'E2E_LANG_PAGES',
				`cleanup ${ pages.en.id } ${ pages.es.id }`
			);
		}
		if ( event ) {
			runScript(
				'cleanup-event.php',
				'E2E_CLEANUP',
				`${ event.eventId } ${ event.eventDateId } 0`
			);
		}
	} );

	test( 'markup from another site is edited as code, saved and restored', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await openSettings( page );
		await writeCode( page, OTHER_SITE );
		await view( page, 'Visual' ).click();
		await expect( editor( page ).getByText( 'Water' ) ).toBeVisible();
		await expect(
			editor( page ).locator( '[data-type="fair-form/fair-form-option"]' )
		).toHaveCount( 2 );

		// The unsaved blocks come back as the same markup.
		await view( page, 'Code' ).click();
		await expect( code( page ) ).toHaveValue( OTHER_SITE );

		await save( page );
		await expect( code( page ) ).toHaveValue( OTHER_SITE );
		await openSettings( page );
		await view( page, 'Code' ).click();
		await expect( code( page ) ).toHaveValue( OTHER_SITE );
	} );

	test( 'blocks copied in Settings paste into a signup block in the post editor', async ( {
		page,
	} ) => {
		seed( OTHER_SITE );
		await loginAsAdmin( page );
		await openSettings( page );
		await selectAll( page, 'Before you sign up' );
		await page.keyboard.press( `${ KEYS }+c` );

		const signup = await openPostEditor( page );
		await signup
			.locator( '[data-type="fair-form/fair-form-short-text"]' )
			.first()
			.click( { position: { x: 5, y: 2 } } );
		await page.evaluate( () => {
			const { select: read, dispatch } = window.wp.data;
			const [ own ] = read( 'core/block-editor' )
				.getBlocks()
				.find(
					( { name } ) => name === 'fair-events/event-signup'
				).innerBlocks;
			dispatch( 'core/block-editor' ).selectBlock( own.clientId, null );
		} );
		await signup
			.locator( '[data-type="fair-form/fair-form-short-text"]' )
			.first()
			.focus();
		await page.keyboard.press( `${ KEYS }+v` );
		await expect.poll( () => signupMarkup( page ) ).toBe( OTHER_SITE );
		expect( await signupMarkup( page ) ).not.toContain( PARENT );
	} );

	test( 'one block and several copied in the post editor paste into Settings', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		wpCli( `option delete ${ OPTION }` );
		const source = await openPostEditor( page );

		// A question with its options, into an empty editor.
		await page.evaluate( ( markup ) => {
			const { select: read, dispatch } = window.wp.data;
			const signup = read( 'core/block-editor' )
				.getBlocks()
				.find( ( { name } ) => name === 'fair-events/event-signup' );
			dispatch( 'core/block-editor' ).replaceInnerBlocks(
				signup.clientId,
				window.wp.blocks.parse( markup )
			);
		}, OTHER_SITE );
		const radio = source.locator(
			'[data-type="fair-form/fair-form-radio"]'
		);
		await radio.focus();
		await page.keyboard.press( `${ KEYS }+c` );

		const settings = await page.context().newPage();
		await openSettings( settings );
		const root = settings.locator( `[data-type="${ PARENT }"]` );
		await root.focus();
		await settings.keyboard.press( `${ KEYS }+v` );
		await expect(
			editor( settings ).locator(
				'[data-type="fair-form/fair-form-option"]'
			)
		).toHaveCount( 2 );

		// All of them, after the question: its key is now used twice.
		await source.getByText( 'Before you sign up' ).click();
		await page.keyboard.press( `${ KEYS }+a` );
		await page.keyboard.press( `${ KEYS }+a` );
		await page.keyboard.press( `${ KEYS }+c` );
		await settings.bringToFront();
		await root.focus();
		await settings.keyboard.press( `${ KEYS }+v` );
		await expect(
			visibleNotice(
				settings,
				'Two shared questions use the key "meal".'
			)
		).toBeVisible();

		await view( settings, 'Code' ).click();
		await expect( code( settings ) ).toHaveValue(
			`${ RADIO }\n\n${ OTHER_SITE }`
		);
		await code( settings ).fill( OTHER_SITE );
		await save( settings );
		await openSettings( settings );
		await view( settings, 'Code' ).click();
		await expect( code( settings ) ).toHaveValue( OTHER_SITE );
	} );

	test( 'cutting every block and pasting them back restores them', async ( {
		page,
	} ) => {
		seed( OTHER_SITE );
		await loginAsAdmin( page );
		await openSettings( page );
		await selectAll( page, 'Before you sign up' );
		await page.keyboard.press( `${ KEYS }+x` );
		await expect(
			editor( page ).locator( `[data-type="${ PARENT }"] [data-type]` )
		).toHaveCount( 0 );
		await page.keyboard.press( `${ KEYS }+v` );
		await view( page, 'Code' ).click();
		await expect( code( page ) ).toHaveValue( OTHER_SITE );
	} );

	test( 'a paste with an unsupported block changes nothing, and text fields keep theirs', async ( {
		page,
	} ) => {
		seed( OTHER_SITE );
		await loginAsAdmin( page );
		await openSettings( page );
		// Real copy events, from a page holding the wanted clipboard.
		const copy = async ( markup ) => {
			const source = await page.context().newPage();
			await source.goto( '/wp-login.php' );
			await source.evaluate( ( html ) => {
				document.addEventListener( 'copy', ( e ) => {
					e.clipboardData.setData( 'text/html', html );
					e.clipboardData.setData( 'text/plain', 'Plain words' );
					e.preventDefault();
				} );
			}, markup );
			await source.keyboard.press( `${ KEYS }+c` );
			await source.close();
			await page.bringToFront();
		};

		await copy(
			`${ paragraph( 'Good' ) }\n\n<!-- wp:image {"id":1} -->\n<figure class="wp-block-image"><img src="x.png" alt=""/></figure>\n<!-- /wp:image -->`
		);
		await editor( page ).getByText( 'Tell us about allergies.' ).click();
		await page.keyboard.press( `${ KEYS }+v` );
		await expect(
			visibleNotice(
				page,
				'Nothing was pasted. The "core/image" block can\'t be used'
			)
		).toBeVisible();
		await expect(
			page.locator( '.fair-events-shared-signup-status' ).first()
		).toHaveText( 'No unsaved changes.' );

		// A question's text is a field: it takes the plain words.
		const question = editor( page )
			.locator( '[data-type="fair-form/fair-form-radio"] textarea' )
			.first();
		await question.click();
		await page.keyboard.press( `${ KEYS }+a` );
		await page.keyboard.press( `${ KEYS }+v` );
		await expect( question ).toHaveValue( 'Plain words' );

		// A question can't go into a list: it is placed after it.
		await copy( RADIO.replaceAll( 'meal', 'drink' ) );
		await editor( page ).getByText( 'Water' ).click();
		await page.keyboard.press( `${ KEYS }+v` );
		await expect(
			page.locator( `[data-type="${ PARENT }"] > [data-type]` ).nth( 2 )
		).toHaveAttribute( 'data-type', 'fair-form/fair-form-radio' );
	} );

	test( 'each selection keeps its own draft, valid or not', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		seed( paragraph( 'Site text' ) );
		await openSettings( page );
		for ( const [ slug, name ] of [
			[ 'en', 'English' ],
			[ 'es', 'Español' ],
		] ) {
			await select( page, slug );
			await page
				.getByRole( 'button', { name: 'Customize for this language' } )
				.click();
			await writeCode( page, paragraph( `${ name } text` ) );
			await save( page, `Save shared signup blocks for ${ name }` );
		}

		// English is left broken, Spanish is edited and saved.
		const broken = '<!-- wp:paragraph -->\n<p>Half';
		await select( page, 'en' );
		await code( page ).fill( broken );
		await view( page, 'Visual' ).click();
		const reason = 'The "core/paragraph" block is never closed.';
		await expect( visibleNotice( page, reason ) ).toBeVisible();
		await page
			.getByRole( 'button', {
				name: 'Save shared signup blocks for English',
			} )
			.click();
		await expect( visibleNotice( page, reason ) ).toBeVisible();

		await select( page, 'es' );
		await code( page ).fill( paragraph( 'Nuevo' ) );
		await save( page, 'Save shared signup blocks for Español' );

		await select( page, 'en' );
		await expect( code( page ) ).toHaveValue( broken );
		await expect( visibleNotice( page, reason ) ).toBeVisible();
		await page
			.getByRole( 'button', { name: /restore the last valid blocks/ } )
			.click();
		await expect( code( page ) ).toHaveValue( paragraph( 'English text' ) );

		page.on( 'dialog', ( dialog ) => dialog.accept() );
		await openSettings( page );
		expect( saved() ).toBe( paragraph( 'Site text' ) );
		expect( saved( 'en' ) ).toBe( paragraph( 'English text' ) );
		expect( saved( 'es' ) ).toBe( paragraph( 'Nuevo' ) );

		// Emptied in code, Spanish shows none; then the site-wide ones again.
		await select( page, 'es' );
		await writeCode( page, '' );
		await save( page, 'Save shared signup blocks for Español' );
		const visitor = await page.context().browser().newPage();
		const form = visitor.locator( '.fair-events-get-tickets-form' );
		await visitor.goto( new URL( pages.es.url, page.url() ).href );
		await expect(
			form.locator( '[data-question-key="own_q"]' )
		).toBeVisible();
		await expect( form.getByText( /Nuevo|Site text/ ) ).toHaveCount( 0 );

		await page
			.getByRole( 'button', { name: 'Use site-wide shared blocks' } )
			.click();
		await save( page, 'Save shared signup blocks for Español' );
		await visitor.reload();
		await expect( form.getByText( 'Site text' ) ).toBeVisible();
		await visitor.close();
	} );

	test( 'saved questions survive edits made while Fair Form is inactive', async ( {
		page,
		pluginState,
	} ) => {
		test.slow();
		await loginAsAdmin( page );
		await openSettings( page );
		const questions = `${ RADIO }\n\n${ CONDITIONAL }`;
		await writeCode( page, `${ paragraph( 'Before' ) }\n\n${ questions }` );
		await save( page );

		pluginState.deactivate( 'fair-form' );
		await openSettings( page );
		await view( page, 'Code' ).click();
		const markup = await code( page ).inputValue();
		await code( page ).fill(
			`${ markup }\n\n${ RADIO.replaceAll( 'meal', 'drink' ) }`
		);
		await view( page, 'Visual' ).click();
		await expect(
			visibleNotice( page, 'can’t be added while Fair Form is inactive' )
		).toBeVisible();

		await code( page ).fill( markup.replace( 'Before', 'Edited' ) );
		await view( page, 'Visual' ).click();
		await expect( editor( page ).getByText( 'Edited' ) ).toBeVisible();
		await save( page );

		pluginState.activate( 'fair-form' );
		await openSettings( page );
		await view( page, 'Code' ).click();
		await expect( code( page ) ).toHaveValue(
			`${ paragraph( 'Edited' ) }\n\n${ questions }`
		);
	} );
} );
