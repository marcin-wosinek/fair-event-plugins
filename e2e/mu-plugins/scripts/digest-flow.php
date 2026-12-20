<?php
/**
 * Drive the fair-payments-connector daily digest flow for the digest E2E spec.
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/digest-flow.php <action> [args]
 *
 * Actions (each prints a single `E2E_DIGEST:{json}` line):
 *   enqueue <frequency> <include_pii 0|1>  Configure one enabled email route and
 *                                          emit three paid transactions.
 *   enqueue-sales <sale>...                Switch the site to Europe/Madrid,
 *                                          configure a daily email route and emit
 *                                          one paid transaction per sale, written
 *                                          id:amount:currency:signup_days:paid_days.
 *                                          Days count back from today in the site
 *                                          timezone (local noon); paid_days 0 means
 *                                          now. The queue row is backdated to the
 *                                          payment time.
 *   report                                 Print the queue rows and captured mail.
 *   flush <frequency> [ok|fail] [HH:MM]    Run that frequency's cron callback;
 *                                          `fail` makes wp_mail() report failure.
 *                                          Runs as if it were HH:MM site time
 *                                          today (default 08:00).
 *   interrupt                              Leave the queued rows as a run that died
 *                                          while sending would.
 *   held <retry|confirm>                   Settle every report on hold.
 *   cleanup                                Remove the route, queue rows, and mail.
 *
 * The output carries the queue rows, the mail captured by
 * fair-e2e-support.php, and the site-formatted dates 0–5 days back, so the
 * spec asserts on what a recipient would receive.
 *
 * @package FairEventsE2E
 */

use FairPaymentsConnector\Hooks\DigestHooks;
use FairPaymentsConnector\Services\NotificationQueue;
use FairPaymentsConnector\Settings\NotificationSettings;

const FAIR_E2E_DIGEST_ROUTE = 'e2e-digest-route';
const FAIR_E2E_DIGEST_TO    = 'owner@example.test';
const FAIR_E2E_DIGEST_TZ    = 'fair_e2e_digest_previous_timezone';

global $wpdb;
$queue_table = $wpdb->prefix . 'fair_payment_notification_queue';

/**
 * Print the current queue rows and captured mail as the spec's payload.
 *
 * @param string $queue_table Queue table name.
 */
function fair_e2e_digest_report( $queue_table ) {
	global $wpdb;

	$rows = $wpdb->get_results(
		$wpdb->prepare(
			'SELECT frequency, channel, destination, status, attempts, last_error, amount, currency, rendered_text, created_at, sent_at FROM %i WHERE route_id = %s ORDER BY id',
			$queue_table,
			FAIR_E2E_DIGEST_ROUTE
		),
		ARRAY_A
	);

	$dates = array();
	for ( $days = 0; $days <= 5; $days++ ) {
		$dates[] = wp_date( (string) get_option( 'date_format', 'Y-m-d' ), fair_e2e_digest_local_noon( $days ) );
	}

	echo 'E2E_DIGEST:' . wp_json_encode(
		array(
			'rows'  => is_array( $rows ) ? $rows : array(),
			'mail'  => array_values( (array) get_option( 'fair_e2e_captured_mail', array() ) ),
			'dates' => $dates,
		)
	) . "\n";
}

/**
 * Site-local noon a number of days before today.
 *
 * @param int $days Days back.
 * @return int Unix timestamp.
 */
function fair_e2e_digest_local_noon( $days ) {
	return ( new DateTimeImmutable( 'now', wp_timezone() ) )->setTime( 12, 0 )->modify( '-' . (int) $days . ' days' )->getTimestamp();
}

/**
 * Configure the spec's single enabled email route and clear earlier output.
 *
 * @param string $queue_table Queue table name.
 * @param string $frequency   Route frequency.
 * @param bool   $include_pii Whether the route includes personal data.
 */
function fair_e2e_digest_route( $queue_table, $frequency, $include_pii ) {
	global $wpdb;

	$wpdb->delete( $queue_table, array( 'route_id' => FAIR_E2E_DIGEST_ROUTE ), array( '%s' ) );
	delete_option( 'fair_e2e_captured_mail' );

	// Keep the site's own five-minute check away from the spec's rows.
	wp_clear_scheduled_hook( DigestHooks::DAILY_CRON_HOOK );
	wp_schedule_event( time() + DAY_IN_SECONDS, DigestHooks::DAILY_SCHEDULE, DigestHooks::DAILY_CRON_HOOK );

	update_option(
		NotificationSettings::ROUTES_OPTION,
		array(
			array(
				'id'          => FAIR_E2E_DIGEST_ROUTE,
				'enabled'     => true,
				'channel'     => 'email',
				'destination' => FAIR_E2E_DIGEST_TO,
				'frequency'   => $frequency,
				'include_pii' => $include_pii,
			),
		)
	);

	// Stand in for fair-audience, which fills participant and event details
	// from the transaction it looks up; these transactions are synthetic.
	add_filter(
		'fair_payment_notification_context',
		static function ( $context, $transaction ) {
			$context['participant_name']  = 'Jane Doe ' . $transaction->id;
			$context['participant_email'] = 'jane.' . $transaction->id . '@example.test';
			$context['event_title']       = 'Event ' . $transaction->id;
			return $context;
		},
		10,
		2
	);
}

$step = isset( $args[0] ) ? $args[0] : '';

if ( 'cleanup' === $step ) {
	$wpdb->delete( $queue_table, array( 'route_id' => FAIR_E2E_DIGEST_ROUTE ), array( '%s' ) );
	delete_option( NotificationSettings::ROUTES_OPTION );
	wp_clear_scheduled_hook( DigestHooks::DAILY_CRON_HOOK );
	delete_option( 'fair_e2e_captured_mail' );
	$previous_timezone = get_option( FAIR_E2E_DIGEST_TZ, null );
	if ( null !== $previous_timezone ) {
		update_option( 'timezone_string', $previous_timezone );
		delete_option( FAIR_E2E_DIGEST_TZ );
	}
	fair_e2e_digest_report( $queue_table );
	return;
}

if ( 'enqueue-sales' === $step ) {
	if ( null === get_option( FAIR_E2E_DIGEST_TZ, null ) ) {
		update_option( FAIR_E2E_DIGEST_TZ, (string) get_option( 'timezone_string', '' ), false );
	}
	// A non-UTC site, so local midnight differs from UTC midnight.
	update_option( 'timezone_string', 'Europe/Madrid' );

	fair_e2e_digest_route( $queue_table, 'daily', false );

	foreach ( array_slice( $args, 1 ) as $sale ) {
		list( $id, $amount, $currency, $signup_days, $paid_days ) = explode( ':', $sale );

		do_action(
			'fair_payment_paid',
			(object) array( 'id' => 'tr_e2e_' . $id ),
			(object) array(
				'id'         => (int) $id,
				'amount'     => $amount,
				'currency'   => $currency,
				'created_at' => gmdate( 'Y-m-d H:i:s', fair_e2e_digest_local_noon( (int) $signup_days ) ),
				'testmode'   => 1,
			)
		);

		// The queue records when the payment was processed; move it to the
		// payment day the sale stands for.
		if ( (int) $paid_days > 0 ) {
			$wpdb->query(
				$wpdb->prepare(
					'UPDATE %i SET created_at = %s WHERE route_id = %s ORDER BY id DESC LIMIT 1',
					$queue_table,
					gmdate( 'Y-m-d H:i:s', fair_e2e_digest_local_noon( (int) $paid_days ) ),
					FAIR_E2E_DIGEST_ROUTE
				)
			);
		}
	}

	fair_e2e_digest_report( $queue_table );
	return;
}

if ( 'enqueue' === $step ) {
	$frequency   = isset( $args[1] ) ? $args[1] : 'daily';
	$include_pii = ! empty( $args[2] );

	fair_e2e_digest_route( $queue_table, $frequency, $include_pii );

	$sales = array(
		array( 9001, '10.00', 'EUR' ),
		array( 9002, '5.50', 'EUR' ),
		array( 9003, '20.00', 'USD' ),
	);
	foreach ( $sales as $sale ) {
		do_action(
			'fair_payment_paid',
			(object) array( 'id' => 'tr_e2e_' . $sale[0] ),
			(object) array(
				'id'         => $sale[0],
				'amount'     => $sale[1],
				'currency'   => $sale[2],
				'created_at' => gmdate( 'Y-m-d H:i:s' ),
				'testmode'   => 1,
			)
		);
	}

	fair_e2e_digest_report( $queue_table );
	return;
}

if ( 'report' === $step ) {
	fair_e2e_digest_report( $queue_table );
	return;
}

if ( 'flush' === $step ) {
	$frequency = isset( $args[1] ) ? $args[1] : 'daily';

	if ( isset( $args[2] ) && 'fail' === $args[2] ) {
		// Replace the mail-capture filter so wp_mail() reports failure and
		// nothing is recorded as delivered.
		remove_all_filters( 'pre_wp_mail' );
		add_filter( 'pre_wp_mail', '__return_false' );
	}

	$at = ( new DateTimeImmutable( 'today ' . ( isset( $args[3] ) ? $args[3] : '08:00' ), wp_timezone() ) )->getTimestamp();

	( new DigestHooks(
		null,
		null,
		static function () use ( $at ) {
			return $at;
		}
	) )->flush_due( $frequency );

	fair_e2e_digest_report( $queue_table );
	return;
}

if ( 'interrupt' === $step ) {
	$wpdb->update(
		$queue_table,
		array(
			'status'      => NotificationQueue::STATUS_SENDING,
			'claim_token' => 'e2e-interrupted',
			'claimed_at'  => gmdate( 'Y-m-d H:i:s', time() - 2 * DAY_IN_SECONDS ),
		),
		array( 'route_id' => FAIR_E2E_DIGEST_ROUTE )
	);
	fair_e2e_digest_report( $queue_table );
	return;
}

if ( 'held' === $step ) {
	$queue = new NotificationQueue();
	foreach ( $queue->held_reports() as $held ) {
		if ( 'confirm' === ( isset( $args[1] ) ? $args[1] : '' ) ) {
			$queue->confirm_held( $held['report'], gmdate( 'Y-m-d H:i:s' ) );
		} else {
			$queue->retry_held( $held['report'] );
		}
	}
	fair_e2e_digest_report( $queue_table );
	return;
}

WP_CLI::error( 'Usage: digest-flow.php <enqueue|enqueue-sales|report|flush|interrupt|held|cleanup> [args]' );
