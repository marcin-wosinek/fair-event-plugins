/**
 * E2E: event notification startup waits for WordPress (#2059).
 *
 * Taking notifications over from their former owners, upgrading their data
 * and scheduling the history cleanup used to run on `plugins_loaded`, before
 * Action Scheduler and translations were set up. An integration observing
 * option updates and translated `cron_schedules` labels then warned on every
 * WP-CLI command.
 *
 * fair-e2e-notification-startup.php stands in for those integrations, loads
 * before every plugin and logs each request's startup on its own. The spec
 * seeds the notification data an earlier release left behind with one
 * WP-CLI run, then starts WordPress in a separate WP-CLI, page or WP-Cron
 * request and checks that startup raised no notice from notification code,
 * finished the takeover once, kept the settings, history and delivery
 * claims, sent nothing, and left the workers and the Telegram connector in
 * place. A request that finds another one migrating leaves the work to it.
 *
 * Every startup also checks that no Fair plugin builds `cron_schedules`
 * before `init`, and that each plugin's recurring events exist exactly once,
 * restored on the first request after they went missing (#2064).
 *
 * Remote requests are refused and mail is captured throughout, so nothing
 * leaves the host.
 *
 * The whole suite runs on its own fresh-install site (#2846), installed with
 * the plugins below and dropped afterwards. Mail other specs queued on the
 * shared tests site used to run in this spec's explicit WP-Cron request and
 * break its no-delivery checks; a failed test attaches every mail attempt
 * with the request, hooks and plugins that sent it.
 */

import { test, expect } from '@playwright/test';
import {
	FRESH_SITE_HEADER,
	dropFreshSite,
	installFreshSite,
} from './support/fresh-site.js';
import { ADMIN_PASSWORD, ADMIN_USER } from './support/wp-cli.js';

const SITE = 'notification-startup';
// Every plugin whose notification ownership, recurring events or early
// scheduling the startups check, in dependency order.
const SITE_PLUGINS = [
	'fair-events',
	'fair-payments-connector',
	'fair-events-experimental',
	'fair-audience',
	'fair-audience-experimental',
];
const SCRIPT = 'wp-content/mu-plugins/scripts/notification-startup-fixture.php';
const MARKER = /E2E_NOTIFICATION_STARTUP:(\{.*\})/;

let site;

async function fixture( ...args ) {
	const stdout = await site.wp( [ 'eval-file', SCRIPT, ...args ] );
	const match = stdout.match( MARKER );
	if ( ! match ) {
		throw new Error(
			`Expected E2E_NOTIFICATION_STARTUP output, got:\n${ stdout }`
		);
	}
	return JSON.parse( match[ 1 ] );
}

// A fresh WP-CLI process: WordPress starts up for this command alone.
async function cliStartup() {
	await site.wp( [ 'eval', 'echo 1;' ] );
	return lastEntry( 'cli' );
}

async function httpStartup( request, path = '/' ) {
	const response = await request.get( path );
	expect( response.status() ).toBeLessThan( 500 );
	return lastEntry( path.startsWith( '/wp-cron.php' ) ? 'cron' : 'http' );
}

// A plain WP-CLI run still works, so a failure here leaves the wp-env
// environment usable for the rest of the shard.
async function expectUsableEnvironment() {
	try {
		await fixture( 'state' );
	} catch ( err ) {
		throw new Error(
			`The wp-env tests environment is unusable after the concurrent startup: ${ err.message }`
		);
	}
}

async function lastEntry( context ) {
	const entries = ( await fixture( 'state' ) ).log.filter(
		( entry ) => entry.context === context
	);
	expect( entries.length ).toBeGreaterThan( 0 );
	return entries.at( -1 );
}

// Plugins whose scheduling waits for `init` (#2064).
const LIFECYCLE_PLUGINS = [
	'FairEvents',
	'FairAudience',
	'FairPaymentsConnector',
	'FairEventsExperimental',
	'FairAudienceExperimental',
];

// No notice raised from notification code, no plugin scheduling before
// `init`, and everything in place once WordPress finished loading.
function expectQuietStartup( entry ) {
	expect(
		entry.diagnostics.filter( ( notice ) => notice.notifications )
	).toEqual( [] );
	expect(
		entry.early_cron.filter( ( caller ) =>
			LIFECYCLE_PLUGINS.includes( caller.split( '\\' )[ 0 ] )
		)
	).toEqual( [] );
	// Every recurring event exists exactly once, each Payments digest
	// frequency included, and none of a disabled feature.
	expect( entry.stages.recurring ).toEqual( entry.stages.expected_recurring );
	expect( entry.stages ).toMatchObject( {
		cleanup_handler: true,
		individual_email_worker: true,
		schedule_label: 'Every two weeks',
	} );
	// The connector setting is registered exactly while Fair Events runs
	// Telegram, on `init` before core's own connector settings.
	expect( entry.stages.telegram_setting ).toBe( entry.stages.telegram_owned );
	if ( entry.stages.telegram_connector !== null ) {
		expect( entry.stages.telegram_connector ).toBe(
			entry.stages.telegram_owned
		);
	}
}

function expectComplete( state ) {
	expect( state.markers ).toMatchObject( {
		deliveries: true,
		configuration: true,
		tables: true,
		history: true,
	} );
	expect( state.cleanupEvents ).toBe( 1 );
	expect( state.duplicateCron ).toEqual( [] );
	expect( state.imported ).toBe( 1 );
	expect( state.lockFree ).toBe( true );
}

test.describe( 'Event notification startup (#2059)', () => {
	test.describe.configure( { mode: 'serial' } );
	// Page, REST and WP-Cron requests start up the dedicated site.
	test.use( { extraHTTPHeaders: { [ FRESH_SITE_HEADER ]: SITE } } );

	let before;

	test.beforeAll( async () => {
		test.setTimeout( 180_000 );
		site = await installFreshSite( SITE, SITE_PLUGINS );
		await fixture( 'enable' );
	} );

	// Which code sent any mail, and what each startup logged.
	test.afterEach( async ( {}, testInfo ) => {
		if ( testInfo.status === testInfo.expectedStatus ) {
			return;
		}
		const state = await fixture( 'state' );
		await testInfo.attach( 'mail attempts', {
			body: JSON.stringify( state.mailAttempts, null, 2 ),
			contentType: 'application/json',
		} );
		await testInfo.attach( 'startup log', {
			body: JSON.stringify( state.log, null, 2 ),
			contentType: 'application/json',
		} );
	} );

	// Runs after failures too; a retry reinstalls the site from scratch.
	test.afterAll( async () => {
		test.setTimeout( 60_000 );
		await dropFreshSite( SITE );
	} );

	test( 'fresh installation takes over once from a WP-CLI startup', async () => {
		const seeded = await fixture( 'reset', 'fresh' );
		expect( seeded.seeded ).toBe( true );
		before = await fixture( 'state' );
		expect( before.markers.ownership ).toBe( false );

		const entry = await cliStartup();
		expectQuietStartup( entry );
		const after = await fixture( 'state' );
		expectComplete( after );
		expect( after.markers.telegram ).toBe( true );
		expect( after.markers.bulkEmail ).toBe( true );
		expect( after.settings ).toBe( before.settings );
		expect( after.claims ).toBeGreaterThanOrEqual( before.claims );
		// Taking over sends nothing.
		expect( after.mail ).toBe( before.mail );
		expect( after.telegram ).toBe( before.telegram );
		before = after;

		// A second startup finds nothing left to do.
		const repeated = await cliStartup();
		expectQuietStartup( repeated );
		expect( repeated.writes ).toEqual( [] );
		const again = await fixture( 'state' );
		expectComplete( again );
		expect( again.importedTotal ).toBe( after.importedTotal );
		expect( again.claims ).toBe( after.claims );
	} );

	test( 'a pending upgrade completes in a page request', async ( {
		request,
	} ) => {
		await fixture( 'reset', 'pending' );
		before = await fixture( 'state' );
		expect( before.markers.configuration ).toBe( false );

		expectQuietStartup( await httpStartup( request ) );
		const after = await fixture( 'state' );
		expectComplete( after );
		expect( after.markers.ownership ).toEqual( before.markers.ownership );
		expect( after.settings ).toBe( before.settings );
		expect( after.claims ).toBe( before.claims );
		expect( after.importedTotal ).toBe( before.importedTotal );
		expect( after.mail ).toBe( before.mail );
		expect( after.telegram ).toBe( before.telegram );

		// Both notification controllers answer administrators.
		const headers = {
			Authorization:
				'Basic ' +
				Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
					'base64'
				),
		};
		for ( const path of [ '', '/executions' ] ) {
			const response = await request.get(
				`/wp-json/fair-events/v1/event-notifications${ path }`,
				{ headers }
			);
			expect( response.status() ).toBe( 200 );
		}
	} );

	test( 'an interrupted import resumes without duplicating history', async () => {
		await fixture( 'reset', 'interrupted' );
		before = await fixture( 'state' );
		expect( before.markers.history ).toBe( false );
		expect( before.imported ).toBe( 1 );

		expectQuietStartup( await cliStartup() );
		expectQuietStartup( await cliStartup() );
		const after = await fixture( 'state' );
		expectComplete( after );
		expect( after.importedTotal ).toBe( before.importedTotal );
		expect( after.claims ).toBe( before.claims );
		expect( after.settings ).toBe( before.settings );
		expect( after.markers.ownership ).toEqual( before.markers.ownership );
		expect( after.mail ).toBe( before.mail );
	} );

	test( 'WP-Cron starts up quietly and runs the history cleanup', async ( {
		request,
	} ) => {
		expect( ( await fixture( 'due-cleanup' ) ).due ).toBe( true );
		before = await fixture( 'state' );

		const entry = await httpStartup( request, '/wp-cron.php' );
		expectQuietStartup( entry );
		expect( entry.cleanup_ran ).toBe( true );
		const after = await fixture( 'state' );
		expectComplete( after );
		expect( after.mail ).toBe( before.mail );
		expect( after.telegram ).toBe( before.telegram );
	} );

	test( 'missing recurring events are restored once on the next startup (#2064)', async ( {
		request,
	} ) => {
		const dropped = ( await fixture( 'drop-recurring' ) ).dropped;
		expect( Object.keys( dropped ).length ).toBeGreaterThan( 0 );
		before = await fixture( 'state' );

		// The first request restores them, with each interval in place.
		const restored = await cliStartup();
		expectQuietStartup( restored );
		expect(
			restored.stages.recurring.fair_events_cleanup_expired_ticket_signups
		).toBe( 1 );
		expect(
			restored.stages.recurring.fair_audience_cleanup_expired_signups
		).toBe( 1 );

		// Later startups keep them as they are.
		expectQuietStartup( await cliStartup() );
		expectQuietStartup( await httpStartup( request ) );

		await fixture( 'drop-recurring' );
		expectQuietStartup( await httpStartup( request ) );

		// Restoring sends nothing and changes no notification state.
		const after = await fixture( 'state' );
		expectComplete( after );
		expect( after.settings ).toBe( before.settings );
		expect( after.mail ).toBe( before.mail );
		expect( after.telegram ).toBe( before.telegram );
	} );

	test( 'a startup that finds the migration running leaves it alone', async ( {
		request,
	}, testInfo ) => {
		test.setTimeout( 180_000 );

		// The holder, the page request and the state reads run inside one
		// WP-CLI process: overlapping `wp-env run` calls broke the wp-env
		// environment for the rest of the CI shard (#2188).
		let contended;
		try {
			contended = await fixture( 'contend' );
		} finally {
			// Fails alone: the environment must still answer later specs.
			await expectUsableEnvironment();
		}
		await testInfo.attach( 'lock holder', {
			body: JSON.stringify( contended.holder ?? null, null, 2 ),
			contentType: 'application/json',
		} );
		expect(
			contended.ok,
			`Concurrent startup failed at "${ contended.stage }": ${ contended.error }\n` +
				`Lock holder: ${ JSON.stringify( contended.holder ?? null, null, 2 ) }`
		).toBe( true );

		before = contended.before;
		expect( before.markers.configuration ).toBe( false );
		expect( before.lockFree ).toBe( false );

		// The page request ran while the holder still held the lock.
		expect( contended.response ).toBeLessThan( 500 );
		const waiting = contended.startup;
		expect(
			waiting.diagnostics.filter( ( notice ) => notice.notifications )
		).toEqual( [] );
		// Not upgraded yet, so its worker waits; nothing else is touched.
		expect( waiting.stages.individual_email_worker ).toBe( false );
		expect( waiting.stages.cleanup_handler ).toBe( true );
		expect( waiting.writes ).toEqual( [] );
		const during = contended.during;
		expect( during.lockFree ).toBe( false );
		expect( during.markers.configuration ).toBe( false );
		expect( during.settings ).toBe( before.settings );
		expect( contended.holder.exitCode ).toBe( 0 );

		// Once the lock is free, the next startup finishes the takeover once.
		expectQuietStartup( await httpStartup( request ) );
		const after = await fixture( 'state' );
		expectComplete( after );
		expect( after.settings ).toBe( before.settings );
		expect( after.claims ).toBe( before.claims );
		expect( after.importedTotal ).toBe( before.importedTotal );
		expect( after.mail ).toBe( before.mail );
		expect( after.telegram ).toBe( before.telegram );

		// Another startup has nothing left to migrate or import.
		const repeated = await httpStartup( request );
		expectQuietStartup( repeated );
		expect( repeated.writes ).toEqual( [] );
		const again = await fixture( 'state' );
		expectComplete( again );
		expect( again.importedTotal ).toBe( after.importedTotal );
		expect( again.claims ).toBe( after.claims );
	} );
} );
