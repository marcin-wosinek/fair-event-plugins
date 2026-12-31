<?php
/**
 * Seeds one event with a free ticket, a confirmed signup and a schedule with
 * two untitled workshops, one of them Not bookable. Runs on Fair Events 2.7.0.
 *
 * Scenario option `omitSignup` leaves out the signup.
 *
 * @package FairEventsUpgradeTest
 */

defined( 'ABSPATH' ) || exit;

use FairEvents\Models\EventDates;
use FairEvents\Models\EventSignup;
use FairEvents\Models\ScheduleItem;
use FairEvents\Models\TicketOption;
use FairEvents\Models\TicketPrice;
use FairEvents\Models\TicketSalePeriod;
use FairEvents\Models\TicketType;
use FairEvents\Services\EventSchedule;

return static function ( array $context ) {
	$created = static function ( $id, $what ) {
		if ( ! $id || is_wp_error( $id ) ) {
			throw new RuntimeException( esc_html( "Could not create the {$what}." ) );
		}
		return is_int( $id ) ? $id : (int) $id;
	};

	// Away from UTC, so a time converted by the upgrade would show.
	update_option( 'timezone_string', 'Europe/Madrid' );

	$day      = gmdate( 'Y-m-d', strtotime( '+30 days' ) );
	$event_id = $created(
		wp_insert_post(
			array(
				'post_type'   => 'fair_event',
				'post_status' => 'publish',
				'post_title'  => 'Upgrade weekend',
			),
			true
		),
		'event'
	);
	$date_id  = $created( EventDates::save_occurrence( $event_id, "{$day} 10:00:00", "{$day} 18:00:00", false, 'single' ), 'event date' );

	$type_id   = $created( TicketType::create( $date_id, 'Free entry', null, 0 ), 'ticket type' );
	$period_id = $created(
		TicketSalePeriod::create( $date_id, 'Standard', gmdate( 'Y-m-d H:i:s', strtotime( '-1 day' ) ), "{$day} 10:00:00", 0 ),
		'sale period'
	);
	$created( TicketPrice::create( $type_id, $period_id, 0.0, null ) ? 1 : 0, 'free price' );

	$open_id   = $created( TicketOption::create( $date_id, 'Juggling basics', 0.0, 0 ), 'open add-on' );
	$closed_id = $created( TicketOption::create( $date_id, 'Advanced acrobatics', 0.0, 1 ), 'closed add-on' );

	EventSchedule::set_enabled( EventDates::get_by_id( $date_id ), true );

	// Both workshops start together and are created against their display
	// order, so losing sort_order changes the order they are read in.
	$items = array(
		array( null, false, 'Welcome', '10:00:00', '10:30:00', 0 ),
		array( $open_id, true, '', '11:00:00', '12:30:00', 2 ),
		array( $closed_id, false, '', '11:00:00', '13:00:00', 1 ),
	);
	foreach ( $items as list( $option_id, $bookable, $title, $start, $end, $sort_order ) ) {
		$created(
			ScheduleItem::create(
				array(
					'event_date_id'    => $date_id,
					'ticket_option_id' => $option_id,
					'bookable'         => $bookable,
					'title'            => $title,
					'start_datetime'   => "{$day} {$start}",
					'end_datetime'     => "{$day} {$end}",
					'sort_order'       => $sort_order,
				)
			),
			'schedule entry'
		);
	}

	if ( empty( $context['options']['omitSignup'] ) ) {
		$created(
			EventSignup::save(
				array(
					'event_date_id'  => $date_id,
					'ticket_type_id' => $type_id,
					'name'           => 'Synthetic Attendee',
					'email'          => 'attendee@example.test',
					'quantity'       => 1,
					'amount'         => 0.0,
					'status'         => 'confirmed',
				)
			),
			'signup'
		);
	}

	return array(
		'eventId'        => $event_id,
		'eventDateId'    => $date_id,
		'ticketTypeId'   => $type_id,
		'openOptionId'   => $open_id,
		'closedOptionId' => $closed_id,
		'day'            => $day,
	);
};
