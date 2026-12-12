<?php
/**
 * REST API controller for an event date's marketing deliverables.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Services\MarketingWorkflow\Deliverables;
use FairEventsExperimental\Services\MarketingWorkflow\EventDateOwner;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Organizer routes of the two-phase marketing workflow (#2733), in
 * `fair-events/v1` under `/event-dates/{event_date_id}/marketing-deliverables`:
 *
 * - `GET`, `POST` on the collection — the date's deliverables with
 *   per-phase counts; create a deliverable with its first alternative and
 *   revision 1.
 * - `GET`, `PATCH`, `DELETE /{deliverable_id}` — one deliverable with its
 *   publication history; rename it; delete one that is not published.
 * - `POST /{deliverable_id}/alternatives` — add an alternative design.
 * - `POST /{deliverable_id}/alternatives/{alternative_id}/revisions` — save
 *   the next revision.
 * - `PUT /{deliverable_id}/publication` — approve a revision for Ready to
 *   publish, or replace the approved one.
 *
 * Registered only while the `marketing-assets` bundle is on. Every route
 * needs the same organizer permission as the marketing asset routes
 * ({@see MarketingAssetsController::organizer_permission()}). Nothing here
 * is public: the public page and its API keep reading the marketing assets
 * until the screens move onto this workflow. See docs/marketing-assets.md.
 */
class MarketingDeliverablesController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Resource name.
	 *
	 * @var string
	 */
	protected $rest_base = 'event-dates';

	/**
	 * Service.
	 *
	 * @var Deliverables
	 */
	private $service;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->service = new Deliverables();
	}

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		$base = '/' . $this->rest_base . '/(?P<event_date_id>\d+)/marketing-deliverables';
		$item = $base . '/(?P<deliverable_id>\d+)';
		$perm = array( $this, 'permissions_check' );

		register_rest_route(
			$this->namespace,
			$base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => $perm,
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => $perm,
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
					'permission_callback' => $perm,
				),
				array(
					'methods'             => 'PATCH',
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => $perm,
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_item' ),
					'permission_callback' => $perm,
				),
			)
		);

		register_rest_route(
			$this->namespace,
			$item . '/alternatives',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_alternative' ),
					'permission_callback' => $perm,
				),
			)
		);

		register_rest_route(
			$this->namespace,
			$item . '/alternatives/(?P<alternative_id>\d+)/revisions',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_revision' ),
					'permission_callback' => $perm,
				),
			)
		);

		register_rest_route(
			$this->namespace,
			$item . '/publication',
			array(
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'publish' ),
					'permission_callback' => $perm,
				),
			)
		);
	}

	/**
	 * Organizers of the event only.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function permissions_check( $request ) {
		return MarketingAssetsController::organizer_permission( (int) $request['event_date_id'] );
	}

	/**
	 * List the date's deliverables.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_items( $request ) {
		$owner = $this->owner( $request );
		return is_wp_error( $owner ) ? $owner : new WP_REST_Response( $this->service->view( $owner ), 200 );
	}

	/**
	 * One deliverable.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_item( $request ) {
		$owner = $this->owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		return self::respond( $this->service->get( $owner, (int) $request['deliverable_id'] ) );
	}

	/**
	 * Create a deliverable.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_item( $request ) {
		$owner = $this->owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		return self::respond( $this->service->create( $owner, self::body( $request ), get_current_user_id() ), 201 );
	}

	/**
	 * Rename a deliverable.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_item( $request ) {
		$owner = $this->owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		return self::respond( $this->service->update( $owner, (int) $request['deliverable_id'], self::body( $request ) ) );
	}

	/**
	 * Delete a deliverable that is not published.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function delete_item( $request ) {
		$owner = $this->owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		$previous = $this->service->delete( $owner, (int) $request['deliverable_id'] );
		if ( is_wp_error( $previous ) ) {
			return $previous;
		}
		return new WP_REST_Response(
			array(
				'deleted'  => true,
				'previous' => $previous,
			),
			200
		);
	}

	/**
	 * Add an alternative.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_alternative( $request ) {
		$owner = $this->owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		return self::respond( $this->service->add_alternative( $owner, (int) $request['deliverable_id'], self::body( $request ), get_current_user_id() ), 201 );
	}

	/**
	 * Save the next revision of an alternative.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_revision( $request ) {
		$owner = $this->owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		return self::respond( $this->service->add_revision( $owner, (int) $request['deliverable_id'], (int) $request['alternative_id'], self::body( $request ), get_current_user_id() ), 201 );
	}

	/**
	 * Approve a revision for Ready to publish.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function publish( $request ) {
		$owner = $this->owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		return self::respond( $this->service->publish( $owner, (int) $request['deliverable_id'], self::body( $request ), get_current_user_id() ) );
	}

	/**
	 * The requested event date as an owner, or a 404.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return EventDateOwner|WP_Error
	 */
	private function owner( $request ) {
		$event_date = EventDates::get_by_id( (int) $request['event_date_id'] );
		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events-experimental' ),
				array( 'status' => 404 )
			);
		}
		return new EventDateOwner( $event_date );
	}

	/**
	 * The JSON body's fields.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return array
	 */
	private static function body( $request ) {
		$params = $request->get_json_params();
		return is_array( $params ) ? $params : $request->get_body_params();
	}

	/**
	 * A response, or the error.
	 *
	 * @param array|WP_Error $result Result.
	 * @param int            $status Success status.
	 * @return WP_REST_Response|WP_Error
	 */
	private static function respond( $result, $status = 200 ) {
		return is_wp_error( $result ) ? $result : new WP_REST_Response( $result, $status );
	}
}
