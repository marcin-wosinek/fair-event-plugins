<?php
/**
 * Payment transactions in the shared payment tables
 *
 * @package FairEvents
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- reads and writes the shared payment tables; payment state must never be cached.
 */

namespace FairEvents\Payments;

use FairEventsShared\Participants\LinkState;
use FairEventsShared\LineItemTotals;
use FairEventsShared\Payments\IntegrationFee;
use FairEventsShared\Payments\MollieGrant;
use FairEventsShared\Payments\PaymentTables;

defined( 'WPINC' ) || die;

/**
 * Transactions and their line items, as Fair Payments Connector stores them
 * (#2739). Both plugins share the tables, so Fair Events reads them here
 * whether or not the Connector is active.
 *
 * Only the owner of the connection writes: while the Connector is active,
 * PaymentGateway sends every write to it.
 */
class TransactionStore {

	/**
	 * Statuses no provider report follows up on.
	 */
	const TERMINAL_STATUSES = array( 'paid', 'failed', 'canceled', 'expired' );

	/**
	 * A transaction.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object|null
	 */
	public static function get( $transaction_id ) {
		global $wpdb;

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', PaymentTables::transactions(), (int) $transaction_id )
		);
	}

	/**
	 * The transaction of a Mollie payment.
	 *
	 * @param string $mollie_payment_id Mollie payment ID.
	 * @return object|null
	 */
	public static function get_by_mollie_id( $mollie_payment_id ) {
		global $wpdb;

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE mollie_payment_id = %s', PaymentTables::transactions(), (string) $mollie_payment_id )
		);
	}

	/**
	 * A transaction's line items, in order.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object[]
	 */
	public static function line_items( $transaction_id ) {
		global $wpdb;

		return (array) $wpdb->get_results(
			$wpdb->prepare( 'SELECT * FROM %i WHERE transaction_id = %d ORDER BY sort_order ASC', PaymentTables::line_items(), (int) $transaction_id )
		);
	}

	/**
	 * Whether the site has any transaction.
	 *
	 * @return bool
	 */
	public static function has_any() {
		global $wpdb;

		return null !== $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i LIMIT 1', PaymentTables::transactions() ) );
	}

	/**
	 * Create a transaction with its line items, or neither.
	 *
	 * The payment mode is the site's saved one, and the integration fee is
	 * decided now: both stay with the transaction, whenever it is paid.
	 *
	 * @param array                   $data       Column values.
	 * @param array                   $line_items Line items with name, quantity and amount.
	 * @param \DateTimeInterface|null $now        Creation moment used for the fee; defaults to now.
	 * @return int Transaction ID, or 0 on failure.
	 */
	public static function create( array $data, array $line_items, ?\DateTimeInterface $now = null ) {
		global $wpdb;

		$metadata = $data['metadata'] ?? array();
		$inserted = $wpdb->insert(
			PaymentTables::transactions(),
			array(
				'mollie_payment_id'      => '',
				'post_id'                => $data['post_id'] ?? null,
				'event_date_id'          => $data['event_date_id'] ?? null,
				'user_id'                => $data['user_id'] ?? null,
				'participant_id'         => $data['participant_id'] ?? null,
				'participant_link_state' => LinkState::for_new( $data['participant_id'] ?? null, $data['participant_link_state'] ?? null ),
				'amount'                 => $data['amount'],
				'currency'               => $data['currency'],
				'application_fee'        => IntegrationFee::calculate( $data['amount'], $now ),
				'status'                 => 'draft',
				'testmode'               => 'live' === MollieGrant::mode() ? 0 : 1,
				'description'            => $data['description'] ?? '',
				'redirect_url'           => '',
				'webhook_url'            => '',
				'checkout_url'           => '',
				'metadata'               => is_array( $metadata ) ? wp_json_encode( $metadata ) : (string) $metadata,
				'access_token'           => $data['access_token'],
			),
			array( '%s', '%d', '%d', '%d', '%d', '%s', '%f', '%s', '%f', '%s', '%d', '%s', '%s', '%s', '%s', '%s', '%s' )
		);
		if ( ! $inserted ) {
			return 0;
		}

		$transaction_id = (int) $wpdb->insert_id;
		if ( self::insert_line_items( $transaction_id, $line_items ) ) {
			return $transaction_id;
		}

		$wpdb->delete( PaymentTables::line_items(), array( 'transaction_id' => $transaction_id ), array( '%d' ) );
		$wpdb->delete( PaymentTables::transactions(), array( 'id' => $transaction_id ), array( '%d' ) );
		return 0;
	}

	/**
	 * Store a new transaction's line items.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $line_items     Line items.
	 * @return bool
	 */
	private static function insert_line_items( $transaction_id, array $line_items ) {
		global $wpdb;

		$sort_order = 0;
		foreach ( $line_items as $item ) {
			$quantity = isset( $item['quantity'] ) ? absint( $item['quantity'] ) : 1;
			$inserted = $wpdb->insert(
				PaymentTables::line_items(),
				array(
					'transaction_id' => $transaction_id,
					'name'           => $item['name'],
					'description'    => $item['description'] ?? null,
					'quantity'       => $quantity,
					'unit_amount'    => LineItemTotals::normalize_amount( $item['amount'] ),
					'total_amount'   => LineItemTotals::line_total( $quantity, $item['amount'] ),
					'sort_order'     => $sort_order++,
				),
				array( '%d', '%s', '%s', '%d', '%f', '%f', '%d' )
			);
			if ( ! $inserted ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Store the Mollie payment started for a draft transaction, with the
	 * mode Mollie made it in.
	 *
	 * @param int    $transaction_id    Transaction ID.
	 * @param string $mollie_payment_id Mollie payment ID.
	 * @param string $checkout_url      Checkout URL.
	 * @param string $mode              'live' or 'test', as Mollie reported it.
	 * @return bool
	 */
	public static function mark_initiated( $transaction_id, $mollie_payment_id, $checkout_url, $mode ) {
		global $wpdb;

		return (bool) $wpdb->update(
			PaymentTables::transactions(),
			array(
				'mollie_payment_id'    => $mollie_payment_id,
				'checkout_url'         => $checkout_url,
				'status'               => 'pending_payment',
				'payment_initiated_at' => current_time( 'mysql', true ),
				'provider_mode'        => $mode,
				'testmode'             => 'test' === $mode ? 1 : 0,
			),
			array( 'id' => (int) $transaction_id ),
			array( '%s', '%s', '%s', '%s', '%s', '%d' ),
			array( '%d' )
		);
	}

	/**
	 * Store the mode Mollie reported, unless one is stored already (#2705).
	 *
	 * @param int    $transaction_id Transaction ID.
	 * @param string $mode           'live' or 'test'.
	 * @return void
	 */
	public static function record_provider_mode( $transaction_id, $mode ) {
		global $wpdb;

		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET provider_mode = %s, testmode = %d WHERE id = %d AND provider_mode IS NULL',
				PaymentTables::transactions(),
				$mode,
				'test' === $mode ? 1 : 0,
				(int) $transaction_id
			)
		);
	}

	/**
	 * Move a transaction from the status the caller read to a new one. Only
	 * one of several overlapping requests succeeds, and only that one
	 * announces the change.
	 *
	 * @param int    $transaction_id Transaction ID.
	 * @param string $from           Status the caller read.
	 * @param string $to             New status.
	 * @return bool|null True when this call made the change, false when the
	 *                   status was no longer $from, null on a database error.
	 */
	public static function transition( $transaction_id, $from, $to ) {
		global $wpdb;

		$result = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s WHERE id = %d AND status = %s',
				PaymentTables::transactions(),
				$to,
				(int) $transaction_id,
				$from
			)
		);

		return false === $result ? null : $result > 0;
	}

	/**
	 * Store Mollie's own processing fee.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param float $fee            Fee.
	 * @return void
	 */
	public static function set_mollie_fee( $transaction_id, $fee ) {
		global $wpdb;

		$wpdb->update(
			PaymentTables::transactions(),
			array( 'mollie_fee' => $fee ),
			array( 'id' => (int) $transaction_id ),
			array( '%f' ),
			array( '%d' )
		);
	}
}
