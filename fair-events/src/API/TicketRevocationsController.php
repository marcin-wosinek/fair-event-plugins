<?php
/**
 * Ticket revocations REST API.
 *
 * @package FairEvents
 */

namespace FairEvents\API;

use FairEvents\Services\TicketRevocation;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * An organizer's explicit end of one ticket's admission, or of one of its
 * sessions (#2929), behind the same authorization as refunds
 * (`manage_options`). Neither refunds anything.
 *
 * - POST /fair-events/v1/tickets/{id}/revoke
 * - POST /fair-events/v1/ticket-sessions/{id}/revoke: {id} is the
 *   reservation's own ID.
 *
 * Both answer with the resulting `status` and whether this request `changed`
 * it. Repeating one succeeds.
 */
class TicketRevocationsController extends WP_REST_Controller {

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
		$callbacks = array(
			'/tickets/(?P<id>\d+)/revoke'         => 'revoke_ticket',
			'/ticket-sessions/(?P<id>\d+)/revoke' => 'revoke_session',
		);
		foreach ( $callbacks as $route => $callback ) {
			register_rest_route(
				$this->namespace,
				$route,
				array(
					array(
						'methods'             => WP_REST_Server::CREATABLE,
						'callback'            => array( $this, $callback ),
						'permission_callback' => array( $this, 'permissions_check' ),
						'args'                => array(
							'id' => array(
								'type'              => 'integer',
								'required'          => true,
								'minimum'           => 1,
								'sanitize_callback' => 'absint',
							),
						),
					),
				)
			);
		}
	}

	/**
	 * Only administrators manage purchases and their tickets.
	 *
	 * @return true|WP_Error
	 */
	public function permissions_check() {
		if ( current_user_can( 'manage_options' ) ) {
			return true;
		}

		return new WP_Error(
			'rest_forbidden',
			__( 'You do not have permission to cancel tickets.', 'fair-events' ),
			array( 'status' => is_user_logged_in() ? 403 : 401 )
		);
	}

	/**
	 * Revoke a ticket.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return \WP_REST_Response|WP_Error
	 */
	public function revoke_ticket( $request ) {
		return rest_ensure_response( TicketRevocation::revoke_ticket( (int) $request['id'] ) );
	}

	/**
	 * Revoke one session of a ticket.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return \WP_REST_Response|WP_Error
	 */
	public function revoke_session( $request ) {
		return rest_ensure_response( TicketRevocation::revoke_session( (int) $request['id'] ) );
	}
}
