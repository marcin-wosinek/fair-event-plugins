/**
 * Playwright API tests for the get-tickets viewer-context endpoint (#1300):
 * the request-time personalization the Event Signup block's cache-safe
 * baseline render can no longer compute itself, since a full-page cache
 * stores and replays it.
 *
 * These assertions hold whether or not fair-audience (the only current
 * consumer of fair_events_signup_viewer_context) is active on the stack
 * this suite runs against: an anonymous caller — and an authenticated admin
 * who isn't linked to any fair-audience participant — both resolve to no
 * viewer, so `viewer_resolved` is false and the response is the same
 * no-op payload either way. That is also exactly the guarantee the ticket's
 * "discloses nothing about a participant other than the current viewer"
 * acceptance criterion needs: nothing here can be used to enumerate or infer
 * another visitor's identity.
 */

import { test, expect, request } from '@playwright/test';
import {
	createTicketedEvent,
	requestSender,
} from '../../../../e2e/support/ticketed-event';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const VIEWER_CONTEXT_PATH =
	'/wp-json/fair-events/v1/get-tickets/viewer-context';

test.describe( 'GetTicketsController — viewer-context', () => {
	let api;
	let eventDateId;
	let eventPostId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		await createTicketedEvent( requestSender( api, adminHeaders ), {
			title: `Get-tickets viewer-context test ${ Date.now() }`,
			date: {
				title: `Get-tickets viewer-context test ${ Date.now() }`,
				start_date: '2035-06-01',
			},
			tickets: {
				capacity: undefined,
				types: [
					{
						name: 'General',
						minimum_instances: undefined,
						price: 15,
					},
				],
				activities: undefined,
			},
			track: {
				post: ( id ) => {
					eventPostId = id;
				},
				eventDate: ( id ) => {
					eventDateId = id;
				},
			},
		} );
	} );

	test.afterAll( async () => {
		if ( eventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{ headers: adminHeaders }
			);
		}
		if ( eventPostId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ eventPostId }?force=true`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
	} );

	test( 'requires event_date_id', async () => {
		const res = await api.get( VIEWER_CONTEXT_PATH );
		expect( res.status() ).toBe( 400 );
	} );

	test( 'an unknown event_date_id 404s', async () => {
		const res = await api.get( VIEWER_CONTEXT_PATH, {
			params: { event_date_id: 999999999 },
		} );
		expect( res.status() ).toBe( 404 );
		expect( ( await res.json() ).code ).toBe( 'invalid_event_date' );
	} );

	test( 'an anonymous caller gets a no-op payload — no fieldsets, no prefill, not signed up', async () => {
		const res = await api.get( VIEWER_CONTEXT_PATH, {
			params: { event_date_id: eventDateId },
		} );
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();

		expect( body.viewer_resolved ).toBe( false );
		expect( body.token_identity_validated ).toBe( false );
		expect( body.suppress_form ).toBe( false );
		expect( body.ticket_type_fieldset_html ).toBeNull();
		expect( body.ticket_options_fieldset_html ).toBeNull();
		expect( body.before_form_html ).toBeNull();
		expect( body.before_submit_html ).toBeNull();
		expect( body.after_form_html ).toBeNull();
		expect( body.occurrences_signed_up ).toEqual( [] );
		expect( body.prefill_name ).toBe( '' );
		expect( body.prefill_email ).toBe( '' );
	} );

	test( 'a malformed participant token resolves to the anonymous no-op payload', async () => {
		const res = await api.get( VIEWER_CONTEXT_PATH, {
			params: {
				event_date_id: eventDateId,
				participant_token: 'not-a-valid-token',
			},
		} );
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();

		expect( body.viewer_resolved ).toBe( false );
		expect( body.token_identity_validated ).toBe( false );
		expect( body.prefill_name ).toBe( '' );
		expect( body.prefill_email ).toBe( '' );
	} );

	test( 'an authenticated admin with no linked participant gets the same no-op payload as an anonymous caller — no enumeration', async () => {
		const res = await api.get( VIEWER_CONTEXT_PATH, {
			headers: adminHeaders,
			params: { event_date_id: eventDateId },
		} );
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();

		expect( body.viewer_resolved ).toBe( false );
		expect( body.prefill_name ).toBe( '' );
		expect( body.prefill_email ).toBe( '' );
	} );

	test( 'the form for another person gets fresh anonymous fieldsets and nothing about a viewer (#1528)', async () => {
		const anon = await request.newContext( { baseURL: BASE_URL } );
		const res = await anon.get( VIEWER_CONTEXT_PATH, {
			params: {
				event_date_id: eventDateId,
				register_another_person: '1',
			},
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		const body = await res.json();
		await anon.dispose();

		expect( body.register_another_person ).toBe( true );
		expect( body.viewer_resolved ).toBe( false );
		expect( body.token_identity_validated ).toBe( false );
		expect( body.prefill_name ).toBe( '' );
		expect( body.prefill_email ).toBe( '' );
		expect( body.occurrences_signed_up ).toEqual( [] );
		expect( body.existing_signup_html ).toBeNull();
		expect( body.before_form_html ).toBeNull();
		expect( body.after_form_html ).toBeNull();
		// Unlike the ordinary anonymous no-op, the baseline ticket types are
		// rendered anew, at their undiscounted price.
		expect( body.ticket_type_fieldset_html ).toContain( 'General' );
		expect( body.ticket_type_fieldset_html ).toContain(
			'data-ticket-price="15.00"'
		);
	} );

	test( 'the form for another person is refused with a participant token or a signed-in account (#1528)', async () => {
		const anon = await request.newContext( { baseURL: BASE_URL } );
		const withToken = await anon.get( VIEWER_CONTEXT_PATH, {
			params: {
				event_date_id: eventDateId,
				register_another_person: '1',
				participant_token: 'any-token',
			},
		} );
		expect( withToken.status() ).toBe( 400 );
		expect( ( await withToken.json() ).code ).toBe(
			'register_another_person_unavailable'
		);
		await anon.dispose();

		const signedIn = await api.get( VIEWER_CONTEXT_PATH, {
			headers: adminHeaders,
			params: {
				event_date_id: eventDateId,
				register_another_person: '1',
			},
		} );
		expect( signedIn.status() ).toBe( 400 );
		expect( ( await signedIn.json() ).code ).toBe(
			'register_another_person_unavailable'
		);
	} );

	test( 'display flags round-trip without affecting viewer_resolved', async () => {
		const res = await api.get( VIEWER_CONTEXT_PATH, {
			params: {
				event_date_id: eventDateId,
				show_ticket_price: '0',
				show_option_prices: '0',
			},
		} );
		expect( res.ok() ).toBeTruthy();
		expect( ( await res.json() ).viewer_resolved ).toBe( false );
	} );
} );
