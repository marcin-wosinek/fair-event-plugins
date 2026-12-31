<?php
/**
 * Changes the verified baseline just before the candidate is installed.
 *
 * Scenario option `deleteAddOn` removes the open workshop's add-on directly,
 * leaving a schedule entry whose title nothing can supply.
 *
 * @package FairEventsUpgradeTest
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */

defined( 'ABSPATH' ) || exit;

return static function ( array $context ) {
	global $wpdb;

	if ( empty( $context['options']['deleteAddOn'] ) ) {
		return null;
	}

	$option_id = (int) $context['seed']['openOptionId'];
	if ( 1 !== $wpdb->delete( $wpdb->prefix . 'fair_events_ticket_options', array( 'id' => $option_id ), array( '%d' ) ) ) {
		throw new RuntimeException( 'Could not delete the open workshop\'s add-on.' );
	}

	return array( 'deletedOptionId' => $option_id );
};
