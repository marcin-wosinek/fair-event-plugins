/**
 * Marketing overview: occasions for non-event promotions (#2719) and the
 * event dates that need marketing attention (#2731).
 *
 * An organizer opens the top-level Marketing menu, creates a Summer
 * promotion occasion with a text asset and an image asset and a separate
 * Website launch occasion, reloads and finds each occasion's assets on
 * their own. A team member assigned to the Summer promotion signs in on the
 * occasion's read-only page, sees its assets, copies the text and downloads
 * the image; a signed-in member who is not assigned cannot see it. The page
 * stays usable at a phone width. The organizer follows a recurring date
 * with assets from the overview to its Marketing tab, and former Marketing
 * Assets bookmarks redirect for organizers only, and not at all while the
 * feature is off.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-marketing-occasions.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { png } from './support/png.js';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { apiFetch, loginAs } from './support/wp-admin.js';
import { removeEventTeamFixtures } from './support/event-team-fixtures.js';
import { setExperimentalFeature } from './support/experimental-features.js';

const PAGE = '/wp-admin/admin.php?page=fair-events-marketing';
const LEGACY_PAGE = '/wp-admin/admin.php?page=fair-events-marketing-assets';
const DENIED = /not allowed to access this page/;

/**
 * A Y-m-d some days from now.
 *
 * @param {number} days Days to add.
 * @return {string} Y-m-d.
 */
const daysFromNow = ( days ) => {
	const date = new Date();
	date.setUTCDate( date.getUTCDate() + days );
	return date.toISOString().slice( 0, 10 );
};

const notice = ( page, text ) =>
	page.locator( '.components-notice__content', { hasText: text } );

test.describe( 'Marketing occasions', () => {
	test.describe.configure( { mode: 'serial' } );

	const suffix = `${ Date.now() }`;
	const password = 'Test-password-2719!';
	const summerName = `Summer promotion ${ suffix }`;
	const launchName = `Website launch ${ suffix }`;
	const occasionIds = [];
	const eventDateIds = [];
	const memberIds = [];
	const userIds = [];
	const logins = {};
	let previous;
	let previousTeam;
	let memberLink;

	test.beforeAll( () => {
		previous = setExperimentalFeature( 'marketing-assets', true );
		previousTeam = setExperimentalFeature( 'team-members', true );
	} );

	test.afterAll( async ( { browser } ) => {
		const page = await browser.newPage();
		try {
			await loginAsAdmin( page );
			await page.goto( PAGE );
			await page.waitForFunction( () => window.wp?.apiFetch );
			for ( const id of occasionIds ) {
				await apiFetch( page, {
					path: `/fair-events/v1/marketing-occasions/${ id }`,
					method: 'DELETE',
				} ).catch( () => {} );
			}
		} finally {
			await page.close();
			if ( eventDateIds.length ) {
				// Also turns the bundles off; restored just below.
				wpCli(
					`eval-file wp-content/mu-plugins/scripts/marketing-fixtures-cleanup.php event_dates=${ eventDateIds.join(
						','
					) }`,
					{ allowFailure: true }
				);
			}
			setExperimentalFeature( 'marketing-assets', previous );
			setExperimentalFeature( 'team-members', previousTeam );
			for ( const memberId of memberIds ) {
				removeEventTeamFixtures( { memberId } );
			}
			for ( const userId of userIds ) {
				removeEventTeamFixtures( { userId } );
			}
		}
	} );

	test( 'organizer creates and reopens occasions with text and image assets', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-calendar' );
		await expect(
			page.locator(
				'#adminmenu a[href="admin.php?page=fair-events-marketing"]'
			)
		).toHaveCount( 1 );

		await page.goto( PAGE );
		await expect(
			page.getByRole( 'heading', { name: 'Marketing', exact: true } )
		).toBeVisible();
		await expect(
			page.getByRole( 'heading', { name: 'Occasions' } )
		).toBeVisible();
		await expect(
			page.getByRole( 'heading', { name: 'Events' } )
		).toBeVisible();

		// Summer promotion: a text asset and an image asset.
		await page.getByLabel( 'New occasion name' ).fill( summerName );
		await page.getByRole( 'button', { name: 'Create occasion' } ).click();
		await expect(
			page.getByRole( 'heading', { name: `Occasion: ${ summerName }` } )
		).toBeVisible();
		occasionIds.push(
			Number( new URL( page.url() ).searchParams.get( 'occasion' ) )
		);

		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await page
			.getByLabel( 'Label', { exact: true } )
			.fill( 'Instagram post' );
		await page
			.getByLabel( 'Text', { exact: true } )
			.fill( 'Summer is here' );
		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await expect( notice( page, 'Asset saved.' ) ).toBeVisible();

		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await page.getByLabel( 'Label', { exact: true } ).fill( 'Banner' );
		await page.getByLabel( 'Image', { exact: true } ).setInputFiles( {
			name: `summer-${ suffix }.png`,
			mimeType: 'image/png',
			buffer: png( 40, 30 ),
		} );
		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await expect( page.getByText( 'Image: summer-' ) ).toBeVisible();

		// A broken image is refused and what was typed stays.
		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await page.getByLabel( 'Label', { exact: true } ).fill( 'Broken' );
		await page.getByLabel( 'Image', { exact: true } ).setInputFiles( {
			name: 'broken.png',
			mimeType: 'image/png',
			buffer: png( 40, 30 ),
		} );
		await page.getByLabel( 'Image', { exact: true } ).setInputFiles( {
			name: 'broken.txt',
			mimeType: 'text/plain',
			buffer: Buffer.from( 'not an image' ),
		} );
		await expect(
			notice( page, 'Choose a JPEG, PNG, GIF or WebP image.' )
		).toBeVisible();
		await expect( page.getByLabel( 'Label', { exact: true } ) ).toHaveValue(
			'Broken'
		);
		await page.getByRole( 'button', { name: 'Cancel' } ).click();

		// Website launch: its own occasion with its own asset.
		await page.getByRole( 'button', { name: '← All occasions' } ).click();
		await page.getByLabel( 'New occasion name' ).fill( launchName );
		await page.getByRole( 'button', { name: 'Create occasion' } ).click();
		await expect(
			page.getByRole( 'heading', { name: `Occasion: ${ launchName }` } )
		).toBeVisible();
		occasionIds.push(
			Number( new URL( page.url() ).searchParams.get( 'occasion' ) )
		);
		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await page
			.getByLabel( 'Label', { exact: true } )
			.fill( 'Launch message' );
		await page.getByLabel( 'Text', { exact: true } ).fill( 'We are live' );
		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await expect( notice( page, 'Asset saved.' ) ).toBeVisible();

		// Reload: the occasion and its asset come back, and only its own.
		await page.reload();
		const assets = page.locator( '.fair-events-marketing-assets__asset' );
		await expect( assets ).toHaveCount( 1 );
		await expect( assets ).toContainText( 'Launch message' );

		await page.getByRole( 'button', { name: '← All occasions' } ).click();
		await page.getByRole( 'link', { name: summerName } ).click();
		await expect( assets ).toHaveCount( 2 );
		await expect( assets.first() ).toContainText( 'Instagram post' );
		await expect( assets.nth( 1 ) ).toContainText( 'Banner' );

		// Edit a saved asset.
		await page
			.locator( '.fair-events-marketing-assets__asset', {
				hasText: 'Instagram post',
			} )
			.getByRole( 'button', { name: 'Edit' } )
			.click();
		await page
			.getByLabel( 'Text', { exact: true } )
			.fill( 'Summer is here!' );
		await page.getByRole( 'button', { name: 'Save asset' } ).click();
		await expect( notice( page, 'Asset saved.' ) ).toBeVisible();
		await expect( page.getByText( 'Summer is here!' ) ).toBeVisible();

		// The organizer downloads the saved image.
		const download = page.waitForEvent( 'download' );
		await page
			.locator( '.fair-events-marketing-assets__asset', {
				hasText: 'Banner',
			} )
			.getByRole( 'button', { name: 'Download image' } )
			.click();
		expect( ( await download ).suggestedFilename() ).toMatch(
			/^summer-.*\.png$/
		);
	} );

	test( 'an assigned team member reads the occasion; an unassigned one cannot', async ( {
		page,
		browser,
	} ) => {
		for ( const key of [ 'maya', 'noor' ] ) {
			logins[ key ] = `${ key }${ suffix }`;
			userIds.push(
				Number(
					wpCli(
						`user create ${ logins[ key ] } ${ logins[ key ] }@example.com --role=subscriber --user_pass=${ password } --porcelain`
					).trim()
				)
			);
		}

		await loginAsAdmin( page );
		await page.goto( PAGE );
		await page.waitForFunction( () => window.wp?.apiFetch );
		const people = {};
		for ( const [ index, key ] of [ 'maya', 'noor' ].entries() ) {
			const member = await apiFetch( page, {
				path: '/fair-events/v1/team-members',
				method: 'POST',
				data: {
					name: key === 'maya' ? 'Maya' : 'Noor',
					surname: `Occasion${ suffix }`,
					user_id: userIds[ index ],
				},
			} );
			memberIds.push( member.id );
			people[ key ] = `${ member.name } ${ member.surname }`;
		}

		await page.goto( `${ PAGE }&occasion=${ occasionIds[ 0 ] }` );
		await page.getByLabel( people.maya, { exact: false } ).check();
		await page.getByRole( 'button', { name: 'Save occasion' } ).click();
		await expect( notice( page, 'Occasion saved.' ) ).toBeVisible();
		memberLink = await page
			.locator( '.fair-events-marketing-assets__share code' )
			.textContent();

		// Signed out: sent to log in.
		const visitor = await browser.newContext();
		const member = await visitor.newPage();
		try {
			await member.goto( memberLink );
			await expect( member ).toHaveURL( /wp-login\.php/ );
			await member.locator( '#user_login' ).fill( logins.maya );
			await member.locator( '#user_pass' ).fill( password );
			await member.locator( '#wp-submit' ).click();
			await expect( member ).toHaveURL( /fair_marketing_occasion=/ );

			await expect( member.getByText( summerName ) ).toBeVisible();
			await expect( member.getByText( 'Summer is here!' ) ).toBeVisible();
			await expect(
				member.getByRole( 'button', { name: 'Copy text' } )
			).toBeVisible();
			await expect(
				member.getByRole( 'button', { name: 'Edit' } )
			).toHaveCount( 0 );

			const download = member.waitForEvent( 'download' );
			await member
				.getByRole( 'button', { name: 'Download image' } )
				.click();
			expect( ( await download ).suggestedFilename() ).toMatch(
				/\.png$/
			);

			// Phone width: no sideways scrolling.
			await member.setViewportSize( { width: 375, height: 700 } );
			expect(
				await member.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						document.documentElement.clientWidth
				)
			).toBe( true );
		} finally {
			await visitor.close();
		}

		// A signed-in member who is not assigned sees an error, not assets.
		const other = await browser.newContext();
		const stranger = await other.newPage();
		try {
			await loginAs( stranger, logins.noor, password );
			await stranger.goto( memberLink );
			await expect( stranger.getByRole( 'alert' ) ).toBeVisible();
			await expect( stranger.getByText( 'Summer is here!' ) ).toHaveCount(
				0
			);
		} finally {
			await other.close();
		}

		// The organizer's phone view of the same page also fits.
		await page.setViewportSize( { width: 375, height: 700 } );
		await page.goto( PAGE );
		expect(
			await page.evaluate(
				() =>
					document.documentElement.scrollWidth <=
					document.documentElement.clientWidth
			)
		).toBe( true );
	} );

	test( 'the organizer reopens an occasion and follows a recurring date to its Marketing tab', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( PAGE );
		await page.waitForFunction( () => window.wp?.apiFetch );

		// Weekly from day 40: no date is in the 30-day window, so only the
		// date with an asset is listed.
		const title = `Overview series ${ suffix }`;
		const series = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title,
				start_date: daysFromNow( 40 ),
				start_time: '18:00:00',
				end_date: daysFromNow( 40 ),
				end_time: '20:00:00',
				rrule: 'FREQ=WEEKLY;COUNT=3',
			},
		} );
		const occurrenceIds = ( series.generated_occurrences || [] ).map(
			( occurrence ) => occurrence.id
		);
		eventDateIds.push( series.id, ...occurrenceIds );
		const withAsset = occurrenceIds[ 0 ];
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ withAsset }/marketing-assets`,
			method: 'POST',
			data: { label: 'Instagram post', text: 'See you there' },
		} );

		await page.reload();
		await page.getByRole( 'link', { name: summerName } ).click();
		await expect(
			page.getByRole( 'heading', { name: `Occasion: ${ summerName }` } )
		).toBeVisible();
		await page.getByRole( 'button', { name: '← All occasions' } ).click();

		const events = page.getByRole( 'table', {
			name: 'Event dates for marketing',
		} );
		const row = events.getByRole( 'row', { name: new RegExp( title ) } );
		await expect( row ).toHaveCount( 1 );
		await expect( row ).toContainText(
			'0 in Production · 1 ready to publish'
		);
		await row.getByRole( 'link', { name: title } ).click();

		await expect( page ).toHaveURL(
			new RegExp(
				`page=fair-events-manage-event&event_date_id=${ withAsset }&tab=marketing-assets`
			)
		);
		await expect(
			page.getByRole( 'tab', { name: 'Marketing', selected: true } )
		).toBeVisible();

		// Phone width: both sections fit without sideways scrolling.
		await page.setViewportSize( { width: 375, height: 700 } );
		await page.goto( PAGE );
		await expect(
			events.getByRole( 'link', { name: title } )
		).toBeVisible();
		expect(
			await page.evaluate(
				() =>
					document.documentElement.scrollWidth <=
					document.documentElement.clientWidth
			)
		).toBe( true );
	} );

	test( 'former Marketing Assets bookmarks redirect organizers only', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( LEGACY_PAGE );
		await expect( page ).toHaveURL( /page=fair-events-marketing$/ );
		await expect(
			page.getByRole( 'heading', { name: 'Marketing', exact: true } )
		).toBeVisible();

		await page.goto( `${ LEGACY_PAGE }&occasion=${ occasionIds[ 0 ] }` );
		await expect( page ).toHaveURL(
			new RegExp(
				`page=fair-events-marketing&occasion=${ occasionIds[ 0 ] }$`
			)
		);
		await expect(
			page.getByRole( 'heading', { name: `Occasion: ${ summerName }` } )
		).toBeVisible();

		// A signed-in user without access reaches neither page.
		const other = await browser.newContext();
		const stranger = await other.newPage();
		try {
			await loginAs( stranger, logins.noor, password );
			for ( const url of [
				PAGE,
				`${ LEGACY_PAGE }&occasion=${ occasionIds[ 0 ] }`,
			] ) {
				await stranger.goto( url );
				await expect( stranger.locator( 'body' ) ).toContainText(
					DENIED
				);
				await expect(
					stranger.getByRole( 'heading', { name: 'Marketing' } )
				).toHaveCount( 0 );
			}
		} finally {
			await other.close();
		}

		// Feature off: no menu, and the old bookmark goes nowhere.
		setExperimentalFeature( 'marketing-assets', false );
		try {
			await page.goto( '/wp-admin/admin.php?page=fair-events-calendar' );
			await expect(
				page.locator(
					'#adminmenu a[href="admin.php?page=fair-events-marketing"]'
				)
			).toHaveCount( 0 );
			await page.goto( LEGACY_PAGE );
			await expect( page ).toHaveURL(
				/page=fair-events-marketing-assets/
			);
			await expect( page.locator( 'body' ) ).toContainText(
				'The requested page does not exist.'
			);
		} finally {
			setExperimentalFeature( 'marketing-assets', true );
		}
	} );
} );
