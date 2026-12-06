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
 * (#2577), and each Polylang language's own variant of them (#2635), for
 * administrators.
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

		// One configured Polylang language's variant (#2635). PUT saves it
		// (an empty string keeps the language without shared blocks);
		// DELETE removes it, so the language uses the site-wide blocks.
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
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_language' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_language' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'content' => array(
							'description' => __( 'Serialized block markup; an empty string leaves this language without shared blocks.', 'fair-events' ),
							'type'        => 'string',
							'required'    => true,
						),
					),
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
	 * Return one language's variant.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_language( $request ) {
		$language = $this->configured_language( $request );
		if ( is_wp_error( $language ) ) {
			return $language;
		}
		return $this->language_response( $language );
	}

	/**
	 * Validate and save one language's variant.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_language( $request ) {
		$language = $this->configured_language( $request );
		if ( is_wp_error( $language ) ) {
			return $language;
		}
		$saved = SharedSignupBlocks::save_language( $language, $request->get_param( 'content' ) );
		if ( is_wp_error( $saved ) ) {
			return $saved;
		}
		return $this->language_response( $language );
	}

	/**
	 * Remove one language's variant: it uses the site-wide blocks again.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function delete_language( $request ) {
		$language = $this->configured_language( $request );
		if ( is_wp_error( $language ) ) {
			return $language;
		}
		$cleared = SharedSignupBlocks::clear_language( $language );
		if ( is_wp_error( $cleared ) ) {
			return $cleared;
		}
		return $this->language_response( $language );
	}

	/**
	 * Response body of the site-wide routes: the site-wide blocks, and every
	 * configured language with its variant (null when it has none).
	 *
	 * @param string $content Stored markup.
	 * @return WP_REST_Response
	 */
	private function response( $content ) {
		$languages = array();
		foreach ( SharedSignupBlocks::languages() as $language ) {
			$languages[] = $this->language_data( $language );
		}

		return new WP_REST_Response(
			array(
				'content'             => $content,
				'questions_available' => SharedSignupBlocks::questions_available(),
				'languages'           => $languages,
			),
			200
		);
	}

	/**
	 * Response body of the language routes.
	 *
	 * @param string $slug Configured language slug.
	 * @return WP_REST_Response
	 */
	private function language_response( $slug ) {
		$data = array();
		foreach ( SharedSignupBlocks::languages() as $language ) {
			if ( $language['slug'] === $slug ) {
				$data = $this->language_data( $language );
			}
		}
		$data['questions_available'] = SharedSignupBlocks::questions_available();
		return new WP_REST_Response( $data, 200 );
	}

	/**
	 * One language as the API describes it.
	 *
	 * @param array{slug: string, name: string} $language Configured language.
	 * @return array{slug: string, name: string, content: string|null}
	 */
	private function language_data( array $language ) {
		return array(
			'slug'    => $language['slug'],
			'name'    => $language['name'],
			// Null: no variant, the site-wide blocks apply. '': a saved
			// variant without shared blocks.
			'content' => SharedSignupBlocks::get_language_content( $language['slug'] ),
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
			'rest_shared_signup_language_not_found',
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
			__( 'Sorry, you are not allowed to manage shared signup blocks.', 'fair-events' ),
			array( 'status' => rest_authorization_required_code() )
		);
	}
}
