<?php
/**
 * Payment owner selection tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Payments;

use FairEvents\Payments\PaymentGateway;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

/**
 * Covers who handles payments (#2739).
 */
class PaymentGatewayTest extends TestCase {

	/**
	 * Fair Events handles payments while no Connector is loaded.
	 *
	 * @return void
	 */
	public function test_fair_events_owns_payments_without_the_connector() {
		$this->assertTrue( PaymentGateway::is_standalone() );
		$this->assertTrue( PaymentGateway::supports_refunds() );
	}

	/**
	 * A loaded Connector owns payments even when it lacks the classes: they
	 * are unavailable, and Fair Events never handles them beside it.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_a_loaded_connector_without_its_api_leaves_payments_unavailable() {
		define( 'FAIR_PAYMENTS_CONNECTOR_PLUGIN_DIR', '/connector/' );

		$this->assertFalse( PaymentGateway::is_standalone() );
		$this->assertFalse( PaymentGateway::is_configured() );
		$this->assertNull( PaymentGateway::sync( 1, true ) );
		$this->assertSame( 'payments_unavailable', PaymentGateway::create_transaction( array(), array() )->get_error_code() );
		$this->assertSame( 'payments_unavailable', PaymentGateway::initiate_payment( 1, array() )->get_error_code() );
		$this->assertSame( 'payments_unavailable', PaymentGateway::resume_payment( 1, array() )->get_error_code() );

		$this->assertFalse( PaymentGateway::supports_refunds() );
		$refund = PaymentGateway::create_refund( 1, array() );
		$this->assertSame( 'not_created', $refund->get_error_data()['outcome'] );
	}

	/**
	 * Transaction statuses and the lifecycle status pollers get.
	 *
	 * @return array<string, array{string, string}>
	 */
	public static function statuses() {
		return array(
			'paid'            => array( 'paid', 'confirmed' ),
			'failed'          => array( 'failed', 'failed' ),
			'canceled'        => array( 'canceled', 'failed' ),
			'expired'         => array( 'expired', 'failed' ),
			'pending_payment' => array( 'pending_payment', 'processing' ),
			'open'            => array( 'open', 'processing' ),
		);
	}

	/**
	 * Lifecycle statuses match the Connector's.
	 *
	 * @param string $status   Transaction status.
	 * @param string $expected Lifecycle status.
	 * @return void
	 */
	#[DataProvider( 'statuses' )]
	public function test_lifecycle_status( $status, $expected ) {
		$this->assertSame( $expected, PaymentGateway::lifecycle_status( $status ) );
	}
}
