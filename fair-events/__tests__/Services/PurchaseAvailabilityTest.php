<?php
/**
 * PurchaseAvailability tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

use FairEvents\Services\PurchaseAvailability;
use PHPUnit\Framework\TestCase;

/**
 * Covers which ticket types the signup form treats as sold out.
 */
class PurchaseAvailabilityTest extends TestCase {

	/**
	 * A ticket type stub.
	 *
	 * @param int    $id    Ticket type ID.
	 * @param string $scope Recurrence scope.
	 * @return object
	 */
	private function type( $id, $scope = 'single_instance' ) {
		return (object) array(
			'id'               => $id,
			'recurrence_scope' => $scope,
		);
	}

	/**
	 * A series coverage payload.
	 *
	 * @param bool[] $full         Fullness by date ID.
	 * @param int[]  $whole_series Dates a whole-series ticket covers.
	 * @return array
	 */
	private function series( array $full, array $whole_series ) {
		$dates = array();
		foreach ( $full as $id => $is_full ) {
			$dates[] = array(
				'id'        => $id,
				'full'      => $is_full,
				'remaining' => $is_full ? 0 : 4,
			);
		}
		return array(
			'dates'        => $dates,
			'whole_series' => $whole_series,
		);
	}

	/** A type with no places left is sold out; an unlimited one never is on its own. */
	public function test_type_without_places_is_sold_out() {
		$result = PurchaseAvailability::build(
			array( $this->type( 1 ), $this->type( 2 ), $this->type( 3 ) ),
			array(
				1 => 0,
				2 => 3,
				3 => null,
			),
			6,
			null
		);

		$this->assertSame( array( 1 ), $result['sold_out'] );
		$this->assertFalse( $result['all_sold_out'] );
		$this->assertSame( 10, $result['max_tickets'] );
		$this->assertSame( 6, $result['event_date'] );
		$this->assertSame(
			array(
				'1' => 0,
				'2' => 3,
				'3' => null,
			),
			(array) $result['ticket_types']
		);
	}

	/** A full standalone date sells out every type. */
	public function test_full_event_date_sells_out_every_type() {
		$result = PurchaseAvailability::build( array( $this->type( 1 ), $this->type( 2 ) ), array(), 0, null );

		$this->assertSame( array( 1, 2 ), $result['sold_out'] );
		$this->assertTrue( $result['all_sold_out'] );
	}

	/** A registration without ticket types is sold out when its date is full. */
	public function test_registration_without_types_follows_its_date() {
		$this->assertTrue( PurchaseAvailability::build( array(), array(), 0, null )['all_sold_out'] );
		$this->assertFalse( PurchaseAvailability::build( array(), array(), null, null )['all_sold_out'] );
		$this->assertFalse( PurchaseAvailability::build( array(), array(), 2, null )['all_sold_out'] );
	}

	/** In a series, a per-date type is sold out only when every date is full. */
	public function test_series_single_date_type_needs_one_open_date() {
		$open   = $this->series(
			array(
				10 => true,
				11 => false,
			),
			array( 10, 11 )
		);
		$closed = $this->series(
			array(
				10 => true,
				11 => true,
			),
			array( 10, 11 )
		);

		$this->assertSame( array(), PurchaseAvailability::build( array( $this->type( 1 ) ), array(), null, $open )['sold_out'] );
		$this->assertSame( array( 1 ), PurchaseAvailability::build( array( $this->type( 1, 'multiple_instances' ) ), array(), null, $closed )['sold_out'] );
	}

	/** A whole-series pass is sold out by any full date it covers, and only those. */
	public function test_whole_series_follows_covered_dates() {
		$partly_full = $this->series(
			array(
				10 => false,
				11 => true,
				12 => false,
			),
			array( 10, 11, 12 )
		);
		$past_full   = $this->series(
			array(
				10 => true,
				11 => false,
			),
			array( 11 )
		);

		$this->assertSame( array( 1 ), PurchaseAvailability::build( array( $this->type( 1, 'whole_series' ), $this->type( 2 ) ), array(), null, $partly_full )['sold_out'] );
		$this->assertSame( array(), PurchaseAvailability::build( array( $this->type( 1, 'whole_series' ) ), array(), null, $past_full )['sold_out'] );
	}
}
