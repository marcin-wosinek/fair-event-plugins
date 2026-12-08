/**
 * E2E test for the weekly-summary opt-out preference on the public
 * manage-subscription page (#1157).
 *
 * Exercises the real save flow: navigates to the tokenized manage-subscription
 * URL as an anonymous visitor, unchecks the "Weekly summary of upcoming
 * events" checkbox, and submits the form — then verifies the stored
 * preference via the admin REST API while the email_profile stays
 * unaffected. Fixtures (participants, an event feed, weekly email settings)
 * are created via the admin REST API with the admin's Basic Auth
 * credentials (WP_ADMIN_USER / WP_ADMIN_PASSWORD). Teardown puts the weekly
 * email settings back over REST, then restores their options exactly and
 * reads them back, before it deletes the feed and the participants.
 */

import { test, expect, request } from '@playwright/test';
import {
	eventFixtures,
	optionSnapshot,
	restoreOptions,
	runTeardown,
} from './support/event-fixtures.js';
import { ADMIN_PASSWORD, ADMIN_USER } from './support/wp-cli.js';

const NOTIFICATIONS_PATH = '/wp-json/fair-events/v1/event-notifications';

/**
 * The weekly email's stored settings, the configuration index and the
 * summary Fair Audience reads.
 */
const BULK_EMAIL_OPTIONS = [
	'fair_events_notification_config_bulk_email',
	'fair_events_notification_configurations',
	'fair_events_notification_bulk_email',
];

const authHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

function uniqueEmail( prefix ) {
	return `${ prefix }+${ Date.now() }-${ Math.floor(
		Math.random() * 1e6
	) }@example.test`;
}

test.describe( 'Manage-subscription page — weekly summary opt-out', () => {
	let api;
	let participantId;
	let subscriptionUrl;
	let originalDigestConfig;
	let originalOptions;
	let sourceId;
	const fixtures = eventFixtures();

	const createParticipant = async ( data ) => {
		fixtures.participantEmail( data.email );
		const res = await api.post( '/wp-json/fair-audience/v1/participants', {
			headers: authHeaders,
			data,
		} );
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() ).id;
	};

	test.beforeAll( async ( { baseURL } ) => {
		// Read before any API connection is open: WP-CLI blocks.
		originalOptions = optionSnapshot( BULK_EMAIL_OPTIONS );
		api = await request.newContext( { baseURL } );

		// The weekly email is configured in Fair Events (Event notifications).
		// Save its settings and turn it on so the preference is shown on the
		// manage page; turning it on needs an event source.
		const configRes = await api.get( NOTIFICATIONS_PATH, {
			headers: authHeaders,
		} );
		expect( configRes.ok() ).toBeTruthy();
		originalDigestConfig = ( await configRes.json() ).channels.bulk_email;
		const sourceSlug = `weekly-summary-${ Date.now() }`;
		const sourceRes = await api.post( '/wp-json/fair-events/v1/sources', {
			headers: authHeaders,
			data: {
				name: 'Weekly summary opt-out source',
				slug: sourceSlug,
				enabled: true,
				data_sources: [
					{
						source_type: 'categories',
						config: { category_ids: [ 1 ] },
					},
				],
			},
		} );
		expect( sourceRes.ok() ).toBeTruthy();
		sourceId = ( await sourceRes.json() ).id;
		const enableRes = await api.post(
			`${ NOTIFICATIONS_PATH }/bulk-email`,
			{
				headers: authHeaders,
				data: { enabled: true, source_slug: sourceSlug },
			}
		);
		expect( enableRes.ok() ).toBeTruthy();

		// A confirmed marketing subscriber so the checkbox renders checked and
		// enabled by default.
		participantId = await createParticipant( {
			name: 'Weekly Summary Opt-out Test',
			email: uniqueEmail( 'weekly-summary' ),
			email_profile: 'marketing',
		} );

		const urlRes = await api.get(
			`/wp-json/fair-audience/v1/participants/${ participantId }/subscription-url`,
			{ headers: authHeaders }
		);
		expect( urlRes.ok() ).toBeTruthy();
		subscriptionUrl = ( await urlRes.json() ).url;
	} );

	test.afterAll( () =>
		runTeardown( [
			[
				'switch the weekly email back',
				async () => {
					if ( ! originalDigestConfig ) {
						return;
					}
					// Through REST, so its scheduled send follows the setting.
					const res = await api.post(
						`${ NOTIFICATIONS_PATH }/bulk-email`,
						{
							headers: authHeaders,
							data: {
								enabled: originalDigestConfig.enabled,
								source_slug: originalDigestConfig.source_slug,
							},
						}
					);
					expect( res.ok() ).toBeTruthy();
				},
			],
			[
				'restore the weekly email options',
				() => originalOptions && restoreOptions( originalOptions ),
			],
			[
				'delete the event feed',
				async () => {
					if ( ! sourceId ) {
						return;
					}
					const res = await api.delete(
						`/wp-json/fair-events/v1/sources/${ sourceId }`,
						{ headers: authHeaders }
					);
					expect( res.ok() ).toBeTruthy();
				},
			],
			[ 'remove participants', () => fixtures.remove() ],
			[ 'close API context', () => api?.dispose() ],
		] )
	);

	test( 'unchecking and saving persists the opt-out without touching email_profile', async ( {
		page,
	} ) => {
		await page.goto( subscriptionUrl );

		const summaryCheckbox = page.locator( '#fair-audience-weekly-summary' );
		await expect( summaryCheckbox ).toBeVisible();
		await expect( summaryCheckbox ).toBeChecked();
		await expect( summaryCheckbox ).toBeEnabled();

		await summaryCheckbox.uncheck();
		await page.click( '.fair-audience-subscription-submit' );

		await expect(
			page.locator( '.fair-audience-subscription-message.success' )
		).toBeVisible();

		const afterUncheck = page.locator( '#fair-audience-weekly-summary' );
		await expect( afterUncheck ).not.toBeChecked();

		const getRes = await api.get(
			`/wp-json/fair-audience/v1/participants/${ participantId }`,
			{ headers: authHeaders }
		);
		expect( getRes.ok() ).toBeTruthy();
		const participant = await getRes.json();
		expect( participant.email_profile ).toBe( 'marketing' );
		expect( participant.weekly_summary_opt_out ).toBe( true );

		// Re-checking and saving re-subscribes them to the summary.
		await page.goto( subscriptionUrl );
		const recheckCheckbox = page.locator( '#fair-audience-weekly-summary' );
		await recheckCheckbox.check();
		await page.click( '.fair-audience-subscription-submit' );
		await expect(
			page.locator( '.fair-audience-subscription-message.success' )
		).toBeVisible();

		const getResAfter = await api.get(
			`/wp-json/fair-audience/v1/participants/${ participantId }`,
			{ headers: authHeaders }
		);
		const participantAfter = await getResAfter.json();
		expect( participantAfter.weekly_summary_opt_out ).toBe( false );
	} );

	test( 'choosing event feeds is saved and kept on later saves', async ( {
		page,
	} ) => {
		const participantState = async () =>
			(
				await api.get(
					`/wp-json/fair-audience/v1/participants/${ participantId }`,
					{ headers: authHeaders }
				)
			).json();

		await page.goto( subscriptionUrl );

		const feed = page.getByRole( 'checkbox', {
			name: 'Weekly summary opt-out source',
		} );

		// No "all weekly emails" choice: feeds are always chosen explicitly.
		await expect(
			page.getByRole( 'radio', { name: /All weekly emails/ } )
		).toHaveCount( 0 );
		await expect( feed ).toBeEnabled();
		await expect( feed ).not.toBeChecked();

		await feed.check();
		await page.click( '.fair-audience-subscription-submit' );
		await expect(
			page.locator( '.fair-audience-subscription-message.success' )
		).toBeVisible();

		let stored = await participantState();
		expect( stored.weekly_feed_mode ).toBe( 'selected' );
		expect( stored.weekly_feed_ids ).toEqual( [ Number( sourceId ) ] );

		// The page shows the stored choice again.
		await page.goto( subscriptionUrl );
		await expect( feed ).toBeChecked();

		// Turning the weekly summary off keeps the feed choice.
		await page.locator( '#fair-audience-weekly-summary' ).uncheck();
		await expect( feed ).toBeDisabled();
		await page.click( '.fair-audience-subscription-submit' );
		await expect(
			page.locator( '.fair-audience-subscription-message.success' )
		).toBeVisible();

		stored = await participantState();
		expect( stored.weekly_summary_opt_out ).toBe( true );
		expect( stored.weekly_feed_ids ).toEqual( [ Number( sourceId ) ] );

		// Turning marketing off keeps the feeds.
		await page.goto( subscriptionUrl );
		await page.locator( '#fair-audience-weekly-summary' ).check();
		await page
			.locator( 'input[name="email_profile"][value="minimal"]' )
			.check();
		await expect( feed ).toBeEnabled();
		await page.click( '.fair-audience-subscription-submit' );
		await expect(
			page.locator( '.fair-audience-subscription-message.success' )
		).toBeVisible();

		stored = await participantState();
		expect( stored.email_profile ).toBe( 'minimal' );
		expect( stored.weekly_summary_opt_out ).toBe( false );
		expect( stored.weekly_feed_ids ).toEqual( [ Number( sourceId ) ] );

		// Choosing no feeds is kept as no feeds, and keeps marketing as it is.
		await page.goto( subscriptionUrl );
		await page
			.locator( 'input[name="email_profile"][value="marketing"]' )
			.check();
		await feed.uncheck();
		await page.click( '.fair-audience-subscription-submit' );
		await expect(
			page.locator( '.fair-audience-subscription-message.success' )
		).toBeVisible();

		stored = await participantState();
		expect( stored.email_profile ).toBe( 'marketing' );
		expect( stored.weekly_feed_mode ).toBe( 'selected' );
		expect( stored.weekly_feed_ids ).toEqual( [] );
	} );

	test( 'preferences stay usable for a minimal-profile subscriber', async ( {
		page,
	} ) => {
		const minimalId = await createParticipant( {
			name: 'Minimal Profile Test',
			email: uniqueEmail( 'minimal-profile' ),
			email_profile: 'minimal',
		} );

		const urlRes = await api.get(
			`/wp-json/fair-audience/v1/participants/${ minimalId }/subscription-url`,
			{ headers: authHeaders }
		);
		const minimalUrl = ( await urlRes.json() ).url;

		await page.goto( minimalUrl );
		await expect(
			page.locator( '#fair-audience-weekly-summary-wrap' )
		).toBeVisible();
		await expect(
			page.locator( '#fair-audience-weekly-summary' )
		).toBeEnabled();
		await expect(
			page.getByRole( 'checkbox', {
				name: 'Weekly summary opt-out source',
			} )
		).toBeEnabled();
	} );
} );
