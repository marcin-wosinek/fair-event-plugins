/**
 * Polls are retired (#2939).
 *
 * Covers, on a site that still has poll records: the missing menu entry,
 * settings toggle and bookmarked list and editor pages, old invitation links
 * that show no poll with fair-audience-experimental active and inactive, the
 * unregistered REST routes that store no vote and send no email, polls
 * missing from the activity timeline, and participant anonymization that
 * still erases that person's poll links and answers.
 *
 * Run: `npm run test:e2e:local -- e2e/retired-polls.spec.js`.
 */

import { test, expect } from './support/plugin-state.js';
import {
	ADMIN_BASIC_AUTH_HEADERS,
	loginAsAdmin,
	resetCapturedMail,
	runScript,
} from './support/wp-cli.js';
import { expectUnregisteredAdminPage } from './support/unregistered-admin-page.js';

const COMPANION = 'fair-audience-experimental';

const pollState = ( args = 'state' ) =>
	runScript( 'retired-polls-state.php', 'E2E_STATE', args );

/** Open an old invitation link and check it shows an ordinary page. */
async function expectNoPoll( page, seed, token ) {
	const scripts = [];
	page.on( 'request', ( req ) => scripts.push( req.url() ) );

	const response = await page.goto( `/?poll_key=${ token }` );
	expect( response.status() ).toBe( 200 );
	const html = await page.content();
	expect( html ).not.toContain( seed.question );
	expect( html ).not.toContain( 'fair-audience-poll' );
	expect(
		scripts.filter( ( url ) => url.includes( 'poll-response' ) )
	).toEqual( [] );
}

test.describe( 'Retired Polls', () => {
	let seed;
	let before;

	test.beforeAll( () => {
		seed = runScript( 'seed-retired-polls.php', 'E2E_SEED' );
		resetCapturedMail();
		before = pollState();
	} );

	test.afterAll( () => {
		const tables = seed.createdTables.join( ',' ) || '-';
		const ids = seed.people.map( ( { id } ) => id ).join( ' ' );
		pollState( `cleanup ${ seed.pollId } ${ tables } ${ ids }` );
	} );

	test( 'menu entry, bookmarked pages and settings toggle are gone', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );
		await page.goto(
			'/wp-admin/admin.php?page=fair-audience-experimental-settings'
		);
		// Another bundle's toggle and menu entry prove both lists rendered.
		await expect(
			page.getByLabel( 'Groups', { exact: true } )
		).toBeVisible();
		await expect( page.getByLabel( 'Polls', { exact: true } ) ).toHaveCount(
			0
		);
		await expect(
			page.locator( '#adminmenu a[href*="fair-audience-groups"]' )
		).toHaveCount( 1 );
		await expect(
			page.locator( '#adminmenu a[href*="poll"]' )
		).toHaveCount( 0 );

		for ( const slug of [
			'fair-audience-polls',
			'fair-audience-edit-poll',
			`fair-audience-edit-poll&poll_id=${ seed.pollId }`,
		] ) {
			await expectUnregisteredAdminPage(
				page,
				`/wp-admin/admin.php?page=${ slug }`
			);
			await expect( page.getByText( seed.question ) ).toHaveCount( 0 );
		}
	} );

	test( 'old invitation links show no poll, with or without the companion', async ( {
		page,
		pluginState,
	} ) => {
		for ( const { token } of seed.people ) {
			await expectNoPoll( page, seed, token );
		}

		pluginState.deactivate( COMPANION );
		await expectNoPoll( page, seed, seed.people[ 2 ].token );

		expect( pollState().tables ).toEqual( before.tables );
	} );

	test( 'poll routes are gone, store no vote and send no email', async ( {
		request,
	} ) => {
		const base = '/wp-json/fair-audience/v1';
		const poll = `${ base }/polls/${ seed.pollId }`;
		const token = seed.people[ 2 ].token;
		const vote = {
			access_key: token,
			selected_option_ids: [ seed.optionIds[ 0 ] ],
		};
		const retired = [
			[ 'GET', `${ base }/polls` ],
			[ 'POST', `${ base }/polls`, { title: 'New', question: 'New?' } ],
			[ 'GET', poll ],
			[ 'PUT', poll, { title: 'Changed' } ],
			[ 'DELETE', poll ],
			[ 'POST', `${ poll }/send-invitations`, {} ],
			[ 'GET', `${ poll }/results` ],
			[ 'GET', `${ base }/poll-response/validate?access_key=${ token }` ],
			[ 'POST', `${ base }/poll-response/submit`, vote ],
		];

		for ( const headers of [ ADMIN_BASIC_AUTH_HEADERS, {} ] ) {
			for ( const [ method, url, data ] of retired ) {
				const response = await request.fetch( url, {
					method,
					headers,
					data,
				} );
				const who = headers.Authorization ? 'organizer' : 'visitor';
				const label = `${ who }: ${ method } ${ url }`;
				expect( response.status(), label ).toBe( 404 );
				expect( ( await response.json() ).code, label ).toBe(
					'rest_no_route'
				);
			}
		}

		const after = pollState();
		expect( after.tables ).toEqual( before.tables );
		expect( after.mail ).toBe( 0 );
	} );

	test( 'the activity timeline leaves polls out', async ( { request } ) => {
		const response = await request.get(
			'/wp-json/fair-audience/v1/timeline?per_page=100',
			{ headers: ADMIN_BASIC_AUTH_HEADERS }
		);
		expect( response.status() ).toBe( 200 );
		const body = await response.text();
		// The seeded people prove recent activity is listed.
		expect( body ).toContain( 'new_participant' );
		expect( body ).not.toContain( '"type":"poll"' );
		expect( body ).not.toContain( 'Retired poll' );
	} );

	test( 'deleting personal data erases only that person’s poll records', async ( {
		pluginState,
	} ) => {
		const without = ( rows, id ) =>
			rows.filter( ( row ) => Number( row.participant_id ) !== id );
		const expected = ( tables, id ) => ( {
			...tables,
			_access_keys: without( tables._access_keys, id ),
			_responses: without( tables._responses, id ),
		} );
		const [ first, second ] = seed.people;

		const afterFirst = pollState( `anonymize ${ first.id }` );
		expect( afterFirst.anonymized ).toBe( true );
		expect( afterFirst.tables ).toEqual(
			expected( before.tables, first.id )
		);

		pluginState.deactivate( COMPANION );
		const afterSecond = pollState( `anonymize ${ second.id }` );
		expect( afterSecond.anonymized ).toBe( true );
		expect( afterSecond.tables ).toEqual(
			expected( afterFirst.tables, second.id )
		);
	} );
} );
