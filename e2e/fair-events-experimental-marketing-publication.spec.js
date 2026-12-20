/**
 * Recording where and when a marketing item was published (#2746).
 *
 * An organizer attaches a Ready to publish item to a task for a team
 * member's Instagram story. The assignee signs in, downloads the image,
 * copies the text and records the story; the task is done, also after a
 * reload, and the rest of the marketing work stays closed to them. The
 * organizer sees the item as published, records WhatsApp Status as well, and
 * approves revision 2: the item is unpublished again while the history keeps
 * revision 1's words. Removing the assignee's record from the history
 * reopens the task. A task with instructions only is marked as done by hand.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-marketing-publication.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { png } from './support/png.js';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { apiFetch } from './support/wp-admin.js';
import { setExperimentalFeature } from './support/experimental-features.js';

const PASSWORD = 'Test-password-2746!';
const BUNDLES = [ 'marketing-assets', 'team-members', 'marketing-tasks' ];
const HISTORY =
	'/wp-admin/admin.php?page=fair-events-marketing&view=publications';
const TASKS = '/wp-admin/admin.php?page=fair-events-marketing-tasks';
const WORDS = 'Early bird tickets end on Friday!';

// The notice itself; WordPress also repeats it in a screen-reader live region.
const notice = ( page, text ) =>
	page.locator( '.components-notice__content', { hasText: text } );

test.describe( 'Marketing publications', () => {
	test.describe.configure( { mode: 'serial' } );

	const suffix = `${ Date.now() }`;
	const label = `Early bird story ${ suffix }`;
	const login = `publisher-${ suffix }`;
	const previous = {};
	let userId;
	let memberId;
	let eventDateId;
	let imageId;

	test.beforeAll( () => {
		for ( const bundle of BUNDLES ) {
			previous[ bundle ] = setExperimentalFeature( bundle, true );
		}
		userId = Number(
			wpCli(
				`user create ${ login } ${ login }@example.com --role=subscriber --user_pass=${ PASSWORD } --porcelain`
			).trim()
		);
	} );

	test.afterAll( () => {
		// By name, so rows of a failed attempt go too.
		wpCli(
			`eval 'global $wpdb; foreach ( array( "fair_events_marketing_tasks" => "title", "fair_events_marketing_publication_records" => "item_label" ) as $table => $column ) { $wpdb->query( $wpdb->prepare( "DELETE FROM %i WHERE %i LIKE %s", $wpdb->prefix . $table, $column, "%% ${ suffix }" ) ); }'`,
			{ allowFailure: true }
		);
		if ( eventDateId ) {
			wpCli(
				`eval 'FairEvents\\Models\\EventDates::delete_by_id( ${ Number(
					eventDateId
				) } );'`,
				{ allowFailure: true }
			);
		}
		if ( imageId ) {
			wpCli( `post delete ${ Number( imageId ) } --force`, {
				allowFailure: true,
			} );
		}
		if ( memberId ) {
			wpCli(
				`eval 'global $wpdb; $wpdb->delete( $wpdb->prefix . "fair_events_team_members", array( "id" => ${ Number(
					memberId
				) } ) );'`,
				{ allowFailure: true }
			);
		}
		wpCli( `user delete ${ userId } --yes`, { allowFailure: true } );
		for ( const bundle of BUNDLES ) {
			setExperimentalFeature( bundle, previous[ bundle ] );
		}
	} );

	test( 'an assignee publishes an item and completes the task; a newer version needs publishing again', async ( {
		page,
		browser,
	} ) => {
		test.slow();
		await loginAsAdmin( page );
		await page.goto( TASKS );
		await page.waitForFunction( () => window.wp?.apiFetch );

		eventDateId = (
			await apiFetch( page, {
				path: '/fair-events/v1/event-dates',
				method: 'POST',
				data: {
					title: `Publication event ${ suffix }`,
					start_date: '2035-10-01',
					end_date: '2035-10-01',
				},
			} )
		).id;
		memberId = (
			await apiFetch( page, {
				path: '/fair-events/v1/team-members',
				method: 'POST',
				data: { name: 'Alma', surname: suffix, user_id: userId },
			} )
		).id;
		imageId = await page.evaluate( async ( data ) => {
			const form = new FormData();
			const bytes = Uint8Array.from( atob( data ), ( c ) =>
				c.charCodeAt( 0 )
			);
			form.append(
				'file',
				new File( [ bytes ], 'early-bird.png', { type: 'image/png' } )
			);
			const saved = await window.wp.apiFetch( {
				path: '/wp/v2/media',
				method: 'POST',
				body: form,
			} );
			return saved.id;
		}, png( 40, 30 ).toString( 'base64' ) );
		const base = `/fair-events/v1/event-dates/${ eventDateId }/marketing-deliverables`;
		const files = [ { role: 'image', attachment_id: imageId } ];
		const item = await apiFetch( page, {
			path: base,
			method: 'POST',
			data: { kind: 'image', label, text: WORDS, media: files },
		} );
		const approve = ( revisionId ) =>
			apiFetch( page, {
				path: `${ base }/${ item.id }/publication`,
				method: 'PUT',
				data: { revision_id: revisionId },
			} );
		await approve( item.alternatives[ 0 ].revisions[ 0 ].id );

		// The organizer gives the story to the team member.
		const title = `Post the story ${ suffix }`;
		const due = wpCli(
			`eval 'echo wp_date( "Y-m-d", time() + DAY_IN_SECONDS );'`
		).trim();
		await page.reload();
		await page.getByRole( 'button', { name: 'Add task' } ).click();
		await page.getByLabel( 'Title (required)' ).fill( title );
		await page.getByLabel( 'Due date (required)' ).fill( due );
		await page
			.getByLabel( 'Assigned to (required)' )
			.selectOption( { label: `Alma ${ suffix }` } );
		await page
			.getByLabel( 'Instructions (required)' )
			.fill( 'Post the story and tag the venue.' );
		const picker = page.getByRole( 'combobox', {
			name: 'Ready to publish item',
		} );
		await expect( picker ).toBeEnabled();
		await picker.fill( label );
		await page.getByRole( 'option', { name: label } ).click();
		await page
			.getByLabel( 'Publish on' )
			.selectOption( { label: 'Instagram story' } );
		await page.getByRole( 'button', { name: 'Add task' } ).click();
		await expect( notice( page, 'Task added.' ) ).toBeVisible();
		const tasks = await apiFetch( page, {
			path: '/fair-events/v1/marketing-tasks',
		} );
		const taskId = tasks.find( ( task ) => task.title === title ).id;

		const context = await browser.newContext();
		await context.grantPermissions( [
			'clipboard-read',
			'clipboard-write',
		] );
		const mine = await context.newPage();
		try {
			await mine.goto( `/?fair_marketing_tasks=${ taskId }` );
			await mine.locator( '#user_login' ).fill( login );
			await mine.locator( '#user_pass' ).fill( PASSWORD );
			await mine.locator( '#wp-submit' ).click();

			// Everything needed to publish is on the task.
			await expect( mine.getByText( WORDS ) ).toBeVisible();
			const download = mine.waitForEvent( 'download' );
			await mine.getByRole( 'link', { name: 'Download: Image' } ).click();
			expect( ( await download ).suggestedFilename() ).toMatch(
				/^early-bird.*\.png$/
			);
			await mine.getByRole( 'button', { name: 'Copy text' } ).click();
			await expect( mine.getByText( 'Copied.' ) ).toBeVisible();
			expect(
				await mine.evaluate( () => navigator.clipboard.readText() )
			).toBe( WORDS );

			await mine.setViewportSize( { width: 375, height: 812 } );
			await expect( mine.getByLabel( 'Published on' ) ).toHaveValue(
				'instagram-story'
			);
			await mine
				.getByLabel( 'Link to the post (optional)' )
				.fill( 'https://example.com/story' );
			expect(
				await mine.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						window.innerWidth
				)
			).toBe( true );
			await mine
				.getByRole( 'button', { name: 'Record publication' } )
				.click();
			await expect(
				mine.getByText( 'Publication recorded. This task is done.' )
			).toBeVisible();

			await mine.reload();
			await expect(
				mine.getByText( /^Instagram story on .+, by Alma/ )
			).toBeVisible();
			await expect(
				mine.getByRole( 'button', { name: 'Record publication' } )
			).toHaveCount( 0 );

			// The production work behind the item stays closed.
			await mine.goto( HISTORY );
			await expect( mine.getByText( label ) ).toHaveCount( 0 );
		} finally {
			await context.close();
		}

		// The organizer adds a second channel.
		const tab = `/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ eventDateId }&tab=marketing-assets`;
		const card = page.locator( `#fair-events-ready-${ item.id }` );
		await page.goto( tab );
		await expect(
			card.getByText( /^Published: Instagram story on/ )
		).toBeVisible();
		await card
			.getByRole( 'button', { name: 'Record publication' } )
			.click();
		const dialog = page.getByRole( 'dialog' );
		await dialog
			.getByLabel( 'Published on (required)' )
			.selectOption( { label: 'WhatsApp Status' } );
		await dialog
			.getByRole( 'button', { name: 'Record publication' } )
			.click();
		await expect( dialog ).toHaveCount( 0 );
		await page.reload();
		await expect(
			card.getByText( /^Published: .*Instagram story on/ )
		).toContainText( 'WhatsApp Status on' );
		await expect( page.getByText( 'not published yet' ) ).toHaveCount( 0 );

		// Revision 2 changes nothing until it is approved.
		const alternative = item.alternatives[ 0 ].id;
		const revised = await apiFetch( page, {
			path: `${ base }/${ item.id }/alternatives/${ alternative }/revisions`,
			method: 'POST',
			data: { text: 'Last call for early birds', media: files },
		} );
		await page.reload();
		await expect( card.getByText( /^Published: / ) ).toBeVisible();
		await approve( revised.alternatives[ 0 ].revisions[ 1 ].id );
		await page.reload();
		await expect(
			page.getByText(
				'0 in Production · 1 ready to publish · 1 not published yet'
			)
		).toBeVisible();

		// The history keeps what was published; removing the task's record
		// reopens the task.
		await page.goto( HISTORY );
		const row = page
			.getByRole( 'row' )
			.filter( { hasText: label } )
			.filter( { hasText: 'Instagram story' } );
		await row.getByText( 'Published version (revision 1)' ).click();
		await expect( row.getByText( WORDS ) ).toBeVisible();
		await row.getByRole( 'button', { name: /^More actions for/ } ).click();
		await page.getByRole( 'menuitem', { name: 'Remove' } ).click();
		await expect( page.getByRole( 'dialog' ) ).toContainText( title );
		await page
			.getByRole( 'dialog' )
			.getByRole( 'button', { name: 'Remove record' } )
			.click();
		await expect( row ).toHaveCount( 0 );

		// The open task points at revision 1 until the organizer moves it.
		await page.goto( TASKS );
		const taskRow = page.getByRole( 'row' ).filter( { hasText: title } );
		await expect( taskRow ).toContainText(
			'To do – newer version approved'
		);
		await taskRow.getByRole( 'button', { name: /^Edit/ } ).click();
		await page
			.getByRole( 'button', { name: 'Use the newest approved version' } )
			.click();
		await page.getByRole( 'button', { name: 'Save task' } ).click();
		await expect( notice( page, 'Task saved.' ) ).toBeVisible();
		await expect(
			page.getByText( 'A newer version of this item was approved.' )
		).toHaveCount( 0 );
	} );

	test( 'a task with instructions only is marked as done and stays done', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( TASKS );
		const title = `Ask the venue ${ suffix }`;
		await apiFetch( page, {
			path: '/fair-events/v1/marketing-tasks',
			method: 'POST',
			data: {
				title,
				instructions: 'Ask them to share the event.',
				due_date: '2035-09-01',
				member_id: memberId,
			},
		} );
		await page.reload();
		const row = page.getByRole( 'row' ).filter( { hasText: title } );
		await expect( row ).toContainText( 'To do' );
		await row.getByRole( 'button', { name: /^Edit/ } ).click();
		await page.getByRole( 'button', { name: 'Mark as done' } ).click();
		await expect( notice( page, 'Task marked as done.' ) ).toBeVisible();
		await page.reload();
		await expect( row ).toContainText( 'Done' );
	} );
} );
