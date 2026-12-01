/**
 * Playwright API tests for GET /fair-events/v1/event-dates/{id}/campaign-facts/complete
 * (#2424): every source fact of a campaign-facts v1 snapshot, with Fair
 * Events Experimental providing contributors, promotional profiles and
 * ordered media.
 *
 * Covers a single event (resolved workshop titles, programme order,
 * standalone items, bookability independent of capacity, `languages: null`),
 * a generated occurrence (selected and owner IDs, shifted times, inherited
 * contributors, ordered and deduplicated media with association-local
 * circles), coherence under an edit committed on a second connection while
 * the read is paused, the snapshot's refusal of non-transactional tables,
 * each optional feature unavailable on its own, genuinely empty
 * collections, access, missing records, broken references, failed queries,
 * and private fields staying out.
 *
 * Image brief (#2524): saved per date through the Marketing tab's route
 * (a series, its generated occurrence and an unset sibling each read their
 * own), `null` when unset or cleared, validation and access on that route,
 * its absence from base and public campaign facts and public marketing
 * assets, and the `marketing-assets` bundle gating only the route.
 *
 * Linked article sections (#2552): typed team and schedule targets with
 * equal numeric IDs, separate claims per article, the Group-level public
 * team association, unassigned members, the team directory turned off and
 * the provider missing, across the complete, base and public routes.
 *
 * Booking (#2593): configured ticket types, sale periods, prices and
 * extras for a standalone event and a generated occurrence, free versus
 * missing prices, an event without tickets with Fair Audience inactive,
 * snapshot reads of prices, failed pricing queries and a non-transactional
 * pricing table.
 *
 * The suite removes the events, posts, attachments, profiles and users it
 * creates, and restores the feature setting and timezone it found.
 */

import { test, expect, request } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

const EVENT_DATES_PATH = '/wp-json/fair-events/v1/event-dates';
const MEMBERS_PATH = '/wp-json/fair-events/v1/team-members';
const IMAGES_BASE = '/wp-json/fair-events-experimental/v1/event-dates';
const FEATURES_OPTION = 'fair_events_experimental_features';
const USER_PASSWORD = 'Test-password-2424!';

const ROOT = new URL( '../../../../', import.meta.url );

const basic = ( user, password ) => ( {
	Authorization:
		'Basic ' +
		Buffer.from( `${ user }:${ password }` ).toString( 'base64' ),
} );
const adminHeaders = basic( ADMIN_USER, ADMIN_PASSWORD );

const eventPath = ( id ) => `${ EVENT_DATES_PATH }/${ id }`;
const completePath = ( id ) => `${ eventPath( id ) }/campaign-facts/complete`;
const briefPath = ( id ) => `${ IMAGES_BASE }/${ id }/image-brief`;

/** Run WP-CLI on the tests instance without blocking the event loop. */
async function wp( ...args ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[ 'wp-env', 'run', 'tests-cli', 'wp', ...args ],
		{ cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
	);
	return stdout;
}

/** Evaluate PHP on the tests instance and parse the JSON it echoes after `JSON:`. */
async function evalJson( php ) {
	const out = await wp( 'eval', php );
	const at = out.indexOf( 'JSON:' );
	if ( at < 0 ) {
		throw new Error( `Expected JSON output, got:\n${ out }` );
	}
	return JSON.parse(
		out
			.slice( at + 5 )
			.trim()
			.split( '\n' )[ 0 ]
	);
}

/**
 * The complete read as an administrator, in process, after some setup PHP.
 *
 * @param {number} id    Event date ID.
 * @param {string} setup PHP run first (filters, synchronization points).
 * @param {string} after PHP run after the read; may set `$extra`.
 * @return {Promise<Object>} `{ status, body, extra }`.
 */
const completeInProcess = ( id, setup = '', after = '' ) =>
	evalJson( `
		wp_set_current_user( 1 );
		$extra = null;
		${ setup }
		$response = rest_do_request( new WP_REST_Request( 'GET', '/fair-events/v1/event-dates/${ Number(
			id
		) }/campaign-facts/complete' ) );
		${ after }
		echo 'JSON:' . wp_json_encode( array( 'status' => $response->get_status(), 'body' => rest_get_server()->response_to_data( $response, false ), 'extra' => $extra ) );
	` );

/**
 * Rewrite matching queries while the read runs (broken references,
 * failures). The snapshot's table audit names every table, so it is left
 * alone.
 *
 * @param {string} needle      Text a query must contain.
 * @param {string} replacement PHP expression of the new query (`$q` is the old one).
 * @return {string} Setup PHP.
 */
const rewriteQuery = ( needle, replacement ) =>
	`add_filter( 'query', static function ( $q ) { return ( false !== strpos( $q, ${ JSON.stringify(
		needle
	) } ) && false === strpos( $q, 'information_schema' ) ) ? ${ replacement } : $q; } );`;

/** Run the event-images media fixture script and parse its result. */
async function mediaFixture( ...args ) {
	const out = await wp(
		'eval-file',
		'wp-content/mu-plugins/scripts/event-images-fixture.php',
		...args
	);
	const match = out.match( /E2E_EVENT_IMAGES:(.*)/ );
	if ( ! match ) {
		throw new Error( `Fixture ${ args.join( ' ' ) } failed: ${ out }` );
	}
	return JSON.parse( match[ 1 ] );
}

/** Run the campaign-facts fixture script (timezone) and parse its result. */
async function factsFixture( action, data ) {
	const out = await wp(
		'eval-file',
		'wp-content/mu-plugins/scripts/campaign-facts.php',
		action,
		JSON.stringify( data )
	);
	const match = out.match( /E2E_CAMPAIGN_FACTS:(\{.*\})/ );
	if ( ! match ) {
		throw new Error( `Fixture ${ action } failed: ${ out }` );
	}
	return JSON.parse( match[ 1 ] );
}

test.describe( 'Complete campaign facts', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	let savedFeatures = null;
	let previousTimezone;
	const eventDateIds = [];
	const postIds = [];
	const attachmentIds = [];
	const memberIds = [];
	const userIds = [];
	const media = {};

	const call = async ( method, path, data, headers = adminHeaders ) => {
		const res = await api[ method ]( path, { headers, data } );
		return { status: res.status(), body: await res.json() };
	};

	const readComplete = async ( id, headers = adminHeaders ) => {
		const res = await api.get( completePath( id ), { headers } );
		return {
			status: res.status(),
			body: await res.json(),
			cacheControl: res.headers()[ 'cache-control' ],
		};
	};

	const setFeatures = ( features ) =>
		wp(
			'option',
			'update',
			FEATURES_OPTION,
			JSON.stringify( { ...( savedFeatures || {} ), ...features } ),
			'--format=json'
		);

	const createMember = async ( data ) => {
		const res = await call( 'post', MEMBERS_PATH, data );
		expect( res.status, JSON.stringify( res.body ) ).toBe( 201 );
		memberIds.push( res.body.id );
		return res.body;
	};

	const createUser = async ( role ) => {
		const res = await call( 'post', '/wp-json/wp/v2/users', {
			username: `cf2424_${ role }_${ Date.now() }`,
			email: `cf2424_${ role }_${ Date.now() }@example.com`,
			password: USER_PASSWORD,
			roles: [ role ],
		} );
		expect( res.status, JSON.stringify( res.body ) ).toBe( 201 );
		userIds.push( res.body.id );
		return basic( res.body.username, USER_PASSWORD );
	};

	/**
	 * A post-linked event with a ticketed workshop and a standalone item
	 * (listed first in the request but starting later), optionally a
	 * weekly series.
	 *
	 * @param {Object}  [options]
	 * @param {string}  [options.rrule]    Recurrence rule.
	 * @param {boolean} [options.schedule] Whether to add the programme.
	 * @return {Promise<Object>} `{ id, postId, occurrenceIds, optionId, workshopId, standaloneId }`.
	 */
	const createEvent = async ( { rrule, schedule = true } = {} ) => {
		const title = `Complete facts ${ Date.now() } ${ Math.random() }`;
		const post = await call( 'post', '/wp-json/wp/v2/fair_event', {
			title,
			status: 'publish',
		} );
		expect( post.status, JSON.stringify( post.body ) ).toBe( 201 );
		postIds.push( post.body.id );

		const created = await call( 'post', EVENT_DATES_PATH, {
			title,
			link_type: 'post',
			start_date: '2037-03-04',
			end_date: '2037-03-04',
			start_time: '18:00:00',
			end_time: '22:00:00',
			...( rrule ? { rrule } : {} ),
		} );
		expect( created.status, JSON.stringify( created.body ) ).toBe( 201 );
		const id = created.body.id;
		const occurrenceIds = ( created.body.generated_occurrences || [] ).map(
			( o ) => o.id
		);
		eventDateIds.push( id, ...occurrenceIds );

		const link = await call( 'put', eventPath( id ), {
			event_id: post.body.id,
		} );
		expect( link.status, JSON.stringify( link.body ) ).toBe( 200 );

		if ( ! schedule ) {
			return { id, postId: post.body.id, occurrenceIds };
		}

		const tickets = await call( 'put', `${ eventPath( id ) }/tickets`, {
			capacity: null,
			ticket_types: [
				{
					name: 'Regular',
					capacity: null,
					minimum_activities: 0,
					maximum_activities: null,
					activities_enabled: true,
					disable_at: null,
					recurrence_scope: 'single_instance',
					minimum_instances: 1,
					group_ids: [],
				},
			],
			sale_periods: [
				{
					name: 'Always',
					sale_start: '2020-01-01 00:00:00',
					sale_end: '2099-01-01 00:00:00',
				},
			],
			prices: [
				{ ticket_type_index: 0, sale_period_index: 0, price: 0 },
			],
			options: [ { name: 'Acro workshop', price: 0, capacity: 1 } ],
			settings: { schedule_enabled: true },
		} );
		expect( tickets.status, JSON.stringify( tickets.body ) ).toBe( 200 );
		const optionId = tickets.body.options[ 0 ].id;

		const saved = await call( 'put', `${ eventPath( id ) }/schedule`, {
			items: [
				{
					ticket_option_id: null,
					bookable: false,
					title: '  Social dancing  ',
					start_datetime: '2037-03-04 20:00:00',
					end_datetime: '2037-03-04 22:00:00',
					description: '',
					location: '  ',
				},
				{
					ticket_option_id: optionId,
					bookable: true,
					start_datetime: '2037-03-04 18:00:00',
					end_datetime: '2037-03-04 19:30:00',
					description: 'Bring water.',
					location: 'Studio A',
				},
			],
		} );
		expect( saved.status, JSON.stringify( saved.body ) ).toBe( 200 );
		const workshop = saved.body.items.find( ( i ) => i.ticket_option_id );
		const standalone = saved.body.items.find(
			( i ) => ! i.ticket_option_id
		);

		return {
			id,
			postId: post.body.id,
			occurrenceIds,
			optionId,
			workshopId: workshop.id,
			standaloneId: standalone.id,
		};
	};

	const imagesPath = ( id ) => `${ IMAGES_BASE }/${ id }/images`;
	/** Replace one image list of an event from its current revision. */
	const saveImages = async ( id, itemId, images ) => {
		const current = ( await call( 'get', imagesPath( id ) ) ).body;
		const list = itemId
			? current.scheduleItems.find( ( i ) => i.scheduleItemId === itemId )
			: current.event;
		const path = itemId
			? `${ imagesPath( id ) }/schedule-items/${ itemId }`
			: `${ imagesPath( id ) }/event`;
		const saved = await call( 'put', path, {
			revision: list.revision,
			images,
		} );
		expect( saved.status, JSON.stringify( saved.body ) ).toBe( 200 );
	};

	const circle = ( image, centerX, centerY, radius ) => ( {
		attachmentId: image.id,
		focalRegion: { centerX, centerY, radius },
		sourceRevision: image.revision,
	} );

	const mediaEntry = ( image, altText = null ) => ( {
		id: `media:${ image.id }`,
		sourceId: image.id,
		sourceUrl: image.url,
		altText,
		credit: null,
		width: image.width,
		height: image.height,
	} );

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		const stored = await wp(
			'option',
			'get',
			FEATURES_OPTION,
			'--format=json'
		).catch( () => '' );
		try {
			savedFeatures = JSON.parse( stored.trim().split( '\n' ).pop() );
		} catch {
			savedFeatures = null;
		}
		await setFeatures( { 'team-members': true, 'event-images': true } );
		previousTimezone = await factsFixture( 'timezone', {
			timezone_string: 'Europe/Madrid',
			gmt_offset: 0,
		} );

		for ( const [ key, width, height ] of [
			[ 'poster', '400', '100' ],
			[ 'portrait', '120', '120' ],
			[ 'stage', '200', '150' ],
		] ) {
			const image = await mediaFixture( 'png', width, height );
			attachmentIds.push( image.id );
			const described = (
				await call( 'get', `/wp-json/wp/v2/media/${ image.id }` )
			).body;
			media[ key ] = {
				...image,
				url: described.source_url,
				width: Number( width ),
				height: Number( height ),
			};
		}
		// The images read gives each attachment's current source revision.
		const probe = await createEvent( { schedule: false } );
		await saveImages(
			probe.id,
			0,
			[ media.poster, media.portrait, media.stage ].map( ( m ) => ( {
				attachmentId: m.id,
				focalRegion: null,
			} ) )
		);
		const read = ( await call( 'get', imagesPath( probe.id ) ) ).body;
		for ( const image of read.event.images ) {
			const key = Object.keys( media ).find(
				( k ) => media[ k ].id === image.attachmentId
			);
			media[ key ].revision = image.sourceRevision;
		}
	} );

	test.afterAll( async () => {
		if ( savedFeatures ) {
			await wp(
				'option',
				'update',
				FEATURES_OPTION,
				JSON.stringify( savedFeatures ),
				'--format=json'
			).catch( () => {} );
		} else {
			await wp( 'option', 'delete', FEATURES_OPTION ).catch( () => {} );
		}
		if ( previousTimezone ) {
			await factsFixture( 'timezone', previousTimezone ).catch(
				() => {}
			);
		}
		for ( const id of [ ...new Set( eventDateIds ) ].reverse() ) {
			await api.delete( eventPath( id ), { headers: adminHeaders } );
		}
		for ( const id of postIds ) {
			await api.delete( `/wp-json/wp/v2/fair_event/${ id }?force=true`, {
				headers: adminHeaders,
			} );
		}
		for ( const id of memberIds ) {
			await api.delete( `${ MEMBERS_PATH }/${ id }`, {
				headers: adminHeaders,
			} );
		}
		if ( attachmentIds.length ) {
			await mediaFixture(
				'cleanup',
				...attachmentIds.map( String )
			).catch( () => {} );
		}
		for ( const id of userIds ) {
			await api.delete(
				`/wp-json/wp/v2/users/${ id }?force=true&reassign=1`,
				{ headers: adminHeaders }
			);
		}
		await api.dispose();
	} );

	test( 'a single event: resolved titles, programme order, standalone items and bookability independent of capacity', async () => {
		const event = await createEvent();
		const ana = await createMember( {
			name: ' Ana ',
			surname: 'Ruiz',
			instagram: '@ana.dances',
			email: 'ana-2424@example.com',
			phone: '+34 600 000 000',
			gender: 'female',
			website_url: 'https://example.com/ana',
			bio: 'Teacher.\r\nDancer.',
		} );

		// The workshop is renamed in Prices after scheduling, and sold out.
		await evalJson( `
			global $wpdb;
			$wpdb->update( $wpdb->prefix . 'fair_events_ticket_options', array( 'name' => 'Acro (renamed)', 'capacity' => 0 ), array( 'id' => ${ event.optionId } ) );
			// A legacy standalone row stored as bookable still exports as not bookable.
			$wpdb->update( $wpdb->prefix . 'fair_events_schedule_items', array( 'bookable' => 1 ), array( 'id' => ${ event.standaloneId } ) );
			echo 'JSON:' . wp_json_encode( $wpdb->last_error );
		` );

		expect(
			(
				await call(
					'post',
					`${ eventPath( event.id ) }/team-assignments`,
					{
						member_id: ana.id,
						role: 'organizer',
					}
				)
			).status
		).toBe( 201 );
		expect(
			(
				await call(
					'post',
					`${ eventPath( event.id ) }/schedule-items/${
						event.workshopId
					}/contributors`,
					{ member_id: ana.id, role: 'teacher' }
				)
			).status
		).toBe( 201 );
		await saveImages( event.id, 0, [
			circle( media.stage, 0.5, 0.5, 0.25 ),
			{ attachmentId: media.poster.id, focalRegion: null },
		] );

		const { status, body, cacheControl } = await readComplete( event.id );
		expect( status, JSON.stringify( body ) ).toBe( 200 );
		expect( cacheControl ).toContain( 'no-store' );

		expect( body.eventDateId ).toBe( event.id );
		expect( body.scheduleEventDateId ).toBe( event.id );
		expect( body.event.mediaIds ).toEqual( [
			`media:${ media.stage.id }`,
			`media:${ media.poster.id }`,
		] );
		expect( body.event.focalRegions ).toEqual( {
			[ `media:${ media.stage.id }` ]: {
				centerX: 0.5,
				centerY: 0.5,
				radius: 0.25,
			},
		} );
		expect( body.schedule ).toEqual( {
			enabled: true,
			items: [
				{
					id: `schedule-item:${ event.workshopId }`,
					sourceId: event.workshopId,
					ticketOptionId: event.optionId,
					title: 'Acro (renamed)',
					description: 'Bring water.',
					startsAtLocal: '2037-03-04T18:00:00',
					endsAtLocal: '2037-03-04T19:30:00',
					location: 'Studio A',
					languages: null,
					bookable: true,
					contributors: [
						{
							memberId: `team-member:${ ana.id }`,
							role: 'teacher',
						},
					],
					mediaIds: [],
					focalRegions: {},
				},
				{
					id: `schedule-item:${ event.standaloneId }`,
					sourceId: event.standaloneId,
					ticketOptionId: null,
					title: 'Social dancing',
					description: null,
					startsAtLocal: '2037-03-04T20:00:00',
					endsAtLocal: '2037-03-04T22:00:00',
					location: null,
					languages: null,
					bookable: false,
					contributors: [],
					mediaIds: [],
					focalRegions: {},
				},
			],
		} );
		expect( body.team ).toEqual( {
			members: [
				{
					id: `team-member:${ ana.id }`,
					sourceId: ana.id,
					displayName: 'Ana Ruiz',
					instagramHandle: 'ana.dances',
					websiteUrl: 'https://example.com/ana',
					bio: 'Teacher.\nDancer.',
					portraitMediaId: null,
				},
			],
			eventContributors: [
				{ memberId: `team-member:${ ana.id }`, role: 'organizer' },
			],
		} );
		expect( body.media ).toEqual(
			[ media.poster, media.stage ]
				.sort( ( a, b ) => a.id - b.id )
				.map( ( m ) => mediaEntry( m ) )
		);

		// Private fields never leave the site.
		const raw = JSON.stringify( body );
		for ( const secret of [
			'ana-2424@example.com',
			'+34 600 000 000',
			'female',
			'gender',
			'email',
			'phone',
			'joining',
		] ) {
			expect( raw ).not.toContain( secret );
		}
	} );

	test( 'a generated occurrence: owner IDs, shifted times, inherited contributors and deduplicated media', async () => {
		const series = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		const occurrenceId = series.occurrenceIds[ 0 ];
		expect( occurrenceId ).toBeTruthy();

		const bea = await createMember( { name: 'Bea', surname: '' } );
		expect(
			(
				await call( 'put', `${ MEMBERS_PATH }/${ bea.id }`, {
					portrait_attachment_id: media.portrait.id,
				} )
			).status
		).toBe( 200 );
		const cris = await createMember( { name: 'Cris', surname: 'Ortiz' } );

		for ( const [ itemId, memberId, role ] of [
			[ series.workshopId, bea.id, 'teacher' ],
			[ series.workshopId, cris.id, 'teacher' ],
			[ series.standaloneId, bea.id, 'dj' ],
		] ) {
			expect(
				(
					await call(
						'post',
						`${ eventPath(
							series.id
						) }/schedule-items/${ itemId }/contributors`,
						{ member_id: memberId, role }
					)
				).status
			).toBe( 201 );
		}
		expect(
			(
				await call(
					'post',
					`${ eventPath( series.id ) }/team-assignments`,
					{
						member_id: cris.id,
						role: 'organizer',
					}
				)
			).status
		).toBe( 201 );

		// The portrait is also an event image and a workshop image, with a
		// different circle in each list.
		await saveImages( series.id, 0, [
			{ attachmentId: media.poster.id, focalRegion: null },
			circle( media.portrait, 0.3, 0.3, 0.2 ),
		] );
		await saveImages( series.id, series.workshopId, [
			circle( media.portrait, 0.6, 0.6, 0.3 ),
		] );

		const { status, body } = await readComplete( occurrenceId );
		expect( status, JSON.stringify( body ) ).toBe( 200 );
		expect( body.eventDateId ).toBe( occurrenceId );
		expect( body.scheduleEventDateId ).toBe( series.id );
		expect( body.event.timing.startDate ).toBe( '2037-03-11' );

		expect(
			body.schedule.items.map( ( item ) => [
				item.sourceId,
				item.startsAtLocal,
				item.endsAtLocal,
				item.contributors,
				item.mediaIds,
				item.focalRegions,
			] )
		).toEqual( [
			[
				series.workshopId,
				'2037-03-11T18:00:00',
				'2037-03-11T19:30:00',
				[
					{ memberId: `team-member:${ bea.id }`, role: 'teacher' },
					{ memberId: `team-member:${ cris.id }`, role: 'teacher' },
				],
				[ `media:${ media.portrait.id }` ],
				{
					[ `media:${ media.portrait.id }` ]: {
						centerX: 0.6,
						centerY: 0.6,
						radius: 0.3,
					},
				},
			],
			[
				series.standaloneId,
				'2037-03-11T20:00:00',
				'2037-03-11T22:00:00',
				[ { memberId: `team-member:${ bea.id }`, role: 'dj' } ],
				[],
				{},
			],
		] );
		expect( body.event.mediaIds ).toEqual( [
			`media:${ media.poster.id }`,
			`media:${ media.portrait.id }`,
		] );
		expect( body.event.focalRegions ).toEqual( {
			[ `media:${ media.portrait.id }` ]: {
				centerX: 0.3,
				centerY: 0.3,
				radius: 0.2,
			},
		} );
		expect( body.team.eventContributors ).toEqual( [
			{ memberId: `team-member:${ cris.id }`, role: 'organizer' },
		] );
		expect( body.team.members.map( ( m ) => m.sourceId ) ).toEqual(
			[ bea.id, cris.id ].sort( ( a, b ) => a - b )
		);
		expect(
			body.team.members.find( ( m ) => m.sourceId === bea.id )
				.portraitMediaId
		).toBe( `media:${ media.portrait.id }` );
		// One entry per attachment, sorted by ID, though the portrait is
		// referenced three times.
		expect( body.media ).toEqual(
			[ media.poster, media.portrait ]
				.sort( ( a, b ) => a.id - b.id )
				.map( ( m ) => mediaEntry( m ) )
		);

		// The series' own read has unshifted times and the same IDs.
		const master = await readComplete( series.id );
		expect( master.body.scheduleEventDateId ).toBe( series.id );
		expect( master.body.schedule.items[ 0 ].startsAtLocal ).toBe(
			'2037-03-04T18:00:00'
		);
	} );

	test( 'an edit committed while the read is paused is either fully visible or not at all', async () => {
		const event = await createEvent();
		const dana = await createMember( { name: 'Dana', surname: 'Old' } );
		for ( const itemId of [ event.workshopId, event.standaloneId ] ) {
			await call(
				'post',
				`${ eventPath( event.id ) }/schedule-items/${ itemId }/contributors`,
				{ member_id: dana.id, role: 'teacher' }
			);
		}

		// Pause at the first contributor query, after the programme was
		// read. A second connection then commits one logical edit: Dana is
		// renamed and a new programme item is added. The paused read must
		// not mix the new profile or item into the old programme.
		const paused = await completeInProcess(
			event.id,
			`
			$GLOBALS['cf2424_done'] = false;
			add_filter( 'query', static function ( $q ) {
				global $wpdb;
				if ( $GLOBALS['cf2424_done'] || false === strpos( $q, 'fair_events_team_memberships' ) || false !== strpos( $q, 'information_schema' ) ) {
					return $q;
				}
				$GLOBALS['cf2424_done'] = true;
				$other = new wpdb( DB_USER, DB_PASSWORD, DB_NAME, DB_HOST );
				$other->set_prefix( $wpdb->prefix );
				$other->query( 'START TRANSACTION' );
				$other->update( $wpdb->prefix . 'fair_events_team_members', array( 'name' => 'Dana', 'surname' => 'New' ), array( 'id' => ${ dana.id } ) );
				$other->insert( $wpdb->prefix . 'fair_events_schedule_items', array( 'event_date_id' => ${ event.id }, 'ticket_option_id' => null, 'bookable' => 0, 'title' => 'Late jam', 'start_datetime' => '2037-03-04 21:00:00', 'end_datetime' => '2037-03-04 21:30:00', 'description' => '', 'location' => '', 'sort_order' => 9 ) );
				$other->query( 'COMMIT' );
				$GLOBALS['cf2424_seen'] = array(
					'other' => $other->get_var( $other->prepare( 'SELECT surname FROM %i WHERE id = %d', $wpdb->prefix . 'fair_events_team_members', ${ dana.id } ) ),
					'paused' => $wpdb->get_var( $wpdb->prepare( 'SELECT surname FROM %i WHERE id = %d', $wpdb->prefix . 'fair_events_team_members', ${ dana.id } ) ),
				);
				$other->close();
				return $q;
			} );
			`,
			"$extra = $GLOBALS['cf2424_seen'] ?? null;"
		);

		// The edit was committed mid-read; the paused read did not see it.
		expect( paused.extra ).toEqual( { other: 'New', paused: 'Old' } );
		expect( paused.status, JSON.stringify( paused.body ) ).toBe( 200 );
		expect( paused.body.schedule.items ).toHaveLength( 2 );
		expect( paused.body.team.members ).toEqual( [
			expect.objectContaining( {
				sourceId: dana.id,
				displayName: 'Dana Old',
			} ),
		] );

		// Read again: both references resolve to the updated profile, and
		// the new item is there.
		const after = await readComplete( event.id );
		expect( after.status, JSON.stringify( after.body ) ).toBe( 200 );
		expect( after.body.schedule.items ).toHaveLength( 3 );
		expect( after.body.team.members ).toEqual( [
			expect.objectContaining( {
				sourceId: dana.id,
				displayName: 'Dana New',
			} ),
		] );
		for ( const itemId of [ event.workshopId, event.standaloneId ] ) {
			expect(
				after.body.schedule.items.find( ( i ) => i.sourceId === itemId )
					.contributors
			).toEqual( [
				{ memberId: `team-member:${ dana.id }`, role: 'teacher' },
			] );
		}

		// Object-cache values from before the snapshot are not used, and
		// nothing read inside it is left in the cache afterwards.
		const cached = await completeInProcess(
			event.id,
			`
			$post = get_post( ${ event.postId } );
			$post->post_title = 'Stale cached title';
			wp_cache_replace( $post->ID, $post, 'posts' );
			`,
			`$extra = array( 'cached' => get_post( ${ event.postId } )->post_title, 'probe' => wp_cache_get( 'snapshot', 'fair_events_campaign_snapshot' ) );`
		);
		expect( cached.status, JSON.stringify( cached.body ) ).toBe( 200 );
		expect( cached.body.event.title ).not.toBe( 'Stale cached title' );
		expect( cached.extra ).toEqual( {
			cached: 'Stale cached title',
			probe: false,
		} );
	} );

	test( 'a non-transactional participating table refuses the read', async () => {
		const event = await createEvent( { schedule: false } );
		const result = await completeInProcess(
			event.id,
			`
			global $wpdb;
			$wpdb->query( 'CREATE TABLE IF NOT EXISTS ' . $wpdb->prefix . 'e2e_2424_myisam ( id int ) ENGINE=MyISAM' );
			add_filter( 'fair_events_campaign_snapshot_tables', static function ( $tables ) { global $wpdb; $tables[] = $wpdb->prefix . 'e2e_2424_myisam'; return $tables; } );
			`,
			"global $wpdb; $wpdb->query( 'DROP TABLE IF EXISTS ' . $wpdb->prefix . 'e2e_2424_myisam' );"
		);
		expect( result.status ).toBe( 503 );
		expect( result.body.code ).toBe(
			'fair_events_campaign_facts_snapshot_unavailable'
		);
		expect( result.body.data ).toMatchObject( {
			reason: 'non_transactional_tables',
			retryable: false,
			tables: [ expect.stringMatching( /e2e_2424_myisam$/ ) ],
		} );
	} );

	test( 'each optional feature unavailable on its own is an explicit 409, and empty collections are complete', async () => {
		const event = await createEvent( { schedule: false } );

		const empty = await readComplete( event.id );
		expect( empty.status, JSON.stringify( empty.body ) ).toBe( 200 );
		expect( empty.body ).toMatchObject( {
			event: { mediaIds: [], focalRegions: {} },
			schedule: { enabled: false, items: [] },
			team: { members: [], eventContributors: [] },
			media: [],
		} );

		try {
			await setFeatures( {
				'team-members': false,
				'event-images': true,
			} );
			const team = await readComplete( event.id );
			expect( team.status ).toBe( 409 );
			expect( team.body.code ).toBe(
				'fair_events_campaign_facts_features_unavailable'
			);
			expect( team.body.data.features ).toEqual( [
				{ feature: 'team-members', reason: 'disabled' },
			] );

			await setFeatures( {
				'team-members': true,
				'event-images': false,
			} );
			const images = await readComplete( event.id );
			expect( images.status ).toBe( 409 );
			expect( images.body.data.features ).toEqual( [
				{ feature: 'event-images', reason: 'disabled' },
			] );
		} finally {
			await setFeatures( { 'team-members': true, 'event-images': true } );
		}

		// Fair Events Experimental inactive: no provider answers.
		const inactive = await completeInProcess(
			event.id,
			"remove_all_filters( 'fair_events_campaign_contributors' ); remove_all_filters( 'fair_events_campaign_team_profiles' ); remove_all_filters( 'fair_events_campaign_media' );"
		);
		expect( inactive.status ).toBe( 409 );
		expect( inactive.body.data.features ).toEqual( [
			{ feature: 'team-members', reason: 'not_provided' },
			{ feature: 'event-images', reason: 'not_provided' },
		] );
	} );

	test( 'access: anonymous, without edit_posts, and without edit_post on the series page', async () => {
		const series = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=2',
			schedule: false,
		} );

		const anonymous = await api.get( completePath( series.id ) );
		expect( anonymous.status() ).toBe( 401 );

		const subscriber = await readComplete(
			series.id,
			await createUser( 'subscriber' )
		);
		expect( subscriber.status ).toBe( 403 );

		// An author can edit posts, but not the administrator's series page,
		// which a generated occurrence resolves to.
		const author = await createUser( 'author' );
		for ( const id of [ series.id, series.occurrenceIds[ 0 ] ] ) {
			const denied = await readComplete( id, author );
			expect( denied.status, JSON.stringify( denied.body ) ).toBe( 403 );
			expect( denied.body.code ).toBe( 'rest_forbidden' );
			expect( denied.body ).not.toHaveProperty( 'booking' );
		}

		const editor = await createUser( 'editor' );
		expect(
			( await readComplete( series.occurrenceIds[ 0 ], editor ) ).status
		).toBe( 200 );

		const missing = await readComplete( 999999999 );
		expect( missing.status ).toBe( 404 );
		expect( missing.body.code ).toBe( 'rest_event_date_not_found' );
	} );

	test( 'image brief: each date reads its own, null when unset or cleared, and never public', async () => {
		await setFeatures( { 'marketing-assets': true } );
		const series = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=3',
			schedule: false,
		} );
		expect( series.occurrenceIds.length ).toBeGreaterThanOrEqual( 2 );
		const [ occurrenceId, siblingId ] = series.occurrenceIds;

		const seriesBrief =
			'Every poster says “Solsticio de Invierno”.\n\nCafé & más — 100%!';
		const occurrenceBrief = 'Only this date: «Noche de luz» 🌙';

		// Unset dates, including existing ones, read null.
		for ( const id of [ series.id, occurrenceId ] ) {
			const before = await readComplete( id );
			expect( before.status, JSON.stringify( before.body ) ).toBe( 200 );
			expect( before.body.event.imageBrief ).toBeNull();
		}

		// Line endings are unified and surrounding whitespace removed.
		const savedSeries = await call( 'post', briefPath( series.id ), {
			image_brief: `  ${ seriesBrief.replace( /\n/g, '\r\n' ) }\n`,
		} );
		expect( savedSeries.status, JSON.stringify( savedSeries.body ) ).toBe(
			200
		);
		expect( savedSeries.body ).toEqual( {
			event_date_id: series.id,
			image_brief: seriesBrief,
			max_length: 10000,
		} );
		expect(
			(
				await call( 'post', briefPath( occurrenceId ), {
					image_brief: occurrenceBrief,
				} )
			).body.image_brief
		).toBe( occurrenceBrief );
		expect(
			( await call( 'get', briefPath( occurrenceId ) ) ).body.image_brief
		).toBe( occurrenceBrief );

		const briefOf = async ( id ) => {
			const read = await readComplete( id );
			expect( read.status, JSON.stringify( read.body ) ).toBe( 200 );
			return read.body.event.imageBrief;
		};
		expect( await briefOf( series.id ) ).toBe( seriesBrief );
		expect( await briefOf( occurrenceId ) ).toBe( occurrenceBrief );
		expect( await briefOf( siblingId ) ).toBeNull();

		// Validation leaves the stored brief alone.
		for ( const [ data, code ] of [
			[ {}, 'rest_missing_callback_param' ],
			[
				{ image_brief: 'x'.repeat( 10001 ) },
				'rest_image_brief_too_long',
			],
			[ { image_brief: 5 }, 'rest_invalid_param' ],
		] ) {
			const refused = await call( 'post', briefPath( series.id ), data );
			expect( [ refused.status, refused.body.code ] ).toEqual( [
				400,
				code,
			] );
		}
		expect(
			(
				await call( 'post', briefPath( siblingId ), {
					image_brief: 'x'.repeat( 10000 ),
				} )
			).status
		).toBe( 200 );
		expect( await briefOf( series.id ) ).toBe( seriesBrief );

		// The admin route: administrators who may edit the event only.
		const anonymous = await api.get( briefPath( series.id ) );
		expect( anonymous.status() ).toBe( 401 );
		expect(
			(
				await api.post( briefPath( series.id ), {
					data: { image_brief: 'Anonymous' },
				} )
			).status()
		).toBe( 401 );
		const editor = await createUser( 'editor' );
		for ( const method of [ 'get', 'post' ] ) {
			const denied = await call(
				method,
				briefPath( series.id ),
				{ image_brief: 'Editor' },
				editor
			);
			expect( [ method, denied.status, denied.body.code ] ).toEqual( [
				method,
				403,
				'rest_forbidden',
			] );
		}
		// Complete facts keep their own access rules: editors may read them.
		const editorRead = await readComplete( occurrenceId, editor );
		expect( editorRead.status ).toBe( 200 );
		expect( editorRead.body.event.imageBrief ).toBe( occurrenceBrief );
		const author = await createUser( 'author' );
		expect( ( await readComplete( series.id, author ) ).status ).toBe(
			403
		);
		const missing = await call( 'get', briefPath( 999999999 ) );
		expect( [ missing.status, missing.body.code ] ).toEqual( [
			404,
			'rest_event_date_not_found',
		] );
		expect( await briefOf( series.id ) ).toBe( seriesBrief );

		// Never in base or public campaign facts or public marketing assets.
		for ( const [ path, headers ] of [
			[ `${ eventPath( series.id ) }/campaign-facts`, adminHeaders ],
			[ `${ eventPath( series.id ) }/public-campaign-facts`, {} ],
			[ `${ eventPath( occurrenceId ) }/public-campaign-facts`, {} ],
			[ `/wp-json/fair-events/v1/marketing-assets/${ series.id }`, {} ],
			[
				`/wp-json/fair-events/v1/marketing-assets/${ occurrenceId }`,
				{},
			],
			[ '/wp-json/fair-events/v1/marketing-assets', {} ],
		] ) {
			const res = await api.get( path, { headers } );
			const raw = await res.text();
			expect( [ path, res.status() ] ).toEqual( [ path, 200 ] );
			for ( const secret of [
				'Solsticio',
				'Noche de luz',
				'imageBrief',
				'image_brief',
			] ) {
				expect( raw ).not.toContain( secret );
			}
		}
		const eventDate = await api.get( eventPath( series.id ), {
			headers: adminHeaders,
		} );
		expect( await eventDate.text() ).not.toContain( 'Solsticio' );

		try {
			// The bundle gates the editing route only.
			await setFeatures( { 'marketing-assets': false } );
			const off = await call( 'get', briefPath( series.id ) );
			expect( [ off.status, off.body.code ] ).toEqual( [
				404,
				'rest_no_route',
			] );
			expect( await briefOf( series.id ) ).toBe( seriesBrief );
		} finally {
			await setFeatures( { 'marketing-assets': true } );
		}
		expect(
			( await call( 'get', briefPath( series.id ) ) ).body.image_brief
		).toBe( seriesBrief );

		// Fair Events Experimental inactive: the provider-unavailable 409.
		const inactive = await completeInProcess(
			series.id,
			"remove_all_filters( 'fair_events_campaign_contributors' ); remove_all_filters( 'fair_events_campaign_team_profiles' ); remove_all_filters( 'fair_events_campaign_media' );"
		);
		expect( [ inactive.status, inactive.body.code ] ).toEqual( [
			409,
			'fair_events_campaign_facts_features_unavailable',
		] );

		// Clearing, with an empty string or null, reads null again.
		expect(
			(
				await call( 'post', briefPath( occurrenceId ), {
					image_brief: '',
				} )
			).body.image_brief
		).toBeNull();
		expect(
			(
				await call( 'post', briefPath( series.id ), {
					image_brief: null,
				} )
			).body.image_brief
		).toBeNull();
		expect(
			(
				await call( 'post', briefPath( siblingId ), {
					image_brief: ' \n\t ',
				} )
			).body.image_brief
		).toBeNull();
		for ( const id of [ series.id, occurrenceId, siblingId ] ) {
			expect( await briefOf( id ) ).toBeNull();
		}
	} );

	test( 'broken references and failed queries are errors, never empty results', async () => {
		const event = await createEvent();
		const eli = await createMember( { name: 'Eli' } );
		await call(
			'post',
			`${ eventPath( event.id ) }/schedule-items/${
				event.workshopId
			}/contributors`,
			{ member_id: eli.id, role: 'teacher' }
		);
		await saveImages( event.id, event.workshopId, [
			{ attachmentId: media.stage.id, focalRegion: null },
		] );
		expect( ( await readComplete( event.id ) ).status ).toBe( 200 );

		const cases = [
			[
				'ticket option gone',
				rewriteQuery(
					'fair_events_ticket_options',
					"str_replace( 'WHERE event_date_id', 'WHERE 1 = 0 AND event_date_id', $q )"
				),
				500,
				'fair_events_schedule_ticket_option_missing',
			],
			[
				'profile gone',
				rewriteQuery(
					'portrait_attachment_id FROM',
					"str_replace( 'WHERE id IN', 'WHERE 1 = 0 AND id IN', $q )"
				),
				500,
				'fair_events_team_member_missing',
			],
			[
				'attachment gone',
				`add_filter( 'query', static function ( $q ) { return ( false !== strpos( $q, 'wp_posts' ) && false !== strpos( $q, 'ID = ${ media.stage.id }' ) ) ? 'SELECT * FROM wp_posts WHERE 1 = 0' : $q; } );`,
				500,
				'fair_events_event_image_missing',
			],
			[
				'schedule query failed',
				rewriteQuery(
					'fair_events_schedule_items',
					"'SELECT broken FROM nowhere_2424'"
				),
				500,
				'fair_events_source_unavailable',
			],
			[
				'image brief query failed',
				rewriteQuery(
					'SELECT image_brief FROM',
					"'SELECT broken FROM nowhere_2524'"
				),
				500,
				'fair_events_source_unavailable',
			],
			[
				'images query failed',
				rewriteQuery(
					'fair_events_experimental_event_images',
					"'SELECT broken FROM nowhere_2424'"
				),
				500,
				'fair_events_source_unavailable',
			],
		];

		for ( const [ label, setup, status, code ] of cases ) {
			const result = await completeInProcess( event.id, setup );
			expect( [ label, result.status, result.body.code ] ).toEqual( [
				label,
				status,
				code,
			] );
		}
	} );
	test( 'linked article sections: typed targets, team eligibility and the public opt-in', async () => {
		const LINK = 'fairEventsExperimentalEventLink';
		const group = ( link, text ) =>
			`<!-- wp:group ${ JSON.stringify( {
				[ LINK ]: link,
			} ) } -->\n<div class="wp-block-group"><!-- wp:paragraph -->\n<p>${ text }</p>\n<!-- /wp:paragraph --></div>\n<!-- /wp:group -->`;

		const event = await createEvent();
		const ana = await createMember( { name: 'Ana', surname: 'Linked' } );
		const bea = await createMember( { name: 'Bea', surname: 'Linked' } );
		const cy = await createMember( { name: 'Cy', surname: 'Unassigned' } );

		// The standalone item and Ana get the same numeric ID.
		const shared = await evalJson( `
			global $wpdb;
			$items   = \\FairEvents\\Models\\ScheduleItem::get_table_name();
			$members = $wpdb->prefix . 'fair_events_team_members';
			$id      = 1 + max( (int) $wpdb->get_var( $wpdb->prepare( 'SELECT MAX(id) FROM %i', $items ) ), (int) $wpdb->get_var( $wpdb->prepare( 'SELECT MAX(id) FROM %i', $members ) ) );
			$wpdb->update( $items, array( 'id' => $id ), array( 'id' => ${ event.standaloneId } ) );
			$wpdb->update( $members, array( 'id' => $id ), array( 'id' => ${ ana.id } ) );
			echo 'JSON:' . wp_json_encode( array( 'id' => $id, 'error' => $wpdb->last_error ) );
		` );
		expect( shared.error ).toBe( '' );
		const sharedId = shared.id;
		memberIds[ memberIds.indexOf( ana.id ) ] = sharedId;

		for ( const memberId of [ sharedId, bea.id ] ) {
			const added = await call(
				'post',
				`${ eventPath( event.id ) }/team-members`,
				{ member_id: memberId }
			);
			expect( added.status, JSON.stringify( added.body ) ).toBe( 201 );
		}

		const at = ( type, id, extra = {} ) => ( {
			eventId: event.id,
			type,
			id,
			...extra,
		} );
		const writePrimary = ( anaPublic ) =>
			call( 'post', `/wp-json/wp/v2/fair_event/${ event.postId }`, {
				content: [
					group( at( 'schedule', sharedId ), 'Item copy' ),
					group(
						at(
							'team',
							sharedId,
							anaPublic ? { publicAssociation: true } : {}
						),
						'Ana copy'
					),
					group(
						at( 'team', bea.id, { publicAssociation: true } ),
						'Bea copy'
					),
					group(
						at( 'team', cy.id, { publicAssociation: true } ),
						'Cy copy'
					),
				].join( '\n\n' ),
			} );
		expect( ( await writePrimary( false ) ).status ).toBe( 200 );

		const page = await call( 'post', '/wp-json/wp/v2/pages', {
			title: `Linked sections ${ Date.now() }`,
			status: 'publish',
			content: group( at( 'team', sharedId ), 'Ana second' ),
		} );
		expect( page.status, JSON.stringify( page.body ) ).toBe( 201 );

		try {
			const linked = await call(
				'post',
				`${ eventPath( event.id ) }/link-post`,
				{ post_id: page.body.id }
			);
			expect( linked.status, JSON.stringify( linked.body ) ).toBe( 200 );

			const section = ( postId, targetId, text ) => ( {
				sourcePostId: postId,
				targetId,
				text,
			} );
			const item = `schedule-item:${ sharedId }`;
			const member = ( id ) => `team-member:${ id }`;
			const readBase = async ( path ) => {
				const res = await call(
					'get',
					`${ eventPath( event.id ) }/${ path }`
				);
				expect( res.status, JSON.stringify( res.body ) ).toBe( 200 );
				return res.body.linkedSections;
			};
			const readAll = async () => {
				const complete = await readComplete( event.id );
				expect( complete.status, JSON.stringify( complete.body ) ).toBe(
					200
				);
				return {
					complete: complete.body.linkedSections,
					base: await readBase( 'campaign-facts' ),
					public: await readBase( 'public-campaign-facts' ),
				};
			};

			const authenticated = [
				section( event.postId, item, 'Item copy' ),
				section( event.postId, member( sharedId ), 'Ana copy' ),
				section( event.postId, member( bea.id ), 'Bea copy' ),
				section( page.body.id, member( sharedId ), 'Ana second' ),
			];
			expect( await readAll() ).toEqual( {
				complete: authenticated,
				base: authenticated,
				// Members only where the Group allows the public association.
				public: [
					section( event.postId, item, 'Item copy' ),
					section( event.postId, member( bea.id ), 'Bea copy' ),
				],
			} );

			// Opting in on the Group shares it; unassigning Bea removes her.
			expect( ( await writePrimary( true ) ).status ).toBe( 200 );
			const removed = await call(
				'delete',
				`${ eventPath( event.id ) }/team-members/${ bea.id }`
			);
			expect( removed.status, JSON.stringify( removed.body ) ).toBe(
				200
			);
			const withoutBea = [
				section( event.postId, item, 'Item copy' ),
				section( event.postId, member( sharedId ), 'Ana copy' ),
				section( page.body.id, member( sharedId ), 'Ana second' ),
			];
			expect( await readAll() ).toEqual( {
				complete: withoutBea,
				base: withoutBea,
				public: [
					section( event.postId, item, 'Item copy' ),
					section( event.postId, member( sharedId ), 'Ana copy' ),
				],
			} );

			// Team directory off: base and public read without team targets;
			// complete keeps its feature-unavailable error.
			try {
				await setFeatures( {
					'team-members': false,
					'event-images': true,
				} );
				const onlyItem = [ section( event.postId, item, 'Item copy' ) ];
				expect( await readBase( 'campaign-facts' ) ).toEqual(
					onlyItem
				);
				expect( await readBase( 'public-campaign-facts' ) ).toEqual(
					onlyItem
				);
				expect( ( await readComplete( event.id ) ).status ).toBe( 409 );
			} finally {
				await setFeatures( {
					'team-members': true,
					'event-images': true,
				} );
			}

			// Fair Events Experimental inactive: no team members provider.
			const inactive = await evalJson( `
				wp_set_current_user( 1 );
				remove_all_filters( 'fair_events_campaign_linked_section_team_members' );
				$out = array();
				foreach ( array( 'campaign-facts', 'public-campaign-facts' ) as $path ) {
					$response = rest_do_request( new WP_REST_Request( 'GET', '/fair-events/v1/event-dates/${ Number(
						event.id
					) }/' . $path ) );
					$out[ $path ] = array( $response->get_status(), wp_list_pluck( (array) ( $response->get_data()['linkedSections'] ?? array() ), 'targetId' ) );
				}
				echo 'JSON:' . wp_json_encode( $out );
			` );
			expect( inactive ).toEqual( {
				'campaign-facts': [ 200, [ item ] ],
				'public-campaign-facts': [ 200, [ item ] ],
			} );
		} finally {
			await api.delete(
				`/wp-json/wp/v2/pages/${ page.body.id }?force=true`,
				{ headers: adminHeaders }
			);
		}
	} );

	/**
	 * Replace an event's ticket configuration.
	 *
	 * @param {number} id     Event date ID.
	 * @param {Object} config Body of PUT /event-dates/{id}/tickets.
	 * @return {Promise<Object>} The saved configuration.
	 */
	const saveTickets = async ( id, config ) => {
		const saved = await call( 'put', `${ eventPath( id ) }/tickets`, {
			capacity: null,
			ticket_types: [],
			sale_periods: [],
			prices: [],
			options: [],
			...config,
		} );
		expect( saved.status, JSON.stringify( saved.body ) ).toBe( 200 );
		return saved.body;
	};

	const ticketType = ( name, extra = {} ) => ( {
		name,
		capacity: null,
		minimum_activities: 0,
		maximum_activities: null,
		activities_enabled: true,
		disable_at: null,
		recurrence_scope: 'single_instance',
		minimum_instances: 1,
		group_ids: [],
		...extra,
	} );

	/** A standalone event with two sale periods, priced types and extras. */
	const createPricedEvent = async () => {
		const event = await createEvent( { schedule: false } );
		const config = await saveTickets( event.id, {
			ticket_types: [
				ticketType( 'Regular', {
					minimum_activities: 1,
					maximum_activities: 2,
				} ),
				ticketType( 'Members', {
					group_ids: [ 925930 ],
					disabled: true,
					disable_at: '2036-06-01 00:00:00',
					activities_enabled: false,
				} ),
			],
			sale_periods: [
				{
					name: 'Early',
					sale_start: null,
					sale_end: '2036-01-01 00:00:00',
				},
				{
					name: ' Late ',
					sale_start: '2036-01-01 00:00:00',
					sale_end: null,
				},
			],
			prices: [
				// Regular is free early; Members has no Late price.
				{ ticket_type_index: 0, sale_period_index: 0, price: 0 },
				{ ticket_type_index: 0, sale_period_index: 1, price: 15.5 },
				{ ticket_type_index: 1, sale_period_index: 0, price: 10 },
			],
			options: [
				{ name: 'Acro workshop', price: 0, capacity: 0 },
				{
					name: 'Dinner',
					short_name: 'Food',
					price: 99,
					derive_price_from_sale_period: true,
					period_prices: [ { sale_period_index: 0, price: 12 } ],
				},
			],
			settings: { minimum_activities: 1, schedule_enabled: true },
		} );
		const [ workshop, dinner ] = config.options;
		// The workshop is on the programme, but not bookable.
		const saved = await call(
			'put',
			`${ eventPath( event.id ) }/schedule`,
			{
				items: [
					{
						ticket_option_id: workshop.id,
						bookable: false,
						start_datetime: '2037-03-04 18:00:00',
						end_datetime: '2037-03-04 19:30:00',
					},
				],
			}
		);
		expect( saved.status, JSON.stringify( saved.body ) ).toBe( 200 );

		return {
			...event,
			typeIds: config.ticket_types.map( ( t ) => t.id ),
			periodIds: config.sale_periods.map( ( p ) => p.id ),
			workshopOptionId: workshop.id,
			dinnerOptionId: dinner.id,
		};
	};

	const siteSettings = () =>
		evalJson(
			"echo 'JSON:' . wp_json_encode( array( 'currency' => \\FairEventsShared\\Money::site_currency(), 'timezone' => wp_timezone_string(), 'today' => current_time( 'Y-m-d' ) ) );"
		);

	test( 'booking: configured ticket types, sale periods, prices and extras of a standalone event', async () => {
		const event = await createPricedEvent();
		const site = await siteSettings();
		const [ regular, members ] = event.typeIds;
		const [ early, late ] = event.periodIds;

		const { status, body } = await readComplete( event.id );
		expect( status, JSON.stringify( body ) ).toBe( 200 );

		expect( body.booking ).toEqual( {
			configEventDateId: event.id,
			currency: site.currency,
			salesTimezone: site.timezone,
			salePeriods: [
				{
					id: early,
					name: 'Early',
					// Inferred: the creation day, capped at today.
					startsAtLocal: `${ site.today }T00:00:00`,
					endsAtLocal: '2036-01-01T00:00:00',
					startInferred: true,
					endInferred: false,
				},
				{
					id: late,
					name: 'Late',
					startsAtLocal: '2036-01-01T00:00:00',
					// Inferred: the day after the event.
					endsAtLocal: '2037-03-05T00:00:00',
					startInferred: false,
					endInferred: true,
				},
			],
			ticketTypes: [
				{
					id: regular,
					name: 'Regular',
					disabled: false,
					stopsSellingAtLocal: null,
					recurrenceScope: 'single_instance',
					minimumOccurrences: 1,
					groupRestricted: false,
					extraSelection: { enabled: true, minimum: 1, maximum: 2 },
					prices: [
						{ salePeriodId: early, price: 0 },
						{ salePeriodId: late, price: 15.5 },
					],
				},
				{
					id: members,
					name: 'Members',
					disabled: true,
					stopsSellingAtLocal: '2036-06-01T00:00:00',
					recurrenceScope: 'single_instance',
					minimumOccurrences: 1,
					groupRestricted: true,
					extraSelection: {
						enabled: false,
						minimum: 0,
						maximum: null,
					},
					prices: [
						{ salePeriodId: early, price: 10 },
						{ salePeriodId: late, price: null },
					],
				},
			],
			extras: [
				{
					id: event.workshopOptionId,
					name: 'Acro workshop',
					shortName: null,
					pricingMode: 'fixed',
					price: 0,
					prices: [],
					// Sold out (capacity 0) is not configuration.
					bookable: false,
				},
				{
					id: event.dinnerOptionId,
					name: 'Dinner',
					shortName: 'Food',
					pricingMode: 'salePeriod',
					price: null,
					prices: [
						{ salePeriodId: early, price: 12 },
						{ salePeriodId: late, price: null },
					],
					bookable: true,
				},
			],
			extraSelectionWithoutTicketType: {
				enabled: true,
				minimum: 1,
				maximum: null,
			},
		} );
		// Programme references join the extras.
		expect( body.schedule.items.map( ( i ) => i.ticketOptionId ) ).toEqual(
			[ event.workshopOptionId ]
		);
		// Group IDs, capacities and sales stay out.
		expect( JSON.stringify( body.booking ) ).not.toContain( '925930' );

		// Base and public campaign facts are unchanged.
		for ( const path of [ 'campaign-facts', 'public-campaign-facts' ] ) {
			const res = await call(
				'get',
				`${ eventPath( event.id ) }/${ path }`
			);
			expect(
				res.status,
				`${ path } ${ JSON.stringify( res.body ) }`
			).toBe( 200 );
			expect( res.body ).not.toHaveProperty( 'booking' );
		}
	} );

	test( 'booking: a generated occurrence reads its series catalogue and windows', async () => {
		const series = await createEvent( { rrule: 'FREQ=WEEKLY;COUNT=3' } );
		expect( series.occurrenceIds ).toHaveLength( 2 );
		const config = await saveTickets( series.id, {
			ticket_types: [ ticketType( 'Regular' ) ],
			sale_periods: [
				{
					name: 'Open',
					sale_start: '2030-01-01 00:00:00',
					sale_end: null,
				},
			],
			prices: [
				{ ticket_type_index: 0, sale_period_index: 0, price: 20 },
			],
			options: [
				{ id: series.optionId, name: 'Acro workshop', price: 5 },
			],
		} );
		const periodId = config.sale_periods[ 0 ].id;

		const occurrenceId = series.occurrenceIds[ 0 ];
		const { status, body } = await readComplete( occurrenceId );
		expect( status, JSON.stringify( body ) ).toBe( 200 );

		expect( body.eventDateId ).toBe( occurrenceId );
		expect( body.event.timing.startDate ).toBe( '2037-03-11' );
		expect( body.booking.configEventDateId ).toBe( series.id );
		// The series' last occurrence (2037-03-18) closes the open period.
		expect( body.booking.salePeriods ).toEqual( [
			{
				id: periodId,
				name: 'Open',
				startsAtLocal: '2030-01-01T00:00:00',
				endsAtLocal: '2037-03-19T00:00:00',
				startInferred: false,
				endInferred: true,
			},
		] );
		expect( body.booking.ticketTypes ).toEqual( [
			expect.objectContaining( {
				id: config.ticket_types[ 0 ].id,
				prices: [ { salePeriodId: periodId, price: 20 } ],
			} ),
		] );
		expect( body.booking.extras ).toEqual( [
			expect.objectContaining( {
				id: series.optionId,
				pricingMode: 'fixed',
				price: 5,
				bookable: true,
			} ),
		] );
		const workshop = body.schedule.items.find( ( i ) => i.ticketOptionId );
		expect( workshop.ticketOptionId ).toBe( body.booking.extras[ 0 ].id );

		// The series itself reads the same catalogue.
		const master = await readComplete( series.id );
		expect( master.body.booking ).toEqual( body.booking );
	} );

	test( 'booking: an event without tickets or extras is complete and needs no Fair Audience', async () => {
		const event = await createEvent( { schedule: false } );
		const expected = {
			configEventDateId: event.id,
			salePeriods: [],
			ticketTypes: [],
			extras: [],
			extraSelectionWithoutTicketType: {
				enabled: true,
				minimum: 0,
				maximum: null,
			},
		};

		const active = await readComplete( event.id );
		expect( active.status, JSON.stringify( active.body ) ).toBe( 200 );
		expect( active.body.booking ).toMatchObject( expected );

		try {
			await wp(
				'plugin',
				'deactivate',
				'fair-audience-experimental',
				'fair-audience'
			);
			const inactive = await readComplete( event.id );
			expect( inactive.status, JSON.stringify( inactive.body ) ).toBe(
				200
			);
			expect( inactive.body.booking ).toMatchObject( expected );
		} finally {
			await wp(
				'plugin',
				'activate',
				'fair-audience',
				'fair-audience-experimental'
			);
		}
	} );

	test( 'booking: prices are read in the snapshot, and unreadable pricing is an error', async () => {
		const event = await createPricedEvent();
		const [ regular ] = event.typeIds;
		const [ early ] = event.periodIds;

		// Pause at the sale-period read, after the programme's options were
		// read. A second connection then raises the Regular early price and
		// the Dinner early price.
		const paused = await completeInProcess(
			event.id,
			`
			$GLOBALS['cf2593_done'] = false;
			add_filter( 'query', static function ( $q ) {
				global $wpdb;
				if ( $GLOBALS['cf2593_done'] || false === strpos( $q, 'fair_events_ticket_sale_periods' ) || false !== strpos( $q, 'information_schema' ) ) {
					return $q;
				}
				$GLOBALS['cf2593_done'] = true;
				$other = new wpdb( DB_USER, DB_PASSWORD, DB_NAME, DB_HOST );
				$other->set_prefix( $wpdb->prefix );
				$other->query( 'START TRANSACTION' );
				$other->update( $wpdb->prefix . 'fair_events_ticket_prices', array( 'price' => 7 ), array( 'ticket_type_id' => ${ regular }, 'sale_period_id' => ${ early } ) );
				$other->update( $wpdb->prefix . 'fair_events_ticket_option_prices', array( 'price' => 30 ), array( 'ticket_option_id' => ${ event.dinnerOptionId }, 'sale_period_id' => ${ early } ) );
				$other->query( 'COMMIT' );
				$GLOBALS['cf2593_seen'] = $other->get_var( $other->prepare( 'SELECT price FROM %i WHERE ticket_type_id = %d AND sale_period_id = %d', $wpdb->prefix . 'fair_events_ticket_prices', ${ regular }, ${ early } ) );
				$other->close();
				return $q;
			} );
			`,
			"$extra = $GLOBALS['cf2593_seen'] ?? null;"
		);
		const earlyPrice = ( booking, list, id ) =>
			booking[ list ]
				.find( ( entry ) => entry.id === id )
				.prices.find( ( p ) => p.salePeriodId === early ).price;

		expect( Number( paused.extra ) ).toBe( 7 );
		expect( paused.status, JSON.stringify( paused.body ) ).toBe( 200 );
		expect(
			earlyPrice( paused.body.booking, 'ticketTypes', regular )
		).toBe( 0 );
		expect(
			earlyPrice( paused.body.booking, 'extras', event.dinnerOptionId )
		).toBe( 12 );

		const fresh = await readComplete( event.id );
		expect( earlyPrice( fresh.body.booking, 'ticketTypes', regular ) ).toBe(
			7
		);
		expect(
			earlyPrice( fresh.body.booking, 'extras', event.dinnerOptionId )
		).toBe( 30 );

		const broken = ( needle ) =>
			rewriteQuery( needle, "'SELECT broken FROM nowhere_2593'" );
		const cases = [
			[ 'sale periods', 'fair_events_ticket_sale_periods' ],
			[ 'ticket types', 'FROM `wp_fair_events_ticket_types` WHERE' ],
			[ 'ticket prices', 'fair_events_ticket_prices' ],
			[ 'restrictions', 'fair_events_ticket_type_group_restrictions' ],
			[ 'extra prices', 'fair_events_ticket_option_prices' ],
			[ 'settings', 'SELECT setting_key, setting_value' ],
			[ 'last occurrence', 'SELECT start_date, end_date FROM' ],
			[ 'creation day', 'UNIX_TIMESTAMP( COALESCE' ],
		];
		for ( const [ label, needle ] of cases ) {
			const result = await completeInProcess(
				event.id,
				broken( needle )
			);
			expect( [ label, result.status, result.body.code ] ).toEqual( [
				label,
				500,
				'fair_events_source_unavailable',
			] );
		}

		// A non-transactional pricing table refuses the read.
		const myisam = await completeInProcess(
			event.id,
			`add_filter( 'query', static function ( $q ) { return false !== strpos( $q, 'information_schema' ) ? str_replace( 'ENGINE AS engine', "IF( TABLE_NAME LIKE '%fair_events_ticket_option_prices', 'MyISAM', ENGINE ) AS engine", $q ) : $q; } );`
		);
		expect( myisam.status ).toBe( 503 );
		expect( myisam.body.data ).toMatchObject( {
			reason: 'non_transactional_tables',
			retryable: false,
			tables: [
				expect.stringMatching( /fair_events_ticket_option_prices$/ ),
			],
		} );
	} );
} );
