<?php
/**
 * What a purchase's refunds add up to (#2929).
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

use FairEvents\Services\PurchasePaymentHistory;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Tests for PurchasePaymentHistory::refund_summary().
 */
class PurchaseRefundSummaryTest extends TestCase {

	/**
	 * Refunds given as [ status, amount, currency ], what was paid, and the
	 * refunded amount, pending amount and state expected.
	 *
	 * @return array<string, array>
	 */
	public static function cases() {
		return array(
			'nothing refunded'             => array( array(), 30.0, 0.0, 0.0, 'none' ),
			'pending only'                 => array( array( array( 'pending', 15 ) ), 30.0, 0.0, 15.0, 'none' ),
			'every undecided state'        => array( array( array( 'requested', 1 ), array( 'uncertain', 2 ), array( 'pending', 4 ) ), 30.0, 0.0, 7.0, 'none' ),
			'partial beside a pending one' => array( array( array( 'refunded', 15 ), array( 'pending', 15 ) ), 30.0, 15.0, 15.0, 'partial' ),
			'full through partial refunds' => array( array( array( 'refunded', 0.1 ), array( 'refunded', 0.2 ) ), 0.3, 0.3, 0.0, 'full' ),
			'failed attempts add nothing'  => array( array( array( 'refunded', 15 ), array( 'failed', 15 ), array( 'canceled', 15 ), array( 'not_created', 15 ) ), 30.0, 15.0, 0.0, 'partial' ),
			'paid amount unknown'          => array( array( array( 'refunded', 15 ) ), null, 15.0, 0.0, null ),
			'another currency'             => array( array( array( 'refunded', 15, 'USD' ) ), 30.0, 0.0, 0.0, 'none' ),
		);
	}

	/**
	 * Completed and undecided refunds are summed apart.
	 *
	 * @param array[]     $refunds  Refunds.
	 * @param float|null  $paid     Paid amount.
	 * @param float       $refunded Expected refunded amount.
	 * @param float       $pending  Expected pending amount.
	 * @param string|null $state    Expected state.
	 */
	#[DataProvider( 'cases' )]
	public function test_summary( array $refunds, $paid, $refunded, $pending, $state ) {
		$rows = array_map(
			static fn( $refund ) => array(
				'status'   => $refund[0],
				'amount'   => $refund[1],
				'currency' => $refund[2] ?? 'EUR',
			),
			$refunds
		);

		$this->assertSame(
			array(
				'refunded_amount'       => $refunded,
				'pending_refund_amount' => $pending,
				'refund_state'          => $state,
			),
			PurchasePaymentHistory::refund_summary( $rows, 'eur', $paid )
		);
	}
}
