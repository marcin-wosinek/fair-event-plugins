/**
 * Verifies the events-week "Copy summary" button, migrated to the
 * Interactivity API (#875): clicking copies the summary to the clipboard,
 * the label flips to the copied state, then reverts after ~2s.
 *
 * Page titles are unique per run and only the spec's own pages are removed.
 */

import { test, expect } from './support/fixture-records.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';

test.describe( 'Events Week — Copy summary (Interactivity API)', () => {
	test( 'copies the summary and reverts the label after 2s', async ( {
		page,
		context,
		records,
	} ) => {
		test.setTimeout( 60_000 );

		await context.grantPermissions( [
			'clipboard-read',
			'clipboard-write',
		] );

		await page.setViewportSize( { width: 1200, height: 900 } );
		await openAdminApi( page );

		const weekPage = await apiFetch( page, {
			path: '/wp/v2/pages',
			method: 'POST',
			data: {
				title: `Copy Summary Week ${ Date.now() }`,
				status: 'publish',
				content:
					'<!-- wp:fair-events/events-week {"showCopySummary":true} /-->',
			},
		} );
		records.post( weekPage );

		await page.goto( weekPage.link || `/?page_id=${ weekPage.id }` );
		// Mark the document so the checks below prove the controls work
		// after client-side period navigation, not after a full reload.
		await page.evaluate( () => {
			window.__fairNavigationDocument = document;
		} );
		const initialHeading = await page
			.locator( '.navigation-title' )
			.textContent();
		await page.locator( '.nav-next' ).click();
		await expect( page.locator( '.navigation-title' ) ).not.toHaveText(
			initialHeading.trim()
		);
		expect(
			await page.evaluate(
				() => window.__fairNavigationDocument === document
			)
		).toBe( true );
		const updatedHeading = (
			await page.locator( '.navigation-title' ).textContent()
		).trim();

		const button = page.locator( '.fair-events-copy-summary-btn' );
		await expect( button ).toHaveText( 'Copy summary' );

		await button.click();
		await expect( button ).toHaveText( '✓' );

		const clipboardText = await page.evaluate( () =>
			navigator.clipboard.readText()
		);
		expect( clipboardText ).toContain( 'Copy Summary Week' );
		expect( clipboardText ).toContain( updatedHeading );
		expect( clipboardText.split( '\n' )[ 0 ] ).toContain( updatedHeading );

		await expect( button ).toHaveText( 'Copy summary', { timeout: 3000 } );
	} );

	test( 'falls back and keeps feedback per block alongside the Calendar', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 90_000 );

		await page.setViewportSize( { width: 1200, height: 900 } );
		await openAdminApi( page );

		const title = `Copy Summary Week With Calendar ${ Date.now() }`;

		const bothPage = await apiFetch( page, {
			path: '/wp/v2/pages',
			method: 'POST',
			data: {
				title,
				status: 'publish',
				content:
					'<!-- wp:fair-events/events-calendar /-->' +
					'<!-- wp:fair-events/events-week {"showCopySummary":true} /-->',
			},
		} );
		records.post( bothPage );

		await page.goto( bothPage.link || `/?page_id=${ bothPage.id }` );

		const weekButton = page.locator( '.fair-events-copy-summary-btn' );
		const trigger = page.locator( '.fair-events-subscribe-trigger' );
		const calendarButton = page.locator(
			'.fair-events-subscribe-entry-copy'
		);
		await expect( weekButton ).toHaveCount( 1 );
		await expect( calendarButton ).toHaveCount( 1 );
		const summary = await weekButton.getAttribute( 'data-summary' );
		expect( summary ).toContain( title );

		/**
		 * Replace the Clipboard API and the execCommand fallback with
		 * recording stubs. Each fallback call records the text the
		 * temporary textarea held.
		 *
		 * @param {string} clipboard   'unavailable' or 'rejects'.
		 * @param {string} fallback    'succeeds', 'fails', or 'throws'.
		 */
		async function stubClipboard( clipboard, fallback ) {
			await page.evaluate(
				( [ clipboardMode, fallbackMode ] ) => {
					window.__fallbackCopies = [];
					Object.defineProperty( navigator, 'clipboard', {
						configurable: true,
						value:
							clipboardMode === 'rejects'
								? {
										writeText: () =>
											Promise.reject(
												new Error( 'denied' )
											),
									}
								: undefined,
					} );
					document.execCommand = ( command ) => {
						window.__fallbackCopies.push( {
							command,
							text: document.activeElement.value,
						} );
						if ( fallbackMode === 'throws' ) {
							throw new Error( 'not allowed' );
						}
						return fallbackMode === 'succeeds';
					};
				},
				[ clipboard, fallback ]
			);
		}

		const fallbackCopies = () =>
			page.evaluate( () => window.__fallbackCopies );
		const textareaCount = () =>
			page.evaluate(
				() => document.querySelectorAll( 'textarea' ).length
			);

		async function copyCalendarFeed() {
			if (
				( await trigger.getAttribute( 'aria-expanded' ) ) !== 'true'
			) {
				await trigger.click();
			}
			await calendarButton.click();
		}

		for ( const clipboard of [ 'unavailable', 'rejects' ] ) {
			await test.step( `fallback when the Clipboard API ${ clipboard }`, async () => {
				await stubClipboard( clipboard, 'succeeds' );

				await weekButton.click();
				await expect( weekButton ).toHaveText( '✓' );
				await expect( calendarButton ).toHaveText( 'Copy feed URL' );

				await copyCalendarFeed();
				await expect( calendarButton ).toHaveText( '✓' );

				const copies = await fallbackCopies();
				expect( copies ).toHaveLength( 2 );
				expect( copies[ 0 ] ).toEqual( {
					command: 'copy',
					text: summary,
				} );
				expect( copies[ 1 ].command ).toBe( 'copy' );
				expect( copies[ 1 ].text ).toMatch( /^https?:\/\// );
				expect( copies[ 1 ].text ).toContain(
					'/fair-events/v1/calendar.ics'
				);
				expect( await textareaCount() ).toBe( 0 );

				await expect( weekButton ).toHaveText( 'Copy summary', {
					timeout: 3000,
				} );
				await expect( calendarButton ).toHaveText( 'Copy feed URL', {
					timeout: 3000,
				} );
			} );
		}

		for ( const fallback of [ 'fails', 'throws' ] ) {
			await test.step( `no success feedback when the fallback ${ fallback }`, async () => {
				await stubClipboard( 'unavailable', fallback );

				await weekButton.click();
				await copyCalendarFeed();
				// Both copy attempts have finished once the fallback
				// recorded them.
				await expect
					.poll( async () => ( await fallbackCopies() ).length )
					.toBe( 2 );

				await expect( weekButton ).toHaveText( 'Copy summary' );
				await expect( calendarButton ).toHaveText( 'Copy feed URL' );
				expect( await textareaCount() ).toBe( 0 );
			} );
		}
	} );
} );
