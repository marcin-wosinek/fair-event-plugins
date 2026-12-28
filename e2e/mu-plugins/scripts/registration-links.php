<?php
/**
 * Read how the registrations of an event date are linked to participant
 * profiles, or repeat the upgrades and synchronization that once linked
 * historical registrations by email (REGISTRATION_PROFILE_LINKING.md).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/registration-links.php state <event_date_id>
 *   wp eval-file wp-content/mu-plugins/scripts/registration-links.php clear <signup_id>
 *   wp eval-file wp-content/mu-plugins/scripts/registration-links.php upgrade
 *
 * `state` reads the tables directly, so it works with any plugin inactive.
 * `clear` empties one registration's link and keeps its email.
 * `upgrade` repeats the Fair Events step that added the link column, fires
 * the action older Fair Events versions dispatch, runs Fair Audience's
 * upgrade from before its 1.40.0 step, and runs its cleanup cron handler.
 *
 * Prints a single `E2E_REGISTRATION_LINKS:{json}` line.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- one-off state script for the spec.

global $wpdb;

$fair_e2e_action = $args[0] ?? '';
$fair_e2e_id     = (int) ( $args[1] ?? 0 );
$fair_e2e_result = array( 'done' => true );

$fair_e2e_rows = static function ( $table, $columns, $event_date_id ) use ( $wpdb ) {
	$rows = $wpdb->get_results(
		$wpdb->prepare( 'SELECT * FROM %i WHERE event_date_id = %d ORDER BY id', $wpdb->prefix . $table, $event_date_id ),
		ARRAY_A
	);

	return array_map(
		static function ( $row ) use ( $columns ) {
			$picked = array();
			foreach ( $columns as $column ) {
				$value             = $row[ $column ];
				$picked[ $column ] = is_numeric( $value ) ? (int) $value : $value;
			}
			return $picked;
		},
		$rows
	);
};

switch ( $fair_e2e_action ) {
	case 'state':
		$fair_e2e_result = array(
			'signups'       => $fair_e2e_rows( 'fair_events_signups', array( 'id', 'participant_id', 'name', 'surname', 'email', 'status' ), $fair_e2e_id ),
			'tickets'       => $fair_e2e_rows( 'fair_events_tickets', array( 'id', 'signup_id', 'purchaser_participant_id', 'holder_participant_id', 'status' ), $fair_e2e_id ),
			'relationships' => $fair_e2e_rows( 'fair_audience_event_participants', array( 'id', 'participant_id', 'label' ), $fair_e2e_id ),
			'submissions'   => $fair_e2e_rows( 'fair_audience_questionnaire_submissions', array( 'id', 'participant_id', 'ticket_id' ), $fair_e2e_id ),
		);
		break;

	case 'clear':
		$wpdb->update( $wpdb->prefix . 'fair_events_signups', array( 'participant_id' => null ), array( 'id' => $fair_e2e_id ) );
		$wpdb->update(
			$wpdb->prefix . 'fair_events_tickets',
			array(
				'purchaser_participant_id' => null,
				'holder_participant_id'    => null,
			),
			array( 'signup_id' => $fair_e2e_id )
		);
		break;

	case 'upgrade':
		$fair_e2e_step = new ReflectionMethod( \FairEvents\Database\Installer::class, 'migrate_to_3_24_0' );
		$fair_e2e_step->invoke( null );
		do_action( 'fair_events_backfill_signup_participant_ids' );

		update_option( 'fair_audience_db_version', '1.39.0' );
		\FairAudience\fair_audience_maybe_upgrade_db();
		\FairAudience\Hooks\PaymentHooks::cleanup_expired_signups();

		$fair_e2e_result = array( 'fair_audience_db_version' => get_option( 'fair_audience_db_version' ) );
		break;

	default:
		WP_CLI::error( 'Usage: registration-links.php state|clear|upgrade [id]' );
}

echo 'E2E_REGISTRATION_LINKS:' . wp_json_encode( $fair_e2e_result ) . "\n";
