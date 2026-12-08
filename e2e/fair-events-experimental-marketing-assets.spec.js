/**
 * Marketing assets in Manage Event (#2396).
 *
 * Creates a text-only asset with exact multi-line text, then an image
 * asset uploaded through the Media Library, edits it, and deletes it after
 * a confirmation that names it, checking that the attachment stays in the
 * Media Library. Also checks that the Marketing tab is absent while the
 * `marketing-assets` bundle is off.
 *
 * Image brief (#2524): saves, reloads, edits and clears a multi-line brief
 * with accented text, keeps an unsaved brief across a tab switch together
 * with an open asset edit, and saves each without losing the other.
 *
 * Public sharing (#2430): links a team member after confirming their name
 * becomes public, then, as an anonymous visitor, opens the date's page from
 * the index, filters by member and use case, copies a text exactly and
 * downloads an image, at desktop, tablet and mobile widths.
 *
 * Shared filters (#2603): selects a use case and a member, opens the copied
 * URL in a fresh anonymous session, reloads, and clears one filter and then
 * both, keeping the event, an unrelated parameter and the fragment. A member
 * whose link is removed is dropped from the URL on the next visit.
 *
 * HTML text (#2521): saves an HTML asset from the editor and reopens its
 * sanitized source, shows it formatted on the public page, copies one
 * clipboard item with rich HTML and readable plain text and pastes both,
 * and, when writing to the clipboard fails, selects the text and explains
 * how to copy it by hand at desktop, tablet and mobile widths.
 *
 * SVG source (#2599): uploads an SVG source to an asset, reloads and
 * downloads it, keeps it when an unsafe SVG is refused, replaces it,
 * removes it, and never shows it on the public page.
 *
 * Image versions (#2607): saves a PNG and a JPEG under one use case, each
 * paired with its own SVG source, on a date that already has an asset.
 * The second create is saved but its answer is lost; the row keeps its
 * pairing and saving again replays it without a duplicate. The versions,
 * their sources and the older asset stay individually editable, and
 * another date is unaffected.
 *
 * Usage dates (#2602): saves From and To days in a browser and a site
 * time zone far from UTC, reloads, sees the exact days on the Marketing
 * card and the public page, rejects a reversed range keeping the input,
 * and clears each day independently.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-marketing-assets.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { jpeg, png } from './support/png.js';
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
	let otherVersionsEventDateId;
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
			otherVersionsEventDateId,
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
			`${ imageName }-version-png`,
			`${ imageName }-version-jpeg`,
			`${ imageName }-version-png-svg`,
			`${ imageName }-version-jpeg-svg`,
		] ) {
			wpCli(
				`eval 'foreach ( get_posts( array( "post_type" => "attachment", "post_status" => "any", "title" => "${ title }", "fields" => "ids" ) ) as $id ) { wp_delete_attachment( $id, true ); }'`,
				{ allowFailure: true }
			);
		}
	} );

	test( 'create, edit and delete assets with text and an image', async ( {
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
		await expect(
			page.getByText( 'No marketing assets for this date yet.', {
				exact: false,
			} )
		).toBeVisible();

		// Text-only asset; the text keeps its line breaks and spacing.
		const text = 'Hola 👋\n\n  See you at 7 pm\n– the team';
		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await page
			.getByRole( 'textbox', { name: 'Use case' } )
			.fill( 'WhatsApp group message' );
		await page
			.getByRole( 'textbox', { name: 'Text', exact: true } )
			.fill( text );
		await page.getByRole( 'button', { name: 'Create asset' } ).click();
		await expect(
			notice( page, 'Created WhatsApp group message.' )
		).toBeVisible();

		await page.reload();
		const preview = page.locator( '.fair-events-marketing-text-preview' );
		await expect( preview ).toHaveCount( 1 );
		// WordPress swaps emoji for images in admin, so compare the visible
		// lines here and the exact text through the API.
		await expect( preview ).toContainText(
			'  See you at 7 pm\n– the team'
		);
		const listed = await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ eventDateId }/marketing-assets`,
		} );
		expect( listed.items[ 0 ].text ).toBe( text );

		// Image asset: the visibility note is shown before the Media Library opens.
		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await expect(
			notice( page, /Anyone with an image’s link can open it/ )
		).toBeVisible();
		await page
			.getByRole( 'textbox', { name: 'Use case' } )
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
		await expect( page.getByText( imageName ) ).toBeVisible();
		await page.getByRole( 'button', { name: 'Create asset' } ).click();
		await expect( notice( page, 'Created Instagram post.' ) ).toBeVisible();

		const card = page.locator( '.fair-events-marketing-card', {
			has: page.getByRole( 'heading', { name: 'Instagram post' } ),
		} );
		await expect( card.locator( 'img' ) ).toBeVisible();

		// Edit: add a caption.
		await page
			.getByRole( 'button', { name: 'Edit Instagram post' } )
			.click();
		await page
			.getByRole( 'textbox', { name: 'Text', exact: true } )
			.fill( 'Caption' );
		await page.getByRole( 'button', { name: 'Save asset' } ).click();
		await expect( notice( page, 'Saved Instagram post.' ) ).toBeVisible();
		await expect( card.getByText( 'Caption' ) ).toBeVisible();

		// Delete: the confirmation names the asset and keeps the image.
		await page
			.getByRole( 'button', { name: 'Delete Instagram post' } )
			.click();
		const dialog = page.getByRole( 'dialog' );
		await expect(
			dialog.getByText( 'Delete marketing asset — Instagram post' )
		).toBeVisible();
		await expect(
			dialog.getByText( 'The image stays in the Media Library', {
				exact: false,
			} )
		).toBeVisible();
		await dialog.getByRole( 'button', { name: 'Delete asset' } ).click();
		await expect(
			notice(
				page,
				'Deleted Instagram post. Its image stays in the Media Library.'
			)
		).toBeVisible();
		await expect(
			page.getByRole( 'heading', { name: 'Instagram post' } )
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
		const useCase = page.getByRole( 'textbox', { name: 'Use case' } );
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

		// Unsaved brief and asset edits both survive a tab switch.
		await brief.fill( 'Draft brief: año nuevo' );
		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await useCase.fill( 'Poster' );
		await page.getByRole( 'tab', { name: 'Event Details' } ).click();
		await page.getByRole( 'tab', { name: /^Marketing/ } ).click();
		await expect( brief ).toHaveValue( 'Draft brief: año nuevo' );
		await expect( useCase ).toHaveValue( 'Poster' );

		// Saving the brief keeps the open asset edit, and creating the
		// asset keeps a newer unsaved brief.
		await saveBrief.click();
		await expect( notice( page, 'Image brief saved.' ) ).toBeVisible();
		await expect( useCase ).toHaveValue( 'Poster' );
		await brief.fill( 'Unsaved after the asset' );
		await page
			.getByRole( 'textbox', { name: 'Text', exact: true } )
			.fill( 'Poster text' );
		await page.getByRole( 'button', { name: 'Create asset' } ).click();
		await expect( notice( page, 'Created Poster.' ) ).toBeVisible();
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
		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await expect(
			notice(
				page,
				/is shown on this date’s public marketing assets page/
			)
		).toBeVisible();
		await page
			.getByRole( 'textbox', { name: 'Use case' } )
			.fill( 'Instagram post' );
		await page
			.getByRole( 'textbox', { name: 'Text', exact: true } )
			.fill( text );
		await page.getByRole( 'checkbox', { name: memberName } ).check();
		const create = page.getByRole( 'button', { name: 'Create asset' } );
		await expect( create ).toHaveAttribute( 'aria-disabled', 'true' );
		await page
			.getByRole( 'checkbox', {
				name: 'Show these names on the public marketing assets page',
			} )
			.check();
		await create.click();
		await expect( notice( page, 'Created Instagram post.' ) ).toBeVisible();
		await expect( page.getByText( `Team: ${ memberName }` ) ).toBeVisible();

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
		await page.getByRole( 'button', { name: 'Add asset' } ).click();
		await page
			.getByRole( 'textbox', { name: 'Use case' } )
			.fill( 'Newsletter' );
		const format = page.getByRole( 'combobox', { name: 'Text format' } );
		await expect( format ).toHaveValue( 'plain' );
		await format.selectOption( 'html' );
		await page
			.getByRole( 'textbox', { name: 'Text (HTML source)' } )
			.fill( source );
		await page.getByRole( 'button', { name: 'Create asset' } ).click();
		await expect( notice( page, 'Created Newsletter.' ) ).toBeVisible();
		await expect(
			page.locator( '.fair-events-marketing-text-preview' )
		).toHaveText( sanitized );

		await page.reload();
		await page.getByRole( 'button', { name: 'Edit Newsletter' } ).click();
		await expect(
			page.getByRole( 'combobox', { name: 'Text format' } )
		).toHaveValue( 'html' );
		await expect(
			page.getByRole( 'textbox', { name: 'Text (HTML source)' } )
		).toHaveValue( sanitized );
		await page.getByRole( 'button', { name: 'Cancel' } ).click();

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
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ svgEventDateId }/marketing-assets`,
			method: 'POST',
			data: { label: 'Poster', text: 'See you there' },
		} );

		await page.goto( manageUrl( svgEventDateId ) );
		await page.getByRole( 'button', { name: 'Edit Poster' } ).click();
		const input = page.getByTestId( 'fair-events-marketing-source-file' );
		await input.setInputFiles(
			svgFile(
				`${ imageName }-svg-a.svg`,
				'<rect width="10" height="10"/>'
			)
		);
		await expect(
			page.getByText( `${ imageName }-svg-a.svg` )
		).toBeVisible();
		await page.getByRole( 'button', { name: 'Save asset' } ).click();
		await expect( notice( page, 'Saved Poster.' ) ).toBeVisible();

		// Reopened after a reload, the source can be downloaded.
		await page.reload();
		await expect(
			page.getByText( `SVG source: ${ imageName }-svg-a.svg` )
		).toBeVisible();
		await page.getByRole( 'button', { name: 'Edit Poster' } ).click();
		const download = page.getByRole( 'link', {
			name: 'Download SVG source',
		} );
		const href = await download.getAttribute( 'href' );
		const file = await page.request.get( href );
		expect( file.status() ).toBe( 200 );
		expect( await file.text() ).toContain( '<rect' );

		// An unsafe SVG is refused and the saved source stays.
		await input.setInputFiles(
			svgFile( 'unsafe.svg', '<script>alert(1)</script>' )
		);
		await expect(
			page.getByRole( 'alert' ).filter( { hasText: 'contains scripts' } )
		).toBeVisible();
		await expect( download ).toHaveAttribute( 'href', href );

		// Replace.
		await input.setInputFiles(
			svgFile( `${ imageName }-svg-b.svg`, '<circle r="4"/>' )
		);
		await expect(
			page.getByText( `${ imageName }-svg-b.svg` )
		).toBeVisible();
		await page.getByRole( 'button', { name: 'Save asset' } ).click();
		await expect( notice( page, 'Saved Poster.' ) ).toBeVisible();
		await expect(
			page.getByText( `SVG source: ${ imageName }-svg-b.svg` )
		).toBeVisible();

		// The public page never offers the source.
		const publicBody = await (
			await page.request.get(
				`/wp-json/fair-events/v1/marketing-assets/${ svgEventDateId }`
			)
		).text();
		expect( publicBody ).not.toContain( `${ imageName }-svg-b` );

		// Remove.
		await page.getByRole( 'button', { name: 'Edit Poster' } ).click();
		await page.getByRole( 'button', { name: 'Remove SVG source' } ).click();
		await page.getByRole( 'button', { name: 'Save asset' } ).click();
		await expect( notice( page, 'Saved Poster.' ) ).toBeVisible();
		await page.reload();
		await expect( page.getByText( /SVG source:/ ) ).toHaveCount( 0 );
	} );

	test( 'save image versions with paired SVG sources and retry a failed item', async ( {
		page,
	} ) => {
		const label = 'Poster versions';
		const svgFile = ( name ) => ( {
			name,
			mimeType: 'image/svg+xml',
			buffer: Buffer.from(
				'<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
			),
		} );
		const listOf = ( id, query = '' ) =>
			apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ id }/marketing-assets${ query }`,
			} );

		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-events-manage-event' );
		const createDate = async ( title, date ) =>
			(
				await apiFetch( page, {
					path: '/fair-events/v1/event-dates',
					method: 'POST',
					data: { title, start_date: date, end_date: date },
				} )
			).id;
		versionsEventDateId = await createDate(
			`Marketing versions ${ suffix }`,
			'2035-07-05'
		);
		otherVersionsEventDateId = await createDate(
			`Marketing versions other ${ suffix }`,
			'2035-07-06'
		);

		// The selected date already has a raster-only asset; the other date
		// has one under the same use case.
		const original = await page.evaluate(
			async ( { bytes, name } ) => {
				const body = new window.FormData();
				body.append(
					'file',
					new window.File( [ new Uint8Array( bytes ) ], name, {
						type: 'image/png',
					} )
				);
				return window.wp.apiFetch( {
					path: '/wp/v2/media',
					method: 'POST',
					body,
				} );
			},
			{ bytes: [ ...png( 40, 40 ) ], name: `${ imageName }-original.png` }
		);
		const originalAsset = await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ versionsEventDateId }/marketing-assets`,
			method: 'POST',
			data: { label: 'Story', attachment_id: original.id },
		} );
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ otherVersionsEventDateId }/marketing-assets`,
			method: 'POST',
			data: { label, text: 'Other date' },
		} );

		await page.goto( manageUrl( versionsEventDateId ) );
		await page
			.getByRole( 'button', { name: 'Add image versions' } )
			.click();
		await expect(
			page.getByText( `Event date: Marketing versions ${ suffix }`, {
				exact: false,
			} )
		).toBeVisible();
		await page.getByRole( 'textbox', { name: 'Use case' } ).fill( label );

		// Choose a PNG and a JPEG in one Media Library visit.
		await page
			.getByRole( 'button', { name: 'Choose or upload images' } )
			.click();
		const modal = page.locator( '.media-modal:visible' );
		await expect( modal ).toBeVisible();
		await modal.locator( 'input[type="file"]' ).setInputFiles( [
			{
				name: `${ imageName }-version-png.png`,
				mimeType: 'image/png',
				buffer: png( 120, 60, [ 30, 160, 90 ] ),
			},
			{
				name: `${ imageName }-version-jpeg.jpg`,
				mimeType: 'image/jpeg',
				buffer: jpeg(),
			},
		] );
		await expect(
			modal.locator( '.attachments .attachment.selected:not(.uploading)' )
		).toHaveCount( 2, { timeout: 30000 } );
		await modal.locator( '.media-button-select' ).click();
		await expect( page.getByText( '2 images selected' ) ).toBeVisible();

		// Pair a distinct SVG with each image.
		const row = ( format ) =>
			page.getByRole( 'listitem', {
				name: new RegExp( `${ imageName }-version-${ format }\\.` ),
			} );
		for ( const format of [ 'png', 'jpeg' ] ) {
			await row( format )
				.getByTestId( 'fair-events-marketing-version-source-file' )
				.setInputFiles(
					svgFile( `${ imageName }-version-${ format }-svg.svg` )
				);
			await expect(
				row( format ).getByText(
					`SVG source: ${ imageName }-version-${ format }-svg.svg`
				)
			).toBeVisible();
		}

		// The second create is saved, but its answer never arrives.
		let creates = 0;
		const createUrl = new RegExp(
			`event-dates/${ versionsEventDateId }/marketing-assets(\\?|&|$)`
		);
		await page.route(
			( url ) => createUrl.test( decodeURIComponent( url.toString() ) ),
			async ( route ) => {
				if ( route.request().method() !== 'POST' ) {
					return route.continue();
				}
				creates++;
				if ( 2 === creates ) {
					await route.fetch();
					return route.abort( 'failed' );
				}
				return route.continue();
			}
		);
		await page
			.getByRole( 'button', { name: 'Save 2 image versions' } )
			.click();
		await expect(
			page
				.locator( '.components-notice__content' )
				.getByText( 'Saved 1 of 2 image versions.', { exact: false } )
		).toBeVisible();
		await expect( row( 'png' ) ).toHaveCount( 0 );
		await expect(
			row( 'jpeg' ).getByText(
				`SVG source: ${ imageName }-version-jpeg-svg.svg`
			)
		).toBeVisible();
		await expect(
			row( 'jpeg' ).getByText( 'it may already be saved', {
				exact: false,
			} )
		).toBeVisible();
		await expect(
			row( 'jpeg' ).getByRole( 'button', { name: /^Remove SVG source/ } )
		).toBeDisabled();
		await expect(
			page.getByRole( 'textbox', { name: 'Use case' } )
		).toBeDisabled();
		await page.unroute( ( url ) =>
			createUrl.test( decodeURIComponent( url.toString() ) )
		);

		// Saving again replays the same request: no duplicate.
		await page
			.getByRole( 'button', { name: 'Save 1 image version' } )
			.click();
		await expect(
			notice( page, `Saved 1 image version as “${ label }”.` )
		).toBeVisible();
		const saved = ( await listOf( versionsEventDateId ) ).items.filter(
			( asset ) => asset.label === label
		);
		expect( saved ).toHaveLength( 2 );
		expect( new Set( saved.map( ( asset ) => asset.id ) ).size ).toBe( 2 );
		for ( const asset of saved ) {
			const format =
				'image/png' === asset.image.mime_type ? 'png' : 'jpeg';
			expect( asset.image.title ).toBe(
				`${ imageName }-version-${ format }`
			);
			expect( asset.source.filename ).toBe(
				`${ imageName }-version-${ format }-svg.svg`
			);
		}

		// After a reload, the use case filter lists the versions together,
		// each with its own source and edit action.
		await page.reload();
		await page
			.getByRole( 'combobox', { name: 'Filter by use case' } )
			.selectOption( label );
		const cards = page.locator( '.fair-events-marketing-card' );
		await expect( cards ).toHaveCount( 2 );
		for ( const format of [ 'png', 'jpeg' ] ) {
			await expect(
				page.getByText(
					`SVG source: ${ imageName }-version-${ format }-svg.svg`
				)
			).toBeVisible();
		}
		await expect(
			page.getByRole( 'button', { name: `Edit ${ label }` } )
		).toHaveCount( 2 );
		await page
			.getByRole( 'button', { name: `Edit ${ label }` } )
			.first()
			.click();
		await page
			.getByRole( 'textbox', { name: 'Text', exact: true } )
			.fill( 'A' );
		await page.getByRole( 'button', { name: 'Save asset' } ).click();
		await expect( notice( page, `Saved ${ label }.` ) ).toBeVisible();

		// The older asset is still editable on its own.
		await page
			.getByRole( 'combobox', { name: 'Filter by use case' } )
			.selectOption( '' );
		await page.getByRole( 'button', { name: 'Edit Story' } ).click();
		await page
			.getByRole( 'textbox', { name: 'Text', exact: true } )
			.fill( 'Story caption' );
		await page.getByRole( 'button', { name: 'Save asset' } ).click();
		await expect( notice( page, 'Saved Story.' ) ).toBeVisible();
		const stored = ( await listOf( versionsEventDateId ) ).items;
		expect( stored ).toHaveLength( 3 );
		const story = stored.find( ( asset ) => asset.id === originalAsset.id );
		expect( story.text ).toBe( 'Story caption' );
		expect( story.attachment_id ).toBe( original.id );
		expect( story.source ).toBeNull();

		// The other date keeps its one asset.
		const other = await listOf( otherVersionsEventDateId );
		expect( other.total ).toBe( 1 );
		expect( other.items[ 0 ].text ).toBe( 'Other date' );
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
			await page.getByRole( 'button', { name: 'Add asset' } ).click();
			await page.getByLabel( 'Use case' ).fill( 'Dated poster' );
			await page
				.getByLabel( 'Text', { exact: true } )
				.fill( 'Come along' );
			await page
				.getByRole( 'textbox', { name: 'From', exact: true } )
				.fill( '2035-03-01' );
			await page
				.getByRole( 'textbox', { name: 'To', exact: true } )
				.fill( '2035-02-28' );
			await expect(
				page
					.getByText(
						'The last day to use the asset cannot be before the first day.'
					)
					.first()
			).toBeVisible();
			await expect(
				page.getByRole( 'button', { name: 'Create asset' } )
			).toHaveAttribute( 'aria-disabled', 'true' );
			await expect(
				page.getByRole( 'textbox', { name: 'To', exact: true } )
			).toHaveValue( '2035-02-28' );

			await page
				.getByRole( 'textbox', { name: 'To', exact: true } )
				.fill( '2035-03-31' );
			await page.getByRole( 'button', { name: 'Create asset' } ).click();
			await expect(
				notice( page, 'Created Dated poster.' )
			).toBeVisible();

			// Exact days after a reload, on the card and in the editor.
			await page.reload();
			const times = page.locator( '.fair-events-marketing-dates time' );
			await expect( times ).toHaveCount( 2 );
			await expect( times.nth( 0 ) ).toHaveAttribute(
				'datetime',
				'2035-03-01'
			);
			await expect( times.nth( 1 ) ).toHaveAttribute(
				'datetime',
				'2035-03-31'
			);
			await page
				.getByRole( 'button', { name: 'Edit Dated poster' } )
				.click();
			await expect(
				page.getByRole( 'textbox', { name: 'From', exact: true } )
			).toHaveValue( '2035-03-01' );
			await expect(
				page.getByRole( 'textbox', { name: 'To', exact: true } )
			).toHaveValue( '2035-03-31' );

			// The public page shows the same days.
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

			// Clear To only, then From.
			await page
				.getByRole( 'textbox', { name: 'To', exact: true } )
				.fill( '' );
			await page.getByRole( 'button', { name: 'Save asset' } ).click();
			await expect( notice( page, 'Saved Dated poster.' ) ).toBeVisible();
			await page.reload();
			await expect( times ).toHaveCount( 1 );
			await expect( times.first() ).toHaveAttribute(
				'datetime',
				'2035-03-01'
			);
			await page
				.getByRole( 'button', { name: 'Edit Dated poster' } )
				.click();
			await page
				.getByRole( 'textbox', { name: 'From', exact: true } )
				.fill( '' );
			await page.getByRole( 'button', { name: 'Save asset' } ).click();
			await expect( notice( page, 'Saved Dated poster.' ) ).toBeVisible();
			await page.reload();
			await expect( times ).toHaveCount( 0 );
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
				page.getByRole( 'tab', { name: 'Event Details' } )
			).toBeVisible();
			await expect(
				page.getByRole( 'tab', { name: 'Marketing' } )
			).toHaveCount( 0 );
		} finally {
			setExperimentalFeature( 'marketing-assets', true );
		}
	} );
} );
