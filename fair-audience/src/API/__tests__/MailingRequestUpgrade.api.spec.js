/**
 * Playwright API test for the upgrade that moves pending mailing requests
 * out of the profile (#2950). Profiles are stored as earlier versions did
 * and converted by e2e/mu-plugins/scripts/mailing-requests-fixture.php.
 */

import { test, expect, request } from '@playwright/test';
import { BASE_URL } from './support/signup-fixtures.js';
import { mailingRequests } from '../../../../e2e/support/mailing-requests.js';

const CASES = [
	'subscriber',
	'signup',
	'expired',
	'import',
	'import-none',
	'form',
	'weekly',
];

test.describe( 'Mailing request upgrade', () => {
	const suffix = `${ Date.now() }`;

	test.afterAll( async () => {
		await mailingRequests(
			'cleanup',
			CASES.map(
				( name ) => `upgrade-${ name }-${ suffix }@example.test`
			).join( ',' )
		);
	} );

	test( 'converts pending profiles once, granting nothing', async () => {
		const { done, first, second, log } = await mailingRequests(
			'upgrade',
			suffix
		);

		expect( done ).toBe( true );
		// No consent entry is made up for them.
		expect( log[ 1 ] ).toBe( log[ 0 ] );
		// Repeating it, as after an interruption, changes nothing, also for an
		// import with a later log entry.
		expect( second ).toEqual( first );

		const profiles = Object.fromEntries(
			CASES.map( ( name ) => [
				name,
				Object.values( first[ name ].participant ).join( '/' ),
			] )
		);
		expect( profiles ).toEqual( {
			subscriber: 'marketing/confirmed',
			signup: 'minimal/confirmed',
			expired: 'minimal/confirmed',
			import: 'minimal/pending',
			'import-none': 'minimal/pending',
			form: 'declined/confirmed',
			weekly: 'minimal/confirmed',
		} );
		for ( const name of CASES ) {
			expect( first[ name ].feeds, name ).toEqual( [ 5 ] );
		}

		for ( const name of [ 'subscriber', 'import-none', 'weekly' ] ) {
			expect( first[ name ].request, name ).toBeNull();
		}
		expect( first.import.request ).toMatchObject( {
			import_protected: '1',
			expires_at: null,
		} );

		const days = ( value ) =>
			( Date.parse( `${ value.replace( ' ', 'T' ) }Z` ) - Date.now() ) /
			86400000;
		expect( days( first.signup.request.expires_at ) ).toBeCloseTo( 5, 1 );
		expect( days( first.expired.request.expires_at ) ).toBeLessThan( 0 );
		expect( days( first.form.request.expires_at ) ).toBeCloseTo( 7, 1 );
	} );

	test( 'complete consent logging starts once and makes up no entries', async () => {
		const name = `upgrade-import-${ suffix }@example.test`;
		const { before, done, first, again, second } = await mailingRequests(
			'upgrade-log',
			name
		);
		expect( done ).toBe( true );
		expect( first.log ).toBe( before );
		expect( first.since ).toMatch( /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/ );
		expect( first.request ).toEqual( {
			import_protected: '1',
			expires_at: null,
			outcome: null,
		} );
		expect( again ).toBe( true );
		expect( second ).toEqual( first );
	} );

	test( 'a link sent before the upgrade still confirms its request', async () => {
		const own = `${ suffix }-link`;
		const { first } = await mailingRequests( 'upgrade', own );
		const api = await request.newContext( { baseURL: BASE_URL } );
		try {
			const confirm = async ( { token } ) =>
				(
					await api.post(
						'/wp-json/fair-audience/v1/mailing-signup/confirm',
						{ data: { token } }
					)
				).ok();
			expect( await confirm( first.signup.token ) ).toBe( true );
			expect( await confirm( first.weekly.token ) ).toBe( true );

			const profile = async ( name ) =>
				(
					await mailingRequests(
						'state',
						`upgrade-${ name }-${ own }@example.test`
					)
				).participant.email_profile;
			expect( await profile( 'signup' ) ).toBe( 'marketing' );
			expect( await profile( 'weekly' ) ).toBe( 'minimal' );
		} finally {
			await api.dispose();
			await mailingRequests(
				'cleanup',
				CASES.map(
					( name ) => `upgrade-${ name }-${ own }@example.test`
				).join( ',' )
			);
		}
	} );
} );
