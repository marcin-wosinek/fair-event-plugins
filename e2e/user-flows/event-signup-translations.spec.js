/**
 * E2E: the Event Signup form's public script receives its translations on
 * the event page (#1827), whichever way they reach the site — a
 * WordPress.org language pack in wp-content/languages/plugins/ or the
 * opt-in bundled catalog — and stays in English on an English site.
 *
 * The script's messages only appear after a visitor acts, so the spec reads
 * them through `wp.i18n` on the page an anonymous visitor sees: the locale
 * data WordPress prints for the view script is what the form renders from.
 *
 * The `translation-delivery.php` fixture sets the site locale and copies the
 * plugin's own es_ES catalog to the language-pack location, so the spec
 * needs a current `npm run makemo` and `npm run build`.
 */

import { test, expect } from '@playwright/test';
import { runScript } from '../support/wp-cli.js';
import {
	createEventDate,
	createSignupPage,
	eventFixtures,
	openAdminPage,
	optionSnapshot,
	restoreOptions,
	runTeardown,
	saveTickets,
} from '../support/event-fixtures.js';

// The site locale and the bundled-translations flag the fixture switches.
const TRANSLATION_OPTIONS = [ 'WPLANG', 'fair_events_features' ];

const MESSAGES = {
	en: {
		required: 'Please fill in all required fields.',
		registered:
			'You have successfully registered! A confirmation email is on its way.',
	},
	es: {
		required: 'Rellena todos los campos obligatorios.',
		registered:
			'¡Te has registrado correctamente! Un correo de confirmación está en camino.',
	},
};

test.describe( 'Event Signup public messages — translations', () => {
	test.setTimeout( 120_000 );

	let adminContext;
	let signupPageId;
	let translationOptions;
	const fixtures = eventFixtures();
	const stamp = Date.now();

	test.beforeAll( async ( { browser } ) => {
		translationOptions = optionSnapshot( TRANSLATION_OPTIONS );
		runScript( 'translation-delivery.php', 'E2E_TRANSLATIONS', 'reset' );

		let adminPage;
		( { context: adminContext, page: adminPage } = await openAdminPage(
			browser,
			{ locale: 'en-US' }
		) );

		const eventDate = await createEventDate( adminPage, fixtures, {
			title: `Signup translations e2e ${ stamp }`,
			start_date: '2039-02-01',
			start_time: '10:00:00',
			end_date: '2039-02-01',
			end_time: '12:00:00',
		} );

		await saveTickets( adminPage, eventDate.id, {
			types: [ { name: 'Standard' } ],
			prices: [ 10 ],
			salePeriodName: 'Always',
		} );

		const signupPage = await createSignupPage(
			adminPage,
			fixtures,
			`Signup translations page ${ stamp }`,
			eventDate.id
		);
		signupPageId = signupPage.id;
	} );

	test.afterAll( () =>
		runTeardown( [
			[
				'reset translation delivery',
				() =>
					runScript(
						'translation-delivery.php',
						'E2E_TRANSLATIONS',
						'reset'
					),
			],
			[
				'restore locale and feature flags',
				() => restoreOptions( translationOptions ),
			],
			[ 'remove fixtures', () => fixtures.remove() ],
			[ 'close admin context', () => adminContext?.close() ],
		] )
	);

	async function expectPublicMessages( browser, messages ) {
		const context = await browser.newContext( {
			baseURL: test.info().project.use.baseURL,
		} );
		try {
			const visitor = await context.newPage();
			await visitor.goto( `/?page_id=${ signupPageId }` );
			await expect(
				visitor.locator( '.fair-events-get-tickets-form' )
			).toBeVisible();
			await visitor.waitForFunction( () => window.wp?.i18n );

			const translated = await visitor.evaluate(
				( keys ) =>
					Object.fromEntries(
						Object.entries( keys ).map( ( [ key, text ] ) => [
							key,
							// Looks up the page's locale data; nothing to extract.
							// eslint-disable-next-line @wordpress/i18n-no-variables
							window.wp.i18n.__( text, 'fair-events' ),
						] )
					),
				MESSAGES.en
			);
			expect( translated ).toEqual( messages );
		} finally {
			await context.close();
		}
	}

	for ( const mode of [ 'language-pack', 'bundled' ] ) {
		test( `Spanish messages from the ${ mode } catalog`, async ( {
			browser,
		} ) => {
			runScript(
				'translation-delivery.php',
				'E2E_TRANSLATIONS',
				`${ mode } es_ES`
			);

			await expectPublicMessages( browser, MESSAGES.es );
		} );
	}

	test( 'English messages on an English site', async ( { browser } ) => {
		runScript( 'translation-delivery.php', 'E2E_TRANSLATIONS', 'reset' );

		await expectPublicMessages( browser, MESSAGES.en );
	} );
} );
