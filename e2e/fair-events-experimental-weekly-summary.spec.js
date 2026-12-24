/**
 * Operator weekly-summary links (#2045): a public page per event feed whose
 * copied text is exactly the "Copy summary" text of an Events Week block on
 * the feed's page that shows only that feed, for the same week.
 *
 * Organizers can give a feed an agenda link and an event-line template
 * (#2581), and operators can edit the message before copying it.
 *
 * Needs a current `npm run build` in fair-events and fair-events-experimental.
 */
import { test, expect } from '@playwright/test';
import { loginAsAdmin } from './support/wp-cli.js';

const ADMIN_PAGE = '/wp-admin/admin.php?page=fair-events-all-events';
// Weeks far from any fixture data other specs create.
const WEEK = '2036-W20';
const EMPTY_WEEK = '2036-W22';
// 2032 has 53 ISO weeks; its last one ends in 2033.
const LAST_WEEK = '2032-W53';
const FIRST_WEEK = '2033-W01';

const suffix = Date.now();
const COMMUNITIES = [ 'valencia', 'madrid', 'barcelona' ];
const created = {
	pages: [],
	posts: [],
	eventDates: [],
	categories: [],
	feeds: [],
};
const fixtures = {};
/** Each feed's ID by its slug, for the editor's `whatsapp` parameter. */
const feedIds = {};

/** Call the REST API from an admin page, so apiFetch sends the nonce. */
const adminApiFetch = ( page, options ) =>
	page.evaluate( ( opts ) => window.wp.apiFetch( opts ), options );

const operatorPath = ( feed, week ) =>
	`/fair-events-weekly-summary/${ feed }/` +
	( week !== undefined ? `?week=${ encodeURIComponent( week ) }` : '' );

/** The same link in its plain-permalink form. */
const plainOperatorPath = ( feed, week ) =>
	`/?fair_weekly_summary=${ feed }&week=${ encodeURIComponent( week ) }`;

/** The block's own copy-summary text for a page and week. */
async function blockSummary( page, slug, week ) {
	await page.goto(
		`/${ slug }/` +
			( week ? `?week_view=${ encodeURIComponent( week ) }` : '' )
	);
	return page
		.locator( '.fair-events-copy-summary-btn' )
		.getAttribute( 'data-summary' );
}

/** The operator page's summary text. */
async function operatorSummary( page, feed, week ) {
	await page.goto( operatorPath( feed, week ) );
	return page.locator( '.fair-weekly-summary__text' ).inputValue();
}

const NOTIFICATIONS =
	'/wp-admin/admin.php?page=fair-events-event-notifications';

/** A feed's summary editor has loaded: its view and heading are shown. */
async function expectFeedEditor( page, feed ) {
	await expect( page ).toHaveURL(
		( url ) =>
			url.searchParams.get( 'whatsapp' ) === String( feedIds[ feed ] )
	);
	// The heading renders only once the feed's data has loaded.
	await expect(
		page.getByRole( 'heading', {
			name: `WhatsApp — Weekly feed ${ feed }`,
		} )
	).toBeVisible();
}

/**
 * Open a feed's WhatsApp editor from the notification list, found by its
 * name: a disabled feed is not offered by the feed filter. The view
 * changes in place, without loading another page.
 */
async function openFeedEditor( page, feed ) {
	await page.goto(
		`${ NOTIFICATIONS }&s=${ encodeURIComponent( `Weekly feed ${ feed }` ) }`
	);
	await page
		.getByRole( 'region', { name: 'Notifications', exact: true } )
		.getByRole( 'link', { name: `Weekly feed ${ feed }`, exact: true } )
		.click();
	await expectFeedEditor( page, feed );
}

/** Reload a feed's editor and wait until it has loaded again. */
async function reloadFeedEditor( page, feed ) {
	await page.reload();
	await expectFeedEditor( page, feed );
}

const weekBlock = ( attrs ) =>
	`<!-- wp:fair-events/events-week ${ JSON.stringify( {
		showCopySummary: true,
		...attrs,
	} ) } /-->`;

test.describe( 'Fair Events Experimental — operator weekly summary', () => {
	test.setTimeout( 120_000 );

	test.beforeAll( async ( { browser } ) => {
		const page = await browser.newPage();
		await loginAsAdmin( page );
		await page.goto( ADMIN_PAGE );
		await page.waitForFunction( () => window.wp?.apiFetch );

		const createPage = async ( slug, title, content, extra = {} ) => {
			const created_page = await adminApiFetch( page, {
				path: '/wp/v2/pages',
				method: 'POST',
				data: {
					title,
					slug,
					status: 'publish',
					content,
					...extra,
				},
			} );
			created.pages.push( created_page.id );
			return {
				id: created_page.id,
				slug: new URL( created_page.link ).pathname.replace(
					/^\/|\/$/g,
					''
				),
			};
		};
		const createFeed = async ( slug, categoryId, data = {} ) => {
			const feed = await adminApiFetch( page, {
				path: '/fair-events/v1/sources',
				method: 'POST',
				data: {
					name: `Weekly feed ${ slug }`,
					slug,
					enabled: true,
					data_sources: [
						{
							source_type: 'categories',
							config: { category_ids: [ categoryId ] },
						},
					],
					...data,
				},
			} );
			created.feeds.push( feed.id );
			feedIds[ feed.slug ] = feed.id;
			return feed.slug;
		};
		const createEventDate = async ( data ) => {
			const eventDate = await adminApiFetch( page, {
				path: '/fair-events/v1/event-dates',
				method: 'POST',
				data: { all_day: false, ...data },
			} );
			created.eventDates.push( eventDate.id );
			return eventDate;
		};
		const linkedEvent = async ( title, status, category, dates ) => {
			const post = await adminApiFetch( page, {
				path: '/wp/v2/fair_event',
				method: 'POST',
				data: { title, status },
			} );
			created.posts.push( post.id );
			const eventDate = await createEventDate( {
				title,
				link_type: 'post',
				categories: [ category ],
				...dates,
			} );
			await adminApiFetch( page, {
				path: `/fair-events/v1/event-dates/${ eventDate.id }`,
				method: 'PUT',
				data: { event_id: post.id },
			} );
		};

		for ( const community of COMMUNITIES ) {
			const category = await adminApiFetch( page, {
				path: '/wp/v2/categories',
				method: 'POST',
				data: { name: `Weekly ${ community } ${ suffix }` },
			} );
			created.categories.push( category.id );

			const titles = {
				timed: `Jam in the park — ${ community } ${ suffix }`,
				apostrophe: `Teachers' "open" class ${ community } ${ suffix }`,
				multiday: `Weekend retreat ${ community } ${ suffix }`,
				series: `Daily handstands ${ community } ${ suffix }`,
				boundary: `New Year jam ${ community } ${ suffix }`,
				draft: `Draft plan ${ community } ${ suffix }`,
				private: `Private rehearsal ${ community } ${ suffix }`,
			};

			await createEventDate( {
				title: titles.timed,
				start_date: '2036-05-13',
				start_time: '18:00:00',
				end_date: '2036-05-13',
				end_time: '20:00:00',
				categories: [ category.id ],
			} );
			await linkedEvent( titles.apostrophe, 'publish', category.id, {
				start_date: '2036-05-14',
				start_time: '19:30:00',
				end_date: '2036-05-14',
				end_time: '21:00:00',
			} );
			await createEventDate( {
				title: titles.multiday,
				start_date: '2036-05-16',
				end_date: '2036-05-18',
				all_day: true,
				categories: [ category.id ],
			} );
			const series = await createEventDate( {
				title: titles.series,
				start_date: '2036-05-12',
				start_time: '08:00:00',
				end_date: '2036-05-12',
				end_time: '09:00:00',
				categories: [ category.id ],
			} );
			await adminApiFetch( page, {
				path: `/fair-events/v1/event-dates/${ series.id }`,
				method: 'PUT',
				data: { rrule: 'FREQ=DAILY;COUNT=3' },
			} );
			await createEventDate( {
				title: titles.boundary,
				start_date: '2032-12-31',
				start_time: '22:00:00',
				end_date: '2033-01-01',
				end_time: '02:00:00',
				categories: [ category.id ],
			} );
			await linkedEvent( titles.draft, 'draft', category.id, {
				start_date: '2036-05-15',
				start_time: '10:00:00',
				end_date: '2036-05-15',
				end_time: '11:00:00',
			} );
			await linkedEvent( titles.private, 'private', category.id, {
				start_date: '2036-05-15',
				start_time: '12:00:00',
				end_date: '2036-05-15',
				end_time: '13:00:00',
			} );

			// The feed's page shows an Events Week block with only that
			// feed: the calendar whose summary the operator page matches.
			const feedSlug = `weekly-${ community }-${ suffix }`;
			const feedPage = await createPage(
				`weekly-${ community }-${ suffix }`,
				`Acro agenda ${ community }'s week`,
				weekBlock( { eventSources: [ feedSlug ] } )
			);
			const feed = await createFeed( feedSlug, category.id, {
				page_id: feedPage.id,
			} );
			fixtures[ community ] = { slug: feedPage.slug, feed, titles };
		}

		const firstCategory = created.categories[ 0 ];
		const privatePage = await createPage(
			`weekly-private-${ suffix }`,
			'Private calendar',
			'',
			{ status: 'private' }
		);
		const protectedPage = await createPage(
			`weekly-protected-${ suffix }`,
			'Protected calendar',
			'',
			{ password: 'secret' }
		);
		const publicPage = await createPage(
			`weekly-disabled-${ suffix }`,
			'Calendar of a disabled feed',
			''
		);
		fixtures.disabled = await createFeed(
			`weekly-disabled-${ suffix }`,
			firstCategory,
			{ enabled: false, page_id: publicPage.id }
		);
		fixtures.pageless = await createFeed(
			`weekly-pageless-${ suffix }`,
			firstCategory
		);
		fixtures.privateFeed = await createFeed(
			`weekly-private-${ suffix }`,
			firstCategory,
			{ page_id: privatePage.id }
		);
		fixtures.protectedFeed = await createFeed(
			`weekly-protected-${ suffix }`,
			firstCategory,
			{ page_id: protectedPage.id }
		);
		await page.close();
	} );

	test.afterAll( async ( { browser } ) => {
		const page = await browser.newPage();
		await loginAsAdmin( page );
		await page.goto( ADMIN_PAGE );
		await page.waitForFunction( () => window.wp?.apiFetch );
		const remove = ( path ) =>
			adminApiFetch( page, { path, method: 'DELETE' } ).catch( () => {} );
		for ( const id of created.feeds ) {
			await remove( `/fair-events/v1/sources/${ id }` );
		}
		for ( const id of created.eventDates ) {
			await remove( `/fair-events/v1/event-dates/${ id }` );
		}
		for ( const id of created.posts ) {
			await remove( `/wp/v2/fair_event/${ id }?force=true` );
		}
		for ( const id of created.pages ) {
			await remove( `/wp/v2/pages/${ id }?force=true` );
		}
		for ( const id of created.categories ) {
			await remove( `/wp/v2/categories/${ id }?force=true` );
		}
		await page.close();
	} );

	test( 'copied text matches each feed’s Events Week block exactly', async ( {
		page,
	} ) => {
		for ( const community of COMMUNITIES ) {
			const { slug, feed, titles } = fixtures[ community ];
			const expected = await blockSummary( page, slug, WEEK );
			const actual = await operatorSummary( page, feed, WEEK );

			expect( actual ).toBe( expected );
			const lines = actual.split( '\n' );
			expect( lines[ 0 ] ).toContain(
				`Acro agenda ${ community }’s week`
			);
			expect( lines[ 0 ] ).toContain( `/${ slug }/` );
			// Timed, multi-day, recurring and post-linked events, in order.
			expect( actual ).toContain( titles.timed );
			expect( actual ).toContain( titles.apostrophe );
			expect( actual ).toContain( titles.multiday );
			expect(
				lines.filter( ( line ) => line.includes( titles.series ) )
			).toHaveLength( 3 );
			expect( lines ).toHaveLength( 1 + 3 + 3 );

			// Other communities' events stay out.
			for ( const other of COMMUNITIES.filter(
				( c ) => c !== community
			) ) {
				expect( actual ).not.toContain(
					fixtures[ other ].titles.timed
				);
			}
		}
	} );

	test( 'lists only public events, for visitors and logged-in organizers alike', async ( {
		page,
	} ) => {
		const { feed, titles } = fixtures.valencia;
		for ( const loggedIn of [ false, true ] ) {
			if ( loggedIn ) {
				await loginAsAdmin( page );
			}
			await page.goto( operatorPath( feed, WEEK ) );
			const main = page.locator( 'main.fair-weekly-summary' );
			await expect(
				main.getByText( titles.timed ).first()
			).toBeVisible();
			await expect( main ).not.toContainText( titles.draft );
			await expect( main ).not.toContainText( titles.private );
			expect(
				await page.locator( '.fair-weekly-summary__text' ).inputValue()
			).not.toContain( titles.draft );
		}
	} );

	test( 'identifies the feed, page and week, and navigates across a year boundary', async ( {
		page,
	} ) => {
		const { slug, feed, titles } = fixtures.madrid;
		const range = await page
			.goto( `/${ slug }/?week_view=${ LAST_WEEK }` )
			.then( () => page.locator( '.navigation-title' ).textContent() );

		await page.goto( operatorPath( feed, LAST_WEEK ) );
		await expect( page.locator( '.fair-weekly-summary__feed' ) ).toHaveText(
			`Event feed: Weekly feed ${ feed }`
		);
		await expect(
			page.getByRole( 'heading', { level: 1, name: /madrid/i } )
		).toBeVisible();
		await expect(
			page.locator( '.fair-weekly-summary__source' )
		).toContainText( `/${ slug }/` );
		await expect(
			page.locator( '.fair-weekly-summary__range strong' )
		).toHaveText( range.trim() );
		await expect( page.getByText( 'Week 53, 2032' ) ).toBeVisible();
		await expect(
			page
				.locator( '.fair-weekly-summary__events' )
				.getByText( titles.boundary )
		).toBeVisible();
		expect(
			await page.locator( '.fair-weekly-summary__text' ).inputValue()
		).toBe( await blockSummary( page, slug, LAST_WEEK ) );

		await page.goto( operatorPath( feed, LAST_WEEK ) );
		await page.getByRole( 'link', { name: 'Next week' } ).click();
		await expect( page.getByText( 'Week 1, 2033' ) ).toBeVisible();
		const next = new URL( page.url() );
		expect( next.pathname ).toBe(
			`/fair-events-weekly-summary/${ feed }/`
		);
		expect( next.searchParams.get( 'week' ) ).toBe( FIRST_WEEK );
		expect(
			await page.locator( '.fair-weekly-summary__text' ).inputValue()
		).toBe( await blockSummary( page, slug, FIRST_WEEK ) );

		await page.goto( operatorPath( feed, FIRST_WEEK ) );
		await page.getByRole( 'link', { name: 'Previous week' } ).click();
		await expect( page.getByText( 'Week 53, 2032' ) ).toBeVisible();
	} );

	test( 'falls back to the current week for a missing or invalid week', async ( {
		page,
	} ) => {
		const { slug, feed } = fixtures.barcelona;
		const current = await blockSummary( page, slug );

		expect( await operatorSummary( page, feed ) ).toBe( current );
		await expect( page.getByText( 'is not a valid week' ) ).toHaveCount(
			0
		);

		for ( const invalid of [ '2027-W53', 'next-week' ] ) {
			expect( await operatorSummary( page, feed, invalid ) ).toBe(
				current
			);
			await expect(
				page.getByText( `“${ invalid }” is not a valid week` )
			).toBeVisible();
		}
	} );

	test( 'explains an empty week and keeps the heading-only summary', async ( {
		page,
	} ) => {
		const { slug, feed } = fixtures.valencia;
		const expected = await blockSummary( page, slug, EMPTY_WEEK );

		await page.goto( operatorPath( feed, EMPTY_WEEK ) );
		await expect(
			page.getByText( 'There are no public events this week.' )
		).toBeVisible();
		const text = await page
			.locator( '.fair-weekly-summary__text' )
			.inputValue();
		expect( text ).toBe( expected );
		expect( text.split( '\n' ) ).toHaveLength( 1 );
		await expect(
			page.getByRole( 'button', { name: 'Copy WhatsApp message' } )
		).toBeEnabled();
	} );

	test( 'refuses unknown, disabled, page-less and non-public feeds', async ( {
		page,
	} ) => {
		const notPublic = 'must be published and publicly visible';
		const cases = [
			[
				`weekly-unknown-${ suffix }`,
				'doesn’t match an enabled event feed',
			],
			[ 'Not-A-Slug', 'doesn’t match an enabled event feed' ],
			[ fixtures.disabled, 'doesn’t match an enabled event feed' ],
			[ fixtures.pageless, 'This event feed has no page' ],
			[ fixtures.privateFeed, notPublic ],
			[ fixtures.protectedFeed, notPublic ],
		];
		const expectUnavailable = async ( feed, message ) => {
			const response = await page.goto( operatorPath( feed, WEEK ) );
			expect( response.status() ).toBe( 404 );
			await expect( page.getByRole( 'alert' ) ).toContainText( message );
			await expect(
				page.locator( '.fair-weekly-summary__text' )
			).toHaveCount( 0 );
		};
		for ( const [ feed, message ] of cases ) {
			await expectUnavailable( feed, message );
		}

		// A logged-in organizer can open the private page, but not as a
		// public summary.
		await loginAsAdmin( page );
		await expectUnavailable( fixtures.privateFeed, notPublic );
	} );

	test( 'serves the plain-permalink form of the link', async ( { page } ) => {
		const { slug, feed } = fixtures.valencia;
		const expected = await blockSummary( page, slug, WEEK );

		await page.goto( plainOperatorPath( feed, WEEK ) );
		expect(
			await page.locator( '.fair-weekly-summary__text' ).inputValue()
		).toBe( expected );
		await expect( page.getByText( 'Week 20, 2036' ) ).toBeVisible();
	} );

	test( 'opens each feed’s WhatsApp summary from Event notifications', async ( {
		page,
	} ) => {
		await loginAsAdmin( page );

		// Event Feeds leaves the summary to Event notifications (#2579).
		await page.goto( '/wp-admin/admin.php?page=fair-events-sources' );
		await expect(
			page.getByRole( 'link', {
				name: `Weekly feed ${ fixtures.barcelona.feed }`,
				exact: true,
			} )
		).toBeVisible();
		await expect(
			page.getByRole( 'columnheader', { name: 'WhatsApp' } )
		).toHaveCount( 0 );

		const summaryLink = { name: /Open WhatsApp summary/ };
		const hrefs = {};
		for ( const community of COMMUNITIES ) {
			const { feed } = fixtures[ community ];
			await openFeedEditor( page, feed );
			hrefs[ community ] = await page
				.getByRole( 'link', summaryLink )
				.getAttribute( 'href' );
			expect( new URL( hrefs[ community ] ).pathname ).toBe(
				`/fair-events-weekly-summary/${ feed }/`
			);
			await expect(
				page.getByRole( 'button', { name: /Copy link/ } )
			).toBeVisible();
		}

		for ( const [ feed, reason ] of [
			[ fixtures.disabled, 'The event feed is disabled' ],
			[ fixtures.pageless, 'The event feed has no page' ],
			[ fixtures.privateFeed, 'page is no longer public' ],
			[ fixtures.protectedFeed, 'page is no longer public' ],
		] ) {
			await openFeedEditor( page, feed );
			await expect( page.getByRole( 'link', summaryLink ) ).toHaveCount(
				0
			);
			await expect(
				page.getByRole( 'button', { name: 'Open WhatsApp summary' } )
			).toHaveAccessibleDescription( new RegExp( reason ) );
			await expect(
				page.getByRole( 'link', {
					name: 'Open the feed in Event Feeds',
				} )
			).toHaveAttribute( 'href', /page=fair-events-source-view/ );
		}

		// The summary itself opens as before.
		const { slug, feed } = fixtures.barcelona;
		await page.goto( hrefs.barcelona );
		await expect( page.locator( '.fair-weekly-summary__feed' ) ).toHaveText(
			`Event feed: Weekly feed ${ feed }`
		);
		expect(
			await page.locator( '.fair-weekly-summary__text' ).inputValue()
		).toBe( await blockSummary( page, slug ) );
	} );

	test( 'copies the summary to the clipboard', async ( {
		page,
		context,
	} ) => {
		await context.grantPermissions( [
			'clipboard-read',
			'clipboard-write',
		] );
		const { slug, feed } = fixtures.valencia;
		const expected = await blockSummary( page, slug, WEEK );
		const requests = [];
		await page.goto( operatorPath( feed, WEEK ) );
		await expect(
			page.getByText( 'Weekly summary for WhatsApp' )
		).toBeVisible();
		await expect(
			page.getByRole( 'heading', { level: 2, name: 'WhatsApp message' } )
		).toBeVisible();
		await expect(
			page.getByText(
				/Edit the message here if this week needs it, copy it, then paste it into your WhatsApp group or community\. Your edits apply only to this copy/
			)
		).toBeVisible();
		page.on( 'request', ( request ) => {
			if ( request.method() !== 'GET' ) {
				requests.push( `${ request.method() } ${ request.url() }` );
			}
		} );

		await page
			.getByRole( 'button', { name: 'Copy WhatsApp message' } )
			.click();

		await expect( page.getByRole( 'status' ) ).toHaveText(
			'Message copied. Paste it into WhatsApp.'
		);
		expect(
			await page.evaluate( () => navigator.clipboard.readText() )
		).toBe( expected );
		// Copying is local: nothing is posted anywhere.
		expect( requests ).toEqual( [] );
	} );

	test( 'saves and copies a customized WhatsApp summary', async ( {
		page,
		context,
	} ) => {
		await context.grantPermissions( [
			'clipboard-read',
			'clipboard-write',
		] );
		const { slug, feed } = fixtures.madrid;
		const generated = await blockSummary( page, slug, WEEK );
		const untouched = await blockSummary(
			page,
			fixtures.valencia.slug,
			WEEK
		);
		const title = `Acro & friends ${ suffix }`;
		const header = 'Hi all! 👋\nBring water &amp; snacks — <3';
		const footer = 'See you there.\n“Questions?” Ask in the group.';

		await loginAsAdmin( page );
		const fields = {
			title: () => page.getByLabel( 'Message title' ),
			header: () => page.getByLabel( 'Text above the list of events' ),
			footer: () => page.getByLabel( 'Text below the list of events' ),
		};

		let anonymous;

		try {
			await openFeedEditor( page, feed );
			await fields.title().fill( title );
			await fields.header().fill( header );
			await fields.footer().fill( footer );
			await page
				.getByRole( 'button', { name: 'Save summary wording' } )
				.click();
			await expect(
				page
					.locator( '.components-notice' )
					.getByText( /Summary wording saved/ )
			).toBeVisible();

			// The saved wording is there after reloading.
			await reloadFeedEditor( page, feed );
			await expect( fields.title() ).toHaveValue( title );
			await expect( fields.header() ).toHaveValue( header );
			await expect( fields.footer() ).toHaveValue( footer );

			const href = await page
				.getByRole( 'link', { name: /Open WhatsApp summary/ } )
				.getAttribute( 'href' );
			const url = new URL( href );
			url.searchParams.set( 'week', WEEK );

			// The original link opens the customized summary, anonymously.
			anonymous = await page.context().browser().newContext();
			await anonymous.grantPermissions(
				[ 'clipboard-read', 'clipboard-write' ],
				{ origin: url.origin }
			);
			const visitor = await anonymous.newPage();
			await visitor.goto( url.toString() );
			await expect(
				visitor.getByRole( 'heading', { level: 1 } )
			).toHaveText( title );
			await expect(
				visitor.locator( '.fair-weekly-summary__wording--header' )
			).toHaveText( header );
			await expect(
				visitor.locator( '.fair-weekly-summary__wording--footer' )
			).toHaveText( footer );

			const [ heading, ...events ] = generated.split( '\n' );
			const expected = [
				heading.replace( /^.* \(/, `${ title } (` ),
				header,
				events.join( '\n' ),
				footer,
			].join( '\n\n' );
			await visitor
				.getByRole( 'button', { name: 'Copy WhatsApp message' } )
				.click();
			await expect( visitor.getByRole( 'status' ) ).toHaveText(
				'Message copied. Paste it into WhatsApp.'
			);
			expect(
				await visitor.evaluate( () => navigator.clipboard.readText() )
			).toBe( expected );

			// Another feed keeps its default message.
			expect(
				await operatorSummary( page, fixtures.valencia.feed, WEEK )
			).toBe( untouched );
		} finally {
			await anonymous?.close();
			await page.goto( ADMIN_PAGE );
			await page.waitForFunction( () => window.wp?.apiFetch );
			await adminApiFetch( page, {
				path: `/fair-events-experimental/v1/whatsapp/reminders/${ feedIds[ feed ] }/summary`,
				method: 'PUT',
				data: { title: '', header: '', footer: '' },
			} );
		}
		expect( await operatorSummary( page, feed, WEEK ) ).toBe( generated );
	} );

	test( 'builds the agenda from a saved link and event line, and copies one-off edits (#2581)', async ( {
		page,
	} ) => {
		const LINK = 'https://lamutable.es/eventos/';
		const TEMPLATE = '* *{weekday}, {time}, {title}:* {url}';
		const { slug, feed } = fixtures.barcelona;
		const generated = await blockSummary( page, slug, WEEK );
		const untouched = await operatorSummary(
			page,
			fixtures.valencia.feed,
			WEEK
		);
		const [ heading, ...lines ] = generated.split( '\n' );
		// The generated lines, rebuilt with the template: same order,
		// weekday, time (none for all-day), title and occurrence link.
		const templated = lines.map( ( line ) => {
			const match = line.match(
				/^\* ([^,]+)(?:, (\d\d:\d\d))?, (.*?)(?:: (https?:\S+))?$/
			);
			expect( match, line ).not.toBeNull();
			const [ , weekday, time = '', title, url = '' ] = match;
			return `* *${ weekday }, ${ time }, ${ title }:* ${ url }`;
		} );
		expect( templated.some( ( line ) => line.includes( ', , ' ) ) ).toBe(
			true
		);
		const expected = [
			heading.replace( /\([^)]*\), /, `(${ LINK }), ` ),
			...templated,
		].join( '\n' );

		await loginAsAdmin( page );
		const link = () => page.getByLabel( 'Agenda link' );
		const line = () => page.getByLabel( 'Event line' );
		let anonymous;

		try {
			await openFeedEditor( page, feed );
			await link().fill( LINK );
			await line().fill( '* {day} {title}' );
			await expect(
				page.getByText(
					'{day} is not an available placeholder. Use {weekday}, {time}, {title}, {url}.'
				)
			).toBeVisible();
			await line().fill( TEMPLATE );
			await page
				.getByRole( 'button', { name: 'Save summary wording' } )
				.click();
			await expect(
				page
					.locator( '.components-notice' )
					.getByText( /Summary wording saved/ )
			).toBeVisible();

			// Wait for the editor before reading its saved values.
			await reloadFeedEditor( page, feed );
			await expect( link() ).toHaveValue( LINK );
			await expect( line() ).toHaveValue( TEMPLATE );

			const href = await page
				.getByRole( 'link', { name: /Open WhatsApp summary/ } )
				.getAttribute( 'href' );
			const url = new URL( href );
			url.searchParams.set( 'week', WEEK );

			anonymous = await page.context().browser().newContext();
			await anonymous.grantPermissions(
				[ 'clipboard-read', 'clipboard-write' ],
				{ origin: url.origin }
			);
			const visitor = await anonymous.newPage();
			await visitor.goto( url.toString() );
			const message = visitor.locator( '.fair-weekly-summary__text' );
			await expect( message ).toHaveValue( expected );
			await expect(
				visitor.locator( '.fair-weekly-summary__source a' )
			).toHaveAttribute( 'href', LINK );

			// A one-off edit, with emoji, line breaks and markers, is
			// copied exactly; a stale confirmation goes when it changes.
			const copy = visitor.getByRole( 'button', {
				name: 'Copy WhatsApp message',
			} );
			await copy.click();
			await expect( visitor.getByRole( 'status' ) ).toHaveText(
				'Message copied. Paste it into WhatsApp.'
			);
			const edited =
				expected.replace(
					templated[ 0 ],
					`${ templated[ 0 ] } en *La Mutable* 🎪`
				) + '\n\n_¡Nos vemos!_ 🤸\n';
			await message.fill( edited );
			await expect( visitor.getByRole( 'status' ) ).toHaveText( '' );
			await copy.click();
			await expect( visitor.getByRole( 'status' ) ).toHaveText(
				'Message copied. Paste it into WhatsApp.'
			);
			expect(
				await visitor.evaluate( () => navigator.clipboard.readText() )
			).toBe( edited );

			// The edit isn't saved: reopening shows the generated message.
			await visitor.reload();
			await expect( message ).toHaveValue( expected );

			// Another feed keeps its default message.
			expect(
				await operatorSummary( page, fixtures.valencia.feed, WEEK )
			).toBe( untouched );
		} finally {
			await anonymous?.close();
			await page.goto( ADMIN_PAGE );
			await page.waitForFunction( () => window.wp?.apiFetch );
			await adminApiFetch( page, {
				path: `/fair-events-experimental/v1/whatsapp/reminders/${ feedIds[ feed ] }/summary`,
				method: 'PUT',
				data: {
					title: '',
					header: '',
					footer: '',
					link: '',
					line_template: '',
				},
			} );
		}
		expect( await operatorSummary( page, feed, WEEK ) ).toBe( generated );
	} );

	test( 'opens a feed’s editor when the WhatsApp script arrives late (#2850)', async ( {
		page,
	} ) => {
		const { feed } = fixtures.valencia;
		await loginAsAdmin( page );
		// The companion script registers the filter the page reads on its
		// first render. Arriving after that render left the page saying
		// Fair Events Experimental was not active.
		await page.route(
			'**/build/admin/event-notifications-whatsapp/index.js*',
			async ( route ) => {
				await new Promise( ( resolve ) => setTimeout( resolve, 1500 ) );
				await route.continue();
			}
		);

		await page.goto( `${ NOTIFICATIONS }&whatsapp=${ feedIds[ feed ] }` );

		await expectFeedEditor( page, feed );
		await expect( page.getByLabel( 'Agenda link' ) ).toBeVisible();
		await expect( page.getByText( /which is not active/ ) ).toHaveCount(
			0
		);
	} );

	test( 'offers manual copying when the clipboard is unavailable', async ( {
		page,
	} ) => {
		await page.addInitScript( () => {
			Object.defineProperty( navigator, 'clipboard', {
				value: {
					writeText: () =>
						Promise.reject(
							new DOMException( 'Denied', 'NotAllowedError' )
						),
				},
			} );
		} );
		const { feed } = fixtures.valencia;
		await page.goto( operatorPath( feed, WEEK ) );

		await page
			.getByRole( 'button', { name: 'Copy WhatsApp message' } )
			.click();

		await expect( page.getByRole( 'status' ) ).toContainText(
			'Couldn’t copy automatically.'
		);
		const textarea = page.locator( '.fair-weekly-summary__text' );
		await expect( textarea ).toBeFocused();
		const selected = await textarea.evaluate( ( el ) =>
			el.value.slice( el.selectionStart, el.selectionEnd )
		);
		expect( selected ).toBe( await textarea.inputValue() );
	} );

	test( 'fits a phone screen without horizontal scrolling', async ( {
		page,
	} ) => {
		await page.setViewportSize( { width: 375, height: 812 } );
		const { feed, titles } = fixtures.valencia;
		await page.goto( operatorPath( feed, WEEK ) );

		await expect(
			page.getByText( titles.apostrophe ).first()
		).toBeVisible();
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth
		);
		expect( overflow ).toBe( false );
		const button = await page
			.getByRole( 'button', { name: 'Copy WhatsApp message' } )
			.boundingBox();
		expect( button.width ).toBeGreaterThan( 300 );
	} );
} );
