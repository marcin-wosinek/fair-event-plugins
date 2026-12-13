/**
 * Design feedback on marketing assets (#2631).
 *
 * An organizer requests feedback on one of two versions sharing a label,
 * copies the team member's personal link (shown once), and a signed-out
 * reviewer opens it: only the requested version is shown, with its PNG and
 * SVG downloads. The reviewer approves, changes to Reject, clears and
 * approves again (#2744), and sends written feedback; then the organizer
 * sees the verdict and its counts in that version's review history on
 * the Marketing tab (#2733) with the reviewer's name, and revokes the link after a confirmation naming them; the link
 * then stops working. A signed-in teammate rejects the other version from
 * the team review page, and the organizer sees that verdict too.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-marketing-review.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { png } from './support/png.js';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { setExperimentalFeature } from './support/experimental-features.js';

const manageUrl = ( id ) =>
	`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ id }&tab=marketing-assets`;

// Feedback on approved work is in each card's review history.
async function openHistories( page ) {
	const summaries = page.getByText( 'Source and review history', {
		exact: true,
	} );
	await expect( summaries.first() ).toBeVisible();
	for ( const summary of await summaries.all() ) {
		await summary.click();
	}
}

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
	let linkedMemberId;
	let userId;
	const login = `designer${ suffix }`;
	const password = 'Test-password-2744!';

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
		for ( const id of [ linkedMemberId ].filter( Boolean ) ) {
			wpCli(
				`eval 'global $wpdb; $wpdb->delete( $wpdb->prefix . "fair_events_team_memberships", array( "member_id" => ${ Number(
					id
				) } ) ); $wpdb->delete( $wpdb->prefix . "fair_events_team_members", array( "id" => ${ Number(
					id
				) } ) );'`,
				{ allowFailure: true }
			);
		}
		if ( userId ) {
			wpCli( `user delete ${ Number( userId ) } --yes`, {
				allowFailure: true,
			} );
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
		await page
			.locator( '.fair-events-review-reviews', {
				has: page.getByRole( 'heading', { name: 'Design feedback' } ),
			} )
			.getByRole( 'button', { name: 'Request feedback' } )
			.click();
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

			const approve = reviewer.getByRole( 'button', {
				name: 'Approve',
			} );
			const reject = reviewer.getByRole( 'button', { name: 'Reject' } );
			await approve.click();
			await expect(
				reviewer.getByText( 'Verdict saved: Approve.' )
			).toBeVisible();
			await expect( approve ).toHaveAttribute( 'aria-pressed', 'true' );
			await reject.click();
			await expect(
				reviewer.getByText( 'Verdict saved: Reject.' )
			).toBeVisible();
			await expect( approve ).toHaveAttribute( 'aria-pressed', 'false' );
			await reviewer
				.getByRole( 'button', { name: 'Clear verdict' } )
				.click();
			await expect(
				reviewer.getByText( 'Verdict cleared.' )
			).toBeVisible();
			await expect( reject ).toHaveAttribute( 'aria-pressed', 'false' );
			await approve.click();
			await expect(
				reviewer.getByText( 'Verdict saved: Approve.' )
			).toBeVisible();
			await reviewer.reload();
			await expect(
				reviewer.getByRole( 'button', { name: 'Approve' } )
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

			// Organizer sees the attributed feedback on that version.
			await page.reload();
			await openHistories( page );
			const feedback = page.locator( '.fair-events-marketing-feedback' );
			await expect( feedback ).toHaveCount( 1 );
			await expect(
				feedback.getByText( `${ memberName }: Approve` )
			).toBeVisible();
			await expect( feedback.getByText( '1 approval' ) ).toBeVisible();
			await expect( feedback.getByText( '0 rejections' ) ).toBeVisible();
			await expect(
				page.getByText( /I love it|Please don’t/ )
			).toHaveCount( 0 );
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

		// Signed in: a teammate with a linked account reviews every version.
		userId = Number(
			wpCli(
				`user create ${ login } ${ login }@example.com --role=subscriber --user_pass=${ password } --porcelain`
			).trim()
		);
		const linked = await apiFetch( page, {
			path: '/fair-events/v1/team-members',
			method: 'POST',
			data: {
				name: 'Noor',
				surname: `Signed${ suffix }`,
				user_id: userId,
			},
		} );
		linkedMemberId = linked.id;
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/team-members`,
			method: 'POST',
			data: { member_id: linkedMemberId },
		} );
		const memberContext = await browser.newContext();
		const signedIn = await memberContext.newPage();
		try {
			// Signed out, the team review page sends them to log in first.
			await signedIn.goto( `/?fair_marketing_review=${ eventDateId }` );
			await expect( signedIn ).toHaveURL( /wp-login\.php/ );
			await signedIn.locator( '#user_login' ).fill( login );
			await signedIn.locator( '#user_pass' ).fill( password );
			await signedIn.locator( '#wp-submit' ).click();
			await expect( signedIn ).toHaveURL( /fair_marketing_review=/ );
			const v1Card = signedIn.locator( '.fair-marketing-review__card', {
				hasText: `${ imageName }-v1.png`,
			} );
			await v1Card.getByRole( 'button', { name: 'Reject' } ).click();
			await expect(
				v1Card.getByText( 'Verdict saved: Reject.' )
			).toBeVisible();
		} finally {
			await memberContext.close();
		}

		await page.reload();
		await openHistories( page );
		await expect(
			page.getByText( `Noor Signed${ suffix }: Reject` )
		).toBeVisible();
		await expect( page.getByText( '1 rejection' ) ).toBeVisible();
	} );
} );
