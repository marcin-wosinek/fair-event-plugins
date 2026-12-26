import { test, expect, recordTracker } from './support/fixture-records.js';
import { timingFields } from './support/event-timing.js';
import { apiFetch, openAdminApi } from './support/wp-admin.js';

const iso = ( d ) => d.toISOString().slice( 0, 19 ).replace( 'T', ' ' );

/**
 * Create a record through the REST API and track it for cleanup.
 *
 * @param {import('@playwright/test').Page} page    Admin page.
 * @param {Function}                        track   Tracker method.
 * @param {string}                          path    Collection route.
 * @param {Object}                          data    Request body.
 * @return {Promise<Object>} Created record.
 */
async function create( page, track, path, data ) {
	return track( await apiFetch( page, { path, method: 'POST', data } ) );
}

const createCategory = ( page, records, name ) =>
	create( page, ( term ) => records.term( term ), '/wp/v2/categories', {
		name,
	} );

const createPublished = ( page, records, path, title, content ) =>
	create( page, records.post, path, { title, status: 'publish', content } );

/**
 * Events List block: Query Loop layouts (post-backed events only), per-event
 * layouts (every occurrence source, via {{token}} placeholders), and the
 * empty/unavailable-pattern states. See #1651.
 *
 * Coverage here: post-backed events through the bundled Query Loop patterns
 * (list + grid), a standalone event through a custom per-event pattern
 * (including the untitled/unlinked-title fallbacks), category filtering, the
 * empty state, the unavailable-pattern state, and local recurring series
 * grouped once in the Upcoming view (per-event and bundled Query Loop
 * layouts, editor preview agreement, several lists on one page), and
 * combined time periods (Past/Current/Future unions in both layouts, the
 * empty selection, legacy single filters, save/reopen in the editor), and
 * Polylang page languages (unassigned posts, linked translations,
 * translated categories and untranslated events).
 * Boundary timing in a non-UTC site timezone and external (iCal/API) source
 * filtering are not covered here — see RecurrenceSummaryTest/
 * EventsListSeriesTest and TESTING.md's WP-CLI eval-file manual check.
 *
 * Every test removes the records it created and restores the post-type
 * settings it turns on, even when it fails.
 */

test.describe( 'Events List block', () => {
	test.beforeEach( async ( { page, records } ) => {
		records.keepOptions( [
			'fair_events_register_post_type',
			'fair_events_enabled_post_types',
		] );
		await openAdminApi( page );
		await apiFetch( page, {
			path: '/wp/v2/settings',
			method: 'POST',
			data: {
				fair_events_register_post_type: true,
				fair_events_enabled_post_types: [ 'fair_event' ],
			},
		} );
	} );

	test( 'renders a post-backed event through the bundled list and grid Query Loop patterns', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 120_000 );

		const now = new Date();

		// The bundled patterns cap at perPage:10, and this shared --reuse
		// instance accumulates many other specs' near-future fixtures (see
		// TESTING.md's note on stale wp-env data) — a unique category keeps
		// this event the only match regardless of what else is seeded.
		const category = await createCategory(
			page,
			records,
			`Events List Query Loop Category ${ Date.now() }`
		);

		const event = await apiFetch( page, {
			path: '/wp/v2/fair_event',
			method: 'POST',
			data: {
				title: 'Events List Query Loop Event',
				status: 'publish',
				categories: [ category.id ],
			},
		} );
		records.post( event );

		// POST /event-dates creates a standalone (unlinked) row — linking to a
		// post is set up by ensure-for-post, then this PUT fills in the actual
		// dates.
		const ensured = await apiFetch( page, {
			path: '/fair-events/v1/event-dates/ensure-for-post',
			method: 'POST',
			data: { post_id: event.id },
		} );
		records.eventDate( ensured );

		const eventDate = await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ ensured.id }`,
			method: 'PUT',
			data: {
				title: 'Events List Query Loop Event',
				...timingFields(
					iso( new Date( now.getTime() + 2 * 60 * 60 * 1000 ) ),
					iso( new Date( now.getTime() + 3 * 60 * 60 * 1000 ) )
				),
				all_day: false,
			},
		} );

		const listPage = await createPublished(
			page,
			records,
			'/wp/v2/pages',
			'Events List Query Loop Page',
			`<!-- wp:fair-events/events-list {"timeFilter":"upcoming","displayPattern":"fair-events/event-list","categories":[${ category.id }]} /-->`
		);

		const gridPage = await createPublished(
			page,
			records,
			'/wp/v2/pages',
			'Events List Query Loop Grid Page',
			`<!-- wp:fair-events/events-list {"timeFilter":"upcoming","displayPattern":"fair-events/event-grid","categories":[${ category.id }]} /-->`
		);

		await page.goto( listPage.link );
		await expect(
			page.getByText( 'Events List Query Loop Event' )
		).toBeVisible();

		await page.goto( gridPage.link );
		await expect(
			page.getByText( 'Events List Query Loop Event' )
		).toBeVisible();
	} );

	test( 'renders a standalone event through a custom per-event pattern, with title/URL fallbacks', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 120_000 );

		const now = new Date();

		// A unique category keeps this the only match on the page,
		// regardless of other specs' leftover fixtures in this shared
		// --reuse instance (see TESTING.md's note on stale wp-env data).
		const category = await createCategory(
			page,
			records,
			`Events List Per-Event Category ${ Date.now() }`
		);

		// No external_url/link_type is set, so this standalone event has no
		// URL — exercises the unlinked-title fallback. (The title itself
		// can't be blank: the create endpoint requires a non-empty title,
		// so the untitled-event fallback is covered at the unit level —
		// see OccurrenceFieldsTest — rather than through this API.)
		const standalone = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'Events List Standalone Fixture Event',
				...timingFields(
					iso( new Date( now.getTime() + 2 * 60 * 60 * 1000 ) ),
					iso( new Date( now.getTime() + 3 * 60 * 60 * 1000 ) )
				),
				all_day: false,
				categories: [ category.id ],
			},
		} );
		records.eventDate( standalone );

		const pattern = await createPublished(
			page,
			records,
			'/wp/v2/blocks',
			'Events List Per-Event Pattern',
			'<!-- wp:html --><div class="per-event-fixture">{{title_link_open}}{{title}}{{title_link_close}}</div><!-- /wp:html -->'
		);

		const listPage = await createPublished(
			page,
			records,
			'/wp/v2/pages',
			'Events List Per-Event Page',
			`<!-- wp:fair-events/events-list {"timeFilter":"upcoming","displayPattern":"wp_block:${ pattern.id }","categories":[${ category.id }]} /-->`
		);

		await page.goto( listPage.link );

		const fixture = page.locator( '.per-event-fixture' );
		await expect( fixture ).toBeVisible();
		await expect( fixture ).toHaveText(
			'Events List Standalone Fixture Event'
		);
		// No URL was set, so the title must render unlinked (no <a>).
		await expect( fixture.locator( 'a' ) ).toHaveCount( 0 );
	} );

	test( 'shows the unavailable-pattern message for a deleted display pattern', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 60_000 );

		const listPage = await createPublished(
			page,
			records,
			'/wp/v2/pages',
			'Events List Unavailable Pattern Page',
			'<!-- wp:fair-events/events-list {"displayPattern":"wp_block:999999"} /-->'
		);

		await page.goto( listPage.link );
		await expect(
			page.getByText(
				'The selected display pattern is no longer available.'
			)
		).toBeVisible();
	} );

	test( 'shows the empty state when no events match the filter', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 60_000 );

		// A brand-new, never-assigned category guarantees zero matches
		// regardless of other specs' leftover fixtures in this shared
		// --reuse instance (see TESTING.md's note on stale wp-env data) —
		// more robust than relying on a time-boundary filter alone.
		const category = await createCategory(
			page,
			records,
			`Events List Empty State Category ${ Date.now() }`
		);

		const listPage = await createPublished(
			page,
			records,
			'/wp/v2/pages',
			'Events List Empty State Page',
			`<!-- wp:fair-events/events-list {"timeFilter":"all","displayPattern":"fair-events/event-list","categories":[${ category.id }]} /-->`
		);

		await page.goto( listPage.link );
		await expect( page.getByText( 'No events found.' ) ).toBeVisible();
	} );

	test( 'category filtering applies to a per-event layout', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 120_000 );

		const now = new Date();

		// Unique per run so retries/re-runs never collide with a leftover
		// category from a previous attempt (term names must be unique).
		const category = await createCategory(
			page,
			records,
			`Events List Fixture Category ${ Date.now() }`
		);

		const matching = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'Events List Matching Category Event',
				...timingFields(
					iso( new Date( now.getTime() + 2 * 60 * 60 * 1000 ) ),
					iso( new Date( now.getTime() + 3 * 60 * 60 * 1000 ) )
				),
				all_day: false,
				categories: [ category.id ],
			},
		} );
		records.eventDate( matching );

		const nonMatching = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: 'Events List Non Matching Category Event',
				...timingFields(
					iso( new Date( now.getTime() + 2 * 60 * 60 * 1000 ) ),
					iso( new Date( now.getTime() + 3 * 60 * 60 * 1000 ) )
				),
				all_day: false,
			},
		} );
		records.eventDate( nonMatching );

		const pattern = await createPublished(
			page,
			records,
			'/wp/v2/blocks',
			'Events List Category Filter Pattern',
			'<!-- wp:html -->{{title}}<!-- /wp:html -->'
		);

		const listPage = await createPublished(
			page,
			records,
			'/wp/v2/pages',
			'Events List Category Filter Page',
			`<!-- wp:fair-events/events-list {"timeFilter":"upcoming","displayPattern":"wp_block:${ pattern.id }","categories":[${ category.id }]} /-->`
		);

		await page.goto( listPage.link );
		await expect(
			page.getByText( 'Events List Matching Category Event' )
		).toBeVisible();
		await expect(
			page.getByText( 'Events List Non Matching Category Event' )
		).toHaveCount( 0 );
	} );

	test( 'shows a local recurring series once in Upcoming, mixed chronologically with single events', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 120_000 );

		const now = new Date();
		const at = ( days, hours = 0 ) =>
			iso(
				new Date(
					now.getTime() +
						days * 24 * 60 * 60 * 1000 +
						hours * 60 * 60 * 1000
				)
			);
		const suffix = Date.now();

		// A unique category keeps these fixtures the only matches, regardless
		// of other specs' leftovers in a shared --reuse instance.
		const category = await createCategory(
			page,
			records,
			`Events List Series Category ${ suffix }`
		);

		// Weekly standalone series: +2d, +9d, +16d.
		const series = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Weekly Series Fixture ${ suffix }`,
				...timingFields( at( 2 ), at( 2, 1 ) ),
				all_day: false,
				rrule: 'FREQ=WEEKLY;COUNT=3',
				categories: [ category.id ],
			},
		} );
		records.eventDate( series );

		// Single event between the series' first and second occurrences.
		const single = await apiFetch( page, {
			path: '/fair-events/v1/event-dates',
			method: 'POST',
			data: {
				title: `Single Fixture ${ suffix }`,
				...timingFields( at( 3 ), at( 3, 1 ) ),
				all_day: false,
				categories: [ category.id ],
			},
		} );
		records.eventDate( single );

		// Post-backed weekly series for the bundled Query Loop layout.
		const event = await apiFetch( page, {
			path: '/wp/v2/fair_event',
			method: 'POST',
			data: {
				title: `Weekly Post Series Fixture ${ suffix }`,
				status: 'publish',
				categories: [ category.id ],
			},
		} );
		records.post( event );
		const ensured = await apiFetch( page, {
			path: '/fair-events/v1/event-dates/ensure-for-post',
			method: 'POST',
			data: { post_id: event.id },
		} );
		records.eventDate( ensured );
		await apiFetch( page, {
			path: `/fair-events/v1/event-dates/${ ensured.id }`,
			method: 'PUT',
			data: {
				...timingFields( at( 4 ), at( 4, 1 ) ),
				all_day: false,
				rrule: 'FREQ=WEEKLY;COUNT=3',
			},
		} );

		const pattern = await createPublished(
			page,
			records,
			'/wp/v2/blocks',
			`Events List Series Pattern ${ suffix }`,
			'<!-- wp:html --><p class="series-fixture">{{title}} | {{date_range}}</p><!-- /wp:html -->'
		);

		const perEventBlock = ( timeFilter ) =>
			`<!-- wp:fair-events/events-list {"timeFilter":"${ timeFilter }","displayPattern":"wp_block:${ pattern.id }","categories":[${ category.id }],"className":"list-${ timeFilter }"} /-->`;

		// Two differently configured lists on one page must not affect
		// each other: Upcoming groups the series, All lists every date.
		const listPage = await apiFetch( page, {
			path: '/wp/v2/pages',
			method: 'POST',
			data: {
				title: `Events List Series Page ${ suffix }`,
				status: 'publish',
				content:
					perEventBlock( 'upcoming' ) +
					perEventBlock( 'all' ) +
					`<!-- wp:fair-events/events-list {"timeFilters":["current","future"],"displayPattern":"wp_block:${ pattern.id }","categories":[${ category.id }],"className":"list-current-future"} /-->` +
					`<!-- wp:fair-events/events-list {"timeFilter":"upcoming","displayPattern":"fair-events/event-list","categories":[${ category.id }],"className":"list-query-loop"} /-->`,
			},
		} );
		records.post( listPage );

		await page.goto( listPage.link );

		const upcomingRows = page.locator( '.list-upcoming .series-fixture' );
		await expect( upcomingRows ).toHaveCount( 3 );
		await expect( upcomingRows.nth( 0 ) ).toContainText(
			`Weekly Series Fixture ${ suffix }`
		);
		await expect( upcomingRows.nth( 0 ) ).toContainText(
			/Weekly on \w+ at \d{2}:\d{2}; next occurrence: /
		);
		await expect( upcomingRows.nth( 1 ) ).toContainText(
			`Single Fixture ${ suffix }`
		);
		await expect( upcomingRows.nth( 2 ) ).toContainText(
			`Weekly Post Series Fixture ${ suffix }`
		);

		// All is unchanged: one row per occurrence (3 + 1 + 3).
		await expect( page.locator( '.list-all .series-fixture' ) ).toHaveCount(
			7
		);

		// Only Future alone groups a series: Current + Future lists
		// every upcoming date, like All.
		await expect(
			page.locator( '.list-current-future .series-fixture' )
		).toHaveCount( 7 );
		await expect(
			page.locator( '.list-current-future' )
		).not.toContainText( 'next occurrence' );

		// Bundled Query Loop layout: the post appears once, with the
		// series summary in its dates block.
		const queryLoop = page.locator( '.list-query-loop' );
		await expect(
			queryLoop.getByText( `Weekly Post Series Fixture ${ suffix }` )
		).toHaveCount( 1 );
		await expect( queryLoop.locator( '.event-dates' ) ).toContainText(
			/Weekly on \w+ at \d{2}:\d{2}; next occurrence: /
		);

		// The editor preview (ServerSideRender) uses the same renderer.
		const frontendRows = await upcomingRows.allTextContents();
		await page.goto( '/wp-admin/admin.php?page=fair-events-all-events' );
		await page.waitForFunction( () => window.wp && window.wp.apiFetch );
		const preview = await apiFetch( page, {
			path: `/wp/v2/block-renderer/fair-events/events-list?context=edit&attributes[timeFilter]=upcoming&attributes[displayPattern]=wp_block:${ pattern.id }&attributes[categories][0]=${ category.id }`,
		} );
		const previewRows = preview.rendered.match(
			/class="series-fixture">[^<]*/g
		);
		expect(
			previewRows.map( ( row ) =>
				row.replace( 'class="series-fixture">', '' )
			)
		).toEqual( frontendRows );
	} );

	test( 'gives each post in an Upcoming Query Loop the next date the per-event layout shows', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 120_000 );

		const now = new Date();
		const at = ( days ) =>
			iso( new Date( now.getTime() + days * 24 * 60 * 60 * 1000 ) );
		const suffix = Date.now();

		const category = await createCategory(
			page,
			records,
			`Events List Next Date Category ${ suffix }`
		);

		// The Query Loop looks up every rendered post's next date together
		// (#1669): a single event, a series whose next date is a generated
		// occurrence (its master has passed), a series starting later, and
		// a past event that must not be listed.
		const fixtures = [
			{ name: 'Single', start: 3 },
			{ name: 'Started Series', start: -6, rrule: 'FREQ=WEEKLY;COUNT=3' },
			{ name: 'Later Series', start: 5, rrule: 'FREQ=WEEKLY;COUNT=3' },
			{ name: 'Past', start: -2 },
		];
		const created = [];

		const pattern = await createPublished(
			page,
			records,
			'/wp/v2/blocks',
			`Events List Next Date Pattern ${ suffix }`,
			'<!-- wp:html --><p class="next-date-fixture">{{title}} | {{date_range}}</p><!-- /wp:html -->'
		);

		for ( const fixture of fixtures ) {
			const title = `Next Date ${ fixture.name } ${ suffix }`;
			const event = await apiFetch( page, {
				path: '/wp/v2/fair_event',
				method: 'POST',
				data: {
					title,
					status: 'publish',
					categories: [ category.id ],
				},
			} );
			records.post( event );
			const ensured = await apiFetch( page, {
				path: '/fair-events/v1/event-dates/ensure-for-post',
				method: 'POST',
				data: { post_id: event.id },
			} );
			records.eventDate( ensured );
			created.push( { event, ensured, title } );
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ ensured.id }`,
				method: 'PUT',
				data: {
					...timingFields(
						at( fixture.start ),
						at( fixture.start + 1 / 24 )
					),
					all_day: false,
					...( fixture.rrule ? { rrule: fixture.rrule } : {} ),
				},
			} );
		}

		const listPage = await apiFetch( page, {
			path: '/wp/v2/pages',
			method: 'POST',
			data: {
				title: `Events List Next Date Page ${ suffix }`,
				status: 'publish',
				content:
					`<!-- wp:fair-events/events-list {"displayPattern":"wp_block:${ pattern.id }","categories":[${ category.id }],"className":"list-per-event"} /-->` +
					`<!-- wp:fair-events/events-list {"displayPattern":"fair-events/event-list","categories":[${ category.id }],"className":"list-query-loop"} /-->`,
			},
		} );
		records.post( listPage );

		await page.goto( listPage.link );

		// Both layouts list the three upcoming events in date order. The
		// per-event row's date is the list's own occurrence selection,
		// which the Query Loop's dates block must match.
		const perEventDates = (
			await page
				.locator( '.list-per-event .next-date-fixture' )
				.allTextContents()
		).map( ( row ) => row.split( ' | ' )[ 1 ].trim() );
		expect( perEventDates ).toHaveLength( 3 );

		const queryLoopPosts = page.locator(
			'.list-query-loop li.wp-block-post'
		);
		await expect( queryLoopPosts ).toHaveCount( 3 );
		const titles = [ 1, 0, 2 ].map( ( index ) => created[ index ].title );
		for ( const [ index, title ] of titles.entries() ) {
			const post = queryLoopPosts.nth( index );
			await expect( post ).toContainText( title );
			await expect( post.locator( '.event-dates' ) ).toHaveText(
				perEventDates[ index ]
			);
		}
		await expect(
			page.locator( '.list-query-loop .event-dates' ).first()
		).toContainText( /next occurrence: / );
	} );
	// Polylang (#2786): with event translation managed, an event post that
	// never received a language still counts as a default-language post.
	// Uses the test-only Polylang query stub (fair-e2e/v1/polylang-query in
	// e2e/mu-plugins/fair-e2e-support.php); the page language comes from its
	// fair_e2e_lang parameter.
	test( 'treats unassigned event posts as default-language events', async ( {
		page,
		records,
	} ) => {
		test.setTimeout( 180_000 );

		const now = Date.now();
		const hour = 60 * 60 * 1000;
		const suffix = now;
		const en = `e2e-en-${ suffix }`;
		const es = `e2e-es-${ suffix }`;

		records.keepOptions( [ 'fair_e2e_polylang_query' ] );

		const category = await createCategory(
			page,
			records,
			`Events List Language Category ${ suffix }`
		);

		const createEvent = async ( name, startHours, status = 'publish' ) => {
			const title = `Language ${ name } ${ suffix }`;
			const event = await apiFetch( page, {
				path: '/wp/v2/fair_event',
				method: 'POST',
				data: { title, status, categories: [ category.id ] },
			} );
			records.post( event );
			const ensured = await apiFetch( page, {
				path: '/fair-events/v1/event-dates/ensure-for-post',
				method: 'POST',
				data: { post_id: event.id },
			} );
			records.eventDate( ensured );
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ ensured.id }`,
				method: 'PUT',
				data: {
					title,
					...timingFields(
						iso( new Date( now + startHours * hour ) ),
						iso( new Date( now + ( startHours + 1 ) * hour ) )
					),
					all_day: false,
				},
			} );
			return event;
		};

		// Upcoming, in date order: unassigned, default, secondary,
		// unassigned, default. A past and a draft unassigned event must
		// never be listed.
		const unassigned = await createEvent( 'Unassigned', 2 );
		await createEvent( 'Draft', 3, 'draft' );
		const assigned = await createEvent( 'Default', 4 );
		const secondary = await createEvent( 'Secondary', 6 );
		await createEvent( 'Later Unassigned', 8 );
		const lastAssigned = await createEvent( 'Last Default', 10 );
		await createEvent( 'Past', -48 );

		// A Query Loop limited to three results.
		const pattern = await createPublished(
			page,
			records,
			'/wp/v2/blocks',
			`Events List Language Pattern ${ suffix }`,
			'<!-- wp:query {"queryId":7,"query":{"perPage":3,"pages":0,"offset":0,"postType":"fair_event","order":"asc","orderBy":"date","inherit":false}} --><div class="wp-block-query"><!-- wp:post-template --><!-- wp:post-title /--><!-- /wp:post-template --></div><!-- /wp:query -->'
		);

		const listPage = await createPublished(
			page,
			records,
			'/wp/v2/pages',
			`Events List Language Page ${ suffix }`,
			`<!-- wp:fair-events/events-list {"timeFilter":"upcoming","displayPattern":"wp_block:${ pattern.id }","categories":[${ category.id }],"showUntranslatedEvents":false,"className":"language-list"} /-->`
		);

		const languageTerms = new Set();
		const configure = async ( data ) => {
			// apiFetch runs in an admin page; the checks below leave it.
			await openAdminApi( page );
			const result = await apiFetch( page, {
				path: '/fair-e2e/v1/polylang-query',
				method: 'POST',
				data,
			} );
			for ( const id of Object.values( result.term_ids ) ) {
				if ( ! languageTerms.has( id ) ) {
					languageTerms.add( id );
					records.term( id, 'language' );
				}
			}
		};
		const managed = {
			default: en,
			languages: [ en, es ],
			post_types: [ 'fair_event' ],
		};

		const listed = async ( language ) => {
			const url = new URL( listPage.link );
			if ( language ) {
				url.searchParams.set( 'fair_e2e_lang', language );
			}
			await page.goto( url.toString() );
			await expect( page.locator( '.language-list' ) ).toBeVisible();
			return (
				await page
					.locator( '.language-list .wp-block-post-title' )
					.allTextContents()
			).map( ( text ) =>
				text
					.replace( 'Language ', '' )
					.replace( ` ${ suffix }`, '' )
					.trim()
			);
		};

		await configure( {
			...managed,
			post_languages: {
				[ assigned.id ]: en,
				[ secondary.id ]: es,
				[ lastAssigned.id ]: en,
			},
		} );

		// Default language: assigned and unassigned events once each, in
		// date order, cut at the pattern's limit. Secondary language: no
		// unassigned events.
		expect( await listed() ).toEqual( [
			'Unassigned',
			'Default',
			'Later Unassigned',
		] );
		expect( await listed( es ) ).toEqual( [ 'Secondary' ] );

		// Once assigned the secondary language, an event moves lists.
		await configure( {
			...managed,
			post_languages: { [ unassigned.id ]: es },
		} );
		expect( await listed() ).toEqual( [
			'Default',
			'Later Unassigned',
			'Last Default',
		] );
		expect( await listed( es ) ).toEqual( [ 'Unassigned', 'Secondary' ] );

		// Event translation disabled, then Polylang inactive: no language
		// filtering at all.
		const unfiltered = [ 'Unassigned', 'Default', 'Secondary' ];
		await configure( { ...managed, post_types: [] } );
		expect( await listed() ).toEqual( unfiltered );
		await configure( { default: '' } );
		expect( await listed() ).toEqual( unfiltered );
	} );

	// Polylang (#2796): an event is listed through its published linked post
	// in the page's language, even when its primary post is in another one.
	test.describe( 'linked translations', () => {
		const hour = 60 * 60 * 1000;

		/**
		 * Fixture helpers for one test.
		 *
		 * @param {import('@playwright/test').Page} page    Admin page.
		 * @param {Object}                          records Record tracker.
		 * @return {Object} Helpers and the two language slugs.
		 */
		const translationFixtures = ( page, records ) => {
			const now = Date.now();
			const en = `e2e-en-${ now }`;
			const fr = `e2e-fr-${ now }`;
			const languageTerms = new Set();
			const postLanguages = {};
			const links = {};

			records.keepOptions( [
				'fair_e2e_polylang_query',
				'fair_e2e_polylang_groups',
			] );

			const createPost = async ( name, language, options = {} ) => {
				const post = await apiFetch( page, {
					path: '/wp/v2/fair_event',
					method: 'POST',
					data: {
						title: `${ name } ${ now }`,
						status: options.status ?? 'publish',
						categories: options.categories,
					},
				} );
				records.post( post );
				links[ name ] = post.link;
				if ( language ) {
					postLanguages[ post.id ] = language;
				}
				return post;
			};

			return {
				en,
				fr,
				now,
				links,
				createPost,

				// An event whose first post is the primary one and whose
				// other posts are linked to it as translations.
				async createEvent( posts, startHours, data = {} ) {
					const ensured = await apiFetch( page, {
						path: '/fair-events/v1/event-dates/ensure-for-post',
						method: 'POST',
						data: { post_id: posts[ 0 ].id },
					} );
					records.eventDate( ensured );
					await apiFetch( page, {
						path: `/fair-events/v1/event-dates/${ ensured.id }`,
						method: 'PUT',
						data: {
							...timingFields(
								iso( new Date( now + startHours * hour ) ),
								iso(
									new Date( now + ( startHours + 1 ) * hour )
								)
							),
							all_day: false,
							// A PUT without it stores the default, `none`.
							link_type: 'post',
							...data,
						},
					} );
					// Saving the translation group moves each secondary post
					// from its own undated event to this one, as Polylang's
					// save hook does.
					for ( const post of posts.slice( 1 ) ) {
						records.eventDate(
							await apiFetch( page, {
								path: '/fair-events/v1/event-dates/ensure-for-post',
								method: 'POST',
								data: { post_id: post.id },
							} )
						);
						const group = { primary: posts[ 0 ].id, post: post.id };
						await apiFetch( page, {
							path: '/fair-e2e/v1/polylang-groups',
							method: 'POST',
							data: {
								groups: { [ post.id ]: group },
								saved_post_id: post.id,
							},
						} );
					}
					return ensured;
				},

				async configure( data = {} ) {
					await openAdminApi( page );
					const result = await apiFetch( page, {
						path: '/fair-e2e/v1/polylang-query',
						method: 'POST',
						data: {
							default: en,
							languages: [ en, fr ],
							post_types: [ 'fair_event' ],
							post_languages: postLanguages,
							...data,
						},
					} );
					for ( const id of Object.values( result.term_ids ) ) {
						if ( ! languageTerms.has( id ) ) {
							languageTerms.add( id );
							records.term( id, 'language' );
						}
					}
				},

				// Opens the page in a language; titles of one of its lists.
				open( listPage, language ) {
					const url = new URL( listPage.link );
					url.searchParams.set( 'fair_e2e_lang', language );
					return page.goto( url.toString() );
				},
				async titles( className ) {
					await expect(
						page.locator( `.${ className }` )
					).toBeVisible();
					return (
						await page
							.locator( `.${ className } .wp-block-post-title` )
							.allTextContents()
					).map( ( text ) => text.replace( ` ${ now }`, '' ).trim() );
				},
			};
		};

		test( 'lists each event once through its post in the page language', async ( {
			page,
			records,
		} ) => {
			test.setTimeout( 240_000 );
			const fixtures = translationFixtures( page, records );
			const { en, fr, now, links, createPost, createEvent, titles } =
				fixtures;

			const category = await createCategory(
				page,
				records,
				`Events List Translation Category ${ now }`
			);
			const categories = [ category.id ];
			const post = ( name, language, status ) =>
				createPost( name, language, { status, categories } );

			// Upcoming, in date order. Each primary post comes first.
			const draftedPosts = [
				await post( 'Drafted FR', fr ),
				await post( 'Drafted EN', en ),
			];
			const drafted = await createEvent( draftedPosts, 1 );
			const concertEn = await post( 'Concert EN', en );
			await createEvent(
				[ await post( 'Concert FR', fr ), concertEn ],
				2
			);
			await createEvent(
				[
					await post( 'Untranslated FR', fr ),
					await post( 'Untranslated EN', en, 'draft' ),
				],
				4
			);
			// A published assigned translation beats the unassigned primary.
			await createEvent(
				[
					await post( 'Old primary' ),
					await post( 'Assigned EN', en ),
				],
				6
			);
			await createEvent(
				[ await post( 'Unassigned' ), await post( 'Assigned FR', fr ) ],
				8
			);
			await createEvent(
				[ await post( 'Past FR', fr ), await post( 'Past EN', en ) ],
				-48
			);
			// The master date has passed and the next one is cancelled, so
			// only the last generated occurrence is upcoming.
			const series = await createEvent(
				[
					await post( 'Series FR', fr ),
					await post( 'Series EN', en ),
				],
				-6 * 24,
				{ rrule: 'FREQ=WEEKLY;COUNT=3' }
			);
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ series.id }/toggle-exdate`,
				method: 'POST',
				data: {
					date: iso( new Date( now + 24 * hour ) ).slice( 0, 10 ),
				},
			} );

			// Draft the event itself while its posts stay published.
			await apiFetch( page, {
				path: `/fair-events/v1/event-dates/${ drafted.id }/publication-status`,
				method: 'POST',
				data: { publication_status: 'draft' },
			} );
			for ( const { id } of draftedPosts ) {
				await apiFetch( page, {
					path: `/wp/v2/fair_event/${ id }`,
					method: 'PUT',
					data: { status: 'publish' },
				} );
			}

			const pattern = await createPublished(
				page,
				records,
				'/wp/v2/blocks',
				`Events List Translation Pattern ${ now }`,
				'<!-- wp:query {"queryId":7,"query":{"perPage":2,"pages":0,"offset":0,"postType":"fair_event","order":"asc","orderBy":"date","inherit":false}} --><div class="wp-block-query"><!-- wp:post-template --><!-- wp:post-title {"isLink":true} /--><!-- /wp:post-template --></div><!-- /wp:query -->'
			);
			const list = ( attributes ) =>
				`<!-- wp:fair-events/events-list ${ JSON.stringify( {
					categories,
					displayPattern: 'fair-events/event-list',
					showUntranslatedEvents: false,
					...attributes,
				} ) } /-->`;
			const listPage = await createPublished(
				page,
				records,
				'/wp/v2/pages',
				`Events List Translation Page ${ now }`,
				list( { timeFilter: 'upcoming', className: 'tr-upcoming' } ) +
					list( { timeFilter: 'past', className: 'tr-past' } ) +
					list( {
						timeFilter: 'upcoming',
						displayPattern: `wp_block:${ pattern.id }`,
						className: 'tr-limited',
					} )
			);

			await fixtures.configure();

			await fixtures.open( listPage, en );
			expect( await titles( 'tr-upcoming' ) ).toEqual( [
				'Concert EN',
				'Assigned EN',
				'Unassigned',
				'Series EN',
			] );
			expect( await titles( 'tr-limited' ) ).toEqual( [
				'Concert EN',
				'Assigned EN',
			] );
			// The series' master date is over too, so it is also past.
			expect( await titles( 'tr-past' ) ).toEqual( [
				'Past EN',
				'Series EN',
			] );
			await expect(
				page.locator( '.tr-limited .wp-block-post-title a' ).first()
			).toHaveAttribute( 'href', links[ 'Concert EN' ] );

			const enDates = await page
				.locator( '.tr-upcoming .event-dates' )
				.allTextContents();
			expect( enDates ).toHaveLength( 4 );
			expect( enDates[ 3 ] ).toMatch(
				/Weekly on \w+ at \d{2}:\d{2}; next occurrence: /
			);

			await fixtures.open( listPage, fr );
			expect( await titles( 'tr-upcoming' ) ).toEqual( [
				'Concert FR',
				'Untranslated FR',
				'Assigned FR',
				'Series FR',
			] );
			expect( await titles( 'tr-limited' ) ).toEqual( [
				'Concert FR',
				'Untranslated FR',
			] );
			await expect(
				page.locator( '.tr-limited .wp-block-post-title a' ).first()
			).toHaveAttribute( 'href', links[ 'Concert FR' ] );
			// Both translations describe the same dates.
			const frDates = await page
				.locator( '.tr-upcoming .event-dates' )
				.allTextContents();
			expect( [ frDates[ 0 ], frDates[ 3 ] ] ).toEqual( [
				enDates[ 0 ],
				enDates[ 3 ],
			] );

			// A drafted translation drops out of its language only.
			await openAdminApi( page );
			await apiFetch( page, {
				path: `/wp/v2/fair_event/${ concertEn.id }`,
				method: 'PUT',
				data: { status: 'draft' },
			} );
			await fixtures.open( listPage, en );
			expect( await titles( 'tr-upcoming' ) ).toEqual( [
				'Assigned EN',
				'Unassigned',
				'Series EN',
			] );
			await fixtures.open( listPage, fr );
			expect( ( await titles( 'tr-upcoming' ) )[ 0 ] ).toBe(
				'Concert FR'
			);

			// Event translation disabled, then Polylang inactive: primary
			// posts only, with the same filters.
			const primaries = [
				'Concert FR',
				'Untranslated FR',
				'Old primary',
				'Unassigned',
				'Series FR',
			];
			for ( const data of [ { post_types: [] }, { default: '' } ] ) {
				await fixtures.configure( data );
				await fixtures.open( listPage, en );
				expect( await titles( 'tr-upcoming' ) ).toEqual( primaries );
				expect( await titles( 'tr-limited' ) ).toEqual(
					primaries.slice( 0, 2 )
				);
				expect( await titles( 'tr-past' ) ).toEqual( [
					'Past FR',
					'Series FR',
				] );
			}
		} );

		test( 'filters by the categories of the displayed translation', async ( {
			page,
			records,
		} ) => {
			test.setTimeout( 240_000 );
			const fixtures = translationFixtures( page, records );
			const { en, fr, now, createPost, createEvent, titles } = fixtures;

			const [ danceFr, danceEn, other, solo ] = [
				await createCategory( page, records, `Danse ${ now }` ),
				await createCategory( page, records, `Dance ${ now }` ),
				await createCategory( page, records, `Other ${ now }` ),
				await createCategory( page, records, `Solo ${ now }` ),
			].map( ( term ) => term.id );
			const post = ( name, language, ...categories ) =>
				createPost( name, language, { categories } );

			await createEvent(
				[
					await post( 'Both FR', fr, danceFr, solo ),
					await post( 'Both EN', en, danceEn, solo ),
				],
				2
			);
			// Only one translation is in the category.
			await createEvent(
				[
					await post( 'Primary only FR', fr, danceFr, solo ),
					await post( 'Primary only EN', en, other ),
				],
				4
			);
			await createEvent(
				[
					await post( 'Secondary only FR', fr, other ),
					await post( 'Secondary only EN', en, danceEn ),
				],
				6
			);
			// No language: default-language pages only, filters included.
			await createEvent( [ await post( 'Loose', null, danceEn ) ], 8 );
			await createEvent(
				[ await post( 'Loose other', null, other ) ],
				9
			);
			await createEvent( [ await post( 'Loose solo', null, solo ) ], 10 );

			const list = ( className, ...categories ) =>
				`<!-- wp:fair-events/events-list ${ JSON.stringify( {
					timeFilter: 'upcoming',
					displayPattern: 'fair-events/event-list',
					showUntranslatedEvents: false,
					categories,
					className,
				} ) } /-->`;
			const listPage = await createPublished(
				page,
				records,
				'/wp/v2/pages',
				`Events List Translated Categories Page ${ now }`,
				list( 'cat-fr', danceFr ) +
					list( 'cat-both', danceFr, danceEn ) +
					list( 'cat-solo', solo )
			);

			const managed = {
				taxonomies: [ 'category' ],
				term_translations: {
					[ danceFr ]: { [ en ]: danceEn, [ fr ]: danceFr },
					[ danceEn ]: { [ en ]: danceEn, [ fr ]: danceFr },
				},
			};
			await fixtures.configure( managed );

			await fixtures.open( listPage, en );
			const danceOnEnglish = [ 'Both EN', 'Secondary only EN', 'Loose' ];
			expect( await titles( 'cat-fr' ) ).toEqual( danceOnEnglish );
			expect( await titles( 'cat-both' ) ).toEqual( danceOnEnglish );
			expect( await titles( 'cat-solo' ) ).toEqual( [
				'Both EN',
				'Loose solo',
			] );

			await fixtures.open( listPage, fr );
			const danceOnFrench = [ 'Both FR', 'Primary only FR' ];
			expect( await titles( 'cat-fr' ) ).toEqual( danceOnFrench );
			expect( await titles( 'cat-both' ) ).toEqual( danceOnFrench );
			expect( await titles( 'cat-solo' ) ).toEqual( danceOnFrench );

			// Categories not managed: exact IDs, still on the displayed post.
			await fixtures.configure( { term_translations: {} } );
			await fixtures.open( listPage, en );
			await expect( page.locator( '.cat-fr .no-events' ) ).toBeVisible();
			expect( await titles( 'cat-both' ) ).toEqual( danceOnEnglish );

			// Events not managed but categories managed: the resolved
			// category filters the primary posts.
			await fixtures.configure( { ...managed, post_types: [] } );
			await fixtures.open( listPage, fr );
			expect( await titles( 'cat-fr' ) ).toEqual( danceOnFrench );
			await fixtures.open( listPage, en );
			expect( await titles( 'cat-fr' ) ).toEqual( [ 'Loose' ] );
		} );

		// #2877: with the default setting, an event without a published post
		// in the page's language is listed through its original post.
		test( 'lists untranslated events through their original unless turned off', async ( {
			page,
			records,
		} ) => {
			test.setTimeout( 300_000 );
			const fixtures = translationFixtures( page, records );
			const { en, fr, now, links, createPost, createEvent } = fixtures;

			const [ dance, danse, other ] = [
				await createCategory( page, records, `Dance ${ now }` ),
				await createCategory( page, records, `Danse ${ now }` ),
				await createCategory( page, records, `Other ${ now }` ),
			].map( ( term ) => term.id );
			const post = ( name, language, status, category ) =>
				createPost( name, language, {
					status,
					categories: [
						category ?? ( language === fr ? danse : dance ),
					],
				} );

			// Upcoming, in date order. Each primary post comes first.
			await createEvent(
				[
					await post( 'Translated EN', en ),
					await post( 'Translated FR', fr ),
				],
				2
			);
			await createEvent( [ await post( 'Only EN', en ) ], 4 );
			const draftFr = await post( 'Pending FR', fr, 'draft' );
			await createEvent( [ await post( 'Pending EN', en ), draftFr ], 6 );
			await createEvent( [ await post( 'Unassigned' ) ], 8 );
			await createEvent( [ await post( 'Draft EN', en, 'draft' ) ], 9 );
			// The displayed French post is not in the category, so the event
			// is left out even though its original matches.
			await createEvent(
				[
					await post( 'Recategorized EN', en ),
					await post( 'Recategorized FR', fr, 'publish', other ),
				],
				10
			);
			await createEvent( [ await post( 'Only FR', fr ) ], 12 );
			await createEvent( [ await post( 'Weekly EN', en ) ], -6 * 24, {
				rrule: 'FREQ=WEEKLY;COUNT=2',
			} );
			await createEvent( [ await post( 'Past EN', en ) ], -48 );

			const perEvent = await createPublished(
				page,
				records,
				'/wp/v2/blocks',
				`Events List Untranslated Per Event ${ now }`,
				'<!-- wp:html --><h3 class="wp-block-post-title">{{title_link_open}}{{title}}{{title_link_close}}</h3><p class="event-dates">{{date_range}}</p><!-- /wp:html -->'
			);
			const paged = await createPublished(
				page,
				records,
				'/wp/v2/blocks',
				`Events List Untranslated Paged ${ now }`,
				'<!-- wp:query {"queryId":9,"query":{"perPage":2,"pages":0,"offset":0,"postType":"fair_event","order":"asc","orderBy":"date","inherit":false}} --><div class="wp-block-query"><!-- wp:post-template --><!-- wp:post-title /--><!-- /wp:post-template --></div><!-- /wp:query -->'
			);
			const list = ( className, attributes ) =>
				`<!-- wp:fair-events/events-list ${ JSON.stringify( {
					timeFilter: 'upcoming',
					displayPattern: 'fair-events/event-list',
					categories: [ dance ],
					className,
					...attributes,
				} ) } /-->`;
			const custom = { displayPattern: `wp_block:${ perEvent.id }` };
			const off = { showUntranslatedEvents: false };
			const listPage = await createPublished(
				page,
				records,
				'/wp/v2/pages',
				`Events List Untranslated Page ${ now }`,
				list( 'loop-default', {} ) +
					list( 'loop-off', off ) +
					list( 'loop-on', { showUntranslatedEvents: true } ) +
					list( 'event-default', custom ) +
					list( 'event-off', { ...custom, ...off } ) +
					list( 'loop-past', { timeFilter: 'past' } ) +
					list( 'event-past', { ...custom, timeFilter: 'past' } ) +
					list( 'loop-paged', {
						displayPattern: `wp_block:${ paged.id }`,
					} )
			);

			const managed = {
				taxonomies: [ 'category' ],
				term_translations: {
					[ dance ]: { [ en ]: dance, [ fr ]: danse },
					[ danse ]: { [ en ]: dance, [ fr ]: danse },
				},
			};
			const expectTitles = async ( expected, classNames ) => {
				for ( const className of classNames ) {
					expect(
						await fixtures.titles( className ),
						className
					).toEqual( expected );
				}
			};
			const shown = [ 'loop-default', 'loop-on', 'event-default' ];
			const hidden = [ 'loop-off', 'event-off' ];

			await fixtures.configure( managed );
			await fixtures.open( listPage, fr );
			const onFrench = [
				'Translated FR',
				'Only EN',
				'Pending EN',
				'Unassigned',
				'Only FR',
				'Weekly EN',
			];
			await expectTitles( onFrench, shown );
			await expectTitles( [ 'Translated FR', 'Only FR' ], hidden );
			await expectTitles(
				[ 'Past EN', 'Weekly EN' ],
				[ 'loop-past', 'event-past' ]
			);
			// Titles, links and dates describe the same post in both layouts.
			for ( const className of [ 'loop-default', 'event-default' ] ) {
				const titleLinks = page.locator(
					`.${ className } .wp-block-post-title a`
				);
				await expect( titleLinks.nth( 0 ) ).toHaveAttribute(
					'href',
					links[ 'Translated FR' ]
				);
				await expect( titleLinks.nth( 1 ) ).toHaveAttribute(
					'href',
					links[ 'Only EN' ]
				);
			}
			const dates = async ( className ) =>
				(
					await page
						.locator( `.${ className } .event-dates` )
						.allTextContents()
				).map( ( text ) => text.trim() );
			expect( await dates( 'loop-default' ) ).toHaveLength(
				onFrench.length
			);
			expect( await dates( 'event-default' ) ).toEqual(
				await dates( 'loop-default' )
			);

			// Pages are cut after the original was chosen.
			await expectTitles( onFrench.slice( 0, 2 ), [ 'loop-paged' ] );
			const pageTwo = new URL( page.url() );
			pageTwo.searchParams.set( 'query-9-page', '2' );
			await page.goto( pageTwo.toString() );
			await expectTitles( onFrench.slice( 2, 4 ), [ 'loop-paged' ] );

			// On an English page, the French-only event is the original.
			await fixtures.open( listPage, en );
			const english = [
				'Translated EN',
				'Only EN',
				'Pending EN',
				'Unassigned',
				'Recategorized EN',
			];
			await expectTitles( [ ...english, 'Only FR', 'Weekly EN' ], shown );
			await expectTitles( [ ...english, 'Weekly EN' ], hidden );

			// The automatic language clause applies when categories are not
			// managed; the original still gets through it.
			await fixtures.configure();
			await fixtures.open( listPage, fr );
			await expectTitles(
				[ 'Only EN', 'Pending EN', 'Unassigned', 'Weekly EN' ],
				shown
			);
			await expect(
				page.locator( '.loop-off .no-events' )
			).toBeVisible();
			await expect(
				page.locator( '.event-off .no-events' )
			).toBeVisible();

			// Once published, the translation is listed in both.
			await openAdminApi( page );
			await apiFetch( page, {
				path: `/wp/v2/fair_event/${ draftFr.id }`,
				method: 'PUT',
				data: { status: 'publish' },
			} );
			await fixtures.configure( managed );
			await fixtures.open( listPage, fr );
			await expectTitles(
				onFrench.map( ( name ) =>
					name === 'Pending EN' ? 'Pending FR' : name
				),
				shown
			);
			await expectTitles(
				[ 'Translated FR', 'Pending FR', 'Only FR' ],
				hidden
			);

			// Without Polylang, the setting changes nothing.
			await fixtures.configure( { default: '' } );
			await fixtures.open( listPage, fr );
			await expectTitles(
				[ ...english, 'Weekly EN' ],
				[ ...shown, ...hidden ]
			);
		} );
	} );

	test.describe( 'combined time periods', () => {
		const suffix = Date.now();
		const fixtures = {};
		const shared = recordTracker();

		// Post-backed past, current and future events in a unique category,
		// so both the Query Loop and the per-event layouts list them. The
		// wide margins keep each in its period whatever the site timezone.
		test.beforeEach( async ( { page } ) => {
			if ( fixtures.category ) {
				return;
			}
			const iso = ( ms ) =>
				new Date( Date.now() + ms )
					.toISOString()
					.slice( 0, 19 )
					.replace( 'T', ' ' );
			const hour = 60 * 60 * 1000;

			fixtures.category = await apiFetch( page, {
				path: '/wp/v2/categories',
				method: 'POST',
				data: { name: `Events List Periods Category ${ suffix }` },
			} );
			shared.term( fixtures.category );
			fixtures.pattern = await apiFetch( page, {
				path: '/wp/v2/blocks',
				method: 'POST',
				data: {
					title: `Events List Periods Pattern ${ suffix }`,
					status: 'publish',
					content:
						'<!-- wp:html --><p class="period-fixture">{{title}}</p><!-- /wp:html -->',
				},
			} );
			shared.post( fixtures.pattern );
			for ( const [ name, start, end ] of [
				[ 'Past', -72 * hour, -71 * hour ],
				[ 'Current', -6 * hour, 6 * hour ],
				[ 'Future', 72 * hour, 73 * hour ],
			] ) {
				const event = await apiFetch( page, {
					path: '/wp/v2/fair_event',
					method: 'POST',
					data: {
						title: `${ name } Period Fixture ${ suffix }`,
						status: 'publish',
						categories: [ fixtures.category.id ],
					},
				} );
				shared.post( event );
				const ensured = await apiFetch( page, {
					path: '/fair-events/v1/event-dates/ensure-for-post',
					method: 'POST',
					data: { post_id: event.id },
				} );
				shared.eventDate( ensured );
				await apiFetch( page, {
					path: `/fair-events/v1/event-dates/${ ensured.id }`,
					method: 'PUT',
					data: {
						title: `${ name } Period Fixture ${ suffix }`,
						...timingFields( iso( start ), iso( end ) ),
						all_day: false,
					},
				} );
			}
		} );

		test.afterAll( () => {
			shared.cleanup();
		} );

		const block = ( selection, pattern, className ) =>
			`<!-- wp:fair-events/events-list ${ JSON.stringify( {
				...selection,
				displayPattern: pattern,
				categories: [ fixtures.category.id ],
				className,
			} ) } /-->`;

		const titles = async ( locator ) =>
			( await locator.allTextContents() ).map( ( text ) =>
				text.replace( ` Period Fixture ${ suffix }`, '' ).trim()
			);

		test( 'lists the union of checked periods once, in both layouts, beside legacy blocks', async ( {
			page,
			records,
		} ) => {
			test.setTimeout( 120_000 );
			const perEvent = `wp_block:${ fixtures.pattern.id }`;
			const queryLoop = 'fair-events/event-list';

			const listPage = await apiFetch( page, {
				path: '/wp/v2/pages',
				method: 'POST',
				data: {
					title: `Events List Periods Page ${ suffix }`,
					status: 'publish',
					content: [
						block(
							{ timeFilters: [ 'current', 'future' ] },
							perEvent,
							'pe-current-future'
						),
						block(
							{ timeFilters: [ 'past', 'current' ] },
							perEvent,
							'pe-past-current'
						),
						block(
							{ timeFilters: [ 'past', 'future' ] },
							perEvent,
							'pe-past-future'
						),
						block( { timeFilters: [] }, perEvent, 'pe-none' ),
						block(
							{ timeFilter: 'all' },
							perEvent,
							'pe-legacy-all'
						),
						block(
							{ timeFilter: 'past' },
							perEvent,
							'pe-legacy-past'
						),
						block(
							{ timeFilters: [ 'current', 'future' ] },
							queryLoop,
							'ql-current-future'
						),
						block(
							{ timeFilters: [ 'past', 'current', 'future' ] },
							queryLoop,
							'ql-all'
						),
						block( { timeFilters: [] }, queryLoop, 'ql-none' ),
						block(
							{ timeFilter: 'ongoing' },
							queryLoop,
							'ql-legacy-ongoing'
						),
					].join( '' ),
				},
			} );
			records.post( listPage );

			await page.goto( listPage.link );
			const rows = ( className ) =>
				page.locator( `.${ className } .period-fixture` );
			const posts = ( className ) =>
				page
					.locator( `.${ className }` )
					.getByText( new RegExp( `Period Fixture ${ suffix }` ) );

			expect( await titles( rows( 'pe-current-future' ) ) ).toEqual( [
				'Current',
				'Future',
			] );
			expect( await titles( rows( 'pe-past-current' ) ) ).toEqual( [
				'Past',
				'Current',
			] );
			expect( await titles( rows( 'pe-past-future' ) ) ).toEqual( [
				'Past',
				'Future',
			] );
			expect( await titles( rows( 'pe-legacy-all' ) ) ).toEqual( [
				'Past',
				'Current',
				'Future',
			] );
			expect( await titles( rows( 'pe-legacy-past' ) ) ).toEqual( [
				'Past',
			] );
			await expect( rows( 'pe-none' ) ).toHaveCount( 0 );
			await expect( page.locator( '.pe-none .no-events' ) ).toHaveText(
				'No events found.'
			);

			expect( await titles( posts( 'ql-current-future' ) ) ).toEqual( [
				'Current',
				'Future',
			] );
			expect( await titles( posts( 'ql-all' ) ) ).toEqual( [
				'Past',
				'Current',
				'Future',
			] );
			expect( await titles( posts( 'ql-legacy-ongoing' ) ) ).toEqual( [
				'Current',
			] );
			await expect( posts( 'ql-none' ) ).toHaveCount( 0 );
			await expect( page.locator( '.ql-none .no-events' ) ).toHaveText(
				'No events found.'
			);
		} );

		test( 'saves checked periods, reopens them, and previews what the page shows', async ( {
			page,
			records,
		} ) => {
			test.setTimeout( 120_000 );
			const listPage = await apiFetch( page, {
				path: '/wp/v2/pages',
				method: 'POST',
				data: {
					title: `Events List Periods Editor ${ suffix }`,
					status: 'publish',
					content: block(
						{ timeFilter: 'upcoming' },
						`wp_block:${ fixtures.pattern.id }`,
						'pe-editor'
					),
				},
			} );
			records.post( listPage );

			const openInspector = async () => {
				await page.goto(
					`/wp-admin/post.php?post=${ listPage.id }&action=edit`
				);
				await page.waitForFunction(
					() =>
						window.wp?.data
							?.select( 'core/block-editor' )
							?.getBlocks()?.length > 0
				);
				await page.evaluate( () => {
					const { dispatch, select } = window.wp.data;
					dispatch( 'core/preferences' ).set(
						'core/edit-post',
						'welcomeGuide',
						false
					);
					dispatch( 'core/block-editor' ).selectBlock(
						select( 'core/block-editor' ).getBlocks()[ 0 ].clientId
					);
					dispatch( 'core/edit-post' ).openGeneralSidebar(
						'edit-post/block'
					);
				} );
				return page.getByRole( 'group', { name: 'Show events' } );
			};

			const previewRows = () =>
				page
					.frameLocator( 'iframe[name="editor-canvas"]' )
					.locator( '.period-fixture' );

			let group = await openInspector();
			await expect(
				group.getByRole( 'checkbox', { name: 'Future' } )
			).toBeChecked();
			await expect(
				group.getByRole( 'checkbox', { name: 'Current' } )
			).not.toBeChecked();

			await group.getByRole( 'checkbox', { name: 'Current' } ).check();
			await expect( previewRows() ).toHaveCount( 2 );
			expect( await titles( previewRows() ) ).toEqual( [
				'Current',
				'Future',
			] );

			await page.evaluate( () =>
				window.wp.data.dispatch( 'core/editor' ).savePost()
			);
			await page.waitForFunction(
				() =>
					! window.wp.data.select( 'core/editor' ).isSavingPost() &&
					! window.wp.data.select( 'core/editor' ).isEditedPostDirty()
			);
			const saved = await apiFetch( page, {
				path: `/wp/v2/pages/${ listPage.id }?context=edit`,
			} );
			expect( saved.content.raw ).toContain(
				'"timeFilters":["current","future"]'
			);

			group = await openInspector();
			await expect(
				group.getByRole( 'checkbox', { name: 'Current' } )
			).toBeChecked();
			await expect(
				group.getByRole( 'checkbox', { name: 'Future' } )
			).toBeChecked();
			await expect(
				group.getByRole( 'checkbox', { name: 'Past' } )
			).not.toBeChecked();

			// Clearing every period empties the preview and asks for one.
			await group.getByRole( 'checkbox', { name: 'Current' } ).uncheck();
			await group.getByRole( 'checkbox', { name: 'Future' } ).uncheck();
			await expect(
				page.locator( '.components-notice' ).filter( {
					hasText: 'Select at least one period to display events.',
				} )
			).toBeVisible();
			await expect(
				page
					.frameLocator( 'iframe[name="editor-canvas"]' )
					.locator( '.pe-editor .no-events, .no-events' )
					.first()
			).toHaveText( 'No events found.' );

			// The saved Current + Future block renders the same on the page
			// (leaving the unsaved empty selection behind).
			page.on( 'dialog', ( dialog ) => dialog.accept() );
			await page.goto( listPage.link );
			expect(
				await titles( page.locator( '.pe-editor .period-fixture' ) )
			).toEqual( [ 'Current', 'Future' ] );
		} );
	} );
} );
