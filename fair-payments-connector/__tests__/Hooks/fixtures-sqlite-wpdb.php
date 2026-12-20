<?php
/**
 * $wpdb double that runs the queue's SQL on an in-memory database
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Tests\Hooks;

// phpcs:disable WordPress.DB.RestrictedClasses.mysql__PDO -- this double stands in for $wpdb.

/**
 * Minimal $wpdb over in-memory SQLite, with the two notification tables.
 *
 * The daily report's claim rules live in SQL, so its tests run that SQL
 * instead of a second implementation of the same rules.
 */
class SqliteWPDB {

	/**
	 * Table prefix.
	 *
	 * @var string
	 */
	public $prefix = 'wp_';

	/**
	 * Connection.
	 *
	 * @var \PDO
	 */
	private $pdo;

	/**
	 * Create the tables.
	 */
	public function __construct() {
		$this->pdo = new \PDO( 'sqlite::memory:', null, null, array( \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION ) );
		$this->pdo->exec(
			"CREATE TABLE wp_fair_payment_notification_queue (
				id INTEGER PRIMARY KEY, route_id TEXT, frequency TEXT, channel TEXT, destination TEXT,
				rendered_text TEXT, amount TEXT, currency TEXT, status TEXT DEFAULT 'pending', claim_token TEXT DEFAULT '',
				claimed_at TEXT, attempts INTEGER DEFAULT 0, last_error TEXT DEFAULT '', created_at TEXT, sent_at TEXT )"
		);
		$this->pdo->exec(
			"CREATE TABLE wp_fair_payment_notification_parts (
				id INTEGER PRIMARY KEY, report TEXT, channel TEXT, destination TEXT, position INTEGER, body TEXT,
				status TEXT DEFAULT 'pending', claimed_at TEXT, attempts INTEGER DEFAULT 0, last_error TEXT DEFAULT '',
				created_at TEXT, sent_at TEXT )"
		);
	}

	/**
	 * Fill %i, %s and %d placeholders.
	 *
	 * @param string $query   Query.
	 * @param mixed  ...$args Values.
	 * @return string
	 */
	public function prepare( $query, ...$args ) {
		return preg_replace_callback(
			'/%[isd]/',
			function ( $matches ) use ( &$args ) {
				$value = array_shift( $args );
				if ( '%i' === $matches[0] ) {
					return '"' . $value . '"';
				}
				return '%d' === $matches[0] ? (string) (int) $value : $this->pdo->quote( (string) $value );
			},
			$query
		);
	}

	/**
	 * Run a write.
	 *
	 * @param string $query Query.
	 * @return int Affected rows.
	 */
	public function query( $query ) {
		return $this->pdo->exec( $query );
	}

	/**
	 * Run a read.
	 *
	 * @param string $query  Query.
	 * @param string $output OBJECT or ARRAY_A.
	 * @return array
	 */
	public function get_results( $query, $output = 'OBJECT' ) {
		return $this->pdo->query( $query )->fetchAll( 'ARRAY_A' === $output ? \PDO::FETCH_ASSOC : \PDO::FETCH_OBJ );
	}

	/**
	 * Insert a row.
	 *
	 * @param string $table Table.
	 * @param array  $data  Column values.
	 * @return int
	 */
	public function insert( $table, $data ) {
		$columns = implode( ', ', array_keys( $data ) );
		$marks   = implode( ', ', array_fill( 0, count( $data ), '?' ) );
		$this->pdo->prepare( "INSERT INTO {$table} ({$columns}) VALUES ({$marks})" )->execute( array_values( $data ) );
		return 1;
	}

	/**
	 * Update rows by exact match.
	 *
	 * @param string $table Table.
	 * @param array  $data  New values.
	 * @param array  $where Conditions.
	 * @return int
	 */
	public function update( $table, $data, $where ) {
		$set       = implode( ' = ?, ', array_keys( $data ) ) . ' = ?';
		$condition = implode( ' = ? AND ', array_keys( $where ) ) . ' = ?';
		$statement = $this->pdo->prepare( "UPDATE {$table} SET {$set} WHERE {$condition}" );
		$statement->execute( array_merge( array_values( $data ), array_values( $where ) ) );
		return $statement->rowCount();
	}

	/**
	 * Delete rows by exact match.
	 *
	 * @param string $table Table.
	 * @param array  $where Conditions.
	 * @return int
	 */
	public function delete( $table, $where ) {
		$statement = $this->pdo->prepare( "DELETE FROM {$table} WHERE " . implode( ' = ? AND ', array_keys( $where ) ) . ' = ?' );
		$statement->execute( array_values( $where ) );
		return $statement->rowCount();
	}
}
