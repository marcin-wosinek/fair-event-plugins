<?php
/**
 * Payment mode of transactions and purchases, for sales notifications.
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\SignupPaymentLink;

defined( 'WPINC' ) || die;

/**
 * Whether a payment was made in production (Mollie live mode) or test mode
 * (#2705), read from local records only.
 *
 * - A transaction's mode is the one Mollie reported for it, which Connector
 *   stores as `provider_mode` when it creates, syncs or imports the
 *   payment. It never changes when the site later switches modes.
 * - A transaction from before that is classified only by corroborated
 *   evidence of its own: the mode Connector logged when it called Mollie
 *   for it, matching the `testmode` it stored. That flag alone was set
 *   from the site setting (at creation, or by Connector's v3 migration),
 *   so on its own, missing, or contradicted it gives {@see self::UNKNOWN}.
 * - A purchase's mode is that of the paid charge that confirmed it, from
 *   its payment links. Failed and superseded attempts and add-on charges
 *   don't decide it. Paid charges in different modes give Unknown. A
 *   purchase with no paid charge (free or manually recorded) has no mode
 *   and keeps its existing reporting treatment.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 * phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- generated %d lists.
 */
class PaymentMode {

	/**
	 * Made in Mollie live mode.
	 */
	const PRODUCTION = 'production';

	/**
	 * Made in Mollie test mode.
	 */
	const TEST = 'test';

	/**
	 * The mode can't be established.
	 */
	const UNKNOWN = 'unknown';

	/**
	 * Every mode, in reporting order.
	 */
	const ALL = array( self::PRODUCTION, self::TEST, self::UNKNOWN );

	/**
	 * IDs per query.
	 */
	private const CHUNK = 500;

	/**
	 * Whether Connector's table has `provider_mode`, per request.
	 *
	 * @var bool|null
	 */
	private static $provider_column = null;

	/**
	 * A mode from a transaction's evidence. Pure.
	 *
	 * @param string|null $provider_mode Mode Mollie reported ('live'/'test'), or null.
	 * @param bool[]      $logged        Test mode Connector logged on each Mollie call for it.
	 * @param bool|null   $stored        Its stored `testmode` flag; null when unreadable.
	 * @return string One of {@see self::ALL}.
	 */
	public static function from_evidence( $provider_mode, array $logged, $stored ) {
		if ( 'live' === $provider_mode ) {
			return self::PRODUCTION;
		}
		if ( 'test' === $provider_mode ) {
			return self::TEST;
		}

		$logged = array_values( array_unique( array_map( 'boolval', $logged ) ) );
		if ( 1 !== count( $logged ) || null === $stored || (bool) $stored !== $logged[0] ) {
			return self::UNKNOWN;
		}
		return $logged[0] ? self::TEST : self::PRODUCTION;
	}

	/**
	 * Modes of Connector transactions.
	 *
	 * @param int[] $transaction_ids Transaction IDs.
	 * @return array<int, string> Mode by transaction ID; Unknown for each one
	 *     missing, and for all while Connector can't be read.
	 */
	public static function for_transactions( array $transaction_ids ) {
		global $wpdb;

		$transaction_ids = self::ids( $transaction_ids );
		$modes           = array_fill_keys( $transaction_ids, self::UNKNOWN );
		if ( ! $transaction_ids || ! PaymentHistoryCompatibility::payment_information_available() ) {
			return $modes;
		}

		$table    = \FairPaymentsConnector\Database\Schema::get_payments_table_name();
		$provider = self::provider_column() ? 'provider_mode' : 'NULL AS provider_mode';
		$rows     = array();
		foreach ( array_chunk( $transaction_ids, self::CHUNK ) as $chunk ) {
			foreach ( (array) $wpdb->get_results(
				$wpdb->prepare(
					"SELECT id, testmode, {$provider} FROM %i WHERE id IN ( " . implode( ', ', array_fill( 0, count( $chunk ), '%d' ) ) . ' )',
					array_merge( array( $table ), $chunk )
				),
				ARRAY_A
			) as $row ) {
				$rows[ (int) $row['id'] ] = $row;
			}
		}

		$logged = self::logged_modes(
			array_keys(
				array_filter(
					$rows,
					static function ( $row ) {
						return ! in_array( $row['provider_mode'], array( 'live', 'test' ), true );
					}
				)
			)
		);

		foreach ( $rows as $id => $row ) {
			$modes[ $id ] = self::from_evidence(
				null !== $row['provider_mode'] ? (string) $row['provider_mode'] : null,
				$logged[ $id ] ?? array(),
				null !== $row['testmode'] ? (bool) (int) $row['testmode'] : null
			);
		}
		return $modes;
	}

	/**
	 * Modes of purchases, from the paid charges that confirmed them.
	 *
	 * @param int[] $signup_ids Purchase IDs.
	 * @return array<int, string|null> Mode by purchase ID; null for a
	 *     purchase with no paid charge (free or manually recorded), and for
	 *     all while Connector can't be read.
	 */
	public static function for_signups( array $signup_ids ) {
		global $wpdb;

		$signup_ids = self::ids( $signup_ids );
		$charges    = array();
		if ( $signup_ids && PaymentHistoryCompatibility::storage_available() && PaymentHistoryCompatibility::payment_information_available() ) {
			foreach ( array_chunk( $signup_ids, self::CHUNK ) as $chunk ) {
				foreach ( (array) $wpdb->get_results(
					$wpdb->prepare(
						'SELECT lk.signup_id, lk.transaction_id
						FROM %i AS lk INNER JOIN %i AS t ON t.id = lk.transaction_id
						WHERE lk.signup_id IN ( ' . implode( ', ', array_fill( 0, count( $chunk ), '%d' ) ) . " ) AND lk.role = %s AND t.status = 'paid'",
						array_merge(
							array( SignupPaymentLink::table(), \FairPaymentsConnector\Database\Schema::get_payments_table_name() ),
							$chunk,
							array( SignupPaymentLink::ROLE_CHARGE )
						)
					),
					ARRAY_A
				) as $row ) {
					$charges[ (int) $row['signup_id'] ][] = (int) $row['transaction_id'];
				}
			}
		}

		$transactions = $charges ? self::for_transactions( array_merge( ...array_values( $charges ) ) ) : array();
		$modes        = array_fill_keys( $signup_ids, null );
		foreach ( $charges as $signup_id => $transaction_ids ) {
			$modes[ $signup_id ] = self::combine(
				array_map(
					static function ( $id ) use ( $transactions ) {
						return $transactions[ $id ] ?? self::UNKNOWN;
					},
					$transaction_ids
				)
			);
		}
		return $modes;
	}

	/**
	 * One mode for several charges: theirs when they agree, otherwise
	 * Unknown. Pure.
	 *
	 * @param string[] $modes Modes.
	 * @return string
	 */
	public static function combine( array $modes ) {
		$modes = array_values( array_unique( $modes ) );
		return 1 === count( $modes ) && in_array( $modes[0], self::ALL, true ) ? $modes[0] : self::UNKNOWN;
	}

	/**
	 * Forget the cached column check.
	 *
	 * @return void
	 */
	public static function reset_cache() {
		self::$provider_column = null;
	}

	/**
	 * The test mode Connector logged on each Mollie call made for the
	 * transactions.
	 *
	 * @param int[] $transaction_ids Transaction IDs.
	 * @return array<int, bool[]>
	 */
	private static function logged_modes( array $transaction_ids ) {
		global $wpdb;

		$transaction_ids = self::ids( $transaction_ids );
		if ( ! $transaction_ids || ! method_exists( \FairPaymentsConnector\Database\Schema::class, 'get_log_table_name' ) ) {
			return array();
		}
		$table = \FairPaymentsConnector\Database\Schema::get_log_table_name();
		if ( $table !== $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) ) ) {
			return array();
		}

		$logged = array();
		foreach ( array_chunk( $transaction_ids, self::CHUNK ) as $chunk ) {
			foreach ( (array) $wpdb->get_results(
				$wpdb->prepare(
					'SELECT transaction_id, context FROM %i WHERE event = %s AND transaction_id IN ( ' . implode( ', ', array_fill( 0, count( $chunk ), '%d' ) ) . ' )',
					array_merge( array( $table, 'mollie_call_started' ), $chunk )
				),
				ARRAY_A
			) as $row ) {
				$context = json_decode( (string) $row['context'], true );
				if ( is_array( $context ) && is_bool( $context['testmode'] ?? null ) ) {
					$logged[ (int) $row['transaction_id'] ][] = $context['testmode'];
				}
			}
		}
		return $logged;
	}

	/**
	 * Whether Connector stores the mode Mollie reported.
	 *
	 * @return bool
	 */
	private static function provider_column() {
		global $wpdb;

		if ( null === self::$provider_column ) {
			self::$provider_column = (bool) $wpdb->get_results(
				$wpdb->prepare( 'SHOW COLUMNS FROM %i LIKE %s', \FairPaymentsConnector\Database\Schema::get_payments_table_name(), 'provider_mode' )
			);
		}
		return self::$provider_column;
	}

	/**
	 * Positive, distinct integer IDs.
	 *
	 * @param array $ids IDs.
	 * @return int[]
	 */
	private static function ids( array $ids ) {
		return array_values( array_unique( array_filter( array_map( 'intval', $ids ), static fn( $id ) => $id > 0 ) ) );
	}
}
