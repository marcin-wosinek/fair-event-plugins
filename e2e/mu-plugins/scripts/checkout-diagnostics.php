<?php
/**
 * Inspect and drive the blocked checkout diagnostics (#2583) for
 * CheckoutDiagnostics.api.spec.js.
 *
 * Usage: wp eval-file .../checkout-diagnostics.php <action> <json>
 *
 * Actions:
 *   reset     {}  Delete every recorded rejection.
 *   rows      {}  Every stored row, as stored, oldest first.
 *   columns   {}  The table's column names.
 *   count     {}  {count, minId, maxId}.
 *   seed      {rows: [{ageSeconds, stage, reason, eventDateId?, occurrenceId?}]}
 *                 Insert rows directly, aged by ageSeconds.
 *   fill      {count, ageSeconds?}  Insert that many old spam-trap rows in
 *                 bulk, so a test can start from a full table.
 *   record    {stage, reason, eventDateId?}  CheckoutDiagnostics::record().
 *   cleanup   {}  Run the daily cleanup once.
 *   schedule  {}  When the daily cleanup runs next, or null.
 *   hold-lock-and-record {}  Hold the write lock from another database
 *                 connection while recording; reports what record() did.
 *   drop-table / restore-table {}  Remove the table, as a failing database
 *                 would leave it, and create it again.
 *   upgrade   {}  Remove the table, put the schema back to 3.60.0 and run the
 *                 upgrade; reports the version and the table's rows.
 *   parallel  {runs: [{action, data}]}  Run each action as its own
 *                 `wp eval-file` process inside the container, all at once,
 *                 and report their results in order.
 *
 * Prints one `E2E_CHECKOUT_DIAGNOSTICS:{json}` line.
 *
 * @package FairEventsE2E
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery, WordPress.DB.DirectDatabaseQuery.SchemaChange -- Test fixture inspects and resets exact schema.
 * phpcs:disable WordPress.PHP.DiscouragedPHPFunctions.system_calls_proc_open, WordPress.WP.AlternativeFunctions -- The parallel action runs WP-CLI children in the test container.
 */

defined( 'ABSPATH' ) || exit;

use FairEvents\Services\CheckoutDiagnostics;

global $wpdb;

$fixture_action = isset( $args[0] ) ? (string) $args[0] : '';
$data           = isset( $args[1] ) ? json_decode( (string) $args[1], true ) : array();
if ( ! is_array( $data ) ) {
	WP_CLI::error( 'Second argument must be a JSON object.' );
}

$table  = CheckoutDiagnostics::table_name();
$result = array();

$counts = static function () use ( $wpdb, $table ) {
	$row = $wpdb->get_row( $wpdb->prepare( 'SELECT COUNT(*) AS total, MIN(id) AS min_id, MAX(id) AS max_id FROM %i', $table ), ARRAY_A );
	return array(
		'count' => (int) $row['total'],
		'minId' => null === $row['min_id'] ? null : (int) $row['min_id'],
		'maxId' => null === $row['max_id'] ? null : (int) $row['max_id'],
	);
};

$create_table = static function () {
	require_once ABSPATH . 'wp-admin/includes/upgrade.php';
	dbDelta( \FairEvents\Database\Schema::get_checkout_rejections_table_sql() );
};

switch ( $fixture_action ) {
	case 'reset':
		$wpdb->query( $wpdb->prepare( 'DELETE FROM %i', $table ) );
		$result = $counts();
		break;

	case 'rows':
		$result['rows'] = $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i ORDER BY id ASC', $table ), ARRAY_A );
		break;

	case 'columns':
		$result['columns'] = $wpdb->get_col( $wpdb->prepare( 'SHOW COLUMNS FROM %i', $table ) );
		break;

	case 'count':
		$result = $counts();
		break;

	case 'seed':
		$result['ids'] = array();
		foreach ( (array) $data['rows'] as $row ) {
			$wpdb->insert(
				$table,
				array(
					'created_at'    => gmdate( 'Y-m-d H:i:s', time() - (int) ( $row['ageSeconds'] ?? 0 ) ),
					'stage'         => (string) $row['stage'],
					'reason'        => (string) $row['reason'],
					'event_date_id' => isset( $row['eventDateId'] ) ? (int) $row['eventDateId'] : null,
					'occurrence_id' => isset( $row['occurrenceId'] ) ? (int) $row['occurrenceId'] : ( isset( $row['eventDateId'] ) ? (int) $row['eventDateId'] : null ),
				)
			);
			$result['ids'][] = (int) $wpdb->insert_id;
		}
		break;

	case 'fill':
		$remaining  = (int) $data['count'];
		$created_at = gmdate( 'Y-m-d H:i:s', time() - (int) ( $data['ageSeconds'] ?? DAY_IN_SECONDS ) );
		while ( $remaining > 0 ) {
			$batch        = min( 1000, $remaining );
			$placeholders = implode( ', ', array_fill( 0, $batch, '(%s, %s, %s)' ) );
			$values       = array( $table );
			for ( $i = 0; $i < $batch; $i++ ) {
				array_push( $values, $created_at, 'checkout', 'spam_trap' );
			}
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholders only.
			$wpdb->query( $wpdb->prepare( "INSERT INTO %i (created_at, stage, reason) VALUES {$placeholders}", $values ) );
			$remaining -= $batch;
		}
		$result = $counts();
		break;

	case 'record':
		$result['recorded'] = CheckoutDiagnostics::record( (string) $data['stage'], (string) $data['reason'], $data['eventDateId'] ?? 0 );
		break;

	case 'cleanup':
		$result['deleted'] = CheckoutDiagnostics::cleanup();
		$result           += $counts();
		break;

	case 'schedule':
		$next             = wp_next_scheduled( CheckoutDiagnostics::CRON_HOOK );
		$result['next']   = false === $next ? null : (int) $next;
		$result['period'] = wp_get_schedule( CheckoutDiagnostics::CRON_HOOK );
		break;

	case 'hold-lock-and-record':
		$other              = new wpdb( DB_USER, DB_PASSWORD, DB_NAME, DB_HOST );
		$result['held']     = '1' === (string) $other->get_var( $other->prepare( 'SELECT GET_LOCK(%s, 0)', CheckoutDiagnostics::lock_name() ) );
		$before             = $counts();
		$started            = microtime( true );
		$result['recorded'] = CheckoutDiagnostics::record( 'checkout', 'spam_trap', 0 );
		$result['seconds']  = round( microtime( true ) - $started, 2 );
		$result['added']    = $counts()['count'] - $before['count'];
		$other->get_var( $other->prepare( 'SELECT RELEASE_LOCK(%s)', CheckoutDiagnostics::lock_name() ) );
		$other->close();
		break;

	case 'drop-table':
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $table ) );
		$result['exists'] = $table === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) );
		break;

	case 'restore-table':
		$create_table();
		$result['exists'] = $table === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) );
		break;

	case 'upgrade':
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $table ) );
		\FairEvents\Database\Schema::update_db_version( '3.60.0' );
		$result['availableBefore'] = CheckoutDiagnostics::is_available();
		\FairEvents\Database\Installer::maybe_upgrade();
		$result['version'] = \FairEvents\Database\Schema::get_db_version();
		$result['exists']  = $table === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) );
		$result           += $result['exists'] ? $counts() : array();
		break;

	case 'parallel':
		$children = array();
		foreach ( (array) $data['runs'] as $run ) {
			$stderr     = wp_tempnam( 'e2e-checkout-diagnostics' );
			$command    = implode(
				' ',
				array_map(
					'escapeshellarg',
					array(
						'wp',
						'eval-file',
						__FILE__,
						(string) $run['action'],
						wp_json_encode( (object) ( $run['data'] ?? array() ) ),
						'--path=' . ABSPATH,
					)
				)
			);
			$pipes      = array();
			$process    = proc_open(
				$command,
				array(
					1 => array( 'pipe', 'w' ),
					2 => array( 'file', $stderr, 'w' ),
				),
				$pipes
			);
			$children[] = array( $process, $pipes, $stderr );
		}
		$result['results'] = array();
		foreach ( $children as list( $process, $pipes, $stderr ) ) {
			$stdout = stream_get_contents( $pipes[1] );
			fclose( $pipes[1] );
			$exit_code    = proc_close( $process );
			$child_errors = (string) file_get_contents( $stderr );
			wp_delete_file( $stderr );
			if ( 0 !== $exit_code || ! preg_match( '/E2E_CHECKOUT_DIAGNOSTICS:(\{.*\})/', $stdout, $match ) ) {
				WP_CLI::error( "Parallel run failed ({$exit_code}):\n{$stdout}{$child_errors}" );
			}
			$result['results'][] = json_decode( $match[1], true );
		}
		$result += $counts();
		break;

	default:
		WP_CLI::error( "Unknown action '{$fixture_action}'." );
}

echo 'E2E_CHECKOUT_DIAGNOSTICS:' . wp_json_encode( (object) $result ) . "\n";
