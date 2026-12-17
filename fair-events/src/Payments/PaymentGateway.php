<?php
/**
 * Ticket payments, whichever plugin handles them
 *
 * @package FairEvents
 */

namespace FairEvents\Payments;

use FairEvents\Mollie\Connection;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * The one way Fair Events starts, follows and refunds ticket payments
 * (#2739). While Fair Payments Connector is loaded, every version of it owns
 * them and every call goes to it. Fair Events handles them itself only when
 * the Connector is absent.
 *
 * The Connector counts as loaded by the constant its main file defines, never
 * by its classes: another plugin's autoloader can still find those while it
 * is inactive. A loaded Connector that lacks a class leaves payments
 * unavailable; Fair Events never steps in beside it.
 *
 * Turning the `mollie-connection` feature off hides the connection settings.
 * It doesn't stop payments: the stored connection keeps serving checkouts,
 * pending payments and refunds.
 */
class PaymentGateway {

	const CONNECTOR_PAYMENTS = '\FairPaymentsConnector\API\TransactionAPI';
	const CONNECTOR_REFUNDS  = '\FairPaymentsConnector\API\RefundAPI';

	/**
	 * Whether Fair Events handles payments itself.
	 *
	 * @return bool
	 */
	public static function is_standalone() {
		return Connection::owns_connection();
	}

	/**
	 * Whether a ticket payment can be started now.
	 *
	 * @return bool
	 */
	public static function is_configured() {
		if ( self::is_standalone() ) {
			return StandaloneCheckout::is_configured();
		}
		$api = self::CONNECTOR_PAYMENTS;
		return class_exists( $api ) && $api::is_configured();
	}

	/**
	 * A transaction with its line items.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object|null
	 */
	public static function get_transaction( $transaction_id ) {
		if ( ! self::is_standalone() ) {
			$api = self::CONNECTOR_PAYMENTS;
			return class_exists( $api ) ? $api::get_transaction( $transaction_id ) : null;
		}

		$transaction = TransactionStore::get( $transaction_id );
		if ( $transaction ) {
			$transaction->line_items = TransactionStore::line_items( $transaction_id );
		}
		return $transaction;
	}

	/**
	 * Create a transaction from line items.
	 *
	 * @param array $line_items Line items.
	 * @param array $args       Transaction data.
	 * @return int|WP_Error Transaction ID.
	 */
	public static function create_transaction( array $line_items, array $args ) {
		if ( self::is_standalone() ) {
			return StandaloneCheckout::create_transaction( $line_items, $args );
		}
		$api = self::CONNECTOR_PAYMENTS;
		return class_exists( $api ) ? $api::create_transaction( $line_items, $args ) : self::unavailable();
	}

	/**
	 * Start the payment of a draft transaction.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $args           Payment arguments (redirect_url).
	 * @return array|WP_Error checkout_url, mollie_payment_id and status.
	 */
	public static function initiate_payment( $transaction_id, array $args ) {
		if ( self::is_standalone() ) {
			return StandaloneCheckout::initiate_payment( $transaction_id, $args );
		}
		$api = self::CONNECTOR_PAYMENTS;
		return class_exists( $api ) ? $api::initiate_payment( $transaction_id, $args ) : self::unavailable();
	}

	/**
	 * Start or continue a transaction's payment, never a second one.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $args           Payment arguments (redirect_url).
	 * @return array|WP_Error
	 */
	public static function resume_payment( $transaction_id, array $args ) {
		if ( self::is_standalone() ) {
			return StandaloneCheckout::resume_payment( $transaction_id, $args );
		}
		$api = self::CONNECTOR_PAYMENTS;
		return class_exists( $api ) ? $api::resume_payment( $transaction_id, $args ) : self::unavailable();
	}

	/**
	 * Bring a transaction in step with Mollie.
	 *
	 * @param int  $transaction_id Transaction ID.
	 * @param bool $force          Ask Mollie whatever the stored status, and report a failure.
	 * @return object|WP_Error|null The transaction; null when it is missing or can't be synced.
	 */
	public static function sync( $transaction_id, $force = false ) {
		if ( self::is_standalone() ) {
			return StandaloneCheckout::sync( $transaction_id, $force );
		}
		$api = self::CONNECTOR_PAYMENTS;
		return method_exists( $api, 'sync_transaction_status' ) ? $api::sync_transaction_status( $transaction_id, $force ) : null;
	}

	/**
	 * The lifecycle status payment pollers understand.
	 *
	 * @param string $status Transaction status.
	 * @return string confirmed, failed or processing.
	 */
	public static function lifecycle_status( $status ) {
		if ( 'paid' === $status ) {
			return 'confirmed';
		}
		return in_array( $status, array( 'failed', 'canceled', 'expired' ), true ) ? 'failed' : 'processing';
	}

	/**
	 * Whether refunds can be handled at all.
	 *
	 * @return bool
	 */
	public static function supports_refunds() {
		return self::is_standalone() || class_exists( self::CONNECTOR_REFUNDS );
	}

	/**
	 * Whether a refund of the transaction could be requested.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return true|WP_Error
	 */
	public static function refund_availability( $transaction_id ) {
		$api = self::refunds();
		return $api ? $api::availability( $transaction_id ) : self::refunds_unavailable();
	}

	/**
	 * Refund part or all of a transaction.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $args           amount, currency, operation_id, description and metadata.
	 * @return array|WP_Error
	 */
	public static function create_refund( $transaction_id, array $args ) {
		$api = self::refunds();
		return $api ? $api::create_refund( $transaction_id, $args ) : self::refunds_unavailable();
	}

	/**
	 * Find the refund an operation created.
	 *
	 * @param int    $transaction_id Transaction ID.
	 * @param string $operation_id   Operation ID.
	 * @return array|null|WP_Error
	 */
	public static function find_refund( $transaction_id, $operation_id ) {
		$api = self::refunds();
		return $api ? $api::find_refund( $transaction_id, $operation_id ) : self::refunds_unavailable();
	}

	/**
	 * Read one refund.
	 *
	 * @param int    $transaction_id Transaction ID.
	 * @param string $refund_id      Mollie refund ID.
	 * @return array|WP_Error
	 */
	public static function get_refund( $transaction_id, $refund_id ) {
		$api = self::refunds();
		return $api ? $api::get_refund( $transaction_id, $refund_id ) : self::refunds_unavailable();
	}

	/**
	 * The class that handles refunds.
	 *
	 * @return string|null
	 */
	private static function refunds() {
		if ( self::is_standalone() ) {
			return StandaloneRefunds::class;
		}
		return class_exists( self::CONNECTOR_REFUNDS ) ? self::CONNECTOR_REFUNDS : null;
	}

	/**
	 * Error when a loaded Connector can't take payments.
	 *
	 * @return WP_Error
	 */
	private static function unavailable() {
		return new WP_Error( 'payments_unavailable', __( 'Online payment is temporarily unavailable. Please try again later or contact the organizer.', 'fair-events' ), array( 'status' => 503 ) );
	}

	/**
	 * Error when a loaded Connector can't refund. Nothing was sent.
	 *
	 * @return WP_Error
	 */
	private static function refunds_unavailable() {
		return new WP_Error( 'refund_connection_unavailable', StandaloneRefunds::message( 'refund_connection_unavailable' ), array( 'outcome' => StandaloneRefunds::NOT_CREATED ) );
	}
}
