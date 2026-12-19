/**
 * @jest-environment jsdom
 *
 * Tests for the My Marketing Tasks page model (#2605): due-date groups
 * from the site's today, order within groups, task addresses, and
 * instructions split into text and HTTP(S) links.
 */
import {
	FAILED,
	LATER,
	LOADING,
	NEXT_7_DAYS,
	PAST_DUE,
	READY,
	TODAY,
	addDays,
	groupOf,
	groupTasks,
	initialState,
	publicationBlocker,
	reducer,
	splitLinks,
	taskUrl,
	tasksPath,
} from '../model.js';

describe( 'addDays', () => {
	it( 'crosses month, year and leap-day boundaries', () => {
		expect( addDays( '2026-12-28', 7 ) ).toBe( '2027-01-04' );
		expect( addDays( '2028-02-25', 4 ) ).toBe( '2028-02-29' );
		expect( addDays( '2026-03-28', 7 ) ).toBe( '2026-04-04' );
	} );
} );

describe( 'groupOf', () => {
	const today = '2026-12-16';

	it.each( [
		[ '2026-12-15', PAST_DUE ],
		[ '2025-01-01', PAST_DUE ],
		[ '2026-12-16', TODAY ],
		[ '2026-12-17', NEXT_7_DAYS ],
		[ '2026-12-23', NEXT_7_DAYS ],
		[ '2026-12-24', LATER ],
		[ '2030-06-01', LATER ],
	] )( '%s is %s', ( dueDate, group ) => {
		expect( groupOf( dueDate, today ) ).toBe( group );
	} );
} );

describe( 'groupTasks', () => {
	it( 'keeps every group in order and sorts each by due date, then ID', () => {
		const groups = groupTasks(
			[
				{ id: 5, due_date: '2027-03-01' },
				{ id: 4, due_date: '2026-12-23' },
				{ id: 3, due_date: '2026-12-17' },
				{ id: 9, due_date: '2026-12-16' },
				{ id: 2, due_date: '2026-12-16' },
				{ id: 1, due_date: '2026-12-01' },
				{ id: 8, due_date: '2026-12-24' },
			],
			'2026-12-16'
		);
		expect(
			groups.map( ( group ) => [
				group.key,
				group.tasks.map( ( task ) => task.id ),
			] )
		).toEqual( [
			[ PAST_DUE, [ 1 ] ],
			[ TODAY, [ 2, 9 ] ],
			[ NEXT_7_DAYS, [ 3, 4 ] ],
			[ LATER, [ 8, 5 ] ],
		] );
	} );
} );

describe( 'splitLinks', () => {
	it( 'turns HTTP(S) addresses into links and keeps the rest as text', () => {
		expect(
			splitLinks(
				'Open https://lamutable.es/fair-events-weekly-summary/la-mutable/.\nThen share it.'
			)
		).toEqual( [
			{ type: 'text', value: 'Open ' },
			{
				type: 'link',
				value: 'https://lamutable.es/fair-events-weekly-summary/la-mutable/',
			},
			{ type: 'text', value: '.\nThen share it.' },
		] );
	} );

	it( 'never links other schemes', () => {
		expect( splitLinks( 'javascript:alert(1) ftp://x.example' ) ).toEqual( [
			{ type: 'text', value: 'javascript:alert(1) ftp://x.example' },
		] );
	} );

	it( 'keeps escapes and a balanced parenthesis inside a link', () => {
		expect(
			splitLinks(
				'(see https://en.wikipedia.org/wiki/Foo_(bar)?q=a%20b)'
			)
		).toEqual( [
			{ type: 'text', value: '(see ' },
			{
				type: 'link',
				value: 'https://en.wikipedia.org/wiki/Foo_(bar)?q=a%20b',
			},
			{ type: 'text', value: ')' },
		] );
	} );
} );

describe( 'addresses', () => {
	it( 'builds a task address from the list address', () => {
		expect(
			taskUrl( 'https://example.com/?fair_marketing_tasks=mine', 12 )
		).toBe( 'https://example.com/?fair_marketing_tasks=12' );
	} );

	it( 'uses the assignee routes', () => {
		expect( tasksPath( 0 ) ).toBe( '/fair-events/v1/my-marketing-tasks' );
		expect( tasksPath( 7 ) ).toBe( '/fair-events/v1/my-marketing-tasks/7' );
	} );
} );

describe( 'reducer', () => {
	it( 'moves through loading, ready and failed', () => {
		const state = initialState();
		expect( state.phase ).toBe( LOADING );
		const loaded = reducer( state, {
			type: 'loaded',
			data: { tasks: [] },
		} );
		expect( loaded.phase ).toBe( READY );
		const failed = reducer( loaded, { type: 'failed', message: 'Nope' } );
		expect( failed.phase ).toBe( FAILED );
		expect( failed.error ).toBe( 'Nope' );
		expect( reducer( failed, { type: 'loading' } ).phase ).toBe( LOADING );
	} );

	it( 'keeps the publication form on an error and resets it once saved', () => {
		const data = { channel: 'instagram-story', today: '2026-12-19' };
		let state = reducer( initialState(), { type: 'loaded', data } );
		expect( state.form ).toEqual( {
			channel: 'instagram-story',
			published_on: '2026-12-19',
			url: '',
		} );
		state = reducer( state, {
			type: 'edited',
			changes: { url: 'nope' },
		} );
		state = reducer( state, { type: 'acting', kind: 'publication' } );
		expect( state.busy ).toBe( 'publication' );
		state = reducer( state, {
			type: 'act-failed',
			message: 'Bad link',
			fields: { url: 'Bad link' },
		} );
		expect( state ).toMatchObject( {
			busy: '',
			actionError: 'Bad link',
			form: { url: 'nope' },
		} );
		state = reducer( state, { type: 'acting', kind: 'publication' } );
		state = reducer( state, {
			type: 'acted',
			kind: 'publication',
			data: { ...data, completed: true },
		} );
		expect( state ).toMatchObject( {
			done: 'publication',
			form: { url: '' },
			data: { completed: true },
		} );
	} );

	it( 'needs a channel and a date up to today', () => {
		const today = '2026-12-19';
		const form = { channel: 'other', published_on: today, url: '' };
		expect( publicationBlocker( form, today ) ).toBe( '' );
		expect( publicationBlocker( { ...form, channel: '' }, today ) ).toBe(
			'channel'
		);
		expect(
			publicationBlocker( { ...form, published_on: '' }, today )
		).toBe( 'date' );
		expect(
			publicationBlocker( { ...form, published_on: '2026-12-20' }, today )
		).toBe( 'future' );
	} );
} );
