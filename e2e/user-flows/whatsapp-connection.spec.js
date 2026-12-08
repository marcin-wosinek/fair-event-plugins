/**
 * E2E: connect WhatsApp manually and send a test template (#1923), then set
 * up the delivery-update webhook and follow a send to delivery (#1924).
 *
 * An administrator saves the access token in Settings → Connectors, enters
 * the WhatsApp Business Account ID and Phone Number ID on Fair Events →
 * WhatsApp, validates the connection, and sends an approved template to a
 * recipient who agreed to it. Replacing the token in Connectors invalidates
 * the validation; removing it blocks validation with the reason. The page is
 * also driven at a phone-sized viewport. No request reaches Meta —
 * lib/whatsapp-http-double.php answers graph.facebook.com for a synthetic
 * account and logs each request without the token.
 *
 * Delivery callbacks are posted to the site's webhook signed with the App
 * Secret saved through the page, as Meta would send them. The setup steps
 * link to the App Dashboard pages resolved from the token (#2132); a token
 * the double refuses those lookups for leaves the written steps alone.
 *
 * An administrator's saved default test number fills in the recipient on
 * later visits, and a one-time override leaves it unchanged (#2414).
 *
 * The connection is behind the default-off `whatsapp` bundle (#2076): the
 * suite turns it on and restores its previous state afterwards.
 *
 * Run: `npm run test:e2e:local -- e2e/user-flows/whatsapp-connection.spec.js`.
 */

import { createHmac } from 'node:crypto';
import { test, expect } from '../support/fixtures.js';
import { wpCli, loginAsAdmin } from '../support/wp-cli.js';
import { setExperimentalFeature } from '../support/experimental-features.js';

const TOKEN = 'e2e-whatsapp-browser-token-0123456789';
const REPLACEMENT = 'e2e-whatsapp-browser-replacement-9876543210';
const TOKEN_OPTION = 'fair_events_experimental_whatsapp_access_token';
const PAGE_URL = '/wp-admin/admin.php?page=fair-events-whatsapp';
const CONNECTORS_URL = '/wp-admin/options-connectors.php';
const AUTHORIZED = 'The recipient agreed to receive this test message.';
const APP_SECRET = 'abcdef0123456789abcdef0123456789';
const VERIFY_TOKEN = 'e2e-browser-verify-token';
const NO_APP_TOKEN = 'e2e-whatsapp-browser-noapp-token-0123456789';
const DEFAULT_META = '_fair_events_experimental_whatsapp_test_recipient';
const LINK_TRANSIENTS = [
	'fair_events_experimental_whatsapp_app_id',
	'fair_events_experimental_whatsapp_business_id',
];

const OPTIONS = [
	TOKEN_OPTION,
	'fair_events_experimental_whatsapp_waba_id',
	'fair_events_experimental_whatsapp_phone_number_id',
	'fair_events_experimental_whatsapp_validation',
	'fair_events_experimental_whatsapp_webhook',
	'fair_events_experimental_whatsapp_app_secret',
	'fair_events_experimental_whatsapp_verify_token',
	'fair_e2e_whatsapp_requests',
];

/** Remove every recorded send and waiting callback. */
function emptyDeliveries() {
	wpCli(
		`eval 'global $wpdb; foreach ( array( "fair_events_whatsapp_deliveries", "fair_events_whatsapp_unmatched" ) as $t ) { $wpdb->query( "DELETE FROM {$wpdb->prefix}$t" ); }'`
	);
}

/**
 * A signed delivery status callback, as Meta posts it.
 *
 * @param {import('@playwright/test').APIRequestContext} request Request context.
 * @param {string}                                       id      Message ID.
 * @param {string}                                       status  Status.
 * @return {Promise<import('@playwright/test').APIResponse>} Response.
 */
function postStatus( request, id, status ) {
	const raw = JSON.stringify( {
		object: 'whatsapp_business_account',
		entry: [
			{
				id: '100000000000001',
				changes: [
					{
						field: 'messages',
						value: {
							messaging_product: 'whatsapp',
							metadata: { phone_number_id: '200000000000002' },
							statuses: [
								{
									id,
									status,
									timestamp: String(
										Math.floor( Date.now() / 1000 )
									),
								},
							],
						},
					},
				],
			},
		],
	} );
	return request.post(
		'/wp-json/fair-events-experimental/v1/whatsapp/webhook',
		{
			headers: {
				'Content-Type': 'application/json',
				'X-Hub-Signature-256':
					'sha256=' +
					createHmac( 'sha256', APP_SECRET )
						.update( raw )
						.digest( 'hex' ),
			},
			data: raw,
		}
	);
}

/** Test sends the double received. */
function sentMessages() {
	const out = wpCli( 'option get fair_e2e_whatsapp_requests --format=json', {
		allowFailure: true,
	} ).trim();
	const start = out.indexOf( '[' );
	return start < 0
		? []
		: JSON.parse( out.slice( start ) ).filter(
				( r ) => 'POST' === r.method
			);
}

/**
 * The WhatsApp connector on the Connectors screen.
 *
 * @param {import('@playwright/test').Page} page Playwright page.
 * @return {import('@playwright/test').Locator} Connector card.
 */
function whatsappConnector( page ) {
	return page.getByRole( 'group', { name: 'WhatsApp' } );
}

/**
 * Save a token in Connectors, replacing any saved one.
 *
 * @param {import('@playwright/test').Page} page  Playwright page.
 * @param {string}                          token Token.
 */
async function saveTokenInConnectors( page, token ) {
	await page.goto( CONNECTORS_URL );
	const connector = whatsappConnector( page );
	const edit = connector.getByRole( 'button', { name: 'Edit' } );
	// Wait for the card to render before choosing a path.
	await expect(
		connector.getByRole( 'button', { name: /^(Edit|Set up)$/ } )
	).toBeVisible();
	if ( await edit.isVisible() ) {
		await edit.click();
		await connector
			.getByRole( 'button', { name: 'Remove and replace' } )
			.click();
		await expect( connector.getByText( 'Connected' ) ).toHaveCount( 0 );
	} else {
		await connector.getByRole( 'button', { name: 'Set up' } ).click();
	}
	if ( token ) {
		await connector.getByLabel( 'API Key' ).fill( token );
		await connector.getByRole( 'button', { name: 'Save' } ).click();
		await expect( connector.getByText( 'Connected' ) ).toBeVisible();
	}
}

test.describe( 'WhatsApp connection', () => {
	const reset = () => {
		for ( const option of OPTIONS ) {
			wpCli( `option delete ${ option }`, { allowFailure: true } );
		}
		for ( const name of LINK_TRANSIENTS ) {
			wpCli( `transient delete ${ name }`, { allowFailure: true } );
		}
		emptyDeliveries();
		wpCli( `user meta delete admin ${ DEFAULT_META }`, {
			allowFailure: true,
		} );
	};

	let previousFeature;

	test.beforeAll( () => {
		previousFeature = setExperimentalFeature( 'whatsapp', true );
		reset();
	} );

	test.afterAll( () => {
		reset();
		setExperimentalFeature( 'whatsapp', previousFeature );
	} );

	test( 'an administrator connects, validates and sends a test template', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );

		// Without a token the page says where to add one.
		await page.goto( PAGE_URL );
		await expect(
			page.getByRole( 'heading', { name: 'WhatsApp', level: 1 } )
		).toBeVisible();
		await expect(
			page
				.getByText(
					'No WhatsApp access token is configured. Add one in Connectors.'
				)
				.first()
		).toBeVisible();
		await expect( page.getByLabel( /access token/i ) ).toHaveCount( 0 );

		await saveTokenInConnectors( page, TOKEN );
		expect( await page.content() ).not.toContain( TOKEN );

		// Save the IDs; they are saved, not validated yet.
		await page.goto( PAGE_URL );
		await page
			.getByLabel( 'WhatsApp Business Account ID' )
			.fill( '100000000000001' );
		await page.getByLabel( 'Phone Number ID' ).fill( '300000000000003' );
		await expect(
			page.getByRole( 'button', { name: 'Validate connection' } )
		).toBeDisabled();
		await page.getByRole( 'button', { name: 'Save settings' } ).click();
		await expect(
			page.getByText( 'Settings saved, not validated.' )
		).toBeVisible();

		// A number of another account is reported as a mismatch.
		await page
			.getByRole( 'button', { name: 'Validate connection' } )
			.click();
		await expect(
			page
				.getByText(
					'This Phone Number ID belongs to a different WhatsApp Business Account. Use two IDs from the same account.'
				)
				.first()
		).toBeVisible();
		await expect(
			page.getByRole( 'button', { name: 'Send test template' } )
		).toBeDisabled();

		// Fix the Phone Number ID and validate.
		await page.getByLabel( 'Phone Number ID' ).fill( '200000000000002' );
		await page.getByRole( 'button', { name: 'Save settings' } ).click();
		await expect(
			page.getByText( 'Settings saved, not validated.' )
		).toBeVisible();
		await page
			.getByRole( 'button', { name: 'Validate connection' } )
			.click();
		await expect(
			page
				.getByText(
					/Connection validated: the token can read this account and its selected number, Fair Events E2E \(\+34 600 000 002\)\./
				)
				.first()
		).toBeVisible();
		expect( await page.content() ).not.toContain( TOKEN );

		// Only parameterless approved templates are offered.
		const templates = page.getByLabel( 'Template' );
		await expect(
			templates.getByRole( 'option', { name: 'hello_world (en_US)' } )
		).toBeAttached();
		await expect(
			templates.getByRole( 'option', { name: /event_reminder/ } )
		).toHaveCount( 0 );

		// The send waits for the recipient's authorization.
		await templates.selectOption( 'hello_world|en_US' );
		await page.getByLabel( 'Recipient number' ).fill( '+34 600 000 123' );
		const send = page.getByRole( 'button', { name: 'Send test template' } );
		await expect( send ).toBeDisabled();
		await page.getByLabel( AUTHORIZED ).check();
		await send.click();
		await expect(
			page.getByRole( 'heading', { name: 'Accepted by WhatsApp' } )
		).toBeVisible();
		await expect(
			page.getByText( /This does not confirm delivery/ )
		).toBeVisible();
		await expect(
			page.getByText( /template for ••••••••123\./ )
		).toBeVisible();
		await expect( page.getByLabel( AUTHORIZED ) ).not.toBeChecked();
		await expect( send ).toBeDisabled();
		expect( sentMessages() ).toEqual( [
			expect.objectContaining( {
				to: '34600000123',
				template: 'hello_world',
				language: 'en_US',
				token_suffix: TOKEN.slice( -4 ),
			} ),
		] );

		// Replacing the token invalidates the validation.
		await saveTokenInConnectors( page, REPLACEMENT );
		await page.goto( PAGE_URL );
		await expect(
			page.getByText( 'Settings saved, not validated.' )
		).toBeVisible();
		await expect(
			page.getByRole( 'button', { name: 'Send test template' } )
		).toBeDisabled();

		// Removing it blocks validation and says why; the IDs stay.
		await saveTokenInConnectors( page, '' );
		await page.goto( PAGE_URL );
		await expect(
			page.getByText(
				'Add a WhatsApp access token in Connectors before validating the connection.'
			)
		).toBeVisible();
		await expect(
			page.getByRole( 'button', { name: 'Validate connection' } )
		).toBeDisabled();
		await expect( page.getByLabel( 'Phone Number ID' ) ).toHaveValue(
			'200000000000002'
		);
	} );

	test( 'an administrator sets up delivery updates and follows a send to delivery', async ( {
		page,
	} ) => {
		wpCli( `option update ${ TOKEN_OPTION } ${ TOKEN }` );
		wpCli(
			'option update fair_events_experimental_whatsapp_waba_id 100000000000001'
		);
		wpCli(
			'option update fair_events_experimental_whatsapp_phone_number_id 200000000000002'
		);
		await loginAsAdmin( page );
		await page.goto( PAGE_URL );

		// Setup instructions with the callback URL; nothing verified yet.
		await expect(
			page.getByRole( 'heading', { name: 'Delivery updates' } )
		).toBeVisible();
		await expect( page.getByLabel( 'Callback URL' ) ).toHaveValue(
			/fair-events-experimental\/v1\/whatsapp\/webhook$/
		);
		await expect(
			page.getByText( /^Not verified: Meta has not checked/ ).first()
		).toBeVisible();
		await expect(
			page.getByText( /^No updates received yet/ ).first()
		).toBeVisible();

		// Each step links to its App Dashboard page, in a new tab.
		const basic = page.getByRole( 'link', {
			name: /Open App settings → Basic/,
		} );
		const configuration = page.getByRole( 'link', {
			name: /Open webhook configuration/,
		} );
		await expect( basic ).toHaveAttribute(
			'href',
			'https://developers.facebook.com/apps/500000000000005/settings/basic/'
		);
		await expect( configuration ).toHaveAttribute(
			'href',
			'https://developers.facebook.com/apps/500000000000005/use_cases/customize/wa-settings/?use_case_enum=WHATSAPP_BUSINESS_MESSAGING&product_route=whatsapp-business&business_id=700000000000007&selected_tab=wa-settings'
		);
		await expect( configuration ).toHaveAttribute( 'target', '_blank' );
		expect( await page.content() ).not.toContain( TOKEN );

		// Save both credentials; they are not shown back.
		await page.getByLabel( 'App Secret' ).fill( APP_SECRET );
		await page.getByLabel( 'Verify token' ).fill( VERIFY_TOKEN );
		await page
			.getByRole( 'button', { name: 'Save webhook settings' } )
			.click();
		await expect(
			page.getByText( /^Webhook settings saved\./ ).first()
		).toBeVisible();
		await expect( page.getByLabel( 'App Secret' ) ).toHaveValue( '' );
		expect( await page.content() ).not.toContain( APP_SECRET );

		// Meta verifies the callback URL.
		const verify = await page.request.get(
			'/wp-json/fair-events-experimental/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=' +
				VERIFY_TOKEN +
				'&hub.challenge=987654'
		);
		expect( await verify.text() ).toBe( '987654' );
		await page.reload();
		await expect(
			page.getByText( /^Verified: Meta checked/ ).first()
		).toBeVisible();
		await expect(
			page.getByText( /^No updates received yet/ ).first()
		).toBeVisible();

		// Send a test template: it is listed as accepted, not delivered.
		await page
			.getByRole( 'button', { name: 'Validate connection' } )
			.click();
		await expect(
			page.getByText( /Connection validated/ ).first()
		).toBeVisible();
		await page.getByLabel( 'Template' ).selectOption( 'hello_world|en_US' );
		await page.getByLabel( 'Recipient number' ).fill( '+34 600 000 125' );
		await page.getByLabel( AUTHORIZED ).check();
		await page
			.getByRole( 'button', { name: 'Send test template' } )
			.click();
		const messages = page.getByRole( 'list', { name: 'Recent messages' } );
		await expect(
			messages.getByText( 'Accepted', { exact: true } )
		).toBeVisible();
		await expect( messages.getByText( /to ••••••••125/ ) ).toBeVisible();

		// Meta reports delivery; the page picks it up without a reload.
		const id = sentMessages().pop().message_id;
		expect(
			( await postStatus( page.request, id, 'delivered' ) ).status()
		).toBe( 200 );
		await expect(
			messages.getByText( 'Delivered', { exact: true } )
		).toBeVisible( { timeout: 20000 } );
		await expect(
			page
				.getByText(
					/^Authenticated callback received: the last matching signed callback/
				)
				.first()
		).toBeVisible();

		// The result survives a reload.
		await page.reload();
		await expect(
			page
				.getByRole( 'list', { name: 'Recent messages' } )
				.getByText( 'Delivered', { exact: true } )
		).toBeVisible();
	} );

	test( 'an administrator reuses a saved default test number', async ( {
		page,
	} ) => {
		wpCli( `option update ${ TOKEN_OPTION } ${ TOKEN }` );
		wpCli(
			'option update fair_events_experimental_whatsapp_waba_id 100000000000001'
		);
		wpCli(
			'option update fair_events_experimental_whatsapp_phone_number_id 200000000000002'
		);
		wpCli( 'option delete fair_e2e_whatsapp_requests', {
			allowFailure: true,
		} );
		await loginAsAdmin( page );
		await page.goto( PAGE_URL );
		await page
			.getByRole( 'button', { name: 'Validate connection' } )
			.click();
		await expect(
			page.getByText( /Connection validated/ ).first()
		).toBeVisible();

		// Without a saved number the recipient starts empty.
		const recipient = page.getByLabel( 'Recipient number' );
		const defaultNumber = page.getByLabel( 'My default test number' );
		await expect( defaultNumber ).toBeEnabled();
		await expect( recipient ).toHaveValue( '' );

		// An invalid number is refused and nothing is saved.
		await defaultNumber.fill( 'call me' );
		await page
			.getByRole( 'button', { name: 'Save default number' } )
			.click();
		await expect(
			page.getByText(
				/Enter the recipient number in international format/
			)
		).not.toHaveCount( 0 );

		// Saving sends nothing and leaves the recipient as it is.
		await defaultNumber.fill( '+34 600 000 125' );
		await page
			.getByRole( 'button', { name: 'Save default number' } )
			.click();
		await expect(
			page.getByText( /Default test number saved/ ).first()
		).toBeVisible();
		await expect( recipient ).toHaveValue( '' );
		expect( sentMessages() ).toEqual( [] );

		// Reopening the page fills in the saved number, unconfirmed.
		await page.goto( PAGE_URL );
		await expect( recipient ).toHaveValue( '+34600000125' );
		await expect( page.getByLabel( AUTHORIZED ) ).not.toBeChecked();

		// Send once to another number.
		await page.getByLabel( 'Template' ).selectOption( 'hello_world|en_US' );
		await recipient.fill( '+34 600 000 126' );
		await page.getByLabel( AUTHORIZED ).check();
		await page
			.getByRole( 'button', { name: 'Send test template' } )
			.click();
		await expect(
			page.getByRole( 'heading', { name: 'Accepted by WhatsApp' } )
		).toBeVisible();
		expect( sentMessages().map( ( r ) => r.to ) ).toEqual( [
			'34600000126',
		] );

		// The default is unchanged on the next visit.
		await page.goto( PAGE_URL );
		await expect( recipient ).toHaveValue( '+34600000125' );
		await expect( defaultNumber ).toHaveValue( '+34600000125' );

		// Clearing it keeps the shown recipient; the next visit starts empty.
		await page
			.getByRole( 'button', { name: 'Clear default number' } )
			.click();
		await expect(
			page.getByText( 'Default test number cleared.' ).first()
		).toBeVisible();
		await expect( recipient ).toHaveValue( '+34600000125' );
		await page.goto( PAGE_URL );
		await expect( defaultNumber ).toBeEnabled();
		await expect( recipient ).toHaveValue( '' );
	} );

	for ( const [ viewport, width, height ] of [
		[ 'desktop', 1280, 900 ],
		[ 'tablet', 768, 1024 ],
		[ 'mobile', 375, 812 ],
	] ) {
		test( `the setup page works at ${ viewport } size`, async ( {
			page,
		} ) => {
			wpCli( `option update ${ TOKEN_OPTION } ${ TOKEN }` );
			wpCli(
				'option update fair_events_experimental_whatsapp_waba_id 100000000000001'
			);
			wpCli(
				'option update fair_events_experimental_whatsapp_phone_number_id 200000000000002'
			);
			await page.setViewportSize( { width, height } );
			await loginAsAdmin( page );
			await page.goto( PAGE_URL );

			await expect(
				page.getByRole( 'heading', {
					name: 'Set up direct Cloud API access',
				} )
			).toBeVisible();
			await expect(
				page.getByText(
					/test senders can message only those recipients/
				)
			).toBeVisible();
			await expect(
				page.getByText( /dashboard-generated test webhooks/ )
			).toBeVisible();
			await expect(
				page.getByRole( 'link', { name: /Setup, credential rotation/ } )
			).toHaveAttribute( 'href', /whatsapp-cloud-api-setup.md$/ );
			await page
				.getByRole( 'button', { name: 'Validate connection' } )
				.click();
			await expect(
				page
					.getByText(
						/Sending and production readiness have not been established/
					)
					.first()
			).toBeVisible();
			await page
				.getByLabel( 'Template' )
				.selectOption( 'hello_world|en_US' );
			await page
				.getByLabel( 'Recipient number' )
				.fill( '+34 600 000 124' );
			await page.getByLabel( AUTHORIZED ).check();
			const send = page.getByRole( 'button', {
				name: 'Send test template',
			} );
			await send.scrollIntoViewIfNeeded();
			await expect( send ).toBeInViewport();
			await send.click();
			await expect(
				page.getByRole( 'heading', { name: 'Accepted by WhatsApp' } )
			).toBeVisible();

			const overflow = await page.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth
			);
			expect( overflow ).toBeLessThanOrEqual( 0 );
		} );
	}

	test( 'without resolved links the steps still read and webhook settings save', async ( {
		page,
	} ) => {
		wpCli( `option update ${ TOKEN_OPTION } ${ NO_APP_TOKEN }` );
		wpCli(
			'option update fair_events_experimental_whatsapp_waba_id 100000000000001'
		);
		await loginAsAdmin( page );
		const lookup = page.waitForResponse( ( response ) =>
			response.url().includes( 'dashboard-links' )
		);
		await page.goto( PAGE_URL );

		await expect(
			page.getByText( /Use cases → Customize → Configuration/ )
		).toBeVisible();
		expect( ( await lookup ).status() ).toBe( 200 );
		await expect(
			page.getByRole( 'link', { name: /Open App settings/ } )
		).toHaveCount( 0 );
		await expect(
			page.getByRole( 'link', { name: /Open webhook configuration/ } )
		).toHaveCount( 0 );

		await page.getByLabel( 'Verify token' ).fill( VERIFY_TOKEN );
		await page
			.getByRole( 'button', { name: 'Save webhook settings' } )
			.click();
		await expect(
			page.getByText( /^Webhook settings saved\./ ).first()
		).toBeVisible();
		// The failed lookup shows no error of its own.
		await expect(
			page.locator( '.components-notice.is-error' )
		).toHaveCount( 0 );
	} );
} );
