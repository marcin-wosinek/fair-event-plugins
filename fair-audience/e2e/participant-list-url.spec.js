/**
 * E2E: the All Participants search and filters live in the list URL
 * (#2466). Typing a search or filtering replaces the current history
 * entry, so Back from a participant returns to the same filtered list, and
 * a reload or a direct link (also with an email search) restores it.
 */

import { test, expect } from '@playwright/test';

const WP_ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const WP_ADMIN_PASS = process.env.WP_ADMIN_PASS || 'password';

const LIST_PATH = '/wp-admin/admin.php?page=fair-audience';

async function apiFetch( page, options ) {
	const result = await page.evaluate( async ( opts ) => {
		try {
			const data = await wp.apiFetch( opts );
			return { ok: true, data };
		} catch ( error ) {
			return { ok: false, error: { code: error?.code } };
		}
	}, options );

	if ( ! result.ok ) {
		throw new Error(
			`apiFetch ${ options.method || 'GET' } ${
				options.path
			} failed: ${ JSON.stringify( result.error ) }`
		);
	}

	return result.data;
}

async function login( page ) {
	await page.goto( '/wp-admin' );
	if ( page.url().includes( 'wp-login.php' ) ) {
		await page.fill( '#user_login', WP_ADMIN_USER );
		await page.fill( '#user_pass', WP_ADMIN_PASS );
		await page.click( '#wp-submit' );
	}
	await page.waitForSelector( '#wpadminbar' );
}

test.describe( 'Fair Audience — participant list search and filters in the URL', () => {
	test.setTimeout( 90_000 );

	let adminContext;
	let page;
	const stamp = Date.now();
	const surname = `Listurl${ stamp }`;
	const people = {
		subscriber: {
			name: 'Ina',
			email: `ina+${ stamp }@example.test`,
			email_profile: 'marketing',
		},
		minimal: {
			name: 'Ola',
			email: `ola-${ stamp }@example.test`,
			email_profile: 'minimal',
		},
		declined: {
			name: 'Ida',
			email: `ida-${ stamp }@example.test`,
			email_profile: 'declined',
		},
	};
	const ids = [];

	test.beforeAll( async ( { browser } ) => {
		adminContext = await browser.newContext();
		page = await adminContext.newPage();
		await login( page );
		await page.goto( LIST_PATH );
		await page.waitForFunction(
			() => typeof window.wp?.apiFetch === 'function'
		);

		for ( const person of Object.values( people ) ) {
			const participant = await apiFetch( page, {
				path: '/fair-audience/v1/participants',
				method: 'POST',
				data: { ...person, surname },
			} );
			ids.push( participant.id );
		}
	} );

	test.afterAll( async () => {
		for ( const id of ids ) {
			await apiFetch( page, {
				path: `/fair-audience/v1/participants/${ id }`,
				method: 'DELETE',
			} ).catch( () => {} );
		}
		await adminContext?.close();
	} );

	const rows = () =>
		page.locator( '.dataviews-view-table tbody tr', {
			hasText: surname,
		} );
	const searchbox = () => page.getByRole( 'searchbox' );
	const tile = ( label ) =>
		page.locator( '.fair-audience-stat-tile__button', { hasText: label } );
	const params = () => new URL( page.url() ).searchParams;
	const historyLength = () => page.evaluate( () => window.history.length );

	const expectRows = async ( names ) => {
		await expect( rows() ).toHaveCount( names.length );
		for ( const name of names ) {
			await expect(
				rows().filter( { hasText: `${ name } ${ surname }` } )
			).toHaveCount( 1 );
		}
	};

	test( 'Back from a participant restores the search and tile filter', async () => {
		await page.goto( LIST_PATH );
		await expect( searchbox() ).toHaveValue( '' );
		await expect( tile( 'Audience total' ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		const startLength = await historyLength();

		await searchbox().fill( surname );
		await expect.poll( () => params().get( 'search' ) ).toBe( surname );
		await expectRows( [ 'Ina', 'Ola', 'Ida' ] );

		await tile( 'In the mailing' ).click();
		await expect
			.poll( () => [
				params().get( 'email_profile' ),
				params().get( 'status' ),
			] )
			.toEqual( [ 'marketing', 'confirmed' ] );
		await expectRows( [ 'Ina' ] );
		expect( params().get( 'page' ) ).toBe( 'fair-audience' );
		expect( await historyLength() ).toBe( startLength );

		await rows()
			.getByRole( 'link', { name: `Ina ${ surname }` } )
			.click();
		await page.waitForURL( /page=fair-audience-participant-detail/ );

		await page.goBack();
		await page.waitForURL( /page=fair-audience(&|$)/ );
		await expect( searchbox() ).toHaveValue( surname );
		await expect( tile( 'In the mailing' ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await expectRows( [ 'Ina' ] );
	} );

	test( 'filter menu changes and clearing replace the URL', async () => {
		await page.goto(
			`${ LIST_PATH }&search=${ encodeURIComponent( surname ) }`
		);
		await expectRows( [ 'Ina', 'Ola', 'Ida' ] );
		const startLength = await historyLength();

		await page.getByRole( 'button', { name: 'Add filter' } ).click();
		await page.getByRole( 'menuitem', { name: 'Email Profile' } ).click();
		await page.getByRole( 'option', { name: 'No', exact: true } ).click();
		await page.keyboard.press( 'Escape' );

		await expect
			.poll( () => params().get( 'email_profile' ) )
			.toBe( 'declined' );
		await expectRows( [ 'Ida' ] );
		await expect( tile( 'Declined' ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);

		await tile( 'Audience total' ).click();
		await expect
			.poll( () => params().has( 'email_profile' ) )
			.toBe( false );
		await searchbox().fill( '' );
		await expect.poll( () => params().has( 'search' ) ).toBe( false );
		expect( page.url() ).toMatch( /\?page=fair-audience$/ );
		expect( await historyLength() ).toBe( startLength );
	} );

	test( 'reload and direct links restore an email search', async () => {
		const email = people.subscriber.email;
		await page.goto(
			`${ LIST_PATH }&search=${ encodeURIComponent(
				email
			) }&status=confirmed`
		);
		await expect( searchbox() ).toHaveValue( email );
		await expectRows( [ 'Ina' ] );

		await page.reload();
		await expect( searchbox() ).toHaveValue( email );
		expect( params().get( 'search' ) ).toBe( email );
		expect( params().get( 'status' ) ).toBe( 'confirmed' );
		await expectRows( [ 'Ina' ] );

		await page.goto( LIST_PATH );
		await expect( searchbox() ).toHaveValue( '' );
		await expect( tile( 'Audience total' ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);
	} );
} );
