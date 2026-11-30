<?php
/**
 * Refund API for other plugins
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\API;

use FairPaymentsConnector\Database\PaymentLogRepository;
use FairPaymentsConnector\Models\Transaction;
use FairPaymentsConnector\OAuth\GrantedScopes;
use FairPaymentsConnector\Payment\MollieCredentials;
use FairPaymentsConnector\Payment\MolliePaymentHandler;
use FairPaymentsConnector\Payment\MollieRefunds;

defined( 'WPINC' ) || die;

/**
 * Refunds part or all of a paid transaction through the original Mollie
 * payment, with the site's Mollie OAuth connection, in the payment's own
 * test or live mode.
 *
 * The caller owns the refund's lifecycle. It records the attempt and a
 * stable operation identifier before calling create_refund(), and when the
 * outcome is `uncertain` it finds the refund again with find_refund() rather
 * than creating another one. Nothing here stores refunds or changes the
 * transaction: Mollie is the record of what was refunded.
 *
 * Every error is a WP_Error whose data carries `outcome` (`not_created` or
 * `uncertain`, see MollieRefunds) and, for missing permissions,
 * `missing_scopes`.
 */
class RefundAPI {

	/**
	 * Interface version, for capability checks by other plugins.
	 */
	const VERSION = 1;

	/**
	 * Whether a refund of the transaction could be requested, from what this
	 * site knows. Mollie checks the payment itself when the refund is created.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return true|\WP_Error
	 */
	public static function availability( $transaction_id ) {
		$transaction = Transaction::get_by_id( (int) $transaction_id );

		return null === $transaction ? self::error( 'refund_transaction_not_found' ) : self::check_transaction( $transaction );
	}

	/**
	 * Request a refund of the transaction's original payment.
	 *
	 * Arguments: `amount` (decimal string above zero), `currency` (the
	 * transaction's), `operation_id` (the caller's stable identifier, 8–64
	 * letters, digits, `-` or `_`), `description` (plain text shown in Mollie)
	 * and `metadata` (further scalar values stored with the refund).
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $args           Refund arguments.
	 * @return array|\WP_Error The refund (see MollieRefunds::normalize()).
	 */
	public static function create_refund( $transaction_id, $args ) {
		$transaction = Transaction::get_by_id( (int) $transaction_id );
		if ( null === $transaction ) {
			return self::error( 'refund_transaction_not_found' );
		}

		$checked = self::check_transaction( $transaction );
		if ( is_wp_error( $checked ) ) {
			return $checked;
		}

		$amount       = isset( $args['amount'] ) ? (string) $args['amount'] : '';
		$currency     = isset( $args['currency'] ) ? (string) $args['currency'] : '';
		$operation_id = isset( $args['operation_id'] ) ? (string) $args['operation_id'] : '';
		$description  = isset( $args['description'] ) ? (string) $args['description'] : '';
		$metadata     = isset( $args['metadata'] ) && is_array( $args['metadata'] ) ? array_filter( $args['metadata'], 'is_scalar' ) : array();

		if ( 1 !== preg_match( '/^[0-9]{1,8}(\.[0-9]{1,2})?$/', $amount ) || self::cents( $amount ) <= 0 ) {
			return self::error( 'refund_invalid_amount' );
		}
		if ( self::cents( $amount ) > self::cents( (string) $transaction->amount ) ) {
			return self::error( 'refund_exceeds_transaction' );
		}
		if ( strtoupper( (string) $transaction->currency ) !== $currency ) {
			return self::error( 'refund_currency_mismatch' );
		}
		if ( 1 !== preg_match( '/^[A-Za-z0-9_-]{8,64}$/', $operation_id ) ) {
			return self::error( 'refund_invalid_operation' );
		}
		if ( '' === trim( $description ) ) {
			$description = __( 'Refund', 'fair-payments-connector' );
		}

		$refunds = self::refunds();
		if ( is_wp_error( $refunds ) ) {
			return $refunds;
		}

		$payment_id = (string) $transaction->mollie_payment_id;
		$testmode   = ! empty( $transaction->testmode );
		$profile_id = get_option( 'fair_payment_mollie_profile_id' );
		$profile_id = is_string( $profile_id ) && '' !== $profile_id ? $profile_id : null;

		$payment = $refunds->check_payment( $payment_id, $testmode, $profile_id, $amount, $currency );
		if ( is_wp_error( $payment ) ) {
			self::log_failure( $transaction, $payment, $amount, $currency );
			return $payment;
		}

		$metadata['transaction_id'] = (int) $transaction->id;
		$refund                     = $refunds->create( $payment_id, $testmode, $amount, $currency, $operation_id, $description, $metadata );

		if ( is_wp_error( $refund ) ) {
			self::log_failure( $transaction, $refund, $amount, $currency );
			return $refund;
		}

		( new PaymentLogRepository() )->log(
			'mollie_refund_created',
			array(
				'transaction_id' => (int) $transaction->id,
				'message'        => 'Refund requested from Mollie.',
				'context'        => array(
					'amount'            => $refund['amount'],
					'currency'          => $refund['currency'],
					'mollie_payment_id' => $payment_id,
					'mollie_refund_id'  => $refund['id'],
					'mollie_status'     => $refund['status'],
					'testmode'          => $testmode,
				),
			)
		);

		return $refund;
	}

	/**
	 * Find the refund an operation created on the transaction's payment.
	 *
	 * @param int    $transaction_id Transaction ID.
	 * @param string $operation_id   Caller's operation identifier.
	 * @return array|null|\WP_Error The refund, null when Mollie has none, or an
	 *                              error when that can't be established.
	 */
	public static function find_refund( $transaction_id, $operation_id ) {
		$transaction = self::readable_transaction( $transaction_id );
		if ( is_wp_error( $transaction ) ) {
			return $transaction;
		}

		$refunds = self::refunds( MollieRefunds::UNCERTAIN );
		if ( is_wp_error( $refunds ) ) {
			return $refunds;
		}

		return $refunds->find( (string) $transaction->mollie_payment_id, ! empty( $transaction->testmode ), (string) $operation_id );
	}

	/**
	 * Read one refund of the transaction's payment.
	 *
	 * @param int    $transaction_id Transaction ID.
	 * @param string $refund_id      Mollie refund ID.
	 * @return array|\WP_Error
	 */
	public static function get_refund( $transaction_id, $refund_id ) {
		$transaction = self::readable_transaction( $transaction_id );
		if ( is_wp_error( $transaction ) ) {
			return $transaction;
		}

		$refunds = self::refunds( MollieRefunds::UNCERTAIN );
		if ( is_wp_error( $refunds ) ) {
			return $refunds;
		}

		return $refunds->get( (string) $transaction->mollie_payment_id, ! empty( $transaction->testmode ), (string) $refund_id );
	}

	/**
	 * Whether a refund status is final.
	 *
	 * @param string $status Mollie refund status.
	 * @return bool
	 */
	public static function is_terminal_status( $status ) {
		return MollieRefunds::is_terminal( (string) $status );
	}

	/**
	 * Local checks: a paid Mollie transaction and a connection allowed to
	 * refund it.
	 *
	 * @param object $transaction Transaction row.
	 * @return true|\WP_Error
	 */
	private static function check_transaction( $transaction ) {
		if ( 'paid' !== $transaction->status ) {
			return self::error( 'refund_transaction_not_paid' );
		}
		if ( empty( $transaction->mollie_payment_id ) ) {
			return self::error( 'refund_provider_reference_missing' );
		}

		$connection = self::check_connection();

		return is_wp_error( $connection ) ? $connection : true;
	}

	/**
	 * A transaction whose refunds can be read: it exists, has a Mollie
	 * payment and the connection may read refunds.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object|\WP_Error
	 */
	private static function readable_transaction( $transaction_id ) {
		$transaction = Transaction::get_by_id( (int) $transaction_id );
		if ( null === $transaction ) {
			return self::error( 'refund_transaction_not_found', MollieRefunds::UNCERTAIN );
		}
		if ( empty( $transaction->mollie_payment_id ) ) {
			return self::error( 'refund_provider_reference_missing', MollieRefunds::UNCERTAIN );
		}

		$connection = self::check_connection( MollieRefunds::UNCERTAIN );

		return is_wp_error( $connection ) ? $connection : $transaction;
	}

	/**
	 * Whether the OAuth connection is usable and allowed to refund.
	 *
	 * @param string $outcome Outcome reported on failure.
	 * @return true|\WP_Error
	 */
	private static function check_connection( $outcome = MollieRefunds::NOT_CREATED ) {
		if ( ! get_option( 'fair_payment_mollie_connected', false ) || MollieCredentials::AVAILABLE !== MollieCredentials::status() ) {
			return self::error( 'refund_connection_unavailable', $outcome );
		}

		$missing = GrantedScopes::missing_refund_scopes();
		if ( ! empty( $missing ) ) {
			return self::error( 'refund_scopes_missing', $outcome, array( 'missing_scopes' => $missing ) );
		}

		return true;
	}

	/**
	 * The refund adapter on an authenticated client.
	 *
	 * @param string $outcome Outcome reported when the client can't be built.
	 * @return MollieRefunds|\WP_Error
	 */
	private static function refunds( $outcome = MollieRefunds::NOT_CREATED ) {
		try {
			$handler = new MolliePaymentHandler();
		} catch ( \Exception $e ) {
			return self::error( 'refund_connection_unavailable', $outcome );
		}

		return new MollieRefunds( $handler->client() );
	}

	/**
	 * Log a refund that Mollie didn't confirm.
	 *
	 * @param object    $transaction Transaction row.
	 * @param \WP_Error $error       The error.
	 * @param string    $amount      Requested amount.
	 * @param string    $currency    Requested currency.
	 * @return void
	 */
	private static function log_failure( $transaction, $error, $amount, $currency ) {
		$data = $error->get_error_data();

		( new PaymentLogRepository() )->log(
			'mollie_refund_failed',
			array(
				'transaction_id' => (int) $transaction->id,
				'level'          => MollieRefunds::UNCERTAIN === ( $data['outcome'] ?? '' ) ? 'warning' : 'error',
				'message'        => MollieRefunds::UNCERTAIN === ( $data['outcome'] ?? '' )
					? 'Refund request to Mollie had no readable answer; it may have been created.'
					: 'Refund was not created.',
				'context'        => array(
					'amount'            => $amount,
					'currency'          => $currency,
					'mollie_payment_id' => (string) $transaction->mollie_payment_id,
					'error_code'        => $error->get_error_code(),
					'reason'            => (string) ( $data['outcome'] ?? '' ),
					'testmode'          => ! empty( $transaction->testmode ),
				),
			)
		);
	}

	/**
	 * Build a refund error.
	 *
	 * @param string $code    Error code.
	 * @param string $outcome Outcome (NOT_CREATED or UNCERTAIN).
	 * @param array  $extra   Further error data.
	 * @return \WP_Error
	 */
	private static function error( $code, $outcome = MollieRefunds::NOT_CREATED, $extra = array() ) {
		$messages = array(
			'refund_transaction_not_found'      => __( 'The payment to refund was not found.', 'fair-payments-connector' ),
			'refund_transaction_not_paid'       => __( 'Only a paid payment can be refunded.', 'fair-payments-connector' ),
			'refund_provider_reference_missing' => __( 'The payment has no Mollie payment to refund.', 'fair-payments-connector' ),
			'refund_connection_unavailable'     => __( 'Mollie is not connected, or its stored credentials cannot be read.', 'fair-payments-connector' ),
			'refund_scopes_missing'             => __( 'The Mollie connection is not allowed to create and read refunds. A site administrator needs to reconnect Mollie.', 'fair-payments-connector' ),
			'refund_invalid_amount'             => __( 'The refund amount is not valid.', 'fair-payments-connector' ),
			'refund_exceeds_transaction'        => __( 'The refund is larger than the payment.', 'fair-payments-connector' ),
			'refund_currency_mismatch'          => __( 'The refund currency differs from the payment.', 'fair-payments-connector' ),
			'refund_invalid_operation'          => __( 'The refund has no valid operation identifier.', 'fair-payments-connector' ),
		);

		return new \WP_Error(
			$code,
			$messages[ $code ] ?? MollieRefunds::message( $code ),
			array_merge(
				array(
					'outcome'         => $outcome,
					'provider_status' => 0,
				),
				$extra
			)
		);
	}

	/**
	 * A decimal amount in cents.
	 *
	 * @param string $amount Decimal amount.
	 * @return int
	 */
	private static function cents( $amount ) {
		return (int) round( (float) $amount * 100 );
	}
}
