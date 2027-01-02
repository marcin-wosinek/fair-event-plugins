<?php
/**
 * $wpdb fake for the payment attempt tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Shared;

/**
 * One transaction row, a lock, and the attempt keys written.
 */
class PaymentAttemptFakeWpdb {

	/**
	 * Table prefix.
	 *
	 * @var string
	 */
	public $prefix = 'wp_';

	/**
	 * Attempt keys stored, in order.
	 *
	 * @var string[]
	 */
	public $keys = array();

	/**
	 * Locks taken.
	 *
	 * @var int
	 */
	public $locked = 0;

	/**
	 * Locks released.
	 *
	 * @var int
	 */
	public $released = 0;

	/**
	 * The transaction.
	 *
	 * @var object
	 */
	private $row;

	/**
	 * Results: `lock` and `writes`.
	 *
	 * @var array
	 */
	private $results;

	/**
	 * Set up.
	 *
	 * @param object $row     Transaction row.
	 * @param array  $results `lock` (GET_LOCK's result) and `writes` (rows per write).
	 */
	public function __construct( $row, array $results ) {
		$this->row     = $row;
		$this->results = $results + array(
			'lock'   => 1,
			'writes' => 1,
		);
	}

	/**
	 * Keep the query and its arguments.
	 *
	 * @param string $query   Query.
	 * @param mixed  ...$args Arguments.
	 * @return array
	 */
	public function prepare( $query, ...$args ) {
		return array( $query, $args );
	}

	/**
	 * The transaction.
	 *
	 * @return object
	 */
	public function get_row() {
		return $this->row;
	}

	/**
	 * Locks.
	 *
	 * @param array $prepared Prepared query.
	 * @return int|null
	 */
	public function get_var( $prepared ) {
		if ( false !== strpos( $prepared[0], 'GET_LOCK' ) ) {
			$this->locked += $this->results['lock'];
			return $this->results['lock'];
		}
		if ( false !== strpos( $prepared[0], 'RELEASE_LOCK' ) ) {
			++$this->released;
		}
		return null;
	}

	/**
	 * Writes.
	 *
	 * @param array $prepared Prepared query.
	 * @return int
	 */
	public function query( $prepared ) {
		if ( $this->results['writes'] && false !== strpos( $prepared[0], 'SET provider_attempt_key' ) ) {
			$this->keys[] = $prepared[1][1];
		}
		return $this->results['writes'];
	}
}
