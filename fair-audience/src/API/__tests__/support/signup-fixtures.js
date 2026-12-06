/**
 * Shared fixtures for the Fair Audience signup API specs that buy against
 * the Mollie double: admin credentials, the payment-lifecycle.php WP-CLI
 * fixture, a post-linked ticketed event and the admin's own participant.
 */

import { expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
	createTicketedEvent as createSharedTicketedEvent,
	requestSender,
	scopedTypes,
} from '../../../../../e2e/support/ticketed-event.js';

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

/**
 * Create a published, post-linked event (optionally a series) with ticket
 * types and activities on sale, through the shared ticketed-event fixture.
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
	const event = await createSharedTicketedEvent(
		requestSender( api, authHeaders ),
		{
			title,
			date: rrule ? { rrule } : {},
			tickets: {
				types: scopedTypes( ticketTypes ),
				activities,
			},
		}
	);
	return { ...event, eventId: event.postId };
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
