<?php
/**
 * Transaction provider mode tests.
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Tests\Models;

use FairPaymentsConnector\Models\Transaction;
use PHPUnit\Framework\TestCase;

/**
 * The mode Mollie reports for a payment is stored with it (#2705), so a
 * later change of the site setting never relabels it.
 */
class TransactionProviderModeTest extends TestCase {

	/**
	 * The suite's $wpdb double.
	 *
	 * @var object|null
	 */
	private $previous_wpdb;

	/**
	 * Install a $wpdb double that records writes.
	 */
	protected function setUp(): void {
		$this->previous_wpdb = $GLOBALS['wpdb'] ?? null;
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- unit test installs a $wpdb double.
		$GLOBALS['wpdb'] = new class() {
			/**
			 * Table prefix.
			 *
			 * @var string
			 */
			public $prefix = 'wp_';

			/**
			 * Recorded updates.
			 *
			 * @var array[]
			 */
			public $updates = array();

			/**
			 * Recorded queries.
			 *
			 * @var string[]
			 */
			public $queries = array();

			/**
			 * Record an update.
			 *
			 * @param string $table   Table.
			 * @param array  $data    Data.
			 * @param array  $where   Where.
			 * @param array  $formats Formats.
			 * @return int
			 */
			public function update( $table, $data, $where, $formats = array() ) {
				$this->updates[] = compact( 'table', 'data', 'where', 'formats' );
				return 1;
			}

			/**
			 * Interpolate a prepared query.
			 *
			 * @param string $query Query.
			 * @param mixed  ...$args Arguments.
			 * @return string
			 */
			public function prepare( $query, ...$args ) {
				return vsprintf( str_replace( array( '%i', '%s', '%d' ), array( '`%s`', "'%s'", '%d' ), $query ), $args );
			}

			/**
			 * Record a query.
			 *
			 * @param string $query Query.
			 * @return int
			 */
			public function query( $query ) {
				$this->queries[] = $query;
				return 1;
			}
		};
	}

	/**
	 * Restore the suite's $wpdb double.
	 */
	protected function tearDown(): void {
		$GLOBALS['wpdb'] = $this->previous_wpdb; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- restores the suite's $wpdb double.
	}

	/** Initiating stores Mollie's mode and keeps testmode in step with it. */
	public function test_initiation_stores_the_reported_mode() {
		$this->assertTrue( Transaction::mark_payment_initiated( 7, 'tr_x', 'https://example.com/pay', 'test' ) );

		$update = $GLOBALS['wpdb']->updates[0];
		$this->assertSame( 'test', $update['data']['provider_mode'] );
		$this->assertSame( 1, $update['data']['testmode'] );
		$this->assertCount( count( $update['data'] ), $update['formats'] );
		$this->assertSame( array( 'id' => 7 ), $update['where'] );
	}

	/** Without a reported mode nothing about the mode is written. */
	public function test_initiation_without_a_mode_leaves_it_alone() {
		Transaction::mark_payment_initiated( 7, 'tr_x', 'https://example.com/pay' );
		Transaction::mark_payment_initiated( 8, 'tr_y', 'https://example.com/pay', 'sandbox' );

		foreach ( $GLOBALS['wpdb']->updates as $update ) {
			$this->assertArrayNotHasKey( 'provider_mode', $update['data'] );
			$this->assertArrayNotHasKey( 'testmode', $update['data'] );
		}
	}

	/** A status sync fills a missing mode only, never overwriting one. */
	public function test_sync_records_a_missing_mode_only() {
		$this->assertTrue( Transaction::record_provider_mode( 9, 'live' ) );
		$this->assertStringContainsString( "SET provider_mode = 'live', testmode = 0 WHERE id = 9 AND provider_mode IS NULL", $GLOBALS['wpdb']->queries[0] );

		$this->assertFalse( Transaction::record_provider_mode( 9, null ) );
		$this->assertFalse( Transaction::record_provider_mode( 0, 'test' ) );
		$this->assertCount( 1, $GLOBALS['wpdb']->queries );
	}
}
