/**
 * Playwright API tests for date-only sharing reminders (#2608): saving and
 * converting them, and delivery runs at fixed moments: the member's hour,
 * missed windows, clock changes, independent channels, retries, overlapping
 * and interrupted runs, and changes made while a reminder waits.
 *
 * Runs are started through the fixture with a fixed clock, for dates far
 * from other fixtures. Nothing leaves the tests site.
 */

import { test, expect } from '@playwright/test';
import {
	FEATURES,
	contexts,
	restore,
	snapshot,
	steps,
} from './memberNotificationsFixture.js';

const PATH = '/wp-json/fair-events-experimental/v1/whatsapp/reminders';
const CHAT = '880011';
const OTHER_CHAT = '880022';
const EMAIL = 'ana.dated@example.com';
const DIGITS = '34600000601';

// 2037-W10 is Monday March 2 to Sunday March 8.
const DAY = '2037-03-04';
const NEXT_DAY = '2037-03-05';

test.describe( 'Date-only sharing reminders', () => {
	test.describe.configure( { mode: 'serial' } );

	let saved;
	let admin;
	let visitor;
	let feed;
	let ana;
	let bea;
	const created = {
		termIds: [],
		pageIds: [],
		sourceIds: [],
		eventIds: [],
		memberIds: [],
	};

	const ALL = { email: true, whatsapp: true, telegram: true, chat: CHAT };
	const feature = ( overrides ) => [
		'option',
		FEATURES,
		{
			...saved[ FEATURES ],
			'team-members': true,
			whatsapp: true,
			...overrides,
		},
	];
	const remind = ( date = DAY, member = ana ) => [
		'remind',
		feed.sourceId,
		member,
		date,
		feed.summaryUrl,
	];
	const state = () => [ 'state', feed.sourceId ];
	const tick = ( moment ) => [ 'tick', moment ];
	const telegramAnswers = ( value ) => [
		'option',
		'fair_e2e_telegram_response',
		value,
	];
	const put = ( data, context = admin ) =>
		context.put( `${ PATH }/${ feed.sourceId }/date`, { data } );
	const remove = () => admin.delete( `${ PATH }/${ feed.sourceId }/date` );
	const listed = async () =>
		( await ( await admin.get( PATH ) ).json() ).feeds.find(
			( { source_id: id } ) => id === feed.sourceId
		);

	test.beforeAll( async () => {
		saved = await snapshot();
		( { admin, visitor } = await contexts() );
		await steps( feature(), [
			'option',
			'timezone_string',
			'Europe/Madrid',
		] );
		[ feed, ana, bea ] = await steps(
			[ 'feed', 'dated' ],
			[ 'member', { name: 'Ana', email: EMAIL, phone: `+${ DIGITS }` } ],
			[
				'member',
				{
					name: 'Bea',
					email: 'bea.dated@example.com',
					phone: '+34 600 000 602',
				},
			]
		);
		created.termIds.push( feed.termId );
		created.pageIds.push( feed.pageId );
		created.sourceIds.push( feed.sourceId );
		created.memberIds.push( ana, bea );
		const weeks = [
			'2037-W10',
			'2037-W13',
			'2037-W14',
			'2037-W43',
			'2037-W44',
		];
		created.eventIds = await steps(
			...weeks.map( ( week ) => [ 'event', feed.termId, week ] )
		);
		await steps(
			[ 'connect', feed.summaryUrl ],
			[ 'bot', '700300400' ],
			[ 'log' ]
		);
	} );

	test.afterAll( async () => {
		await steps( [ 'cleanup', created ] );
		await restore( saved );
		await admin.dispose();
		await visitor.dispose();
	} );

	test( 'needs an administrator, an opted-in member and a coming date', async () => {
		const body = { member_id: ana, send_date: DAY };
		expect( ( await put( body, visitor ) ).status() ).toBe( 401 );
		const none = await put( body );
		expect( none.status() ).toBe( 400 );
		expect( ( await none.json() ).code ).toBe( 'no_channel_opt_in' );

		await steps( [ 'choose', ana, { email: true } ] );
		for ( const send_date of [ '2020-01-01', '2037-02-30', 'soon' ] ) {
			expect( ( await put( { ...body, send_date } ) ).status() ).toBe(
				400
			);
		}
		const ok = await put( body );
		expect( ok.status() ).toBe( 200 );
		const { dated } = await ok.json();
		expect( dated.pending ).toMatchObject( {
			member_id: ana,
			send_date: DAY,
			hour: 9,
			can_send: true,
			locked: false,
		} );
		expect( dated.pending.next_send ).toContain( '9:00' );
		expect( dated.pending.channels.email.ready ).toBe( true );
		// Addresses stay masked for this list.
		expect( JSON.stringify( dated ) ).not.toContain( EMAIL );
		expect( ( await remove() ).status() ).toBe( 200 );
		expect( ( await remove() ).status() ).toBe( 404 );
	} );

	test( 'sends inside the member’s hour, on every ready channel, once', async () => {
		const [ , , ...before ] = await steps(
			[ 'choose', ana, ALL ],
			remind(),
			tick( '2037-03-03 09:05' ),
			tick( `${ DAY } 08:30` ),
			tick( `${ DAY } 08:59` ),
			state(),
			[ 'log' ]
		);
		expect( before.at( -2 ) ).toMatchObject( {
			state: 'pending',
			sends: {},
		} );
		expect( before.at( -1 ) ).toEqual( {
			email: [],
			telegram: [],
			whatsapp: [],
		} );
		const after = await steps(
			tick( `${ DAY } 09:00` ),
			state(),
			tick( `${ DAY } 09:05` ),
			tick( `${ NEXT_DAY } 09:00` ),
			[ 'log' ]
		);
		expect( after[ 1 ] ).toMatchObject( {
			state: 'completed',
			sends: {
				email: 'accepted/1',
				telegram: 'accepted/1',
				whatsapp: 'accepted/1',
			},
		} );
		expect( after.at( -1 ) ).toEqual( {
			email: [ EMAIL ],
			telegram: [ CHAT ],
			whatsapp: [ DIGITS ],
		} );
		const { dated } = await listed();
		expect( dated.pending ).toBeNull();
		expect( dated.history[ 0 ].sends ).toHaveLength( 3 );
	} );

	test( 'a reminder made inside the hour goes out, and one made at its end waits', async () => {
		const results = await steps(
			[ 'choose', ana, { email: true } ],
			remind(),
			tick( `${ DAY } 09:35` ),
			state(),
			[ 'log' ],
			remind(),
			tick( `${ DAY } 10:00` ),
			tick( `${ DAY } 18:00` ),
			tick( `${ NEXT_DAY } 08:55` ),
			state(),
			tick( `${ NEXT_DAY } 09:00` ),
			state(),
			[ 'log' ]
		);
		expect( results[ 3 ].state ).toBe( 'completed' );
		expect( results[ 9 ] ).toMatchObject( { state: 'pending', sends: {} } );
		expect( results[ 11 ].state ).toBe( 'completed' );
		expect( results.at( -1 ).email ).toEqual( [ EMAIL ] );
	} );

	test( 'changes made while it waits apply to the send', async () => {
		const results = await steps(
			// A later hour moves it.
			[ 'choose', ana, { email: true } ],
			remind(),
			[ 'choose', ana, { email: true, hour: 15 } ],
			tick( `${ DAY } 09:00` ),
			tick( `${ DAY } 15:20` ),
			[ 'log' ],
			// Turning the only channel off keeps it waiting.
			[ 'choose', ana, { email: true, telegram: true, chat: CHAT } ],
			remind(),
			[ 'choose', ana, {} ],
			tick( `${ DAY } 09:00` ),
			state(),
			[ 'log' ],
			// Another chat gets it once the channel is back.
			[ 'choose', ana, { telegram: true, chat: OTHER_CHAT } ],
			tick( `${ NEXT_DAY } 09:00` ),
			[ 'log' ],
			// Another member gets it on their own channels.
			remind(),
			[ 'choose', bea, { email: true } ],
			remind( DAY, bea ),
			tick( `${ DAY } 09:00` ),
			[ 'log' ],
			// STOP while it waits: WhatsApp stays silent.
			[ 'choose', ana, { email: true, whatsapp: true } ],
			remind(),
			[
				'incoming',
				{
					from: DIGITS,
					text: 'STOP',
					timestamp: Math.floor( Date.now() / 1000 ) + 60,
					phone_number_id: '200000000000002',
				},
			],
			tick( `${ DAY } 09:00` ),
			state(),
			[ 'log' ]
		);
		expect( results[ 5 ].email ).toEqual( [ EMAIL ] );
		expect( results[ 10 ] ).toMatchObject( {
			state: 'pending',
			reason: 'no_ready_channel',
		} );
		expect( results[ 11 ] ).toEqual( {
			email: [],
			telegram: [],
			whatsapp: [],
		} );
		expect( results[ 14 ] ).toEqual( {
			email: [],
			telegram: [ OTHER_CHAT ],
			whatsapp: [],
		} );
		expect( results[ 19 ].email ).toEqual( [ 'bea.dated@example.com' ] );
		expect( results[ 24 ].state ).toBe( 'completed' );
		expect( results[ 25 ] ).toEqual( {
			email: [ EMAIL ],
			telegram: [],
			whatsapp: [],
		} );
	} );

	test( 'only the refused channel is tried again, in the member’s hour', async () => {
		const results = await steps(
			[ 'choose', ana, { email: true, telegram: true, chat: CHAT } ],
			remind(),
			telegramAnswers( 'connect' ),
			tick( `${ DAY } 09:00` ),
			state(),
			telegramAnswers( 'rate_limited' ),
			tick( `${ DAY } 09:55` ),
			state(),
			telegramAnswers( null ),
			tick( `${ DAY } 10:00` ),
			state(),
			tick( `${ NEXT_DAY } 09:00` ),
			state(),
			[ 'log' ]
		);
		expect( results[ 4 ] ).toMatchObject( {
			state: 'pending',
			reason: 'retrying',
			sends: { email: 'accepted/1', telegram: 'retry:transport/1' },
		} );
		expect( results[ 7 ].sends.telegram ).toBe( 'retry:rate_limited/2' );
		expect( results[ 10 ].sends.telegram ).toBe( 'retry:rate_limited/2' );
		expect( results[ 12 ] ).toMatchObject( {
			state: 'completed',
			sends: { email: 'accepted/1', telegram: 'accepted/3' },
		} );
		expect( results.at( -1 ).email ).toEqual( [ EMAIL ] );

		// Preferences are read again before the retry.
		const off = await steps(
			remind(),
			telegramAnswers( 'rate_limited' ),
			tick( `${ DAY } 09:00` ),
			[ 'log' ],
			telegramAnswers( null ),
			[ 'choose', ana, { email: true } ],
			tick( `${ DAY } 09:05` ),
			state(),
			[ 'log' ]
		);
		expect( off[ 7 ] ).toMatchObject( {
			state: 'completed',
			sends: { telegram: 'skipped:channel_off/1' },
		} );
		expect( off.at( -1 ) ).toEqual( {
			email: [],
			telegram: [],
			whatsapp: [],
		} );
	} );

	test( 'an uncertain or permanently refused send is never repeated', async () => {
		const results = await steps(
			[ 'choose', ana, { telegram: true, chat: CHAT } ],
			remind(),
			telegramAnswers( 'timeout' ),
			tick( `${ DAY } 09:00` ),
			state(),
			telegramAnswers( null ),
			tick( `${ DAY } 09:05` ),
			[ 'log' ],
			remind(),
			telegramAnswers( 'blocked' ),
			tick( `${ DAY } 09:00` ),
			state(),
			telegramAnswers( null ),
			tick( `${ DAY } 09:05` ),
			[ 'log' ],
			// WhatsApp refuses for now, then accepts; email fails, then works.
			[ 'choose', ana, { whatsapp: true, email: true } ],
			remind(),
			[ 'option', 'fair_e2e_whatsapp_response', { rate_limited: true } ],
			[ 'option', 'fair_e2e_fail_mail_to', EMAIL ],
			tick( `${ DAY } 09:00` ),
			state(),
			[ 'option', 'fair_e2e_whatsapp_response', null ],
			[ 'option', 'fair_e2e_fail_mail_to', null ],
			tick( `${ DAY } 09:05` ),
			state()
		);
		expect( results[ 4 ] ).toMatchObject( {
			state: 'completed',
			sends: { telegram: 'uncertain:transport/1' },
		} );
		expect( results[ 7 ].telegram ).toEqual( [ CHAT ] );
		expect( results[ 11 ] ).toMatchObject( {
			state: 'failed',
			sends: { telegram: 'failed:chat_blocked/1' },
		} );
		expect( results[ 14 ].telegram ).toEqual( [ CHAT ] );
		expect( results[ 20 ].sends ).toEqual( {
			email: 'retry:mail_failed/1',
			whatsapp: 'retry:rate_limited/1',
		} );
		expect( results[ 24 ] ).toMatchObject( {
			state: 'completed',
			sends: { email: 'accepted/2', whatsapp: 'accepted/2' },
		} );
	} );

	test( 'overlapping runs send once, and an interrupted send stays uncertain', async () => {
		// Several WP-CLI processes run at once.
		test.slow();
		await steps( [ 'log' ], [ 'choose', ana, ALL ], remind() );
		await Promise.all(
			[ 1, 2, 3 ].map( () => steps( tick( `${ DAY } 09:00` ) ) )
		);
		const [ , done, log ] = await steps(
			tick( `${ DAY } 09:05` ),
			state(),
			[ 'log' ]
		);
		expect( done.state ).toBe( 'completed' );
		expect( log ).toEqual( {
			email: [ EMAIL ],
			telegram: [ CHAT ],
			whatsapp: [ DIGITS ],
		} );

		await steps(
			[ 'choose', ana, { telegram: true, chat: CHAT } ],
			remind()
		);
		expect( await steps( [ 'crash', `${ DAY } 09:00` ] ) ).toBeNull();
		const [ , busy, , , settled, after ] = await steps(
			tick( `${ DAY } 09:05` ),
			state(),
			[ 'age', feed.sourceId, 20 ],
			tick( `${ DAY } 09:25` ),
			state(),
			[ 'log' ]
		);
		expect( busy ).toMatchObject( {
			state: 'pending',
			sends: { telegram: 'sending/1' },
		} );
		expect( settled ).toMatchObject( {
			state: 'completed',
			sends: { telegram: 'uncertain:interrupted/1' },
		} );
		expect( after.telegram ).toEqual( [] );
	} );

	test( 'clock changes move or merge the hour without a second send', async () => {
		const results = await steps(
			[ 'choose', ana, { email: true, hour: 2 } ],
			[ 'log' ],
			// Spring: 02:00 does not exist on 2037-03-29; 03:00 follows 01:59.
			remind( '2037-03-29' ),
			tick( '2037-03-29 01:59' ),
			state(),
			tick( '2037-03-29 03:00' ),
			state(),
			tick( '2037-03-29 03:05' ),
			tick( '2037-03-30 02:00' ),
			[ 'log' ],
			// Autumn: 02:00 to 02:59 happens twice on 2037-10-25.
			remind( '2037-10-25' ),
			tick( '2037-10-25T02:30:00+02:00' ),
			tick( '2037-10-25T02:30:00+01:00' ),
			[ 'log' ],
			// Its second pass is not another window either.
			remind( '2037-10-25' ),
			tick( '2037-10-25T02:30:00+01:00' ),
			state(),
			tick( '2037-10-26 02:00' ),
			[ 'log' ]
		);
		expect( results[ 4 ].state ).toBe( 'pending' );
		expect( results[ 6 ].state ).toBe( 'completed' );
		for ( const log of [ results[ 9 ], results[ 13 ], results[ 18 ] ] ) {
			expect( log.email ).toEqual( [ EMAIL ] );
		}
		expect( results[ 16 ] ).toMatchObject( {
			state: 'pending',
			sends: {},
		} );
	} );

	test( 'email and Telegram work, and can be planned, without WhatsApp', async () => {
		await steps(
			[ 'choose', ana, ALL ],
			[ 'log' ],
			feature( { whatsapp: false } )
		);
		const body = await ( await admin.get( PATH ) ).json();
		expect( body.whatsapp_enabled ).toBe( false );
		expect( body.notification_members.map( ( { id } ) => id ) ).toContain(
			ana
		);
		const res = await put( { member_id: ana, send_date: DAY } );
		expect( res.status() ).toBe( 200 );
		expect(
			( await res.json() ).dated.pending.channels.whatsapp.reason
		).toBe( 'whatsapp_unavailable' );
		const [ , done, log ] = await steps(
			tick( `${ DAY } 09:00` ),
			state(),
			[ 'log' ],
			feature()
		);
		expect( done.sends ).toEqual( {
			email: 'accepted/1',
			telegram: 'accepted/1',
			whatsapp: 'skipped:whatsapp_unavailable/0',
		} );
		expect( log ).toEqual( {
			email: [ EMAIL ],
			telegram: [ CHAT ],
			whatsapp: [],
		} );
	} );

	test( 'a weekly reminder is kept until it is explicitly converted', async () => {
		const [ next ] = await steps(
			[ 'weekly', feed.sourceId, ana, feed.summaryUrl ],
			[ 'choose', ana, { whatsapp: true } ],
			[ 'week', '2037-W13', feed.sourceId ],
			[ 'log' ]
		);
		expect( next.send_week ).toMatch( /^\d{4}-W\d{2}$/ );
		const template = { name: 'member_summary', language: 'es_ES' };
		const body = { member_id: ana, send_date: DAY, template };

		const unasked = await put( body );
		expect( unasked.status() ).toBe( 409 );
		expect( ( await unasked.json() ).code ).toBe( 'conversion_required' );
		// Without a channel the member chose, nothing is converted.
		const beaRes = await put( {
			...body,
			convert: true,
			member_id: ( await steps( [ 'choose', bea, {} ] ), bea ),
		} );
		expect( ( await beaRes.json() ).code ).toBe( 'no_channel_opt_in' );
		// The weekly message of that week already went out.
		const late = await put( {
			...body,
			convert: true,
			send_date: '2037-03-25',
		} );
		expect( ( await late.json() ).code ).toBe( 'week_already_reminded' );
		let [ weekly ] = await steps( [ 'weekly-state', feed.sourceId ] );
		expect( weekly.reminder.enabled ).toBe( true );
		expect( weekly.next ).not.toBeNull();

		const historyBefore = ( await listed() ).latest_run;
		const converted = await put( { ...body, convert: true } );
		expect( converted.status() ).toBe( 200 );
		const shown = await converted.json();
		expect( shown.reminder ).toMatchObject( {
			enabled: false,
			day_of_week: 2,
			time_of_day: '11:30',
			consent_confirmed: true,
		} );
		expect( shown.reminder.converted_on ).toBeTruthy();
		expect( shown.latest_run ).toEqual( historyBefore );
		[ weekly ] = await steps( [ 'weekly-state', feed.sourceId ] );
		expect( weekly.next ).toBeNull();

		// A weekly run that was already queued sends nothing.
		const results = await steps(
			[ 'log' ],
			[ 'week', '2037-W10', feed.sourceId ],
			tick( `${ DAY } 09:00` ),
			state(),
			[ 'log' ]
		);
		expect( results[ 1 ].state ).toBe( 'inactive' );
		expect( results[ 3 ].state ).toBe( 'completed' );
		expect( results[ 4 ].whatsapp ).toEqual( [ DIGITS ] );
	} );

	test( 'the weekly reminder cannot run next to a waiting one', async () => {
		await steps( remind( '2037-03-24' ) );
		const template = { name: 'member_summary', language: 'es_ES' };
		const res = await admin.put( `${ PATH }/${ feed.sourceId }`, {
			data: {
				enabled: true,
				day_of_week: 2,
				time_of_day: '11:30',
				recipient: { kind: 'member', member_id: ana },
				consent: true,
				template,
			},
		} );
		expect( res.status() ).toBe( 409 );
		expect( ( await res.json() ).code ).toBe( 'date_reminder_pending' );
		// Turned on some other way, it still never sends twice.
		const [ , , blocked ] = await steps(
			[ 'weekly', feed.sourceId, ana, feed.summaryUrl ],
			tick( '2037-03-24 09:00' ),
			state()
		);
		expect( blocked ).toMatchObject( {
			state: 'pending',
			reason: 'weekly_active',
			sends: {},
		} );
		await remove();
	} );

	test( 'a conversion stops a weekly run that is already busy', async () => {
		const results = await steps(
			[ 'choose', ana, { whatsapp: true } ],
			[ 'weekly', feed.sourceId, ana, feed.summaryUrl ],
			[ 'log' ],
			[
				'week-converted',
				'2037-W14',
				feed.sourceId,
				ana,
				'2037-04-01',
				feed.summaryUrl,
			],
			[ 'log' ]
		);
		expect( results[ 3 ] ).toMatchObject( {
			state: 'skipped',
			reason: 'converted',
		} );
		expect( results[ 4 ].whatsapp ).toEqual( [] );
		const [ , after, log ] = await steps(
			tick( '2037-04-01 09:00' ),
			state(),
			[ 'log' ]
		);
		expect( after.state ).toBe( 'completed' );
		expect( log.whatsapp ).toEqual( [ DIGITS ] );
	} );

	test( 'a waiting reminder outlives deactivation', async () => {
		const [ , , unscheduled ] = await steps(
			[ 'choose', ana, { email: true } ],
			remind(),
			[ 'unschedule' ]
		);
		expect( unscheduled ).toBe( false );
		// The next request with the plugin on queues the runs again.
		const [ schedule, , after, log ] = await steps(
			[ 'scheduled' ],
			tick( `${ NEXT_DAY } 09:10` ),
			state(),
			[ 'log' ]
		);
		expect( schedule ).toBe( 'fair_events_experimental_five_minutes' );
		expect( after.state ).toBe( 'completed' );
		expect( log.email ).toEqual( [ EMAIL ] );
	} );

	test( 'a waiting reminder ends with its member', async () => {
		const results = await steps(
			[ 'option', 'fair_e2e_whatsapp_response', null ],
			[ 'choose', bea, { email: true } ],
			remind( DAY, bea ),
			[ 'delete-member', bea ],
			state(),
			[ 'log' ],
			tick( `${ DAY } 09:00` ),
			[ 'log' ]
		);
		expect( results[ 3 ] ).toBe( true );
		expect( results[ 4 ] ).toMatchObject( {
			state: 'cancelled',
			reason: 'member_deleted',
		} );
		expect( results.at( -1 ).email ).toEqual( [] );
	} );
} );
