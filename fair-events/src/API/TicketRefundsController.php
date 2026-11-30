<?php
/**
 * Ticket refunds REST API.
 *
 * @package FairEvents
 */

namespace FairEvents\API;

use FairEvents\Services\TicketRefunds;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Organizer-initiated refunds of one ticket (#2469), behind the same
 * authorization as the rest of Manage Event's purchase management
 * (GetTicketsController::admin_permissions_check(): `manage_options`).
 *
 * - GET  /fair-events/v1/tickets/{id}/refund: what a refund would do, or why
 *   the ticket can't be refunded, and its latest refund.
 * - POST /fair-events/v1/tickets/{id}/refund: refund it. Answers with the
 *   refund as recorded and as Mollie answered: `pending` and `uncertain`
 *   ones hold the ticket's admission until their outcome is known.
 * - POST /fair-events/v1/ticket-refunds/{id}/refresh: check a refund's
 *   outcome with Mollie now.
 */
class TicketRefundsController extends WP_REST_Controller {

	/**
	 * Route namespace.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Register routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		$id = array(
			'id' => array(
				'type'              => 'integer',
				'required'          => true,
				'minimum'           => 1,
				'sanitize_callback' => 'absint',
			),
		);

		register_rest_route(
			$this->namespace,
			'/tickets/(?P<id>\d+)/refund',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'permissions_check' ),
					'args'                => $id,
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'permissions_check' ),
					'args'                => $id,
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/ticket-refunds/(?P<id>\d+)/refresh',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'refresh_item' ),
					'permission_callback' => array( $this, 'permissions_check' ),
					'args'                => $id,
				),
			)
		);
	}

	/**
	 * Only administrators manage purchases and their refunds.
	 *
	 * @return true|WP_Error
	 */
	public function permissions_check() {
		if ( current_user_can( 'manage_options' ) ) {
			return true;
		}

		return new WP_Error(
			'rest_forbidden',
			__( 'You do not have permission to refund tickets.', 'fair-events' ),
			array( 'status' => is_user_logged_in() ? 403 : 401 )
		);
	}

	/**
	 * What refunding the ticket would do.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return \WP_REST_Response|WP_Error
	 */
	public function get_item( $request ) {
		$preview = TicketRefunds::preview( (int) $request['id'] );

		return is_wp_error( $preview ) ? $preview : rest_ensure_response( $preview );
	}

	/**
	 * Refund the ticket.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return \WP_REST_Response|WP_Error
	 */
	public function create_item( $request ) {
		$refund = TicketRefunds::request( (int) $request['id'], get_current_user_id() );
		if ( is_wp_error( $refund ) ) {
			return $refund;
		}

		$response = rest_ensure_response( $refund );
		$response->set_status( 201 );

		return $response;
	}

	/**
	 * Check a refund's outcome now.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return \WP_REST_Response|WP_Error
	 */
	public function refresh_item( $request ) {
		$refund = TicketRefunds::refresh( (int) $request['id'] );

		return is_wp_error( $refund ) ? $refund : rest_ensure_response( $refund );
	}
}
