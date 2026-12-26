<?php
/**
 * Bootstrap for the unused-code PHPStan scan (#2900).
 *
 * Plugin files start with `defined( 'WPINC' ) || die;`. PHPStan autoloads
 * classes to inspect them, so without WPINC the guard ends the worker process
 * and the scan stops with no useful message. The other constants come from
 * WordPress core or fair-events.php and are missing from wordpress-stubs.
 *
 * @package FairEvents
 */

$fair_events_scan_constants = array(
	'ABSPATH'                => '/wordpress/',
	'WPINC'                  => 'wp-includes',
	'ARRAY_A'                => 'ARRAY_A',
	'OBJECT_K'               => 'OBJECT_K',
	'DB_NAME'                => 'wordpress',
	'MINUTE_IN_SECONDS'      => 60,
	'HOUR_IN_SECONDS'        => 3600,
	'DAY_IN_SECONDS'         => 86400,
	'YEAR_IN_SECONDS'        => 31536000,
	'FAIR_EVENTS_PLUGIN_DIR' => '/wordpress/wp-content/plugins/fair-events/',
	'FAIR_EVENTS_PLUGIN_URL' => 'https://example.test/wp-content/plugins/fair-events/',
);

foreach ( $fair_events_scan_constants as $fair_events_scan_name => $fair_events_scan_value ) {
	if ( ! defined( $fair_events_scan_name ) ) {
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.VariableConstantNameFound -- WordPress' own names.
		define( $fair_events_scan_name, $fair_events_scan_value );
	}
}
