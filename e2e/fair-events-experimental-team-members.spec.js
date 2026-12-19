/**
 * Team members in Fair Events Experimental (#2394).
 *
 * Creates a profile in Fair Events → Team members, adds it to an event in
 * Manage Event's Event Details ("Organizer and team" card, #2699), removes
 * it again, and checks that the profile stays in the directory. Also opens
 * members by their edit URL (#2811).
 *
 * Run: `npm run test:e2e:local -- e2e/fair-events-experimental-team-members.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { wpCli, loginAsAdmin } from './support/wp-cli.js';
import { setExperimentalFeature } from './support/experimental-features.js';
import { expectUnregisteredAdminPage } from './support/unregistered-admin-page.js';
import { loginAs } from './support/wp-admin.js';

const DIRECTORY_URL = '/wp-admin/admin.php?page=fair-events-team-members';

const editUrl = ( id ) => `${ DIRECTORY_URL }&member_id=${ id }`;

const manageUrl = ( id ) =>
	`/wp-admin/admin.php?page=fair-events-manage-event&event_date_id=${ id }`;

// Event Details' card holding the organizer and team sections (#2699).
const organizerTeamCard = ( page ) =>
	page.locator( '.components-card', {
		has: page.getByRole( 'heading', { name: 'Organizer and team' } ),
	} );

test.describe( 'Team members', () => {
	let previous;
	let eventDateId;
	let memberId;

	test.beforeAll( () => {
		// The bundle is off by default.
		previous = setExperimentalFeature( 'team-members', true );
		const out = wpCli(
			`eval 'echo "EVENT_DATE:" . (int) FairEvents\\Models\\EventDates::create_standalone( array( "title" => "Team flow event", "start_date" => "2035-09-03", "end_date" => "2035-09-03", "occurrence_type" => "single" ) );'`
		);
		eventDateId = Number( out.match( /EVENT_DATE:(\d+)/ )[ 1 ] );
	} );

	test.afterAll( () => {
		if ( eventDateId ) {
			wpCli(
				`eval 'FairEvents\\Models\\EventDates::delete_by_id( ${ eventDateId } );'`,
				{ allowFailure: true }
			);
		}
		if ( memberId ) {
			wpCli(
				`eval '( new FairEventsExperimental\\Models\\TeamMemberRepository() )->delete( ${ memberId } );'`,
				{ allowFailure: true }
			);
		}
		setExperimentalFeature( 'team-members', previous );
	} );

	test( 'creates a profile, adds it to an event and removes it again', async ( {
		page,
	} ) => {
		const name = `Ana ${ Date.now() }`;
		await loginAsAdmin( page );

		await page.goto( DIRECTORY_URL );
		await page
			.getByRole( 'button', { name: 'Add team member' } )
			.first()
			.click();
		const save = page.getByRole( 'button', { name: 'Add team member' } );
		await expect( page.getByText( 'Enter a name to save.' ) ).toBeVisible();
		await page.getByLabel( 'Name (required)' ).fill( name );
		await page.getByLabel( 'Surname' ).fill( 'Ruiz' );
		await page.getByLabel( 'Phone number' ).fill( '+34 600 000 001' );
		await page.getByLabel( 'Email address' ).fill( 'not-an-email' );
		await save.click();
		await expect(
			page.getByText( 'Enter a valid email address', { exact: false } )
		).toBeVisible();
		await page.getByLabel( 'Email address' ).fill( '' );
		await page.getByLabel( 'Grammatical gender' ).selectOption( 'female' );
		const created = page.waitForResponse(
			( res ) =>
				res.url().includes( 'team-members' ) &&
				'POST' === res.request().method() &&
				201 === res.status()
		);
		await save.click();
		memberId = ( await ( await created ).json() ).id;
		await expect(
			page.locator( '.components-notice__content', {
				hasText: 'Team member added.',
			} )
		).toBeVisible();

		await page.goto( manageUrl( eventDateId ) );
		const card = organizerTeamCard( page );
		const picker = card.getByRole( 'combobox', {
			name: 'Add a team member',
		} );
		await picker.fill( name );
		await page.getByRole( 'option', { name: `${ name } Ruiz` } ).click();
		await card.getByLabel( 'Role', { exact: true } ).fill( 'teacher' );
		await card.getByRole( 'button', { name: 'Add', exact: true } ).click();
		await expect(
			page.locator( '.components-notice__content', {
				hasText: `${ name } Ruiz (teacher) was added.`,
			} )
		).toBeVisible();

		await page.reload();
		const remove = organizerTeamCard( page ).getByRole( 'button', {
			name: `Remove ${ name } Ruiz (teacher)`,
		} );
		await expect( remove ).toBeVisible();
		await remove.click();
		await expect(
			page.locator( '.components-notice__content', {
				hasText: `${ name } Ruiz (teacher) was removed.`,
			} )
		).toBeVisible();
		await expect( remove ).toHaveCount( 0 );

		await page.goto( DIRECTORY_URL );
		const row = page
			.getByRole( 'link', { name: `${ name } Ruiz` } )
			.locator( 'xpath=ancestor::tr' );
		await expect( row ).toContainText( '+34 600 000 001' );
		await expect( row ).toContainText( 'None' );
	} );
} );

test.describe( 'Team member edit URL', () => {
	const stamp = Date.now();
	const firstName = `Linked ${ stamp }`;
	const name = `${ firstName } Ruiz`;
	const editor = {
		login: `team-editor-${ stamp }`,
		password: `Editor-${ stamp }!`,
	};
	let previous;
	let memberId;

	const heading = ( page ) =>
		page.getByRole( 'heading', { name: `Edit team member: ${ name }` } );
	const backLink = ( page ) =>
		page.getByRole( 'link', { name: '← All team members' } );

	test.beforeAll( () => {
		previous = setExperimentalFeature( 'team-members', true );
		wpCli(
			`user create ${ editor.login } ${ editor.login }@example.com --role=editor --user_pass=${ editor.password }`
		);
	} );

	test.beforeEach( () => {
		const out = wpCli(
			`eval 'echo "MEMBER:" . (int) ( new FairEventsExperimental\\Models\\TeamMemberRepository() )->create( array( "name" => "${ firstName }", "surname" => "Ruiz", "email" => "linked@example.com" ) )["id"];'`
		);
		memberId = Number( out.match( /MEMBER:(\d+)/ )[ 1 ] );
	} );

	test.afterEach( () => {
		wpCli(
			`eval '( new FairEventsExperimental\\Models\\TeamMemberRepository() )->delete( ${ memberId } );'`,
			{ allowFailure: true }
		);
	} );

	test.afterAll( () => {
		wpCli( `user delete ${ editor.login } --yes`, { allowFailure: true } );
		setExperimentalFeature( 'team-members', previous );
	} );

	test( 'opens a member from the directory and again by URL', async ( {
		page,
		context,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( DIRECTORY_URL );
		const link = page.getByRole( 'link', { name, exact: true } );

		const [ newTab ] = await Promise.all( [
			context.waitForEvent( 'page' ),
			link.click( { modifiers: [ 'ControlOrMeta' ] } ),
		] );
		await expect( heading( newTab ) ).toBeVisible();
		await newTab.close();

		await link.click();
		await expect( heading( page ) ).toBeVisible();
		expect( new URL( page.url() ).searchParams.get( 'member_id' ) ).toBe(
			String( memberId )
		);

		await page.reload();
		await expect( heading( page ) ).toBeVisible();

		const pasted = await context.newPage();
		await pasted.goto( editUrl( memberId ) );
		await expect( heading( pasted ) ).toBeVisible();
		await expect( pasted.getByLabel( 'Email address' ) ).toHaveValue(
			'linked@example.com'
		);
		await pasted.close();

		await page.goBack();
		await expect( link ).toBeVisible();
	} );

	test( 'protects unsaved changes when leaving', async ( { page } ) => {
		await loginAsAdmin( page );
		await page.goto( editUrl( memberId ) );
		await page.getByLabel( 'Surname' ).fill( 'Changed' );

		// Refreshing asks through the browser; staying keeps the edits.
		const nativePrompts = [];
		let acceptPrompt = false;
		page.on( 'dialog', async ( dialog ) => {
			nativePrompts.push( dialog.type() );
			await ( acceptPrompt ? dialog.accept() : dialog.dismiss() );
		} );
		await page.evaluate( () => window.location.reload() );
		await expect.poll( () => nativePrompts ).toEqual( [ 'beforeunload' ] );
		await expect( page.getByLabel( 'Surname' ) ).toHaveValue( 'Changed' );

		await backLink( page ).click();
		await page.getByRole( 'button', { name: 'Keep editing' } ).click();
		await expect( page.getByLabel( 'Surname' ) ).toHaveValue( 'Changed' );

		// A confirmed discard leaves without the browser asking again.
		acceptPrompt = true;
		await backLink( page ).click();
		await page.getByRole( 'button', { name: 'Discard changes' } ).click();
		await expect(
			page.getByRole( 'link', { name, exact: true } )
		).toBeVisible();
		expect( nativePrompts ).toHaveLength( 1 );
		expect( new URL( page.url() ).searchParams.has( 'member_id' ) ).toBe(
			false
		);
	} );

	test( 'explains a deleted member and leads back to the directory', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( editUrl( memberId ) );
		await page
			.getByRole( 'button', { name: 'Delete team member' } )
			.click();
		await page
			.getByRole( 'dialog' )
			.getByRole( 'button', { name: 'Delete team member' } )
			.click();
		await expect(
			page.locator( '.components-notice__content', {
				hasText: `${ name } was deleted from the directory.`,
			} )
		).toBeVisible();
		expect( new URL( page.url() ).searchParams.has( 'member_id' ) ).toBe(
			false
		);

		await page.goto( editUrl( memberId ) );
		await expect(
			page.locator( '.components-notice.is-error' )
		).toBeVisible();
		await backLink( page ).click();
		await expect(
			page.getByRole( 'heading', { name: 'Team members', exact: true } )
		).toBeVisible();
	} );

	test( 'refuses direct links without access', async ( {
		page,
		browser,
	} ) => {
		const editorContext = await browser.newContext();
		try {
			const editorPage = await editorContext.newPage();
			await loginAs( editorPage, editor.login, editor.password );
			const response = await editorPage.goto( editUrl( memberId ) );
			expect( response.status() ).toBe( 403 );
		} finally {
			await editorContext.close();
		}

		await loginAsAdmin( page );
		setExperimentalFeature( 'team-members', false );
		try {
			await expectUnregisteredAdminPage( page, editUrl( memberId ) );
		} finally {
			setExperimentalFeature( 'team-members', true );
		}
	} );
} );
