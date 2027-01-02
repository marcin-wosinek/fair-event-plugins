/**
 * E2E: mailing consent on the subscription page (#2942). A choice is still
 * there after reopening the page, each change is logged once and an
 * unchanged save is not. A withdrawal whose log entry could not be written
 * takes effect anyway, and administrators see a notice until it is written.
 * Administrators read the recorded changes on the participant's page.
 */

import { test, expect, request } from '@playwright/test';
import { mailingRequests } from './support/mailing-requests.js';
import {
	ADMIN_BASIC_AUTH_HEADERS as headers,
	loginAsAdmin,
} from './support/wp-cli.js';

const PARTICIPANTS = '/wp-json/fair-audience/v1/participants';

test.describe( 'Mailing consent log', () => {
	const address = `consent-log-${ Date.now() }@example.test`;
	const historyAddress = `consent-history-${ Date.now() }@example.test`;
	let api;
	let participantId;
	let url;

	const failLog = async ( data = {} ) => {
		const res = await api.post( '/wp-json/fair-e2e/v1/consent-log/fail', {
			headers,
			data,
		} );
		expect( res.ok() ).toBeTruthy();
	};
	const choose = async ( page, profile ) => {
		await page.goto( url );
		await page
			.locator( `input[name="email_profile"][value="${ profile }"]` )
			.check();
		await page.locator( '.fair-audience-subscription-submit' ).click();
		await expect(
			page.locator( '.fair-audience-subscription-message.success' )
		).toBeVisible();
	};
	const expectShown = async ( page, profile ) => {
		await page.goto( url );
		await expect(
			page.locator( `input[name="email_profile"][value="${ profile }"]` )
		).toBeChecked();
	};
	const entries = async () =>
		( await mailingRequests( 'state', address ) ).log.map(
			( entry ) => `${ entry.old_profile } > ${ entry.new_profile }`
		);

	test.beforeAll( async ( { baseURL } ) => {
		api = await request.newContext( { baseURL } );
		const created = await api.post( PARTICIPANTS, {
			headers,
			data: {
				name: 'Consent',
				surname: 'Log',
				email: address,
				email_profile: 'minimal',
			},
		} );
		expect( created.ok() ).toBeTruthy();
		participantId = ( await created.json() ).id;
		( { url } = await (
			await api.get(
				`${ PARTICIPANTS }/${ participantId }/subscription-url`,
				{
					headers,
				}
			)
		).json() );
	} );

	test.afterAll( async () => {
		await failLog();
		await mailingRequests( 'cleanup', `${ address },${ historyAddress }` );
		await api.dispose();
	} );

	test( 'choices persist, are logged once each, and a failed entry shows a notice until it is written', async ( {
		page,
		browser,
	} ) => {
		await choose( page, 'marketing' );
		await expectShown( page, 'marketing' );
		await choose( page, 'marketing' );
		expect( await entries() ).toEqual( [ 'minimal > marketing' ] );

		await failLog( { participant_id: participantId } );
		await choose( page, 'minimal' );
		await expectShown( page, 'minimal' );
		expect( await entries() ).toEqual( [ 'minimal > marketing' ] );

		const context = await browser.newContext();
		try {
			const admin = await context.newPage();
			await loginAsAdmin( admin );
			const link = admin.locator(
				`.notice-warning a[href$="participant_id=${ participantId }"]`
			);
			for ( const path of [
				'/wp-admin/index.php',
				'/wp-admin/admin.php?page=fair-audience',
			] ) {
				await admin.goto( path );
				await expect( link ).toHaveText( 'Consent Log' );
			}
			await admin.goto( '/wp-admin/plugins.php' );
			await expect( link ).toHaveCount( 0 );

			await failLog();
			await mailingRequests( 'cron' );
			await admin.goto( '/wp-admin/index.php' );
			await expect( admin.locator( '#wpadminbar' ) ).toBeVisible();
			await expect( link ).toHaveCount( 0 );
		} finally {
			await context.close();
		}

		await choose( page, 'minimal' );
		await expectShown( page, 'minimal' );
		expect( await entries() ).toEqual( [
			'minimal > marketing',
			'marketing > minimal',
		] );
	} );

	test( 'the participant page lists each change once and none for an unchanged save', async ( {
		page,
	} ) => {
		const created = await api.post( PARTICIPANTS, {
			headers,
			data: {
				name: 'Consent',
				surname: 'History',
				email: historyAddress,
				email_profile: 'minimal',
			},
		} );
		expect( created.ok() ).toBeTruthy();
		const { id } = await created.json();

		await loginAsAdmin( page );
		const openHistory = async () => {
			await page.goto(
				`/wp-admin/admin.php?page=fair-audience-participant-detail&participant_id=${ id }`
			);
			await page
				.getByRole( 'button', { name: 'Mailing consent history' } )
				.click();
		};
		const rows = page.locator(
			'#fair-audience-mailing-consent-history tbody tr'
		);
		const save = async ( profile ) => {
			await page
				.getByRole( 'button', { name: 'Edit participant' } )
				.click();
			const dialog = page.getByRole( 'dialog' );
			await dialog.getByLabel( 'Email Profile' ).selectOption( profile );
			// The open section reads the history again after each save.
			const refreshed = page.waitForResponse( ( response ) =>
				decodeURIComponent( response.url() ).includes(
					`/participants/${ id }/consent-log`
				)
			);
			await dialog.getByRole( 'button', { name: 'Update' } ).click();
			await refreshed;
			await expect( dialog ).toHaveCount( 0 );
		};

		await openHistory();
		await expect(
			page.getByText( 'No mailing consent changes recorded.' )
		).toBeVisible();

		await save( 'marketing' );
		await expect( rows ).toHaveCount( 1 );
		await save( 'marketing' );
		await expect( rows ).toHaveCount( 1 );
		await save( 'minimal' );
		await expect( rows ).toHaveCount( 2 );
		await save( 'marketing' );

		await openHistory();
		await expect( rows ).toHaveCount( 3 );
		const shown = await rows.evaluateAll( ( list ) =>
			list.map( ( row ) =>
				[ ...row.cells ].slice( 1, 4 ).map( ( c ) => c.textContent )
			)
		);
		const source = 'Participant edited by an organizer';
		expect( shown ).toEqual( [
			[ 'Minimal', 'Marketing', source ],
			[ 'Marketing', 'Minimal', source ],
			[ 'Minimal', 'Marketing', source ],
		] );
		for ( const row of await rows.all() ) {
			await expect( row.locator( 'td' ).first() ).not.toBeEmpty();
			await expect( row.locator( 'td' ).last() ).not.toHaveText( '—' );
		}
	} );
} );
