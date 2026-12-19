/**
 * Marketing overview: occasions for non-event promotions (#2719, on
 * Production and Ready to publish since #2745) and the event dates that
 * need marketing attention (#2731).
 *
 * An organizer opens the top-level Marketing menu, creates a Summer
 * promotion occasion, saves its private image brief, makes a text and an
 * image deliverable through the Media Library and moves both to Ready to
 * publish, then creates a separate Website launch occasion with its own
 * work; after a reload each occasion lists only its own. A team member
 * assigned to the Summer promotion signs in on the occasion's page, sees
 * only what is ready to publish, copies the text and downloads the image; a
 * signed-in member who is not assigned cannot see it, and the page stays
 * usable at a phone width. The organizer then makes a video with ordered
 * stills, asks the assigned member for feedback, the member approves it
 * signed in on the review page, and the organizer publishes it to the team
 * page. An assigned member also gives feedback signed out through the
 * personal link of a request (#2805). The organizer replaces the files of a
 * Ready to publish item and the assigned member downloads the new ones
 * (#2808). The organizer follows a recurring date with assets from the
 * overview to its Marketing tab, and former Marketing Assets bookmarks
 * redirect for organizers only, and not at all while the feature is off.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-marketing-occasions.spec.js`.
 */

import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { png } from './support/png.js';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { apiFetch, loginAs } from './support/wp-admin.js';
import { removeEventTeamFixtures } from './support/event-team-fixtures.js';
import { setExperimentalFeature } from './support/experimental-features.js';
import { unregisteredPageResponse } from './support/unregistered-admin-page.js';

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

const section = ( page, name ) =>
	page.getByRole( 'region', { name, exact: true } );

// A minimal MP4 (an ftyp box): enough for WordPress to accept the upload.
const MP4 = Buffer.concat( [
	Buffer.from( [ 0, 0, 0, 24 ] ),
	Buffer.from( 'ftypisom', 'ascii' ),
	Buffer.from( [ 0, 0, 2, 0 ] ),
	Buffer.from( 'isomiso2', 'ascii' ),
] );

/**
 * Upload files in the open Media Library frame and select them.
 *
 * @param {import('@playwright/test').Page} page  Page.
 * @param {string}                          name  Button opening the frame.
 * @param {Object[]}                        files Playwright file payloads.
 */
const pickFromMediaLibrary = async ( page, name, files ) => {
	await page.getByRole( 'button', { name } ).click();
	const modal = page.locator( '.media-modal:visible' );
	await expect( modal ).toBeVisible();
	await modal.locator( 'input[type="file"]' ).setInputFiles( files );
	await expect(
		modal.locator( '.attachments .attachment.selected:not(.uploading)' )
	).toHaveCount( files.length, { timeout: 30000 } );
	await modal.locator( '.media-button-select' ).click();
};

/**
 * Create a deliverable in Production from the open occasion.
 *
 * @param {import('@playwright/test').Page} page   Page.
 * @param {string}                          label  Name.
 * @param {Function}                        [fill] Fills kind, text and files.
 */
const createDeliverable = async ( page, label, fill = async () => {} ) => {
	await page.getByRole( 'button', { name: 'New deliverable' } ).click();
	await page
		.getByRole( 'textbox', { name: 'Name', exact: true } )
		.fill( label );
	await fill();
	await page.getByRole( 'button', { name: 'Create deliverable' } ).click();
	await expect(
		notice( page, `“${ label }” was created in Production.` )
	).toBeVisible();
};

/**
 * Move a Production card's latest revision to Ready to publish.
 *
 * @param {import('@playwright/test').Page} page  Page.
 * @param {string}                          label Deliverable name.
 */
const publish = async ( page, label ) => {
	await section( page, 'Production' )
		.getByRole( 'region', { name: label } )
		.getByRole( 'button', { name: 'Move to Ready to publish' } )
		.click();
	await page
		.getByRole( 'dialog', {
			name: `Move to Ready to publish — ${ label }`,
		} )
		.getByRole( 'button', { name: 'Move to Ready to publish' } )
		.click();
	await expect(
		notice( page, `“${ label }” is ready to publish.` )
	).toBeVisible();
};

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
	const people = {};
	const stem = `e2e-occasion-${ suffix }`;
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
			wpCli(
				`eval 'foreach ( get_posts( array( "post_type" => "attachment", "post_status" => "any", "s" => "${ stem }", "fields" => "ids", "posts_per_page" => -1 ) ) as $id ) { wp_delete_attachment( $id, true ); }'`,
				{ allowFailure: true }
			);
		}
	} );

	test( 'organizer creates and reopens occasions with text and image work', async ( {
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

		// Summer promotion: a private brief, a text and an image.
		await page.getByLabel( 'New occasion name' ).fill( summerName );
		await page.getByRole( 'button', { name: 'Create occasion' } ).click();
		await expect(
			page.getByRole( 'heading', { name: `Occasion: ${ summerName }` } )
		).toBeVisible();
		occasionIds.push(
			Number( new URL( page.url() ).searchParams.get( 'occasion' ) )
		);
		await expect(
			page.getByText( '0 in Production · 0 ready to publish' )
		).toBeVisible();

		await page
			.getByRole( 'textbox', { name: 'Image brief' } )
			.fill( 'Orange palette.\nAlways show the date.' );
		await page.getByRole( 'button', { name: 'Save image brief' } ).click();
		await expect( notice( page, 'Image brief saved.' ) ).toBeVisible();

		await createDeliverable( page, 'Instagram post', () =>
			page
				.getByRole( 'textbox', {
					name: 'Accompanying text (optional)',
				} )
				.fill( 'Summer is here!' )
		);
		await createDeliverable( page, 'Banner', async () => {
			// The visibility note is shown before the Media Library opens.
			await expect(
				notice( page, /although the occasion page itself is private/ )
			).toBeVisible();
			await pickFromMediaLibrary( page, 'Choose or upload image', [
				{
					name: `${ stem }-banner.png`,
					mimeType: 'image/png',
					buffer: png( 40, 30 ),
				},
			] );
		} );
		await publish( page, 'Instagram post' );
		await publish( page, 'Banner' );

		// Website launch: its own occasion with its own work.
		await page.getByRole( 'button', { name: '← All occasions' } ).click();
		await page.getByLabel( 'New occasion name' ).fill( launchName );
		await page.getByRole( 'button', { name: 'Create occasion' } ).click();
		await expect(
			page.getByRole( 'heading', { name: `Occasion: ${ launchName }` } )
		).toBeVisible();
		occasionIds.push(
			Number( new URL( page.url() ).searchParams.get( 'occasion' ) )
		);
		await expect(
			page.getByRole( 'textbox', { name: 'Image brief' } )
		).toHaveValue( '' );
		await createDeliverable( page, 'Launch message', () =>
			page
				.getByRole( 'textbox', {
					name: 'Accompanying text (optional)',
				} )
				.fill( 'We are live' )
		);

		// Reload: each occasion keeps only its own work and brief.
		await page.reload();
		await expect(
			section( page, 'Production' ).getByRole( 'region', {
				name: 'Launch message',
			} )
		).toBeVisible();
		await expect(
			page.getByRole( 'region', { name: 'Instagram post' } )
		).toHaveCount( 0 );

		await page.getByRole( 'button', { name: '← All occasions' } ).click();
		const summerRow = page
			.getByRole( 'row' )
			.filter( { hasText: summerName } );
		await expect( summerRow ).toContainText(
			'0 in Production · 2 ready to publish'
		);
		await summerRow.getByRole( 'link', { name: summerName } ).click();
		await expect(
			page.getByRole( 'textbox', { name: 'Image brief' } )
		).toHaveValue( 'Orange palette.\nAlways show the date.' );
		const ready = section( page, 'Ready to publish' );
		await expect(
			ready.getByRole( 'region', { name: 'Instagram post' } )
		).toContainText( 'Summer is here!' );
		await expect(
			ready
				.getByRole( 'region', { name: 'Banner' } )
				.getByRole( 'img', { name: 'Image' } )
		).toBeVisible();
		await expect(
			page.getByRole( 'region', { name: 'Launch message' } )
		).toHaveCount( 0 );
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
			// No brief, no drafts, no feedback link without a request.
			await expect( member.getByText( 'Orange palette.' ) ).toHaveCount(
				0
			);
			await expect( member.getByText( 'Launch message' ) ).toHaveCount(
				0
			);
			await expect(
				member.getByRole( 'link', {
					name: 'Give feedback on work in progress',
				} )
			).toHaveCount( 0 );

			// Ready to publish files are Media Library links.
			const [ download ] = await Promise.all( [
				member.waitForEvent( 'download' ),
				member.getByRole( 'link', { name: 'Download image' } ).click(),
			] );
			expect( download.suggestedFilename() ).toMatch( /\.png$/ );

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

	test( 'publishes a reviewed occasion video with ordered stills', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( `${ PAGE }&occasion=${ occasionIds[ 0 ] }` );

		await createDeliverable( page, 'Teaser', async () => {
			await page
				.getByRole( 'radio', {
					name: 'A video, with the stills it was made from',
				} )
				.check();
			await pickFromMediaLibrary( page, 'Choose or upload video', [
				{
					name: `${ stem }-teaser.mp4`,
					mimeType: 'video/mp4',
					buffer: MP4,
				},
			] );
			await pickFromMediaLibrary( page, 'Add stills', [
				{
					name: `${ stem }-still-a.png`,
					mimeType: 'image/png',
					buffer: png( 32, 18, [ 200, 60, 90 ] ),
				},
				{
					name: `${ stem }-still-b.png`,
					mimeType: 'image/png',
					buffer: png( 32, 18, [ 60, 160, 90 ] ),
				},
			] );
			await page
				.getByRole( 'textbox', {
					name: 'Accompanying text (optional)',
				} )
				.fill( 'Five summer workshops' );
		} );

		// Ask the assigned member about revision 1, signed in.
		await page.getByRole( 'button', { name: 'Request feedback' } ).click();
		const request = page.getByRole( 'dialog', {
			name: 'Request feedback',
		} );
		await request.getByLabel( 'Teaser, revision 1' ).check();
		await expect( request.getByLabel( people.noor ) ).toHaveCount( 0 );
		await request.getByLabel( people.maya ).check();
		await request.getByRole( 'button', { name: 'Create links' } ).click();
		await expect(
			request.getByRole( 'button', {
				name: `Copy link for ${ people.maya }`,
			} )
		).toBeVisible();
		await request.getByRole( 'button', { name: 'Done' } ).click();
		await expect( page.getByText( 'Link active' ) ).toBeVisible();

		const reviewUrl = `/?fair_marketing_occasion_review=${ occasionIds[ 0 ] }`;
		const memberContext = await browser.newContext();
		try {
			const member = await memberContext.newPage();
			await loginAs( member, logins.maya, password );

			// The team page links to the review.
			await member.goto( memberLink );
			await member
				.getByRole( 'link', {
					name: 'Give feedback on work in progress',
				} )
				.click();
			await expect( member ).toHaveURL(
				/fair_marketing_occasion_review=/
			);
			await expect(
				member.getByRole( 'heading', { name: 'Teaser' } )
			).toBeVisible();
			await expect(
				member.getByText( 'Stills, in order' )
			).toBeVisible();
			await expect( member.getByText( /^Still \d$/ ) ).toHaveText( [
				'Still 1',
				'Still 2',
			] );
			await expect(
				member.getByText( `${ stem }-still-a.png` )
			).toBeVisible();
			await member.getByRole( 'button', { name: 'Approve' } ).click();
			await expect(
				member.getByText( 'Verdict saved: Approve.' )
			).toBeVisible();
		} finally {
			await memberContext.close();
		}

		// An unassigned member reaches no review.
		const otherContext = await browser.newContext();
		try {
			const stranger = await otherContext.newPage();
			await loginAs( stranger, logins.noor, password );
			await stranger.goto( reviewUrl );
			await expect( stranger.getByRole( 'alert' ) ).toBeVisible();
			await expect(
				stranger.getByRole( 'heading', { name: 'Teaser' } )
			).toHaveCount( 0 );
		} finally {
			await otherContext.close();
		}

		// The organizer sees the verdict and publishes the revision.
		await page.reload();
		const card = section( page, 'Production' ).getByRole( 'region', {
			name: 'Teaser',
		} );
		await expect( card ).toContainText( `${ people.maya }: Approve` );
		await publish( page, 'Teaser' );
		await expect(
			page.getByText( '0 in Production · 3 ready to publish' )
		).toBeVisible();

		// The team page shows the video with its stills in order.
		const teamContext = await browser.newContext();
		try {
			const member = await teamContext.newPage();
			await loginAs( member, logins.maya, password );
			await member.goto( memberLink );
			const teaser = member.getByRole( 'article', { name: 'Teaser' } );
			await expect( teaser ).toContainText( 'Five summer workshops' );
			await expect(
				teaser.getByRole( 'link', { name: 'Download video' } )
			).toBeVisible();
			await expect(
				teaser.getByRole( 'link', { name: /^Download Still \d$/ } )
			).toHaveText( [ 'Download Still 1', 'Download Still 2' ] );
			await expect(
				teaser.getByRole( 'img', { name: /Still 1/ } )
			).toHaveAttribute( 'src', new RegExp( `${ stem }-still-a` ) );
		} finally {
			await teamContext.close();
		}
	} );

	test( 'an assigned reviewer gives feedback through a personal link', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page
			.context()
			.grantPermissions( [ 'clipboard-read', 'clipboard-write' ] );
		await page.goto( `${ PAGE }&occasion=${ occasionIds[ 0 ] }` );
		await createDeliverable( page, 'Flyer', async () => {
			await pickFromMediaLibrary( page, 'Choose or upload image', [
				{
					name: `${ stem }-flyer.png`,
					mimeType: 'image/png',
					buffer: png( 40, 30, [ 30, 90, 200 ] ),
				},
			] );
		} );

		await page.getByRole( 'button', { name: 'Request feedback' } ).click();
		const request = page.getByRole( 'dialog', {
			name: 'Request feedback',
		} );
		await request.getByLabel( 'Flyer, revision 1' ).check();
		await request.getByLabel( people.maya ).check();
		await request.getByRole( 'button', { name: 'Create links' } ).click();
		await request
			.getByRole( 'button', { name: `Copy link for ${ people.maya }` } )
			.click();
		const link = await page.evaluate( () =>
			navigator.clipboard.readText()
		);
		expect( link ).toMatch( /\?fair_marketing_review=link#.{40,}$/ );
		await request.getByRole( 'button', { name: 'Done' } ).click();

		// Signed out, through the link: only the requested revision.
		const visitor = await browser.newContext();
		try {
			const reviewer = await visitor.newPage();
			await reviewer.goto( link );
			await expect( reviewer ).not.toHaveURL( /wp-login\.php/ );
			await expect(
				reviewer.getByText( `Reviewing as ${ people.maya }`, {
					exact: false,
				} )
			).toBeVisible();
			await expect( reviewer.getByText( summerName ) ).toBeVisible();
			await expect(
				reviewer.getByRole( 'heading', { name: 'Flyer' } )
			).toBeVisible();
			await expect(
				reviewer.getByRole( 'heading', { name: 'Teaser' } )
			).toHaveCount( 0 );
			await expect(
				reviewer.getByText( `${ stem }-flyer.png` )
			).toBeVisible();
			const [ download ] = await Promise.all( [
				reviewer.waitForEvent( 'download' ),
				reviewer.getByRole( 'link', { name: 'Download PNG' } ).click(),
			] );
			expect( download.suggestedFilename() ).toMatch( /flyer.*\.png$/ );

			await reviewer.getByRole( 'button', { name: 'Reject' } ).click();
			await expect(
				reviewer.getByText( 'Verdict saved: Reject.' )
			).toBeVisible();
			await reviewer
				.getByLabel( 'Written feedback' )
				.fill( 'Use the summer colours' );
			await reviewer
				.getByRole( 'button', { name: 'Send feedback' } )
				.click();
			await expect(
				reviewer.getByText( 'Thanks — your feedback was sent.' )
			).toBeVisible();
		} finally {
			await visitor.close();
		}

		// The organizer sees both answers under Maya on that revision.
		await page.reload();
		const card = section( page, 'Production' ).getByRole( 'region', {
			name: 'Flyer',
		} );
		await expect( card ).toContainText( `${ people.maya }: Reject` );
		await expect( card ).toContainText( 'Use the summer colours' );
		await expect( card ).toContainText( people.maya );
	} );

	test( 'organizer edits Ready to publish media and the assigned team downloads it', async ( {
		page,
		browser,
	} ) => {
		const login = `media${ suffix }`;
		const userId = Number(
			wpCli(
				`user create ${ login } ${ login }@example.com --role=subscriber --user_pass=${ password } --porcelain`
			).trim()
		);
		userIds.push( userId );
		await loginAsAdmin( page );
		await page.goto( PAGE );
		await page.waitForFunction( () => window.wp?.apiFetch );
		const member = await apiFetch( page, {
			path: '/fair-events/v1/team-members',
			method: 'POST',
			data: {
				name: 'Mika',
				surname: `Media${ suffix }`,
				user_id: userId,
			},
		} );
		memberIds.push( member.id );
		const occasion = await apiFetch( page, {
			path: '/fair-events/v1/marketing-occasions',
			method: 'POST',
			data: {
				name: `Media edits ${ suffix }`,
				member_ids: [ member.id ],
			},
		} );
		occasionIds.push( occasion.id );

		const file = ( name, rgb ) => ( {
			name: `${ stem }-${ name }.png`,
			mimeType: 'image/png',
			buffer: png( 40, 30, rgb ),
		} );
		const first = file( 'media-first', [ 200, 40, 40 ] );
		const second = file( 'media-second', [ 40, 200, 40 ] );
		const third = file( 'media-third', [ 40, 40, 200 ] );

		// A published item with two frames.
		await page.goto( `${ PAGE }&occasion=${ occasion.id }` );
		await createDeliverable( page, 'Story', async () => {
			await page
				.getByRole( 'radio', { name: /^Ordered frames/ } )
				.check();
			await pickFromMediaLibrary( page, 'Add frames', [ first, second ] );
		} );
		await publish( page, 'Story' );

		const card = section( page, 'Ready to publish' ).getByRole( 'region', {
			name: 'Story',
		} );
		const dialog = page.getByRole( 'dialog', {
			name: 'Edit media — Story',
		} );
		const rows = dialog.getByRole( 'listitem' );
		const trigger = card.getByRole( 'button', { name: 'Edit media' } );
		const expectRows = async ( ...files ) => {
			await expect( rows ).toHaveCount( files.length );
			for ( const [ index, { name } ] of files.entries() ) {
				await expect( rows.nth( index ) ).toContainText( name );
			}
		};
		const replaceFirst = async () => {
			await dialog
				.getByRole( 'button', { name: 'Remove Frame 1' } )
				.click();
			await pickFromMediaLibrary( page, 'Add frames', [ third ] );
		};

		// Canceling keeps the saved selection.
		await trigger.click();
		await expectRows( first, second );
		await dialog.getByRole( 'button', { name: 'Remove Frame 1' } ).click();
		await expectRows( second );
		await dialog.getByRole( 'button', { name: 'Cancel' } ).click();
		await expect( dialog ).toHaveCount( 0 );
		await expect( trigger ).toBeFocused();
		await trigger.click();
		await expectRows( first, second );

		// A failed save keeps the pending selection for a retry.
		await replaceFirst();
		const publication = /\/publication(\?|$)/;
		await page.route(
			( url ) =>
				publication.test(
					url.searchParams.get( 'rest_route' ) || url.pathname
				),
			( route ) =>
				route.fulfill( {
					status: 500,
					contentType: 'application/json',
					body: JSON.stringify( {
						code: 'marketing_deliverable_save_failed',
						message: 'The save failed on purpose.',
					} ),
				} ),
			{ times: 1 }
		);
		const save = dialog.getByRole( 'button', { name: 'Save media' } );
		await save.click();
		await expect(
			dialog.locator( '.components-notice__content', {
				hasText: 'The save failed on purpose.',
			} )
		).toBeVisible();
		await expect( rows ).toHaveCount( 2 );
		await expect( rows.nth( 1 ) ).toContainText( 'media-third' );
		await save.click();
		await expect(
			notice( page, 'The media of “Story” was updated.' )
		).toBeVisible();
		await expect( dialog ).toHaveCount( 0 );
		await expect( trigger ).toBeFocused();

		// The organizer's card keeps the new files after a reload.
		await page.reload();
		const files = card.getByRole( 'list', { name: 'Files' } ).first();
		await expect( files.getByRole( 'img' ) ).toHaveCount( 2 );
		await expect( files.getByRole( 'img' ).nth( 0 ) ).toHaveAttribute(
			'src',
			/media-second/
		);
		await expect( files.getByRole( 'img' ).nth( 1 ) ).toHaveAttribute(
			'src',
			/media-third/
		);

		// The assigned member downloads them and cannot edit.
		const context = await browser.newContext();
		try {
			const team = await context.newPage();
			await loginAs( team, login, password );
			await team.goto( `/?fair_marketing_occasion=${ occasion.id }` );
			const story = team.getByRole( 'article', { name: 'Story' } );
			await expect( story.getByRole( 'img' ) ).toHaveCount( 2 );
			await expect(
				story.locator( 'img[src*="media-first"]' )
			).toHaveCount( 0 );
			const links = story.getByRole( 'link', {
				name: /^Download Frame \d$/,
			} );
			await expect( links ).toHaveCount( 2 );
			for ( const [ index, { buffer } ] of [ second, third ].entries() ) {
				const [ download ] = await Promise.all( [
					team.waitForEvent( 'download' ),
					links.nth( index ).click(),
				] );
				expect(
					( await readFile( await download.path() ) ).equals( buffer )
				).toBe( true );
			}
			await expect(
				team.getByRole( 'button', {
					name: /edit|remove|replace|save/i,
				} )
			).toHaveCount( 0 );
			await expect( team.locator( 'input[type="file"]' ) ).toHaveCount(
				0
			);
		} finally {
			await context.close();
		}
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
				unregisteredPageResponse().message
			);
		} finally {
			setExperimentalFeature( 'marketing-assets', true );
		}
	} );
} );
