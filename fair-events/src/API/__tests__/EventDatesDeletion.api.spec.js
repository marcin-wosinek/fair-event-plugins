/**
 * Playwright API tests for DELETE /fair-events/v1/event-dates/{id} (#2794).
 *
 * Covers: who may delete, the scope of deleting an event, a series and one
 * date of a series, cleanup of what belongs to the deleted dates alone
 * (companion plugins' included), the refusal while registrations, tickets or
 * payments depend on the dates, and that a deleted date stays deleted
 * through every later change of its series while a cancelled one can still
 * be restored.
 */

import { test, expect, request } from '@playwright/test';
import { runScriptAsync } from '../../../../e2e/support/wp-cli.js';
import { cleanupEventFixtures } from '../../../../e2e/support/event-fixtures.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
const EVENT_DATES = '/wp-json/fair-events/v1/event-dates';

const basicAuth = ( user, password ) => ( {
	Authorization:
		'Basic ' +
		Buffer.from( `${ user }:${ password }` ).toString( 'base64' ),
} );
const adminHeaders = basicAuth( ADMIN_USER, ADMIN_PASSWORD );

const fixture = ( action, input ) =>
	runScriptAsync( 'event-date-deletion-fixture.php', 'E2E_DELETION', [
		action,
		Buffer.from( JSON.stringify( input ) ).toString( 'base64' ),
	] );

const WEEKLY = [ '2037-03-02', '2037-03-09', '2037-03-16', '2037-03-23' ];

test.describe( 'EventDatesController — deletion', () => {
	let api;
	const eventDateIds = [];
	const postIds = [];
	const userIds = [];

	const remove = ( id, headers = adminHeaders ) =>
		api.delete( `${ EVENT_DATES }/${ id }`, { headers } );
	const fetchDate = ( id ) =>
		api.get( `${ EVENT_DATES }/${ id }`, { headers: adminHeaders } );
	const read = async ( id ) => {
		const response = await fetchDate( id );
		expect( response.status() ).toBe( 200 );
		return response.json();
	};
	const update = async ( id, data ) => {
		const response = await api.put( `${ EVENT_DATES }/${ id }`, {
			headers: adminHeaders,
			data,
		} );
		expect( response.status(), await response.text() ).toBe( 200 );
		return response.json();
	};
	const toggle = ( id, date ) =>
		api.post( `${ EVENT_DATES }/${ id }/toggle-exdate`, {
			headers: adminHeaders,
			data: { date },
		} );

	const createEvent = async ( data = {} ) => {
		const response = await api.post( EVENT_DATES, {
			headers: adminHeaders,
			data: {
				title: `Deletion ${ Date.now() }`,
				start_date: WEEKLY[ 0 ],
				start_time: '18:00',
				end_time: '20:00',
				...data,
			},
		} );
		expect( response.status(), await response.text() ).toBe( 201 );
		const { id } = await response.json();
		const event = await read( id );
		eventDateIds.push(
			id,
			...( event.generated_occurrences || [] ).map( ( o ) => o.id )
		);
		return event;
	};
	const createSeries = ( data = {} ) =>
		createEvent( { rrule: 'FREQ=WEEKLY;COUNT=4', ...data } );
	const createPost = async () => {
		const response = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: `Deletion page ${ Date.now() }`, status: 'publish' },
		} );
		expect( response.status() ).toBe( 201 );
		const { id } = await response.json();
		postIds.push( id );
		return id;
	};

	/** Children as `{ anchor: 'id:status' }`. */
	const children = ( event ) =>
		Object.fromEntries(
			event.generated_occurrences.map( ( o ) => [
				o.recurrence_anchor,
				`${ o.id }:${ o.status }`,
			] )
		);
	const child = ( event, anchor ) =>
		event.generated_occurrences.find(
			( o ) => o.recurrence_anchor === anchor
		);

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterAll( async () => {
		for ( const id of userIds ) {
			await api.delete(
				`/wp-json/wp/v2/users/${ id }?force=true&reassign=1`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
		cleanupEventFixtures( { eventDateIds, postIds } );
	} );

	test( 'refuses visitors and editors, and reports a missing date', async () => {
		const event = await createEvent();
		expect( ( await remove( event.id, {} ) ).status() ).toBe( 401 );

		const login = `deletion_editor_${ Date.now() }`;
		const user = await api.post( '/wp-json/wp/v2/users', {
			headers: adminHeaders,
			data: {
				username: login,
				email: `${ login }@example.test`,
				password: 'deletion-editor-pass',
				roles: [ 'editor' ],
			},
		} );
		expect( user.status() ).toBe( 201 );
		userIds.push( ( await user.json() ).id );
		const editorHeaders = basicAuth( login, 'deletion-editor-pass' );
		expect( ( await remove( event.id, editorHeaders ) ).status() ).toBe(
			403
		);
		expect( ( await fetchDate( event.id ) ).status() ).toBe( 200 );

		expect( ( await remove( event.id ) ).status() ).toBe( 200 );
		const again = await remove( event.id );
		expect( again.status() ).toBe( 404 );
		expect( ( await again.json() ).code ).toBe(
			'rest_event_date_not_found'
		);
	} );

	test( 'deletes an event with its own records and keeps the linked page', async () => {
		const event = await createEvent();
		const postId = await createPost();
		await update( event.id, { event_id: postId, link_type: 'post' } );
		const { typeIds } = await fixture( 'configure', { ids: [ event.id ] } );

		expect( ( await remove( event.id ) ).status() ).toBe( 200 );

		const counts = await fixture( 'count', { ids: [ event.id ], typeIds } );
		for ( const [ table, count ] of Object.entries( counts ) ) {
			expect( count, table ).toBe( 0 );
		}
		const post = await api.get( `/wp-json/wp/v2/fair_event/${ postId }`, {
			headers: adminHeaders,
		} );
		expect( post.status() ).toBe( 200 );
	} );

	test( 'deletes a series with its cancelled dates and cleans up after each', async () => {
		const series = await createSeries();
		expect( ( await toggle( series.id, WEEKLY[ 1 ] ) ).status() ).toBe(
			200
		);
		const other = await createSeries();
		const ids = [
			series.id,
			...series.generated_occurrences.map( ( o ) => o.id ),
		];
		const { typeIds } = await fixture( 'configure', { ids } );
		// A date deleted earlier must not leave its exclusion behind.
		expect(
			( await remove( child( series, WEEKLY[ 3 ] ).id ) ).status()
		).toBe( 200 );

		expect( ( await remove( series.id ) ).status() ).toBe( 200 );

		for ( const id of ids ) {
			expect( ( await fetchDate( id ) ).status() ).toBe( 404 );
		}
		const counts = await fixture( 'count', { ids, typeIds } );
		for ( const [ table, count ] of Object.entries( counts ) ) {
			expect( count, table ).toBe( 0 );
		}
		expect( children( await read( other.id ) ) ).toEqual(
			children( other )
		);
	} );

	test( 'a date deleted from a regular series stays deleted', async () => {
		const series = await createSeries();
		const moved = child( series, WEEKLY[ 2 ] );
		// Rescheduled on its own: the exclusion follows its scheduled date.
		await update( moved.id, {
			start_date: '2037-03-18',
			end_date: '2037-03-18',
		} );
		expect( ( await remove( moved.id ) ).status() ).toBe( 200 );

		const left = children( series );
		delete left[ WEEKLY[ 2 ] ];
		let current = await read( series.id );
		expect( children( current ) ).toEqual( left );
		expect( current.deleted_dates ).toEqual( [ WEEKLY[ 2 ] ] );

		// The same rule again, then a shared time change, then a longer rule.
		current = await update( series.id, {
			rrule: 'FREQ=WEEKLY;COUNT=4',
			excluded_dates: [],
		} );
		expect( children( current ) ).toEqual( left );
		current = await update( series.id, {
			start_time: '19:00',
			end_time: '21:00',
		} );
		expect( children( current ) ).toEqual( left );
		current = await update( series.id, { rrule: 'FREQ=WEEKLY;COUNT=5' } );
		// COUNT still counts the deleted date.
		expect( Object.keys( children( current ) ) ).toEqual( [
			WEEKLY[ 1 ],
			WEEKLY[ 3 ],
			'2037-03-30',
		] );
		eventDateIds.push(
			...current.generated_occurrences.map( ( o ) => o.id )
		);

		// Excluding it keeps no cancelled placeholder, and it can't be
		// brought back by restoring it.
		current = await update( series.id, {
			rrule: 'FREQ=WEEKLY;COUNT=4',
			excluded_dates: [ WEEKLY[ 2 ] ],
		} );
		expect( children( current )[ WEEKLY[ 2 ] ] ).toBeUndefined();
		const restored = await toggle( series.id, WEEKLY[ 2 ] );
		expect( restored.status() ).toBe( 409 );
		expect( ( await restored.json() ).code ).toBe(
			'rest_series_date_deleted'
		);
	} );

	test( 'a date deleted from a hand-picked series stays deleted', async () => {
		const event = await createEvent();
		const dates = [ WEEKLY[ 0 ], '2037-04-01', '2037-05-07' ];
		const manual = { recurrence_mode: 'manual', manual_dates: dates };
		const series = await update( event.id, manual );
		eventDateIds.push(
			...series.generated_occurrences.map( ( o ) => o.id )
		);

		expect(
			( await remove( child( series, '2037-04-01' ).id ) ).status()
		).toBe( 200 );

		const left = {
			'2037-05-07': `${ child( series, '2037-05-07' ).id }:active`,
		};
		expect( children( await read( event.id ) ) ).toEqual( left );
		expect( children( await update( event.id, manual ) ) ).toEqual( left );
		expect(
			children( await update( event.id, { start_time: '17:00' } ) )
		).toEqual( left );
	} );

	test( 'a date deleted from a series with a page stays deleted', async () => {
		const series = await createSeries();
		const postId = await createPost();
		await update( series.id, { event_id: postId, link_type: 'post' } );

		expect(
			( await remove( child( series, WEEKLY[ 1 ] ).id ) ).status()
		).toBe( 200 );
		const current = await update( series.id, {
			rrule: 'FREQ=WEEKLY;COUNT=4',
		} );

		expect( Object.keys( children( current ) ) ).toEqual( [
			WEEKLY[ 2 ],
			WEEKLY[ 3 ],
		] );
		expect( current.event_id ).toBe( postId );
	} );

	test( 'a cancelled date can be restored, or deleted for good', async () => {
		const series = await createSeries();
		const cancelled = await (
			await toggle( series.id, WEEKLY[ 1 ] )
		).json();
		expect( cancelled.cancelled_dates ).toEqual( [ WEEKLY[ 1 ] ] );
		const restored = await (
			await toggle( series.id, WEEKLY[ 1 ] )
		).json();
		expect( children( restored ) ).toEqual( children( series ) );

		await toggle( series.id, WEEKLY[ 1 ] );
		expect(
			( await remove( child( series, WEEKLY[ 1 ] ).id ) ).status()
		).toBe( 200 );
		const current = await update( series.id, {
			rrule: 'FREQ=WEEKLY;COUNT=4',
			excluded_dates: [],
		} );
		expect( Object.keys( children( current ) ) ).toEqual( [
			WEEKLY[ 2 ],
			WEEKLY[ 3 ],
		] );
	} );

	for ( const [ kind, counted ] of [
		[ 'signup', 'registrations' ],
		[ 'participant', 'registrations' ],
		[ 'ticket', 'tickets' ],
		[ 'transaction', 'payments' ],
	] ) {
		test( `keeps dates with a ${ kind }, and lets the others go`, async () => {
			const series = await createSeries();
			const used = child( series, WEEKLY[ 1 ] );
			await fixture( 'record', { id: used.id, kind } );

			for ( const id of [ used.id, series.id ] ) {
				const refused = await remove( id );
				expect( refused.status() ).toBe( 409 );
				const body = await refused.json();
				expect( body.code ).toBe( 'rest_event_date_has_records' );
				expect( body.data.records[ counted ] ).toBe( 1 );
				expect( body.message ).toContain(
					id === series.id ? 'to draft instead' : 'cancel the date'
				);
			}
			expect( children( await read( series.id ) ) ).toEqual(
				children( series )
			);

			expect(
				( await remove( child( series, WEEKLY[ 2 ] ).id ) ).status()
			).toBe( 200 );
		} );
	}

	test( 'keeps every date a whole-series ticket includes', async () => {
		const series = await createSeries();
		await fixture( 'record', { id: series.id, kind: 'series_pass' } );

		const refused = await remove( child( series, WEEKLY[ 2 ] ).id );
		expect( refused.status() ).toBe( 409 );
		const body = await refused.json();
		expect( body.data.records.series_passes ).toBe( 1 );
		expect( body.message ).toContain( 'tickets sold for the whole series' );
	} );

	test( 'two deletions at once delete the date once', async () => {
		const series = await createSeries();
		const { id } = child( series, WEEKLY[ 1 ] );
		const statuses = (
			await Promise.all( [ remove( id ), remove( id ) ] )
		).map( ( response ) => response.status() );

		expect( statuses.sort() ).toEqual( [ 200, 404 ] );
		expect( ( await read( series.id ) ).deleted_dates ).toEqual( [
			WEEKLY[ 1 ],
		] );
	} );

	test( 'a copy of the series leaves the deleted date out too', async () => {
		const series = await createSeries();
		expect(
			( await remove( child( series, WEEKLY[ 1 ] ).id ) ).status()
		).toBe( 200 );

		const { event_date_id: copyId } = await fixture( 'copy', {
			id: series.id,
			date: '2037-06-01',
		} );
		const copy = await read( copyId );
		eventDateIds.push(
			copyId,
			...copy.generated_occurrences.map( ( o ) => o.id )
		);

		expect( Object.keys( children( copy ) ) ).toEqual( [
			'2037-06-15',
			'2037-06-22',
		] );
		expect( copy.deleted_dates ).toEqual( [ '2037-06-08' ] );
	} );

	test( 'the list names a series date by its series', async () => {
		const series = await createSeries();
		const response = await api.get( `${ EVENT_DATES }/all`, {
			headers: adminHeaders,
			params: { search: series.title },
		} );
		const [ row ] = await response.json();
		expect( row.effective_title ).toBe( series.title );
		expect( row.children.map( ( c ) => c.title ) ).toEqual( [
			null,
			null,
			null,
		] );
		expect( row.children.map( ( c ) => c.effective_title ) ).toEqual(
			Array( 3 ).fill( series.title )
		);
	} );
} );
