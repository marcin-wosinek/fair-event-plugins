<?php
/**
 * REST API controller for team feedback on marketing work.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Services\MarketingOccasions;
use FairEventsExperimental\Services\MarketingReviews;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Feedback requests and responses on marketing workflow revisions (#2631,
 * revision-scoped since #2733).
 *
 * Organizer routes, with the marketing assets permission
 * ({@see MarketingAssetsController::organizer_permission()}):
 *
 * - `GET`, `POST /fair-events/v1/event-dates/{id}/marketing-reviews` — the
 *   date's requests; create a request for `revision_ids` and `member_ids`,
 *   returning each recipient's link once.
 * - `POST …/marketing-reviews/invitations/{invitation_id}/revoke` and
 *   `…/replace` — close a link, or close it and issue a new one.
 *
 * Reviewer routes, as one team member:
 *
 * - personal link: `GET /fair-events/v1/marketing-review/invitation`,
 *   `POST …/invitation/revisions/{revision_id}/comments`,
 *   `PUT …/invitation/revisions/{revision_id}/verdict`. No WordPress
 *   account: the token travels in the `X-Fair-Marketing-Review-Token`
 *   header, and the permission check resolves it, so a missing, invalid or
 *   revoked token never reaches a callback.
 * - signed-in team member whose account is linked to their profile:
 *   `GET /fair-events/v1/event-dates/{id}/marketing-review`, and the same
 *   comment and verdict routes under it.
 *
 * Marketing occasions (#2745) have the same requests: organizers
 * (`manage_options`) use
 * `GET`, `POST /fair-events/v1/marketing-occasions/{occasion_id}/marketing-reviews`
 * and `POST …/invitations/{invitation_id}/revoke` and `…/replace`. Since
 * #2805 each recipient gets a personal link that works on the invitation
 * routes above while they stay assigned; a signed-in member who is
 * assigned to the occasion and named in an open request can also review
 * its revisions under
 * `/fair-events/v1/marketing-occasions/{occasion_id}/marketing-review`.
 *
 * Registered only while both the marketing assets and the team members
 * bundles are on. Responses are never cached. The asset-scoped feedback
 * routes of #2631 and the production review routes of #2633 are retired.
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
	 * @param MarketingReviews|null $service Service.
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
			'description' => __( 'Event date (occurrence) the work belongs to.', 'fair-events-experimental' ),
			'type'        => 'integer',
		);
		$revision_arg   = array(
			'description' => __( 'Revision of a marketing deliverable.', 'fair-events-experimental' ),
			'type'        => 'integer',
		);
		$base           = '/event-dates/(?P<event_date_id>\d+)/marketing-reviews';
		$occasion_arg   = array(
			'description' => __( 'Marketing occasion the work belongs to.', 'fair-events-experimental' ),
			'type'        => 'integer',
		);
		$occasion_base  = '/marketing-occasions/(?P<occasion_id>\d+)/marketing-reviews';

		register_rest_route(
			$this->namespace,
			$occasion_base,
			array(
				'args' => array( 'occasion_id' => $occasion_arg ),
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_occasion_items' ),
					'permission_callback' => array( MarketingOccasionsController::class, 'organizer_permission' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_occasion_item' ),
					'permission_callback' => array( MarketingOccasionsController::class, 'organizer_permission' ),
					'args'                => array(
						'revision_ids' => array(
							'description' => __( 'Revisions of this occasion\'s deliverables to ask about.', 'fair-events-experimental' ),
							'type'        => 'array',
							'items'       => array( 'type' => 'integer' ),
							'required'    => true,
						),
						'member_ids'   => array(
							'description' => __( 'Team members assigned to this occasion who each get a personal link.', 'fair-events-experimental' ),
							'type'        => 'array',
							'items'       => array( 'type' => 'integer' ),
							'required'    => true,
						),
					),
				),
			)
		);

		foreach ( array( 'revoke', 'replace' ) as $action ) {
			register_rest_route(
				$this->namespace,
				$occasion_base . '/invitations/(?P<invitation_id>\d+)/' . $action,
				array(
					'args' => array(
						'occasion_id'   => $occasion_arg,
						'invitation_id' => array(
							'description' => __( 'Request recipient (invitation) ID.', 'fair-events-experimental' ),
							'type'        => 'integer',
						),
					),
					array(
						'methods'             => WP_REST_Server::CREATABLE,
						'callback'            => array( $this, 'revoke' === $action ? 'revoke_occasion_invitation' : 'replace_occasion_invitation' ),
						'permission_callback' => array( MarketingOccasionsController::class, 'organizer_permission' ),
					),
				)
			);
		}

		register_rest_route(
			$this->namespace,
			$base,
			array(
				'args' => array( 'event_date_id' => $event_date_arg ),
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => array(
						'revision_ids' => array(
							'description' => __( 'Revisions of this date\'s deliverables to ask about.', 'fair-events-experimental' ),
							'type'        => 'array',
							'items'       => array( 'type' => 'integer' ),
							'required'    => true,
						),
						'member_ids'   => array(
							'description' => __( 'Team members of this event who each get a personal link.', 'fair-events-experimental' ),
							'type'        => 'array',
							'items'       => array( 'type' => 'integer' ),
							'required'    => true,
						),
					),
				),
			)
		);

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

		$scopes = array(
			'/marketing-review/invitation' => array(
				'permission' => 'invitation_permissions_check',
				'args'       => array(),
			),
			'/event-dates/(?P<event_date_id>\d+)/marketing-review' => array(
				'permission' => 'member_permissions_check',
				'args'       => array( 'event_date_id' => $event_date_arg ),
			),
			'/marketing-occasions/(?P<occasion_id>\d+)/marketing-review' => array(
				'permission' => 'occasion_member_permissions_check',
				'args'       => array( 'occasion_id' => $occasion_arg ),
			),
		);

		foreach ( $scopes as $scope_base => $scope ) {
			$permission = array( $this, $scope['permission'] );
			$item_args  = array_merge( $scope['args'], array( 'revision_id' => $revision_arg ) );
			register_rest_route(
				$this->namespace,
				$scope_base,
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
				$scope_base . '/revisions/(?P<revision_id>\d+)/comments',
				array(
					'args' => $item_args,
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
				$scope_base . '/revisions/(?P<revision_id>\d+)/verdict',
				array(
					'args' => $item_args,
					array(
						'methods'             => WP_REST_Server::EDITABLE,
						'callback'            => array( $this, 'update_verdict' ),
						'permission_callback' => $permission,
						'args'                => array(
							'verdict' => array(
								'description' => __( 'Your verdict: "approve", "reject", or null to clear it.', 'fair-events-experimental' ),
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
	 * member of the event, or of a member still assigned to the occasion. Deliberately open to anonymous visitors; the token is the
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
				__( 'Log in to review this event\'s marketing work.', 'fair-events-experimental' ),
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
	 * A date's requests.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_items( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}
		return self::uncached( $this->service->requests_view( $event_date ) );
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
		$result = $this->service->create_review( $event_date, $request['revision_ids'], $request['member_ids'] );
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
	 * Signed-in occasion reviewer: assigned to the occasion and named in an
	 * open request. Resolved on every request.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function occasion_member_permissions_check( $request ) {
		if ( ! is_user_logged_in() ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'Log in to review this occasion\'s marketing work.', 'fair-events-experimental' ),
				array( 'status' => 401 )
			);
		}
		if ( ! MarketingOccasions::member_access_available() ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'You do not have access to this marketing occasion.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
		}
		$context = $this->service->occasion_member_context( (int) $request['occasion_id'] );
		if ( is_wp_error( $context ) ) {
			return $context;
		}
		$this->context = $context;
		return true;
	}

	/**
	 * An occasion's requests.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_occasion_items( $request ) {
		$occasion = MarketingOccasionsController::workflow_occasion( (int) $request['occasion_id'] );
		if ( is_wp_error( $occasion ) ) {
			return $occasion;
		}
		return self::uncached( $this->service->occasion_requests_view( $occasion ) );
	}

	/**
	 * Create a request on an occasion.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_occasion_item( $request ) {
		$occasion = MarketingOccasionsController::workflow_occasion( (int) $request['occasion_id'] );
		if ( is_wp_error( $occasion ) ) {
			return $occasion;
		}
		$result = $this->service->create_occasion_review( $occasion, $request['revision_ids'], $request['member_ids'] );
		return is_wp_error( $result ) ? $result : self::uncached( $result, 201 );
	}

	/**
	 * Revoke an occasion reviewer's access to a request.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function revoke_occasion_invitation( $request ) {
		$occasion = MarketingOccasionsController::workflow_occasion( (int) $request['occasion_id'] );
		if ( is_wp_error( $occasion ) ) {
			return $occasion;
		}
		$result = $this->service->revoke_occasion( $occasion, (int) $request['invitation_id'] );
		return is_wp_error( $result ) ? $result : self::uncached( $result );
	}

	/**
	 * Replace an occasion reviewer's link, or issue their first one.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function replace_occasion_invitation( $request ) {
		$occasion = MarketingOccasionsController::workflow_occasion( (int) $request['occasion_id'] );
		if ( is_wp_error( $occasion ) ) {
			return $occasion;
		}
		$result = $this->service->replace_occasion( $occasion, (int) $request['invitation_id'] );
		return is_wp_error( $result ) ? $result : self::uncached( $result, 201 );
	}

	/**
	 * The reviewer's revisions and their own responses.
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
		$result = $this->service->add_comment( $this->context, (int) $request['revision_id'], $request['body'], $request['submission_key'] );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return self::uncached( $result['comment'], $result['created'] ? 201 : 200 );
	}

	/**
	 * Set or clear the verdict.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_verdict( $request ) {
		$result = $this->service->set_verdict( $this->context, (int) $request['revision_id'], $request['verdict'] );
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
