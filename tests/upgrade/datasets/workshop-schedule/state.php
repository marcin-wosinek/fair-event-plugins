<?php
/**
 * Reads the seeded records the same way before and after the upgrade, through
 * columns and methods that Fair Events 2.7.0 and the candidate both have.
 *
 * @package FairEventsUpgradeTest
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */

defined( 'ABSPATH' ) || exit;

use FairEvents\Models\ScheduleItem;
use FairEvents\Models\TicketOption;
use FairEvents\Services\EventSchedule;

return static function ( array $seed ) {
	global $wpdb;

	$date_id = (int) $seed['eventDateId'];
	$rows    = static function ( $sql, ...$values ) use ( $wpdb ) {
		$result = $wpdb->get_results( $wpdb->prepare( $sql, ...$values ), ARRAY_A ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- fixed statements below.
		if ( '' !== $wpdb->last_error ) {
			throw new RuntimeException( esc_html( $wpdb->last_error ) );
		}
		return $result;
	};

	$options = array();
	foreach ( TicketOption::get_all_by_event_date_id( $date_id ) as $option ) {
		$options[ (int) $option->id ] = $option;
	}

	$schedule = array();
	foreach ( ScheduleItem::get_all_by_event_date_id( $date_id ) as $item ) {
		$option_id  = $item->ticket_option_id ? (int) $item->ticket_option_id : null;
		$schedule[] = array(
			'id'       => (int) $item->id,
			'optionId' => $option_id,
			'start'    => $item->start_datetime,
			'end'      => $item->end_datetime,
			'stored'   => $item->title,
			// The name organizers see.
			'shown'    => EventSchedule::effective_title( $item->title, $options[ $option_id ] ?? null ),
		);
	}

	$closed = EventSchedule::non_bookable_option_ids( $date_id );
	sort( $closed );
	$open = array_values( array_diff( array_keys( $options ), $closed ) );
	sort( $open );

	return array(
		// Every row, so a lost, added or duplicated one is a difference.
		'signups'  => $rows(
			'SELECT s.id, d.event_id, s.event_date_id, s.ticket_type_id, s.quantity, s.status FROM %i s LEFT JOIN %i d ON d.id = s.event_date_id ORDER BY s.id',
			$wpdb->prefix . 'fair_events_signups',
			$wpdb->prefix . 'fair_event_dates'
		),
		'tickets'  => $rows(
			'SELECT id, reference, signup_id, event_date_id, ticket_type_id, status FROM %i ORDER BY id',
			$wpdb->prefix . 'fair_events_tickets'
		),
		'types'    => $rows( 'SELECT id, event_date_id, name FROM %i ORDER BY id', $wpdb->prefix . 'fair_events_ticket_types' ),
		'schedule' => $schedule,
		'open'     => $open,
		'closed'   => $closed,
	);
};
