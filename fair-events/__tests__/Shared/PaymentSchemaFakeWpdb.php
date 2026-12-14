<?php
/**
 * Stateful $wpdb fake for the shared payment schema tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Shared;

/**
 * A stateful $wpdb fake: tables with columns and rows, the options table
 * read through $GLOBALS['_fair_test_options'], an advisory lock, and
 * failures injected by query fragment.
 */
class PaymentSchemaFakeWpdb {

	/**
	 * Table prefix.
	 *
	 * @var string
	 */
	public $prefix = 'wp_';

	/**
	 * Options table name.
	 *
	 * @var string
	 */
	public $options = 'wp_options';

	/**
	 * Tables: name => array( 'columns' => string[], 'rows' => array[] ).
	 *
	 * @var array
	 */
	public $tables = array();

	/**
	 * Result of GET_LOCK.
	 *
	 * @var int
	 */
	public $lock_result = 1;

	/**
	 * Lock calls, in order.
	 *
	 * @var string[]
	 */
	public $lock_calls = array();

	/**
	 * Query fragments that fail, once each.
	 *
	 * @var string[]
	 */
	public $fail_on = array();

	/**
	 * Write queries run, for assertions.
	 *
	 * @var string[]
	 */
	public $writes = array();

	/**
	 * Number of CREATE TABLE statements applied.
	 *
	 * @var int
	 */
	public $creates = 0;

	/**
	 * Option values written by another request, newer than this request's cache.
	 *
	 * @var array<string, string>
	 */
	public $db_options = array();

	/**
	 * Substitute arguments, quoting nothing; enough for these tests.
	 *
	 * @param string $query   Query.
	 * @param mixed  ...$args Arguments.
	 * @return array Query and arguments.
	 */
	public function prepare( $query, ...$args ) {
		return array(
			'query' => $query,
			'args'  => $args,
		);
	}

	/**
	 * Pass-through.
	 *
	 * @param string $text Text.
	 * @return string
	 */
	public function esc_like( $text ) {
		return $text;
	}

	/**
	 * Charset clause.
	 *
	 * @return string
	 */
	public function get_charset_collate() {
		return '';
	}

	/**
	 * Answer SHOW TABLES, option reads and locks.
	 *
	 * @param array $prepared Prepared query.
	 * @return mixed
	 */
	public function get_var( $prepared ) {
		$query = $prepared['query'];
		$args  = $prepared['args'];

		if ( 0 === strpos( $query, 'SHOW TABLES LIKE' ) ) {
			return isset( $this->tables[ $args[0] ] ) ? $args[0] : null;
		}
		if ( false !== strpos( $query, 'option_value' ) ) {
			$options = array_merge( $GLOBALS['_fair_test_options'] ?? array(), $this->db_options );
			return array_key_exists( $args[1], $options ) ? (string) $options[ $args[1] ] : null;
		}
		if ( 0 === strpos( $query, 'SELECT GET_LOCK' ) ) {
			$this->lock_calls[] = 'get';
			return $this->lock_result;
		}
		if ( 0 === strpos( $query, 'SELECT RELEASE_LOCK' ) ) {
			$this->lock_calls[] = 'release';
			return 1;
		}
		return null;
	}

	/**
	 * Answer SHOW COLUMNS and row selections.
	 *
	 * @param array $prepared Prepared query.
	 * @return array
	 */
	public function get_col( $prepared ) {
		$query = $prepared['query'];
		$table = $prepared['args'][0];
		if ( ! isset( $this->tables[ $table ] ) ) {
			return array();
		}
		if ( 0 === strpos( $query, 'SHOW COLUMNS FROM' ) ) {
			return $this->tables[ $table ]['columns'];
		}
		if ( false !== strpos( $query, 'access_token IS NULL' ) ) {
			$ids = array();
			foreach ( $this->tables[ $table ]['rows'] as $row ) {
				if ( null === ( $row['access_token'] ?? null ) ) {
					$ids[] = $row['id'];
				}
			}
			return $ids;
		}
		return array();
	}

	/**
	 * Answer column and index checks; no metadata rows.
	 *
	 * @param array $prepared Prepared query.
	 * @return array
	 */
	public function get_results( $prepared ) {
		$query = $prepared['query'];
		$args  = $prepared['args'];
		if ( 0 === strpos( $query, 'SHOW COLUMNS FROM %i LIKE' ) ) {
			return isset( $this->tables[ $args[0] ] ) && in_array( $args[1], $this->tables[ $args[0] ]['columns'], true ) ? array( (object) array( 'Field' => $args[1] ) ) : array();
		}
		if ( 0 === strpos( $query, 'SHOW INDEX' ) ) {
			return array( (object) array( 'Key_name' => $args[1] ) );
		}
		return array();
	}

	/**
	 * Run a write, failing it when a fragment matches.
	 *
	 * @param array $prepared Prepared query.
	 * @return int|false
	 */
	public function query( $prepared ) {
		$query = $prepared['query'];
		foreach ( $this->fail_on as $i => $fragment ) {
			if ( false !== strpos( $query, $fragment ) ) {
				unset( $this->fail_on[ $i ] );
				return false;
			}
		}
		$this->writes[] = $query;

		if ( 0 === strpos( $query, 'UPDATE %i SET access_token' ) ) {
			list( $table, $token, $id ) = $prepared['args'];
			foreach ( $this->tables[ $table ]['rows'] as &$row ) {
				if ( $row['id'] === $id && null === ( $row['access_token'] ?? null ) ) {
					$row['access_token'] = $token;
				}
			}
			unset( $row );
		}
		return 1;
	}

	/**
	 * Unused row update.
	 *
	 * @return int
	 */
	public function update() {
		return 1;
	}

	/**
	 * Apply a CREATE TABLE statement as dbDelta() would (called by the fixture dbDelta()).
	 *
	 * @param string $sql Statement.
	 * @return void
	 */
	public function db_delta( $sql ) {
		++$this->creates;
		preg_match( '/CREATE TABLE (\S+) \(/', $sql, $match );
		$table = $match[1];
		if ( ! isset( $this->tables[ $table ] ) ) {
			$this->tables[ $table ] = array(
				'columns' => array(),
				'rows'    => array(),
			);
		}
		foreach ( preg_split( '/\n/', $sql ) as $line ) {
			if ( preg_match( '/^\s*([a-z_]+) (bigint|varchar|decimal|datetime|tinyint|text|longtext|char|int)/', $line, $col ) && ! in_array( $col[1], $this->tables[ $table ]['columns'], true ) ) {
				$this->tables[ $table ]['columns'][] = $col[1];
			}
		}
	}
}
