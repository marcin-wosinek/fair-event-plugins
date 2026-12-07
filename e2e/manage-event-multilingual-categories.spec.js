import { test, expect } from '@playwright/test';
import { openAdminApi } from './support/wp-admin.js';
import {
	eventFixtures,
	restoreOptions,
	runTeardown,
} from './support/event-fixtures.js';

// The test-only Polylang term-language map and category-assignment override
// (fair-e2e-support.php) the cases set. Teardown deletes both and checks
// they are gone, so no later spec sees translated categories.
const CLEARED_LANGUAGE_FIXTURES = {
	fair_e2e_polylang_term_languages: undefined,
	fair_e2e_category_assignment: undefined,
};

// Opens an admin page with wp.apiFetch and returns a caller for it.
async function openApi( page ) {
	await openAdminApi( page );
	return async ( path, method = 'GET', data ) =>
		page.evaluate( ( options ) => window.wp.apiFetch( options ), {
			path,
			method,
			data,
		} );
}

// Clicks Save Event and checks the PUT this click sent for the event date,
// so a failed save names its selection, status, saved IDs and notice. The
// trace is attached to the test report even when the test passes.
async function saveEvent( page, dateId, selectedIds, step ) {
	const root = page.locator( '#fair-events-manage-event-root' );
	const responsePromise = page.waitForResponse(
		( response ) =>
			// apiFetch's http-v1 middleware sends PUT as an overridden POST.
			response.request().method() !== 'GET' &&
			new RegExp(
				`fair-events(/|%2F)v1(/|%2F)event-dates(/|%2F)${ dateId }(\\?|$|&)`
			).test( response.url() )
	);
	// An open suggestion list in the categories field takes layout space and
	// closes when the field loses focus, which pulls the Save button up
	// between the press and the release of the click. The release then lands
	// on another element and no save is sent (#2667). Closing the list first
	// leaves the button where Playwright found it.
	await page.evaluate( () => document.activeElement?.blur() );
	await page.getByRole( 'button', { name: 'Save Event' } ).click();
	const response = await responsePromise;
	const body = await response.json().catch( () => null );
	const savedIds = ( body?.categories || [] ).map( ( cat ) => cat.id );
	const notice = await root
		.locator( '.components-notice__content' )
		.allTextContents();
	await test.info().attach( `save-${ step }`, {
		contentType: 'application/json',
		body: JSON.stringify(
			{
				step,
				selectedIds,
				status: response.status(),
				savedIds,
				notices: notice,
			},
			null,
			2
		),
	} );
	expect( response.status(), `${ step }: save status` ).toBe( 200 );
	expect( [ ...savedIds ].sort(), `${ step }: saved IDs` ).toEqual(
		[ ...selectedIds ].sort()
	);
	await expect(
		root.getByText( 'Event updated successfully.' )
		// Saving reassigns terms, which can be slow on a busy site.
	).toBeVisible( { timeout: 15_000 } );
}

test( 'editor retains categories from both languages after save and reopen', async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	const fixtures = eventFixtures();
	const api = await openApi( page );
	const suffix = Date.now();
	const cats = [];
	let post;
	let date;
	let labels;
	let created;
	try {
		for ( let index = 0; index < 4; index++ ) {
			const cat = await api( '/wp/v2/categories', 'POST', {
				name: `Editor category ${ index } ${ suffix }`,
			} );
			fixtures.term( 'category', cat.id );
			cats.push( cat );
		}
		await api( '/fair-e2e/v1/term-languages', 'POST', {
			languages: Object.fromEntries(
				cats.map( ( cat, index ) => [
					cat.id,
					{
						slug: index < 2 ? 'en' : 'es',
						name: index < 2 ? 'English' : 'Español',
					},
				] )
			),
		} );
		const options = await api(
			'/fair-events/v1/sources/categories?all_languages=true'
		);
		labels = cats.map( ( cat ) => {
			const option = options.find( ( item ) => item.id === cat.id );
			return option.language
				? `${ option.name } — ${ option.language }`
				: option.name;
		} );
		post = await api( '/wp/v2/fair_event', 'POST', {
			title: `Editor post ${ suffix }`,
			status: 'publish',
		} );
		fixtures.post( post.id );
		date = await api( '/fair-events/v1/event-dates', 'POST', {
			title: `Editor event ${ suffix }`,
			start_date: '2031-02-01',
			start_time: '10:00:00',
			end_date: '2031-02-01',
			end_time: '12:00:00',
		} );
		fixtures.eventDate( date.id );
		await api( `/fair-events/v1/event-dates/${ date.id }`, 'PUT', {
			event_id: post.id,
		} );
		await api( '/fair-e2e/v1/category-assignment', 'POST', {
			post_id: post.id,
			allowed_ids: cats.slice( 0, 2 ).map( ( cat ) => cat.id ),
		} );
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ date.id }`
		);
		const field = page.getByRole( 'combobox', { name: 'Categories' } );
		for ( const label of labels ) {
			await field.fill( label );
			await field.press( 'Enter' );
		}
		await saveEvent(
			page,
			date.id,
			cats.map( ( cat ) => cat.id ),
			'first save'
		);
		const saved = await api( `/fair-events/v1/event-dates/${ date.id }` );
		expect( saved.categories.map( ( cat ) => cat.id ).sort() ).toEqual(
			cats.map( ( cat ) => cat.id ).sort()
		);
		await page.reload();
		for ( const cat of cats ) {
			await expect( page.getByText( cat.name ).first() ).toBeVisible();
		}
		// The saved event's own categories carry no language, and race
		// against the all-languages options fetch; reopening must still show
		// each token with its language label, not the bare name (#1636).
		await expect
			.poll( () =>
				page
					.locator(
						'.components-form-token-field__token-text > [aria-hidden="true"]'
					)
					.allTextContents()
			)
			.toEqual( expect.arrayContaining( labels ) );
		const reopened = await api(
			`/fair-events/v1/event-dates/${ date.id }`
		);
		expect( reopened.categories.map( ( cat ) => cat.id ).sort() ).toEqual(
			cats.map( ( cat ) => cat.id ).sort()
		);

		// Remove one language's category and create a new one in the same
		// shared input, then save and reopen (#2292).
		const tokens = page.locator( '.components-form-token-field__token' );
		await tokens
			.filter( { hasText: labels[ 3 ] } )
			.getByRole( 'button', { name: 'Remove item' } )
			.click();
		const createdName = `Editor created ${ suffix }`;
		await field.fill( createdName );
		await field.press( 'Enter' );
		await expect
			.poll( async () => {
				const found = await api(
					`/wp/v2/categories?search=${ encodeURIComponent(
						createdName
					) }`
				);
				created = found.find( ( cat ) => cat.name === createdName );
				if ( created ) {
					fixtures.term( 'category', created.id );
				}
				return !! created;
			} )
			.toBe( true );
		await saveEvent(
			page,
			date.id,
			[ ...cats.slice( 0, 3 ).map( ( cat ) => cat.id ), created.id ],
			'second save'
		);
		const edited = await api( `/fair-events/v1/event-dates/${ date.id }` );
		const expectedIds = [
			...cats.slice( 0, 3 ).map( ( cat ) => cat.id ),
			created.id,
		].sort();
		expect( edited.categories.map( ( cat ) => cat.id ).sort() ).toEqual(
			expectedIds
		);
		await page.reload();
		await expect
			.poll( () =>
				page
					.locator(
						'.components-form-token-field__token-text > [aria-hidden="true"]'
					)
					.allTextContents()
			)
			.toEqual( expect.arrayContaining( labels.slice( 0, 3 ) ) );
		await expect(
			page
				.locator(
					'.components-form-token-field__token-text > [aria-hidden="true"]'
				)
				.filter( { hasText: labels[ 3 ] } )
		).toHaveCount( 0 );
	} finally {
		await runTeardown( [
			[
				'clear language fixtures',
				() => restoreOptions( CLEARED_LANGUAGE_FIXTURES ),
			],
			[ 'remove fixtures', () => fixtures.remove() ],
		] );
	}
} );

test( 'quick add saves the chosen one of two same-named categories', async ( {
	page,
} ) => {
	test.setTimeout( 90_000 );
	const fixtures = eventFixtures();
	const api = await openApi( page );
	const suffix = Date.now();
	const name = `Quick same ${ suffix }`;
	const cats = [];
	let date;
	try {
		// WordPress rejects identical sibling names, so the Spanish term
		// shares the English term's name under a different parent.
		const parent = await api( '/wp/v2/categories', 'POST', {
			name: `Quick parent ${ suffix }`,
		} );
		cats.push( parent );
		fixtures.term( 'category', parent.id );
		const english = await api( '/wp/v2/categories', 'POST', { name } );
		cats.push( english );
		fixtures.term( 'category', english.id );
		const spanish = await api( '/wp/v2/categories', 'POST', {
			name,
			parent: parent.id,
		} );
		cats.push( spanish );
		fixtures.term( 'category', spanish.id );
		await api( '/fair-e2e/v1/term-languages', 'POST', {
			languages: {
				[ english.id ]: { slug: 'en', name: 'English' },
				[ spanish.id ]: { slug: 'es', name: 'Español' },
			},
		} );

		await page.goto(
			'/wp-admin/admin.php?page=fair-events-calendar&month=2031-03'
		);
		await page.getByRole( 'button', { name: 'Add event' } ).first().click();
		await page.getByLabel( 'Title' ).fill( `Quick event ${ suffix }` );
		const field = page.getByRole( 'combobox', { name: 'Categories' } );
		await field.fill( name );
		await expect(
			page.getByRole( 'option', { name: `${ name } — English` } )
		).toBeVisible();
		await expect(
			page.getByRole( 'option', { name: `${ name } — Español` } )
		).toBeVisible();
		for ( const label of [
			`${ name } — Español`,
			`${ name } — English`,
		] ) {
			await field.fill( label );
			await field.press( 'Enter' );
		}
		await page
			.locator( '.components-form-token-field__token' )
			.filter( { hasText: `${ name } — English` } )
			.getByRole( 'button', { name: 'Remove item' } )
			.click();

		const responsePromise = page.waitForResponse(
			( response ) =>
				response.request().method() === 'POST' &&
				/fair-events(\/|%2F)v1(\/|%2F)event-dates(\?|$|&)/.test(
					response.url()
				)
		);
		await page.getByRole( 'button', { name: 'Create Event' } ).click();
		date = await ( await responsePromise ).json();
		fixtures.eventDate( date.id );
		if ( date.event_id ) {
			fixtures.post( date.event_id );
		}
		const saved = await api( `/fair-events/v1/event-dates/${ date.id }` );
		expect( saved.categories.map( ( cat ) => cat.id ) ).toEqual( [
			spanish.id,
		] );
	} finally {
		await runTeardown( [
			[
				'clear language fixtures',
				() => restoreOptions( CLEARED_LANGUAGE_FIXTURES ),
			],
			[ 'remove fixtures', () => fixtures.remove() ],
		] );
	}
} );
