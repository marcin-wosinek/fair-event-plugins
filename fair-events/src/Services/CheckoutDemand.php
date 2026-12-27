<?php
/**
 * Checkout Demand Service
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

/**
 * Describes the places a get-tickets checkout needs, as the demands
 * TicketCapacity::places_needed() adds up. Checking and reserving them under
 * the capacity locks is CheckoutReservation::reserve()'s.
 */
class CheckoutDemand {

	/**
	 * Demand of a purchase for a single event date. An activity takes a place
	 * for every ticket that selected it, so its ID is repeated; prices play no
	 * part, so a free activity is included.
	 *
	 * @param int     $event_date_id   Event date.
	 * @param int     $ticket_type_id  Ticket type, 0 for none.
	 * @param int     $quantity        Number of tickets.
	 * @param int[][] $unit_option_ids One list of option IDs per ticket.
	 * @return array[] Demands, see TicketCapacity::places_needed().
	 */
	public static function for_tickets( $event_date_id, $ticket_type_id, $quantity, array $unit_option_ids ) {
		return array(
			array(
				'event_date_id'  => (int) $event_date_id,
				'ticket_type_id' => (int) $ticket_type_id,
				'quantity'       => $quantity,
				'option_ids'     => array_merge( array(), ...$unit_option_ids ),
			),
		);
	}

	/**
	 * Demands of a purchase of several occurrences: one place on each, and
	 * one of the ticket type per occurrence.
	 *
	 * @param int[] $event_date_ids Selected occurrences.
	 * @param int   $ticket_type_id Ticket type.
	 * @return array[] Demands, see TicketCapacity::places_needed().
	 */
	public static function for_occurrences( array $event_date_ids, $ticket_type_id ) {
		$demands = array();
		foreach ( $event_date_ids as $event_date_id ) {
			$demands[] = array(
				'event_date_id'  => (int) $event_date_id,
				'ticket_type_id' => (int) $ticket_type_id,
				'quantity'       => 1,
			);
		}

		return $demands;
	}
}
