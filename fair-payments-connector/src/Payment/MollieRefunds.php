<?php
/**
 * Mollie refunds on an original payment
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Payment;

use FairEventsShared\Money;
use Mollie\Api\Exceptions\ApiException;
use Mollie\Api\Exceptions\MollieException;
use Mollie\Api\Exceptions\RequestException;
use Mollie\Api\MollieApiClient;

defined( 'WPINC' ) || die;

/**
 * Creates and reads refunds of one Mollie payment, in that payment's own
 * mode. Every refund carries the caller's operation identifier in its
 * metadata, so an attempt whose response was lost can be found again on the
 * payment. Mollie's idempotency keys can't do that: they're bound to the
 * credential and expire after an hour.
 *
 * Errors are WP_Errors whose data says what is known about the refund:
 * `outcome` is `not_created` when Mollie refused the request or it was never
 * sent, and `uncertain` when the request may have reached Mollie (a timeout,
 * a network failure, a server error or an unreadable answer). An uncertain
 * refund must be looked up with find() before anything is retried.
 */
class MollieRefunds {

	/**
	 * Refund outcome when Mollie refused the request or it was never sent.
	 */
	const NOT_CREATED = 'not_created';

	/**
	 * Refund outcome when the request may have reached Mollie.
	 */
	const UNCERTAIN = 'uncertain';

	/**
	 * Mollie refund statuses that are final.
	 */
	const TERMINAL_STATUSES = array( 'refunded', 'failed', 'canceled' );

	/**
	 * Every refund status Mollie documents.
	 */
	const STATUSES = array( 'queued', 'pending', 'processing', 'refunded', 'failed', 'canceled' );

	/**
	 * Refunds read per page when looking one up by its operation.
	 */
	const PAGE_SIZE = 50;

	/**
	 * Pages read at most when looking one up by its operation.
	 */
	const MAX_PAGES = 10;

	/**
	 * Authenticated Mollie client.
	 *
	 * @var MollieApiClient
	 */
	private $mollie;

	/**
	 * Constructor.
	 *
	 * @param MollieApiClient $mollie Authenticated Mollie client.
	 */
	public function __construct( MollieApiClient $mollie ) {
		$this->mollie = $mollie;
	}

	/**
	 * Read the original payment and check that it can be refunded as asked:
	 * the same mode and profile as the stored transaction, the same
	 * currency, and at least the amount still refundable.
	 *
	 * @param string      $payment_id Mollie payment ID.
	 * @param bool        $testmode   Mode the payment was created in.
	 * @param string|null $profile_id Connected profile, when known.
	 * @param string      $amount     Refund amount as a decimal string.
	 * @param string      $currency   Refund currency.
	 * @return true|\WP_Error
	 */
	public function check_payment( string $payment_id, bool $testmode, ?string $profile_id, string $amount, string $currency ) {
		try {
			$payment = $this->mollie->payments->get( $payment_id, array(), $testmode );
		} catch ( MollieException $e ) {
			return self::request_error( $e, self::NOT_CREATED, 'refund_payment_unreadable' );
		} catch ( \UnexpectedValueException | \Error $e ) {
			return self::error( 'refund_payment_unreadable', self::NOT_CREATED );
		}

		$mode = $payment->mode ?? null;
		if ( ( $testmode ? 'test' : 'live' ) !== $mode ) {
			return self::error( 'refund_mode_mismatch', self::NOT_CREATED );
		}

		$payment_profile = $payment->profileId ?? null; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie SDK field.
		if ( null !== $profile_id && '' !== $profile_id && $payment_profile !== $profile_id ) {
			return self::error( 'refund_account_mismatch', self::NOT_CREATED );
		}

		if ( 'paid' !== MollieValue::text( $payment->status ?? null ) ) {
			return self::error( 'refund_payment_not_paid', self::NOT_CREATED );
		}

		if ( ( $payment->amount->currency ?? null ) !== $currency ) {
			return self::error( 'refund_currency_mismatch', self::NOT_CREATED );
		}

		// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie SDK field.
		$remaining = $payment->amountRemaining ?? null;
		if ( null !== $remaining && self::cents( (string) $remaining->value ) < self::cents( $amount ) ) {
			return self::error( 'refund_exceeds_remaining', self::NOT_CREATED );
		}

		return true;
	}

	/**
	 * Create a refund of the payment.
	 *
	 * @param string $payment_id   Mollie payment ID.
	 * @param bool   $testmode     Mode the payment was created in.
	 * @param string $amount       Refund amount as a decimal string.
	 * @param string $currency     Refund currency.
	 * @param string $operation_id Caller's stable operation identifier.
	 * @param string $description  Plain-text description.
	 * @param array  $metadata     Further metadata stored with the refund.
	 * @return array|\WP_Error Normalized refund (see normalize()).
	 */
	public function create( string $payment_id, bool $testmode, string $amount, string $currency, string $operation_id, string $description, array $metadata = array() ) {
		$payload = array(
			'amount'      => array(
				'currency' => $currency,
				'value'    => Money::format_value( (float) $amount ),
			),
			'description' => $description,
			'metadata'    => array_merge( $metadata, array( 'operation_id' => $operation_id ) ),
		);

		try {
			$refund = $this->mollie->paymentRefunds->createForId( $payment_id, $payload, $testmode );
		} catch ( MollieException $e ) {
			return self::request_error( $e, self::UNCERTAIN, 'refund_request_failed' );
		} catch ( \UnexpectedValueException | \Error $e ) {
			return self::error( 'refund_response_unreadable', self::UNCERTAIN );
		}

		$normalized = self::normalize( $refund );
		if ( null === $normalized ) {
			return self::error( 'refund_response_unreadable', self::UNCERTAIN );
		}

		return $normalized;
	}

	/**
	 * Find the refund created for an operation on the payment.
	 *
	 * @param string $payment_id   Mollie payment ID.
	 * @param bool   $testmode     Mode the payment was created in.
	 * @param string $operation_id Caller's operation identifier.
	 * @return array|null|\WP_Error The refund, null when Mollie has none, or an
	 *                              error when the refunds can't be read in full.
	 */
	public function find( string $payment_id, bool $testmode, string $operation_id ) {
		try {
			$collection = $this->mollie->paymentRefunds->pageForId(
				$payment_id,
				null,
				self::PAGE_SIZE,
				array( 'testmode' => $testmode )
			);

			for ( $page = 0; $page < self::MAX_PAGES; $page++ ) {
				foreach ( $collection as $refund ) {
					$normalized = self::normalize( $refund );
					if ( null === $normalized ) {
						return self::error( 'refund_lookup_failed', self::UNCERTAIN );
					}
					if ( $normalized['operation_id'] === $operation_id ) {
						return $normalized;
					}
				}

				if ( ! $collection->hasNext() ) {
					return null;
				}

				// Mollie's next link keeps the mode and page size.
				$collection = $collection->next();
			}
		} catch ( MollieException $e ) {
			return self::request_error( $e, self::UNCERTAIN, 'refund_lookup_failed' );
		} catch ( \UnexpectedValueException | \Error $e ) {
			return self::error( 'refund_lookup_failed', self::UNCERTAIN );
		}

		// Too many refunds to read them all: not finding it proves nothing.
		return self::error( 'refund_lookup_failed', self::UNCERTAIN );
	}

	/**
	 * Read one refund of the payment.
	 *
	 * @param string $payment_id Mollie payment ID.
	 * @param bool   $testmode   Mode the payment was created in.
	 * @param string $refund_id  Mollie refund ID.
	 * @return array|\WP_Error
	 */
	public function get( string $payment_id, bool $testmode, string $refund_id ) {
		try {
			$refund = $this->mollie->paymentRefunds->getForId( $payment_id, $refund_id, array(), $testmode );
		} catch ( MollieException $e ) {
			return self::request_error( $e, self::UNCERTAIN, 'refund_lookup_failed' );
		} catch ( \UnexpectedValueException | \Error $e ) {
			return self::error( 'refund_lookup_failed', self::UNCERTAIN );
		}

		$normalized = self::normalize( $refund );

		return null === $normalized ? self::error( 'refund_lookup_failed', self::UNCERTAIN ) : $normalized;
	}

	/**
	 * Plain values of a refund, or null when Mollie left out a field the
	 * caller relies on.
	 *
	 * @param object $refund Mollie refund resource.
	 * @return array{id: string, status: string, amount: string, currency: string, mode: string, payment_id: string, operation_id: string|null, created_at: string|null}|null
	 */
	public static function normalize( $refund ) {
		$id       = $refund->id ?? null;
		$status   = MollieValue::text( $refund->status ?? null );
		$mode     = $refund->mode ?? null;
		$amount   = $refund->amount->value ?? null;
		$currency = $refund->amount->currency ?? null;
		$payment  = $refund->paymentId ?? null; // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie SDK field.

		if ( ! is_string( $id ) || '' === $id
			|| null === $status || ! in_array( $status, self::STATUSES, true )
			|| ! in_array( $mode, array( 'live', 'test' ), true )
			|| ! is_string( $amount ) || ! is_string( $currency )
			|| ! is_string( $payment ) || '' === $payment
		) {
			return null;
		}

		$metadata     = $refund->metadata ?? null;
		$operation_id = null;
		if ( is_object( $metadata ) && isset( $metadata->operation_id ) && is_string( $metadata->operation_id ) ) {
			$operation_id = $metadata->operation_id;
		} elseif ( is_array( $metadata ) && isset( $metadata['operation_id'] ) && is_string( $metadata['operation_id'] ) ) {
			$operation_id = $metadata['operation_id'];
		}

		// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie SDK field.
		$created_at = isset( $refund->createdAt ) && is_string( $refund->createdAt ) ? $refund->createdAt : null;

		return array(
			'id'           => $id,
			'status'       => $status,
			'amount'       => $amount,
			'currency'     => $currency,
			'mode'         => $mode,
			'payment_id'   => $payment,
			'operation_id' => $operation_id,
			'created_at'   => $created_at,
		);
	}

	/**
	 * Whether a refund status is final.
	 *
	 * @param string $status Mollie refund status.
	 * @return bool
	 */
	public static function is_terminal( string $status ) {
		return in_array( $status, self::TERMINAL_STATUSES, true );
	}

	/**
	 * An error from a failed Mollie request. A 4xx answer other than a
	 * timeout means Mollie refused it; anything else might have been
	 * processed, so it keeps the outcome the caller gives.
	 *
	 * @param MollieException $e               The caught exception.
	 * @param string          $unknown_outcome Outcome when the request may have reached Mollie.
	 * @param string          $code            Error code.
	 * @return \WP_Error
	 */
	private static function request_error( MollieException $e, string $unknown_outcome, string $code ) {
		$status = ( $e instanceof RequestException || $e instanceof ApiException ) ? (int) $e->getStatusCode() : 0;

		if ( $status >= 400 && $status < 500 && 408 !== $status ) {
			return self::error( $code, self::NOT_CREATED, $status );
		}

		return self::error( $code, $unknown_outcome, $status );
	}

	/**
	 * Build a refund error.
	 *
	 * @param string $code            Error code.
	 * @param string $outcome         NOT_CREATED or UNCERTAIN.
	 * @param int    $provider_status Mollie HTTP status, 0 when there was none.
	 * @return \WP_Error
	 */
	private static function error( string $code, string $outcome, int $provider_status = 0 ) {
		return new \WP_Error(
			$code,
			self::message( $code ),
			array(
				'outcome'         => $outcome,
				'provider_status' => $provider_status,
			)
		);
	}

	/**
	 * Plain message for a refund error code.
	 *
	 * @param string $code Error code.
	 * @return string
	 */
	public static function message( string $code ) {
		switch ( $code ) {
			case 'refund_payment_unreadable':
				return __( 'The original payment could not be read from Mollie.', 'fair-payments-connector' );
			case 'refund_mode_mismatch':
				return __( 'The original payment is in a different test or live mode than recorded.', 'fair-payments-connector' );
			case 'refund_account_mismatch':
				return __( 'The original payment belongs to a different Mollie account than the one connected.', 'fair-payments-connector' );
			case 'refund_payment_not_paid':
				return __( 'Mollie does not report the original payment as paid.', 'fair-payments-connector' );
			case 'refund_currency_mismatch':
				return __( 'The refund currency differs from the original payment.', 'fair-payments-connector' );
			case 'refund_exceeds_remaining':
				return __( 'The refund is larger than what is left to refund on the original payment.', 'fair-payments-connector' );
			case 'refund_request_failed':
				return __( 'Mollie did not confirm the refund.', 'fair-payments-connector' );
			case 'refund_response_unreadable':
				return __( 'Mollie returned a refund that could not be read.', 'fair-payments-connector' );
			case 'refund_lookup_failed':
				return __( 'The refunds of the original payment could not be read from Mollie.', 'fair-payments-connector' );
		}

		return __( 'The refund could not be processed.', 'fair-payments-connector' );
	}

	/**
	 * A decimal amount in cents.
	 *
	 * @param string $amount Decimal amount.
	 * @return int
	 */
	private static function cents( string $amount ) {
		return (int) round( (float) $amount * 100 );
	}
}
