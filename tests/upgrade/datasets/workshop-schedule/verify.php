<?php
/**
 * Compares the upgraded site with the baseline snapshot.
 *
 * @package FairEventsUpgradeTest
 */

defined( 'ABSPATH' ) || exit;

use FairEvents\Database\Schema;

return static function ( array $context, callable $check ) {
	$before   = $context['baseline'];
	$observed = $context['observed'];
	$after    = ( require __DIR__ . '/state.php' )( $context['seed'] );
	$diff     = static function ( $was, $is ) {
		return 'Before: ' . wp_json_encode( $was ) . ' After: ' . wp_json_encode( $is );
	};
	$same     = static function ( $label, $was, $is ) use ( $check, $diff ) {
		$check( $label, $was === $is, $diff( $was, $is ) );
	};
	$columns  = static function ( array $schedule, array $keys ) {
		return array_map(
			static function ( $item ) use ( $keys ) {
				return array_intersect_key( $item, array_flip( $keys ) );
			},
			$schedule
		);
	};

	// Stored by the web request that first loaded the candidate, and read
	// before anything else could start (and finish) the upgrade.
	$version    = $observed['fair_events_db_version'];
	$unresolved = $observed['fair_events_program_migration_unresolved'];
	$check(
		'The upgrade is recorded as complete',
		Schema::DB_VERSION === $version && empty( $unresolved ),
		sprintf(
			'Stored data version %s, the candidate needs %s. Unresolved schedule entries: %s',
			wp_json_encode( $version ),
			Schema::DB_VERSION,
			wp_json_encode( $unresolved )
		)
	);

	$same( 'The signup belongs to the same event and ticket type', $before['signups'], $after['signups'] );
	$same( 'The ticket belongs to the same signup, event and ticket type', $before['tickets'], $after['tickets'] );
	$same( 'The ticket type is unchanged', $before['types'], $after['types'] );

	$timing = array( 'id', 'optionId', 'start', 'end' );
	$same( 'Schedule entries keep their times and order', $columns( $before['schedule'], $timing ), $columns( $after['schedule'], $timing ) );

	$same(
		'Every schedule entry keeps the name organizers saw',
		array_column( $before['schedule'], 'shown', 'id' ),
		array_column( $after['schedule'], 'shown', 'id' )
	);
	$same(
		'Workshop names are stored on the schedule',
		array_column( $before['schedule'], 'shown', 'id' ),
		array_column( $after['schedule'], 'stored', 'id' )
	);

	$same( 'The Not bookable workshop stays closed to new bookings', $before['closed'], $after['closed'] );
	$same( 'The other workshop stays open to new bookings', $before['open'], $after['open'] );

	return null;
};
