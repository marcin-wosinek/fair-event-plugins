/**
 * Design feedback on marketing assets (#2631).
 *
 * An organizer requests feedback on one of two versions sharing a label,
 * copies the team member's personal link (shown once), and a signed-out
 * reviewer opens it: only the requested version is shown, with its PNG and
 * SVG downloads. The reviewer reacts and sends written feedback, then the
 * organizer sees both beside that version with the reviewer's name, and
 * revokes the link after a confirmation naming them; the link then stops
 * working.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-marketing-review.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { png } from './support/png.js';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { setExperimentalFeature } from './support/experimental-features.js';

const manageUrl = ( id ) =>
	`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ id }&tab=marketing-assets`;

async function apiFetch( page, options ) {
	await page.waitForFunction(
		() => typeof window.wp?.apiFetch === 'function'
	);
	return page.evaluate( ( opts ) => window.wp.apiFetch( opts ), options );
}

async function upload( page, { name, mime, base64 } ) {
	return page.evaluate(
		async ( { name: fileName, mime: type, base64: data } ) => {
			const bytes = Uint8Array.from( atob( data ), ( c ) =>
				c.charCodeAt( 0 )
			);
			const form = new FormData();
			form.append( 'file', new File( [ bytes ], fileName, { type } ) );
			return window.wp.apiFetch( {
				path: '/wp/v2/media',
				method: 'POST',
				body: form,
			} );
		},
		{ name, mime, base64 }
	);
}

test.describe( 'Marketing design feedback', () => {
	test.describe.configure( { mode: 'serial' } );

	const suffix = `${ Date.now() }`;
	const imageName = `e2e-review-${ suffix }`;
	let previous;
	let previousTeam;
	let eventDateId;
	let memberId;

	test.beforeAll( () => {
		previous = setExperimentalFeature( 'marketing-assets', true );
		previousTeam = setExperimentalFeature( 'team-members', true );
	} );

	test.afterAll( () => {
		setExperimentalFeature( 'marketing-assets', previous );
		setExperimentalFeature( 'team-members', previousTeam );
		if ( eventDateId ) {
			wpCli(
				`eval 'FairEvents\\Models\\EventDates::delete_by_id( ${ Number(
					eventDateId
				) } );'`,
				{ allowFailure: true }
			);
		}
		if ( memberId ) {
			wpCli(
				`eval 'global $wpdb; $wpdb->delete( $wpdb->prefix . "fair_events_team_memberships", array( "member_id" => ${ Number(
					memberId
				) } ) ); $wpdb->delete( $wpdb->prefix . "fair_events_team_members", array( "id" => ${ Number(
					memberId
				) } ) );'`,
				{ allowFailure: true }
			);
		}
		wpCli(
			`eval 'foreach ( get_posts( array( "post_type" => "attachment", "post_status" => "any", "s" => "${ imageName }", "fields" => "ids" ) ) as $id ) { wp_delete_attachment( $id, true ); }'`,
			{ allowFailure: true }
		);
	} );

	test( 'request, review through a personal link, see and revoke', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const created = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Review event ${ suffix }`,
				start_date: '2035-08-01',
				end_date: '2035-08-01',
			},
		} );
		eventDateId = created.id;
		const member = await apiFetch( page, {
			path: '/fair-events/v1/team-members',
			method: 'POST',
			data: { name: 'Maya', surname: `Review${ suffix }` },
		} );
		memberId = member.id;
		const memberName = `Maya Review${ suffix }`;
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/team-members`,
			method: 'POST',
			data: { member_id: memberId },
		} );

		const first = await upload( page, {
			name: `${ imageName }-v1.png`,
			mime: 'image/png',
			base64: png( 40, 30 ).toString( 'base64' ),
		} );
		const second = await upload( page, {
			name: `${ imageName }-v2.png`,
			mime: 'image/png',
			base64: png( 30, 40 ).toString( 'base64' ),
		} );
		for ( const image of [ first, second ] ) {
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ eventDateId }/marketing-assets`,
				method: 'POST',
				data: { label: 'Poster', attachment_id: image.id },
			} );
		}

		// Organizer: request feedback on the second version only.
		await page
			.context()
			.grantPermissions( [ 'clipboard-read', 'clipboard-write' ] );
		await page.goto( manageUrl( eventDateId ) );
		await page.getByRole( 'button', { name: 'Request feedback' } ).click();
		const dialog = page.getByRole( 'dialog' );
		await dialog
			.getByLabel( `Poster (${ imageName }-v2.png)`, { exact: true } )
			.check();
		await dialog.getByLabel( memberName, { exact: true } ).check();
		await dialog.getByRole( 'button', { name: 'Create links' } ).click();
		await dialog
			.getByRole( 'button', { name: `Copy link for ${ memberName }` } )
			.click();
		const link = await page.evaluate( () =>
			navigator.clipboard.readText()
		);
		expect( link ).toMatch( /\?fair_marketing_review=link#.{40,}$/ );
		await dialog.getByRole( 'button', { name: 'Done' } ).click();

		// Reviewer: signed out, through the link.
		const visitor = await browser.newContext();
		const reviewer = await visitor.newPage();
		try {
			await reviewer.goto( link );
			await expect(
				reviewer.getByText( `Reviewing as ${ memberName }`, {
					exact: false,
				} )
			).toBeVisible();
			await expect(
				reviewer.getByText( `${ imageName }-v2.png` )
			).toBeVisible();
			await expect(
				reviewer.getByText( `${ imageName }-v1.png` )
			).toHaveCount( 0 );
			await expect(
				reviewer.getByRole( 'link', { name: 'Download PNG' } )
			).toHaveAttribute( 'href', /-v2(-\d+)?\.png$/ );

			await reviewer.getByRole( 'button', { name: 'I love it' } ).click();
			await expect(
				reviewer.getByText( 'Reaction saved: I love it.' )
			).toBeVisible();
			await expect(
				reviewer.getByRole( 'button', { name: 'I love it' } )
			).toHaveAttribute( 'aria-pressed', 'true' );

			await reviewer
				.getByLabel( 'Written feedback' )
				.fill( 'Make the date bigger' );
			await reviewer
				.getByRole( 'button', { name: 'Send feedback' } )
				.click();
			await expect(
				reviewer.getByText( 'Thanks — your feedback was sent.' )
			).toBeVisible();
			await expect(
				reviewer.getByLabel( 'Written feedback' )
			).toHaveValue( '' );

			// Organizer sees the attributed feedback beside that version.
			await page.reload();
			const feedback = page.locator( '.fair-events-marketing-feedback' );
			await expect( feedback ).toHaveCount( 1 );
			await expect(
				feedback.getByText( `${ memberName }: I love it` )
			).toBeVisible();
			await expect(
				feedback.getByText( 'Make the date bigger' )
			).toBeVisible();

			// Revoking names the person and closes the link.
			await page
				.getByRole( 'button', {
					name: `Revoke the link for ${ memberName }`,
				} )
				.click();
			const confirm = page.getByRole( 'dialog' );
			await expect( confirm ).toContainText(
				`Revoke review link — ${ memberName }`
			);
			await confirm
				.getByRole( 'button', { name: 'Revoke link' } )
				.click();
			await expect( page.getByText( 'Link revoked' ) ).toBeVisible();

			await reviewer.reload();
			await expect(
				reviewer.getByText( 'no longer active', { exact: false } )
			).toBeVisible();
		} finally {
			await visitor.close();
		}
	} );
} );
