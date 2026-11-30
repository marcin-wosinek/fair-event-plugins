<?php
/**
 * RefundAPI tests: the checks made before Mollie is contacted (#2469).
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Tests\API;

use FairPaymentsConnector\API\RefundAPI;
use FairPaymentsConnector\Payment\MollieRefunds;
use PHPUnit\Framework\TestCase;
use PHPUnit\Framework\Attributes\DataProvider;

/**
 * A refund is refused without contacting Mollie when the transaction, the
 * connection or the request can't support it, and every refusal says no
 * refund was created.
 */
class RefundAPITest extends TestCase {

	/**
	 * The suite's $wpdb double, restored after each test.
	 *
	 * @var object|null
	 */
	private $previous_wpdb;

	/**
	 * Connect with both refund scopes.
	 */
	protected function setUp(): void {
		$this->previous_wpdb           = $GLOBALS['wpdb'] ?? null;
		$GLOBALS['_fair_test_options'] = array(
			'fair_payment_mollie_connected' => true,
			'fair_payment_mollie_scopes'    => array( 'payments.read', 'refunds.write', 'refunds.read' ),
		);
	}

	/**
	 * Restore the suite's $wpdb double.
	 */
	protected function tearDown(): void {
		$GLOBALS['wpdb'] = $this->previous_wpdb; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- restores the suite's $wpdb double.
	}

	/**
	 * Store the one transaction every lookup resolves to.
	 *
	 * @param array|null $overrides Columns to change, or null for no transaction.
	 * @return void
	 */
	private function transaction( $overrides = array() ) {
		$row = null === $overrides ? null : (object) array_merge(
			array(
				'id'                => 77,
				'status'            => 'paid',
				'mollie_payment_id' => 'tr_orig',
				'amount'            => '30.00',
				'currency'          => 'EUR',
				'testmode'          => 1,
			),
			$overrides
		);

		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- unit test installs a $wpdb double.
		$GLOBALS['wpdb'] = new class( $row ) {
			/**
			 * Table prefix.
			 *
			 * @var string
			 */
			public $prefix = 'wp_';

			/**
			 * Transaction row.
			 *
			 * @var object|null
			 */
			private $row;

			/**
			 * Store the row.
			 *
			 * @param object|null $row Transaction row.
			 */
			public function __construct( $row ) {
				$this->row = $row;
			}

			/**
			 * Stub of $wpdb->prepare().
			 *
			 * @param string $query Query.
			 * @return string
			 */
			public function prepare( $query ) {
				return $query;
			}

			/**
			 * Stub of $wpdb->get_row().
			 *
			 * @return object|null
			 */
			public function get_row() {
				return $this->row;
			}
		};
	}

	/**
	 * Valid refund arguments, with changes.
	 *
	 * @param array $overrides Arguments to change.
	 * @return array
	 */
	private static function args( array $overrides = array() ) {
		return array_merge(
			array(
				'amount'       => '15.00',
				'currency'     => 'EUR',
				'operation_id' => 'op-12345678',
				'description'  => 'Ticket refund',
			),
			$overrides
		);
	}

	/** A paid Mollie transaction on a connection with both scopes is available. */
	public function test_paid_transaction_with_refund_scopes_is_available() {
		$this->transaction();

		$this->assertTrue( RefundAPI::availability( 77 ) );
	}

	/**
	 * Refusals about the transaction.
	 *
	 * @return array
	 */
	public static function unavailable_transactions(): array {
		return array(
			'missing'       => array( null, 'refund_transaction_not_found' ),
			'not paid'      => array( array( 'status' => 'pending_payment' ), 'refund_transaction_not_paid' ),
			'no payment id' => array( array( 'mollie_payment_id' => '' ), 'refund_provider_reference_missing' ),
		);
	}

	/**
	 * A transaction that can't be refunded is refused with its reason.
	 *
	 * @param array|null $overrides Transaction columns.
	 * @param string     $code      Expected error code.
	 */
	#[DataProvider( 'unavailable_transactions' )]
	public function test_unavailable_transaction_is_refused( $overrides, $code ) {
		$this->transaction( $overrides );

		$this->assertSame( $code, RefundAPI::availability( 77 )->get_error_code() );

		$error = RefundAPI::create_refund( 77, self::args() );
		$this->assertSame( $code, $error->get_error_code() );
		$this->assertSame( MollieRefunds::NOT_CREATED, $error->get_error_data()['outcome'] );
	}

	/** A connection without both refund scopes names the missing ones. */
	public function test_missing_refund_scope_needs_reconnection() {
		$this->transaction();
		$GLOBALS['_fair_test_options']['fair_payment_mollie_scopes'] = array( 'payments.read', 'refunds.write' );

		$error = RefundAPI::availability( 77 );

		$this->assertSame( 'refund_scopes_missing', $error->get_error_code() );
		$this->assertSame( array( 'refunds.read' ), $error->get_error_data()['missing_scopes'] );
	}

	/** A disconnected site can't refund. */
	public function test_disconnected_site_is_refused() {
		$this->transaction();
		$GLOBALS['_fair_test_options']['fair_payment_mollie_connected'] = false;

		$this->assertSame( 'refund_connection_unavailable', RefundAPI::availability( 77 )->get_error_code() );
	}

	/**
	 * Invalid requests.
	 *
	 * @return array
	 */
	public static function invalid_requests(): array {
		return array(
			'zero amount'      => array( array( 'amount' => '0.00' ), 'refund_invalid_amount' ),
			'malformed amount' => array( array( 'amount' => '1,50' ), 'refund_invalid_amount' ),
			'too large'        => array( array( 'amount' => '30.01' ), 'refund_exceeds_transaction' ),
			'other currency'   => array( array( 'currency' => 'USD' ), 'refund_currency_mismatch' ),
			'short operation'  => array( array( 'operation_id' => 'op' ), 'refund_invalid_operation' ),
			'bad operation'    => array( array( 'operation_id' => 'op 12345678' ), 'refund_invalid_operation' ),
		);
	}

	/**
	 * An invalid request is refused before Mollie is contacted.
	 *
	 * @param array  $overrides Arguments to change.
	 * @param string $code      Expected error code.
	 */
	#[DataProvider( 'invalid_requests' )]
	public function test_invalid_request_is_refused( array $overrides, $code ) {
		$this->transaction();

		$error = RefundAPI::create_refund( 77, self::args( $overrides ) );

		$this->assertSame( $code, $error->get_error_code() );
		$this->assertSame( MollieRefunds::NOT_CREATED, $error->get_error_data()['outcome'] );
	}

	/** Looking a refund up when its payment can't be read is uncertain, never "none". */
	public function test_lookup_without_access_is_uncertain() {
		$this->transaction();
		$GLOBALS['_fair_test_options']['fair_payment_mollie_scopes'] = array( 'refunds.write' );

		$error = RefundAPI::find_refund( 77, 'op-12345678' );

		$this->assertSame( 'refund_scopes_missing', $error->get_error_code() );
		$this->assertSame( MollieRefunds::UNCERTAIN, $error->get_error_data()['outcome'] );
	}
}
