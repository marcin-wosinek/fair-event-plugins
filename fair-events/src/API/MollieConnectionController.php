<?php
/**
 * Mollie connection REST API
 *
 * @package FairEvents
 */

namespace FairEvents\API;

use FairEvents\Mollie\Authorization;
use FairEvents\Mollie\Connection;
use FairEvents\Mollie\Grant;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * `/fair-events/v1/mollie-connection` (#2741): the stored connection for
 * Settings → Payments, and, only while Fair Events owns the connection,
 * starting and completing an authorization, choosing test or live mode,
 * and reading the profile back.
 *
 * With Fair Payments Connector active, the write routes are not
 * registered: a return from an authorization started before the Connector
 * was activated finds no route and changes nothing.
 */
class MollieConnectionController extends WP_REST_Controller {

	/**
	 * Namespace for REST routes.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Base for REST routes.
	 *
	 * @var string
	 */
	protected $rest_base = 'mollie-connection';

	/**
	 * Register routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_status' ),
					'permission_callback' => array( $this, 'permissions_check' ),
				),
			)
		);

		if ( ! Connection::owns_connection() ) {
			return;
		}

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/authorize',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'start_authorization' ),
					'permission_callback' => array( $this, 'permissions_check' ),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/complete',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'complete_authorization' ),
					'permission_callback' => array( $this, 'permissions_check' ),
					'args'                => array(
						'state'   => array(
							'type'     => 'string',
							'required' => true,
						),
						'handoff' => array(
							'type'    => 'string',
							'default' => '',
						),
						'error'   => array(
							'type'    => 'string',
							'default' => '',
						),
					),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/mode',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'set_mode' ),
					'permission_callback' => array( $this, 'permissions_check' ),
					'args'                => array(
						'mode' => array(
							'type'     => 'string',
							'enum'     => array( 'test', 'live' ),
							'required' => true,
						),
					),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/check',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'check_connection' ),
					'permission_callback' => array( $this, 'permissions_check' ),
				),
			)
		);
	}

	/**
	 * Only administrators see or change the payment connection.
	 *
	 * @return true|WP_Error
	 */
	public function permissions_check() {
		if ( current_user_can( 'manage_options' ) ) {
			return true;
		}

		return new WP_Error(
			'rest_forbidden',
			__( 'You do not have permission to manage the Mollie connection.', 'fair-events' ),
			array( 'status' => is_user_logged_in() ? 403 : 401 )
		);
	}

	/**
	 * The stored connection. Makes no provider or refresh call.
	 *
	 * @return WP_REST_Response
	 */
	public function get_status() {
		return $this->no_store( Connection::status() );
	}

	/**
	 * Start an authorization for the current administrator.
	 *
	 * @return WP_REST_Response|WP_Error
	 */
	public function start_authorization() {
		$url = Authorization::start( get_current_user_id() );
		if ( is_wp_error( $url ) ) {
			return $url;
		}

		return $this->no_store( array( 'authorize_url' => $url ) );
	}

	/**
	 * Complete the current administrator's authorization.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public function complete_authorization( $request ) {
		$result = Authorization::complete(
			get_current_user_id(),
			(string) $request['state'],
			(string) $request['handoff'],
			sanitize_key( (string) $request['error'] )
		);
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		return $this->no_store( Connection::status() );
	}

	/**
	 * Set the payment mode the organizer chose. Kept separate from the
	 * authorization: connecting never changes it (#2741).
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response
	 */
	public function set_mode( $request ) {
		Grant::set_mode( (string) $request['mode'] );

		return $this->no_store( Connection::status() );
	}

	/**
	 * Read the connected profile back from Mollie.
	 *
	 * @return WP_REST_Response|WP_Error
	 */
	public function check_connection() {
		$result = Connection::check();
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		return $this->no_store( $result );
	}

	/**
	 * A response browsers and proxies must not keep.
	 *
	 * @param array $data Response data.
	 * @return WP_REST_Response
	 */
	private function no_store( array $data ) {
		$response = new WP_REST_Response( $data );
		$response->header( 'Cache-Control', 'no-store' );

		return $response;
	}
}
