<?php
/**
 * Schedule fixtures for the session times of a ticket's detail (#2967), for
 * TicketRefunds.api.spec.js.
 *
 * Usage: wp eval-file .../ticket-session-times.php <action> <json>
 *
 * Actions:
 *   seed  {eventDateId, items: [{optionId, title, start, end}]}
 *             Link a schedule item to each ticket option, storing its times
 *             as given; the schedule editor refuses an empty or zero end.
 *   read  {eventDateId, ticketId, emptyEndOptionId?, sharedOptionIds?}
 *             The sessions of the ticket detail route, read as an
 *             administrator with rows today's table can't hold: an end that
 *             is an empty string for one option, and each of two options
 *             linked to both options' items.
 *
 * Prints E2E_SESSION_TIMES:{json}.
 *
 * @package FairEventPlugins
 */

use FairEvents\Models\ScheduleItem;

defined( 'WPINC' ) || die;

$fair_e2e_action = $args[0] ?? '';
$fair_e2e_data   = json_decode( $args[1] ?? '{}', true );
$fair_e2e_result = array();

if ( 'seed' === $fair_e2e_action ) {
	foreach ( $fair_e2e_data['items'] as $fair_e2e_item ) {
		$fair_e2e_result['ids'][] = ScheduleItem::create(
			array(
				'event_date_id'    => $fair_e2e_data['eventDateId'],
				'ticket_option_id' => $fair_e2e_item['optionId'],
				'title'            => $fair_e2e_item['title'],
				'start_datetime'   => $fair_e2e_item['start'],
				'end_datetime'     => $fair_e2e_item['end'],
			)
		);
	}
} elseif ( 'read' === $fair_e2e_action ) {
	$fair_e2e_empty  = (int) ( $fair_e2e_data['emptyEndOptionId'] ?? 0 );
	$fair_e2e_shared = array_map( 'intval', $fair_e2e_data['sharedOptionIds'] ?? array() );

	add_filter(
		'query',
		static function ( $query ) use ( $fair_e2e_empty, $fair_e2e_shared ) {
			$select = 'SELECT * FROM `' . ScheduleItem::get_table_name() . '` WHERE ticket_option_id = ';
			if ( 0 !== strpos( $query, $select ) ) {
				return $query;
			}
			$option_id = (int) substr( $query, strlen( $select ) );
			if ( $option_id === $fair_e2e_empty ) {
				return str_replace( 'SELECT *', "SELECT *, '' AS end_datetime", $query );
			}
			if ( in_array( $option_id, $fair_e2e_shared, true ) ) {
				return str_replace( '= ' . $option_id, 'IN (' . implode( ', ', $fair_e2e_shared ) . ')', $query );
			}
			return $query;
		}
	);

	wp_set_current_user(
		(int) get_users(
			array(
				'role'   => 'administrator',
				'fields' => 'ID',
				'number' => 1,
			)
		)[0]
	);
	$fair_e2e_response = rest_do_request(
		new WP_REST_Request(
			'GET',
			sprintf( '/fair-events/v1/get-tickets/%d/tickets/%d', $fair_e2e_data['eventDateId'], $fair_e2e_data['ticketId'] )
		)
	);

	$fair_e2e_result = array(
		'status'   => $fair_e2e_response->get_status(),
		'sessions' => $fair_e2e_response->get_data()['sessions'] ?? array(),
	);
} else {
	WP_CLI::error( "Unknown action: {$fair_e2e_action}" );
}

echo 'E2E_SESSION_TIMES:' . wp_json_encode( $fair_e2e_result ) . "\n";
