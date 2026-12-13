<?php
/**
 * Translated signup pages for the closed-sales pattern defaults spec (#2672).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/closed-sales-language-pages.php setup <event_date_id>
 *   wp eval-file wp-content/mu-plugins/scripts/closed-sales-language-pages.php cleanup <page_id>...
 *
 * `setup` publishes an English and a Spanish page, each with an Event Signup
 * block for the same event date, configures both languages through the
 * test-only Polylang stubs in fair-e2e-support.php, and removes any saved
 * closed-sales default. It prints `E2E_CLOSED_SALES_PAGES:{json}` with each
 * page's ID and URL.
 *
 * `cleanup` deletes the pages, every closed-sales default and the Polylang
 * fixture options.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

$fair_e2e_action = isset( $args[0] ) ? (string) $args[0] : '';
$fair_e2e_slugs  = array( 'en', 'es' );

/**
 * Remove the site-wide and the fixture languages' closed-sales defaults.
 *
 * @param string[] $slugs Language slugs.
 * @return void
 */
function fair_e2e_clear_closed_sales_defaults( array $slugs ) {
	delete_option( \FairEvents\Services\ClosedSalesPatternDefaults::OPTION );
	foreach ( $slugs as $slug ) {
		delete_option( \FairEvents\Services\ClosedSalesPatternDefaults::LANGUAGE_OPTION_PREFIX . $slug );
	}
}

if ( 'cleanup' === $fair_e2e_action ) {
	foreach ( array_slice( $args, 1 ) as $fair_e2e_page_id ) {
		wp_delete_post( (int) $fair_e2e_page_id, true );
	}
	fair_e2e_clear_closed_sales_defaults( $fair_e2e_slugs );
	delete_option( 'fair_e2e_polylang_languages' );
	delete_option( 'fair_e2e_polylang_post_languages' );
	echo 'E2E_CLOSED_SALES_PAGES:' . wp_json_encode( array( 'cleaned' => true ) ) . "\n";
	return;
}

$fair_e2e_event_date_id = isset( $args[1] ) ? (int) $args[1] : 0;
if ( 'setup' !== $fair_e2e_action || ! $fair_e2e_event_date_id ) {
	WP_CLI::error( 'Usage: closed-sales-language-pages.php setup <event_date_id> | cleanup <page_id>...' );
}

$fair_e2e_pages          = array();
$fair_e2e_post_languages = array();
foreach ( $fair_e2e_slugs as $fair_e2e_slug ) {
	$fair_e2e_page_id = wp_insert_post(
		array(
			'post_type'    => 'page',
			'post_status'  => 'publish',
			'post_title'   => sprintf( 'Closed sales %s %d', strtoupper( $fair_e2e_slug ), time() ),
			'post_content' => sprintf( '<!-- wp:fair-events/event-signup {"eventDateId":%d} /-->', $fair_e2e_event_date_id ),
		),
		true
	);
	if ( is_wp_error( $fair_e2e_page_id ) ) {
		WP_CLI::error( $fair_e2e_page_id->get_error_message() );
	}
	$fair_e2e_post_languages[ $fair_e2e_page_id ] = $fair_e2e_slug;
	$fair_e2e_pages[ $fair_e2e_slug ]             = array(
		'id'  => (int) $fair_e2e_page_id,
		'url' => wp_make_link_relative( get_permalink( $fair_e2e_page_id ) ),
	);
}
fair_e2e_clear_closed_sales_defaults( $fair_e2e_slugs );

update_option(
	'fair_e2e_polylang_languages',
	array(
		array(
			'slug'   => 'en',
			'name'   => 'English',
			'locale' => 'en_US',
		),
		array(
			'slug'   => 'es',
			'name'   => 'Español',
			'locale' => 'es_ES',
		),
	),
	false
);
update_option( 'fair_e2e_polylang_post_languages', $fair_e2e_post_languages, false );

echo 'E2E_CLOSED_SALES_PAGES:' . wp_json_encode( $fair_e2e_pages ) . "\n";
