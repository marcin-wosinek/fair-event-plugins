<?php
/**
 * Snapshot WP-Cron state around a spec's run of its scheduled hooks
 * (e2e/support/cron-diagnostics.js, #2616).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/cron-flush-diagnostics.php [transaction_id]
 *
 * Prints a single `E2E_CRON_DIAG:{json}` line. Every field is chosen here,
 * never dumped wholesale: hook names and timestamps but no event arguments
 * (Fair Form's carry the recipient address), outbox state and times but no
 * claim token or payload, mail counts but no recipients or bodies, and
 * option presence rather than values. Nothing printed can hold a credential.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

global $wpdb;

$transaction_id = isset( $args[0] ) ? (int) $args[0] : 0;
$now            = time();

$meta_hook = 'fair_events_experimental_meta_deliver';
$form_hook = 'fair_form_send_deferred_notification';

$events = array();
$ready  = 0;
$crons  = _get_cron_array();
foreach ( is_array( $crons ) ? $crons : array() as $timestamp => $hooks ) {
	foreach ( (array) $hooks as $hook => $instances ) {
		$due = (int) $timestamp <= $now;
		if ( $due ) {
			$ready += count( (array) $instances );
		}
		$events[] = array(
			'hook'      => (string) $hook,
			'timestamp' => (int) $timestamp,
			'due'       => $due,
			'count'     => count( (array) $instances ),
		);
	}
}

$outbox = array();
if ( $transaction_id ) {
	// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-off diagnostic read, no cache to honour.
	$outbox = $wpdb->get_results(
		$wpdb->prepare(
			'SELECT event_name, state, attempt_count, next_attempt_at, claim_expires_at FROM %i WHERE transaction_id = %d ORDER BY event_name ASC',
			$wpdb->prefix . 'fair_events_meta_outbox',
			$transaction_id
		),
		ARRAY_A
	);
	// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
}

$failure = get_option( 'fair_events_experimental_meta_schedule_failure', array() );
$failure = is_array( $failure ) ? $failure : array();

$update_core = get_site_transient( 'update_core' );
$offers      = array();
if ( is_object( $update_core ) && ! empty( $update_core->updates ) ) {
	foreach ( (array) $update_core->updates as $offer ) {
		$offers[] = array(
			'response' => isset( $offer->response ) ? (string) $offer->response : '',
			'version'  => isset( $offer->current ) ? (string) $offer->current : '',
		);
	}
}

$active_slugs = array();
foreach ( (array) get_option( 'active_plugins', array() ) as $plugin_file ) {
	$active_slugs[] = strtok( (string) $plugin_file, '/' );
}

$captured = get_option( 'fair_e2e_captured_mail', array() );

// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- the database clock itself is what's being read.
$db_utc = $wpdb->get_var( 'SELECT UTC_TIMESTAMP()' );

echo 'E2E_CRON_DIAG:' . wp_json_encode(
	array(
		'core_version'       => (string) $GLOBALS['wp_version'],
		'wp_cli_version'     => defined( 'WP_CLI_VERSION' ) ? (string) WP_CLI_VERSION : null,
		'php_utc'            => gmdate( 'Y-m-d H:i:s', $now ),
		'php_time'           => $now,
		'db_utc'             => (string) $db_utc,
		'maintenance_file'   => file_exists( ABSPATH . '.maintenance' ),
		'core_updater_lock'  => false !== get_option( 'core_updater.lock', false ),
		'auto_updater_lock'  => false !== get_option( 'auto_updater.lock', false ),
		'auto_update_failed' => false !== get_site_option( 'auto_core_update_failed', false ),
		'core_offers'        => $offers,
		'doing_cron'         => false !== get_transient( 'doing_cron' ),
		'disable_wp_cron'    => defined( 'DISABLE_WP_CRON' ) && DISABLE_WP_CRON,
		'hold_cron'          => (bool) get_option( 'fair_e2e_meta_hold_cron' ),
		'block_schedule'     => (bool) get_option( 'fair_e2e_meta_block_schedule' ),
		'active_plugins'     => $active_slugs,
		'callbacks'          => array(
			$meta_hook => (bool) has_action( $meta_hook ),
			$form_hook => (bool) has_action( $form_hook ),
		),
		'cron_ready'         => $ready,
		'cron_total'         => count( $events ),
		'cron_bytes'         => strlen( maybe_serialize( $crons ) ),
		'cron_events'        => $events,
		'meta_outbox'        => $outbox ? $outbox : array(),
		'meta_failure'       => array(
			'active'    => ! empty( $failure['active'] ),
			'code'      => isset( $failure['code'] ) ? substr( sanitize_key( (string) $failure['code'] ), 0, 40 ) : null,
			'failed_at' => isset( $failure['failed_at'] ) ? (string) $failure['failed_at'] : null,
		),
		'form_scheduled'     => count(
			array_filter(
				$events,
				static fn( $event ) => $form_hook === $event['hook']
			)
		),
		'captured_mail'      => is_array( $captured ) ? count( $captured ) : 0,
	)
) . "\n";
