<?php
/**
 * REST API controller for event production assets and team feedback.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Services\ProductionAssets;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * The named videos (each with numbered revisions, #2692) and stills of an
 * event date (#2633).
 *
 * Organizer routes, with the marketing assets permission
 * ({@see MarketingAssetsController::organizer_permission()}):
 *
 * - `GET`, `POST /fair-events/v1/event-dates/{id}/production-assets` — the
 *   date's assets with every comment; add the video or a still.
 * - `POST …/production-assets/files` — upload a `video`, `png` or `svg`
 *   file to the Media Library, to attach by ID. Needs `upload_files`.
 * - `GET`, `PUT`/`PATCH`, `DELETE …/production-assets/{asset_id}`
 * - `POST …/production-assets/{asset_id}/revisions` — add a revision to a
 *   video: `video_attachment_id`. The earlier revisions and feedback stay.
 *
 * Since #2733 these assets are deliverables of the marketing workflow: the
 * team reviews their revisions through {@see MarketingReviewsController},
 * and the production review routes of #2633 are retired.
 *
 * An asset ID is always resolved inside the event date in the URL, so an
 * ID of another date is a 404. Registered only while both the marketing
 * assets and the team members bundles are on. Responses are never cached.
 */
class ProductionAssetsController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Service.
	 *
	 * @var ProductionAssets
	 */
	private $service;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->service = new ProductionAssets();
	}

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		$event_date_arg = array(
			'description' => __( 'Event date (occurrence) the assets belong to.', 'fair-events-experimental' ),
			'type'        => 'integer',
		);
		$asset_arg      = array(
			'description' => __( 'Production asset.', 'fair-events-experimental' ),
			'type'        => 'integer',
		);
		$base           = '/event-dates/(?P<event_date_id>\d+)/production-assets';

		register_rest_route(
			$this->namespace,
			$base,
			array(
				'args' => array( 'event_date_id' => $event_date_arg ),
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
					'args'                => $this->write_args( true ),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			$base . '/files',
			array(
				'args' => array( 'event_date_id' => $event_date_arg ),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'upload_file' ),
					'permission_callback' => array( $this, 'upload_permissions_check' ),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			$base . '/(?P<asset_id>\d+)/revisions',
			array(
				'args' => array(
					'event_date_id' => $event_date_arg,
					'asset_id'      => $asset_arg,
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_revision' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
					'args'                => array(
						'video_attachment_id' => array(
							'description' => __( 'The new revision: a video uploaded with POST …/production-assets/files.', 'fair-events-experimental' ),
							'type'        => 'integer',
							'minimum'     => 1,
							'required'    => true,
						),
					),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			$base . '/(?P<asset_id>\d+)',
			array(
				'args' => array(
					'event_date_id' => $event_date_arg,
					'asset_id'      => $asset_arg,
				),
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
					'args'                => $this->write_args( false ),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
				),
			)
		);
	}

	/**
	 * Arguments of a create or update. No defaults, so an omitted field is
	 * told apart from one sent as null.
	 *
	 * @param bool $creating Whether this is a create.
	 * @return array
	 */
	private function write_args( $creating ) {
		$args = array(
			'title'                => array(
				'description' => __( 'Name of the asset. Defaults to the marketing version\'s use case or the video\'s file name.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'video_attachment_id'  => array(
				'description' => __( 'Video from the Media Library (upload with POST …/production-assets/files).', 'fair-events-experimental' ),
				'type'        => array( 'integer', 'null' ),
				'minimum'     => 0,
			),
			'attachment_id'        => array(
				'description' => __( 'Rendered PNG from the Media Library. Null or 0 removes it.', 'fair-events-experimental' ),
				'type'        => array( 'integer', 'null' ),
				'minimum'     => 0,
			),
			'source_attachment_id' => array(
				'description' => __( 'SVG source uploaded with POST …/production-assets/files. Null or 0 removes it.', 'fair-events-experimental' ),
				'type'        => array( 'integer', 'null' ),
				'minimum'     => 0,
			),
		);

		if ( $creating ) {
			$args['kind']               = array(
				'description' => __( '"video" for a named video, "still" for a still.', 'fair-events-experimental' ),
				'type'        => 'string',
				'enum'        => array( 'video', 'still' ),
				'required'    => true,
			);
			$args['marketing_asset_id'] = array(
				'description' => __( 'Marketing version of this event date to use as the still. Its files are shared, not uploaded again.', 'fair-events-experimental' ),
				'type'        => array( 'integer', 'null' ),
				'minimum'     => 0,
			);
		} else {
			unset( $args['video_attachment_id'] );
		}

		return $args;
	}

	/**
	 * Organizer permission, shared with marketing assets.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function organizer_permissions_check( $request ) {
		return MarketingAssetsController::organizer_permission( (int) $request['event_date_id'] );
	}

	/**
	 * Organizer permission plus the right to upload files.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function upload_permissions_check( $request ) {
		$allowed = $this->organizer_permissions_check( $request );
		if ( true !== $allowed ) {
			return $allowed;
		}
		return current_user_can( 'upload_files' )
			? true
			: new WP_Error(
				'rest_forbidden',
				__( 'You are not allowed to upload files.', 'fair-events-experimental' ),
				array( 'status' => rest_authorization_required_code() )
			);
	}

	/**
	 * A date's assets and every comment.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_items( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}
		return self::uncached( $this->service->organizer_view( $event_date ) );
	}

	/**
	 * Read one asset.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_item( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}
		$result = $this->service->get_asset( $event_date, (int) $request['asset_id'] );
		return is_wp_error( $result ) ? $result : self::uncached( $result );
	}

	/**
	 * Add the video or a still.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_item( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}
		$result = $this->service->create_asset( $event_date, $this->submitted( $request ), get_current_user_id() );
		return is_wp_error( $result ) ? $result : self::uncached( $result, 201 );
	}

	/**
	 * Add a revision to a video.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_revision( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}
		$result = $this->service->add_revision( $event_date, (int) $request['asset_id'], $this->submitted( $request ), get_current_user_id() );
		return is_wp_error( $result ) ? $result : self::uncached( $result, 201 );
	}

	/**
	 * Update an asset.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_item( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}
		$result = $this->service->update_asset( $event_date, (int) $request['asset_id'], $this->submitted( $request ) );
		return is_wp_error( $result ) ? $result : self::uncached( $result );
	}

	/**
	 * Remove an asset from production.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function delete_item( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}
		$result = $this->service->delete_asset( $event_date, (int) $request['asset_id'] );
		return is_wp_error( $result ) ? $result : self::uncached(
			array(
				'deleted'  => true,
				'previous' => $result,
			)
		);
	}

	/**
	 * Upload a file to the Media Library.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function upload_file( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}

		$files  = $request->get_file_params();
		$result = $this->service->upload( (string) $request->get_param( 'kind' ), isset( $files['file'] ) && is_array( $files['file'] ) ? $files['file'] : array() );
		return is_wp_error( $result ) ? $result : self::uncached( $result, 201 );
	}

	/**
	 * Only the fields the request submitted.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return array
	 */
	private function submitted( $request ) {
		$params = array();
		foreach ( array( 'kind', 'title', 'video_attachment_id', 'attachment_id', 'source_attachment_id', 'marketing_asset_id' ) as $field ) {
			if ( $request->has_param( $field ) ) {
				$params[ $field ] = $request[ $field ];
			}
		}
		return $params;
	}

	/**
	 * The event date of the request, or a 404.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return EventDates|WP_Error
	 */
	private function event_date( $request ) {
		$event_date = EventDates::get_by_id( (int) $request['event_date_id'] );
		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events-experimental' ),
				array( 'status' => 404 )
			);
		}
		return $event_date;
	}

	/**
	 * A response that must never be cached.
	 *
	 * @param mixed $data   Data.
	 * @param int   $status HTTP status.
	 * @return WP_REST_Response
	 */
	private static function uncached( $data, $status = 200 ) {
		$response = new WP_REST_Response( $data, $status );
		$response->header( 'Cache-Control', 'no-store, private' );
		return $response;
	}
}
