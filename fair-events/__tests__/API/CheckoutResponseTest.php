<?php
/**
 * Checkout response formatter tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\API;

use FairEvents\API\CheckoutResponse;
use PHPUnit\Framework\TestCase;

/**
 * The success payloads of a get-tickets checkout: fields, order and types.
 */
class CheckoutResponseTest extends TestCase {

	/**
	 * A complete purchase answers with its status and the given message.
	 */
	public function test_confirmed_payload() {
		$this->assertSame(
			array(
				'status'  => 'confirmed',
				'message' => 'All set.',
			),
			CheckoutResponse::confirmed( 'All set.' )
		);
	}

	/**
	 * An unpaid purchase answers with its payment, values untouched.
	 */
	public function test_payment_required_payload() {
		$this->assertSame(
			array(
				'status'         => 'payment_required',
				'checkout_url'   => 'https://pay.example.test/1',
				'transaction_id' => 7,
				'amount'         => 12.5,
				'currency'       => 'EUR',
			),
			CheckoutResponse::payment_required( 'https://pay.example.test/1', 7, 12.5, 'EUR' )
		);
	}
}
