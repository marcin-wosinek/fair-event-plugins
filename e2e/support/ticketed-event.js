/**
 * Seed a published, post-linked event date with one priced ticket type for
 * API specs that buy tickets through get-tickets.
 */

import { expect } from '@playwright/test';

/**
 * Create the event and its ticket configuration.
 *
 * @param {import('@playwright/test').APIRequestContext} api     Request context.
 * @param {Object}                                       headers Admin auth headers.
 * @param {Object}                                       options
 * @param {string}                                       options.title          Event title.
 * @param {string}                                       options.date           Start date, YYYY-MM-DD.
 * @param {number}                                       options.price          Ticket price.
 * @param {number}                                       [options.capacity]     Ticket type capacity.
 * @param {Object[]}                                     [options.activities]   { name, price }.
 * @return {Promise<{postId: number, eventDateId: number, ticketTypeId: number, optionIds: number[]}>} Created IDs.
 */
export async function createTicketedEvent(
	api,
	headers,
	{ title, date, price, capacity = null, activities = [] }
) {
	const post = await api.post( '/wp-json/wp/v2/fair_event', {
		headers,
		data: { title, status: 'publish' },
	} );
	expect( post.ok() ).toBeTruthy();
	const postId = ( await post.json() ).id;

	const created = await api.post( '/wp-json/fair-events/v1/event-dates', {
		headers,
		data: {
			title,
			link_type: 'post',
			start_date: date,
			start_time: '10:00:00',
			end_date: date,
			end_time: '12:00:00',
		},
	} );
	const eventDate = await created.json();
	expect( created.ok(), JSON.stringify( eventDate ) ).toBeTruthy();

	const linked = await api.put(
		`/wp-json/fair-events/v1/event-dates/${ eventDate.id }`,
		{ headers, data: { event_id: postId } }
	);
	expect( linked.ok() ).toBeTruthy();

	const saved = await api.put(
		`/wp-json/fair-events/v1/event-dates/${ eventDate.id }/tickets`,
		{
			headers,
			data: {
				capacity: null,
				ticket_types: [
					{
						name: 'Standard',
						capacity,
						minimum_activities: 0,
						disable_at: null,
						recurrence_scope: 'single_instance',
						minimum_instances: 1,
						group_ids: [],
					},
				],
				sale_periods: [
					{
						name: 'Always on',
						sale_start: '2020-01-01 00:00:00',
						sale_end: '2099-01-01 00:00:00',
					},
				],
				prices: [
					{ ticket_type_index: 0, sale_period_index: 0, price },
				],
				options: activities.map( ( activity ) => ( {
					name: activity.name,
					price: activity.price,
					capacity: null,
				} ) ),
				settings: {},
			},
		}
	);
	const config = await saved.json();
	expect( saved.ok(), JSON.stringify( config ) ).toBeTruthy();

	return {
		postId,
		eventDateId: eventDate.id,
		ticketTypeId: config.ticket_types[ 0 ].id,
		optionIds: ( config.options || [] ).map( ( option ) => option.id ),
	};
}
