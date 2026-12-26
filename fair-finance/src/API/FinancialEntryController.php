<?php
/**
 * REST API Controller for Financial Entries
 *
 * @package FairFinance
 */

namespace FairFinance\API;

defined( 'WPINC' ) || die;

use FairPaymentsConnector\Models\EntryTransaction;
use FairFinance\Models\BankAccount;
use FairFinance\Models\Budget;
use FairFinance\Models\FinancialEntry;
use FairFinance\Services\ConnectedSiteBudgetResolver;
use FairFinance\Services\ReconciliationAllocation;
use FairFinance\Services\SettledSales;
use FairPaymentsConnector\Models\Transaction;
use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

/**
 * Handles financial entry REST API endpoints
 */
class FinancialEntryController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API
	 *
	 * @var string
	 */
	protected $namespace = 'fair-finance/v1';

	/**
	 * Register the routes for financial entries
	 *
	 * @return void
	 */
	public function register_routes() {
		// GET /fair-finance/v1/financial-entries - Get all entries (with filters).
		// POST /fair-finance/v1/financial-entries - Create entry.
		register_rest_route(
			$this->namespace,
			'/financial-entries',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
					'args'                => array_merge(
						$this->get_collection_params(),
						array(
							'event_operations' => array(
								'description'       => __( 'With an event date: list each settled cash sale once among the income, and leave the transfers that settle them out.', 'fair-finance' ),
								'type'              => 'boolean',
								'default'           => false,
								'validate_callback' => 'rest_validate_request_arg',
								'sanitize_callback' => 'rest_sanitize_boolean',
							),
						)
					),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => $this->get_create_update_args(),
				),
			)
		);

		// GET /fair-finance/v1/financial-entries/totals - Get totals.
		register_rest_route(
			$this->namespace,
			'/financial-entries/totals',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_totals' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
					'args'                => $this->get_filter_params(),
				),
			)
		);

		// GET /fair-finance/v1/financial-entries/event-summary - Cash and
		// personally paid summary for one event date.
		register_rest_route(
			$this->namespace,
			'/financial-entries/event-summary',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_event_summary' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
					'args'                => array(
						'event_date_id' => array(
							'description'       => __( 'Event date ID.', 'fair-finance' ),
							'type'              => 'integer',
							'required'          => true,
							'minimum'           => 1,
							// Hand-written args only run an explicit validate_callback.
							'validate_callback' => 'rest_validate_request_arg',
							'sanitize_callback' => 'absint',
						),
					),
				),
			)
		);

		// GET /fair-finance/v1/financial-entries/unbudgeted-count - Count entries awaiting a budget.
		register_rest_route(
			$this->namespace,
			'/financial-entries/unbudgeted-count',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_unbudgeted_count' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
				),
			)
		);

		// GET /fair-finance/v1/financial-entries/event-urls - Get distinct event URLs.
		register_rest_route(
			$this->namespace,
			'/financial-entries/event-urls',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_event_urls' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
				),
			)
		);

		// GET /fair-finance/v1/financial-entries/tags - Get distinct tags.
		register_rest_route(
			$this->namespace,
			'/financial-entries/tags',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_tags' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
				),
			)
		);

		// GET /fair-finance/v1/financial-entries/totals-by-tag - Get totals grouped by tag.
		register_rest_route(
			$this->namespace,
			'/financial-entries/totals-by-tag',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_totals_by_tag' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
					'args'                => $this->get_filter_params(),
				),
			)
		);

		// GET /fair-finance/v1/financial-entries/event-date-ids - Get distinct event date IDs.
		register_rest_route(
			$this->namespace,
			'/financial-entries/event-date-ids',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_event_date_ids' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
				),
			)
		);

		// POST /fair-finance/v1/financial-entries/transfer - Create transfer.
		// PUT /fair-finance/v1/financial-entries/transfer/{id} - Update transfer.
		register_rest_route(
			$this->namespace,
			'/financial-entries/transfer',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_transfer' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => $this->get_transfer_args(),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/financial-entries/transfer/(?P<id>\d+)',
			array(
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_transfer' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array_merge(
						array(
							'id' => array(
								'description' => __( 'Unique identifier for the transfer entry.', 'fair-finance' ),
								'type'        => 'integer',
							),
						),
						$this->get_transfer_args()
					),
				),
			)
		);

		$this->register_settled_sale_routes();

		// GET /fair-finance/v1/financial-entries/{id} - Get single entry.
		// PUT /fair-finance/v1/financial-entries/{id} - Update entry.
		// DELETE /fair-finance/v1/financial-entries/{id} - Delete entry.
		register_rest_route(
			$this->namespace,
			'/financial-entries/(?P<id>\d+)',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
					'args'                => array(
						'id' => array(
							'description' => __( 'Unique identifier for the financial entry.', 'fair-finance' ),
							'type'        => 'integer',
						),
					),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => $this->get_create_update_args(),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_item' ),
					'permission_callback' => array( $this, 'delete_item_permissions_check' ),
					'args'                => array(
						'id' => array(
							'description' => __( 'Unique identifier for the financial entry.', 'fair-finance' ),
							'type'        => 'integer',
						),
					),
				),
			)
		);

		// POST /fair-finance/v1/financial-entries/{id}/match - Match entry to transaction(s).
		// DELETE /fair-finance/v1/financial-entries/{id}/match - Unmatch entry from transaction(s).
		register_rest_route(
			$this->namespace,
			'/financial-entries/(?P<id>\d+)/match',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'match_transaction' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'id'              => array(
							'description' => __( 'Unique identifier for the financial entry.', 'fair-finance' ),
							'type'        => 'integer',
						),
						'transaction_id'  => array(
							'description' => __( 'Single transaction ID to match.', 'fair-finance' ),
							'type'        => 'integer',
						),
						'transaction_ids' => array(
							'description' => __( 'Array of transaction IDs to match.', 'fair-finance' ),
							'type'        => 'array',
							'items'       => array( 'type' => 'integer' ),
						),
						// Not `required`, and no `default`, so an explicit
						// null (administrator reviewed and chose "no budget")
						// is distinguishable from the key being absent
						// (fall back to automatic resolution) via
						// WP_REST_Request::has_param().
						'budget_id'       => array(
							'description' => __( 'Administrator-reviewed budget to apply to the match, or null for no budget.', 'fair-finance' ),
							'type'        => array( 'integer', 'null' ),
						),
					),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'unmatch_transaction' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'id'             => array(
							'description' => __( 'Unique identifier for the financial entry.', 'fair-finance' ),
							'type'        => 'integer',
						),
						'transaction_id' => array(
							'description' => __( 'Specific transaction ID to unmatch. If omitted, unmatches all.', 'fair-finance' ),
							'type'        => 'integer',
						),
					),
				),
			)
		);

		// POST /fair-finance/v1/financial-entries/{id}/match-preview - Allocation a match would create.
		register_rest_route(
			$this->namespace,
			'/financial-entries/(?P<id>\d+)/match-preview',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( $this, 'preview_match' ),
				'permission_callback' => array( $this, 'update_item_permissions_check' ),
				'args'                => array(
					'id'              => array(
						'description' => __( 'Unique identifier for the financial entry.', 'fair-finance' ),
						'type'        => 'integer',
					),
					'transaction_ids' => array(
						'description' => __( 'Array of transaction IDs to match.', 'fair-finance' ),
						'type'        => 'array',
						'items'       => array( 'type' => 'integer' ),
						'required'    => true,
					),
				),
			)
		);

		// GET /fair-finance/v1/transactions/search - Search transactions for matching.
		register_rest_route(
			$this->namespace,
			'/transactions/search',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'search_transactions' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
					'args'                => array(
						'amount'          => array(
							'description' => __( 'Filter by amount.', 'fair-finance' ),
							'type'        => 'number',
						),
						'date_from'       => array(
							'description'       => __( 'Filter by start date.', 'fair-finance' ),
							'type'              => 'string',
							'format'            => 'date',
							'sanitize_callback' => 'sanitize_text_field',
						),
						'date_to'         => array(
							'description'       => __( 'Filter by end date.', 'fair-finance' ),
							'type'              => 'string',
							'format'            => 'date',
							'sanitize_callback' => 'sanitize_text_field',
						),
						'search'          => array(
							'description'       => __( 'Search term.', 'fair-finance' ),
							'type'              => 'string',
							'sanitize_callback' => 'sanitize_text_field',
						),
						'exclude_matched' => array(
							'description' => __( 'Exclude already matched transactions.', 'fair-finance' ),
							'type'        => 'boolean',
							'default'     => false,
						),
					),
				),
			)
		);

		// GET /fair-finance/v1/financial-entries/{id}/suggest-matches - Suggest transaction matches.
		register_rest_route(
			$this->namespace,
			'/financial-entries/(?P<id>\d+)/suggest-matches',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'suggest_matches' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
					'args'                => array(
						'id'              => array(
							'description' => __( 'Unique identifier for the financial entry.', 'fair-finance' ),
							'type'        => 'integer',
						),
						'tolerance'       => array(
							'description' => __( 'Amount tolerance for matching.', 'fair-finance' ),
							'type'        => 'number',
							'default'     => 0.10,
						),
						'date_range_days' => array(
							'description' => __( 'Number of days before entry date to search.', 'fair-finance' ),
							'type'        => 'integer',
							'default'     => 30,
						),
					),
				),
			)
		);

		// GET /fair-finance/v1/reconciliation - Get reconciliation data.
		register_rest_route(
			$this->namespace,
			'/reconciliation',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_reconciliation' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
					'args'                => array(
						'date_from' => array(
							'description'       => __( 'Filter by start date.', 'fair-finance' ),
							'type'              => 'string',
							'format'            => 'date',
							'sanitize_callback' => 'sanitize_text_field',
						),
						'date_to'   => array(
							'description'       => __( 'Filter by end date.', 'fair-finance' ),
							'type'              => 'string',
							'format'            => 'date',
							'sanitize_callback' => 'sanitize_text_field',
						),
					),
				),
			)
		);

		// POST /fair-finance/v1/financial-entries/{id}/split - Split entry into multiple budgets.
		// PUT /fair-finance/v1/financial-entries/{id}/split - Update an existing split.
		// DELETE /fair-finance/v1/financial-entries/{id}/split - Unsplit entry.
		register_rest_route(
			$this->namespace,
			'/financial-entries/(?P<id>\d+)/split',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'split_entry' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => $this->get_split_args(),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_split_entry' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => $this->get_split_args(),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'unsplit_entry' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'id' => array(
							'description' => __( 'Unique identifier for the financial entry.', 'fair-finance' ),
							'type'        => 'integer',
						),
					),
				),
			)
		);

		// POST /fair-finance/v1/financial-entries/import - Import entries from parsed data.
		register_rest_route(
			$this->namespace,
			'/financial-entries/import',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'import_entries' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => array(
						'entries'         => array(
							'description' => __( 'Array of entries to import.', 'fair-finance' ),
							'type'        => 'array',
							'required'    => true,
							'items'       => array(
								'type'       => 'object',
								'properties' => array(
									'amount'             => array(
										'type'     => 'number',
										'required' => true,
									),
									'entry_type'         => array(
										'type'     => 'string',
										'required' => true,
									),
									'entry_date'         => array(
										'type'     => 'string',
										'required' => true,
									),
									'description'        => array(
										'type' => 'string',
									),
									'external_reference' => array(
										'type'     => 'string',
										'required' => true,
									),
								),
							),
						),
						'import_source'   => array(
							'description'       => __( 'Source filename of the import.', 'fair-finance' ),
							'type'              => 'string',
							'required'          => false,
							'sanitize_callback' => 'sanitize_file_name',
						),
						'bank_account_id' => array(
							'description' => __( 'Bank account the entries come from; omit or null when unknown.', 'fair-finance' ),
							'type'        => array( 'integer', 'null' ),
							'default'     => null,
						),
					),
				),
			)
		);
	}

	/**
	 * Register the routes of cash sales settled by a budget transfer.
	 *
	 * Their IDs are sale IDs, unrelated to financial entry IDs.
	 *
	 * @return void
	 */
	private function register_settled_sale_routes() {
		$id = array(
			'id' => array(
				'description' => __( 'Unique identifier for the settled cash sale.', 'fair-finance' ),
				'type'        => 'integer',
			),
		);

		// POST /fair-finance/v1/settled-sales - Record a sale with its transfer.
		register_rest_route(
			$this->namespace,
			'/settled-sales',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_settled_sale' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => array_merge(
						$this->get_settled_sale_args(),
						array(
							'event_date_id'     => self::id_arg( __( 'Event date the cash was received at.', 'fair-finance' ), true ),
							'replaces_entry_id' => self::id_arg( __( 'Ordinary cash income the settled sale replaces.', 'fair-finance' ) ),
						)
					),
				),
			)
		);

		// PUT /fair-finance/v1/settled-sales/{id} - Correct a sale and its settlement.
		// DELETE /fair-finance/v1/settled-sales/{id} - Delete a sale.
		register_rest_route(
			$this->namespace,
			'/settled-sales/(?P<id>\d+)',
			array(
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_settled_sale' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array_merge( $id, $this->get_settled_sale_args() ),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_settled_sale' ),
					'permission_callback' => array( $this, 'delete_item_permissions_check' ),
					'args'                => $id,
				),
			)
		);

		// GET /fair-finance/v1/settled-sales/eligible-transfers - Transfers a sale can be linked to.
		register_rest_route(
			$this->namespace,
			'/settled-sales/eligible-transfers',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_eligible_transfers' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
					'args'                => array(
						'event_date_id'    => self::id_arg( __( 'Event date of the sale.', 'fair-finance' ), true ),
						'target_budget_id' => self::id_arg( __( 'Budget the money was transferred to.', 'fair-finance' ), true ),
						'sale_id'          => self::id_arg( __( 'Sale being corrected, whose own transfer stays eligible.', 'fair-finance' ) ),
						'amount'           => array(
							'description'       => __( 'Exact amount of the sale.', 'fair-finance' ),
							'type'              => 'number',
							'required'          => true,
							'minimum'           => 0.01,
							'validate_callback' => 'rest_validate_request_arg',
						),
						'per_page'         => array(
							'type'              => 'integer',
							'default'           => 10,
							'minimum'           => 1,
							'maximum'           => 100,
							'validate_callback' => 'rest_validate_request_arg',
							'sanitize_callback' => 'absint',
						),
						'page'             => array(
							'type'              => 'integer',
							'default'           => 1,
							'minimum'           => 1,
							'validate_callback' => 'rest_validate_request_arg',
							'sanitize_callback' => 'absint',
						),
					),
				),
			)
		);
	}

	/**
	 * Definition of an ID argument, validated by its schema.
	 *
	 * @param string $description Description.
	 * @param bool   $required    Whether the request must carry it.
	 * @return array
	 */
	private static function id_arg( $description, $required = false ) {
		return array(
			'description'       => $description,
			'type'              => 'integer',
			'minimum'           => 1,
			'required'          => $required,
			'validate_callback' => 'rest_validate_request_arg',
			'sanitize_callback' => 'absint',
		);
	}

	/**
	 * Arguments of a settled sale, for creating and correcting it.
	 *
	 * @return array Arguments definition.
	 */
	private function get_settled_sale_args() {
		$fields = $this->get_create_update_args();

		return array(
			'amount'           => $fields['amount'],
			'entry_date'       => $fields['entry_date'],
			'description'      => $fields['description'],
			'settlement'       => array(
				'description'       => __( 'How the cash was settled: create a transfer, or link an existing one.', 'fair-finance' ),
				'type'              => 'string',
				'required'          => true,
				'enum'              => array( SettledSales::MODE_CREATE, SettledSales::MODE_LINK ),
				'validate_callback' => 'rest_validate_request_arg',
			),
			'target_budget_id' => self::id_arg( __( 'Budget that receives the money.', 'fair-finance' ), true ),
			'source_budget_id' => self::id_arg( __( 'Budget of the person who kept the cash, for a new transfer.', 'fair-finance' ) ),
			'transfer_id'      => self::id_arg( __( 'Existing transfer to link.', 'fair-finance' ) ),
		);
	}

	/**
	 * Read and validate a settled sale from a request.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array|WP_Error Input for SettledSales, without the event date.
	 */
	private static function settled_sale_input( $request ) {
		$invalid = self::validate_amount_and_date( $request->get_param( 'amount' ), $request->get_param( 'entry_date' ) );
		if ( $invalid ) {
			return $invalid;
		}

		$mode   = $request->get_param( 'settlement' );
		$source = (int) $request->get_param( 'source_budget_id' );
		$target = (int) $request->get_param( 'target_budget_id' );
		if ( SettledSales::MODE_CREATE === $mode ) {
			if ( ! $source ) {
				return self::field_error( 'source_budget_id', __( 'Choose the budget the money comes from.', 'fair-finance' ), 'rest_invalid_budgets' );
			}
			if ( $source === $target ) {
				return self::field_error( 'target_budget_id', __( 'Source and target budgets must be different.', 'fair-finance' ), 'rest_same_budget' );
			}
		} elseif ( ! $request->get_param( 'transfer_id' ) ) {
			return self::field_error( 'transfer_id', __( 'Choose the transfer that settles the sale.', 'fair-finance' ) );
		}

		return array(
			'amount'           => round( (float) $request->get_param( 'amount' ), 2 ),
			'entry_date'       => $request->get_param( 'entry_date' ),
			'description'      => trim( (string) $request->get_param( 'description' ) ),
			'mode'             => $mode,
			'source_budget_id' => $source,
			'target_budget_id' => $target,
			'transfer_id'      => (int) $request->get_param( 'transfer_id' ),
		);
	}

	/**
	 * Record cash income with the budget transfer that settles it.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function create_settled_sale( $request ) {
		$input = self::settled_sale_input( $request );
		if ( is_wp_error( $input ) ) {
			return $input;
		}

		$input['event_date_id'] = (int) $request->get_param( 'event_date_id' );
		if ( ! self::event_date_exists( $input['event_date_id'] ) ) {
			return self::field_error( 'event_date_id', __( 'The selected event was not found.', 'fair-finance' ), 'rest_event_date_not_found' );
		}

		$sale = SettledSales::create( $input, $request->get_param( 'replaces_entry_id' ) );

		return is_wp_error( $sale ) ? $sale : new WP_REST_Response( $sale, 201 );
	}

	/**
	 * Correct a settled sale and its settlement.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function update_settled_sale( $request ) {
		$input = self::settled_sale_input( $request );
		if ( is_wp_error( $input ) ) {
			return $input;
		}

		return rest_ensure_response( SettledSales::update( (int) $request->get_param( 'id' ), $input ) );
	}

	/**
	 * Delete a settled sale.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function delete_settled_sale( $request ) {
		return rest_ensure_response( SettledSales::delete( (int) $request->get_param( 'id' ) ) );
	}

	/**
	 * Transfers a sale can be linked to.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_eligible_transfers( $request ) {
		try {
			return new WP_REST_Response(
				SettledSales::eligible_transfers(
					array(
						'event_date_id'    => $request->get_param( 'event_date_id' ),
						'amount'           => $request->get_param( 'amount' ),
						'target_budget_id' => $request->get_param( 'target_budget_id' ),
						'sale_id'          => $request->get_param( 'sale_id' ),
					),
					(int) $request->get_param( 'page' ),
					(int) $request->get_param( 'per_page' )
				),
				200
			);
		} catch ( \RuntimeException $error ) {
			return new WP_Error(
				'rest_eligible_transfers_failed',
				__( 'The transfers could not be loaded.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}
	}

	/**
	 * One page of an event's cash sales, settled ones included.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	private function get_event_cash_sales( $request ) {
		$result = FinancialEntry::get_event_cash_sales(
			(int) $request->get_param( 'event_date_id' ),
			(int) $request->get_param( 'page' ),
			min( 100, max( 1, (int) $request->get_param( 'per_page' ) ) )
		);
		if ( null === $result ) {
			return new WP_Error(
				'rest_event_cash_sales_failed',
				__( 'The event’s cash sales could not be loaded.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response(
			array(
				'entries' => array_map(
					function ( $sale ) {
						return $sale instanceof FinancialEntry ? $this->prepare_entry_data( $sale ) : SettledSales::prepare( $sale );
					},
					$result['sales']
				),
				'total'   => $result['total'],
				'pages'   => $result['pages'],
			),
			200
		);
	}

	/**
	 * Get filter parameters for totals and listing
	 *
	 * @return array Arguments definition.
	 */
	private function get_filter_params() {
		return array(
			'date_from'     => array(
				'description'       => __( 'Filter by start date (Y-m-d format).', 'fair-finance' ),
				'type'              => 'string',
				'format'            => 'date',
				'sanitize_callback' => 'sanitize_text_field',
			),
			'date_to'       => array(
				'description'       => __( 'Filter by end date (Y-m-d format).', 'fair-finance' ),
				'type'              => 'string',
				'format'            => 'date',
				'sanitize_callback' => 'sanitize_text_field',
			),
			'budget_id'     => array(
				'description'       => __( 'Filter by budget ID, or "none" for unbudgeted.', 'fair-finance' ),
				'type'              => 'string',
				'sanitize_callback' => 'sanitize_text_field',
			),
			'event_url'     => array(
				'description'       => __( 'Filter by event URL.', 'fair-finance' ),
				'type'              => 'string',
				// Sanitized like stored links, so percent-encoded URLs still match exactly.
				'sanitize_callback' => function ( $value ) {
					return esc_url_raw( (string) $value );
				},
			),
			'event_date_id' => array(
				'description' => __( 'Filter by event date ID.', 'fair-finance' ),
				'type'        => 'integer',
			),
			'entry_type'    => array(
				'description'       => __( 'Filter by entry type: cost, income, or transfer.', 'fair-finance' ),
				'type'              => 'string',
				'enum'              => array( 'cost', 'income', 'transfer' ),
				'sanitize_callback' => 'sanitize_text_field',
			),
			'unmatched'     => array(
				'description' => __( 'Filter to only unmatched entries.', 'fair-finance' ),
				'type'        => 'boolean',
			),
			'classified'    => array(
				'description' => __( 'Filter to entries recorded as event cash or personally paid.', 'fair-finance' ),
				'type'        => 'boolean',
			),
			'tag'           => array(
				'description'       => __( 'Filter by tag, or "none" for untagged.', 'fair-finance' ),
				'type'              => 'string',
				'sanitize_callback' => 'sanitize_text_field',
			),
			'entry_id'      => array(
				'description'       => __( 'Focus on a single entry by ID; other filters are ignored.', 'fair-finance' ),
				'type'              => 'integer',
				'minimum'           => 1,
				// Hand-written args only run an explicit validate_callback, so
				// the type and minimum above are enforced through it.
				'validate_callback' => 'rest_validate_request_arg',
				'sanitize_callback' => 'absint',
			),
		);
	}

	/**
	 * Get collection parameters (filter + pagination)
	 *
	 * @return array Arguments definition.
	 */
	public function get_collection_params() {
		return array_merge(
			$this->get_filter_params(),
			array(
				'per_page' => array(
					'description' => __( 'Maximum number of items per page.', 'fair-finance' ),
					'type'        => 'integer',
					'default'     => 50,
					'minimum'     => 1,
					'maximum'     => 100,
				),
				'page'     => array(
					'description' => __( 'Current page number.', 'fair-finance' ),
					'type'        => 'integer',
					'default'     => 1,
					'minimum'     => 1,
				),
				'orderby'  => array(
					'description'       => __( 'Sort by column.', 'fair-finance' ),
					'type'              => 'string',
					'default'           => 'entry_date',
					'enum'              => array( 'entry_date', 'amount', 'budget_id', 'event_date_id', 'imported_at' ),
					'sanitize_callback' => 'sanitize_text_field',
				),
				'order'    => array(
					'description'       => __( 'Sort direction.', 'fair-finance' ),
					'type'              => 'string',
					'default'           => 'desc',
					'enum'              => array( 'asc', 'desc' ),
					'sanitize_callback' => 'sanitize_text_field',
				),
			)
		);
	}

	/**
	 * Get arguments for create/update endpoints
	 *
	 * @return array Arguments definition.
	 */
	private function get_create_update_args() {
		return array(
			'amount'         => array(
				'description' => __( 'Entry amount (positive value).', 'fair-finance' ),
				'type'        => 'number',
				'required'    => true,
			),
			'entry_type'     => array(
				'description'       => __( 'Entry type: cost or income.', 'fair-finance' ),
				'type'              => 'string',
				'required'          => true,
				'enum'              => array( 'cost', 'income' ),
				'sanitize_callback' => 'sanitize_text_field',
			),
			'entry_date'     => array(
				'description'       => __( 'Entry date (Y-m-d format).', 'fair-finance' ),
				'type'              => 'string',
				'required'          => true,
				'format'            => 'date',
				'sanitize_callback' => 'sanitize_text_field',
			),
			'description'    => array(
				'description'       => __( 'Entry description.', 'fair-finance' ),
				'type'              => 'string',
				'required'          => false,
				'sanitize_callback' => 'sanitize_textarea_field',
			),
			'budget_id'      => array(
				'description' => __( 'Budget ID.', 'fair-finance' ),
				'type'        => array( 'integer', 'null' ),
				'required'    => false,
			),
			'transaction_id' => array(
				'description' => __( 'Transaction ID.', 'fair-finance' ),
				'type'        => 'integer',
				'required'    => false,
			),
			'event_url'      => array(
				'description'       => __( 'Link URL (local or external).', 'fair-finance' ),
				'type'              => array( 'string', 'null' ),
				'required'          => false,
				'sanitize_callback' => function ( $value ) {
					return $value ? esc_url_raw( $value ) : null;
				},
			),
			'event_date_id'  => array(
				'description' => __( 'Linked event date ID.', 'fair-finance' ),
				'type'        => array( 'integer', 'null' ),
				'required'    => false,
			),
			'tag'            => array(
				'description'       => __( 'Optional tag label for cross-cutting categorization.', 'fair-finance' ),
				'type'              => array( 'string', 'null' ),
				'required'          => false,
				'sanitize_callback' => 'sanitize_text_field',
			),
			'payment_source' => array(
				'description' => __( 'Payment source: event_cash or personal_funds; null for an unspecified source. Omit to keep the stored value.', 'fair-finance' ),
				'type'        => array( 'string', 'null' ),
				'required'    => false,
			),
			'payer_name'     => array(
				'description' => __( 'Name of the person who paid a personal-funds expense. Omit to keep the stored value.', 'fair-finance' ),
				'type'        => array( 'string', 'null' ),
				'required'    => false,
			),
		);
	}

	/**
	 * Get arguments for split endpoints (POST and PUT)
	 *
	 * @return array Arguments definition.
	 */
	private function get_split_args() {
		return array(
			'id'          => array(
				'description' => __( 'Unique identifier for the financial entry.', 'fair-finance' ),
				'type'        => 'integer',
			),
			'allocations' => array(
				'description'       => __( 'Array of budget allocations.', 'fair-finance' ),
				'type'              => 'array',
				'required'          => true,
				// Hand-written args only run an explicit validate_callback, so
				// the item schema below is enforced through it.
				'validate_callback' => 'rest_validate_request_arg',
				'items'             => array(
					'type'       => 'object',
					'properties' => array(
						'id'            => array(
							'description' => __( 'Existing allocation ID to update in place (PUT only). Omit for a new allocation.', 'fair-finance' ),
							'type'        => array( 'integer', 'null' ),
						),
						'budget_id'     => array(
							'type' => array( 'integer', 'null' ),
						),
						'amount'        => array(
							'type'     => 'number',
							'required' => true,
						),
						'description'   => array(
							'type' => 'string',
						),
						'event_url'     => array(
							'type' => array( 'string', 'null' ),
						),
						'event_date_id' => array(
							'type' => array( 'integer', 'null' ),
						),
						// Omit to keep an existing allocation's tag, or for a
						// new allocation to inherit the original entry's tag;
						// null or an empty string leaves it untagged.
						'tag'           => array(
							'description' => __( 'Allocation tag. Omit to keep an existing allocation’s tag, or to inherit the entry’s tag for a new one; send an empty value to clear it.', 'fair-finance' ),
							'type'        => array( 'string', 'null' ),
							'maxLength'   => 100,
						),
					),
				),
			),
		);
	}

	/**
	 * Normalize the list's filter parameters from a request.
	 *
	 * Shared by the entries list and the tag totals, so both narrow the
	 * same set of entries.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return array Filters understood by FinancialEntry.
	 */
	private function get_list_filters( $request ) {
		return array(
			'date_from'     => $request->get_param( 'date_from' ),
			'date_to'       => $request->get_param( 'date_to' ),
			'budget_id'     => $request->get_param( 'budget_id' ),
			'event_url'     => $request->get_param( 'event_url' ),
			'event_date_id' => $request->get_param( 'event_date_id' ),
			'tag'           => $request->get_param( 'tag' ),
			'entry_type'    => $request->get_param( 'entry_type' ),
			'unmatched'     => $request->get_param( 'unmatched' ),
			'classified'    => rest_sanitize_boolean( $request->get_param( 'classified' ) ),
		);
	}

	/**
	 * Get all entries with filters
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_items( $request ) {
		$event_operations = $request->get_param( 'event_operations' ) && $request->get_param( 'event_date_id' );
		if ( $event_operations && 'income' === $request->get_param( 'entry_type' ) ) {
			return $this->get_event_cash_sales( $request );
		}

		$filters = array_merge(
			$this->get_list_filters( $request ),
			array(
				'entry_id'  => $request->get_param( 'entry_id' ),
				'own_costs' => $event_operations,
				'per_page'  => $request->get_param( 'per_page' ),
				'page'      => $request->get_param( 'page' ),
				'orderby'   => $request->get_param( 'orderby' ),
				'order'     => $request->get_param( 'order' ),
			)
		);

		$result = FinancialEntry::get_filtered( $filters );

		$data = array(
			'entries' => array_map(
				function ( $entry ) {
					$entry_data = $this->prepare_entry_data( $entry );

					if ( $entry->parent_entry_id ) {
						$parent = FinancialEntry::get_by_id( $entry->parent_entry_id );
						if ( $parent ) {
							$parent_data             = $this->prepare_entry_data( $parent );
							$parent_data['children'] = array_map(
								function ( $child ) {
									return $child->to_array();
								},
								FinancialEntry::get_children( $parent->id )
							);
							$entry_data['parent'] = $parent_data;
						}
					} else {
						$children = FinancialEntry::get_children( $entry->id );
						if ( ! empty( $children ) ) {
							$entry_data['children'] = array_map(
								function ( $child ) {
									return $child->to_array();
								},
								$children
							);
						}
					}

					return $entry_data;
				},
				$result['entries']
			),
			'total'   => $result['total'],
			'pages'   => $result['pages'],
		);

		return new WP_REST_Response( $data, 200 );
	}

	/**
	 * Prepare entry data with participant info
	 *
	 * @param FinancialEntry $entry Entry object.
	 * @return array Entry data array with participant info.
	 */
	private function prepare_entry_data( $entry ) {
		$entry_data = $entry->to_array();

		if ( $entry->participant_id ) {
			$entry_data['participant'] = apply_filters( 'fair_payment_prepare_participant', null, $entry->participant_id );
		}

		if ( 'transfer' === $entry->entry_type ) {
			$entry_data['created_by_name']  = self::creator_display_name( $entry->created_by );
			$entry_data['created_at_local'] = self::utc_to_site_local( $entry->created_at );
			$entry_data['settled_sale']     = SettledSales::transfer_note( $entry->id );
		}

		return $entry_data;
	}

	/**
	 * Current display name of the user who created an entry.
	 *
	 * A deleted account, or an entry recorded before creators were stored,
	 * yields null so the UI shows "Unknown" instead of another user's name.
	 *
	 * @param int|null $user_id Creator's user ID.
	 * @return string|null Display name, or null when unavailable.
	 */
	private static function creator_display_name( $user_id ) {
		if ( ! $user_id ) {
			return null;
		}

		$user = get_userdata( (int) $user_id );
		if ( ! $user || '' === (string) $user->display_name ) {
			return null;
		}

		return $user->display_name;
	}

	/**
	 * Convert a stored UTC datetime to a naive site-local datetime.
	 *
	 * @param string|null $utc Stored "Y-m-d H:i:s" UTC datetime.
	 * @return string|null Site-local "Y-m-d H:i:s", or null when unusable.
	 */
	private static function utc_to_site_local( $utc ) {
		if ( ! is_string( $utc ) || ! preg_match( '/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $utc ) || str_starts_with( $utc, '0000' ) ) {
			return null;
		}

		$date = date_create_immutable( $utc, new \DateTimeZone( 'UTC' ) );
		if ( ! $date ) {
			return null;
		}

		return $date->setTimezone( wp_timezone() )->format( 'Y-m-d H:i:s' );
	}

	/**
	 * Get totals
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_totals( $request ) {
		$filters = array(
			'date_from'     => $request->get_param( 'date_from' ),
			'date_to'       => $request->get_param( 'date_to' ),
			'budget_id'     => $request->get_param( 'budget_id' ),
			'event_url'     => $request->get_param( 'event_url' ),
			'event_date_id' => $request->get_param( 'event_date_id' ),
			'tag'           => $request->get_param( 'tag' ),
			'unmatched'     => $request->get_param( 'unmatched' ),
			'entry_id'      => $request->get_param( 'entry_id' ),
		);

		$totals = FinancialEntry::get_totals( $filters );

		return new WP_REST_Response( $totals, 200 );
	}

	/**
	 * Get the cash and personally paid summary for one event date
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_event_summary( $request ) {
		$summary = FinancialEntry::get_event_cash_summary( (int) $request->get_param( 'event_date_id' ) );

		if ( null === $summary ) {
			return new WP_Error(
				'event_summary_failed',
				__( 'The event’s income and expenses summary could not be loaded.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response( $summary, 200 );
	}

	/**
	 * A field-level validation error.
	 *
	 * Shaped like core's rest_invalid_param, so clients can show the
	 * message next to the field named in `params`.
	 *
	 * @param string $field   Request field.
	 * @param string $message Actionable message.
	 * @param string $code    Error code.
	 * @return WP_Error
	 */
	private static function field_error( $field, $message, $code = 'rest_invalid_param' ) {
		return new WP_Error(
			$code,
			$message,
			array(
				'status' => 400,
				'params' => array( $field => $message ),
			)
		);
	}

	/**
	 * Validate an entry's amount and date.
	 *
	 * Amounts are positive, finite, at most two decimals and within the
	 * decimal(10,2) column. Dates are real calendar dates in Y-m-d form.
	 *
	 * @param mixed $amount     Requested amount.
	 * @param mixed $entry_date Requested date.
	 * @return WP_Error|null Error, or null when both are valid.
	 */
	private static function validate_amount_and_date( $amount, $entry_date ) {
		if ( ! is_numeric( $amount ) || ! is_finite( (float) $amount ) || (float) $amount <= 0 ) {
			return self::field_error( 'amount', __( 'Amount must be greater than zero.', 'fair-finance' ), 'rest_invalid_amount' );
		}

		if ( (float) $amount > 99999999.99 ) {
			return self::field_error( 'amount', __( 'Amount must be at most 99,999,999.99.', 'fair-finance' ), 'rest_invalid_amount' );
		}

		if ( abs( round( (float) $amount, 2 ) - (float) $amount ) > 1e-9 ) {
			return self::field_error( 'amount', __( 'Amount can have at most two decimal places.', 'fair-finance' ), 'rest_invalid_amount' );
		}

		if ( empty( $entry_date ) ) {
			return self::field_error( 'entry_date', __( 'Entry date is required.', 'fair-finance' ), 'rest_invalid_entry_date' );
		}

		if ( ! is_string( $entry_date ) || ! preg_match( '/^(\d{4})-(\d{2})-(\d{2})$/', $entry_date, $parts ) || ! checkdate( (int) $parts[2], (int) $parts[3], (int) $parts[1] ) ) {
			return self::field_error( 'entry_date', __( 'Entry date must be a valid date (YYYY-MM-DD).', 'fair-finance' ), 'rest_invalid_entry_date' );
		}

		return null;
	}

	/**
	 * Validate the allocations of a split being created or edited.
	 *
	 * A split needs at least two allocations, each with a nonzero amount
	 * (negative amounts are allowed), and the allocations must add up to the
	 * original entry amount within a 0.01 tolerance. Operation-specific checks,
	 * such as eligibility of the entry or allocation IDs on edit, stay with
	 * each operation.
	 *
	 * @param mixed $allocations  Requested allocations.
	 * @param float $entry_amount Amount of the entry being split.
	 * @return WP_Error|null Error, or null when the allocations are valid.
	 */
	private static function validate_split_allocations( $allocations, $entry_amount ) {
		if ( empty( $allocations ) || ! is_array( $allocations ) || count( $allocations ) < 2 ) {
			return new WP_Error(
				'rest_invalid_allocations',
				__( 'At least 2 allocations are required.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		$total_allocated = 0;
		foreach ( $allocations as $allocation ) {
			$amount = isset( $allocation['amount'] ) ? (float) $allocation['amount'] : 0;
			if ( 0.0 === $amount ) {
				return new WP_Error(
					'rest_invalid_allocation_amount',
					__( 'Each allocation amount must be nonzero.', 'fair-finance' ),
					array( 'status' => 400 )
				);
			}
			$total_allocated += $amount;
		}

		// Check total matches original (with 0.01 tolerance).
		if ( abs( $total_allocated - $entry_amount ) > 0.01 ) {
			return new WP_Error(
				'rest_allocation_mismatch',
				__( 'Total allocations must match the original entry amount.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		return null;
	}

	/**
	 * Resolve and validate the payment source and payer of an entry being
	 * created or updated.
	 *
	 * A field the request omits keeps the existing entry's value (none on
	 * create). The resulting record must be consistent:
	 * - no source: payer is cleared; the entry is an ordinary accounting entry;
	 * - income: the source can only be event cash;
	 * - expense with a source: a nonblank note is required, and personal
	 *   funds also require a nonblank payer name;
	 * - any source: the entry belongs to an existing event date and is not a
	 *   split or matched to online payments, whose meaning it would change.
	 *
	 * @param WP_REST_Request     $request  Request.
	 * @param FinancialEntry|null $existing Entry being updated, or null.
	 * @param array               $result   Resulting entry_type, description and event_date_id.
	 * @return array|WP_Error Payment metadata for the model, or an error.
	 */
	private static function resolve_payment( $request, $existing, $result ) {
		$source = $existing ? $existing->payment_source : null;
		if ( $request->has_param( 'payment_source' ) ) {
			$raw = $request->get_param( 'payment_source' );
			if ( null !== $raw && '' !== $raw && ! in_array( $raw, FinancialEntry::PAYMENT_SOURCES, true ) ) {
				return self::field_error( 'payment_source', __( 'Payment source must be “Event cash” or “Personal funds”.', 'fair-finance' ) );
			}
			$source = ( null === $raw || '' === $raw ) ? null : $raw;
		}

		$payer = $existing ? $existing->payer_name : null;
		if ( $request->has_param( 'payer_name' ) ) {
			$raw = $request->get_param( 'payer_name' );
			if ( null !== $raw && ! is_string( $raw ) ) {
				return self::field_error( 'payer_name', __( 'Payer name must be text.', 'fair-finance' ) );
			}
			$payer = null === $raw ? null : trim( sanitize_text_field( $raw ) );
		}

		if ( null === $source ) {
			return array(
				'payment_source' => null,
				'payer_name'     => null,
			);
		}

		if ( 'income' === $result['entry_type'] && FinancialEntry::SOURCE_EVENT_CASH !== $source ) {
			return self::field_error( 'payment_source', __( 'Income can only be recorded as event cash.', 'fair-finance' ) );
		}

		if ( 'cost' === $result['entry_type'] && '' === trim( (string) $result['description'] ) ) {
			return self::field_error( 'description', __( 'Enter a note explaining the expense.', 'fair-finance' ) );
		}

		if ( FinancialEntry::SOURCE_PERSONAL_FUNDS === $source ) {
			if ( null === $payer || '' === $payer ) {
				return self::field_error( 'payer_name', __( 'Enter the name of the person who paid.', 'fair-finance' ) );
			}
			if ( function_exists( 'mb_strlen' ) ? mb_strlen( $payer ) > 255 : strlen( $payer ) > 255 ) {
				return self::field_error( 'payer_name', __( 'Payer name can be at most 255 characters.', 'fair-finance' ) );
			}
		} else {
			$payer = null;
		}

		$event_date_id = $result['event_date_id'];
		if ( ! $event_date_id ) {
			return self::field_error( 'event_date_id', __( 'Event cash and personally paid entries must belong to an event.', 'fair-finance' ) );
		}
		$event_changed = ! $existing || (int) $existing->event_date_id !== $event_date_id;
		if ( $event_changed && ! self::event_date_exists( $event_date_id ) ) {
			return self::field_error( 'event_date_id', __( 'The selected event was not found.', 'fair-finance' ), 'rest_event_date_not_found' );
		}

		if ( $existing ) {
			$conflict = self::classification_conflict( $existing );
			if ( $conflict && $source !== $existing->payment_source ) {
				return $conflict;
			}
		}

		return array(
			'payment_source' => $source,
			'payer_name'     => $payer,
		);
	}

	/**
	 * Refuse a payment-source change on a bank import.
	 *
	 * A bank import's origin is the bank: it can never be recorded as event
	 * cash or personal funds. A legacy import that already stores such a
	 * classification keeps it as recorded, and it cannot be changed or
	 * cleared here either; correcting it is a separate process. Sending the
	 * stored values back unchanged is allowed, so unrelated edits work.
	 *
	 * @param WP_REST_Request $request  Request.
	 * @param FinancialEntry  $existing Bank-imported entry being updated.
	 * @return null|WP_Error Null to leave the stored classification alone.
	 */
	private static function bank_import_payment_guard( $request, $existing ) {
		$changed = false;

		if ( $request->has_param( 'payment_source' ) ) {
			$raw     = $request->get_param( 'payment_source' );
			$source  = ( null === $raw || '' === $raw ) ? null : $raw;
			$changed = $source !== $existing->payment_source;
		}

		if ( ! $changed && $request->has_param( 'payer_name' ) ) {
			$raw     = $request->get_param( 'payer_name' );
			$payer   = is_string( $raw ) ? trim( sanitize_text_field( $raw ) ) : $raw;
			$stored  = FinancialEntry::SOURCE_PERSONAL_FUNDS === $existing->payment_source ? (string) $existing->payer_name : '';
			$changed = ( null === $payer ? '' : $payer ) !== $stored;
		}

		if ( ! $changed ) {
			return null;
		}

		return new WP_Error(
			'rest_entry_bank_import',
			$existing->is_classified()
				? __( 'This bank import was recorded with a payment source before bank imports were protected. That record is kept as it is and cannot be changed here.', 'fair-finance' )
				: __( 'A bank import cannot be recorded as event cash or personal funds. Its origin stays the bank.', 'fair-finance' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Whether a Fair Events event date exists.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return bool
	 */
	private static function event_date_exists( $event_date_id ) {
		return class_exists( '\\FairEvents\\Models\\EventDates' )
			&& (bool) \FairEvents\Models\EventDates::get_by_id( (int) $event_date_id );
	}

	/**
	 * Why an entry cannot carry a payment source, if it cannot.
	 *
	 * Split parents and allocations are counted through each other, and an
	 * entry matched to online payments already stands for those payments, so
	 * classifying either as cash would change what the totals mean.
	 *
	 * @param FinancialEntry $entry Entry.
	 * @return WP_Error|null
	 */
	private static function classification_conflict( $entry ) {
		if ( $entry->parent_entry_id || FinancialEntry::has_children( $entry->id ) ) {
			return new WP_Error(
				'rest_entry_split',
				__( 'A split entry cannot be recorded as event cash or personally paid. Remove the split first.', 'fair-finance' ),
				array( 'status' => 409 )
			);
		}

		if ( ! empty( $entry->transaction_ids ) || $entry->transaction_id ) {
			return new WP_Error(
				'rest_entry_matched',
				__( 'An entry matched to online payments cannot be recorded as event cash or personally paid. Unmatch it first.', 'fair-finance' ),
				array( 'status' => 409 )
			);
		}

		return null;
	}

	/**
	 * Refuse an operation that would change what a classified entry means.
	 *
	 * @param FinancialEntry $entry   Entry.
	 * @param string         $message Translated, actionable explanation.
	 * @return WP_Error|null
	 */
	private static function classified_entry_guard( $entry, $message ) {
		if ( ! $entry->is_classified() ) {
			return null;
		}

		return new WP_Error( 'rest_entry_classified', $message, array( 'status' => 409 ) );
	}

	/**
	 * Get the number of entries awaiting a budget
	 *
	 * Independent of any table filter: counts every standalone entry and
	 * split allocation without a budget, excluding split parents.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_unbudgeted_count( $request ) {
		$count = FinancialEntry::count_unbudgeted();

		if ( null === $count ) {
			return new WP_Error(
				'unbudgeted_count_failed',
				__( 'The number of entries without a budget could not be loaded.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response( array( 'count' => $count ), 200 );
	}

	/**
	 * Get distinct event URLs used in entries
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response Response object.
	 */
	public function get_event_urls( $request ) {
		$urls = FinancialEntry::get_distinct_event_urls();

		return new WP_REST_Response( $urls, 200 );
	}

	/**
	 * Get distinct tags used in entries
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response Response object.
	 */
	public function get_tags( $request ) {
		$tags = FinancialEntry::get_distinct_tags();

		return new WP_REST_Response( $tags, 200 );
	}

	/**
	 * Get totals grouped by tag
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response Response object.
	 */
	public function get_totals_by_tag( $request ) {
		$stats = FinancialEntry::get_totals_by_tag( $this->get_list_filters( $request ) );

		return new WP_REST_Response( $stats, 200 );
	}

	/**
	 * Get distinct event date IDs used in entries
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response Response object.
	 */
	public function get_event_date_ids( $request ) {
		$ids = FinancialEntry::get_distinct_event_date_ids();

		return new WP_REST_Response( $ids, 200 );
	}

	/**
	 * Get single entry
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_item( $request ) {
		$id    = (int) $request->get_param( 'id' );
		$entry = FinancialEntry::get_by_id( $id );

		if ( ! $entry ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Financial entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		return new WP_REST_Response( array_merge( $entry->to_array(), array( 'unmatch' => self::get_unmatch_details( $entry ) ) ), 200 );
	}

	/**
	 * What unmatching an entry would remove, for the admin to review first.
	 *
	 * Lists every association unmatching clears: the junction links plus a
	 * legacy column link the junction lacks. A link whose transaction record
	 * is gone is still listed, marked missing, rather than silently omitted.
	 * `settlement_protected` is null when protection could not be checked.
	 *
	 * @param FinancialEntry $entry Entry.
	 * @return array
	 */
	private static function get_unmatch_details( $entry ) {
		$ids = $entry->transaction_ids;
		if ( $entry->transaction_id && ! in_array( $entry->transaction_id, $ids, true ) ) {
			$ids[] = $entry->transaction_id;
		}

		$transactions = array();
		foreach ( $ids as $tid ) {
			$t              = class_exists( Transaction::class ) ? Transaction::get_by_id( $tid ) : null;
			$transactions[] = $t
				? array(
					'id'          => (int) $t->id,
					'amount'      => (float) $t->amount,
					'currency'    => $t->currency,
					'description' => $t->description,
					'created_at'  => $t->created_at,
					'missing'     => false,
				)
				: array(
					'id'      => (int) $tid,
					'missing' => true,
				);
		}

		try {
			$protected = \FairFinance\Services\SettlementReconciliation::entry_in_use( $entry->id );
		} catch ( \Throwable $error ) {
			$protected = null;
		}

		return array(
			'transactions'         => $transactions,
			'settlement_protected' => $protected,
		);
	}

	/**
	 * Create new entry
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function create_item( $request ) {
		$amount         = $request->get_param( 'amount' );
		$entry_type     = $request->get_param( 'entry_type' );
		$entry_date     = $request->get_param( 'entry_date' );
		$description    = $request->get_param( 'description' );
		$budget_id      = $request->get_param( 'budget_id' );
		$transaction_id = $request->get_param( 'transaction_id' );
		$event_url      = $request->get_param( 'event_url' );
		$event_date_id  = $request->get_param( 'event_date_id' );
		$tag            = $request->get_param( 'tag' );

		$invalid = self::validate_amount_and_date( $amount, $entry_date );
		if ( $invalid ) {
			return $invalid;
		}

		if ( ! in_array( $entry_type, array( 'cost', 'income' ), true ) ) {
			return new WP_Error(
				'rest_invalid_entry_type',
				__( 'Entry type must be cost or income.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		$payment = self::resolve_payment(
			$request,
			null,
			array(
				'entry_type'    => $entry_type,
				'description'   => $description,
				'event_date_id' => ! empty( $event_date_id ) ? (int) $event_date_id : null,
			)
		);
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		$entry_id = FinancialEntry::create(
			$amount,
			$entry_type,
			$entry_date,
			$description,
			! empty( $budget_id ) ? $budget_id : null,
			! empty( $transaction_id ) ? $transaction_id : null,
			! empty( $event_url ) ? $event_url : null,
			! empty( $event_date_id ) ? $event_date_id : null,
			! empty( $tag ) ? $tag : null,
			$payment
		);

		if ( is_wp_error( $entry_id ) ) {
			return $entry_id;
		}
		if ( ! $entry_id ) {
			return new WP_Error(
				'rest_entry_creation_failed',
				__( 'Failed to create financial entry.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		$entry = FinancialEntry::get_by_id( $entry_id );

		return new WP_REST_Response( $entry->to_array(), 201 );
	}

	/**
	 * Update entry
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function update_item( $request ) {
		$id             = (int) $request->get_param( 'id' );
		$amount         = $request->get_param( 'amount' );
		$entry_type     = $request->get_param( 'entry_type' );
		$entry_date     = $request->get_param( 'entry_date' );
		$description    = $request->get_param( 'description' );
		$budget_id      = $request->get_param( 'budget_id' );
		$transaction_id = $request->get_param( 'transaction_id' );
		$event_url      = $request->get_param( 'event_url' );
		$event_date_id  = $request->get_param( 'event_date_id' );
		$tag            = $request->get_param( 'tag' );

		// Check if entry exists.
		$existing = FinancialEntry::get_by_id( $id );
		if ( ! $existing ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Financial entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		$invalid = self::validate_amount_and_date( $amount, $entry_date );
		if ( $invalid ) {
			return $invalid;
		}

		if ( ! in_array( $entry_type, array( 'cost', 'income' ), true ) ) {
			return new WP_Error(
				'rest_invalid_entry_type',
				__( 'Entry type must be cost or income.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		// The stored source and payer stay unless the request names them, and
		// the resulting record is validated as a whole, so an edit from the
		// general accounting editor cannot leave a classified entry invalid.
		// A bank import keeps whatever it stores, unvalidated: null leaves it.
		$payment = $existing->is_bank_import()
			? self::bank_import_payment_guard( $request, $existing )
			: self::resolve_payment(
				$request,
				$existing,
				array(
					'entry_type'    => $entry_type,
					'description'   => $description,
					'event_date_id' => ! empty( $event_date_id ) ? (int) $event_date_id : null,
				)
			);
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		$success = FinancialEntry::update(
			$id,
			$amount,
			$entry_type,
			$entry_date,
			$description,
			! empty( $budget_id ) ? $budget_id : null,
			! empty( $transaction_id ) ? $transaction_id : null,
			! empty( $event_url ) ? $event_url : null,
			! empty( $event_date_id ) ? $event_date_id : null,
			! empty( $tag ) ? $tag : null,
			$payment
		);

		if ( is_wp_error( $success ) ) {
			return $success;
		}
		if ( ! $success ) {
			return new WP_Error(
				'rest_entry_update_failed',
				__( 'Failed to update financial entry.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		$entry = FinancialEntry::get_by_id( $id );

		return new WP_REST_Response( $entry->to_array(), 200 );
	}

	/**
	 * Delete entry
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function delete_item( $request ) {
		$id = (int) $request->get_param( 'id' );

		// Check if entry exists.
		$existing = FinancialEntry::get_by_id( $id );
		if ( ! $existing ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Financial entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		$success = FinancialEntry::delete( $id );

		if ( is_wp_error( $success ) ) {
			return $success;
		}
		if ( ! $success ) {
			return new WP_Error(
				'rest_entry_delete_failed',
				__( 'Failed to delete financial entry.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response(
			array(
				'deleted' => true,
				'entry'   => $existing->to_array(),
			),
			200
		);
	}

	/**
	 * Match entry to transaction
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function match_transaction( $request ) {
		$id              = (int) $request->get_param( 'id' );
		$transaction_id  = $request->get_param( 'transaction_id' );
		$transaction_ids = $request->get_param( 'transaction_ids' );

		// Check if entry exists.
		$entry = FinancialEntry::get_by_id( $id );
		if ( ! $entry ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Financial entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		$guard = self::classified_entry_guard(
			$entry,
			__( 'Event cash and personally paid entries cannot be matched to online payments.', 'fair-finance' )
		);
		if ( $guard ) {
			return $guard;
		}

		// has_param(), not get_param(), so the administrator explicitly
		// reviewing and clearing the proposal (an explicit null) is
		// distinguishable from the field being absent entirely (fall back to
		// the automatic per-transaction resolvers below).
		$has_reviewed_budget = $request->has_param( 'budget_id' );
		$reviewed_budget_id  = null;
		if ( $has_reviewed_budget ) {
			$raw                = $request->get_param( 'budget_id' );
			$reviewed_budget_id = ( null !== $raw && '' !== $raw ) ? (int) $raw : null;

			if ( $reviewed_budget_id && ! Budget::get_by_id( $reviewed_budget_id ) ) {
				return new WP_Error(
					'rest_invalid_budget',
					__( 'Budget not found.', 'fair-finance' ),
					array( 'status' => 400 )
				);
			}
		}

		// Build list of transaction IDs to match.
		$ids_to_match = array();
		if ( ! empty( $transaction_ids ) && is_array( $transaction_ids ) ) {
			$ids_to_match = array_map( 'intval', $transaction_ids );
		} elseif ( ! empty( $transaction_id ) ) {
			$ids_to_match = array( (int) $transaction_id );
		} else {
			return new WP_Error(
				'rest_missing_param',
				__( 'Either transaction_id or transaction_ids is required.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		// Verify all transactions exist, keeping the loaded rows so the
		// allocation planning doesn't fetch each one a second time.
		$transactions_by_id = array();
		foreach ( $ids_to_match as $tid ) {
			$transaction = Transaction::get_by_id( $tid );
			if ( ! $transaction ) {
				return new WP_Error(
					'rest_transaction_not_found',
					/* translators: %d: transaction ID */
					sprintf( __( 'Transaction %d not found.', 'fair-finance' ), $tid ),
					array( 'status' => 404 )
				);
			}
			$transactions_by_id[ $tid ] = (array) $transaction;
		}

		$allocation = ( new ReconciliationAllocation() )->match(
			$id,
			array_values( $transactions_by_id ),
			$has_reviewed_budget ? array( 'budget_id' => $reviewed_budget_id ) : null
		);

		if ( is_wp_error( $allocation ) ) {
			return $allocation;
		}

		$entry = FinancialEntry::get_by_id( $id );

		return new WP_REST_Response( array_merge( $entry->to_array(), array( 'allocation' => $allocation ) ), 200 );
	}

	/**
	 * Preview the allocation a match would create, without writing.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function preview_match( $request ) {
		$id = (int) $request->get_param( 'id' );
		if ( ! FinancialEntry::get_by_id( $id ) ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Financial entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		$transactions = array();
		foreach ( array_map( 'intval', (array) $request->get_param( 'transaction_ids' ) ) as $tid ) {
			$transaction = Transaction::get_by_id( $tid );
			if ( ! $transaction ) {
				return new WP_Error(
					'rest_transaction_not_found',
					/* translators: %d: transaction ID */
					sprintf( __( 'Transaction %d not found.', 'fair-finance' ), $tid ),
					array( 'status' => 404 )
				);
			}
			$transactions[] = (array) $transaction;
		}

		return new WP_REST_Response( ( new ReconciliationAllocation() )->plan_match( $id, $transactions ), 200 );
	}

	/**
	 * Read the importing Connected Site's local id from transaction metadata.
	 *
	 * @param object $transaction Transaction row.
	 * @return int|null
	 */
	private static function get_transaction_connected_site_id( $transaction ) {
		if ( empty( $transaction->metadata ) ) {
			return null;
		}

		$meta = json_decode( (string) $transaction->metadata, true );

		return is_array( $meta ) && ! empty( $meta['connected_site_id'] )
			? (int) $meta['connected_site_id']
			: null;
	}

	/**
	 * Unmatch entry from transaction(s)
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function unmatch_transaction( $request ) {
		$id             = (int) $request->get_param( 'id' );
		$transaction_id = $request->get_param( 'transaction_id' );

		// Check if entry exists.
		$entry = FinancialEntry::get_by_id( $id );
		if ( ! $entry ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Financial entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		if ( ! empty( $transaction_id ) ) {
			$success = FinancialEntry::unmatch_single_transaction( $id, (int) $transaction_id );
		} else {
			$success = FinancialEntry::unmatch_transaction( $id );
		}

		if ( ! $success ) {
			return new WP_Error(
				'rest_unmatch_failed',
				__( 'Failed to unmatch entry from transaction. Nothing was changed.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		$entry = FinancialEntry::get_by_id( $id );

		return new WP_REST_Response( $entry->to_array(), 200 );
	}

	/**
	 * Split entry into multiple budget allocations
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function split_entry( $request ) {
		$id          = (int) $request->get_param( 'id' );
		$allocations = $request->get_param( 'allocations' );

		// Check if entry exists.
		$entry = FinancialEntry::get_by_id( $id );
		if ( ! $entry ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Financial entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		$guard = self::classified_entry_guard(
			$entry,
			__( 'Event cash and personally paid entries cannot be split. Edit the entry instead, or record each part as its own operation.', 'fair-finance' )
		);
		if ( $guard ) {
			return $guard;
		}

		// Cannot split a child entry.
		if ( $entry->parent_entry_id ) {
			return new WP_Error(
				'rest_entry_is_child',
				__( 'Cannot split a child entry.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		// Cannot split an already-split entry.
		if ( FinancialEntry::has_children( $id ) ) {
			return new WP_Error(
				'rest_entry_already_split',
				__( 'Entry is already split.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		$allocation_error = self::validate_split_allocations( $allocations, $entry->amount );
		if ( $allocation_error ) {
			return $allocation_error;
		}

		$child_ids = FinancialEntry::split_entry( $id, $allocations );

		if ( is_wp_error( $child_ids ) ) {
			return $child_ids;
		}
		if ( ! $child_ids ) {
			return new WP_Error(
				'rest_split_failed',
				__( 'Failed to split entry.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		$children = FinancialEntry::get_children( $id );

		return new WP_REST_Response(
			array(
				'parent'   => $entry->to_array(),
				'children' => array_map(
					function ( $child ) {
						return $child->to_array();
					},
					$children
				),
			),
			201
		);
	}

	/**
	 * Update an existing split entry's allocations
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function update_split_entry( $request ) {
		$id          = (int) $request->get_param( 'id' );
		$allocations = $request->get_param( 'allocations' );

		// Check if entry exists.
		$entry = FinancialEntry::get_by_id( $id );
		if ( ! $entry ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Financial entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		// Cannot update split on a child entry.
		if ( $entry->parent_entry_id ) {
			return new WP_Error(
				'rest_entry_is_child',
				__( 'Cannot update split on a child entry.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		// Must already be split.
		if ( ! FinancialEntry::has_children( $id ) ) {
			return new WP_Error(
				'rest_entry_not_split',
				__( 'Entry is not split.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		$allocation_error = self::validate_split_allocations( $allocations, $entry->amount );
		if ( $allocation_error ) {
			return $allocation_error;
		}

		$id_error = FinancialEntry::split_id_error( $id, $allocations );
		if ( 'duplicate' === $id_error ) {
			return new WP_Error(
				'rest_duplicate_allocation_id',
				__( 'Each existing allocation can be listed only once.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}
		if ( 'foreign' === $id_error ) {
			return new WP_Error(
				'rest_invalid_allocation_id',
				__( 'An allocation does not belong to this entry. Reload the entry and edit its split again.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		$child_ids = FinancialEntry::update_split( $id, $allocations );

		if ( is_wp_error( $child_ids ) ) {
			return $child_ids;
		}
		if ( ! $child_ids ) {
			return new WP_Error(
				'rest_update_split_failed',
				__( 'Failed to update split.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		$children = FinancialEntry::get_children( $id );

		return new WP_REST_Response(
			array(
				'parent'   => $entry->to_array(),
				'children' => array_map(
					function ( $child ) {
						return $child->to_array();
					},
					$children
				),
			),
			200
		);
	}

	/**
	 * Unsplit entry (delete all child entries)
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function unsplit_entry( $request ) {
		$id = (int) $request->get_param( 'id' );

		// Check if entry exists.
		$entry = FinancialEntry::get_by_id( $id );
		if ( ! $entry ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Financial entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		// Check it actually has children.
		if ( ! FinancialEntry::has_children( $id ) ) {
			return new WP_Error(
				'rest_entry_not_split',
				__( 'Entry is not split.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		$success = FinancialEntry::unsplit_entry( $id );

		if ( is_wp_error( $success ) ) {
			return $success;
		}
		if ( ! $success ) {
			return new WP_Error(
				'rest_unsplit_failed',
				__( 'Failed to unsplit entry.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response( $entry->to_array(), 200 );
	}

	/**
	 * Get arguments for transfer endpoints
	 *
	 * @return array Arguments definition.
	 */
	private function get_transfer_args() {
		return array(
			'amount'           => array(
				'description' => __( 'Transfer amount (positive value).', 'fair-finance' ),
				'type'        => 'number',
				'required'    => true,
			),
			'entry_date'       => array(
				'description'       => __( 'Transfer date (Y-m-d format).', 'fair-finance' ),
				'type'              => 'string',
				'required'          => true,
				'format'            => 'date',
				'sanitize_callback' => 'sanitize_text_field',
			),
			'source_budget_id' => array(
				'description' => __( 'Source budget ID (money comes from).', 'fair-finance' ),
				'type'        => 'integer',
				'required'    => true,
			),
			'target_budget_id' => array(
				'description' => __( 'Target budget ID (money goes to).', 'fair-finance' ),
				'type'        => 'integer',
				'required'    => true,
			),
			'description'      => array(
				'description'       => __( 'Transfer description.', 'fair-finance' ),
				'type'              => 'string',
				'required'          => false,
				'sanitize_callback' => 'sanitize_textarea_field',
			),
			'event_url'        => array(
				'description'       => __( 'Event URL (local or external).', 'fair-finance' ),
				'type'              => array( 'string', 'null' ),
				'required'          => false,
				'sanitize_callback' => function ( $value ) {
					return $value ? esc_url_raw( $value ) : null;
				},
			),
			'event_date_id'    => array(
				'description' => __( 'Event date ID.', 'fair-finance' ),
				'type'        => array( 'integer', 'null' ),
				'required'    => false,
			),
			'tag'              => array(
				'description'       => __( 'Optional tag label for cross-cutting categorization.', 'fair-finance' ),
				'type'              => array( 'string', 'null' ),
				'required'          => false,
				'sanitize_callback' => 'sanitize_text_field',
			),
		);
	}

	/**
	 * Create a transfer between budgets
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function create_transfer( $request ) {
		$amount           = $request->get_param( 'amount' );
		$entry_date       = $request->get_param( 'entry_date' );
		$source_budget_id = $request->get_param( 'source_budget_id' );
		$target_budget_id = $request->get_param( 'target_budget_id' );
		$description      = $request->get_param( 'description' );
		$event_url        = $request->get_param( 'event_url' );
		$event_date_id    = $request->get_param( 'event_date_id' );
		$participant_id   = $request->get_param( 'participant_id' );
		$tag              = $request->get_param( 'tag' );

		if ( empty( $amount ) || $amount <= 0 ) {
			return new WP_Error(
				'rest_invalid_amount',
				__( 'Amount must be greater than zero.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		if ( empty( $entry_date ) ) {
			return new WP_Error(
				'rest_invalid_entry_date',
				__( 'Entry date is required.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		if ( empty( $source_budget_id ) || empty( $target_budget_id ) ) {
			return new WP_Error(
				'rest_invalid_budgets',
				__( 'Both source and target budgets are required.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		if ( (int) $source_budget_id === (int) $target_budget_id ) {
			return new WP_Error(
				'rest_same_budget',
				__( 'Source and target budgets must be different.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		$parent_id = FinancialEntry::create_transfer(
			$amount,
			$entry_date,
			$source_budget_id,
			$target_budget_id,
			$description,
			! empty( $event_url ) ? $event_url : null,
			! empty( $event_date_id ) ? $event_date_id : null,
			! empty( $participant_id ) ? (int) $participant_id : null,
			! empty( $tag ) ? $tag : null
		);

		if ( is_wp_error( $parent_id ) ) {
			return $parent_id;
		}
		if ( ! $parent_id ) {
			return new WP_Error(
				'rest_transfer_creation_failed',
				__( 'Failed to create transfer.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		$entry    = FinancialEntry::get_by_id( $parent_id );
		$children = FinancialEntry::get_children( $parent_id );

		$entry_data             = $this->prepare_entry_data( $entry );
		$entry_data['children'] = array_map(
			function ( $child ) {
				return $child->to_array();
			},
			$children
		);

		return new WP_REST_Response( $entry_data, 201 );
	}

	/**
	 * Update an existing transfer
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function update_transfer( $request ) {
		$id               = (int) $request->get_param( 'id' );
		$amount           = $request->get_param( 'amount' );
		$entry_date       = $request->get_param( 'entry_date' );
		$source_budget_id = $request->get_param( 'source_budget_id' );
		$target_budget_id = $request->get_param( 'target_budget_id' );

		// Optional details the request leaves out keep their stored values,
		// so an editor without event or tag fields cannot clear them.
		$details = array();
		foreach ( array( 'description', 'event_url', 'event_date_id', 'participant_id', 'tag' ) as $field ) {
			if ( $request->has_param( $field ) ) {
				$details[ $field ] = $request->get_param( $field );
			}
		}

		// Check if entry exists and is a transfer.
		$existing = FinancialEntry::get_by_id( $id );
		if ( ! $existing ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Transfer entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		if ( 'transfer' !== $existing->entry_type ) {
			return new WP_Error(
				'rest_not_a_transfer',
				__( 'Entry is not a transfer.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		if ( empty( $amount ) || $amount <= 0 ) {
			return new WP_Error(
				'rest_invalid_amount',
				__( 'Amount must be greater than zero.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		if ( empty( $entry_date ) ) {
			return new WP_Error(
				'rest_invalid_entry_date',
				__( 'Entry date is required.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		if ( empty( $source_budget_id ) || empty( $target_budget_id ) ) {
			return new WP_Error(
				'rest_invalid_budgets',
				__( 'Both source and target budgets are required.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		if ( (int) $source_budget_id === (int) $target_budget_id ) {
			return new WP_Error(
				'rest_same_budget',
				__( 'Source and target budgets must be different.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		$success = FinancialEntry::update_transfer(
			$id,
			$amount,
			$entry_date,
			$source_budget_id,
			$target_budget_id,
			$details
		);

		if ( is_wp_error( $success ) ) {
			return $success;
		}
		if ( ! $success ) {
			return new WP_Error(
				'rest_transfer_update_failed',
				__( 'Failed to update transfer.', 'fair-finance' ),
				array( 'status' => 500 )
			);
		}

		$entry    = FinancialEntry::get_by_id( $id );
		$children = FinancialEntry::get_children( $id );

		$entry_data             = $this->prepare_entry_data( $entry );
		$entry_data['children'] = array_map(
			function ( $child ) {
				return $child->to_array();
			},
			$children
		);

		return new WP_REST_Response( $entry_data, 200 );
	}

	/**
	 * Search transactions for matching
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function search_transactions( $request ) {
		$amount          = $request->get_param( 'amount' );
		$date_from       = $request->get_param( 'date_from' );
		$date_to         = $request->get_param( 'date_to' );
		$search          = $request->get_param( 'search' );
		$exclude_matched = $request->get_param( 'exclude_matched' );

		// Build filters for transaction search.
		$filters = array(
			'limit'  => 50,
			'status' => 'paid',
		);

		$transactions = Transaction::get_all( $filters );

		// Exclude already-matched transactions.
		if ( $exclude_matched ) {
			$transactions = array_filter(
				$transactions,
				function ( $t ) {
					return ! EntryTransaction::is_transaction_matched( $t->id );
				}
			);
		}

		// Filter by amount if provided (with some tolerance).
		if ( ! empty( $amount ) ) {
			$tolerance    = 0.01;
			$transactions = array_filter(
				$transactions,
				function ( $t ) use ( $amount, $tolerance ) {
					return abs( (float) $t->amount - (float) $amount ) <= $tolerance;
				}
			);
		}

		// Filter by date range if provided.
		if ( ! empty( $date_from ) ) {
			$transactions = array_filter(
				$transactions,
				function ( $t ) use ( $date_from ) {
					return strtotime( $t->created_at ) >= strtotime( $date_from );
				}
			);
		}

		if ( ! empty( $date_to ) ) {
			$transactions = array_filter(
				$transactions,
				function ( $t ) use ( $date_to ) {
					return strtotime( $t->created_at ) <= strtotime( $date_to . ' 23:59:59' );
				}
			);
		}

		// Filter by search term if provided.
		if ( ! empty( $search ) ) {
			$search_lower = strtolower( $search );
			$transactions = array_filter(
				$transactions,
				function ( $t ) use ( $search_lower ) {
					return strpos( strtolower( $t->description ?? '' ), $search_lower ) !== false
						|| strpos( strtolower( $t->mollie_payment_id ?? '' ), $search_lower ) !== false;
				}
			);
		}

		$data = array_map(
			function ( $transaction ) {
				return array(
					'id'                => $transaction->id,
					'mollie_payment_id' => $transaction->mollie_payment_id,
					'amount'            => $transaction->amount,
					'currency'          => $transaction->currency,
					'application_fee'   => $transaction->application_fee,
					'mollie_fee'        => $transaction->mollie_fee,
					'status'            => $transaction->status,
					'description'       => $transaction->description,
					'created_at'        => $transaction->created_at,
				);
			},
			array_values( $transactions )
		);

		return new WP_REST_Response( $data, 200 );
	}

	/**
	 * Import entries from parsed data
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function import_entries( $request ) {
		$entries       = $request->get_param( 'entries' );
		$import_source = $request->get_param( 'import_source' );
		$account_id    = $request->get_param( 'bank_account_id' );

		if ( empty( $entries ) || ! is_array( $entries ) ) {
			return new WP_Error(
				'rest_invalid_entries',
				__( 'No entries provided for import.', 'fair-finance' ),
				array( 'status' => 400 )
			);
		}

		if ( null !== $account_id && ! BankAccount::get_by_id( (int) $account_id ) ) {
			return self::field_error( 'bank_account_id', __( 'The selected bank account was not found.', 'fair-finance' ), 'rest_bank_account_not_found' );
		}

		$imported = 0;
		$skipped  = 0;
		$errors   = array();

		foreach ( $entries as $index => $entry_data ) {
			// Validate required fields.
			if ( empty( $entry_data['amount'] ) || empty( $entry_data['entry_type'] ) ||
				empty( $entry_data['entry_date'] ) || empty( $entry_data['external_reference'] ) ) {
				++$skipped;
				$errors[] = sprintf(
					/* translators: %d: row number */
					__( 'Row %d: Missing required fields.', 'fair-finance' ),
					$index + 1
				);
				continue;
			}

			// Validate entry_type.
			if ( ! in_array( $entry_data['entry_type'], array( 'cost', 'income' ), true ) ) {
				++$skipped;
				$errors[] = sprintf(
					/* translators: %d: row number */
					__( 'Row %d: Invalid entry type.', 'fair-finance' ),
					$index + 1
				);
				continue;
			}

			// Try to create the entry (will skip if external_reference exists).
			$entry_id = FinancialEntry::create_with_external_reference(
				abs( (float) $entry_data['amount'] ),
				$entry_data['entry_type'],
				sanitize_text_field( $entry_data['entry_date'] ),
				sanitize_text_field( $entry_data['external_reference'] ),
				isset( $entry_data['description'] ) ? sanitize_textarea_field( $entry_data['description'] ) : null,
				null, // No budget_id for imports.
				$import_source,
				null !== $account_id ? (int) $account_id : null
			);

			if ( $entry_id ) {
				++$imported;
			} else {
				++$skipped;
			}
		}

		return new WP_REST_Response(
			array(
				'imported' => $imported,
				'skipped'  => $skipped,
				'errors'   => $errors,
				'message'  => sprintf(
					/* translators: 1: imported count, 2: skipped count */
					__( 'Imported %1$d entries, skipped %2$d (duplicates or errors).', 'fair-finance' ),
					$imported,
					$skipped
				),
			),
			200
		);
	}

	/**
	 * Check permissions for getting items
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool True if user has permission.
	 */
	public function get_items_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Check permissions for getting single item
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool True if user has permission.
	 */
	public function get_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Check permissions for creating item
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool True if user has permission.
	 */
	public function create_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Check permissions for updating item
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool True if user has permission.
	 */
	public function update_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Check permissions for deleting item
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool True if user has permission.
	 */
	public function delete_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Suggest transaction matches for a financial entry
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function suggest_matches( $request ) {
		$id              = (int) $request->get_param( 'id' );
		$tolerance       = (float) $request->get_param( 'tolerance' );
		$date_range_days = (int) $request->get_param( 'date_range_days' );

		$entry = FinancialEntry::get_by_id( $id );
		if ( ! $entry ) {
			return new WP_Error(
				'rest_entry_not_found',
				__( 'Financial entry not found.', 'fair-finance' ),
				array( 'status' => 404 )
			);
		}

		$target_amount = (float) $entry->amount;
		$entry_date    = $entry->entry_date;

		// Get unmatched paid transactions within the date range.
		$date_from = gmdate( 'Y-m-d', strtotime( $entry_date . " -{$date_range_days} days" ) );
		$date_to   = gmdate( 'Y-m-d', strtotime( $entry_date . ' +3 days' ) );

		$filters      = array(
			'limit'  => 200,
			'status' => 'paid',
			'mode'   => 'live',
		);
		$transactions = Transaction::get_all( $filters );

		// Filter: unmatched, within date range.
		$candidates = array();
		foreach ( $transactions as $t ) {
			if ( EntryTransaction::is_transaction_matched( $t->id ) ) {
				continue;
			}
			$t_date = substr( $t->created_at, 0, 10 );
			if ( $t_date >= $date_from && $t_date <= $date_to ) {
				$candidates[] = $t;
			}
		}

		$suggestions = array();

		// Strategy 1: Find single exact match (net amount).
		foreach ( $candidates as $t ) {
			$net = (float) $t->amount - (float) ( $t->application_fee ?? 0 ) - (float) ( $t->mollie_fee ?? 0 );
			if ( abs( $net - $target_amount ) <= $tolerance ) {
				$suggestions[] = array(
					'transaction_ids' => array( (int) $t->id ),
					'total_amount'    => (float) $t->amount,
					'net_amount'      => $net,
					'difference'      => round( $net - $target_amount, 2 ),
					'strategy'        => 'exact_single',
				);
			}
		}

		// Strategy 2: Greedy accumulation sorted by date.
		usort(
			$candidates,
			function ( $a, $b ) {
				return strcmp( $a->created_at, $b->created_at );
			}
		);

		$greedy_ids   = array();
		$greedy_total = 0.0;
		$greedy_net   = 0.0;
		foreach ( $candidates as $t ) {
			$net           = (float) $t->amount - (float) ( $t->application_fee ?? 0 ) - (float) ( $t->mollie_fee ?? 0 );
			$greedy_ids[]  = (int) $t->id;
			$greedy_total += (float) $t->amount;
			$greedy_net   += $net;

			if ( $greedy_net >= $target_amount - $tolerance ) {
				break;
			}
		}

		if ( ! empty( $greedy_ids ) && count( $greedy_ids ) > 1 && abs( $greedy_net - $target_amount ) <= $tolerance * count( $greedy_ids ) ) {
			$suggestions[] = array(
				'transaction_ids' => $greedy_ids,
				'total_amount'    => round( $greedy_total, 2 ),
				'net_amount'      => round( $greedy_net, 2 ),
				'difference'      => round( $greedy_net - $target_amount, 2 ),
				'strategy'        => 'greedy_date',
			);
		}

		// Strategy 3: All candidates in date range.
		if ( count( $candidates ) > 1 ) {
			$all_ids   = array();
			$all_total = 0.0;
			$all_net   = 0.0;
			foreach ( $candidates as $t ) {
				$net        = (float) $t->amount - (float) ( $t->application_fee ?? 0 ) - (float) ( $t->mollie_fee ?? 0 );
				$all_ids[]  = (int) $t->id;
				$all_total += (float) $t->amount;
				$all_net   += $net;
			}

			if ( abs( $all_net - $target_amount ) <= $tolerance * count( $all_ids ) ) {
				$suggestions[] = array(
					'transaction_ids' => $all_ids,
					'total_amount'    => round( $all_total, 2 ),
					'net_amount'      => round( $all_net, 2 ),
					'difference'      => round( $all_net - $target_amount, 2 ),
					'strategy'        => 'all_in_range',
				);
			}
		}

		// Deduplicate suggestions with identical transaction ID sets.
		$seen               = array();
		$unique_suggestions = array();
		foreach ( $suggestions as $s ) {
			$key = implode( ',', $s['transaction_ids'] );
			if ( ! isset( $seen[ $key ] ) ) {
				$seen[ $key ]         = true;
				$unique_suggestions[] = $s;
			}
		}

		// Sort by smallest absolute difference.
		usort(
			$unique_suggestions,
			function ( $a, $b ) {
				return abs( $a['difference'] ) <=> abs( $b['difference'] );
			}
		);

		return new WP_REST_Response( array_slice( $unique_suggestions, 0, 3 ), 200 );
	}

	/**
	 * Saved settlement associations keyed by bank entry, or none when saved
	 * settlement reconciliation is unavailable.
	 *
	 * @param string|null $date_from Earliest bank entry date.
	 * @param string|null $date_to Latest bank entry date.
	 * @return array
	 */
	private static function get_settlement_associations( $date_from, $date_to ) {
		if ( ! class_exists( 'FairPaymentsConnector\\Database\\SettlementRepository' ) || ! method_exists( 'FairPaymentsConnector\\Services\\SettlementStore', 'supports_reconciliation_guards' ) ) {
			return array();
		}
		try {
			return ( new \FairFinance\Services\SettlementReconciliation() )->associations( $date_from, $date_to );
		} catch ( \Throwable $error ) {
			return array();
		}
	}

	/**
	 * Get reconciliation data: unmatched entries, unmatched transactions, and matched entries
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response Response object.
	 */
	public function get_reconciliation( $request ) {
		$date_from = $request->get_param( 'date_from' );
		$date_to   = $request->get_param( 'date_to' );

		// Get unmatched income entries (bank imports that need matching).
		$entry_filters = array(
			'unmatched' => true,
			'per_page'  => 100,
			'page'      => 1,
		);
		if ( $date_from ) {
			$entry_filters['date_from'] = $date_from;
		}
		if ( $date_to ) {
			$entry_filters['date_to'] = $date_to;
		}

		$unmatched_entries_result = FinancialEntry::get_filtered( $entry_filters );
		$unmatched_entries        = array_map(
			function ( $entry ) {
				return $entry->to_array();
			},
			$unmatched_entries_result['entries']
		);

		// Get unmatched paid live transactions.
		$all_transactions       = Transaction::get_all(
			array(
				'limit'  => 200,
				'status' => 'paid',
				'mode'   => 'live',
			)
		);
		$unmatched_transactions = array();
		$site_budget_resolver   = new ConnectedSiteBudgetResolver();
		foreach ( $all_transactions as $t ) {
			if ( ! EntryTransaction::is_transaction_matched( $t->id ) ) {
				$t_date = substr( $t->created_at, 0, 10 );
				if ( $date_from && $t_date < $date_from ) {
					continue;
				}
				if ( $date_to && $t_date > $date_to ) {
					continue;
				}
				$connected_site_id        = self::get_transaction_connected_site_id( $t );
				$unmatched_transactions[] = array(
					'id'                => (int) $t->id,
					'mollie_payment_id' => $t->mollie_payment_id,
					'amount'            => (float) $t->amount,
					'currency'          => $t->currency,
					'application_fee'   => null !== $t->application_fee ? (float) $t->application_fee : null,
					'mollie_fee'        => null !== $t->mollie_fee ? (float) $t->mollie_fee : null,
					'status'            => $t->status,
					'description'       => $t->description,
					'created_at'        => $t->created_at,
					// Source attribution + its resolved budget, so the admin
					// UI can propose a budget for a selected group without a
					// second round trip, and can show why (or why not) one is
					// proposed. Never null out on other transaction fields
					// above: both remain null for local/legacy/unattributed
					// transactions.
					'connected_site_id' => $connected_site_id,
					'source_budget_id'  => $site_budget_resolver->resolve( $connected_site_id ),
				);
			}
		}

		// Get matched entries (entries that have linked transactions).
		$matched_filters = array(
			'unmatched' => false,
			'per_page'  => 100,
			'page'      => 1,
		);
		if ( $date_from ) {
			$matched_filters['date_from'] = $date_from;
		}
		if ( $date_to ) {
			$matched_filters['date_to'] = $date_to;
		}

		$matched_entries_result = FinancialEntry::get_filtered( $matched_filters );
		$matched_entries        = array();
		$with_transactions      = static function ( $entry ) {
			$entry_data                 = $entry->to_array();
			$entry_data['transactions'] = array();
			foreach ( $entry->transaction_ids as $tid ) {
				$t = Transaction::get_by_id( $tid );
				if ( $t ) {
					$entry_data['transactions'][] = array(
						'id'                => (int) $t->id,
						'mollie_payment_id' => $t->mollie_payment_id,
						'amount'            => (float) $t->amount,
						'currency'          => $t->currency,
						'application_fee'   => null !== $t->application_fee ? (float) $t->application_fee : null,
						'mollie_fee'        => null !== $t->mollie_fee ? (float) $t->mollie_fee : null,
						'description'       => $t->description,
						'created_at'        => $t->created_at,
					);
				}
			}
			return $entry_data;
		};
		foreach ( $matched_entries_result['entries'] as $entry ) {
			if ( ! empty( $entry->transaction_ids ) ) {
				$matched_entries[] = $with_transactions( $entry );
			}
		}

		// Saved settlement associations need no transaction links to be shown;
		// an entry with both appears once, carrying its settlement.
		$associations = self::get_settlement_associations( $date_from, $date_to );
		foreach ( $matched_entries as &$matched_entry ) {
			$matched_entry['settlement'] = $associations[ (int) $matched_entry['id'] ] ?? null;
			unset( $associations[ (int) $matched_entry['id'] ] );
		}
		unset( $matched_entry );
		foreach ( $associations as $entry_id => $settlement ) {
			$entry = FinancialEntry::get_by_id( $entry_id );
			if ( ! $entry ) {
				continue;
			}
			$entry_data               = $with_transactions( $entry );
			$entry_data['settlement'] = $settlement;
			$matched_entries[]        = $entry_data;
		}

		return new WP_REST_Response(
			array(
				'unmatched_entries'      => $unmatched_entries,
				'unmatched_transactions' => $unmatched_transactions,
				'matched_entries'        => $matched_entries,
			),
			200
		);
	}
}
