<?php
/**
 * Translated signup pages for the shared-block language variants spec (#2635).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/shared-signup-language-pages.php setup <event_date_id>
 *   wp eval-file wp-content/mu-plugins/scripts/shared-signup-language-pages.php cleanup <page_id>...
 *
 * `setup` publishes an English and a Spanish page, each with an Event Signup
 * block for the same event date and one event-specific question (`own_q`),
 * configures both languages through the test-only Polylang stubs in
 * fair-e2e-support.php, and removes any saved language variant. It prints
 * `E2E_LANG_PAGES:{json}` with each page's ID and URL.
 *
 * `cleanup` deletes the pages, the variants and the Polylang fixture options.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

$fair_e2e_action = isset( $args[0] ) ? (string) $args[0] : '';
$fair_e2e_slugs  = array( 'en', 'es' );

if ( 'cleanup' === $fair_e2e_action ) {
	foreach ( array_slice( $args, 1 ) as $fair_e2e_page_id ) {
		wp_delete_post( (int) $fair_e2e_page_id, true );
	}
	foreach ( $fair_e2e_slugs as $fair_e2e_slug ) {
		delete_option( \FairEvents\Services\SharedSignupBlocks::LANGUAGE_OPTION_PREFIX . $fair_e2e_slug );
	}
	delete_option( 'fair_e2e_polylang_languages' );
	delete_option( 'fair_e2e_polylang_post_languages' );
	echo 'E2E_LANG_PAGES:' . wp_json_encode( array( 'cleaned' => true ) ) . "\n";
	return;
}

$fair_e2e_event_date_id = isset( $args[1] ) ? (int) $args[1] : 0;
if ( 'setup' !== $fair_e2e_action || ! $fair_e2e_event_date_id ) {
	WP_CLI::error( 'Usage: shared-signup-language-pages.php setup <event_date_id> | cleanup <page_id>...' );
}

$fair_e2e_content = sprintf(
	'<!-- wp:fair-events/event-signup {"eventDateId":%d} -->' .
	'<!-- wp:fair-form/fair-form-short-text {"questionText":"Event question","questionKey":"own_q"} /-->' .
	'<!-- /wp:fair-events/event-signup -->',
	$fair_e2e_event_date_id
);

$fair_e2e_pages          = array();
$fair_e2e_post_languages = array();
foreach ( $fair_e2e_slugs as $fair_e2e_slug ) {
	$fair_e2e_page_id = wp_insert_post(
		array(
			'post_type'    => 'page',
			'post_status'  => 'publish',
			'post_title'   => sprintf( 'Signup %s %d', strtoupper( $fair_e2e_slug ), time() ),
			'post_content' => $fair_e2e_content,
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
	delete_option( \FairEvents\Services\SharedSignupBlocks::LANGUAGE_OPTION_PREFIX . $fair_e2e_slug );
}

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

echo 'E2E_LANG_PAGES:' . wp_json_encode( $fair_e2e_pages ) . "\n";
