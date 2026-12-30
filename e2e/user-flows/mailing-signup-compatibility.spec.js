/**
 * E2E: the Fair Audience and Fair Form mailing signup blocks keep working
 * after sharing their category panel, lookup and fieldset (#2761).
 *
 * - Saved pages with each canonical block, and a Fair Form saved under the
 *   legacy `fair-audience/fair-form*` names, open without validation errors,
 *   keep their category settings through an edit, save and reopen, and the
 *   legacy blocks convert to the canonical names. The legacy page is checked
 *   on the public site before the editor converts it.
 * - A saved Fair Form renders the configured categories and defaults. With
 *   Fair Audience active, a submission without the mailing opt-in creates no
 *   confirmation; one with it is confirmed through the emailed link and
 *   applies the chosen categories. With Fair Audience inactive, the form
 *   still renders its categories and stores the response.
 *
 * The Fair Audience standalone form's submission is covered by
 * `mailing-signup-submit.spec.js` and
 * `../fair-audience-mailing-signup-weekly-feeds.spec.js`.
 */

import { test, expect } from '../support/plugin-state.js';
import { loginAsAdmin, runScript, wpCli } from '../support/wp-cli.js';
import { dismissWelcomeGuide } from '../support/wp-admin.js';

const SCRIPT = 'mailing-signup-compatibility.php';

const MAILING_BLOCKS = {
	audience: 'fair-audience/mailing-signup',
	form: 'fair-form/fair-form-mailing-signup',
	legacy: 'fair-form/fair-form-mailing-signup',
};

let seed;
const stamp = Date.now();
const emails = {
	noOptIn: `e2e.mailing-compat.none.${ stamp }@example.test`,
	optIn: `e2e.mailing-compat.optin.${ stamp }@example.test`,
	noAudience: `e2e.mailing-compat.noaudience.${ stamp }@example.test`,
};

const category = ( index ) => seed.categories[ index ];

function readState( email, pageId ) {
	return runScript(
		SCRIPT,
		'E2E_MAILING_COMPAT_STATE',
		`state ${ email } ${ pageId }`
	);
}

/**
 * Attributes of the first block with the given name in a page's stored
 * content, or null when the page has no such block.
 *
 * @param {number} pageId    Page ID.
 * @param {string} blockName Block name.
 * @return {Object|null} Attributes.
 */
function savedAttributes( pageId, blockName ) {
	const content = wpCli( `post get ${ pageId } --field=post_content` );
	const escaped = blockName.replace( '/', '\\/' );
	const match = content.match(
		new RegExp( `<!-- wp:${ escaped }(?: (\\{.*?\\}))? \\/-->` )
	);
	if ( ! match ) {
		return null;
	}
	return match[ 1 ] ? JSON.parse( match[ 1 ] ) : {};
}

test.beforeAll( () => {
	seed = runScript( SCRIPT, 'E2E_MAILING_COMPAT_SEED', 'seed' );
} );

test.afterAll( () => {
	if ( ! seed ) {
		return;
	}
	runScript(
		SCRIPT,
		'E2E_MAILING_COMPAT_CLEANUP',
		[
			'cleanup',
			Object.values( seed.pages )
				.map( ( { id } ) => id )
				.join( ',' ),
			seed.categories.map( ( { id } ) => id ).join( ',' ),
			Object.values( emails ).join( ',' ),
		].join( ' ' )
	);
} );

test.describe( 'Saved mailing signup blocks in the editor', () => {
	const invalidBlocks = ( page ) =>
		page.evaluate( () => {
			const editor = window.wp.data.select( 'core/block-editor' );
			return editor
				.getClientIdsWithDescendants()
				.map( ( clientId ) => editor.getBlock( clientId ) )
				.filter( ( block ) => block && false === block.isValid )
				.map( ( block ) => block.name );
		} );

	const blockNames = ( page ) =>
		page.evaluate( () => {
			const editor = window.wp.data.select( 'core/block-editor' );
			return editor
				.getClientIdsWithDescendants()
				.map( ( clientId ) => editor.getBlockName( clientId ) );
		} );

	/**
	 * Open a page in the editor and select its mailing signup block.
	 *
	 * @param {import('@playwright/test').Page} page      Page.
	 * @param {number}                          pageId    Page ID.
	 * @param {string}                          blockName Mailing block name.
	 * @return {Promise<import('@playwright/test').Locator>} Category panel.
	 */
	async function openMailingBlock( page, pageId, blockName ) {
		await page.goto( `/wp-admin/post.php?post=${ pageId }&action=edit` );
		await page
			.frameLocator( '[name="editor-canvas"]' )
			.locator( '.block-editor-iframe__body' )
			.waitFor();
		await dismissWelcomeGuide( page );

		// A legacy block converts itself once the editor allows the
		// canonical block where it sits.
		await page.waitForFunction(
			( name ) =>
				window.wp.data
					.select( 'core/block-editor' )
					.getClientIdsWithDescendants()
					.some(
						( clientId ) =>
							window.wp.data
								.select( 'core/block-editor' )
								.getBlockName( clientId ) === name
					),
			blockName
		);

		await page.evaluate( ( name ) => {
			const editor = window.wp.data.select( 'core/block-editor' );
			const clientId = editor
				.getClientIdsWithDescendants()
				.find( ( id ) => editor.getBlockName( id ) === name );
			window.wp.data
				.dispatch( 'core/block-editor' )
				.selectBlock( clientId );
			window.wp.data
				.dispatch( 'core/edit-post' )
				.openGeneralSidebar( 'edit-post/block' );
		}, blockName );

		const panel = page.locator( '.components-panel__body', {
			has: page.getByRole( 'button', { name: 'Category Preferences' } ),
		} );
		await expect(
			panel.getByLabel( 'Show category preferences' )
		).toBeChecked();
		return panel;
	}

	const fieldset = ( panel, legend ) =>
		panel.locator( 'fieldset', { hasText: legend } );

	for ( const key of Object.keys( MAILING_BLOCKS ) ) {
		test( `${ key } block keeps its category settings through edit, save and reopen`, async ( {
			page,
		} ) => {
			const pageId = seed.pages[ key ].id;
			const blockName = MAILING_BLOCKS[ key ];
			const [ alpha, beta, gamma ] = [ 0, 1, 2 ].map( category );

			if ( 'legacy' === key ) {
				// The alias renders saved content before any editor visit.
				await page.goto( seed.pages.legacy.url );
				const categories = page.locator(
					'.fair-form-mailing-signup-categories'
				);
				await expect( categories.locator( 'legend' ) ).toHaveText(
					'I am interested in:'
				);
				await expect( categories.locator( 'label' ) ).toHaveText( [
					beta.name,
					gamma.name,
				] );
				await expect(
					categories.getByLabel( gamma.name )
				).toBeChecked();
			}

			const validationMessages = [];
			page.on( 'console', ( message ) => {
				if ( /block validation/i.test( message.text() ) ) {
					validationMessages.push( message.text() );
				}
			} );

			await loginAsAdmin( page );
			let panel = await openMailingBlock( page, pageId, blockName );
			expect( await invalidBlocks( page ) ).toEqual( [] );
			if ( 'legacy' === key ) {
				expect(
					( await blockNames( page ) ).filter( ( name ) =>
						name.startsWith( 'fair-audience/' )
					)
				).toEqual( [] );
			}

			const available = fieldset( panel, 'Available categories' );
			const preselected = fieldset( panel, 'Preselected categories' );
			await expect( available.getByLabel( beta.name ) ).toBeChecked();
			await expect( available.getByLabel( gamma.name ) ).toBeChecked();
			await expect(
				available.getByLabel( alpha.name )
			).not.toBeChecked();
			await expect( preselected.getByLabel( alpha.name ) ).toHaveCount(
				0
			);
			await expect( preselected.getByLabel( gamma.name ) ).toBeChecked();

			// Offer Alpha too and preselect it.
			await available.getByLabel( alpha.name ).check();
			await preselected.getByLabel( alpha.name ).check();

			await page.keyboard.press( 'ControlOrMeta+s' );
			await page.waitForFunction( () => {
				const editor = window.wp.data.select( 'core/editor' );
				return ! editor.isSavingPost() && ! editor.isEditedPostDirty();
			} );

			expect( savedAttributes( pageId, blockName ) ).toEqual( {
				showCategories: true,
				categoryIds: [ beta.id, gamma.id, alpha.id ],
				preselectedCategoryIds: [ gamma.id, alpha.id ],
			} );
			if ( 'legacy' === key ) {
				expect(
					wpCli( `post get ${ pageId } --field=post_content` )
				).not.toContain( 'wp:fair-audience/' );
			}

			panel = await openMailingBlock( page, pageId, blockName );
			expect( await invalidBlocks( page ) ).toEqual( [] );
			await expect(
				page
					.frameLocator( '[name="editor-canvas"]' )
					.locator( '.block-editor-warning' )
			).toHaveCount( 0 );
			for ( const cat of [ alpha, beta, gamma ] ) {
				await expect(
					fieldset( panel, 'Available categories' ).getByLabel(
						cat.name
					)
				).toBeChecked();
			}
			await expect(
				fieldset( panel, 'Preselected categories' ).getByLabel(
					beta.name
				)
			).not.toBeChecked();
			expect( validationMessages ).toEqual( [] );
		} );
	}
} );

test.describe( 'Mailing signup inside a saved Fair Form', () => {
	async function openForm( page ) {
		await page.goto( seed.pages.public.url );
		const form = page.locator( '.fair-form-form' );
		const categories = form.locator(
			'.fair-form-mailing-signup-categories'
		);
		await expect( categories.locator( 'legend' ) ).toHaveText(
			'I am interested in:'
		);
		await expect( categories.locator( 'label' ) ).toHaveText( [
			category( 1 ).name,
			category( 2 ).name,
		] );
		await expect(
			categories.getByLabel( category( 1 ).name )
		).not.toBeChecked();
		await expect(
			categories.getByLabel( category( 2 ).name )
		).toBeChecked();
		return form;
	}

	async function submit( form, email ) {
		await form.getByLabel( 'Email' ).fill( email );
		await form.locator( '.fair-form-submit-button' ).click();
		await expect( form.locator( '.fair-form-message' ) ).toHaveText(
			'Thank you for your submission!'
		);
	}

	test( 'confirms the opt-in and applies the chosen categories', async ( {
		page,
	} ) => {
		const pageId = seed.pages.public.id;
		const [ , beta, gamma ] = [ 0, 1, 2 ].map( category );

		let form = await openForm( page );
		await submit( form, emails.noOptIn );
		const withoutOptIn = readState( emails.noOptIn, pageId );
		expect( withoutOptIn.participant ).toMatchObject( {
			status: 'confirmed',
			token: null,
			pending: [],
			categories: [],
		} );

		form = await openForm( page );
		await form.getByLabel( 'Sign me up for the mailing list' ).check();
		await form.getByLabel( beta.name ).check();
		await submit( form, emails.optIn );

		const pending = readState( emails.optIn, pageId );
		expect( pending.participant ).toMatchObject( {
			status: 'confirmed',
			emailProfile: 'minimal',
			requested: true,
		} );
		expect( pending.participant.token ).toEqual( expect.any( String ) );
		expect( [ ...pending.participant.pending ].sort() ).toEqual(
			[ beta.id, gamma.id ].sort()
		);
		expect( pending.participant.categories ).toEqual( [] );

		await page.goto( `/?confirm_email_key=${ pending.participant.token }` );

		const confirmed = readState( emails.optIn, pageId );
		expect( confirmed.participant ).toMatchObject( {
			status: 'confirmed',
			emailProfile: 'marketing',
			requested: false,
		} );
		expect( confirmed.participant.categories ).toEqual(
			[ beta.id, gamma.id ].sort( ( a, b ) => a - b )
		);
		expect( confirmed.submissions ).toBe( withoutOptIn.submissions + 1 );
	} );

	test( 'renders and records the form with Fair Audience inactive', async ( {
		page,
		pluginState,
	} ) => {
		const pageId = seed.pages.public.id;
		const before = readState( emails.noAudience, pageId ).submissions;

		pluginState.deactivate( 'fair-audience-experimental' );
		pluginState.deactivate( 'fair-audience' );

		const form = await openForm( page );
		await form.getByLabel( 'Sign me up for the mailing list' ).check();
		await submit( form, emails.noAudience );

		const state = readState( emails.noAudience, pageId );
		expect( state.participant ).toBeNull();
		expect( state.submissions ).toBe( before + 1 );
	} );
} );
