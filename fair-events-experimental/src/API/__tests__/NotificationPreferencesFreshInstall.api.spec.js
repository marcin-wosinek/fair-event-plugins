/**
 * Notification preferences on an installation that never had the feature
 * (#2608): its tables are created on the first use of the team member
 * directory, without WhatsApp or Telegram ever set up.
 */

import { test, expect, request } from '@playwright/test';
import {
	dropFreshSite,
	installFreshSite,
} from '../../../../e2e/support/fresh-site.js';
import { BASE_URL, FEATURES } from './memberNotificationsFixture.js';

const SITE = 'member-preferences';
const PATH = '/wp-json/fair-events-experimental/v1/notification-preferences';
const MEMBERS = '/wp-json/fair-events/v1/team-members';

test.describe( 'Notification preferences on a fresh installation', () => {
	let site;
	let admin;
	let visitor;

	test.beforeAll( async () => {
		test.setTimeout( 180000 );
		site = await installFreshSite( SITE, [
			'fair-events',
			'fair-events-experimental',
		] );
		await site.wp( [
			'option',
			'update',
			FEATURES,
			'{"team-members":true}',
			'--format=json',
		] );
		const user = process.env.WP_ADMIN_USER || 'admin';
		const password = process.env.WP_ADMIN_PASSWORD || 'password';
		admin = await request.newContext( {
			baseURL: BASE_URL,
			extraHTTPHeaders: {
				...site.headers,
				Authorization: `Basic ${ Buffer.from(
					`${ user }:${ password }`
				).toString( 'base64' ) }`,
			},
		} );
		visitor = await request.newContext( {
			baseURL: BASE_URL,
			extraHTTPHeaders: site.headers,
		} );
	} );

	test.afterAll( async () => {
		await admin?.dispose();
		await visitor?.dispose();
		await dropFreshSite( SITE );
	} );

	test( 'a link is issued, used without an account and replaced', async () => {
		const created = await admin.post( MEMBERS, {
			data: { name: 'Ana', email: 'ana@example.com' },
		} );
		expect( created.status() ).toBe( 201 );
		const link = `${ MEMBERS }/${
			( await created.json() ).id
		}/preferences-link`;
		const issue = async ( replace ) => {
			const res = await admin.post( link, { data: { replace } } );
			expect( res.status() ).toBe( 200 );
			return decodeURIComponent(
				new URL( ( await res.json() ).url ).hash.slice( 1 )
			);
		};
		const withToken = ( token ) => ( {
			headers: { 'X-Fair-Notification-Preferences-Token': token },
		} );

		const first = await issue( false );
		const before = await visitor.get( PATH, withToken( first ) );
		expect( before.status() ).toBe( 200 );
		expect( await before.json() ).toMatchObject( {
			hour: 9,
			channels: {
				email: { enabled: false },
				whatsapp: { enabled: false, reason: 'whatsapp_unavailable' },
				telegram: { enabled: false, reason: 'telegram_unavailable' },
			},
		} );
		const saved = await visitor.put( PATH, {
			...withToken( first ),
			data: { email: true, whatsapp: false, telegram: false, hour: 20 },
		} );
		expect( saved.status() ).toBe( 200 );

		const second = await issue( true );
		expect(
			( await visitor.get( PATH, withToken( first ) ) ).status()
		).toBe( 403 );
		expect(
			await ( await visitor.get( PATH, withToken( second ) ) ).json()
		).toMatchObject( {
			hour: 20,
			channels: { email: { enabled: true, ready: true } },
		} );
	} );
} );
