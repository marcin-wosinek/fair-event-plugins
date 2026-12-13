/**
 * Event production assets and team feedback (#2633, #2692), read on the
 * Marketing tab (#2733).
 *
 * Two named videos (an Instagram Story and a WhatsApp clip) and a still
 * made of a PNG and an SVG source are added to an event through the
 * production API; a file that is not a PNG is refused. An old link to the
 * Production tab opens the Marketing tab, which lists all three in
 * Production. A signed-in team member opens the review page, tells the
 * videos apart, downloads the intended cut and leaves written feedback on
 * each video and the still. A new Instagram Story cut is added: the earlier
 * feedback stays on its revision and the WhatsApp clip is untouched. The
 * organizer sees each comment on the right deliverable and revision. The
 * review page stays usable at a phone width, and a signed-out visitor is
 * sent to log in.
 *
 * Verdicts (#2744): the team member approves the still and rejects the
 * first Instagram Story cut. After the new cut, the rejection stays on
 * revision 1 and revision 2 starts without one; the organizer sees each
 * verdict by name with counts per still and revision. The personal-link
 * teammate approves the still too.
 *
 * Personal links: the organizer selects the still and a teammate without a
 * WordPress account on the Marketing tab, copies that teammate's link, and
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

// Distinct playable-type fixtures: each cut has its own bytes.
const cut = ( marker ) => Buffer.concat( [ MP4, Buffer.from( marker ) ] );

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

// Upload one file through the production route: `video`, `png` or `svg`.
async function uploadFile( page, eventDateId, kind, name, mime, buffer ) {
	await page.waitForFunction(
		() => typeof window.wp?.apiFetch === 'function'
	);
	return page.evaluate(
		async ( args ) => {
			const bytes = Uint8Array.from( atob( args.base64 ), ( c ) =>
				c.charCodeAt( 0 )
			);
			const body = new window.FormData();
			body.append( 'kind', args.kind );
			body.append(
				'file',
				new window.File( [ bytes ], args.name, { type: args.mime } )
			);
			const result = await window.wp.apiFetch( {
				path: `/fair-events/v1/event-dates/${ args.eventDateId }/production-assets/files`,
				method: 'POST',
				body,
			} );
			return result.attachment_id;
		},
		{
			eventDateId,
			kind,
			name,
			mime,
			base64: buffer.toString( 'base64' ),
		}
	);
}

// A deliverable's card in the Production section.
const productionCard = ( page, name ) =>
	page
		.getByRole( 'region', { name: 'Production', exact: true } )
		.getByRole( 'region', { name, exact: true } );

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

		// Two named videos and a PNG + SVG still, as a production tool adds them.
		const production = `/fair-events/v1/event-dates/${ eventDateId }/production-assets`;
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const videoIds = {};
		for ( const [ name, file ] of [
			[ 'Instagram Story', 'story' ],
			[ 'WhatsApp', 'whatsapp' ],
		] ) {
			const video = await apiFetch( page, {
				path: production,
				method: 'POST',
				data: {
					kind: 'video',
					title: name,
					video_attachment_id: await uploadFile(
						page,
						eventDateId,
						'video',
						`${ stem }-${ file }.mp4`,
						'video/mp4',
						cut( file )
					),
				},
			} );
			videoIds[ file ] = video.id;
		}
		await apiFetch( page, {
			path: production,
			method: 'POST',
			data: {
				kind: 'still',
				title: 'Poster',
				attachment_id: await uploadFile(
					page,
					eventDateId,
					'png',
					`${ stem }.png`,
					'image/png',
					png( 40, 30 )
				),
				source_attachment_id: await uploadFile(
					page,
					eventDateId,
					'svg',
					`${ stem }.svg`,
					'image/svg+xml',
					Buffer.from( SVG )
				),
			},
		} );
		// A file that is not a PNG is refused.
		const refused = await page.evaluate( async ( path ) => {
			const body = new window.FormData();
			body.append( 'kind', 'png' );
			body.append(
				'file',
				new window.File( [ 'not an image' ], 'bad.png', {
					type: 'image/png',
				} )
			);
			try {
				await window.wp.apiFetch( {
					path: `${ path }/files`,
					method: 'POST',
					body,
				} );
				return null;
			} catch ( error ) {
				return error.message;
			}
		}, production );
		expect( refused ).toContain( 'This file is not a PNG image.' );

		// An old Production tab link opens the Marketing tab, with all
		// three in Production.
		await page.goto( manageUrl( eventDateId ) );
		await expect( page ).toHaveURL( /tab=marketing-assets/ );
		await expect(
			page.getByRole( 'tab', { name: 'Marketing', selected: true } )
		).toBeVisible();
		await expect(
			page.getByRole( 'tab', { name: 'Production' } )
		).toHaveCount( 0 );
		const stillCard = productionCard( page, 'Poster' );
		await expect(
			stillCard.getByRole( 'link', { name: 'SVG source' } ).first()
		).toBeVisible();
		await expect(
			productionCard( page, 'Instagram Story' ).locator( 'video' )
		).toHaveCount( 1 );
		await expect(
			productionCard( page, 'WhatsApp' ).locator( 'video' )
		).toHaveCount( 1 );

		// Team member: signed in, on the review page.
		const visitor = await browser.newContext();
		const reviewer = await visitor.newPage();
		try {
			const reviewUrl = new URL(
				( await apiFetch( page, { path: production } ) ).review_url
			);

			// Signed out: sent to log in, nothing shown.
			await reviewer.goto( reviewUrl.toString() );
			await expect( reviewer ).toHaveURL( /wp-login\.php/ );

			await reviewer.locator( '#user_login' ).fill( login );
			await reviewer.locator( '#user_pass' ).fill( password );
			await reviewer.locator( '#wp-submit' ).click();
			await expect( reviewer ).toHaveURL( /fair_production_review=/ );

			await expect( reviewer.locator( 'video' ) ).toHaveCount( 2 );
			const reviewCard = ( title ) =>
				reviewer.locator( 'li.fair-production-review__card', {
					has: reviewer.getByRole( 'heading', {
						name: title,
						exact: true,
					} ),
				} );
			const story = reviewCard( 'Instagram Story' );
			const whatsapp = reviewCard( 'WhatsApp' );
			// Each video's download action is its own file.
			await expect(
				story.getByRole( 'link', { name: 'Download revision 1' } )
			).toHaveAttribute(
				'href',
				new RegExp( `${ stem }-story(-\\d+)?\\.mp4$` )
			);
			await expect(
				whatsapp.getByRole( 'link', { name: 'Download revision 1' } )
			).toHaveAttribute(
				'href',
				new RegExp( `${ stem }-whatsapp(-\\d+)?\\.mp4$` )
			);
			const still = reviewCard( 'Poster' );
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

			await story
				.getByLabel( 'Written feedback' )
				.fill( 'Trim the intro' );
			await story
				.getByRole( 'button', { name: 'Send feedback' } )
				.click();
			await expect(
				story.getByText( 'Thanks — your feedback was sent.' )
			).toBeVisible();
			await whatsapp
				.getByLabel( 'Written feedback' )
				.fill( 'Add subtitles' );
			await whatsapp
				.getByRole( 'button', { name: 'Send feedback' } )
				.click();
			await expect(
				whatsapp.getByText( 'Thanks — your feedback was sent.' )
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

			// Verdicts: approve the still, reject the first story cut.
			await still.getByRole( 'button', { name: 'Approve' } ).click();
			await expect(
				still.getByText( 'Verdict saved: Approve.' )
			).toBeVisible();
			await story
				.getByRole( 'group', {
					name: 'Your verdict on Instagram Story, revision 1',
				} )
				.getByRole( 'button', { name: 'Reject' } )
				.click();
			await expect(
				story.getByText( 'Verdict saved: Reject.' )
			).toBeVisible();

			// A new Instagram Story cut; the reviewer sees it as current,
			// with the earlier cut and note in history.
			await apiFetch( page, {
				path: `${ production }/${ videoIds.story }/revisions`,
				method: 'POST',
				data: {
					video_attachment_id: await uploadFile(
						page,
						eventDateId,
						'video',
						`${ stem }-story-2.mp4`,
						'video/mp4',
						cut( 'story-two' )
					),
				},
			} );

			await reviewer.reload();
			await expect(
				story
					.getByRole( 'link', { name: 'Download revision 2' } )
					.first()
			).toHaveAttribute(
				'href',
				new RegExp( `${ stem }-story-2(-\\d+)?\\.mp4$` )
			);
			await story.getByText( 'Earlier revisions (1)' ).click();
			await expect( story.getByText( 'Trim the intro' ) ).toBeVisible();
			// The new cut starts without a verdict; the first keeps its own.
			const currentVerdict = story.getByRole( 'group', {
				name: 'Your verdict on Instagram Story, revision 2',
			} );
			for ( const name of [ 'Approve', 'Reject' ] ) {
				await expect(
					currentVerdict.getByRole( 'button', { name } )
				).toHaveAttribute( 'aria-pressed', 'false' );
			}
			await expect(
				story
					.getByRole( 'group', {
						name: 'Your verdict on Instagram Story, revision 1',
					} )
					.getByRole( 'button', { name: 'Reject' } )
			).toHaveAttribute( 'aria-pressed', 'true' );
			await expect(
				still.getByRole( 'button', { name: 'Approve' } )
			).toHaveAttribute( 'aria-pressed', 'true' );
			await expect(
				whatsapp.getByRole( 'link', { name: 'Download revision 1' } )
			).toHaveAttribute(
				'href',
				new RegExp( `${ stem }-whatsapp(-\\d+)?\\.mp4$` )
			);
			await expect( whatsapp.getByText( 'Add subtitles' ) ).toBeVisible();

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

		// Organizer: each comment sits on the right deliverable and revision.
		await page.reload();
		const organizerStill = productionCard( page, 'Poster' );
		await expect(
			organizerStill.getByText( 'Make the logo bigger' )
		).toBeVisible();
		await expect(
			organizerStill.getByText( 'Trim the intro' )
		).toHaveCount( 0 );
		await expect(
			organizerStill.getByText( `Leo Prod${ suffix }: Approve` )
		).toBeVisible();
		await expect( organizerStill.getByText( '1 approval' ) ).toBeVisible();

		const organizerStory = productionCard( page, 'Instagram Story' );
		const current = organizerStory
			.locator( '.fair-events-workflow-revision' )
			.first();
		await expect(
			current.getByText( /revision 2 \(latest\)$/ )
		).toBeVisible();
		await expect(
			current.getByText( 'No feedback on this revision yet.' )
		).toBeVisible();
		await organizerStory.getByText( 'Earlier revisions (1)' ).click();
		const history = organizerStory.locator(
			'.fair-events-workflow-history'
		);
		await expect( history.getByText( 'Trim the intro' ) ).toBeVisible();
		await expect(
			history.getByText( `Leo Prod${ suffix }: Reject` )
		).toBeVisible();
		await expect( history.getByText( '1 rejection' ) ).toBeVisible();

		const organizerWhatsapp = productionCard( page, 'WhatsApp' );
		await expect(
			organizerWhatsapp.getByText( 'Add subtitles' )
		).toBeVisible();
		await expect(
			organizerWhatsapp.getByText( 'Trim the intro' )
		).toHaveCount( 0 );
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
		await page
			.locator( '.fair-events-review-reviews', {
				has: page.getByRole( 'heading', {
					name: 'Video and still feedback',
				} ),
			} )
			.getByRole( 'button', { name: 'Request feedback' } )
			.click();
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
			await still.getByRole( 'button', { name: 'Approve' } ).click();
			await expect(
				still.getByText( 'Verdict saved: Approve.' )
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
		const organizerStill = productionCard( page, 'Poster' );
		await expect(
			organizerStill.getByText( 'Poster needs a date' )
		).toBeVisible();
		await expect(
			organizerStill.getByText( `Nia Guest${ suffix }` ).first()
		).toBeVisible();
		await expect(
			organizerStill.getByText( `Nia Guest${ suffix }: Approve` )
		).toBeVisible();
		await expect( organizerStill.getByText( '2 approvals' ) ).toBeVisible();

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
