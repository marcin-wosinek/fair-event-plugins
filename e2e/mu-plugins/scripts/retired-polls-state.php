<?php
/**
 * Report, anonymize against, or clean up the retired poll records.
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/retired-polls-state.php state
 *   wp eval-file wp-content/mu-plugins/scripts/retired-polls-state.php anonymize <participantId>
 *   wp eval-file wp-content/mu-plugins/scripts/retired-polls-state.php cleanup <pollId> <createdTables|-> <participantId>...
 *
 * `state` prints every row of each poll table, or null for a missing table.
 * `anonymize` runs the same service as the public "delete my data" request.
 * `cleanup` removes one seeded poll with its people, then drops the tables
 * the seed created (a comma-separated suffix list), so a site without polls
 * ends without poll tables again.
 *
 * Prints a single `E2E_STATE:{json}` line.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

global $wpdb;

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- test-only state dump and teardown.
$command  = isset( $args[0] ) ? (string) $args[0] : 'state';
$prefix   = $wpdb->prefix . 'fair_audience_poll';
$suffixes = array( 's', '_options', '_access_keys', '_responses' );
$exists   = static function ( $suffix ) use ( $wpdb, $prefix ) {
	return (bool) $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $prefix . $suffix ) ) );
};
$result   = array();

if ( 'anonymize' === $command ) {
	$participant          = ( new \FairAudience\Database\ParticipantRepository() )->get_by_id( (int) $args[1] );
	$result['anonymized'] = $participant && \FairAudience\Services\ParticipantAnonymizationService::anonymize( $participant );
	$result['dbError']    = $wpdb->last_error;
}

if ( 'cleanup' === $command ) {
	$poll_id = (int) $args[1];
	foreach ( $suffixes as $suffix ) {
		if ( $exists( $suffix ) ) {
			$wpdb->delete( $prefix . $suffix, array( 's' === $suffix ? 'id' : 'poll_id' => $poll_id ), array( '%d' ) );
		}
	}
	foreach ( array_intersect( $suffixes, explode( ',', (string) $args[2] ) ) as $suffix ) {
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $prefix . $suffix ) );
	}
	foreach ( array_slice( $args, 3 ) as $participant_id ) {
		$wpdb->delete( $wpdb->prefix . 'fair_audience_participants', array( 'id' => (int) $participant_id ), array( '%d' ) );
	}
}

$result['tables'] = array();
foreach ( $suffixes as $suffix ) {
	$result['tables'][ $suffix ] = $exists( $suffix )
		? $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i ORDER BY id', $prefix . $suffix ), ARRAY_A )
		: null;
}
$result['mail'] = count( (array) get_option( 'fair_e2e_captured_mail', array() ) );
// phpcs:enable

echo 'E2E_STATE:' . wp_json_encode( $result ) . "\n";
