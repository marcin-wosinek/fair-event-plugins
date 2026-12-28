<?php
/**
 * Legacy poll record cleanup tests.
 *
 * @package FairAudience
 */

namespace FairAudience\Tests\Database;

// The cleanup needs a small table-tracking wpdb double in the same file and
// swaps the WordPress database global for the duration of each test.
// phpcs:disable Generic.Files.OneObjectStructurePerFile.MultipleFound
// phpcs:disable WordPress.WP.GlobalVariablesOverride.Prohibited

use FairAudience\Database\LegacyPollRecords;
use PHPUnit\Framework\TestCase;

/**
 * Holds participant IDs per existing table and can fail chosen deletes.
 */
class Legacy_Poll_WPDB {
	/**
	 * WordPress table prefix.
	 *
	 * @var string
	 */
	public $prefix = 'wp_';

	/**
	 * Participant ID of each row, keyed by full table name.
	 *
	 * @var array<string, int[]>
	 */
	public $tables = array();

	/**
	 * Table whose deletes fail.
	 *
	 * @var string
	 */
	public $failing = '';

	/**
	 * Capture a prepared query.
	 *
	 * @param string $query   Query template.
	 * @param mixed  ...$args Query arguments.
	 * @return array Prepared query capture.
	 */
	public function prepare( $query, ...$args ) {
		return array(
			'query' => $query,
			'args'  => $args,
		);
	}

	/**
	 * Escape LIKE wildcards.
	 *
	 * @param string $text Text.
	 * @return string Escaped text.
	 */
	public function esc_like( $text ) {
		return addcslashes( $text, '_%\\' );
	}

	/**
	 * Answer SHOW TABLES LIKE.
	 *
	 * @param array $prepared Prepared query capture.
	 * @return string|null Table name when it exists.
	 */
	public function get_var( $prepared ) {
		$table = stripslashes( $prepared['args'][0] );
		return isset( $this->tables[ $table ] ) ? $table : null;
	}

	/**
	 * Run a DELETE by participant.
	 *
	 * @param array $prepared Prepared query capture.
	 * @return int|false Deleted rows, or false on failure or a missing table.
	 */
	public function query( $prepared ) {
		list( $table, $participant_id ) = $prepared['args'];
		if ( $table === $this->failing || ! isset( $this->tables[ $table ] ) ) {
			return false;
		}
		$before                 = count( $this->tables[ $table ] );
		$this->tables[ $table ] = array_values( array_diff( $this->tables[ $table ], array( $participant_id ) ) );
		return $before - count( $this->tables[ $table ] );
	}
}

/**
 * Covers erasing one person from the retired poll tables (#2939).
 */
class LegacyPollRecordsTest extends TestCase {

	const KEYS      = 'wp_fair_audience_poll_access_keys';
	const RESPONSES = 'wp_fair_audience_poll_responses';

	/**
	 * Database double used by the test.
	 *
	 * @var Legacy_Poll_WPDB
	 */
	private $db;

	/**
	 * Seed both tables with two people.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		parent::setUp();
		$this->db         = new Legacy_Poll_WPDB();
		$this->db->tables = array(
			self::KEYS      => array( 7, 8 ),
			self::RESPONSES => array( 7, 7, 8 ),
		);
		$GLOBALS['wpdb']  = $this->db;
	}

	/**
	 * Remove the double after each test.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['wpdb'] );
		parent::tearDown();
	}

	/**
	 * Only the given person's keys and responses go.
	 *
	 * @return void
	 */
	public function test_deletes_only_the_given_participant() {
		$this->assertTrue( LegacyPollRecords::delete_by_participant( 7 ) );
		$this->assertSame(
			array(
				self::KEYS      => array( 8 ),
				self::RESPONSES => array( 8 ),
			),
			$this->db->tables
		);
	}

	/**
	 * One missing table does not keep the other from being cleaned.
	 *
	 * @return void
	 */
	public function test_each_table_is_checked_on_its_own() {
		unset( $this->db->tables[ self::KEYS ] );

		$this->assertTrue( LegacyPollRecords::delete_by_participant( 7 ) );
		$this->assertSame( array( self::RESPONSES => array( 8 ) ), $this->db->tables );
	}

	/**
	 * A site that never had polls has nothing to clean.
	 *
	 * @return void
	 */
	public function test_missing_tables_are_a_no_op() {
		$this->db->tables = array();

		$this->assertTrue( LegacyPollRecords::delete_by_participant( 7 ) );
	}

	/**
	 * A failed delete is reported and the other table is still cleaned.
	 *
	 * @return void
	 */
	public function test_failure_is_reported_and_the_rest_still_runs() {
		$this->db->failing = self::KEYS;

		$this->assertFalse( LegacyPollRecords::delete_by_participant( 7 ) );
		$this->assertSame( array( 8 ), $this->db->tables[ self::RESPONSES ] );
	}
}
