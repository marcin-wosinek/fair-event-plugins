<?php
/**
 * REST API controller for uploads of complete image revisions.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEventsExperimental\Services\MarketingWorkflow\RevisionUploads;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * The versioned upload contract of Event Content Studio (#2691), in
 * `fair-events-experimental/v2` under `/event-dates/{id}/revision-uploads`
 * and `/marketing-occasions/{id}/revision-uploads`:
 *
 * - `GET` on the collection — the contract version and the file limits. A
 *   404 `rest_no_route` means the site has only the earlier contracts.
 * - `POST` on the collection — announce a revision with its ordered files.
 * - `GET /{upload_id}` — which files arrived, and the IDs once complete.
 * - `POST /{upload_id}/files/{position}/{kind}` — send one `png` or `svg`
 *   in the multipart field `file`.
 * - `POST /{upload_id}/complete` — save the revision with all its frames.
 *
 * Every request can be repeated; see {@see RevisionUploads}. Destinations
 * and organizer permissions are those of
 * {@see MarketingDeliverablesController}; writes also need `upload_files`.
 * Registered only while the `marketing-assets` bundle is on. See
 * docs/marketing-assets.md.
 */
class MarketingRevisionUploadsController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events-experimental/v2';

	/**
	 * Resource name, below the destination.
	 *
	 * @var string
	 */
	protected $rest_base = 'revision-uploads';

	/**
	 * Service.
	 *
	 * @var RevisionUploads
	 */
	private $service;

	/**
	 * Controller whose destinations and permissions these routes share.
	 *
	 * @var MarketingDeliverablesController
	 */
	private $deliverables;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->service      = new RevisionUploads();
		$this->deliverables = new MarketingDeliverablesController();
	}

	/**
	 * Register the routes of both destination types.
	 *
	 * @return void
	 */
	public function register_routes() {
		$read  = array( $this->deliverables, 'permissions_check' );
		$write = array( $this->deliverables, 'upload_permissions_check' );

		foreach ( array( '/event-dates/(?P<event_date_id>\d+)/', '/marketing-occasions/(?P<occasion_id>\d+)/' ) as $destination ) {
			$base = $destination . $this->rest_base;
			$item = $base . '/(?P<upload_id>\d+)';

			register_rest_route(
				$this->namespace,
				$base,
				array(
					array(
						'methods'             => WP_REST_Server::READABLE,
						'callback'            => array( $this, 'get_options' ),
						'permission_callback' => $read,
					),
					array(
						'methods'             => WP_REST_Server::CREATABLE,
						'callback'            => array( $this, 'create_item' ),
						'permission_callback' => $write,
					),
				)
			);
			register_rest_route(
				$this->namespace,
				$item,
				array(
					array(
						'methods'             => WP_REST_Server::READABLE,
						'callback'            => array( $this, 'get_item' ),
						'permission_callback' => $read,
					),
				)
			);
			register_rest_route(
				$this->namespace,
				$item . '/files/(?P<position>\d+)/(?P<kind>png|svg)',
				array(
					array(
						'methods'             => WP_REST_Server::CREATABLE,
						'callback'            => array( $this, 'upload_file' ),
						'permission_callback' => $write,
					),
				)
			);
			register_rest_route(
				$this->namespace,
				$item . '/complete',
				array(
					array(
						'methods'             => WP_REST_Server::CREATABLE,
						'callback'            => array( $this, 'complete_item' ),
						'permission_callback' => $write,
					),
				)
			);
		}
	}

	/**
	 * The contract version and limits.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_options( $request ) {
		return $this->for_owner(
			$request,
			function ( $owner ) {
				return $this->service->options( $owner );
			}
		);
	}

	/**
	 * Announce a revision. The fields are checked by the service, which
	 * names the one to correct.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error 201 for a new upload, 200 for a stored one.
	 */
	public function create_item( $request ) {
		return $this->for_owner(
			$request,
			function ( $owner ) use ( $request ) {
				return $this->service->start( $owner, (array) $request->get_json_params(), get_current_user_id() );
			}
		);
	}

	/**
	 * One upload.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_item( $request ) {
		return $this->for_owner(
			$request,
			function ( $owner ) use ( $request ) {
				return $this->service->get( $owner, (int) $request['upload_id'] );
			}
		);
	}

	/**
	 * Receive one file.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function upload_file( $request ) {
		return $this->for_owner(
			$request,
			function ( $owner ) use ( $request ) {
				$files = $request->get_file_params();
				$file  = isset( $files['file'] ) && is_array( $files['file'] ) ? $files['file'] : array();
				return $this->service->receive( $owner, (int) $request['upload_id'], (int) $request['position'], (string) $request['kind'], $file );
			}
		);
	}

	/**
	 * Save the revision.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error 201 for a new revision, 200 for the stored one.
	 */
	public function complete_item( $request ) {
		return $this->for_owner(
			$request,
			function ( $owner ) use ( $request ) {
				return $this->service->complete( $owner, (int) $request['upload_id'], get_current_user_id() );
			}
		);
	}

	/**
	 * Run a callback with the requested destination and respond, never
	 * cached.
	 *
	 * @param WP_REST_Request $request  Request object.
	 * @param callable        $callback Receives the owner; returns a body, `{ upload, created }` or an error.
	 * @return WP_REST_Response|WP_Error
	 */
	private function for_owner( $request, callable $callback ) {
		$owner  = MarketingDeliverablesController::owner( $request );
		$result = is_wp_error( $owner ) ? $owner : $callback( $owner );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		$response = new WP_REST_Response( $result['upload'] ?? $result, empty( $result['created'] ) ? 200 : 201 );
		$response->header( 'Cache-Control', 'no-store, private' );
		return $response;
	}
}
