<?php
/**
 * Budget model for Fair Finance
 *
 * @package FairFinance
 */

namespace FairFinance\Models;

use FairFinance\Database\Schema;
use FairFinance\Services\SettledSales;

defined( 'WPINC' ) || die;

/**
 * Budget model class
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class Budget {

	/**
	 * Budget ID
	 *
	 * @var int
	 */
	public $id;

	/**
	 * Budget name
	 *
	 * @var string
	 */
	public $name;

	/**
	 * Budget description
	 *
	 * @var string|null
	 */
	public $description;

	/**
	 * Whether the budget is active. An archived budget is not: it keeps its
	 * entries and totals, and nothing may change its balance.
	 *
	 * @var bool
	 */
	public $is_active = true;

	/**
	 * Created at timestamp
	 *
	 * @var string
	 */
	public $created_at;

	/**
	 * Updated at timestamp
	 *
	 * @var string
	 */
	public $updated_at;

	/**
	 * Get table name
	 *
	 * @return string Table name with prefix.
	 */
	private static function get_table_name() {
		return Schema::get_budgets_table_name();
	}

	/**
	 * Get budget by ID
	 *
	 * @param int $id Budget ID.
	 * @return Budget|null Budget object or null if not found.
	 */
	public static function get_by_id( $id ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$result = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE id = %d LIMIT 1',
				$table_name,
				$id
			)
		);

		if ( ! $result ) {
			return null;
		}

		return self::hydrate( $result );
	}

	/**
	 * Get all budgets
	 *
	 * @param string $order_by Column to order by (default 'name').
	 * @param string $order    Order direction ASC or DESC (default 'ASC').
	 * @param bool   $active_only Leave archived budgets out (default false).
	 * @return Budget[] Array of Budget objects.
	 */
	public static function get_all( $order_by = 'name', $order = 'ASC', $active_only = false ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Validate order_by to prevent SQL injection.
		$allowed_columns = array( 'id', 'name', 'description', 'created_at', 'updated_at' );
		if ( ! in_array( $order_by, $allowed_columns, true ) ) {
			$order_by = 'name';
		}

		// Validate order direction.
		$order = strtoupper( $order ) === 'DESC' ? 'DESC' : 'ASC';

		$results = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE is_active >= %d ORDER BY %i ' . $order, // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
				$table_name,
				$active_only ? 1 : 0,
				$order_by
			)
		);

		if ( ! $results ) {
			return array();
		}

		$budgets = array();
		foreach ( $results as $result ) {
			$budgets[] = self::hydrate( $result );
		}

		return $budgets;
	}

	/**
	 * Lock budgets for the caller's transaction, always in ID order.
	 *
	 * Every write that changes a budget's balance or activity takes this lock
	 * before it commits, so an archive and an entry change on the same budget
	 * never overlap. The read is a locking one and sees the latest commit.
	 *
	 * @param int[] $ids Budget IDs.
	 * @return array<int, Budget> Existing budgets, keyed by ID.
	 * @throws \RuntimeException When the budgets could not be locked.
	 */
	public static function lock( array $ids ) {
		global $wpdb;

		$ids = array_values( array_unique( array_filter( array_map( 'intval', $ids ) ) ) );
		if ( ! $ids ) {
			return array();
		}
		sort( $ids );

		$placeholders = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
		$results      = $wpdb->get_results(
			$wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- generated placeholders only.
				"SELECT * FROM %i WHERE id IN ($placeholders) ORDER BY id ASC FOR UPDATE",
				array_merge( array( self::get_table_name() ), $ids )
			)
		);

		if ( $wpdb->last_error ) {
			throw new \RuntimeException( 'Budget lock failed.' );
		}

		$budgets = array();
		foreach ( (array) $results as $result ) {
			$budgets[ (int) $result->id ] = self::hydrate( $result );
		}

		return $budgets;
	}

	/**
	 * Mark a budget active or archived inside the caller's transaction.
	 *
	 * Services\BudgetArchive decides when; nothing else may call this.
	 *
	 * @param int  $id        Budget ID.
	 * @param bool $is_active New state.
	 * @return bool True on success, false on failure.
	 */
	public static function set_active( $id, $is_active ) {
		global $wpdb;

		return false !== $wpdb->update(
			self::get_table_name(),
			array( 'is_active' => $is_active ? 1 : 0 ),
			array( 'id' => (int) $id ),
			array( '%d' ),
			array( '%d' )
		);
	}

	/**
	 * Create a new budget
	 *
	 * @param string      $name        Budget name.
	 * @param string|null $description Budget description.
	 * @return int|false The budget ID on success, false on failure.
	 */
	public static function create( $name, $description = null ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$data = array(
			'name'        => $name,
			'description' => $description,
		);

		$format = array( '%s', '%s' );

		$result = $wpdb->insert( $table_name, $data, $format );

		if ( $result ) {
			return $wpdb->insert_id;
		}

		return false;
	}

	/**
	 * Update a budget
	 *
	 * @param int         $id          Budget ID.
	 * @param string      $name        Budget name.
	 * @param string|null $description Budget description.
	 * @return bool True on success, false on failure.
	 */
	public static function update( $id, $name, $description = null ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$data = array(
			'name'        => $name,
			'description' => $description,
		);

		$format = array( '%s', '%s' );

		$result = $wpdb->update(
			$table_name,
			$data,
			array( 'id' => $id ),
			$format,
			array( '%d' )
		);

		return false !== $result;
	}

	/**
	 * Delete a budget
	 *
	 * @param int $id Budget ID.
	 * @return bool|\WP_Error True on success, false on failure, or the refusal while it settles cash sales.
	 */
	public static function delete( $id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );

		try {
			// Waits for an archive or entry change in progress on this budget.
			self::lock( array( $id ) );
			$refusal = SettledSales::refuse_budget_deletion( $id );
		} catch ( \RuntimeException $error ) {
			$wpdb->query( 'ROLLBACK' );
			return false;
		}

		if ( $refusal ) {
			$wpdb->query( 'ROLLBACK' );
			return $refusal;
		}

		// First, clear budget_id references from financial entries.
		$cleared = $wpdb->update(
			Schema::get_financial_entries_table_name(),
			array( 'budget_id' => null ),
			array( 'budget_id' => $id ),
			array( '%d' ),
			array( '%d' )
		);

		// Then delete the budget.
		$deleted = false !== $cleared
			&& false !== $wpdb->delete(
				self::get_table_name(),
				array( 'id' => $id ),
				array( '%d' )
			);

		if ( ! $deleted || false === $wpdb->query( 'COMMIT' ) ) {
			$wpdb->query( 'ROLLBACK' );
			return false;
		}

		// Lets other plugins (e.g. fair-payments-connector-experimental's
		// Connected Site budget links) clear their own references without
		// this model needing to know they exist.
		do_action( 'fair_finance_budget_deleted', (int) $id );

		return true;
	}

	/**
	 * Hydrate a budget object from a database row
	 *
	 * @param object $row Database row.
	 * @return Budget Budget object.
	 */
	private static function hydrate( $row ) {
		$budget              = new self();
		$budget->id          = (int) $row->id;
		$budget->name        = $row->name;
		$budget->description = $row->description;
		$budget->is_active   = ! isset( $row->is_active ) || (bool) (int) $row->is_active;
		$budget->created_at  = $row->created_at;
		$budget->updated_at  = $row->updated_at;

		return $budget;
	}

	/**
	 * Convert budget to array
	 *
	 * @return array Budget data as array.
	 */
	public function to_array() {
		return array(
			'id'          => $this->id,
			'name'        => $this->name,
			'description' => $this->description,
			'is_active'   => $this->is_active,
			'created_at'  => $this->created_at,
			'updated_at'  => $this->updated_at,
		);
	}
}
