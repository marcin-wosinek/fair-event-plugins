/**
 * Verifies the category and color controls shared by the Events Calendar and
 * Events Week block editors (#2764): each block instance stores its own
 * categories and colors, Reset all restores the block.json defaults, values
 * survive save and reload, and the public page filters and colors each
 * instance from its own attributes. Previously saved blocks keep their
 * public appearance after an editor resave.
 *
 * Fixtures use unique names per run; the records fixture removes them.
 */

import { test, expect } from './support/fixture-records.js';
import {
	apiFetch,
	dismissWelcomeGuide,
	openAdminApi,
} from './support/wp-admin.js';
import { wpCli } from './support/wp-cli.js';

const CALENDAR = 'fair-events/events-calendar';
const WEEK = 'fair-events/events-week';

const DEFAULT_COLORS = {
	backgroundColor: 'primary',
	textColor: '#ffffff',
	headerBackgroundColor: '#f9f9f9',
};

const COLOR_LABELS = {
	backgroundColor: 'Event Background',
	textColor: 'Event Text',
	headerBackgroundColor: 'Header Background',
};

/**
 * Today's date in the site timezone, so both blocks show the fixture events
 * in their current month and week.
 *
 * @return {string} Y-m-d date.
 */
function siteToday() {
	return wpCli( `eval "echo current_time( 'Y-m-d' );"` ).trim();
}

/**
 * Create the categories and one event in each, dated today.
 *
 * @param {import('@playwright/test').Page} page    Admin page.
 * @param {Object}                          records Fixture records.
 * @param {string}                          label   Unique fixture label.
 * @return {Promise<Object>} Categories and event titles.
 */
async function createCategoryEvents( page, records, label ) {
	const today = siteToday();
	const fixtures = {};
	for ( const key of [ 'first', 'second' ] ) {
		const name = `Appearance ${ key } ${ label }`;
		const category = records.term(
			await apiFetch( page, {
				path: '/wp/v2/categories',
				method: 'POST',
				data: { name, slug: `appearance-${ key }-${ label }` },
			} )
		);
		const title = `Appearance ${ key } event ${ label }`;
		records.eventDate(
			await apiFetch( page, {
				path: '/fair-events/v1/event-dates',
				method: 'POST',
				data: {
					title,
					start_date: today,
					start_time: '10:00:00',
					end_date: today,
					end_time: '11:00:00',
					link_type: 'external',
					external_url: `https://example.com/appearance-${ key }`,
					categories: [ category.id ],
				},
			} )
		);
		fixtures[ key ] = { id: category.id, name, title };
	}
	return fixtures;
}

async function createPage( page, records, title, content = '' ) {
	return records.post(
		await apiFetch( page, {
			path: '/wp/v2/pages',
			method: 'POST',
			data: { title, status: 'publish', content },
		} )
	);
}

async function openEditor( page, postId ) {
	await page.goto( `/wp-admin/post.php?post=${ postId }&action=edit` );
	await dismissWelcomeGuide( page );
	await page
		.frameLocator( '[name="editor-canvas"]' )
		.locator( '.block-editor-iframe__body' )
		.waitFor();
}

/**
 * Select the n-th top-level block and wait for its inspector.
 *
 * @param {import('@playwright/test').Page} page  Editor page.
 * @param {number}                          index Top-level block index.
 */
async function selectBlock( page, index ) {
	await page.evaluate( ( i ) => {
		const { getBlocks } = window.wp.data.select( 'core/block-editor' );
		window.wp.data
			.dispatch( 'core/block-editor' )
			.selectBlock( getBlocks()[ i ].clientId );
	}, index );
	await expect( colorPanel( page ) ).toBeVisible();
}

function colorPanel( page ) {
	return page
		.locator( '.block-editor-panel-color-gradient-settings' )
		.filter( { has: page.getByRole( 'heading', { name: 'Colors' } ) } );
}

async function blockAttributes( page ) {
	return page.evaluate( () =>
		window.wp.data
			.select( 'core/block-editor' )
			.getBlocks()
			.map( ( block ) => ( {
				name: block.name,
				categories: block.attributes.categories,
				backgroundColor: block.attributes.backgroundColor,
				textColor: block.attributes.textColor,
				headerBackgroundColor: block.attributes.headerBackgroundColor,
			} ) )
	);
}

/**
 * Pick distinct colors from the active theme's palette, so the spec works
 * with whichever block theme the site runs (a fresh install activates the
 * release's default theme, whose palette names differ between releases).
 *
 * Only plain hex entries with a unique name and value are used, and the
 * block.json defaults are skipped, so every pick is a visible change.
 *
 * @param {import('@playwright/test').Page} page  Editor page.
 * @param {number}                          count Colors needed.
 * @return {Promise<Object[]>} Palette entries ({ name, color }).
 */
async function themeColors( page, count ) {
	const colors = await page.evaluate( ( defaults ) => {
		const settings = window.wp.data
			.select( 'core/block-editor' )
			.getSettings();
		const palette = settings.__experimentalFeatures?.color?.palette || {};
		const theme = palette.theme || settings.colors || [];
		const all = [
			...( palette.theme || [] ),
			...( palette.default || [] ),
			...( palette.custom || [] ),
			...( settings.colors || [] ),
		];
		const nameCount = ( name ) =>
			new Set(
				all
					.filter( ( entry ) => entry.name === name )
					.map( ( entry ) => entry.color.toLowerCase() )
			).size;
		const seen = new Set(
			defaults.map( ( value ) => value.toLowerCase() )
		);
		const picked = [];
		for ( const { name, color } of theme ) {
			const value = ( color || '' ).toLowerCase();
			if (
				! name ||
				! /^#[0-9a-f]{3,8}$/.test( value ) ||
				seen.has( value ) ||
				nameCount( name ) !== 1
			) {
				continue;
			}
			seen.add( value );
			picked.push( { name, color } );
		}
		return picked;
	}, Object.values( DEFAULT_COLORS ) );
	if ( colors.length < count ) {
		throw new Error(
			`Theme palette has ${ colors.length } usable colors, need ${ count }`
		);
	}
	return colors.slice( 0, count );
}

function colorDropdown( page, attribute ) {
	return colorPanel( page ).getByRole( 'button', {
		name: COLOR_LABELS[ attribute ],
	} );
}

function colorPopover( page ) {
	return page.locator(
		'.block-editor-panel-color-gradient-settings__dropdown-content'
	);
}

async function openColor( page, attribute ) {
	await colorDropdown( page, attribute ).click();
	await expect( colorPopover( page ) ).toHaveCount( 1 );
}

async function closeColor( page, attribute ) {
	await colorDropdown( page, attribute ).click();
	await expect( colorPopover( page ) ).toHaveCount( 0 );
}

async function pickColor( page, attribute, paletteName ) {
	await openColor( page, attribute );
	await colorPopover( page )
		.getByRole( 'option', { name: paletteName, exact: true } )
		.click();
	await closeColor( page, attribute );
}

/**
 * Read the value the sidebar's color picker reports as selected.
 *
 * @param {import('@playwright/test').Page} page      Editor page.
 * @param {string}                          attribute Color attribute.
 * @return {Promise<string>} Accessible description of the selected color.
 */
async function sidebarColor( page, attribute ) {
	await openColor( page, attribute );
	const description = await colorPopover( page )
		.locator( '.components-color-palette__custom-color-button' )
		.getAttribute( 'aria-label' );
	await closeColor( page, attribute );
	return description;
}

async function expectSidebarColors( page, colors ) {
	for ( const [ attribute, value ] of Object.entries( colors ) ) {
		expect( await sidebarColor( page, attribute ) ).toContain(
			`value of "${ value }"`
		);
	}
}

async function resetAllColors( page ) {
	const toggle = colorPanel( page ).getByRole( 'button', {
		name: 'Colors options',
	} );
	await toggle.click();
	await page.getByRole( 'menuitem', { name: 'Reset all' } ).click();
	if ( 'true' === ( await toggle.getAttribute( 'aria-expanded' ) ) ) {
		await page.keyboard.press( 'Escape' );
	}
	await expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );
}

function categoryCheckbox( page, name ) {
	return page.getByLabel( name, { exact: true } );
}

async function savePage( page ) {
	await page.getByRole( 'button', { name: 'Save', exact: true } ).click();
	await expect
		.poll( () =>
			page.evaluate( () => {
				const editor = window.wp.data.select( 'core/editor' );
				return ! editor.isSavingPost() && ! editor.isEditedPostDirty();
			} )
		)
		.toBe( true );
}

/**
 * Block comments of the saved page, as stored.
 *
 * @param {import('@playwright/test').Page} page   Admin page.
 * @param {number}                          postId Page ID.
 * @return {Promise<string[]>} Block comment openers.
 */
async function savedBlockComments( page, postId ) {
	const saved = await apiFetch( page, {
		path: `/wp/v2/pages/${ postId }?context=edit`,
	} );
	return saved.content.raw.match( /<!-- wp:fair-events\/[^>]*-->/g ) || [];
}

/**
 * Public appearance of every Calendar and Week block, in page order.
 *
 * @param {import('@playwright/test').Page} page   Page.
 * @param {string}                          url    Public URL.
 * @param {string[]}                        titles Fixture event titles.
 * @return {Promise<Object[]>} Per-block fixture events and color values.
 */
async function publicAppearance( page, url, titles ) {
	await page.goto( url );
	await expect(
		page.locator(
			'.wp-block-fair-events-events-calendar, .wp-block-fair-events-events-week'
		)
	).not.toHaveCount( 0 );
	return page.evaluate( ( fixtureTitles ) => {
		const blocks = document.querySelectorAll(
			'.wp-block-fair-events-events-calendar, .wp-block-fair-events-events-week'
		);
		return [ ...blocks ].map( ( block ) => {
			const items = [
				...block.querySelectorAll( '.event-item, .week-event' ),
			].filter( ( item ) =>
				fixtureTitles.includes(
					item
						.querySelector( '.event-title, .week-event-title' )
						.textContent.trim()
				)
			);
			const styleOf = ( element, property ) =>
				element
					? element.style.getPropertyValue( property ).trim()
					: null;
			return {
				type: block.classList.contains(
					'wp-block-fair-events-events-week'
				)
					? 'week'
					: 'calendar',
				events: [
					...new Set(
						items.map( ( item ) =>
							item
								.querySelector(
									'.event-title, .week-event-title'
								)
								.textContent.trim()
						)
					),
				].sort(),
				eventColors: [
					...new Set(
						items.map(
							( item ) =>
								`${ styleOf(
									item,
									'--event-bg-color'
								) } / ${ styleOf(
									item,
									'--event-text-color'
								) }`
						)
					),
				],
				header: styleOf(
					block.querySelector( '.fair-events-navigation' ),
					'--fair-events-header-bg'
				),
			};
		} );
	}, titles );
}

function cssColor( value ) {
	return /^[a-z0-9]+(-[a-z0-9]+)*$/.test( value )
		? `var(--wp--preset--color--${ value })`
		: value;
}

function expectedAppearance( type, events, colors ) {
	return {
		type,
		events: [ ...events ].sort(),
		eventColors: [
			`${ cssColor( colors.backgroundColor ) } / ${ cssColor(
				colors.textColor
			) }`,
		],
		header: cssColor( colors.headerBackgroundColor ),
	};
}

test.describe( 'Calendar and Week block appearance controls', () => {
	test( 'new blocks keep per-instance categories and colors through save, reload and reset', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 180_000 );
		await page.setViewportSize( { width: 1400, height: 1000 } );
		await openAdminApi( page );

		const label = `${ Date.now() }`;
		const { first, second } = await createCategoryEvents(
			page,
			records,
			label
		);
		const titles = [ first.title, second.title ];
		const editedPage = await createPage(
			page,
			records,
			`Block appearance ${ label }`
		);
		const pageUrl = editedPage.link || `/?page_id=${ editedPage.id }`;

		await openEditor( page, editedPage.id );
		// An empty page opens the starter-pattern chooser over the editor.
		const patternChooser = page.getByRole( 'dialog', {
			name: /pattern/i,
		} );
		if (
			await patternChooser
				.waitFor( { timeout: 10_000 } )
				.then( () => true )
				.catch( () => false )
		) {
			await patternChooser
				.getByRole( 'button', { name: 'Close' } )
				.click();
			await expect( patternChooser ).toHaveCount( 0 );
		}
		await page.evaluate(
			( names ) => {
				const { createBlock } = window.wp.blocks;
				window.wp.data
					.dispatch( 'core/block-editor' )
					.insertBlocks(
						names.map( ( name ) => createBlock( name ) )
					);
			},
			[ CALENDAR, WEEK, WEEK ]
		);

		const [ c1, c2, c3, c4, c5 ] = await themeColors( page, 5 );
		const calendarPicks = {
			backgroundColor: c1,
			textColor: c2,
			headerBackgroundColor: c3,
		};
		// The Week shares one color with the Calendar but in another role.
		const weekPicks = {
			backgroundColor: c4,
			textColor: c3,
			headerBackgroundColor: c5,
		};
		const colorValues = ( picks ) =>
			Object.fromEntries(
				Object.entries( picks ).map( ( [ attribute, entry ] ) => [
					attribute,
					entry.color,
				] )
			);
		const calendarColors = colorValues( calendarPicks );
		const weekColors = colorValues( weekPicks );

		// Calendar: first category, theme colors.
		await selectBlock( page, 0 );
		await categoryCheckbox( page, first.name ).check();
		for ( const [ attribute, entry ] of Object.entries( calendarPicks ) ) {
			await pickColor( page, attribute, entry.name );
		}

		// First Week: second category, other colors. The second Week stays
		// untouched.
		await selectBlock( page, 1 );
		await expect( categoryCheckbox( page, first.name ) ).not.toBeChecked();
		await categoryCheckbox( page, second.name ).check();
		for ( const [ attribute, entry ] of Object.entries( weekPicks ) ) {
			await pickColor( page, attribute, entry.name );
		}

		const configured = [
			{ name: CALENDAR, categories: [ first.id ], ...calendarColors },
			{ name: WEEK, categories: [ second.id ], ...weekColors },
			{ name: WEEK, categories: [], ...DEFAULT_COLORS },
		];
		expect( await blockAttributes( page ) ).toEqual( configured );

		await savePage( page );
		await page.reload();
		await openEditor( page, editedPage.id );
		expect( await blockAttributes( page ) ).toEqual( configured );

		await selectBlock( page, 0 );
		await expect( categoryCheckbox( page, first.name ) ).toBeChecked();
		await expect( categoryCheckbox( page, second.name ) ).not.toBeChecked();
		await expectSidebarColors( page, calendarColors );

		await selectBlock( page, 1 );
		await expect( categoryCheckbox( page, first.name ) ).not.toBeChecked();
		await expect( categoryCheckbox( page, second.name ) ).toBeChecked();
		await expectSidebarColors( page, weekColors );

		await selectBlock( page, 2 );
		await expect( categoryCheckbox( page, first.name ) ).not.toBeChecked();
		await expect( categoryCheckbox( page, second.name ) ).not.toBeChecked();
		await expectSidebarColors( page, DEFAULT_COLORS );

		expect( await publicAppearance( page, pageUrl, titles ) ).toEqual( [
			expectedAppearance( 'calendar', [ first.title ], calendarColors ),
			expectedAppearance( 'week', [ second.title ], weekColors ),
			expectedAppearance( 'week', titles, DEFAULT_COLORS ),
		] );

		// Reset the Calendar's colors: only that instance changes.
		await openEditor( page, editedPage.id );
		await selectBlock( page, 0 );
		await resetAllColors( page );
		const calendarReset = [
			{ ...configured[ 0 ], ...DEFAULT_COLORS },
			configured[ 1 ],
			configured[ 2 ],
		];
		expect( await blockAttributes( page ) ).toEqual( calendarReset );
		await savePage( page );
		await page.reload();
		await openEditor( page, editedPage.id );
		expect( await blockAttributes( page ) ).toEqual( calendarReset );
		await selectBlock( page, 0 );
		await expectSidebarColors( page, DEFAULT_COLORS );

		expect( await publicAppearance( page, pageUrl, titles ) ).toEqual( [
			expectedAppearance( 'calendar', [ first.title ], DEFAULT_COLORS ),
			expectedAppearance( 'week', [ second.title ], weekColors ),
			expectedAppearance( 'week', titles, DEFAULT_COLORS ),
		] );

		// Reset the Week's colors and drop its category.
		await openEditor( page, editedPage.id );
		await selectBlock( page, 1 );
		await resetAllColors( page );
		await categoryCheckbox( page, second.name ).uncheck();
		const allReset = [
			calendarReset[ 0 ],
			{ name: WEEK, categories: [], ...DEFAULT_COLORS },
			configured[ 2 ],
		];
		expect( await blockAttributes( page ) ).toEqual( allReset );
		await savePage( page );
		await page.reload();
		await openEditor( page, editedPage.id );
		expect( await blockAttributes( page ) ).toEqual( allReset );
		await selectBlock( page, 1 );
		await expect( categoryCheckbox( page, second.name ) ).not.toBeChecked();
		await expectSidebarColors( page, DEFAULT_COLORS );

		expect( await publicAppearance( page, pageUrl, titles ) ).toEqual( [
			expectedAppearance( 'calendar', [ first.title ], DEFAULT_COLORS ),
			expectedAppearance( 'week', titles, DEFAULT_COLORS ),
			expectedAppearance( 'week', titles, DEFAULT_COLORS ),
		] );
	} );

	test( 'previously saved blocks keep their settings and public appearance after a resave', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 120_000 );
		await page.setViewportSize( { width: 1400, height: 1000 } );
		await openAdminApi( page );

		const label = `${ Date.now() }`;
		const { first, second } = await createCategoryEvents(
			page,
			records,
			label
		);
		const titles = [ first.title, second.title ];

		const calendarColors = {
			backgroundColor: '#123456',
			textColor: '#fedcba',
			headerBackgroundColor: 'accent-2',
		};
		const weekColors = {
			backgroundColor: 'accent-3',
			textColor: '#000000',
			headerBackgroundColor: '#eeeeee',
		};
		const blockComment = ( name, attributes ) =>
			attributes
				? `<!-- wp:${ name } ${ JSON.stringify( attributes ) } /-->`
				: `<!-- wp:${ name } /-->`;
		const seeded = [
			blockComment( CALENDAR, {
				categories: [ first.id ],
				...calendarColors,
			} ),
			blockComment( CALENDAR ),
			blockComment( WEEK, { categories: [ second.id ], ...weekColors } ),
			blockComment( WEEK ),
		];
		const savedPage = await createPage(
			page,
			records,
			`Saved block appearance ${ label }`,
			seeded.join( '\n\n' )
		);
		const pageUrl = savedPage.link || `/?page_id=${ savedPage.id }`;

		const expected = [
			expectedAppearance( 'calendar', [ first.title ], calendarColors ),
			expectedAppearance( 'calendar', titles, DEFAULT_COLORS ),
			expectedAppearance( 'week', [ second.title ], weekColors ),
			expectedAppearance( 'week', titles, DEFAULT_COLORS ),
		];
		const baseline = await publicAppearance( page, pageUrl, titles );
		expect( baseline ).toEqual( expected );

		await openEditor( page, savedPage.id );
		expect( await blockAttributes( page ) ).toEqual( [
			{ name: CALENDAR, categories: [ first.id ], ...calendarColors },
			{ name: CALENDAR, categories: [], ...DEFAULT_COLORS },
			{ name: WEEK, categories: [ second.id ], ...weekColors },
			{ name: WEEK, categories: [], ...DEFAULT_COLORS },
		] );

		await selectBlock( page, 0 );
		await expect( categoryCheckbox( page, first.name ) ).toBeChecked();
		await expectSidebarColors( page, calendarColors );
		await selectBlock( page, 2 );
		await expect( categoryCheckbox( page, second.name ) ).toBeChecked();
		await expectSidebarColors( page, weekColors );

		// Resave without changes.
		await page.evaluate( () =>
			window.wp.data.dispatch( 'core/editor' ).savePost()
		);
		await expect
			.poll( () =>
				page.evaluate( () =>
					window.wp.data.select( 'core/editor' ).isSavingPost()
				)
			)
			.toBe( false );

		expect( await savedBlockComments( page, savedPage.id ) ).toEqual(
			seeded
		);
		expect( await publicAppearance( page, pageUrl, titles ) ).toEqual(
			baseline
		);
	} );
} );
