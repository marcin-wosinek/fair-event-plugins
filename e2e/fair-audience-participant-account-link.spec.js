/**
 * E2E: linking a participant to a WordPress account from the participant
 * page (#2820). The popup finds accounts by name or email, suggests the one
 * with the participant's email, and changes nothing until it is saved.
 *
 * Accounts are created through the core users endpoint and deleted with the
 * participants afterwards.
 */

import { test, expect } from '@playwright/test';
import { eventFixtures, runTeardown } from './support/event-fixtures.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';
import { loginAsAdmin } from './support/wp-cli.js';

test.describe( 'Fair Audience — link a participant to a WordPress account', () => {
	test.setTimeout( 120_000 );

	const suffix = `${ Date.now() }`;
	const accountEmail = ( key ) => `account-${ key }-${ suffix }@example.test`;
	const accountName = ( key ) => `Account ${ key } ${ suffix }`;
	const accounts = {};
	const fixtures = eventFixtures();

	/** Run API calls as the administrator in a page of their own. */
	const asAdmin = async ( browser, run ) => {
		const page = await browser.newPage();
		try {
			await openAdminApi(
				page,
				'/wp-admin/admin.php?page=fair-audience'
			);
			return await run( page );
		} finally {
			await page.close();
		}
	};

	const createParticipant = async ( page, key, data = {} ) => {
		const email = data.email ?? `person-${ key }-${ suffix }@example.test`;
		fixtures.participantEmail( email );
		const { id } = await apiFetch( page, {
			path: '/fair-audience/v1/participants',
			method: 'POST',
			data: {
				name: 'Person',
				surname: key,
				email_profile: 'minimal',
				...data,
				email,
			},
		} );
		return id;
	};

	const linkedAccount = async ( page, id ) =>
		(
			await apiFetch( page, {
				path: `/fair-audience/v1/participants/${ id }`,
			} )
		).wp_user_id;

	const openParticipant = async ( page, id ) => {
		await page.goto(
			`/wp-admin/admin.php?page=fair-audience-participant-detail&participant_id=${ id }`
		);
		return openPopup( page );
	};

	const openPopup = async ( page ) => {
		await page.getByRole( 'button', { name: 'Edit participant' } ).click();
		const section = page
			.getByRole( 'dialog' )
			.getByRole( 'group', { name: 'WordPress User' } );
		await expect( section ).toBeVisible();
		return section;
	};

	const search = ( section, text ) =>
		section
			.getByRole( 'combobox', { name: 'Search WordPress users' } )
			.fill( text );

	const save = async ( page ) => {
		const dialog = page.getByRole( 'dialog' );
		await dialog.getByRole( 'button', { name: 'Update' } ).click();
		await expect( dialog ).toBeHidden();
	};

	test.beforeAll( ( { browser } ) =>
		asAdmin( browser, async ( page ) => {
			for ( const key of [ 'a', 'b', 'c' ] ) {
				accounts[ key ] = (
					await apiFetch( page, {
						path: '/wp/v2/users',
						method: 'POST',
						data: {
							username: `account-${ key }-${ suffix }`,
							name: accountName( key ),
							email: accountEmail( key ),
							password: `Synthetic-${ suffix }`,
							roles: [ 'subscriber' ],
						},
					} )
				).id;
			}
		} )
	);

	test.afterAll( ( { browser } ) =>
		runTeardown( [
			[ 'remove participants', () => fixtures.remove() ],
			[
				'remove accounts',
				() =>
					asAdmin( browser, async ( page ) => {
						for ( const id of Object.values( accounts ) ) {
							await apiFetch( page, {
								path: `/wp/v2/users/${ id }?force=true&reassign=false`,
								method: 'DELETE',
							} );
						}
					} ),
			],
		] )
	);

	test.beforeEach( async ( { page } ) => {
		await loginAsAdmin( page );
		await page.goto( '/wp-admin/admin.php?page=fair-audience' );
		await page.waitForFunction( () => window.wp?.apiFetch );
	} );

	test( 'links the account found by name or email', async ( { page } ) => {
		const id = await createParticipant( page, 'search' );
		let section = await openParticipant( page, id );

		await search( section, accountName( 'a' ) );
		await expect( section.getByRole( 'option' ) ).toHaveText( [
			`${ accountName( 'a' ) }${ accountEmail( 'a' ) }`,
		] );

		await search( section, `-${ suffix }@example.test` );
		await expect( section.getByRole( 'option' ) ).toHaveCount( 3 );
		await search( section, accountEmail( 'b' ) );
		await expect( section.getByRole( 'option' ) ).toHaveText( [
			`${ accountName( 'b' ) }${ accountEmail( 'b' ) }`,
		] );
		await page.keyboard.press( 'Enter' );
		await expect( section ).toBeFocused();
		await expect( section ).toContainText( accountEmail( 'b' ) );
		// Nothing is linked before saving.
		expect( await linkedAccount( page, id ) ).toBeNull();

		await save( page );
		expect( await linkedAccount( page, id ) ).toBe( accounts.b );
		await page.reload();
		section = await openPopup( page );
		await expect( section ).toContainText( accountName( 'b' ) );
	} );

	test( 'links the suggested account with the same email', async ( {
		page,
	} ) => {
		const id = await createParticipant( page, 'suggested', {
			email: accountEmail( 'a' ),
		} );
		const section = await openParticipant( page, id );
		await expect( section ).toContainText( accountName( 'a' ) );
		await section.getByRole( 'button', { name: 'Link this user' } ).click();
		await save( page );
		expect( await linkedAccount( page, id ) ).toBe( accounts.a );

		// Unlink and cancel: the link stays.
		let linked = await openPopup( page );
		await linked.getByRole( 'button', { name: 'Unlink' } ).click();
		await page
			.getByRole( 'dialog' )
			.getByRole( 'button', { name: 'Cancel' } )
			.click();
		expect( await linkedAccount( page, id ) ).toBe( accounts.a );

		// Unlink and save: it is gone, also after a reload.
		linked = await openPopup( page );
		await linked.getByRole( 'button', { name: 'Unlink' } ).click();
		await save( page );
		expect( await linkedAccount( page, id ) ).toBeNull();
		await page.reload();
		linked = await openPopup( page );
		await expect( linked.getByRole( 'combobox' ) ).toBeVisible();
	} );

	test( 'refuses an account linked to another participant', async ( {
		page,
	} ) => {
		const holder = await createParticipant( page, 'holder', {
			wp_user_id: accounts.c,
		} );
		const id = await createParticipant( page, 'late' );
		const section = await openParticipant( page, id );
		await search( section, accountEmail( 'c' ) );
		await section.getByRole( 'option' ).click();
		const dialog = page.getByRole( 'dialog' );
		await dialog.getByRole( 'button', { name: 'Update' } ).click();
		await expect(
			dialog.locator( '.fair-audience-participant-edit__error' )
		).toContainText( 'already linked' );
		expect( await linkedAccount( page, id ) ).toBeNull();
		expect( await linkedAccount( page, holder ) ).toBe( accounts.c );
	} );
} );
