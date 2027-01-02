<?php
/**
 * Shared payment schema upgrade tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Shared;

use FairEventsShared\Payments\PaymentSchema;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/fixtures/payment-schema-stubs.php';
require_once __DIR__ . '/PaymentSchemaFakeWpdb.php';

/**
 * Covers baselines, pending steps, fresh installs, resumed upgrades,
 * partial failures and the lock.
 */
class PaymentSchemaTest extends TestCase {

	/**
	 * Columns of a transactions table at Connector v31.
	 */
	const CURRENT_COLUMNS = array( 'id', 'mollie_payment_id', 'post_id', 'event_date_id', 'user_id', 'participant_id', 'participant_link_state', 'amount', 'currency', 'application_fee', 'mollie_fee', 'status', 'payment_initiated_at', 'testmode', 'provider_mode', 'provider_attempt_key', 'description', 'redirect_url', 'webhook_url', 'checkout_url', 'metadata', 'access_token', 'created_at', 'updated_at' );

	/**
	 * The previous $wpdb.
	 *
	 * @var mixed
	 */
	private $original_wpdb;

	/**
	 * The fake.
	 *
	 * @var PaymentSchemaFakeWpdb
	 */
	private $wpdb;

	/**
	 * Start from an empty site.
	 */
	protected function setUp(): void {
		$this->original_wpdb           = $GLOBALS['wpdb'] ?? null;
		$this->wpdb                    = new PaymentSchemaFakeWpdb();
		$GLOBALS['wpdb']               = $this->wpdb; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake.
		$GLOBALS['_fair_test_options'] = array();
		$GLOBALS['_fair_test_actions'] = array();
	}

	/**
	 * Restore globals.
	 */
	protected function tearDown(): void {
		$GLOBALS['wpdb']               = $this->original_wpdb; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- restoring the test-only fake.
		$GLOBALS['_fair_test_options'] = array();
		$GLOBALS['_fair_test_actions'] = array();
	}

	/**
	 * Add an existing transactions table with rows.
	 *
	 * @param string[] $columns Columns.
	 * @param array[]  $rows    Rows.
	 * @return void
	 */
	private function seed_transactions( array $columns, array $rows = array() ) {
		$this->wpdb->tables['wp_fair_payment_transactions'] = array(
			'columns' => $columns,
			'rows'    => $rows,
		);
	}

	/**
	 * Add the other shared tables.
	 *
	 * @return void
	 */
	private function seed_side_tables() {
		foreach ( array( 'wp_fair_payment_line_items', 'wp_fair_payment_log' ) as $table ) {
			$this->wpdb->tables[ $table ] = array(
				'columns' => array( 'id' ),
				'rows'    => array(),
			);
		}
	}

	/**
	 * The shared marker.
	 *
	 * @return mixed
	 */
	private function marker() {
		return $GLOBALS['_fair_test_options'][ PaymentSchema::MARKER_OPTION ] ?? null;
	}

	/**
	 * Without a shared marker, the Connector's marker is the baseline.
	 */
	public function test_baseline_follows_the_connector_marker() {
		$this->assertSame( '25.0', PaymentSchema::baseline( '25.0', self::CURRENT_COLUMNS, true ) );
		$this->assertSame( '31.0', PaymentSchema::baseline( '31.0', self::CURRENT_COLUMNS, true ) );
	}

	/**
	 * Connector versions past the shared ones describe only its own tables.
	 */
	public function test_baseline_is_capped_at_the_shared_version() {
		$this->assertSame( PaymentSchema::VERSION, PaymentSchema::baseline( '35.0', self::CURRENT_COLUMNS, true ) );
	}

	/**
	 * Tables whose history predates any marker replay every step.
	 */
	public function test_baseline_without_any_marker_replays_every_step() {
		$this->assertSame( '1.0', PaymentSchema::baseline( null, self::CURRENT_COLUMNS, true ) );
	}

	/**
	 * A missing column lowers the baseline to just before its step.
	 */
	public function test_baseline_is_lowered_when_a_claimed_column_is_missing() {
		$columns = array_values( array_diff( self::CURRENT_COLUMNS, array( 'access_token' ) ) );
		$this->assertSame( '18.0', PaymentSchema::baseline( '31.0', $columns, true ) );
	}

	/**
	 * A missing log table lowers the baseline to before v18.
	 */
	public function test_baseline_is_lowered_when_the_log_table_is_missing() {
		$this->assertSame( '16.0', PaymentSchema::baseline( '31.0', self::CURRENT_COLUMNS, false ) );
	}

	/**
	 * Only the shared steps past a version are pending, in order.
	 */
	public function test_pending_steps_are_the_shared_steps_after_the_version() {
		$this->assertSame( array( '30.0', '31.0', '33.0', '34.0' ), PaymentSchema::pending_steps( '25.0' ) );
		$this->assertSame( array(), PaymentSchema::pending_steps( PaymentSchema::VERSION ) );
		$this->assertCount( count( PaymentSchema::STEPS ), PaymentSchema::pending_steps( '1.0' ) );
	}

	/**
	 * A site without payment tables gets the current layout and marker,
	 * the buyer email disclosure off, and no Connector marker.
	 */
	public function test_fresh_site_creates_the_current_layout() {
		$this->assertTrue( PaymentSchema::upgrade() );

		$this->assertSame( PaymentSchema::VERSION, $this->marker() );
		$this->assertSame( self::CURRENT_COLUMNS, $this->wpdb->tables['wp_fair_payment_transactions']['columns'] );
		$this->assertArrayHasKey( 'wp_fair_payment_line_items', $this->wpdb->tables );
		$this->assertArrayHasKey( 'wp_fair_payment_log', $this->wpdb->tables );
		$this->assertSame( '0', $GLOBALS['_fair_test_options'][ PaymentSchema::SHARE_TICKET_BUYER_EMAIL_OPTION ] );
		$this->assertArrayNotHasKey( PaymentSchema::LEGACY_OPTION, $GLOBALS['_fair_test_options'] );
		$this->assertSame( array(), $this->wpdb->writes );
		$this->assertSame( array( 'get', 'release' ), $this->wpdb->lock_calls );
	}

	/**
	 * A current site does nothing, not even take the lock.
	 */
	public function test_current_site_does_nothing() {
		$GLOBALS['_fair_test_options'][ PaymentSchema::MARKER_OPTION ] = PaymentSchema::VERSION;

		$this->assertTrue( PaymentSchema::upgrade() );
		$this->assertSame( array(), $this->wpdb->lock_calls );
		$this->assertSame( 0, $this->wpdb->creates );
	}

	/**
	 * A site the Connector upgraded fully needs no shared step again.
	 */
	public function test_connector_site_at_v31_skips_every_step() {
		$this->seed_transactions( self::CURRENT_COLUMNS, array( array( 'id' => 1 ) ) );
		$this->seed_side_tables();
		$GLOBALS['_fair_test_options'][ PaymentSchema::LEGACY_OPTION ] = '31.0';

		$this->assertTrue( PaymentSchema::upgrade() );

		$this->assertSame( PaymentSchema::VERSION, $this->marker() );
		$this->assertSame( array(), $this->wpdb->writes );
		$this->assertArrayNotHasKey( 'fair_payment_backfill_participant_ids', $GLOBALS['_fair_test_actions'] );
		$this->assertSame( '31.0', $GLOBALS['_fair_test_options'][ PaymentSchema::LEGACY_OPTION ] );
	}

	/**
	 * Steps the marker records are never repeated by the other plugin.
	 */
	public function test_shared_marker_wins_over_an_older_connector_marker() {
		$this->seed_transactions( self::CURRENT_COLUMNS, array( array( 'id' => 1 ) ) );
		$this->seed_side_tables();
		$GLOBALS['_fair_test_options'][ PaymentSchema::LEGACY_OPTION ] = '1.0';
		$GLOBALS['_fair_test_options'][ PaymentSchema::MARKER_OPTION ] = '22.0';

		$this->assertTrue( PaymentSchema::upgrade() );

		$this->assertSame( PaymentSchema::VERSION, $this->marker() );
		$this->assertSame( array(), $this->wpdb->writes );
		$this->assertArrayNotHasKey( 'fair_payment_backfill_participant_ids', $GLOBALS['_fair_test_actions'] );
	}

	/**
	 * An older Connector site gets the pending steps in place: the
	 * missing token is backfilled and existing tokens stay.
	 */
	public function test_older_connector_tables_are_upgraded_in_place() {
		$columns = array_values( array_diff( self::CURRENT_COLUMNS, array( 'provider_mode' ) ) );
		$this->seed_transactions(
			$columns,
			array(
				array(
					'id'           => 1,
					'access_token' => 'existing',
				),
				array(
					'id'           => 2,
					'access_token' => null,
				),
			)
		);
		$this->seed_side_tables();
		$GLOBALS['_fair_test_options'][ PaymentSchema::LEGACY_OPTION ] = '18.0';

		$this->assertTrue( PaymentSchema::upgrade() );

		$rows = $this->wpdb->tables['wp_fair_payment_transactions']['rows'];
		$this->assertSame( 'existing', $rows[0]['access_token'] );
		$this->assertNotNull( $rows[1]['access_token'] );
		$this->assertContains( 'provider_mode', $this->wpdb->tables['wp_fair_payment_transactions']['columns'] );
		$this->assertSame( PaymentSchema::VERSION, $this->marker() );
		$this->assertSame( '18.0', $GLOBALS['_fair_test_options'][ PaymentSchema::LEGACY_OPTION ] );
	}

	/**
	 * A failed step stops the run at the last step that succeeded; the
	 * retry resumes there and keeps the rows and tokens.
	 */
	public function test_partial_failure_is_retried_from_the_failed_step() {
		$this->seed_transactions(
			self::CURRENT_COLUMNS,
			array(
				array(
					'id'           => 1,
					'access_token' => 'kept',
				),
				array(
					'id'           => 2,
					'access_token' => null,
				),
			)
		);
		$this->seed_side_tables();
		$GLOBALS['_fair_test_options'][ PaymentSchema::LEGACY_OPTION ] = '15.0';
		$this->wpdb->fail_on = array( 'SET access_token' );

		$this->assertFalse( PaymentSchema::upgrade() );
		$this->assertSame( '18.0', $this->marker() );
		$this->assertSame( array( 'get', 'release' ), $this->wpdb->lock_calls );

		$this->assertTrue( PaymentSchema::upgrade() );
		$this->assertSame( PaymentSchema::VERSION, $this->marker() );
		$rows = $this->wpdb->tables['wp_fair_payment_transactions']['rows'];
		$this->assertSame( 'kept', $rows[0]['access_token'] );
		$this->assertNotNull( $rows[1]['access_token'] );
		$this->assertCount( 2, $rows );
	}

	/**
	 * The baseline is recorded before the steps, so a later Connector
	 * marker can't make a retry skip them.
	 */
	public function test_retry_ignores_a_connector_marker_that_moved_on() {
		$this->seed_transactions( self::CURRENT_COLUMNS, array( array( 'id' => 1 ) ) );
		$this->seed_side_tables();
		$GLOBALS['_fair_test_options'][ PaymentSchema::LEGACY_OPTION ] = '19.0';
		$this->wpdb->fail_on = array( 'SET access_token' );
		$this->wpdb->tables['wp_fair_payment_transactions']['rows'][0]['access_token'] = null;

		$this->assertFalse( PaymentSchema::upgrade() );
		$GLOBALS['_fair_test_options'][ PaymentSchema::LEGACY_OPTION ] = '31.0';

		$this->assertTrue( PaymentSchema::upgrade() );
		$this->assertNotNull( $this->wpdb->tables['wp_fair_payment_transactions']['rows'][0]['access_token'] );
	}

	/**
	 * A concurrent upgrade holding the lock leaves this request alone.
	 */
	public function test_busy_lock_changes_nothing() {
		$this->wpdb->lock_result = 0;

		$this->assertFalse( PaymentSchema::upgrade() );
		$this->assertSame( 0, $this->wpdb->creates );
		$this->assertNull( $this->marker() );
		$this->assertSame( array( 'get' ), $this->wpdb->lock_calls );
	}

	/**
	 * A request that waited for the lock finds the work done and stops.
	 */
	public function test_marker_written_while_waiting_is_honoured() {
		$this->seed_transactions( self::CURRENT_COLUMNS );
		$this->seed_side_tables();
		$GLOBALS['_fair_test_options'][ PaymentSchema::MARKER_OPTION ] = '22.0';
		$this->wpdb->db_options[ PaymentSchema::MARKER_OPTION ]        = PaymentSchema::VERSION;

		$this->assertTrue( PaymentSchema::upgrade() );
		$this->assertSame( 0, $this->wpdb->creates );
		$this->assertSame( array(), $this->wpdb->writes );
		$this->assertSame( PaymentSchema::VERSION, $this->marker() );
	}
}
