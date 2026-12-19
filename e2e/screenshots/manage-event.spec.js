/**
 * Screenshots of every Manage Event tab for UX review (#2043).
 *
 * Run through `npm run screenshots:manage-event`, which owns the isolated
 * test site, sets FAIR_MANAGE_EVENT_SCREENSHOTS_DIR to a fresh run directory
 * and assembles the index and contact sheet from the records written here.
 * Without that variable the spec is skipped, so the regular E2E suite does
 * not produce screenshots.
 *
 * The demo fixture (e2e/mu-plugins/scripts/manage-event-demo.php) stores the
 * site's settings on the site itself before it switches the site and the
 * administrator to English and turns on the external HTTP guard and every
 * feature a conditional tab needs. It first recovers a run that was killed,
 * and refuses to seed unless mail is captured and Mollie is doubled.
 * Everything is put back afterwards: here, and once more by the runner, which
 * also covers an interrupted Playwright process.
 *
 * Each capture writes `results/<image>.json`. An image counts only
 * when it is selected, its demo data is visible, no REST request failed, no
 * spinner or error notice is left, fonts and images have loaded and the page
 * has stopped changing. See docs/manage-event-screenshots.md.
 */

import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { test, expect } from '@playwright/test';
import {
	ADMIN_PASSWORD,
	ADMIN_USER,
	runScript,
	wpCli,
} from '../support/wp-cli.js';
import {
	LOCALE,
	MANAGE_EVENT_IMAGES,
	MANAGE_EVENT_TABS,
	SCENARIO,
	VIEWPORT,
	checkTabCoverage,
	describeCoverage,
	imageTitle,
	screenshotFilename,
	tabOf,
} from './manage-event-tabs.js';

const RUN_DIR = process.env.FAIR_MANAGE_EVENT_SCREENSHOTS_DIR;
const RESULTS_DIR = RUN_DIR && path.join( RUN_DIR, 'results' );

/** Options holding each plugin's feature switches, recorded in the index. */
const FEATURE_OPTIONS = [
	'fair_events_features',
	'fair_events_experimental_features',
	'fair_audience_experimental_features',
];
const REQUIRED_PLUGINS = [
	'fair-events',
	'fair-events-experimental',
	'fair-audience',
	'fair-audience-experimental',
	'fair-finance',
	'fair-payments-connector',
];

/** Admin notices from the test site's own setup, not from Manage Event. */
const HIDE_SITE_NOTICES = `
	#wpbody-content > .notice,
	#wpbody-content > .error,
	#wpbody-content > .updated { display: none !important; }
`;

function writeRecord( name, record ) {
	fs.mkdirSync( RESULTS_DIR, { recursive: true } );
	fs.writeFileSync(
		path.join( RESULTS_DIR, `${ name }.json` ),
		`${ JSON.stringify( record, null, '\t' ) }\n`
	);
}

function readJsonOption( option ) {
	const out = wpCli( `option get ${ option } --format=json`, {
		allowFailure: true,
	} ).trim();
	try {
		const value = JSON.parse( out.split( '\n' ).pop() );
		return value && ! Array.isArray( value ) ? value : {};
	} catch {
		return {};
	}
}

/** Run one action of the demo fixture. */
const runDemo = ( action ) =>
	runScript( 'manage-event-demo.php', 'E2E_MANAGE_EVENT_DEMO', action );

/** First line of an error, without terminal colors. */
const failureReason = ( error ) =>
	stripVTControlCharacters( String( error.message || error ) ).split(
		'\n'
	)[ 0 ];

/** The `Error:` line WP-CLI printed for a failed command, or the first line. */
const commandFailureReason = ( error ) =>
	String( error.message || error ).match( /^Error: .+$/m )?.[ 0 ] ??
	failureReason( error );

function readValue( args ) {
	return (
		wpCli( args, { allowFailure: true } ).trim().split( '\n' ).pop() || ''
	);
}

const MANAGE_EVENT_PAGE = 'fair-events-manage-event';
const manageEventUrl = ( eventDateId, tab ) =>
	`/wp-admin/admin.php?page=${ MANAGE_EVENT_PAGE }&event_date_id=${ eventDateId }&tab=${ tab }`;

/**
 * Log in straight to a tab of the demo event. Passing through the dashboard
 * would abort its background requests, which then look like failed ones. The
 * browser may only reach the test site: requests to any other host are
 * aborted, like the server-side external HTTP guard does.
 */
async function openManageEvent( page, eventDateId, tab ) {
	const siteHost = new URL(
		process.env.WP_BASE_URL || 'http://localhost:8889'
	).host;
	await page.route(
		( url ) => url.host !== siteHost,
		( route ) => route.abort( 'blockedbyclient' )
	);
	const target = manageEventUrl( eventDateId, tab );
	await page.goto(
		`/wp-login.php?redirect_to=${ encodeURIComponent( target ) }`
	);
	// wp-login.php focuses the username field with a delay, which can send
	// the password there.
	await expect( async () => {
		await page.fill( '#user_login', ADMIN_USER );
		await page.fill( '#user_pass', ADMIN_PASSWORD );
		expect( await page.inputValue( '#user_login' ) ).toBe( ADMIN_USER );
		expect( await page.inputValue( '#user_pass' ) ).toBe( ADMIN_PASSWORD );
	} ).toPass( { timeout: 5000 } );
	await Promise.all( [
		page.waitForURL(
			( url ) => url.searchParams.get( 'page' ) === MANAGE_EVENT_PAGE,
			{ waitUntil: 'load' }
		),
		page.click( '#wp-submit' ),
	] );
}

/**
 * Wait until fonts and images have loaded and the page content has not
 * changed for half a second (charts finish animating, late requests render).
 */
async function waitForSettledPage( page ) {
	await page.evaluate( () => document.fonts.ready.then( () => null ) );
	// Lazy images below the fold load only once scrolled to, so they are
	// asked to load now; one that has not loaded after 10 s fails the tab.
	await page.evaluate( () =>
		document
			.querySelectorAll( 'img[loading="lazy"]' )
			.forEach( ( image ) => {
				image.loading = 'eager';
			} )
	);
	await expect
		.poll(
			() =>
				page.evaluate( () =>
					Array.from( document.images )
						.filter(
							( image ) =>
								! image.complete || image.naturalWidth === 0
						)
						.map( ( image ) => image.currentSrc || image.src )
				),
			{ message: 'images that did not load', timeout: 10000 }
		)
		.toEqual( [] );
	const fontsLoaded = await page.evaluate(
		() => document.fonts.status === 'loaded'
	);
	expect( fontsLoaded, 'web fonts finished loading' ).toBe( true );

	let previous = '';
	let stableSince = Date.now();
	const deadline = Date.now() + 15000;
	while ( Date.now() < deadline ) {
		const snapshot = await page.evaluate(
			() => document.querySelector( '#wpbody-content' )?.innerHTML || ''
		);
		if ( snapshot !== previous ) {
			previous = snapshot;
			stableSince = Date.now();
		} else if ( Date.now() - stableSince >= 500 ) {
			return;
		}
		await page.waitForTimeout( 100 );
	}
	throw new Error( 'The page kept changing for 15 seconds.' );
}

test.describe( 'Manage Event screenshots', () => {
	test.skip(
		! RUN_DIR,
		'Run through `npm run screenshots:manage-event` to generate screenshots.'
	);
	test.use( {
		viewport: { width: VIEWPORT.width, height: VIEWPORT.height },
	} );

	let demo;

	test.beforeAll( () => {
		test.setTimeout( 180 * 1000 );
		try {
			const active = JSON.parse(
				readValue(
					'plugin list --status=active --field=name --format=json'
				)
			);
			const inactive = REQUIRED_PLUGINS.filter(
				( plugin ) => ! active.includes( plugin )
			);
			if ( inactive.length ) {
				throw new Error(
					`Required plugins are not active on the test site: ${ inactive.join(
						', '
					) }`
				);
			}

			// Two calls: features install their tables when WordPress
			// loads with them on.
			const { recovered } = runDemo( `begin ${ ADMIN_USER }` );
			if ( recovered ) {
				process.stdout.write(
					'Recovered the test site from an interrupted screenshot run.\n'
				);
			}
			demo = runDemo( `seed ${ ADMIN_USER }` );

			const plugins = JSON.parse(
				readValue(
					'plugin list --status=active --fields=name,version --format=json'
				)
			);
			fs.mkdirSync( RUN_DIR, { recursive: true } );
			fs.writeFileSync(
				path.join( RUN_DIR, 'context.json' ),
				`${ JSON.stringify(
					{
						scenario: SCENARIO,
						locale: LOCALE,
						viewport: VIEWPORT,
						wordpress: readValue( 'core version' ),
						plugins,
						features: Object.fromEntries(
							FEATURE_OPTIONS.map( ( option ) => [
								option,
								readJsonOption( option ),
							] )
						),
						protections: demo.protections,
						demo: {
							title: demo.title,
							eventDateId: demo.eventDateId,
							paidTickets: demo.paidTickets,
							organizer: demo.organizer,
							teamMembers: demo.teamMembers,
							photos: demo.photos,
							marketing: demo.marketing,
						},
					},
					null,
					'\t'
				) }\n`
			);
		} catch ( error ) {
			writeRecord( '_setup', {
				status: 'failed',
				error: commandFailureReason( error ),
			} );
			throw error;
		}
	} );

	test.afterAll( () => {
		runDemo( 'finish' );
	} );

	/**
	 * Open an image's tab, wait for its demo data and take the screenshot.
	 *
	 * @param {import('@playwright/test').Page} page  Playwright page.
	 * @param {Object}                          image Manifest image.
	 */
	async function capture( page, image ) {
		const tab = tabOf( image );
		const file = screenshotFilename( image );
		const failedRequests = [];
		page.on( 'response', ( response ) => {
			if (
				response.status() >= 400 &&
				response.url().includes( '/wp-json/' )
			) {
				failedRequests.push(
					`${ response.status() } ${ response.url() }`
				);
			}
		} );
		page.on( 'requestfailed', ( request ) => {
			failedRequests.push(
				`${ request.failure()?.errorText } ${ request.url() }`
			);
		} );

		try {
			await openManageEvent( page, demo.eventDateId, tab.name );
			await page.addStyleTag( { content: HIDE_SITE_NOTICES } );

			await expect(
				page.getByRole( 'tab', { name: tab.title, exact: true } )
			).toHaveAttribute( 'aria-selected', 'true' );
			const panel = page.getByRole( 'tabpanel' );
			for ( const locator of tab.ready( panel, demo ) ) {
				await expect( locator ).toBeVisible( { timeout: 20000 } );
			}
			for ( const section of image.sections.filter(
				( { shown } ) => shown
			) ) {
				for ( const locator of section.locator( panel, demo ) ) {
					await expect(
						locator,
						`Overview section "${ section.name }" is missing its demo data`
					).toBeVisible( { timeout: 20000 } );
				}
			}
			await expect( page.locator( '.components-spinner' ) ).toHaveCount(
				0
			);
			await expect(
				panel.locator( '.components-notice.is-error' )
			).toHaveCount( 0 );
			await waitForSettledPage( page );
			// A full-page capture of a taller page resizes the charts and
			// restarts their animation, so the viewport takes the page's
			// height first and the page settles again at that size.
			const height = await page.evaluate(
				() => document.documentElement.scrollHeight
			);
			await page.setViewportSize( {
				width: VIEWPORT.width,
				height: Math.max( VIEWPORT.height, height ),
			} );
			await waitForSettledPage( page );
			// Checked once the page has settled, so a late section counts.
			for ( const section of image.sections.filter(
				( { shown } ) => ! shown
			) ) {
				for ( const locator of section.locator( panel, demo ) ) {
					await expect(
						locator,
						`Overview section "${ section.name }" is shown in the ${ image.variant } image`
					).toHaveCount( 0 );
				}
			}
			expect( failedRequests, 'failed requests' ).toEqual( [] );

			await page.screenshot( {
				path: path.join( RUN_DIR, file ),
				fullPage: true,
			} );
			writeRecord( image.id, {
				image: image.id,
				tab: tab.name,
				status: 'passed',
				file,
				capturedAt: new Date().toISOString(),
			} );
		} catch ( error ) {
			writeRecord( image.id, {
				image: image.id,
				tab: tab.name,
				status: 'failed',
				file: null,
				error: failureReason( error ),
				failedRequests,
			} );
			throw error;
		}
	}

	// Runs before the rest: tests run in file order, in one worker.
	for ( const image of MANAGE_EVENT_IMAGES.filter(
		( { optionalFeatures } ) => ! optionalFeatures
	) ) {
		test( `captures ${ imageTitle( image ) }`, async ( { page } ) => {
			try {
				runDemo( 'optional-features off' );
				await capture( page, image );
			} finally {
				runDemo( 'optional-features on' );
			}
		} );
	}

	test( 'Manage Event offers every tab in the manifest', async ( {
		page,
	} ) => {
		await openManageEvent( page, demo.eventDateId, 'event-details' );
		await expect( page.getByRole( 'tab' ).first() ).toBeVisible();

		const offered = await page.getByRole( 'tab' ).evaluateAll( ( tabs ) =>
			tabs.map( ( tab ) => ( {
				name: tab.id.replace( /^tab-panel-\d+-/, '' ),
				title: tab.textContent.trim(),
				disabled:
					tab.disabled ||
					tab.getAttribute( 'aria-disabled' ) === 'true',
			} ) )
		);
		const coverage = checkTabCoverage( MANAGE_EVENT_TABS, offered );
		writeRecord( '_coverage', { ...coverage, offered } );
		expect( coverage.ok, describeCoverage( coverage ) ).toBe( true );
		expect(
			offered.map( ( tab ) => tab.name ),
			'tab order on Manage Event'
		).toEqual( MANAGE_EVENT_TABS.map( ( tab ) => tab.name ) );
	} );

	for ( const image of MANAGE_EVENT_IMAGES.filter(
		( { optionalFeatures } ) => optionalFeatures
	) ) {
		test( `captures ${ imageTitle( image ) }`, async ( { page } ) => {
			await capture( page, image );
		} );
	}
} );
