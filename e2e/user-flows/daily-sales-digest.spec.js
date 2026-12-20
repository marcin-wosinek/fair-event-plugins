/**
 * E2E: a daily email route delivers a sales digest after paid transactions.
 *
 * Drives the real fair-payments-connector code — the
 * fair_payment_paid hook, the notification queue table, and the daily cron
 * callback — through the wp-env instance and asserts on what the recipient
 * would receive (mail captured by e2e/mu-plugins/fair-e2e-support.php). The
 * eval-file helper scripts/digest-flow.php stands in for WP-Cron and for the
 * paying customer; no real mail or payment is involved.
 */

import { test, expect } from '@playwright/test';
import { runScript, ADMIN_USER, ADMIN_PASSWORD } from '../support/wp-cli.js';

const flow = ( args ) => runScript( 'digest-flow.php', 'E2E_DIGEST', args );

/**
 * One digest section's HTML, from its bold heading to the next digest
 * heading (payment bodies have bold lines of their own).
 *
 * @param {string} body    Captured mail body.
 * @param {string} heading Section heading text.
 * @return {string} The section.
 */
const section = ( body, heading ) => {
	const start = body.indexOf( `<b>${ heading }</b>` );
	expect( start, `section "${ heading }"` ).toBeGreaterThanOrEqual( 0 );
	const rest = body.slice( start + heading.length + 7 );
	const next = rest.search(
		/<b>(Payments recorded on |Recorded on |Regular daily report: )/
	);
	return body.slice(
		start,
		next === -1 ? undefined : start + heading.length + 7 + next
	);
};

test.describe( 'daily sales digest', () => {
	test.afterAll( () => {
		flow( 'cleanup' );
	} );

	test( 'queues paid sales and keeps today’s for tomorrow', () => {
		const queued = flow( 'enqueue daily 0' );

		// Every paid transaction is queued once, tagged with the route's frequency.
		expect( queued.rows ).toHaveLength( 3 );
		for ( const row of queued.rows ) {
			expect( row.frequency ).toBe( 'daily' );
			expect( row.status ).toBe( 'pending' );
			expect( row.destination ).toBe( 'owner@example.test' );
		}
		// Include PII off: only the abbreviated name is ever stored.
		for ( const row of queued.rows ) {
			expect( row.rendered_text ).toContain( 'Jane D.' );
			expect( row.rendered_text ).not.toContain( 'Doe' );
			expect( row.rendered_text ).not.toContain( '@example.test' );
		}

		// Other frequencies' callbacks leave the daily rows alone.
		const hourly = flow( 'flush hourly' );
		expect( hourly.mail ).toHaveLength( 0 );
		expect( hourly.rows.map( ( r ) => r.status ) ).toEqual( [
			'pending',
			'pending',
			'pending',
		] );

		// Today's payments wait for tomorrow's digest, however late it gets.
		const today = flow( 'flush daily ok 23:55' );
		expect( today.mail ).toHaveLength( 0 );
		expect( today.rows.map( ( r ) => r.status ) ).toEqual( [
			'pending',
			'pending',
			'pending',
		] );
	} );

	test( 'a route with Include PII on delivers full names, once', () => {
		flow( 'enqueue hourly 1' );

		const sent = flow( 'flush hourly' );
		expect( sent.mail ).toHaveLength( 1 );
		expect( sent.mail[ 0 ].body ).toContain(
			'3 sales · 15.50 EUR, 20.00 USD'
		);
		expect( sent.mail[ 0 ].body ).toContain( 'Jane Doe 9001' );
		expect( sent.mail[ 0 ].body ).toContain( 'Jane Doe 9003' );
		expect( flow( 'flush hourly' ).mail ).toHaveLength( 1 );
	} );

	test( 'Send test reports its own result and leaves queued sales untouched', async ( {
		request,
	} ) => {
		const queued = flow( 'enqueue daily 0' );
		expect( queued.rows ).toHaveLength( 3 );

		const res = await request.post(
			'/wp-json/fair-payments-connector/v1/notifications/test',
			{
				headers: {
					Authorization:
						'Basic ' +
						Buffer.from(
							`${ ADMIN_USER }:${ ADMIN_PASSWORD }`
						).toString( 'base64' ),
				},
				data: {
					channel: 'email',
					destination: 'owner@example.test',
					include_pii: false,
				},
			}
		);
		expect( res.status() ).toBe( 200 );
		expect( await res.json() ).toHaveProperty( 'success', true );

		// The test message went out on its own; the queue is exactly as it was,
		// so a successful test says nothing about scheduled delivery.
		const after = flow( 'report' );
		expect( after.rows ).toEqual( queued.rows );
		expect( after.mail ).toHaveLength( 1 );
		expect( after.mail[ 0 ].subject ).toContain( 'Payment notification' );
		expect( after.mail[ 0 ].body ).not.toContain( 'Payments recorded on' );
	} );

	test( 'an older signup paid yesterday counts toward yesterday', () => {
		// Signed up three days ago, paid yesterday.
		const queued = flow( 'enqueue-sales 9101:25.00:EUR:3:1' );
		expect( queued.rows ).toHaveLength( 1 );

		// Not due before 08:00 site time.
		expect( flow( 'flush daily ok 07:55' ).mail ).toHaveLength( 0 );

		const sent = flow( 'flush daily ok 08:00' );
		expect( sent.mail ).toHaveLength( 1 );
		const [ , yesterday ] = sent.dates;
		const day = section(
			sent.mail[ 0 ].body,
			`Payments recorded on ${ yesterday }`
		);
		expect( day ).toContain( '1 payment, totalling 25.00 EUR.' );
		expect( day ).toContain( 'Event 9101' );
		expect( sent.mail[ 0 ].subject ).toContain( 'Payment notification' );
		expect( sent.mail[ 0 ].body ).not.toContain( 'Catch-up' );
	} );

	test( 'missed days are caught up in one report, through a failed send and retry', () => {
		flow(
			'enqueue-sales 9201:20.00:EUR:1:1 9202:20.00:EUR:2:1 9203:25.00:EUR:5:2 9204:10.00:EUR:0:0 9205:5.00:USD:4:4'
		);

		// A failed send keeps every due payment pending.
		const failed = flow( 'flush daily fail' );
		expect( failed.mail ).toHaveLength( 0 );
		expect( failed.rows.map( ( r ) => r.status ) ).toEqual(
			Array( 5 ).fill( 'pending' )
		);
		expect( failed.rows[ 0 ].last_error ).toBe(
			'Channel reported a failed send.'
		);

		const sent = flow( 'flush daily ok 08:05' );
		expect( sent.mail ).toHaveLength( 1 );
		const { subject, body } = sent.mail[ 0 ];
		const [ , yesterday, twoDaysAgo, threeDaysAgo, fourDaysAgo ] =
			sent.dates;

		const range = `${ fourDaysAgo } – ${ twoDaysAgo }`;
		expect( subject ).toContain( `Catch-up payment report for ${ range }` );
		expect( body ).toContain( `<b>Catch-up report for ${ range }</b>` );
		expect( body ).not.toContain( threeDaysAgo );

		const oldest = section( body, `Recorded on ${ fourDaysAgo }` );
		expect( oldest ).toContain( '1 payment, totalling 5.00 USD.' );
		expect( oldest ).toContain( 'Event 9205' );
		const older = section( body, `Recorded on ${ twoDaysAgo }` );
		expect( older ).toContain( '1 payment, totalling 25.00 EUR.' );
		expect( older ).toContain( 'Event 9203' );
		const regular = section(
			body,
			`Regular daily report: payments recorded on ${ yesterday }`
		);
		expect( regular ).toContain( '2 payments, totalling 40.00 EUR.' );
		expect( regular ).toContain( 'Event 9201' );
		expect( regular ).toContain( 'Event 9202' );
		expect( body ).not.toContain( 'Event 9204' );

		// Only today's payment is still queued, and nothing is sent twice.
		expect( sent.rows.map( ( r ) => r.status ) ).toEqual( [
			'sent',
			'sent',
			'sent',
			'pending',
			'sent',
		] );
		expect( flow( 'flush daily ok 08:10' ).mail ).toHaveLength( 1 );
	} );

	test( 'before 08:00 only overdue days go out; yesterday keeps its time', () => {
		flow( 'enqueue-sales 9301:45.00:EUR:2:2 9302:70.00:EUR:1:1' );

		const early = flow( 'flush daily ok 06:30' );
		expect( early.mail ).toHaveLength( 1 );
		expect( early.mail[ 0 ].body ).toContain( 'Event 9301' );
		expect( early.mail[ 0 ].body ).not.toContain( 'Event 9302' );

		const regular = flow( 'flush daily ok 08:00' );
		expect( regular.mail ).toHaveLength( 2 );
		expect( regular.mail[ 1 ].subject ).not.toContain( 'Catch-up' );
		expect( regular.mail[ 1 ].body ).toContain( 'Event 9302' );
	} );

	test( 'a send interrupted midway is held until an operator decides', () => {
		flow( 'enqueue-sales 9401:45.00:EUR:1:1' );
		flow( 'interrupt' );

		const held = flow( 'flush daily' );
		expect( held.mail ).toHaveLength( 0 );
		expect( held.rows[ 0 ].status ).toBe( 'held' );

		expect( flow( 'held retry' ).rows[ 0 ].status ).toBe( 'pending' );
		expect( flow( 'flush daily' ).mail ).toHaveLength( 1 );

		flow( 'interrupt' );
		flow( 'flush daily' );
		expect( flow( 'held confirm' ).rows[ 0 ].status ).toBe( 'sent' );
		expect( flow( 'flush daily' ).mail ).toHaveLength( 1 );
	} );
} );
