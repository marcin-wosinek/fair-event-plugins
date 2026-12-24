/**
 * Playwright API tests for per-feed WhatsApp sharing reminders (#2136):
 * administrator-only routes, saving, changing and removing each feed's
 * collaborator with destination consent, template checks against the feed's
 * weekly-summary link, scheduling, and scheduled runs: feed isolation,
 * skips with zero outbound requests, failures, and at most one send per
 * feed and week even after a timeout or a replay.
 *
 * Nothing reaches Meta: e2e/mu-plugins/lib/whatsapp-http-double.php answers
 * graph.facebook.com and logs each request. Templates with a static button
 * opening each feed's summary are stored in its
 * `fair_e2e_whatsapp_extra_templates` option. Runs are started through
 * e2e/mu-plugins/scripts/whatsapp-reminders-fixture.php for weeks far from
 * other fixtures, as WP-Cron would start them.
 *
 * Each feed's summary wording (#2580) is saved apart from its reminder,
 * also while the WhatsApp feature is off, and only that feed's public
 * summary uses it. Its agenda link and event-line template (#2581) are
 * optional in the request, so an older editor keeps them.
 */

import { test, expect, request } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

const WHATSAPP = '/wp-json/fair-events-experimental/v1/whatsapp';
const PATH = `${ WHATSAPP }/reminders`;
const SETTINGS_PATH = '/wp-json/wp/v2/settings';
const TOKEN_OPTION = 'fair_events_experimental_whatsapp_access_token';
const TOKEN = 'e2e-whatsapp-reminders-token-0123456789';
const WABA = '100000000000001';
const PHONE = '200000000000002';
const FIXTURE = 'wp-content/mu-plugins/scripts/whatsapp-reminders-fixture.php';
const FEATURES_OPTION = 'fair_events_experimental_features';
const WORDING_OPTION = 'fair_events_experimental_summary_wording_';
const NO_WORDING = {
	title: '',
	header: '',
	footer: '',
	link: '',
	line_template: '',
};

const ANA = '+34 600 000 401';
const BEA = '+34 600 000 402';
const ANA_DIGITS = '34600000401';
const BEA_DIGITS = '34600000402';

// Weeks far from any other fixture data.
const WEEK = '2037-W10';
const SHARED_WEEK = '2037-W11';
const OFF_WEEK = '2037-W12';
const EMPTY_WEEK = '2037-W30';
const RENAMED_WEEK = '2037-W13';
const TIMEOUT_WEEK = '2037-W14';
const INVALID_WEEK = '2037-W15';
const NOT_READY_WEEK = '2037-W16';
const EVENT_WEEKS = [
	NOT_READY_WEEK,
	WEEK,
	SHARED_WEEK,
	OFF_WEEK,
	RENAMED_WEEK,
	TIMEOUT_WEEK,
	INVALID_WEEK,
];

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

/** Run WP-CLI on the tests instance without blocking the event loop. */
async function wp( ...args ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[ 'wp-env', 'run', 'tests-cli', 'wp', ...args ],
		{
			cwd: new URL( '../../../../', import.meta.url ),
			encoding: 'utf8',
		}
	);
	return stdout;
}

/** Run a fixture step and return its JSON result. */
async function fixture( ...args ) {
	const out = await wp( 'eval-file', FIXTURE, ...args.map( String ) );
	const line = out
		.split( '\n' )
		.find( ( entry ) => entry.startsWith( 'E2E_REMINDERS:' ) );
	return JSON.parse( line.slice( 'E2E_REMINDERS:'.length ) );
}

/** Store an option as JSON. */
async function setJsonOption( name, value ) {
	await wp(
		'option',
		'update',
		name,
		JSON.stringify( value ),
		'--format=json'
	);
}

/** Template sends the double received, oldest first. */
async function sends() {
	const out = await wp(
		'option',
		'get',
		'fair_e2e_whatsapp_requests',
		'--format=json'
	).catch( () => '[]' );
	const start = out.indexOf( '[' );
	const log = start < 0 ? [] : JSON.parse( out.slice( start ) );
	return log.filter(
		( entry ) =>
			'POST' === entry.method && `${ PHONE }/messages` === entry.path
	);
}

async function clearRequests() {
	await wp( 'option', 'delete', 'fair_e2e_whatsapp_requests' ).catch(
		() => {}
	);
}

/** An approved template whose static button opens a link. */
const buttonTemplate = ( name, url ) => ( {
	name,
	language: 'es_ES',
	status: 'APPROVED',
	category: 'UTILITY',
	components: [
		{ type: 'BODY', text: 'Comparte el resumen semanal.' },
		{ type: 'BUTTONS', buttons: [ { type: 'URL', text: 'Abrir', url } ] },
	],
} );

/** The public summary page of a feed for a week. */
async function summaryPage( api, feed, week = WEEK ) {
	const url = new URL( feed.summaryUrl );
	url.searchParams.set( 'week', week );
	const res = await api.get( url.toString() );
	expect( res.status() ).toBe( 200 );
	return res.text();
}

/** The copy textarea's message, as the browser shows it. */
function messageOf( html ) {
	const match = html.match(
		/<textarea class="fair-weekly-summary__text"[^>]*>([\s\S]*?)<\/textarea>/
	);
	return match[ 1 ]
		.replace( /&lt;/g, '<' )
		.replace( /&gt;/g, '>' )
		.replace( /&quot;/g, '"' )
		.replace( /&#0?39;/g, "'" )
		.replace( /&amp;/g, '&' );
}

test.describe( 'WhatsApp sharing reminders', () => {
	test.describe.configure( { mode: 'serial' } );
	test.setTimeout( 180_000 );

	let api;
	let previousFeatures;
	let subscriberId;
	let subscriberHeaders;
	const feeds = {};
	const created = { termIds: [], pageIds: [], sourceIds: [], eventIds: [] };

	const put = ( feed, data ) =>
		api.put( `${ PATH }/${ feed.sourceId }`, {
			headers: adminHeaders,
			data: {
				enabled: true,
				day_of_week: 3,
				time_of_day: '09:30',
				recipient: null,
				consent: false,
				template: null,
				...data,
			},
		} );
	const listed = async ( feed ) => {
		const res = await api.get( PATH, { headers: adminHeaders } );
		expect( res.status() ).toBe( 200 );
		const body = await res.json();
		return {
			body,
			feed: body.feeds.find(
				( { source_id: id } ) => id === feed.sourceId
			),
		};
	};
	const standalone = ( name, number ) => ( {
		kind: 'standalone',
		name,
		number,
	} );
	const run = ( week, feed ) => fixture( 'run', week, feed.sourceId );
	const summaryText = async ( feed ) =>
		messageOf( await summaryPage( api, feed ) );
	const putWording = ( feed, data, headers = adminHeaders ) =>
		api.put( `${ PATH }/${ feed.sourceId }/summary`, {
			headers,
			data: { ...NO_WORDING, ...data },
		} );

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		const out = await wp(
			'option',
			'get',
			FEATURES_OPTION,
			'--format=json'
		).catch( () => 'null' );
		previousFeatures = JSON.parse( out.trim().split( '\n' ).pop() );
		await setJsonOption( FEATURES_OPTION, {
			...( previousFeatures || {} ),
			whatsapp: true,
		} );

		const login = `reminders-${ Date.now() }`;
		const userRes = await api.post( '/wp-json/wp/v2/users', {
			headers: adminHeaders,
			data: {
				username: login,
				email: `${ login }@example.com`,
				password: 'Test-password-2136!',
				roles: [ 'subscriber' ],
			},
		} );
		expect( userRes.ok() ).toBeTruthy();
		subscriberId = ( await userRes.json() ).id;
		subscriberHeaders = {
			Authorization:
				'Basic ' +
				Buffer.from( `${ login }:Test-password-2136!` ).toString(
					'base64'
				),
		};

		for ( const label of [ 'valencia', 'madrid' ] ) {
			const feed = await fixture( 'feed', label );
			feeds[ label ] = feed;
			created.termIds.push( feed.termId );
			created.pageIds.push( feed.pageId );
			created.sourceIds.push( feed.sourceId );
			for ( const week of EVENT_WEEKS ) {
				const { eventId } = await fixture( 'event', feed.termId, week );
				created.eventIds.push( eventId );
			}
		}
		await setJsonOption( 'fair_e2e_whatsapp_extra_templates', [
			buttonTemplate( 'valencia_summary', feeds.valencia.summaryUrl ),
			buttonTemplate( 'madrid_summary', feeds.madrid.summaryUrl ),
		] );

		// A validated connection, as Fair Events → WhatsApp leaves it.
		expect(
			(
				await api.post( SETTINGS_PATH, {
					headers: adminHeaders,
					data: { [ TOKEN_OPTION ]: TOKEN },
				} )
			).ok()
		).toBeTruthy();
		expect(
			(
				await api.post( WHATSAPP, {
					headers: adminHeaders,
					data: { waba_id: WABA, phone_number_id: PHONE },
				} )
			).ok()
		).toBeTruthy();
		expect(
			(
				await api.post( `${ WHATSAPP }/validate`, {
					headers: adminHeaders,
				} )
			).ok()
		).toBeTruthy();
		await clearRequests();
	} );

	test.afterAll( async () => {
		await fixture( 'cleanup', JSON.stringify( created ) ).catch( () => {} );
		await api.post( SETTINGS_PATH, {
			headers: adminHeaders,
			data: { [ TOKEN_OPTION ]: '' },
		} );
		await api.post( WHATSAPP, {
			headers: adminHeaders,
			data: { waba_id: '', phone_number_id: '' },
		} );
		await wp(
			'option',
			'delete',
			'fair_events_experimental_whatsapp_validation',
			'fair_e2e_whatsapp_response',
			'fair_e2e_whatsapp_extra_templates'
		).catch( () => {} );
		await clearRequests();
		if ( subscriberId ) {
			await api.delete(
				`/wp-json/wp/v2/users/${ subscriberId }?force=true&reassign=1`,
				{ headers: adminHeaders }
			);
		}
		if ( previousFeatures ) {
			await setJsonOption( FEATURES_OPTION, previousFeatures );
		} else {
			await wp( 'option', 'delete', FEATURES_OPTION ).catch( () => {} );
		}
		await api.dispose();
	} );

	test( 'only administrators reach the routes', async () => {
		const anon = await request.newContext( { baseURL: BASE_URL } );
		const target = `${ PATH }/${ feeds.valencia.sourceId }`;
		const body = {
			enabled: false,
			day_of_week: 1,
			time_of_day: '10:00',
		};
		for ( const [ headers, status ] of [
			[ {}, 401 ],
			[ subscriberHeaders, 403 ],
		] ) {
			expect( ( await anon.get( PATH, { headers } ) ).status() ).toBe(
				status
			);
			expect(
				( await anon.put( target, { headers, data: body } ) ).status()
			).toBe( status );
			expect(
				( await anon.delete( target, { headers } ) ).status()
			).toBe( status );
		}
		await anon.dispose();
		expect( await sends() ).toHaveLength( 0 );
	} );

	test( 'saving, changing and removing a feed collaborator', async () => {
		// A collaborator needs confirmed consent for their number.
		let res = await put( feeds.valencia, {
			recipient: standalone( 'Ana', ANA ),
		} );
		expect( res.status() ).toBe( 400 );
		expect( ( await res.json() ).code ).toBe( 'consent_required' );

		res = await put( feeds.valencia, {
			recipient: standalone( 'Ana', 'not a number' ),
			consent: true,
		} );
		expect( res.status() ).toBe( 400 );
		res = await put( feeds.valencia, {
			recipient: { kind: 'group', name: 'Community' },
			consent: true,
		} );
		expect( res.status() ).toBe( 400 );

		// A template without a button opening the feed's page is refused.
		res = await put( feeds.valencia, {
			recipient: standalone( 'Ana', ANA ),
			consent: true,
			template: { name: 'hello_world', language: 'en_US' },
		} );
		expect( res.status() ).toBe( 400 );
		expect( ( await res.json() ).code ).toBe( 'template_url_mismatch' );
		// So is another feed's template.
		res = await put( feeds.valencia, {
			recipient: standalone( 'Ana', ANA ),
			consent: true,
			template: { name: 'madrid_summary', language: 'es_ES' },
		} );
		expect( res.status() ).toBe( 400 );

		res = await put( feeds.valencia, {
			recipient: standalone( 'Ana', ANA ),
			consent: true,
			template: { name: 'valencia_summary', language: 'es_ES' },
		} );
		expect( res.status() ).toBe( 200 );
		const saved = await res.json();
		expect( saved.summary_url ).toBe( feeds.valencia.summaryUrl );
		expect( saved.reminder ).toMatchObject( {
			enabled: true,
			day_of_week: 3,
			time_of_day: '09:30',
			recipient: {
				kind: 'standalone',
				name: 'Ana',
				number: `+${ ANA_DIGITS }`,
			},
			destination_status: 'ok',
			consent_confirmed: true,
			template: {
				name: 'valencia_summary',
				language: 'es_ES',
				matches_feed: true,
			},
		} );
		expect( saved.next_run ).toBeTruthy();
		const { next } = await fixture( 'next', feeds.valencia.sourceId );
		expect( next.send_week ).toMatch( /^\d{4}-W\d{2}$/ );

		// Another number needs consent again; the saved one is unchanged.
		res = await put( feeds.valencia, {
			recipient: standalone( 'Ana', BEA ),
			template: { name: 'valencia_summary', language: 'es_ES' },
		} );
		expect( res.status() ).toBe( 400 );
		expect(
			( await listed( feeds.valencia ) ).feed.reminder.recipient.number
		).toBe( `+${ ANA_DIGITS }` );

		// Removing the collaborator keeps the rest of the reminder.
		res = await put( feeds.valencia, {
			template: { name: 'valencia_summary', language: 'es_ES' },
		} );
		expect( res.status() ).toBe( 200 );
		expect( ( await res.json() ).reminder ).toMatchObject( {
			recipient: null,
			destination_status: 'none',
		} );

		// Deleting the reminder unschedules it.
		expect(
			(
				await api.delete( `${ PATH }/${ feeds.valencia.sourceId }`, {
					headers: adminHeaders,
				} )
			).status()
		).toBe( 200 );
		expect(
			( await fixture( 'next', feeds.valencia.sourceId ) ).next
		).toBeNull();
		expect(
			(
				await api.delete( `${ PATH }/${ feeds.valencia.sourceId }`, {
					headers: adminHeaders,
				} )
			).status()
		).toBe( 404 );
		expect(
			(
				await api.put( `${ PATH }/999999`, {
					headers: adminHeaders,
					data: {
						enabled: false,
						day_of_week: 1,
						time_of_day: '10:00',
					},
				} )
			).status()
		).toBe( 404 );
		expect( await sends() ).toHaveLength( 0 );
	} );

	test( 'each feed reminds its own collaborator with its own link', async () => {
		for ( const [ feed, name, number, template ] of [
			[ feeds.valencia, 'Ana', ANA, 'valencia_summary' ],
			[ feeds.madrid, 'Bea', BEA, 'madrid_summary' ],
		] ) {
			expect(
				(
					await put( feed, {
						recipient: standalone( name, number ),
						consent: true,
						template: { name: template, language: 'es_ES' },
					} )
				).status()
			).toBe( 200 );
		}
		await clearRequests();

		expect( await run( WEEK, feeds.valencia ) ).toMatchObject( {
			state: 'accepted',
		} );
		expect( await run( WEEK, feeds.madrid ) ).toMatchObject( {
			state: 'accepted',
		} );
		let log = await sends();
		expect(
			log.map( ( { to, template, language } ) => [
				to,
				template,
				language,
			] )
		).toEqual( [
			[ ANA_DIGITS, 'valencia_summary', 'es_ES' ],
			[ BEA_DIGITS, 'madrid_summary', 'es_ES' ],
		] );

		// The same collaborator can handle several feeds.
		expect(
			(
				await put( feeds.madrid, {
					recipient: standalone( 'Ana', ANA ),
					consent: true,
					template: { name: 'madrid_summary', language: 'es_ES' },
				} )
			).status()
		).toBe( 200 );
		await clearRequests();
		await run( SHARED_WEEK, feeds.valencia );
		await run( SHARED_WEEK, feeds.madrid );
		log = await sends();
		expect( log.map( ( { to, template } ) => [ to, template ] ) ).toEqual( [
			[ ANA_DIGITS, 'valencia_summary' ],
			[ ANA_DIGITS, 'madrid_summary' ],
		] );

		// The history masks the number and shows WhatsApp's acceptance.
		const { body } = await listed( feeds.valencia );
		const entry = body.history.find(
			( item ) =>
				item.source_id === feeds.valencia.sourceId &&
				item.send_week === WEEK
		);
		expect( entry ).toMatchObject( {
			state: 'accepted',
			recipient: '••••••••401',
			template: { name: 'valencia_summary', language: 'es_ES' },
			delivery: { origin: 'scheduled', outcome: 'accepted' },
		} );
		expect( JSON.stringify( body.history ) ).not.toContain( ANA_DIGITS );
	} );

	test( 'a week is never sent twice', async () => {
		await clearRequests();
		expect( await run( WEEK, feeds.valencia ) ).toMatchObject( {
			state: 'duplicate',
		} );

		// A timed-out send is uncertain and is not repeated, even after
		// the collaborator is replaced.
		await setJsonOption( 'fair_e2e_whatsapp_response', {
			transport: true,
		} );
		expect( await run( TIMEOUT_WEEK, feeds.madrid ) ).toMatchObject( {
			state: 'uncertain',
		} );
		await wp( 'option', 'delete', 'fair_e2e_whatsapp_response' );
		expect(
			(
				await put( feeds.madrid, {
					recipient: standalone( 'Bea', BEA ),
					consent: true,
					template: { name: 'madrid_summary', language: 'es_ES' },
				} )
			).status()
		).toBe( 200 );
		expect( await run( TIMEOUT_WEEK, feeds.madrid ) ).toMatchObject( {
			state: 'duplicate',
		} );
		expect( await sends() ).toHaveLength( 1 );

		const { body } = await listed( feeds.madrid );
		const entry = body.history.find(
			( item ) =>
				item.source_id === feeds.madrid.sourceId &&
				item.send_week === TIMEOUT_WEEK
		);
		expect( entry.state ).toBe( 'uncertain' );
		expect( entry.delivery.outcome ).toBe( 'uncertain' );
	} );

	test( 'skipped runs send nothing and say why', async () => {
		await clearRequests();

		// An empty week.
		expect( await run( EMPTY_WEEK, feeds.valencia ) ).toMatchObject( {
			state: 'skipped',
			reason: 'empty_week',
		} );

		// No collaborator.
		await put( feeds.valencia, {
			template: { name: 'valencia_summary', language: 'es_ES' },
		} );
		expect( await run( OFF_WEEK, feeds.valencia ) ).toMatchObject( {
			state: 'skipped',
			reason: 'no_recipient',
		} );

		// Turned off: the run does nothing at all.
		await put( feeds.madrid, {
			enabled: false,
			recipient: standalone( 'Bea', BEA ),
			consent: true,
			template: { name: 'madrid_summary', language: 'es_ES' },
		} );
		expect( await run( OFF_WEEK, feeds.madrid ) ).toMatchObject( {
			state: 'inactive',
		} );
		expect(
			( await fixture( 'next', feeds.madrid.sourceId ) ).next
		).toBeNull();
		expect( await sends() ).toHaveLength( 0 );

		const { body } = await listed( feeds.valencia );
		const reasons = body.history
			.filter( ( item ) => item.source_id === feeds.valencia.sourceId )
			.map( ( item ) => [ item.send_week, item.state, item.reason ] );
		expect( reasons ).toEqual(
			expect.arrayContaining( [
				[ EMPTY_WEEK, 'skipped', 'empty_week' ],
				[ OFF_WEEK, 'skipped', 'no_recipient' ],
			] )
		);
		expect(
			body.history.some(
				( item ) =>
					item.source_id === feeds.madrid.sourceId &&
					item.send_week === OFF_WEEK
			)
		).toBe( false );
	} );

	test( 'a renamed feed pauses until a matching template is chosen', async () => {
		await put( feeds.valencia, {
			recipient: standalone( 'Ana', ANA ),
			consent: true,
			template: { name: 'valencia_summary', language: 'es_ES' },
		} );
		const newSlug = `${ feeds.valencia.slug }-renamed`;
		const { summaryUrl } = await fixture(
			'rename',
			feeds.valencia.sourceId,
			newSlug
		);
		await clearRequests();

		const { feed } = await listed( feeds.valencia );
		expect( feed.summary_url ).toBe( summaryUrl );
		expect( feed.reminder.template.matches_feed ).toBe( false );
		expect( await run( RENAMED_WEEK, feeds.valencia ) ).toMatchObject( {
			state: 'skipped',
			reason: 'template_url_changed',
		} );
		expect( await sends() ).toHaveLength( 0 );

		// Saving the old template again is checked against the new link.
		const res = await put( feeds.valencia, {
			recipient: standalone( 'Ana', ANA ),
			consent: true,
			template: { name: 'valencia_summary', language: 'es_ES' },
		} );
		expect( res.status() ).toBe( 400 );
		expect( ( await res.json() ).code ).toBe( 'template_url_mismatch' );
		await fixture( 'rename', feeds.valencia.sourceId, feeds.valencia.slug );
	} );

	test( 'a template WhatsApp no longer offers fails without sending', async () => {
		await put( feeds.valencia, {
			recipient: standalone( 'Ana', ANA ),
			consent: true,
			template: { name: 'valencia_summary', language: 'es_ES' },
		} );
		await setJsonOption( 'fair_e2e_whatsapp_extra_templates', [
			buttonTemplate( 'madrid_summary', feeds.madrid.summaryUrl ),
		] );
		await clearRequests();
		expect( await run( INVALID_WEEK, feeds.valencia ) ).toMatchObject( {
			state: 'failed',
			reason: 'template_invalid',
		} );
		expect( await sends() ).toHaveLength( 0 );

		// Without a validated connection nothing is attempted.
		await wp(
			'option',
			'delete',
			'fair_events_experimental_whatsapp_validation'
		);
		await setJsonOption( 'fair_e2e_whatsapp_extra_templates', [
			buttonTemplate( 'valencia_summary', feeds.valencia.summaryUrl ),
		] );
		expect( await run( NOT_READY_WEEK, feeds.valencia ) ).toMatchObject( {
			state: 'failed',
			reason: 'whatsapp_not_ready',
		} );
		const { body } = await listed( feeds.valencia );
		expect( body.connection.ready ).toBe( false );
		expect( await sends() ).toHaveLength( 0 );
	} );

	test( 'each feed says whether its weekly summary opens, by the public page rules (#2579)', async () => {
		const page = `/wp-json/wp/v2/pages/${ feeds.madrid.pageId }`;
		const setPage = async ( data ) =>
			expect(
				( await api.post( page, { headers: adminHeaders, data } ) ).ok()
			).toBeTruthy();
		const summary = async () => ( await listed( feeds.madrid ) ).feed;
		const publicStatus = async () =>
			( await api.get( feeds.madrid.summaryUrl ) ).status();

		const open = await summary();
		expect( open.summary ).toEqual( {
			available: true,
			reason: null,
			wording: NO_WORDING,
			line_template_supported: true,
		} );
		expect( open.summary_url ).toBe( feeds.madrid.summaryUrl );
		expect( open.feed_url ).toContain(
			`source_id=${ feeds.madrid.sourceId }`
		);
		expect( await publicStatus() ).toBe( 200 );

		try {
			for ( const data of [
				{ status: 'draft' },
				{ status: 'private' },
				{ status: 'publish', password: 'secret' },
			] ) {
				await setPage( data );
				const shown = await summary();
				expect( shown.summary ).toEqual( {
					available: false,
					reason: 'page_not_public',
					wording: NO_WORDING,
					line_template_supported: true,
				} );
				// The canonical link stays, for template matching.
				expect( shown.summary_url ).toBe( feeds.madrid.summaryUrl );
				expect( await publicStatus() ).toBe( 404 );
				await setPage( { status: 'publish', password: '' } );
			}

			await wp(
				'eval',
				`$r = new \\FairEvents\\Database\\EventSourceRepository(); $s = $r->get_by_id( ${ feeds.madrid.sourceId } ); $r->update( (int) $s['id'], $s['name'], $s['slug'], $s['data_sources'], false, $s['page_id'] );`
			);
			expect( ( await summary() ).summary.reason ).toBe(
				'feed_disabled'
			);
			expect( await publicStatus() ).toBe( 404 );
		} finally {
			await setPage( { status: 'publish', password: '' } );
			await wp(
				'eval',
				`$r = new \\FairEvents\\Database\\EventSourceRepository(); $s = $r->get_by_id( ${ feeds.madrid.sourceId } ); $r->update( (int) $s['id'], $s['name'], $s['slug'], $s['data_sources'], true, $s['page_id'] );`
			);
		}
		expect( ( await summary() ).summary.available ).toBe( true );
		expect( await sends() ).toHaveLength( 0 );
	} );

	test( 'each feed’s summary wording is saved apart from its reminder and shown only on its summary (#2580)', async () => {
		const header =
			'Hi all! 👋\r\nBring water &amp; snacks — <b>"acro"</b> & more.';
		const defaultMadrid = await summaryText( feeds.madrid );
		const defaultValencia = await summaryText( feeds.valencia );
		expect( defaultValencia ).toMatch( /\n\* .*E2E reminder event/ );

		// Only administrators word a summary.
		const anon = await request.newContext( { baseURL: BASE_URL } );
		for ( const [ headers, status ] of [
			[ {}, 401 ],
			[ subscriberHeaders, 403 ],
		] ) {
			expect(
				(
					await anon.put(
						`${ PATH }/${ feeds.valencia.sourceId }/summary`,
						{ headers, data: NO_WORDING }
					)
				).status()
			).toBe( status );
		}
		await anon.dispose();

		// Invalid wording and unknown feeds are refused.
		expect(
			(
				await putWording( feeds.valencia, {
					title: 'x'.repeat( 201 ),
				} )
			).status()
		).toBe( 400 );
		expect(
			(
				await api.put(
					`${ PATH }/${ feeds.valencia.sourceId }/summary`,
					{
						headers: adminHeaders,
						data: { title: 'Only a title' },
					}
				)
			).status()
		).toBe( 400 );
		expect(
			(
				await api.put( `${ PATH }/999999/summary`, {
					headers: adminHeaders,
					data: NO_WORDING,
				} )
			).status()
		).toBe( 404 );

		// A reminder whose settings must survive the wording.
		expect(
			(
				await put( feeds.valencia, {
					recipient: standalone( 'Ana', ANA ),
					consent: true,
				} )
			).status()
		).toBe( 200 );
		const reminderBefore = ( await listed( feeds.valencia ) ).feed.reminder;

		const res = await putWording( feeds.valencia, {
			title: '  Acro this week  ',
			header,
			footer: 'See you there.\n',
		} );
		expect( res.status() ).toBe( 200 );
		const saved = await res.json();
		expect( saved.summary.wording ).toEqual( {
			...NO_WORDING,
			title: 'Acro this week',
			header: 'Hi all! 👋\nBring water &amp; snacks — <b>"acro"</b> & more.',
			footer: 'See you there.',
		} );
		expect( saved.reminder ).toEqual( reminderBefore );
		expect(
			( await listed( feeds.valencia ) ).feed.summary.wording
		).toEqual( saved.summary.wording );
		expect( ( await listed( feeds.madrid ) ).feed.summary.wording ).toEqual(
			NO_WORDING
		);

		// The title replaces the page title; the header and footer surround
		// the same generated events. The organizer's text stays literal.
		const html = await summaryPage( api, feeds.valencia );
		const [ heading, ...events ] = defaultValencia.split( '\n' );
		expect( messageOf( html ) ).toBe(
			heading.replace( /^.* \(/, 'Acro this week (' ) +
				'\n\n' +
				saved.summary.wording.header +
				'\n\n' +
				events.join( '\n' ) +
				'\n\nSee you there.'
		);
		expect( html ).toContain(
			'<h1 class="fair-weekly-summary__title">Acro this week</h1>'
		);
		expect( html ).toContain(
			'Bring water &amp;amp; snacks — &lt;b&gt;&quot;acro&quot;&lt;/b&gt; &amp; more.'
		);
		expect( await summaryText( feeds.madrid ) ).toBe( defaultMadrid );

		// An empty week keeps the heading and the organizer's text.
		const empty = await summaryPage( api, feeds.valencia, EMPTY_WEEK );
		expect( messageOf( empty ) ).toMatch(
			/^Acro this week \(.*:\n\nHi all! 👋\n.*\n\nSee you there\.$/
		);
		expect( empty ).toContain( 'without a list of events' );

		// Clearing every field restores the exact default and the option goes.
		expect(
			(
				await putWording( feeds.valencia, { title: ' ', header: '\n' } )
			).status()
		).toBe( 200 );
		expect( await summaryText( feeds.valencia ) ).toBe( defaultValencia );
		await expect(
			wp( 'option', 'get', WORDING_OPTION + feeds.valencia.sourceId )
		).rejects.toThrow();
		expect( ( await listed( feeds.valencia ) ).feed.reminder ).toEqual(
			reminderBefore
		);

		// Saving the reminder keeps the wording.
		await putWording( feeds.valencia, { footer: 'Kept' } );
		expect(
			(
				await put( feeds.valencia, {
					recipient: standalone( 'Ana', ANA ),
					consent: true,
					day_of_week: 5,
				} )
			).status()
		).toBe( 200 );
		expect(
			( await listed( feeds.valencia ) ).feed.summary.wording.footer
		).toBe( 'Kept' );
		await putWording( feeds.valencia, {} );
		await api.delete( `${ PATH }/${ feeds.valencia.sourceId }`, {
			headers: adminHeaders,
		} );
		expect( await sends() ).toHaveLength( 0 );
	} );

	test( 'each feed’s agenda link and event line build its summary; older requests keep them (#2581)', async () => {
		const TEMPLATE = '* *{weekday}, {time}, {title}:* {url}';
		const LINK = 'https://lamutable.es/eventos/';
		const defaultValencia = await summaryText( feeds.valencia );
		const defaultMadrid = await summaryText( feeds.madrid );
		const [ heading, ...lines ] = defaultValencia.split( '\n' );
		expect( lines.length ).toBeGreaterThan( 0 );

		// Relative or non-web links, unknown placeholders and multi-line
		// templates are refused, and nothing is saved.
		for ( const data of [
			{ link: '/eventos/' },
			{ link: 'javascript:alert(1)' },
			{ link: 'https://exa mple.test/' },
			{ line_template: '* {day}, {title}' },
			{ line_template: '* {title}\n* {url}' },
			{ line_template: 'x'.repeat( 501 ) },
		] ) {
			const res = await putWording( feeds.valencia, data );
			expect( res.status(), JSON.stringify( data ) ).toBe( 400 );
		}
		expect(
			( await listed( feeds.valencia ) ).feed.summary.wording
		).toEqual( NO_WORDING );

		const res = await putWording( feeds.valencia, {
			title: 'La Mutable',
			link: ` ${ LINK } `,
			line_template: ` ${ TEMPLATE } `,
		} );
		expect( res.status() ).toBe( 200 );
		const saved = await res.json();
		expect( saved.summary.wording ).toEqual( {
			...NO_WORDING,
			title: 'La Mutable',
			link: LINK,
			line_template: TEMPLATE,
		} );
		expect( saved.summary.line_template_supported ).toBe( true );

		// The agenda link replaces the page link next to the title; each
		// generated line is rebuilt from the template, in the same order,
		// with the same weekday, time, title and occurrence link.
		const expectedLines = lines.map( ( line ) => {
			const match = line.match(
				/^\* ([^,]+), (\d\d:\d\d), (.*): (\S+)$/
			);
			expect( match, line ).not.toBeNull();
			return `* *${ match[ 1 ] }, ${ match[ 2 ] }, ${ match[ 3 ] }:* ${ match[ 4 ] }`;
		} );
		const range = heading.replace( /^.*\), /, '' );
		const html = await summaryPage( api, feeds.valencia );
		expect( messageOf( html ) ).toBe(
			[ `La Mutable (${ LINK }), ${ range }`, ...expectedLines ].join(
				'\n'
			)
		);
		expect( html ).toContain( `href="${ LINK }"` );
		expect( await summaryText( feeds.madrid ) ).toBe( defaultMadrid );

		// An editor from before #2581 sends only the title, header and
		// footer: the link and template stay.
		expect(
			(
				await api.put(
					`${ PATH }/${ feeds.valencia.sourceId }/summary`,
					{
						headers: adminHeaders,
						data: { title: '', header: 'Hola', footer: '' },
					}
				)
			).status()
		).toBe( 200 );
		expect(
			( await listed( feeds.valencia ) ).feed.summary.wording
		).toEqual( {
			...NO_WORDING,
			header: 'Hola',
			link: LINK,
			line_template: TEMPLATE,
		} );

		// An explicit empty value clears each one on its own.
		await putWording( feeds.valencia, {
			header: 'Hola',
			link: '',
			line_template: TEMPLATE,
		} );
		const linkCleared = await summaryText( feeds.valencia );
		expect( linkCleared.split( '\n' )[ 0 ] ).toBe( heading );
		expect( linkCleared ).toContain( expectedLines[ 0 ] );

		await putWording( feeds.valencia, {} );
		expect( await summaryText( feeds.valencia ) ).toBe( defaultValencia );
		await expect(
			wp( 'option', 'get', WORDING_OPTION + feeds.valencia.sourceId )
		).rejects.toThrow();
		expect( await sends() ).toHaveLength( 0 );
	} );

	test( 'a deleted feed’s summary wording goes with it, and a new feed starts with none (#2580)', async () => {
		const extra = await fixture( 'feed', 'deleted' );
		created.termIds.push( extra.termId );
		created.pageIds.push( extra.pageId );
		expect(
			( await putWording( extra, { title: 'Soon gone' } ) ).status()
		).toBe( 200 );
		expect(
			await wp( 'option', 'get', WORDING_OPTION + extra.sourceId )
		).toContain( 'Soon gone' );

		const deleted = await api.delete(
			`/wp-json/fair-events/v1/sources/${ extra.sourceId }`,
			{ headers: adminHeaders }
		);
		expect( deleted.status() ).toBe( 200 );
		await expect(
			wp( 'option', 'get', WORDING_OPTION + extra.sourceId )
		).rejects.toThrow();

		const fresh = await fixture( 'feed', 'fresh' );
		created.termIds.push( fresh.termId );
		created.pageIds.push( fresh.pageId );
		created.sourceIds.push( fresh.sourceId );
		expect( ( await listed( fresh ) ).feed.summary.wording ).toEqual(
			NO_WORDING
		);
	} );

	test( 'each feed shows its newest run when a busier feed fills the recent history (#2579)', async () => {
		const before = ( await listed( feeds.valencia ) ).feed.latest_run;
		expect( before ).toMatchObject( {
			source_id: feeds.valencia.sourceId,
		} );

		// More runs of another feed than the recent history lists.
		await wp(
			'eval',
			`$runs = new \\FairEventsExperimental\\WhatsApp\\ReminderRuns(); for ( $week = 1; $week <= 31; $week++ ) { $id = $runs->claim( ${ feeds.madrid.sourceId }, sprintf( '2038-W%02d', $week ) ); $runs->update( $id, array( 'state' => 'skipped', 'reason' => 'empty_week' ) ); }`
		);

		const { body, feed } = await listed( feeds.valencia );
		expect(
			body.history.some(
				( item ) => item.source_id === feeds.valencia.sourceId
			)
		).toBe( false );
		expect( feed.latest_run ).toEqual( before );
		const madrid = body.feeds.find(
			( { source_id: id } ) => id === feeds.madrid.sourceId
		);
		expect( madrid.latest_run ).toEqual( body.history[ 0 ] );
		expect( madrid.latest_run ).toMatchObject( {
			send_week: '2038-W31',
			state: 'skipped',
			reason: 'empty_week',
		} );

		// A saved feed answers with its own newest run too.
		const saved = await put( feeds.valencia, { enabled: false } );
		expect( saved.status() ).toBe( 200 );
		expect( ( await saved.json() ).latest_run ).toEqual( before );
		expect( await sends() ).toHaveLength( 0 );
	} );

	test( 'turning WhatsApp off leaves only the feeds and their summaries', async () => {
		await setJsonOption( FEATURES_OPTION, {
			...( previousFeatures || {} ),
			whatsapp: false,
		} );
		const res = await api.get( PATH, { headers: adminHeaders } );
		expect( res.status() ).toBe( 200 );
		const body = await res.json();
		expect( body.whatsapp_enabled ).toBe( false );
		expect( Object.keys( body ).sort() ).toEqual( [
			'feeds',
			'notification_members',
			'team_members_available',
			'today',
			'whatsapp_enabled',
		] );
		const feed = body.feeds.find(
			( { source_id: id } ) => id === feeds.valencia.sourceId
		);
		expect( feed.summary ).toMatchObject( {
			available: true,
			reason: null,
		} );
		expect( feed ).not.toHaveProperty( 'reminder' );

		// The summary's wording needs no WhatsApp.
		const wordingRes = await api.put(
			`${ PATH }/${ feeds.valencia.sourceId }/summary`,
			{
				headers: adminHeaders,
				data: { title: 'Off but worded', header: '', footer: '' },
			}
		);
		expect( wordingRes.status() ).toBe( 200 );
		const worded = await wordingRes.json();
		expect( worded.summary.wording.title ).toBe( 'Off but worded' );
		expect( worded ).not.toHaveProperty( 'reminder' );
		expect( await summaryText( feeds.valencia ) ).toMatch(
			/^Off but worded \(/
		);
		expect( feed ).not.toHaveProperty( 'latest_run' );
		expect(
			(
				await api.put( `${ PATH }/${ feeds.valencia.sourceId }`, {
					headers: adminHeaders,
					data: {
						enabled: false,
						day_of_week: 1,
						time_of_day: '10:00',
					},
				} )
			).status()
		).toBe( 404 );
		const anon = await request.newContext( { baseURL: BASE_URL } );
		expect( ( await anon.get( PATH ) ).status() ).toBe( 401 );
		await anon.dispose();
		await putWording( feeds.valencia, {} );
		await setJsonOption( FEATURES_OPTION, {
			...( previousFeatures || {} ),
			whatsapp: true,
		} );
	} );
} );
