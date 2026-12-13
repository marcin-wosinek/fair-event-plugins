/**
 * The Marketing tab of Manage Event (#2396, #2733).
 *
 * Creates a text-only deliverable with exact multi-line text and a single
 * image uploaded through the Media Library, saves a second revision with a
 * caption, approves it into Ready to publish, and deletes the unpublished
 * one after a confirmation that names it, checking that the attachment
 * stays in the Media Library. Also checks that the Marketing tab is absent
 * while the `marketing-assets` bundle is off.
 *
 * Image brief (#2524): saves, reloads, edits and clears a multi-line brief
 * with accented text, keeps an unsaved brief across a tab switch together
 * with an open editor, and saves each without losing the other.
 *
 * Public sharing (#2430): links a team member to a marketing asset's
 * deliverable after confirming their name becomes public, then, as an
 * anonymous visitor, opens the date's page from the index, filters by
 * member and use case, copies a text exactly and downloads an image, at
 * desktop, tablet and mobile widths.
 *
 * Shared filters (#2603): selects a use case and a member, opens the copied
 * URL in a fresh anonymous session, reloads, and clears one filter and then
 * both, keeping the event, an unrelated parameter and the fragment. A member
 * whose link is removed is dropped from the URL on the next visit.
 *
 * HTML text (#2521): saves HTML text from the editor and starts the next
 * revision from its sanitized source, shows it formatted on the public
 * page, copies one clipboard item with rich HTML and readable plain text
 * and pastes both, and, when writing to the clipboard fails, selects the
 * text and explains how to copy it by hand at desktop, tablet and mobile
 * widths.
 *
 * SVG source (#2599): adds an SVG source to an image in a new revision,
 * reloads and downloads it, keeps it when an unsafe SVG is refused,
 * replaces and removes it in later revisions, and never shows it on the
 * public page.
 *
 * Ordered frames (#2733): uploads three frames, reorders them, adds an
 * alternative design, and keeps the order and both designs after a
 * reload, counting the deliverable once in Production.
 *
 * Usage dates (#2602): approves with From and To days in a browser and a
 * site time zone far from UTC, rejects a reversed range keeping the input,
 * reloads, sees the exact days on the Ready to publish card and the public
 * page, and clears each day independently.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-marketing-assets.spec.js`.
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

const notice = ( page, text ) =>
	page.locator( '.components-notice__content' ).getByText( text );

test.describe( 'Marketing assets', () => {
	test.describe.configure( { mode: 'serial' } );

	const suffix = `${ Date.now() }`;
	const imageName = `e2e-marketing-${ suffix }`;
	let previous;
	let previousTeam;
	let eventDateId;
	let sharedEventDateId;
	let htmlEventDateId;
	let filterEventDateId;
	let svgEventDateId;
	let datesEventDateId;
	let versionsEventDateId;
	let memberId;
	let filterMemberId;

	test.beforeAll( () => {
		previous = setExperimentalFeature( 'marketing-assets', true );
		previousTeam = setExperimentalFeature( 'team-members', true );
	} );

	test.afterAll( () => {
		setExperimentalFeature( 'marketing-assets', previous );
		setExperimentalFeature( 'team-members', previousTeam );
		for ( const id of [
			eventDateId,
			sharedEventDateId,
			htmlEventDateId,
			filterEventDateId,
			svgEventDateId,
			versionsEventDateId,
			datesEventDateId,
		].filter( Boolean ) ) {
			wpCli(
				`eval 'FairEvents\\Models\\EventDates::delete_by_id( ${ Number(
					id
				) } );'`,
				{ allowFailure: true }
			);
		}
		for ( const id of [ memberId, filterMemberId ].filter( Boolean ) ) {
			wpCli(
				`eval 'global $wpdb; $wpdb->delete( $wpdb->prefix . "fair_events_team_memberships", array( "member_id" => ${ Number(
					id
				) } ) ); $wpdb->delete( $wpdb->prefix . "fair_events_team_members", array( "id" => ${ Number(
					id
				) } ) );'`,
				{ allowFailure: true }
			);
		}
		for ( const title of [
			imageName,
			`${ imageName }-svg-a`,
			`${ imageName }-svg-b`,
			`${ imageName }-original`,
			`${ imageName }-version-a`,
			`${ imageName }-version-b`,
			`${ imageName }-version-c`,
			`${ imageName }-version-dark`,
		] ) {
			wpCli(
				`eval 'foreach ( get_posts( array( "post_type" => "attachment", "post_status" => "any", "title" => "${ title }", "fields" => "ids" ) ) as $id ) { wp_delete_attachment( $id, true ); }'`,
				{ allowFailure: true }
			);
		}
	} );

	test( 'create, revise, approve and delete marketing work', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const created = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Marketing event ${ suffix }`,
				start_date: '2035-07-01',
				end_date: '2035-07-01',
			},
		} );
		eventDateId = created.id;

		await page.goto( manageUrl( eventDateId ) );
		const production = page.getByRole( 'region', { name: 'Production' } );
		const ready = page.getByRole( 'region', {
			name: 'Ready to publish',
		} );
		await expect(
			production.getByText(
				'Nothing in production. Start with New deliverable.'
			)
		).toBeVisible();
		await expect(
			page.getByText( '0 in Production · 0 ready to publish' )
		).toBeVisible();

		// Text only; the text keeps its line breaks and spacing.
		const text = 'Hola 👋\n\n  See you at 7 pm\n– the team';
		await page.getByRole( 'button', { name: 'New deliverable' } ).click();
		await page
			.getByRole( 'textbox', { name: 'Name', exact: true } )
			.fill( 'WhatsApp group message' );
		await page
			.getByRole( 'textbox', { name: 'Accompanying text (optional)' } )
			.fill( text );
		await page
			.getByRole( 'button', { name: 'Create deliverable' } )
			.click();
		await expect(
			notice(
				page,
				'“WhatsApp group message” was created in Production.'
			)
		).toBeVisible();
		const listed = await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/marketing-deliverables`,
		} );
		expect( listed.items[ 0 ].alternatives[ 0 ].revisions[ 0 ].text ).toBe(
			text
		);

		// A single image uploaded through the Media Library; the visibility
		// note is shown before it opens.
		await page.getByRole( 'button', { name: 'New deliverable' } ).click();
		await expect(
			notice( page, /Anyone with a file’s link can open it/ )
		).toBeVisible();
		await page
			.getByRole( 'textbox', { name: 'Name', exact: true } )
			.fill( 'Instagram post' );
		await page
			.getByRole( 'button', { name: 'Choose or upload image' } )
			.click();
		const modal = page.locator( '.media-modal:visible' );
		await expect( modal ).toBeVisible();
		await modal.locator( 'input[type="file"]' ).setInputFiles( {
			name: `${ imageName }.png`,
			mimeType: 'image/png',
			buffer: png( 200, 200 ),
		} );
		await expect(
			modal.locator( '.attachments .attachment.selected:not(.uploading)' )
		).toHaveCount( 1, { timeout: 30000 } );
		await modal.locator( '.media-button-select' ).click();
		await expect( page.getByText( `${ imageName }.png` ) ).toBeVisible();
		await page
			.getByRole( 'button', { name: 'Create deliverable' } )
			.click();
		await expect(
			notice( page, '“Instagram post” was created in Production.' )
		).toBeVisible();

		const card = production.getByRole( 'region', {
			name: 'Instagram post',
		} );
		await expect(
			card.getByRole( 'img', { name: 'Image' } )
		).toBeVisible();

		// A new revision with a caption keeps revision 1.
		await card
			.getByRole( 'button', { name: 'New revision of Alternative 1' } )
			.click();
		await page
			.getByRole( 'textbox', { name: 'Accompanying text (optional)' } )
			.fill( 'Caption' );
		await page.getByRole( 'button', { name: 'Save new revision' } ).click();
		await expect(
			notice( page, /A new revision of “Instagram post” was saved/ )
		).toBeVisible();
		await expect(
			card.getByText( 'Alternative 1 – revision 2 (latest)' )
		).toBeVisible();
		await expect( card.getByText( 'Earlier revisions (1)' ) ).toBeVisible();

		// Approve revision 2 with its caption.
		await card
			.getByRole( 'button', { name: 'Move to Ready to publish' } )
			.click();
		const publish = page.getByRole( 'dialog', {
			name: 'Move to Ready to publish — Instagram post',
		} );
		await expect( publish.getByLabel( 'Text to publish' ) ).toHaveValue(
			'Caption'
		);
		await publish
			.getByRole( 'button', { name: 'Move to Ready to publish' } )
			.click();
		await expect(
			notice( page, '“Instagram post” is ready to publish.' )
		).toBeVisible();

		await page.reload();
		const approved = ready.getByRole( 'region', {
			name: 'Instagram post',
		} );
		await expect( approved.getByText( 'Caption' ).first() ).toBeVisible();
		await expect(
			approved.getByText( 'From Alternative 1, revision 2.' )
		).toBeVisible();
		await expect( approved.getByText( /^Approved by / ) ).toBeVisible();
		await expect(
			page.getByText( '1 in Production · 1 ready to publish' )
		).toBeVisible();
		// An approved deliverable keeps its history: no delete.
		await expect(
			production.getByRole( 'region', { name: 'Instagram post' } )
		).toHaveCount( 0 );

		// Delete: the confirmation names the work and keeps the files.
		const message = production.getByRole( 'region', {
			name: 'WhatsApp group message',
		} );
		await message.getByRole( 'button', { name: 'Delete' } ).click();
		const dialog = page.getByRole( 'dialog', {
			name: 'Delete deliverable — WhatsApp group message',
		} );
		await expect(
			dialog.getByText( 'The files stay in the Media Library', {
				exact: false,
			} )
		).toBeVisible();
		await dialog
			.getByRole( 'button', { name: 'Delete deliverable' } )
			.click();
		await expect(
			notice( page, '“WhatsApp group message” was deleted.' )
		).toBeVisible();
		await expect(
			page.getByRole( 'heading', { name: 'WhatsApp group message' } )
		).toHaveCount( 0 );

		const kept = wpCli(
			`eval 'echo count( get_posts( array( "post_type" => "attachment", "post_status" => "any", "title" => "${ imageName }", "fields" => "ids" ) ) );'`
		).trim();
		expect( kept ).toBe( '1' );
	} );

	test( 'image brief: save, reload, edit, clear and keep drafts', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( manageUrl( eventDateId ) );
		const brief = page.getByRole( 'textbox', { name: 'Image brief' } );
		const saveBrief = page.getByRole( 'button', {
			name: 'Save image brief',
		} );
		const useCase = page.getByRole( 'textbox', {
			name: 'Name',
			exact: true,
		} );
		await expect( brief ).toHaveValue( '' );
		await expect(
			page.getByText( 'Private: it is not shown on the public', {
				exact: false,
			} )
		).toBeVisible();

		const text =
			'Every poster says “Solsticio de Invierno”.\n\nCafé, música y más — ¡ven!';
		await brief.fill( text );
		await saveBrief.click();
		await expect( notice( page, 'Image brief saved.' ) ).toBeVisible();
		await page.reload();
		await expect( brief ).toHaveValue( text );

		const edited = `${ text }\nNo logos on the photos.`;
		await brief.fill( edited );
		await saveBrief.click();
		await expect( notice( page, 'Image brief saved.' ) ).toBeVisible();
		await page.reload();
		await expect( brief ).toHaveValue( edited );

		// Unsaved brief and new work both survive a tab switch.
		await brief.fill( 'Draft brief: año nuevo' );
		await page.getByRole( 'button', { name: 'New deliverable' } ).click();
		await useCase.fill( 'Poster' );
		await page.getByRole( 'tab', { name: 'Overview' } ).click();
		await page.getByRole( 'tab', { name: /^Marketing/ } ).click();
		await expect( brief ).toHaveValue( 'Draft brief: año nuevo' );
		await expect( useCase ).toHaveValue( 'Poster' );

		// Saving the brief keeps the open editor, and creating the
		// deliverable keeps a newer unsaved brief.
		await saveBrief.click();
		await expect( notice( page, 'Image brief saved.' ) ).toBeVisible();
		await expect( useCase ).toHaveValue( 'Poster' );
		await brief.fill( 'Unsaved after the asset' );
		await page
			.getByRole( 'textbox', { name: 'Accompanying text (optional)' } )
			.fill( 'Poster text' );
		await page
			.getByRole( 'button', { name: 'Create deliverable' } )
			.click();
		await expect(
			notice( page, '“Poster” was created in Production.' )
		).toBeVisible();
		await expect( brief ).toHaveValue( 'Unsaved after the asset' );

		await brief.fill( '' );
		await saveBrief.click();
		await expect( notice( page, 'Image brief cleared.' ) ).toBeVisible();
		await page.reload();
		await expect( brief ).toHaveValue( '' );
		const stored = await apiFetch( page, {
			path: `/fair-events-experimental/v1/event-dates/${ eventDateId }/image-brief`,
		} );
		expect( stored.image_brief ).toBeNull();
	} );

	test( 'share assets on a public page anyone can use', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const title = `Shared marketing ${ suffix }`;
		const created = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: { title, start_date: '2035-07-08', end_date: '2035-07-08' },
		} );
		sharedEventDateId = created.id;
		const member = await apiFetch( page, {
			path: '/fair-events/v1/team-members',
			method: 'POST',
			data: { name: `Ana${ suffix }`, surname: 'Ruiz' },
		} );
		memberId = member.id;
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ sharedEventDateId }/team-members`,
			method: 'POST',
			data: { member_id: memberId },
		} );
		const memberName = `Ana${ suffix } Ruiz`;

		// Linking a member needs consent to publish their name.
		await page.goto( manageUrl( sharedEventDateId ) );
		const shareLink = page.getByRole( 'link', {
			name: 'Open public page',
		} );
		await expect( shareLink ).toHaveAttribute(
			'href',
			new RegExp( `fair_marketing_assets=${ sharedEventDateId }$` )
		);
		const shareUrl = await shareLink.getAttribute( 'href' );
		const text = 'Ven al taller 🎉\n\n\tPlazas: 20  \n<b>not bold</b>';
		// Event Content Studio-style create: the item is ready to publish.
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ sharedEventDateId }/marketing-assets`,
			method: 'POST',
			data: { label: 'Instagram post', text },
		} );
		await page.reload();
		const postCard = page
			.getByRole( 'region', { name: 'Ready to publish' } )
			.getByRole( 'region', { name: 'Instagram post' } );
		await postCard.getByRole( 'button', { name: 'Edit details' } ).click();
		await expect(
			page.getByText(
				/are shown on the public marketing assets page, and visitors can filter by them/
			)
		).toBeVisible();
		await page.getByRole( 'checkbox', { name: memberName } ).check();
		const save = page.getByRole( 'button', { name: 'Save details' } );
		await expect( save ).toHaveAttribute( 'aria-disabled', 'true' );
		await page
			.getByRole( 'checkbox', {
				name: 'Show these names on the public marketing assets page',
			} )
			.check();
		await save.click();
		await expect(
			notice( page, 'The details of “Instagram post” were saved.' )
		).toBeVisible();
		await expect(
			postCard.getByText( `Team: ${ memberName }` )
		).toBeVisible();

		// An image-only asset, uploaded through the media route.
		const image = await page.evaluate(
			async ( { base64, name } ) => {
				const bytes = Uint8Array.from( atob( base64 ), ( c ) =>
					c.charCodeAt( 0 )
				);
				return window.wp.apiFetch( {
					path: '/wp/v2/media',
					method: 'POST',
					body: new Blob( [ bytes ], { type: 'image/png' } ),
					headers: {
						'Content-Type': 'image/png',
						'Content-Disposition': `attachment; filename="${ name }.png"`,
					},
				} );
			},
			{ base64: png( 40, 40 ).toString( 'base64' ), name: imageName }
		);
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ sharedEventDateId }/marketing-assets`,
			method: 'POST',
			data: { label: 'WhatsApp status', attachment_id: image.id },
		} );

		// An anonymous visitor finds the page in the index.
		const visitor = await browser.newContext();
		await visitor.grantPermissions( [
			'clipboard-read',
			'clipboard-write',
		] );
		const pub = await visitor.newPage();
		try {
			await pub.goto( '/?fair_marketing_assets=all' );
			await pub.getByRole( 'link', { name: title } ).click();
			await expect( pub ).toHaveURL( shareUrl );
			await expect( pub.getByRole( 'heading', { level: 1 } ) ).toHaveText(
				title
			);
			await expect( pub.getByText( '2 assets' ) ).toBeVisible();

			// Copying keeps the text exactly, markup-like text included.
			const post = pub.locator( '.fair-marketing-assets__card', {
				has: pub.getByRole( 'heading', { name: 'Instagram post' } ),
			} );
			await expect(
				post.getByText( `With ${ memberName }` )
			).toBeVisible();
			await post.getByRole( 'button', { name: 'Copy text' } ).click();
			await expect( post.getByText( 'Text copied.' ) ).toBeVisible();
			expect(
				await pub.evaluate( () => navigator.clipboard.readText() )
			).toBe( text );

			// Downloading saves the PNG itself.
			const status = pub.locator( '.fair-marketing-assets__card', {
				has: pub.getByRole( 'heading', { name: 'WhatsApp status' } ),
			} );
			const [ download ] = await Promise.all( [
				pub.waitForEvent( 'download' ),
				status.getByRole( 'link', { name: 'Download image' } ).click(),
			] );
			expect( download.suggestedFilename() ).toMatch( /\.png$/ );
			const saved = await download.createReadStream();
			const chunks = [];
			for await ( const chunk of saved ) {
				chunks.push( chunk );
			}
			expect( Buffer.concat( chunks ).subarray( 0, 8 ) ).toEqual(
				png( 1, 1 ).subarray( 0, 8 )
			);

			// Filters narrow the list and clear again.
			await pub
				.getByLabel( 'Team member' )
				.selectOption( { label: memberName } );
			await expect(
				pub.getByText( '1 asset matches the filters.' )
			).toBeVisible();
			await expect(
				pub.getByRole( 'heading', { name: 'WhatsApp status' } )
			).toHaveCount( 0 );
			await pub
				.getByLabel( 'Use case' )
				.selectOption( { label: 'WhatsApp status' } );
			await expect(
				pub.getByText( 'No assets match these filters.' )
			).toBeVisible();
			await pub
				.getByRole( 'button', { name: 'Clear filters' } )
				.first()
				.click();
			await expect( pub.getByText( '2 assets' ) ).toBeVisible();

			// The page fits desktop, tablet and mobile widths.
			for ( const width of [ 1280, 768, 375 ] ) {
				await pub.setViewportSize( { width, height: 900 } );
				expect(
					await pub.evaluate(
						() =>
							document.documentElement.scrollWidth <=
							window.innerWidth
					)
				).toBe( true );
				await expect(
					post.getByRole( 'button', { name: 'Copy text' } )
				).toBeVisible();
			}
		} finally {
			await visitor.close();
		}
	} );

	test( 'filtered public page URLs can be shared', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const created = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Shared filters ${ suffix }`,
				start_date: '2035-07-15',
				end_date: '2035-07-15',
			},
		} );
		filterEventDateId = created.id;
		const member = await apiFetch( page, {
			path: '/fair-events/v1/team-members',
			method: 'POST',
			data: { name: `Lía${ suffix }`, surname: 'Núñez' },
		} );
		filterMemberId = member.id;
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ filterEventDateId }/team-members`,
			method: 'POST',
			data: { member_id: filterMemberId },
		} );
		const memberName = `Lía${ suffix } Núñez`;
		const earlyBird = 'WhatsApp Status · Early Bird';
		const assetsPath = `/fair-events/v1/event-dates/${ filterEventDateId }/marketing-assets`;
		const withMember = await apiFetch( page, {
			path: assetsPath,
			method: 'POST',
			data: {
				label: earlyBird,
				text: 'Early bird with Lía',
				member_ids: [ filterMemberId ],
				publish_member_names: true,
			},
		} );
		await apiFetch( page, {
			path: assetsPath,
			method: 'POST',
			data: { label: earlyBird, text: 'Early bird, no team' },
		} );
		await apiFetch( page, {
			path: assetsPath,
			method: 'POST',
			data: { label: 'Instagram post', text: 'Instagram with Lía' },
		} );

		const eventParam = `fair_marketing_assets=${ filterEventDateId }`;
		const pageSearch = `?${ eventParam }&utm_source=chat`;
		const params = ( pub ) => new URL( pub.url() ).searchParams;

		// The sharer selects both filters; the address bar follows.
		const sharer = await browser.newContext();
		let sharedUrl;
		try {
			const pub = await sharer.newPage();
			await pub.goto( `/${ pageSearch }#assets` );
			await expect( pub.getByText( '3 assets' ) ).toBeVisible();
			await pub
				.getByLabel( 'Use case' )
				.selectOption( { label: earlyBird } );
			await expect(
				pub.getByText( '2 assets match the filters.' )
			).toBeVisible();
			await pub
				.getByLabel( 'Team member' )
				.selectOption( { label: memberName } );
			await expect(
				pub.getByText( '1 asset matches the filters.' )
			).toBeVisible();
			expect( params( pub ).get( 'fair_marketing_label' ) ).toBe(
				earlyBird
			);
			expect( params( pub ).get( 'fair_marketing_member' ) ).toMatch(
				/^[0-9a-f]{16}$/
			);
			sharedUrl = pub.url();
		} finally {
			await sharer.close();
		}

		// A recipient in a fresh session sees the same selection.
		const recipient = await browser.newContext();
		try {
			const pub = await recipient.newPage();
			await pub.goto( sharedUrl );
			for ( const step of [ 'open', 'reload' ] ) {
				if ( 'reload' === step ) {
					await pub.reload();
				}
				await expect(
					pub.getByText( '1 asset matches the filters.' )
				).toBeVisible();
				await expect( pub.getByLabel( 'Use case' ) ).toHaveValue(
					earlyBird
				);
				await expect(
					pub.getByLabel( 'Team member' ).locator( 'option:checked' )
				).toHaveText( memberName );
				await expect(
					pub.getByText( 'Early bird with Lía' )
				).toBeVisible();
				await expect(
					pub.getByText( 'Early bird, no team' )
				).toHaveCount( 0 );
			}

			// Clearing one filter removes only its parameter.
			await pub.getByLabel( 'Team member' ).selectOption( { value: '' } );
			await expect(
				pub.getByText( '2 assets match the filters.' )
			).toBeVisible();
			expect( params( pub ).get( 'fair_marketing_member' ) ).toBeNull();
			expect( params( pub ).get( 'fair_marketing_label' ) ).toBe(
				earlyBird
			);

			// Clearing all restores the unfiltered view and the other parts.
			await pub.getByRole( 'button', { name: 'Clear filters' } ).click();
			await expect( pub.getByText( '3 assets' ) ).toBeVisible();
			const cleared = new URL( pub.url() );
			expect( cleared.search ).toBe( pageSearch );
			expect( cleared.hash ).toBe( '#assets' );
		} finally {
			await recipient.close();
		}

		// Once the member's link is removed, the next visit drops them.
		await apiFetch( page, {
			path: `${ assetsPath }/${ withMember.id }`,
			method: 'PUT',
			data: { member_ids: [] },
		} );
		const later = await browser.newContext();
		try {
			const pub = await later.newPage();
			await pub.goto( sharedUrl );
			await expect(
				pub.getByText( '2 assets match the filters.' )
			).toBeVisible();
			await expect( pub.getByLabel( 'Team member' ) ).toHaveCount( 0 );
			expect( params( pub ).get( 'fair_marketing_member' ) ).toBeNull();
			expect( params( pub ).get( 'fair_marketing_label' ) ).toBe(
				earlyBird
			);
			expect( params( pub ).get( 'utm_source' ) ).toBe( 'chat' );
		} finally {
			await later.close();
		}
	} );

	test( 'HTML text is shown formatted and copied with its formatting', async ( {
		page,
		browser,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const created = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `HTML marketing ${ suffix }`,
				start_date: '2035-07-15',
				end_date: '2035-07-15',
			},
		} );
		htmlEventDateId = created.id;

		const source =
			'<h2 onclick="alert(1)">Spring Jam</h2>' +
			'<p>Come <strong>dance</strong> with <em>us</em>: <a href="https://example.org/tickets">tickets</a></p>' +
			'<ul><li>Open floor</li><li>Live band</li></ul>' +
			'<script>alert(1)</script><img src="x" onerror="alert(1)">';
		const sanitized =
			'<h2>Spring Jam</h2>' +
			'<p>Come <strong>dance</strong> with <em>us</em>: <a href="https://example.org/tickets">tickets</a></p>' +
			'<ul><li>Open floor</li><li>Live band</li></ul>';

		await page.goto( manageUrl( htmlEventDateId ) );
		await page.getByRole( 'button', { name: 'New deliverable' } ).click();
		await page
			.getByRole( 'textbox', { name: 'Name', exact: true } )
			.fill( 'Newsletter' );
		const format = page.getByRole( 'combobox', { name: 'Text format' } );
		await expect( format ).toHaveValue( 'plain' );
		await format.selectOption( 'html' );
		await page
			.getByRole( 'textbox', {
				name: 'Accompanying text (HTML source, optional)',
			} )
			.fill( source );
		await page
			.getByRole( 'button', { name: 'Create deliverable' } )
			.click();
		await expect(
			notice( page, '“Newsletter” was created in Production.' )
		).toBeVisible();
		await expect(
			page.locator( '.fair-events-marketing-text-preview' )
		).toHaveText( sanitized );

		// The next revision starts from the saved, sanitized source.
		await page.reload();
		await page
			.getByRole( 'button', { name: 'New revision of Alternative 1' } )
			.click();
		await expect(
			page.getByRole( 'combobox', { name: 'Text format' } )
		).toHaveValue( 'html' );
		await expect(
			page.getByRole( 'textbox', {
				name: 'Accompanying text (HTML source, optional)',
			} )
		).toHaveValue( sanitized );
		await page.getByRole( 'button', { name: 'Cancel' } ).click();

		// The public page lists marketing assets, as Event Content Studio
		// creates them.
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ htmlEventDateId }/marketing-assets`,
			method: 'POST',
			data: { label: 'Newsletter', text: source, text_format: 'html' },
		} );

		const publicUrl = `/?fair_marketing_assets=${ htmlEventDateId }`;
		const visitor = await browser.newContext();
		await visitor.grantPermissions( [
			'clipboard-read',
			'clipboard-write',
		] );
		const pub = await visitor.newPage();
		const dialogs = [];
		pub.on( 'dialog', ( dialog ) => {
			dialogs.push( dialog.message() );
			dialog.dismiss();
		} );
		try {
			await pub.goto( publicUrl );
			const card = pub.locator( '.fair-marketing-assets__card', {
				has: pub.getByRole( 'heading', { name: 'Newsletter' } ),
			} );
			const shown = card.locator( '.fair-marketing-assets__text--html' );
			await expect( shown.locator( 'h2' ) ).toHaveText( 'Spring Jam' );
			await expect( shown.locator( 'strong' ) ).toHaveText( 'dance' );
			await expect( shown.locator( 'li' ) ).toHaveText( [
				'Open floor',
				'Live band',
			] );
			await expect(
				shown.getByRole( 'link', { name: 'tickets' } )
			).toHaveAttribute( 'href', 'https://example.org/tickets' );
			await expect(
				card.locator( 'script, img, [onclick], [onerror]' )
			).toHaveCount( 0 );

			await card.getByRole( 'button', { name: 'Copy text' } ).click();
			await expect( card.getByText( 'Text copied.' ) ).toBeVisible();
			const clip = await pub.evaluate( async () => {
				const [ item ] = await navigator.clipboard.read();
				return {
					types: [ ...item.types ].sort(),
					html: await ( await item.getType( 'text/html' ) ).text(),
					plain: await ( await item.getType( 'text/plain' ) ).text(),
				};
			} );
			expect( clip.types ).toEqual( [ 'text/html', 'text/plain' ] );
			expect( clip.html ).toContain(
				'<strong>dance</strong> with <em>us</em>'
			);
			expect( clip.html ).toContain(
				'<a href="https://example.org/tickets">tickets</a>'
			);
			expect( clip.html ).not.toMatch( /script|onclick|onerror|<img/ );
			expect( clip.plain ).not.toMatch( /[<>]/ );
			expect(
				clip.plain.split( '\n' ).map( ( line ) => line.trim() )
			).toEqual(
				expect.arrayContaining( [
					'Spring Jam',
					'Come dance with us: tickets',
					'Open floor',
					'Live band',
				] )
			);

			// Pasting: a rich field keeps the formatting, a plain one gets
			// the readable text.
			await pub.evaluate( () => {
				const rich = document.createElement( 'div' );
				rich.id = 'e2e-rich-paste';
				rich.contentEditable = 'true';
				const plain = document.createElement( 'textarea' );
				plain.id = 'e2e-plain-paste';
				document.body.append( rich, plain );
			} );
			await pub.locator( '#e2e-rich-paste' ).click();
			await pub.keyboard.press( 'ControlOrMeta+V' );
			const rich = pub.locator( '#e2e-rich-paste' );
			await expect( rich.locator( 'h2' ) ).toHaveText( 'Spring Jam' );
			await expect( rich.locator( 'strong' ) ).toHaveText( 'dance' );
			await expect( rich.locator( 'li' ) ).toHaveCount( 2 );
			await expect( rich.locator( 'a' ) ).toHaveAttribute(
				'href',
				'https://example.org/tickets'
			);
			await pub.locator( '#e2e-plain-paste' ).click();
			await pub.keyboard.press( 'ControlOrMeta+V' );
			const pasted = await pub.locator( '#e2e-plain-paste' ).inputValue();
			expect( pasted ).toContain( 'Come dance with us: tickets' );
			expect( pasted ).not.toMatch( /[<>]/ );
		} finally {
			await visitor.close();
		}

		// A browser that refuses the write: the text is selected and the
		// visitor is told how to copy it, at every width.
		const denied = await browser.newContext();
		await denied.addInitScript( () => {
			Object.defineProperty( navigator.clipboard, 'write', {
				value: () =>
					Promise.reject(
						new DOMException(
							'Write permission denied.',
							'NotAllowedError'
						)
					),
			} );
		} );
		const blocked = await denied.newPage();
		try {
			await blocked.goto( publicUrl );
			const card = blocked.locator( '.fair-marketing-assets__card', {
				has: blocked.getByRole( 'heading', { name: 'Newsletter' } ),
			} );
			for ( const [ width, height ] of [
				[ 1280, 900 ],
				[ 768, 1024 ],
				[ 375, 812 ],
			] ) {
				await blocked.setViewportSize( { width, height } );
				await blocked.evaluate( () =>
					document.getSelection().removeAllRanges()
				);
				await card.getByRole( 'button', { name: 'Copy text' } ).click();
				await expect(
					card.getByText(
						'Couldn’t copy automatically. The text is selected: copy it with your device’s copy command.'
					)
				).toBeVisible();
				const selected = await blocked.evaluate( () =>
					document.getSelection().toString()
				);
				expect( selected ).toContain( 'Spring Jam' );
				expect( selected ).toContain( 'Live band' );
				expect(
					await blocked.evaluate(
						() =>
							document.documentElement.scrollWidth <=
							window.innerWidth
					)
				).toBe( true );
			}
		} finally {
			await denied.close();
		}
		expect( dialogs ).toEqual( [] );
	} );

	test( 'save, replace and remove an SVG source', async ( { page } ) => {
		const svg = ( body ) =>
			Buffer.from(
				`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${ body }</svg>`
			);
		const svgFile = ( name, body ) => ( {
			name,
			mimeType: 'image/svg+xml',
			buffer: svg( body ),
		} );

		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const created = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Marketing SVG event ${ suffix }`,
				start_date: '2035-07-04',
				end_date: '2035-07-04',
			},
		} );
		svgEventDateId = created.id;
		const image = await page.evaluate(
			async ( { base64, name } ) => {
				const bytes = Uint8Array.from( atob( base64 ), ( c ) =>
					c.charCodeAt( 0 )
				);
				return window.wp.apiFetch( {
					path: '/wp/v2/media',
					method: 'POST',
					body: new Blob( [ bytes ], { type: 'image/png' } ),
					headers: {
						'Content-Type': 'image/png',
						'Content-Disposition': `attachment; filename="${ name }.png"`,
					},
				} );
			},
			{
				base64: png( 30, 30 ).toString( 'base64' ),
				name: `${ imageName }-original`,
			}
		);
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ svgEventDateId }/marketing-deliverables`,
			method: 'POST',
			data: {
				kind: 'image',
				label: 'Poster',
				alternative_label: '',
				media: [ { role: 'image', attachment_id: image.id } ],
			},
		} );

		await page.goto( manageUrl( svgEventDateId ) );
		const card = page
			.getByRole( 'region', { name: 'Production' } )
			.getByRole( 'region', { name: 'Poster' } );
		const revise = () =>
			card
				.getByRole( 'button', {
					name: 'New revision of Alternative 1',
				} )
				.click();
		const save = () =>
			page.getByRole( 'button', { name: 'Save new revision' } ).click();
		const saved = notice( page, /A new revision of “Poster” was saved/ );

		await revise();
		const input = page.getByTestId( 'fair-events-workflow-source-file' );
		await input.setInputFiles(
			svgFile(
				`${ imageName }-svg-a.svg`,
				'<rect width="10" height="10"/>'
			)
		);
		await expect(
			page.getByText( `SVG source: ${ imageName }-svg-a.svg` )
		).toBeVisible();
		await save();
		await expect( saved ).toBeVisible();

		// After a reload, revision 2's source can be downloaded.
		await page.reload();
		await expect(
			card.getByText( 'Alternative 1 – revision 2 (latest)' )
		).toBeVisible();
		const download = card
			.locator( '.fair-events-workflow-revision' )
			.first()
			.getByRole( 'link', { name: 'SVG source' } );
		const href = await download.getAttribute( 'href' );
		const file = await page.request.get( href );
		expect( file.status() ).toBe( 200 );
		expect( await file.text() ).toContain( '<rect' );

		// An unsafe SVG is refused and the chosen source stays.
		await revise();
		await input.setInputFiles(
			svgFile( 'unsafe.svg', '<script>alert(1)</script>' )
		);
		await expect(
			page.getByRole( 'alert' ).filter( { hasText: 'contains scripts' } )
		).toBeVisible();
		await expect(
			page.getByText( `SVG source: ${ imageName }-svg-a.svg` )
		).toBeVisible();

		// Replace: revision 3.
		await input.setInputFiles(
			svgFile( `${ imageName }-svg-b.svg`, '<circle r="4"/>' )
		);
		await expect(
			page.getByText( `SVG source: ${ imageName }-svg-b.svg` )
		).toBeVisible();
		await save();
		await expect( saved ).toBeVisible();
		await expect(
			card.getByText( 'Alternative 1 – revision 3 (latest)' )
		).toBeVisible();

		// The public page never offers the source.
		const publicBody = await (
			await page.request.get(
				`/wp-json/fair-events/v1/marketing-assets/${ svgEventDateId }`
			)
		).text();
		expect( publicBody ).not.toContain( `${ imageName }-svg-b` );

		// Remove: revision 4 has no source; earlier ones keep theirs.
		await revise();
		await page
			.getByRole( 'button', { name: 'Remove SVG source of Image' } )
			.click();
		await save();
		await expect( saved ).toBeVisible();
		await page.reload();
		await expect(
			card.getByText( 'Alternative 1 – revision 4 (latest)' )
		).toBeVisible();
		await expect(
			card
				.locator( '.fair-events-workflow-revision' )
				.first()
				.getByRole( 'link', { name: 'SVG source' } )
		).toHaveCount( 0 );
		await expect( card.getByText( 'Earlier revisions (3)' ) ).toBeVisible();
	} );

	test( 'ordered frames keep their order, with an alternative design', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const created = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Marketing frames ${ suffix }`,
				start_date: '2035-07-05',
				end_date: '2035-07-05',
			},
		} );
		versionsEventDateId = created.id;

		const uploadFrames = async ( button, names ) => {
			await page.getByRole( 'button', { name: button } ).click();
			const modal = page.locator( '.media-modal:visible' );
			await expect( modal ).toBeVisible();
			await modal.locator( 'input[type="file"]' ).setInputFiles(
				names.map( ( name, index ) => ( {
					name: `${ name }.png`,
					mimeType: 'image/png',
					buffer: png( 30 + index, 30 ),
				} ) )
			);
			await expect(
				modal.locator(
					'.attachments .attachment.selected:not(.uploading)'
				)
			).toHaveCount( names.length, { timeout: 30000 } );
			await modal.locator( '.media-button-select' ).click();
		};

		await page.goto( manageUrl( versionsEventDateId ) );
		await page.getByRole( 'button', { name: 'New deliverable' } ).click();
		await page
			.getByRole( 'radio', {
				name: 'Ordered frames, such as story frames or a carousel',
			} )
			.check();
		await page
			.getByRole( 'textbox', { name: 'Name', exact: true } )
			.fill( 'Story – early bird' );
		await page
			.getByRole( 'textbox', { name: 'Format (optional)' } )
			.fill( 'instagram-story' );
		const frameNames = [ 'a', 'b', 'c' ].map(
			( letter ) => `${ imageName }-version-${ letter }`
		);
		await uploadFrames( 'Add frames', frameNames );
		await expect( page.getByText( 'Frame 3' ) ).toBeVisible();
		// Move the third frame first.
		await page
			.getByRole( 'button', { name: 'Move Frame 3 earlier' } )
			.click();
		await page
			.getByRole( 'button', { name: 'Move Frame 2 earlier' } )
			.click();
		await page
			.getByRole( 'button', { name: 'Create deliverable' } )
			.click();
		await expect(
			notice( page, '“Story – early bird” was created in Production.' )
		).toBeVisible();

		const card = page
			.getByRole( 'region', { name: 'Production' } )
			.getByRole( 'region', { name: 'Story – early bird' } );
		const frames = card
			.locator( '.fair-events-workflow-revision' )
			.first()
			.locator( '.fair-events-workflow-files img' );
		const expected = [ 'c', 'a', 'b' ].map(
			( letter ) => new RegExp( `${ imageName }-version-${ letter }` )
		);
		await expect( frames ).toHaveCount( 3 );
		for ( const [ index, pattern ] of expected.entries() ) {
			await expect( frames.nth( index ) ).toHaveAttribute(
				'src',
				pattern
			);
		}

		// A second design for comparison.
		await card.getByRole( 'button', { name: 'Add alternative' } ).click();
		await page
			.getByRole( 'textbox', { name: 'Alternative name (optional)' } )
			.fill( 'Dark' );
		await uploadFrames( 'Add frames', [ `${ imageName }-version-dark` ] );
		await page
			.getByRole( 'button', { name: 'Add alternative' } )
			.last()
			.click();
		await expect(
			notice( page, 'An alternative of “Story – early bird” was added.' )
		).toBeVisible();

		// The order and both designs survive a reload; one deliverable
		// counts once in Production.
		await page.reload();
		await expect(
			card.getByRole( 'region', { name: 'Dark' } )
		).toBeVisible();
		await expect( frames ).toHaveCount( 3 );
		for ( const [ index, pattern ] of expected.entries() ) {
			await expect( frames.nth( index ) ).toHaveAttribute(
				'src',
				pattern
			);
		}
		await expect(
			page.getByText( '1 in Production · 0 ready to publish' )
		).toBeVisible();
	} );

	test( 'save, clear and display marketing asset usage dates', async ( {
		browser,
	} ) => {
		const previousTimezone = wpCli( 'option get timezone_string', {
			allowFailure: true,
		} );
		wpCli( 'option update timezone_string Pacific/Auckland' );
		const context = await browser.newContext( {
			timezoneId: 'America/Los_Angeles',
		} );
		const page = await context.newPage();
		try {
			await loginAsAdmin( page );
			await page.goto(
				'/wp-admin/admin.php?page=fair-events-manage-event'
			);
			const created = await apiFetch( page, {
				path: '/fair-events/v1/event-dates',
				method: 'POST',
				data: {
					title: `Marketing dates event ${ suffix }`,
					start_date: '2035-09-01',
					end_date: '2035-09-01',
				},
			} );
			datesEventDateId = created.id;

			await page.goto( manageUrl( datesEventDateId ) );
			await page
				.getByRole( 'button', { name: 'New deliverable' } )
				.click();
			await page
				.getByRole( 'textbox', { name: 'Name', exact: true } )
				.fill( 'Dated poster' );
			await page
				.getByRole( 'textbox', {
					name: 'Accompanying text (optional)',
				} )
				.fill( 'Come along' );
			await page
				.getByRole( 'button', { name: 'Create deliverable' } )
				.click();
			await page
				.getByRole( 'button', { name: 'Move to Ready to publish' } )
				.click();
			const dialog = page.getByRole( 'dialog' );
			const from = dialog.getByRole( 'textbox', {
				name: 'From',
				exact: true,
			} );
			const to = dialog.getByRole( 'textbox', {
				name: 'To',
				exact: true,
			} );
			await from.fill( '2035-03-01' );
			await to.fill( '2035-02-28' );
			await expect(
				dialog.getByText(
					'The last day cannot be before the first day.'
				)
			).toBeVisible();
			const confirm = dialog.getByRole( 'button', {
				name: 'Move to Ready to publish',
			} );
			await expect( confirm ).toHaveAttribute( 'aria-disabled', 'true' );
			await expect( to ).toHaveValue( '2035-02-28' );
			await to.fill( '2035-03-31' );
			await confirm.click();
			await expect(
				notice( page, '“Dated poster” is ready to publish.' )
			).toBeVisible();

			// Exact days after a reload, on the card and in the dialog.
			await page.reload();
			const times = page
				.getByRole( 'region', { name: 'Ready to publish' } )
				.locator( '.fair-events-marketing-dates time' );
			await expect( times ).toHaveCount( 2 );
			await expect( times.nth( 0 ) ).toHaveAttribute(
				'datetime',
				'2035-03-01'
			);
			await expect( times.nth( 1 ) ).toHaveAttribute(
				'datetime',
				'2035-03-31'
			);
			const editDates = page.getByRole( 'button', {
				name: 'Edit text and dates',
			} );
			await editDates.click();
			await expect( from ).toHaveValue( '2035-03-01' );
			await expect( to ).toHaveValue( '2035-03-31' );

			// Clear To only, then From.
			const update = dialog.getByRole( 'button', {
				name: 'Update Ready to publish item',
			} );
			const updated = notice(
				page,
				'The Ready to publish item of “Dated poster” was updated.'
			);
			await to.fill( '' );
			await update.click();
			await expect( updated ).toBeVisible();
			await page.reload();
			await expect( times ).toHaveCount( 1 );
			await expect( times.first() ).toHaveAttribute(
				'datetime',
				'2035-03-01'
			);
			await editDates.click();
			await from.fill( '' );
			await update.click();
			await expect( updated ).toBeVisible();
			await page.reload();
			await expect( times ).toHaveCount( 0 );

			// The public page shows the exact days of a marketing asset.
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ datesEventDateId }/marketing-assets`,
				method: 'POST',
				data: {
					label: 'Dated flyer',
					text: 'Come along',
					use_from: '2035-03-01',
					use_to: '2035-03-31',
				},
			} );
			const publicPage = await context.newPage();
			await publicPage.goto(
				`/?fair_marketing_assets=${ datesEventDateId }`
			);
			const publicTimes = publicPage.locator(
				'.fair-marketing-assets__dates time'
			);
			await expect( publicTimes ).toHaveCount( 2 );
			await expect( publicTimes.nth( 0 ) ).toHaveAttribute(
				'datetime',
				'2035-03-01'
			);
			await expect( publicTimes.nth( 1 ) ).toHaveAttribute(
				'datetime',
				'2035-03-31'
			);
			await publicPage.close();
		} finally {
			await context.close();
			if ( previousTimezone ) {
				wpCli(
					`option update timezone_string '${ previousTimezone.trim() }'`
				);
			} else {
				wpCli( "option update timezone_string ''" );
			}
		}
	} );

	test( 'the tab is absent while the bundle is off', async ( { page } ) => {
		setExperimentalFeature( 'marketing-assets', false );
		try {
			await loginAsAdmin( page );
			await page.goto(
				`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }`
			);
			await expect(
				page.getByRole( 'tab', { name: 'Overview' } )
			).toBeVisible();
			await expect(
				page.getByRole( 'tab', { name: 'Marketing' } )
			).toHaveCount( 0 );
		} finally {
			setExperimentalFeature( 'marketing-assets', true );
		}
	} );
} );
