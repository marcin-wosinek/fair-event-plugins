<?php
/**
 * Keeps the balance of archived budgets fixed.
 *
 * @package FairFinance
 */

namespace FairFinance\Services;

use FairFinance\Database\Schema;
use FairFinance\Models\Budget;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Compares what an entry contributes to each budget before and after a write.
 *
 * Every write of financial entries runs in one database transaction: lock the
 * entry's rows, write, then check(). When an archived budget's contributions
 * differ, the owner of the transaction rolls everything back. Comparing the
 * stored rows, instead of predicting them, covers every way a budget can be
 * touched: removed legs, a split parent that counts again once its
 * allocations are gone, or a budget proposed during reconciliation.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class BudgetProtection {
	/**
	 * A linked budget's ID while the budget accepts new entries.
	 *
	 * @param int|null $budget_id Budget ID saved on an event or Connected Site.
	 * @return int|null Null for an archived, missing or unset budget.
	 */
	public static function active_id( $budget_id ) {
		$budget = $budget_id ? Budget::get_by_id( (int) $budget_id ) : null;

		return $budget && $budget->is_active ? (int) $budget->id : null;
	}

	/**
	 * Lock and read an entry with everything that counts with it: its split
	 * allocations or transfer legs, or for one of those, the whole family.
	 *
	 * @param int $entry_id Entry ID.
	 * @return array Rows; empty when the entry does not exist.
	 * @throws \RuntimeException When the rows could not be read.
	 */
	public static function entry_rows( $entry_id ) {
		global $wpdb;

		$table = Schema::get_financial_entries_table_name();
		$entry = self::checked( $wpdb->get_results( $wpdb->prepare( 'SELECT id, parent_entry_id, amount, entry_type, budget_id, entry_date, event_url, event_date_id FROM %i WHERE id = %d FOR UPDATE', $table, $entry_id ), ARRAY_A ) );

		if ( $entry && $entry[0]['parent_entry_id'] ) {
			$parent = self::entry_rows( (int) $entry[0]['parent_entry_id'] );
			// An allocation whose parent is gone still counts by itself.
			return $parent ? $parent : $entry;
		}

		return array_merge(
			$entry,
			self::checked( $wpdb->get_results( $wpdb->prepare( 'SELECT id, parent_entry_id, amount, entry_type, budget_id, entry_date, event_url, event_date_id FROM %i WHERE parent_entry_id = %d ORDER BY id ASC FOR UPDATE', $table, $entry_id ), ARRAY_A ) )
		);
	}

	/**
	 * Refuse a write that changed an archived budget.
	 *
	 * Locks the budgets whose contributions changed, so an archive in progress
	 * finishes first and its result is respected.
	 *
	 * @param array $before Rows before the write, from entry_rows().
	 * @param array $after  Rows after the write.
	 * @return WP_Error|null The refusal, or null when the write may be committed.
	 * @throws \RuntimeException When the budgets could not be locked.
	 */
	public static function check( array $before, array $after ) {
		$before  = self::contributions( $before );
		$after   = self::contributions( $after );
		$changed = array();

		foreach ( array_keys( $before + $after ) as $budget_id ) {
			if ( ( $before[ $budget_id ] ?? array() ) !== ( $after[ $budget_id ] ?? array() ) ) {
				$changed[] = $budget_id;
			}
		}

		$archived = array_filter(
			Budget::lock( $changed ),
			static function ( $budget ) {
				return ! $budget->is_active;
			}
		);

		return $archived ? self::refusal( $archived ) : null;
	}

	/**
	 * The error naming archived budgets.
	 *
	 * @param Budget[] $budgets Archived budgets.
	 * @return WP_Error
	 */
	public static function refusal( array $budgets ) {
		$names = array_map(
			static function ( $budget ) {
				/* translators: %s: budget name */
				return sprintf( __( '“%s”', 'fair-finance' ), $budget->name );
			},
			array_values( $budgets )
		);

		return new WP_Error(
			'rest_budget_archived',
			sprintf(
				/* translators: %s: comma-separated names of archived budgets, each in quotation marks */
				_n(
					'The budget %s is archived, so its balance cannot change. Reactivate it first. Nothing was changed.',
					'The budgets %s are archived, so their balances cannot change. Reactivate them first. Nothing was changed.',
					count( $names ),
					'fair-finance'
				),
				implode( ', ', $names )
			),
			array(
				'status'     => 409,
				'budget_ids' => array_map(
					static function ( $budget ) {
						return (int) $budget->id;
					},
					array_values( $budgets )
				),
			)
		);
	}

	/**
	 * What rows contribute to each budget, comparable with ===.
	 *
	 * A row counts towards its budget unless it has allocations; whether it
	 * counts is part of the contribution, as are its type and amount.
	 *
	 * @param array $rows Rows from entry_rows().
	 * @return array<int, string[]> Sorted contributions keyed by budget ID.
	 */
	private static function contributions( array $rows ) {
		$parents = array_flip( array_filter( array_column( $rows, 'parent_entry_id' ) ) );
		$budgets = array();

		foreach ( $rows as $row ) {
			if ( ! $row['budget_id'] ) {
				continue;
			}
			$budgets[ (int) $row['budget_id'] ][] = implode(
				'|',
				array(
					$row['entry_type'],
					$row['amount'],
					isset( $parents[ $row['id'] ] ) ? 'parent' : 'counted',
				)
			);
		}

		foreach ( $budgets as &$contributions ) {
			sort( $contributions );
		}
		unset( $contributions );

		return $budgets;
	}

	/**
	 * A failed read must never pass as an entry without budgets.
	 *
	 * @param array|null $rows Query result.
	 * @return array
	 * @throws \RuntimeException On a database error.
	 */
	private static function checked( $rows ) {
		global $wpdb;

		if ( $wpdb->last_error ) {
			throw new \RuntimeException( 'Entry lock failed.' );
		}

		return (array) $rows;
	}
}
