/**
 * Playwright API tests for EventDatesController.
 *
 * Covers:
 * - Standalone category copy on first link ($newly_linked fix).
 * - Recurrence reconciliation: occurrence IDs are preserved on time/venue edits,
 *   RRULE shortening only deletes removed rows, and master time edits propagate
 *   to generated children.
 * - Meetup event links are saved without query parameters (#2501).
 */

import { test, expect, request } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
	timingFields,
	startOf,
	endOf,
} from '../../../../e2e/support/event-timing.js';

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

test.describe( 'EventDatesController — ensure event date for post', () => {
	let api;
	const postIds = [];
	const eventDateIds = [];
	let subscriberId;
	let subscriberHeaders;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		await api.put( '/wp-json/fair-e2e/v1/polylang-groups', {
			headers: adminHeaders,
			data: { groups: {}, enabled_post_types: [] },
		} );
		const userLogin = `event-recovery-${ Date.now() }`;
		const userResponse = await api.post( '/wp-json/wp/v2/users', {
			headers: adminHeaders,
			data: {
				username: userLogin,
				email: `${ userLogin }@example.com`,
				password: 'Test-password-1460!',
				roles: [ 'subscriber' ],
			},
		} );
		expect( userResponse.ok() ).toBeTruthy();
		subscriberId = ( await userResponse.json() ).id;
		subscriberHeaders = {
			Authorization:
				'Basic ' +
				Buffer.from( `${ userLogin }:Test-password-1460!` ).toString(
					'base64'
				),
		};
	} );

	test.afterAll( async () => {
		for ( const eventDateId of [ ...new Set( eventDateIds ) ] ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{ headers: adminHeaders }
			);
		}
		for ( const postId of postIds ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
		if ( subscriberId ) {
			await api.delete(
				`/wp-json/wp/v2/users/${ subscriberId }?force=true&reassign=1`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
	} );

	const createEventPostWithoutEventDate = async () => {
		const postResponse = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: `Recovery ${ Date.now() }`, status: 'draft' },
		} );
		expect( postResponse.ok() ).toBeTruthy();
		const postId = ( await postResponse.json() ).id;
		postIds.push( postId );

		const lookupResponse = await api.get(
			`/wp-json/fair-events/v1/event-dates?event_id=${ postId }`,
			{ headers: adminHeaders }
		);
		const existing = await lookupResponse.json();
		if ( existing[ 0 ] ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ existing[ 0 ].id }`,
				{ headers: adminHeaders }
			);
		}
		return postId;
	};

	test( 'creates once and repeated and concurrent requests converge', async () => {
		const postId = await createEventPostWithoutEventDate();
		const ensure = () =>
			api.post( '/wp-json/fair-events/v1/event-dates/ensure-for-post', {
				headers: adminHeaders,
				data: { post_id: postId },
			} );

		const first = await ensure();
		expect( first.ok(), await first.text() ).toBeTruthy();
		const firstBody = await first.json();
		const firstId = firstBody.id;
		eventDateIds.push( firstId );
		expect( firstBody.start_date ).toBeNull();
		expect( firstBody.end_date ).toBeNull();

		const repeated = await ensure();
		expect( ( await repeated.json() ).id ).toBe( firstId );

		const concurrent = await Promise.all( [
			ensure(),
			ensure(),
			ensure(),
		] );
		const concurrentIds = await Promise.all(
			concurrent.map( async ( response ) => ( await response.json() ).id )
		);
		expect( concurrentIds ).toEqual( [ firstId, firstId, firstId ] );

		const lookup = await api.get(
			`/wp-json/fair-events/v1/event-dates?event_id=${ postId }`,
			{ headers: adminHeaders }
		);
		const linkedDates = await lookup.json();
		expect( linkedDates.map( ( eventDate ) => eventDate.id ) ).toEqual( [
			firstId,
		] );
		expect( linkedDates[ 0 ].start_date ).toBeNull();
		expect( linkedDates[ 0 ].end_date ).toBeNull();
	} );

	test( 'rejects missing posts, invalid post types, and insufficient permission', async () => {
		const missing = await api.post(
			'/wp-json/fair-events/v1/event-dates/ensure-for-post',
			{ headers: adminHeaders, data: { post_id: 999999999 } }
		);
		expect( missing.status() ).toBe( 404 );

		const pageResponse = await api.post( '/wp-json/wp/v2/posts', {
			headers: adminHeaders,
			data: {
				title: `Invalid recovery ${ Date.now() }`,
				status: 'draft',
			},
		} );
		const pageId = ( await pageResponse.json() ).id;
		const invalid = await api.post(
			'/wp-json/fair-events/v1/event-dates/ensure-for-post',
			{ headers: adminHeaders, data: { post_id: pageId } }
		);
		expect( invalid.status() ).toBe( 400 );
		await api.delete( `/wp-json/wp/v2/posts/${ pageId }?force=true`, {
			headers: adminHeaders,
		} );

		const postId = await createEventPostWithoutEventDate();
		const forbidden = await api.post(
			'/wp-json/fair-events/v1/event-dates/ensure-for-post',
			{ headers: subscriberHeaders, data: { post_id: postId } }
		);
		expect( forbidden.status() ).toBe( 403 );
	} );
} );

test.describe( 'EventDatesController — standalone category copy on first link', () => {
	let api;
	let categoryId;
	let eventDateId;
	let postId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		// Create a WP category.
		const catRes = await api.post( '/wp-json/wp/v2/categories', {
			headers: adminHeaders,
			data: { name: `Test Cat ${ Date.now() }` },
		} );
		expect( catRes.ok() ).toBeTruthy();
		categoryId = ( await catRes.json() ).id;

		// Create a fair_event post (no event date yet — standalone path).
		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: `Link Target ${ Date.now() }`, status: 'publish' },
		} );
		expect( postRes.ok() ).toBeTruthy();
		postId = ( await postRes.json() ).id;

		// Create a standalone event date with the category in the junction table.
		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Standalone ${ Date.now() }`,
				start_date: '2030-01-01',
				start_time: '10:00:00',
				end_date: '2030-01-01',
				end_time: '12:00:00',
				categories: [ categoryId ],
			},
		} );
		expect( edRes.ok() ).toBeTruthy();
		const edBody = await edRes.json();
		eventDateId = edBody.id;

		// Confirm category is present in the junction table (not on a post yet).
		expect( edBody.categories.map( ( c ) => c.id ) ).toContain(
			categoryId
		);
		expect( edBody.event_id ).toBeNull();
	} );

	test.afterAll( async () => {
		if ( eventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{
					headers: adminHeaders,
				}
			);
		}
		if ( postId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
		if ( categoryId ) {
			await api.delete(
				`/wp-json/wp/v2/categories/${ categoryId }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
	} );

	test( 'links standalone event to post and copies categories', async () => {
		const res = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{
				headers: adminHeaders,
				data: { event_id: postId },
			}
		);
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();

		// After linking, event_id is set.
		expect( body.event_id ).toBe( postId );

		// Categories must appear on the event date response (sourced from the post).
		expect( body.categories.map( ( c ) => c.id ) ).toContain( categoryId );
	} );

	test( 'post has the copied category after first link', async () => {
		const res = await api.get( `/wp-json/wp/v2/fair_event/${ postId }`, {
			headers: adminHeaders,
		} );
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();

		expect( body.categories ).toContain( categoryId );
	} );

	test( 're-linking to a different post does not re-copy categories', async () => {
		// Create a second post (already has no categories).
		const post2Res = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: `Second Post ${ Date.now() }`, status: 'publish' },
		} );
		expect( post2Res.ok() ).toBeTruthy();
		const post2Id = ( await post2Res.json() ).id;

		try {
			const res = await api.put(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{
					headers: adminHeaders,
					data: { event_id: post2Id },
				}
			);
			expect( res.ok() ).toBeTruthy();
			const body = await res.json();
			expect( body.event_id ).toBe( post2Id );

			// Second post should NOT have the category copied (only first-link fires).
			const post2Res2 = await api.get(
				`/wp-json/wp/v2/fair_event/${ post2Id }`,
				{
					headers: adminHeaders,
				}
			);
			const post2Body = await post2Res2.json();
			expect( post2Body.categories ).not.toContain( categoryId );
		} finally {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ post2Id }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
	} );
} );

test.describe( 'EventDatesController — categories from multiple languages (#1636)', () => {
	let api;
	let postId;
	let eventDateId;
	const categoryIds = [];

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		// Two same-named categories, mirroring same-topic terms Polylang
		// would keep as separate terms per language.
		for ( let i = 0; i < 2; i++ ) {
			const catRes = await api.post( '/wp-json/wp/v2/categories', {
				headers: adminHeaders,
				data: { name: `Bart ${ Date.now() }-${ i }` },
			} );
			expect( catRes.ok() ).toBeTruthy();
			categoryIds.push( ( await catRes.json() ).id );
		}

		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: {
				title: `Multilingual categories ${ Date.now() }`,
				status: 'publish',
			},
		} );
		expect( postRes.ok() ).toBeTruthy();
		postId = ( await postRes.json() ).id;

		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Multilingual event ${ Date.now() }`,
				start_date: '2031-01-01',
				start_time: '10:00:00',
				end_date: '2031-01-01',
				end_time: '12:00:00',
				event_id: postId,
				categories: categoryIds,
			},
		} );
		expect( edRes.ok() ).toBeTruthy();
		eventDateId = ( await edRes.json() ).id;
	} );

	test.afterAll( async () => {
		if ( eventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{ headers: adminHeaders }
			);
		}
		if ( postId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
		for ( const categoryId of categoryIds ) {
			await api.delete(
				`/wp-json/wp/v2/categories/${ categoryId }?force=true`,
				{ headers: adminHeaders }
			);
		}
	} );

	test( 'saving retains every selected category and reopening shows the same set', async () => {
		const res = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();
		expect( body.categories.map( ( c ) => c.id ).sort() ).toEqual(
			[ ...categoryIds ].sort()
		);
	} );

	test( 'saving an unrelated field preserves categories from every selected id', async () => {
		const res = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{
				headers: adminHeaders,
				data: { title: `Renamed ${ Date.now() }` },
			}
		);
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();
		expect( body.categories.map( ( c ) => c.id ).sort() ).toEqual(
			[ ...categoryIds ].sort()
		);
	} );

	test( 'explicitly removing one category persists the removal without affecting the other', async () => {
		const res = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{
				headers: adminHeaders,
				data: { categories: [ categoryIds[ 0 ] ] },
			}
		);
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();
		expect( body.categories.map( ( c ) => c.id ) ).toEqual( [
			categoryIds[ 0 ],
		] );

		const reload = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{ headers: adminHeaders }
		);
		const reloadBody = await reload.json();
		expect( reloadBody.categories.map( ( c ) => c.id ) ).toEqual( [
			categoryIds[ 0 ],
		] );
	} );
} );

test.describe( 'EventDatesController — Polylang category assignment', () => {
	let api;
	let dateId;
	let postId;
	const categories = [];

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		for ( let index = 0; index < 4; index++ ) {
			const response = await api.post( '/wp-json/wp/v2/categories', {
				headers: adminHeaders,
				data: { name: `Mixed language ${ index } ${ Date.now() }` },
			} );
			expect( response.ok() ).toBeTruthy();
			categories.push( await response.json() );
		}
		const post = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: {
				title: `Mixed language post ${ Date.now() }`,
				status: 'publish',
			},
		} );
		expect( post.ok() ).toBeTruthy();
		postId = ( await post.json() ).id;
		const created = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: 'Mixed language event',
				start_date: '2031-01-01',
				start_time: '10:00:00',
			},
		} );
		expect( created.ok() ).toBeTruthy();
		dateId = ( await created.json() ).id;
		const linked = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ dateId }`,
			{
				headers: adminHeaders,
				data: { event_id: postId },
			}
		);
		expect( linked.ok() ).toBeTruthy();
		await api.put( '/wp-json/fair-e2e/v1/category-assignment', {
			headers: adminHeaders,
			data: {
				post_id: postId,
				allowed_ids: categories.slice( 0, 2 ).map( ( c ) => c.id ),
			},
		} );
	} );

	test.afterAll( async () => {
		await api.put( '/wp-json/fair-e2e/v1/category-assignment', {
			headers: adminHeaders,
			data: { post_id: 0, allowed_ids: [] },
		} );
		if ( dateId )
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ dateId }`,
				{
					headers: adminHeaders,
				}
			);
		if ( postId )
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		for ( const category of categories ) {
			await api.delete(
				`/wp-json/wp/v2/categories/${ category.id }?force=true`,
				{ headers: adminHeaders }
			);
		}
	} );

	test( 'retains selections across saves, feed filtering, unlink and removal', async () => {
		const path = `/wp-json/fair-events/v1/event-dates/${ dateId }`;
		const ids = categories.map( ( category ) => category.id );
		const save = async ( data ) => {
			const response = await api.put( path, {
				headers: adminHeaders,
				data,
			} );
			expect( response.ok() ).toBeTruthy();
			return response.json();
		};
		const read = async () => {
			const response = await api.get( path, { headers: adminHeaders } );
			return ( await response.json() ).categories
				.map( ( category ) => category.id )
				.sort();
		};
		expect(
			( await save( { categories: ids } ) ).categories
				.map( ( c ) => c.id )
				.sort()
		).toEqual( [ ...ids ].sort() );
		expect( await read() ).toEqual( [ ...ids ].sort() );
		const post = await api.get( `/wp-json/wp/v2/fair_event/${ postId }`, {
			headers: adminHeaders,
		} );
		expect( ( await post.json() ).categories ).toEqual( ids.slice( 0, 2 ) );
		expect(
			( await save( { title: 'Unrelated edit' } ) ).categories
				.map( ( c ) => c.id )
				.sort()
		).toEqual( [ ...ids ].sort() );
		const feed = await api.get(
			`/wp-json/fair-events/v1/events?start_date=2031-01-01&end_date=2031-01-02&categories=${ categories[ 2 ].slug }`
		);
		expect( JSON.stringify( await feed.json() ) ).toContain(
			`"event_date_id":${ dateId }`
		);
		expect(
			( await save( { categories: ids.slice( 0, 3 ) } ) ).categories
				.map( ( c ) => c.id )
				.sort()
		).toEqual( ids.slice( 0, 3 ).sort() );
		expect( await read() ).toEqual( ids.slice( 0, 3 ).sort() );
		expect( ( await save( { categories: [] } ) ).categories ).toEqual( [] );
		await api.put( `/wp-json/wp/v2/fair_event/${ postId }`, {
			headers: adminHeaders,
			data: { categories: ids.slice( 0, 2 ) },
		} );
		expect( await read() ).toEqual( [] );
		await save( { categories: ids.slice( 0, 3 ) } );
		expect(
			( await save( { event_id: 0 } ) ).categories
				.map( ( c ) => c.id )
				.sort()
		).toEqual( ids.slice( 0, 3 ).sort() );
	} );
} );

test.describe( 'EventDatesController — Polylang link synchronization', () => {
	let api;
	let eventDateId;
	const postIds = [];

	const configureGroup = async ( ids, savedPostId = 0 ) => {
		const group = Object.fromEntries(
			ids.map( ( id, index ) => [ `lang-${ index }`, id ] )
		);
		const groups = Object.fromEntries( ids.map( ( id ) => [ id, group ] ) );
		const response = await api.put(
			'/wp-json/fair-e2e/v1/polylang-groups',
			{
				headers: adminHeaders,
				data: {
					groups,
					saved_post_id: savedPostId,
					enabled_post_types: ids.length ? [ 'page' ] : [],
				},
			}
		);
		expect( response.ok() ).toBeTruthy();
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		for ( const language of [ 'English', 'French', 'Spanish' ] ) {
			const response = await api.post( '/wp-json/wp/v2/pages', {
				headers: adminHeaders,
				data: {
					title: `Polylang ${ language } ${ Date.now() }`,
					status: 'publish',
				},
			} );
			expect( response.ok() ).toBeTruthy();
			postIds.push( ( await response.json() ).id );
		}

		const response = await api.post(
			'/wp-json/fair-events/v1/event-dates',
			{
				headers: adminHeaders,
				data: {
					title: `Polylang target ${ Date.now() }`,
					start_date: '2038-01-01',
					start_time: '10:00:00',
				},
			}
		);
		expect( response.ok() ).toBeTruthy();
		eventDateId = ( await response.json() ).id;
		await configureGroup( postIds );
	} );

	test.afterAll( async () => {
		await configureGroup( [] );
		if ( eventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{ headers: adminHeaders }
			);
		}
		for ( const postId of postIds ) {
			await api.delete( `/wp-json/wp/v2/pages/${ postId }?force=true`, {
				headers: adminHeaders,
			} );
		}
	} );

	test( 'explicit link and unlink apply to the complete group', async () => {
		const linkResponse = await api.post(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/link-post`,
			{ headers: adminHeaders, data: { post_id: postIds[ 1 ] } }
		);
		expect( linkResponse.ok() ).toBeTruthy();
		const linked = await linkResponse.json();
		expect( linked.event_id ).toBe( postIds[ 1 ] );
		expect( linked.linked_posts.map( ( post ) => post.id ).sort() ).toEqual(
			[ ...postIds ].sort()
		);

		const unlinkResponse = await api.delete(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/link-post`,
			{ headers: adminHeaders, data: { post_id: postIds[ 0 ] } }
		);
		expect( unlinkResponse.ok() ).toBeTruthy();
		const unlinked = await unlinkResponse.json();
		expect( unlinked.event_id ).toBeNull();
		expect( unlinked.linked_posts ).toEqual( [] );
	} );

	test( 'pll_save_post adds a new translation to the established event', async () => {
		await configureGroup( postIds.slice( 0, 2 ) );
		await api.post(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/link-post`,
			{ headers: adminHeaders, data: { post_id: postIds[ 0 ] } }
		);

		await configureGroup( postIds, postIds[ 2 ] );
		const response = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{ headers: adminHeaders }
		);
		const eventDate = await response.json();
		expect( eventDate.event_id ).toBe( postIds[ 0 ] );
		expect(
			eventDate.linked_posts.map( ( post ) => post.id ).sort()
		).toEqual( [ ...postIds ].sort() );
	} );
} );

test.describe( 'EventDatesController — link_post detach-then-link (#1429)', () => {
	let api;
	let postA;
	let eventDateA;
	let postB;
	let eventDateB;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		// postA/postB each get their own event date (event_id = post), the
		// same DB state a fair_event post's auto-created event date is in.
		const postARes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: `Link Post A ${ Date.now() }`, status: 'publish' },
		} );
		expect( postARes.ok() ).toBeTruthy();
		postA = ( await postARes.json() ).id;

		const postBRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: `Link Post B ${ Date.now() }`, status: 'publish' },
		} );
		expect( postBRes.ok() ).toBeTruthy();
		postB = ( await postBRes.json() ).id;

		const edARes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Link ED A ${ Date.now() }`,
				start_date: '2031-01-01',
				start_time: '10:00:00',
			},
		} );
		expect( edARes.ok() ).toBeTruthy();
		eventDateA = ( await edARes.json() ).id;
		const linkARes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateA }`,
			{ headers: adminHeaders, data: { event_id: postA } }
		);
		expect( linkARes.ok() ).toBeTruthy();

		const edBRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Link ED B ${ Date.now() }`,
				start_date: '2031-02-01',
				start_time: '10:00:00',
			},
		} );
		expect( edBRes.ok() ).toBeTruthy();
		eventDateB = ( await edBRes.json() ).id;
		const linkBRes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateB }`,
			{ headers: adminHeaders, data: { event_id: postB } }
		);
		expect( linkBRes.ok() ).toBeTruthy();
	} );

	test.afterAll( async () => {
		if ( eventDateA ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateA }`,
				{ headers: adminHeaders }
			);
		}
		if ( eventDateB ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateB }`,
				{ headers: adminHeaders }
			);
		}
		if ( postA ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postA }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
		if ( postB ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postB }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
	} );

	test( 'relinking postA as secondary to eventDateB succeeds', async () => {
		const res = await api.post(
			`/wp-json/fair-events/v1/event-dates/${ eventDateB }/link-post`,
			{
				headers: adminHeaders,
				data: { post_id: postA },
			}
		);
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();

		// eventDateB keeps its own primary (postB); postA is now a secondary link.
		expect( body.event_id ).toBe( postB );
		const linkedIds = body.linked_posts.map( ( lp ) => lp.id );
		expect( linkedIds ).toContain( postA );
		expect(
			body.linked_posts.find( ( lp ) => lp.id === postA ).is_primary
		).toBe( false );
	} );

	test( "postA's old auto-created event date survives detached, not deleted", async () => {
		const res = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ eventDateA }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();

		expect( body.event_id ).toBeNull();
		expect( body.link_type ).toBe( 'none' );
	} );

	test( 'a second post can be linked to an event that already has a primary', async () => {
		// eventDateB already has postB as primary and postA as secondary from
		// the earlier test — link a brand-new third post too.
		const postCRes = await api.post( '/wp-json/wp/v2/pages', {
			headers: adminHeaders,
			data: { title: `Link Post C ${ Date.now() }`, status: 'publish' },
		} );
		expect( postCRes.ok() ).toBeTruthy();
		const postC = ( await postCRes.json() ).id;

		try {
			const res = await api.post(
				`/wp-json/fair-events/v1/event-dates/${ eventDateB }/link-post`,
				{
					headers: adminHeaders,
					data: { post_id: postC },
				}
			);
			expect( res.ok() ).toBeTruthy();
			const body = await res.json();

			expect( body.event_id ).toBe( postB );
			const linkedIds = body.linked_posts.map( ( lp ) => lp.id );
			expect( linkedIds ).toContain( postA );
			expect( linkedIds ).toContain( postC );
		} finally {
			await api.delete( `/wp-json/wp/v2/pages/${ postC }?force=true`, {
				headers: adminHeaders,
			} );
		}
	} );
} );

test.describe( 'EventDatesController — relink resolves to series, not a generated date (#1431)', () => {
	let api;
	let postA;
	let masterEventDateId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		const postARes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: {
				title: `Series Relink Post A ${ Date.now() }`,
				status: 'publish',
			},
		} );
		expect( postARes.ok() ).toBeTruthy();
		postA = ( await postARes.json() ).id;

		// A recurring series with generated children, linked to postA so
		// event_id propagates onto every generated occurrence too.
		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Series Relink ${ Date.now() }`,
				start_date: '2038-01-01',
				start_time: '10:00:00',
				end_date: '2038-01-01',
				end_time: '12:00:00',
				rrule: 'FREQ=WEEKLY;COUNT=3',
			},
		} );
		expect( edRes.ok() ).toBeTruthy();
		const master = await edRes.json();
		masterEventDateId = master.id;
		expect( master.generated_occurrences.length ).toBe( 2 );

		const linkRes = await api.post(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }/link-post`,
			{ headers: adminHeaders, data: { post_id: postA } }
		);
		expect( linkRes.ok() ).toBeTruthy();
	} );

	test.afterAll( async () => {
		if ( masterEventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
				{ headers: adminHeaders }
			);
		}
		if ( postA ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postA }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
	} );

	test( 'relinking postA to a different event clears the whole series, not just one generated date', async () => {
		// postA is linked to the series's master through several generated
		// children too; get_by_event_id() must resolve that lookup to the
		// master (not a buried generated row) so the detach below clears the
		// whole series, not just one date.
		const edBRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Series Relink Target ${ Date.now() }`,
				start_date: '2038-06-01',
				start_time: '10:00:00',
			},
		} );
		expect( edBRes.ok() ).toBeTruthy();
		const eventDateB = ( await edBRes.json() ).id;

		try {
			const relinkRes = await api.post(
				`/wp-json/fair-events/v1/event-dates/${ eventDateB }/link-post`,
				{ headers: adminHeaders, data: { post_id: postA } }
			);
			expect( relinkRes.ok() ).toBeTruthy();
			const relinkBody = await relinkRes.json();
			expect( relinkBody.event_id ).toBe( postA );

			const masterRes = await api.get(
				`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
				{ headers: adminHeaders }
			);
			expect( masterRes.ok() ).toBeTruthy();
			const masterBody = await masterRes.json();

			expect( masterBody.event_id ).toBeNull();
			expect( masterBody.link_type ).toBe( 'none' );

			// Every generated child must also have cleared, not just the master.
			for ( const occ of masterBody.generated_occurrences ) {
				const childRes = await api.get(
					`/wp-json/fair-events/v1/event-dates/${ occ.id }`,
					{ headers: adminHeaders }
				);
				expect( childRes.ok() ).toBeTruthy();
				expect( ( await childRes.json() ).event_id ).toBeNull();
			}

			// postA now resolves only to eventDateB, never to the old series.
			const listRes = await api.get(
				`/wp-json/fair-events/v1/event-dates?event_id=${ postA }`,
				{ headers: adminHeaders }
			);
			expect( listRes.ok() ).toBeTruthy();
			const listBody = await listRes.json();
			expect( listBody.map( ( item ) => item.id ) ).toEqual( [
				eventDateB,
			] );
		} finally {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateB }`,
				{ headers: adminHeaders }
			);
		}
	} );
} );

test.describe( 'EventDatesController — create_item with categories + rrule (quick add)', () => {
	let api;
	let categoryId;
	let masterEventDateId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		const catRes = await api.post( '/wp-json/wp/v2/categories', {
			headers: adminHeaders,
			data: { name: `Quick Add Cat ${ Date.now() }` },
		} );
		expect( catRes.ok() ).toBeTruthy();
		categoryId = ( await catRes.json() ).id;
	} );

	test.afterEach( async () => {
		if ( masterEventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
				{ headers: adminHeaders }
			);
			masterEventDateId = null;
		}
	} );

	test.afterAll( async () => {
		if ( categoryId ) {
			await api.delete(
				`/wp-json/wp/v2/categories/${ categoryId }?force=true`,
				{ headers: adminHeaders }
			);
		}
	} );

	test( 'a standalone create with categories + rrule generates occurrences that all carry the categories', async () => {
		const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Quick add ${ Date.now() }`,
				start_date: '2036-01-01',
				start_time: '10:00:00',
				end_date: '2036-01-01',
				end_time: '12:00:00',
				link_type: 'none',
				categories: [ categoryId ],
				rrule: 'FREQ=WEEKLY;COUNT=3',
			},
		} );
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();
		masterEventDateId = body.id;

		expect( body.occurrence_type ).toBe( 'master' );
		expect( body.rrule ).toBe( 'FREQ=WEEKLY;COUNT=3' );
		expect( body.generated_occurrences.length ).toBe( 2 );
		expect( body.categories.map( ( c ) => c.id ) ).toContain( categoryId );

		for ( const occ of body.generated_occurrences ) {
			const occRes = await api.get(
				`/wp-json/fair-events/v1/event-dates/${ occ.id }`,
				{ headers: adminHeaders }
			);
			expect( occRes.ok() ).toBeTruthy();
			const occBody = await occRes.json();
			expect( occBody.categories.map( ( c ) => c.id ) ).toContain(
				categoryId
			);
		}
	} );
} );

test.describe( 'EventDatesController — recurrence reconciliation', () => {
	let api;
	let masterEventDateId;
	let eventPostId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterEach( async () => {
		if ( masterEventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
				{ headers: adminHeaders }
			);
			masterEventDateId = null;
		}
		if ( eventPostId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ eventPostId }?force=true`,
				{ headers: adminHeaders }
			);
			eventPostId = null;
		}
	} );

	async function createRecurringEvent(
		api,
		rrule,
		start = '2035-03-01 10:00:00'
	) {
		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: {
				title: `Recurrence test ${ Date.now() }`,
				status: 'publish',
			},
		} );
		expect( postRes.ok() ).toBeTruthy();
		eventPostId = ( await postRes.json() ).id;

		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Recurrence test ${ Date.now() }`,
				...timingFields(
					start,
					start.replace( '10:00:00', '12:00:00' )
				),
				rrule,
			},
		} );
		expect( edRes.ok() ).toBeTruthy();
		const edBody = await edRes.json();
		masterEventDateId = edBody.id;
		return edBody;
	}

	async function getMaster( api, masterId ) {
		const res = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ masterId }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return await res.json();
	}

	test( 'time-of-day shift preserves occurrence IDs', async ( {
		request: req,
	} ) => {
		const localApi = req;
		await createRecurringEvent( localApi, 'FREQ=WEEKLY;COUNT=3' );

		const before = await getMaster( localApi, masterEventDateId );
		expect( before.generated_occurrences.length ).toBe( 2 );
		const idsBefore = [
			before.id,
			...before.generated_occurrences.map( ( o ) => o.id ),
		].sort();

		const putRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{
				headers: adminHeaders,
				data: {
					start_date: '2035-03-01',
					start_time: '11:00:00',
					end_date: '2035-03-01',
					end_time: '13:00:00',
				},
			}
		);
		expect( putRes.ok() ).toBeTruthy();

		const after = await getMaster( localApi, masterEventDateId );
		const idsAfter = [
			after.id,
			...after.generated_occurrences.map( ( o ) => o.id ),
		].sort();

		expect( idsAfter ).toEqual( idsBefore );

		const starts = after.generated_occurrences.map( ( o ) => startOf( o ) );
		expect( starts.every( ( s ) => s.includes( '11:00:00' ) ) ).toBe(
			true
		);
	} );

	test( 'new and regenerated occurrences always have supported statuses', async ( {
		request: req,
	} ) => {
		const localApi = req;
		const created = await createRecurringEvent(
			localApi,
			'FREQ=WEEKLY;COUNT=3'
		);
		expect(
			created.generated_occurrences.every(
				( occurrence ) => occurrence.status === 'active'
			)
		).toBe( true );

		const extendRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{
				headers: adminHeaders,
				data: { rrule: 'FREQ=WEEKLY;COUNT=5' },
			}
		);
		expect( extendRes.ok() ).toBeTruthy();
		const extended = await getMaster( localApi, masterEventDateId );
		expect(
			extended.generated_occurrences.every( ( occurrence ) =>
				[ 'active', 'cancelled' ].includes( occurrence.status )
			)
		).toBe( true );
	} );

	test( 'shortening RRULE soft-cancels removed occurrences instead of deleting them', async ( {
		request: req,
	} ) => {
		const localApi = req;
		await createRecurringEvent( localApi, 'FREQ=WEEKLY;COUNT=4' );

		const before = await getMaster( localApi, masterEventDateId );
		expect( before.generated_occurrences.length ).toBe( 3 );
		const keptIds = before.generated_occurrences
			.slice( 0, 1 )
			.map( ( o ) => o.id );
		const cancelledIds = before.generated_occurrences
			.slice( 1 )
			.map( ( o ) => o.id );

		const putRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{
				headers: adminHeaders,
				data: { rrule: 'FREQ=WEEKLY;COUNT=2' },
			}
		);
		expect( putRes.ok() ).toBeTruthy();

		const after = await getMaster( localApi, masterEventDateId );
		// Ids survive — soft-cancelled, not deleted.
		const idsAfter = after.generated_occurrences.map( ( o ) => o.id );
		keptIds.forEach( ( id ) => expect( idsAfter ).toContain( id ) );
		cancelledIds.forEach( ( id ) => expect( idsAfter ).toContain( id ) );

		const byId = Object.fromEntries(
			after.generated_occurrences.map( ( o ) => [ o.id, o ] )
		);
		keptIds.forEach( ( id ) =>
			expect( byId[ id ].status ).toBe( 'active' )
		);
		cancelledIds.forEach( ( id ) =>
			expect( byId[ id ].status ).toBe( 'cancelled' )
		);
		cancelledIds.forEach( ( id ) =>
			expect( after.cancelled_dates.length ).toBeGreaterThan( 0 )
		);
	} );

	test( 'database upgrade repairs invalid generated rows in place and republishes them', async ( {
		request: req,
	} ) => {
		const localApi = req;
		const created = await createRecurringEvent(
			localApi,
			'FREQ=WEEKLY;COUNT=4'
		);
		const linkRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{ headers: adminHeaders, data: { event_id: eventPostId } }
		);
		expect( linkRes.ok() ).toBeTruthy();

		const invalidOccurrence = created.generated_occurrences[ 0 ];
		const cancelledOccurrence = created.generated_occurrences[ 1 ];
		const cancelledDate = cancelledOccurrence.start_date;
		const cancelRes = await localApi.post(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }/toggle-exdate`,
			{ headers: adminHeaders, data: { date: cancelledDate } }
		);
		expect( cancelRes.ok() ).toBeTruthy();

		const repairRes = await localApi.put(
			'/wp-json/fair-e2e/v1/repair-recurrence-status',
			{
				headers: adminHeaders,
				data: {
					invalid_id: invalidOccurrence.id,
					cancelled_id: cancelledOccurrence.id,
				},
			}
		);
		expect( repairRes.ok(), await repairRes.text() ).toBeTruthy();
		const repair = await repairRes.json();
		expect( repair.invalid_id ).toBe( invalidOccurrence.id );
		expect( repair.invalid_status ).toBe( 'active' );
		expect( repair.cancelled_id ).toBe( cancelledOccurrence.id );
		expect( repair.cancelled_status ).toBe( 'cancelled' );

		const adminRes = await localApi.get(
			`/wp-json/fair-events/v1/event-dates?event_id=${ eventPostId }`,
			{ headers: adminHeaders }
		);
		expect( adminRes.ok() ).toBeTruthy();
		const adminDates = await adminRes.json();
		const adminById = Object.fromEntries(
			adminDates.map( ( eventDate ) => [ eventDate.id, eventDate ] )
		);
		expect( adminById[ invalidOccurrence.id ].status ).toBe( 'active' );
		expect( adminById[ cancelledOccurrence.id ].status ).toBe(
			'cancelled'
		);
		const feedRes = await localApi.get(
			'/wp-json/fair-events/v1/events?start_date=2035-03-01&end_date=2035-03-31&per_page=500'
		);
		expect( feedRes.ok() ).toBeTruthy();
		const feed = await feedRes.json();
		expect( feed.events.map( ( event ) => event.event_date_id ) ).toContain(
			invalidOccurrence.id
		);
		expect(
			feed.events.map( ( event ) => event.event_date_id )
		).not.toContain( cancelledOccurrence.id );
	} );

	test( 'master time-of-day edit propagates to generated children', async ( {
		request: req,
	} ) => {
		const localApi = req;
		await createRecurringEvent( localApi, 'FREQ=WEEKLY;COUNT=3' );

		const putRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{
				headers: adminHeaders,
				data: {
					start_date: '2035-03-01',
					start_time: '14:00:00',
					end_date: '2035-03-01',
					end_time: '16:00:00',
				},
			}
		);
		expect( putRes.ok() ).toBeTruthy();

		const after = await getMaster( localApi, masterEventDateId );
		expect( after.generated_occurrences.length ).toBe( 2 );

		const starts = after.generated_occurrences.map( ( o ) => startOf( o ) );
		expect( starts.every( ( s ) => s.includes( '14:00:00' ) ) ).toBe(
			true
		);
	} );
} );

test.describe( 'EventDatesController — ending a series', () => {
	let api;
	let masterEventDateId;
	let eventPostId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterEach( async () => {
		if ( masterEventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
				{ headers: adminHeaders }
			);
			masterEventDateId = null;
		}
		if ( eventPostId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ eventPostId }?force=true`,
				{ headers: adminHeaders }
			);
			eventPostId = null;
		}
	} );

	async function createRecurringEvent(
		api,
		rrule,
		start = '2035-04-01 10:00:00'
	) {
		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: {
				title: `End series test ${ Date.now() }`,
				status: 'publish',
			},
		} );
		expect( postRes.ok() ).toBeTruthy();
		eventPostId = ( await postRes.json() ).id;

		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `End series test ${ Date.now() }`,
				...timingFields(
					start,
					start.replace( '10:00:00', '12:00:00' )
				),
				rrule,
			},
		} );
		expect( edRes.ok() ).toBeTruthy();
		const edBody = await edRes.json();
		masterEventDateId = edBody.id;
		return edBody;
	}

	async function getMaster( api, masterId ) {
		const res = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ masterId }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return await res.json();
	}

	test( 'PUT rrule: "" clears the series and removes generated occurrences', async ( {
		request: req,
	} ) => {
		const localApi = req;
		const master = await createRecurringEvent(
			localApi,
			'FREQ=WEEKLY;COUNT=3'
		);
		expect( master.generated_occurrences.length ).toBe( 2 );

		const putRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{ headers: adminHeaders, data: { rrule: '' } }
		);
		expect( putRes.ok() ).toBeTruthy();

		const after = await getMaster( localApi, masterEventDateId );
		expect( after.rrule ).toBeNull();
		expect( after.occurrence_type ).toBe( 'single' );
		expect( after.recurrence_mode ).toBe( 'none' );
		expect( after.generated_occurrences ?? [] ).toHaveLength( 0 );
	} );

	test( 'PUT rrule: "" ends a series linked to an event page and keeps its first date', async ( {
		request: req,
	} ) => {
		const localApi = req;
		const master = await createRecurringEvent(
			localApi,
			'FREQ=WEEKLY;COUNT=3'
		);
		const linkRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{ headers: adminHeaders, data: { event_id: eventPostId } }
		);
		expect( linkRes.ok() ).toBeTruthy();
		const removedId = master.generated_occurrences[ 0 ].id;

		const putRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{ headers: adminHeaders, data: { rrule: '' } }
		);
		expect( putRes.ok() ).toBeTruthy();
		const body = await putRes.json();
		expect( body.rrule ).toBeNull();
		expect( body.recurrence_mode ).toBe( 'none' );

		const after = await getMaster( localApi, masterEventDateId );
		expect( after.event_id ).toBe( eventPostId );
		expect( startOf( after ) ).toBe( startOf( master ) );
		expect( after.occurrence_type ).toBe( 'single' );
		expect( after.generated_occurrences ?? [] ).toHaveLength( 0 );

		const removedRes = await localApi.get(
			`/wp-json/fair-events/v1/event-dates/${ removedId }`,
			{ headers: adminHeaders }
		);
		expect( removedRes.status() ).toBe( 404 );
	} );

	test( 'PUT rrule: "" ends an irregular series and keeps its first date', async ( {
		request: req,
	} ) => {
		const localApi = req;
		const edRes = await localApi.post(
			'/wp-json/fair-events/v1/event-dates',
			{
				headers: adminHeaders,
				data: {
					title: `End irregular series test ${ Date.now() }`,
					start_date: '2035-04-01',
					start_time: '10:00:00',
					end_date: '2035-04-01',
					end_time: '12:00:00',
				},
			}
		);
		expect( edRes.ok() ).toBeTruthy();
		masterEventDateId = ( await edRes.json() ).id;

		const manualRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{
				headers: adminHeaders,
				data: {
					recurrence_mode: 'manual',
					manual_dates: [ '2035-04-01', '2035-04-05', '2035-04-19' ],
				},
			}
		);
		expect( manualRes.ok() ).toBeTruthy();
		const manual = await getMaster( localApi, masterEventDateId );
		expect( manual.recurrence_mode ).toBe( 'manual' );
		expect( manual.generated_occurrences.length ).toBe( 2 );

		const putRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{ headers: adminHeaders, data: { rrule: '' } }
		);
		expect( putRes.ok() ).toBeTruthy();

		const after = await getMaster( localApi, masterEventDateId );
		expect( after.recurrence_mode ).toBe( 'none' );
		expect( after.occurrence_type ).toBe( 'single' );
		expect( startOf( after ) ).toBe( startOf( manual ) );
		expect( after.generated_occurrences ?? [] ).toHaveLength( 0 );
	} );

	test( 'a details PUT that omits rrule leaves an existing series intact', async ( {
		request: req,
	} ) => {
		const localApi = req;
		const master = await createRecurringEvent(
			localApi,
			'FREQ=WEEKLY;COUNT=3'
		);
		expect( master.generated_occurrences.length ).toBe( 2 );

		const putRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{
				headers: adminHeaders,
				data: { title: 'Renamed via details save' },
			}
		);
		expect( putRes.ok() ).toBeTruthy();

		const after = await getMaster( localApi, masterEventDateId );
		expect( after.rrule ).toBe( 'FREQ=WEEKLY;COUNT=3' );
		expect( after.occurrence_type ).toBe( 'master' );
		expect( after.generated_occurrences.length ).toBe( 2 );
	} );
} );

test.describe( 'EventDatesController — cancel/restore via toggle-exdate', () => {
	let api;
	let masterEventDateId;
	let eventPostId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterEach( async () => {
		if ( masterEventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
				{ headers: adminHeaders }
			);
			masterEventDateId = null;
		}
		if ( eventPostId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ eventPostId }?force=true`,
				{ headers: adminHeaders }
			);
			eventPostId = null;
		}
	} );

	test( 'cancelling a date is a reversible status flip that keeps a dependent ticket type', async ( {
		request: req,
	} ) => {
		const localApi = req;

		const postRes = await localApi.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: `Toggle test ${ Date.now() }`, status: 'publish' },
		} );
		expect( postRes.ok() ).toBeTruthy();
		eventPostId = ( await postRes.json() ).id;

		const edRes = await localApi.post(
			'/wp-json/fair-events/v1/event-dates',
			{
				headers: adminHeaders,
				data: {
					event_id: eventPostId,
					title: `Toggle series test ${ Date.now() }`,
					start_date: '2035-09-03',
					start_time: '10:00:00',
					end_date: '2035-09-03',
					end_time: '12:00:00',
					rrule: 'FREQ=WEEKLY;COUNT=3',
				},
			}
		);
		expect( edRes.ok() ).toBeTruthy();
		const master = await edRes.json();
		masterEventDateId = master.id;

		const targetOccurrence = master.generated_occurrences[ 0 ];

		// Attach a ticket type to the target occurrence to prove it survives cancellation.
		const ttRes = await localApi.post(
			`/wp-json/fair-events/v1/event-dates/${ targetOccurrence.id }/ticket-types`,
			{
				headers: adminHeaders,
				data: { name: 'General', capacity: 10, sort_order: 0 },
			}
		);
		const ticketCreated = ttRes.ok();
		if ( ! ticketCreated ) {
			test.skip();
			return;
		}

		const targetDate = targetOccurrence.start_date;

		// Cancel.
		const cancelRes = await localApi.post(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }/toggle-exdate`,
			{ headers: adminHeaders, data: { date: targetDate } }
		);
		expect( cancelRes.ok() ).toBeTruthy();
		const afterCancel = await cancelRes.json();
		const cancelledOcc = afterCancel.generated_occurrences.find(
			( o ) => o.id === targetOccurrence.id
		);
		expect( cancelledOcc.status ).toBe( 'cancelled' );
		expect( afterCancel.cancelled_dates ).toContain( targetDate );

		// The dependent ticket type must still exist — cancellation is non-destructive.
		const ttGetRes = await localApi.get(
			`/wp-json/fair-events/v1/event-dates/${ targetOccurrence.id }/ticket-types`,
			{ headers: adminHeaders }
		);
		expect( ttGetRes.ok() ).toBeTruthy();
		expect( ( await ttGetRes.json() ).length ).toBeGreaterThan( 0 );

		// Restore.
		const restoreRes = await localApi.post(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }/toggle-exdate`,
			{ headers: adminHeaders, data: { date: targetDate } }
		);
		expect( restoreRes.ok() ).toBeTruthy();
		const afterRestore = await restoreRes.json();
		const restoredOcc = afterRestore.generated_occurrences.find(
			( o ) => o.id === targetOccurrence.id
		);
		expect( restoredOcc.status ).toBe( 'active' );
		expect( afterRestore.cancelled_dates ).not.toContain( targetDate );
	} );
} );

test.describe( 'EventDatesController — impact classification (PR 2)', () => {
	let api;
	let masterEventDateId;
	let eventPostId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterEach( async () => {
		if ( masterEventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
				{ headers: adminHeaders }
			);
			masterEventDateId = null;
		}
		if ( eventPostId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ eventPostId }?force=true`,
				{ headers: adminHeaders }
			);
			eventPostId = null;
		}
	} );

	async function createRecurringEventWithTicket( api, rrule ) {
		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: `Impact test ${ Date.now() }`, status: 'publish' },
		} );
		expect( postRes.ok() ).toBeTruthy();
		eventPostId = ( await postRes.json() ).id;

		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Impact test ${ Date.now() }`,
				start_date: '2035-06-01',
				start_time: '10:00:00',
				end_date: '2035-06-01',
				end_time: '12:00:00',
				rrule,
			},
		} );
		expect( edRes.ok() ).toBeTruthy();
		const edBody = await edRes.json();
		masterEventDateId = edBody.id;

		const linkRes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{ headers: adminHeaders, data: { event_id: eventPostId } }
		);
		expect( linkRes.ok() ).toBeTruthy();

		// Get the generated occurrences and attach a ticket type to the last one.
		const occRes = await api.get(
			`/wp-json/fair-events/v1/event-dates?event_id=${ eventPostId }`,
			{ headers: adminHeaders }
		);
		expect( occRes.ok() ).toBeTruthy();
		const occurrences = await occRes.json();
		// Sort ascending and pick the last generated occurrence.
		const sorted = [ ...occurrences ].sort( ( a, b ) =>
			startOf( a ) < startOf( b ) ? -1 : 1
		);
		const lastOccurrence = sorted[ sorted.length - 1 ];

		// Create a ticket type on the last occurrence (makes it a "dependent").
		const ttRes = await api.post(
			`/wp-json/fair-events/v1/event-dates/${ lastOccurrence.id }/ticket-types`,
			{
				headers: adminHeaders,
				data: { name: 'General', capacity: 10, sort_order: 0 },
			}
		);
		// If tickets endpoint doesn't exist in this context just skip the dependent.
		const ticketCreated = ttRes.ok();

		return { occurrences: sorted, lastOccurrence, ticketCreated };
	}

	test( 'time shift returns 200 with recurrence_impact summary', async ( {
		request: req,
	} ) => {
		const localApi = req;

		const postRes = await localApi.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: {
				title: `Shift impact test ${ Date.now() }`,
				status: 'publish',
			},
		} );
		expect( postRes.ok() ).toBeTruthy();
		eventPostId = ( await postRes.json() ).id;

		const edRes = await localApi.post(
			'/wp-json/fair-events/v1/event-dates',
			{
				headers: adminHeaders,
				data: {
					event_id: eventPostId,
					title: `Shift impact test ${ Date.now() }`,
					start_date: '2035-07-01',
					start_time: '10:00:00',
					end_date: '2035-07-01',
					end_time: '12:00:00',
					rrule: 'FREQ=WEEKLY;COUNT=3',
				},
			}
		);
		expect( edRes.ok() ).toBeTruthy();
		masterEventDateId = ( await edRes.json() ).id;

		// Shift start time by one hour.
		const putRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{
				headers: adminHeaders,
				data: {
					start_date: '2035-07-01',
					start_time: '11:00:00',
					end_date: '2035-07-01',
					end_time: '13:00:00',
				},
			}
		);
		expect( putRes.ok() ).toBeTruthy();
		const body = await putRes.json();

		// Response must include a recurrence_impact summary.
		expect( body ).toHaveProperty( 'recurrence_impact' );
		const impact = body.recurrence_impact;
		expect( impact ).toHaveProperty( 'unchanged' );
		expect( impact ).toHaveProperty( 'shifted' );
		expect( impact ).toHaveProperty( 'added' );
		expect( impact ).toHaveProperty( 'removed' );
		// A pure time shift with no RRULE change: all children are shifted, none removed.
		expect( impact.removed ).toHaveLength( 0 );
		expect(
			impact.shifted.length + impact.unchanged.length
		).toBeGreaterThan( 0 );
	} );

	test( 'shortening RRULE to remove an occurrence with a ticket type soft-cancels it (non-destructive)', async ( {
		request: req,
	} ) => {
		const localApi = req;
		const { lastOccurrence, ticketCreated } =
			await createRecurringEventWithTicket(
				localApi,
				'FREQ=WEEKLY;COUNT=3'
			);

		if ( ! ticketCreated ) {
			// Ticket type endpoint unavailable in this environment — skip dependent check.
			test.skip();
			return;
		}

		// Shorten to COUNT=2 — this removes the last occurrence from the rule,
		// which now soft-cancels it instead of blocking the change.
		const putRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{
				headers: adminHeaders,
				data: { rrule: 'FREQ=WEEKLY;COUNT=2' },
			}
		);

		expect( putRes.ok() ).toBeTruthy();
		const body = await putRes.json();
		expect( body.recurrence_impact.removed.length ).toBeGreaterThan( 0 );

		// The removed occurrence still exists, cancelled — its ticket type survives.
		const masterRes = await localApi.get(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{ headers: adminHeaders }
		);
		const masterBody = await masterRes.json();
		const removedOcc = masterBody.generated_occurrences.find(
			( o ) => o.id === lastOccurrence.id
		);
		expect( removedOcc ).toBeDefined();
		expect( removedOcc.status ).toBe( 'cancelled' );

		const ttRes = await localApi.get(
			`/wp-json/fair-events/v1/event-dates/${ lastOccurrence.id }/ticket-types`,
			{ headers: adminHeaders }
		);
		expect( ttRes.ok() ).toBeTruthy();
		expect( ( await ttRes.json() ).length ).toBeGreaterThan( 0 );
	} );

	test( 'shortening RRULE to remove an occurrence without dependents returns 200', async ( {
		request: req,
	} ) => {
		test.skip(
			true,
			'Skipped pending #1406 — shortened series does not leave exactly one active occurrence'
		);
		const localApi = req;

		const postRes = await localApi.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: `Safe shorten ${ Date.now() }`, status: 'publish' },
		} );
		expect( postRes.ok() ).toBeTruthy();
		eventPostId = ( await postRes.json() ).id;

		const edRes = await localApi.post(
			'/wp-json/fair-events/v1/event-dates',
			{
				headers: adminHeaders,
				data: {
					event_id: eventPostId,
					title: `Safe shorten ${ Date.now() }`,
					start_date: '2035-08-01',
					start_time: '10:00:00',
					end_date: '2035-08-01',
					end_time: '12:00:00',
					rrule: 'FREQ=WEEKLY;COUNT=3',
				},
			}
		);
		expect( edRes.ok() ).toBeTruthy();
		masterEventDateId = ( await edRes.json() ).id;

		// Shorten to COUNT=2 — last occurrence has no dependents, so it should succeed.
		const putRes = await localApi.put(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{
				headers: adminHeaders,
				data: { rrule: 'FREQ=WEEKLY;COUNT=2' },
			}
		);
		expect( putRes.ok() ).toBeTruthy();
		const body = await putRes.json();

		expect( body ).toHaveProperty( 'recurrence_impact' );
		const impact = body.recurrence_impact;
		expect( impact.removed ).toHaveLength( 1 );
		expect( impact.removed[ 0 ].dependents ).toBe( 0 );

		// Confirm only 1 occurrence is still active (2 total including the master).
		const masterRes = await localApi.get(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
			{ headers: adminHeaders }
		);
		const masterBody = await masterRes.json();
		const active = masterBody.generated_occurrences.filter(
			( o ) => o.status === 'active'
		);
		expect( active ).toHaveLength( 1 );
	} );
} );

test.describe( 'EventDatesController — title validation', () => {
	let api;
	let eventDateId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterEach( async () => {
		if ( eventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{ headers: adminHeaders }
			);
			eventDateId = null;
		}
	} );

	test( 'rejects create with an empty title', async () => {
		const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: '',
				start_date: '2030-01-01',
				start_time: '10:00:00',
				end_date: '2030-01-01',
				end_time: '12:00:00',
			},
		} );
		expect( res.status() ).toBe( 400 );
	} );

	test( 'rejects create with a whitespace-only title', async () => {
		const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: '   ',
				start_date: '2030-01-01',
				start_time: '10:00:00',
				end_date: '2030-01-01',
				end_time: '12:00:00',
			},
		} );
		expect( res.status() ).toBe( 400 );
	} );

	test( 'rejects update that clears the title', async () => {
		const createRes = await api.post(
			'/wp-json/fair-events/v1/event-dates',
			{
				headers: adminHeaders,
				data: {
					title: `Title Validation ${ Date.now() }`,
					start_date: '2030-01-01',
					start_time: '10:00:00',
					end_date: '2030-01-01',
					end_time: '12:00:00',
				},
			}
		);
		expect( createRes.ok() ).toBeTruthy();
		eventDateId = ( await createRes.json() ).id;

		const updateRes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{
				headers: adminHeaders,
				data: { title: '   ' },
			}
		);
		expect( updateRes.status() ).toBe( 400 );
	} );
} );

test.describe( 'EventDatesController — attendance mode + joining link', () => {
	let api;
	let eventDateId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterEach( async () => {
		if ( eventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{ headers: adminHeaders }
			);
			eventDateId = null;
		}
	} );

	test( 'a created event date defaults to in_person with no joining link', async () => {
		const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Attendance Mode Default ${ Date.now() }`,
				start_date: '2030-01-01',
				start_time: '10:00:00',
				end_date: '2030-01-01',
				end_time: '12:00:00',
			},
		} );
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();
		eventDateId = body.id;

		expect( body.attendance_mode ).toBe( 'in_person' );
		expect( body.joining_link ).toBeNull();
	} );

	test( 'persists and reads back attendance_mode + joining_link on create', async () => {
		const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Online Event ${ Date.now() }`,
				start_date: '2030-01-01',
				start_time: '10:00:00',
				end_date: '2030-01-01',
				end_time: '12:00:00',
				attendance_mode: 'online',
				joining_link: 'https://example.com/meet',
			},
		} );
		expect( res.ok() ).toBeTruthy();
		const body = await res.json();
		eventDateId = body.id;

		expect( body.attendance_mode ).toBe( 'online' );
		expect( body.joining_link ).toBe( 'https://example.com/meet' );
	} );

	test( 'persists and reads back attendance_mode + joining_link on update', async () => {
		const createRes = await api.post(
			'/wp-json/fair-events/v1/event-dates',
			{
				headers: adminHeaders,
				data: {
					title: `Hybrid Event Update ${ Date.now() }`,
					start_date: '2030-01-01',
					start_time: '10:00:00',
					end_date: '2030-01-01',
					end_time: '12:00:00',
				},
			}
		);
		expect( createRes.ok() ).toBeTruthy();
		eventDateId = ( await createRes.json() ).id;

		const updateRes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{
				headers: adminHeaders,
				data: {
					attendance_mode: 'hybrid',
					joining_link: 'https://example.com/hybrid-meet',
				},
			}
		);
		expect( updateRes.ok() ).toBeTruthy();
		const body = await updateRes.json();

		expect( body.attendance_mode ).toBe( 'hybrid' );
		expect( body.joining_link ).toBe( 'https://example.com/hybrid-meet' );
	} );

	test( 'rejects create with an invalid joining_link URL', async () => {
		const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Invalid Joining Link ${ Date.now() }`,
				start_date: '2030-01-01',
				start_time: '10:00:00',
				end_date: '2030-01-01',
				end_time: '12:00:00',
				attendance_mode: 'online',
				joining_link: 'not-a-url',
			},
		} );
		expect( res.status() ).toBe( 400 );
	} );

	test( 'rejects create with an out-of-enum attendance_mode', async () => {
		const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Invalid Attendance Mode ${ Date.now() }`,
				start_date: '2030-01-01',
				start_time: '10:00:00',
				end_date: '2030-01-01',
				end_time: '12:00:00',
				attendance_mode: 'not-a-mode',
			},
		} );
		expect( res.status() ).toBe( 400 );
	} );

	test( 'a generated occurrence inherits attendance_mode + joining_link from its series master', async () => {
		const createRes = await api.post(
			'/wp-json/fair-events/v1/event-dates',
			{
				headers: adminHeaders,
				data: {
					title: `Series Inheritance ${ Date.now() }`,
					start_date: '2030-02-03',
					start_time: '10:00:00',
					end_date: '2030-02-03',
					end_time: '12:00:00',
					attendance_mode: 'online',
					joining_link: 'https://example.com/series-meet',
					rrule: 'FREQ=WEEKLY;COUNT=3',
				},
			}
		);
		expect( createRes.ok() ).toBeTruthy();
		const master = await createRes.json();
		eventDateId = master.id;

		expect( master.generated_occurrences?.length ).toBeGreaterThan( 0 );
		const occurrenceId = master.generated_occurrences[ 0 ].id;

		const occurrenceRes = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ occurrenceId }`,
			{ headers: adminHeaders }
		);
		expect( occurrenceRes.ok() ).toBeTruthy();
		const occurrence = await occurrenceRes.json();

		expect( occurrence.attendance_mode ).toBe( 'online' );
		expect( occurrence.joining_link ).toBe(
			'https://example.com/series-meet'
		);
	} );
} );

test.describe( 'EventDatesController — event_id propagation to generated children', () => {
	let api;
	let masterEventDateId;
	let postId;

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterEach( async () => {
		if ( masterEventDateId ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }`,
				{ headers: adminHeaders }
			);
			masterEventDateId = null;
		}
		if ( postId ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{
					headers: adminHeaders,
				}
			);
			postId = null;
		}
	} );

	test( 'create-post propagates the new post to already-generated occurrences', async () => {
		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Create-post propagation ${ Date.now() }`,
				start_date: '2037-01-01',
				start_time: '10:00:00',
				end_date: '2037-01-01',
				end_time: '12:00:00',
				rrule: 'FREQ=WEEKLY;COUNT=3',
			},
		} );
		expect( edRes.ok() ).toBeTruthy();
		const master = await edRes.json();
		masterEventDateId = master.id;
		expect( master.generated_occurrences.length ).toBe( 2 );

		const createPostRes = await api.post(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }/create-post`,
			{ headers: adminHeaders, data: {} }
		);
		expect( createPostRes.ok() ).toBeTruthy();
		postId = ( await createPostRes.json() ).post_id;

		const listRes = await api.get(
			`/wp-json/fair-events/v1/event-dates?event_id=${ postId }`,
			{ headers: adminHeaders }
		);
		expect( listRes.ok() ).toBeTruthy();
		const items = await listRes.json();
		expect( items.length ).toBe( 3 );
		expect( items.every( ( item ) => item.event_id === postId ) ).toBe(
			true
		);
	} );

	test( 'link-post propagates an existing post to already-generated occurrences', async () => {
		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: {
				title: `Link-post propagation ${ Date.now() }`,
				status: 'publish',
			},
		} );
		expect( postRes.ok() ).toBeTruthy();
		postId = ( await postRes.json() ).id;

		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Link-post propagation ${ Date.now() }`,
				start_date: '2037-02-01',
				start_time: '10:00:00',
				end_date: '2037-02-01',
				end_time: '12:00:00',
				rrule: 'FREQ=WEEKLY;COUNT=3',
			},
		} );
		expect( edRes.ok() ).toBeTruthy();
		const master = await edRes.json();
		masterEventDateId = master.id;
		expect( master.generated_occurrences.length ).toBe( 2 );

		const linkRes = await api.post(
			`/wp-json/fair-events/v1/event-dates/${ masterEventDateId }/link-post`,
			{ headers: adminHeaders, data: { post_id: postId } }
		);
		expect( linkRes.ok() ).toBeTruthy();

		const listRes = await api.get(
			`/wp-json/fair-events/v1/event-dates?event_id=${ postId }`,
			{ headers: adminHeaders }
		);
		expect( listRes.ok() ).toBeTruthy();
		const items = await listRes.json();
		expect( items.length ).toBe( 3 );
		expect( items.every( ( item ) => item.event_id === postId ) ).toBe(
			true
		);
	} );
} );

test.describe( 'EventDatesController — no empty event on page creation (#1830)', () => {
	let api;
	let categoryId;
	const eventDateIds = [];
	const postIds = [];

	// Every row, including undated and unlinked ones, so a stray empty event
	// cannot escape the assertion.
	const countAllEvents = async () => {
		let total = 0;
		for ( const occurrenceType of [ 'single', 'master', 'generated' ] ) {
			const res = await api.get(
				`/wp-json/fair-events/v1/event-dates/all?per_page=1&occurrence_type=${ occurrenceType }`,
				{ headers: adminHeaders }
			);
			expect( res.ok() ).toBeTruthy();
			total += Number( res.headers()[ 'x-wp-total' ] );
		}
		return total;
	};

	const eventDatesForPost = async ( postId ) => {
		const res = await api.get(
			`/wp-json/fair-events/v1/event-dates?event_id=${ postId }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return res.json();
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );

		const catRes = await api.post( '/wp-json/wp/v2/categories', {
			headers: adminHeaders,
			data: { name: `Page Creation Cat ${ Date.now() }` },
		} );
		expect( catRes.ok() ).toBeTruthy();
		categoryId = ( await catRes.json() ).id;
	} );

	test.afterAll( async () => {
		for ( const eventDateId of [ ...new Set( eventDateIds ) ] ) {
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
				{ headers: adminHeaders }
			);
		}
		for ( const postId of postIds ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{ headers: adminHeaders }
			);
		}
		if ( categoryId ) {
			await api.delete(
				`/wp-json/wp/v2/categories/${ categoryId }?force=true`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
	} );

	test( 'creating a page for an existing event creates no other event', async () => {
		const title = `Existing event ${ Date.now() }`;
		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title,
				start_date: '2038-03-01',
				start_time: '10:00:00',
				end_date: '2038-03-01',
				end_time: '12:00:00',
				link_type: 'none',
				categories: [ categoryId ],
			},
		} );
		expect( edRes.ok() ).toBeTruthy();
		const eventDateId = ( await edRes.json() ).id;
		eventDateIds.push( eventDateId );

		const before = await countAllEvents();

		const createPostRes = await api.post(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/create-post`,
			{ headers: adminHeaders, data: {} }
		);
		expect( createPostRes.status() ).toBe( 201 );
		const postId = ( await createPostRes.json() ).post_id;
		postIds.push( postId );

		expect( await countAllEvents() ).toBe( before );

		const linked = await eventDatesForPost( postId );
		expect( linked.map( ( item ) => item.id ) ).toEqual( [ eventDateId ] );

		const eventRes = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{ headers: adminHeaders }
		);
		expect( eventRes.ok() ).toBeTruthy();
		const event = await eventRes.json();
		expect( event.event_id ).toBe( postId );
		expect( event.title ).toBe( title );
		expect( startOf( event ) ).toBe( '2038-03-01 10:00:00' );
		expect( endOf( event ) ).toBe( '2038-03-01 12:00:00' );
		expect( event.categories.map( ( c ) => c.id ) ).toContain( categoryId );
	} );

	test( 'a new event page still gets exactly one event afterwards', async () => {
		const before = await countAllEvents();

		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title: `Standalone page ${ Date.now() }`, status: 'draft' },
		} );
		expect( postRes.ok() ).toBeTruthy();
		const postId = ( await postRes.json() ).id;
		postIds.push( postId );

		expect( await countAllEvents() ).toBe( before + 1 );
		const linked = await eventDatesForPost( postId );
		expect( linked.length ).toBe( 1 );
		expect( linked[ 0 ].event_id ).toBe( postId );
		eventDateIds.push( linked[ 0 ].id );

		const updateRes = await api.post(
			`/wp-json/wp/v2/fair_event/${ postId }`,
			{
				headers: adminHeaders,
				data: { title: `Standalone page updated ${ Date.now() }` },
			}
		);
		expect( updateRes.ok() ).toBeTruthy();
		expect( await countAllEvents() ).toBe( before + 1 );
	} );
} );

test.describe( 'EventDatesController — excluded dates of a regular series (#1749)', () => {
	let api;
	const eventDateIds = [];
	const postIds = [];
	let subscriberId;
	let subscriberHeaders;

	const url = ( id ) => `/wp-json/fair-events/v1/event-dates/${ id }`;
	const put = ( id, data, headers = adminHeaders ) =>
		api.put( url( id ), { headers, data } );
	const read = async ( id ) =>
		( await api.get( url( id ), { headers: adminHeaders } ) ).json();
	// Generated rows as { 'Y-m-d': { id, status } }.
	const rowsByDate = ( body ) =>
		Object.fromEntries(
			body.generated_occurrences.map( ( occ ) => [
				occ.start_date,
				{ id: occ.id, status: occ.status },
			] )
		);

	// A single date on Thursday 2035-03-01; weekly dates follow on 03-08, 03-15…
	const createSingle = async ( extra = {} ) => {
		const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Excluded dates ${ Date.now() }`,
				start_date: '2035-03-01',
				start_time: '10:00:00',
				end_date: '2035-03-01',
				end_time: '12:00:00',
				...extra,
			},
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		const body = await res.json();
		eventDateIds.push( body.id );
		return body;
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		const userLogin = `excluded-dates-${ Date.now() }`;
		const userResponse = await api.post( '/wp-json/wp/v2/users', {
			headers: adminHeaders,
			data: {
				username: userLogin,
				email: `${ userLogin }@example.com`,
				password: 'Test-password-1749!',
				roles: [ 'subscriber' ],
			},
		} );
		expect( userResponse.ok() ).toBeTruthy();
		subscriberId = ( await userResponse.json() ).id;
		subscriberHeaders = {
			Authorization:
				'Basic ' +
				Buffer.from( `${ userLogin }:Test-password-1749!` ).toString(
					'base64'
				),
		};
	} );

	test.afterAll( async () => {
		for ( const id of eventDateIds ) {
			await api.delete( url( id ), { headers: adminHeaders } );
		}
		for ( const postId of postIds ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
		if ( subscriberId ) {
			await api.delete(
				`/wp-json/wp/v2/users/${ subscriberId }?force=true&reassign=1`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
	} );

	test( 'creating a series with excluded dates saves them as cancelled dates without extending the schedule', async () => {
		const single = await createSingle();

		const res = await put( single.id, {
			rrule: 'FREQ=WEEKLY;COUNT=10',
			excluded_dates: [ '2035-03-15', '2035-03-29' ],
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		const body = await res.json();

		expect( body.rrule ).toBe( 'FREQ=WEEKLY;COUNT=10' );
		expect( body.cancelled_dates.sort() ).toEqual( [
			'2035-03-15',
			'2035-03-29',
		] );

		// Ten weekly dates end on 2035-05-03, excluded or not: nine rows after
		// the original date, none on 05-10.
		const rows = rowsByDate( body );
		const dates = Object.keys( rows ).sort();
		expect( dates ).toHaveLength( 9 );
		expect( dates[ dates.length - 1 ] ).toBe( '2035-05-03' );
		expect( rows[ '2035-03-15' ].status ).toBe( 'cancelled' );
		expect( rows[ '2035-03-29' ].status ).toBe( 'cancelled' );
		expect(
			dates.filter( ( date ) => rows[ date ].status === 'active' )
		).toHaveLength( 7 );

		// Reopening reads the same state back.
		expect( rowsByDate( await read( single.id ) ) ).toEqual( rows );
	} );

	test( 'repeating, changing and clearing the exclusions keeps every occurrence id', async () => {
		const single = await createSingle();
		const first = rowsByDate(
			await (
				await put( single.id, {
					rrule: 'FREQ=WEEKLY;COUNT=4',
					excluded_dates: [ '2035-03-08' ],
				} )
			).json()
		);

		// Same selection again: nothing changes, nothing is reported.
		const repeat = await (
			await put( single.id, {
				rrule: 'FREQ=WEEKLY;COUNT=4',
				excluded_dates: [ '2035-03-08' ],
			} )
		).json();
		expect( rowsByDate( repeat ) ).toEqual( first );
		expect( repeat.recurrence_impact.removed ).toEqual( [] );
		expect( repeat.recurrence_impact.added ).toEqual( [] );

		// Exclusions sent on their own apply to the stored schedule.
		const swapped = await (
			await put( single.id, { excluded_dates: [ '2035-03-22' ] } )
		).json();
		expect( swapped.rrule ).toBe( 'FREQ=WEEKLY;COUNT=4' );
		expect( swapped.cancelled_dates ).toEqual( [ '2035-03-22' ] );
		expect( swapped.recurrence_impact.removed ).toHaveLength( 1 );
		expect( swapped.recurrence_impact.added ).toHaveLength( 1 );

		// An empty list restores every date of the schedule.
		const restored = await (
			await put( single.id, {
				rrule: 'FREQ=WEEKLY;COUNT=4',
				excluded_dates: [],
			} )
		).json();
		expect( restored.cancelled_dates ).toEqual( [] );
		const restoredRows = rowsByDate( restored );
		for ( const date of Object.keys( first ) ) {
			expect( restoredRows[ date ] ).toEqual( {
				id: first[ date ].id,
				status: 'active',
			} );
		}
	} );

	test( 'a request that omits excluded_dates keeps restoring every scheduled date', async () => {
		const single = await createSingle();
		await put( single.id, {
			rrule: 'FREQ=WEEKLY;COUNT=3',
			excluded_dates: [ '2035-03-08' ],
		} );

		const body = await (
			await put( single.id, { rrule: 'FREQ=WEEKLY;COUNT=3' } )
		).json();
		expect( body.cancelled_dates ).toEqual( [] );
	} );

	test( 'excluding a date with a ticket type keeps the occurrence and reports it', async () => {
		const series = await createSingle( { rrule: 'FREQ=WEEKLY;COUNT=3' } );
		const target = rowsByDate( series )[ '2035-03-08' ];

		const ticket = await api.put( `${ url( target.id ) }/tickets`, {
			headers: adminHeaders,
			data: { ticket_types: [ { name: 'General', capacity: 10 } ] },
		} );
		expect( ticket.ok(), await ticket.text() ).toBeTruthy();

		const excluded = await (
			await put( series.id, {
				rrule: 'FREQ=WEEKLY;COUNT=3',
				excluded_dates: [ '2035-03-08' ],
			} )
		).json();
		expect( rowsByDate( excluded )[ '2035-03-08' ] ).toEqual( {
			id: target.id,
			status: 'cancelled',
		} );
		expect( excluded.recurrence_impact.removed ).toHaveLength( 1 );
		expect( excluded.recurrence_impact.removed[ 0 ].id ).toBe( target.id );
		expect(
			excluded.recurrence_impact.removed[ 0 ].dependents
		).toBeGreaterThan( 0 );

		const tickets = await api.get( `${ url( target.id ) }/tickets`, {
			headers: adminHeaders,
		} );
		expect( ( await tickets.json() ).ticket_types ).toHaveLength( 1 );

		const restored = await (
			await put( series.id, {
				rrule: 'FREQ=WEEKLY;COUNT=3',
				excluded_dates: [],
			} )
		).json();
		expect( rowsByDate( restored )[ '2035-03-08' ] ).toEqual( {
			id: target.id,
			status: 'active',
		} );
		expect( restored.recurrence_impact.added ).toHaveLength( 1 );
	} );

	test( 'works the same for a series linked to an event post', async () => {
		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: {
				title: `Excluded dates ${ Date.now() }`,
				status: 'publish',
			},
		} );
		expect( postRes.ok() ).toBeTruthy();
		const postId = ( await postRes.json() ).id;
		postIds.push( postId );

		const single = await createSingle();
		expect(
			( await put( single.id, { event_id: postId } ) ).ok()
		).toBeTruthy();

		const res = await put( single.id, {
			rrule: 'FREQ=WEEKLY;UNTIL=20350322',
			excluded_dates: [ '2035-03-15' ],
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		const body = await res.json();

		// UNTIL is a fixed limit too: 03-08, 03-15 and 03-22 only.
		const rows = rowsByDate( body );
		expect( Object.keys( rows ).sort() ).toEqual( [
			'2035-03-08',
			'2035-03-15',
			'2035-03-22',
		] );
		expect( body.cancelled_dates ).toEqual( [ '2035-03-15' ] );

		// The public list of the post's dates leaves the excluded one out.
		const listed = await (
			await api.get(
				`/wp-json/fair-events/v1/event-dates?event_id=${ postId }`,
				{ headers: adminHeaders }
			)
		).json();
		const listedById = Object.fromEntries(
			listed.map( ( row ) => [ row.id, row.status ] )
		);
		expect( listedById[ rows[ '2035-03-15' ].id ] ?? 'cancelled' ).toBe(
			'cancelled'
		);
		expect( listedById[ rows[ '2035-03-08' ].id ] ).toBe( 'active' );

		const restored = await (
			await put( single.id, { excluded_dates: [] } )
		).json();
		expect( rowsByDate( restored )[ '2035-03-15' ] ).toEqual( {
			id: rows[ '2035-03-15' ].id,
			status: 'active',
		} );
	} );

	test( 'rejects unusable exclusions before changing anything', async () => {
		const series = await createSingle( { rrule: 'FREQ=WEEKLY;COUNT=3' } );
		const before = await read( series.id );

		const cases = [
			// Not an array of real dates.
			[ { excluded_dates: 'not-a-list' }, 'rest_invalid_param' ],
			[ { excluded_dates: [ '08/03/2035' ] }, null ],
			[ { excluded_dates: [ '2035-02-30' ] }, null ],
			// The original date is always part of the series.
			[
				{ excluded_dates: [ '2035-03-01' ] },
				'rest_cannot_exclude_master',
			],
			// Not generated by the schedule: a weekday off, and one past COUNT.
			[
				{ excluded_dates: [ '2035-03-09' ] },
				'rest_excluded_date_not_in_schedule',
			],
			[
				{ excluded_dates: [ '2035-03-22' ] },
				'rest_excluded_date_not_in_schedule',
			],
			// Judged against the schedule in the same request, not the stored one.
			[
				{
					rrule: 'FREQ=WEEKLY;COUNT=2',
					excluded_dates: [ '2035-03-15' ],
				},
				'rest_excluded_date_not_in_schedule',
			],
			// No regular schedule to exclude from.
			[
				{ rrule: '', excluded_dates: [] },
				'rest_excluded_dates_not_supported',
			],
			[
				{
					recurrence_mode: 'manual',
					manual_dates: [ '2035-03-01', '2035-03-05' ],
					excluded_dates: [ '2035-03-05' ],
				},
				'rest_excluded_dates_not_supported',
			],
		];

		for ( const [ data, code ] of cases ) {
			const res = await put( series.id, {
				title: 'Must not be saved',
				...data,
			} );
			expect( res.status(), JSON.stringify( data ) ).toBe( 400 );
			if ( code ) {
				expect( ( await res.json() ).code ).toBe( code );
			}
		}

		const after = await read( series.id );
		expect( after.title ).toBe( before.title );
		expect( after.rrule ).toBe( before.rrule );
		expect( after.recurrence_mode ).toBe( 'rule' );
		expect( rowsByDate( after ) ).toEqual( rowsByDate( before ) );

		// One of a series' own dates cannot carry exclusions.
		const child = rowsByDate( before )[ '2035-03-08' ];
		const childRes = await put( child.id, { excluded_dates: [] } );
		expect( childRes.status() ).toBe( 400 );
		expect( ( await childRes.json() ).code ).toBe(
			'rest_excluded_dates_not_supported'
		);
	} );

	test( 'rejects exclusions on a hand-picked series that sends no rule', async () => {
		const single = await createSingle();
		await put( single.id, {
			recurrence_mode: 'manual',
			manual_dates: [ '2035-03-01', '2035-03-05' ],
		} );

		const res = await put( single.id, {
			excluded_dates: [ '2035-03-05' ],
		} );
		expect( res.status() ).toBe( 400 );
		expect( ( await res.json() ).code ).toBe(
			'rest_excluded_dates_not_supported'
		);
		const after = await read( single.id );
		expect( after.recurrence_mode ).toBe( 'manual' );
		expect( after.cancelled_dates ).toEqual( [] );
	} );

	test( 'requires permission to edit events', async () => {
		const series = await createSingle( { rrule: 'FREQ=WEEKLY;COUNT=3' } );
		const data = {
			rrule: 'FREQ=WEEKLY;COUNT=3',
			excluded_dates: [ '2035-03-08' ],
		};

		expect( ( await put( series.id, data, {} ) ).status() ).toBe( 401 );
		expect(
			( await put( series.id, data, subscriberHeaders ) ).status()
		).toBe( 403 );
		expect( ( await read( series.id ) ).cancelled_dates ).toEqual( [] );
	} );
} );

test.describe( 'EventDatesController — Meetup external link query (#2501)', () => {
	let api;
	const eventDateIds = [];
	const root = new URL( '../../../../', import.meta.url );
	const reportedUrl =
		'https://www.meetup.com/lifeinmotion-es/events/317479124/?slug=lifeinmotion-es&eventId=317311930&isFirstPublish=true';
	const cleanUrl = 'https://www.meetup.com/lifeinmotion-es/events/317479124/';

	const create = async ( externalUrl ) => {
		const res = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title: `Meetup Link ${ Date.now() }`,
				start_date: '2030-01-01',
				start_time: '10:00:00',
				end_date: '2030-01-01',
				end_time: '12:00:00',
				link_type: 'external',
				external_url: externalUrl,
			},
		} );
		expect( res.ok() ).toBeTruthy();
		const { id } = await res.json();
		eventDateIds.push( id );
		return id;
	};

	const update = async ( id, data ) => {
		const res = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ id }`,
			{ headers: adminHeaders, data }
		);
		expect( res.ok() ).toBeTruthy();
	};

	const storedUrl = async ( id ) => {
		const res = await api.get(
			`/wp-json/fair-events/v1/event-dates/${ id }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() ).external_url;
	};

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterAll( async () => {
		for ( const id of eventDateIds ) {
			await api.delete( `/wp-json/fair-events/v1/event-dates/${ id }`, {
				headers: adminHeaders,
			} );
		}
		await api.dispose();
	} );

	test( 'saves the reported Meetup link without its query on create', async () => {
		const id = await create( reportedUrl );
		expect( await storedUrl( id ) ).toBe( cleanUrl );
	} );

	test( 'saves a clean Meetup link as entered', async () => {
		const localized =
			'https://www.meetup.com/es-ES/lifeinmotion-es/events/317479124';
		expect( await storedUrl( await create( cleanUrl ) ) ).toBe( cleanUrl );
		expect( await storedUrl( await create( localized ) ) ).toBe(
			localized
		);
	} );

	test( 'keeps the fragment when removing the query', async () => {
		const id = await create( `${ cleanUrl }?eventOrigin=group#attendees` );
		expect( await storedUrl( id ) ).toBe( `${ cleanUrl }#attendees` );
	} );

	test( 'keeps the query of other providers and non-event Meetup pages', async () => {
		const other = 'https://www.eventbrite.com/e/12345?aff=ebdssbdestsearch';
		const group =
			'https://www.meetup.com/lifeinmotion-es/?eventOrigin=home';
		expect( await storedUrl( await create( other ) ) ).toBe( other );
		expect( await storedUrl( await create( group ) ) ).toBe( group );
	} );

	test( 'removes the query when a Meetup link is set on edit', async () => {
		const id = await create( 'https://example.com/event' );
		await update( id, { external_url: reportedUrl } );
		expect( await storedUrl( id ) ).toBe( cleanUrl );
	} );

	test( 'keeps a stored query-bearing link until it is resubmitted', async () => {
		const id = await create( cleanUrl );
		// A link saved before #2501 still carries its query.
		const { stderr } = await promisify( execFile )(
			'npx',
			[
				'wp-env',
				'run',
				'tests-cli',
				'wp',
				'eval-file',
				'wp-content/mu-plugins/scripts/campaign-facts.php',
				'event-date',
				JSON.stringify( {
					id,
					columns: { external_url: reportedUrl },
				} ),
			],
			{ cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
		);
		expect( stderr ).not.toContain( 'Error:' );
		expect( await storedUrl( id ) ).toBe( reportedUrl );

		await update( id, { title: `Meetup Link Renamed ${ Date.now() }` } );
		expect( await storedUrl( id ) ).toBe( reportedUrl );

		await update( id, { external_url: reportedUrl } );
		expect( await storedUrl( id ) ).toBe( cleanUrl );
	} );
} );
