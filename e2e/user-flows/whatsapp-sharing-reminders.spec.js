/**
 * E2E: per-feed WhatsApp sharing reminders (#2136), edited in Event
 * notifications (#2579).
 *
 * In Event notifications, an administrator selects an event feed that also
 * has a Telegram notification and finds the feed's WhatsApp row next to it
 * in the same list (#2579). From that row they open the feed, find its
 * weekly summary link at the top, designate a collaborator with their
 * consent, choose the approved template whose button opens the feed's
 * weekly summary, save and reload. A scheduled run then shows as the row's
 * latest send, and the row's History action opens that feed's reminder
 * history. They change the number (which asks for consent again) and
 * remove the collaborator after a confirmation. The former reminders page
 * sends its bookmarks to Event notifications. The same form is also driven
 * at a phone-sized viewport.
 *
 * The WhatsApp connection is stored as validated through WP-CLI;
 * lib/whatsapp-http-double.php answers the template list, with the feed's
 * template stored in its `fair_e2e_whatsapp_extra_templates` option.
 * Nothing is sent: the one scheduled run is for a week without events, so
 * it is skipped.
 *
 * Run: `npm run test:e2e:local -- e2e/user-flows/whatsapp-sharing-reminders.spec.js`.
 */

import { test, expect } from '../support/fixtures.js';
import { wpCli, loginAsAdmin, runScript } from '../support/wp-cli.js';
import { setExperimentalFeature } from '../support/experimental-features.js';

const NOTIFICATIONS_URL =
	'/wp-admin/admin.php?page=fair-events-event-notifications';
const FIXTURE = 'whatsapp-reminders-fixture.php';
const MARKER = 'E2E_REMINDERS';

const OPTIONS = [
	'fair_events_experimental_whatsapp_access_token',
	'fair_events_experimental_whatsapp_waba_id',
	'fair_events_experimental_whatsapp_phone_number_id',
	'fair_events_experimental_whatsapp_validation',
	'fair_e2e_whatsapp_extra_templates',
	'fair_e2e_whatsapp_requests',
];

// A week without events: its run is skipped, so nothing is sent.
const EMPTY_WEEK = '2039-W05';

let previousFeature;
let feed;
let telegramId;
const created = { termIds: [], pageIds: [], sourceIds: [], eventIds: [] };

function templateFor( name, url ) {
	return {
		name,
		language: 'es_ES',
		status: 'APPROVED',
		category: 'UTILITY',
		components: [
			{ type: 'BODY', text: 'Comparte el resumen semanal.' },
			{
				type: 'BUTTONS',
				buttons: [ { type: 'URL', text: 'Abrir', url } ],
			},
		],
	};
}

/** Sends the double received. */
function sendCount() {
	const out = wpCli( 'option get fair_e2e_whatsapp_requests --format=json', {
		allowFailure: true,
	} ).trim();
	const start = out.indexOf( '[' );
	const log = start < 0 ? [] : JSON.parse( out.slice( start ) );
	return log.filter( ( entry ) => 'POST' === entry.method ).length;
}

/** The notification list. */
function list( page ) {
	return page.getByRole( 'table', { name: 'Notifications' } );
}

/** The feed's WhatsApp row in the notification list. */
function feedRow( page ) {
	return list( page )
		.getByRole( 'row' )
		.filter( {
			has: page.getByRole( 'link', { name: feed.name, exact: true } ),
		} );
}

/** Narrow the list to the feed with the event feed filter. */
async function selectFeed( page ) {
	await page.getByLabel( 'Event feed' ).selectOption( feed.slug );
	await expect( feedRow( page ) ).toBeVisible();
}

async function openReminders( page ) {
	await page.goto( NOTIFICATIONS_URL );
	await selectFeed( page );
}

async function openEditor( page ) {
	await feedRow( page )
		.getByRole( 'link', {
			name: `Edit the WhatsApp reminder of “${ feed.name }”`,
		} )
		.click();
	await expect( page ).toHaveURL(
		new RegExp( `whatsapp=${ feed.sourceId }` )
	);
	await expect(
		page.getByRole( 'heading', { name: `Reminder for ${ feed.name }` } )
	).toBeVisible();
}

test.describe( 'WhatsApp sharing reminders', () => {
	test.describe.configure( { mode: 'serial' } );

	test.beforeAll( () => {
		previousFeature = setExperimentalFeature( 'whatsapp', true );
		const made = runScript( FIXTURE, MARKER, 'feed browser' );
		created.termIds.push( made.termId );
		created.pageIds.push( made.pageId );
		created.sourceIds.push( made.sourceId );
		feed = made;
		wpCli(
			`option update fair_e2e_whatsapp_extra_templates '${ JSON.stringify(
				[ templateFor( 'browser_summary', made.summaryUrl ) ]
			) }' --format=json`
		);
		wpCli(
			`eval 'update_option( "fair_events_experimental_whatsapp_access_token", "e2e-whatsapp-reminders-browser-0123456789", false ); \\FairEventsExperimental\\WhatsApp\\Configuration::save( "100000000000001", "200000000000002" ); \\FairEventsExperimental\\WhatsApp\\Configuration::record_validation( array( "display_phone_number" => "+34 600 000 002", "verified_name" => "Fair Events E2E", "quality_rating" => "GREEN" ) );'`
		);
		wpCli( 'option delete fair_e2e_whatsapp_requests', {
			allowFailure: true,
		} );
		// A second channel of the same feed, listed with its WhatsApp row.
		const out = wpCli(
			`eval '$c = \\FairEvents\\Notifications\\Configurations::create( "telegram", "E2E reminders Telegram", array( "source_slug" => "${ made.slug }", "page_id" => ${ made.pageId }, "chat_ids" => array( "@e2e_reminders" ) ) ); echo "E2E_TELEGRAM:" . $c["id"];'`
		);
		telegramId = out.match( /E2E_TELEGRAM:([a-z0-9-]+)/ )[ 1 ];
	} );

	test.afterAll( () => {
		if ( telegramId ) {
			wpCli(
				`eval '\\FairEvents\\Notifications\\Configurations::delete( "${ telegramId }" );'`,
				{ allowFailure: true }
			);
		}
		runScript(
			FIXTURE,
			MARKER,
			`cleanup '${ JSON.stringify( created ) }'`
		);
		wpCli( `option delete ${ OPTIONS.join( ' ' ) }`, {
			allowFailure: true,
		} );
		setExperimentalFeature( 'whatsapp', previousFeature );
	} );

	test( 'an administrator designates, changes and removes a collaborator', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await openReminders( page );
		const row = feedRow( page );
		// One list: the feed's Telegram notification and its WhatsApp row.
		await expect(
			list( page ).getByRole( 'link', {
				name: 'E2E reminders Telegram',
				exact: true,
			} )
		).toBeVisible();
		await expect(
			row.getByText( 'WhatsApp', { exact: true } )
		).toBeVisible();
		await expect( row.getByText( 'Not set up' ) ).toBeVisible();
		await expect( row.getByText( 'Nothing sent yet' ) ).toBeVisible();

		await openEditor( page );
		// The feed's own summary comes first, ready to open or copy.
		await expect(
			page.getByRole( 'link', { name: /Open WhatsApp summary/ } )
		).toHaveAttribute( 'href', feed.summaryUrl );
		await expect(
			page.getByRole( 'button', { name: /Copy link/ } )
		).toBeVisible();

		await page.getByLabel( 'Send the weekly reminder' ).check();
		await page.getByLabel( 'Someone else' ).check();
		await page.getByLabel( 'Name', { exact: true } ).fill( 'Ana Demo' );
		await page.getByLabel( 'WhatsApp number' ).fill( '+34 600 000 501' );
		await page
			.getByLabel( 'Template' )
			.selectOption( 'browser_summary|es_ES' );
		await page.getByLabel( 'Send on' ).selectOption( '3' );
		await page.getByLabel( 'Send at' ).fill( '09:30' );

		const save = page.getByRole( 'button', { name: 'Save reminder' } );
		await expect( save ).toBeDisabled();
		await page
			.getByLabel(
				'Ana Demo agreed to receive these weekly WhatsApp reminders at +34 600 000 501.'
			)
			.check();
		await save.click();
		await expect(
			page.locator( '.components-notice__content', {
				hasText: 'Reminder saved.',
			} )
		).toBeVisible();

		// The saved reminder survives a reload of the feed's own URL.
		await page.reload();
		await expect(
			page.getByRole( 'heading', { name: `Reminder for ${ feed.name }` } )
		).toBeVisible();
		await expect( page.getByLabel( 'WhatsApp number' ) ).toHaveValue(
			'+34600000501'
		);
		await expect( page.getByLabel( 'Template' ) ).toHaveValue(
			'browser_summary|es_ES'
		);
		await expect( page.getByLabel( 'Send on' ) ).toHaveValue( '3' );
		await expect( page.getByLabel( 'Send at' ) ).toHaveValue( '09:30' );

		// A scheduled run shows in the feed's row, whose History action
		// opens that feed's reminder history.
		expect(
			runScript(
				FIXTURE,
				MARKER,
				`run ${ EMPTY_WEEK } ${ feed.sourceId }`
			)
		).toMatchObject( { state: 'skipped', reason: 'empty_week' } );
		await page.getByRole( 'link', { name: '← All notifications' } ).click();
		await selectFeed( page );
		await expect( row.getByText( 'Ana Demo' ) ).toBeVisible();
		await expect( row.getByText( 'Skipped' ) ).toBeVisible();
		await row
			.getByRole( 'button', {
				name: `More actions for WhatsApp of “${ feed.name }”`,
			} )
			.click();
		await page.getByRole( 'menuitem', { name: 'History' } ).click();
		await expect( page ).toHaveURL(
			new RegExp( `whatsapp=${ feed.sourceId }&tab=history` )
		);
		const history = page.getByRole( 'region', {
			name: 'Reminder history',
		} );
		await expect( history ).toBeFocused();
		await expect(
			history.getByText(
				'Not sent: the feed has no public events this week.'
			)
		).toBeVisible();

		// Another number needs consent again.
		await page.getByLabel( 'WhatsApp number' ).fill( '+34 600 000 502' );
		await expect(
			page.getByText( 'Unsaved changes' ).first()
		).toBeVisible();
		const consent = page.getByLabel(
			'Ana Demo agreed to receive these weekly WhatsApp reminders at +34 600 000 502.'
		);
		await expect( consent ).not.toBeChecked();
		await expect( save ).toBeDisabled();
		await consent.check();
		await save.click();
		await expect(
			page.locator( '.components-notice__content', {
				hasText: 'Reminder saved.',
			} )
		).toBeVisible();

		// Removing the collaborator is confirmed and keeps the rest.
		await page
			.getByRole( 'button', { name: 'Remove collaborator' } )
			.click();
		const dialog = page.getByRole( 'dialog' );
		await expect( dialog ).toContainText( 'Ana Demo will no longer get' );
		await dialog
			.getByRole( 'button', { name: 'Remove collaborator' } )
			.click();
		await expect( dialog ).toBeHidden();
		await expect(
			page.locator( '.components-notice__content', {
				hasText:
					'This reminder is on but is not sent: No collaborator is designated.',
			} )
		).toBeVisible();

		// The list shows the saved state.
		await page.getByRole( 'link', { name: '← All notifications' } ).click();
		await selectFeed( page );
		await expect( row.getByText( 'On, not sending' ) ).toBeVisible();
		await expect(
			row.getByText( 'No collaborator is designated.' )
		).toBeVisible();

		expect( sendCount() ).toBe( 0 );
	} );

	test( 'the former reminders page opens Event notifications', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto(
			'/wp-admin/admin.php?page=fair-events-whatsapp-reminders'
		);
		await expect( page ).toHaveURL(
			/page=fair-events-event-notifications/
		);
		await selectFeed( page );
	} );

	test( 'the form works on a phone-sized screen', async ( { page } ) => {
		await page.setViewportSize( { width: 375, height: 812 } );
		await loginAsAdmin( page );
		await openReminders( page );
		await openEditor( page );

		await page.getByLabel( 'Someone else' ).check();
		await page.getByLabel( 'Name', { exact: true } ).fill( 'Bea Demo' );
		await page.getByLabel( 'WhatsApp number' ).fill( '+34 600 000 503' );
		await page
			.getByLabel(
				'Bea Demo agreed to receive these weekly WhatsApp reminders at +34 600 000 503.'
			)
			.check();
		const save = page.getByRole( 'button', { name: 'Save reminder' } );
		await save.scrollIntoViewIfNeeded();
		await save.click();
		await expect(
			page.locator( '.components-notice__content', {
				hasText: 'Reminder saved.',
			} )
		).toBeVisible();
		// Nothing overflows the viewport sideways.
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth
			)
		).toBe( true );
	} );
} );
