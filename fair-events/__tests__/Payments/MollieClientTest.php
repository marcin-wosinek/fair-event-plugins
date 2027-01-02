<?php
/**
 * Mollie client tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Payments;

use FairEvents\Payments\MollieClient;
use FairEventsShared\Payments\MollieGrant;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Covers the requests Fair Events sends to Mollie without the Connector
 * (#2739): the mode they name, and what a failure says about whether Mollie
 * may have acted.
 */
class MollieClientTest extends TestCase {

	/**
	 * Start connected, with a current token.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options']         = array(
			MollieGrant::CONNECTED    => true,
			MollieGrant::ACCESS_TOKEN => 'access_unit',
			MollieGrant::EXPIRES      => time() + 3600,
		);
		$GLOBALS['_fair_test_remote_requests'] = array();
		$this->answer( 200, $this->payment() );
	}

	/**
	 * A payment with every field callers rely on.
	 *
	 * @param array $overrides Values to change.
	 * @return array
	 */
	private function payment( array $overrides = array() ) {
		return array_merge(
			array(
				'id'     => 'tr_unit',
				'status' => 'open',
				'mode'   => 'test',
				'amount' => array(
					'value'    => '10.00',
					'currency' => 'EUR',
				),
			),
			$overrides
		);
	}

	/**
	 * Mollie's next answer.
	 *
	 * @param int   $status HTTP status.
	 * @param mixed $body   Body.
	 * @return void
	 */
	private function answer( $status, $body ) {
		$GLOBALS['_fair_test_remote_request_response'] = array(
			'response' => array( 'code' => $status ),
			'body'     => wp_json_encode( $body ),
		);
	}

	/**
	 * A new payment names its mode and carries an idempotency key.
	 *
	 * @return void
	 */
	public function test_create_names_the_mode_and_is_idempotent() {
		$payment = MollieClient::create_payment( array( 'description' => 'Ticket' ), true, 'key-1' );

		$this->assertSame( 'tr_unit', $payment->id );
		$request = $GLOBALS['_fair_test_remote_requests'][0];
		$this->assertSame( 'https://api.mollie.com/v2/payments', $request['url'] );
		$this->assertSame( 'POST', $request['args']['method'] );
		$this->assertSame( 'Bearer access_unit', $request['args']['headers']['Authorization'] );
		$this->assertSame( 'key-1', $request['args']['headers']['Idempotency-Key'] );
		$this->assertTrue( json_decode( $request['args']['body'], true )['testmode'] );
	}

	/**
	 * A payment is read in the mode the caller names, not the site's.
	 *
	 * @return void
	 */
	public function test_read_uses_the_payments_own_mode() {
		$GLOBALS['_fair_test_options'][ MollieGrant::MODE ] = 'live';

		MollieClient::get_payment( 'tr_unit', true );
		MollieClient::get_payment( 'tr_unit', false );

		$this->assertSame(
			array(
				'https://api.mollie.com/v2/payments/tr_unit?testmode=true',
				'https://api.mollie.com/v2/payments/tr_unit?testmode=false',
			),
			array_column( $GLOBALS['_fair_test_remote_requests'], 'url' )
		);
	}

	/**
	 * The profile's payments are listed in one mode, newest first, within
	 * the caller's time.
	 *
	 * @return void
	 */
	public function test_payments_are_listed_newest_first() {
		$GLOBALS['_fair_test_options'][ MollieGrant::PROFILE ] = 'pfl_unit';
		$this->answer( 200, array( 'count' => 0 ) );

		MollieClient::list_payments( null, 250, true, 4.5 );
		MollieClient::list_payments( 'tr_next', 250, false, 4.5 );

		$requests = $GLOBALS['_fair_test_remote_requests'];
		$this->assertSame(
			array(
				'https://api.mollie.com/v2/payments?profileId=pfl_unit&limit=250&sort=desc&testmode=true',
				'https://api.mollie.com/v2/payments?profileId=pfl_unit&limit=250&sort=desc&testmode=false&from=tr_next',
			),
			array_column( $requests, 'url' )
		);
		$this->assertSame( 4.5, $requests[0]['args']['timeout'] );
	}

	/**
	 * Without a connection nothing is sent.
	 *
	 * @return void
	 */
	public function test_nothing_is_sent_without_a_connection() {
		$GLOBALS['_fair_test_options'] = array();

		$error = MollieClient::get_payment( 'tr_unit', true );

		$this->assertSame( 'mollie_connection_unavailable', $error->get_error_code() );
		$this->assertFalse( $error->get_error_data()['sent'] );
		$this->assertSame( array(), $GLOBALS['_fair_test_remote_requests'] );
	}

	/**
	 * A lost connection may still have reached Mollie.
	 *
	 * @return void
	 */
	public function test_a_lost_request_may_have_been_received() {
		$GLOBALS['_fair_test_remote_request_response'] = new \WP_Error( 'http_request_failed', 'timeout' );

		$data = MollieClient::get_payment( 'tr_unit', true )->get_error_data();

		$this->assertTrue( $data['sent'] );
		$this->assertSame( 0, $data['status'] );
	}

	/**
	 * Mollie's refusal keeps its status and reason.
	 *
	 * @return void
	 */
	public function test_a_refusal_keeps_its_status_and_reason() {
		$this->answer( 422, array( 'detail' => 'Not activated' ) );

		$data = MollieClient::create_payment( array(), false, 'key-1' )->get_error_data();

		$this->assertSame( 422, $data['status'] );
		$this->assertSame( 'Not activated', $data['detail'] );
	}

	/**
	 * Answers no caller may act on.
	 *
	 * @return array<string, array{mixed}>
	 */
	public static function unreadable() {
		return array(
			'not an object'  => array( 'oops' ),
			'no status'      => array( array( 'status' => '' ) ),
			'unknown mode'   => array( array( 'mode' => 'other' ) ),
			'missing amount' => array( array( 'amount' => null ) ),
		);
	}

	/**
	 * An incomplete payment is an error, never a status.
	 *
	 * @param mixed $answer Body, or changes to a complete payment.
	 * @return void
	 */
	#[DataProvider( 'unreadable' )]
	public function test_an_incomplete_payment_is_an_error( $answer ) {
		$this->answer( 200, is_array( $answer ) ? $this->payment( $answer ) : $answer );

		$this->assertSame( 'mollie_response_unreadable', MollieClient::get_payment( 'tr_unit', true )->get_error_code() );
	}
}
