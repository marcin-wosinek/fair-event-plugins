/**
 * What checkouts left behind, read through the test-only fair-e2e/v1
 * routes, and their cleanup. Shared by the get-tickets checkout specs.
 */

import { expect } from '@playwright/test';

const GET_TICKETS = '/wp-json/fair-events/v1/get-tickets';

/**
 * Signups, transactions and checkout keys on the given event dates.
 *
 * @param {import('@playwright/test').APIRequestContext} api          Request context.
 * @param {Object}                                       headers      Administrator request headers.
 * @param {number|number[]}                              eventDateIds Event date ID(s).
 * @return {Promise<Object>} signups, transactions, keys, mollie_create_count.
 */
export async function checkoutState( api, headers, eventDateIds ) {
	const params = new URLSearchParams();
	[]
		.concat( eventDateIds )
		.forEach( ( id ) => params.append( 'event_date_ids[]', id ) );
	const res = await api.get(
		`/wp-json/fair-e2e/v1/checkout-keys?${ params }`,
		{ headers }
	);
	const body = await res.json();
	expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
	return body;
}

/**
 * Places taken on an event date, of a ticket type, or of an activity on an
 * event date.
 *
 * @param {import('@playwright/test').APIRequestContext} api                   Request context.
 * @param {Object}                                       headers               Administrator request headers.
 * @param {Object}                                       target
 * @param {number}                                       [target.eventDateId] Event date.
 * @param {number}                                       [target.typeId]      Ticket type, read instead when given.
 * @param {number}                                       [target.optionId]    Activity, counted on the event date when given.
 * @return {Promise<number>} Places taken.
 */
export async function takenPlaces(
	api,
	headers,
	{ eventDateId, typeId, optionId }
) {
	const params = new URLSearchParams();
	if ( eventDateId ) {
		params.append( 'event_date_ids[]', eventDateId );
	}
	if ( typeId ) {
		params.append( 'ticket_type_ids[]', typeId );
	}
	if ( optionId ) {
		params.append( 'options[]', `${ optionId }:${ eventDateId }` );
	}
	const res = await api.get(
		`/wp-json/fair-e2e/v1/ticket-capacity?${ params }`,
		{ headers }
	);
	expect( res.ok() ).toBeTruthy();
	const body = await res.json();
	if ( optionId ) {
		return body.ticket_options[ `${ optionId }:${ eventDateId }` ];
	}
	return typeId
		? body.ticket_types[ typeId ]
		: body.event_dates[ eventDateId ];
}

/**
 * Delete the signups on the given event dates, then the event posts.
 *
 * @param {import('@playwright/test').APIRequestContext} api          Request context.
 * @param {Object}                                       headers      Administrator request headers.
 * @param {number[]}                                     eventDateIds Event dates.
 * @param {number[]}                                     postIds      Event posts.
 */
export async function removeCheckoutFixtures(
	api,
	headers,
	eventDateIds,
	postIds
) {
	for ( const dateId of eventDateIds ) {
		const res = await api.get( GET_TICKETS, {
			headers,
			params: { event_date: dateId },
		} );
		for ( const signup of res.ok() ? await res.json() : [] ) {
			await api.delete( `${ GET_TICKETS }/${ signup.id }`, { headers } );
		}
	}
	for ( const postId of postIds ) {
		await api.delete( `/wp-json/wp/v2/fair_event/${ postId }?force=true`, {
			headers,
		} );
	}
}
