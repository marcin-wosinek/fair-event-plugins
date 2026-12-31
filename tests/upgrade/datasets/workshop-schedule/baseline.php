<?php
/**
 * Checks what seed.php stored, on Fair Events 2.7.0, and returns the snapshot
 * the upgraded site is compared with.
 *
 * @package FairEventsUpgradeTest
 */

defined( 'ABSPATH' ) || exit;

return static function ( array $context, callable $check ) {
	$seed  = $context['seed'];
	$state = ( require __DIR__ . '/state.php' )( $seed );
	$show  = static function ( $value ) {
		return 'Found: ' . wp_json_encode( $value );
	};

	$signup = $state['signups'][0] ?? array();
	$check(
		'One confirmed signup belongs to the event and its ticket type',
		1 === count( $state['signups'] )
			&& (int) $signup['event_id'] === $seed['eventId']
			&& (int) $signup['event_date_id'] === $seed['eventDateId']
			&& (int) $signup['ticket_type_id'] === $seed['ticketTypeId']
			&& 'confirmed' === $signup['status'],
		$show( $state['signups'] )
	);

	$ticket = $state['tickets'][0] ?? array();
	$check(
		'The signup holds one ticket of that type',
		$signup
			&& 1 === count( $state['tickets'] )
			&& $ticket['signup_id'] === $signup['id']
			&& (int) $ticket['event_date_id'] === $seed['eventDateId']
			&& (int) $ticket['ticket_type_id'] === $seed['ticketTypeId']
			&& 'confirmed' === $ticket['status'],
		$show( $state['tickets'] )
	);

	$day     = $seed['day'];
	$entries = array_map(
		static function ( $item ) {
			unset( $item['id'] );
			return array_values( $item );
		},
		$state['schedule']
	);
	$check(
		'The schedule holds a plain entry and two untitled workshops, in order',
		array(
			array( null, "{$day} 10:00:00", "{$day} 10:30:00", 'Welcome', 'Welcome' ),
			array( $seed['closedOptionId'], "{$day} 11:00:00", "{$day} 13:00:00", '', 'Advanced acrobatics' ),
			array( $seed['openOptionId'], "{$day} 11:00:00", "{$day} 12:30:00", '', 'Juggling basics' ),
		) === $entries,
		$show( $entries )
	);

	$check(
		'One workshop is open to new bookings and the other is Not bookable',
		array( $seed['openOptionId'] ) === $state['open'] && array( $seed['closedOptionId'] ) === $state['closed'],
		$show(
			array(
				'open'   => $state['open'],
				'closed' => $state['closed'],
			)
		)
	);

	return $state;
};
