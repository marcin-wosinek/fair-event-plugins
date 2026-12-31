<?php
/**
 * Event cash sales settled by a budget transfer.
 *
 * @package FairFinance
 */

namespace FairFinance\Services;

use FairFinance\Database\Schema;
use FairFinance\Models\Budget;
use FairFinance\Models\FinancialEntry;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * The only writer of settled sales.
 *
 * A settled sale records cash an event earned that an organizer kept, with
 * the budget transfer that stands for it in accounting. The sale is not a
 * financial entry: only the transfer changes budget balances, and only the
 * sale counts as event income, so neither counts twice.
 *
 * The transfer was either created with the sale, and is then changed and
 * deleted with it, or existed before and is only linked, never written.
 *
 * Every operation is one database transaction. It locks the entries involved
 * in ID order, then the sale, then the budgets, and validates only after
 * that, so competing links and direct entry changes wait for each other.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class SettledSales {
	/**
	 * The transfer was created with the sale and follows it.
	 */
	const ORIGIN_CREATED = 'created';

	/**
	 * The transfer existed before the sale and is never written by it.
	 */
	const ORIGIN_EXISTING = 'existing';

	/**
	 * Settle by creating a transfer.
	 */
	const MODE_CREATE = 'create';

	/**
	 * Settle by linking an existing transfer.
	 */
	const MODE_LINK = 'link';

	/**
	 * Register the clean-up after a deleted event date.
	 *
	 * @return void
	 */
	public static function register_hooks() {
		add_action( 'fair_events_event_date_deleted', array( self::class, 'handle_event_date_deleted' ) );
	}

	/**
	 * Forget the sales of a deleted event date. Their transfers stay in
	 * accounting as ordinary transfers, which can be changed directly again.
	 *
	 * @param int $event_date_id Deleted event date ID.
	 * @return void
	 */
	public static function handle_event_date_deleted( $event_date_id ) {
		global $wpdb;

		$wpdb->delete( Schema::get_settled_sales_table_name(), array( 'event_date_id' => (int) $event_date_id ), array( '%d' ) );
	}

	/**
	 * Get a settled sale.
	 *
	 * @param int $id Sale ID, which is not a financial entry ID.
	 * @return array|null Row, or null when not found.
	 * @throws \RuntimeException When it could not be read.
	 */
	public static function get( $id ) {
		return self::find( 'id', $id );
	}

	/**
	 * Create a settled sale, optionally in place of ordinary cash income.
	 *
	 * @param array    $input             `event_date_id`, `amount`, `entry_date`, `description`, `mode` and, by mode,
	 *                                    `source_budget_id`, `target_budget_id` and `transfer_id`.
	 * @param int|null $replaces_entry_id Ordinary cash income the sale replaces.
	 * @return array|WP_Error The sale, or the reason nothing was changed.
	 */
	public static function create( array $input, $replaces_entry_id = null ) {
		return self::atomically(
			static function () use ( $input, $replaces_entry_id ) {
				return self::save( null, $input, (int) $replaces_entry_id );
			}
		);
	}

	/**
	 * Correct a settled sale and its settlement.
	 *
	 * @param int   $id    Sale ID.
	 * @param array $input See create(); the event date never changes.
	 * @return array|WP_Error The sale, or the reason nothing was changed.
	 */
	public static function update( $id, array $input ) {
		return self::with_known_sale(
			$id,
			static function ( $known ) use ( $input ) {
				return self::save( $known, array_merge( $input, array( 'event_date_id' => (int) $known['event_date_id'] ) ), 0 );
			}
		);
	}

	/**
	 * Delete a settled sale. A transfer created with it is deleted too; a
	 * transfer that existed before stays and can be linked again.
	 *
	 * @param int $id Sale ID.
	 * @return array|WP_Error `deleted` and `transfer_deleted`, or the reason nothing was changed.
	 */
	public static function delete( $id ) {
		return self::with_known_sale(
			$id,
			static function ( $known ) {
				return self::delete_locked( $known );
			}
		);
	}

	/**
	 * Refuse a direct change of a transfer that settles a sale.
	 *
	 * Called inside the write's transaction, after it locked the entry.
	 * Notes, tags and participants aren't among the compared facts, so they
	 * stay editable.
	 *
	 * @param array $before Rows before the write, from BudgetProtection::entry_rows().
	 * @param array $after  Rows after the write.
	 * @return WP_Error|null The refusal, or null when the write may continue.
	 * @throws \RuntimeException When the link could not be read.
	 */
	public static function refuse_direct_change( array $before, array $after ) {
		if ( ! $before || $before === $after ) {
			return null;
		}

		$sale = self::find( 'transfer_id', (int) $before[0]['id'] );

		return $sale ? self::managed_by_event( $sale ) : null;
	}

	/**
	 * Refuse deleting a budget that is one side of a settlement.
	 *
	 * @param int $budget_id Budget ID.
	 * @return WP_Error|null The refusal, or null when no settlement uses the budget.
	 * @throws \RuntimeException When the links could not be read.
	 */
	public static function refuse_budget_deletion( $budget_id ) {
		global $wpdb;

		$used = (int) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i s INNER JOIN %i l ON l.parent_entry_id = s.transfer_id WHERE l.budget_id = %d',
				Schema::get_settled_sales_table_name(),
				Schema::get_financial_entries_table_name(),
				$budget_id
			)
		);
		self::assert_read();

		return $used
			? new WP_Error(
				'rest_budget_settles_sales',
				__( 'This budget settles event cash sales, so it cannot be deleted. Archive it instead, or correct those sales on the events’ Finance tabs first.', 'fair-finance' ),
				array( 'status' => 409 )
			)
			: null;
	}

	/**
	 * What a transfer's entry shows about the sale it settles.
	 *
	 * @param int $transfer_id Transfer entry ID.
	 * @return array|null Null for a transfer that settles no sale.
	 */
	public static function transfer_note( $transfer_id ) {
		try {
			$sale = self::find( 'transfer_id', $transfer_id );
		} catch ( \RuntimeException $error ) {
			return null;
		}
		if ( ! $sale ) {
			return null;
		}

		return array(
			'id'                => (int) $sale['id'],
			'event_date_id'     => (int) $sale['event_date_id'],
			'event_finance_url' => self::event_finance_url( (int) $sale['event_date_id'] ),
		);
	}

	/**
	 * Total settled sales of an event date.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return float|null Null when the query failed.
	 */
	public static function total_for_event_date( $event_date_id ) {
		global $wpdb;

		$total = $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COALESCE(SUM(amount), 0) FROM %i WHERE event_date_id = %d',
				Schema::get_settled_sales_table_name(),
				$event_date_id
			)
		);

		return null === $total || '' !== $wpdb->last_error ? null : round( (float) $total, 2 );
	}

	/**
	 * Transfers that may settle a sale.
	 *
	 * An eligible transfer has exactly its two legs, for exactly the amount,
	 * into the chosen budget from another one. It settles no other sale, was
	 * not made by archiving a budget, and isn't assigned to another event.
	 * Archived budgets are fine: linking changes no balance.
	 *
	 * @param array $criteria `event_date_id`, `amount` and `target_budget_id`; optionally `sale_id`, whose own
	 *                        transfer stays eligible, and `transfer_id`, to check one transfer.
	 * @param int   $page     Page number.
	 * @param int   $per_page Transfers per page.
	 * @return array `transfers`, `total` and `pages`.
	 * @throws \RuntimeException When the transfers could not be read.
	 */
	public static function eligible_transfers( array $criteria, $page = 1, $per_page = 10 ) {
		global $wpdb;

		$entries       = Schema::get_financial_entries_table_name();
		$event_date_id = (int) $criteria['event_date_id'];
		$transfer_id   = (int) ( $criteria['transfer_id'] ?? 0 );

		$from = "FROM %i p
			INNER JOIN %i c ON c.parent_entry_id = p.id AND c.entry_type = 'cost'
			INNER JOIN %i i ON i.parent_entry_id = p.id AND i.entry_type = 'income'
			WHERE p.entry_type = 'transfer' AND p.parent_entry_id IS NULL AND p.archive_budget_id IS NULL
			AND p.amount = %s AND c.amount = p.amount AND i.amount = p.amount
			AND i.budget_id = %d AND c.budget_id IS NOT NULL AND c.budget_id <> i.budget_id
			AND ( SELECT COUNT(*) FROM %i l WHERE l.parent_entry_id = p.id ) = 2
			AND NOT EXISTS ( SELECT 1 FROM %i s WHERE s.transfer_id = p.id AND s.id <> %d )
			AND NOT EXISTS (
				SELECT 1 FROM %i f WHERE ( f.id = p.id OR f.parent_entry_id = p.id )
				AND NOT ( COALESCE( f.event_date_id, 0 ) = %d OR ( f.event_date_id IS NULL AND COALESCE( f.event_url, '' ) IN ( '', %s ) ) )
			)
			AND ( 0 = %d OR p.id = %d )";
		$args = array(
			$entries,
			$entries,
			$entries,
			number_format( (float) $criteria['amount'], 2, '.', '' ),
			(int) $criteria['target_budget_id'],
			$entries,
			Schema::get_settled_sales_table_name(),
			(int) ( $criteria['sale_id'] ?? 0 ),
			$entries,
			$event_date_id,
			(string) FinancialEntry::get_event_date_display_url( $event_date_id ),
			$transfer_id,
			$transfer_id,
		);

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- $from is the fixed string above.
		$total = (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) {$from}", $args ) );
		self::assert_read();
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT p.id {$from} ORDER BY p.entry_date DESC, p.id DESC LIMIT %d OFFSET %d",
				array_merge( $args, array( $per_page, ( max( 1, $page ) - 1 ) * $per_page ) )
			)
		);
		self::assert_read();
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare

		return array(
			'transfers' => array_map(
				static function ( $id ) {
					return self::describe_transfer( (int) $id );
				},
				$ids
			),
			'total'     => $total,
			'pages'     => (int) ceil( $total / $per_page ),
		);
	}

	/**
	 * A sale as the REST API returns it, with its settlement.
	 *
	 * `kind` tells it from a financial entry, whose IDs are unrelated.
	 *
	 * @param array $sale Row.
	 * @return array
	 */
	public static function prepare( array $sale ) {
		return array(
			'kind'           => 'settled_sale',
			'id'             => (int) $sale['id'],
			'entry_type'     => 'income',
			'payment_source' => FinancialEntry::SOURCE_EVENT_CASH,
			'amount'         => (float) $sale['amount'],
			'entry_date'     => $sale['entry_date'],
			'description'    => $sale['description'],
			'event_date_id'  => (int) $sale['event_date_id'],
			'created_by'     => $sale['created_by'] ? (int) $sale['created_by'] : null,
			'settlement'     => array_merge(
				array( 'origin' => $sale['transfer_origin'] ),
				self::describe_transfer( (int) $sale['transfer_id'] )
			),
		);
	}

	/**
	 * Run an operation as one database transaction.
	 *
	 * @param callable $operation Returns its result, or a WP_Error to roll back.
	 * @return mixed|WP_Error
	 * @throws \RuntimeException Internally caught to roll back every failed write.
	 */
	private static function atomically( callable $operation ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );

		try {
			$result = $operation();

			if ( is_wp_error( $result ) ) {
				$wpdb->query( 'ROLLBACK' );
				return $result;
			}
			if ( false === $wpdb->query( 'COMMIT' ) ) {
				throw new \RuntimeException( 'Commit failed.' );
			}

			return $result;
		} catch ( \RuntimeException $error ) {
			$wpdb->query( 'ROLLBACK' );
			return self::failed();
		}
	}

	/**
	 * Run an operation on an existing sale.
	 *
	 * The sale is read before the transaction starts, because its transfer has
	 * to be locked before it; the operation then checks it didn't change.
	 *
	 * @param int      $id        Sale ID.
	 * @param callable $operation Receives the sale as read.
	 * @return mixed|WP_Error
	 */
	private static function with_known_sale( $id, callable $operation ) {
		try {
			$known = self::get( $id );
		} catch ( \RuntimeException $error ) {
			return self::failed();
		}
		if ( ! $known ) {
			return new WP_Error(
				'rest_settled_sale_not_found',
				__( 'The cash sale was not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		return self::atomically(
			static function () use ( $operation, $known ) {
				return $operation( $known );
			}
		);
	}

	/**
	 * Save inside the caller's transaction.
	 *
	 * @param array|null $known       Sale being corrected, as read before locking.
	 * @param array      $input       See create().
	 * @param int        $replaces_id Ordinary cash income to replace, or 0.
	 * @return array|WP_Error
	 * @throws \RuntimeException On any failed read or write.
	 */
	private static function save( $known, array $input, $replaces_id ) {
		$links    = self::MODE_LINK === $input['mode'];
		$link_id  = $links ? (int) $input['transfer_id'] : 0;
		$families = self::lock_entries( array( $known['transfer_id'] ?? 0, $link_id, $replaces_id ) );
		$changed  = self::changed_meanwhile( $known );
		if ( $changed ) {
			return $changed;
		}

		$old      = $known ? self::describe_transfer( (int) $known['transfer_id'] ) : null;
		$owns_old = $known && self::ORIGIN_CREATED === $known['transfer_origin'];
		$budgets  = Budget::lock(
			array_merge(
				self::budget_ids( $old ),
				array( $input['source_budget_id'] ?? 0, $input['target_budget_id'] ?? 0 ),
				...array_map(
					static function ( $rows ) {
						return array_column( $rows, 'budget_id' );
					},
					array_values( $families )
				)
			)
		);

		$replaced = null;
		if ( $replaces_id ) {
			$replaced = FinancialEntry::get_by_id( $replaces_id );
			$refusal  = self::refuse_replacement( $replaced, $families[ $replaces_id ], $input );
			if ( $refusal ) {
				return $refusal;
			}
		}

		if ( $links ) {
			$settled = self::link( $known, $old, $input, $budgets );
		} else {
			$settled = self::write_created( $known, $old, $input, $budgets, $replaced );
		}
		if ( is_wp_error( $settled ) ) {
			return $settled;
		}

		$sale_id = self::write_sale( $known, $input, $settled );

		if ( $owns_old && (int) $known['transfer_id'] !== $settled['transfer_id'] && ! FinancialEntry::write_delete( (int) $known['transfer_id'] ) ) {
			throw new \RuntimeException( 'Transfer deletion failed.' );
		}
		if ( $replaced && ! FinancialEntry::write_delete( $replaces_id ) ) {
			throw new \RuntimeException( 'Income replacement failed.' );
		}

		return self::prepare( self::get( $sale_id ) );
	}

	/**
	 * Settle by an existing transfer, without writing it.
	 *
	 * @param array|null $known   Sale being corrected.
	 * @param array|null $old     Its current transfer.
	 * @param array      $input   See create().
	 * @param Budget[]   $budgets Locked budgets.
	 * @return array|WP_Error `transfer_id` and `origin`.
	 */
	private static function link( $known, $old, array $input, array $budgets ) {
		$transfer_id = (int) $input['transfer_id'];
		$eligible    = self::eligible_transfers(
			array(
				'event_date_id'    => $input['event_date_id'],
				'amount'           => $input['amount'],
				'target_budget_id' => $input['target_budget_id'],
				'sale_id'          => $known['id'] ?? 0,
				'transfer_id'      => $transfer_id,
			)
		);
		if ( ! $eligible['total'] ) {
			$linked_sale = (int) ( self::find( 'transfer_id', $transfer_id )['id'] ?? 0 );
			$own_sale    = (int) ( $known['id'] ?? 0 );
			return $linked_sale && $linked_sale !== $own_sale
				? self::conflict( 'rest_transfer_already_linked', __( 'This transfer already settles another cash sale. Choose a different transfer.', 'fair-finance' ) )
				: self::conflict( 'rest_transfer_not_eligible', __( 'This transfer cannot settle the sale. Choose a transfer of exactly the sale’s amount into the selected budget, not assigned to another event and not made by archiving a budget.', 'fair-finance' ) );
		}

		// Its own transfer again: whose it is doesn't change.
		if ( $known && (int) $known['transfer_id'] === $transfer_id ) {
			return array(
				'transfer_id' => $transfer_id,
				'origin'      => $known['transfer_origin'],
			);
		}

		if ( $known && self::ORIGIN_CREATED === $known['transfer_origin'] ) {
			$refusal = self::refuse_archived( self::budget_ids( $old ), $budgets );
			if ( $refusal ) {
				return $refusal;
			}
		}

		return array(
			'transfer_id' => $transfer_id,
			'origin'      => self::ORIGIN_EXISTING,
		);
	}

	/**
	 * Settle by a transfer of the sale's own, new or corrected in place.
	 *
	 * @param array|null          $known    Sale being corrected.
	 * @param array|null          $old      Its current transfer.
	 * @param array               $input    See create().
	 * @param Budget[]            $budgets  Locked budgets.
	 * @param FinancialEntry|null $replaced Ordinary cash income being replaced.
	 * @return array|WP_Error `transfer_id` and `origin`.
	 * @throws \RuntimeException On a failed write.
	 */
	private static function write_created( $known, $old, array $input, array $budgets, $replaced ) {
		$source   = (int) $input['source_budget_id'];
		$target   = (int) $input['target_budget_id'];
		$in_place = $known && self::ORIGIN_CREATED === $known['transfer_origin'];
		$balances = ! $in_place
			|| array( $source, $target ) !== self::budget_ids( $old )
			|| self::cents( $input['amount'] ) !== self::cents( $old['amount'] );

		if ( $balances ) {
			if ( ! isset( $budgets[ $source ], $budgets[ $target ] ) ) {
				return new WP_Error(
					'rest_invalid_budgets',
					__( 'A selected budget was not found. Reload the page and choose again.', 'fair-finance' ),
					array( 'status' => 400 )
				);
			}
			$refusal = self::refuse_archived( array_merge( array( $source, $target ), $in_place ? self::budget_ids( $old ) : array() ), $budgets );
			if ( $refusal ) {
				return $refusal;
			}
		}

		if ( $in_place ) {
			$details = array();
			// A note rewritten in Fair Finance stays as it is there.
			if ( self::transfer_description( $known['description'] ) === (string) $old['description'] ) {
				$details['description'] = self::transfer_description( $input['description'] );
			}
			$transfer_id = (int) $known['transfer_id'];
			$written     = FinancialEntry::write_transfer_update( $transfer_id, $input['amount'], $input['entry_date'], $source, $target, $details );
		} else {
			$transfer_id = FinancialEntry::write_transfer(
				$input['amount'],
				$input['entry_date'],
				$source,
				$target,
				array(
					'description'            => self::transfer_description( $input['description'] ),
					'event_date_id'          => $input['event_date_id'],
					'event_url'              => $replaced->event_url ?? null,
					'participant_id'         => $replaced->participant_id ?? null,
					// A participant removed from the replaced income stays removed.
					'participant_link_state' => $replaced->participant_link_state ?? null,
					'tag'                    => $replaced->tag ?? null,
				)
			);
			$written     = $transfer_id;
		}
		if ( ! $written ) {
			throw new \RuntimeException( 'Transfer write failed.' );
		}

		return array(
			'transfer_id' => (int) $transfer_id,
			'origin'      => self::ORIGIN_CREATED,
		);
	}

	/**
	 * Insert or update the sale's row.
	 *
	 * @param array|null $known   Sale being corrected.
	 * @param array      $input   See create().
	 * @param array      $settled `transfer_id` and `origin`.
	 * @return int Sale ID.
	 * @throws \RuntimeException On a failed write.
	 */
	private static function write_sale( $known, array $input, array $settled ) {
		global $wpdb;

		$table   = Schema::get_settled_sales_table_name();
		$data    = array(
			'amount'          => number_format( (float) $input['amount'], 2, '.', '' ),
			'entry_date'      => $input['entry_date'],
			'description'     => $input['description'],
			'transfer_id'     => $settled['transfer_id'],
			'transfer_origin' => $settled['origin'],
		);
		$formats = array( '%s', '%s', '%s', '%d', '%s' );

		if ( $known ) {
			$written = $wpdb->update( $table, $data, array( 'id' => (int) $known['id'] ), $formats, array( '%d' ) );
			$sale_id = (int) $known['id'];
		} else {
			$data['event_date_id'] = (int) $input['event_date_id'];
			$data['created_by']    = get_current_user_id() ? get_current_user_id() : null;
			$written               = $wpdb->insert( $table, $data, array_merge( $formats, array( '%d', '%d' ) ) );
			$sale_id               = (int) $wpdb->insert_id;
		}
		if ( false === $written ) {
			throw new \RuntimeException( 'Sale write failed.' );
		}

		return $sale_id;
	}

	/**
	 * Delete inside the caller's transaction.
	 *
	 * @param array $known Sale as read before locking.
	 * @return array|WP_Error
	 * @throws \RuntimeException On any failed read or write.
	 */
	private static function delete_locked( array $known ) {
		global $wpdb;

		$transfer_id = (int) $known['transfer_id'];
		self::lock_entries( array( $transfer_id ) );
		$changed = self::changed_meanwhile( $known );
		if ( $changed ) {
			return $changed;
		}

		$owned = self::ORIGIN_CREATED === $known['transfer_origin'];
		if ( $owned ) {
			$ids     = self::budget_ids( self::describe_transfer( $transfer_id ) );
			$refusal = self::refuse_archived( $ids, Budget::lock( $ids ) );
			if ( $refusal ) {
				return $refusal;
			}
			if ( ! FinancialEntry::write_delete( $transfer_id ) ) {
				throw new \RuntimeException( 'Transfer deletion failed.' );
			}
		}

		if ( ! $wpdb->delete( Schema::get_settled_sales_table_name(), array( 'id' => (int) $known['id'] ), array( '%d' ) ) ) {
			throw new \RuntimeException( 'Sale deletion failed.' );
		}

		return array(
			'deleted'          => true,
			'transfer_id'      => $transfer_id,
			'transfer_deleted' => $owned,
		);
	}

	/**
	 * Why ordinary cash income can't be replaced by a settled sale.
	 *
	 * @param FinancialEntry|null $entry Entry to replace.
	 * @param array               $rows  Its locked rows.
	 * @param array               $input See create().
	 * @return WP_Error|null Null when it can be replaced without losing anything.
	 * @throws \RuntimeException When its links could not be read.
	 */
	private static function refuse_replacement( $entry, array $rows, array $input ) {
		if ( ! $entry ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'The income was not found. It may have been deleted.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		if ( 'income' !== $entry->entry_type
			|| FinancialEntry::SOURCE_EVENT_CASH !== $entry->payment_source
			|| (int) $entry->event_date_id !== (int) $input['event_date_id'] ) {
			return self::conflict( 'rest_entry_not_cash_income', __( 'Only cash income recorded for this event can be settled by a transfer.', 'fair-finance' ) );
		}

		if ( 1 !== count( $rows ) || $entry->is_bank_import() || $entry->transaction_id || $entry->transaction_ids || SettlementReconciliation::entry_in_use( $entry->id ) ) {
			return self::conflict( 'rest_entry_has_links', __( 'This income is a bank import, split, or matched to payments, so it cannot be replaced without losing that record.', 'fair-finance' ) );
		}

		// A new transfer takes these over; a linked one is never written.
		if ( self::MODE_LINK === $input['mode'] && ( $entry->tag || $entry->participant_id || $entry->event_url ) ) {
			return self::conflict( 'rest_entry_has_links', __( 'This income has a tag, participant or link that would be lost by linking an existing transfer. Create a transfer instead, or remove them in Fair Finance first.', 'fair-finance' ) );
		}

		return BudgetProtection::check( $rows, array() );
	}

	/**
	 * Lock entries with their families, in ID order.
	 *
	 * @param int[] $ids Entry IDs; 0 is ignored.
	 * @return array<int, array> Rows keyed by the requested ID.
	 */
	private static function lock_entries( array $ids ) {
		$ids = array_unique( array_filter( array_map( 'intval', $ids ) ) );
		sort( $ids );

		$families = array();
		foreach ( $ids as $id ) {
			$families[ $id ] = BudgetProtection::entry_rows( $id );
		}

		return $families;
	}

	/**
	 * Lock a sale and make sure it's still the one that was read.
	 *
	 * @param array|null $known Sale as read before locking, or null for a new one.
	 * @return WP_Error|null
	 * @throws \RuntimeException When it could not be locked.
	 */
	private static function changed_meanwhile( $known ) {
		global $wpdb;

		if ( ! $known ) {
			return null;
		}

		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d FOR UPDATE', Schema::get_settled_sales_table_name(), $known['id'] ), ARRAY_A );
		self::assert_read();

		return $row === $known
			? null
			: self::conflict( 'rest_settled_sale_changed', __( 'This cash sale was changed or deleted in the meantime. Reload the page and try again.', 'fair-finance' ) );
	}

	/**
	 * Read one sale by a unique column.
	 *
	 * @param string $column `id` or `transfer_id`.
	 * @param int    $value  Value.
	 * @return array|null
	 * @throws \RuntimeException When it could not be read.
	 */
	private static function find( $column, $value ) {
		global $wpdb;

		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE %i = %d', Schema::get_settled_sales_table_name(), $column, $value ), ARRAY_A );
		self::assert_read();

		return $row;
	}

	/**
	 * A transfer with both budgets, archived ones included.
	 *
	 * @param int $id Transfer entry ID.
	 * @return array
	 */
	private static function describe_transfer( $id ) {
		$transfer = FinancialEntry::get_by_id( $id );
		$sides    = array(
			'cost'   => null,
			'income' => null,
		);
		foreach ( FinancialEntry::get_children( $id ) as $leg ) {
			$budget                    = $leg->budget_id ? Budget::get_by_id( $leg->budget_id ) : null;
			$sides[ $leg->entry_type ] = $budget
				? array(
					'id'        => $budget->id,
					'name'      => $budget->name,
					'is_active' => $budget->is_active,
				)
				: null;
		}

		return array(
			'transfer_id'   => (int) $id,
			'amount'        => $transfer ? $transfer->amount : null,
			'entry_date'    => $transfer ? $transfer->entry_date : null,
			'description'   => $transfer ? $transfer->description : null,
			'source_budget' => $sides['cost'],
			'target_budget' => $sides['income'],
		);
	}

	/**
	 * Source and target budget IDs of a described transfer.
	 *
	 * @param array|null $transfer From describe_transfer().
	 * @return int[]
	 */
	private static function budget_ids( $transfer ) {
		return array( (int) ( $transfer['source_budget']['id'] ?? 0 ), (int) ( $transfer['target_budget']['id'] ?? 0 ) );
	}

	/**
	 * Refuse a balance change that involves an archived budget.
	 *
	 * @param int[]    $ids     Budgets on either side, before or after.
	 * @param Budget[] $budgets Locked budgets.
	 * @return WP_Error|null
	 */
	private static function refuse_archived( array $ids, array $budgets ) {
		$archived = array_filter(
			array_intersect_key( $budgets, array_flip( $ids ) ),
			static function ( $budget ) {
				return ! $budget->is_active;
			}
		);

		return $archived ? BudgetProtection::refusal( $archived ) : null;
	}

	/**
	 * Description of a transfer created with a sale.
	 *
	 * @param string|null $note The sale's note.
	 * @return string
	 */
	private static function transfer_description( $note ) {
		return '' === (string) $note ? __( 'Event cash income', 'fair-finance' ) : (string) $note;
	}

	/**
	 * The event's Finance tab.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return string|null Null while Fair Events is inactive.
	 */
	private static function event_finance_url( $event_date_id ) {
		return class_exists( '\\FairEvents\\Models\\EventDates' )
			? admin_url( 'admin.php?page=fair-events-manage-event&event_date_id=' . $event_date_id . '&tab=finance' )
			: null;
	}

	/**
	 * Amount in cents, for exact comparison.
	 *
	 * @param mixed $amount Amount.
	 * @return int
	 */
	private static function cents( $amount ) {
		return (int) round( (float) $amount * 100 );
	}

	/**
	 * The refusal of a direct change.
	 *
	 * @param array $sale Row.
	 * @return WP_Error
	 */
	private static function managed_by_event( array $sale ) {
		return new WP_Error(
			'rest_transfer_settles_sale',
			__( 'This transfer settles a cash sale of an event. Correct or delete the sale on the event’s Finance tab. Nothing was changed.', 'fair-finance' ),
			array(
				'status'        => 409,
				'event_date_id' => (int) $sale['event_date_id'],
			)
		);
	}

	/**
	 * A 409 with its message.
	 *
	 * @param string $code    Error code.
	 * @param string $message Translated message.
	 * @return WP_Error
	 */
	private static function conflict( $code, $message ) {
		return new WP_Error( $code, $message, array( 'status' => 409 ) );
	}

	/**
	 * A database failure, after which nothing was changed.
	 *
	 * @return WP_Error
	 */
	private static function failed() {
		return new WP_Error(
			'rest_settled_sale_failed',
			__( 'The cash sale and its transfer could not be saved. Nothing was changed. Try again.', 'fair-finance' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * A failed read must never pass as "no link".
	 *
	 * @return void
	 * @throws \RuntimeException On a database error.
	 */
	private static function assert_read() {
		global $wpdb;

		if ( $wpdb->last_error ) {
			throw new \RuntimeException( 'Settled sale read failed.' );
		}
	}
}
