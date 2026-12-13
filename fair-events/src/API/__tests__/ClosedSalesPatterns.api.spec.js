/**
 * Playwright API tests for the default closed-sales patterns (#2672):
 * `/fair-events/v1/closed-sales-patterns` (administrators only, one scope
 * per write, published synced patterns only) and the fallback order an
 * Event Signup block renders once online sales have closed: block choice,
 * page language default, site-wide default, standard notice.
 *
 * Polylang uses the test-only stubs in `e2e/mu-plugins/fair-e2e-support.php`:
 * `/fair-e2e/v1/polylang-languages` configures the languages (an empty list
 * stands for Polylang inactive) and each page's language.
 *
 * The defaults are per-site options, so the specs run serially and clear
 * them afterwards.
 */

import { test, expect, request } from '@playwright/test';
import {
	createTicketedEvent,
	requestSender,
	trackInto,
} from '../../../../e2e/support/ticketed-event.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
const USER_PASSWORD = 'closed-sales-Pass-123!';
const ROUTE = '/wp-json/fair-events/v1/closed-sales-patterns';
const SITE_ROUTE = `${ ROUTE }/site`;
const languageRoute = ( slug ) => `${ ROUTE }/languages/${ slug }`;
const STANDARD_NOTICE = 'Online ticket sales for this event have closed.';

const basicAuth = ( user, password ) => ( {
	Authorization:
		'Basic ' +
		Buffer.from( `${ user }:${ password }` ).toString( 'base64' ),
} );
const adminHeaders = basicAuth( ADMIN_USER, ADMIN_PASSWORD );

const LANGUAGES = [
	{ slug: 'en', name: 'English', locale: 'en_US' },
	{ slug: 'es', name: 'Español', locale: 'es_ES' },
];

test.describe.serial( 'closed sales pattern defaults', () => {
	let api;
	const postIds = [];
	const eventDateIds = [];
	const patternIds = [];
	const userIds = [];

	const configureLanguages = ( languages, postLanguages ) =>
		api.put( '/wp-json/fair-e2e/v1/polylang-languages', {
			headers: adminHeaders,
			data: {
				languages,
				...( postLanguages ? { post_languages: postLanguages } : {} ),
			},
		} );

	const createPattern = async ( text, fields = {} ) => {
		const res = await api.post( '/wp-json/wp/v2/blocks', {
			headers: adminHeaders,
			data: {
				title: text,
				status: 'publish',
				content: `<!-- wp:paragraph -->\n<p>${ text }</p>\n<!-- /wp:paragraph -->`,
				...fields,
			},
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		const { id } = await res.json();
		patternIds.push( id );
		return id;
	};

	const put = ( route, patternId, headers = adminHeaders ) =>
		api.put( route, { headers, data: { pattern_id: patternId } } );
	const read = async () =>
		( await api.get( ROUTE, { headers: adminHeaders } ) ).json();
	const languageChoice = ( body, slug ) =>
		body.languages.find( ( language ) => language.slug === slug )
			?.pattern_id;

	const clearAll = async () => {
		await api.delete( SITE_ROUTE, { headers: adminHeaders } );
		await configureLanguages( LANGUAGES );
		for ( const { slug } of LANGUAGES ) {
			await api.delete( languageRoute( slug ), {
				headers: adminHeaders,
			} );
		}
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		await clearAll();
	} );

	test.afterAll( async () => {
		await clearAll();
		await configureLanguages( [], {} );
		for ( const id of patternIds ) {
			await api.delete( `/wp-json/wp/v2/blocks/${ id }?force=true`, {
				headers: adminHeaders,
			} );
		}
		for ( const id of eventDateIds ) {
			await api.delete( `/wp-json/fair-events/v1/event-dates/${ id }`, {
				headers: adminHeaders,
			} );
		}
		for ( const id of postIds ) {
			await api.delete( `/wp-json/wp/v2/pages/${ id }?force=true`, {
				headers: adminHeaders,
			} );
			await api.delete( `/wp-json/wp/v2/fair_event/${ id }?force=true`, {
				headers: adminHeaders,
			} );
		}
		for ( const id of userIds ) {
			await api.delete(
				`/wp-json/wp/v2/users/${ id }?force=true&reassign=1`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
	} );

	test( 'only administrators read and change the defaults', async () => {
		const pattern = await createPattern( 'Permissions pattern' );

		// An editor can edit posts and patterns, but not site settings.
		const login = `closed-sales-editor-${ Date.now() }`;
		const created = await (
			await api.post( '/wp-json/wp/v2/users', {
				headers: adminHeaders,
				data: {
					username: login,
					email: `${ login }@example.com`,
					password: USER_PASSWORD,
					roles: [ 'editor' ],
				},
			} )
		).json();
		expect( created.id, JSON.stringify( created ) ).toBeGreaterThan( 0 );
		userIds.push( created.id );

		const attempts = ( headers ) => [
			() => api.get( ROUTE, { headers } ),
			() => put( SITE_ROUTE, pattern, headers ),
			() => put( languageRoute( 'en' ), pattern, headers ),
			() => api.delete( SITE_ROUTE, { headers } ),
			() => api.delete( languageRoute( 'en' ), { headers } ),
		];
		for ( const [ headers, status ] of [
			[ {}, 401 ],
			[ basicAuth( login, USER_PASSWORD ), 403 ],
		] ) {
			for ( const attempt of attempts( headers ) ) {
				expect( ( await attempt() ).status() ).toBe( status );
			}
		}
		expect( ( await read() ).pattern_id ).toBe( 0 );
	} );

	test( 'saves and clears each scope independently', async () => {
		const site = await createPattern( 'Site-wide pattern' );
		const english = await createPattern( 'English pattern' );
		const spanish = await createPattern( 'Spanish pattern' );

		const initial = await read();
		expect( initial.pattern_id ).toBe( 0 );
		expect( initial.languages ).toEqual( [
			{ slug: 'en', name: 'English', pattern_id: 0 },
			{ slug: 'es', name: 'Español', pattern_id: 0 },
		] );

		expect( ( await put( SITE_ROUTE, site ) ).ok() ).toBeTruthy();
		expect(
			( await put( languageRoute( 'en' ), english ) ).ok()
		).toBeTruthy();
		const saved = await (
			await put( languageRoute( 'es' ), spanish )
		).json();
		expect( saved.pattern_id ).toBe( site );
		expect( languageChoice( saved, 'en' ) ).toBe( english );
		expect( languageChoice( saved, 'es' ) ).toBe( spanish );

		// Change one language: the others stay.
		const changed = await (
			await put( languageRoute( 'en' ), spanish )
		).json();
		expect( languageChoice( changed, 'en' ) ).toBe( spanish );
		expect( languageChoice( changed, 'es' ) ).toBe( spanish );
		expect( changed.pattern_id ).toBe( site );

		// Clear one language, then the site-wide default.
		const clearedLanguage = await (
			await api.delete( languageRoute( 'en' ), { headers: adminHeaders } )
		).json();
		expect( languageChoice( clearedLanguage, 'en' ) ).toBe( 0 );
		expect( languageChoice( clearedLanguage, 'es' ) ).toBe( spanish );
		expect( clearedLanguage.pattern_id ).toBe( site );

		const clearedSite = await (
			await api.delete( SITE_ROUTE, { headers: adminHeaders } )
		).json();
		expect( clearedSite.pattern_id ).toBe( 0 );
		expect( languageChoice( clearedSite, 'es' ) ).toBe( spanish );

		// Clearing again is not an error.
		expect(
			( await api.delete( SITE_ROUTE, { headers: adminHeaders } ) ).ok()
		).toBeTruthy();
	} );

	test( 'refuses unknown languages and patterns that visitors could not see', async () => {
		const valid = await createPattern( 'Valid pattern' );
		const draft = await createPattern( 'Draft pattern', {
			status: 'draft',
		} );
		const unsynced = await createPattern( 'Unsynced pattern', {
			meta: { wp_pattern_sync_status: 'unsynced' },
		} );
		const protectedPattern = await createPattern( 'Protected pattern', {
			password: 'secret',
		} );
		const page = await api.post( '/wp-json/wp/v2/pages', {
			headers: adminHeaders,
			data: { title: 'Not a pattern', status: 'publish' },
		} );
		const pageId = ( await page.json() ).id;
		postIds.push( pageId );

		const unknown = await put( languageRoute( 'fr' ), valid );
		expect( unknown.status() ).toBe( 404 );
		expect( ( await unknown.json() ).code ).toBe(
			'rest_closed_sales_language_not_found'
		);
		expect(
			(
				await api.delete( languageRoute( 'fr' ), {
					headers: adminHeaders,
				} )
			).status()
		).toBe( 404 );

		for ( const invalid of [
			draft,
			unsynced,
			protectedPattern,
			pageId,
			999999999,
		] ) {
			const res = await put( SITE_ROUTE, invalid );
			expect( res.status(), String( invalid ) ).toBe( 400 );
			expect( ( await res.json() ).code ).toBe(
				'rest_closed_sales_pattern_invalid'
			);
			expect(
				( await put( languageRoute( 'es' ), invalid ) ).status()
			).toBe( 400 );
		}
		for ( const malformed of [ 0, -3, 'abc' ] ) {
			expect(
				( await put( SITE_ROUTE, malformed ) ).status(),
				String( malformed )
			).toBe( 400 );
		}
		expect(
			(
				await api.put( SITE_ROUTE, { headers: adminHeaders, data: {} } )
			).status()
		).toBe( 400 );

		const after = await read();
		expect( after.pattern_id ).toBe( 0 );
	} );

	test( 'keeps language defaults while Polylang is inactive', async () => {
		const site = await createPattern( 'Inactive site pattern' );
		const spanish = await createPattern( 'Inactive spanish pattern' );
		await put( languageRoute( 'es' ), spanish );

		await configureLanguages( [] );
		const inactive = await read();
		expect( inactive.languages ).toEqual( [] );
		expect( ( await put( languageRoute( 'es' ), site ) ).status() ).toBe(
			404
		);
		expect( ( await put( SITE_ROUTE, site ) ).ok() ).toBeTruthy();

		await configureLanguages( LANGUAGES );
		const reactivated = await read();
		expect( reactivated.pattern_id ).toBe( site );
		expect( languageChoice( reactivated, 'es' ) ).toBe( spanish );
		await clearAll();
	} );

	test( 'renders the first available pattern in the fallback order', async () => {
		test.setTimeout( 120_000 );
		const send = requestSender( api, adminHeaders );
		const { eventDateId } = await createTicketedEvent( send, {
			title: `Closed sales defaults ${ Date.now() }`,
			date: {
				start_date: '2036-01-01',
				start_time: '10:00:00',
				end_date: '2036-01-01',
				end_time: '12:00:00',
			},
			tickets: {
				types: [ { name: 'Regular' } ],
				salePeriods: [
					{
						name: 'Ended',
						sale_start: '2020-01-01 00:00:00',
						sale_end: '2020-02-01 00:00:00',
					},
				],
			},
			track: trackInto( postIds, eventDateIds ),
		} );

		const block = await createPattern( 'BLOCK-CHOICE-TEXT' );
		const english = await createPattern( 'ENGLISH-DEFAULT-TEXT' );
		const spanish = await createPattern( 'SPANISH-DEFAULT-TEXT' );
		const site = await createPattern( 'SITE-DEFAULT-TEXT' );

		const createPage = async ( title, attrs = {} ) => {
			const res = await api.post( '/wp-json/wp/v2/pages', {
				headers: adminHeaders,
				data: {
					title,
					status: 'publish',
					content: `<!-- wp:fair-events/event-signup ${ JSON.stringify(
						{ eventDateId, ...attrs }
					) } /-->`,
				},
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
			const { id } = await res.json();
			postIds.push( id );
			return id;
		};
		const enPage = await createPage( 'Closed sales EN' );
		const esPage = await createPage( 'Closed sales ES' );
		const unassignedPage = await createPage( 'Closed sales none' );
		const overridePage = await createPage( 'Closed sales override', {
			closedSalesPatternId: block,
		} );
		await configureLanguages( LANGUAGES, {
			[ enPage ]: 'en',
			[ esPage ]: 'es',
			[ overridePage ]: 'en',
		} );

		const shown = async ( pageId ) => {
			const res = await api.get( `/?page_id=${ pageId }` );
			expect( res.ok() ).toBeTruthy();
			const html = await res.text();
			return [
				'BLOCK-CHOICE-TEXT',
				'ENGLISH-DEFAULT-TEXT',
				'SPANISH-DEFAULT-TEXT',
				'SITE-DEFAULT-TEXT',
				STANDARD_NOTICE,
			].filter( ( text ) => html.includes( text ) );
		};

		// Upgrade: a block choice and no defaults.
		expect( await shown( overridePage ) ).toEqual( [
			'BLOCK-CHOICE-TEXT',
		] );
		expect( await shown( enPage ) ).toEqual( [ STANDARD_NOTICE ] );

		await put( SITE_ROUTE, site );
		await put( languageRoute( 'en' ), english );
		await put( languageRoute( 'es' ), spanish );

		expect( await shown( enPage ) ).toEqual( [ 'ENGLISH-DEFAULT-TEXT' ] );
		expect( await shown( esPage ) ).toEqual( [ 'SPANISH-DEFAULT-TEXT' ] );
		expect( await shown( unassignedPage ) ).toEqual( [
			'SITE-DEFAULT-TEXT',
		] );
		expect( await shown( overridePage ) ).toEqual( [
			'BLOCK-CHOICE-TEXT',
		] );

		// A cleared language default falls back to the site-wide one.
		await api.delete( languageRoute( 'en' ), { headers: adminHeaders } );
		expect( await shown( enPage ) ).toEqual( [ 'SITE-DEFAULT-TEXT' ] );

		// A deleted language pattern too; so does a deleted block choice.
		await api.delete( `/wp-json/wp/v2/blocks/${ spanish }?force=true`, {
			headers: adminHeaders,
		} );
		expect( await shown( esPage ) ).toEqual( [ 'SITE-DEFAULT-TEXT' ] );
		await api.delete( `/wp-json/wp/v2/blocks/${ block }?force=true`, {
			headers: adminHeaders,
		} );
		expect( await shown( overridePage ) ).toEqual( [
			'SITE-DEFAULT-TEXT',
		] );

		// Polylang inactive: the site-wide default everywhere.
		await put( languageRoute( 'en' ), english );
		await configureLanguages( [] );
		expect( await shown( enPage ) ).toEqual( [ 'SITE-DEFAULT-TEXT' ] );
		await configureLanguages( LANGUAGES, {
			[ enPage ]: 'en',
			[ esPage ]: 'es',
		} );
		expect( await shown( enPage ) ).toEqual( [ 'ENGLISH-DEFAULT-TEXT' ] );

		// Without an available site-wide default, the standard notice.
		await api.post( `/wp-json/wp/v2/blocks/${ site }`, {
			headers: adminHeaders,
			data: { status: 'draft' },
		} );
		expect( await shown( esPage ) ).toEqual( [ STANDARD_NOTICE ] );
		await api.delete( SITE_ROUTE, { headers: adminHeaders } );
		expect( await shown( unassignedPage ) ).toEqual( [ STANDARD_NOTICE ] );
	} );
} );
