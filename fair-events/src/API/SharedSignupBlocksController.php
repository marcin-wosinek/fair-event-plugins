<?php
/**
 * REST API Controller for site-wide Event Signup blocks
 *
 * @package FairEvents
 */

namespace FairEvents\API;

defined( 'WPINC' ) || die;

use FairEvents\Services\SharedSignupBlocks;
use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

/**
 * Reads and saves the blocks shown in every Event Signup form on this site
 * (#2577), for administrators.
 */
class SharedSignupBlocksController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Route base
	 *
	 * @var string
	 */
	protected $rest_base = 'shared-signup-blocks';

	/**
	 * Register the routes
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
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'content' => array(
							'description' => __( 'Serialized block markup; an empty string removes every shared block.', 'fair-events' ),
							'type'        => 'string',
							'required'    => true,
						),
					),
				),
			)
		);
	}

	/**
	 * Only administrators read the configuration.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function get_item_permissions_check( $request ) {
		return $this->require_manage_options();
	}

	/**
	 * Only administrators change the configuration.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function update_item_permissions_check( $request ) {
		return $this->require_manage_options();
	}

	/**
	 * Return the saved shared blocks.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_item( $request ) {
		return $this->response( SharedSignupBlocks::get_content() );
	}

	/**
	 * Validate and save the shared blocks.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_item( $request ) {
		$saved = SharedSignupBlocks::save( $request->get_param( 'content' ) );
		if ( is_wp_error( $saved ) ) {
			return $saved;
		}
		return $this->response( $saved );
	}

	/**
	 * Response body shared by both routes.
	 *
	 * @param string $content Stored markup.
	 * @return WP_REST_Response
	 */
	private function response( $content ) {
		return new WP_REST_Response(
			array(
				'content'             => $content,
				'questions_available' => SharedSignupBlocks::questions_available(),
			),
			200
		);
	}

	/**
	 * Require the manage_options capability.
	 *
	 * @return true|WP_Error
	 */
	private function require_manage_options() {
		if ( current_user_can( 'manage_options' ) ) {
			return true;
		}
		return new WP_Error(
			'rest_forbidden',
			__( 'Sorry, you are not allowed to manage shared signup blocks.', 'fair-events' ),
			array( 'status' => rest_authorization_required_code() )
		);
	}
}
