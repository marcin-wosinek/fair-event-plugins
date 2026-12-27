<?php
/**
 * CheckoutPricing tests
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use FairEvents\Services\CheckoutPricing;

/**
 * Validates how a checkout's line items are grouped and what amounts are
 * taken from them, given resolved prices. The same purchases are made against
 * a live site by GetTicketsLineItemTotals.api.spec.js.
 */
class CheckoutPricingTest extends TestCase {

	/**
	 * Build a TicketOption stub.
	 *
	 * @param int|string $id   Option ID; a string as read from the database.
	 * @param string     $name Activity name.
	 * @return object
	 */
	private function option( $id, $name ) {
		return (object) array(
			'id'   => $id,
			'name' => $name,
		);
	}

	/**
	 * An activity counts once per ticket that selected it, in the order the
	 * activities were first selected.
	 */
	public function test_counts_each_activity_per_ticket_in_first_selected_order(): void {
		$workshop = $this->option( 12, 'Workshop' );
		$dinner   = $this->option( '7', 'Dinner' );

		$this->assertSame(
			array(
				12 => array(
					'name'     => 'Workshop',
					'quantity' => 2,
				),
				7  => array(
					'name'     => 'Dinner',
					'quantity' => 1,
				),
			),
			CheckoutPricing::count_options( array( array( $workshop ), array(), array( $dinner, $workshop ) ) )
		);
	}

	/**
	 * Tickets without activities select nothing.
	 */
	public function test_counts_nothing_without_activities(): void {
		$this->assertSame( array(), CheckoutPricing::count_options( array( array(), array() ) ) );
	}

	/**
	 * Each activity gets one line at its unrounded unit price; one that
	 * rounds to nothing gets none, a discount keeps its own.
	 */
	public function test_option_lines_leave_out_free_activities(): void {
		$selected = CheckoutPricing::count_options(
			array(
				array( $this->option( 1, 'Workshop' ), $this->option( 2, 'Tour' ), $this->option( 3, 'Lunch' ) ),
				array( $this->option( 1, 'Workshop' ), $this->option( 4, 'Discount' ) ),
			)
		);

		$this->assertSame(
			array(
				array(
					'name'      => 'Workshop',
					'quantity'  => 2,
					'amount'    => 5.005,
					'option_id' => 1,
				),
				array(
					'name'      => 'Discount',
					'quantity'  => 1,
					'amount'    => -2.5,
					'option_id' => 4,
				),
			),
			CheckoutPricing::option_line_items(
				$selected,
				array(
					1 => '5.005',
					2 => 0,
					3 => 0.004,
					4 => -2.5,
				)
			)
		);
	}

	/**
	 * The ticket line comes first, and the total rounds each unit price
	 * before multiplying it.
	 */
	public function test_ticket_total_rounds_units_before_quantities(): void {
		$option_line = array(
			'name'      => 'Workshop',
			'quantity'  => 2,
			'amount'    => 5.005,
			'option_id' => 1,
		);

		$this->assertSame(
			array(
				'line_items' => array(
					array(
						'name'     => 'Ticket for Fair',
						'quantity' => 3,
						'amount'   => 10.005,
					),
					$option_line,
				),
				// 3 × 10.01 + 2 × 5.01, where the unrounded sum is 40.025.
				'amount'     => 40.05,
			),
			CheckoutPricing::for_tickets( 'Ticket for Fair', 3, 10.005, array( $option_line ) )
		);
	}

	/**
	 * A ticket without a price, or whose price rounds to nothing, gets no
	 * line whatever its quantity.
	 *
	 * @param float|int|string|null $unit_price Ticket price.
	 */
	#[DataProvider( 'free_ticket_prices' )]
	public function test_free_ticket_gets_no_line( $unit_price ): void {
		$this->assertSame(
			array(
				'line_items' => array(),
				'amount'     => 0.0,
			),
			CheckoutPricing::for_tickets( 'Ticket', 10, $unit_price, array() )
		);
	}

	/**
	 * Prices that charge nothing.
	 *
	 * @return array[]
	 */
	public static function free_ticket_prices() {
		return array(
			'no ticket type'  => array( null ),
			'zero'            => array( 0 ),
			'zero as string'  => array( '0.00' ),
			'below half cent' => array( 0.004 ),
		);
	}

	/**
	 * A free ticket with a paid activity charges the activity alone.
	 */
	public function test_activity_only_purchase_charges_the_activity(): void {
		$option_lines = array(
			array(
				'name'      => 'Workshop',
				'quantity'  => 1,
				'amount'    => 7.005,
				'option_id' => 1,
			),
		);

		$pricing = CheckoutPricing::for_tickets( 'Ticket', 1, 0.0, $option_lines );

		$this->assertSame( $option_lines, $pricing['line_items'] );
		$this->assertSame( 7.01, $pricing['amount'] );
	}

	/**
	 * A discount cancelling the price leaves exactly zero, with both lines.
	 */
	public function test_discount_can_cancel_the_price_exactly(): void {
		$pricing = CheckoutPricing::for_tickets(
			'Ticket',
			3,
			0.1,
			array(
				array(
					'name'      => 'Full discount',
					'quantity'  => 1,
					'amount'    => -0.3,
					'option_id' => 1,
				),
			)
		);

		$this->assertCount( 2, $pricing['line_items'] );
		$this->assertSame( 0.0, $pricing['amount'] );
	}

	/**
	 * Each occurrence has its own line and rounded amount, and those add up
	 * to the checkout's total.
	 */
	public function test_occurrences_are_rounded_one_by_one(): void {
		$this->assertSame(
			array(
				'line_items'        => array(
					array(
						'name'     => 'Ticket for Monday',
						'quantity' => 1,
						'amount'   => 10.005,
					),
					array(
						'name'     => 'Ticket for Tuesday',
						'quantity' => 1,
						'amount'   => 10.005,
					),
					array(
						'name'     => 'Ticket for Wednesday',
						'quantity' => 1,
						'amount'   => 10.005,
					),
				),
				'occurrence_amount' => 10.01,
				'amount'            => 30.03,
			),
			CheckoutPricing::for_occurrences( array( 'Ticket for Monday', 'Ticket for Tuesday', 'Ticket for Wednesday' ), 10.005 )
		);
	}

	/**
	 * Free occurrences keep their lines but charge nothing, however many.
	 */
	public function test_free_occurrences_keep_their_lines(): void {
		$pricing = CheckoutPricing::for_occurrences( array( 'One', 'Two', 'Three' ), 0.004 );

		$this->assertCount( 3, $pricing['line_items'] );
		$this->assertSame( 0.0, $pricing['occurrence_amount'] );
		$this->assertSame( 0.0, $pricing['amount'] );
	}
}
