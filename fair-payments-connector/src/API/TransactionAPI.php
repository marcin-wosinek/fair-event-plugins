<?php
/**
 * Transaction API
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\API;

use FairEventsShared\Participants\LinkState;
use FairPaymentsConnector\Models\Transaction;
use FairPaymentsConnector\Models\LineItem;
use FairPaymentsConnector\Payment\MollieCredentials;
use FairPaymentsConnector\Payment\MolliePaymentHandler;
use FairPaymentsConnector\Payment\PaymentGatewayError;
use FairPaymentsConnector\Payment\PaymentGatewayException;
use FairPaymentsConnector\Payment\WorkingDays;
use FairPaymentsConnector\Database\PaymentLogRepository;
use FairPaymentsConnector\Settings\Settings;
use FairEventsShared\LineItemTotals;
use FairEventsShared\Money;
use FairEventsShared\Payments\PaymentAttempt;

defined( 'WPINC' ) || die;

/**
 * Internal PHP API for transaction and payment management
 */
class TransactionAPI {
	/**
	 * Create a new transaction with line items
	 *
	 * The transaction amount is always the canonical total of its line items
	 * (see FairEventsShared\LineItemTotals): filters may change the line items,
	 * but a total that no longer equals them is refused, so the transaction and
	 * its ledger rows cannot disagree. Pass 'expected_amount' to also refuse a
	 * transaction whose total differs from the amount the caller decided on.
	 *
	 * @param array $line_items Array of line items with name, quantity, amount.
	 * @param array $args Optional transaction metadata (user_id, post_id, currency, description, expected_amount).
	 * @return int|\WP_Error Transaction ID or error.
	 */
	public static function create_transaction( $line_items, $args = array() ) {
		// 1. Validate line items.
		$validation = self::validate_line_items( $line_items );
		if ( is_wp_error( $validation ) ) {
			return $validation;
		}

		// Allow filtering of line items before validation.
		$line_items = apply_filters( 'fair_payment_before_validate_line_items', $line_items, $args );

		// What a filter returned is charged and stored, so it is held to the
		// same rules as what the caller passed.
		$validation = self::validate_line_items( $line_items );
		if ( is_wp_error( $validation ) ) {
			return $validation;
		}

		// 2. Calculate total.
		$total = LineItemTotals::total( $line_items );

		// A transaction is a charge: refunds and negative totals are not
		// created here, and a total of zero has nothing to pay.
		if ( $total <= 0 ) {
			return new \WP_Error(
				'invalid_transaction_total',
				__( 'The total of the line items must be positive.', 'fair-payments-connector' )
			);
		}

		// Allow filtering of calculated total. Kept for listeners; a price
		// change must be made in the line items, never in the total alone.
		$filtered_total = apply_filters( 'fair_payment_calculated_total', $total, $line_items );
		if ( ! self::amount_matches( $filtered_total, $total ) ) {
			return self::total_mismatch_error();
		}

		if ( isset( $args['expected_amount'] ) && ! self::amount_matches( $args['expected_amount'], $total ) ) {
			return new \WP_Error(
				'transaction_amount_mismatch',
				__( 'The price of this purchase changed while it was being prepared. Please try again.', 'fair-payments-connector' ),
				array( 'status' => 409 )
			);
		}

		// 3. Parse arguments.
		$defaults = array(
			'currency'               => 'EUR',
			'description'            => '',
			'post_id'                => null,
			'event_date_id'          => null,
			'user_id'                => get_current_user_id(),
			'participant_id'         => null,
			'participant_link_state' => null,
			'email'                  => null,
			'metadata'               => array(),
		);
		$args     = wp_parse_args( $args, $defaults );
		unset( $args['expected_amount'] );

		// 4. Resolve participant_id if not explicitly provided.
		// fair-audience listens to this filter and resolves by email or user_id.
		// user_id is kept regardless as a fallback link.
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

		// 5. Prepare transaction data.
		$transaction_data = array(
			'mollie_payment_id'      => '', // Empty until payment initiated.
			'post_id'                => $args['post_id'],
			'event_date_id'          => $args['event_date_id'],
			'user_id'                => $args['user_id'],
			'participant_id'         => $args['participant_id'],
			'participant_link_state' => $args['participant_link_state'],
			'amount'                 => $total,
			'currency'               => $args['currency'],
			'status'                 => 'draft',
			'description'            => $args['description'],
			'redirect_url'           => '',
			'webhook_url'            => '',
			'checkout_url'           => '',
			'metadata'               => $args['metadata'],
			'access_token'           => wp_generate_password( 64, false ),
		);

		// Allow filtering of transaction data before creation.
		$transaction_data = apply_filters( 'fair_payment_before_create_transaction', $transaction_data );

		// The filter may change anything but the amount owed for the line items.
		if ( ! is_array( $transaction_data ) || ! isset( $transaction_data['amount'] ) || ! self::amount_matches( $transaction_data['amount'], $total ) ) {
			return self::total_mismatch_error();
		}
		$transaction_data['amount'] = $total;

		// 6. Create transaction record.
		$transaction_id = Transaction::create( $transaction_data );

		if ( ! $transaction_id ) {
			return new \WP_Error(
				'transaction_creation_failed',
				__( 'Failed to create transaction.', 'fair-payments-connector' )
			);
		}

		// 7. Create line items.
		$line_items_created = LineItem::create_for_transaction( $transaction_id, $line_items );

		if ( ! $line_items_created ) {
			// Rollback: delete transaction.
			global $wpdb;
			$table_name = \FairPaymentsConnector\Database\Schema::get_payments_table_name();
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$wpdb->delete( $table_name, array( 'id' => $transaction_id ), array( '%d' ) );

			return new \WP_Error(
				'line_items_creation_failed',
				__( 'Failed to create line items.', 'fair-payments-connector' )
			);
		}

		// 8. Fire action hook.
		do_action( 'fair_payment_transaction_created', $transaction_id, $line_items, $args );

		( new PaymentLogRepository() )->log(
			'transaction_created',
			array(
				'level'          => 'info',
				'transaction_id' => (int) $transaction_id,
				'message'        => sprintf(
					'Transaction #%d created with %d line item(s) (%s)',
					(int) $transaction_id,
					count( $line_items ),
					Money::format_display( $total, $args['currency'] )
				),
				'context'        => array(
					'amount'         => $total,
					'currency'       => $args['currency'],
					'post_id'        => $args['post_id'],
					'event_date_id'  => $args['event_date_id'],
					'user_id'        => $args['user_id'],
					'participant_id' => $args['participant_id'],
				),
			)
		);

		return $transaction_id;
	}

	/**
	 * Initiate payment for a transaction
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $args Payment arguments (redirect_url, webhook_url).
	 * @return array|\WP_Error Payment data (checkout_url, mollie_payment_id, status) or error.
	 */
	public static function initiate_payment( $transaction_id, $args = array() ) {
		// 1. Get transaction.
		$transaction = Transaction::get_by_id( $transaction_id );

		if ( ! $transaction ) {
			return new \WP_Error(
				'transaction_not_found',
				__( 'Transaction not found.', 'fair-payments-connector' )
			);
		}

		// 2. Check if can initiate payment.
		$can_initiate = Transaction::can_initiate_payment( $transaction_id );
		if ( is_wp_error( $can_initiate ) ) {
			return $can_initiate;
		}

		// Stored Mollie tokens that cannot be read: refuse before any Mollie
		// request, with a visitor-safe message. The cause is for the admin.
		$credentials = MollieCredentials::status();
		if ( MollieCredentials::AVAILABLE !== $credentials ) {
			( new PaymentLogRepository() )->log(
				'mollie_payment_failed',
				array(
					'level'          => 'error',
					'transaction_id' => (int) $transaction_id,
					'message'        => 'Payment initiation refused: the stored Mollie credentials cannot be read.',
					'context'        => array( 'credential_status' => $credentials ),
				)
			);

			$data = array();
			if ( current_user_can( 'manage_options' ) ) {
				$data['admin'] = array(
					'cause' => MollieCredentials::admin_message( $credentials ),
					'links' => array(
						array(
							'label' => __( 'Payment settings', 'fair-payments-connector' ),
							'url'   => admin_url( 'admin.php?page=fair-payments-connector-settings' ),
						),
					),
				);
			}

			return self::temporarily_unavailable( $data );
		}

		// 3. Validate arguments.
		if ( empty( $args['redirect_url'] ) ) {
			return new \WP_Error(
				'missing_redirect_url',
				__( 'Redirect URL is required.', 'fair-payments-connector' )
			);
		}

		// 4. Prepare payment arguments.
		$metadata = self::prepare_payment_metadata( $transaction, $transaction_id );

		$payment_args = array(
			'amount'          => $transaction->amount,
			'currency'        => $transaction->currency,
			'application_fee' => $transaction->application_fee,
			'description'     => ! empty( $transaction->description )
				? $transaction->description
				: sprintf(
					/* translators: %d: transaction ID */
					__( 'Payment #%d', 'fair-payments-connector' ),
					$transaction_id
				),
			'redirect_url'    => $args['redirect_url'],
			'webhook_url'     => isset( $args['webhook_url'] )
				? $args['webhook_url']
				: rest_url( 'fair-payments-connector/v1/webhook' ),
			'metadata'        => $metadata,
			'disable_methods' => self::resolve_disabled_methods( $transaction ),
		);

		// Allow filtering of payment arguments before Mollie call.
		$payment_args = apply_filters( 'fair_payment_before_initiate_payment', $payment_args, $transaction );

		// After the filter, so a payment can always be recognized.
		$payment_args['metadata']['attempt_ref'] = PaymentAttempt::reference( $transaction );
		// The mode the transaction was created in, not the site's current one.
		$payment_args['testmode'] = ! empty( $transaction->testmode );

		// 5. Create the Mollie payment, or continue the one an earlier
		// request created without the site learning about it.
		try {
			$handler = new MolliePaymentHandler();
		} catch ( \Exception $e ) {
			// Nothing was sent (e.g. no usable OAuth connection).
			return self::unexpected_failure( $e, (int) $transaction_id, 'Payment initiation failed before reaching Mollie' );
		}

		$attempt = PaymentAttempt::start(
			$transaction_id,
			$payment_args,
			static function ( $from ) use ( $handler, $payment_args ) {
				return $handler->find_payments( $from, PaymentAttempt::PAGE_SIZE, $payment_args['testmode'] );
			},
			static function ( $key ) use ( $handler, $payment_args, $transaction_id ) {
				return self::create_mollie_payment( $handler, array( 'idempotency_key' => $key ) + $payment_args, (int) $transaction_id );
			}
		);

		return self::payment_started( $transaction_id, $attempt );
	}

	/**
	 * Ask Mollie for a transaction's payment.
	 *
	 * @param MolliePaymentHandler $handler        Mollie client.
	 * @param array                $payment_args   Payment arguments, with the idempotency key.
	 * @param int                  $transaction_id Transaction ID.
	 * @return array payment, refused and error, see PaymentAttempt::start().
	 */
	private static function create_mollie_payment( $handler, array $payment_args, $transaction_id ) {
		try {
			$payment = $handler->create_payment( $payment_args );
		} catch ( PaymentGatewayException $e ) {
			return array(
				'payment' => null,
				'refused' => PaymentAttempt::is_refusal( $e->get_error()->get_status() ),
				'error'   => $e->get_error()->to_wp_error( $transaction_id ),
			);
		} catch ( \Exception $e ) {
			// Anything else says nothing about what Mollie did.
			return array(
				'payment' => null,
				'refused' => false,
				'error'   => self::unexpected_failure( $e, $transaction_id, 'Payment initiation failed for an unexpected reason' ),
			);
		}

		return array(
			'payment' => array(
				'id'           => $payment['mollie_payment_id'],
				'status'       => $payment['status'],
				'mode'         => $payment['mode'],
				'checkout_url' => $payment['checkout_url'],
			),
			'refused' => false,
			'error'   => null,
		);
	}

	/**
	 * Log a failure that isn't the gateway's answer. Its class is logged;
	 * the public response stays fully generic — this is the
	 * security-critical fallback, since $e->getMessage() must never reach an
	 * anonymous visitor or the log.
	 *
	 * @param \Exception $e              Failure.
	 * @param int        $transaction_id Transaction ID.
	 * @param string     $message        Log message.
	 * @return \WP_Error
	 */
	private static function unexpected_failure( \Exception $e, $transaction_id, $message ) {
		( new PaymentLogRepository() )->log(
			'mollie_payment_failed',
			array(
				'level'          => 'error',
				'transaction_id' => $transaction_id,
				'message'        => $message,
				'context'        => array( 'exception_class' => get_class( $e ) ),
			)
		);
		return PaymentGatewayError::generic()->to_wp_error( $transaction_id );
	}

	/**
	 * Log and announce how an attempt went, and answer the caller.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $attempt        See PaymentAttempt::start().
	 * @return array|\WP_Error As for initiate_payment().
	 */
	private static function payment_started( $transaction_id, array $attempt ) {
		$payment = $attempt['payment'];
		$context = $payment ? array(
			'mollie_payment_id' => $payment['id'],
			'status'            => $payment['status'],
		) : array();

		switch ( $attempt['outcome'] ) {
			case PaymentAttempt::ALREADY_STARTED:
				return self::continue_started( Transaction::get_by_id( $transaction_id ) );

			case PaymentAttempt::FAILED:
				return $attempt['error'];

			case PaymentAttempt::UNCERTAIN:
				( new PaymentLogRepository() )->log(
					'mollie_payment_uncertain',
					array(
						'level'          => 'error',
						'transaction_id' => (int) $transaction_id,
						'message'        => 'Payment not started: an earlier request may have created one, and this could not be settled.',
						'context'        => $context + array( 'reason' => $attempt['reason'] ),
					)
				);
				return self::temporarily_unavailable();

			case PaymentAttempt::NOT_SAVED:
				// Mollie has a payment, but our DB UPDATE failed. Repeating the
				// request finds it. Log loudly with the Mollie ID so an admin can
				// reconcile manually when the buyer doesn't come back.
				( new PaymentLogRepository() )->log(
					'transaction_update_failed',
					array(
						'level'          => 'error',
						'transaction_id' => (int) $transaction_id,
						'message'        => sprintf(
							'Failed to persist Mollie payment %s on transaction #%d (orphan payment risk)',
							$payment['id'],
							(int) $transaction_id
						),
						'context'        => $context,
					)
				);
				return new \WP_Error(
					'transaction_update_failed',
					__( 'Failed to update transaction with payment details.', 'fair-payments-connector' )
				);

			case PaymentAttempt::ADOPTED:
				( new PaymentLogRepository() )->log(
					'mollie_payment_recovered',
					array(
						'level'          => 'info',
						'transaction_id' => (int) $transaction_id,
						'message'        => sprintf( 'Continued payment %s of an earlier request (status %s)', $payment['id'], $payment['status'] ),
						'context'        => $context,
					)
				);
				break;
		}

		$started = array(
			'checkout_url'      => $payment['checkout_url'],
			'mollie_payment_id' => $payment['id'],
			'status'            => $payment['status'],
		);

		// 6. Fire action hook.
		do_action( 'fair_payment_payment_initiated', $transaction_id, $started + array( 'mode' => $payment['mode'] ) );

		// 7. Return payment data. A payment found at Mollie may be over
		// already: its status is applied like any other change.
		return PaymentAttempt::ADOPTED === $attempt['outcome'] && 'open' !== $payment['status']
			? self::continue_started( self::sync_transaction_status( $transaction_id ) )
			: $started;
	}

	/**
	 * Continue a transaction's payment without ever starting a second one.
	 *
	 * A transaction whose payment was never started is initiated. When an
	 * earlier request may have reached Mollie, its payment is looked up and
	 * continued. A payment that is started and still open returns the
	 * checkout it already has, with no provider call. Anything else (paid, in
	 * flight at the bank, failed, cancelled, expired) cannot be continued:
	 * create a new transaction to retry.
	 *
	 * Callers retrying a request (e.g. a checkout repeated with the same
	 * idempotency key) use this instead of initiate_payment(). Several
	 * requests may continue one transaction at the same time.
	 *
	 * @param int   $transaction_id Transaction ID.
	 * @param array $args           Payment arguments (redirect_url, webhook_url), used when the payment is initiated.
	 * @return array|\WP_Error Payment data (checkout_url, mollie_payment_id, status) or error.
	 */
	public static function resume_payment( $transaction_id, $args = array() ) {
		$transaction = Transaction::get_by_id( $transaction_id );

		if ( $transaction && 'draft' === $transaction->status && empty( $transaction->mollie_payment_id ) && null === $transaction->payment_initiated_at ) {
			return self::initiate_payment( $transaction_id, $args );
		}
		// Found at Mollie when it was over, but its status wasn't applied.
		if ( $transaction && 'pending_payment' === $transaction->status && empty( $transaction->checkout_url ) ) {
			$transaction = self::sync_transaction_status( $transaction_id );
		}

		return self::continue_started( $transaction );
	}

	/**
	 * The checkout of a started payment that is still open.
	 *
	 * @param object|null $transaction Transaction.
	 * @return array|\WP_Error As for resume_payment().
	 */
	private static function continue_started( $transaction ) {
		if ( ! $transaction ) {
			return new \WP_Error(
				'transaction_not_found',
				__( 'Transaction not found.', 'fair-payments-connector' )
			);
		}

		$closed = array( 'paid', 'pending', 'failed', 'canceled', 'expired' );
		if ( ! empty( $transaction->checkout_url ) && ! in_array( (string) $transaction->status, $closed, true ) ) {
			return array(
				'checkout_url'      => $transaction->checkout_url,
				'mollie_payment_id' => $transaction->mollie_payment_id,
				'status'            => $transaction->status,
			);
		}

		// Without a checkout the payment was over when it was found. Until
		// Mollie tells how it ended, nothing can be decided.
		if ( 'pending_payment' === $transaction->status ) {
			return self::temporarily_unavailable();
		}

		return new \WP_Error(
			'payment_not_resumable',
			__( 'This payment can no longer be continued.', 'fair-payments-connector' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Error for a payment that can't be started or continued right now.
	 *
	 * @param array $data Error data to add.
	 * @return \WP_Error
	 */
	private static function temporarily_unavailable( array $data = array() ) {
		return new \WP_Error(
			'payments_unavailable',
			__( 'Online payment is temporarily unavailable. Please try again later or contact the organizer.', 'fair-payments-connector' ),
			array( 'status' => 503 ) + $data
		);
	}

	/**
	 * Build the provider metadata from the locally persisted transaction.
	 *
	 * Local ownership data stays on the transaction record. Provider metadata
	 * contains only reconciliation references and a resolved participant ID,
	 * plus a Fair Events ticket buyer's email when the site allows sending it
	 * (Settings::shares_ticket_buyer_email()). The email stays in the local
	 * metadata either way.
	 *
	 * @param object $transaction    Transaction record.
	 * @param int    $transaction_id Transaction ID.
	 * @return array
	 */
	private static function prepare_payment_metadata( $transaction, $transaction_id ) {
		$metadata = ! empty( $transaction->metadata ) ? json_decode( $transaction->metadata, true ) : array();
		$metadata = is_array( $metadata ) ? $metadata : array();

		unset( $metadata['user_id'], $metadata['participant_id'] );
		if ( 'fair-events-get-tickets' === ( $metadata['source'] ?? '' ) && ! Settings::shares_ticket_buyer_email() ) {
			unset( $metadata['email'] );
		}
		$metadata['transaction_id'] = (int) $transaction_id;
		if ( ! empty( $transaction->participant_id ) && (int) $transaction->participant_id > 0 ) {
			$metadata['participant_id'] = (int) $transaction->participant_id;
		}

		return $metadata;
	}

	/**
	 * Check whether the payment connector is ready to process payments.
	 *
	 * Returns true when either OAuth is connected or a Mollie API key is configured.
	 * Use this before attempting to route a signup through paid flow.
	 *
	 * @return bool
	 */
	public static function is_configured(): bool {
		return MolliePaymentHandler::is_configured();
	}

	/**
	 * Get transaction by ID with line items
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return object|null Transaction object with line_items property, or null if not found.
	 */
	public static function get_transaction( $transaction_id ) {
		$transaction = Transaction::get_by_id( $transaction_id );

		if ( ! $transaction ) {
			return null;
		}

		// Get line items.
		$transaction->line_items = LineItem::get_by_transaction_id( $transaction_id );

		// Fire action hook.
		do_action( 'fair_payment_transaction_retrieved', $transaction );

		return $transaction;
	}

	/**
	 * Handle payment status change actions
	 *
	 * Fires the appropriate action hooks based on the payment status.
	 * Shared between webhook handler and sync method.
	 *
	 * @param object $payment Mollie payment object.
	 * @param object $transaction Transaction from database.
	 * @return void
	 */
	public static function handle_payment_status_change( $payment, $transaction ) {
		// Both callers dispatch after saving the transition. Give listeners that
		// same status while preserving the previous snapshot for the caller.
		$transaction         = clone $transaction;
		$transaction->status = $payment->status;

		switch ( $payment->status ) {
			case 'paid':
				self::capture_mollie_fee( $payment, $transaction );
				do_action( 'fair_payment_paid', $payment, $transaction );
				break;

			case 'failed':
			case 'canceled':
			case 'expired':
				do_action( 'fair_payment_failed', $payment, $transaction );
				break;

			case 'authorized':
				do_action( 'fair_payment_authorized', $payment, $transaction );
				break;
		}

		do_action( 'fair_payment_status_changed', $payment, $transaction );
	}

	/**
	 * Sync transaction status with Mollie
	 *
	 * Proactively checks Mollie API for the real status of a pending_payment transaction.
	 * If the status has changed, updates the DB and fires action hooks.
	 *
	 * @param int  $transaction_id Transaction ID.
	 * @param bool $force Force Mollie API call even when heuristics say it is not needed.
	 * @return object|\WP_Error|null Updated transaction object, WP_Error on forced-sync failure, or null if not found.
	 */
	public static function sync_transaction_status( $transaction_id, $force = false ) {
		$transaction = Transaction::get_by_id( $transaction_id );

		if ( ! $transaction ) {
			return null;
		}

		// Only sync if we have a Mollie payment ID.
		if ( empty( $transaction->mollie_payment_id ) ) {
			if ( $force ) {
				return new \WP_Error(
					'no_mollie_payment_id',
					__( 'This transaction has no Mollie payment ID to sync.', 'fair-payments-connector' )
				);
			}
			return $transaction;
		}

		// Determine if we need to call Mollie API.
		$needs_status_sync = 'pending_payment' === $transaction->status;
		$needs_fee_sync    = 'paid' === $transaction->status && null === $transaction->mollie_fee;

		if ( ! $force && ! $needs_status_sync && ! $needs_fee_sync ) {
			return $transaction;
		}

		try {
			$handler = new MolliePaymentHandler();
			$options = array(
				'testmode' => ! empty( $transaction->testmode ),
			);
			$payment = $handler->get_payment( $transaction->mollie_payment_id, $options );
			// Before any status hook: the mode Mollie reports (#2705).
			Transaction::record_provider_mode( (int) $transaction->id, $payment->mode ?? null );

			// If Mollie status differs from our stored status, update.
			if ( $payment->status !== $transaction->status ) {
				// Compare-and-swap against the status we just read, so a concurrent
				// webhook can't both win and re-fire status hooks/notifications.
				$won_race = Transaction::update_status( $transaction->mollie_payment_id, $payment->status, $transaction->status );

				if ( $won_race ) {
					self::handle_payment_status_change( $payment, $transaction );
				}

				// Return fresh transaction from DB regardless of who won the race.
				$updated             = Transaction::get_by_id( $transaction_id );
				$updated->sync_debug = self::build_mollie_debug( $payment );
				return $updated;
			}

			// Capture Mollie fee from balance transactions when paid.
			if ( 'paid' === $payment->status ) {
				$fee_debug           = self::capture_mollie_fee( $payment, $transaction );
				$updated             = Transaction::get_by_id( $transaction_id );
				$updated->sync_debug = array_merge(
					self::build_mollie_debug( $payment ),
					array( 'fee_lookup' => $fee_debug )
				);
				return $updated;
			}

			$transaction->sync_debug = self::build_mollie_debug( $payment );
		} catch ( \Exception $e ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( 'Fair Payments Connector sync error: ' . $e->getMessage() );
			}

			if ( $force ) {
				return new \WP_Error(
					'mollie_sync_failed',
					$e->getMessage()
				);
			}
		}

		return $transaction;
	}

	/**
	 * Build a snapshot of the Mollie fields we rely on for diagnostics.
	 *
	 * @param object $payment Mollie payment object.
	 * @return array
	 */
	private static function build_mollie_debug( $payment ) {
		$to_amount = static function ( $field ) {
			if ( empty( $field ) || ! isset( $field->value ) ) {
				return null;
			}
			return array(
				'value'    => $field->value,
				'currency' => $field->currency ?? null,
			);
		};

		return array(
			'status'            => $payment->status ?? null,
			// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
			'settlement_id'     => $payment->settlementId ?? null,
			'amount'            => $to_amount( $payment->amount ?? null ),
			// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
			'settlement_amount' => $to_amount( $payment->settlementAmount ?? null ),
			// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
			'application_fee'   => isset( $payment->applicationFee->amount )
				// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
				? $to_amount( $payment->applicationFee->amount )
				: null,
			// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
			'amount_remaining'  => $to_amount( $payment->amountRemaining ?? null ),
			// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
			'amount_refunded'   => $to_amount( $payment->amountRefunded ?? null ),
		);
	}

	/**
	 * Capture Mollie processing fee from a paid payment.
	 *
	 * Reads the real fee from the primary balance transaction's `deductions` field,
	 * which is Mollie's authoritative source for per-payment processing fees. The
	 * settlementAmount on the Payment object is gross (pre-fee) for same-currency
	 * accounts and cannot be used to derive the fee.
	 *
	 * @param object $payment Mollie payment object.
	 * @param object $transaction Transaction from database.
	 * @return array Debug details about the lookup, for surfacing in the UI.
	 */
	private static function capture_mollie_fee( $payment, $transaction ) {
		$debug = array(
			'source'         => null,
			'scanned'        => 0,
			'match_found'    => false,
			'deductions'     => null,
			'result_amount'  => null,
			'initial_amount' => null,
			'error'          => null,
		);

		try {
			$handler  = new MolliePaymentHandler();
			$iterator = $handler->iterate_primary_balance_transactions( ! empty( $transaction->testmode ) );

			$max_scan = 2000;
			foreach ( $iterator as $txn ) {
				++$debug['scanned'];

				if ( isset( $txn->context->paymentId ) && $txn->context->paymentId === $payment->id ) {
					$debug['match_found'] = true;
					$debug['deductions']  = isset( $txn->deductions ) ? (array) $txn->deductions : null;
					// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
					$debug['result_amount'] = isset( $txn->resultAmount ) ? (array) $txn->resultAmount : null;
					// phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- Mollie API field.
					$debug['initial_amount'] = isset( $txn->initialAmount ) ? (array) $txn->initialAmount : null;

					if ( isset( $txn->deductions->value ) ) {
						// BalanceTransaction.deductions is the total withheld from the merchant's
						// balance, which includes both the Mollie processing fee and any
						// Mollie Connect application fee. Subtract the application fee so we
						// store only the Mollie processing fee.
						$total_deductions = abs( (float) $txn->deductions->value );
						$application_fee  = (float) ( $transaction->application_fee ?? 0 );
						$fee              = round( $total_deductions - $application_fee, 2 );

						if ( $fee < 0 ) {
							$fee = 0.0;
						}

						Transaction::update_mollie_fee( $transaction->mollie_payment_id, $fee );
						$debug['source']           = 'balance_transaction';
						$debug['computed_fee']     = $fee;
						$debug['total_deductions'] = $total_deductions;
						$debug['application_fee']  = $application_fee;
					}

					return $debug;
				}

				if ( $debug['scanned'] >= $max_scan ) {
					$debug['error'] = sprintf( 'max_scan_reached_%d', $max_scan );
					break;
				}
			}
		} catch ( \Exception | \Error $e ) {
			$debug['error'] = $e->getMessage();
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( 'Fair Payments Connector balance lookup error: ' . $e->getMessage() );
			}
		}

		return $debug;
	}

	/**
	 * Validate line items structure
	 *
	 * @param array $line_items Array of line items.
	 * @return true|\WP_Error True on success or error.
	 */
	private static function validate_line_items( $line_items ) {
		// Must be array.
		if ( ! is_array( $line_items ) ) {
			return new \WP_Error(
				'invalid_line_items',
				__( 'Line items must be an array.', 'fair-payments-connector' )
			);
		}

		// Must have at least one item.
		if ( empty( $line_items ) ) {
			return new \WP_Error(
				'empty_line_items',
				__( 'At least one line item is required.', 'fair-payments-connector' )
			);
		}

		// Validate each item.
		foreach ( $line_items as $index => $item ) {
			// Must be array.
			if ( ! is_array( $item ) ) {
				return new \WP_Error(
					'invalid_line_item',
					sprintf(
						/* translators: %d: line item index */
						__( 'Line item at index %d must be an array.', 'fair-payments-connector' ),
						$index
					)
				);
			}

			// Required: name.
			if ( empty( $item['name'] ) ) {
				return new \WP_Error(
					'missing_line_item_name',
					sprintf(
						/* translators: %d: line item index */
						__( 'Line item at index %d is missing required "name" field.', 'fair-payments-connector' ),
						$index
					)
				);
			}

			// Required: amount. Any finite number: a negative amount is a
			// discount line, and zero names something given for free.
			if ( ! isset( $item['amount'] ) || ! is_numeric( $item['amount'] ) || ! is_finite( (float) $item['amount'] ) ) {
				return new \WP_Error(
					'invalid_line_item_amount',
					sprintf(
						/* translators: %d: line item index */
						__( 'Line item at index %d has invalid "amount" field.', 'fair-payments-connector' ),
						$index
					)
				);
			}

			// Optional: quantity (default 1), a positive whole number.
			if ( isset( $item['quantity'] ) ) {
				$quantity = $item['quantity'];
				if ( ! is_numeric( $quantity ) || (float) (int) $quantity !== (float) $quantity || (int) $quantity <= 0 ) {
					return new \WP_Error(
						'invalid_line_item_quantity',
						sprintf(
							/* translators: %d: line item index */
							__( 'Line item at index %d must have positive quantity.', 'fair-payments-connector' ),
							$index
						)
					);
				}
			}
		}

		return true;
	}

	/**
	 * Decide which payment methods to suppress on this transaction.
	 *
	 * Currently handles SEPA bank transfer: when the merchant has opted in and
	 * fewer than the configured working days remain before the transaction's
	 * key date (event start), exclude `banktransfer` so payments aren't chosen
	 * that physically can't settle in time.
	 *
	 * @param object $transaction Transaction row from FairPaymentsConnector\Models\Transaction.
	 * @return string[] Mollie method IDs to disable, or empty array.
	 */
	private static function resolve_disabled_methods( $transaction ) {
		if ( ! get_option( 'fair_payment_disable_banktransfer_near_date', false ) ) {
			return array();
		}

		if ( empty( $transaction->event_date_id ) ) {
			return array();
		}

		if ( ! class_exists( '\FairEvents\Models\EventDates' ) ) {
			return array();
		}

		$event_date = \FairEvents\Models\EventDates::get_by_id( (int) $transaction->event_date_id );
		if ( ! $event_date || empty( $event_date->start_date ) ) {
			return array();
		}

		// Working days are counted to the start date; its time, when the
		// event has one, does not matter, so a missing time needs none.
		$start = $event_date->start_date;

		$tz = wp_timezone();
		try {
			$key_date = new \DateTimeImmutable( $start, $tz );
		} catch ( \Exception $e ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( '[Fair Payments Connector] Invalid event start_date for event_date #' . (int) $transaction->event_date_id . ': ' . $e->getMessage() );
			}
			return array();
		}

		$now       = new \DateTimeImmutable( 'now', $tz );
		$threshold = (int) get_option( 'fair_payment_banktransfer_threshold_days', 3 );
		$remaining = WorkingDays::between( $now, $key_date );

		if ( $remaining < $threshold ) {
			return array( 'banktransfer' );
		}

		return array();
	}

	/**
	 * Whether an amount returned by a filter is the canonical total, to the cent.
	 *
	 * @param mixed $amount Amount to check.
	 * @param float $total  Canonical total of the line items.
	 * @return bool
	 */
	private static function amount_matches( $amount, $total ) {
		return is_numeric( $amount )
			&& is_finite( (float) $amount )
			&& LineItemTotals::amounts_match( $amount, $total );
	}

	/**
	 * Error for a transaction amount that no longer equals its line items.
	 *
	 * @return \WP_Error
	 */
	private static function total_mismatch_error() {
		return new \WP_Error(
			'transaction_total_mismatch',
			__( 'The transaction amount does not match its line items.', 'fair-payments-connector' )
		);
	}
}
