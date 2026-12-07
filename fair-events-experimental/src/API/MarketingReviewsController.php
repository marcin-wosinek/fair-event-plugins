<?php
/**
 * REST API controller for team design feedback on marketing assets.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Services\MarketingReviews;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Feedback requests and responses on marketing assets (#2631).
 *
 * Organizer routes, with the marketing assets permission
 * ({@see MarketingAssetsController::organizer_permission()}):
 *
 * - `GET`, `POST /fair-events/v1/event-dates/{id}/marketing-reviews` — the
 *   date's requests and feedback; create a request for `asset_ids` and
 *   `member_ids`, returning each recipient's link once.
 * - `POST …/marketing-reviews/invitations/{invitation_id}/revoke` and
 *   `…/replace` — close a link, or close it and issue a new one.
 *
 * Reviewer routes, as one team member:
 *
 * - personal link: `GET /fair-events/v1/marketing-review/invitation`,
 *   `POST …/invitation/assets/{asset_id}/comments`,
 *   `PUT …/invitation/assets/{asset_id}/reaction`. No WordPress account:
 *   the token travels in the `X-Fair-Marketing-Review-Token` header, and
 *   the permission check resolves it, so a missing, invalid or revoked
 *   token never reaches a callback.
 * - signed-in team member whose account is linked to their profile:
 *   `GET /fair-events/v1/event-dates/{id}/marketing-review`, and the same
 *   comment and reaction routes under it.
 *
 * Registered only while both the marketing assets and the team members
 * bundles are on. Responses are never cached.
 */
class MarketingReviewsController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Service.
	 *
	 * @var MarketingReviews
	 */
	private $service;

	/**
	 * Reviewer context resolved by the permission check of this request.
	 *
	 * @var array|null
	 */
	private $context = null;

	/**
	 * Constructor.
	 *
	 * @param MarketingReviews|null $service Service; the marketing workflow's by default.
	 */
	public function __construct( $service = null ) {
		$this->service = $service ? $service : new MarketingReviews();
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
			'description' => __( 'Marketing asset version.', 'fair-events-experimental' ),
			'type'        => 'integer',
		);
		$this->register_organizer_routes( '/event-dates/(?P<event_date_id>\d+)/marketing-reviews', true );

		$scopes = array(
			'/marketing-review/invitation' => array(
				'permission' => 'invitation_permissions_check',
				'args'       => array(),
			),
			'/event-dates/(?P<event_date_id>\d+)/marketing-review' => array(
				'permission' => 'member_permissions_check',
				'args'       => array( 'event_date_id' => $event_date_arg ),
			),
		);

		foreach ( $scopes as $base => $scope ) {
			$permission = array( $this, $scope['permission'] );
			register_rest_route(
				$this->namespace,
				$base,
				array(
					'args' => $scope['args'],
					array(
						'methods'             => WP_REST_Server::READABLE,
						'callback'            => array( $this, 'get_review' ),
						'permission_callback' => $permission,
					),
				)
			);
			register_rest_route(
				$this->namespace,
				$base . '/assets/(?P<asset_id>\d+)/comments',
				array(
					'args' => array_merge( $scope['args'], array( 'asset_id' => $asset_arg ) ),
					array(
						'methods'             => WP_REST_Server::CREATABLE,
						'callback'            => array( $this, 'create_comment' ),
						'permission_callback' => $permission,
						'args'                => array(
							'body'           => array(
								'description' => __( 'Written feedback, plain text.', 'fair-events-experimental' ),
								'type'        => 'string',
								'required'    => true,
							),
							'submission_key' => array(
								'description' => __( 'UUID chosen by the client for this comment. Sending it again returns the comment it stored instead of adding another one.', 'fair-events-experimental' ),
								'type'        => 'string',
								'required'    => true,
							),
						),
					),
				)
			);
			register_rest_route(
				$this->namespace,
				$base . '/assets/(?P<asset_id>\d+)/reaction',
				array(
					'args' => array_merge( $scope['args'], array( 'asset_id' => $asset_arg ) ),
					array(
						'methods'             => WP_REST_Server::EDITABLE,
						'callback'            => array( $this, 'update_reaction' ),
						'permission_callback' => $permission,
						'args'                => array(
							'reaction' => array(
								'description' => __( '"love" (I love it), "dislike" (Please don\'t), or null to clear your reaction.', 'fair-events-experimental' ),
								'type'        => array( 'string', 'null' ),
								'default'     => null,
							),
						),
					),
				)
			);
		}
	}

	/**
	 * Register the organizer routes of a workflow's requests under a base
	 * path: create (and list, when asked) requests, and revoke or replace a
	 * personal link. The production review registers its own base with this
	 * controller's service (#2633).
	 *
	 * @param string $base      Route base, with the `event_date_id` group.
	 * @param bool   $with_list Whether `GET` lists the date's requests.
	 * @return void
	 */
	public function register_organizer_routes( $base, $with_list ) {
		$event_date_arg = array(
			'description' => __( 'Event date (occurrence) the assets belong to.', 'fair-events-experimental' ),
			'type'        => 'integer',
		);

		$endpoints = array( 'args' => array( 'event_date_id' => $event_date_arg ) );
		if ( $with_list ) {
			$endpoints[] = array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_items' ),
				'permission_callback' => array( $this, 'get_items_permissions_check' ),
			);
		}
		$endpoints[] = array(
			'methods'             => WP_REST_Server::CREATABLE,
			'callback'            => array( $this, 'create_item' ),
			'permission_callback' => array( $this, 'create_item_permissions_check' ),
			'args'                => array(
				'asset_ids'  => array(
					'description' => __( 'Assets of this date to ask about.', 'fair-events-experimental' ),
					'type'        => 'array',
					'items'       => array( 'type' => 'integer' ),
					'required'    => true,
				),
				'member_ids' => array(
					'description' => __( 'Team members of this event who each get a personal link.', 'fair-events-experimental' ),
					'type'        => 'array',
					'items'       => array( 'type' => 'integer' ),
					'required'    => true,
				),
			),
		);
		register_rest_route( $this->namespace, $base, $endpoints );

		foreach ( array( 'revoke', 'replace' ) as $action ) {
			register_rest_route(
				$this->namespace,
				$base . '/invitations/(?P<invitation_id>\d+)/' . $action,
				array(
					'args' => array(
						'event_date_id' => $event_date_arg,
						'invitation_id' => array(
							'description' => __( 'Personal link (invitation) ID.', 'fair-events-experimental' ),
							'type'        => 'integer',
						),
					),
					array(
						'methods'             => WP_REST_Server::CREATABLE,
						'callback'            => array( $this, 'revoke' === $action ? 'revoke_invitation' : 'replace_invitation' ),
						'permission_callback' => array( $this, 'update_item_permissions_check' ),
					),
				)
			);
		}
	}

	/**
	 * Check permission to read a date's requests and feedback.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function get_items_permissions_check( $request ) {
		return MarketingAssetsController::organizer_permission( (int) $request['event_date_id'] );
	}

	/**
	 * Check permission to create a request.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function create_item_permissions_check( $request ) {
		return MarketingAssetsController::organizer_permission( (int) $request['event_date_id'] );
	}

	/**
	 * Check permission to revoke or replace a link.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function update_item_permissions_check( $request ) {
		return MarketingAssetsController::organizer_permission( (int) $request['event_date_id'] );
	}

	/**
	 * Personal link: anyone holding an active token of a current team
	 * member. Deliberately open to anonymous visitors; the token is the
	 * credential, checked here on every request.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function invitation_permissions_check( $request ) {
		$context = $this->service->invitation_context( (string) $request->get_header( MarketingReviews::TOKEN_HEADER ) );
		if ( is_wp_error( $context ) ) {
			return $context;
		}
		$this->context = $context;
		return true;
	}

	/**
	 * Signed-in review: a logged-in user linked to a profile on the team.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function member_permissions_check( $request ) {
		if ( ! is_user_logged_in() ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'Log in to review this event\'s marketing assets.', 'fair-events-experimental' ),
				array( 'status' => 401 )
			);
		}
		$context = $this->service->member_context( (int) $request['event_date_id'] );
		if ( is_wp_error( $context ) ) {
			return $context;
		}
		$this->context = $context;
		return true;
	}

	/**
	 * A date's requests and feedback.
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
	 * Create a request.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_item( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}
		$result = $this->service->create_review( $event_date, $request['asset_ids'], $request['member_ids'] );
		return is_wp_error( $result ) ? $result : self::uncached( $result, 201 );
	}

	/**
	 * Revoke a link.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function revoke_invitation( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}
		$result = $this->service->revoke( $event_date, (int) $request['invitation_id'] );
		return is_wp_error( $result ) ? $result : self::uncached( $result );
	}

	/**
	 * Replace a link.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function replace_invitation( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}
		$result = $this->service->replace( $event_date, (int) $request['invitation_id'] );
		return is_wp_error( $result ) ? $result : self::uncached( $result, 201 );
	}

	/**
	 * The reviewer's assets and their own responses.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_review( $request ) {
		unset( $request );
		return self::uncached( $this->service->reviewer_view( $this->context ) );
	}

	/**
	 * Add written feedback.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_comment( $request ) {
		$result = $this->service->add_comment( $this->context, (int) $request['asset_id'], $request['body'], $request['submission_key'] );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return self::uncached( $result['comment'], $result['created'] ? 201 : 200 );
	}

	/**
	 * Set or clear the reaction.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_reaction( $request ) {
		$result = $this->service->set_reaction( $this->context, (int) $request['asset_id'], $request['reaction'] );
		return is_wp_error( $result ) ? $result : self::uncached( $result );
	}

	/**
	 * The requested event date, or a 404.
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
	 * A response that no cache keeps.
	 *
	 * @param array $body   Body.
	 * @param int   $status HTTP status.
	 * @return WP_REST_Response
	 */
	private static function uncached( array $body, $status = 200 ) {
		$response = new WP_REST_Response( $body, $status );
		foreach ( wp_get_nocache_headers() as $name => $value ) {
			if ( $value ) {
				$response->header( $name, $value );
			}
		}
		$response->header( 'Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0, private' );
		$response->header( 'X-Robots-Tag', 'noindex' );
		$response->header( 'Referrer-Policy', 'no-referrer' );
		return $response;
	}
}
