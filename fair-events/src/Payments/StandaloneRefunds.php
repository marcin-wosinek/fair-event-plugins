<?php
/**
 * Mollie refunds without Fair Payments Connector
 *
 * @package FairEvents
 */

namespace FairEvents\Payments;

use FairEventsShared\Money;
use FairEventsShared\Payments\MollieGrant;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Creates and reads refunds of a ticket's original Mollie payment while Fair
 * Events owns the connection (#2739), in the mode that payment was made in.
 * Callers go through PaymentGateway; which ticket may be refunded, and for
 * how much, is TicketRefunds' decision.
 *
 * It keeps the Connector's RefundAPI contract. Every refund carries the
 * caller's operation ID, so one whose answer was lost is found again instead
 * of being created twice. Errors carry `outcome`: `not_created` when Mollie
 * refused the request or never got it, `uncertain` when it may have been
 * processed.
 */
class StandaloneRefunds {

	const NOT_CREATED = 'not_created';
	const UNCERTAIN   = 'uncertain';

	/**
	 * Every refund status Mollie documents.
	 */
	const STATUSES = array( 'queued', 'pending', 'processing', 'refunded', 'failed', 'canceled' );

	/**
	 * Permissions a refund needs: one that can't be read back can't be tracked.
	 */
	const SCOPES = array( 'refunds.write', 'refunds.read' );

	/**
	 * Refunds read per page, and pages read, when looking for an operation.
	 */
	const PAGE_SIZE = 50;
	const MAX_PAGES = 10;

	/**
	 * Whether a refund of the transaction could be requested, from what this
	 * site knows.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return true|WP_Error
	 */
	public static function availability( $transaction_id ) {
		$transaction = self::refundable_transaction( $transaction_id );

		return is_wp_error( $transaction ) ? $transaction : true;
	}

	/**
	 * Refund part or all of a paid transaction.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $args           amount, currency, operation_id, description and metadata.
	 * @return array|WP_Error The refund (see normalize()).
	 */
	public static function create_refund( $transaction_id, array $args ) {
		$transaction = self::refundable_transaction( $transaction_id );
		if ( is_wp_error( $transaction ) ) {
			return $transaction;
		}

		$amount       = (string) ( $args['amount'] ?? '' );
		$currency     = (string) ( $args['currency'] ?? '' );
		$operation_id = (string) ( $args['operation_id'] ?? '' );
		if ( 1 !== preg_match( '/^[0-9]{1,8}(\.[0-9]{1,2})?$/', $amount ) || self::cents( $amount ) <= 0 ) {
			return self::error( 'refund_invalid_amount' );
		}
		if ( self::cents( $amount ) > self::cents( $transaction->amount ) ) {
			return self::error( 'refund_exceeds_transaction' );
		}
		if ( strtoupper( (string) $transaction->currency ) !== $currency ) {
			return self::error( 'refund_currency_mismatch' );
		}
		if ( 1 !== preg_match( '/^[A-Za-z0-9_-]{8,64}$/', $operation_id ) ) {
			return self::error( 'refund_invalid_operation' );
		}

		$refund = self::check_payment( $transaction, $amount, $currency );
		if ( ! is_wp_error( $refund ) ) {
			$refund = self::request_refund( $transaction, $amount, $currency, $operation_id, $args );
		}

		$context = array(
			'amount'            => (float) $amount,
			'currency'          => $currency,
			'mollie_payment_id' => $transaction->mollie_payment_id,
			'testmode'          => ! empty( $transaction->testmode ),
		);
		if ( is_wp_error( $refund ) ) {
			$outcome = $refund->get_error_data()['outcome'];
			$context = $context + array(
				'error_code' => $refund->get_error_code(),
				'reason'     => $outcome,
			);
			if ( self::UNCERTAIN === $outcome ) {
				PaymentLog::add( 'mollie_refund_failed', $transaction->id, 'Refund request to Mollie had no readable answer; it may have been created.', $context, 'warning' );
			} else {
				PaymentLog::add( 'mollie_refund_failed', $transaction->id, 'Refund was not created.', $context, 'error' );
			}
			return $refund;
		}

		PaymentLog::add(
			'mollie_refund_created',
			$transaction->id,
			'Refund requested from Mollie.',
			$context + array(
				'mollie_refund_id' => $refund['id'],
				'mollie_status'    => $refund['status'],
			)
		);
		return $refund;
	}

	/**
	 * Find the refund an operation created.
	 *
	 * @param int    $transaction_id Transaction ID.
	 * @param string $operation_id   Operation ID.
	 * @return array|null|WP_Error The refund; null when Mollie has none; an
	 *                             error when that can't be established.
	 */
	public static function find_refund( $transaction_id, $operation_id ) {
		$transaction = self::readable_transaction( $transaction_id );
		if ( is_wp_error( $transaction ) ) {
			return $transaction;
		}

		$query = array( 'limit' => self::PAGE_SIZE ) + MollieClient::mode( ! empty( $transaction->testmode ) );
		for ( $page = 0; $page < self::MAX_PAGES; $page++ ) {
			$answer = MollieClient::request( 'GET', self::path( $transaction ), $query );
			if ( is_wp_error( $answer ) || ! is_array( $answer->_embedded->refunds ?? null ) ) {
				return self::error( 'refund_lookup_failed', self::UNCERTAIN );
			}
			foreach ( $answer->_embedded->refunds as $candidate ) {
				$refund = self::normalize( $candidate );
				if ( null === $refund ) {
					return self::error( 'refund_lookup_failed', self::UNCERTAIN );
				}
				if ( $refund['operation_id'] === (string) $operation_id ) {
					return $refund;
				}
			}

			$next = $answer->_links->next->href ?? null;
			if ( null === $next ) {
				return null;
			}
			// Only the cursor is taken from the link, never its address.
			parse_str( (string) wp_parse_url( (string) $next, PHP_URL_QUERY ), $parameters );
			if ( empty( $parameters['from'] ) || ! is_string( $parameters['from'] ) ) {
				break;
			}
			$query['from'] = $parameters['from'];
		}

		// Not every refund was read: not finding it proves nothing.
		return self::error( 'refund_lookup_failed', self::UNCERTAIN );
	}

	/**
	 * Read one refund.
	 *
	 * @param int    $transaction_id Transaction ID.
	 * @param string $refund_id      Mollie refund ID.
	 * @return array|WP_Error
	 */
	public static function get_refund( $transaction_id, $refund_id ) {
		$transaction = self::readable_transaction( $transaction_id );
		if ( is_wp_error( $transaction ) ) {
			return $transaction;
		}

		$answer = MollieClient::request( 'GET', self::path( $transaction ) . '/' . rawurlencode( $refund_id ), MollieClient::mode( ! empty( $transaction->testmode ) ) );
		$refund = is_wp_error( $answer ) ? null : self::normalize( $answer );

		return null === $refund ? self::error( 'refund_lookup_failed', self::UNCERTAIN ) : $refund;
	}

	/**
	 * Check the original payment: the recorded mode, the connected profile,
	 * paid, in the refund's currency, with enough left to refund.
	 *
	 * @param object $transaction Transaction.
	 * @param string $amount      Refund amount.
	 * @param string $currency    Refund currency.
	 * @return true|WP_Error
	 */
	private static function check_payment( $transaction, $amount, $currency ) {
		$testmode = ! empty( $transaction->testmode );
		$payment  = MollieClient::get_payment( (string) $transaction->mollie_payment_id, $testmode );
		if ( is_wp_error( $payment ) ) {
			return self::error( 'refund_payment_unreadable' );
		}
		if ( ( $testmode ? 'test' : 'live' ) !== $payment->mode ) {
			return self::error( 'refund_mode_mismatch' );
		}

		$profile = (string) get_option( MollieGrant::PROFILE, '' );
		if ( '' !== $profile && ( $payment->profileId ?? null ) !== $profile ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
			return self::error( 'refund_account_mismatch' );
		}
		if ( 'paid' !== $payment->status ) {
			return self::error( 'refund_payment_not_paid' );
		}
		if ( $currency !== $payment->amount->currency ) {
			return self::error( 'refund_currency_mismatch' );
		}

		$remaining = $payment->amountRemaining->value ?? null; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
		if ( null !== $remaining && self::cents( $remaining ) < self::cents( $amount ) ) {
			return self::error( 'refund_exceeds_remaining' );
		}

		return true;
	}

	/**
	 * Ask Mollie for the refund.
	 *
	 * @param object $transaction  Transaction.
	 * @param string $amount       Refund amount.
	 * @param string $currency     Refund currency.
	 * @param string $operation_id Operation ID, also the idempotency key.
	 * @param array  $args         description and metadata.
	 * @return array|WP_Error
	 */
	private static function request_refund( $transaction, $amount, $currency, $operation_id, array $args ) {
		$description = trim( (string) ( $args['description'] ?? '' ) );
		$metadata    = isset( $args['metadata'] ) && is_array( $args['metadata'] ) ? array_filter( $args['metadata'], 'is_scalar' ) : array();

		$metadata['transaction_id'] = (int) $transaction->id;
		$metadata['operation_id']   = $operation_id;

		$answer = MollieClient::request(
			'POST',
			self::path( $transaction ),
			array(),
			array(
				'amount'      => array(
					'currency' => $currency,
					'value'    => Money::format_value( (float) $amount ),
				),
				'description' => '' !== $description ? $description : __( 'Refund', 'fair-events' ),
				'metadata'    => $metadata,
				'testmode'    => ! empty( $transaction->testmode ),
			),
			$operation_id
		);

		if ( is_wp_error( $answer ) ) {
			$failure = $answer->get_error_data();
			$status  = (int) $failure['status'];
			$refused = ! $failure['sent'] || ( $status >= 400 && $status < 500 && 408 !== $status );

			return self::error( 'refund_request_failed', $refused ? self::NOT_CREATED : self::UNCERTAIN );
		}

		$refund = self::normalize( $answer );
		return null === $refund ? self::error( 'refund_response_unreadable', self::UNCERTAIN ) : $refund;
	}

	/**
	 * Plain values of a refund, or null when Mollie left out a field the
	 * caller relies on.
	 *
	 * @param object $refund Mollie refund.
	 * @return array{id: string, status: string, amount: string, currency: string, mode: string, payment_id: string, operation_id: string|null, created_at: string|null}|null
	 */
	private static function normalize( $refund ) {
		$normalized = array(
			'id'         => $refund->id ?? null,
			'status'     => $refund->status ?? null,
			'amount'     => $refund->amount->value ?? null,
			'currency'   => $refund->amount->currency ?? null,
			'mode'       => $refund->mode ?? null,
			'payment_id' => $refund->paymentId ?? null, // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
		);
		foreach ( $normalized as $value ) {
			if ( ! is_string( $value ) || '' === $value ) {
				return null;
			}
		}
		if ( ! in_array( $normalized['status'], self::STATUSES, true ) || ! in_array( $normalized['mode'], array( 'live', 'test' ), true ) ) {
			return null;
		}

		$operation_id = $refund->metadata->operation_id ?? null;
		$created_at   = $refund->createdAt ?? null; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.

		$normalized['operation_id'] = is_string( $operation_id ) ? $operation_id : null;
		$normalized['created_at']   = is_string( $created_at ) ? $created_at : null;

		return $normalized;
	}

	/**
	 * A paid Mollie transaction, with a connection allowed to refund it.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object|WP_Error
	 */
	private static function refundable_transaction( $transaction_id ) {
		$transaction = TransactionStore::get( $transaction_id );
		if ( $transaction && 'paid' !== $transaction->status ) {
			return self::error( 'refund_transaction_not_paid' );
		}

		return self::check_transaction( $transaction, self::NOT_CREATED );
	}

	/**
	 * A transaction whose refunds can be read.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object|WP_Error
	 */
	private static function readable_transaction( $transaction_id ) {
		return self::check_transaction( TransactionStore::get( $transaction_id ), self::UNCERTAIN );
	}

	/**
	 * Check that a transaction has a Mollie payment and that the connection
	 * may create and read its refunds.
	 *
	 * @param object|null $transaction Transaction.
	 * @param string      $outcome     Outcome to report on failure.
	 * @return object|WP_Error The transaction.
	 */
	private static function check_transaction( $transaction, $outcome ) {
		if ( ! $transaction ) {
			return self::error( 'refund_transaction_not_found', $outcome );
		}
		if ( empty( $transaction->mollie_payment_id ) ) {
			return self::error( 'refund_provider_reference_missing', $outcome );
		}
		if ( ! get_option( MollieGrant::CONNECTED, false ) || MollieGrant::AVAILABLE !== MollieGrant::credential_status() ) {
			return self::error( 'refund_connection_unavailable', $outcome );
		}
		// Permissions that were never recorded count as missing.
		if ( array_diff( self::SCOPES, (array) MollieGrant::scopes() ) ) {
			return self::error( 'refund_scopes_missing', $outcome );
		}

		return $transaction;
	}

	/**
	 * API path of a transaction's refunds.
	 *
	 * @param object $transaction Transaction.
	 * @return string
	 */
	private static function path( $transaction ) {
		return '/payments/' . rawurlencode( (string) $transaction->mollie_payment_id ) . '/refunds';
	}

	/**
	 * Build a refund error.
	 *
	 * @param string $code    Error code.
	 * @param string $outcome NOT_CREATED or UNCERTAIN.
	 * @return WP_Error
	 */
	private static function error( $code, $outcome = self::NOT_CREATED ) {
		return new WP_Error( $code, self::message( $code ), array( 'outcome' => $outcome ) );
	}

	/**
	 * What a refund error means, for the organizer.
	 *
	 * @param string $code Error code.
	 * @return string
	 */
	public static function message( $code ) {
		switch ( $code ) {
			case 'refund_transaction_not_found':
				return __( 'The payment to refund was not found.', 'fair-events' );
			case 'refund_transaction_not_paid':
				return __( 'Only a paid payment can be refunded.', 'fair-events' );
			case 'refund_provider_reference_missing':
				return __( 'The payment has no Mollie payment to refund.', 'fair-events' );
			case 'refund_connection_unavailable':
				return __( 'Mollie is not connected, or its stored credentials cannot be read.', 'fair-events' );
			case 'refund_scopes_missing':
				return __( 'The Mollie connection isn’t allowed to make refunds. A site administrator needs to reconnect Mollie.', 'fair-events' );
			case 'refund_invalid_amount':
				return __( 'The refund amount is not valid.', 'fair-events' );
			case 'refund_exceeds_transaction':
				return __( 'The refund is larger than the payment.', 'fair-events' );
			case 'refund_payment_unreadable':
				return __( 'The original payment could not be read from Mollie.', 'fair-events' );
			case 'refund_mode_mismatch':
				return __( 'The original payment is in a different test or live mode than recorded.', 'fair-events' );
			case 'refund_account_mismatch':
				return __( 'The original payment belongs to a different Mollie account than the one connected.', 'fair-events' );
			case 'refund_payment_not_paid':
				return __( 'Mollie does not report the original payment as paid.', 'fair-events' );
			case 'refund_currency_mismatch':
				return __( 'The refund currency differs from the original payment.', 'fair-events' );
			case 'refund_exceeds_remaining':
				return __( 'The refund is larger than what is left to refund on the original payment.', 'fair-events' );
		}

		return __( 'The refund could not be processed.', 'fair-events' );
	}

	/**
	 * A decimal amount in cents.
	 *
	 * @param string|float $amount Amount.
	 * @return int
	 */
	private static function cents( $amount ) {
		return (int) round( (float) $amount * 100 );
	}
}
