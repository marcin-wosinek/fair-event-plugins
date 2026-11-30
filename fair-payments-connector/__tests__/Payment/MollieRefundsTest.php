<?php
/**
 * MollieRefunds tests: refunds of an original payment in its own mode, with
 * the caller's operation identifier, and errors that say whether a refund
 * may exist (#2469).
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Tests\Payment;

use PHPUnit\Framework\TestCase;
use PHPUnit\Framework\Attributes\DataProvider;
use FairPaymentsConnector\Payment\MollieRefunds;
use Mollie\Api\MollieApiClient;
use Mollie\Api\Fake\MockResponse;
use Mollie\Api\Http\PendingRequest;
use Mollie\Api\Http\Requests\CreatePaymentRefundRequest;
use Mollie\Api\Http\Requests\DynamicGetRequest;
use Mollie\Api\Http\Requests\GetPaginatedPaymentRefundsRequest;
use Mollie\Api\Http\Requests\GetPaymentRefundRequest;
use Mollie\Api\Http\Requests\GetPaymentRequest;

/**
 * Unit tests for MollieRefunds.
 */
class MollieRefundsTest extends TestCase {

	/**
	 * Reset shared test state before each test.
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options'] = array();
	}

	/**
	 * A Mollie refund body.
	 *
	 * @param string      $id           Refund ID.
	 * @param string      $status       Refund status.
	 * @param string|null $operation_id Operation identifier in its metadata.
	 * @param string      $mode         Mode.
	 * @return array
	 */
	private function refund( string $id, string $status, ?string $operation_id, string $mode = 'test' ): array {
		return array(
			'resource'    => 'refund',
			'id'          => $id,
			'mode'        => $mode,
			'status'      => $status,
			'amount'      => array(
				'value'    => '15.00',
				'currency' => 'EUR',
			),
			'description' => 'Refund',
			'paymentId'   => 'tr_orig',
			'createdAt'   => '2026-11-30T10:00:00+00:00',
			'metadata'    => null === $operation_id ? null : array( 'operation_id' => $operation_id ),
			'_links'      => array(),
		);
	}

	/**
	 * A list of refunds.
	 *
	 * @param array       $refunds Refund bodies.
	 * @param string|null $next    Next page URL.
	 * @return MockResponse
	 */
	private function refund_list( array $refunds, ?string $next = null ): MockResponse {
		return new MockResponse(
			array(
				'count'     => count( $refunds ),
				'_embedded' => array( 'refunds' => $refunds ),
				'_links'    => array(
					'next'     => null === $next ? null : array(
						'href' => $next,
						'type' => 'application/hal+json',
					),
					'previous' => null,
				),
			)
		);
	}

	/**
	 * A paid Mollie payment.
	 *
	 * @param array $overrides Fields to change.
	 * @return MockResponse
	 */
	private function payment( array $overrides = array() ): MockResponse {
		return new MockResponse(
			array_merge(
				array(
					'resource'        => 'payment',
					'id'              => 'tr_orig',
					'mode'            => 'test',
					'status'          => 'paid',
					'profileId'       => 'pfl_connected',
					'description'     => 'Tickets',
					'createdAt'       => '2026-11-30T09:00:00+00:00',
					'amount'          => array(
						'value'    => '30.00',
						'currency' => 'EUR',
					),
					'amountRemaining' => array(
						'value'    => '30.00',
						'currency' => 'EUR',
					),
					'_links'          => array(),
				),
				$overrides
			)
		);
	}

	/**
	 * The single recorded request of a class.
	 *
	 * @param MollieApiClient $mollie        Faked client.
	 * @param string          $request_class Request class.
	 * @return PendingRequest
	 */
	private function sent_request( MollieApiClient $mollie, string $request_class ): PendingRequest {
		$found = null;
		$mollie->assertSent(
			function ( PendingRequest $request ) use ( $request_class, &$found ) {
				if ( get_class( $request->getRequest() ) === $request_class ) {
					$found = $request;
					return true;
				}
				return false;
			}
		);
		return $found;
	}

	/** A test-mode refund is created in test mode with the operation in its metadata. */
	public function test_create_sends_amount_metadata_and_test_mode() {
		$mollie = MollieApiClient::fake(
			array( CreatePaymentRefundRequest::class => new MockResponse( $this->refund( 're_new', 'pending', 'op-12345678' ) ) )
		);

		$refund = ( new MollieRefunds( $mollie ) )->create( 'tr_orig', true, '15', 'EUR', 'op-12345678', 'Ticket refund', array( 'ticket_id' => 7 ) );

		$this->assertSame( 're_new', $refund['id'] );
		$this->assertSame( 'pending', $refund['status'] );
		$this->assertSame( 'op-12345678', $refund['operation_id'] );
		$this->assertSame( 'tr_orig', $refund['payment_id'] );

		$request = $this->sent_request( $mollie, CreatePaymentRefundRequest::class );
		$this->assertTrue( $request->getTestmode() );
		$body = json_decode( (string) $request->createPsrRequest()->getBody(), true );
		$this->assertSame(
			array(
				'currency' => 'EUR',
				'value'    => '15.00',
			),
			$body['amount']
		);
		$this->assertSame(
			array(
				'ticket_id'    => 7,
				'operation_id' => 'op-12345678',
			),
			$body['metadata']
		);
		$this->assertStringContainsString( '/payments/tr_orig/refunds', (string) $request->createPsrRequest()->getUri() );
	}

	/** A live payment is refunded in live mode. */
	public function test_create_in_live_mode_sets_testmode_false() {
		$mollie = MollieApiClient::fake(
			array( CreatePaymentRefundRequest::class => new MockResponse( $this->refund( 're_live', 'pending', 'op-12345678', 'live' ) ) )
		);

		( new MollieRefunds( $mollie ) )->create( 'tr_orig', false, '15.00', 'EUR', 'op-12345678', 'Ticket refund' );

		$this->assertFalse( $this->sent_request( $mollie, CreatePaymentRefundRequest::class )->getTestmode() );
	}

	/** Mollie refusing the refund means none was created. */
	public function test_create_rejected_by_mollie_is_not_created() {
		$mollie = MollieApiClient::fake(
			array( CreatePaymentRefundRequest::class => MockResponse::unprocessableEntity( 'The amount is higher than the remaining amount.' ) )
		);

		$error = ( new MollieRefunds( $mollie ) )->create( 'tr_orig', true, '15.00', 'EUR', 'op-12345678', 'Ticket refund' );

		$this->assertInstanceOf( \WP_Error::class, $error );
		$this->assertSame( 'refund_request_failed', $error->get_error_code() );
		$this->assertSame( MollieRefunds::NOT_CREATED, $error->get_error_data()['outcome'] );
		$this->assertSame( 422, $error->get_error_data()['provider_status'] );
	}

	/** A server error may have created the refund, so the outcome is uncertain. */
	public function test_create_server_error_is_uncertain() {
		$mollie = MollieApiClient::fake(
			array( CreatePaymentRefundRequest::class => MockResponse::error( 503, 'Service Unavailable', 'Try later' ) )
		);

		$error = ( new MollieRefunds( $mollie ) )->create( 'tr_orig', true, '15.00', 'EUR', 'op-12345678', 'Ticket refund' );

		$this->assertSame( MollieRefunds::UNCERTAIN, $error->get_error_data()['outcome'] );
	}

	/** An answer without the fields a refund always has is uncertain too. */
	public function test_create_unreadable_answer_is_uncertain() {
		$mollie = MollieApiClient::fake(
			array(
				CreatePaymentRefundRequest::class => new MockResponse(
					array(
						'resource' => 'refund',
						'id'       => 're_partial',
					)
				),
			)
		);

		$error = ( new MollieRefunds( $mollie ) )->create( 'tr_orig', true, '15.00', 'EUR', 'op-12345678', 'Ticket refund' );

		$this->assertSame( 'refund_response_unreadable', $error->get_error_code() );
		$this->assertSame( MollieRefunds::UNCERTAIN, $error->get_error_data()['outcome'] );
	}

	/** Find returns the refund carrying the operation, in the payment's mode. */
	public function test_find_matches_operation_identifier() {
		$mollie = MollieApiClient::fake(
			array(
				GetPaginatedPaymentRefundsRequest::class => $this->refund_list(
					array(
						$this->refund( 're_other', 'refunded', 'op-other-0001' ),
						$this->refund( 're_none', 'refunded', null ),
						$this->refund( 're_mine', 'processing', 'op-12345678' ),
					)
				),
			)
		);

		$refund = ( new MollieRefunds( $mollie ) )->find( 'tr_orig', true, 'op-12345678' );

		$this->assertSame( 're_mine', $refund['id'] );
		$this->assertSame( 'processing', $refund['status'] );
		$this->assertTrue( $this->sent_request( $mollie, GetPaginatedPaymentRefundsRequest::class )->getTestmode() );
	}

	/** Find follows the next page before concluding there is none. */
	public function test_find_follows_next_page() {
		$mollie = MollieApiClient::fake(
			array(
				GetPaginatedPaymentRefundsRequest::class => $this->refund_list(
					array( $this->refund( 're_other', 'refunded', 'op-other-0001' ) ),
					'https://api.mollie.com/v2/payments/tr_orig/refunds?from=re_next&limit=50&testmode=true'
				),
				DynamicGetRequest::class                 => $this->refund_list( array( $this->refund( 're_mine', 'refunded', 'op-12345678' ) ) ),
			)
		);

		$refund = ( new MollieRefunds( $mollie ) )->find( 'tr_orig', true, 'op-12345678' );

		$this->assertSame( 're_mine', $refund['id'] );
	}

	/** No matching refund on a fully read list: none exists. */
	public function test_find_returns_null_when_absent() {
		$mollie = MollieApiClient::fake(
			array( GetPaginatedPaymentRefundsRequest::class => $this->refund_list( array( $this->refund( 're_other', 'refunded', 'op-other-0001' ) ) ) )
		);

		$this->assertNull( ( new MollieRefunds( $mollie ) )->find( 'tr_orig', true, 'op-12345678' ) );
	}

	/** A list that can't be read proves nothing: uncertain, even on a 4xx. */
	public function test_find_read_failure_is_an_error() {
		$mollie = MollieApiClient::fake(
			array( GetPaginatedPaymentRefundsRequest::class => MockResponse::error( 503, 'Service Unavailable', 'Try later' ) )
		);

		$error = ( new MollieRefunds( $mollie ) )->find( 'tr_orig', true, 'op-12345678' );

		$this->assertInstanceOf( \WP_Error::class, $error );
		$this->assertSame( 'refund_lookup_failed', $error->get_error_code() );
		$this->assertSame( MollieRefunds::UNCERTAIN, $error->get_error_data()['outcome'] );
	}

	/** Reading one refund uses the payment's mode. */
	public function test_get_reads_refund_in_payment_mode() {
		$mollie = MollieApiClient::fake(
			array( GetPaymentRefundRequest::class => new MockResponse( $this->refund( 're_mine', 'refunded', 'op-12345678', 'live' ) ) )
		);

		$refund = ( new MollieRefunds( $mollie ) )->get( 'tr_orig', false, 're_mine' );

		$this->assertSame( 'refunded', $refund['status'] );
		$this->assertSame( 'live', $refund['mode'] );
		$this->assertFalse( $this->sent_request( $mollie, GetPaymentRefundRequest::class )->getTestmode() );
	}

	/** The original payment passes when mode, profile, currency and remaining amount fit. */
	public function test_check_payment_accepts_matching_payment() {
		$mollie = MollieApiClient::fake( array( GetPaymentRequest::class => $this->payment() ) );

		$this->assertTrue( ( new MollieRefunds( $mollie ) )->check_payment( 'tr_orig', true, 'pfl_connected', '15.00', 'EUR' ) );
		$this->assertTrue( $this->sent_request( $mollie, GetPaymentRequest::class )->getTestmode() );
	}

	/**
	 * Each mismatch refuses before anything is created.
	 *
	 * @return array
	 */
	public static function mismatches(): array {
		return array(
			'mode'      => array( array( 'mode' => 'live' ), 'refund_mode_mismatch' ),
			'account'   => array( array( 'profileId' => 'pfl_other' ), 'refund_account_mismatch' ),
			'not paid'  => array( array( 'status' => 'open' ), 'refund_payment_not_paid' ),
			'currency'  => array(
				array(
					'amount' => array(
						'value'    => '30.00',
						'currency' => 'USD',
					),
				),
				'refund_currency_mismatch',
			),
			'remaining' => array(
				array(
					'amountRemaining' => array(
						'value'    => '10.00',
						'currency' => 'EUR',
					),
				),
				'refund_exceeds_remaining',
			),
		);
	}

	/**
	 * A payment that doesn't fit is refused as not created.
	 *
	 * @param array  $overrides Payment fields.
	 * @param string $code      Expected error code.
	 */
	#[DataProvider( 'mismatches' )]
	public function test_check_payment_refuses_mismatch( array $overrides, string $code ) {
		$mollie = MollieApiClient::fake( array( GetPaymentRequest::class => $this->payment( $overrides ) ) );

		$error = ( new MollieRefunds( $mollie ) )->check_payment( 'tr_orig', true, 'pfl_connected', '15.00', 'EUR' );

		$this->assertInstanceOf( \WP_Error::class, $error );
		$this->assertSame( $code, $error->get_error_code() );
		$this->assertSame( MollieRefunds::NOT_CREATED, $error->get_error_data()['outcome'] );
	}

	/** Terminal statuses are the final ones Mollie documents. */
	public function test_terminal_statuses() {
		foreach ( array( 'refunded', 'failed', 'canceled' ) as $status ) {
			$this->assertTrue( MollieRefunds::is_terminal( $status ) );
		}
		foreach ( array( 'queued', 'pending', 'processing' ) as $status ) {
			$this->assertFalse( MollieRefunds::is_terminal( $status ) );
		}
	}
}
