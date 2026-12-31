<?php
/**
 * Plugin Name: Fair upgrade test guard
 * Description: Test-only. Suppresses outgoing email, refuses every outgoing HTTP request and reports which Fair Events version a request loaded.
 *
 * Copied into the disposable site of `npm run test:upgrade` before any plugin
 * is activated. The containers have no route to the internet either; this
 * makes requests fail at once instead of timing out. Never shipped.
 *
 * @package FairEventsUpgradeTest
 */

defined( 'ABSPATH' ) || exit;

add_filter( 'pre_wp_mail', '__return_false', PHP_INT_MAX );

add_filter(
	'pre_http_request',
	static function () {
		return new WP_Error( 'fair_upgrade_http_blocked', 'Outgoing request blocked by the upgrade test guard.' );
	},
	PHP_INT_MAX
);

add_action(
	'init',
	static function () {
		if ( ! headers_sent() ) {
			header( 'X-Fair-Events-Loaded: ' . ( defined( 'FAIR_EVENTS_VERSION' ) ? FAIR_EVENTS_VERSION : 'none' ) );
		}
	},
	PHP_INT_MAX
);
