<?php
/**
 * CheckoutDemand tests
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

use PHPUnit\Framework\TestCase;
use FairEvents\Services\CheckoutDemand;
use FairEvents\Services\TicketCapacity;

/**
 * Validates what a checkout asks of capacity. Reserving those places on a
 * live site is exercised by GetTicketsPurchaseCapacity.api.spec.js.
 */
class CheckoutDemandTest extends TestCase {

	/**
	 * An activity selected by several tickets is listed once for each.
	 */
	public function test_ticket_demand_repeats_shared_activities(): void {
		$this->assertSame(
			array(
				array(
					'event_date_id'  => 5,
					'ticket_type_id' => 7,
					'quantity'       => 3,
					'option_ids'     => array( 11, 12, 11 ),
				),
			),
			CheckoutDemand::for_tickets( '5', '7', 3, array( array( 11, 12 ), array(), array( 11 ) ) )
		);
	}

	/**
	 * Without a ticket type or activities, only the event date is asked for.
	 */
	public function test_ticket_demand_without_type_or_activities(): void {
		$this->assertSame(
			array(
				array(
					'event_date_id'  => 5,
					'ticket_type_id' => 0,
					'quantity'       => 2,
					'option_ids'     => array(),
				),
			),
			CheckoutDemand::for_tickets( 5, null, 2, array( array(), array() ) )
		);
	}

	/**
	 * Overlapping selections add up to one place per ticket and activity.
	 */
	public function test_overlapping_activities_add_up(): void {
		$this->assertSame(
			array(
				'event_dates'    => array( 5 => 2 ),
				'ticket_types'   => array(),
				'ticket_options' => array(
					11 => array( 5 => 2 ),
					12 => array( 5 => 1 ),
				),
			),
			TicketCapacity::places_needed(
				CheckoutDemand::for_tickets( 5, 0, 2, array( array( 11 ), array( 12, 11 ) ) )
			)
		);
	}

	/**
	 * Each occurrence asks for one place, and for one of the ticket type.
	 */
	public function test_one_demand_per_occurrence(): void {
		$this->assertSame(
			array(
				array(
					'event_date_id'  => 21,
					'ticket_type_id' => 7,
					'quantity'       => 1,
				),
				array(
					'event_date_id'  => 23,
					'ticket_type_id' => 7,
					'quantity'       => 1,
				),
			),
			CheckoutDemand::for_occurrences( array( 21, 23 ), '7' )
		);
	}
}
