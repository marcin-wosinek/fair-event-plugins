<?php
/**
 * Payment attempt tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Shared;

use FairEventsShared\Payments\PaymentAttempt;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/PaymentAttemptFakeWpdb.php';

/**
 * Which payment at Mollie belongs to a transaction, when a search settles
 * it, and what a failed request leaves behind (#3071).
 */
class PaymentAttemptTest extends TestCase {

	const CREATED = 1800000000;

	/**
	 * The previous $wpdb.
	 *
	 * @var mixed
	 */
	private $original_wpdb;

	/**
	 * The site's address.
	 */
	protected function setUp(): void {
		$this->original_wpdb           = $GLOBALS['wpdb'] ?? null;
		$GLOBALS['_fair_test_options'] = array( 'home' => 'https://Example.test/' );
	}

	/**
	 * Restore globals.
	 */
	protected function tearDown(): void {
		$GLOBALS['wpdb']               = $this->original_wpdb; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- restoring the test-only fake.
		$GLOBALS['_fair_test_options'] = array();
	}

	/**
	 * The transaction the tests look for.
	 *
	 * @param array $changes Columns to change.
	 * @return object
	 */
	private static function transaction( array $changes = array() ) {
		return (object) array_merge(
			array(
				'id'                   => 7,
				'access_token'         => 'token-7',
				'testmode'             => 1,
				'created_at_unix'      => self::CREATED,
				'status'               => 'draft',
				'mollie_payment_id'    => '',
				'payment_initiated_at' => null,
				'provider_attempt_key' => '',
			),
			$changes
		);
	}

	/**
	 * What its payment looks like at Mollie.
	 *
	 * @return array
	 */
	private static function expected() {
		return PaymentAttempt::expected(
			self::transaction(),
			array(
				'amount'   => 20,
				'currency' => 'EUR',
			)
		);
	}

	/**
	 * A payment as Mollie lists it.
	 *
	 * @param array $changes Fields to change.
	 * @return array
	 */
	private static function payment( array $changes = array() ) {
		return array_merge(
			array(
				'id'          => 'tr_7',
				'status'      => 'open',
				'mode'        => 'test',
				'amount'      => array(
					'value'    => '20.00',
					'currency' => 'EUR',
				),
				'metadata'    => array(
					'transaction_id' => 7,
					'attempt_ref'    => PaymentAttempt::reference( self::transaction() ),
				),
				'redirectUrl' => 'https://example.test/event/?transaction_id=7&token=token-7',
				'createdAt'   => gmdate( 'c', self::CREATED + 5 ),
				'_links'      => array( 'checkout' => array( 'href' => 'https://pay.example.test/tr_7' ) ),
			),
			$changes
		);
	}

	/**
	 * A page of Mollie's payment list.
	 *
	 * @param array[]     $payments Payments.
	 * @param string|null $next     Cursor of the next page.
	 * @return object
	 */
	private static function page( array $payments, $next = null ) {
		return json_decode(
			wp_json_encode(
				array(
					'_embedded' => array( 'payments' => $payments ),
					'_links'    => array( 'next' => $next ? array( 'href' => 'https://api.mollie.com/v2/payments?limit=250&from=' . $next ) : null ),
				)
			)
		);
	}

	/**
	 * Search the given pages.
	 *
	 * @param array         $pages Pages, in order.
	 * @param callable|null $clock Clock.
	 * @return array Result, and the cursors asked for.
	 */
	private static function search( array $pages, $clock = null ) {
		$asked  = array();
		$result = PaymentAttempt::find(
			self::expected(),
			static function ( $from ) use ( &$asked, &$pages ) {
				$asked[] = $from;
				return array_shift( $pages );
			},
			$clock
		);
		return array( $result, $asked );
	}

	/**
	 * Payments and what the search makes of them.
	 *
	 * @return array<string, array{array, string|null, string}>
	 */
	public static function payments() {
		$legacy = array( 'metadata' => array( 'transaction_id' => 7 ) );

		return array(
			'its own'                           => array( array(), 'tr_7', '' ),
			'another site, same transaction ID' => array(
				array(
					'metadata' => array(
						'transaction_id' => 7,
						'attempt_ref'    => str_repeat( 'f', 64 ),
					),
				),
				null,
				'',
			),
			'another transaction'               => array( array( 'metadata' => array( 'transaction_id' => 8 ) ), null, '' ),
			'no metadata'                       => array( array( 'metadata' => null ), null, '' ),
			'other mode'                        => array( array( 'mode' => 'live' ), null, 'payment_mismatch' ),
			'other amount'                      => array(
				array(
					'amount' => array(
						'value'    => '19.99',
						'currency' => 'EUR',
					),
				),
				null,
				'payment_mismatch',
			),
			'other currency'                    => array(
				array(
					'amount' => array(
						'value'    => '20.00',
						'currency' => 'USD',
					),
				),
				null,
				'payment_mismatch',
			),
			'older version, returns here'       => array( $legacy, 'tr_7', '' ),
			'older version, other site'         => array( $legacy + array( 'redirectUrl' => 'https://copy.test/event/?token=token-7' ), null, 'payment_mismatch' ),
			'older version, other token'        => array( $legacy + array( 'redirectUrl' => 'https://example.test/event/?token=other' ), null, 'payment_mismatch' ),
			'older version, no token'           => array( $legacy + array( 'redirectUrl' => 'https://example.test/event/' ), null, 'payment_mismatch' ),
		);
	}

	/**
	 * Only the transaction's own payment, on its own terms, is taken over.
	 *
	 * @param array       $changes Payment fields to change.
	 * @param string|null $id      Payment found.
	 * @param string      $reason  Why nothing is certain.
	 */
	#[DataProvider( 'payments' )]
	public function test_only_its_own_payment_is_found( array $changes, $id, $reason ) {
		list( $result ) = self::search( array( self::page( array( self::payment( $changes ) ) ) ) );

		$this->assertSame( $id, $result['payment']['id'] ?? null );
		$this->assertSame( $reason, $result['reason'] );
	}

	/**
	 * Switching to HTTPS keeps the reference; another address, transaction
	 * or token changes it.
	 */
	public function test_the_reference_identifies_site_transaction_and_token() {
		$reference = PaymentAttempt::reference( self::transaction() );

		$GLOBALS['_fair_test_options']['home'] = 'http://example.test';
		$this->assertSame( $reference, PaymentAttempt::reference( self::transaction() ) );
		$this->assertNotSame( $reference, PaymentAttempt::reference( self::transaction( array( 'id' => 8 ) ) ) );
		$this->assertNotSame( $reference, PaymentAttempt::reference( self::transaction( array( 'access_token' => 'x' ) ) ) );
		$GLOBALS['_fair_test_options']['home'] = 'https://example.test/copy';
		$this->assertNotSame( $reference, PaymentAttempt::reference( self::transaction() ) );
	}

	/**
	 * Pages are followed until payments older than the transaction.
	 */
	public function test_the_search_stops_before_the_transaction() {
		$other = array( 'metadata' => null );
		$old   = $other + array( 'createdAt' => gmdate( 'c', self::CREATED - PaymentAttempt::CLOCK_MARGIN - 1 ) );

		list( $result, $asked ) = self::search(
			array(
				self::page( array( self::payment( $other ) ), 'tr_b' ),
				self::page( array( self::payment( $old ) ), 'tr_c' ),
			)
		);

		$this->assertSame( array( null, 'tr_b' ), $asked );
		$this->assertSame(
			array(
				'payment' => null,
				'reason'  => '',
			),
			$result
		);
	}

	/**
	 * Two payments for one transaction are for a person to sort out.
	 */
	public function test_several_payments_settle_nothing() {
		list( $result ) = self::search( array( self::page( array( self::payment(), self::payment( array( 'id' => 'tr_8' ) ) ) ) ) );

		$this->assertNull( $result['payment'] );
		$this->assertSame( 'several_payments', $result['reason'] );
	}

	/**
	 * A search that isn't finished settles nothing, even with a match.
	 */
	public function test_an_unfinished_search_settles_nothing() {
		$pages = array();
		for ( $i = 1; $i <= PaymentAttempt::MAX_PAGES + 1; $i++ ) {
			$pages[] = self::page( array( self::payment( 1 === $i ? array() : array( 'metadata' => null ) ) ), 'tr_' . $i );
		}
		list( $result, $asked ) = self::search( $pages );
		$this->assertCount( PaymentAttempt::MAX_PAGES, $asked );
		$this->assertSame( 'lookup_page_limit', $result['reason'] );

		$now                    = 0;
		list( $result, $asked ) = self::search(
			$pages,
			static function () use ( &$now ) {
				$now += 4;
				return $now;
			}
		);
		$this->assertLessThan( PaymentAttempt::MAX_PAGES, count( $asked ) );
		$this->assertSame( 'lookup_time_limit', $result['reason'] );
	}

	/**
	 * Answers that can't be read completely.
	 *
	 * @return array<string, array{array}>
	 */
	public static function unreadable() {
		return array(
			'no answer'         => array( array( null ) ),
			'not a list'        => array( array( (object) array( 'status' => 500 ) ) ),
			'no creation time'  => array( array( self::page( array( array( 'createdAt' => null ) + self::payment() ) ) ) ),
			'unusable next'     => array( array( self::page( array(), 'bad cursor' ) ) ),
			'next goes nowhere' => array( array( self::page( array(), 'tr_b' ), self::page( array(), 'tr_b' ) ) ),
		);
	}

	/**
	 * An incomplete list never reads as "no payment".
	 *
	 * @param array $pages Pages.
	 */
	#[DataProvider( 'unreadable' )]
	public function test_an_unreadable_list_settles_nothing( array $pages ) {
		$this->assertSame( 'lookup_failed', self::search( $pages )[0]['reason'] );
	}

	/**
	 * Only a clear refusal says that nothing was created.
	 */
	public function test_which_answers_are_refusals() {
		foreach ( array( 400, 401, 403, 404, 422 ) as $status ) {
			$this->assertTrue( PaymentAttempt::is_refusal( $status ), (string) $status );
		}
		foreach ( array( 0, 200, 408, 409, 429, 500, 503 ) as $status ) {
			$this->assertFalse( PaymentAttempt::is_refusal( $status ), (string) $status );
		}
	}

	/**
	 * Run start() on a stored transaction.
	 *
	 * @param array $columns Transaction columns to change.
	 * @param array $answer  What creating a payment returns.
	 * @param array $failing Results: `lock` (GET_LOCK) and `writes` (rows per write).
	 * @return array Outcome, keys stored, keys sent to Mollie, and lookups.
	 */
	private function start( array $columns, array $answer, array $failing = array() ) {
		$wpdb            = new PaymentAttemptFakeWpdb( self::transaction( $columns ), $failing );
		$GLOBALS['wpdb'] = $wpdb; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake.
		$sent            = array();
		$lookups         = 0;

		$attempt = PaymentAttempt::start(
			7,
			array(
				'amount'   => 20,
				'currency' => 'EUR',
			),
			static function () use ( &$lookups ) {
				++$lookups;
				return self::page( array() );
			},
			static function ( $key ) use ( &$sent, $answer ) {
				$sent[] = $key;
				return $answer;
			}
		);

		$this->assertSame( $wpdb->locked, $wpdb->released );
		return array( $attempt, $wpdb->keys, $sent, $lookups );
	}

	/**
	 * A refusal of a new key forgets it; anything else keeps it, and a
	 * refusal of a reused key proves nothing.
	 */
	public function test_which_failures_forget_the_key() {
		$refused = array(
			'payment' => null,
			'refused' => true,
		);

		list( $attempt, $keys, $sent, $lookups ) = $this->start( array(), $refused );
		$this->assertSame( PaymentAttempt::FAILED, $attempt['outcome'] );
		$this->assertSame( array( $sent[0], '' ), $keys );
		$this->assertSame( 0, $lookups );

		list( , $keys, $sent ) = $this->start( array(), array( 'refused' => false ) + $refused );
		$this->assertSame( $sent, $keys );

		list( , $keys, $sent, $lookups ) = $this->start( array( 'provider_attempt_key' => 'key-1' ), $refused );
		$this->assertSame( array(), $keys );
		$this->assertSame( array( 'key-1' ), $sent );
		$this->assertSame( 1, $lookups );

		list( , $keys, $sent, $lookups ) = $this->start( array( 'provider_attempt_key' => 'unknown' ), $refused );
		$this->assertSame( array( $sent[0], '' ), $keys );
		$this->assertSame( 1, $lookups );
	}

	/**
	 * Mollie is asked only by the request holding the lock, after the key
	 * was stored, and only for a transaction without a payment.
	 */
	public function test_mollie_is_not_asked_without_a_stored_key() {
		list( $attempt, , $sent ) = $this->start( array(), array(), array( 'lock' => 0 ) );
		$this->assertSame( 'attempt_busy', $attempt['reason'] );
		$this->assertSame( array(), $sent );

		list( $attempt, , $sent ) = $this->start( array(), array(), array( 'writes' => 0 ) );
		$this->assertSame( 'attempt_not_stored', $attempt['reason'] );
		$this->assertSame( array(), $sent );

		list( $attempt, , $sent ) = $this->start( array( 'mollie_payment_id' => 'tr_1' ), array() );
		$this->assertSame( PaymentAttempt::ALREADY_STARTED, $attempt['outcome'] );
		$this->assertSame( array(), $sent );
	}
}
