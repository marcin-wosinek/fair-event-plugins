<?php
/**
 * Fees REST API Controller
 *
 * @package FairAudienceExperimental
 */

namespace FairAudienceExperimental\API;

use FairAudienceExperimental\Database\FeeRepository;
use FairAudienceExperimental\Database\FeePaymentRepository;
use FairAudienceExperimental\Database\FeeAuditLogRepository;
use FairAudienceExperimental\Database\FeePaymentTransactionRepository;
use FairAudienceExperimental\Models\Fee;
use FairAudience\Database\ParticipantRepository;
use FairAudience\Services\EmailService;
use FairAudienceExperimental\Services\FeePaymentToken;
use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;
use FairEventsShared\Money;

defined( 'WPINC' ) || die;

/**
 * REST API controller for membership fees.
 */
class FeesController extends WP_REST_Controller {

	/**
	 * REST API namespace.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-audience/v1';

	/**
	 * REST API base route.
	 *
	 * @var string
	 */
	protected $rest_base = 'fees';

	/**
	 * Fee repository instance.
	 *
	 * @var FeeRepository
	 */
	private $fee_repository;

	/**
	 * Fee payment repository instance.
	 *
	 * @var FeePaymentRepository
	 */
	private $payment_repository;

	/**
	 * Fee audit log repository instance.
	 *
	 * @var FeeAuditLogRepository
	 */
	private $audit_log_repository;

	/**
	 * Fee payment transaction repository instance.
	 *
	 * @var FeePaymentTransactionRepository
	 */
	private $transaction_repository;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->fee_repository         = new FeeRepository();
		$this->payment_repository     = new FeePaymentRepository();
		$this->audit_log_repository   = new FeeAuditLogRepository();
		$this->transaction_repository = new FeePaymentTransactionRepository();
	}

	/**
	 * Register REST API routes.
	 */
	public function register_routes() {
		// GET /fees, POST /fees.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => 'is_user_logged_in',
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => array(
						'budget_id' => $this->get_budget_id_arg(),
					),
				),
			)
		);

		// GET /fees/{id}, PUT /fees/{id}, DELETE /fees/{id}.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => 'is_user_logged_in',
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'budget_id' => $this->get_budget_id_arg(),
					),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_item' ),
					'permission_callback' => array( $this, 'delete_item_permissions_check' ),
				),
			)
		);

		// GET /fees/{id}/payments, POST /fees/{id}/payments.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/payments',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_payments' ),
					'permission_callback' => 'is_user_logged_in',
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'add_payment' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
				),
			)
		);

		// PUT /fees/{id}/payments/{pid}/amount.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/payments/(?P<pid>\d+)/amount',
			array(
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'adjust_payment_amount' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
				),
			)
		);

		// POST /fees/{id}/payments/{pid}/mark-paid.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/payments/(?P<pid>\d+)/mark-paid',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'mark_payment_paid' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
				),
			)
		);

		// POST /fees/{id}/payments/{pid}/cancel.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/payments/(?P<pid>\d+)/cancel',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'cancel_payment' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
				),
			)
		);

		// GET /fees/{id}/payments/{pid}/audit-log.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/payments/(?P<pid>\d+)/audit-log',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_payment_audit_log' ),
					'permission_callback' => 'is_user_logged_in',
				),
			)
		);

		// GET /fees/{id}/audit-log.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/audit-log',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_fee_audit_log' ),
					'permission_callback' => 'is_user_logged_in',
				),
			)
		);

		// POST /fees/{id}/send-reminders.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/send-reminders',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'send_reminders' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
				),
			)
		);

		// POST /fees/{id}/payments/{pid}/send-reminder.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/payments/(?P<pid>\d+)/send-reminder',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'send_payment_reminder' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
				),
			)
		);

		// GET /fees/{id}/payments/{pid}/payment-url.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/payments/(?P<pid>\d+)/payment-url',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_payment_url' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
				),
			)
		);

		// GET /fees/{id}/payments/{pid}/transactions.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/payments/(?P<pid>\d+)/transactions',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_payment_transactions' ),
					'permission_callback' => 'is_user_logged_in',
				),
			)
		);
	}

	/**
	 * Schema of the optional budget a fee is linked to.
	 *
	 * No default on purpose: an update has to tell a request that leaves
	 * budget_id out from one that sends null.
	 *
	 * @return array Argument definition.
	 */
	private function get_budget_id_arg() {
		return array(
			'description'       => __( 'Fair Finance budget the fee is linked to, or null for none.', 'fair-audience-experimental' ),
			'type'              => array( 'integer', 'null' ),
			'validate_callback' => array( $this, 'validate_budget_id' ),
			'sanitize_callback' => static function ( $value ) {
				return null === $value ? null : absint( $value );
			},
		);
	}

	/**
	 * Refuse an archived budget as a new choice for a fee.
	 *
	 * A fee already linked to it keeps the link. Without Fair Finance, or with
	 * a release that has no archiving, there is nothing to check.
	 *
	 * @param int|null $budget_id Requested budget.
	 * @return WP_Error|null
	 */
	private function archived_budget_error( $budget_id ) {
		if ( ! $budget_id || ! class_exists( '\FairFinance\Models\Budget' ) ) {
			return null;
		}

		$budget = \FairFinance\Models\Budget::get_by_id( (int) $budget_id );
		if ( ! $budget || ( $budget->is_active ?? true ) ) {
			return null;
		}

		return new WP_Error(
			'rest_budget_archived',
			sprintf(
				/* translators: %s: budget name */
				__( 'The budget “%s” is archived. Reactivate it in Fair Finance or choose an active budget.', 'fair-audience-experimental' ),
				$budget->name
			),
			array( 'status' => 409 )
		);
	}

	/**
	 * Whether a budget_id is null or a positive integer ID.
	 *
	 * @param mixed $value Submitted value.
	 * @return bool True when valid.
	 */
	public function validate_budget_id( $value ) {
		if ( null === $value ) {
			return true;
		}

		if ( is_int( $value ) ) {
			return $value > 0;
		}

		return is_string( $value ) && ctype_digit( $value ) && (int) $value > 0;
	}

	/**
	 * Get all fees.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response Response object.
	 */
	public function get_items( $request ) {
		$orderby = $request->get_param( 'orderby' ) ?? 'created_at';
		$order   = $request->get_param( 'order' ) ?? 'DESC';

		$fees  = $this->fee_repository->get_all_with_summary( $orderby, $order );
		$total = count( $fees );

		$response = rest_ensure_response( $fees );
		$response->header( 'X-WP-Total', $total );

		return $response;
	}

	/**
	 * Get single fee.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_item( $request ) {
		$id   = $request->get_param( 'id' );
		$data = $this->fee_repository->get_by_id_with_group( $id );

		if ( ! $data ) {
			return new WP_Error(
				'fee_not_found',
				__( 'Fee not found.', 'fair-audience-experimental' ),
				array( 'status' => 404 )
			);
		}

		return rest_ensure_response( $data );
	}

	/**
	 * Create fee.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function create_item( $request ) {
		$name     = $request->get_param( 'name' );
		$group_id = $request->get_param( 'group_id' );
		$amount   = $request->get_param( 'amount' );

		if ( empty( $name ) ) {
			return new WP_Error(
				'missing_name',
				__( 'Fee name is required.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		if ( empty( $group_id ) ) {
			return new WP_Error(
				'missing_group',
				__( 'Group is required.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		if ( ! is_numeric( $amount ) || $amount <= 0 ) {
			return new WP_Error(
				'invalid_amount',
				__( 'Amount must be a positive number.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		$budget_id    = $request->get_param( 'budget_id' );
		$budget_error = $this->archived_budget_error( $budget_id );
		if ( $budget_error ) {
			return $budget_error;
		}

		$fee = new Fee();
		$fee->populate(
			array(
				'name'        => $name,
				'description' => $request->get_param( 'description' ) ?? '',
				'group_id'    => $group_id,
				'amount'      => $amount,
				'currency'    => $request->get_param( 'currency' ) ?? Money::site_currency(),
				'budget_id'   => $budget_id,
				'due_date'    => $request->get_param( 'due_date' ) ?? '',
				'status'      => $request->get_param( 'status' ) ?? 'active',
				'created_by'  => get_current_user_id(),
			)
		);

		if ( ! $fee->save() ) {
			return new WP_Error(
				'creation_failed',
				__( 'Failed to create fee.', 'fair-audience-experimental' ),
				array( 'status' => 500 )
			);
		}

		// Generate fee_payment records for all group members.
		$created = $this->payment_repository->create_payments_for_group( $fee->id, $group_id, $amount );

		return rest_ensure_response(
			array(
				'id'               => $fee->id,
				'payments_created' => $created,
				'message'          => __( 'Fee created successfully.', 'fair-audience-experimental' ),
			)
		);
	}

	/**
	 * Update fee.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function update_item( $request ) {
		$id  = $request->get_param( 'id' );
		$fee = $this->fee_repository->get_by_id( $id );

		if ( ! $fee ) {
			return new WP_Error(
				'fee_not_found',
				__( 'Fee not found.', 'fair-audience-experimental' ),
				array( 'status' => 404 )
			);
		}

		// A request that leaves budget_id out keeps the link; null clears it.
		$budget_id = $request->has_param( 'budget_id' ) ? $request->get_param( 'budget_id' ) : $fee->budget_id;

		$budget_error = (int) $budget_id !== (int) $fee->budget_id ? $this->archived_budget_error( $budget_id ) : null;
		if ( $budget_error ) {
			return $budget_error;
		}

		$fee->populate(
			array(
				'id'          => $fee->id,
				'name'        => $request->get_param( 'name' ) ?? $fee->name,
				'description' => $request->get_param( 'description' ) ?? $fee->description,
				'group_id'    => $fee->group_id,
				'amount'      => $fee->amount,
				'currency'    => $fee->currency,
				'budget_id'   => $budget_id,
				'due_date'    => $request->get_param( 'due_date' ) ?? $fee->due_date,
				'status'      => $request->get_param( 'status' ) ?? $fee->status,
				'created_by'  => $fee->created_by,
			)
		);

		if ( ! $fee->save() ) {
			return new WP_Error(
				'update_failed',
				__( 'Failed to update fee.', 'fair-audience-experimental' ),
				array( 'status' => 500 )
			);
		}

		return rest_ensure_response(
			array(
				'id'      => $fee->id,
				'message' => __( 'Fee updated successfully.', 'fair-audience-experimental' ),
			)
		);
	}

	/**
	 * Delete fee.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function delete_item( $request ) {
		$id  = $request->get_param( 'id' );
		$fee = $this->fee_repository->get_by_id( $id );

		if ( ! $fee ) {
			return new WP_Error(
				'fee_not_found',
				__( 'Fee not found.', 'fair-audience-experimental' ),
				array( 'status' => 404 )
			);
		}

		if ( ! $fee->delete() ) {
			return new WP_Error(
				'deletion_failed',
				__( 'Failed to delete fee.', 'fair-audience-experimental' ),
				array( 'status' => 500 )
			);
		}

		return rest_ensure_response(
			array(
				'message' => __( 'Fee deleted successfully.', 'fair-audience-experimental' ),
			)
		);
	}

	/**
	 * Get payments for a fee.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_payments( $request ) {
		$fee_id = $request->get_param( 'id' );
		$fee    = $this->fee_repository->get_by_id( $fee_id );

		if ( ! $fee ) {
			return new WP_Error(
				'fee_not_found',
				__( 'Fee not found.', 'fair-audience-experimental' ),
				array( 'status' => 404 )
			);
		}

		$payments = $this->payment_repository->get_by_fee_with_participant_details( $fee_id );

		return rest_ensure_response( $payments );
	}

	/**
	 * Add a participant to a fee (manual addition).
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function add_payment( $request ) {
		$fee_id = $request->get_param( 'id' );
		$fee    = $this->fee_repository->get_by_id( $fee_id );

		if ( ! $fee ) {
			return new WP_Error(
				'fee_not_found',
				__( 'Fee not found.', 'fair-audience-experimental' ),
				array( 'status' => 404 )
			);
		}

		$participant_id = (int) $request->get_param( 'participant_id' );
		if ( $participant_id <= 0 ) {
			return new WP_Error(
				'missing_participant',
				__( 'Participant is required.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		$amount_param = $request->get_param( 'amount' );
		$amount       = null !== $amount_param && '' !== $amount_param ? (float) $amount_param : (float) $fee->amount;

		if ( ! is_numeric( $amount ) || $amount < 0 ) {
			return new WP_Error(
				'invalid_amount',
				__( 'Amount must be a non-negative number.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		// Verify the participant is a member of the fee's group.
		global $wpdb;
		$group_participants_table = $wpdb->prefix . 'fair_audience_group_participants';
		$is_member                = (int) $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i WHERE group_id = %d AND participant_id = %d',
				$group_participants_table,
				$fee->group_id,
				$participant_id
			)
		);

		if ( ! $is_member ) {
			return new WP_Error(
				'not_in_group',
				__( 'Participant is not a member of this fee\'s group.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		// Skip if payment already exists for this participant.
		$existing = $this->payment_repository->get_by_fee_and_participant( $fee_id, $participant_id );
		if ( $existing ) {
			return new WP_Error(
				'payment_exists',
				__( 'This participant already has a payment for this fee.', 'fair-audience-experimental' ),
				array( 'status' => 409 )
			);
		}

		$payment = new \FairAudienceExperimental\Models\FeePayment();
		$payment->populate(
			array(
				'fee_id'         => (int) $fee_id,
				'participant_id' => $participant_id,
				'amount'         => $amount,
				'status'         => 'pending',
			)
		);

		if ( ! $payment->save() ) {
			return new WP_Error(
				'creation_failed',
				__( 'Failed to add participant to fee.', 'fair-audience-experimental' ),
				array( 'status' => 500 )
			);
		}

		$this->audit_log_repository->log_action(
			$payment->id,
			'payment_added',
			null,
			$amount,
			__( 'Participant added manually.', 'fair-audience-experimental' )
		);

		return rest_ensure_response(
			array(
				'id'      => $payment->id,
				'message' => __( 'Participant added to fee.', 'fair-audience-experimental' ),
			)
		);
	}

	/**
	 * Adjust payment amount.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function adjust_payment_amount( $request ) {
		$payment = $this->get_validated_payment( $request );
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		$new_amount = $request->get_param( 'amount' );
		$comment    = $request->get_param( 'comment' );

		if ( ! is_numeric( $new_amount ) || $new_amount < 0 ) {
			return new WP_Error(
				'invalid_amount',
				__( 'Amount must be a non-negative number.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		if ( empty( $comment ) ) {
			return new WP_Error(
				'missing_comment',
				__( 'A reason for the adjustment is required.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		$old_amount      = $payment->amount;
		$payment->amount = $new_amount;

		if ( ! $payment->save() ) {
			return new WP_Error(
				'update_failed',
				__( 'Failed to update payment amount.', 'fair-audience-experimental' ),
				array( 'status' => 500 )
			);
		}

		// Log the adjustment.
		$this->audit_log_repository->log_action(
			$payment->id,
			'amount_adjusted',
			$old_amount,
			$new_amount,
			$comment
		);

		return rest_ensure_response(
			array(
				'message' => __( 'Payment amount adjusted successfully.', 'fair-audience-experimental' ),
			)
		);
	}

	/**
	 * Mark payment as paid.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function mark_payment_paid( $request ) {
		$payment = $this->get_validated_payment( $request );
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		$old_status       = $payment->status;
		$payment->status  = 'paid';
		$payment->paid_at = current_time( 'mysql' );

		if ( ! $payment->save() ) {
			return new WP_Error(
				'update_failed',
				__( 'Failed to mark payment as paid.', 'fair-audience-experimental' ),
				array( 'status' => 500 )
			);
		}

		// Log the action.
		$this->audit_log_repository->log_action(
			$payment->id,
			'marked_paid',
			$old_status,
			'paid'
		);

		return rest_ensure_response(
			array(
				'message' => __( 'Payment marked as paid.', 'fair-audience-experimental' ),
			)
		);
	}

	/**
	 * Cancel payment.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function cancel_payment( $request ) {
		$payment = $this->get_validated_payment( $request );
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		$old_status      = $payment->status;
		$payment->status = 'canceled';

		if ( ! $payment->save() ) {
			return new WP_Error(
				'update_failed',
				__( 'Failed to cancel payment.', 'fair-audience-experimental' ),
				array( 'status' => 500 )
			);
		}

		// Log the action.
		$this->audit_log_repository->log_action(
			$payment->id,
			'marked_canceled',
			$old_status,
			'canceled'
		);

		return rest_ensure_response(
			array(
				'message' => __( 'Payment canceled.', 'fair-audience-experimental' ),
			)
		);
	}

	/**
	 * Get audit log for a specific payment.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_payment_audit_log( $request ) {
		$payment = $this->get_validated_payment( $request );
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		$entries = $this->audit_log_repository->get_by_fee_payment_id( $payment->id );

		return rest_ensure_response( $entries );
	}

	/**
	 * Get audit log for entire fee.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_fee_audit_log( $request ) {
		$fee_id = $request->get_param( 'id' );
		$fee    = $this->fee_repository->get_by_id( $fee_id );

		if ( ! $fee ) {
			return new WP_Error(
				'fee_not_found',
				__( 'Fee not found.', 'fair-audience-experimental' ),
				array( 'status' => 404 )
			);
		}

		$entries = $this->audit_log_repository->get_by_fee_id( $fee_id );

		return rest_ensure_response( $entries );
	}

	/**
	 * Send reminders for pending payments.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function send_reminders( $request ) {
		$fee_id = $request->get_param( 'id' );
		$fee    = $this->fee_repository->get_by_id( $fee_id );

		if ( ! $fee ) {
			return new WP_Error(
				'fee_not_found',
				__( 'Fee not found.', 'fair-audience-experimental' ),
				array( 'status' => 404 )
			);
		}

		$email_service = new EmailService();
		$results       = $email_service->send_bulk_fee_reminders( $fee_id );

		return rest_ensure_response( $results );
	}

	/**
	 * Send a payment reminder to the member of a single pending payment.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function send_payment_reminder( $request ) {
		// Loaded fresh for this request, so a payment settled or canceled since
		// the page was rendered is rejected here.
		$payment = $this->get_validated_payment( $request );
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		if ( 'pending' !== $payment->status ) {
			return new WP_Error(
				'payment_not_pending',
				__( 'This payment is no longer pending, so no reminder was sent.', 'fair-audience-experimental' ),
				array( 'status' => 409 )
			);
		}

		$participant_repository = new ParticipantRepository();
		$participant            = $participant_repository->get_by_id( $payment->participant_id );
		if ( ! $participant ) {
			return new WP_Error(
				'participant_not_found',
				__( 'The member for this payment no longer exists, so no reminder was sent.', 'fair-audience-experimental' ),
				array( 'status' => 404 )
			);
		}

		if ( empty( $participant->email ) || ! is_email( $participant->email ) ) {
			return new WP_Error(
				'invalid_recipient_email',
				__( 'This member has no valid email address, so no reminder was sent.', 'fair-audience-experimental' ),
				array( 'status' => 400 )
			);
		}

		$fee           = $this->fee_repository->get_by_id( $payment->fee_id );
		$email_service = new EmailService();

		if ( ! $email_service->send_fee_reminder( $participant, $fee, $payment ) ) {
			return new WP_Error(
				'reminder_send_failed',
				__( 'The reminder email could not be sent.', 'fair-audience-experimental' ),
				array( 'status' => 500 )
			);
		}

		$sent_at  = current_time( 'mysql' );
		$recorded = $this->payment_repository->mark_reminder_sent( $payment->id, $sent_at );
		$logged   = $this->audit_log_repository->log_action( $payment->id, 'reminder_sent' );

		// The email is already out, so a recording failure is not an error the
		// organizer should answer by sending again.
		if ( ! $recorded || ! $logged ) {
			return rest_ensure_response(
				array(
					'sent'             => true,
					'recorded'         => false,
					'email'            => $participant->email,
					'reminder_sent_at' => $recorded ? $sent_at : null,
					'message'          => __( 'The reminder was sent, but it could not be recorded on the payment. Do not send it again.', 'fair-audience-experimental' ),
				)
			);
		}

		return rest_ensure_response(
			array(
				'sent'             => true,
				'recorded'         => true,
				'email'            => $participant->email,
				'reminder_sent_at' => $sent_at,
				'message'          => __( 'Payment reminder sent.', 'fair-audience-experimental' ),
			)
		);
	}

	/**
	 * Get payment URL for a fee payment.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_payment_url( $request ) {
		$payment = $this->get_validated_payment( $request );
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		$url = FeePaymentToken::get_url( $payment->id );

		return rest_ensure_response(
			array(
				'url' => $url,
			)
		);
	}

	/**
	 * Get all transaction attempts for a fee payment.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_payment_transactions( $request ) {
		$payment = $this->get_validated_payment( $request );
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		$transactions = $this->transaction_repository->get_by_fee_payment_id( $payment->id );

		return rest_ensure_response( $transactions );
	}

	/**
	 * Validate and return a fee payment from request params.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return \FairAudienceExperimental\Models\FeePayment|WP_Error Payment or error.
	 */
	private function get_validated_payment( $request ) {
		$fee_id     = $request->get_param( 'id' );
		$payment_id = $request->get_param( 'pid' );

		$fee = $this->fee_repository->get_by_id( $fee_id );
		if ( ! $fee ) {
			return new WP_Error(
				'fee_not_found',
				__( 'Fee not found.', 'fair-audience-experimental' ),
				array( 'status' => 404 )
			);
		}

		$payment = $this->payment_repository->get_by_id( $payment_id );
		if ( ! $payment || $payment->fee_id !== (int) $fee_id ) {
			return new WP_Error(
				'payment_not_found',
				__( 'Payment not found.', 'fair-audience-experimental' ),
				array( 'status' => 404 )
			);
		}

		return $payment;
	}

	/**
	 * Check permissions for creating.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return bool True if user has permission.
	 */
	public function create_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Check permissions for updating.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return bool True if user has permission.
	 */
	public function update_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Check permissions for deleting.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return bool True if user has permission.
	 */
	public function delete_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}
}
