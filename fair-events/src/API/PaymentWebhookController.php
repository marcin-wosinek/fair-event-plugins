<?php
/**
 * Mollie webhook for ticket payments without Fair Payments Connector
 *
 * @package FairEvents
 */

namespace FairEvents\API;

use FairEvents\Payments\PaymentLog;
use FairEvents\Payments\StandaloneCheckout;
use FairEvents\Payments\TicketTransactions;
use FairEvents\Payments\TransactionStore;
use FairEvents\Payments\WebhookRateLimiter;
use FairEvents\Services\PaymentTablesOwner;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Answers the Connector's webhook URL while the Connector is absent (#2739),
 * so payments started by either plugin keep their notifications. Registered
 * only then: an active Connector registers the route itself.
 *
 * The request only names a payment. Its status is read from Mollie, and only
 * for a ticket payment this site stored.
 */
class PaymentWebhookController extends WP_REST_Controller {

	/**
	 * Namespace of the Connector's route.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-payments-connector/v1';

	/**
	 * Base of the Connector's route.
	 *
	 * @var string
	 */
	protected $rest_base = 'webhook';

	/**
	 * Shape of an acceptable Mollie payment ID.
	 */
	const PAYMENT_ID_PATTERN = '/^[A-Za-z0-9_]{1,64}$/D';

	/**
	 * Register the route.
	 *
	 * @return void
	 */
	public function register_routes() {
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'handle_webhook' ),
					// Public: Mollie calls it without credentials, and it
					// takes nothing from the request but a payment ID.
					// Invalid requests are limited per client.
					'permission_callback' => '__return_true',
				),
			)
		);
	}

	/**
	 * Handle a notification.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function handle_webhook( WP_REST_Request $request ) {
		$payment_id = $request->get_param( 'id' );
		if ( empty( $payment_id ) ) {
			return $this->reject( 'missing_payment_id', 400, 'Webhook missing payment ID' );
		}
		if ( ! is_scalar( $payment_id ) || ! preg_match( self::PAYMENT_ID_PATTERN, (string) $payment_id ) ) {
			return $this->reject( 'invalid_payment_id', 400, 'Webhook payment ID is malformed' );
		}
		if ( ! PaymentTablesOwner::tables_ready() ) {
			return $this->retry_later();
		}

		$payment_id  = (string) $payment_id;
		$transaction = TransactionStore::get_by_mollie_id( $payment_id );

		// A payment for something else gets the same answer as an unknown
		// one. Mollie then tries again, and an active Connector handles it.
		if ( ! $transaction || ! TicketTransactions::includes( $transaction ) ) {
			return $this->reject( 'transaction_not_found', 404, 'Webhook for a Mollie payment that is not a ticket payment of this site', $payment_id );
		}

		$context = array( 'mollie_payment_id' => $payment_id );
		PaymentLog::add( 'webhook_received', $transaction->id, sprintf( 'Webhook received for Mollie %s', $payment_id ), $context );

		if ( in_array( $transaction->status, TransactionStore::TERMINAL_STATUSES, true ) ) {
			PaymentLog::add( 'webhook_skipped', $transaction->id, 'Webhook skipped: the payment is already final', $context + array( 'status' => $transaction->status ) );
			return $this->accepted( $transaction->status );
		}

		try {
			$status = StandaloneCheckout::refresh( $transaction );
		} catch ( \Exception $e ) {
			// The status is stored by now; what a listener left undone is
			// finished by the purchase recovery cron.
			PaymentLog::add( 'webhook_failed', $transaction->id, 'Webhook handler raised an exception', $context + array( 'exception_class' => get_class( $e ) ), 'error' );
			return $this->retry_later();
		}

		if ( is_wp_error( $status ) ) {
			PaymentLog::add( 'webhook_failed', $transaction->id, 'The payment status could not be read from Mollie or stored', $context + array( 'error_code' => $status->get_error_code() ), 'error' );
			return $this->retry_later();
		}

		return $this->accepted( $status );
	}

	/**
	 * Answer a request without a ticket payment, within the client's limit.
	 * Past it nothing is logged, so bogus calls can't flood the log.
	 *
	 * @param string $code       Error code.
	 * @param int    $http       HTTP status.
	 * @param string $message    Log message.
	 * @param string $payment_id Well-formed payment ID, if any.
	 * @return WP_Error
	 */
	private function reject( $code, $http, $message, $payment_id = '' ) {
		$wait = WebhookRateLimiter::attempt();
		if ( $wait ) {
			return new WP_Error(
				'rate_limited',
				__( 'Too many requests. Please try again later.', 'fair-events' ),
				array(
					'status'      => 429,
					'retry_after' => $wait,
				)
			);
		}

		if ( PaymentTablesOwner::tables_ready() ) {
			PaymentLog::add( 'webhook_failed', null, $message, array( 'mollie_payment_id' => $payment_id ), 'warning' );
		}

		return new WP_Error(
			$code,
			404 === $http ? __( 'Payment not found.', 'fair-events' ) : __( 'The payment ID is missing or invalid.', 'fair-events' ),
			array( 'status' => $http )
		);
	}

	/**
	 * The notification was handled.
	 *
	 * @param string $status Payment status.
	 * @return WP_REST_Response
	 */
	private function accepted( $status ) {
		return new WP_REST_Response(
			array(
				'success' => true,
				'status'  => $status,
			),
			200
		);
	}

	/**
	 * The payment couldn't be checked now: Mollie sends the notification
	 * again when it gets an error.
	 *
	 * @return WP_Error
	 */
	private function retry_later() {
		return new WP_Error( 'payment_update_failed', __( 'The payment update could not be processed.', 'fair-events' ), array( 'status' => 503 ) );
	}
}
