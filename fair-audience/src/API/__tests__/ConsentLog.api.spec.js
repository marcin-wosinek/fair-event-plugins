/**
 * Playwright API tests for the mailing consent log (#2942): every change of
 * mailing permission adds one entry, a grant needs its entry, and a
 * withdrawal whose entry could not be written is logged later as it
 * happened. Failing log writes come from e2e/mu-plugins/fair-e2e-consent-log.php.
 */

import { test, expect, request } from '@playwright/test';
import {
	authHeaders,
	BASE_URL,
	createTicketedEvent,
} from './support/signup-fixtures.js';
import {
	mailingRequests,
	testAddresses,
} from '../../../../e2e/support/mailing-requests.js';

const PARTICIPANTS = '/wp-json/fair-audience/v1/participants';
const MAILING = '/wp-json/fair-audience/v1/mailing-signup';
const MAX_CLOCK_DRIFT = 5 * 60 * 1000;

const basicAuth = ( user, password ) => ( {
	Authorization:
		'Basic ' +
		Buffer.from( `${ user }:${ password }` ).toString( 'base64' ),
} );

test.describe( 'Consent log', () => {
	const { email, cleanup } = testAddresses( 'consent' );
	const userIds = [];
	const eventIds = [];
	let api;
	let adminId;

	const state = ( address ) => mailingRequests( 'state', address );
	const cron = () => mailingRequests( 'cron' );
	const failLog = async ( data = {} ) => {
		const res = await api.post( '/wp-json/fair-e2e/v1/consent-log/fail', {
			headers: authHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	};
	const post = ( address, profile, data = {} ) =>
		api.post( PARTICIPANTS, {
			headers: authHeaders,
			data: {
				name: 'Consent',
				email: address,
				email_profile: profile,
				...data,
			},
		} );
	const create = async ( address, profile, data ) => {
		const res = await post( address, profile, data );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return ( await res.json() ).id;
	};
	const put = ( id, address, data ) =>
		api.put( `${ PARTICIPANTS }/${ id }`, {
			headers: authHeaders,
			data: { name: 'Consent', email: address, ...data },
		} );
	const edit = async ( id, address, data ) => {
		const res = await put( id, address, data );
		expect( res.ok(), await res.text() ).toBeTruthy();
	};
	const subscriptionUrl = async ( id ) =>
		(
			await (
				await api.get( `${ PARTICIPANTS }/${ id }/subscription-url`, {
					headers: authHeaders,
				} )
			).json()
		).url;
	const choose = async ( url, profile ) =>
		(
			await api.post( url, { form: { email_profile: profile } } )
		).status();
	const ask = async ( address ) => {
		const res = await api.post( MAILING, {
			data: { name: 'Consent', surname: 'Tester', email: address },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	};
	const confirm = ( token ) =>
		api.post( `${ MAILING }/confirm`, { data: { token } } );
	const anonymize = async ( id ) => {
		const res = await api.post(
			'/wp-json/fair-e2e/v1/ticket-transfers/anonymize',
			{ headers: authHeaders, data: { participant_id: id } }
		);
		return ( await res.json() ).anonymized;
	};

	// The history administrators see, newest first.
	const history = async ( id, params = {}, headers = authHeaders ) => {
		const res = await api.get( `${ PARTICIPANTS }/${ id }/consent-log`, {
			headers,
			params,
		} );
		return { status: res.status(), body: await res.json() };
	};

	// Entries as [ old, new, source, acting user ], oldest first.
	const changes = ( { evidence } ) =>
		evidence.map( ( entry ) => [
			entry.old_profile,
			entry.new_profile,
			entry.source,
			Number( entry.performed_by ),
		] );
	const utc = ( time ) => Date.parse( `${ time.replace( ' ', 'T' ) }Z` );

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		const me = await api.get( '/wp-json/wp/v2/users/me', {
			headers: authHeaders,
		} );
		adminId = ( await me.json() ).id;
	} );

	test.afterEach( async () => {
		await failLog();
	} );

	test.afterAll( async () => {
		await cleanup();
		for ( const id of eventIds ) {
			await api.delete( `/wp-json/wp/v2/fair_event/${ id }`, {
				headers: authHeaders,
				params: { force: true },
			} );
		}
		for ( const id of userIds ) {
			await api.delete( `/wp-json/wp/v2/users/${ id }`, {
				headers: authHeaders,
				params: { force: true, reassign: adminId },
			} );
		}
		await api.dispose();
	} );

	test( 'an organizer creating or editing a profile is logged once per change', async () => {
		for ( const profile of [ 'marketing', 'declined' ] ) {
			const address = email( `create-${ profile }` );
			await create( address, profile );
			expect( changes( await state( address ) ) ).toEqual( [
				[ null, profile, 'admin_create', adminId ],
			] );
		}

		const address = email( 'edit' );
		const id = await create( address, 'minimal' );
		const expected = [];
		let current = 'minimal';
		for ( const next of [
			'marketing',
			'minimal',
			'declined',
			'minimal',
			'marketing',
			'declined',
			'marketing',
		] ) {
			// Saving it twice changes consent once.
			await edit( id, address, { email_profile: next } );
			await edit( id, address, { email_profile: next } );
			expected.push( [ current, next, 'admin_edit', adminId ] );
			current = next;
		}
		// Without a mailing choice, or with an unknown one, nothing changes.
		await edit( id, address, { name: 'Renamed' } );
		expect(
			( await put( id, address, { email_profile: 'other' } ) ).status()
		).toBe( 400 );

		const stored = await state( address );
		expect( stored.participant.email_profile ).toBe( 'marketing' );
		expect( changes( stored ) ).toEqual( expected );
		for ( const { created_at: createdAt } of stored.evidence ) {
			expect( Math.abs( utc( createdAt ) - Date.now() ) ).toBeLessThan(
				MAX_CLOCK_DRIFT
			);
		}
	} );

	test( 'the subscription page logs withdrawal and resubscription, not repeats', async () => {
		const address = email( 'page' );
		const url = await subscriptionUrl( await create( address, 'minimal' ) );
		for ( const profile of [
			'minimal',
			'marketing',
			'marketing',
			'minimal',
			'minimal',
			'marketing',
		] ) {
			expect( await choose( url, profile ) ).toBe( 200 );
		}
		expect( changes( await state( address ) ) ).toEqual( [
			[ 'minimal', 'marketing', 'subscription_page', 0 ],
			[ 'marketing', 'minimal', 'subscription_page', 0 ],
			[ 'minimal', 'marketing', 'subscription_page', 0 ],
		] );
	} );

	test( "a signed-in user's own subscription names them", async () => {
		const username = `consent-user-${ Date.now() }`;
		const password = `Consent-${ Date.now() }!`;
		const user = await (
			await api.post( '/wp-json/wp/v2/users', {
				headers: authHeaders,
				data: {
					username,
					email: `${ username }@example.test`,
					password,
				},
			} )
		).json();
		userIds.push( user.id );
		const address = email( 'signed-in' );
		await create( address, 'minimal', { wp_user_id: user.id } );

		for ( let i = 0; i < 2; i++ ) {
			const res = await api.post( MAILING, {
				headers: basicAuth( username, password ),
				data: { name: 'Consent', surname: 'User', email: address },
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
		}
		expect( changes( await state( address ) ) ).toEqual( [
			[ 'minimal', 'marketing', 'signed_in', user.id ],
		] );
	} );

	test( 'verbal consent and declines are logged with their event', async () => {
		const event = await createTicketedEvent( api, {
			title: `Consent log ${ Date.now() }`,
			ticketTypes: [ { name: 'Free', price: 0 } ],
		} );
		eventIds.push( event.eventId );
		const yes = email( 'verbal-yes' );
		const no = email( 'verbal-no' );
		const ids = [
			await create( yes, 'minimal' ),
			await create( no, 'minimal' ),
		];
		const base = `/wp-json/fair-audience/v1/event-dates/${ event.eventDateId }/participants`;
		const linked = await api.post( `${ base }/batch`, {
			headers: authHeaders,
			data: { participant_ids: ids, label: 'signed_up' },
		} );
		expect( linked.ok(), await linked.text() ).toBeTruthy();

		const record = async () => {
			const res = await api.post( `${ base }/marketing-consent`, {
				headers: authHeaders,
				data: {
					marketing_ids: [ ids[ 0 ] ],
					declined_ids: [ ids[ 1 ] ],
				},
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
			return res.json();
		};
		expect( await record() ).toMatchObject( { upgraded: 1, declined: 1 } );
		expect( await record() ).toMatchObject( { skipped: 2, failed: 0 } );

		const granted = await state( yes );
		expect( changes( granted ) ).toEqual( [
			[ 'minimal', 'marketing', 'verbal_admin', adminId ],
		] );
		expect( Number( granted.evidence[ 0 ].event_date_id ) ).toBe(
			event.eventDateId
		);
		expect( changes( await state( no ) ) ).toEqual( [
			[ 'minimal', 'declined', 'verbal_admin', adminId ],
		] );
	} );

	test( 'an audience import logs every member with its importer', async () => {
		const header =
			'format_version,name,surname,email,phone,instagram,email_profile,weekly_summary_opt_out';
		const members = {
			marketing: email( 'import-marketing' ),
			minimal: email( 'import-minimal' ),
			declined: email( 'import-declined' ),
		};
		const upload = async () => {
			const lines = Object.entries( members ).map(
				( [ profile, address ] ) =>
					`1,Imported,,${ address },,,${ profile },0`
			);
			const res = await api.post( `${ PARTICIPANTS }/import`, {
				headers: authHeaders,
				multipart: {
					file: {
						name: 'audience.csv',
						mimeType: 'text/csv',
						buffer: Buffer.from(
							[ header, ...lines ].join( '\r\n' )
						),
					},
				},
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
		};

		// A member whose entry fails is not imported, and can be repeated.
		await failLog( { source: 'csv_import' } );
		await upload();
		expect( ( await state( members.marketing ) ).participant ).toBeNull();
		await failLog();
		await upload();
		await upload();

		for ( const [ profile, address ] of Object.entries( members ) ) {
			// A wish for the mailing arrives as a request, not as permission.
			const permission = 'marketing' === profile ? 'minimal' : profile;
			const stored = await state( address );
			expect( changes( stored ), profile ).toEqual( [
				[ null, permission, 'csv_import', adminId ],
			] );
			expect( Boolean( stored.request ), profile ).toBe(
				'marketing' === profile
			);
		}

		// Later entries do not end the protection of the imported request.
		const id = ( await state( members.marketing ) ).participant.id;
		await edit( id, members.marketing, { name: 'Edited' } );
		await cron();
		expect( ( await state( members.marketing ) ).request ).toMatchObject( {
			import_protected: '1',
			expires_at: null,
		} );
	} );

	test( 'a confirmation without its entry grants nothing and can be retried', async () => {
		const address = email( 'confirm' );
		const id = await create( address, 'declined' );
		await ask( address );
		await ask( address );
		const { token, evidence } = await state( address );
		expect( evidence ).toHaveLength( 1 );

		await failLog( { participant_id: id } );
		expect( ( await confirm( token.token ) ).status() ).toBe( 500 );
		let stored = await state( address );
		expect( stored.participant.email_profile ).toBe( 'declined' );
		expect( stored.request ).not.toBeNull();
		expect( stored.token.token ).toBe( token.token );
		expect( stored.unlogged ).toBeNull();

		await failLog();
		expect( ( await confirm( token.token ) ).ok() ).toBeTruthy();
		expect( ( await confirm( token.token ) ).ok() ).toBeFalsy();
		stored = await state( address );
		expect( stored.participant.email_profile ).toBe( 'marketing' );
		expect( stored.ended ).toMatchObject( {
			outcome: 'confirmed',
			preferences: null,
		} );
		expect( changes( stored ).slice( 1 ) ).toEqual( [
			[ 'declined', 'marketing', 'email_confirmation', 0 ],
		] );
	} );

	test( 'direct grants and new profiles without their entry change nothing', async () => {
		const address = email( 'blocked' );
		const id = await create( address, 'minimal' );
		const url = await subscriptionUrl( id );
		await failLog( { participant_id: id } );
		expect( await choose( url, 'marketing' ) ).toBe( 500 );
		expect(
			(
				await put( id, address, {
					name: 'Unsaved',
					email_profile: 'marketing',
				} )
			).status()
		).toBe( 500 );
		let stored = await state( address );
		expect( stored.participant.email_profile ).toBe( 'minimal' );
		expect( stored.evidence ).toEqual( [] );

		// Taking back a decline allows more, so it needs its entry too.
		await failLog();
		await edit( id, address, { email_profile: 'declined' } );
		await failLog( { participant_id: id } );
		expect(
			( await put( id, address, { email_profile: 'minimal' } ) ).status()
		).toBe( 500 );
		stored = await state( address );
		expect( stored.participant.email_profile ).toBe( 'declined' );

		await failLog( { source: 'admin_create' } );
		const unborn = email( 'unborn' );
		expect( ( await post( unborn, 'marketing' ) ).status() ).toBe( 500 );
		expect( ( await state( unborn ) ).participant ).toBeNull();
		await failLog();
		await create( unborn, 'marketing' );
		expect( ( await state( unborn ) ).evidence ).toHaveLength( 1 );
	} );

	test( 'taking back a decline keeps the pending request', async () => {
		const address = email( 'undecline' );
		const id = await create( address, 'declined' );
		await ask( address );
		const { request: pending, token } = await state( address );
		await edit( id, address, { email_profile: 'minimal' } );
		expect( ( await state( address ) ).request ).toEqual( pending );
		expect( ( await confirm( token.token ) ).ok() ).toBeTruthy();
	} );

	test( 'direct choices record how the request ended', async () => {
		for ( const [ profile, outcome ] of [
			[ 'marketing', 'granted' ],
			[ 'minimal', 'cancelled' ],
		] ) {
			const address = email( `outcome-${ outcome }` );
			const id = await create( address, 'minimal' );
			await ask( address );
			await choose( await subscriptionUrl( id ), profile );
			const { ended, token } = await state( address );
			expect( ended.outcome ).toBe( outcome );
			expect( token ).toBeNull();
		}
	} );

	test( 'an expired request records that and changes no consent', async () => {
		const address = email( 'expired' );
		await create( address, 'minimal' );
		await ask( address );
		await mailingRequests( 'expire', address, 'request' );
		const stored = await state( address );
		expect( stored.request ).toBeNull();
		expect( stored.ended ).toMatchObject( {
			outcome: 'expired',
			preferences: null,
		} );
		expect( stored.ended.resolved_at ).toBe( stored.ended.expires_at );
		expect( stored.participant.email_profile ).toBe( 'minimal' );
		expect( stored.evidence ).toEqual( [] );

		// Asking again starts over.
		await ask( address );
		const renewed = await state( address );
		expect( renewed.request ).not.toBeNull();
		expect( renewed.ended ).toBeNull();
	} );

	test( 'a withdrawal whose entry failed takes effect and is logged once later', async () => {
		const address = email( 'withdraw' );
		const id = await create( address, 'marketing' );
		const url = await subscriptionUrl( id );
		await failLog( { participant_id: id } );
		expect( await choose( url, 'minimal' ) ).toBe( 200 );

		const queued = await state( address );
		expect( queued.participant.email_profile ).toBe( 'minimal' );
		expect( queued.evidence ).toHaveLength( 1 );
		expect( queued.unlogged ).toHaveLength( 1 );
		expect( queued.notice ).toContain( `participant_id=${ id }"` );
		const recipients = await api.get( `${ PARTICIPANTS }/export`, {
			headers: authHeaders,
			params: { scope: 'subscribers' },
		} );
		expect( ( await recipients.json() ).content ).not.toContain( address );

		// The organizer's own withdrawal names them, also after the retry.
		const other = email( 'withdraw-admin' );
		const otherId = await create( other, 'marketing' );
		await failLog( { participant_id: otherId } );
		await edit( otherId, other, { email_profile: 'declined' } );

		// Still failing: kept. Then written once, however often it runs.
		await cron();
		expect( ( await state( other ) ).unlogged ).toHaveLength( 1 );
		await failLog();
		await cron();
		await cron();
		for ( const [ who, before, entry ] of [
			[ address, id, [ 'marketing', 'minimal', 'subscription_page', 0 ] ],
			[
				other,
				otherId,
				[ 'marketing', 'declined', 'admin_edit', adminId ],
			],
		] ) {
			const stored = await state( who );
			expect( changes( stored ).slice( 1 ) ).toEqual( [ entry ] );
			expect( stored.unlogged ).toBeNull();
			expect( stored.notice ).not.toContain(
				`participant_id=${ before }"`
			);
		}
		expect( ( await state( address ) ).evidence[ 1 ].created_at ).toBe(
			queued.unlogged[ 0 ].created_at
		);
	} );

	test( 'a withdrawal takes effect even when it cannot be queued', async () => {
		const address = email( 'unqueued' );
		const id = await create( address, 'marketing' );
		await failLog( { participant_id: id, queue: true } );
		await edit( id, address, { email_profile: 'minimal' } );
		const stored = await state( address );
		expect( stored.participant.email_profile ).toBe( 'minimal' );
		expect( stored.unlogged ).toBeNull();
	} );

	test( 'recovery after resubscribing keeps the newer permission', async () => {
		const address = email( 'resubscribe' );
		const id = await create( address, 'marketing' );
		const url = await subscriptionUrl( id );
		await failLog( { source: 'admin_edit' } );
		await edit( id, address, { email_profile: 'minimal' } );
		await mailingRequests( 'backdate', address );
		// Recovery still fails here, while the new grant can be logged.
		expect( await choose( url, 'marketing' ) ).toBe( 200 );
		let stored = await state( address );
		expect( stored.participant.email_profile ).toBe( 'marketing' );
		expect( stored.unlogged ).toHaveLength( 1 );

		await failLog();
		await cron();
		await cron();
		stored = await state( address );
		expect( stored.participant.email_profile ).toBe( 'marketing' );
		expect( stored.unlogged ).toBeNull();
		// In the order it happened, although written last.
		const recovered = changes( stored );
		expect(
			recovered.findIndex( ( [ , , source ] ) => source === 'admin_edit' )
		).toBeLessThan(
			recovered.findIndex(
				( [ , , source ] ) => source === 'subscription_page'
			)
		);
		expect( recovered ).toHaveLength( 3 );
	} );

	test( 'anonymizing erases the evidence for good', async () => {
		const address = email( 'anonymize' );
		const id = await create( address, 'marketing' );
		await failLog( { participant_id: id } );
		await edit( id, address, { email_profile: 'minimal' } );
		await ask( address );
		expect( ( await state( address ) ).unlogged ).toHaveLength( 1 );

		expect( await anonymize( id ) ).toBe( true );
		await failLog();
		await cron();

		const detail = await (
			await api.get( `${ PARTICIPANTS }/${ id }`, {
				headers: authHeaders,
			} )
		).json();
		expect( detail.name ).toBe( 'Deleted' );
		expect( detail.email_profile ).toBe( 'minimal' );
		const stored = await mailingRequests( 'state-id', `${ id }` );
		expect( stored.evidence ).toEqual( [] );
		expect( stored.unlogged ).toBeNull();
		expect( stored.request ).toBeNull();
		expect( stored.ended ).toBeNull();
		expect( stored.notice ).not.toContain( `participant_id=${ id }"` );
		await api.delete( `${ PARTICIPANTS }/${ id }`, {
			headers: authHeaders,
		} );
	} );

	test( 'a profile is not deleted while its evidence is pending', async () => {
		const address = email( 'delete' );
		const id = await create( address, 'marketing' );
		await failLog( { participant_id: id } );
		await edit( id, address, { email_profile: 'minimal' } );
		const remove = () =>
			api.delete( `${ PARTICIPANTS }/${ id }`, { headers: authHeaders } );

		const refused = await remove();
		expect( refused.status() ).toBe( 503 );
		expect( ( await refused.json() ).code ).toBe(
			'consent_record_pending'
		);
		expect( ( await state( address ) ).unlogged ).toHaveLength( 1 );

		await failLog();
		expect( ( await remove() ).ok() ).toBeTruthy();
		const { evidence } = await mailingRequests( 'state-id', `${ id }` );
		expect( evidence.map( ( entry ) => entry.source ) ).toEqual( [
			'admin_create',
			'admin_edit',
		] );
	} );

	test( 'an edit made from earlier data does not undo a withdrawal', async () => {
		const address = email( 'stale' );
		await create( address, 'marketing' );
		expect( await mailingRequests( 'stale', address ) ).toEqual( {
			saved: true,
		} );
		expect( ( await state( address ) ).participant.email_profile ).toBe(
			'minimal'
		);
	} );

	test( 'consent saved by an outdated plugin is logged', async () => {
		const address = email( 'other-plugin' );
		await mailingRequests( 'other-plugin', address );
		expect( changes( await state( address ) ) ).toEqual( [
			[ null, 'marketing', 'other_plugin', 0 ],
		] );
	} );

	test( 'administrators read one participant’s history, newest first and in pages', async () => {
		const address = email( 'history' );
		const id = await create( address, 'marketing' );
		await create( email( 'history-other' ), 'declined' );
		for ( const next of [ 'minimal', 'declined' ] ) {
			await edit( id, address, { email_profile: next } );
		}

		const all = await history( id );
		expect( all.status ).toBe( 200 );
		expect( all.body ).toMatchObject( {
			total: 3,
			page: 1,
			per_page: 20,
			total_pages: 1,
		} );
		expect(
			all.body.items.map( ( item ) => [
				item.old_profile,
				item.new_profile,
				item.is_initial,
				item.source,
				item.performed_by.id,
			] )
		).toEqual( [
			[ 'minimal', 'declined', false, 'admin_edit', adminId ],
			[ 'marketing', 'minimal', false, 'admin_edit', adminId ],
			[ null, 'marketing', true, 'admin_create', adminId ],
		] );
		expect( all.body.items[ 0 ].performed_by.display_name ).toBeTruthy();
		for ( const { created_at: createdAt } of all.body.items ) {
			expect( createdAt ).toMatch( /^\d{4}-\d\d-\d\dT[\d:]{8}Z$/ );
			expect(
				Math.abs( Date.parse( createdAt ) - Date.now() )
			).toBeLessThan( MAX_CLOCK_DRIFT );
		}

		const pages = [];
		for ( const page of [ 1, 2, 3 ] ) {
			const { body } = await history( id, { page, per_page: 2 } );
			expect( body ).toMatchObject( { total: 3, total_pages: 2 } );
			pages.push( body.items );
		}
		expect( pages.map( ( items ) => items.length ) ).toEqual( [ 2, 1, 0 ] );
		expect( pages.flat() ).toEqual( all.body.items );

		const quiet = await history(
			await create( email( 'history-none' ), 'minimal' )
		);
		expect( quiet.body ).toMatchObject( { items: [], total: 0 } );
		for ( const params of [
			{ page: 0 },
			{ per_page: 0 },
			{ per_page: 101 },
		] ) {
			expect( ( await history( id, params ) ).status ).toBe( 400 );
		}
		expect( ( await history( 999999999 ) ).status ).toBe( 404 );
	} );

	test( 'only administrators read the history', async () => {
		const id = await create( email( 'history-access' ), 'marketing' );
		const username = `consent-editor-${ Date.now() }`;
		const password = `Consent-${ Date.now() }!`;
		const user = await (
			await api.post( '/wp-json/wp/v2/users', {
				headers: authHeaders,
				data: {
					username,
					email: `${ username }@example.test`,
					password,
					roles: [ 'editor' ],
				},
			} )
		).json();
		userIds.push( user.id );

		expect( ( await history( id, {}, {} ) ).status ).toBe( 401 );
		expect(
			( await history( id, {}, basicAuth( username, password ) ) ).status
		).toBe( 403 );
	} );

	test( 'the history leaves out waiting entries, then shows them when they happened', async () => {
		const address = email( 'history-recovered' );
		const id = await create( address, 'marketing' );
		const url = await subscriptionUrl( id );
		await failLog( { source: 'admin_edit' } );
		await edit( id, address, { email_profile: 'minimal' } );
		expect( await choose( url, 'marketing' ) ).toBe( 200 );
		const sources = async () =>
			( await history( id ) ).body.items.map( ( item ) => item.source );
		expect( await sources() ).toEqual( [
			'subscription_page',
			'admin_create',
		] );

		// An hour earlier than both, so time decides and not the entry's ID.
		await mailingRequests( 'backdate', address );
		await failLog();
		await cron();
		expect( await sources() ).toEqual( [
			'subscription_page',
			'admin_create',
			'admin_edit',
		] );
	} );
} );
