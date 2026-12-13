<?php
/**
 * REST API Controller for default closed-sales patterns
 *
 * @package FairEvents
 */

namespace FairEvents\API;

defined( 'WPINC' ) || die;

use FairEvents\Services\ClosedSalesPatternDefaults;
use FairEvents\Services\SharedSignupBlocks;
use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

/**
 * Reads and saves, for administrators, the synced patterns Event Signup
 * blocks show by default once online sales have closed (#2672): one
 * site-wide default and one per configured Polylang language. Each write
 * changes one scope only.
 */
class ClosedSalesPatternsController extends WP_REST_Controller {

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
	protected $rest_base = 'closed-sales-patterns';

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
			)
		);

		// The site-wide default. PUT saves a pattern; DELETE leaves blocks
		// without another choice on the standard notice.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/site',
			array(
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_site' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => $this->pattern_args(),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_site' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
				),
			)
		);

		// One configured Polylang language's default. DELETE makes the
		// language use the site-wide default again.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/languages/(?P<language>[a-z0-9_-]+)',
			array(
				'args' => array(
					'language' => array(
						'description' => __( 'Polylang language slug.', 'fair-events' ),
						'type'        => 'string',
					),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_language' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => $this->pattern_args(),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_language' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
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
	 * Return the site-wide default and every configured language's default.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_item( $request ) {
		return $this->response();
	}

	/**
	 * Save the site-wide default.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_site( $request ) {
		$pattern_id = $this->selectable_pattern( $request );
		if ( is_wp_error( $pattern_id ) ) {
			return $pattern_id;
		}
		return $this->result( ClosedSalesPatternDefaults::save_site( $pattern_id ) );
	}

	/**
	 * Clear the site-wide default.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function delete_site( $request ) {
		return $this->result( ClosedSalesPatternDefaults::clear_site() );
	}

	/**
	 * Save one language's default.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_language( $request ) {
		$language = $this->configured_language( $request );
		if ( is_wp_error( $language ) ) {
			return $language;
		}
		$pattern_id = $this->selectable_pattern( $request );
		if ( is_wp_error( $pattern_id ) ) {
			return $pattern_id;
		}
		return $this->result( ClosedSalesPatternDefaults::save_language( $language, $pattern_id ) );
	}

	/**
	 * Clear one language's default.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function delete_language( $request ) {
		$language = $this->configured_language( $request );
		if ( is_wp_error( $language ) ) {
			return $language;
		}
		return $this->result( ClosedSalesPatternDefaults::clear_language( $language ) );
	}

	/**
	 * Arguments of the write routes.
	 *
	 * @return array
	 */
	private function pattern_args() {
		return array(
			'pattern_id' => array(
				'description'       => __( 'ID of a published, synced pattern.', 'fair-events' ),
				'type'              => 'integer',
				'minimum'           => 1,
				'required'          => true,
				'validate_callback' => 'rest_validate_request_arg',
				'sanitize_callback' => 'absint',
			),
		);
	}

	/**
	 * The full configuration after a write, or the write's error.
	 *
	 * @param true|WP_Error $written Outcome of the write.
	 * @return WP_REST_Response|WP_Error
	 */
	private function result( $written ) {
		return is_wp_error( $written ) ? $written : $this->response();
	}

	/**
	 * Response body: the site-wide default and each configured language with
	 * its own default (0 when it uses the site-wide one).
	 *
	 * @return WP_REST_Response
	 */
	private function response() {
		$languages = array();
		foreach ( SharedSignupBlocks::languages() as $language ) {
			$languages[] = array(
				'slug'       => $language['slug'],
				'name'       => $language['name'],
				'pattern_id' => ClosedSalesPatternDefaults::get_language( $language['slug'] ),
			);
		}

		return new WP_REST_Response(
			array(
				'pattern_id' => ClosedSalesPatternDefaults::get_site(),
				'languages'  => $languages,
			),
			200
		);
	}

	/**
	 * The requested pattern, when it may be chosen.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return int|WP_Error
	 */
	private function selectable_pattern( $request ) {
		$pattern_id = absint( $request->get_param( 'pattern_id' ) );
		if ( ClosedSalesPatternDefaults::is_selectable( $pattern_id ) ) {
			return $pattern_id;
		}
		return new WP_Error(
			'rest_closed_sales_pattern_invalid',
			__( 'Choose a published synced pattern without a password.', 'fair-events' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * The request's language, when Polylang configures it.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return string|WP_Error
	 */
	private function configured_language( $request ) {
		$language = (string) $request->get_param( 'language' );
		if ( SharedSignupBlocks::is_configured_language( $language ) ) {
			return $language;
		}
		return new WP_Error(
			'rest_closed_sales_language_not_found',
			__( 'This language is not configured in Polylang.', 'fair-events' ),
			array( 'status' => 404 )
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
			__( 'Sorry, you are not allowed to manage closed sales patterns.', 'fair-events' ),
			array( 'status' => rest_authorization_required_code() )
		);
	}
}
