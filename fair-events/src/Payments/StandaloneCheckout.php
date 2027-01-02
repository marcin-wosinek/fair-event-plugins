<?php
/**
 * Ticket payments without Fair Payments Connector
 *
 * @package FairEvents
 */

namespace FairEvents\Payments;

use FairEventsShared\Participants\LinkState;
use FairEvents\Mollie\Grant;
use FairEvents\Models\EventDates;
use FairEvents\Models\PaymentShadowWork;
use FairEvents\Services\PaymentTablesOwner;
use FairEvents\Services\PurchaseLifecycle;
use FairEvents\Services\PurchaseRecovery;
use FairEventsShared\Helpers\DisplayText;
use FairEventsShared\LineItemTotals;
use FairEventsShared\Money;
use FairEventsShared\Payments\MollieGrant;
use FairEventsShared\Payments\PaymentAttempt;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Creates, starts, continues and follows ticket payments while Fair Events
 * owns the Mollie connection (#2739). Callers go through PaymentGateway.
 *
 * It keeps the Connector's contract: the same transaction rows, statuses,
 * `fair_payment_*` hooks and webhook URL, so a payment started here is
 * finished by the Connector once it is active again, and the other way
 * round.
 */
class StandaloneCheckout {

	/**
	 * Route Mollie reports payment changes to, the Connector's own.
	 */
	const WEBHOOK_ROUTE = 'fair-payments-connector/v1/webhook';

	/**
	 * Metadata that stays on the site: who the buyer is here, and the ad
	 * attribution Fair Events Experimental keeps with the purchase.
	 */
	const LOCAL_METADATA = array( 'user_id', 'participant_id', 'meta_consent', 'meta_fbp', 'meta_fbc', 'meta_source_url' );

	/**
	 * Balance transactions read to find Mollie's fee of a new payment.
	 */
	const FEE_LOOKUP_LIMIT = 250;

	/**
	 * Whether a payment can be started: the tables exist and the stored
	 * Mollie connection can be used.
	 *
	 * @return bool
	 */
	public static function is_configured() {
		return PaymentTablesOwner::tables_ready()
			&& (bool) get_option( MollieGrant::CONNECTED, false )
			&& '' !== (string) get_option( MollieGrant::PROFILE, '' )
			&& MollieGrant::AVAILABLE === MollieGrant::credential_status();
	}

	/**
	 * Create a transaction from line items. Its amount is always their
	 * total; nothing a filter returns may charge anything else.
	 *
	 * @param array $line_items Line items with name, quantity and amount.
	 * @param array $args       Transaction data, with `expected_amount` to refuse any other total.
	 * @return int|WP_Error Transaction ID.
	 */
	public static function create_transaction( array $line_items, array $args ) {
		$line_items = apply_filters( 'fair_payment_before_validate_line_items', $line_items, $args );
		if ( ! self::valid_line_items( $line_items ) ) {
			return self::not_created();
		}

		$total = LineItemTotals::total( $line_items );
		if ( $total <= 0 || ! self::amounts_match( apply_filters( 'fair_payment_calculated_total', $total, $line_items ), $total ) ) {
			return self::not_created();
		}
		if ( isset( $args['expected_amount'] ) && ! self::amounts_match( $args['expected_amount'], $total ) ) {
			return new WP_Error(
				'transaction_amount_mismatch',
				__( 'The price of this purchase changed while it was being prepared. Please try again.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		unset( $args['expected_amount'] );
		$args = wp_parse_args(
			$args,
			array(
				'currency'               => Money::site_currency(),
				'description'            => '',
				'post_id'                => null,
				'event_date_id'          => null,
				'user_id'                => null,
				'participant_id'         => null,
				'participant_link_state' => null,
				'email'                  => null,
				'metadata'               => array(),
			)
		);

		// A caller that knows the buyer was removed, or can't tell, says so; an
		// email or account match must not name them again (#2943).
		if ( null === $args['participant_id'] && in_array( $args['participant_link_state'], array( null, LinkState::NEVER_LINKED ), true ) ) {
			$args['participant_id'] = apply_filters(
				'fair_payment_resolve_participant_id',
				null,
				array(
					'user_id'  => $args['user_id'],
					'email'    => $args['email'],
					'metadata' => $args['metadata'],
				)
			);
		}

		$data                 = $args;
		$data['amount']       = $total;
		$data['access_token'] = wp_generate_password( 64, false );
		unset( $data['email'] );

		$data = apply_filters( 'fair_payment_before_create_transaction', $data );
		if ( ! is_array( $data ) || ! self::amounts_match( $data['amount'] ?? null, $total ) ) {
			return self::not_created();
		}
		$data['amount'] = $total;

		$transaction_id = TransactionStore::create( $data, $line_items );
		if ( ! $transaction_id ) {
			return self::not_created();
		}

		do_action( 'fair_payment_transaction_created', $transaction_id, $line_items, $args );
		PaymentLog::add(
			'transaction_created',
			$transaction_id,
			sprintf( 'Transaction #%d created with %d line item(s)', $transaction_id, count( $line_items ) ),
			array(
				'amount'         => $total,
				'currency'       => $args['currency'],
				'post_id'        => $args['post_id'],
				'event_date_id'  => $args['event_date_id'],
				'participant_id' => $args['participant_id'],
			)
		);

		return $transaction_id;
	}

	/**
	 * Start the Mollie payment of a draft transaction, in the mode the
	 * transaction was created in. When Mollie's answer to an earlier request
	 * was lost, its payment is continued instead (PaymentAttempt).
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $args           `redirect_url`, where the buyer returns to.
	 * @return array|WP_Error checkout_url, mollie_payment_id and status.
	 */
	public static function initiate_payment( $transaction_id, array $args ) {
		$transaction = TransactionStore::get( $transaction_id );
		if ( ! $transaction ) {
			return self::not_found();
		}
		if ( 'draft' !== $transaction->status || null !== $transaction->payment_initiated_at || empty( $args['redirect_url'] ) ) {
			return self::not_resumable();
		}
		if ( ! self::is_configured() ) {
			PaymentLog::add( 'mollie_payment_failed', $transaction->id, 'Payment not started: Mollie is not connected, or its stored credentials cannot be read.', array( 'reason' => 'connection_unavailable' ), 'error' );
			return self::unavailable();
		}

		$testmode = ! empty( $transaction->testmode );
		$payment  = self::payment_args( $transaction, $args['redirect_url'] );
		$attempt  = PaymentAttempt::start(
			$transaction->id,
			$payment,
			static function ( $from, $timeout ) use ( $testmode ) {
				$page = MollieClient::list_payments( $from, PaymentAttempt::PAGE_SIZE, $testmode, $timeout );
				return is_wp_error( $page ) ? null : $page;
			},
			static function ( $key ) use ( $transaction, $payment, $testmode ) {
				return self::create_payment( $transaction, $payment, $testmode, $key );
			}
		);

		return self::started( $transaction, $attempt );
	}

	/**
	 * Ask Mollie for a transaction's payment.
	 *
	 * @param object $transaction Transaction.
	 * @param array  $args        See payment_args().
	 * @param bool   $testmode    Mode of the transaction.
	 * @param string $key         Idempotency key.
	 * @return array payment, refused and error, see PaymentAttempt::start().
	 */
	private static function create_payment( $transaction, array $args, $testmode, $key ) {
		$payload = self::payment_payload( $args, $testmode );

		PaymentLog::add(
			'mollie_call_started',
			$transaction->id,
			'Calling Mollie API to create payment',
			array(
				'amount'      => (float) $transaction->amount,
				'currency'    => $transaction->currency,
				'testmode'    => $testmode,
				'has_profile' => true,
			)
		);

		$payment = MollieClient::create_payment( $payload, $testmode, $key );
		if ( is_wp_error( $payment ) || ! is_string( $payment->_links->checkout->href ?? null ) ) {
			PaymentLog::add(
				'mollie_call_failed',
				$transaction->id,
				'Mollie API call failed',
				array(
					'amount'     => (float) $transaction->amount,
					'currency'   => $transaction->currency,
					'error_code' => is_wp_error( $payment ) ? $payment->get_error_code() : 'mollie_response_unreadable',
				),
				'error'
			);
			$failure = is_wp_error( $payment ) ? (array) $payment->get_error_data() : array();

			return array(
				'payment' => null,
				'refused' => false === ( $failure['sent'] ?? true ) || PaymentAttempt::is_refusal( (int) ( $failure['status'] ?? 0 ) ),
				'error'   => self::start_failed( $failure ),
			);
		}

		PaymentLog::add(
			'mollie_call_succeeded',
			$transaction->id,
			sprintf( 'Mollie returned payment %s (status %s)', $payment->id, $payment->status ),
			array(
				'mollie_payment_id' => $payment->id,
				'status'            => $payment->status,
			)
		);

		return array(
			'payment' => array(
				'id'           => $payment->id,
				'status'       => $payment->status,
				'mode'         => $payment->mode,
				'checkout_url' => $payment->_links->checkout->href,
			),
			'refused' => false,
			'error'   => null,
		);
	}

	/**
	 * Log and announce how an attempt went, and answer the caller.
	 *
	 * @param object $transaction Transaction before the attempt.
	 * @param array  $attempt     See PaymentAttempt::start().
	 * @return array|WP_Error As for initiate_payment().
	 */
	private static function started( $transaction, array $attempt ) {
		$payment = $attempt['payment'];
		$context = $payment ? array(
			'mollie_payment_id' => $payment['id'],
			'status'            => $payment['status'],
		) : array();

		switch ( $attempt['outcome'] ) {
			case PaymentAttempt::ALREADY_STARTED:
				return self::continue_started( TransactionStore::get( $transaction->id ) );

			case PaymentAttempt::FAILED:
				return $attempt['error'];

			case PaymentAttempt::UNCERTAIN:
				PaymentLog::add( 'mollie_payment_uncertain', $transaction->id, 'Payment not started: an earlier request may have created one, and this could not be settled.', $context + array( 'reason' => $attempt['reason'] ), 'error' );
				return self::unavailable();

			case PaymentAttempt::NOT_SAVED:
				PaymentLog::add( 'transaction_update_failed', $transaction->id, sprintf( 'Failed to persist Mollie payment %s on transaction #%d', $payment['id'], $transaction->id ), $context, 'error' );
				return self::start_failed( array() );

			case PaymentAttempt::ADOPTED:
				PaymentLog::add( 'mollie_payment_recovered', $transaction->id, sprintf( 'Continued payment %s of an earlier request (status %s)', $payment['id'], $payment['status'] ), $context );
				break;
		}

		$started = array(
			'checkout_url'      => $payment['checkout_url'],
			'mollie_payment_id' => $payment['id'],
			'status'            => $payment['status'],
		);
		do_action( 'fair_payment_payment_initiated', (int) $transaction->id, $started + array( 'mode' => $payment['mode'] ) );

		// A payment found at Mollie may be over already: its status is
		// applied like any other change.
		return PaymentAttempt::ADOPTED === $attempt['outcome'] && 'open' !== $payment['status']
			? self::continue_started( self::sync( $transaction->id ) )
			: $started;
	}

	/**
	 * Continue a transaction's payment without starting a second one: start
	 * a draft, return the checkout of an open payment, refuse anything else.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $args           As for initiate_payment().
	 * @return array|WP_Error
	 */
	public static function resume_payment( $transaction_id, array $args ) {
		$transaction = TransactionStore::get( $transaction_id );
		if ( ! $transaction ) {
			return self::not_found();
		}
		if ( 'draft' === $transaction->status && empty( $transaction->mollie_payment_id ) ) {
			return self::initiate_payment( $transaction_id, $args );
		}
		// Found at Mollie when it was over, but its status wasn't applied.
		if ( 'pending_payment' === $transaction->status && empty( $transaction->checkout_url ) ) {
			$transaction = self::sync( $transaction_id );
		}

		return self::continue_started( $transaction );
	}

	/**
	 * The checkout of a started payment that is still open.
	 *
	 * @param object|null $transaction Transaction.
	 * @return array|WP_Error
	 */
	private static function continue_started( $transaction ) {
		if ( ! $transaction ) {
			return self::not_found();
		}

		$closed = array_merge( TransactionStore::TERMINAL_STATUSES, array( 'pending' ) );
		if ( ! empty( $transaction->checkout_url ) && ! in_array( $transaction->status, $closed, true ) ) {
			return array(
				'checkout_url'      => $transaction->checkout_url,
				'mollie_payment_id' => $transaction->mollie_payment_id,
				'status'            => $transaction->status,
			);
		}

		// Without a checkout the payment was over when it was found. Until
		// Mollie tells how it ended, nothing can be decided.
		return 'pending_payment' === $transaction->status ? self::unavailable() : self::not_resumable();
	}

	/**
	 * Bring a transaction in step with Mollie, when it is still waiting for
	 * its payment.
	 *
	 * @param int  $transaction_id Transaction ID.
	 * @param bool $force          Ask Mollie whatever the stored status, and report a failure.
	 * @return object|WP_Error|null The transaction as it is now; null when missing.
	 */
	public static function sync( $transaction_id, $force = false ) {
		$transaction = TransactionStore::get( $transaction_id );
		if ( ! $transaction || ( empty( $transaction->mollie_payment_id ) && ! $force ) ) {
			return $transaction;
		}
		if ( empty( $transaction->mollie_payment_id ) ) {
			return self::not_found();
		}
		if ( ! $force && 'paid' === $transaction->status && null === $transaction->mollie_fee ) {
			self::capture_mollie_fee( $transaction );
			return TransactionStore::get( $transaction_id );
		}
		if ( ! $force && 'pending_payment' !== $transaction->status ) {
			return $transaction;
		}

		$status = self::refresh( $transaction );
		if ( is_wp_error( $status ) && $force ) {
			return $status;
		}

		return TransactionStore::get( $transaction_id );
	}

	/**
	 * Read a payment's status from Mollie, store it and announce the change.
	 *
	 * The stored status is replaced only if it is still the one read before
	 * asking Mollie, so of a webhook, the buyer's return and a sync that
	 * overlap, one announces the payment.
	 *
	 * @param object $transaction Transaction as just read.
	 * @return string|WP_Error The status Mollie reports.
	 */
	public static function refresh( $transaction ) {
		$payment = MollieClient::get_payment( (string) $transaction->mollie_payment_id, ! empty( $transaction->testmode ) );
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		// Before any listener runs: the mode Mollie reports (#2705).
		TransactionStore::record_provider_mode( $transaction->id, $payment->mode );
		if ( $payment->status === $transaction->status ) {
			return $payment->status;
		}

		// A request that dies between storing the status and confirming the
		// purchase is finished by the recovery cron: applying the payment
		// removes this row again.
		if ( in_array( $payment->status, TransactionStore::TERMINAL_STATUSES, true ) && PurchaseRecovery::queue_available() ) {
			PaymentShadowWork::enqueue_later( PaymentShadowWork::KIND_PAYMENT, (int) $transaction->id, PurchaseLifecycle::ANNOUNCE_GRACE );
		}

		$changed = TransactionStore::transition( $transaction->id, $transaction->status, $payment->status );
		if ( $changed ) {
			PaymentLog::add(
				'webhook_status_updated',
				$transaction->id,
				sprintf( 'Status updated from %s to %s', $transaction->status, $payment->status ),
				array(
					'mollie_payment_id' => $transaction->mollie_payment_id,
					'old_status'        => $transaction->status,
					'new_status'        => $payment->status,
				)
			);
			self::announce( $payment, $transaction );
			return $payment->status;
		}

		$current = TransactionStore::get( $transaction->id );
		if ( null === $changed || ! $current || $current->status !== $payment->status ) {
			return new WP_Error( 'status_update_failed', 'The payment status could not be stored.' );
		}
		return $payment->status;
	}

	/**
	 * Tell listeners about a stored status change, with the Connector's
	 * hooks. Mollie's fee is looked up last: it must not delay the buyer's
	 * confirmation.
	 *
	 * @param object $payment     Mollie payment.
	 * @param object $transaction Transaction before the change.
	 * @return void
	 */
	private static function announce( $payment, $transaction ) {
		$transaction         = clone $transaction;
		$transaction->status = $payment->status;

		if ( 'paid' === $payment->status ) {
			do_action( 'fair_payment_paid', $payment, $transaction );
		} elseif ( in_array( $payment->status, array( 'failed', 'canceled', 'expired' ), true ) ) {
			do_action( 'fair_payment_failed', $payment, $transaction );
		} elseif ( 'authorized' === $payment->status ) {
			do_action( 'fair_payment_authorized', $payment, $transaction );
		}
		do_action( 'fair_payment_status_changed', $payment, $transaction );

		if ( 'paid' === $payment->status ) {
			self::capture_mollie_fee( $transaction );
		}
	}

	/**
	 * Store Mollie's processing fee of a paid payment when the newest
	 * balance transactions show it: what was deducted, without the
	 * integration fee. A fee not found now is looked up again by a later
	 * sync, or by the Connector.
	 *
	 * @param object $transaction Transaction.
	 * @return void
	 */
	private static function capture_mollie_fee( $transaction ) {
		$page = MollieClient::request(
			'GET',
			'/balances/primary/transactions',
			array( 'limit' => self::FEE_LOOKUP_LIMIT ) + MollieClient::mode( ! empty( $transaction->testmode ) )
		);
		if ( is_wp_error( $page ) ) {
			return;
		}

		foreach ( (array) ( $page->_embedded->balance_transactions ?? array() ) as $movement ) {
			if ( ( $movement->context->paymentId ?? null ) !== $transaction->mollie_payment_id ) { // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
				continue;
			}
			if ( is_numeric( $movement->deductions->value ?? null ) ) {
				$fee = round( abs( (float) $movement->deductions->value ) - (float) $transaction->application_fee, 2 );
				TransactionStore::set_mollie_fee( $transaction->id, max( 0.0, $fee ) );
			}
			return;
		}
	}

	/**
	 * What a transaction's payment is made from.
	 *
	 * @param object $transaction  Transaction.
	 * @param string $redirect_url Where the buyer returns to.
	 * @return array
	 */
	private static function payment_args( $transaction, $redirect_url ) {
		$args = array(
			'amount'          => $transaction->amount,
			'currency'        => $transaction->currency,
			'application_fee' => $transaction->application_fee,
			'description'     => '' !== (string) $transaction->description
				? $transaction->description
				/* translators: %d: payment number */
				: sprintf( __( 'Payment #%d', 'fair-events' ), $transaction->id ),
			'redirect_url'    => $redirect_url,
			'webhook_url'     => rest_url( self::WEBHOOK_ROUTE ),
			'metadata'        => self::provider_metadata( $transaction ),
			'disable_methods' => self::disabled_methods( $transaction ),
		);
		$args = apply_filters( 'fair_payment_before_initiate_payment', $args, $transaction );

		// After the filter, so a payment can always be recognized.
		$args['metadata']['attempt_ref'] = PaymentAttempt::reference( $transaction );

		return $args;
	}

	/**
	 * The payment Mollie is asked for.
	 *
	 * @param array $args     See payment_args().
	 * @param bool  $testmode Mode of the transaction.
	 * @return array
	 */
	private static function payment_payload( array $args, $testmode ) {
		$amount  = array(
			'currency' => $args['currency'],
			'value'    => Money::format_value( (float) $args['amount'] ),
		);
		$payload = array(
			'amount'      => $amount,
			'description' => DisplayText::decode( $args['description'] ),
			'redirectUrl' => $args['redirect_url'],
			'metadata'    => $args['metadata'],
			'profileId'   => (string) get_option( Grant::PROFILE, '' ),
		);
		// Mollie refuses a webhook URL it can't reach; a development site
		// leaves it out by filtering it to null.
		if ( null !== $args['webhook_url'] ) {
			$payload['webhookUrl'] = $args['webhook_url'];
		}
		if ( (float) $args['application_fee'] > 0 ) {
			$payload['applicationFee'] = array(
				'amount'      => array(
					'currency' => $args['currency'],
					'value'    => Money::format_value( (float) $args['application_fee'] ),
				),
				'description' => __( 'Application fee', 'fair-events' ),
			);
		}
		if ( ! empty( $args['disable_methods'] ) ) {
			$methods = self::allowed_methods( $amount, (array) $args['disable_methods'], $payload['profileId'], $testmode );
			if ( $methods ) {
				$payload['method'] = $methods;
			}
		}

		return $payload;
	}

	/**
	 * What Mollie stores with the payment: references to reconcile it by,
	 * and the buyer's email only when the site allows sending it.
	 *
	 * @param object $transaction Transaction.
	 * @return array
	 */
	private static function provider_metadata( $transaction ) {
		$metadata = json_decode( (string) $transaction->metadata, true );
		$metadata = array_diff_key( is_array( $metadata ) ? $metadata : array(), array_flip( self::LOCAL_METADATA ) );
		if ( ! rest_sanitize_boolean( get_option( 'fair_payment_share_ticket_buyer_email', false ) ) ) {
			unset( $metadata['email'] );
		}
		$metadata['transaction_id'] = (int) $transaction->id;
		if ( (int) $transaction->participant_id > 0 ) {
			$metadata['participant_id'] = (int) $transaction->participant_id;
		}

		return $metadata;
	}

	/**
	 * Payment methods too slow for the event's date: bank transfer, when the
	 * site turned it off near the date.
	 *
	 * @param object $transaction Transaction.
	 * @return string[]
	 */
	private static function disabled_methods( $transaction ) {
		if ( ! get_option( 'fair_payment_disable_banktransfer_near_date', false ) || empty( $transaction->event_date_id ) ) {
			return array();
		}
		$event_date = EventDates::get_by_id( (int) $transaction->event_date_id );
		if ( ! $event_date || empty( $event_date->start_date ) ) {
			return array();
		}

		try {
			$start = new \DateTimeImmutable( substr( (string) $event_date->start_date, 0, 10 ), wp_timezone() );
		} catch ( \Exception $e ) {
			return array();
		}

		$threshold = (int) get_option( 'fair_payment_banktransfer_threshold_days', 3 );
		$working   = 0;
		for ( $day = new \DateTimeImmutable( 'today', wp_timezone() ); $day < $start && $working < $threshold; $day = $day->modify( '+1 day' ) ) {
			$working += (int) $day->format( 'N' ) <= 5 ? 1 : 0;
		}

		return $working < $threshold ? array( 'banktransfer' ) : array();
	}

	/**
	 * The enabled methods without the disabled ones: Mollie has no way to
	 * exclude a method, only to name the allowed ones.
	 *
	 * @param array    $amount     Payment amount.
	 * @param string[] $disabled   Method IDs to leave out.
	 * @param string   $profile_id Mollie profile.
	 * @param bool     $testmode   Mode of the payment.
	 * @return string[] Method IDs; empty to let Mollie decide.
	 */
	private static function allowed_methods( array $amount, array $disabled, $profile_id, $testmode ) {
		$answer = MollieClient::request(
			'GET',
			'/methods',
			array(
				'amount'    => $amount,
				'profileId' => $profile_id,
			) + MollieClient::mode( $testmode )
		);
		if ( is_wp_error( $answer ) ) {
			return array();
		}

		$enabled = array_filter( wp_list_pluck( (array) ( $answer->_embedded->methods ?? array() ), 'id' ) );
		$allowed = array_values( array_diff( $enabled, $disabled ) );

		return count( $allowed ) === count( $enabled ) ? array() : $allowed;
	}

	/**
	 * Whether every line item has a name, a finite amount and a whole,
	 * positive quantity.
	 *
	 * @param mixed $line_items Line items.
	 * @return bool
	 */
	private static function valid_line_items( $line_items ) {
		if ( ! is_array( $line_items ) || ! $line_items ) {
			return false;
		}
		foreach ( $line_items as $item ) {
			$quantity = is_array( $item ) ? ( $item['quantity'] ?? 1 ) : null;
			if ( ! is_array( $item ) || empty( $item['name'] )
				|| ! is_numeric( $item['amount'] ?? null ) || ! is_finite( (float) $item['amount'] )
				|| ! is_numeric( $quantity ) || (float) (int) $quantity !== (float) $quantity || (int) $quantity <= 0 ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Whether an amount equals the line items' total, to the cent.
	 *
	 * @param mixed $amount Amount.
	 * @param float $total  Total.
	 * @return bool
	 */
	private static function amounts_match( $amount, $total ) {
		return is_numeric( $amount ) && is_finite( (float) $amount ) && LineItemTotals::amounts_match( $amount, $total );
	}

	/**
	 * Error for a payment Mollie didn't start. Visitors get the message; an
	 * administrator also gets the cause, when it is known.
	 *
	 * @param array $failure Error data from MollieClient.
	 * @return WP_Error
	 */
	private static function start_failed( array $failure ) {
		$data = array( 'status' => 502 );
		if ( current_user_can( 'manage_options' ) ) {
			$not_activated = 422 === ( $failure['status'] ?? 0 ) && false !== stripos( (string) ( $failure['detail'] ?? '' ), 'not activated' );
			$data['admin'] = array(
				'cause' => $not_activated
					? __( 'The connected Mollie profile has no suitable payment method enabled.', 'fair-events' )
					: __( 'Mollie did not accept the payment, or could not be reached.', 'fair-events' ),
				'links' => array(
					array(
						'label' => __( 'Mollie dashboard', 'fair-events' ),
						'url'   => 'https://my.mollie.com/dashboard',
					),
				),
			);
		}

		return new WP_Error( 'payment_creation_failed', __( 'The payment could not be started. Please try again later or contact the organizer.', 'fair-events' ), $data );
	}

	/**
	 * Error when the stored connection can't be used.
	 *
	 * @return WP_Error
	 */
	private static function unavailable() {
		return new WP_Error( 'payments_unavailable', __( 'Online payment is temporarily unavailable. Please try again later or contact the organizer.', 'fair-events' ), array( 'status' => 503 ) );
	}

	/**
	 * Error for a transaction that could not be created.
	 *
	 * @return WP_Error
	 */
	private static function not_created() {
		return new WP_Error( 'transaction_creation_failed', __( 'The payment could not be prepared. Please try again.', 'fair-events' ), array( 'status' => 500 ) );
	}

	/**
	 * Error for a missing transaction or payment.
	 *
	 * @return WP_Error
	 */
	private static function not_found() {
		return new WP_Error( 'transaction_not_found', __( 'Transaction not found.', 'fair-events' ), array( 'status' => 404 ) );
	}

	/**
	 * Error for a payment that can't be started or continued.
	 *
	 * @return WP_Error
	 */
	private static function not_resumable() {
		return new WP_Error( 'payment_not_resumable', __( 'This payment can no longer be continued.', 'fair-events' ), array( 'status' => 409 ) );
	}
}
