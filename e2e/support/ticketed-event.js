/**
 * The one ticketed-event fixture for the API specs of every workspace and
 * for the root E2E suite: a published `fair_event` post, its event date (a
 * series when given an rrule), the link between them, and the ticket
 * configuration (ticket types, sale periods, prices, activities, settings).
 *
 * The module imports nothing, so a workspace spec can load it by relative
 * path. Each function takes a `send(method, route, data)` function that
 * calls the REST API as an administrator and rejects on an error status:
 *
 *   - API specs (Playwright request context):
 *       const send = requestSender(api, authHeaders);
 *   - Browser specs (`wp.apiFetch` in an admin page):
 *       const send = pageSender(page, apiFetch);
 *
 * Routes are given without the `/wp-json` prefix. Pass `track` (the
 * `eventFixtures()` tracker of e2e/support/event-fixtures.js, or any object
 * with `post(id)` and `eventDate(id)`) to record each record as soon as it
 * exists, so a setup that fails half-way is still cleaned up.
 *
 * Request bodies are built from defaults that every field can override. An
 * override of `undefined` leaves that field out of the request, because the
 * body goes through JSON.stringify: `{ minimum_instances: undefined }` sends
 * a ticket type without `minimum_instances`.
 */

/** One sale period that is open for every test run. */
export const ALWAYS_ON = {
	sale_start: '2020-01-01 00:00:00',
	sale_end: '2099-01-01 00:00:00',
};

/** Ticket type fields sent when a spec does not give them. */
export const TICKET_TYPE_DEFAULTS = {
	capacity: null,
	minimum_activities: 0,
	disable_at: null,
	recurrence_scope: 'single_instance',
	minimum_instances: 1,
	group_ids: [],
};

/** Activity (ticket option) fields sent when a spec does not give them. */
export const ACTIVITY_DEFAULTS = { price: 0, capacity: null };

/** One free General Admission ticket, using the existing API fixture shape. */
export const GENERAL_ADMISSION_TICKETS = {
	capacity: undefined,
	types: [ { name: 'General Admission', minimum_instances: undefined } ],
	salePeriodName: 'Always available',
	activities: undefined,
};

const own = ( object, key ) =>
	Object.prototype.hasOwnProperty.call( object, key );

/**
 * A tracker that pushes created IDs onto a spec's cleanup lists.
 *
 * @param {number[]} postIds        Receives post IDs.
 * @param {number[]} [eventDateIds] Receives event date IDs; dropped when missing.
 * @return {{post: Function, eventDate: Function}} Tracker.
 */
export function trackInto( postIds, eventDateIds ) {
	return {
		post: ( id ) => postIds.push( id ),
		eventDate: ( id ) => eventDateIds?.push( id ),
	};
}

/**
 * Track a single fixture's IDs for cleanup, including partial setup.
 *
 * @return {Object} Tracker with the recorded post and event date IDs.
 */
export function trackEvent() {
	return {
		postId: undefined,
		eventDateId: undefined,
		post( id ) {
			this.postId = id;
		},
		eventDate( id ) {
			this.eventDateId = id;
		},
	};
}

/**
 * A sender for Playwright API request contexts.
 *
 * @param {import('@playwright/test').APIRequestContext} api       Request context with a baseURL.
 * @param {Object}                                       [headers] Auth headers.
 * @return {function(string, string, Object=): Promise<*>} Sender.
 */
export function requestSender( api, headers = {} ) {
	return async ( method, route, data ) => {
		const res = await api.fetch( `/wp-json${ route }`, {
			method,
			headers,
			...( data === undefined ? {} : { data } ),
		} );
		const text = await res.text();
		if ( ! res.ok() ) {
			throw new Error(
				`${ method } ${ route } → ${ res.status() }: ${ text }`
			);
		}
		return text ? JSON.parse( text ) : null;
	};
}

/**
 * A sender that calls `wp.apiFetch` in an admin page.
 *
 * @param {import('@playwright/test').Page} page     Admin page with `wp.apiFetch`.
 * @param {Function}                        apiFetch `apiFetch` from e2e/support/wp-admin.js.
 * @return {function(string, string, Object=): Promise<*>} Sender.
 */
export function pageSender( page, apiFetch ) {
	return ( method, path, data ) =>
		apiFetch( page, {
			path,
			method,
			...( data === undefined ? {} : { data } ),
		} );
}

/**
 * Body for PUT /fair-events/v1/event-dates/{id}/tickets.
 *
 * By default every ticket type is priced in one always-open sale period.
 * A type may carry a `price` for that period; it is not sent as a field.
 * Setting capacity, salePeriods, prices, activities or settings to
 * `undefined` leaves that field out of the request.
 *
 * @param {Object}   [config]
 * @param {Object[]} [config.types]          Ticket types; `TICKET_TYPE_DEFAULTS` fill the rest.
 * @param {Object}   [config.typeDefaults]   Replaces `TICKET_TYPE_DEFAULTS`.
 * @param {Object[]} [config.salePeriods]    Sale periods; default one always-open period.
 * @param {string}   [config.salePeriodName] Name of the default period ('Always on').
 * @param {Object[]} [config.prices]         Price rows; default each type's `price` (or 0) in period 0.
 * @param {Object[]} [config.activities]     Activities; `ACTIVITY_DEFAULTS` fill the rest.
 * @param {Object}   [config.activityDefaults] Replaces `ACTIVITY_DEFAULTS`.
 * @param {Object}   [config.settings]       Ticket settings ({}).
 * @param {*}        [config.capacity]       Event-wide capacity (null).
 * @param {Object}   [config.extra]          Other top-level fields.
 * @return {Object} Request body.
 */
export function ticketsPayload( config = {} ) {
	// A field the spec set to `undefined` stays out of the request.
	const given = ( key, fallback ) =>
		own( config, key ) ? config[ key ] : fallback;
	const types = config.types ?? [];
	const typeDefaults = config.typeDefaults ?? TICKET_TYPE_DEFAULTS;
	const salePeriods = given( 'salePeriods', [
		{ name: config.salePeriodName ?? 'Always on', ...ALWAYS_ON },
	] );
	const prices = given(
		'prices',
		types.map( ( type, index ) => ( {
			ticket_type_index: index,
			sale_period_index: 0,
			price: type.price ?? 0,
		} ) )
	);
	const activities = given( 'activities', [] );
	return {
		capacity: given( 'capacity', null ),
		ticket_types: types.map( ( type ) => {
			const row = { ...typeDefaults, ...type };
			delete row.price; // Priced through `prices`, not a type field.
			return row;
		} ),
		sale_periods: salePeriods,
		prices,
		options: activities?.map( ( activity ) => ( {
			...( config.activityDefaults ?? ACTIVITY_DEFAULTS ),
			...activity,
		} ) ),
		settings: given( 'settings', {} ),
		...config.extra,
	};
}

/**
 * Ticket types from `{ name, price, scope }` shorthands, for `ticketsPayload`.
 *
 * @param {Object[]} list { name, price, scope }; scope defaults to 'single_instance'.
 * @return {Object[]} Ticket types.
 */
export function scopedTypes( list ) {
	return list.map( ( { name, price, scope } ) => ( {
		name,
		price,
		recurrence_scope: scope || 'single_instance',
	} ) );
}

/**
 * The IDs a spec needs from a saved ticket configuration.
 *
 * @param {Object} tickets Response of the tickets route.
 * @return {{typeIds: number[], optionIds: Object<string, number>}} Ticket type IDs in order, activity IDs by name.
 */
export function ticketIds( tickets ) {
	return {
		typeIds: ( tickets.ticket_types || [] ).map( ( type ) => type.id ),
		optionIds: Object.fromEntries(
			( tickets.options || [] ).map( ( { name, id } ) => [ name, id ] )
		),
	};
}

/**
 * Save a ticket configuration on an event date.
 *
 * @param {Function} send        Sender.
 * @param {number}   eventDateId Event date.
 * @param {Object}   config      As for `ticketsPayload`.
 * @return {Promise<Object>} The saved configuration, as the route returns it.
 */
export function saveTickets( send, eventDateId, config ) {
	return send(
		'PUT',
		`/fair-events/v1/event-dates/${ eventDateId }/tickets`,
		ticketsPayload( config )
	);
}

/**
 * Create a `fair_event` post.
 *
 * @param {Function} send     Sender.
 * @param {Object}   data     Post fields; `status` defaults to 'publish'.
 * @param {Object}   [track]  Tracker with `post(id)`.
 * @return {Promise<Object>} The created post.
 */
export async function createEventPost( send, data, track ) {
	const post = await send( 'POST', '/wp/v2/fair_event', {
		status: 'publish',
		...data,
	} );
	track?.post( post.id );
	return post;
}

/**
 * Create an event date with exactly the given fields.
 *
 * @param {Function} send    Sender.
 * @param {Object}   data    Event date fields.
 * @param {Object}   [track] Tracker with `eventDate(id)`.
 * @return {Promise<Object>} The created event date; a recurring one lists
 *                           its `generated_occurrences`.
 */
export async function createEventDate( send, data, track ) {
	const eventDate = await send( 'POST', '/fair-events/v1/event-dates', data );
	track?.eventDate( eventDate.id );
	return eventDate;
}

/**
 * Fields for a post-linked, two-hour event date, on 2035-11-01 unless the
 * overrides say otherwise; `end_date` follows `start_date`.
 *
 * @param {Object} overrides Event date fields.
 * @return {Object} Event date fields.
 */
export function eventDateFields( overrides ) {
	const startDate = overrides.start_date ?? '2035-11-01';
	return {
		link_type: 'post',
		start_date: startDate,
		start_time: '10:00:00',
		end_date: startDate,
		end_time: '12:00:00',
		...overrides,
	};
}

/**
 * Link an event date to a post.
 *
 * @param {Function} send        Sender.
 * @param {number}   eventDateId Event date.
 * @param {number}   postId      Post.
 * @param {Object}   [fields]    Other fields to update with the link.
 * @return {Promise<Object>} The updated event date.
 */
export function linkEventDate( send, eventDateId, postId, fields = {} ) {
	return send( 'PUT', `/fair-events/v1/event-dates/${ eventDateId }`, {
		event_id: postId,
		...fields,
	} );
}

/**
 * Create a published, post-linked event date with tickets on sale.
 *
 * @param {Function}      send             Sender.
 * @param {Object}        options
 * @param {string}        options.title    Post and event date title.
 * @param {Object}        [options.post]   Other post fields.
 * @param {Object}        [options.date]   Other event date fields (dates, times, `rrule`, ...).
 * @param {Object}        [options.link]   Other fields sent with the link.
 * @param {Object|false}  [options.tickets] As for `ticketsPayload`; `false` saves no tickets.
 * @param {Object}        [options.track]  Tracker with `post(id)` and `eventDate(id)`.
 * @return {Promise<Object>} post, postId, link, eventDate, eventDateId,
 *                           occurrenceIds (the date and its generated
 *                           occurrences, ascending), tickets, typeIds,
 *                           optionIds (by name).
 */
export async function createTicketedEvent(
	send,
	{ title, post: postFields = {}, date = {}, link = {}, tickets = {}, track }
) {
	const post = await createEventPost( send, { title, ...postFields }, track );
	const eventDate = await createEventDate(
		send,
		eventDateFields( { title, ...date } ),
		track
	);
	await linkEventDate( send, eventDate.id, post.id, link );
	const saved = tickets
		? await saveTickets( send, eventDate.id, tickets )
		: null;
	return {
		post,
		postId: post.id,
		link: post.link,
		eventDate,
		eventDateId: eventDate.id,
		occurrenceIds: [
			eventDate.id,
			...( eventDate.generated_occurrences || [] ).map( ( o ) => o.id ),
		].sort( ( a, b ) => a - b ),
		tickets: saved,
		...ticketIds( saved || {} ),
	};
}
