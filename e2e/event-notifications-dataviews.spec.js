/**
 * E2E: the Event notifications list on WordPress DataViews (#2829).
 *
 * A list of several pages is searched, filtered by feed and paged as a
 * whole, with the view kept in the URL through direct links and the
 * browser's Back and Forward buttons. A notification with an unsaved draft
 * and a history is duplicated and its copy deleted from the row menu. On a
 * phone, the table scrolls inside its frame and each row's name and actions
 * stay in reach.
 *
 * No mail leaves the host: fair-e2e-support.php captures wp_mail().
 */

import { test, expect } from '@playwright/test';
import {
	loginAsAdmin,
	resetCapturedMail,
	runScript,
} from './support/wp-cli.js';

const LIST_URL = '/wp-admin/admin.php?page=fair-events-event-notifications';
const suffix = `e2e2829-${ Date.now() }`;
const LABEL = `paged-${ suffix }`;

const ids = [];
let feeds = null;

function fixture( args ) {
	return runScript(
		'notification-configurations-fixture.php',
		'E2E_NOTIFICATION_CONFIGURATIONS',
		args
	);
}

function list( page ) {
	return page.getByRole( 'region', { name: 'Notifications', exact: true } );
}

// The listed rows, without the header.
function rows( page ) {
	return list( page ).locator( 'tbody' ).getByRole( 'row' );
}

function rowOf( page, name ) {
	return rows( page ).filter( {
		has: page.getByRole( 'link', { name, exact: true } ),
	} );
}

function rowMenu( page, name ) {
	return rowOf( page, name ).getByRole( 'button', {
		name: 'Actions',
		exact: true,
	} );
}

async function chooseAction( page, name, action ) {
	await rowMenu( page, name ).click();
	await page.getByRole( 'menuitem', { name: action, exact: true } ).click();
}

test.beforeAll( () => {
	resetCapturedMail();
	const seeded = fixture( `seed-feeds ${ suffix }` );
	feeds = seeded.feeds;
	ids.push( ...seeded.configurations );
	for ( const [ feed, count, label ] of [
		[ feeds.north, 23, `${ LABEL }-north` ],
		[ feeds.south, 2, `${ LABEL }-south` ],
	] ) {
		ids.push(
			...fixture( `seed-many ${ feed.slug } ${ count } ${ label }` )
				.configurations
		);
	}
} );

test.afterAll( () => {
	if ( ids.length ) {
		fixture( `remove ${ ids.join( ' ' ) }` );
		runScript(
			'notification-history-fixture.php',
			'E2E_NOTIFICATION_HISTORY',
			`clear ${ ids.join( ' ' ) }`
		);
	}
	if ( feeds ) {
		fixture(
			`remove-feeds ${ Object.values( feeds )
				.map( ( feed ) => feed.id )
				.join( ' ' ) }`
		);
	}
	resetCapturedMail();
} );

test( 'searches, filters and pages the whole list with the view in the URL', async ( {
	page,
} ) => {
	await loginAsAdmin( page );
	const search = page.getByRole( 'textbox', {
		name: 'Search notifications',
	} );
	const feed = page.getByRole( 'combobox', { name: 'Event feed' } );

	// A direct link opens its page of the 25 matches.
	await page.goto( `${ LIST_URL }&s=${ LABEL }&list_page=2` );
	await expect( page.getByText( '21–25 of 25 notifications' ) ).toBeVisible();
	await expect( search ).toHaveValue( LABEL );
	await expect( rows( page ) ).toHaveCount( 5 );
	await expect( rowOf( page, `${ LABEL }-south 02` ) ).toHaveCount( 1 );

	// Pages are links, so another page can open in a new tab.
	const previous = page.getByRole( 'link', { name: 'Previous page' } );
	await expect( previous ).toHaveAttribute(
		'href',
		new RegExp( `s=${ LABEL }` )
	);
	await previous.click();
	await expect( rows( page ) ).toHaveCount( 20 );
	await expect( rowOf( page, `${ LABEL }-north 01` ) ).toHaveCount( 1 );
	await page.getByRole( 'link', { name: 'Next page' } ).click();
	await expect( page ).toHaveURL( /list_page=2/ );
	await expect( rows( page ) ).toHaveCount( 5 );

	// The feed is matched before paging, and starts at the first page.
	await feed.selectOption( feeds.south.slug );
	await expect( page ).not.toHaveURL( /list_page=/ );
	await expect( rows( page ) ).toHaveCount( 2 );
	await expect( page.getByText( '2 notifications' ) ).toBeVisible();

	await page.goBack();
	await expect( page ).toHaveURL( /list_page=2/ );
	await expect( feed ).toHaveValue( '' );
	await expect( rows( page ) ).toHaveCount( 5 );
	await page.goForward();
	await expect( feed ).toHaveValue( feeds.south.slug );
	await expect( rows( page ) ).toHaveCount( 2 );

	// Narrowing the search on a later page returns to the first.
	await page.goBack();
	await expect( rows( page ) ).toHaveCount( 5 );
	await search.fill( `${ LABEL }-north 0` );
	await expect( page ).not.toHaveURL( /list_page=/ );
	await expect( rows( page ) ).toHaveCount( 9 );
} );

test( 'duplicates a notification with a draft and deletes only the copy', async ( {
	page,
} ) => {
	const name = `North digest ${ suffix }`;
	const copyName = `Copy of ${ name }`;
	const id = ids[ 0 ];
	await loginAsAdmin( page );

	// Turned on, with one scheduled send in its history.
	await page.goto( `${ LIST_URL }&configuration=${ id }` );
	await page
		.getByLabel( 'Skip the email when the week has no events' )
		.uncheck();
	await page.getByLabel( 'Email the weekly summary to this address' ).check();
	await page
		.getByRole( 'button', { name: 'Save individual email settings' } )
		.click();
	await expect(
		page.getByText( 'Individual email settings saved.' ).first()
	).toBeVisible();
	fixture( `run ${ id }` );
	const { runs } = fixture( `state ${ id }` );
	expect( runs ).toHaveLength( 1 );

	await page.goto( `${ LIST_URL }&s=${ encodeURIComponent( name ) }` );
	const back = page.getByRole( 'link', { name: '← All notifications' } );

	// Leave an unsaved draft behind.
	await rowOf( page, name )
		.getByRole( 'link', { name, exact: true } )
		.click();
	const sendTo = page.getByLabel( 'Send to' );
	const saved = await sendTo.inputValue();
	await sendTo.fill( 'draft@example.test' );
	await back.click();
	await page
		.getByRole( 'textbox', { name: 'Search notifications' } )
		.fill( name );
	await expect(
		rowOf( page, name ).getByText( 'Unsaved changes' )
	).toBeVisible();

	await chooseAction( page, name, 'Duplicate' );
	await expect( page ).toHaveURL( /configuration=[a-z0-9-]{36}/ );
	await expect( page.getByLabel( 'Name', { exact: true } ) ).toHaveValue(
		copyName
	);
	const copyId = new URL( page.url() ).searchParams.get( 'configuration' );
	ids.push( copyId );
	expect( copyId ).not.toBe( id );
	await expect( page.getByLabel( 'Send to' ) ).toHaveValue( saved );

	await back.click();
	await page
		.getByRole( 'textbox', { name: 'Search notifications' } )
		.fill( name );
	const copy = rowOf( page, copyName );
	await expect( copy.getByText( 'Paused', { exact: true } ) ).toBeVisible();
	await expect( copy.getByText( 'Nothing sent yet' ) ).toBeVisible();
	await expect( copy.getByText( 'Unsaved changes' ) ).toHaveCount( 0 );

	// Cancelling returns focus to the row's menu button.
	await chooseAction( page, copyName, 'Delete' );
	const dialog = page.getByRole( 'dialog', {
		name: `Delete notification — ${ copyName }`,
	} );
	await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
	await expect( dialog ).toHaveCount( 0 );
	await expect( rowMenu( page, copyName ) ).toBeFocused();

	// Deleting moves it to the search, the list's first control.
	await chooseAction( page, copyName, 'Delete' );
	await dialog.getByRole( 'button', { name: 'Delete notification' } ).click();
	await expect( dialog ).toHaveCount( 0 );
	await expect( copy ).toHaveCount( 0 );
	await expect(
		page.getByRole( 'textbox', { name: 'Search notifications' } )
	).toBeFocused();

	// The original keeps its draft and history.
	const original = rowOf( page, name );
	await expect( original.getByText( 'Unsaved changes' ) ).toBeVisible();
	await expect(
		original.getByRole( 'link', { name: /^Scheduled, / } )
	).toBeVisible();
	expect( fixture( `state ${ copyId } individual_email` ).exists ).toBe(
		false
	);
	expect( fixture( `state ${ id }` ).runs ).toEqual( runs );
} );

test.describe( 'On a phone', () => {
	test.use( { viewport: { width: 375, height: 812 }, hasTouch: true } );

	test( 'keeps each row’s name and actions in reach without scrolling the page', async ( {
		page,
	} ) => {
		const name = `${ LABEL }-south 01`;
		await loginAsAdmin( page );
		await page.goto( `${ LIST_URL }&s=${ LABEL }-south` );
		const link = rowOf( page, name ).getByRole( 'link', {
			name,
			exact: true,
		} );
		const trigger = rowMenu( page, name );
		await trigger.scrollIntoViewIfNeeded();
		await expect( link ).toBeInViewport( { ratio: 1 } );
		await expect( trigger ).toBeInViewport( { ratio: 1 } );
		const pageOverflow = () =>
			page.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth
			);
		expect( await pageOverflow() ).toBeLessThanOrEqual( 0 );

		// By touch.
		await trigger.tap();
		const edit = page.getByRole( 'menuitem', {
			name: 'Edit',
			exact: true,
		} );
		await expect( edit ).toBeVisible();
		await expect( edit ).toBeInViewport( { ratio: 1 } );
		expect( await pageOverflow() ).toBeLessThanOrEqual( 0 );
		await page.keyboard.press( 'Escape' );
		await expect( edit ).toHaveCount( 0 );

		// By keyboard: from the name to the menu, which opens the editor.
		await link.focus();
		await page.keyboard.press( 'Tab' );
		await expect( trigger ).toBeFocused();
		await page.keyboard.press( 'Enter' );
		await expect( edit ).toBeFocused();
		await page.keyboard.press( 'Enter' );
		await expect(
			page.getByRole( 'navigation', { name: 'Notification sections' } )
		).toBeVisible();
	} );
} );
