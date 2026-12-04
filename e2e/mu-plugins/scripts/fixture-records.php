<?php
/**
 * Read options, or delete a spec's own records and restore those options,
 * for e2e/support/fixture-records.js.
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/fixture-records.php options <base64 json names>
 *   wp eval-file wp-content/mu-plugins/scripts/fixture-records.php cleanup <base64 json records>
 *
 * `options` prints `E2E_OPTIONS:{name: {exists, value}}` for each named
 * option. `cleanup` takes `{eventDates, posts, terms, users, venues,
 * options}`, where `terms` holds `{taxonomy, id}` pairs and `options` is the
 * map `options` printed. It deletes the event dates with their ticket
 * configuration and generated occurrences, then the event dates whose
 * primary post is one of the posts, the posts, terms, users and venues, and
 * finally puts every option back as it was, deleting the ones that did not
 * exist. Only the IDs passed are touched. Arguments are base64-encoded JSON
 * so titles and option values pass through the shell unchanged.
 *
 * Prints a single `E2E_CLEANUP:{json}` line with counts per record kind.
 *
 * @package FairEventsE2E
 */

use FairEvents\Models\EventDates;
use FairEvents\Models\EventDateSetting;
use FairEvents\Models\TicketOption;
use FairEvents\Models\TicketOptionPrice;
use FairEvents\Models\TicketPrice;
use FairEvents\Models\TicketSalePeriod;
use FairEvents\Models\TicketType;
use FairEvents\Models\Venue;

defined( 'ABSPATH' ) || exit;

$script_mode    = isset( $args[0] ) ? (string) $args[0] : '';
$script_payload = isset( $args[1] ) ? json_decode( (string) base64_decode( (string) $args[1], true ), true ) : null; // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- shell-safe transport of the spec's JSON.

if ( ! is_array( $script_payload ) || ! in_array( $script_mode, array( 'options', 'cleanup' ), true ) ) {
	WP_CLI::error( 'Usage: fixture-records.php options|cleanup <base64 json>' );
}

if ( 'options' === $script_mode ) {
	$snapshot = array();
	foreach ( $script_payload as $option_name ) {
		$missing                           = new stdClass();
		$value                             = get_option( (string) $option_name, $missing );
		$snapshot[ (string) $option_name ] = $value === $missing
			? array( 'exists' => false )
			: array(
				'exists' => true,
				'value'  => $value,
			);
	}
	echo 'E2E_OPTIONS:' . wp_json_encode( (object) $snapshot ) . "\n";
	return;
}

global $wpdb;

$ids     = static function ( $key ) use ( $script_payload ) {
	return array_values( array_unique( array_filter( array_map( 'intval', (array) ( $script_payload[ $key ] ?? array() ) ) ) ) );
};
$deleted = array(
	'event_dates' => 0,
	'posts'       => 0,
	'terms'       => 0,
	'users'       => 0,
	'venues'      => 0,
	'options'     => 0,
);

$event_date_ids = $ids( 'eventDates' );
$post_ids       = $ids( 'posts' );
if ( $post_ids ) {
	// Dates whose primary post is a fixture post (an event's own date, or a
	// placeholder made when the post was published) belong to the fixture.
	$placeholders = implode( ', ', array_fill( 0, count( $post_ids ), '%d' ) );
	// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- one-off teardown script; $placeholders is a list of %d.
	$event_date_ids = array_merge(
		$event_date_ids,
		array_map(
			'intval',
			$wpdb->get_col(
				$wpdb->prepare(
					"SELECT id FROM %i WHERE event_id IN ({$placeholders}) AND master_id IS NULL",
					array_merge( array( $wpdb->prefix . 'fair_event_dates' ), $post_ids )
				)
			)
		)
	);
	// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
}

foreach ( array_unique( $event_date_ids ) as $event_date_id ) {
	if ( ! EventDates::get_by_id( $event_date_id ) ) {
		continue;
	}
	TicketOptionPrice::delete_by_event_date_id( $event_date_id );
	TicketOption::delete_by_event_date_id( $event_date_id );
	TicketPrice::delete_by_event_date_id( $event_date_id );
	TicketType::delete_by_event_date_id( $event_date_id );
	TicketSalePeriod::delete_by_event_date_id( $event_date_id );
	EventDateSetting::delete_by_event_date_id( $event_date_id );
	$deleted['event_dates'] += EventDates::delete_by_id( $event_date_id ) ? 1 : 0;
}

foreach ( $post_ids as $fixture_post_id ) {
	$deleted['posts'] += wp_delete_post( $fixture_post_id, true ) ? 1 : 0;
}

foreach ( (array) ( $script_payload['terms'] ?? array() ) as $fixture_term ) {
	$result            = wp_delete_term( (int) ( $fixture_term['id'] ?? 0 ), (string) ( $fixture_term['taxonomy'] ?? 'category' ) );
	$deleted['terms'] += true === $result ? 1 : 0;
}

if ( $ids( 'users' ) ) {
	require_once ABSPATH . 'wp-admin/includes/user.php';
	foreach ( $ids( 'users' ) as $user_id ) {
		$deleted['users'] += wp_delete_user( $user_id, 1 ) ? 1 : 0;
	}
}

foreach ( $ids( 'venues' ) as $venue_id ) {
	if ( Venue::get_by_id( $venue_id ) ) {
		$deleted['venues'] += Venue::delete( $venue_id ) ? 1 : 0;
	}
}

foreach ( (array) ( $script_payload['options'] ?? array() ) as $option_name => $state ) {
	if ( empty( $state['exists'] ) ) {
		delete_option( (string) $option_name );
	} else {
		update_option( (string) $option_name, $state['value'] );
	}
	++$deleted['options'];
}

echo 'E2E_CLEANUP:' . wp_json_encode( $deleted ) . "\n";
