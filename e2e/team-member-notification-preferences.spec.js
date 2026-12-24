/**
 * Team members' notification preferences (#2608).
 *
 * An administrator opens a member by the direct editor URL, creates the
 * private link and replaces it. The member, signed out, opens the link,
 * chooses a channel and an hour, and finds the choices again; the replaced
 * link shows and changes nothing. The page also fits a phone.
 *
 * Run: `npm run test:e2e:local -- e2e/team-member-notification-preferences.spec.js`.
 */

import { test, expect } from '@playwright/test';
import { loginAsAdmin, wpCli } from './support/wp-cli.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';
import { setExperimentalFeature } from './support/experimental-features.js';

const DIRECTORY_URL = '/wp-admin/admin.php?page=fair-events-team-members';
const NAME = 'Preferences E2E';

test.describe( 'Team member notification preferences', () => {
	test.describe.configure( { mode: 'serial' } );

	let previous;
	let memberId;
	let member;
	let firstLink;
	let link;

	const linkField = ( page ) => page.getByLabel( 'Private preferences link' );

	/** A signed-out browser of the member. */
	async function memberPage( browser, options = {} ) {
		const context = await browser.newContext( options );
		return context.newPage();
	}

	test.beforeAll( async ( { browser } ) => {
		previous = setExperimentalFeature( 'team-members', true );
		const page = await memberPage( browser );
		await openAdminApi( page, DIRECTORY_URL );
		( { id: memberId } = await apiFetch( page, {
			path: '/fair-events/v1/team-members',
			method: 'POST',
			data: { name: NAME, email: 'preferences-e2e@example.com' },
		} ) );
		await page.context().close();
	} );

	test.afterAll( async () => {
		await member?.context().close();
		if ( memberId ) {
			wpCli(
				`eval '( new FairEventsExperimental\\Models\\TeamMemberRepository() )->delete( ${ Number(
					memberId
				) } );'`,
				{ allowFailure: true }
			);
		}
		setExperimentalFeature( 'team-members', previous );
	} );

	test( 'the administrator creates and replaces the link by the editor URL', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto( `${ DIRECTORY_URL }&member_id=${ memberId }` );
		await expect(
			page.getByText( 'No channel is turned on, so no reminder is sent.' )
		).toBeVisible();
		await page
			.getByRole( 'button', { name: 'Create link', exact: true } )
			.click();
		await expect( linkField( page ) ).toHaveValue(
			/fair_notification_preferences=link#/
		);
		firstLink = await linkField( page ).inputValue();

		// Reopened, the editor shows the same link.
		await page.reload();
		await expect( linkField( page ) ).toHaveValue( firstLink );

		await page.getByRole( 'button', { name: 'Replace link' } ).click();
		const dialog = page.getByRole( 'dialog', {
			name: `Replace preferences link — ${ NAME }`,
		} );
		await dialog.getByRole( 'button', { name: 'Replace link' } ).click();
		await expect( dialog ).toHaveCount( 0 );
		await expect( linkField( page ) ).not.toHaveValue( firstLink );
		link = await linkField( page ).inputValue();
	} );

	test( 'the member saves choices without an account and finds them again', async ( {
		browser,
	} ) => {
		member = await memberPage( browser );
		await member.goto( link );
		await expect( member.getByLabel( 'Email' ) ).not.toBeChecked();
		await expect( member.getByLabel( 'When to remind me' ) ).toHaveValue(
			'9'
		);
		await member.getByLabel( 'Email' ).check();
		await member.getByLabel( 'When to remind me' ).selectOption( '17' );
		await member
			.getByRole( 'button', { name: 'Save preferences' } )
			.click();
		await expect(
			member.getByText( 'Your preferences are saved.' )
		).toBeVisible();

		await member.reload();
		await expect( member.getByLabel( 'Email' ) ).toBeChecked();
		await expect( member.getByLabel( 'When to remind me' ) ).toHaveValue(
			'17'
		);
	} );

	test( 'a replaced link shows and changes nothing', async ( { page } ) => {
		await page.goto( firstLink );
		await expect( page.getByRole( 'alert' ) ).toBeVisible();
		await expect( page.getByLabel( 'Email' ) ).toHaveCount( 0 );
		await expect( page.getByText( NAME ) ).toHaveCount( 0 );

		// The member's form, open since before this replacement.
		await loginAsAdmin( page );
		await page.goto( `${ DIRECTORY_URL }&member_id=${ memberId }` );
		await page.getByRole( 'button', { name: 'Replace link' } ).click();
		await page
			.getByRole( 'dialog' )
			.getByRole( 'button', { name: 'Replace link' } )
			.click();
		await expect( linkField( page ) ).not.toHaveValue( link );
		link = await linkField( page ).inputValue();
		await member.getByLabel( 'When to remind me' ).selectOption( '20' );
		await member
			.getByRole( 'button', { name: 'Save preferences' } )
			.click();
		await expect( member.getByRole( 'alert' ) ).toBeVisible();
		await expect( member.getByLabel( 'Email' ) ).toHaveCount( 0 );
	} );

	test( 'the page fits a phone and keeps the saved choices', async ( {
		browser,
	} ) => {
		const phone = await memberPage( browser, {
			viewport: { width: 375, height: 812 },
			hasTouch: true,
		} );
		await phone.goto( link );
		await expect( phone.getByLabel( 'When to remind me' ) ).toHaveValue(
			'17'
		);
		const { overflow, small } = await phone.evaluate( () => ( {
			overflow:
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
			small: [
				...document.querySelectorAll(
					'.fair-notification-preferences button, .fair-notification-preferences select, .fair-notification-preferences__choice'
				),
			].filter( ( el ) => el.getBoundingClientRect().height < 44 ).length,
		} ) );
		expect( overflow ).toBeLessThanOrEqual( 0 );
		expect( small ).toBe( 0 );
		await phone.context().close();
	} );
} );
