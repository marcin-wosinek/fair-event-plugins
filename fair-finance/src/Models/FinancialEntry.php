<?php
/**
 * Financial Entry model for Fair Finance
 *
 * @package FairFinance
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- model layer reads/writes a custom table directly; caching is left to callers.
 */

namespace FairFinance\Models;

use FairEventsShared\Participants\LinkState;
use FairFinance\Database\Schema;
use FairFinance\Services\BudgetProtection;
use FairFinance\Services\SettledSales;

defined( 'WPINC' ) || die;

/**
 * Financial Entry model class
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class FinancialEntry {

	/**
	 * Payment source: cash handled at the event.
	 */
	const SOURCE_EVENT_CASH = 'event_cash';

	/**
	 * Payment source: an organizer's own cash or card.
	 */
	const SOURCE_PERSONAL_FUNDS = 'personal_funds';

	/**
	 * Every supported payment source.
	 *
	 * @var string[]
	 */
	const PAYMENT_SOURCES = array( self::SOURCE_EVENT_CASH, self::SOURCE_PERSONAL_FUNDS );

	/**
	 * Entry ID
	 *
	 * @var int
	 */
	public $id;

	/**
	 * Amount (positive value)
	 *
	 * @var float
	 */
	public $amount;

	/**
	 * Entry type: 'cost', 'income', or 'transfer'
	 *
	 * @var string
	 */
	public $entry_type;

	/**
	 * Entry date
	 *
	 * @var string
	 */
	public $entry_date;

	/**
	 * Description
	 *
	 * @var string|null
	 */
	public $description;

	/**
	 * Budget ID (foreign key)
	 *
	 * @var int|null
	 */
	public $budget_id;

	/**
	 * Transaction ID (legacy 1:1 match, kept for backward compatibility)
	 *
	 * @var int|null
	 */
	public $transaction_id;

	/**
	 * Transaction IDs (from junction table, supports 1:many matching)
	 *
	 * @var int[]
	 */
	public $transaction_ids = array();

	/**
	 * External reference for deduplication (e.g., from imported data)
	 *
	 * @var string|null
	 */
	public $external_reference;

	/**
	 * Parent entry ID (for split entries)
	 *
	 * @var int|null
	 */
	public $parent_entry_id;

	/**
	 * Event URL (link to local or external event)
	 *
	 * @var string|null
	 */
	public $event_url;

	/**
	 * Tag (optional free-text label for cross-cutting categorization)
	 *
	 * @var string|null
	 */
	public $tag;

	/**
	 * Event date ID (foreign key to fair_event_dates table)
	 *
	 * @var int|null
	 */
	public $event_date_id;

	/**
	 * Participant ID (foreign key to fair_audience_participants table)
	 *
	 * @var int|null
	 */
	public $participant_id;

	/**
	 * Why participant_id is empty, a LinkState value (#2943).
	 *
	 * @var string
	 */
	public $participant_link_state = LinkState::UNKNOWN;

	/**
	 * Where the money for this operation came from or went to:
	 * 'event_cash' or 'personal_funds'. NULL for entries recorded without a
	 * source (all entries created before the field existed), shown as
	 * "Unspecified" and never assumed to be cash.
	 *
	 * @var string|null
	 */
	public $payment_source;

	/**
	 * Name of the person who paid a personal-funds expense. Descriptive text
	 * only: no participant or user account is linked.
	 *
	 * @var string|null
	 */
	public $payer_name;

	/**
	 * Import source filename
	 *
	 * @var string|null
	 */
	public $import_source;

	/**
	 * Imported at timestamp
	 *
	 * @var string|null
	 */
	public $imported_at;

	/**
	 * Bank account the entry was imported from, when known
	 *
	 * @var int|null
	 */
	public $bank_account_id;

	/**
	 * Per-request cache of split parents' provenance, keyed by entry ID.
	 * Provenance is written once, at import, and never changes afterwards.
	 *
	 * @var array<int, array>
	 */
	private static $provenance_cache = array();

	/**
	 * Per-request cache of bank account summaries, keyed by account ID.
	 *
	 * @var array<int, array|null>
	 */
	private static $account_cache = array();

	/**
	 * WordPress user ID that created the entry (transfers only), or null
	 * when unknown, e.g. for entries created before schema version 5.
	 *
	 * @var int|null
	 */
	public $created_by;

	/**
	 * Budget whose archiving created this transfer, or null for every other
	 * entry. Kept through edits and after the budget is reactivated.
	 *
	 * @var int|null
	 */
	public $archive_budget_id;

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
		return Schema::get_financial_entries_table_name();
	}

	/**
	 * Run a write that can change budget balances, atomically.
	 *
	 * Rolls back when the write fails, would change an archived budget, or
	 * would change a transfer that settles an event's cash sale.
	 *
	 * @param int|null $entry_id Entry written to, or null when the write creates one and returns its ID.
	 * @param callable $write    Writes without opening or committing a transaction; returns false on failure.
	 * @return mixed|false|\WP_Error The write's result, false on failure, or the refusal.
	 */
	private static function guarded( $entry_id, callable $write ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );

		try {
			$before = null === $entry_id ? array() : BudgetProtection::entry_rows( $entry_id );
			$result = $write();

			if ( false !== $result ) {
				// An allocation is compared with its whole family, which stays
				// identifiable by its parent when the allocation is deleted.
				$family  = null === $entry_id ? $result : ( $before[0]['id'] ?? $entry_id );
				$after   = BudgetProtection::entry_rows( (int) $family );
				$refusal = SettledSales::refuse_direct_change( $before, $after ) ?? BudgetProtection::check( $before, $after );

				if ( $refusal ) {
					$wpdb->query( 'ROLLBACK' );
					return $refusal;
				}
				if ( false !== $wpdb->query( 'COMMIT' ) ) {
					return $result;
				}
			}
		} catch ( \RuntimeException $error ) {
			$result = false;
		}

		$wpdb->query( 'ROLLBACK' );
		return false;
	}

	/**
	 * Get entry by ID
	 *
	 * @param int $id Entry ID.
	 * @return FinancialEntry|null Entry object or null if not found.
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
	 * Get all entries
	 *
	 * @param string $order_by Column to order by (default 'entry_date').
	 * @param string $order    Order direction ASC or DESC (default 'DESC').
	 * @return FinancialEntry[] Array of FinancialEntry objects.
	 */
	public static function get_all( $order_by = 'entry_date', $order = 'DESC' ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Validate order_by to prevent SQL injection.
		$allowed_columns = array( 'id', 'amount', 'entry_type', 'entry_date', 'budget_id', 'transaction_id', 'created_at', 'updated_at' );
		if ( ! in_array( $order_by, $allowed_columns, true ) ) {
			$order_by = 'entry_date';
		}

		// Validate order direction.
		$order = strtoupper( $order ) === 'ASC' ? 'ASC' : 'DESC';

		$results = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i ORDER BY %i ' . $order . ', id DESC', // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
				$table_name,
				$order_by
			)
		);

		if ( ! $results ) {
			return array();
		}

		$entries = array();
		foreach ( $results as $result ) {
			$entries[] = self::hydrate( $result );
		}

		return $entries;
	}

	/**
	 * Get filtered entries with pagination
	 *
	 * @param array $filters {
	 *     Optional. Filter parameters.
	 *
	 *     @type string $date_from   Start date (Y-m-d format).
	 *     @type string $date_to     End date (Y-m-d format).
	 *     @type int    $budget_id   Filter by budget ID.
	 *     @type string $entry_type  Filter by type: 'cost' or 'income'.
	 *     @type bool   $unmatched   If true, only return entries without transaction_id.
	 *     @type bool   $own_costs   Leave out the legs of transfers that settle a cash sale.
	 *     @type int    $entry_id    Focus on this entry only; every other filter is ignored.
	 *     @type int    $per_page    Items per page (default 50).
	 *     @type int    $page        Page number (default 1).
	 * }
	 * @return array {
	 *     @type FinancialEntry[] $entries Array of entries.
	 *     @type int              $total   Total count of matching entries.
	 *     @type int              $pages   Total number of pages.
	 * }
	 */
	public static function get_filtered( $filters = array() ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$defaults = array(
			'date_from'     => null,
			'date_to'       => null,
			'budget_id'     => null,
			'event_url'     => null,
			'event_date_id' => null,
			'tag'           => null,
			'entry_type'    => null,
			'unmatched'     => false,
			'classified'    => false,
			'entry_id'      => null,
			'own_costs'     => false,
			'per_page'      => 50,
			'page'          => 1,
		);

		$filters = wp_parse_args( $filters, $defaults );

		// A focused entry takes precedence over every other filter.
		if ( ! empty( $filters['entry_id'] ) ) {
			$filters = wp_parse_args(
				array(
					'entry_id' => $filters['entry_id'],
					'per_page' => $filters['per_page'],
					'page'     => $filters['page'],
				),
				$defaults
			);
		}

		// Build WHERE clause.
		$where_clauses = array();
		$where_values  = array();

		// When filtering by a specific budget, event_url, event_date_id, or any tag filter (untagged included), include child entries matching that filter.
		// A focused entry is shown even when it is a split child.
		// Otherwise, exclude child entries (they are shown under their parent).
		$include_children = ( ! empty( $filters['budget_id'] ) && 'none' !== $filters['budget_id'] )
			|| ! empty( $filters['event_url'] )
			|| ! empty( $filters['event_date_id'] )
			|| ! empty( $filters['tag'] )
			|| ! empty( $filters['entry_id'] );
		if ( ! $include_children ) {
			$where_clauses[] = 'parent_entry_id IS NULL';
		}

		if ( ! empty( $filters['entry_id'] ) ) {
			$where_clauses[] = 'id = %d';
			$where_values[]  = (int) $filters['entry_id'];
		}

		if ( ! empty( $filters['budget_id'] ) ) {
			if ( 'none' === $filters['budget_id'] ) {
				// A split parent is awaiting a budget when any of its
				// allocations is, whatever the parent's own budget; other
				// entries (unsplit entries and allocation rows) only when
				// they have none themselves. EXISTS keeps one row per parent.
				$where_clauses[] = $wpdb->prepare(
					'( EXISTS (SELECT 1 FROM %i c WHERE c.parent_entry_id = %i.id AND c.budget_id IS NULL)'
					. ' OR ( budget_id IS NULL AND NOT EXISTS (SELECT 1 FROM %i c WHERE c.parent_entry_id = %i.id) ) )',
					$table_name,
					$table_name,
					$table_name,
					$table_name
				);
			} else {
				$where_clauses[] = 'budget_id = %d';
				$where_values[]  = (int) $filters['budget_id'];
			}
		}

		self::add_shared_clauses( $filters, $where_clauses, $where_values, false );

		if ( ! empty( $filters['own_costs'] ) ) {
			$where_clauses[] = $wpdb->prepare(
				'NOT EXISTS (SELECT 1 FROM %i ss WHERE ss.transfer_id = %i.parent_entry_id)',
				Schema::get_settled_sales_table_name(),
				$table_name
			);
		}

		if ( ! empty( $filters['tag'] ) ) {
			if ( 'none' === $filters['tag'] ) {
				// Untagged standalone entries, allocations and transfers. A
				// split parent's tag is always cleared, so it is excluded: its
				// allocations carry the tags and are listed (and counted)
				// themselves. A transfer parent carries its own tag.
				$where_clauses[] = $wpdb->prepare(
					"( tag IS NULL AND ( entry_type = 'transfer' OR NOT EXISTS (SELECT 1 FROM %i c WHERE c.parent_entry_id = %i.id) ) )",
					$table_name,
					$table_name
				);
			} else {
				$where_clauses[] = 'tag = %s';
				$where_values[]  = $filters['tag'];
			}

			// A transfer's legs share its tag. Outside a budget or event view,
			// which only legs can match, list the transfer once by its parent.
			$scoped_to_leg = ( ! empty( $filters['budget_id'] ) && 'none' !== $filters['budget_id'] )
				|| ! empty( $filters['event_url'] )
				|| ! empty( $filters['event_date_id'] );
			if ( ! $scoped_to_leg ) {
				$where_clauses[] = $wpdb->prepare(
					"NOT EXISTS (SELECT 1 FROM %i p WHERE p.id = %i.parent_entry_id AND p.entry_type = 'transfer')",
					$table_name,
					$table_name
				);
			}
		}

		$where_sql = '';
		if ( ! empty( $where_clauses ) ) {
			$where_sql = 'WHERE ' . implode( ' AND ', $where_clauses );
		}

		// Get total count.
		$count_sql = $wpdb->prepare( 'SELECT COUNT(*) FROM %i', $table_name );
		if ( ! empty( $where_values ) ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholder count is dynamic (one per $where_values entry).
			$count_sql .= ' ' . $wpdb->prepare( str_replace( '%i', '%%i', $where_sql ), ...$where_values );
		} elseif ( ! empty( $where_sql ) ) {
			$count_sql .= ' ' . $where_sql;
		}

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
		$total = (int) $wpdb->get_var( $count_sql );

		// Calculate pagination.
		$per_page = max( 1, (int) $filters['per_page'] );
		$page     = max( 1, (int) $filters['page'] );
		$offset   = ( $page - 1 ) * $per_page;
		$pages    = ceil( $total / $per_page );

		// Get entries.
		$query = $wpdb->prepare( 'SELECT * FROM %i', $table_name );
		if ( ! empty( $where_values ) ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholder count is dynamic (one per $where_values entry).
			$query .= ' ' . $wpdb->prepare( str_replace( '%i', '%%i', $where_sql ), ...$where_values );
		} elseif ( ! empty( $where_sql ) ) {
			$query .= ' ' . $where_sql;
		}
		$allowed_orderby = array( 'entry_date', 'amount', 'budget_id', 'imported_at' );
		$orderby         = ! empty( $filters['orderby'] ) && in_array( $filters['orderby'], $allowed_orderby, true )
			? $filters['orderby']
			: 'entry_date';
		$order           = ! empty( $filters['order'] ) && 'asc' === strtolower( $filters['order'] ) ? 'ASC' : 'DESC';

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $order is validated against an ASC/DESC allowlist above.
		$query .= $wpdb->prepare( " ORDER BY %i $order, id DESC LIMIT %d OFFSET %d", $orderby, $per_page, $offset );

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
		$results = $wpdb->get_results( $query );

		$entries = array();
		if ( $results ) {
			foreach ( $results as $result ) {
				$entries[] = self::hydrate( $result );
			}
		}

		return array(
			'entries' => $entries,
			'total'   => $total,
			'pages'   => (int) $pages,
		);
	}

	/**
	 * Add the filter conditions the entries list and the tag totals share.
	 *
	 * Covers dates, event, entry type, the classified flag and unmatched
	 * status. Allocations carry their parent's date and type but not its
	 * payment source or reconciliation records, so when `$by_owner` is true
	 * those two checks look at the split parent an allocation belongs to.
	 *
	 * @param array $filters       Normalized filters.
	 * @param array $where_clauses WHERE clauses, extended in place.
	 * @param array $where_values  Placeholder values, extended in place.
	 * @param bool  $by_owner      Evaluate classified and unmatched on the parent of an allocation.
	 * @return void
	 */
	private static function add_shared_clauses( $filters, &$where_clauses, &$where_values, $by_owner ) {
		global $wpdb;

		$table_name = self::get_table_name();
		$owner_id   = $by_owner ? 'COALESCE(' . $table_name . '.parent_entry_id, ' . $table_name . '.id)' : $table_name . '.id';

		if ( ! empty( $filters['date_from'] ) ) {
			$where_clauses[] = 'entry_date >= %s';
			$where_values[]  = $filters['date_from'];
		}

		if ( ! empty( $filters['date_to'] ) ) {
			$where_clauses[] = 'entry_date <= %s';
			$where_values[]  = $filters['date_to'];
		}

		self::add_event_clauses( $filters, $where_clauses, $where_values );

		if ( ! empty( $filters['entry_type'] ) && in_array( $filters['entry_type'], array( 'cost', 'income', 'transfer' ), true ) ) {
			$where_clauses[] = 'entry_type = %s';
			$where_values[]  = $filters['entry_type'];
		}

		if ( ! empty( $filters['classified'] ) ) {
			if ( $by_owner ) {
				$where_clauses[] = $wpdb->prepare(
					// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared -- $owner_id is built from Schema::get_*_table_name() and is not user input.
					'EXISTS (SELECT 1 FROM %i o WHERE o.id = ' . $owner_id . ' AND o.payment_source IS NOT NULL)',
					$table_name
				);
			} else {
				$where_clauses[] = 'payment_source IS NOT NULL';
			}
		}

		if ( ! empty( $filters['unmatched'] ) ) {
			$where_clauses[] = $wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared -- $owner_id is built from Schema::get_*_table_name() and is not user input.
				'NOT EXISTS (SELECT 1 FROM %i d WHERE d.entry_id = ' . $owner_id . ')',
				Schema::reconciliation_table( 'decisions' )
			);

			if ( class_exists( '\\FairPaymentsConnector\\Database\\Schema' ) ) {
				$junction_table  = \FairPaymentsConnector\Database\Schema::get_entry_transactions_table_name();
				$where_clauses[] = $wpdb->prepare(
					// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared -- $owner_id is built from Schema::get_*_table_name() and is not user input.
					'NOT EXISTS (SELECT 1 FROM %i WHERE entry_id = ' . $owner_id . ')',
					$junction_table
				);
			}
		}
	}

	/**
	 * Add the event filter conditions to a WHERE clause.
	 *
	 * A selected local event date matches entries linked to it by ID, plus
	 * entries that carry only a URL (no event date ID) exactly equal to the
	 * event date's resolved display URL. Entries assigned to another event
	 * date stay excluded even when their URL matches.
	 *
	 * @param array $filters       Filters with optional event_url and event_date_id.
	 * @param array $where_clauses WHERE clauses, extended in place.
	 * @param array $where_values  Placeholder values, extended in place.
	 * @return void
	 */
	private static function add_event_clauses( $filters, &$where_clauses, &$where_values ) {
		if ( ! empty( $filters['event_url'] ) ) {
			$where_clauses[] = 'event_url = %s';
			$where_values[]  = $filters['event_url'];
		}

		if ( empty( $filters['event_date_id'] ) ) {
			return;
		}

		$event_date_id = (int) $filters['event_date_id'];
		$display_url   = self::get_event_date_display_url( $event_date_id );

		if ( $display_url ) {
			$where_clauses[] = '( event_date_id = %d OR ( event_date_id IS NULL AND event_url = %s ) )';
			$where_values[]  = $event_date_id;
			$where_values[]  = $display_url;
			return;
		}

		$where_clauses[] = 'event_date_id = %d';
		$where_values[]  = $event_date_id;
	}

	/**
	 * Resolve a local event date's display URL.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return string|null The display URL, or null when Fair Events is
	 *                     unavailable or the event date has no link.
	 */
	public static function get_event_date_display_url( $event_date_id ) {
		if ( ! class_exists( '\\FairEvents\\Models\\EventDates' ) ) {
			return null;
		}

		$event_date = \FairEvents\Models\EventDates::get_by_id( $event_date_id );
		if ( ! $event_date ) {
			return null;
		}

		$display_url = $event_date->get_display_url();

		return $display_url ? (string) $display_url : null;
	}

	/**
	 * Get totals (sum of costs, income, and balance)
	 *
	 * @param array $filters Same filters as get_filtered (excluding pagination).
	 * @return array {
	 *     @type float $total_cost   Sum of all costs.
	 *     @type float $total_income Sum of all income.
	 *     @type float $balance      Income minus costs.
	 * }
	 */
	public static function get_totals( $filters = array() ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Build WHERE clause (same as get_filtered but without pagination).
		$where_clauses = array();
		$where_values  = array();

		if ( ! empty( $filters['entry_id'] ) ) {
			// A focused entry takes precedence over every other filter and is
			// counted once by its own amount, even when it is a split parent.
			$where_clauses[] = 'id = %d';
			$where_values[]  = (int) $filters['entry_id'];
			$filters         = array();
		} else {
			// Exclude entries that are parents (have children). Count children instead,
			// to avoid double-counting.
			$where_clauses[] = 'id NOT IN (SELECT DISTINCT parent_entry_id FROM ' . $table_name . ' WHERE parent_entry_id IS NOT NULL)';
		}

		if ( ! empty( $filters['date_from'] ) ) {
			$where_clauses[] = 'entry_date >= %s';
			$where_values[]  = $filters['date_from'];
		}

		if ( ! empty( $filters['date_to'] ) ) {
			$where_clauses[] = 'entry_date <= %s';
			$where_values[]  = $filters['date_to'];
		}

		if ( ! empty( $filters['budget_id'] ) ) {
			if ( 'none' === $filters['budget_id'] ) {
				$where_clauses[] = 'budget_id IS NULL';
			} else {
				$where_clauses[] = 'budget_id = %d';
				$where_values[]  = (int) $filters['budget_id'];
			}
		}

		self::add_event_clauses( $filters, $where_clauses, $where_values );

		if ( ! empty( $filters['tag'] ) ) {
			if ( 'none' === $filters['tag'] ) {
				$where_clauses[] = 'tag IS NULL';
			} else {
				$where_clauses[] = 'tag = %s';
				$where_values[]  = $filters['tag'];
			}
		}

		if ( ! empty( $filters['unmatched'] ) ) {
			$where_clauses[] = $wpdb->prepare(
				'NOT EXISTS (SELECT 1 FROM %i d WHERE d.entry_id = %i.id)',
				Schema::reconciliation_table( 'decisions' ),
				$table_name
			);
		}

		if ( ! empty( $filters['unmatched'] ) && class_exists( '\\FairPaymentsConnector\\Database\\Schema' ) ) {
			$junction_table  = \FairPaymentsConnector\Database\Schema::get_entry_transactions_table_name();
			$where_clauses[] = $wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared -- $table_name comes from Schema::get_*_table_name() and is not user input.
				'NOT EXISTS (SELECT 1 FROM %i WHERE entry_id = ' . $table_name . '.id)',
				$junction_table
			);
		}

		$where_sql = '';
		if ( ! empty( $where_clauses ) ) {
			$where_sql = 'WHERE ' . implode( ' AND ', $where_clauses );
		}

		// Get cost total.
		$cost_sql = $wpdb->prepare( 'SELECT COALESCE(SUM(amount), 0) FROM %i', $table_name );
		if ( ! empty( $where_values ) ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholder count is dynamic (one per $where_values entry).
			$cost_where = $wpdb->prepare( str_replace( '%i', '%%i', $where_sql ), ...$where_values );
			$cost_sql  .= ' ' . $cost_where . " AND entry_type = 'cost'";
		} elseif ( ! empty( $where_sql ) ) {
			$cost_sql .= ' ' . $where_sql . " AND entry_type = 'cost'";
		} else {
			$cost_sql .= " WHERE entry_type = 'cost'";
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
		$total_cost = (float) $wpdb->get_var( $cost_sql );

		// Get income total.
		$income_sql = $wpdb->prepare( 'SELECT COALESCE(SUM(amount), 0) FROM %i', $table_name );
		if ( ! empty( $where_values ) ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholder count is dynamic (one per $where_values entry).
			$income_where = $wpdb->prepare( str_replace( '%i', '%%i', $where_sql ), ...$where_values );
			$income_sql  .= ' ' . $income_where . " AND entry_type = 'income'";
		} elseif ( ! empty( $where_sql ) ) {
			$income_sql .= ' ' . $where_sql . " AND entry_type = 'income'";
		} else {
			$income_sql .= " WHERE entry_type = 'income'";
		}
		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
		$total_income = (float) $wpdb->get_var( $income_sql );

		return array(
			'total_cost'   => $total_cost,
			'total_income' => $total_income,
			'balance'      => $total_income - $total_cost,
		);
	}

	/**
	 * Count entries awaiting a budget
	 *
	 * Counts standalone entries and split allocations without a budget,
	 * across all dates and entry types.
	 *
	 * @return int|null Number of unbudgeted entries, or null if the query failed.
	 */
	public static function count_unbudgeted() {
		global $wpdb;

		$table_name = self::get_table_name();

		// Split parents are excluded: their allocations are counted instead,
		// matching get_totals_by_budget().
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$count = $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i WHERE budget_id IS NULL AND id NOT IN (SELECT DISTINCT parent_entry_id FROM %i WHERE parent_entry_id IS NOT NULL)',
				$table_name,
				$table_name
			)
		);

		if ( null === $count || '' !== $wpdb->last_error ) {
			return null;
		}

		return (int) $count;
	}

	/**
	 * Get totals grouped by budget
	 *
	 * @return array Array with budget_id as key and totals as value.
	 */
	public static function get_totals_by_budget() {
		global $wpdb;

		$table_name = self::get_table_name();

		// Get totals grouped by budget_id and entry_type.
		// Exclude parent entries that have children (to avoid double-counting).
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$results = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT budget_id, entry_type, SUM(amount) as total, COUNT(*) as count FROM %i WHERE id NOT IN (SELECT DISTINCT parent_entry_id FROM %i WHERE parent_entry_id IS NOT NULL) GROUP BY budget_id, entry_type',
				$table_name,
				$table_name
			)
		);

		$stats = array();

		foreach ( $results as $row ) {
			$budget_key = null === $row->budget_id ? 'unbudgeted' : (int) $row->budget_id;

			if ( ! isset( $stats[ $budget_key ] ) ) {
				$stats[ $budget_key ] = array(
					'total_cost'   => 0.0,
					'total_income' => 0.0,
					'cost_count'   => 0,
					'income_count' => 0,
				);
			}

			if ( 'cost' === $row->entry_type ) {
				$stats[ $budget_key ]['total_cost'] = (float) $row->total;
				$stats[ $budget_key ]['cost_count'] = (int) $row->count;
			} else {
				$stats[ $budget_key ]['total_income'] = (float) $row->total;
				$stats[ $budget_key ]['income_count'] = (int) $row->count;
			}
		}

		// Calculate balance for each.
		foreach ( $stats as $key => $data ) {
			$stats[ $key ]['balance']     = $data['total_income'] - $data['total_cost'];
			$stats[ $key ]['total_count'] = $data['cost_count'] + $data['income_count'];
		}

		return $stats;
	}

	/**
	 * Create a new financial entry
	 *
	 * @param float       $amount         Entry amount (positive value).
	 * @param string      $entry_type     Entry type: 'cost' or 'income'.
	 * @param string      $entry_date     Entry date (Y-m-d format).
	 * @param string|null $description    Entry description.
	 * @param int|null    $budget_id      Budget ID.
	 * @param int|null    $transaction_id Transaction ID.
	 * @param string|null $event_url      Event URL.
	 * @param int|null    $event_date_id  Event date ID.
	 * @param string|null $tag            Optional tag label.
	 * @param array|null  $payment        Optional payment metadata with
	 *                                    `payment_source` and `payer_name`;
	 *                                    null leaves both unset.
	 * @return int|false|\WP_Error The entry ID on success, false on failure, or the refusal naming an archived budget.
	 */
	public static function create( $amount, $entry_type, $entry_date, $description = null, $budget_id = null, $transaction_id = null, $event_url = null, $event_date_id = null, $tag = null, $payment = null ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Validate entry_type.
		if ( ! in_array( $entry_type, array( 'cost', 'income', 'transfer' ), true ) ) {
			return false;
		}

		$data = array(
			'amount'         => abs( (float) $amount ),
			'entry_type'     => $entry_type,
			'entry_date'     => $entry_date,
			'description'    => $description,
			'budget_id'      => $budget_id ? (int) $budget_id : null,
			'transaction_id' => $transaction_id ? (int) $transaction_id : null,
			'event_url'      => $event_url ? $event_url : null,
			'event_date_id'  => $event_date_id ? (int) $event_date_id : null,
			'tag'            => $tag ? sanitize_text_field( $tag ) : null,
		);

		$format = array( '%f', '%s', '%s', '%s', '%d', '%d', '%s', '%d', '%s' );

		if ( is_array( $payment ) ) {
			$data['payment_source'] = self::normalize_payment_source( $payment['payment_source'] ?? null );
			$data['payer_name']     = self::SOURCE_PERSONAL_FUNDS === $data['payment_source'] && isset( $payment['payer_name'] )
				? sanitize_text_field( $payment['payer_name'] )
				: null;
			$format[]               = '%s';
			$format[]               = '%s';
		}

		return self::guarded(
			null,
			static function () use ( $wpdb, $table_name, $data, $format ) {
				return $wpdb->insert( $table_name, $data, $format ) ? $wpdb->insert_id : false;
			}
		);
	}

	/**
	 * Update a financial entry
	 *
	 * @param int         $id             Entry ID.
	 * @param float       $amount         Entry amount (positive value).
	 * @param string      $entry_type     Entry type: 'cost' or 'income'.
	 * @param string      $entry_date     Entry date (Y-m-d format).
	 * @param string|null $description    Entry description.
	 * @param int|null    $budget_id      Budget ID.
	 * @param int|null    $transaction_id Transaction ID.
	 * @param string|null $event_url      Event URL.
	 * @param int|null    $event_date_id  Event date ID.
	 * @param string|null $tag            Optional tag label.
	 * @param array|null  $payment        Optional payment metadata with
	 *                                    `payment_source` and `payer_name`;
	 *                                    null leaves the stored values alone.
	 * @return bool|\WP_Error True on success, false on failure, or the refusal naming an archived budget.
	 */
	public static function update( $id, $amount, $entry_type, $entry_date, $description = null, $budget_id = null, $transaction_id = null, $event_url = null, $event_date_id = null, $tag = null, $payment = null ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Validate entry_type.
		if ( ! in_array( $entry_type, array( 'cost', 'income', 'transfer' ), true ) ) {
			return false;
		}

		$data = array(
			'amount'         => abs( (float) $amount ),
			'entry_type'     => $entry_type,
			'entry_date'     => $entry_date,
			'description'    => $description,
			'budget_id'      => $budget_id ? (int) $budget_id : null,
			'transaction_id' => $transaction_id ? (int) $transaction_id : null,
			'event_url'      => $event_url ? $event_url : null,
			'event_date_id'  => $event_date_id ? (int) $event_date_id : null,
			'tag'            => $tag ? sanitize_text_field( $tag ) : null,
		);

		$format = array( '%f', '%s', '%s', '%s', '%d', '%d', '%s', '%d', '%s' );

		if ( is_array( $payment ) ) {
			$data['payment_source'] = self::normalize_payment_source( $payment['payment_source'] ?? null );
			$data['payer_name']     = self::SOURCE_PERSONAL_FUNDS === $data['payment_source'] && isset( $payment['payer_name'] )
				? sanitize_text_field( $payment['payer_name'] )
				: null;
			$format[]               = '%s';
			$format[]               = '%s';

			// A bank import keeps its stored classification: it can never
			// become event cash or personal funds, and a legacy one is not
			// rewritten here. Callers pass null to leave it alone.
			$existing = self::get_by_id( $id );
			if ( $existing && $existing->is_bank_import()
				&& ( $data['payment_source'] !== $existing->payment_source || $data['payer_name'] !== $existing->payer_name ) ) {
				return false;
			}
		}

		return self::guarded(
			$id,
			static function () use ( $wpdb, $table_name, $data, $format, $id ) {
				return false !== $wpdb->update( $table_name, $data, array( 'id' => $id ), $format, array( '%d' ) );
			}
		);
	}

	/**
	 * Delete a financial entry
	 *
	 * @param int $id Entry ID.
	 * @return bool|\WP_Error True on success, false on failure, or the refusal naming an archived budget.
	 */
	public static function delete( $id ) {
		return self::guarded(
			$id,
			static function () use ( $id ) {
				return self::write_delete( $id );
			}
		);
	}

	/**
	 * Delete an entry and its children inside the caller's transaction.
	 *
	 * @param int $id Entry ID.
	 * @return bool True on success, false on failure.
	 */
	public static function write_delete( $id ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Cascade delete children before parent.
		return false !== $wpdb->delete( $table_name, array( 'parent_entry_id' => $id ), array( '%d' ) )
			&& false !== $wpdb->delete( $table_name, array( 'id' => $id ), array( '%d' ) );
	}

	/**
	 * Match entry to a transaction
	 *
	 * @param int $id             Entry ID.
	 * @param int $transaction_id Transaction ID.
	 * @return bool True on success, false on failure.
	 */
	public static function match_transaction( $id, $transaction_id ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Write to junction table (source of truth) when connector is active.
		if ( class_exists( '\\FairPaymentsConnector\\Models\\EntryTransaction' ) ) {
			\FairPaymentsConnector\Models\EntryTransaction::link( $id, $transaction_id );
		}

		// Also update legacy column for backward compatibility.
		$result = $wpdb->update(
			$table_name,
			array( 'transaction_id' => (int) $transaction_id ),
			array( 'id' => $id ),
			array( '%d' ),
			array( '%d' )
		);

		return false !== $result;
	}

	/**
	 * Match entry to multiple transactions
	 *
	 * @param int   $id              Entry ID.
	 * @param int[] $transaction_ids Array of transaction IDs.
	 * @return bool True on success, false on failure.
	 */
	public static function match_transactions( $id, $transaction_ids ) {
		if ( class_exists( '\\FairPaymentsConnector\\Models\\EntryTransaction' ) ) {
			foreach ( $transaction_ids as $transaction_id ) {
				\FairPaymentsConnector\Models\EntryTransaction::link( $id, (int) $transaction_id );
			}
		}

		// Update legacy column with the first transaction ID.
		if ( ! empty( $transaction_ids ) ) {
			global $wpdb;
			$table_name = self::get_table_name();

			$wpdb->update(
				$table_name,
				array( 'transaction_id' => (int) $transaction_ids[0] ),
				array( 'id' => $id ),
				array( '%d' ),
				array( '%d' )
			);
		}

		return true;
	}

	/**
	 * Unmatch entry from all transactions
	 *
	 * Clears the junction links and the legacy column atomically, so a failed
	 * write never leaves the two representations disagreeing. An entry that
	 * is already unmatched succeeds as a no-op, which keeps retries safe.
	 * Financial records, transactions and split allocations are untouched.
	 *
	 * @param int $id Entry ID.
	 * @return bool True on success, false on failure.
	 */
	public static function unmatch_transaction( $id ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$wpdb->query( 'START TRANSACTION' );

		// Clear junction table when connector is active.
		if ( class_exists( '\\FairPaymentsConnector\\Models\\EntryTransaction' )
			&& ! \FairPaymentsConnector\Models\EntryTransaction::unlink_all_for_entry( $id ) ) {
			$wpdb->query( 'ROLLBACK' );
			return false;
		}

		// Clear legacy column.
		$result = $wpdb->update(
			$table_name,
			array( 'transaction_id' => null ),
			array( 'id' => $id ),
			array( '%d' ),
			array( '%d' )
		);

		if ( false === $result ) {
			$wpdb->query( 'ROLLBACK' );
			return false;
		}

		$wpdb->query( 'COMMIT' );

		return true;
	}

	/**
	 * Unmatch a single transaction from an entry
	 *
	 * @param int $id             Entry ID.
	 * @param int $transaction_id Transaction ID to unlink.
	 * @return bool True on success, false on failure.
	 */
	public static function unmatch_single_transaction( $id, $transaction_id ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$remaining = array();

		if ( class_exists( '\\FairPaymentsConnector\\Models\\EntryTransaction' ) ) {
			\FairPaymentsConnector\Models\EntryTransaction::unlink( $id, $transaction_id );
			$remaining = \FairPaymentsConnector\Models\EntryTransaction::get_transaction_ids_for_entry( $id );
		}

		// Update legacy column: set to first remaining linked transaction or null.
		$wpdb->update(
			$table_name,
			array( 'transaction_id' => ! empty( $remaining ) ? $remaining[0] : null ),
			array( 'id' => $id ),
			array( '%d' ),
			array( '%d' )
		);

		return true;
	}

	/**
	 * Check if an external reference already exists
	 *
	 * @param string $external_reference The external reference to check.
	 * @return bool True if exists, false otherwise.
	 */
	public static function external_reference_exists( $external_reference ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$result = $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i WHERE external_reference = %s',
				$table_name,
				$external_reference
			)
		);

		return (int) $result > 0;
	}

	/**
	 * Create an entry with external reference (for imports)
	 *
	 * @param float       $amount             Entry amount (positive value).
	 * @param string      $entry_type         Entry type: 'cost' or 'income'.
	 * @param string      $entry_date         Entry date (Y-m-d format).
	 * @param string      $external_reference External reference for deduplication.
	 * @param string|null $description        Entry description.
	 * @param int|null    $budget_id          Budget ID.
	 * @param string|null $import_source      Import source filename.
	 * @param int|null    $bank_account_id    Bank account the entry comes from, already validated; null when unknown.
	 * @return int|false|\WP_Error The entry ID on success, false on failure, or the refusal naming an archived budget.
	 */
	public static function create_with_external_reference( $amount, $entry_type, $entry_date, $external_reference, $description = null, $budget_id = null, $import_source = null, $bank_account_id = null ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Validate entry_type.
		if ( ! in_array( $entry_type, array( 'cost', 'income' ), true ) ) {
			return false;
		}

		// Check if external reference already exists.
		if ( self::external_reference_exists( $external_reference ) ) {
			return false;
		}

		$data = array(
			'amount'             => abs( (float) $amount ),
			'entry_type'         => $entry_type,
			'entry_date'         => $entry_date,
			'description'        => $description,
			'budget_id'          => $budget_id ? (int) $budget_id : null,
			'external_reference' => $external_reference,
			'import_source'      => $import_source,
			'imported_at'        => current_time( 'mysql' ),
			'bank_account_id'    => $bank_account_id ? (int) $bank_account_id : null,
		);

		$format = array( '%f', '%s', '%s', '%s', '%d', '%s', '%s', '%s', '%d' );

		return self::guarded(
			null,
			static function () use ( $wpdb, $table_name, $data, $format ) {
				return $wpdb->insert( $table_name, $data, $format ) ? $wpdb->insert_id : false;
			}
		);
	}

	/**
	 * Get child entries for a parent entry
	 *
	 * @param int $parent_id Parent entry ID.
	 * @return FinancialEntry[] Array of child entries.
	 */
	public static function get_children( $parent_id ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$results = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE parent_entry_id = %d ORDER BY id ASC',
				$table_name,
				$parent_id
			)
		);

		if ( ! $results ) {
			return array();
		}

		$entries = array();
		foreach ( $results as $result ) {
			$entries[] = self::hydrate( $result );
		}

		return $entries;
	}

	/**
	 * Check if an entry has children (is a split parent)
	 *
	 * @param int $id Entry ID.
	 * @return bool True if entry has children.
	 */
	public static function has_children( $id ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$count = $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i WHERE parent_entry_id = %d',
				$table_name,
				$id
			)
		);

		return (int) $count > 0;
	}

	/**
	 * Split an entry into multiple budget allocations
	 *
	 * @param int   $id          Entry ID to split.
	 * @param array $allocations Array of allocations, each with budget_id, amount, description.
	 * @return int[]|false|\WP_Error New child entry IDs on success, false on failure, or the refusal naming an archived budget.
	 */
	public static function split_entry( $id, $allocations ) {
		// Validate the entry exists.
		$entry = self::get_by_id( $id );
		if ( ! $entry ) {
			return false;
		}

		// Cannot split a child entry.
		if ( $entry->parent_entry_id ) {
			return false;
		}

		// Cannot split an already-split entry.
		if ( self::has_children( $id ) ) {
			return false;
		}

		return self::guarded(
			$id,
			static function () use ( $entry, $allocations ) {
				return self::write_split( $entry, $allocations );
			}
		);
	}

	/**
	 * Write a split inside the caller's database transaction.
	 *
	 * Issues no START TRANSACTION or COMMIT of its own, so a reconciliation
	 * can roll the split back together with its links and history. The
	 * caller validates that the entry is an unsplit parent.
	 *
	 * @param FinancialEntry $entry       Parent entry.
	 * @param array          $allocations Allocations, each with amount, description, budget_id, event_url, event_date_id and tag.
	 * @return int[]|false New child entry IDs, or false when any write failed.
	 */
	public static function write_split( $entry, $allocations ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Clear budget, event_url, event_date_id, and tag on parent — they are now on the children.
		$cleared = $wpdb->update(
			$table_name,
			array(
				'budget_id'     => null,
				'event_url'     => null,
				'event_date_id' => null,
				'tag'           => null,
			),
			array( 'id' => $entry->id ),
			array( '%d', '%s', '%d', '%s' ),
			array( '%d' )
		);

		if ( false === $cleared ) {
			return false;
		}

		return self::write_children( $entry, $allocations );
	}

	/**
	 * Insert allocations under a parent inside the caller's transaction.
	 *
	 * @param FinancialEntry $entry       Parent entry.
	 * @param array          $allocations Allocations, each with amount, description, budget_id, event_url, event_date_id and tag.
	 * @return int[]|false New child entry IDs, or false when any write failed.
	 */
	private static function write_children( $entry, $allocations ) {
		global $wpdb;

		$table_name = self::get_table_name();
		$child_ids  = array();

		foreach ( $allocations as $allocation ) {
			$data = array(
				'amount'          => (float) $allocation['amount'],
				'entry_type'      => $entry->entry_type,
				'entry_date'      => $entry->entry_date,
				'description'     => isset( $allocation['description'] ) ? $allocation['description'] : $entry->description,
				'budget_id'       => ! empty( $allocation['budget_id'] ) ? (int) $allocation['budget_id'] : null,
				'transaction_id'  => $entry->transaction_id,
				'parent_entry_id' => $entry->id,
				'event_url'       => ! empty( $allocation['event_url'] ) ? $allocation['event_url'] : null,
				'event_date_id'   => ! empty( $allocation['event_date_id'] ) ? (int) $allocation['event_date_id'] : null,
				'tag'             => self::allocation_tag( $allocation, $entry->tag ),
			);

			$format = array( '%f', '%s', '%s', '%s', '%d', '%d', '%d', '%s', '%d', '%s' );

			if ( ! $wpdb->insert( $table_name, $data, $format ) ) {
				return false;
			}

			$child_ids[] = (int) $wpdb->insert_id;
		}

		return $child_ids;
	}

	/**
	 * Resolve the tag stored on a split allocation.
	 *
	 * An allocation that omits `tag` falls back to the given tag (the
	 * parent's), as callers that predate per-allocation tags expect. An
	 * explicit null or empty tag leaves the allocation untagged.
	 *
	 * @param array       $allocation   Allocation data.
	 * @param string|null $fallback_tag Tag used when the allocation omits one.
	 * @return string|null Tag to store, or null for untagged.
	 */
	private static function allocation_tag( $allocation, $fallback_tag ) {
		if ( ! array_key_exists( 'tag', $allocation ) ) {
			return $fallback_tag ? $fallback_tag : null;
		}

		$tag = is_string( $allocation['tag'] ) ? sanitize_text_field( $allocation['tag'] ) : '';

		return '' === $tag ? null : $tag;
	}

	/**
	 * Why the allocation IDs of a split update cannot be applied, if they cannot.
	 *
	 * An allocation that carries an `id` updates that existing allocation; one
	 * without an `id` is new. Each ID may appear once and must belong to this
	 * parent.
	 *
	 * @param int   $id          Parent entry ID.
	 * @param array $allocations Submitted allocations.
	 * @param bool  $lock        Lock the existing allocations.
	 * @return string|null 'duplicate' or 'foreign', or null when the IDs are valid.
	 */
	public static function split_id_error( $id, $allocations, $lock = false ) {
		global $wpdb;

		$query = $lock
			? $wpdb->prepare( 'SELECT id FROM %i WHERE parent_entry_id = %d FOR UPDATE', self::get_table_name(), $id )
			: $wpdb->prepare( 'SELECT id FROM %i WHERE parent_entry_id = %d', self::get_table_name(), $id );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.NotPrepared -- $query is prepared above.
		$existing = array_map( 'intval', $wpdb->get_col( $query ) );

		$seen = array();
		foreach ( $allocations as $allocation ) {
			if ( ! isset( $allocation['id'] ) || null === $allocation['id'] ) {
				continue;
			}
			$child_id = (int) $allocation['id'];
			if ( isset( $seen[ $child_id ] ) ) {
				return 'duplicate';
			}
			if ( ! in_array( $child_id, $existing, true ) ) {
				return 'foreign';
			}
			$seen[ $child_id ] = true;
		}

		return null;
	}

	/**
	 * Update an existing split atomically, keeping each allocation's identity.
	 *
	 * An allocation with an `id` updates that allocation in place: only the
	 * fields it carries change, so its tag (including an intentional absence
	 * of one), participant and any other field the editor does not show are
	 * kept. Allocations without an `id` are inserted, and existing allocations
	 * the update no longer lists are deleted. Keeping IDs keeps the
	 * allocations identifiable to settlement reconciliation.
	 *
	 * @param int   $id          Parent entry ID.
	 * @param array $allocations Allocations, each with an optional id, amount, and optional description, budget_id, event_url, event_date_id and tag.
	 * @return int[]|false|\WP_Error Child entry IDs in submission order on success, false on failure or invalid IDs, or the refusal naming an archived budget.
	 */
	public static function update_split( $id, $allocations ) {
		// Validate the entry exists.
		$entry = self::get_by_id( $id );
		if ( ! $entry ) {
			return false;
		}

		// Must already be split.
		if ( ! self::has_children( $id ) ) {
			return false;
		}

		return self::guarded(
			$id,
			static function () use ( $entry, $allocations ) {
				return self::write_split_update( $entry, $allocations );
			}
		);
	}

	/**
	 * Write a split update inside the caller's transaction.
	 *
	 * @param FinancialEntry $entry       Split parent.
	 * @param array          $allocations See update_split().
	 * @return int[]|false Child entry IDs in submission order, or false when the IDs are invalid or any write failed.
	 */
	private static function write_split_update( $entry, $allocations ) {
		global $wpdb;

		$table_name = self::get_table_name();
		$id         = $entry->id;

		// Revalidate the submitted IDs against the locked allocations.
		if ( null !== self::split_id_error( $id, $allocations, true ) ) {
			return false;
		}

		// Ensure parent has no budget, event_url, event_date_id, or tag — they are on the children.
		$cleared = $wpdb->update(
			$table_name,
			array(
				'budget_id'     => null,
				'event_url'     => null,
				'event_date_id' => null,
				'tag'           => null,
			),
			array( 'id' => $id ),
			array( '%d', '%s', '%d', '%s' ),
			array( '%d' )
		);

		if ( false === $cleared ) {
			return false;
		}

		$kept = array();
		foreach ( $allocations as $allocation ) {
			if ( isset( $allocation['id'] ) && null !== $allocation['id'] ) {
				$kept[] = (int) $allocation['id'];
			}
		}

		// Delete only the allocations the update no longer lists.
		foreach ( self::get_children( $id ) as $child ) {
			if ( in_array( (int) $child->id, $kept, true ) ) {
				continue;
			}
			$deleted = $wpdb->delete(
				$table_name,
				array(
					'id'              => (int) $child->id,
					'parent_entry_id' => $id,
				),
				array( '%d', '%d' )
			);
			if ( 1 !== $deleted ) {
				return false;
			}
		}

		$child_ids = array();
		$formats   = array(
			'amount'        => '%f',
			'description'   => '%s',
			'budget_id'     => '%d',
			'event_url'     => '%s',
			'event_date_id' => '%d',
			'tag'           => '%s',
		);

		foreach ( $allocations as $allocation ) {
			if ( ! isset( $allocation['id'] ) || null === $allocation['id'] ) {
				$inserted = self::write_children( $entry, array( $allocation ) );
				if ( false === $inserted ) {
					return false;
				}
				$child_ids[] = $inserted[0];
				continue;
			}

			// Update only the fields this allocation carries.
			$data = array( 'amount' => (float) $allocation['amount'] );
			if ( array_key_exists( 'description', $allocation ) ) {
				$data['description'] = $allocation['description'];
			}
			if ( array_key_exists( 'budget_id', $allocation ) ) {
				$data['budget_id'] = ! empty( $allocation['budget_id'] ) ? (int) $allocation['budget_id'] : null;
			}
			if ( array_key_exists( 'event_url', $allocation ) ) {
				$data['event_url'] = ! empty( $allocation['event_url'] ) ? $allocation['event_url'] : null;
			}
			if ( array_key_exists( 'event_date_id', $allocation ) ) {
				$data['event_date_id'] = ! empty( $allocation['event_date_id'] ) ? (int) $allocation['event_date_id'] : null;
			}
			if ( array_key_exists( 'tag', $allocation ) ) {
				// An explicit empty tag clears it; it never falls back to another tag.
				$data['tag'] = self::allocation_tag( $allocation, null );
			}

			$updated = $wpdb->update(
				$table_name,
				$data,
				array(
					'id'              => (int) $allocation['id'],
					'parent_entry_id' => $id,
				),
				array_map(
					static function ( $field ) use ( $formats ) {
						return $formats[ $field ];
					},
					array_keys( $data )
				),
				array( '%d', '%d' )
			);

			if ( false === $updated ) {
				return false;
			}

			$child_ids[] = (int) $allocation['id'];
		}

		return $child_ids;
	}

	/**
	 * Create a transfer between two budgets
	 *
	 * Creates a parent entry (type 'transfer') with two children:
	 * a cost child (source budget) and an income child (target budget).
	 *
	 * @param float       $amount            Transfer amount (positive value).
	 * @param string      $entry_date        Entry date (Y-m-d format).
	 * @param int         $source_budget_id  Source budget ID (money comes from).
	 * @param int         $target_budget_id  Target budget ID (money goes to).
	 * @param string|null $description       Transfer description.
	 * @param string|null $event_url         Event URL.
	 * @param int|null    $event_date_id     Event date ID.
	 * @param int|null    $participant_id    Participant ID.
	 * @param string|null $tag               Optional tag label.
	 * @return int|false|\WP_Error The parent entry ID on success, false on failure, or the refusal naming an archived budget.
	 */
	public static function create_transfer( $amount, $entry_date, $source_budget_id, $target_budget_id, $description = null, $event_url = null, $event_date_id = null, $participant_id = null, $tag = null ) {
		return self::guarded(
			null,
			static function () use ( $amount, $entry_date, $source_budget_id, $target_budget_id, $description, $event_url, $event_date_id, $participant_id, $tag ) {
				return self::write_transfer(
					$amount,
					$entry_date,
					$source_budget_id,
					$target_budget_id,
					compact( 'description', 'event_url', 'event_date_id', 'participant_id', 'tag' )
				);
			}
		);
	}

	/**
	 * Write a transfer and its two legs inside the caller's transaction.
	 *
	 * Issues no START TRANSACTION or COMMIT of its own, so archiving can roll
	 * the transfer back together with the budget's new state.
	 *
	 * @param float  $amount           Transfer amount (positive value).
	 * @param string $entry_date       Entry date (Y-m-d format).
	 * @param int    $source_budget_id Source budget ID (cost leg).
	 * @param int    $target_budget_id Target budget ID (income leg).
	 * @param array  $details          Optional `description`, `event_url`, `event_date_id`, `participant_id`, `participant_link_state`, `tag` and,
	 *                                 for a transfer made by archiving a budget, that budget's `archive_budget_id`.
	 * @return int|false The parent entry ID, or false when any write failed.
	 */
	public static function write_transfer( $amount, $entry_date, $source_budget_id, $target_budget_id, array $details = array() ) {
		global $wpdb;

		$table_name  = self::get_table_name();
		$description = $details['description'] ?? null;
		$tag         = ! empty( $details['tag'] ) ? sanitize_text_field( $details['tag'] ) : null;

		$written = $wpdb->insert(
			$table_name,
			array(
				'amount'                 => abs( (float) $amount ),
				'entry_type'             => 'transfer',
				'entry_date'             => $entry_date,
				'description'            => $description,
				'participant_id'         => ! empty( $details['participant_id'] ) ? (int) $details['participant_id'] : null,
				'participant_link_state' => LinkState::for_new( $details['participant_id'] ?? null, $details['participant_link_state'] ?? null ),
				'tag'                    => $tag,
				// Creation metadata is server-derived: the authenticated user and
				// an explicit UTC instant, never values from the request.
				'created_by'             => get_current_user_id() ? get_current_user_id() : null,
				'created_at'             => current_time( 'mysql', true ),
				'archive_budget_id'      => ! empty( $details['archive_budget_id'] ) ? (int) $details['archive_budget_id'] : null,
			),
			array( '%f', '%s', '%s', '%s', '%d', '%s', '%s', '%d', '%s', '%d' )
		);

		if ( ! $written ) {
			return false;
		}

		$parent_id = $wpdb->insert_id;

		// The source budget pays a cost, the target budget receives income.
		$legs = array(
			'cost'   => $source_budget_id,
			'income' => $target_budget_id,
		);
		foreach ( $legs as $entry_type => $budget_id ) {
			$written = $wpdb->insert(
				$table_name,
				array(
					'amount'          => abs( (float) $amount ),
					'entry_type'      => $entry_type,
					'entry_date'      => $entry_date,
					'description'     => $description,
					'budget_id'       => (int) $budget_id,
					'parent_entry_id' => $parent_id,
					'event_url'       => ! empty( $details['event_url'] ) ? $details['event_url'] : null,
					'event_date_id'   => ! empty( $details['event_date_id'] ) ? (int) $details['event_date_id'] : null,
					'tag'             => $tag,
				),
				array( '%f', '%s', '%s', '%s', '%d', '%d', '%s', '%d', '%s' )
			);

			if ( ! $written ) {
				return false;
			}
		}

		return $parent_id;
	}

	/**
	 * Update an existing transfer
	 *
	 * Updates the parent and its existing cost and income legs in place, so
	 * the legs keep their IDs, roles and any metadata the edit leaves out
	 * (transaction matches, import details). Both legs always receive the
	 * same positive amount and the parent's accounting date.
	 *
	 * Optional details are written only when present in `$details`; an
	 * absent key keeps the stored value. Recognized keys: `description`,
	 * `participant_id` and `tag` (parent and legs, participant on the parent
	 * only), and `event_url` and `event_date_id` (legs only).
	 *
	 * @param int    $id                Parent transfer entry ID.
	 * @param float  $amount            Transfer amount (positive value).
	 * @param string $entry_date        Entry date (Y-m-d format).
	 * @param int    $source_budget_id  Source budget ID (cost leg).
	 * @param int    $target_budget_id  Target budget ID (income leg).
	 * @param array  $details           Optional details to change.
	 * @return bool|\WP_Error True on success, false on failure, or the refusal naming an archived budget.
	 */
	public static function update_transfer( $id, $amount, $entry_date, $source_budget_id, $target_budget_id, $details = array() ) {
		return self::guarded(
			$id,
			static function () use ( $id, $amount, $entry_date, $source_budget_id, $target_budget_id, $details ) {
				return self::write_transfer_update( $id, $amount, $entry_date, $source_budget_id, $target_budget_id, $details );
			}
		);
	}

	/**
	 * Update a transfer and its two legs inside the caller's transaction.
	 *
	 * @param int    $id               Parent transfer entry ID.
	 * @param float  $amount           Transfer amount (positive value).
	 * @param string $entry_date       Entry date (Y-m-d format).
	 * @param int    $source_budget_id Source budget ID (cost leg).
	 * @param int    $target_budget_id Target budget ID (income leg).
	 * @param array  $details          See update_transfer().
	 * @return bool True on success, false when it isn't an intact transfer or any write failed.
	 */
	public static function write_transfer_update( $id, $amount, $entry_date, $source_budget_id, $target_budget_id, array $details = array() ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Validate the entry exists and is a transfer.
		$entry = self::get_by_id( $id );
		if ( ! $entry || 'transfer' !== $entry->entry_type ) {
			return false;
		}

		// A transfer has exactly one cost leg and one income leg.
		$legs = array();
		foreach ( self::get_children( $id ) as $child ) {
			if ( isset( $legs[ $child->entry_type ] ) ) {
				return false;
			}
			$legs[ $child->entry_type ] = $child;
		}
		if ( 2 !== count( $legs ) || ! isset( $legs['cost'], $legs['income'] ) ) {
			return false;
		}

		$amount = abs( (float) $amount );

		$parent_data    = array(
			'amount'     => $amount,
			'entry_date' => $entry_date,
		);
		$parent_formats = array( '%f', '%s' );
		$leg_data       = $parent_data;
		$leg_formats    = $parent_formats;

		if ( array_key_exists( 'description', $details ) ) {
			$parent_data['description'] = $details['description'];
			$parent_formats[]           = '%s';
			$leg_data['description']    = $details['description'];
			$leg_formats[]              = '%s';
		}
		if ( array_key_exists( 'tag', $details ) ) {
			$tag                = $details['tag'] ? sanitize_text_field( $details['tag'] ) : null;
			$parent_data['tag'] = $tag;
			$parent_formats[]   = '%s';
			$leg_data['tag']    = $tag;
			$leg_formats[]      = '%s';
		}
		if ( array_key_exists( 'participant_id', $details ) ) {
			$parent_data['participant_id'] = $details['participant_id'] ? (int) $details['participant_id'] : null;
			$parent_formats[]              = '%d';

			// An organizer's choice: a removed participant stays removed.
			$parent_data['participant_link_state'] = $details['participant_id'] ? LinkState::LINKED : LinkState::CLEARED;
			$parent_formats[]                      = '%s';
		}
		if ( array_key_exists( 'event_url', $details ) ) {
			$leg_data['event_url'] = $details['event_url'] ? $details['event_url'] : null;
			$leg_formats[]         = '%s';
		}
		if ( array_key_exists( 'event_date_id', $details ) ) {
			$leg_data['event_date_id'] = $details['event_date_id'] ? (int) $details['event_date_id'] : null;
			$leg_formats[]             = '%d';
		}

		$updates = array(
			array( $id, $parent_data, $parent_formats ),
			array( $legs['cost']->id, array_merge( $leg_data, array( 'budget_id' => (int) $source_budget_id ) ), array_merge( $leg_formats, array( '%d' ) ) ),
			array( $legs['income']->id, array_merge( $leg_data, array( 'budget_id' => (int) $target_budget_id ) ), array_merge( $leg_formats, array( '%d' ) ) ),
		);

		foreach ( $updates as list( $row_id, $data, $formats ) ) {
			if ( false === $wpdb->update( $table_name, $data, array( 'id' => (int) $row_id ), $formats, array( '%d' ) ) ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Unsplit an entry by deleting all child entries
	 *
	 * @param int $id Parent entry ID.
	 * @return bool|\WP_Error True on success, false on failure, or the refusal naming an archived budget.
	 */
	public static function unsplit_entry( $id ) {
		global $wpdb;

		$table_name = self::get_table_name();

		// Validate the entry exists and has children.
		$entry = self::get_by_id( $id );
		if ( ! $entry ) {
			return false;
		}

		if ( ! self::has_children( $id ) ) {
			return false;
		}

		// Delete all child entries.
		return self::guarded(
			$id,
			static function () use ( $wpdb, $table_name, $id ) {
				return false !== $wpdb->delete( $table_name, array( 'parent_entry_id' => $id ), array( '%d' ) );
			}
		);
	}

	/**
	 * Get distinct event URLs from all entries
	 *
	 * @return string[] Array of unique event URLs.
	 */
	public static function get_distinct_event_urls() {
		global $wpdb;

		$table_name = self::get_table_name();

		$results = $wpdb->get_col(
			$wpdb->prepare(
				'SELECT DISTINCT event_url FROM %i WHERE event_url IS NOT NULL ORDER BY event_url ASC',
				$table_name
			)
		);

		return $results ? $results : array();
	}

	/**
	 * Get distinct event date IDs from all entries
	 *
	 * @return int[] Array of unique event date IDs.
	 */
	public static function get_distinct_event_date_ids() {
		global $wpdb;

		$table_name = self::get_table_name();

		$results = $wpdb->get_col(
			$wpdb->prepare(
				'SELECT DISTINCT event_date_id FROM %i WHERE event_date_id IS NOT NULL ORDER BY event_date_id ASC',
				$table_name
			)
		);

		return $results ? array_map( 'intval', $results ) : array();
	}

	/**
	 * Get distinct tags from all entries
	 *
	 * @return string[] Array of unique tags.
	 */
	public static function get_distinct_tags() {
		global $wpdb;

		$table_name = self::get_table_name();

		$results = $wpdb->get_col(
			$wpdb->prepare(
				'SELECT DISTINCT tag FROM %i WHERE tag IS NOT NULL ORDER BY tag ASC',
				$table_name
			)
		);

		return $results ? $results : array();
	}

	/**
	 * Get totals grouped by tag
	 *
	 * Aggregates every matching entry across all pages. Standalone entries
	 * and split allocations count once each; split parents, transfer parents
	 * and transfer legs never count, because moving money between budgets is
	 * neither income nor an expense. Under a budget filter only allocations
	 * in that budget (or, for "none", without one) count, matching
	 * get_totals().
	 *
	 * @param array $filters Same filters as get_filtered (excluding pagination).
	 * @return array Array with tag as key and totals as value.
	 */
	public static function get_totals_by_tag( $filters = array() ) {
		global $wpdb;

		$table_name = self::get_table_name();

		$where_clauses = array(
			"entry_type <> 'transfer'",
			$wpdb->prepare(
				'NOT EXISTS (SELECT 1 FROM %i c WHERE c.parent_entry_id = %i.id)',
				$table_name,
				$table_name
			),
			$wpdb->prepare(
				"NOT EXISTS (SELECT 1 FROM %i p WHERE p.id = %i.parent_entry_id AND p.entry_type = 'transfer')",
				$table_name,
				$table_name
			),
		);
		$where_values  = array();

		if ( ! empty( $filters['budget_id'] ) ) {
			if ( 'none' === $filters['budget_id'] ) {
				$where_clauses[] = 'budget_id IS NULL';
			} else {
				$where_clauses[] = 'budget_id = %d';
				$where_values[]  = (int) $filters['budget_id'];
			}
		}

		if ( ! empty( $filters['tag'] ) ) {
			if ( 'none' === $filters['tag'] ) {
				$where_clauses[] = 'tag IS NULL';
			} else {
				$where_clauses[] = 'tag = %s';
				$where_values[]  = $filters['tag'];
			}
		}

		self::add_shared_clauses( $filters, $where_clauses, $where_values, true );

		$where_sql = 'WHERE ' . implode( ' AND ', $where_clauses );
		$sql       = $wpdb->prepare( 'SELECT tag, entry_type, SUM(amount) as total, COUNT(*) as count FROM %i', $table_name );
		if ( ! empty( $where_values ) ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholder count is dynamic (one per $where_values entry).
			$sql .= ' ' . $wpdb->prepare( str_replace( '%i', '%%i', $where_sql ), ...$where_values );
		} else {
			$sql .= ' ' . $where_sql;
		}
		$sql .= ' GROUP BY tag, entry_type';

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.NotPrepared
		$results = $wpdb->get_results( $sql );

		$stats = array();

		foreach ( (array) $results as $row ) {
			$tag_key = null === $row->tag ? 'untagged' : $row->tag;

			if ( ! isset( $stats[ $tag_key ] ) ) {
				$stats[ $tag_key ] = array(
					'total_cost'   => 0.0,
					'total_income' => 0.0,
					'cost_count'   => 0,
					'income_count' => 0,
				);
			}

			if ( 'cost' === $row->entry_type ) {
				$stats[ $tag_key ]['total_cost'] = (float) $row->total;
				$stats[ $tag_key ]['cost_count'] = (int) $row->count;
			} elseif ( 'income' === $row->entry_type ) {
				$stats[ $tag_key ]['total_income'] = (float) $row->total;
				$stats[ $tag_key ]['income_count'] = (int) $row->count;
			}
		}

		foreach ( $stats as $key => $data ) {
			$stats[ $key ]['balance']     = $data['total_income'] - $data['total_cost'];
			$stats[ $key ]['total_count'] = $data['cost_count'] + $data['income_count'];
		}

		return $stats;
	}

	/**
	 * Reduce a payment source to a supported value or null.
	 *
	 * @param mixed $source Candidate source.
	 * @return string|null
	 */
	public static function normalize_payment_source( $source ) {
		return in_array( $source, self::PAYMENT_SOURCES, true ) ? $source : null;
	}

	/**
	 * Whether the entry carries a payment source (was recorded as an event
	 * cash or personally paid operation).
	 *
	 * @return bool
	 */
	public function is_classified() {
		return null !== $this->payment_source;
	}

	/**
	 * Whether this row itself carries persisted import evidence: an import
	 * timestamp, external reference, import source or bank account.
	 *
	 * @return bool
	 */
	public function has_own_bank_provenance() {
		return ! empty( $this->imported_at )
			|| ! empty( $this->external_reference )
			|| ! empty( $this->import_source )
			|| ! empty( $this->bank_account_id );
	}

	/**
	 * Provenance this entry carries: its own for a standalone entry or split
	 * parent, its parent's for a split allocation.
	 *
	 * @return array `import` (bool) and `account_id` (int, 0 when unknown).
	 */
	private function provenance() {
		if ( ! $this->parent_entry_id ) {
			return array(
				'import'     => $this->has_own_bank_provenance(),
				'account_id' => (int) $this->bank_account_id,
			);
		}

		$parent_id = (int) $this->parent_entry_id;
		if ( ! array_key_exists( $parent_id, self::$provenance_cache ) ) {
			$parent                               = self::get_by_id( $parent_id );
			self::$provenance_cache[ $parent_id ] = array(
				'import'     => $parent && $parent->has_own_bank_provenance(),
				'account_id' => $parent ? (int) $parent->bank_account_id : 0,
			);
		}

		return self::$provenance_cache[ $parent_id ];
	}

	/**
	 * Whether the entry is a bank import. Split allocations inherit their
	 * parent's origin. Only persisted evidence counts: nothing is inferred
	 * from descriptions, filenames or matched payments.
	 *
	 * @return bool
	 */
	public function is_bank_import() {
		return $this->provenance()['import'];
	}

	/**
	 * Read-only bank origin of the entry, for display.
	 *
	 * @return array|null Null for an entry that is not a bank import;
	 *                    otherwise `account` is the originating account's
	 *                    `id` and `name`, or null when it is unknown.
	 */
	public function bank_origin() {
		$provenance = $this->provenance();
		if ( ! $provenance['import'] ) {
			return null;
		}

		$account_id = $provenance['account_id'];
		if ( $account_id && ! array_key_exists( $account_id, self::$account_cache ) ) {
			$account                            = BankAccount::get_by_id( $account_id );
			self::$account_cache[ $account_id ] = $account
				? array(
					'id'   => $account->id,
					'name' => $account->name,
				)
				: null;
		}

		return array(
			'account' => $account_id ? self::$account_cache[ $account_id ] : null,
		);
	}

	/**
	 * Cash and personal-funds summary for one event date.
	 *
	 * Computed over every matching entry, independently of list pagination.
	 * Split parents are excluded, so each operation is counted once, exactly
	 * like get_totals(). Entries are matched with the same event filter as
	 * the accounting list, so total_expenses equals get_totals()' total_cost
	 * for the event date, apart from transfers that settle a cash sale: the
	 * sale counts once as cash income, its transfer's legs never count.
	 *
	 * - cash_income: income recorded as event cash, settled or not.
	 * - settled_cash_income: the part an organizer kept and settled by a
	 *   budget transfer (see SettledSales).
	 * - event_cash_expenses: costs paid from event cash.
	 * - net_cash_movement: cash_income minus event_cash_expenses and
	 *   settled_cash_income. Not a counted cash balance; no opening float is
	 *   included.
	 * - total_expenses: every cost, classified or not, counted once.
	 * - personally_paid: costs paid from personal funds.
	 * - personally_paid_by_payer: personal costs grouped by payer name.
	 * - bank_paid_expenses: costs without a payment source that carry
	 *   persisted bank import evidence, their own or, for a split
	 *   allocation, their parent's (see is_bank_import()).
	 * - unclassified_expenses: costs with neither a payment source nor
	 *   bank evidence. Never assumed to be bank or cash.
	 *
	 * The expense parts always add up to total_expenses.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array|null Summary, or null when the query failed.
	 */
	public static function get_event_cash_summary( $event_date_id ) {
		global $wpdb;

		$table_name    = self::get_table_name();
		$where_clauses = array(
			'id NOT IN (SELECT DISTINCT parent_entry_id FROM %i WHERE parent_entry_id IS NOT NULL)',
			'NOT EXISTS (SELECT 1 FROM %i ss WHERE ss.transfer_id = e.parent_entry_id)',
		);
		$where_values  = array( $table_name, Schema::get_settled_sales_table_name() );
		self::add_event_clauses( array( 'event_date_id' => (int) $event_date_id ), $where_clauses, $where_values );

		// One prepare() over every placeholder, so values such as a
		// percent-encoded event URL are never prepared twice.
		// Bank provenance as is_bank_import() reads it: a standalone entry's
		// own import evidence, a split allocation's parent's.
		$own_evidence    = "( %s.imported_at IS NOT NULL OR COALESCE( %s.external_reference, '' ) <> '' OR COALESCE( %s.import_source, '' ) <> '' OR COALESCE( %s.bank_account_id, 0 ) <> 0 )";
		$bank_provenance = 'CASE WHEN e.parent_entry_id IS NULL THEN ' . str_replace( '%s', 'e', $own_evidence )
			. ' ELSE EXISTS ( SELECT 1 FROM %i AS p WHERE p.id = e.parent_entry_id AND ' . str_replace( '%s', 'p', $own_evidence ) . ' ) END';

		$sql = 'SELECT entry_type, payment_source, payer_name, ' . $bank_provenance . ' AS bank_import, SUM(amount) AS total FROM %i AS e WHERE '
			. implode( ' AND ', $where_clauses )
			. ' GROUP BY entry_type, payment_source, payer_name, bank_import';

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholder count is dynamic (one per $where_values entry); clauses are fixed strings.
		$rows = $wpdb->get_results( $wpdb->prepare( $sql, $table_name, $table_name, ...$where_values ) );

		if ( null === $rows || '' !== $wpdb->last_error ) {
			return null;
		}

		$settled = SettledSales::total_for_event_date( $event_date_id );
		if ( null === $settled ) {
			return null;
		}

		$cash_income         = $settled;
		$event_cash_expenses = 0.0;
		$total_expenses      = 0.0;
		$personally_paid     = 0.0;
		$bank_paid           = 0.0;
		$unclassified        = 0.0;
		$by_payer            = array();

		foreach ( $rows as $row ) {
			$total = round( (float) $row->total, 2 );
			if ( 'income' === $row->entry_type ) {
				if ( self::SOURCE_EVENT_CASH === $row->payment_source ) {
					$cash_income += $total;
				}
				continue;
			}
			if ( 'cost' !== $row->entry_type ) {
				continue;
			}
			$total_expenses += $total;
			if ( self::SOURCE_EVENT_CASH === $row->payment_source ) {
				$event_cash_expenses += $total;
			} elseif ( self::SOURCE_PERSONAL_FUNDS === $row->payment_source ) {
				$personally_paid += $total;
				$payer            = (string) $row->payer_name;
				// Group case-insensitively and ignoring outer whitespace, so
				// "Anna" and "anna " are one payer; keep the first spelling.
				$key = function_exists( 'mb_strtolower' ) ? mb_strtolower( trim( $payer ) ) : strtolower( trim( $payer ) );
				if ( ! isset( $by_payer[ $key ] ) ) {
					$by_payer[ $key ] = array(
						'payer_name' => trim( $payer ),
						'amount'     => 0.0,
					);
				}
				$by_payer[ $key ]['amount'] = round( $by_payer[ $key ]['amount'] + $total, 2 );
			} elseif ( (int) $row->bank_import ) {
				$bank_paid += $total;
			} else {
				$unclassified += $total;
			}
		}

		$by_payer = array_values( $by_payer );
		usort(
			$by_payer,
			static function ( $a, $b ) {
				return strcasecmp( $a['payer_name'], $b['payer_name'] );
			}
		);

		return array(
			'cash_income'              => round( $cash_income, 2 ),
			'settled_cash_income'      => $settled,
			'event_cash_expenses'      => round( $event_cash_expenses, 2 ),
			'net_cash_movement'        => round( $cash_income - $settled - $event_cash_expenses, 2 ),
			'total_expenses'           => round( $total_expenses, 2 ),
			'personally_paid'          => round( $personally_paid, 2 ),
			'personally_paid_by_payer' => $by_payer,
			'bank_paid_expenses'       => round( $bank_paid, 2 ),
			'unclassified_expenses'    => round( $unclassified, 2 ),
		);
	}

	/**
	 * One page of an event date's cash sales: income recorded as event cash
	 * and settled sales, newest first.
	 *
	 * @param int $event_date_id Event date ID.
	 * @param int $page          Page number.
	 * @param int $per_page      Sales per page.
	 * @return array|null `sales` (each FinancialEntry or a settled sale's row),
	 *                    `total` and `pages`; null when a query failed.
	 */
	public static function get_event_cash_sales( $event_date_id, $page, $per_page ) {
		global $wpdb;

		$clauses = array( "entry_type = 'income'", 'payment_source IS NOT NULL' );
		$values  = array();
		self::add_event_clauses( array( 'event_date_id' => (int) $event_date_id ), $clauses, $values );

		$union = 'SELECT 0 AS settled, id, entry_date FROM %i WHERE ' . implode( ' AND ', $clauses )
			. ' UNION ALL SELECT 1 AS settled, id, entry_date FROM %i WHERE event_date_id = %d';
		$args  = array_merge(
			array( self::get_table_name() ),
			$values,
			array( Schema::get_settled_sales_table_name(), (int) $event_date_id )
		);

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- $union is built from fixed strings.
		$total = $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM ( {$union} ) AS sales", $args ) );
		$rows  = null === $total ? null : $wpdb->get_results(
			$wpdb->prepare(
				"SELECT settled, id FROM ( {$union} ) AS sales ORDER BY entry_date DESC, settled DESC, id DESC LIMIT %d OFFSET %d",
				array_merge( $args, array( $per_page, ( max( 1, $page ) - 1 ) * $per_page ) )
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare
		if ( null === $rows || '' !== $wpdb->last_error ) {
			return null;
		}

		return array(
			'sales' => array_values(
				array_filter(
					array_map(
						static function ( $row ) {
							return (int) $row->settled ? SettledSales::get( (int) $row->id ) : self::get_by_id( (int) $row->id );
						},
						$rows
					)
				)
			),
			'total' => (int) $total,
			'pages' => (int) ceil( (int) $total / $per_page ),
		);
	}

	/**
	 * Hydrate an entry object from a database row
	 *
	 * @param object $row Database row.
	 * @return FinancialEntry Entry object.
	 */
	private static function hydrate( $row ) {
		$entry                         = new self();
		$entry->id                     = (int) $row->id;
		$entry->amount                 = (float) $row->amount;
		$entry->entry_type             = $row->entry_type;
		$entry->entry_date             = $row->entry_date;
		$entry->description            = $row->description;
		$entry->budget_id              = $row->budget_id ? (int) $row->budget_id : null;
		$entry->transaction_id         = $row->transaction_id ? (int) $row->transaction_id : null;
		$entry->external_reference     = isset( $row->external_reference ) ? $row->external_reference : null;
		$entry->parent_entry_id        = isset( $row->parent_entry_id ) && $row->parent_entry_id ? (int) $row->parent_entry_id : null;
		$entry->event_url              = isset( $row->event_url ) ? $row->event_url : null;
		$entry->event_date_id          = isset( $row->event_date_id ) && $row->event_date_id ? (int) $row->event_date_id : null;
		$entry->participant_id         = isset( $row->participant_id ) && $row->participant_id ? (int) $row->participant_id : null;
		$entry->participant_link_state = isset( $row->participant_link_state ) ? (string) $row->participant_link_state : LinkState::UNKNOWN;
		$entry->tag                    = isset( $row->tag ) ? $row->tag : null;
		$entry->payment_source         = isset( $row->payment_source ) ? self::normalize_payment_source( $row->payment_source ) : null;
		$entry->payer_name             = isset( $row->payer_name ) ? $row->payer_name : null;
		$entry->import_source          = isset( $row->import_source ) ? $row->import_source : null;
		$entry->imported_at            = isset( $row->imported_at ) ? $row->imported_at : null;
		$entry->bank_account_id        = isset( $row->bank_account_id ) && $row->bank_account_id ? (int) $row->bank_account_id : null;
		$entry->created_by             = isset( $row->created_by ) && $row->created_by ? (int) $row->created_by : null;
		$entry->archive_budget_id      = isset( $row->archive_budget_id ) && $row->archive_budget_id ? (int) $row->archive_budget_id : null;
		$entry->created_at             = $row->created_at;
		$entry->updated_at             = $row->updated_at;

		// Load transaction IDs from junction table when connector is active.
		if ( $entry->id && class_exists( '\\FairPaymentsConnector\\Models\\EntryTransaction' ) ) {
			$entry->transaction_ids = \FairPaymentsConnector\Models\EntryTransaction::get_transaction_ids_for_entry( $entry->id );
		}

		return $entry;
	}

	/**
	 * Convert entry to array
	 *
	 * @return array Entry data as array.
	 */
	public function to_array() {
		return array(
			'id'                 => $this->id,
			'amount'             => $this->amount,
			'entry_type'         => $this->entry_type,
			'entry_date'         => $this->entry_date,
			'description'        => $this->description,
			'budget_id'          => $this->budget_id,
			'transaction_id'     => $this->transaction_id,
			'transaction_ids'    => $this->transaction_ids,
			'external_reference' => $this->external_reference,
			'parent_entry_id'    => $this->parent_entry_id,
			'event_url'          => $this->event_url,
			'event_date_id'      => $this->event_date_id,
			'participant_id'     => $this->participant_id,
			'tag'                => $this->tag,
			'payment_source'     => $this->payment_source,
			'payer_name'         => $this->payer_name,
			'import_source'      => $this->import_source,
			'imported_at'        => $this->imported_at,
			'bank_account_id'    => $this->bank_account_id,
			'bank_origin'        => $this->bank_origin(),
			'created_by'         => $this->created_by,
			'archive_budget_id'  => $this->archive_budget_id,
			'created_at'         => $this->created_at,
			'updated_at'         => $this->updated_at,
		);
	}
}
