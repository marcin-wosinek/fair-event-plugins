<?php
/**
 * Archives and reactivates budgets.
 *
 * @package FairFinance
 */

namespace FairFinance\Services;

use FairFinance\Models\Budget;
use FairFinance\Models\FinancialEntry;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * The only writer of a budget's activity.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class BudgetArchive {
	/**
	 * Archive a budget, optionally moving its balance to another budget first.
	 *
	 * The balance is recalculated under the budget lock and must equal the one
	 * the administrator confirmed. The transfer, its marker and the new state
	 * are committed together or not at all.
	 *
	 * @param int      $id        Budget ID.
	 * @param float    $confirmed Balance the administrator confirmed.
	 * @param int|null $target_id Budget that takes over the balance; null keeps it.
	 * @return array|WP_Error `budget` and `transfer_id` (null without a transfer).
	 * @throws \RuntimeException Internally caught to roll back every failed write.
	 */
	public static function archive( $id, $confirmed, $target_id = null ) {
		global $wpdb;

		if ( $target_id && $target_id === $id ) {
			return new WP_Error(
				'rest_same_budget',
				__( 'Choose a different budget to receive the balance.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		$wpdb->query( 'START TRANSACTION' );

		try {
			$result = self::archive_locked( $id, $confirmed, $target_id );

			if ( is_wp_error( $result ) ) {
				$wpdb->query( 'ROLLBACK' );
				return $result;
			}
			if ( false === $wpdb->query( 'COMMIT' ) ) {
				throw new \RuntimeException( 'Commit failed.' );
			}
		} catch ( \RuntimeException $error ) {
			$wpdb->query( 'ROLLBACK' );
			return new WP_Error(
				'rest_budget_archive_failed',
				__( 'The budget could not be archived. Nothing was changed. Try again.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		return array(
			'budget'      => Budget::get_by_id( $id ),
			'transfer_id' => $result['transfer_id'],
		);
	}

	/**
	 * Reactivate an archived budget. Its entries, including the transfer made
	 * when it was archived, stay as they are.
	 *
	 * @param int $id Budget ID.
	 * @return Budget|WP_Error The active budget.
	 * @throws \RuntimeException Internally caught to roll back a failed write.
	 */
	public static function reactivate( $id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );

		try {
			if ( ! Budget::lock( array( $id ) ) ) {
				$wpdb->query( 'ROLLBACK' );
				return self::not_found();
			}
			if ( ! Budget::set_active( $id, true ) || false === $wpdb->query( 'COMMIT' ) ) {
				throw new \RuntimeException( 'Reactivation failed.' );
			}
		} catch ( \RuntimeException $error ) {
			$wpdb->query( 'ROLLBACK' );
			return new WP_Error(
				'rest_budget_reactivate_failed',
				__( 'The budget could not be reactivated. Try again.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		return Budget::get_by_id( $id );
	}

	/**
	 * Archive inside the caller's transaction.
	 *
	 * @param int      $id        Budget ID.
	 * @param float    $confirmed Confirmed balance.
	 * @param int|null $target_id Receiving budget.
	 * @return array|WP_Error `transfer_id`, or the reason nothing was done.
	 * @throws \RuntimeException On any failed read or write.
	 */
	private static function archive_locked( $id, $confirmed, $target_id ) {
		// Locking comes before any other read, so the balance below includes
		// every entry committed up to now.
		$budgets = Budget::lock( array( $id, (int) $target_id ) );

		if ( ! isset( $budgets[ $id ] ) ) {
			return self::not_found();
		}
		if ( ! $budgets[ $id ]->is_active ) {
			return new WP_Error(
				'rest_budget_already_archived',
				/* translators: %s: budget name */
				sprintf( __( 'The budget “%s” is already archived.', 'fair-finance' ), $budgets[ $id ]->name ),
				array( 'status' => 409 )
			);
		}
		if ( $target_id && ! isset( $budgets[ $target_id ] ) ) {
			return new WP_Error(
				'rest_invalid_target_budget',
				__( 'The budget chosen to receive the balance was not found.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}
		if ( $target_id && ! $budgets[ $target_id ]->is_active ) {
			return BudgetProtection::refusal( array( $budgets[ $target_id ] ) );
		}

		$cents = self::balance_cents( $id );
		if ( (int) round( $confirmed * 100 ) !== $cents ) {
			return new WP_Error(
				'rest_budget_balance_changed',
				__( 'The balance changed since you opened this dialog. Review the current balance and confirm again.', 'fair-finance' ),
				array(
					'status'  => 409,
					'balance' => $cents / 100,
				)
			);
		}

		$transfer_id = null;
		if ( $target_id && 0 !== $cents ) {
			// A surplus leaves the archived budget; a deficit is covered by the other one.
			$transfer_id = FinancialEntry::write_transfer(
				abs( $cents ) / 100,
				current_time( 'Y-m-d' ),
				$cents > 0 ? $id : $target_id,
				$cents > 0 ? $target_id : $id,
				array(
					/* translators: %s: name of the archived budget */
					'description'       => sprintf( __( 'Balance transferred when archiving “%s”', 'fair-finance' ), $budgets[ $id ]->name ),
					'archive_budget_id' => $id,
				)
			);

			// The column holds two decimals and a limited range, so check the
			// stored result instead of assuming it.
			if ( ! $transfer_id || 0 !== self::balance_cents( $id ) ) {
				throw new \RuntimeException( 'Archive transfer failed.' );
			}
		}

		if ( ! Budget::set_active( $id, false ) ) {
			throw new \RuntimeException( 'Archive state failed.' );
		}

		return array( 'transfer_id' => $transfer_id );
	}

	/**
	 * A budget's balance in cents, by the definition every screen shows.
	 *
	 * @param int $id Budget ID.
	 * @return int
	 * @throws \RuntimeException When the totals could not be read.
	 */
	private static function balance_cents( $id ) {
		global $wpdb;

		$totals = FinancialEntry::get_totals_by_budget();
		if ( $wpdb->last_error ) {
			throw new \RuntimeException( 'Balance read failed.' );
		}

		return (int) round( ( $totals[ $id ]['balance'] ?? 0 ) * 100 );
	}

	/**
	 * Unknown budget.
	 *
	 * @return WP_Error
	 */
	private static function not_found() {
		return new WP_Error(
			'rest_budget_not_found',
			__( 'Budget not found.', 'fair-finance' ),
			array( 'status' => 404 )
		);
	}
}
