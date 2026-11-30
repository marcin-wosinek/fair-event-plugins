/**
 * Requests shared by the organizer message API specs (booking
 * confirmation and post-event thank-you messages): Basic auth headers,
 * throwaway users and a public Get Tickets booking.
 */

import { randomUUID } from 'node:crypto';
import { expect, request } from '@playwright/test';

export const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

export const basic = ( user, password ) => ( {
	Authorization:
		'Basic ' +
		Buffer.from( `${ user }:${ password }` ).toString( 'base64' ),
} );

export const adminHeaders = basic( ADMIN_USER, ADMIN_PASSWORD );

/**
 * Create a user with a role and return its Basic auth headers.
 *
 * @param {import('@playwright/test').APIRequestContext} api     Admin request context.
 * @param {string}                                       prefix  Login prefix.
 * @param {string}                                       role    Role.
 * @param {number[]}                                     userIds Collects the new user's ID for cleanup.
 * @return {Promise<Object>} Headers.
 */
export async function createUser( api, prefix, role, userIds ) {
	const login = `${ prefix }-${ role }-${ Date.now() }`;
	const password = `Test-password-${ randomUUID() }`;
	const res = await api.post( '/wp-json/wp/v2/users', {
		headers: adminHeaders,
		data: {
			username: login,
			email: `${ login }@example.com`,
			password,
			roles: [ role ],
		},
	} );
	expect( res.ok(), await res.text() ).toBeTruthy();
	userIds.push( ( await res.json() ).id );
	return basic( login, password );
}

/**
 * Book one ticket through the public Get Tickets route, as a visitor.
 *
 * @param {Object} booking               Booking.
 * @param {number} booking.eventDateId   Event date.
 * @param {number} booking.typeId        Ticket type.
 * @param {string} booking.email         Buyer email.
 * @param {string} booking.name          Buyer name.
 * @return {Promise<Object>} Response body.
 */
export async function bookTicket( { eventDateId, typeId, email, name } ) {
	const visitor = await request.newContext( { baseURL: BASE_URL } );
	const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
		data: {
			name,
			_honeypot: '',
			email,
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			quantity: 1,
			idempotency_key: randomUUID(),
		},
	} );
	const text = await res.text();
	await visitor.dispose();
	expect( res.ok(), text ).toBeTruthy();
	return JSON.parse( text );
}
