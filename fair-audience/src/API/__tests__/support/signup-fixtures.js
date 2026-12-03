/**
 * Shared fixtures for the Fair Audience signup API specs that buy against
 * the Mollie double: admin credentials, the payment-lifecycle.php WP-CLI
 * fixture, a post-linked ticketed event and the admin's own participant.
 */

import { expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
export const EVENT_SIGNUP = '/wp-json/fair-audience/v1/event-signup';

export const authHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

// Whole cents of a stored decimal string or a response number.
export const cents = ( amount ) => Math.round( Number( amount ) * 100 );

/**
 * Run WP-CLI in the tests site. Fixtures run without blocking the event
 * loop, so idle keep-alive connections aren't closed unnoticed between
 * requests.
 *
 * @param {...string} args WP-CLI arguments.
 * @return {Promise<string>} Its standard output.
 */
export async function wpCli( ...args ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[ 'wp-env', 'run', 'tests-cli', 'wp', ...args ],
		{
			cwd: new URL( '../../../../../', import.meta.url ),
			encoding: 'utf8',
		}
	);
	return stdout;
}

/**
 * Run one action of e2e/mu-plugins/scripts/payment-lifecycle.php.
 *
 * @param {string} action Fixture action.
 * @param {Object} data   Its JSON input.
 * @return {Promise<Object>} The action's result.
 */
export async function lifecycle( action, data = {} ) {
	const stdout = await wpCli(
		'eval-file',
		'wp-content/mu-plugins/scripts/payment-lifecycle.php',
		action,
		JSON.stringify( data )
	);
	const match = stdout.match( /E2E_PAYMENT_LIFECYCLE:(\{.*\})/ );
	if ( ! match ) {
		throw new Error(
			`Expected E2E_PAYMENT_LIFECYCLE output, got:\n${ stdout }`
		);
	}
	return JSON.parse( match[ 1 ] );
}

// One sale period that is open for every test run.
const ALWAYS_ON_SALE_PERIOD = {
	name: 'Always on',
	sale_start: '2020-01-01 00:00:00',
	sale_end: '2099-01-01 00:00:00',
};

const ticketTypeRow = ( { name, scope = 'single_instance' } ) => ( {
	name,
	capacity: null,
	minimum_activities: 0,
	disable_at: null,
	recurrence_scope: scope,
	minimum_instances: 1,
	group_ids: [],
} );

const ticketPriceRow = ( { price = 0 }, ticketTypeIndex ) => ( {
	ticket_type_index: ticketTypeIndex,
	sale_period_index: 0,
	price,
} );

const activityRow = ( { name, price = 0, capacity = null } ) => ( {
	name,
	price,
	capacity,
} );

/**
 * Body for PUT /event-dates/{id}/tickets: uncapped ticket types and
 * activities, each type priced in the single always-on sale period.
 *
 * @param {Object[]} ticketTypes { name, price, scope }.
 * @param {Object[]} activities  { name, price, capacity }.
 * @return {Object} Request body.
 */
function ticketsPayload( ticketTypes, activities ) {
	return {
		capacity: null,
		ticket_types: ticketTypes.map( ticketTypeRow ),
		sale_periods: [ ALWAYS_ON_SALE_PERIOD ],
		prices: ticketTypes.map( ticketPriceRow ),
		options: activities.map( activityRow ),
		settings: {},
	};
}

/**
 * Create a published, post-linked event (optionally a series) with ticket
 * types and activities on sale.
 *
 * @param {Object}   api                   Admin request context.
 * @param {Object}   options
 * @param {string}   options.title         Event title.
 * @param {Object[]} [options.ticketTypes] { name, price, scope }.
 * @param {Object[]} [options.activities]  { name, price, capacity }.
 * @param {string}   [options.rrule]       Recurrence rule for a series.
 * @return {Promise<Object>} eventId, link, eventDateId, occurrenceIds, typeIds, optionIds.
 */
export async function createTicketedEvent(
	api,
	{ title, ticketTypes = [], activities = [], rrule }
) {
	const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
		headers: authHeaders,
		data: { title, status: 'publish' },
	} );
	expect( postRes.ok() ).toBeTruthy();
	const post = await postRes.json();

	const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
		headers: authHeaders,
		data: {
			title,
			link_type: 'post',
			start_date: '2035-11-01',
			start_time: '10:00:00',
			end_date: '2035-11-01',
			end_time: '12:00:00',
			...( rrule ? { rrule } : {} ),
		},
	} );
	const edBody = await edRes.json();
	expect( edRes.ok(), JSON.stringify( edBody ) ).toBeTruthy();
	const eventDateId = edBody.id;

	const linkRes = await api.put(
		`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
		{ headers: authHeaders, data: { event_id: post.id } }
	);
	expect( linkRes.ok() ).toBeTruthy();

	const ticketsRes = await api.put(
		`/wp-json/fair-events/v1/event-dates/${ eventDateId }/tickets`,
		{
			headers: authHeaders,
			data: ticketsPayload( ticketTypes, activities ),
		}
	);
	const ticketsBody = await ticketsRes.json();
	expect( ticketsRes.ok(), JSON.stringify( ticketsBody ) ).toBeTruthy();

	const optionIds = Object.fromEntries(
		( ticketsBody.options || [] ).map( ( { name, id } ) => [ name, id ] )
	);
	return {
		eventId: post.id,
		link: post.link,
		eventDateId,
		occurrenceIds: [
			eventDateId,
			...( edBody.generated_occurrences || [] ).map( ( o ) => o.id ),
		].sort( ( a, b ) => a - b ),
		typeIds: ( ticketsBody.ticket_types || [] ).map( ( type ) => type.id ),
		optionIds,
	};
}

/**
 * Create a participant linked to the admin account, so the signup routes
 * resolve to it from the authenticated request.
 *
 * @param {Object} api   Admin request context.
 * @param {string} name  Participant name.
 * @param {string} label Email prefix.
 * @return {Promise<number>} Participant ID.
 */
export async function createAdminParticipant( api, name, label ) {
	const meRes = await api.get( '/wp-json/wp/v2/users/me', {
		headers: authHeaders,
	} );
	expect( meRes.ok() ).toBeTruthy();

	const participantRes = await api.post(
		'/wp-json/fair-audience/v1/participants',
		{
			headers: authHeaders,
			data: {
				name,
				email: `${ label }-${ Date.now() }@example.test`,
				wp_user_id: ( await meRes.json() ).id,
			},
		}
	);
	expect(
		participantRes.ok(),
		'admin must not be pre-linked to a participant'
	).toBeTruthy();
	return ( await participantRes.json() ).id;
}
