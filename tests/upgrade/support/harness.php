<?php
/**
 * Runs one WordPress-side step of `npm run test:upgrade` and prints its result.
 *
 * Usage: wp eval-file /upgrade-support/harness.php <step> [option names...]
 *
 * Steps:
 *   isolation       The mail, HTTP and network guards work.
 *   observe         Reads the active plugins and the named options. Run with
 *                   --skip-plugins, so reading never starts an upgrade.
 *   seed, baseline, before-upgrade, verify
 *                   The dataset's script of that name. It returns a callable
 *                   ( array $context, callable $check ): ?array. $context is
 *                   the run's context.json; the returned array is handed to
 *                   later steps. $check( $label, $passed, $detail = '' )
 *                   records an assertion and returns $passed.
 *
 * Prints one `UPGRADE_RESULT:{json}` line. A missing line means PHP died.
 *
 * @package FairEventsUpgradeTest
 */

defined( 'ABSPATH' ) || exit;

$fair_upgrade_run = static function ( array $arguments ) {
	$step   = (string) array_shift( $arguments );
	$checks = array();
	$check  = static function ( $label, $passed, $detail = '' ) use ( &$checks ) {
		$checks[] = array(
			'label'  => (string) $label,
			'passed' => (bool) $passed,
			'detail' => $passed ? '' : (string) $detail,
		);
		return (bool) $passed;
	};

	$builtin = array(
		'isolation' => static function () use ( $check ) {
			$check( 'Outgoing mail is suppressed', false === wp_mail( 'guard@example.test', 'Guard', 'Guard' ), 'wp_mail() reported a sent message.' );

			$response = wp_remote_get( 'https://example.com/' );
			$check(
				'Outgoing HTTP requests are blocked',
				is_wp_error( $response ) && 'fair_upgrade_http_blocked' === $response->get_error_code(),
				'wp_remote_get() was not stopped by the guard.'
			);

			// phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- the connection is expected to fail.
			$socket = @stream_socket_client( 'tcp://1.1.1.1:443', $error_code, $error_message, 3 );
			$check( 'The containers have no route to the internet', false === $socket, 'A direct connection to 1.1.1.1:443 succeeded.' );
		},
		'observe'   => static function () use ( $arguments ) {
			$options = array();
			foreach ( $arguments as $name ) {
				$options[ $name ] = get_option( $name, null );
			}
			return array(
				'activePlugins' => array_values( (array) get_option( 'active_plugins', array() ) ),
				'options'       => (object) $options,
			);
		},
	);

	$error = null;
	$data  = null;
	try {
		if ( isset( $builtin[ $step ] ) ) {
			$data = $builtin[ $step ]();
		} elseif ( in_array( $step, array( 'seed', 'baseline', 'before-upgrade', 'verify' ), true ) ) {
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- local file written by the runner.
			$context = json_decode( (string) file_get_contents( '/upgrade-run/context.json' ), true );
			$script  = require '/upgrade-dataset/' . $step . '.php';
			$data    = $script( (array) $context, $check );
		} else {
			$error = "Unknown step: {$step}";
		}
	} catch ( Throwable $e ) {
		$error = $e->getMessage() . ' (' . basename( $e->getFile() ) . ':' . $e->getLine() . ')';
	}

	WP_CLI::line(
		'UPGRADE_RESULT:' . wp_json_encode(
			array(
				'checks' => $checks,
				'data'   => $data,
				'error'  => $error,
			)
		)
	);
};
$fair_upgrade_run( $args );
