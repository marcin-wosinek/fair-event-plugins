/**
 * Event, team member and user fixtures for API specs that need a signed-in
 * collaborator on an event's team (#2633). Each creator records the ID it
 * made in the list the spec passes, so the teardown can remove it.
 */

import { expect } from '@playwright/test';
import {
	EVENT_DATES_PATH,
	adminHeaders,
	basic,
	wp,
} from './marketing-fixtures.js';

const TEAM_MEMBERS_PATH = '/wp-json/fair-events/v1/team-members';

/**
 * Send one administrator request and return its parsed body.
 *
 * @param {Object} api    Request context.
 * @param {string} method HTTP method.
 * @param {string} path   Path.
 * @param {Object} data   JSON body.
 * @return {Promise<Object>} Body of a successful response.
 */
async function adminRequest( api, method, path, data ) {
	const res = await api.fetch( path, {
		method,
		headers: adminHeaders,
		data,
	} );
	const text = await res.text();
	expect( res.ok(), text ).toBeTruthy();
	return text ? JSON.parse( text ) : {};
}

/**
 * Create an event date; a recurring rule also creates occurrences.
 *
 * @param {Object}   api     Request context.
 * @param {number[]} tracked Event date IDs created so far.
 * @param {Object}   [rule]  Optional `{ rrule }`.
 * @return {Promise<{id: number, occurrenceIds: number[]}>} The date and its generated occurrences.
 */
export async function createEventDate( api, tracked, { rrule } = {} ) {
	const body = await adminRequest( api, 'POST', EVENT_DATES_PATH, {
		title: `Production event ${ Date.now() } ${ Math.random() }`,
		start_date: '2035-11-03',
		start_time: '18:00:00',
		end_date: '2035-11-03',
		end_time: '20:00:00',
		...( rrule ? { rrule } : {} ),
	} );
	const occurrenceIds = ( body.generated_occurrences || [] ).map(
		( occurrence ) => occurrence.id
	);
	tracked.push( body.id, ...occurrenceIds );
	return { id: body.id, occurrenceIds };
}

/**
 * Put a member on an event's team.
 *
 * @param {Object} api         Request context.
 * @param {number} eventDateId Event date ID.
 * @param {number} memberId    Member ID.
 * @return {Promise<void>}
 */
export async function addToTeam( api, eventDateId, memberId ) {
	await adminRequest(
		api,
		'POST',
		`${ EVENT_DATES_PATH }/${ eventDateId }/team-members`,
		{ member_id: memberId }
	);
}

/**
 * Create a WordPress subscriber who can log in with Basic Auth.
 *
 * @param {string}   prefix   Login prefix.
 * @param {string}   password Password.
 * @param {number[]} tracked  User IDs created so far.
 * @return {Promise<{id: number, headers: Object}>} The user and its auth headers.
 */
export async function createSubscriber( prefix, password, tracked ) {
	const login = `${ prefix }-${ Date.now() }`;
	const out = await wp(
		'user',
		'create',
		login,
		`${ login }@example.com`,
		'--role=subscriber',
		`--user_pass=${ password }`,
		'--porcelain'
	);
	const id = Number( out.trim() );
	tracked.push( id );
	return { id, headers: basic( login, password ) };
}

/**
 * Create a team member profile linked to a WordPress account.
 *
 * @param {Object}   api      Request context.
 * @param {string}   name     First name.
 * @param {number}   userId   Linked user ID.
 * @param {number[]} tracked  Member IDs created so far.
 * @return {Promise<number>} Member ID.
 */
export async function createLinkedMember( api, name, userId, tracked ) {
	const member = await adminRequest( api, 'POST', TEAM_MEMBERS_PATH, {
		name,
		surname: 'Production',
		user_id: userId,
	} );
	tracked.push( member.id );
	return member.id;
}
