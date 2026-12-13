/**
 * API tests for the Marketing overview's event dates (#2731):
 * `GET /fair-events/v1/marketing-overview/events`.
 *
 * In a site timezone far from UTC, asset-free dates qualify when they start
 * from today through day 30, inclusive; day 31 and a date that started
 * yesterday and is still running do not. Dates with saved marketing or
 * production assets qualify whatever their date or status. Recurring
 * siblings are counted on their own, a production video counts once
 * across its revisions, and production-only dates link to the Production
 * tab while it is available. Removing a date's last asset moves it to
 * "nothing prepared" inside the window and out of the list outside it.
 * Organizers without access to an event do not see its dates, and
 * non-organizers cannot read the route. Production storage that was never
 * installed, or Team Members turned off after saving production assets,
 * both still load.
 */
import { test, expect, request } from '@playwright/test';
import {
	BASE_URL,
	CLEANUP_HOOK_TIMEOUT_MS,
	EVENT_DATES_PATH,
	adminHeaders,
	assetsPath,
	cleanupMarketingFixtures,
	evalJson,
	setBundles,
	wp,
} from './helpers/marketing-fixtures.js';
import { createSubscriber } from './helpers/team-event-fixtures.js';

const OVERVIEW_PATH = '/wp-json/fair-events/v1/marketing-overview/events';
// UTC+14: the site's calendar day differs from UTC's for most of the day.
const TIMEZONE = 'Pacific/Kiritimati';
const USER_PASSWORD = 'Test-password-2731!';
const PRODUCTION_VERSION_OPTION =
	'fair_events_experimental_production_assets_db_version';

/**
 * A site-local Y-m-d some days after another.
 *
 * @param {string} ymd  Start day.
 * @param {number} days Days to add (negative to go back).
 * @return {string} Y-m-d.
 */
const addDays = ( ymd, days ) => {
	const date = new Date( `${ ymd }T00:00:00Z` );
	date.setUTCDate( date.getUTCDate() + days );
	return date.toISOString().slice( 0, 10 );
};

test.describe( 'MarketingOverviewController', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let anon;
	let today;
	let previousTimezone;
	const eventDateIds = [];
	const postIds = [];
	const userIds = [];

	const createDate = async ( label, startDate, extra = {} ) => {
		const res = await api.post( EVENT_DATES_PATH, {
			headers: adminHeaders,
			data: {
				title: `Overview ${ label } ${ Date.now() }`,
				start_date: startDate,
				start_time: '18:00:00',
				end_date: startDate,
				end_time: '20:00:00',
				...extra,
			},
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		const occurrenceIds = ( body.generated_occurrences || [] ).map(
			( occurrence ) => occurrence.id
		);
		eventDateIds.push( body.id, ...occurrenceIds );
		return { id: body.id, occurrenceIds };
	};

	const setRow = ( id, fields ) =>
		wp(
			'eval',
			`global $wpdb; $wpdb->update( $wpdb->prefix . 'fair_event_dates', json_decode( '${ JSON.stringify(
				fields
			) }', true ), array( 'id' => ${ Number( id ) } ) );`
		);

	const addMarketingAsset = async ( eventDateId ) => {
		const res = await api.post( assetsPath( eventDateId ), {
			headers: adminHeaders,
			data: { label: 'Instagram post', text: 'Coming soon' },
		} );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 201 );
		return body.id;
	};

	const deleteMarketingAsset = async ( eventDateId, assetId ) => {
		const res = await api.delete(
			`${ assetsPath( eventDateId ) }/${ assetId }`,
			{ headers: adminHeaders }
		);
		expect( res.status() ).toBe( 200 );
	};

	/** A production video with the given number of revisions. */
	const addProductionVideo = ( eventDateId, revisions ) =>
		evalJson(
			`$r = new \\FairEventsExperimental\\Models\\ProductionAssetRepository();
			$id = $r->insert( array( 'event_date_id' => ${ Number(
				eventDateId
			) }, 'kind' => 'video', 'title' => 'Teaser', 'created_by' => 1 ) );
			for ( $i = 1; $i <= ${ Number(
				revisions
			) }; $i++ ) { $r->insert_revision( $id, 990000 + $i, 1 ); }
			echo 'JSON:' . wp_json_encode( $id );`
		);

	const overview = async ( headers = adminHeaders ) => {
		const res = await api.get( OVERVIEW_PATH, { headers } );
		const body = await res.json();
		expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
		return body;
	};

	const rowsById = async ( headers ) =>
		Object.fromEntries(
			( await overview( headers ) ).map( ( row ) => [ row.id, row ] )
		);

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		anon = await request.newContext( { baseURL: BASE_URL } );
		await setBundles( { 'marketing-assets': true, 'team-members': true } );
		previousTimezone = ( await wp( 'option', 'get', 'timezone_string' ) )
			.trim()
			.replace( /^Error.*$/, '' );
		await wp( 'option', 'update', 'timezone_string', TIMEZONE );
		today = await evalJson(
			"echo 'JSON:' . wp_json_encode( current_time( 'Y-m-d' ) );"
		);
	} );

	test.afterAll( async () => {
		test.setTimeout( CLEANUP_HOOK_TIMEOUT_MS );
		await wp( 'option', 'update', 'timezone_string', previousTimezone );
		await cleanupMarketingFixtures( {
			eventDateIds,
			postIds,
			userIds,
			contexts: [ api, anon ],
		} );
	} );

	test( 'lists dates with assets anywhere and asset-free dates from today through day 30', async () => {
		const todayDate = await createDate( 'today', today );
		const day30 = await createDate( 'day 30', addDays( today, 30 ) );
		const day31 = await createDate( 'day 31', addDays( today, 31 ) );
		const day31Production = await createDate(
			'day 31 production',
			addDays( today, 31 )
		);
		const running = await createDate( 'running', addDays( today, -1 ), {
			end_date: addDays( today, 1 ),
		} );
		const older = await createDate( 'older', addDays( today, -60 ) );
		const draft = await createDate( 'draft', addDays( today, 5 ) );
		const cancelled = await createDate( 'cancelled', addDays( today, 10 ) );
		const cancelledEmpty = await createDate(
			'cancelled empty',
			addDays( today, 11 )
		);

		await setRow( draft.id, { publication_status: 'draft' } );
		await setRow( cancelled.id, { status: 'cancelled' } );
		await setRow( cancelledEmpty.id, { status: 'cancelled' } );
		await addMarketingAsset( older.id );
		await addMarketingAsset( cancelled.id );
		await addProductionVideo( day31Production.id, 2 );

		const rows = await rowsById();

		expect( rows[ todayDate.id ] ).toMatchObject( {
			start_date: today,
			asset_count: 0,
		} );
		expect( rows[ day30.id ] ).toMatchObject( { asset_count: 0 } );
		expect( rows[ day31.id ] ).toBeUndefined();
		expect( rows[ running.id ] ).toBeUndefined();
		expect( rows[ draft.id ] ).toMatchObject( { asset_count: 0 } );
		expect( rows[ cancelledEmpty.id ] ).toBeUndefined();
		expect( rows[ cancelled.id ] ).toMatchObject( { asset_count: 1 } );
		expect( rows[ older.id ] ).toMatchObject( {
			start_date: addDays( today, -60 ),
			asset_count: 1,
		} );
		expect( rows[ older.id ].manage_url ).toContain(
			`page=fair-events-manage-event&event_date_id=${ older.id }&tab=marketing-assets`
		);

		// A video with two revisions is one asset; production-only opens
		// the Marketing tab, which holds Production (#2733).
		expect( rows[ day31Production.id ] ).toMatchObject( {
			asset_count: 1,
		} );
		expect( rows[ day31Production.id ].manage_url ).toContain(
			`event_date_id=${ day31Production.id }&tab=marketing-assets`
		);
		expect( rows[ todayDate.id ].title ).toMatch( /^Overview today/ );

		// Sorted by date, then ID.
		const ids = ( await overview() ).map( ( row ) => row.id );
		expect( ids.indexOf( older.id ) ).toBeLessThan(
			ids.indexOf( todayDate.id )
		);
		expect( ids.indexOf( todayDate.id ) ).toBeLessThan(
			ids.indexOf( draft.id )
		);
		expect( ids.indexOf( day30.id ) ).toBeLessThan(
			ids.indexOf( day31Production.id )
		);

		// A mixed date links to Marketing.
		await addMarketingAsset( day31Production.id );
		const mixed = ( await rowsById() )[ day31Production.id ];
		expect( mixed.asset_count ).toBe( 2 );
		expect( mixed.manage_url ).toContain( 'tab=marketing-assets' );
	} );

	test( 'recurring siblings are counted on their own; removing the last asset moves or hides the date', async () => {
		// Weekly from day 3: day 3 is inside the window, day 38 outside.
		const series = await createDate( 'series', addDays( today, 3 ), {
			rrule: 'FREQ=WEEKLY;COUNT=6',
		} );
		const dates = [ series.id, ...series.occurrenceIds ];
		expect( dates.length ).toBeGreaterThanOrEqual( 6 );
		const inside = dates[ 0 ];
		const outside = dates[ 5 ];

		const insideAsset = await addMarketingAsset( inside );
		const outsideAsset = await addMarketingAsset( outside );
		await addMarketingAsset( outside );

		let rows = await rowsById();
		expect( rows[ inside ].asset_count ).toBe( 1 );
		expect( rows[ outside ].asset_count ).toBe( 2 );
		// Siblings inside the window without assets are listed empty.
		expect( rows[ dates[ 1 ] ].asset_count ).toBe( 0 );

		await deleteMarketingAsset( inside, insideAsset );
		await deleteMarketingAsset( outside, outsideAsset );
		rows = await rowsById();
		expect( rows[ inside ].asset_count ).toBe( 0 );
		expect( rows[ outside ].asset_count ).toBe( 1 );

		const remaining = (
			await (
				await api.get( assetsPath( outside ), {
					headers: adminHeaders,
				} )
			).json()
		).items;
		await deleteMarketingAsset( outside, remaining[ 0 ].id );
		rows = await rowsById();
		expect( rows[ outside ] ).toBeUndefined();
	} );

	test( 'non-organizers cannot read the route; organizers only see events they may edit', async () => {
		expect( ( await anon.get( OVERVIEW_PATH ) ).status() ).toBe( 401 );

		const subscriber = await createSubscriber(
			'overview-subscriber',
			USER_PASSWORD,
			userIds
		);
		expect(
			(
				await anon.get( OVERVIEW_PATH, {
					headers: subscriber.headers,
				} )
			).status()
		).toBe( 403 );

		// An organizer who manages options but may not edit others' events.
		const organizer = await createSubscriber(
			'overview-organizer',
			USER_PASSWORD,
			userIds
		);
		await wp( 'user', 'add-cap', String( organizer.id ), 'manage_options' );

		const restricted = await createDate(
			'restricted',
			addDays( today, 2 )
		);
		const postId = Number(
			(
				await wp(
					'post',
					'create',
					'--post_type=fair_event',
					'--post_status=publish',
					'--post_author=1',
					'--post_title=Overview restricted event',
					'--porcelain'
				)
			).trim()
		);
		postIds.push( postId );
		await setRow( restricted.id, { event_id: postId, link_type: 'post' } );
		const open = await createDate( 'open', addDays( today, 2 ) );

		const adminRows = await rowsById();
		expect( adminRows[ restricted.id ].title ).toBe(
			'Overview restricted event'
		);

		const organizerRows = await rowsById( organizer.headers );
		expect( organizerRows[ restricted.id ] ).toBeUndefined();
		expect( organizerRows[ open.id ] ).toMatchObject( {
			asset_count: 0,
		} );
	} );

	test( 'loads without production storage and keeps production counts after Team Members is off', async () => {
		const date = await createDate( 'production', addDays( today, 45 ) );
		await addProductionVideo( date.id, 1 );

		// Team Members off: still counted, but Marketing is the fallback tab.
		await setBundles( { 'marketing-assets': true, 'team-members': false } );
		let row = ( await rowsById() )[ date.id ];
		expect( row.asset_count ).toBe( 1 );
		expect( row.manage_url ).toContain( 'tab=marketing-assets' );

		// A site that never installed production storage.
		const version = (
			await wp( 'option', 'get', PRODUCTION_VERSION_OPTION )
		).trim();
		await wp( 'option', 'delete', PRODUCTION_VERSION_OPTION );
		try {
			row = ( await rowsById() )[ date.id ];
			expect( row ).toBeUndefined();
		} finally {
			await wp( 'option', 'update', PRODUCTION_VERSION_OPTION, version );
			await setBundles( {
				'marketing-assets': true,
				'team-members': true,
			} );
		}
	} );
} );
