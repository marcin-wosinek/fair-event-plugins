<?php
/**
 * REST API controller for an event date's marketing deliverables.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Models\MarketingOccasionRepository;
use FairEventsExperimental\Services\MarketingAssets;
use FairEventsExperimental\Services\MarketingAssetSvg;
use FairEventsExperimental\Services\MarketingReviews;
use FairEventsExperimental\Services\MarketingWorkflow\Deliverables;
use FairEventsExperimental\Services\MarketingWorkflow\EventDateOwner;
use FairEventsExperimental\Services\MarketingWorkflow\OccasionOwner;
use FairEventsExperimental\Services\MarketingOccasions;
use FairEventsExperimental\Frontend\MarketingOccasionPage;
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
 * Marketing occasions (#2745) have the same routes under
 * `/marketing-occasions/{occasion_id}/marketing-deliverables`, with organizer
 * access (`manage_options`; an occasion has no event post), plus `GET
 * …/options` (what the editor offers: the assigned members to ask for
 * feedback, file limits) and `POST …/sources` (an SVG source upload, also
 * needing `upload_files`). An occasion whose import is still pending
 * answers 409. Occasion deliverables link no team members or schedule
 * items. Their `PUT …/publication` also takes `{ publication_id, media }` to
 * replace the files of the Ready to publish item (#2808).
 *
 * Registered only while the `marketing-assets` bundle is on. Every route
 * needs the same organizer permission as the marketing asset routes
 * ({@see MarketingAssetsController::organizer_permission()}). Nothing here
 * is public: the public collaborator page reads the active publications
 * through PublicMarketingAssetsController. See docs/marketing-assets.md.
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
		$this->register_owner_routes( '/' . $this->rest_base . '/(?P<event_date_id>\d+)/marketing-deliverables' );

		$occasions = '/marketing-occasions/(?P<occasion_id>\d+)/marketing-deliverables';
		$this->register_owner_routes( $occasions );

		register_rest_route(
			$this->namespace,
			$occasions . '/options',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_occasion_options' ),
					'permission_callback' => array( $this, 'permissions_check' ),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			$occasions . '/sources',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'upload_occasion_source' ),
					'permission_callback' => array( $this, 'upload_permissions_check' ),
				),
			)
		);
	}

	/**
	 * Register the workflow routes of one owner type.
	 *
	 * @param string $base Collection route.
	 * @return void
	 */
	private function register_owner_routes( $base ) {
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
		return isset( $request['occasion_id'] )
			? MarketingOccasionsController::organizer_permission()
			: MarketingAssetsController::organizer_permission( (int) $request['event_date_id'] );
	}

	/**
	 * Organizers who may upload files.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function upload_permissions_check( $request ) {
		$allowed = $this->permissions_check( $request );
		if ( true !== $allowed ) {
			return $allowed;
		}
		return current_user_can( 'upload_files' )
			? true
			: new WP_Error(
				'rest_forbidden',
				__( 'You do not have permission to upload files.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
	}

	/**
	 * What an occasion's editor offers (#2745): the assigned members who
	 * can be asked for feedback, and the file and text limits. Occasion
	 * deliverables link no members or schedule items.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_occasion_options( $request ) {
		$owner = $this->owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		$occasion = $owner->occasion();
		$members  = array();
		foreach ( ( new MarketingOccasionRepository() )->members_of( $occasion['id'] ) as $member ) {
			$members[] = array(
				'id'                 => $member['id'],
				'name'               => $member['name'],
				'surname'            => $member['surname'],
				'has_wordpress_user' => null !== $member['user_id'] && false !== get_userdata( $member['user_id'] ),
			);
		}

		return new WP_REST_Response(
			array(
				'occasion_id'          => $occasion['id'],
				'team'                 => array(
					'available' => MarketingOccasions::member_access_available(),
					'members'   => $members,
				),
				'links_available'      => false,
				'schedule'             => array(
					'available' => false,
					'items'     => array(),
				),
				'share_url'            => null,
				'index_url'            => null,
				'team_page_url'        => MarketingOccasionPage::url( $occasion['id'] ),
				'supported_mime_types' => MarketingAssets::MIME_TYPES,
				'source_mime_type'     => MarketingAssetSvg::MIME_TYPE,
				'max_source_bytes'     => MarketingAssetSvg::MAX_BYTES,
				'max_label_length'     => MarketingAssets::MAX_LABEL_LENGTH,
				'max_text_length'      => MarketingAssets::MAX_TEXT_LENGTH,
				'max_members'          => MarketingAssets::MAX_MEMBERS,
				'reviews_available'    => MarketingReviews::available(),
			),
			200
		);
	}

	/**
	 * Upload an SVG source for an occasion's image, as on event dates.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function upload_occasion_source( $request ) {
		$owner = $this->owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		$files  = $request->get_file_params();
		$result = MarketingAssetSvg::upload( isset( $files['file'] ) && is_array( $files['file'] ) ? $files['file'] : array() );
		return is_wp_error( $result ) ? $result : new WP_REST_Response( $result, 201 );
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
	 * Approve a revision for Ready to publish. On an occasion, a body with
	 * `media` replaces the files of the active publication instead (#2808).
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function publish( $request ) {
		$owner = $this->owner( $request );
		if ( is_wp_error( $owner ) ) {
			return $owner;
		}
		$body   = self::body( $request );
		$result = $owner instanceof OccasionOwner && array_key_exists( 'media', $body )
			? $this->service->replace_publication_media( $owner, (int) $request['deliverable_id'], $body, get_current_user_id() )
			: $this->service->publish( $owner, (int) $request['deliverable_id'], $body, get_current_user_id() );
		return self::respond( $result );
	}

	/**
	 * The requested event date or occasion as an owner, or an error.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return EventDateOwner|OccasionOwner|WP_Error
	 */
	private function owner( $request ) {
		if ( isset( $request['occasion_id'] ) ) {
			$occasion = MarketingOccasionsController::workflow_occasion( (int) $request['occasion_id'] );
			return is_wp_error( $occasion ) ? $occasion : new OccasionOwner( $occasion );
		}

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
