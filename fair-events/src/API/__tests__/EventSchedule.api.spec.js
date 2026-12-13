/**
 * Playwright API tests for the event schedule (#1767): enabling it, saving
 * and reloading workshops and program items, validation that never writes a
 * partial schedule, the link to ticket options and their own titles (#2703),
 * and the booking restriction of ticket options on the public get-tickets
 * route.
 */

import { test, expect, request } from '@playwright/test';
import {
	createTicketedEvent,
	requestSender,
	ticketsPayload as buildTicketsPayload,
	trackInto,
} from '../../../../e2e/support/ticketed-event';
import { timingFields } from '../../../../e2e/support/event-timing.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const ROOT = new URL( '../../../../', import.meta.url );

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

const uniqueEmail = ( label ) =>
	`event-schedule-${ label }-${ Date.now() }-${ Math.random()
		.toString( 36 )
		.slice( 2 ) }@example.test`;

test.describe( 'Event schedule', () => {
	let api;
	const createdPostIds = [];
	const createdEventDateIds = [];

	const ticketConfig = ( {
		activities,
		price = 0,
		scheduleEnabled,
		typeId,
	} ) => ( {
		types: [
			{
				// Without its ID the saved type would be replaced by a new one.
				...( typeId ? { id: typeId } : {} ),
				name: 'Regular',
				maximum_activities: null,
				activities_enabled: true,
			},
		],
		prices: [ { ticket_type_index: 0, sale_period_index: 0, price } ],
		activities,
		activityDefaults: {},
		settings: { schedule_enabled: scheduleEnabled },
	} );
	const ticketsPayload = ( options ) =>
		buildTicketsPayload( ticketConfig( options ) );

	/**
	 * Create a post-linked event with one ticket type and its activities.
	 *
	 * @param {Object}   options
	 * @param {string[]} options.activities        Activity names.
	 * @param {boolean}  [options.scheduleEnabled] Whether the schedule starts enabled.
	 * @param {number}   [options.price]           Ticket price.
	 * @param {string}   [options.rrule]           Recurrence rule for a series.
	 * @param {string}   [options.start]           Start datetime.
	 * @param {string}   [options.end]             End datetime.
	 * @return {Promise<Object>} eventDateId, occurrenceIds, typeId, optionIds, config.
	 */
	async function createEvent( {
		activities,
		scheduleEnabled = true,
		price = 0,
		rrule,
		start = '2035-12-01 09:00:00',
		end = '2035-12-02 18:00:00',
	} ) {
		const title = `Event schedule ${ Date.now() } ${ Math.random() }`;
		const { eventDateId, occurrenceIds, typeIds, optionIds, tickets } =
			await createTicketedEvent( requestSender( api, adminHeaders ), {
				title,
				date: {
					...timingFields( start, end ),
					...( rrule ? { rrule } : {} ),
				},
				tickets: ticketConfig( {
					activities: activities.map( ( name ) => ( {
						name,
						price: 0,
						capacity: null,
					} ) ),
					price,
					scheduleEnabled,
				} ),
				track: trackInto( createdPostIds, createdEventDateIds ),
			} );
		return {
			eventDateId,
			occurrenceIds,
			typeId: typeIds[ 0 ],
			optionIds,
			config: tickets,
		};
	}

	async function saveTickets( eventDateId, data, path = 'tickets' ) {
		const res = await api.fetch(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/${ path }`,
			{
				method: path === 'tickets' ? 'PUT' : 'POST',
				headers: adminHeaders,
				data,
			}
		);
		return { status: res.status(), body: await res.json() };
	}

	async function getSchedule( eventDateId ) {
		const res = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/schedule`,
			{ headers: adminHeaders }
		);
		return { status: res.status(), body: await res.json() };
	}

	async function saveSchedule( eventDateId, items ) {
		const res = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/schedule`,
			{ headers: adminHeaders, data: { items } }
		);
		return { status: res.status(), body: await res.json() };
	}

	// Each purchase is a separate visitor: fair-audience's session cookie
	// would otherwise make later buyers resolve to the first participant.
	async function buy( data ) {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
			data: { name: 'Schedule Buyer', _honeypot: '', ...data },
		} );
		const body = await res.json();
		await visitor.dispose();
		return { status: res.status(), body };
	}

	const workshop = ( optionId, overrides = {} ) => ( {
		ticket_option_id: optionId,
		start_datetime: '2035-12-01 10:00:00',
		end_datetime: '2035-12-01 11:30:00',
		...overrides,
	} );

	const programItem = ( title, overrides = {} ) => ( {
		ticket_option_id: null,
		title,
		start_datetime: '2035-12-01 13:00:00',
		end_datetime: '2035-12-01 14:00:00',
		...overrides,
	} );

	/**
	 * Close a ticket option to new bookings. The restriction lives on the
	 * option (#2703) and has no editor yet, so set it in the database.
	 *
	 * @param {number}  optionId Ticket option ID.
	 * @param {boolean} [closed] Whether it is closed.
	 */
	async function closeBooking( optionId, closed = true ) {
		await promisify( execFile )(
			'npx',
			[
				'wp-env',
				'run',
				'tests-cli',
				'wp',
				'eval',
				`global $wpdb; $wpdb->update( $wpdb->prefix . 'fair_events_ticket_options', array( 'booking_closed' => ${
					closed ? 1 : 0
				} ), array( 'id' => ${ Number( optionId ) } ) );`,
			],
			{ cwd: ROOT, encoding: 'utf8' }
		);
	}

	const errorFor = ( body, key, field ) =>
		( body.data?.errors || [] ).find(
			( error ) => error.key === key && error.field === field
		);

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterAll( async () => {
		for ( const dateId of createdEventDateIds ) {
			const res = await api.get( '/wp-json/fair-events/v1/get-tickets', {
				headers: adminHeaders,
				params: { event_date: dateId },
			} );
			for ( const signup of res.ok() ? await res.json() : [] ) {
				await api.delete(
					`/wp-json/fair-events/v1/get-tickets/${ signup.id }`,
					{ headers: adminHeaders }
				);
			}
		}
		for ( const postId of createdPostIds ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
		await api.dispose();
	} );

	test( 'requires a signed-in user who can edit events', async () => {
		const { eventDateId } = await createEvent( { activities: [ 'Yoga' ] } );
		const path = `/wp-json/fair-events/v1/event-dates/${ eventDateId }/schedule`;

		const read = await api.get( path );
		expect( read.status() ).toBe( 401 );

		const write = await api.put( path, { data: { items: [] } } );
		expect( write.status() ).toBe( 401 );

		const missing = await getSchedule( 999999999 );
		expect( missing.status ).toBe( 404 );
	} );

	test( 'is off until enabled, and an event without it keeps selling its activities', async () => {
		const { eventDateId, typeId, optionIds } = await createEvent( {
			activities: [ 'Yoga' ],
			scheduleEnabled: false,
		} );

		const eventBefore = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{ headers: adminHeaders }
		);
		expect( ( await eventBefore.json() ).schedule_enabled ).toBe( false );

		const before = await getSchedule( eventDateId );
		expect( before.status ).toBe( 200 );
		expect( before.body.schedule_enabled ).toBe( false );
		expect( before.body.items ).toEqual( [] );

		const refused = await saveSchedule( eventDateId, [
			workshop( optionIds.Yoga ),
		] );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'schedule_disabled' );

		const purchase = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: uniqueEmail( 'before-enabling' ),
			ticket_option_ids: [ optionIds.Yoga ],
		} );
		expect( purchase.status, JSON.stringify( purchase.body ) ).toBe( 200 );

		const enabled = await saveTickets(
			eventDateId,
			ticketsPayload( {
				activities: [ { id: optionIds.Yoga, name: 'Yoga', price: 0 } ],
				scheduleEnabled: true,
				typeId,
			} )
		);
		expect( enabled.status ).toBe( 200 );
		expect( enabled.body.settings.schedule_enabled ).toBe( true );

		const eventAfter = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{ headers: adminHeaders }
		);
		expect( ( await eventAfter.json() ).schedule_enabled ).toBe( true );
		expect(
			( await getSchedule( eventDateId ) ).body.schedule_enabled
		).toBe( true );
	} );

	test( 'saves and reloads workshops and program items, earliest first', async () => {
		const { eventDateId, optionIds } = await createEvent( {
			activities: [ 'Acro', 'Juggling' ],
		} );

		const saved = await saveSchedule( eventDateId, [
			// Retired fields are ignored (#2703).
			programItem( 'Lunch break', {
				description: 'Soup and bread.',
				location: 'Courtyard',
			} ),
			workshop( optionIds.Juggling, {
				start_datetime: '2035-12-01T15:00',
				end_datetime: '2035-12-01T16:00',
				bookable: false,
			} ),
			workshop( optionIds.Acro, { title: 'Acro' } ),
		] );
		expect( saved.status, JSON.stringify( saved.body ) ).toBe( 200 );
		await closeBooking( optionIds.Juggling );

		const { status, body } = await getSchedule( eventDateId );
		expect( status ).toBe( 200 );
		expect( body.read_only ).toBe( false );
		expect( body.warnings ).toEqual( [] );
		expect(
			body.items.map( ( item ) => ( { ...item, id: typeof item.id } ) )
		).toEqual( [
			{
				id: 'number',
				ticket_option_id: optionIds.Acro,
				bookable: true,
				title: 'Acro',
				start_datetime: '2035-12-01 10:00:00',
				end_datetime: '2035-12-01 11:30:00',
			},
			{
				id: 'number',
				ticket_option_id: null,
				bookable: false,
				title: 'Lunch break',
				start_datetime: '2035-12-01 13:00:00',
				end_datetime: '2035-12-01 14:00:00',
			},
			{
				// Saved without a title: stored with its add-on's name.
				// Booking is closed on the add-on, not the entry.
				id: 'number',
				ticket_option_id: optionIds.Juggling,
				bookable: false,
				title: 'Juggling',
				start_datetime: '2035-12-01 15:00:00',
				end_datetime: '2035-12-01 16:00:00',
			},
		] );
		expect( body.options ).toEqual( [
			{ id: optionIds.Acro, name: 'Acro', scheduled: true },
			{ id: optionIds.Juggling, name: 'Juggling', scheduled: true },
		] );

		// Editing an entry keeps its ID; an entry left out is removed.
		const [ acro, lunch ] = body.items;
		const edited = await saveSchedule( eventDateId, [
			{ ...acro, end_datetime: '2035-12-01 12:00:00' },
			{ ...lunch, title: 'Long lunch' },
		] );
		expect( edited.status, JSON.stringify( edited.body ) ).toBe( 200 );
		expect(
			edited.body.items.map( ( item ) => [
				item.id,
				item.title,
				item.end_datetime,
			] )
		).toEqual( [
			[ acro.id, 'Acro', '2035-12-01 12:00:00' ],
			[ lunch.id, 'Long lunch', '2035-12-01 14:00:00' ],
		] );
	} );

	test( 'accepts parallel and overnight entries inside the event window', async () => {
		const { eventDateId, optionIds } = await createEvent( {
			activities: [ 'Acro', 'Juggling' ],
		} );

		const saved = await saveSchedule( eventDateId, [
			// Same time, same room.
			workshop( optionIds.Acro ),
			workshop( optionIds.Juggling ),
			programItem( 'Night jam', {
				start_datetime: '2035-12-01 22:00:00',
				end_datetime: '2035-12-02 02:00:00',
			} ),
		] );
		expect( saved.status, JSON.stringify( saved.body ) ).toBe( 200 );
		expect( saved.body.items ).toHaveLength( 3 );
		expect( saved.body.warnings ).toEqual( [] );

		const jam = saved.body.items.find( ( i ) => i.title === 'Night jam' );
		expect( jam.end_datetime ).toBe( '2035-12-02 02:00:00' );
	} );

	test( 'entries may start exactly when the event starts and end exactly when it ends', async () => {
		// 09:00 on the first day to 18:00 on the last.
		const { eventDateId } = await createEvent( { activities: [ 'Acro' ] } );

		const saved = await saveSchedule( eventDateId, [
			programItem( 'Doors', {
				start_datetime: '2035-12-01 09:00:00',
				end_datetime: '2035-12-01 09:30:00',
			} ),
			programItem( 'Closing', {
				start_datetime: '2035-12-02 17:30:00',
				end_datetime: '2035-12-02 18:00:00',
			} ),
		] );
		expect( saved.status, JSON.stringify( saved.body ) ).toBe( 200 );
		expect( saved.body.warnings ).toEqual( [] );
	} );

	test( 'rejects entries outside the opening and closing time with a message that says what to fix', async () => {
		const { eventDateId } = await createEvent( { activities: [ 'Acro' ] } );

		const { status, body } = await saveSchedule( eventDateId, [
			{ key: 'fits', ...programItem( 'Fits' ) },
			{
				// Same day as the opening, one minute early.
				key: 'early',
				...programItem( 'Early', {
					start_datetime: '2035-12-01 08:59:00',
					end_datetime: '2035-12-01 10:00:00',
				} ),
			},
			{
				// Same day as the closing, one minute late.
				key: 'late',
				...programItem( 'Late', {
					start_datetime: '2035-12-02 17:00:00',
					end_datetime: '2035-12-02 18:01:00',
				} ),
			},
			{
				key: 'after',
				...programItem( 'After', {
					start_datetime: '2035-12-03 10:00:00',
					end_datetime: '2035-12-03 12:00:00',
				} ),
			},
			{
				key: 'zero',
				...programItem( 'Zero', {
					start_datetime: '2035-12-01 12:00:00',
					end_datetime: '2035-12-01 12:00:00',
				} ),
			},
			{
				key: 'reversed',
				...programItem( 'Reversed', {
					start_datetime: '2035-12-01 14:00:00',
					end_datetime: '2035-12-01 13:00:00',
				} ),
			},
		] );

		expect( status ).toBe( 400 );
		expect( body.code ).toBe( 'schedule_invalid' );
		expect( errorFor( body, 'fits', 'start_datetime' ) ).toBeUndefined();
		expect( errorFor( body, 'fits', 'end_datetime' ) ).toBeUndefined();
		expect( errorFor( body, 'early', 'start_datetime' ) ).toMatchObject( {
			code: 'start_before_event',
			message: expect.stringContaining( '2035-12-01 09:00' ),
		} );
		expect( errorFor( body, 'late', 'end_datetime' ) ).toMatchObject( {
			code: 'end_after_event',
			message: expect.stringContaining( '2035-12-02 18:00' ),
		} );
		expect( errorFor( body, 'after', 'start_datetime' ).code ).toBe(
			'start_after_event'
		);
		expect( errorFor( body, 'after', 'end_datetime' ).code ).toBe(
			'end_after_event'
		);
		expect( errorFor( body, 'zero', 'end_datetime' ).code ).toBe(
			'end_before_start'
		);
		expect( errorFor( body, 'reversed', 'end_datetime' ).code ).toBe(
			'end_before_start'
		);
		expect( ( await getSchedule( eventDateId ) ).body.items ).toEqual( [] );
	} );

	test( 'a side without a time allows its whole day, as does an all-day or undated event', async () => {
		const noTimes = await createEvent( {
			activities: [ 'Acro' ],
			start: '2035-12-01',
			end: '2035-12-02',
		} );
		const wholeDays = await saveSchedule( noTimes.eventDateId, [
			programItem( 'Early', {
				start_datetime: '2035-12-01 00:00:00',
				end_datetime: '2035-12-01 01:00:00',
			} ),
			programItem( 'Late', {
				start_datetime: '2035-12-02 22:00:00',
				end_datetime: '2035-12-02 23:59:00',
			} ),
		] );
		expect( wholeDays.status, JSON.stringify( wholeDays.body ) ).toBe(
			200
		);

		const spill = await saveSchedule( noTimes.eventDateId, [
			programItem( 'Next day', {
				start_datetime: '2035-12-03 00:00:00',
				end_datetime: '2035-12-03 01:00:00',
			} ),
		] );
		expect( spill.status ).toBe( 400 );

		// An undated event has no window, but entries must still be valid.
		const undated = await createEvent( { activities: [ 'Acro' ] } );
		const cleared = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ undated.eventDateId }`,
			{
				headers: adminHeaders,
				data: {
					start_date: null,
					end_date: null,
					start_time: null,
					end_time: null,
				},
			}
		);
		expect( cleared.ok(), await cleared.text() ).toBeTruthy();
		const free = await saveSchedule( undated.eventDateId, [
			programItem( 'Whenever', {
				start_datetime: '2040-01-01 10:00:00',
				end_datetime: '2040-01-01 11:00:00',
			} ),
		] );
		expect( free.status, JSON.stringify( free.body ) ).toBe( 200 );
		const backwards = await saveSchedule( undated.eventDateId, [
			programItem( 'Backwards', {
				start_datetime: '2040-01-01 11:00:00',
				end_datetime: '2040-01-01 10:00:00',
			} ),
		] );
		expect( backwards.status ).toBe( 400 );
	} );

	test( 'narrowing the event keeps the rows with warnings, rejects saves that do not fit and keeps IDs on correction', async () => {
		const { eventDateId, optionIds } = await createEvent( {
			activities: [ 'Acro' ],
		} );
		const saved = await saveSchedule( eventDateId, [
			workshop( optionIds.Acro, {
				start_datetime: '2035-12-02 10:00:00',
				end_datetime: '2035-12-02 11:00:00',
			} ),
			programItem( 'Closing', {
				start_datetime: '2035-12-02 16:00:00',
				end_datetime: '2035-12-02 17:30:00',
			} ),
		] );
		expect( saved.status, JSON.stringify( saved.body ) ).toBe( 200 );
		const [ acro, closing ] = saved.body.items;
		expect( saved.body.warnings ).toEqual( [] );

		// The event now ends at 16:30 on its last day.
		const narrowed = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{
				headers: adminHeaders,
				data: { end_date: '2035-12-02', end_time: '16:30:00' },
			}
		);
		expect( narrowed.ok(), await narrowed.text() ).toBeTruthy();

		const reloaded = await getSchedule( eventDateId );
		expect( reloaded.body.items ).toHaveLength( 2 );
		expect( reloaded.body.warnings.map( ( w ) => w.id ) ).toEqual( [
			closing.id,
		] );
		expect( reloaded.body.warnings[ 0 ].message ).toContain(
			'2035-12-02 16:30'
		);

		// Saving the rows unchanged is rejected and leaves everything as is.
		const rejected = await saveSchedule( eventDateId, reloaded.body.items );
		expect( rejected.status ).toBe( 400 );
		expect(
			( rejected.body.data.errors || [] ).find(
				( error ) =>
					error.id === closing.id && error.field === 'end_datetime'
			)
		).toMatchObject( { code: 'end_after_event' } );
		expect( ( await getSchedule( eventDateId ) ).body.items ).toEqual(
			reloaded.body.items
		);

		// Correcting the row keeps its ID and the workshop link.
		const corrected = await saveSchedule( eventDateId, [
			acro,
			{ ...closing, end_datetime: '2035-12-02 16:30:00' },
		] );
		expect( corrected.status, JSON.stringify( corrected.body ) ).toBe(
			200
		);
		expect( corrected.body.warnings ).toEqual( [] );
		expect( corrected.body.items.map( ( item ) => item.id ) ).toEqual( [
			acro.id,
			closing.id,
		] );
		expect( corrected.body.items[ 0 ].ticket_option_id ).toBe(
			optionIds.Acro
		);
	} );

	test( 'rejects invalid entries with a message per field and saves nothing', async () => {
		const { eventDateId, optionIds } = await createEvent( {
			activities: [ 'Acro' ],
		} );
		const other = await createEvent( { activities: [ 'Elsewhere' ] } );
		const otherSaved = await saveSchedule( other.eventDateId, [
			programItem( 'Other event break' ),
		] );
		expect( otherSaved.status ).toBe( 200 );

		const { status, body } = await saveSchedule( eventDateId, [
			{ key: 'valid', ...workshop( optionIds.Acro ) },
			{
				key: 'bad-date',
				...programItem( 'Impossible', {
					start_datetime: '2035-02-30 10:00:00',
					end_datetime: 'tomorrow',
				} ),
			},
			{
				key: 'backwards',
				...programItem( 'Backwards', {
					start_datetime: '2035-12-01 12:00:00',
					end_datetime: '2035-12-01 12:00:00',
				} ),
			},
			{ key: 'untitled', ...programItem( '   ' ) },
			{
				key: 'foreign-option',
				...workshop( other.optionIds.Elsewhere ),
			},
			{ key: 'twice', ...workshop( optionIds.Acro ) },
			{
				key: 'foreign-item',
				id: otherSaved.body.items[ 0 ].id,
				...programItem( 'Hijacked' ),
			},
		] );

		expect( status ).toBe( 400 );
		expect( body.code ).toBe( 'schedule_invalid' );
		expect( errorFor( body, 'valid', 'start_datetime' ) ).toBeUndefined();
		expect( errorFor( body, 'bad-date', 'start_datetime' ).code ).toBe(
			'invalid_datetime'
		);
		expect( errorFor( body, 'bad-date', 'end_datetime' ).code ).toBe(
			'invalid_datetime'
		);
		expect( errorFor( body, 'backwards', 'end_datetime' ) ).toMatchObject( {
			code: 'end_before_start',
			message: 'The end must be after the start.',
			index: 2,
		} );
		expect( errorFor( body, 'untitled', 'title' ).code ).toBe(
			'title_required'
		);
		expect(
			errorFor( body, 'foreign-option', 'ticket_option_id' ).code
		).toBe( 'invalid_option' );
		expect( errorFor( body, 'twice', 'ticket_option_id' ).code ).toBe(
			'duplicate_option'
		);
		expect( errorFor( body, 'foreign-item', 'id' ).code ).toBe(
			'invalid_item'
		);

		// Not even the valid entry was written, and the other event's entry
		// is untouched.
		expect( ( await getSchedule( eventDateId ) ).body.items ).toEqual( [] );
		expect(
			( await getSchedule( other.eventDateId ) ).body.items.map(
				( item ) => item.title
			)
		).toEqual( [ 'Other event break' ] );

		const notAList = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/schedule`,
			{ headers: adminHeaders, data: { items: 'everything' } }
		);
		expect( notAList.status() ).toBe( 400 );
	} );

	test( 'keeps a workshop entry and its title when its add-on is renamed or reordered', async () => {
		const { eventDateId, typeId, optionIds } = await createEvent( {
			activities: [ 'Acro', 'Juggling', 'Spare' ],
		} );
		// A title equal to the add-on's name is stored as the entry's own
		// (#2703), so renaming the add-on leaves it.
		const saved = await saveSchedule( eventDateId, [
			workshop( optionIds.Acro, { title: 'Acro' } ),
		] );
		expect( saved.status ).toBe( 200 );
		const entryId = saved.body.items[ 0 ].id;

		const reordered = await saveTickets(
			eventDateId,
			ticketsPayload( {
				activities: [
					{ id: optionIds.Juggling, name: 'Juggling', price: 0 },
					{ id: optionIds.Spare, name: 'Spare', price: 0 },
					{
						id: optionIds.Acro,
						name: 'Partner acrobatics',
						price: 0,
					},
				],
				scheduleEnabled: true,
				typeId,
			} )
		);
		expect( reordered.status, JSON.stringify( reordered.body ) ).toBe(
			200
		);

		const after = await getSchedule( eventDateId );
		expect( after.body.items ).toHaveLength( 1 );
		expect( after.body.items[ 0 ] ).toMatchObject( {
			id: entryId,
			ticket_option_id: optionIds.Acro,
			title: 'Acro',
			start_datetime: '2035-12-01 10:00:00',
		} );

		// A workshop entry cannot be pointed at another add-on.
		const relinked = await saveSchedule( eventDateId, [
			{ ...after.body.items[ 0 ], ticket_option_id: optionIds.Spare },
		] );
		expect( relinked.status ).toBe( 400 );
		expect( relinked.body.data.errors[ 0 ].code ).toBe(
			'option_link_locked'
		);
	} );

	test( 'turns the schedule on and off from the Schedule tab, keeping the entries', async () => {
		const { eventDateId, optionIds } = await createEvent( {
			activities: [ 'Yoga' ],
			scheduleEnabled: false,
		} );
		const put = async ( data ) => {
			const res = await api.put(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }/schedule`,
				{ headers: adminHeaders, data }
			);
			return { status: res.status(), body: await res.json() };
		};

		expect( ( await put( {} ) ).status ).toBe( 400 );

		// Entries are accepted in the request that turns the schedule on.
		const on = await put( {
			schedule_enabled: true,
			items: [ { ...workshop( optionIds.Yoga ), title: 'Morning yoga' } ],
		} );
		expect( on.status, JSON.stringify( on.body ) ).toBe( 200 );
		expect( on.body.schedule_enabled ).toBe( true );
		expect( on.body.items ).toHaveLength( 1 );

		// Turning it off keeps them and ignores any entries sent along.
		const off = await put( { schedule_enabled: false, items: [] } );
		expect( off.status ).toBe( 200 );
		expect( off.body.schedule_enabled ).toBe( false );
		expect( off.body.items ).toHaveLength( 1 );
		expect( ( await saveSchedule( eventDateId, [] ) ).status ).toBe( 409 );

		// Turning it back on shows them again.
		const reenabled = await put( { schedule_enabled: true } );
		expect( reenabled.body.items ).toHaveLength( 1 );
	} );

	test( 'every entry keeps its own title, and retired fields are ignored', async () => {
		const { eventDateId, optionIds } = await createEvent( {
			activities: [ 'Acro' ],
		} );
		const created = await saveSchedule( eventDateId, [
			workshop( optionIds.Acro, {
				bookable: false,
				description: 'Bring a partner.',
				location: 'Main hall',
			} ),
			programItem( 'Lunch', { location: 'Courtyard' } ),
		] );
		expect( created.status, JSON.stringify( created.body ) ).toBe( 200 );
		const [ acro, lunch ] = created.body.items;
		expect( acro ).not.toHaveProperty( 'description' );
		expect( acro ).not.toHaveProperty( 'location' );
		// The schedule no longer closes bookings (#2703).
		expect( acro.bookable ).toBe( true );
		expect( acro.title ).toBe( 'Acro' );

		// A workshop's own title leaves its Prices name alone.
		const renamed = await saveSchedule( eventDateId, [
			{ ...acro, title: 'Partner acro' },
			{ ...lunch, title: 'Long lunch' },
		] );
		expect( renamed.status, JSON.stringify( renamed.body ) ).toBe( 200 );
		expect( renamed.body.items[ 0 ].title ).toBe( 'Partner acro' );
		const tickets = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			{ headers: adminHeaders }
		);
		expect(
			( await tickets.json() ).options.map( ( option ) => option.name )
		).toEqual( [ 'Acro' ] );
	} );

	test( 'removing an add-on in Prices keeps its schedule entry, detached', async () => {
		const { eventDateId, typeId, optionIds } = await createEvent( {
			activities: [ 'Acro', 'Juggling' ],
		} );
		const saved = await saveSchedule( eventDateId, [
			workshop( optionIds.Acro ),
			workshop( optionIds.Juggling, {
				start_datetime: '2035-12-01 15:00:00',
				end_datetime: '2035-12-01 16:00:00',
			} ),
		] );
		expect( saved.status ).toBe( 200 );
		const [ acro, juggling ] = saved.body.items;

		const withoutAcro = ticketsPayload( {
			activities: [
				{ id: optionIds.Juggling, name: 'Juggling', price: 0 },
			],
			typeId,
		} );
		const removed = await saveTickets( eventDateId, withoutAcro );
		expect( removed.status, JSON.stringify( removed.body ) ).toBe( 200 );

		const after = await getSchedule( eventDateId );
		expect( after.body.items ).toHaveLength( 2 );
		expect( after.body.items[ 0 ] ).toMatchObject( {
			id: acro.id,
			ticket_option_id: null,
			title: 'Acro',
			start_datetime: '2035-12-01 10:00:00',
			end_datetime: '2035-12-01 11:30:00',
		} );
		expect( after.body.items[ 1 ] ).toMatchObject( {
			id: juggling.id,
			ticket_option_id: optionIds.Juggling,
		} );
		expect( after.body.options.map( ( option ) => option.name ) ).toEqual( [
			'Juggling',
		] );

		// The detached entry is an ordinary program item from now on.
		const edited = await saveSchedule( eventDateId, [
			{ ...after.body.items[ 0 ], title: 'Acro showcase' },
			after.body.items[ 1 ],
		] );
		expect( edited.status, JSON.stringify( edited.body ) ).toBe( 200 );
		expect( edited.body.items[ 0 ].title ).toBe( 'Acro showcase' );

		// An import replaces every option; entries survive that too.
		const imported = await saveTickets(
			eventDateId,
			withoutAcro,
			'tickets/import'
		);
		expect( imported.status, JSON.stringify( imported.body ) ).toBe( 200 );
		const afterImport = await getSchedule( eventDateId );
		expect( afterImport.body.items.map( ( item ) => item.id ) ).toEqual( [
			acro.id,
			juggling.id,
		] );
		expect( afterImport.body.items[ 1 ] ).toMatchObject( {
			ticket_option_id: null,
			title: 'Juggling',
		} );
	} );

	test( 'a workshop closed to bookings cannot be bought, also by a crafted request or with the schedule hidden', async () => {
		const { eventDateId, typeId, optionIds } = await createEvent( {
			activities: [ 'Acro', 'Juggling' ],
		} );
		const saved = await saveSchedule( eventDateId, [
			workshop( optionIds.Acro ),
			workshop( optionIds.Juggling ),
			programItem( 'Lunch break' ),
		] );
		expect( saved.status, JSON.stringify( saved.body ) ).toBe( 200 );
		await closeBooking( optionIds.Juggling );
		expect(
			( await getSchedule( eventDateId ) ).body.items.map(
				( item ) => item.bookable
			)
		).toEqual( [ true, false, false ] );

		const refused = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: uniqueEmail( 'not-bookable' ),
			ticket_option_ids: [ optionIds.Juggling ],
		} );
		expect( refused.status, JSON.stringify( refused.body ) ).toBe( 409 );
		expect( refused.body.code ).toBe( 'ticket_option_not_bookable' );

		const mixed = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: uniqueEmail( 'mixed' ),
			quantity: 2,
			ticket_activities: [ [ optionIds.Acro ], [ optionIds.Juggling ] ],
		} );
		expect( mixed.status ).toBe( 409 );
		expect( mixed.body.code ).toBe( 'ticket_option_not_bookable' );

		const allowed = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: uniqueEmail( 'bookable' ),
			ticket_option_ids: [ optionIds.Acro ],
		} );
		expect( allowed.status, JSON.stringify( allowed.body ) ).toBe( 200 );

		// Hiding the schedule keeps its entries and the restriction.
		const hidden = await saveTickets(
			eventDateId,
			ticketsPayload( {
				activities: [
					{ id: optionIds.Acro, name: 'Acro', price: 0 },
					{ id: optionIds.Juggling, name: 'Juggling', price: 0 },
				],
				scheduleEnabled: false,
				typeId,
			} )
		);
		expect( hidden.status ).toBe( 200 );

		const kept = await getSchedule( eventDateId );
		expect( kept.body.schedule_enabled ).toBe( false );
		expect( kept.body.items ).toHaveLength( 3 );

		const stillRefused = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: uniqueEmail( 'hidden' ),
			ticket_option_ids: [ optionIds.Juggling ],
		} );
		expect( stillRefused.status ).toBe( 409 );
		expect( stillRefused.body.code ).toBe( 'ticket_option_not_bookable' );
	} );

	test( 'removing a closed workshop entry keeps its add-on closed and its bookings', async () => {
		const { eventDateId, typeId, optionIds } = await createEvent( {
			activities: [ 'Acro' ],
		} );
		const email = uniqueEmail( 'holder' );
		const purchase = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email,
			ticket_option_ids: [ optionIds.Acro ],
		} );
		expect( purchase.status, JSON.stringify( purchase.body ) ).toBe( 200 );

		expect(
			(
				await saveSchedule( eventDateId, [
					workshop( optionIds.Acro ),
				] )
			).status
		).toBe( 200 );
		await closeBooking( optionIds.Acro );
		expect( ( await saveSchedule( eventDateId, [] ) ).status ).toBe( 200 );

		const refused = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: uniqueEmail( 'after-removal' ),
			ticket_option_ids: [ optionIds.Acro ],
		} );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'ticket_option_not_bookable' );

		const signups = await api.get( '/wp-json/fair-events/v1/get-tickets', {
			headers: adminHeaders,
			params: { event_date: eventDateId },
		} );
		const signup = ( await signups.json() ).find(
			( row ) => row.email === email
		);
		expect( signup.status ).toBe( 'confirmed' );

		// Reopened on the add-on, it sells again.
		await closeBooking( optionIds.Acro, false );
		const restored = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: uniqueEmail( 'restored' ),
			ticket_option_ids: [ optionIds.Acro ],
		} );
		expect( restored.status, JSON.stringify( restored.body ) ).toBe( 200 );
	} );

	test( 'a series keeps one schedule and shifts it to each date on the wall clock', async () => {
		const settings = await api.get( '/wp-json/wp/v2/settings', {
			headers: adminHeaders,
		} );
		const originalTimezone = ( await settings.json() ).timezone;
		const setTimezone = async ( timezone ) => {
			const res = await api.post( '/wp-json/wp/v2/settings', {
				headers: adminHeaders,
				data: { timezone },
			} );
			expect( res.ok() ).toBeTruthy();
		};

		// Weekly across the last Sunday of March, when Madrid changes to
		// summer time: a 10:00 workshop stays at 10:00.
		await setTimezone( 'Europe/Madrid' );
		try {
			const { eventDateId, occurrenceIds, optionIds } = await createEvent(
				{
					activities: [ 'Acro' ],
					rrule: 'FREQ=WEEKLY;COUNT=3',
					// Runs past midnight so the overnight item fits the date.
					start: '2035-03-20 09:00:00',
					end: '2035-03-21 02:00:00',
				}
			);
			const occurrences = occurrenceIds.filter(
				( id ) => id !== eventDateId
			);
			expect( occurrences ).toHaveLength( 2 );

			const saved = await saveSchedule( eventDateId, [
				workshop( optionIds.Acro, {
					start_datetime: '2035-03-20 10:00:00',
					end_datetime: '2035-03-20 11:30:00',
				} ),
				programItem( 'Night jam', {
					start_datetime: '2035-03-20 22:00:00',
					end_datetime: '2035-03-21 01:00:00',
				} ),
			] );
			expect( saved.status, JSON.stringify( saved.body ) ).toBe( 200 );
			expect( saved.body.warnings ).toEqual( [] );

			const second = await getSchedule( occurrences[ 1 ] );
			expect( second.status ).toBe( 200 );
			expect( second.body.read_only ).toBe( true );
			expect( second.body.schedule_event_date_id ).toBe( eventDateId );
			expect( second.body.schedule_enabled ).toBe( true );
			expect(
				second.body.items.map( ( item ) => [
					item.title,
					item.start_datetime,
					item.end_datetime,
				] )
			).toEqual( [
				[ 'Acro', '2035-04-03 10:00:00', '2035-04-03 11:30:00' ],
				[ 'Night jam', '2035-04-03 22:00:00', '2035-04-04 01:00:00' ],
			] );

			const eventRes = await api.get(
				`/wp-json/fair-events/v1/event-dates/${ occurrences[ 0 ] }`,
				{ headers: adminHeaders }
			);
			expect( ( await eventRes.json() ).schedule_enabled ).toBe( true );

			const refused = await saveSchedule( occurrences[ 0 ], [] );
			expect( refused.status ).toBe( 409 );
			expect( refused.body.code ).toBe( 'schedule_managed_on_series' );
			expect(
				( await getSchedule( eventDateId ) ).body.items
			).toHaveLength( 2 );
		} finally {
			await setTimezone( originalTimezone || '' );
		}
	} );
} );
