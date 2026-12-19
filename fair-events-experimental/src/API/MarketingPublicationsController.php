<?php
/**
 * REST API controller for marketing publication records.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Services\MarketingPublications;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Where and when Ready to publish items were published (#2746), for
 * organizers. A manual record: nothing is sent or posted.
 *
 * - `POST …/marketing-deliverables/{deliverable_id}/publication-records`
 *   under an event date or occasion — record a publication of one approved
 *   version.
 * - `GET /fair-events/v1/marketing-publications` — the whole history,
 *   items and owners removed since included.
 * - `GET`, `PUT`/`PATCH`, `DELETE /fair-events/v1/marketing-publications/{id}`
 *   — read, correct or remove a record. Publication status and task
 *   completion follow at once.
 *
 * Assignees record from their task instead
 * ({@see MarketingTasksController}). Registered only while the
 * `marketing-assets` bundle is on.
 */
class MarketingPublicationsController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Route base.
	 *
	 * @var string
	 */
	protected $rest_base = 'marketing-publications';

	/**
	 * Service.
	 *
	 * @var MarketingPublications
	 */
	private $service;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->service = new MarketingPublications();
	}

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		foreach ( array( '/event-dates/(?P<event_date_id>\d+)', '/marketing-occasions/(?P<occasion_id>\d+)' ) as $owner ) {
			register_rest_route(
				$this->namespace,
				$owner . '/marketing-deliverables/(?P<deliverable_id>\d+)/publication-records',
				array(
					array(
						'methods'             => WP_REST_Server::CREATABLE,
						'callback'            => array( $this, 'create_item' ),
						'permission_callback' => array( $this, 'create_item_permissions_check' ),
						'args'                => array_merge(
							self::field_args(),
							array(
								'approval_id' => array(
									'description' => __( 'The approved version that was published.', 'fair-events-experimental' ),
									'type'        => 'integer',
								),
							)
						),
					),
				)
			);
		}

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
					'args'                => array(
						'page'     => array(
							'type'              => 'integer',
							'default'           => 1,
							'minimum'           => 1,
							'validate_callback' => 'rest_validate_request_arg',
						),
						'per_page' => array(
							'type'              => 'integer',
							'default'           => 20,
							'minimum'           => 1,
							'maximum'           => 100,
							'validate_callback' => 'rest_validate_request_arg',
						),
					),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'item_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'item_permissions_check' ),
					'args'                => self::field_args(),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_item' ),
					'permission_callback' => array( $this, 'item_permissions_check' ),
				),
			)
		);
	}

	/**
	 * Record fields. The service checks each value, so an invalid one gets
	 * a message of its own.
	 *
	 * @return array
	 */
	public static function field_args() {
		return array(
			'channel'      => array(
				'description' => __( 'Where it was published.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'published_on' => array(
				'description' => __( 'Date it was published, YYYY-MM-DD, in the site’s time zone.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'published_by' => array(
				'description' => __( 'Name of the person who published it.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'url'          => array(
				'description' => __( 'Link to the post, if it has one.', 'fair-events-experimental' ),
				'type'        => array( 'string', 'null' ),
			),
		);
	}

	/**
	 * Only organizers of the item's owner record its publications.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function create_item_permissions_check( $request ) {
		return isset( $request['occasion_id'] )
			? MarketingOccasionsController::organizer_permission()
			: MarketingAssetsController::organizer_permission( (int) $request['event_date_id'] );
	}

	/**
	 * Only organizers read the history.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function get_items_permissions_check( $request ) {
		return MarketingOccasionsController::organizer_permission();
	}

	/**
	 * Only organizers read, correct and remove a record; for an event date
	 * that still exists, only those who may edit its event.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function item_permissions_check( $request ) {
		$allowed = MarketingOccasionsController::organizer_permission();
		if ( true !== $allowed ) {
			return $allowed;
		}
		$owner = $this->service->owner_ref( (int) $request['id'] );
		return $owner && MarketingWorkflowRepository::OWNER_EVENT_DATE === $owner['owner_type']
			? MarketingAssetsController::organizer_permission( $owner['owner_id'] )
			: true;
	}

	/**
	 * Record a publication.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_item( $request ) {
		$owner = MarketingDeliverablesController::owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		$record = $this->service->record( $owner, (int) $request['deliverable_id'], $request->get_params(), get_current_user_id() );
		return is_wp_error( $record ) ? $record : new WP_REST_Response( $record, 201 );
	}

	/**
	 * The history, latest publication first.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_items( $request ) {
		$per_page = (int) $request['per_page'];
		$list     = $this->service->history( (int) $request['page'], $per_page );
		$response = new WP_REST_Response( $list, 200 );
		$response->header( 'X-WP-Total', (string) $list['total'] );
		$response->header( 'X-WP-TotalPages', (string) ceil( $list['total'] / $per_page ) );
		return $response;
	}

	/**
	 * One record.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_item( $request ) {
		$record = $this->service->get( (int) $request['id'] );
		return is_wp_error( $record ) ? $record : new WP_REST_Response( $record, 200 );
	}

	/**
	 * Correct a record.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_item( $request ) {
		$record = $this->service->correct( (int) $request['id'], array_intersect_key( $request->get_params(), self::field_args() ) );
		return is_wp_error( $record ) ? $record : new WP_REST_Response( $record, 200 );
	}

	/**
	 * Remove a record.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function delete_item( $request ) {
		$previous = $this->service->remove( (int) $request['id'] );
		return is_wp_error( $previous ) ? $previous : new WP_REST_Response(
			array(
				'deleted'  => true,
				'previous' => $previous,
			),
			200
		);
	}
}
