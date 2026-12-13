/**
 * The marketing workflow from review to the public page (#2733).
 *
 * An event date has one deliverable whose revision 1 a team member
 * approved through their personal link and the organizer published. The
 * organizer follows the date's link on the Marketing overview, which counts
 * 0 in Production and 1 ready to publish, starts revision 2 from the Ready
 * to publish card and adds a second draft alternative. After a reload, the
 * tab and the overview count 1 in Production and 1 ready to publish:
 * one deliverable, however many drafts. The public collaborator page keeps
 * showing revision 1 until the organizer explicitly updates the Ready to
 * publish item from revision 2.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-marketing-workflow.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { png } from './support/png.js';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { setExperimentalFeature } from './support/experimental-features.js';

const OVERVIEW = '/wp-admin/admin.php?page=fair-events-marketing';

async function apiFetch( page, options ) {
	await page.waitForFunction(
		() => typeof window.wp?.apiFetch === 'function'
	);
	return page.evaluate( ( opts ) => window.wp.apiFetch( opts ), options );
}

async function upload( page, name, image ) {
	return page.evaluate(
		async ( { fileName, data } ) => {
			const bytes = Uint8Array.from( atob( data ), ( c ) =>
				c.charCodeAt( 0 )
			);
			const form = new FormData();
			form.append(
				'file',
				new File( [ bytes ], fileName, { type: 'image/png' } )
			);
			return window.wp.apiFetch( {
				path: '/wp/v2/media',
				method: 'POST',
				body: form,
			} );
		},
		{ fileName: name, data: image.toString( 'base64' ) }
	);
}

// The notice itself; WordPress also repeats it in a screen-reader live region.
const notice = ( page, text ) =>
	page.locator( '.components-notice__content', { hasText: text } );

const section = ( page, name ) =>
	page.getByRole( 'region', { name, exact: true } );

test.describe( 'Marketing workflow', () => {
	test.describe.configure( { mode: 'serial' } );

	const suffix = `${ Date.now() }`;
	const stem = `e2e-workflow-${ suffix }`;
	const title = `Workflow event ${ suffix }`;
	const label = 'Workflow poster';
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
			`eval 'foreach ( get_posts( array( "post_type" => "attachment", "post_status" => "any", "s" => "${ stem }", "fields" => "ids" ) ) as $id ) { wp_delete_attachment( $id, true ); }'`,
			{ allowFailure: true }
		);
	} );

	test( 'new drafts keep one item per phase and the published revision public', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		eventDateId = (
			await apiFetch( page, {
				path: '/fair-events/v1/event-dates',
				method: 'POST',
				data: {
					title,
					start_date: '2035-10-01',
					end_date: '2035-10-01',
				},
			} )
		).id;
		const member = await apiFetch( page, {
			path: '/fair-events/v1/team-members',
			method: 'POST',
			data: { name: 'Rae', surname: `Flow${ suffix }` },
		} );
		memberId = member.id;
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/team-members`,
			method: 'POST',
			data: { member_id: memberId },
		} );
		const image = await upload( page, `${ stem }-v1.png`, png( 40, 30 ) );
		const deliverables = `/fair-events/v1/event-dates/${ eventDateId }/marketing-deliverables`;
		const created = await apiFetch( page, {
			path: deliverables,
			method: 'POST',
			data: {
				kind: 'image',
				label,
				alternative_label: '',
				text: 'Revision one words',
				media: [ { role: 'image', attachment_id: image.id } ],
			},
		} );
		const revisionOne = created.alternatives[ 0 ].revisions[ 0 ].id;

		// Revision 1 is reviewed through a personal link, then published.
		const request = await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/marketing-reviews`,
			method: 'POST',
			data: { revision_ids: [ revisionOne ], member_ids: [ memberId ] },
		} );
		const visitor = await browser.newContext();
		try {
			const reviewer = await visitor.newPage();
			await reviewer.goto( request.links[ 0 ].url );
			await expect(
				reviewer.getByRole( 'heading', { name: label } )
			).toBeVisible();
			await reviewer.getByRole( 'button', { name: 'Approve' } ).click();
			await expect(
				reviewer.getByText( 'Verdict saved: Approve.' )
			).toBeVisible();
		} finally {
			await visitor.close();
		}
		await apiFetch( page, {
			path: `${ deliverables }/${ created.id }/publication`,
			method: 'PUT',
			data: { revision_id: revisionOne },
		} );

		// The overview counts the date per phase and links to its tab.
		await page.goto( OVERVIEW );
		const row = page.getByRole( 'row' ).filter( { hasText: title } );
		await expect( row ).toContainText(
			'0 in Production · 1 ready to publish'
		);
		await row.getByRole( 'link', { name: title } ).click();
		await expect( page ).toHaveURL(
			new RegExp( `event_date_id=${ eventDateId }&tab=marketing-assets` )
		);

		// Revision 2, started from the Ready to publish card.
		const readyCard = section( page, 'Ready to publish' ).getByRole(
			'region',
			{ name: label }
		);
		await expect(
			readyCard.getByText( 'Revision one words' ).first()
		).toBeVisible();
		await readyCard.getByRole( 'button', { name: 'New revision' } ).click();
		await page
			.getByRole( 'textbox', { name: 'Accompanying text (optional)' } )
			.fill( 'Revision two words' );
		await page.getByRole( 'button', { name: 'Save new revision' } ).click();
		await expect(
			notice( page, `A new revision of “${ label }” was saved.` )
		).toBeVisible();

		// A second draft alternative, from the Production card.
		const productionCard = section( page, 'Production' ).getByRole(
			'region',
			{ name: label }
		);
		await productionCard
			.getByRole( 'button', { name: 'Add alternative' } )
			.click();
		await page
			.getByRole( 'textbox', { name: 'Alternative name (optional)' } )
			.fill( 'Bold' );
		await page
			.getByRole( 'textbox', { name: 'Accompanying text (optional)' } )
			.fill( 'Bold alternative words' );
		await page
			.getByRole( 'button', { name: 'Add alternative', exact: true } )
			.last()
			.click();
		await expect(
			notice( page, `An alternative of “${ label }” was added.` )
		).toBeVisible();

		// One deliverable: one item in each phase, after a reload too.
		await page.reload();
		await expect(
			page.getByText( '1 in Production · 1 ready to publish' )
		).toBeVisible();
		await expect(
			productionCard.getByRole( 'region', { name: 'Bold' } )
		).toBeVisible();
		await expect(
			readyCard.getByText( 'Revision one words' ).first()
		).toBeVisible();
		await expect(
			readyCard.getByText( 'From Alternative 1, revision 1.' )
		).toBeVisible();
		await page.goto( OVERVIEW );
		await expect(
			page.getByRole( 'row' ).filter( { hasText: title } )
		).toContainText( '1 in Production · 1 ready to publish' );

		// The public page keeps revision 1 until the organizer updates it.
		const publicContext = await browser.newContext();
		try {
			const pub = await publicContext.newPage();
			await pub.goto( `/?fair_marketing_assets=${ eventDateId }` );
			await expect( pub.getByText( 'Revision one words' ) ).toBeVisible();
			await expect( pub.getByText( 'Revision two words' ) ).toHaveCount(
				0
			);
			await expect(
				pub.getByText( 'Bold alternative words' )
			).toHaveCount( 0 );

			await page.goto(
				`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=marketing-assets`
			);
			await readyCard
				.getByRole( 'button', { name: 'Update from a newer revision' } )
				.click();
			const dialog = page.getByRole( 'dialog' );
			await dialog
				.getByRole( 'combobox', { name: 'Revision' } )
				.selectOption( { label: 'Alternative 1 – revision 2' } );
			await expect(
				dialog.getByRole( 'textbox', { name: 'Text to publish' } )
			).toHaveValue( 'Revision two words' );
			await dialog
				.getByRole( 'button', { name: 'Update Ready to publish item' } )
				.click();
			await expect(
				notice(
					page,
					`The Ready to publish item of “${ label }” was updated.`
				)
			).toBeVisible();

			await pub.reload();
			await expect( pub.getByText( 'Revision two words' ) ).toBeVisible();
			await expect( pub.getByText( 'Revision one words' ) ).toHaveCount(
				0
			);
		} finally {
			await publicContext.close();
		}
	} );
} );
