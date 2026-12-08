/**
 * E2E: the administrator FairEventCalendarClick test on the Fair Events →
 * Meta page (#1838, #2003).
 *
 * The admin picks an event from a searchable list, the page reads this browser's marketing consent
 * and `_fbp` cookie at send time, and the test goes to Meta with the Test
 * Events code and the production calendar payload. Meta's diagnostics stay
 * visible after the notice, also when Meta does not confirm the event. Only
 * events whose page is public are offered; one that stops being public
 * after it was picked is reported as not sent and the picker starts over.
 *
 * Consent is stubbed like the other Meta specs: `window.wp_has_consent` plus
 * a synthetic `_fbp` cookie. lib/meta-http-double.php answers the Graph API;
 * the `fair_e2e_meta_response` option switches its answer.
 *
 * Run: `npm run test:e2e:local -- e2e/user-flows/meta-calendar-test.spec.js`.
 */

import { test, expect } from '../support/fixtures.js';
import { wpCli, loginAsAdmin } from '../support/wp-cli.js';

const SETTINGS_URL = '/wp-admin/admin.php?page=fair-events-meta';
const FBP = `fb.1.${ Date.now() }.e2ecalendartest`;

/** Read the decoded body of the last Graph API request. */
function lastMetaRequest() {
	const out = wpCli( 'option get fair_e2e_meta_last_request --format=json' );
	return JSON.parse( out.slice( out.indexOf( '{' ) ) );
}

test.describe( 'Meta calendar click test', () => {
	test.describe.configure( { mode: 'serial' } );

	test.beforeAll( () => {
		wpCli(
			`option update fair_events_experimental_features '{"meta-conversions":true}' --format=json`
		);
		wpCli(
			'option update fair_events_experimental_meta_dataset_id 1234567890123456'
		);
		wpCli(
			'option update fair_events_experimental_meta_access_token e2e-meta-access-token'
		);
		wpCli(
			'option update fair_events_experimental_meta_test_event_code TEST12345'
		);
	} );

	test.afterAll( () => {
		wpCli( 'option delete fair_events_experimental_features' );
		wpCli( 'option delete fair_events_experimental_meta_dataset_id' );
		wpCli( 'option delete fair_events_experimental_meta_access_token' );
		wpCli( 'option delete fair_events_experimental_meta_test_event_code' );
		wpCli( 'option delete fair_events_experimental_meta_test_log', {
			allowFailure: true,
		} );
		wpCli( 'option delete fair_e2e_meta_response', { allowFailure: true } );
	} );

	async function openSettingsWithConsent( page, baseURL ) {
		await page.addInitScript( () => {
			// eslint-disable-next-line camelcase -- matches the real consent API's global name.
			window.wp_has_consent = () => true;
		} );
		await page
			.context()
			.addCookies( [ { name: '_fbp', value: FBP, url: baseURL } ] );
		await loginAsAdmin( page );
		await page.goto( SETTINGS_URL );
	}

	function retitle( event ) {
		// Seeded dates are created after their post, so re-save the post to
		// sync its title onto the date row the event search matches, as an
		// editor save does on a real site.
		const title = `E2E calendar test ${ event.eventId }-${ Date.now() }`;
		wpCli( `post update ${ event.eventId } --post_title="${ title }"` );
		return title;
	}

	async function chooseEvent( page, event, title = retitle( event ) ) {
		const picker = page.getByRole( 'combobox', { name: 'Event' } );
		await picker.fill( title );
		const option = page.getByRole( 'option', {
			name: new RegExp( title ),
		} );
		await expect( option ).toHaveCount( 1 );
		await option.click();
		await expect( picker ).toHaveValue( new RegExp( `^${ title }` ) );
	}

	function standardTests( page ) {
		return [ 'PageView', 'InitiateCheckout', 'Purchase' ].map( ( name ) =>
			page.getByRole( 'button', { name: `Send ${ name } test` } )
		);
	}

	test( 'sends the calendar test from the Meta page and shows what Meta received', async ( {
		page,
		baseURL,
		seedEvent,
	} ) => {
		const event = seedEvent( 'meta-engagement' );
		await openSettingsWithConsent( page, baseURL );

		const send = page.getByRole( 'button', {
			name: 'Send FairEventCalendarClick test',
		} );
		await expect( send ).toBeDisabled();
		await expect(
			page.getByText( 'Select the event the test click belongs to.' )
		).toBeVisible();
		// The latest events are listed before typing anything.
		await page.getByRole( 'combobox', { name: 'Event' } ).click();
		await expect( page.getByRole( 'option' ).first() ).toBeVisible();
		await page.keyboard.press( 'Escape' );

		await chooseEvent( page, event );
		for ( const button of standardTests( page ) ) {
			await expect( button ).toBeEnabled();
		}
		await expect( send ).toBeEnabled();
		await send.click();

		const latest = page.getByRole( 'status' ).filter( {
			hasText: 'Latest test result',
		} );
		await expect( latest.getByText( 'Received by Meta' ) ).toBeVisible();
		await expect( latest.getByText( 'Events received: 1' ) ).toBeVisible();
		await expect(
			latest.getByText( 'Trace ID: E2Efbtrace00000' )
		).toBeVisible();

		const sent = lastMetaRequest();
		expect( sent.test_event_code ).toBe( 'TEST12345' );
		expect( sent.data[ 0 ] ).toMatchObject( {
			event_name: 'FairEventCalendarClick',
			user_data: { fbp: FBP },
			custom_data: {
				post_id: event.eventId,
				event_date_id: event.eventDateId,
				action: 'calendar',
			},
			event_source_url: event.pageUrl,
		} );
		// The administrator's browser, as a real calendar click carries it.
		expect( sent.data[ 0 ].user_data.client_user_agent ).toBe(
			await page.evaluate( () => navigator.userAgent )
		);
	} );

	test( 'keeps an unconfirmed answer visible with Meta’s messages', async ( {
		page,
		baseURL,
		seedEvent,
	} ) => {
		const event = seedEvent( 'meta-engagement' );
		wpCli(
			`option update fair_e2e_meta_response '${ JSON.stringify( {
				status: 200,
				body: {
					events_received: 0,
					messages: [ 'Event was not processed' ],
					fbtrace_id: 'ZeroTrace1',
				},
			} ) }' --format=json`
		);
		await openSettingsWithConsent( page, baseURL );
		await chooseEvent( page, event );
		await page
			.getByRole( 'button', { name: 'Send FairEventCalendarClick test' } )
			.click();

		const latest = page.getByRole( 'status' ).filter( {
			hasText: 'Latest test result',
		} );
		await expect( latest.getByText( 'Not confirmed' ) ).toBeVisible();
		await expect( latest.getByText( 'Events received: 0' ) ).toBeVisible();
		await expect(
			latest.getByText( 'Event was not processed' )
		).toBeVisible();
		await expect(
			latest.getByText( 'Trace ID: ZeroTrace1' )
		).toBeVisible();
		wpCli( 'option delete fair_e2e_meta_response' );
	} );

	test( 'offers only events whose page is public', async ( {
		page,
		baseURL,
		seedEvent,
	} ) => {
		const event = seedEvent( 'meta-engagement' );
		const title = retitle( event );
		wpCli( `post update ${ event.eventId } --post_status=draft` );
		await openSettingsWithConsent( page, baseURL );

		await page.getByRole( 'combobox', { name: 'Event' } ).fill( title );
		await expect(
			page.getByText(
				`No events with a publicly accessible page match “${ title }”.`
			)
		).toBeVisible();
		await expect(
			page.getByRole( 'option', { name: new RegExp( title ) } )
		).toHaveCount( 0 );
	} );

	test( 'reports a test not sent when the event stops being public after it was picked, and recovers', async ( {
		page,
		baseURL,
		seedEvent,
	} ) => {
		const event = seedEvent( 'meta-engagement' );
		const title = retitle( event );
		await openSettingsWithConsent( page, baseURL );
		await chooseEvent( page, event, title );

		wpCli( 'option delete fair_e2e_meta_last_request', {
			allowFailure: true,
		} );
		wpCli( `post update ${ event.eventId } --post_status=draft` );
		const send = page.getByRole( 'button', {
			name: 'Send FairEventCalendarClick test',
		} );
		await send.click();

		const latest = page.getByRole( 'status' ).filter( {
			hasText: 'Latest test result',
		} );
		await expect( latest.getByText( 'Test not sent' ) ).toBeVisible();
		await expect(
			latest.getByText( /nothing was sent to Meta/ )
		).toBeVisible();
		// Nothing reached the Graph API double.
		expect(
			wpCli( 'option get fair_e2e_meta_last_request', {
				allowFailure: true,
			} )
		).not.toContain( 'FairEventCalendarClick' );
		// The stale selection is gone, so it cannot be sent again.
		await expect(
			page.getByRole( 'combobox', { name: 'Event' } )
		).toHaveValue( '' );
		await expect( send ).toBeDisabled();
		for ( const button of standardTests( page ) ) {
			await expect( button ).toBeEnabled();
		}

		wpCli( `post update ${ event.eventId } --post_status=publish` );
		await chooseEvent( page, event, title );
		await send.click();
		await expect( latest.getByText( 'Received by Meta' ) ).toBeVisible();
	} );
} );
