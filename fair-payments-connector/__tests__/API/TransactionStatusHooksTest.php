<?php
/**
 * Transaction status hook regression tests.
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Tests\API;

use FairPaymentsConnector\API\TransactionAPI;
use PHPUnit\Framework\TestCase;

/**
 * Listeners receive the status that was just saved.
 */
class TransactionStatusHooksTest extends TestCase {
	/**
	 * A paid test checkout exposes its new status to sale listeners.
	 */
	public function test_paid_hooks_receive_the_paid_status() {
		$transaction = (object) array(
			'id'       => 687,
			'status'   => 'pending_payment',
			'testmode' => 1,
		);
		$payment     = (object) array( 'status' => 'paid' );
		$received    = array();

		$GLOBALS['_fair_test_actions'] = array(
			'fair_payment_paid'           => static function ( $payment, $transaction ) use ( &$received ) {
				$received[] = array( 'paid', $payment, $transaction );
			},
			'fair_payment_status_changed' => static function ( $payment, $transaction ) use ( &$received ) {
				$received[] = array( 'changed', $payment, $transaction );
			},
		);
		try {
			TransactionAPI::handle_payment_status_change( $payment, $transaction );
		} finally {
			unset( $GLOBALS['_fair_test_actions'] );
		}

		$this->assertSame( array( 'paid', 'changed' ), array_column( $received, 0 ) );
		foreach ( $received as list( , $hook_payment, $hook_transaction ) ) {
			$this->assertSame( $payment, $hook_payment );
			$this->assertSame( 'paid', $hook_transaction->status );
			$this->assertSame( $transaction->id, $hook_transaction->id );
			$this->assertSame( $transaction->testmode, $hook_transaction->testmode );
		}
		$this->assertSame( 'pending_payment', $transaction->status );
	}
}
