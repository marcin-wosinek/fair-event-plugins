/**
 * Event production assets and team feedback (#2633).
 *
 * An organizer opens the Production tab of an event, uploads the final video
 * and a still made of a PNG and an SVG source. A signed-in team member opens
 * the review page, sees the video and the paired still with their download
 * actions, and leaves written feedback on each. The organizer then sees each
 * comment beside the right asset. The review page stays usable at a phone
 * width, and a signed-out visitor is sent to log in.
 *
 * Personal links: the organizer selects the assets and a teammate without a
 * WordPress account in the Production tab, copies that teammate's link, and
 * the teammate opens it signed out, sees only the selected asset and leaves
 * feedback that the organizer then reads attributed to them.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-production-review.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { png } from './support/png.js';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { removeEventTeamFixtures } from './support/event-team-fixtures.js';
import { setExperimentalFeature } from './support/experimental-features.js';

const SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
// A minimal MP4 header (ftyp box): enough for type detection.
const MP4 = Buffer.concat( [
	Buffer.from( [ 0, 0, 0, 24 ] ),
	Buffer.from( 'ftypisom', 'ascii' ),
	Buffer.from( [ 0, 0, 2, 0 ] ),
	Buffer.from( 'isomiso2', 'ascii' ),
] );

const manageUrl = ( id ) =>
	`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ id }&tab=production`;

async function apiFetch( page, options ) {
	await page.waitForFunction(
		() => typeof window.wp?.apiFetch === 'function'
	);
	return page.evaluate( ( opts ) => window.wp.apiFetch( opts ), options );
}

// The notice itself; WordPress also repeats it in a screen-reader live region.
const notice = ( page, text ) =>
	page.locator( '.components-notice__content', { hasText: text } );

test.describe( 'Production assets and team feedback', () => {
	test.describe.configure( { mode: 'serial' } );

	const suffix = `${ Date.now() }`;
	const stem = `e2e-production-${ suffix }`;
	const login = `producer${ suffix }`;
	const password = 'Test-password-2633!';
	let previous;
	let previousTeam;
	let eventDateId;
	let memberId;
	let userId;
	let guestId;

	test.beforeAll( () => {
		previous = setExperimentalFeature( 'marketing-assets', true );
		previousTeam = setExperimentalFeature( 'team-members', true );
	} );

	test.afterAll( () => {
		setExperimentalFeature( 'marketing-assets', previous );
		setExperimentalFeature( 'team-members', previousTeam );
		removeEventTeamFixtures( {
			eventDateId,
			memberId,
			userId,
			attachmentMarker: stem,
		} );
		removeEventTeamFixtures( { memberId: guestId } );
	} );

	test( 'organizer uploads, a team member reviews and comments, the organizer reads it', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const created = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Production event ${ suffix }`,
				start_date: '2035-09-01',
				end_date: '2035-09-01',
			},
		} );
		eventDateId = created.id;

		userId = Number(
			wpCli(
				`user create ${ login } ${ login }@example.com --role=subscriber --user_pass=${ password } --porcelain`
			).trim()
		);
		const member = await apiFetch( page, {
			path: '/fair-events/v1/team-members',
			method: 'POST',
			data: { name: 'Leo', surname: `Prod${ suffix }`, user_id: userId },
		} );
		memberId = member.id;
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/team-members`,
			method: 'POST',
			data: { member_id: memberId },
		} );

		// Organizer: the final video and a PNG + SVG still.
		await page.goto( manageUrl( eventDateId ) );
		await expect(
			page.getByRole( 'heading', { name: 'Final video' } )
		).toBeVisible();
		await page.getByLabel( 'Upload the final video' ).setInputFiles( {
			name: `${ stem }.mp4`,
			mimeType: 'video/mp4',
			buffer: MP4,
		} );
		await page.getByRole( 'button', { name: 'Add video' } ).click();
		await expect(
			notice( page, 'The final video was added.' )
		).toBeVisible();

		await page.getByLabel( 'Name', { exact: true } ).fill( 'Poster' );
		await page.getByLabel( 'Rendered PNG' ).setInputFiles( {
			name: `${ stem }.png`,
			mimeType: 'image/png',
			buffer: png( 40, 30 ),
		} );
		await page.getByLabel( 'SVG source' ).setInputFiles( {
			name: `${ stem }.svg`,
			mimeType: 'image/svg+xml',
			buffer: Buffer.from( SVG ),
		} );
		await page.getByRole( 'button', { name: 'Add still' } ).click();
		await expect( notice( page, 'The still was added.' ) ).toBeVisible();

		// Reopening the event shows both, the still as one paired asset.
		await page.reload();
		const stillCard = page.locator( '.fair-events-production-card', {
			hasText: 'Poster',
		} );
		await expect(
			stillCard.getByRole( 'link', { name: 'Download PNG' } )
		).toBeVisible();
		await expect(
			stillCard.getByRole( 'link', { name: 'Download SVG source' } )
		).toBeVisible();
		await expect(
			page.locator( 'video.fair-events-production-media' )
		).toHaveCount( 1 );

		// A second final video is not offered.
		await expect( page.getByLabel( 'Upload the final video' ) ).toHaveCount(
			0
		);

		// An unsupported file is refused with a message; saved assets stay.
		await page.getByLabel( 'Rendered PNG' ).setInputFiles( {
			name: `${ stem }-bad.png`,
			mimeType: 'image/png',
			buffer: Buffer.from( 'not an image' ),
		} );
		await page.getByLabel( 'Name', { exact: true } ).fill( 'Broken' );
		await page.getByRole( 'button', { name: 'Add still' } ).click();
		await expect(
			notice( page, 'This file is not a PNG image.' )
		).toBeVisible();
		await page.reload();
		await expect(
			page.locator( '.fair-events-production-card' )
		).toHaveCount( 2 );

		// Team member: signed in, on the review page.
		const visitor = await browser.newContext();
		const reviewer = await visitor.newPage();
		try {
			const reviewUrl = new URL(
				await page
					.getByRole( 'link', { name: 'Open team review page' } )
					.getAttribute( 'href' )
			);

			// Signed out: sent to log in, nothing shown.
			await reviewer.goto( reviewUrl.toString() );
			await expect( reviewer ).toHaveURL( /wp-login\.php/ );

			await reviewer.locator( '#user_login' ).fill( login );
			await reviewer.locator( '#user_pass' ).fill( password );
			await reviewer.locator( '#wp-submit' ).click();
			await expect( reviewer ).toHaveURL( /fair_production_review=/ );

			await expect( reviewer.locator( 'video' ) ).toHaveCount( 1 );
			await expect(
				reviewer.getByRole( 'link', { name: 'Download video' } )
			).toBeVisible();
			const still = reviewer.locator( 'li.fair-production-review__card', {
				hasText: 'Poster',
			} );
			await expect( still.locator( 'img' ) ).toBeVisible();
			await expect(
				still.getByRole( 'link', { name: 'Download PNG' } )
			).toHaveAttribute(
				'href',
				new RegExp( `${ stem }(-\\d+)?\\.png$` )
			);
			await expect(
				still.getByRole( 'link', { name: 'Download SVG source' } )
			).toHaveAttribute(
				'href',
				new RegExp( `${ stem }(-\\d+)?\\.svg$` )
			);

			const videoCard = reviewer.locator(
				'li.fair-production-review__card',
				{
					has: reviewer.locator( 'video' ),
				}
			);
			await videoCard
				.getByLabel( 'Written feedback' )
				.fill( 'Trim the intro' );
			await videoCard
				.getByRole( 'button', { name: 'Send feedback' } )
				.click();
			await expect(
				videoCard.getByText( 'Thanks — your feedback was sent.' )
			).toBeVisible();
			await still
				.getByLabel( 'Written feedback' )
				.fill( 'Make the logo bigger' );
			await still
				.getByRole( 'button', { name: 'Send feedback' } )
				.click();
			await expect(
				still.getByText( 'Thanks — your feedback was sent.' )
			).toBeVisible();

			// Phone width: the page does not scroll sideways.
			await reviewer.setViewportSize( { width: 375, height: 800 } );
			const overflow = await reviewer.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth
			);
			expect( overflow ).toBeLessThanOrEqual( 0 );
		} finally {
			await visitor.close();
		}

		// Organizer: each comment sits beside the right asset.
		await page.reload();
		const organizerStill = page.locator( '.fair-events-production-card', {
			hasText: 'Poster',
		} );
		await expect(
			organizerStill.getByText( 'Make the logo bigger' )
		).toBeVisible();
		await expect(
			organizerStill.getByText( 'Trim the intro' )
		).toHaveCount( 0 );
		const organizerVideo = page.locator( '.fair-events-production-card', {
			has: page.locator( 'video' ),
		} );
		await expect(
			organizerVideo.getByText( 'Trim the intro' )
		).toBeVisible();
		await expect( organizerVideo.getByText( login ).first() ).toBeVisible();
	} );

	test( 'organizer copies a personal link; a teammate without an account reviews the selected asset', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const guest = await apiFetch( page, {
			path: '/fair-events/v1/team-members',
			method: 'POST',
			data: { name: 'Nia', surname: `Guest${ suffix }` },
		} );
		guestId = guest.id;
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/team-members`,
			method: 'POST',
			data: { member_id: guestId },
		} );

		await page
			.context()
			.grantPermissions( [ 'clipboard-read', 'clipboard-write' ] );
		await page.goto( manageUrl( eventDateId ) );
		await page.getByRole( 'button', { name: 'Request feedback' } ).click();
		const dialog = page.getByRole( 'dialog', { name: 'Request feedback' } );
		await expect(
			dialog.getByRole( 'button', { name: 'Create links' } )
		).toBeDisabled();

		// Only the still goes in the request; the teammate has no account.
		await dialog.getByLabel( 'Poster' ).check();
		await dialog.getByLabel( `Nia Guest${ suffix }` ).check();
		await dialog.getByRole( 'button', { name: 'Create links' } ).click();
		await dialog
			.getByRole( 'button', {
				name: `Copy link for Nia Guest${ suffix }`,
			} )
			.click();
		const link = await page.evaluate( () =>
			window.navigator.clipboard.readText()
		);
		expect( link ).toContain( 'fair_production_review=link#' );
		await dialog.getByRole( 'button', { name: 'Done' } ).click();
		await expect(
			page.getByText( `Nia Guest${ suffix }` ).first()
		).toBeVisible();
		await expect( page.getByText( 'Link active' ) ).toBeVisible();

		// The teammate opens the link signed out.
		const visitor = await browser.newContext();
		const guestPage = await visitor.newPage();
		try {
			await guestPage.goto( link );
			await expect(
				guestPage.getByText( 'Reviewing as Nia' )
			).toBeVisible();
			await expect(
				guestPage.locator( 'li.fair-production-review__card' )
			).toHaveCount( 1 );
			await expect( guestPage.locator( 'video' ) ).toHaveCount( 0 );
			const still = guestPage.locator(
				'li.fair-production-review__card',
				{
					hasText: 'Poster',
				}
			);
			await expect(
				still.getByRole( 'link', { name: 'Download PNG' } )
			).toBeVisible();
			await still
				.getByLabel( 'Written feedback' )
				.fill( 'Poster needs a date' );
			await still
				.getByRole( 'button', { name: 'Send feedback' } )
				.click();
			await expect(
				still.getByText( 'Thanks — your feedback was sent.' )
			).toBeVisible();

			// Phone width: the link page does not scroll sideways.
			await guestPage.setViewportSize( { width: 375, height: 800 } );
			const overflow = await guestPage.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth
			);
			expect( overflow ).toBeLessThanOrEqual( 0 );

			// A link without its token shows an actionable message.
			await guestPage.goto( link.split( '#' )[ 0 ] );
			await expect(
				guestPage.getByText( 'This review link is incomplete.' )
			).toBeVisible();
		} finally {
			await visitor.close();
		}

		// The organizer sees the comment on the Poster, by the teammate.
		await page.reload();
		const organizerStill = page.locator( '.fair-events-production-card', {
			hasText: 'Poster',
		} );
		await expect(
			organizerStill.getByText( 'Poster needs a date' )
		).toBeVisible();
		await expect(
			organizerStill.getByText( `Nia Guest${ suffix }` )
		).toBeVisible();

		// Revoking closes the link.
		await page
			.getByRole( 'button', {
				name: `Revoke the link for Nia Guest${ suffix }`,
			} )
			.click();
		await page.getByRole( 'button', { name: 'Revoke link' } ).click();
		await expect( page.getByText( 'Link revoked' ) ).toBeVisible();
		const closed = await browser.newContext();
		try {
			const closedPage = await closed.newPage();
			await closedPage.goto( link );
			await expect(
				closedPage.getByText( 'This review link is no longer active.' )
			).toBeVisible();
		} finally {
			await closed.close();
		}
	} );
} );
