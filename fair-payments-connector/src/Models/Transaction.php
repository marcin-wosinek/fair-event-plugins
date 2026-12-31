<?php
/**
 * Transaction Model
 *
 * @package FairPaymentsConnector
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- model layer reads/writes a custom table directly; caching is left to callers.
 */

namespace FairPaymentsConnector\Models;

use FairEventsShared\Participants\LinkState;
use FairEventsShared\Money;
use FairEventsShared\Payments\IntegrationFee;

defined( 'WPINC' ) || die;

/**
 * Model class for payment transactions
 */
class Transaction {
	/**
	 * Payment modes as Mollie reports them (`provider_mode`, #2705).
	 */
	public const MODE_LIVE = 'live';
	public const MODE_TEST = 'test';

	/**
	 * Calculate the integration fee for a new transaction.
	 *
	 * The policy is shared with Fair Events (IntegrationFee), so a ticket
	 * paid without the Connector gets the same fee (#2739).
	 *
	 * @param float                   $amount   Transaction amount.
	 * @param \DateTimeInterface|null $now      Moment the transaction is created; defaults to now.
	 * @param \DateTimeZone|null      $timezone Timezone of the cutoff; defaults to the site timezone.
	 * @return float|null Fee, or null when the amount is not positive.
	 */
	public static function calculate_application_fee( $amount, ?\DateTimeInterface $now = null, ?\DateTimeZone $timezone = null ): ?float {
		return IntegrationFee::calculate( $amount, $now, $timezone );
	}

	/**
	 * Create a new transaction record
	 *
	 * @param array                   $data Transaction data.
	 * @param \DateTimeInterface|null $now  Creation moment used for the fee; defaults to now.
	 * @return int|false Transaction ID or false on failure.
	 */
	public static function create( $data, ?\DateTimeInterface $now = null ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		// Determine testmode from current settings.
		$mode     = get_option( 'fair_payment_mode', 'test' );
		$testmode = ( 'live' === $mode ) ? 0 : 1;

		$defaults = array(
			'mollie_payment_id'      => '',
			'post_id'                => null,
			'event_date_id'          => null,
			'user_id'                => get_current_user_id(),
			'participant_id'         => null,
			'participant_link_state' => null,
			'amount'                 => 0,
			'currency'               => Money::site_currency(),
			'status'                 => 'draft',
			'testmode'               => $testmode,
			'description'            => '',
			'redirect_url'           => '',
			'webhook_url'            => '',
			'checkout_url'           => '',
			'metadata'               => '',
			'access_token'           => null,
		);

		$data = wp_parse_args( $data, $defaults );

		$data['application_fee'] = self::calculate_application_fee( $data['amount'], $now );

		// Convert metadata array to JSON if needed.
		if ( is_array( $data['metadata'] ) ) {
			$data['metadata'] = wp_json_encode( $data['metadata'] );
		}

		$inserted = $wpdb->insert(
			$table_name,
			array(
				'mollie_payment_id'      => $data['mollie_payment_id'],
				'post_id'                => $data['post_id'],
				'event_date_id'          => $data['event_date_id'],
				'user_id'                => $data['user_id'],
				'participant_id'         => $data['participant_id'],
				'participant_link_state' => LinkState::for_new( $data['participant_id'], $data['participant_link_state'] ),
				'amount'                 => $data['amount'],
				'currency'               => $data['currency'],
				'application_fee'        => $data['application_fee'],
				'status'                 => $data['status'],
				'testmode'               => $data['testmode'],
				'description'            => $data['description'],
				'redirect_url'           => $data['redirect_url'],
				'webhook_url'            => $data['webhook_url'],
				'checkout_url'           => $data['checkout_url'],
				'metadata'               => $data['metadata'],
				'access_token'           => $data['access_token'],
			),
			array( '%s', '%d', '%d', '%d', '%d', '%s', '%f', '%s', '%f', '%s', '%d', '%s', '%s', '%s', '%s', '%s', '%s' )
		);

		return $inserted ? $wpdb->insert_id : false;
	}

	/**
	 * Import a transaction from an external source.
	 *
	 * Creates a new transaction record or updates an existing one matched by
	 * mollie_payment_id. Preserves fees, status, mode, description and the
	 * original created_at timestamp so the source and target sites stay in sync.
	 * A Mollie fee already recorded on this site, including zero, is kept; the
	 * source's fee only fills a missing one.
	 *
	 * @param array $data Transaction data from an export file.
	 * @return string 'created', 'updated', or 'skipped'.
	 */
	public static function import( $data ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		$mollie_payment_id = isset( $data['mollie_payment_id'] ) ? (string) $data['mollie_payment_id'] : '';

		if ( '' === $mollie_payment_id ) {
			return 'skipped';
		}

		$metadata = array();
		if ( ! empty( $data['source_domain'] ) ) {
			$metadata['source_domain'] = (string) $data['source_domain'];
		}
		if ( ! empty( $data['detail_url'] ) ) {
			$metadata['detail_url'] = (string) $data['detail_url'];
		}
		if ( isset( $data['event_date_id'] ) && null !== $data['event_date_id'] ) {
			$metadata['source_event_date_id'] = (int) $data['event_date_id'];
		}
		if ( ! empty( $data['connected_site_id'] ) ) {
			// Immutable local id of the Connected Site this payment was
			// imported from, kept separate from source_domain/detail_url
			// above (both mutable) so reconciliation can attribute a stable
			// source budget even if the site is later relabeled or moved.
			$metadata['connected_site_id'] = (int) $data['connected_site_id'];
		}

		$row = array(
			'amount'          => isset( $data['amount'] ) ? (float) $data['amount'] : 0,
			'currency'        => ! empty( $data['currency'] ) ? (string) $data['currency'] : Money::site_currency(),
			'mollie_fee'      => isset( $data['mollie_fee'] ) && null !== $data['mollie_fee'] ? (float) $data['mollie_fee'] : null,
			'application_fee' => isset( $data['application_fee'] ) && null !== $data['application_fee'] ? (float) $data['application_fee'] : null,
			'status'          => ! empty( $data['status'] ) ? (string) $data['status'] : 'paid',
			'testmode'        => ! empty( $data['testmode'] ) ? 1 : 0,
			'description'     => isset( $data['description'] ) ? (string) $data['description'] : '',
			'metadata'        => wp_json_encode( $metadata ),
		);

		if ( ! self::lock_payment( $mollie_payment_id ) ) {
			return 'skipped';
		}

		try {
			$existing = self::get_by_mollie_id( $mollie_payment_id );

			if ( $existing ) {
				$formats = array( '%f', '%s', '%f', '%f', '%s', '%d', '%s', '%s' );

				// A fee recorded here — fetched from Mollie, or a recorded
				// zero — wins over whatever the source sends; the source only
				// fills a fee that is still missing.
				if ( null !== $existing->mollie_fee ) {
					unset( $row['mollie_fee'] );
					unset( $formats[2] );
				}

				$wpdb->update(
					$table_name,
					$row,
					array( 'mollie_payment_id' => $mollie_payment_id ),
					array_values( $formats ),
					array( '%s' )
				);
				return 'updated';
			}

			$row['mollie_payment_id'] = $mollie_payment_id;

			$formats = array( '%f', '%s', '%f', '%f', '%s', '%d', '%s', '%s', '%s' );

			if ( ! empty( $data['created_at'] ) ) {
				$row['created_at'] = (string) $data['created_at'];
				$formats[]         = '%s';
			}

			$inserted = $wpdb->insert( $table_name, $row, $formats );

			return $inserted ? 'created' : 'skipped';
		} finally {
			self::unlock_payment( $mollie_payment_id );
		}
	}

	/**
	 * Serialize imports of one Mollie payment ID across requests.
	 *
	 * The mollie_payment_id index is not unique, so a lookup followed by an
	 * insert could otherwise create the same payment twice when two imports
	 * run at once.
	 *
	 * @param string $mollie_payment_id Mollie payment ID.
	 * @return bool True when the lock was acquired.
	 */
	private static function lock_payment( $mollie_payment_id ) {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- named lock, not data.
		return 1 === (int) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK( %s, 10 )', 'fair_payment_import_' . md5( $mollie_payment_id ) ) );
	}

	/**
	 * Release the lock taken by lock_payment().
	 *
	 * @param string $mollie_payment_id Mollie payment ID.
	 * @return void
	 */
	private static function unlock_payment( $mollie_payment_id ) {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- named lock, not data.
		$wpdb->query( $wpdb->prepare( 'SELECT RELEASE_LOCK( %s )', 'fair_payment_import_' . md5( $mollie_payment_id ) ) );
	}

	/**
	 * Import a Mollie payment without changing an existing local transaction.
	 *
	 * @param array $data Normalized Mollie payment data.
	 * @return string 'created', 'existing', or 'failed'.
	 */
	public static function import_mollie_create_only( $data ) {
		$payment_id = isset( $data['mollie_payment_id'] ) ? (string) $data['mollie_payment_id'] : '';

		if ( '' === $payment_id ) {
			return 'failed';
		}

		if ( ! self::lock_payment( $payment_id ) ) {
			return 'failed';
		}

		try {
			return self::insert_mollie_payment( $payment_id, $data );
		} finally {
			self::unlock_payment( $payment_id );
		}
	}

	/**
	 * Insert a Mollie payment unless it exists; caller holds the payment lock.
	 *
	 * @param string $payment_id Mollie payment ID.
	 * @param array  $data       Normalized Mollie payment data.
	 * @return string 'created', 'existing', or 'failed'.
	 */
	private static function insert_mollie_payment( $payment_id, $data ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		if ( self::get_by_mollie_id( $payment_id ) ) {
			return 'existing';
		}

		$row = array(
			'mollie_payment_id' => $payment_id,
			'post_id'           => null,
			'event_date_id'     => null,
			'user_id'           => null,
			'participant_id'    => null,
			'amount'            => (float) $data['amount'],
			'currency'          => (string) $data['currency'],
			'mollie_fee'        => $data['mollie_fee'],
			'application_fee'   => $data['application_fee'],
			'status'            => (string) $data['status'],
			'testmode'          => ! empty( $data['testmode'] ) ? 1 : 0,
			'description'       => (string) $data['description'],
			'metadata'          => '',
			'created_at'        => (string) $data['created_at'],
		);

		$formats = array( '%s', '%d', '%d', '%d', '%d', '%f', '%s', '%f', '%f', '%s', '%d', '%s', '%s', '%s' );
		// Mollie's own answer, read from the payment (#2705).
		if ( self::is_provider_mode( $data['provider_mode'] ?? null ) ) {
			$row['provider_mode'] = $data['provider_mode'];
			$formats[]            = '%s';
		}

		$inserted = $wpdb->insert( $table_name, $row, $formats );

		return $inserted ? 'created' : 'failed';
	}

	/**
	 * Link a transaction to the participant its purchase names. Fills the
	 * link only when the transaction is known to never have had one, so a
	 * participant set or removed meanwhile is never replaced (#2943).
	 *
	 * @param int $transaction_id Transaction ID.
	 * @param int $participant_id Participant ID.
	 * @return int Participant the transaction names afterwards, 0 for none.
	 */
	public static function link_participant( $transaction_id, $participant_id ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET participant_id = %d, participant_link_state = %s WHERE id = %d AND participant_id IS NULL AND participant_link_state = %s',
				$table_name,
				$participant_id,
				LinkState::LINKED,
				$transaction_id,
				LinkState::NEVER_LINKED
			)
		);

		return (int) $wpdb->get_var( $wpdb->prepare( 'SELECT participant_id FROM %i WHERE id = %d', $table_name, $transaction_id ) );
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
	}

	/**
	 * Update specific fields on a transaction by ID.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $fields         Associative array of column => value.
	 * @return bool True on success, false on failure.
	 */
	public static function update_fields( $transaction_id, $fields ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		$allowed = array(
			'participant_id' => '%d',
			'user_id'        => '%d',
			'post_id'        => '%d',
			'event_date_id'  => '%d',
		);

		$data    = array();
		$formats = array();

		foreach ( $fields as $column => $value ) {
			if ( ! isset( $allowed[ $column ] ) ) {
				continue;
			}
			$data[ $column ] = $value;
			$formats[]       = $allowed[ $column ];

			// An organizer's choice: a removed participant stays removed.
			if ( 'participant_id' === $column ) {
				$data['participant_link_state'] = $value ? LinkState::LINKED : LinkState::CLEARED;
				$formats[]                      = '%s';
			}
		}

		if ( empty( $data ) ) {
			return false;
		}

		return (bool) $wpdb->update(
			$table_name,
			$data,
			array( 'id' => $transaction_id ),
			$formats,
			array( '%d' )
		);
	}

	/**
	 * Update transaction status
	 *
	 * When $expected_status is given, the update is a compare-and-swap: it only
	 * writes (and returns true) if the row's current status still matches
	 * $expected_status. This lets concurrent callers (e.g. a webhook and a
	 * page-load sync racing on the same transaction) detect that another
	 * process already made the transition, so only one of them proceeds to
	 * fire status-change hooks/notifications.
	 *
	 * @param string      $mollie_payment_id Mollie payment ID.
	 * @param string      $status New status.
	 * @param string|null $expected_status If given, only update when the current status matches this value.
	 * @return bool True if this call performed the update, false on failure or if the status no longer matched.
	 */
	public static function update_status( $mollie_payment_id, $status, $expected_status = null ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		if ( null === $expected_status ) {
			return (bool) $wpdb->update(
				$table_name,
				array( 'status' => $status ),
				array( 'mollie_payment_id' => $mollie_payment_id ),
				array( '%s' ),
				array( '%s' )
			);
		}

		$result = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s WHERE mollie_payment_id = %s AND status = %s',
				$table_name,
				$status,
				$mollie_payment_id,
				$expected_status
			)
		);

		return false !== $result && $result > 0;
	}

	/**
	 * Update Mollie processing fee for a transaction
	 *
	 * @param string $mollie_payment_id Mollie payment ID.
	 * @param float  $mollie_fee Mollie processing fee amount.
	 * @return bool True on success, false on failure.
	 */
	public static function update_mollie_fee( $mollie_payment_id, $mollie_fee ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		return (bool) $wpdb->update(
			$table_name,
			array( 'mollie_fee' => $mollie_fee ),
			array( 'mollie_payment_id' => $mollie_payment_id ),
			array( '%f' ),
			array( '%s' )
		);
	}

	/**
	 * Get IDs of paid transactions that have a Mollie payment ID but no Mollie fee captured yet.
	 *
	 * @param string $mode Optional 'live'|'test'|'' for all.
	 * @return int[]
	 */
	public static function get_ids_missing_mollie_fee( $mode = '' ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		$where_clauses = array(
			"status = 'paid'",
			'mollie_fee IS NULL',
			"mollie_payment_id IS NOT NULL AND mollie_payment_id <> ''",
		);

		if ( '' !== $mode ) {
			$testmode        = 'test' === $mode ? 1 : 0;
			$where_clauses[] = $wpdb->prepare( 'testmode = %d', $testmode );
		}

		$where = implode( ' AND ', $where_clauses );

		$ids = $wpdb->get_col(
			$wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $where is an AND-join of clauses already individually run through $wpdb->prepare() above.
				"SELECT id FROM %i WHERE {$where} ORDER BY created_at DESC",
				$table_name
			)
		);

		return array_map( 'intval', $ids );
	}

	/**
	 * Get transaction by Mollie payment ID
	 *
	 * @param string $mollie_payment_id Mollie payment ID.
	 * @return object|null Transaction object or null if not found.
	 */
	public static function get_by_mollie_id( $mollie_payment_id ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		return $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE mollie_payment_id = %s',
				$table_name,
				$mollie_payment_id
			)
		);
	}

	/**
	 * Get all transactions
	 *
	 * @param array $args Query arguments; see build_where() for the filters.
	 * @return array Array of transaction objects.
	 */
	public static function get_all( $args = array() ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		$defaults = array(
			'limit'   => 50,
			'offset'  => 0,
			'orderby' => 'created_at',
			'order'   => 'DESC',
		);

		$args  = wp_parse_args( $args, $defaults );
		$where = self::build_where( $args );

		$allowed_orderby = array( 'created_at', 'amount', 'status', 'id' );
		$orderby         = in_array( $args['orderby'], $allowed_orderby, true ) ? $args['orderby'] : 'created_at';
		$order           = 'ASC' === strtoupper( $args['order'] ) ? 'ASC' : 'DESC';

		return $wpdb->get_results(
			$wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $where joins clauses already prepared in build_where(); $orderby/$order are validated against allowlists.
				"SELECT t.* FROM %i AS t{$where} ORDER BY t.{$orderby} {$order} LIMIT %d OFFSET %d",
				$table_name,
				$args['limit'],
				$args['offset']
			)
		);
	}

	/**
	 * Count transactions with optional filters
	 *
	 * @param array $args Query arguments; see build_where() for the filters.
	 * @return int Total count.
	 */
	public static function count( $args = array() ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		$where = self::build_where( $args );

		return (int) $wpdb->get_var(
			$wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $where joins clauses already prepared in build_where().
				"SELECT COUNT(*) FROM %i AS t{$where}",
				$table_name
			)
		);
	}

	/**
	 * Build the WHERE clause shared by get_all() and count(), so a list and
	 * its total always describe the same rows.
	 *
	 * Supported filters, combined with AND: `status`, `mode` ('live'|'test'),
	 * `event_date_id`, `date_from` (created_at >=), `date_to` (created_at <=),
	 * `date_before` (created_at <, for an exclusive upper bound), `amount_min`
	 * and `amount_max` (inclusive; null or '' means unset, so zero is a valid
	 * bound) and `search` (see build_search_clause()). Datetimes are UTC, as
	 * stored. The transactions table is aliased `t`.
	 *
	 * @param array $args Query arguments.
	 * @return string Prepared ' WHERE …' fragment, or '' when unfiltered.
	 */
	private static function build_where( array $args ) {
		global $wpdb;

		$where_clauses = array();

		if ( ! empty( $args['status'] ) ) {
			$where_clauses[] = $wpdb->prepare( 't.status = %s', $args['status'] );
		}

		if ( isset( $args['mode'] ) && '' !== $args['mode'] ) {
			$testmode        = 'test' === $args['mode'] ? 1 : 0;
			$where_clauses[] = $wpdb->prepare( 't.testmode = %d', $testmode );
		}

		if ( ! empty( $args['event_date_id'] ) ) {
			$where_clauses[] = $wpdb->prepare( 't.event_date_id = %d', (int) $args['event_date_id'] );
		}

		if ( ! empty( $args['date_from'] ) ) {
			$where_clauses[] = $wpdb->prepare( 't.created_at >= %s', $args['date_from'] );
		}

		if ( ! empty( $args['date_to'] ) ) {
			$where_clauses[] = $wpdb->prepare( 't.created_at <= %s', $args['date_to'] );
		}

		if ( ! empty( $args['date_before'] ) ) {
			$where_clauses[] = $wpdb->prepare( 't.created_at < %s', $args['date_before'] );
		}

		if ( isset( $args['amount_min'] ) && '' !== $args['amount_min'] ) {
			$where_clauses[] = $wpdb->prepare( 't.amount >= %f', (float) $args['amount_min'] );
		}

		if ( isset( $args['amount_max'] ) && '' !== $args['amount_max'] ) {
			$where_clauses[] = $wpdb->prepare( 't.amount <= %f', (float) $args['amount_max'] );
		}

		if ( isset( $args['search'] ) && '' !== $args['search'] ) {
			$where_clauses[] = self::build_search_clause( (string) $args['search'] );
		}

		if ( empty( $where_clauses ) ) {
			return '';
		}

		return ' WHERE ' . implode( ' AND ', $where_clauses );
	}

	/**
	 * Build the search predicate: one OR group over the transaction ID (exact,
	 * for a numeric term), the Mollie payment ID, the description and the
	 * displayed person.
	 *
	 * The person follows the list's Person column: the linked participant's
	 * full name and email when a participant source is registered and the
	 * participant exists, otherwise the WordPress user's display name and
	 * email. Person matches use EXISTS, so they never duplicate a transaction.
	 *
	 * @param string $search Search term.
	 * @return string Prepared, parenthesized predicate.
	 */
	private static function build_search_clause( $search ) {
		global $wpdb;

		$like    = '%' . $wpdb->esc_like( $search ) . '%';
		$matches = array(
			$wpdb->prepare( 't.mollie_payment_id LIKE %s', $like ),
			$wpdb->prepare( 't.description LIKE %s', $like ),
		);

		if ( ctype_digit( $search ) && strlen( $search ) <= 18 ) {
			$matches[] = $wpdb->prepare( 't.id = %d', (int) $search );
		}

		$user_match = $wpdb->prepare(
			'EXISTS ( SELECT 1 FROM %i AS u WHERE u.ID = t.user_id AND ( u.display_name LIKE %s OR u.user_email LIKE %s ) )',
			$wpdb->users,
			$like,
			$like
		);

		$source = self::get_participant_search_source();

		if ( null === $source ) {
			$matches[] = $user_match;
		} else {
			$name_columns = implode( ', ', array_fill( 0, count( $source['name_columns'] ), 'p.%i' ) );

			// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- $name_columns is a list of %i placeholders filled from the merged values.
			$matches[] = $wpdb->prepare(
				"EXISTS ( SELECT 1 FROM %i AS p WHERE p.%i = t.participant_id AND ( CONCAT_WS( ' ', {$name_columns} ) LIKE %s OR p.%i LIKE %s ) )",
				array_merge(
					array( $source['table'], $source['id_column'] ),
					$source['name_columns'],
					array( $like, $source['email_column'], $like )
				)
			);
			// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

			$participant_exists = $wpdb->prepare(
				'EXISTS ( SELECT 1 FROM %i AS p WHERE p.%i = t.participant_id )',
				$source['table'],
				$source['id_column']
			);

			$matches[] = "( NOT {$participant_exists} AND {$user_match} )";
		}

		return '( ' . implode( ' OR ', $matches ) . ' )';
	}

	/**
	 * Resolve where participant names and emails can be searched.
	 *
	 * @return array|null Validated source descriptor, or null when no plugin provides one.
	 */
	private static function get_participant_search_source() {
		/**
		 * Filters the table that holds the participants transactions link to
		 * through `participant_id`, so the transaction search can match their
		 * name and email in SQL.
		 *
		 * Return a plain array of identifiers — never SQL:
		 * `table` (full table name), `id_column`, `name_columns` (list, joined
		 * with spaces into the full name) and `email_column`.
		 *
		 * @param array|null $source Source descriptor, or null when participants are unavailable.
		 */
		$source = apply_filters( 'fair_payment_participant_search_source', null );

		if ( ! is_array( $source ) ) {
			return null;
		}

		foreach ( array( 'table', 'id_column', 'email_column' ) as $key ) {
			if ( empty( $source[ $key ] ) || ! is_string( $source[ $key ] ) ) {
				return null;
			}
		}

		if ( empty( $source['name_columns'] ) || ! is_array( $source['name_columns'] ) ) {
			return null;
		}

		$source['name_columns'] = array_values( array_filter( $source['name_columns'], 'is_string' ) );

		return $source['name_columns'] ? $source : null;
	}

	/**
	 * Get transaction by ID
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object|null Transaction object or null if not found.
	 */
	public static function get_by_id( $transaction_id ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		return $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE id = %d',
				$table_name,
				$transaction_id
			)
		);
	}

	/**
	 * Mark transaction as payment initiated
	 *
	 * The mode Mollie reported for the new payment is stored with its ID
	 * (#2705), so the transaction keeps the mode it was really made in
	 * even when the site setting changes later or changed since the
	 * transaction was created.
	 *
	 * @param int         $transaction_id Transaction ID.
	 * @param string      $mollie_payment_id Mollie payment ID.
	 * @param string      $checkout_url Mollie checkout URL.
	 * @param string|null $mode Mode Mollie reported: 'live' or 'test'; null when unknown.
	 * @return bool True on success, false on failure.
	 */
	public static function mark_payment_initiated( $transaction_id, $mollie_payment_id, $checkout_url, $mode = null ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		$data    = array(
			'mollie_payment_id'    => $mollie_payment_id,
			'checkout_url'         => $checkout_url,
			'status'               => 'pending_payment',
			'payment_initiated_at' => current_time( 'mysql', true ),
		);
		$formats = array( '%s', '%s', '%s', '%s' );
		if ( self::is_provider_mode( $mode ) ) {
			$data['provider_mode'] = $mode;
			$data['testmode']      = self::MODE_TEST === $mode ? 1 : 0;
			$formats[]             = '%s';
			$formats[]             = '%d';
		}

		return (bool) $wpdb->update(
			$table_name,
			$data,
			array( 'id' => $transaction_id ),
			$formats,
			array( '%d' )
		);
	}

	/**
	 * Store the mode Mollie reported for a transaction's payment when a
	 * status sync reads it (#2705). A mode already stored is kept.
	 *
	 * @param int         $transaction_id Transaction ID.
	 * @param string|null $mode           Mode Mollie reported: 'live' or 'test'.
	 * @return bool Whether a mode was stored.
	 */
	public static function record_provider_mode( $transaction_id, $mode ) {
		global $wpdb;

		if ( ! self::is_provider_mode( $mode ) || (int) $transaction_id <= 0 ) {
			return false;
		}

		return (bool) $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET provider_mode = %s, testmode = %d WHERE id = %d AND provider_mode IS NULL',
				\FairPaymentsConnector\Database\Schema::get_payments_table_name(),
				$mode,
				self::MODE_TEST === $mode ? 1 : 0,
				(int) $transaction_id
			)
		);
	}

	/**
	 * Whether a value is a mode Mollie reports for a payment.
	 *
	 * @param mixed $mode Value.
	 * @return bool
	 */
	public static function is_provider_mode( $mode ) {
		return in_array( $mode, array( self::MODE_LIVE, self::MODE_TEST ), true );
	}

	/**
	 * Check if transaction can initiate payment
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return true|\WP_Error True if can initiate, WP_Error otherwise.
	 */
	public static function can_initiate_payment( $transaction_id ) {
		global $wpdb;
		$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();

		$transaction = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT status, payment_initiated_at FROM %i WHERE id = %d',
				$table_name,
				$transaction_id
			)
		);

		if ( ! $transaction ) {
			return new \WP_Error(
				'transaction_not_found',
				__( 'Transaction not found.', 'fair-payments-connector' )
			);
		}

		// Check if already initiated.
		if ( null !== $transaction->payment_initiated_at ) {
			return new \WP_Error(
				'payment_already_initiated',
				__( 'Payment has already been initiated for this transaction. Create a new transaction to retry.', 'fair-payments-connector' )
			);
		}

		// Check status.
		if ( 'draft' !== $transaction->status ) {
			return new \WP_Error(
				'invalid_transaction_status',
				sprintf(
					/* translators: %s: current transaction status */
					__( 'Transaction status must be "draft" to initiate payment. Current status: %s', 'fair-payments-connector' ),
					$transaction->status
				)
			);
		}

		return true;
	}
}
