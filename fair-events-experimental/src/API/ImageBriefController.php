<?php
/**
 * REST API controller for an event date's image brief.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Models\MarketingOccasionRepository;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Private instructions for an event date's campaign images (#2524), such as
 * wording every poster must include.
 *
 * - `GET`, `POST /fair-events-experimental/v1/event-dates/{event_date_id}/image-brief`
 *
 * Registered only while the `marketing-assets` bundle is on. Both methods
 * require `manage_options` and, for an event linked to a post, `edit_post`
 * on it (an occurrence uses its series' post); anonymous visitors get 401.
 * Fair Events stores the brief on the selected event-date row, so each date
 * of a series has its own. It is plain text, never shown publicly; the
 * complete campaign-facts read returns it as `event.imageBrief`.
 */
class ImageBriefController extends WP_REST_Controller {

	/**
	 * Longest brief, in characters.
	 */
	public const MAX_LENGTH = 10000;

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events-experimental/v1';

	/**
	 * Resource name.
	 *
	 * @var string
	 */
	protected $rest_base = 'event-dates';

	/**
	 * Whether the active Fair Events stores image briefs. A Fair Events
	 * older than this plugin doesn't, until it is updated.
	 *
	 * @return bool
	 */
	public static function is_supported() {
		return method_exists( EventDates::class, 'get_image_brief_checked' )
			&& method_exists( EventDates::class, 'save_image_brief' );
	}

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<event_date_id>\d+)/image-brief',
			array(
				'args' => array(
					'event_date_id' => array(
						'description' => __( 'Event date (occurrence) the brief belongs to.', 'fair-events-experimental' ),
						'type'        => 'integer',
					),
				),
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'image_brief' => array(
							'description' => __( 'Plain text; line breaks and punctuation are kept, surrounding whitespace is removed. Empty or null clears it.', 'fair-events-experimental' ),
							'type'        => array( 'string', 'null' ),
						),
					),
				),
			)
		);

		// Marketing occasions (#2745): the same brief, stored on the occasion.
		register_rest_route(
			$this->namespace,
			'/marketing-occasions/(?P<occasion_id>\d+)/image-brief',
			array(
				'args' => array(
					'occasion_id' => array(
						'description' => __( 'Marketing occasion the brief belongs to.', 'fair-events-experimental' ),
						'type'        => 'integer',
					),
				),
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_occasion_item' ),
					'permission_callback' => array( MarketingOccasionsController::class, 'organizer_permission' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'update_occasion_item' ),
					'permission_callback' => array( MarketingOccasionsController::class, 'organizer_permission' ),
					'args'                => array(
						'image_brief' => array(
							'description' => __( 'Plain text; line breaks and punctuation are kept, surrounding whitespace is removed. Empty or null clears it.', 'fair-events-experimental' ),
							'type'        => array( 'string', 'null' ),
						),
					),
				),
			)
		);
	}

	/**
	 * Check permission to read a brief.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function get_item_permissions_check( $request ) {
		return $this->check_permission( $request );
	}

	/**
	 * Check permission to save a brief.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function update_item_permissions_check( $request ) {
		return $this->check_permission( $request );
	}

	/**
	 * Administrators who may also edit the event itself: the linked post's
	 * edit_post for a linked event (an occurrence uses its series' post).
	 * A missing event date passes through to the callback's 404.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	private function check_permission( $request ) {
		if ( ! is_user_logged_in() ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'You must be logged in to manage image briefs.', 'fair-events-experimental' ),
				array( 'status' => 401 )
			);
		}

		if ( ! current_user_can( 'manage_options' ) ) {
			return $this->forbidden();
		}

		$event_date = EventDates::get_by_id( (int) $request['event_date_id'] );
		if ( ! $event_date ) {
			return true;
		}

		$post_id = (int) $event_date->get_resolved_event_id();
		if ( $post_id > 0 && get_post( $post_id ) && ! current_user_can( 'edit_post', $post_id ) ) {
			return $this->forbidden();
		}

		return true;
	}

	/**
	 * Read the brief of an event date.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_item( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}

		return $this->response( (int) $event_date->id );
	}

	/**
	 * Save or clear the brief of an event date.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_item( $request ) {
		$event_date = $this->event_date( $request );
		if ( is_wp_error( $event_date ) ) {
			return $event_date;
		}

		if ( ! $request->has_param( 'image_brief' ) ) {
			return new WP_Error(
				'rest_missing_callback_param',
				__( 'Send the image brief, or an empty one to clear it.', 'fair-events-experimental' ),
				array(
					'status' => 400,
					'params' => array( 'image_brief' ),
				)
			);
		}

		$brief = self::normalize( $request->get_param( 'image_brief' ) );
		if ( is_wp_error( $brief ) ) {
			return $brief;
		}

		if ( ! EventDates::save_image_brief( (int) $event_date->id, $brief ) ) {
			return new WP_Error(
				'rest_image_brief_save_failed',
				__( 'The image brief could not be saved. Try again.', 'fair-events-experimental' ),
				array( 'status' => 500 )
			);
		}

		return $this->response( (int) $event_date->id );
	}

	/**
	 * Read an occasion's brief.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_occasion_item( $request ) {
		return $this->occasion_response( (int) $request['occasion_id'] );
	}

	/**
	 * Save or clear an occasion's brief, as on event dates.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_occasion_item( $request ) {
		$occasion_id = (int) $request['occasion_id'];
		$repository  = new MarketingOccasionRepository();
		if ( ! MarketingOccasionRepository::is_installed() || null === $repository->image_brief( $occasion_id ) ) {
			return self::occasion_not_found();
		}

		if ( ! $request->has_param( 'image_brief' ) ) {
			return new WP_Error(
				'rest_missing_callback_param',
				__( 'Send the image brief, or an empty one to clear it.', 'fair-events-experimental' ),
				array(
					'status' => 400,
					'params' => array( 'image_brief' ),
				)
			);
		}

		$brief = self::normalize( $request->get_param( 'image_brief' ) );
		if ( is_wp_error( $brief ) ) {
			return $brief;
		}

		if ( ! $repository->save_image_brief( $occasion_id, $brief ) ) {
			return new WP_Error(
				'rest_image_brief_save_failed',
				__( 'The image brief could not be saved. Try again.', 'fair-events-experimental' ),
				array( 'status' => 500 )
			);
		}

		return $this->occasion_response( $occasion_id );
	}

	/**
	 * An occasion's brief response.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return WP_REST_Response|WP_Error
	 */
	private function occasion_response( $occasion_id ) {
		$brief = MarketingOccasionRepository::is_installed() ? ( new MarketingOccasionRepository() )->image_brief( $occasion_id ) : null;
		if ( null === $brief ) {
			return self::occasion_not_found();
		}

		$response = new WP_REST_Response(
			array(
				'occasion_id' => $occasion_id,
				'image_brief' => $brief,
				'max_length'  => self::MAX_LENGTH,
			),
			200
		);
		$response->header( 'Cache-Control', 'no-store, private' );
		return $response;
	}

	/**
	 * 404 for a missing occasion.
	 *
	 * @return WP_Error
	 */
	private static function occasion_not_found() {
		return new WP_Error(
			'rest_marketing_occasion_not_found',
			__( 'Marketing occasion not found.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * A submitted brief as stored: line endings unified, surrounding
	 * whitespace removed, and '' for an empty or null value.
	 *
	 * @param mixed $value Submitted value.
	 * @return string|WP_Error
	 */
	public static function normalize( $value ) {
		if ( null === $value ) {
			return '';
		}

		if ( ! is_string( $value ) || 1 !== preg_match( '//u', $value ) ) {
			return new WP_Error(
				'rest_image_brief_invalid',
				__( 'The image brief could not be read. Paste it again as plain text.', 'fair-events-experimental' ),
				array( 'status' => 400 )
			);
		}

		$value = trim( str_replace( array( "\r\n", "\r" ), "\n", $value ) );

		if ( mb_strlen( $value ) > self::MAX_LENGTH ) {
			return new WP_Error(
				'rest_image_brief_too_long',
				sprintf(
					/* translators: %d: maximum number of characters */
					__( 'The image brief can be up to %d characters long.', 'fair-events-experimental' ),
					self::MAX_LENGTH
				),
				array( 'status' => 400 )
			);
		}

		return $value;
	}

	/**
	 * The stored brief of an event date, read back from the database.
	 *
	 * @param int $event_date_id Event date ID.
	 * @return WP_REST_Response|WP_Error
	 */
	private function response( $event_date_id ) {
		$brief = EventDates::get_image_brief_checked( $event_date_id );
		if ( is_wp_error( $brief ) ) {
			return $brief;
		}

		return new WP_REST_Response(
			array(
				'event_date_id' => $event_date_id,
				'image_brief'   => $brief,
				'max_length'    => self::MAX_LENGTH,
			),
			200
		);
	}

	/**
	 * The requested event date, a 404, or a 501 while the active Fair Events
	 * can't store briefs yet.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return EventDates|WP_Error
	 */
	private function event_date( $request ) {
		if ( ! self::is_supported() ) {
			return new WP_Error(
				'fair_events_image_brief_unsupported',
				__( 'Update Fair Events to add an image brief.', 'fair-events-experimental' ),
				array( 'status' => 501 )
			);
		}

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
	 * Error for a user who may not manage this event's image brief.
	 *
	 * @return WP_Error
	 */
	private function forbidden() {
		return new WP_Error(
			'rest_forbidden',
			__( 'You do not have permission to manage this event\'s image brief.', 'fair-events-experimental' ),
			array( 'status' => 403 )
		);
	}
}
