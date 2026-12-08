/**
 * Group block event links (#2507).
 *
 * In an event article with Marketing assets on, an editor links Groups,
 * nested ones included, to the event's schedule items and team members:
 * link, change, clear, duplicate, paste, save and reopen. Each target is
 * linked from one Group per article; a copy loses its link and the original
 * keeps it. A second article of the same event can link the same target,
 * an Editor can use the picker, and a recurring event's secondary article
 * offers its series' schedule.
 *
 * Gating: no controls on an unrelated post or with the bundle off, and links
 * saved meanwhile survive; with Team Members off, schedule choices stay and
 * a team link can be cleared. Removed targets show as unavailable and can be
 * repaired without touching the Group's content. The public page carries no
 * indicator or editor asset.
 *
 * Public team association (#2552): off for links saved without it, kept
 * through save and reopen, and cleared whenever the Group is relinked.
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-group-event-link.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { runScript, loginAsAdmin } from './support/wp-cli.js';
import { setExperimentalFeature } from './support/experimental-features.js';

const ATTRIBUTE = 'fairEventsExperimentalEventLink';

const fixture = ( action, args = '' ) =>
	runScript(
		'group-event-link-fixture.php',
		'E2E_GROUP_LINK',
		`${ action } ${ args }`
	);

async function openEditor( page, postId ) {
	await page.goto( `/wp-admin/post.php?post=${ postId }&action=edit` );
	await page.waitForFunction(
		( id ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId() ===
				id &&
			window.wp.data.select( 'core/block-editor' ).getBlocks().length > 0,
		postId
	);
	await page.evaluate( () => {
		window.wp.data
			.dispatch( 'core/preferences' )
			.set( 'core/edit-post', 'welcomeGuide', false );
	} );
	// The guide hides the sidebar from role queries when it opens anyway.
	const guide = page.getByRole( 'dialog', { name: /Welcome to the editor/ } );
	if ( await guide.isVisible() ) {
		await guide.getByRole( 'button', { name: 'Close' } ).click();
	}
}

/** Groups in document order, nested included: `{ clientId, link, text }`. */
function groups( page ) {
	return page.evaluate( ( attr ) => {
		const out = [];
		const visit = ( blocks ) => {
			for ( const block of blocks ) {
				if ( block.name === 'core/group' ) {
					out.push( {
						clientId: block.clientId,
						link: block.attributes[ attr ] || null,
						text: block.innerBlocks
							.filter(
								( inner ) => inner.name === 'core/paragraph'
							)
							.map( ( inner ) =>
								String( inner.attributes.content )
							)
							.join( ' ' ),
					} );
				}
				visit( block.innerBlocks );
			}
		};
		visit( window.wp.data.select( 'core/block-editor' ).getBlocks() );
		return out;
	}, ATTRIBUTE );
}

async function selectGroup( page, index ) {
	const list = await groups( page );
	await page.evaluate( ( clientId ) => {
		const { dispatch } = window.wp.data;
		dispatch( 'core/block-editor' ).selectBlock( clientId );
		dispatch( 'core/edit-post' ).openGeneralSidebar( 'edit-post/block' );
	}, list[ index ].clientId );
	// The block inspector shows the selected Group.
	await expect(
		page.locator( '.block-editor-block-inspector .block-editor-block-card' )
	).toContainText( 'Group' );
	return list[ index ];
}

const picker = ( page ) => page.getByRole( 'combobox', { name: 'Linked to' } );

async function optionLabels( page ) {
	await expect( picker( page ) ).toBeVisible();
	return picker( page )
		.locator( 'option:not([value=""]):not([value="unavailable"])' )
		.allTextContents();
}

/** The editor canvas, iframed or not. */
async function canvas( page ) {
	return ( await page.locator( 'iframe[name="editor-canvas"]' ).count() )
		? page.frameLocator( 'iframe[name="editor-canvas"]' )
		: page;
}

async function indicators( page ) {
	const root = await canvas( page );
	return root
		.locator( '[data-fair-event-link]' )
		.evaluateAll( ( nodes ) =>
			nodes.map( ( node ) => node.getAttribute( 'data-fair-event-link' ) )
		);
}

async function save( page ) {
	await page.getByRole( 'button', { name: 'Save', exact: true } ).click();
	await page.waitForFunction( () => {
		const editor = window.wp.data.select( 'core/editor' );
		return (
			! editor.isSavingPost() &&
			! editor.isEditedPostDirty() &&
			editor.didPostSaveRequestSucceed()
		);
	} );
}

async function loginAs( page, login, password ) {
	await page.goto( '/wp-login.php' );
	await page.locator( '#user_login' ).fill( login );
	await page.locator( '#user_pass' ).fill( password );
	await page.locator( '#wp-submit' ).click();
	await page.waitForSelector( '#wpadminbar' );
}

test.describe( 'Group block event links', () => {
	test.describe.configure( { mode: 'serial' } );

	let previous;
	let previousTeam;
	let seed;

	test.beforeAll( () => {
		previous = setExperimentalFeature( 'marketing-assets', true );
		previousTeam = setExperimentalFeature( 'team-members', true );
		seed = fixture( 'seed', `${ Date.now() }` );
	} );

	test.afterAll( () => {
		setExperimentalFeature( 'marketing-assets', previous );
		setExperimentalFeature( 'team-members', previousTeam );
		if ( seed ) {
			fixture( 'cleanup', `'${ JSON.stringify( seed ) }'` );
		}
	} );

	test( 'link, change, clear, duplicate, save and reopen', async ( {
		page,
		browser,
	} ) => {
		const [ , evening ] = seed.scheduleItemIds;
		await loginAsAdmin( page );
		await openEditor( page, seed.eventId );

		// Link the first Group; the canvas names its target.
		await selectGroup( page, 0 );
		expect( await optionLabels( page ) ).toEqual( [
			'Opening workshop',
			'Evening social',
			seed.memberName,
		] );
		await picker( page ).selectOption( { label: 'Opening workshop' } );
		await expect
			.poll( () => indicators( page ) )
			.toEqual( [ 'Event link: Opening workshop' ] );

		// A nested Group can't take the claimed item, but can take a member.
		await selectGroup( page, 2 );
		expect( await optionLabels( page ) ).toEqual( [
			'Evening social',
			seed.memberName,
		] );
		await picker( page ).selectOption( { label: seed.memberName } );

		// Change the first link: the old item is free again at once.
		await selectGroup( page, 0 );
		await picker( page ).selectOption( { label: 'Evening social' } );
		await selectGroup( page, 1 );
		expect( await optionLabels( page ) ).toEqual( [ 'Opening workshop' ] );

		// Clear and relink.
		await selectGroup( page, 0 );
		await page.getByRole( 'button', { name: 'Remove link' } ).click();
		await expect( picker( page ) ).toHaveValue( '' );
		await selectGroup( page, 1 );
		expect( await optionLabels( page ) ).toEqual( [
			'Opening workshop',
			'Evening social',
		] );
		await selectGroup( page, 0 );
		await picker( page ).selectOption( { label: 'Evening social' } );

		// Duplicate through the block toolbar: the copy keeps its content
		// but not the link.
		await page
			.getByRole( 'toolbar', { name: 'Block tools' } )
			.getByRole( 'button', { name: 'Options' } )
			.click();
		await page.getByRole( 'menuitem', { name: /Duplicate/ } ).click();
		let list = await groups( page );
		expect( list.map( ( group ) => group.text ) ).toEqual( [
			'Opening section',
			'Opening section',
			'Teacher section',
			'Nested section',
		] );
		expect( list[ 0 ].link ).toMatchObject( {
			type: 'schedule',
			id: evening,
		} );
		await expect
			.poll( async () => ( await groups( page ) )[ 1 ].link )
			.toBeNull();

		// A copy pasted before the original loses the link too.
		await page.evaluate( ( clientId ) => {
			const { select, dispatch } = window.wp.data;
			const original = select( 'core/block-editor' ).getBlock( clientId );
			dispatch( 'core/block-editor' ).insertBlocks(
				window.wp.blocks.cloneBlock( original ),
				0
			);
		}, list[ 0 ].clientId );
		await expect
			.poll( async () =>
				( await groups( page ) ).map(
					( group ) => group.link?.id ?? null
				)
			)
			.toEqual( [ null, evening, null, null, seed.memberId ] );

		await save( page );

		// Reopen: links and indicators persist.
		await openEditor( page, seed.eventId );
		list = await groups( page );
		expect( list.map( ( group ) => group.link?.id ?? null ) ).toEqual( [
			null,
			evening,
			null,
			null,
			seed.memberId,
		] );
		await expect
			.poll( () => indicators( page ) )
			.toEqual( [
				'Event link: Evening social',
				`Event link: ${ seed.memberName }`,
			] );

		const { content } = fixture( 'content', `${ seed.eventId }` );
		expect( content.split( `"${ ATTRIBUTE }"` ).length - 1 ).toBe( 2 );
		expect( content ).toContain(
			`<div class="wp-block-group"><!-- wp:paragraph -->\n<p>Opening section</p>`
		);

		// The public page carries no indicator and no editor asset.
		const visitor = await browser.newContext();
		try {
			const pub = await visitor.newPage();
			const response = await pub.goto( `/?p=${ seed.eventId }` );
			const html = await response.text();
			expect( html ).toContain( 'Opening section' );
			expect( html ).not.toContain( 'data-fair-event-link' );
			expect( html ).not.toContain( 'group-event-link' );
			expect( html ).not.toContain( ATTRIBUTE );
		} finally {
			await visitor.close();
		}
	} );

	test( 'public team association: off by default, saved, reset on relink', async ( {
		page,
	} ) => {
		// The nested Group links the member since the previous test,
		// saved without the permission (#2552).
		await loginAsAdmin( page );
		await openEditor( page, seed.eventId );
		const toggle = page.getByRole( 'checkbox', {
			name: 'Show this link in public campaign facts',
		} );

		await selectGroup( page, 4 );
		await expect( picker( page ) ).toHaveValue( `team:${ seed.memberId }` );
		await expect( toggle ).not.toBeChecked();
		await toggle.click();
		await expect( toggle ).toBeChecked();
		await save( page );

		await openEditor( page, seed.eventId );
		await selectGroup( page, 4 );
		await expect( toggle ).toBeChecked();
		expect( fixture( 'content', `${ seed.eventId }` ).content ).toContain(
			'"publicAssociation":true'
		);

		// Another target never inherits the permission, nor does the
		// member when linked again.
		await picker( page ).selectOption( { label: 'Opening workshop' } );
		await expect( toggle ).toHaveCount( 0 );
		await picker( page ).selectOption( { label: seed.memberName } );
		await expect( toggle ).not.toBeChecked();
		await save( page );
		expect(
			fixture( 'content', `${ seed.eventId }` ).content
		).not.toContain( 'publicAssociation' );
	} );

	test( 'other articles, an Editor and a recurring event', async ( {
		browser,
	} ) => {
		const context = await browser.newContext();
		const page = await context.newPage();
		try {
			await loginAs( page, seed.editorLogin, seed.editorPassword );

			// The second article of the event can link the same item.
			await openEditor( page, seed.secondPostId );
			await selectGroup( page, 0 );
			expect( await optionLabels( page ) ).toEqual( [
				'Opening workshop',
				'Evening social',
				seed.memberName,
			] );
			await picker( page ).selectOption( { label: 'Evening social' } );
			await save( page );

			// A secondary article of one occurrence offers the series' schedule.
			await openEditor( page, seed.seriesPostId );
			await selectGroup( page, 0 );
			expect( await optionLabels( page ) ).toEqual( [ 'Series class' ] );
		} finally {
			await context.close();
			fixture(
				'unlock',
				`${ seed.secondPostId } ${ seed.seriesPostId }`
			);
		}
	} );

	test( 'gating by post and feature flags', async ( { page } ) => {
		await loginAsAdmin( page );

		// An unrelated post has no Event link panel.
		await openEditor( page, seed.unrelatedPostId );
		await selectGroup( page, 0 );
		await expect(
			page.getByRole( 'button', { name: 'Event link' } )
		).toHaveCount( 0 );

		// With the bundle off: no controls, and editing keeps the link.
		setExperimentalFeature( 'marketing-assets', false );
		try {
			await openEditor( page, seed.secondPostId );
			await selectGroup( page, 0 );
			await expect(
				page.getByRole( 'button', { name: 'Event link' } )
			).toHaveCount( 0 );
			expect( await indicators( page ) ).toEqual( [] );
			await page.evaluate( () => {
				const { dispatch, select } = window.wp.data;
				const title =
					select( 'core/editor' ).getEditedPostAttribute( 'title' );
				dispatch( 'core/editor' ).editPost( {
					title: `${ title } (edited)`,
				} );
			} );
			await save( page );
		} finally {
			setExperimentalFeature( 'marketing-assets', true );
		}
		await openEditor( page, seed.secondPostId );
		expect( ( await groups( page ) )[ 0 ].link ).toMatchObject( {
			type: 'schedule',
			id: seed.scheduleItemIds[ 1 ],
		} );
		await expect
			.poll( () => indicators( page ) )
			.toEqual( [ 'Event link: Evening social' ] );

		// With Team Members off: schedule choices stay, the team link reads
		// as unavailable and can be cleared.
		setExperimentalFeature( 'team-members', false );
		try {
			await openEditor( page, seed.eventId );
			await expect
				.poll( () => indicators( page ) )
				.toEqual( [
					'Event link: Evening social',
					'Event link unavailable',
				] );
			await selectGroup( page, 4 );
			expect( await optionLabels( page ) ).toEqual( [
				'Opening workshop',
			] );
			await page.getByRole( 'button', { name: 'Remove link' } ).click();
			await expect
				.poll( () => indicators( page ) )
				.toEqual( [ 'Event link: Evening social' ] );
			expect( ( await groups( page ) )[ 4 ].text ).toBe(
				'Nested section'
			);
		} finally {
			setExperimentalFeature( 'team-members', true );
		}
	} );

	test( 'repair links to removed targets', async ( { page } ) => {
		const [ , evening ] = seed.scheduleItemIds;
		fixture( 'remove-schedule-item', `${ seed.eventDateId } ${ evening }` );
		fixture( 'unassign', `${ seed.eventDateId } ${ seed.memberId }` );

		await loginAsAdmin( page );
		await openEditor( page, seed.eventId );
		await expect
			.poll( () => indicators( page ) )
			.toEqual( [ 'Event link unavailable', 'Event link unavailable' ] );

		// Replace one stale link, clear the other; content stays.
		await selectGroup( page, 1 );
		await expect(
			page
				.locator( '.components-notice__content' )
				.getByText( 'is no longer part of this event', {
					exact: false,
				} )
		).toBeVisible();
		await picker( page ).selectOption( { label: 'Opening workshop' } );
		await selectGroup( page, 4 );
		expect( await optionLabels( page ) ).toEqual( [] );
		await page.getByRole( 'button', { name: 'Remove link' } ).click();
		await save( page );

		await openEditor( page, seed.eventId );
		const list = await groups( page );
		expect( list.map( ( group ) => group.link?.id ?? null ) ).toEqual( [
			null,
			seed.scheduleItemIds[ 0 ],
			null,
			null,
			null,
		] );
		expect( list.map( ( group ) => group.text ) ).toEqual( [
			'Opening section',
			'Opening section',
			'Opening section',
			'Teacher section',
			'Nested section',
		] );
		await expect
			.poll( () => indicators( page ) )
			.toEqual( [ 'Event link: Opening workshop' ] );
	} );
	test( 'schedule edits preserve the public description link', async ( {
		page,
	} ) => {
		// The Group linked to "Opening workshop" at the end of the previous
		// test keeps pointing at the same schedule item when an organizer
		// changes its title and times in the Schedule tab (#2700).
		const [ opening ] = seed.scheduleItemIds;
		await loginAsAdmin( page );
		await page.goto(
			`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ seed.eventDateId }&tab=schedule`
		);
		const card = page.locator( '.fair-events-schedule-entry' ).filter( {
			has: page.getByRole( 'heading', { name: 'Opening workshop' } ),
		} );
		await expect( card ).toBeVisible();
		await card
			.getByRole( 'textbox', { name: 'Title' } )
			.fill( 'Opening workshop, renamed' );
		await card.getByLabel( 'Start time' ).fill( '10:30' );
		await card.getByLabel( 'End time' ).fill( '12:30' );
		await page.getByRole( 'button', { name: 'Save schedule' } ).click();
		await expect(
			page.locator( '.components-notice' ).getByText( 'Schedule saved.' )
		).toBeVisible();

		await openEditor( page, seed.eventId );
		const list = await groups( page );
		expect( list[ 1 ].link ).toMatchObject( {
			type: 'schedule',
			id: opening,
		} );
		await expect
			.poll( () => indicators( page ) )
			.toEqual( [ 'Event link: Opening workshop, renamed' ] );
		expect( fixture( 'content', `${ seed.eventId }` ).content ).toContain(
			`"id":${ opening }`
		);
	} );
} );
