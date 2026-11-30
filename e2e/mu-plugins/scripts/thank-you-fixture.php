<?php
/**
 * Drive and inspect post-event thank-you emails (#2548) for
 * EventDatesThankYouMessage.api.spec.js.
 *
 * Usage: wp eval-file .../thank-you-fixture.php <action> <json>
 *
 * Actions:
 *   signup   {eventDateId, email, status?, ticketTypeId?, tickets?, createdAt?}
 *                Insert a booking. `tickets` lists its units as
 *                {eventDateId, status?}; omit it for a booking from before
 *                individual tickets existed. Returns {signupId}.
 *   run      {now, failEmails?}  Run the worker once at that Unix time;
 *                mail to `failEmails` is refused, as a failing mail system would.
 *   rows     {eventDateIds}  Delivery records of those dates.
 *   state    {eventDateId}  The thank-you columns of an event date row.
 *   enable   {eventDateId, enabledAt}  Set when delivery was enabled (UTC).
 *   force    {id, state, updatedAt}  Put a delivery row in a state, as a
 *                worker that stopped would leave it.
 *   cleanup  {eventDateIds, signupIds}  Remove those bookings and every
 *                delivery record of those dates.
 *
 * Prints one `E2E_THANK_YOU:{json}` line.
 *
 * @package FairEventsE2E
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */

defined( 'ABSPATH' ) || exit;

use FairEvents\Notifications\ThankYouDispatcher;
use FairEvents\Notifications\ThankYouLog;

global $wpdb;

$fixture_action = isset( $args[0] ) ? (string) $args[0] : '';
$data           = isset( $args[1] ) ? json_decode( (string) $args[1], true ) : array();
if ( ! is_array( $data ) ) {
	WP_CLI::error( 'Second argument must be a JSON object.' );
}

$signups_table = $wpdb->prefix . 'fair_events_signups';
$tickets_table = $wpdb->prefix . 'fair_events_tickets';
$dates_table   = $wpdb->prefix . 'fair_event_dates';
$result        = array();

switch ( $fixture_action ) {
	case 'signup':
		$wpdb->insert(
			$signups_table,
			array(
				'event_date_id'  => (int) $data['eventDateId'],
				'ticket_type_id' => isset( $data['ticketTypeId'] ) ? (int) $data['ticketTypeId'] : null,
				'name'           => 'Thanks Guest',
				'email'          => (string) $data['email'],
				'quantity'       => max( 1, count( (array) ( $data['tickets'] ?? array() ) ) ),
				'status'         => (string) ( $data['status'] ?? 'confirmed' ),
				'created_at'     => (string) ( $data['createdAt'] ?? gmdate( 'Y-m-d H:i:s' ) ),
			)
		);
		$signup_id = (int) $wpdb->insert_id;
		foreach ( array_values( (array) ( $data['tickets'] ?? array() ) ) as $position => $ticket ) {
			$wpdb->insert(
				$tickets_table,
				array(
					'reference'      => md5( 'thank-you-' . $signup_id . '-' . $position . '-' . wp_generate_password( 12, false ) ),
					'signup_id'      => $signup_id,
					'unit_position'  => $position + 1,
					'event_date_id'  => (int) $ticket['eventDateId'],
					'ticket_type_id' => isset( $data['ticketTypeId'] ) ? (int) $data['ticketTypeId'] : null,
					'status'         => (string) ( $ticket['status'] ?? 'confirmed' ),
				)
			);
		}
		$result = array( 'signupId' => $signup_id );
		break;

	case 'run':
		$fail       = array_map( 'strval', (array) ( $data['failEmails'] ?? array() ) );
		$now        = (int) $data['now'];
		$dispatcher = new ThankYouDispatcher(
			null,
			// A refused address never reaches wp_mail(), so it is not captured.
			static function ( $to, $subject, $html ) use ( $fail ) {
				if ( in_array( $to, $fail, true ) ) {
					return false;
				}
				return ( new \FairEvents\Services\EmailService() )->send_notification( $to, $subject, $html );
			},
			static function () use ( $now ) {
				return $now;
			}
		);
		$result = $dispatcher->run();
		break;

	case 'rows':
		$result = array( 'rows' => ( new ThankYouLog() )->for_event_dates( (array) ( $data['eventDateIds'] ?? array() ) ) );
		break;

	case 'state':
		$result = (array) $wpdb->get_row(
			$wpdb->prepare(
				'SELECT thank_you_message, thank_you_enabled_at, thank_you_queued_at FROM %i WHERE id = %d',
				$dates_table,
				(int) $data['eventDateId']
			),
			ARRAY_A
		);
		break;

	case 'enable':
		$wpdb->update(
			$dates_table,
			array( 'thank_you_enabled_at' => (string) $data['enabledAt'] ),
			array( 'id' => (int) $data['eventDateId'] )
		);
		$result = array( 'ok' => true );
		break;

	case 'force':
		$wpdb->update(
			ThankYouLog::table(),
			array(
				'state'      => (string) $data['state'],
				'updated_at' => (string) $data['updatedAt'],
			),
			array( 'id' => (int) $data['id'] )
		);
		$result = array( 'ok' => true );
		break;

	case 'cleanup':
		foreach ( (array) ( $data['signupIds'] ?? array() ) as $signup_id ) {
			$wpdb->delete( $tickets_table, array( 'signup_id' => (int) $signup_id ) );
			$wpdb->delete( $signups_table, array( 'id' => (int) $signup_id ) );
		}
		foreach ( (array) ( $data['eventDateIds'] ?? array() ) as $event_date_id ) {
			$wpdb->delete( ThankYouLog::table(), array( 'event_date_id' => (int) $event_date_id ) );
		}
		$result = array( 'ok' => true );
		break;

	default:
		WP_CLI::error( 'Unknown action: ' . $fixture_action );
}

echo 'E2E_THANK_YOU:' . wp_json_encode( $result ) . "\n";
