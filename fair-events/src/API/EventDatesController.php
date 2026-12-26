<?php
/**
 * REST API Controller for Event Dates
 *
 * @package FairEvents
 */

namespace FairEvents\API;

defined( 'WPINC' ) || die;

use FairEvents\Models\DeletedSeriesDate;
use FairEvents\Models\EventDates;
use FairEvents\Services\BookingMessage;
use FairEvents\Services\ThankYouMessage;
use FairEvents\Helpers\DateHelper;
use FairEvents\Services\EventBudget;
use FairEvents\Services\EventCopyService;
use FairEvents\Services\EventDateDeletion;
use FairEvents\Services\EventPublication;
use FairEvents\Services\EventSchedule;
use FairEvents\Services\RecurrenceService;
use FairEvents\Services\PostTranslationLinks;
use FairEvents\Services\EventDateForPost;
use FairEvents\Core\Plugin;
use FairEventsShared\Helpers\MeetupEventData;
use FairEvents\Database\EventSourceRepository;
use FairEvents\Helpers\EventTiming;
use FairEvents\Helpers\FairEventsApiParser;
use FairEvents\Helpers\ICalParser;
use FairEvents\Settings\Settings;
use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

/**
 * Handles event dates REST API endpoints
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class EventDatesController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Register the routes for event dates
	 *
	 * @return void
	 */
	public function register_routes() {
		// POST /fair-events/v1/event-dates/ensure-for-post.
		register_rest_route(
			$this->namespace,
			'/event-dates/ensure-for-post',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'ensure_for_post' ),
					'permission_callback' => array( $this, 'ensure_for_post_permissions_check' ),
					'args'                => array(
						'post_id' => array(
							'description'       => __( 'Post ID that should have event data.', 'fair-events' ),
							'type'              => 'integer',
							'required'          => true,
							'sanitize_callback' => 'absint',
							'minimum'           => 1,
						),
					),
				),
			)
		);

		// GET, POST /fair-events/v1/event-dates.
		register_rest_route(
			$this->namespace,
			'/event-dates',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => $this->get_create_update_args(),
				),
			)
		);

		// GET, PUT, DELETE /fair-events/v1/event-dates/{id}.
		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
					'args'                => array(
						'id' => array(
							'description' => __( 'Unique identifier for the event date.', 'fair-events' ),
							'type'        => 'integer',
						),
					),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => $this->get_update_args(),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_item' ),
					'permission_callback' => array( $this, 'delete_item_permissions_check' ),
					'args'                => array(
						'id' => array(
							'description' => __( 'Unique identifier for the event date.', 'fair-events' ),
							'type'        => 'integer',
						),
					),
				),
			)
		);

		// POST /fair-events/v1/event-dates/{id}/create-post - Create WP post and link it.
		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)/create-post',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_post' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => array(
						'id'          => array(
							'description' => __( 'Event date ID to link to.', 'fair-events' ),
							'type'        => 'integer',
						),
						'post_type'   => array(
							'description' => __( 'Post type for the new post.', 'fair-events' ),
							'type'        => 'string',
							'default'     => 'fair_event',
						),
						'post_status' => array(
							'description' => __( 'Status for the new post.', 'fair-events' ),
							'type'        => 'string',
							'default'     => 'draft',
						),
					),
				),
			)
		);

		// POST /fair-events/v1/event-dates/{id}/link-post - Link an existing post.
		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)/link-post',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'link_post' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'id'      => array(
							'description' => __( 'Event date ID.', 'fair-events' ),
							'type'        => 'integer',
						),
						'post_id' => array(
							'description' => __( 'Post ID to link.', 'fair-events' ),
							'type'        => 'integer',
							'required'    => true,
						),
					),
				),
			)
		);

		// DELETE /fair-events/v1/event-dates/{id}/link-post - Unlink a post.
		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)/link-post',
			array(
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'unlink_post' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'id'      => array(
							'description' => __( 'Event date ID.', 'fair-events' ),
							'type'        => 'integer',
						),
						'post_id' => array(
							'description' => __( 'Post ID to unlink.', 'fair-events' ),
							'type'        => 'integer',
							'required'    => true,
						),
					),
				),
			)
		);

		// POST /fair-events/v1/event-dates/{id}/toggle-exdate - Toggle an excluded date on a master event.
		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)/toggle-exdate',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'toggle_exdate' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'id'   => array(
							'description' => __( 'Master event date ID.', 'fair-events' ),
							'type'        => 'integer',
						),
						'date' => array(
							'description'       => __( 'Date to toggle (Y-m-d format).', 'fair-events' ),
							'type'              => 'string',
							'required'          => true,
							'sanitize_callback' => 'sanitize_text_field',
						),
					),
				),
			)
		);

		// POST /fair-events/v1/event-dates/{id}/publication-status - Draft or publish the event and its linked posts.
		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)/publication-status',
			array(
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_publication_status' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'id'                 => array(
							'description' => __( 'Event date ID. A date of a series applies to the whole series.', 'fair-events' ),
							'type'        => 'integer',
						),
						'publication_status' => array(
							'description' => __( 'Publication status to set (publish, draft).', 'fair-events' ),
							'type'        => 'string',
							'required'    => true,
							'enum'        => EventPublication::STATUSES,
						),
					),
				),
			)
		);

		// GET, PUT /fair-events/v1/event-dates/{id}/budget - Read/update the linked finance budget.
		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)/budget',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_budget' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
					'args'                => array(
						'id' => array(
							'description' => __( 'Unique identifier for the event date.', 'fair-events' ),
							'type'        => 'integer',
						),
					),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_budget' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'id'        => array(
							'description' => __( 'Unique identifier for the event date.', 'fair-events' ),
							'type'        => 'integer',
						),
						'budget_id' => array(
							'description'       => __( 'Fair Finance budget ID to link, or null to clear.', 'fair-events' ),
							// Not `required`: WP core's required-param check treats an
							// explicit JSON `null` the same as "missing" and 400s, so a
							// clear request (`{ budget_id: null }`) would be rejected.
							// Absent and explicit null both mean "clear" here, so a
							// default covers the absent case too.
							'type'              => array( 'integer', 'null' ),
							'default'           => null,
							'validate_callback' => function ( $value ) {
								return null === $value || ( is_numeric( $value ) && (int) $value > 0 );
							},
						),
					),
				),
			)
		);

		// GET, PUT /fair-events/v1/event-dates/{id}/booking-message - Read/update
		// the message added to booking confirmation emails (#2126). Kept out
		// of the event date responses, which public-facing code also reads.
		$this->register_message_route(
			'booking-message',
			'booking_message',
			__( 'Message HTML added to booking confirmation emails. An empty string clears it.', 'fair-events' )
		);

		// GET, PUT /fair-events/v1/event-dates/{id}/thank-you-message - Read/update
		// the post-event thank-you email (#2548). Same permissions and series
		// ownership as the booking message.
		$this->register_message_route(
			'thank-you-message',
			'thank_you_message',
			__( 'Message HTML emailed to confirmed attendees after the event ends. An empty string clears it.', 'fair-events' )
		);

		// GET /fair-events/v1/event-dates/{id}/siblings - List sibling occurrences.
		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)/siblings',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_siblings' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
					'args'                => array(
						'id' => array(
							'description' => __( 'Unique identifier for the event date.', 'fair-events' ),
							'type'        => 'integer',
						),
					),
				),
			)
		);

		// GET /fair-events/v1/event-dates/batch - Batch lookup by IDs.
		register_rest_route(
			$this->namespace,
			'/event-dates/batch',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_batch' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
					'args'                => array(
						'ids' => array(
							'description'       => __( 'Comma-separated list of event date IDs.', 'fair-events' ),
							'type'              => 'string',
							'required'          => true,
							'sanitize_callback' => 'sanitize_text_field',
						),
					),
				),
			)
		);

		// GET /fair-events/v1/event-dates/all - Paginated list of all event dates.
		register_rest_route(
			$this->namespace,
			'/event-dates/all',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_all_items' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
					'args'                => array(
						'page'            => array(
							'description' => __( 'Current page of the collection.', 'fair-events' ),
							'type'        => 'integer',
							'default'     => 1,
							'minimum'     => 1,
						),
						'per_page'        => array(
							'description' => __( 'Maximum number of items per page.', 'fair-events' ),
							'type'        => 'integer',
							'default'     => 25,
							'minimum'     => 1,
							'maximum'     => 100,
						),
						'orderby'         => array(
							'description' => __( 'Sort collection by field.', 'fair-events' ),
							'type'        => 'string',
							'default'     => 'start_date',
							'enum'        => array( 'id', 'title', 'start_date', 'link_type', 'occurrence_type' ),
						),
						'order'           => array(
							'description' => __( 'Order sort attribute ascending or descending.', 'fair-events' ),
							'type'        => 'string',
							'default'     => 'desc',
							'enum'        => array( 'asc', 'desc' ),
						),
						'search'          => array(
							'description'       => __( 'Limit results to those matching a string.', 'fair-events' ),
							'type'              => 'string',
							'sanitize_callback' => 'sanitize_text_field',
						),
						'link_type'       => array(
							'description' => __( 'Filter by link type.', 'fair-events' ),
							'type'        => 'string',
							'enum'        => array( 'post', 'external', 'none' ),
						),
						'occurrence_type' => array(
							'description' => __( 'Filter by occurrence type.', 'fair-events' ),
							'type'        => 'string',
							'enum'        => array( 'single', 'master', 'generated' ),
						),
						'venue_id'        => array(
							'description'       => __( 'Filter by venue ID, or "none" for events with no venue.', 'fair-events' ),
							'type'              => 'string',
							'sanitize_callback' => 'sanitize_text_field',
							'validate_callback' => array( $this, 'validate_venue_filter' ),
						),
					),
				),
			)
		);
	}

	/**
	 * Validate the venue_id filter param for get_all_items
	 *
	 * @param string $value Submitted value.
	 * @return bool|WP_Error True when valid, WP_Error otherwise.
	 */
	public function validate_venue_filter( $value ) {
		if ( '' === $value || 'none' === $value || ctype_digit( (string) $value ) ) {
			return true;
		}

		return new WP_Error(
			'rest_invalid_venue_id',
			__( 'venue_id must be "none" or a numeric venue ID.', 'fair-events' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Get arguments for create/update endpoints
	 *
	 * @return array Arguments definition.
	 */
	private function get_create_update_args() {
		return array(
			'title'           => array(
				'description'       => __( 'Event title.', 'fair-events' ),
				'type'              => 'string',
				'required'          => true,
				'sanitize_callback' => 'sanitize_text_field',
			),
			'start_date'      => array(
				'description' => __( 'Site-local start date (Y-m-d).', 'fair-events' ),
				'type'        => array( 'string', 'null' ),
				'required'    => false,
			),
			'end_date'        => array(
				'description' => __( 'Site-local inclusive end date (Y-m-d). Defaults to the start date on create.', 'fair-events' ),
				'type'        => array( 'string', 'null' ),
				'required'    => false,
			),
			'start_time'      => array(
				'description' => __( 'Site-local start time (H:i or H:i:s), or null when not specified.', 'fair-events' ),
				'type'        => array( 'string', 'null' ),
				'required'    => false,
			),
			'end_time'        => array(
				'description' => __( 'Site-local end time (H:i or H:i:s), or null when not specified.', 'fair-events' ),
				'type'        => array( 'string', 'null' ),
				'required'    => false,
			),
			'all_day'         => array(
				'description' => __( 'Whether this is an all-day event.', 'fair-events' ),
				'type'        => 'boolean',
				'required'    => false,
			),
			'venue_id'        => array(
				'description' => __( 'Venue ID.', 'fair-events' ),
				'type'        => array( 'integer', 'null' ),
				'required'    => false,
			),
			'address'         => array(
				'description'       => __( 'Free-text address, used as a fallback when no venue is selected.', 'fair-events' ),
				'type'              => array( 'string', 'null' ),
				'required'          => false,
				'sanitize_callback' => 'sanitize_textarea_field',
			),
			'link_type'       => array(
				'description' => __( 'Link type (post, external, none).', 'fair-events' ),
				'type'        => 'string',
				'required'    => false,
				'default'     => 'none',
				'enum'        => array( 'post', 'external', 'none' ),
			),
			'external_url'    => array(
				'description'       => __( 'External URL for the event.', 'fair-events' ),
				'type'              => 'string',
				'required'          => false,
				'sanitize_callback' => array( $this, 'sanitize_external_url' ),
			),
			'attendance_mode' => array(
				'description' => __( 'Attendance mode (in_person, online, hybrid).', 'fair-events' ),
				'type'        => 'string',
				'required'    => false,
				'default'     => 'in_person',
				'enum'        => array( 'in_person', 'online', 'hybrid' ),
			),
			'joining_link'    => array(
				'description'       => __( 'Public joining URL for online/hybrid events. Falls back to the event page URL when empty.', 'fair-events' ),
				'type'              => array( 'string', 'null' ),
				'required'          => false,
				'sanitize_callback' => 'esc_url_raw',
				'validate_callback' => array( $this, 'validate_joining_link' ),
			),
			'rrule'           => array(
				'description'       => __( 'Recurrence rule in RRULE format.', 'fair-events' ),
				'type'              => array( 'string', 'null' ),
				'required'          => false,
				'sanitize_callback' => 'sanitize_text_field',
			),
			'recurrence_mode' => array(
				'description' => __( 'Recurrence shape: none (single date), rule (RRULE-based), or manual (hand-picked dates).', 'fair-events' ),
				'type'        => 'string',
				'required'    => false,
				'enum'        => array( 'none', 'rule', 'manual' ),
			),
			'manual_dates'    => array(
				'description'       => __( 'Hand-picked occurrence dates (Y-m-d) for a manual-mode series. The earliest date becomes the master.', 'fair-events' ),
				'type'              => 'array',
				'required'          => false,
				'items'             => array(
					'type'   => 'string',
					'format' => 'date',
				),
				'validate_callback' => array( $this, 'validate_manual_dates' ),
			),
			'categories'      => array(
				'description' => __( 'Category term IDs.', 'fair-events' ),
				'type'        => 'array',
				'required'    => false,
				'items'       => array( 'type' => 'integer' ),
			),
		);
	}

	/**
	 * Sanitize a submitted external event URL.
	 *
	 * Meetup appends tracking parameters (`?slug=…&eventId=…`) to copied
	 * event links, and their `eventId` can name a different event than the
	 * path. A Meetup event-page link is saved without its query so it points
	 * at the event in its path; the fragment is kept. Other links, including
	 * non-event Meetup pages, keep their query.
	 *
	 * @param mixed $value Submitted value.
	 * @return string Sanitized URL.
	 */
	public function sanitize_external_url( $value ) {
		$url = esc_url_raw( (string) $value );

		// Only one copy of a shared class loads per request; an older copy
		// from another plugin may lack MeetupEventData (PHP_PATTERNS.md).
		if ( ! class_exists( MeetupEventData::class ) || null === MeetupEventData::event_id_from_url( $url ) ) {
			return $url;
		}

		$query_start = strpos( $url, '?' );
		if ( false === $query_start ) {
			return $url;
		}

		$fragment_start = strpos( $url, '#', $query_start );
		$fragment       = false === $fragment_start ? '' : substr( $url, $fragment_start );

		return substr( $url, 0, $query_start ) . $fragment;
	}

	/**
	 * Get args for update requests (all fields optional)
	 *
	 * @return array Update endpoint arguments.
	 */
	private function get_update_args() {
		$args = $this->get_create_update_args();

		// For updates, title is optional.
		$args['title']['required'] = false;

		// event_id only ever worked on update (create_item() never read it,
		// and EventDates::create_standalone() hard-codes event_id => null).
		$args['event_id'] = array(
			'description' => __( 'Linked post ID.', 'fair-events' ),
			'type'        => array( 'integer', 'null' ),
			'required'    => false,
		);

		// Only a date of a series inherits timing, so update-only.
		$args['inherit_timing'] = array(
			'description' => __( 'Timing groups of a date of a series to reset to the series values: "dates" (start and end date) and "times" (start time, end time and all-day).', 'fair-events' ),
			'type'        => 'array',
			'required'    => false,
			'items'       => array(
				'type' => 'string',
				'enum' => array_keys( EventTiming::OVERRIDE_GROUPS ),
			),
		);

		// Only meaningful against an existing row's schedule, so update-only.
		$args['excluded_dates'] = array(
			'description'       => __( 'Complete list of dates (Y-m-d) in the regular schedule to keep cancelled. An empty list restores every date.', 'fair-events' ),
			'type'              => 'array',
			'required'          => false,
			'items'             => array(
				'type'   => 'string',
				'format' => 'date',
			),
			'validate_callback' => array( $this, 'validate_excluded_dates' ),
		);

		return $args;
	}

	/**
	 * Validate the shape of the `excluded_dates` param.
	 *
	 * Checks only what the value alone can answer (a list of real Y-m-d
	 * dates). Whether each date belongs to the proposed schedule depends on
	 * the stored row, and is checked by get_excluded_dates_error().
	 *
	 * @param mixed $value Raw param value.
	 * @return true|WP_Error True if valid, WP_Error otherwise.
	 */
	public function validate_excluded_dates( $value ) {
		if ( ! is_array( $value ) ) {
			return new WP_Error(
				'rest_invalid_param',
				__( 'excluded_dates must be an array of Y-m-d dates.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		foreach ( $value as $date ) {
			$parsed = is_string( $date ) && preg_match( '/^\d{4}-\d{2}-\d{2}$/', $date )
				? \DateTime::createFromFormat( 'Y-m-d', $date )
				: false;
			if ( ! $parsed || $parsed->format( 'Y-m-d' ) !== $date ) {
				return new WP_Error(
					'rest_invalid_excluded_date',
					__( 'Each excluded date must be a valid calendar date in Y-m-d format.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}
		}

		return true;
	}

	/**
	 * Check `excluded_dates` against the schedule the request would produce.
	 *
	 * Runs before update_item() writes anything, so a rejected request leaves
	 * the series untouched.
	 *
	 * @param WP_REST_Request $request        Full data about the request.
	 * @param EventDates      $existing       The stored row being updated.
	 * @param string[]        $excluded_dates Requested excluded dates (Y-m-d).
	 * @param array           $timing         Timing the row has after the request.
	 * @return WP_Error|null Error to return, or null when the dates are acceptable.
	 */
	private function get_excluded_dates_error( $request, $existing, $excluded_dates, array $timing ) {
		if ( 'manual' === $request->get_param( 'recurrence_mode' ) || null !== $request->get_param( 'manual_dates' ) ) {
			return new WP_Error(
				'rest_excluded_dates_not_supported',
				__( 'Excluded dates cannot be combined with hand-picked dates.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		if ( 'generated' === $existing->occurrence_type ) {
			return new WP_Error(
				'rest_excluded_dates_not_supported',
				__( 'Excluded dates can only be set on the series, not on one of its dates.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		$rrule = $request->get_param( 'rrule' );
		if ( null === $rrule ) {
			$rrule = $existing->rrule;
		}

		$scheduled = empty( $rrule ) ? array() : RecurrenceService::generate_occurrences( $timing, $rrule );

		if ( empty( $scheduled ) ) {
			return new WP_Error(
				'rest_excluded_dates_not_supported',
				__( 'Excluded dates need a regular schedule.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		$anchors = array_column( $scheduled, 'start_date' );

		foreach ( $excluded_dates as $date ) {
			if ( $date === $anchors[0] ) {
				return new WP_Error(
					'rest_cannot_exclude_master',
					__( 'The original event date cannot be excluded from the series.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}
			if ( ! in_array( $date, $anchors, true ) ) {
				return new WP_Error(
					'rest_excluded_date_not_in_schedule',
					sprintf(
						/* translators: %s: date in Y-m-d format. */
						__( '%s is not part of this schedule.', 'fair-events' ),
						$date
					),
					array( 'status' => 400 )
				);
			}
		}

		return null;
	}

	/**
	 * Validate the `manual_dates` param for a manual-mode series.
	 *
	 * Rejects malformed/non-calendar dates, duplicate days (a manual series
	 * supports one occurrence per day, same as reconcile_occurrences()'
	 * anchor keying), and lists longer than RecurrenceService::MAX_OCCURRENCES.
	 *
	 * @param mixed           $value   Raw param value.
	 * @param WP_REST_Request $request Full request object.
	 * @param string          $param   Param name.
	 * @return true|WP_Error True if valid, WP_Error otherwise.
	 */
	public function validate_manual_dates( $value, $request, $param ) {
		if ( ! is_array( $value ) ) {
			return new WP_Error(
				'rest_invalid_param',
				__( 'manual_dates must be an array of Y-m-d dates.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		if ( count( $value ) > RecurrenceService::MAX_OCCURRENCES ) {
			return new WP_Error(
				'rest_too_many_manual_dates',
				sprintf(
					/* translators: %d: maximum allowed occurrence count. */
					__( 'A series can have at most %d dates.', 'fair-events' ),
					RecurrenceService::MAX_OCCURRENCES
				),
				array( 'status' => 400 )
			);
		}

		$seen = array();
		foreach ( $value as $date ) {
			if ( ! is_string( $date ) || ! preg_match( '/^\d{4}-\d{2}-\d{2}$/', $date ) ) {
				return new WP_Error(
					'rest_invalid_manual_date',
					__( 'Each manual date must be in Y-m-d format.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}

			$parsed = \DateTime::createFromFormat( 'Y-m-d', $date );
			if ( ! $parsed || $parsed->format( 'Y-m-d' ) !== $date ) {
				return new WP_Error(
					'rest_invalid_manual_date',
					__( 'Each manual date must be a valid calendar date.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}

			if ( isset( $seen[ $date ] ) ) {
				return new WP_Error(
					'rest_duplicate_manual_date',
					__( 'Manual dates must not contain duplicates — only one occurrence per day is supported.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}
			$seen[ $date ] = true;
		}

		return true;
	}

	/**
	 * Validate the `joining_link` param.
	 *
	 * Empty/null is valid (the mode falls back to the event page URL); a
	 * non-empty value must be a well-formed http(s) URL.
	 *
	 * @param mixed $value Raw param value.
	 * @return true|WP_Error True if valid, WP_Error otherwise.
	 */
	public function validate_joining_link( $value ) {
		if ( null === $value || '' === $value ) {
			return true;
		}

		if ( ! is_string( $value ) || ! wp_http_validate_url( $value ) ) {
			return new WP_Error(
				'rest_invalid_joining_link',
				__( 'The joining link must be a valid URL.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		return true;
	}

	/**
	 * Params the client actually sent, without route defaults.
	 *
	 * Route defaults are merged into get_param(), so they cannot tell an
	 * omitted field from one sent with its default value. Sanitized values,
	 * since WordPress sanitizes these sources in place.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return array Sent params.
	 */
	private function get_sent_params( $request ) {
		return array_merge(
			(array) $request->get_query_params(),
			(array) $request->get_body_params(),
			(array) $request->get_json_params()
		);
	}

	/**
	 * Request fields of the retired datetime contract (#1819). A request
	 * that sends any of them is rejected instead of silently ignored.
	 *
	 * @var string[]
	 */
	const RETIRED_TIMING_FIELDS = array( 'start_datetime', 'end_datetime' );

	/**
	 * Resolve the timing a create or update request asks for.
	 *
	 * Takes the canonical fields (start_date, end_date, start_time,
	 * end_time) with update semantics: an omitted field keeps its value and
	 * an explicit null clears it. all_day combines with them; sending a
	 * time for an all-day event is an error. The retired datetime fields
	 * are rejected.
	 *
	 * @param WP_REST_Request $request  Full data about the request.
	 * @param array           $current  Current canonical timing (undated for a create).
	 * @param bool            $creating Whether the request creates the row.
	 * @return array|WP_Error|null Resulting timing, an error, or null when the
	 *                             request leaves the timing alone.
	 */
	private function resolve_request_timing( $request, array $current, $creating ) {
		$sent    = $this->get_sent_params( $request );
		$retired = array_intersect( array_keys( $sent ), self::RETIRED_TIMING_FIELDS );
		if ( $retired ) {
			return new WP_Error(
				'rest_retired_timing_fields',
				sprintf(
					/* translators: %s: comma-separated list of request field names. */
					__( 'These fields are no longer supported: %s. Send start_date, end_date, start_time and end_time instead.', 'fair-events' ),
					implode( ', ', $retired )
				),
				array(
					'status' => 400,
					'fields' => array_values( $retired ),
				)
			);
		}

		$canonical = array_intersect_key( $sent, array_flip( array( 'start_date', 'end_date', 'start_time', 'end_time' ) ) );
		$all_day   = isset( $sent['all_day'] ) ? array( 'all_day' => (bool) $request->get_param( 'all_day' ) ) : array();

		if ( $canonical ) {
			$changes = EventTiming::normalize_changes( $canonical );
			if ( is_string( $changes ) ) {
				return $this->timing_error( $changes );
			}

			$all_day_after = $all_day ? $all_day['all_day'] : $current['all_day'];
			if ( $all_day_after && ( ! empty( $changes['start_time'] ) || ! empty( $changes['end_time'] ) ) ) {
				return $this->timing_error( 'all_day_times' );
			}

			if ( $creating && ! array_key_exists( 'end_date', $changes ) && ! empty( $changes['start_date'] ) ) {
				$changes['end_date'] = $changes['start_date'];
			}

			$timing = EventTiming::merge( $current, array_merge( $changes, $all_day ) );
		} elseif ( $all_day ) {
			$timing = EventTiming::merge( $current, $all_day );
		} else {
			return null;
		}

		$error = EventTiming::validate( $timing );

		return $error ? $this->timing_error( $error ) : $timing;
	}

	/**
	 * REST error for an EventTiming error code.
	 *
	 * @param string $code EventTiming error code.
	 * @return WP_Error Error with status 400.
	 */
	private function timing_error( $code ) {
		$messages = array(
			'invalid_date'          => __( 'Dates must be valid calendar dates in YYYY-MM-DD format.', 'fair-events' ),
			'invalid_time'          => __( 'Times must be valid 24-hour times in HH:MM or HH:MM:SS format.', 'fair-events' ),
			'start_date_required'   => __( 'A start date is required when an end date or a time is set.', 'fair-events' ),
			'all_day_times'         => __( 'All-day events cannot have a start or end time.', 'fair-events' ),
			'end_date_before_start' => __( 'The end date cannot be before the start date.', 'fair-events' ),
			'end_time_before_start' => __( 'The end time cannot be before the start time.', 'fair-events' ),
		);

		return new WP_Error(
			'rest_invalid_event_timing',
			$messages[ $code ] ?? $messages['invalid_date'],
			array(
				'status' => 400,
				'reason' => $code,
			)
		);
	}

	/**
	 * Resolve how a request changes the timing overrides of a date of a
	 * series.
	 *
	 * Each override group (see EventTiming::OVERRIDE_GROUPS) whose values
	 * the request changes becomes the occurrence's own, including a time
	 * cleared with null. `inherit_timing` gives a group back to the series:
	 * its values are copied from the series for the occurrence's anchor
	 * date. A group cannot be changed and inherited at once.
	 *
	 * @param WP_REST_Request $request    Full data about the request.
	 * @param EventDates      $existing   The stored row being updated.
	 * @param array|null      $new_timing Requested timing, or null when unchanged.
	 * @return array|WP_Error|null Resulting 'timing' and override 'markers'
	 *                             (columns to write), an error, or null when
	 *                             the overrides stay as they are.
	 */
	private function resolve_override_changes( $request, $existing, $new_timing ) {
		$inherit = $request->get_param( 'inherit_timing' );
		$inherit = is_array( $inherit ) ? array_values( array_unique( $inherit ) ) : array();

		if ( 'generated' !== $existing->occurrence_type || ! $existing->master_id ) {
			if ( $inherit ) {
				return new WP_Error(
					'rest_inherit_timing_not_supported',
					__( 'Only a date of a series can inherit its timing from the series.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}
			return null;
		}

		$current   = $existing->get_timing();
		$timing    = $new_timing ?? $current;
		$changed   = EventTiming::changed_groups( $current, $timing );
		$overrides = $existing->timing_overrides;

		foreach ( $changed as $group => $is_changed ) {
			if ( $is_changed ) {
				$overrides[ $group ] = true;
			}
		}

		if ( $inherit ) {
			foreach ( $inherit as $group ) {
				if ( $changed[ $group ] ) {
					return new WP_Error(
						'rest_inherit_timing_conflict',
						__( 'A timing group cannot be changed and reset to the series in the same request.', 'fair-events' ),
						array(
							'status' => 400,
							'group'  => $group,
						)
					);
				}
				$overrides[ $group ] = false;
			}

			$master = EventDates::get_by_id( $existing->master_id );
			if ( ! $master ) {
				return new WP_Error(
					'rest_event_date_not_found',
					__( 'The series of this date could not be found.', 'fair-events' ),
					array( 'status' => 404 )
				);
			}

			$anchor = $existing->recurrence_anchor ?? $current['start_date'];
			$timing = EventTiming::resolve_occurrence( $master->get_timing(), $anchor, $timing, $overrides );
			$error  = EventTiming::validate( $timing );
			if ( $error ) {
				return $this->timing_error( $error );
			}
		}

		$markers = array();
		foreach ( EventTiming::OVERRIDE_COLUMNS as $group => $column ) {
			if ( $overrides[ $group ] !== $existing->timing_overrides[ $group ] ) {
				$markers[ $column ] = $overrides[ $group ] ? 1 : 0;
			}
		}

		if ( ! $markers && ! $inherit ) {
			return null;
		}

		return array(
			'timing'  => $timing,
			'markers' => $markers,
		);
	}

	/**
	 * Refuse a series change that dates with their own timing cannot
	 * follow.
	 *
	 * Works out the schedule update_item() would produce — the same
	 * branches it takes — and checks it with
	 * RecurrenceService::find_override_conflicts() before anything is
	 * written.
	 *
	 * @param WP_REST_Request $request        Full data about the request.
	 * @param EventDates      $existing       The stored row being updated.
	 * @param array|null      $new_timing     Requested timing, or null when unchanged.
	 * @param string[]|null   $excluded_dates Requested excluded dates, or null.
	 * @return WP_Error|null Error with status 409 listing the `conflicts`, or null.
	 */
	private function get_override_conflict_error( $request, $existing, $new_timing, $excluded_dates ) {
		$master_id      = (int) $existing->id;
		$timing         = $new_timing ?? $existing->get_timing();
		$timing_changed = $new_timing && $new_timing !== $existing->get_timing();
		$rrule          = $request->get_param( 'rrule' );
		$rrule_changed  = null !== $rrule || null !== $excluded_dates;
		$manual_dates   = $request->get_param( 'manual_dates' );
		$proposed       = array();

		if ( 'manual' === $request->get_param( 'recurrence_mode' ) && is_array( $manual_dates ) ) {
			if ( 'generated' === $existing->occurrence_type && $existing->master_id ) {
				$master_id = (int) $existing->master_id;
				$master    = EventDates::get_by_id( $master_id );
				$timing    = $master ? $master->get_timing() : null;
			}
			$proposed = $timing ? RecurrenceService::build_manual_occurrences( $timing, $manual_dates ) : array();
		} elseif ( 'generated' !== $existing->occurrence_type ) {
			if ( 'manual' === $existing->recurrence_mode && ! $rrule_changed && $timing_changed ) {
				$proposed = RecurrenceService::build_manual_occurrences(
					$timing,
					array_merge( array( $timing['start_date'] ), $this->get_child_anchors( $master_id ) )
				);
			} elseif ( $rrule_changed || ( $timing_changed && 'master' === $existing->occurrence_type ) ) {
				$effective_rrule = null !== $rrule ? (string) $rrule : (string) $existing->rrule;
				$proposed        = '' === $effective_rrule
					? array()
					: RecurrenceService::generate_occurrences( $timing, $effective_rrule, null, (array) $excluded_dates );
			}
		}

		if ( count( $proposed ) < 2 ) {
			return null;
		}

		$conflicts = RecurrenceService::find_override_conflicts( $master_id, array_slice( $proposed, 1 ) );
		if ( ! $conflicts ) {
			return null;
		}

		return new WP_Error(
			'rest_occurrence_override_conflict',
			__( 'Some dates of this series have their own timing that cannot be combined with this change. Change those dates, or reset their timing to the series, first.', 'fair-events' ),
			array(
				'status'    => 409,
				'conflicts' => $conflicts,
			)
		);
	}

	/**
	 * Anchor dates of a series' generated rows, active and cancelled.
	 *
	 * @param int $master_id Master event date row ID.
	 * @return string[] Anchor dates (Y-m-d).
	 */
	private function get_child_anchors( $master_id ) {
		return array_map(
			static function ( $child ) {
				return $child->recurrence_anchor ?? $child->start_date;
			},
			EventDates::get_generated_by_master_id( $master_id, true )
		);
	}

	/**
	 * Canonical timing fields for a response.
	 *
	 * @param array $timing Canonical timing.
	 * @return array start_date, end_date, start_time, end_time and
	 *               calendar_export_eligible.
	 */
	private function prepare_timing( array $timing ) {
		return array(
			'start_date'               => $timing['start_date'],
			'end_date'                 => $timing['end_date'],
			'start_time'               => $timing['start_time'],
			'end_time'                 => $timing['end_time'],
			'calendar_export_eligible' => EventTiming::is_calendar_exportable( $timing ),
		);
	}

	/**
	 * Create a standalone event date
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function create_item( $request ) {
		$title           = $request->get_param( 'title' );
		$venue_id        = $request->get_param( 'venue_id' );
		$link_type       = $request->get_param( 'link_type' ) ?? 'none';
		$external_url    = $request->get_param( 'external_url' );
		$attendance_mode = $request->get_param( 'attendance_mode' ) ?? 'in_person';
		$joining_link    = $request->get_param( 'joining_link' );

		if ( empty( $title ) || '' === trim( $title ) ) {
			return new WP_Error(
				'rest_invalid_title',
				__( 'Event title is required.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		$timing = $this->resolve_request_timing( $request, EventTiming::undated(), true );
		if ( is_wp_error( $timing ) ) {
			return $timing;
		}

		if ( ! $timing || empty( $timing['start_date'] ) ) {
			return new WP_Error(
				'rest_invalid_start',
				__( 'A start date is required.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		$data = array_merge(
			$timing,
			array(
				'title'           => $title,
				'link_type'       => $link_type,
				'external_url'    => $external_url,
				'attendance_mode' => $attendance_mode,
				'joining_link'    => $joining_link,
			)
		);

		/**
		 * Filters the row data of an event date about to be created.
		 *
		 * Runs before anything is stored, so an extension can validate its
		 * own request fields and refuse the whole creation with a WP_Error,
		 * or add columns that are stored in the same insert (for example
		 * `organizer_id`, #2305).
		 *
		 * @param array           $data    Row data for EventDates::create_standalone().
		 * @param WP_REST_Request $request Create request.
		 */
		$data = apply_filters( 'fair_events_create_event_date_data', $data, $request );
		if ( is_wp_error( $data ) ) {
			return $data;
		}

		$id = EventDates::create_standalone( $data );

		if ( ! $id ) {
			return new WP_Error(
				'rest_event_date_creation_failed',
				__( 'Failed to create event date.', 'fair-events' ),
				array( 'status' => 500 )
			);
		}

		// Set venue if provided.
		if ( $venue_id ) {
			EventDates::update_by_id( $id, array( 'venue_id' => $venue_id ) );
		}

		// Regenerate recurrence occurrences if rrule is provided.
		$rrule = $request->get_param( 'rrule' );
		if ( ! empty( $rrule ) ) {
			EventDates::update_by_id( $id, array( 'rrule' => $rrule ) );
			RecurrenceService::regenerate_standalone_occurrences( $id, $rrule );
		}

		// Set a hand-picked (manual) occurrence list, if provided.
		$recurrence_mode = $request->get_param( 'recurrence_mode' );
		$manual_dates    = $request->get_param( 'manual_dates' );
		$is_manual       = 'manual' === $recurrence_mode && ! empty( $manual_dates );
		if ( $is_manual ) {
			RecurrenceService::set_manual_occurrences( $id, $manual_dates );
		}

		// Set categories for standalone event date.
		$categories = $request->get_param( 'categories' );
		if ( is_array( $categories ) ) {
			$this->set_standalone_categories( $id, $categories );

			// Propagate categories to generated occurrences.
			if ( ! empty( $rrule ) || $is_manual ) {
				$generated = EventDates::get_generated_by_master_id( $id, true );
				foreach ( $generated as $occ ) {
					$this->set_standalone_categories( $occ->id, $categories );
				}
			}
		}

		$event_date = EventDates::get_by_id( $id );

		return new WP_REST_Response( $this->prepare_event_date( $event_date ), 201 );
	}

	/**
	 * Get event dates
	 *
	 * By default returns unlinked events. Pass include_linked=true to include all events.
	 * Supports search, per_page, and include_sources parameters. Pass event_id to
	 * short-circuit to that event's dates (master + generated occurrences),
	 * bypassing every other filter/pagination param.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response Response object.
	 */
	public function get_items( $request ) {
		$event_id = $request->get_param( 'event_id' );
		if ( $event_id ) {
			$event_dates = EventDates::get_all_by_event_id( (int) $event_id );

			$items = array();
			foreach ( $event_dates as $event_date ) {
				$items[] = $this->prepare_event_date( $event_date );
			}

			return new WP_REST_Response( $items, 200 );
		}

		$include_linked  = $request->get_param( 'include_linked' );
		$search          = $request->get_param( 'search' );
		$per_page        = $request->get_param( 'per_page' );
		$include_sources = $request->get_param( 'include_sources' );

		// Get local event dates.
		if ( $search ) {
			$event_dates = $this->search_event_dates( $search, $per_page ? (int) $per_page * 2 : 50 );
		} elseif ( $include_linked ) {
			$event_dates = $this->get_all_master_event_dates();
		} else {
			$event_dates = EventDates::get_unlinked();
		}

		$items = array();
		foreach ( $event_dates as $event_date ) {
			$items[] = $this->prepare_event_date( $event_date );
		}

		// Include events from enabled event sources.
		if ( $include_sources && $search ) {
			// Collect local display_urls for deduplication.
			$local_urls = array();
			foreach ( $items as $item ) {
				if ( ! empty( $item['display_url'] ) ) {
					$local_urls[ $item['display_url'] ] = true;
				}
			}

			$source_events = $this->search_source_events( $search, $local_urls );
			$items         = array_merge( $items, $source_events );
		}

		// Apply per_page limit.
		if ( $per_page && count( $items ) > (int) $per_page ) {
			$items = array_slice( $items, 0, (int) $per_page );
		}

		return new WP_REST_Response( $items, 200 );
	}

	/**
	 * Check whether the current user may ensure event data for a post.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool|WP_Error Permission result.
	 */
	public function ensure_for_post_permissions_check( $request ) {
		$post_id = absint( $request->get_param( 'post_id' ) );
		$post    = get_post( $post_id );

		if ( ! $post ) {
			return new WP_Error(
				'rest_post_not_found',
				__( 'Post not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		if ( ! in_array( $post->post_type, Settings::get_enabled_post_types(), true ) ) {
			return new WP_Error(
				'rest_invalid_post_type',
				__( 'The specified post type is not enabled.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		if ( ! current_user_can( 'edit_post', $post_id ) ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'You do not have permission to edit this post.', 'fair-events' ),
				array( 'status' => 403 )
			);
		}

		return true;
	}

	/**
	 * Ensure a post has an event-date record.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object.
	 */
	public function ensure_for_post( $request ) {
		$post_id    = absint( $request->get_param( 'post_id' ) );
		$event_date = EventDateForPost::ensure( $post_id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_creation_failed',
				__( 'Failed to create event data.', 'fair-events' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response( $this->prepare_event_date( $event_date ), 200 );
	}

	/**
	 * Search event dates by title
	 *
	 * @param string $search Search term.
	 * @param int    $limit  Maximum number of results.
	 * @return EventDates[] Array of matching EventDates objects.
	 */
	private function search_event_dates( $search, $limit ) {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		$results = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT * FROM %i WHERE title LIKE %s AND occurrence_type IN ('single', 'master') ORDER BY start_date DESC, start_time DESC LIMIT %d",
				$table_name,
				'%' . $wpdb->esc_like( $search ) . '%',
				$limit
			)
		);

		if ( ! $results ) {
			return array();
		}

		$dates = array();
		foreach ( $results as $result ) {
			$dates[] = EventDates::get_by_id( (int) $result->id );
		}

		return array_filter( $dates );
	}

	/**
	 * Search events from all enabled event sources
	 *
	 * @param string $search    Search term.
	 * @param array  $local_urls URLs already present in local results for deduplication.
	 * @return array Array of event data matching the typeahead format.
	 */
	private function search_source_events( $search, $local_urls ) {
		$repository = new EventSourceRepository();
		$sources    = $repository->get_all( true );
		$results    = array();

		foreach ( $sources as $source ) {
			foreach ( $source['data_sources'] as $data_source ) {
				// Skip categories type — local search already covers these.
				if ( 'categories' === $data_source['source_type'] ) {
					continue;
				}

				$events = $this->fetch_data_source_events( $source['id'], $data_source );

				foreach ( $events as $event ) {
					$title = $event['summary'] ?? '';
					$url   = $event['url'] ?? '';

					// Filter by search term and require a URL.
					if ( empty( $url ) || false === stripos( $title, $search ) ) {
						continue;
					}

					// Skip duplicates already in local results.
					if ( isset( $local_urls[ $url ] ) ) {
						continue;
					}

					$local_urls[ $url ] = true;

					$timing = isset( $event['timing'] ) && is_array( $event['timing'] )
						? $event['timing']
						: EventTiming::from_datetimes( $event['start'] ?? null, $event['end'] ?? null, ! empty( $event['all_day'] ) );

					$results[] = array_merge(
						array(
							'id'    => 'source_' . ( $event['uid'] ?? md5( $url ) ),
							'title' => $title,
						),
						$this->prepare_timing( $timing ),
						array(
							'all_day'     => (bool) $timing['all_day'],
							'display_url' => $url,
						)
					);
				}
			}
		}

		return $results;
	}

	/**
	 * Fetch events from a single data source with transient caching
	 *
	 * @param int   $source_id   Event source ID.
	 * @param array $data_source Data source configuration.
	 * @return array Array of parsed events.
	 */
	private function fetch_data_source_events( $source_id, $data_source ) {
		$cache_key = 'fair_events_src_' . $source_id . '_' . md5( wp_json_encode( $data_source ) );
		$cached    = get_transient( $cache_key );

		if ( false !== $cached ) {
			return $cached;
		}

		$events = array();

		if ( 'ical_url' === $data_source['source_type'] ) {
			$url = $data_source['config']['url'] ?? '';
			if ( ! empty( $url ) ) {
				$events = ICalParser::fetch_and_parse( $url );
			}
		} elseif ( 'fair_events_api' === $data_source['source_type'] ) {
			$url = $data_source['config']['url'] ?? '';
			if ( ! empty( $url ) ) {
				$events = FairEventsApiParser::fetch_and_parse( $url );
			}
		}

		set_transient( $cache_key, $events, HOUR_IN_SECONDS );

		return $events;
	}

	/**
	 * Get all master/single event dates (including linked ones)
	 *
	 * @return EventDates[] Array of EventDates objects.
	 */
	private function get_all_master_event_dates() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		$results = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT * FROM %i WHERE occurrence_type IN ('single', 'master') ORDER BY start_date DESC, start_time DESC",
				$table_name
			)
		);

		if ( ! $results ) {
			return array();
		}

		$dates = array();
		foreach ( $results as $result ) {
			$dates[] = EventDates::get_by_id( (int) $result->id );
		}

		return array_filter( $dates );
	}

	/**
	 * Get single event date
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_item( $request ) {
		$id         = (int) $request->get_param( 'id' );
		$event_date = EventDates::get_by_id( $id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		$data = $this->prepare_event_date( $event_date );
		// Only the single-event read carries this: Manage Event uses it to
		// show the Schedule tab. A series keeps its schedule on the master,
		// so an occurrence reports its series' setting.
		$data['schedule_enabled'] = EventSchedule::is_enabled( EventSchedule::config_event_date_id( $event_date ) );

		return new WP_REST_Response( $data, 200 );
	}

	/**
	 * Get sibling occurrences for a recurring event
	 *
	 * Resolves the master occurrence for the given event date, then returns
	 * the master plus all of its generated occurrences (single/standalone
	 * events return just themselves).
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_siblings( $request ) {
		$id         = (int) $request->get_param( 'id' );
		$event_date = EventDates::get_by_id( $id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		$master_id = ( 'generated' === $event_date->occurrence_type && $event_date->master_id )
			? $event_date->master_id
			: $event_date->id;

		$siblings = EventDates::get_all_by_master_id( $master_id );

		$items = array();
		foreach ( $siblings as $sibling ) {
			$items[] = array(
				'id'              => $sibling->id,
				'start_date'      => $sibling->start_date,
				'start_time'      => $sibling->start_time,
				'end_date'        => $sibling->end_date,
				'end_time'        => $sibling->end_time,
				'all_day'         => (bool) $sibling->all_day,
				'occurrence_type' => $sibling->occurrence_type,
			);
		}

		return new WP_REST_Response( $items, 200 );
	}

	/**
	 * Get multiple event dates by IDs (batch lookup)
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response Response object.
	 */
	public function get_batch( $request ) {
		$ids_param = $request->get_param( 'ids' );
		$ids       = array_filter( array_map( 'intval', explode( ',', $ids_param ) ) );

		if ( empty( $ids ) ) {
			return new WP_REST_Response( array(), 200 );
		}

		$results = array();
		foreach ( $ids as $id ) {
			$event_date = EventDates::get_by_id( $id );
			if ( $event_date ) {
				$results[] = array_merge(
					array(
						'id'          => (int) $event_date->id,
						'title'       => $event_date->get_display_title(),
						'display_url' => $event_date->get_display_url(),
					),
					$this->prepare_timing( $event_date->get_timing() ),
					array( 'all_day' => (bool) $event_date->all_day )
				);
			}
		}

		return new WP_REST_Response( $results, 200 );
	}

	/**
	 * Update event date
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function update_item( $request ) {
		$id       = (int) $request->get_param( 'id' );
		$existing = EventDates::get_by_id( $id );

		if ( ! $existing ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		$new_timing = $this->resolve_request_timing( $request, $existing->get_timing(), false );
		if ( is_wp_error( $new_timing ) ) {
			return $new_timing;
		}

		// A date of a series owns each timing group the request changes, and
		// gives back each group it asks to inherit (see EventTiming::OVERRIDE_GROUPS).
		$override_changes = $this->resolve_override_changes( $request, $existing, $new_timing );
		if ( is_wp_error( $override_changes ) ) {
			return $override_changes;
		}
		if ( $override_changes ) {
			$new_timing = $override_changes['timing'];
		}

		// Null when the request leaves exclusions alone; an array (even empty) is
		// the complete selection for the schedule this request produces.
		$excluded_dates = $request->get_param( 'excluded_dates' );
		if ( is_array( $excluded_dates ) ) {
			$excluded_dates       = array_values( array_unique( $excluded_dates ) );
			$excluded_dates_error = $this->get_excluded_dates_error( $request, $existing, $excluded_dates, $new_timing ?? $existing->get_timing() );
			if ( $excluded_dates_error ) {
				return $excluded_dates_error;
			}
		} else {
			$excluded_dates = null;
		}

		$conflict_error = $this->get_override_conflict_error( $request, $existing, $new_timing, $excluded_dates );
		if ( $conflict_error ) {
			return $conflict_error;
		}

		$update_data       = array();
		$newly_linked      = false;
		$recurrence_impact = null;

		$title = $request->get_param( 'title' );
		if ( null !== $title ) {
			if ( '' === trim( $title ) ) {
				return new WP_Error(
					'rest_invalid_title',
					__( 'Event title is required.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}
			$update_data['title'] = $title;
		}

		$timing_changed = $new_timing && $new_timing !== $existing->get_timing();
		if ( $timing_changed ) {
			$update_data = array_merge( $update_data, $new_timing );
		}
		if ( $override_changes ) {
			$update_data = array_merge( $update_data, $override_changes['markers'] );
		}

		if ( $request->has_param( 'venue_id' ) ) {
			$update_data['venue_id'] = $request->get_param( 'venue_id' );
		}

		if ( $request->has_param( 'address' ) ) {
			$address                = $request->get_param( 'address' );
			$update_data['address'] = ( null === $address || '' === $address ) ? null : $address;
		}

		$link_type = $request->get_param( 'link_type' );
		if ( null !== $link_type ) {
			$update_data['link_type'] = $link_type;
		}

		$external_url = $request->get_param( 'external_url' );
		if ( null !== $external_url ) {
			$update_data['external_url'] = $external_url;
		}

		$attendance_mode = $request->get_param( 'attendance_mode' );
		if ( null !== $attendance_mode ) {
			$update_data['attendance_mode'] = $attendance_mode;
		}

		if ( $request->has_param( 'joining_link' ) ) {
			$joining_link                = $request->get_param( 'joining_link' );
			$update_data['joining_link'] = ( null === $joining_link || '' === $joining_link ) ? null : $joining_link;
		}

		$event_id = $request->get_param( 'event_id' );
		if ( null !== $event_id ) {
			if ( $existing->event_id ) {
				EventDates::get_category_ids( $id );
			}
			$new_event_id            = $event_id ? absint( $event_id ) : null;
			$update_data['event_id'] = $new_event_id;
			$newly_linked            = $new_event_id && ! $existing->event_id;

			if ( $new_event_id ) {
				if ( $existing->event_id && $new_event_id !== (int) $existing->event_id ) {
					PostTranslationLinks::unlink_group( $existing, $existing->event_id );
					$existing = EventDates::get_by_id( $id );
				}
				PostTranslationLinks::link_group( $existing, $new_event_id );
				EventDates::update_by_id( $id, array( 'event_id' => $new_event_id ) );
				if ( 'master' === $existing->occurrence_type ) {
					$this->propagate_event_id_to_children( $id, $new_event_id );
				}
			} elseif ( $existing->event_id ) {
				PostTranslationLinks::unlink_group( $existing, $existing->event_id );
			}
			$linked_after_sync       = EventDates::get_by_id( $id );
			$update_data['event_id'] = $linked_after_sync->event_id;
		}

		$rrule = $request->get_param( 'rrule' );
		if ( null !== $rrule ) {
			$update_data['rrule'] = $rrule ? $rrule : null;
		} elseif ( null !== $excluded_dates ) {
			// Exclusions sent on their own still have to be reconciled: keep the
			// stored rule so the regenerate branch below runs.
			$update_data['rrule'] = $existing->rrule;
		}

		if ( ! empty( $update_data ) ) {
			$success = EventDates::update_by_id( $id, $update_data );

			if ( ! $success ) {
				return new WP_Error(
					'rest_event_date_update_failed',
					__( 'Failed to update event date.', 'fair-events' ),
					array( 'status' => 500 )
				);
			}

			// Determine the effective event_id after update.
			$effective_event_id = isset( $update_data['event_id'] ) ? $update_data['event_id'] : $existing->event_id;

			// Sync title to linked post when title changes.
			if ( $effective_event_id && isset( $update_data['title'] ) ) {
				wp_update_post(
					array(
						'ID'         => $effective_event_id,
						'post_title' => $update_data['title'],
					)
				);
			}

			// Regenerate recurrence occurrences when rrule or dates change.
			// array_key_exists (not isset): clearing a series sends rrule: ''
			// which normalizes to a null $update_data['rrule'] above, and
			// isset() would treat that null as "unchanged" and skip the
			// regenerate branch, orphaning the generated occurrences.
			$rrule_changed = array_key_exists( 'rrule', $update_data );

			$dates_changed_on_recurring = $timing_changed && ( 'master' === $existing->occurrence_type || $rrule_changed );

			if ( 'manual' === $existing->recurrence_mode && ! $rrule_changed && $dates_changed_on_recurring ) {
				// A manual (hand-picked-dates) master's own start/end changed via a
				// plain field edit (e.g. the Event Details start-date field), not via
				// the recurrence_mode/manual_dates params handled below. Reflow the
				// shared time-of-day + duration across the existing hand-picked dates
				// instead of falling into the rrule-regenerate branch below, which
				// would treat the manual master's null rrule as "series ended" and
				// wipe the whole series (#979).
				$existing_dates = array_merge(
					array( $new_timing['start_date'] ),
					$this->get_child_anchors( $id )
				);
				RecurrenceService::set_manual_occurrences( $id, $existing_dates );
			} elseif ( $rrule_changed || $dates_changed_on_recurring ) {
				// Not `??`: a cleared rule is a null $update_data['rrule'], which
				// would fall back to the stored rule and rebuild the series the
				// request asked to end. An empty string ends it explicitly.
				$effective_rrule = $rrule_changed ? (string) $update_data['rrule'] : $existing->rrule;

				// Classify the impact before applying, for informational purposes —
				// removed occurrences are soft-cancelled (their id and any
				// dependents survive), so this is no longer a destructive change
				// to guard against.
				$recurrence_impact = null;
				if ( ! empty( $effective_rrule ) ) {
					// Excluded dates are not part of the active schedule, so their
					// existing rows (and dependents) are reported as removed.
					$all_proposed = RecurrenceService::generate_occurrences( $timing_changed ? $new_timing : $existing->get_timing(), $effective_rrule, null, (array) $excluded_dates );
					$proposed_gen = array_slice( $all_proposed, 1 );

					$classify_master_id = ( 'generated' === $existing->occurrence_type && $existing->master_id )
						? $existing->master_id
						: $id;

					$recurrence_impact = RecurrenceService::classify_change( $classify_master_id, $proposed_gen );
				}

				$regenerated = $effective_event_id
					? RecurrenceService::regenerate_event_occurrences( $effective_event_id, $effective_rrule, $excluded_dates )
					: RecurrenceService::regenerate_standalone_occurrences( $id, $effective_rrule, $excluded_dates );

				if ( false === $regenerated ) {
					return new WP_Error(
						'rest_event_date_recurrence_failed',
						__( 'Failed to save the series dates.', 'fair-events' ),
						array( 'status' => 500 )
					);
				}
			}

			// Propagate event_id from a master to its existing generated children.
			// event_id is not inherited (NULL-means-inherit only applies to
			// title/venue_id/address/link_type/external_url/capacity,
			// which children resolve against the master at read time) — it matters
			// when a standalone recurring series is linked to a post after its
			// children were already generated.
			if ( 'master' === $existing->occurrence_type && array_key_exists( 'event_id', $update_data ) ) {
				$this->propagate_event_id_to_children( $id, $update_data['event_id'] );
			}

			// Keep the complete selection in the junction table when linking.
			if ( $newly_linked ) {
				$standalone_cat_ids = $this->get_standalone_category_ids( $id );
				if ( ! empty( $standalone_cat_ids ) ) {
					wp_set_post_terms( $effective_event_id, $standalone_cat_ids, 'category' );
				}
			}
		}

		// Set a hand-picked (manual) occurrence list. Not folded into the
		// $update_data block above since recurrence_mode/manual_dates can be
		// sent without any other field changing, and the manual path reads
		// the master's (already-updated) timing itself
		// rather than needing them threaded through here.
		$recurrence_mode = $request->get_param( 'recurrence_mode' );
		$manual_dates    = $request->get_param( 'manual_dates' );
		if ( 'manual' === $recurrence_mode && is_array( $manual_dates ) ) {
			$manual_master_id = ( 'generated' === $existing->occurrence_type && $existing->master_id )
				? $existing->master_id
				: $id;
			$manual_master    = EventDates::get_by_id( $manual_master_id );

			// Classify the impact before applying, for informational purposes
			// only — reconcile_occurrences() soft-cancels stale rows, so
			// there's no destructive-change guard to gate this on.
			$manual_occurrences = RecurrenceService::build_manual_occurrences(
				$manual_master->get_timing(),
				$manual_dates
			);
			$recurrence_impact  = RecurrenceService::classify_change(
				$manual_master_id,
				array_slice( $manual_occurrences, 1 )
			);

			RecurrenceService::set_manual_occurrences( $manual_master_id, $manual_dates );
		}

		// Handle categories parameter.
		$categories = $request->get_param( 'categories' );
		if ( is_array( $categories ) ) {
			// Re-fetch to get latest state after potential link changes.
			$current = EventDates::get_by_id( $id );
			$this->set_standalone_categories( $id, $categories );
			if ( $current->event_id ) {
				wp_set_post_terms( $current->event_id, $categories, 'category' );
			}
		}

		// Propagate categories to generated occurrences for standalone master events.
		$current_for_propagation = EventDates::get_by_id( $id );
		if ( 'master' === $current_for_propagation->occurrence_type ) {
			$master_cat_ids = $this->get_standalone_category_ids( $id );
			$generated      = EventDates::get_generated_by_master_id( $id, true );
			foreach ( $generated as $occ ) {
				$this->set_standalone_categories( $occ->id, $master_cat_ids );
			}
		}

		$event_date = EventDates::get_by_id( $id );

		$response_data = $this->prepare_event_date( $event_date );
		if ( null !== $recurrence_impact ) {
			$response_data['recurrence_impact'] = $recurrence_impact;
		}

		return new WP_REST_Response( $response_data, 200 );
	}

	/**
	 * Delete event date
	 *
	 * Deletes a series with all its dates, or one date of a series for
	 * good. Refused with 409 while registrations, tickets or payments
	 * depend on the deleted dates (see EventDateDeletion).
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function delete_item( $request ) {
		$existing = EventDates::get_by_id( (int) $request->get_param( 'id' ) );

		if ( ! $existing ) {
			return EventDateDeletion::not_found_error();
		}

		$deleted = EventDateDeletion::delete( $existing );

		if ( is_wp_error( $deleted ) ) {
			return $deleted;
		}

		return new WP_REST_Response(
			array(
				'deleted'    => true,
				'event_date' => $this->prepare_event_date( $existing ),
			),
			200
		);
	}

	/**
	 * Create a WordPress post and link it to an event date
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function create_post( $request ) {
		$id          = (int) $request->get_param( 'id' );
		$post_type   = $request->get_param( 'post_type' ) ?? 'fair_event';
		$post_status = $request->get_param( 'post_status' ) ?? 'draft';

		$event_date = EventDates::get_by_id( $id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		// Validate post type is enabled.
		$enabled_post_types = Settings::get_enabled_post_types();
		if ( ! in_array( $post_type, $enabled_post_types, true ) ) {
			return new WP_Error(
				'rest_invalid_post_type',
				__( 'The specified post type is not enabled.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		// The post is linked to this event below, so suspend the automatic
		// event creation for new fair_event posts; it would leave an empty event.
		$auto_create = array( Plugin::instance(), 'auto_create_event_date' );
		$priority    = has_action( 'wp_after_insert_post', $auto_create );
		if ( false !== $priority ) {
			remove_action( 'wp_after_insert_post', $auto_create, $priority );
		}

		try {
			// Create the WordPress post.
			$post_id = wp_insert_post(
				array(
					'post_title'  => $event_date->title ?? __( 'Untitled Event', 'fair-events' ),
					'post_type'   => $post_type,
					'post_status' => $post_status,
				),
				true
			);
		} finally {
			if ( false !== $priority ) {
				add_action( 'wp_after_insert_post', $auto_create, $priority, 3 );
			}
		}

		if ( is_wp_error( $post_id ) ) {
			return new WP_Error(
				'rest_post_creation_failed',
				$post_id->get_error_message(),
				array( 'status' => 500 )
			);
		}

		PostTranslationLinks::link_group( $event_date, $post_id );

		// Copy categories to the new post while retaining the complete selection.
		$standalone_cat_ids = $this->get_standalone_category_ids( $id );
		if ( ! empty( $standalone_cat_ids ) ) {
			wp_set_post_terms( $post_id, $standalone_cat_ids, 'category' );
		}

		$edit_url = get_edit_post_link( $post_id, 'raw' );

		return new WP_REST_Response(
			array(
				'post_id'  => $post_id,
				'edit_url' => $edit_url,
			),
			201
		);
	}

	/**
	 * Link an existing post to an event date
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function link_post( $request ) {
		$id      = (int) $request->get_param( 'id' );
		$post_id = (int) $request->get_param( 'post_id' );

		$event_date = EventDates::get_by_id( $id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		$post = get_post( $post_id );
		if ( ! $post ) {
			return new WP_Error(
				'rest_post_not_found',
				__( 'Post not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		$selected_categories = EventDates::get_category_ids( $id );
		PostTranslationLinks::link_group( $event_date, $post_id );
		if ( ! empty( $selected_categories ) ) {
			wp_set_post_terms( $post_id, $selected_categories, 'category' );
		}

		$event_date = EventDates::get_by_id( $id );

		return new WP_REST_Response( $this->prepare_event_date( $event_date ), 200 );
	}

	/**
	 * Unlink a post from an event date
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function unlink_post( $request ) {
		$id      = (int) $request->get_param( 'id' );
		$post_id = (int) $request->get_param( 'post_id' );

		$event_date = EventDates::get_by_id( $id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		EventDates::get_category_ids( $id );
		PostTranslationLinks::unlink_group( $event_date, $post_id );

		// Return the originally requested event date (occurrence, not master).
		$event_date = EventDates::get_by_id( $id );

		return new WP_REST_Response( $this->prepare_event_date( $event_date ), 200 );
	}

	/**
	 * Detach a post from an event date's link.
	 *
	 * Removes the post from the junction table, and if it was holding the
	 * primary `event_id` slot, promotes the next remaining linked post to
	 * primary or clears the link entirely (event_id => null, link_type =>
	 * 'none') if none remain. Nothing is deleted — a cleared event date
	 * shows up as an ordinary unlinked event afterward. Shared by
	 * unlink_post() and link_post()'s detach-then-relink path.
	 *
	 * @param EventDates $link_event_date Event date the post is currently linked to.
	 * @param int        $post_id         Post ID to detach.
	 * @return void
	 */
	private function detach_post_from_event( $link_event_date, $post_id ) {
		// Remove from junction table.
		EventDates::remove_linked_post( $link_event_date->id, $post_id );

		// If this was the primary post, promote next linked post or clear the link.
		if ( (int) $link_event_date->event_id === $post_id ) {
			$remaining_post_ids = EventDates::get_linked_post_ids( $link_event_date->id );

			if ( ! empty( $remaining_post_ids ) ) {
				// Promote first remaining post to primary.
				$new_primary = $remaining_post_ids[0];
				EventDates::update_by_id( $link_event_date->id, array( 'event_id' => $new_primary ) );
				if ( 'master' === $link_event_date->occurrence_type ) {
					$this->propagate_event_id_to_children( $link_event_date->id, $new_primary );
				}
			} else {
				// No more linked posts, clear event_id and set link_type to none.
				EventDates::update_by_id(
					$link_event_date->id,
					array(
						'event_id'  => null,
						'link_type' => 'none',
					)
				);
				if ( 'master' === $link_event_date->occurrence_type ) {
					$this->propagate_event_id_to_children( $link_event_date->id, null );
				}
			}
		}
	}

	/**
	 * Propagate a master event date's event_id to its existing generated children.
	 *
	 * The event_id column is not inherited at read time (NULL-means-inherit
	 * only applies to title/venue_id/address/link_type/external_url/capacity,
	 * which children resolve against the master when null) — it matters
	 * whenever a standalone recurring series is linked to, relinked, or
	 * unlinked from a post after its children were already generated.
	 *
	 * @param int      $master_id Master event date ID.
	 * @param int|null $event_id  Post ID to propagate, or null to clear.
	 * @return void
	 */
	private function propagate_event_id_to_children( $master_id, $event_id ) {
		foreach ( EventDates::get_generated_by_master_id( $master_id, true ) as $child ) {
			EventDates::update_by_id( $child->id, array( 'event_id' => $event_id ) );
		}
	}

	/**
	 * Toggle the cancelled status of a date within a recurring series
	 *
	 * A single-row status flip: cancel sets status='cancelled' on the instance
	 * row for that date (inserting one first if the rule never materialized a
	 * row for it), restore sets it back to 'active'. Cancelled rows keep their
	 * id, so ticket types/signups attached to them survive.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function toggle_exdate( $request ) {
		$id   = (int) $request->get_param( 'id' );
		$date = $request->get_param( 'date' );

		$master = EventDates::get_by_id( $id );

		if ( ! $master ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		if ( 'master' !== $master->occurrence_type ) {
			return new WP_Error(
				'rest_not_master_event',
				__( 'Dates can only be cancelled on master events.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		// Don't allow cancelling the master's own date.
		if ( $date === $master->start_date ) {
			return new WP_Error(
				'rest_cannot_exclude_master',
				__( 'Cannot cancel the master event date.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		$siblings = EventDates::get_all_by_master_id( $id );

		if ( ! isset( $siblings[ $date ] ) && in_array( $date, DeletedSeriesDate::get_anchors( $id ), true ) ) {
			return new WP_Error(
				'rest_series_date_deleted',
				__( 'This date was permanently deleted from the series.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		if ( isset( $siblings[ $date ] ) ) {
			$row        = $siblings[ $date ];
			$new_status = 'cancelled' === $row->status ? 'active' : 'cancelled';
			EventDates::update_by_id( $row->id, array( 'status' => $new_status ) );
		} else {
			// No row exists for this date yet (a rule occurrence that was never
			// materialized) — insert one directly as cancelled.
			if ( ! is_string( EventTiming::normalize_date( $date ) ) ) {
				return new WP_Error(
					'rest_invalid_date',
					__( 'Invalid date.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}
			$occurrence = EventTiming::for_date( $master->get_timing(), $date );

			if ( $master->event_id ) {
				EventDates::save_occurrence(
					$master->event_id,
					$occurrence,
					null,
					null,
					'generated',
					$id,
					$date,
					'cancelled'
				);
			} else {
				EventDates::create_standalone_occurrence(
					array_merge(
						$occurrence,
						array(
							'master_id'         => $id,
							'recurrence_anchor' => $date,
							'status'            => 'cancelled',
						)
					)
				);
			}
		}

		$updated = EventDates::get_by_id( $id );

		return new WP_REST_Response( $this->prepare_event_date( $updated ), 200 );
	}

	/**
	 * Draft or publish an event together with every post linked to it.
	 *
	 * Applies to the whole event: a request for a date of a series changes the
	 * series. Cancellation, event details, recurrence and signups are not
	 * touched. Capabilities on each linked post are checked by
	 * EventPublication, on top of this route's own permission check.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function update_publication_status( $request ) {
		$id         = (int) $request->get_param( 'id' );
		$event_date = EventDates::get_by_id( $id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		$result = EventPublication::set_status( $event_date, $request->get_param( 'publication_status' ) );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		// Return the originally requested event date (occurrence, not master).
		return new WP_REST_Response( $this->prepare_event_date( EventDates::get_by_id( $id ) ), 200 );
	}

	/**
	 * Get the finance budget linked to an event date.
	 *
	 * Applies to the whole event: a generated occurrence reports the same
	 * budget as its master (see EventBudget::get_budget_id()).
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_budget( $request ) {
		$id         = (int) $request->get_param( 'id' );
		$event_date = EventDates::get_by_id( $id );

		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		if ( ! class_exists( '\FairFinance\Core\Plugin' ) ) {
			return new WP_Error(
				'rest_fair_finance_required',
				__( 'The Fair Finance plugin is required to manage a budget link.', 'fair-events' ),
				array( 'status' => 503 )
			);
		}

		return new WP_REST_Response(
			array( 'budget_id' => EventBudget::get_budget_id( $id ) ),
			200
		);
	}

	/**
	 * Update (or clear) the finance budget linked to an event date.
	 *
	 * Applies to the whole event: EventBudget resolves through the event's
	 * shared linked post, so every occurrence of a series inherits the
	 * change. Financial entries already assigned to a budget are untouched.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function update_budget( $request ) {
		$id        = (int) $request->get_param( 'id' );
		$budget_id = $request->get_param( 'budget_id' );

		$event_date = EventDates::get_by_id( $id );
		if ( ! $event_date ) {
			return new WP_Error(
				'rest_event_date_not_found',
				__( 'Event date not found.', 'fair-events' ),
				array( 'status' => 404 )
			);
		}

		if ( ! class_exists( '\FairFinance\Core\Plugin' ) ) {
			return new WP_Error(
				'rest_fair_finance_required',
				__( 'The Fair Finance plugin is required to manage a budget link.', 'fair-events' ),
				array( 'status' => 503 )
			);
		}

		if ( null !== $budget_id ) {
			$budget_id = (int) $budget_id;
			$budget    = class_exists( '\FairFinance\Models\Budget' ) ? \FairFinance\Models\Budget::get_by_id( $budget_id ) : null;
			if ( ! $budget ) {
				return new WP_Error(
					'rest_budget_not_found',
					__( 'Budget not found.', 'fair-events' ),
					array( 'status' => 404 )
				);
			}

			// An archived budget stays linked but cannot be newly chosen.
			// Fair Finance releases without archiving have no is_active.
			if ( ! ( $budget->is_active ?? true ) && EventBudget::get_budget_id( $id ) !== $budget_id ) {
				return new WP_Error(
					'rest_budget_archived',
					sprintf(
						/* translators: %s: budget name */
						__( 'The budget “%s” is archived. Reactivate it in Fair Finance or choose an active budget.', 'fair-events' ),
						$budget->name
					),
					array( 'status' => 409 )
				);
			}
		}

		if ( ! EventBudget::set_budget_id( $id, $budget_id ) ) {
			return new WP_Error(
				'rest_event_not_linked',
				__( 'This event has no linked page, so it cannot store a budget.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		return new WP_REST_Response(
			array( 'budget_id' => EventBudget::get_budget_id( $id ) ),
			200
		);
	}

	/**
	 * Get the booking confirmation message that applies to an event date.
	 *
	 * A series occurrence answers with its series' message and names the
	 * series row, where the message is edited.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_booking_message( $request ) {
		$event_date = EventDates::get_by_id( (int) $request->get_param( 'id' ) );
		if ( ! $event_date ) {
			return $this->booking_message_not_found();
		}

		return new WP_REST_Response( $this->booking_message_response( $event_date ), 200 );
	}

	/**
	 * Save (or clear) the booking confirmation message of an event date.
	 *
	 * Applies to bookings confirmed from now on; nobody who already booked
	 * is emailed. A series occurrence is rejected: the series owns the
	 * message for all its dates.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function update_booking_message( $request ) {
		$event_date = EventDates::get_by_id( (int) $request->get_param( 'id' ) );
		if ( ! $event_date ) {
			return $this->booking_message_not_found();
		}

		if ( BookingMessage::owner_id( $event_date ) !== (int) $event_date->id ) {
			return new WP_Error(
				'rest_booking_message_on_series',
				__( 'This date is part of a series. Edit the message on the series.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		if ( false === BookingMessage::save( (int) $event_date->id, (string) $request->get_param( 'message' ) ) ) {
			return new WP_Error(
				'rest_booking_message_save_failed',
				__( 'The message could not be saved.', 'fair-events' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response( $this->booking_message_response( $event_date ), 200 );
	}

	/**
	 * Build the booking message response for an event date.
	 *
	 * @param EventDates $event_date Requested event date row.
	 * @return array{message: string, series_event_date_id: int|null}
	 */
	private function booking_message_response( EventDates $event_date ) {
		$owner_id = BookingMessage::owner_id( $event_date );

		return array(
			'message'              => BookingMessage::get( (int) $event_date->id ),
			'series_event_date_id' => $owner_id !== (int) $event_date->id ? $owner_id : null,
		);
	}

	/**
	 * Register the GET and PUT routes of an organizer message on an event
	 * date. Both use the booking message permissions: editors of the event
	 * itself.
	 *
	 * @param string $route       Route segment after the event date ID.
	 * @param string $name        Callback suffix: get_{$name} and update_{$name}.
	 * @param string $description Description of the `message` argument.
	 * @return void
	 */
	private function register_message_route( $route, $name, $description ) {
		$id_arg = array(
			'description' => __( 'Unique identifier for the event date.', 'fair-events' ),
			'type'        => 'integer',
		);

		register_rest_route(
			$this->namespace,
			'/event-dates/(?P<id>\d+)/' . $route,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_' . $name ),
					'permission_callback' => array( $this, 'booking_message_permissions_check' ),
					'args'                => array( 'id' => $id_arg ),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_' . $name ),
					'permission_callback' => array( $this, 'booking_message_permissions_check' ),
					'args'                => array(
						'id'      => $id_arg,
						'message' => array(
							'description' => $description,
							'type'        => 'string',
							'required'    => true,
						),
					),
				),
			)
		);
	}

	/**
	 * Get the post-event thank-you message of an event date, with when and
	 * whether it is delivered.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function get_thank_you_message( $request ) {
		$event_date = EventDates::get_by_id( (int) $request->get_param( 'id' ) );
		if ( ! $event_date ) {
			return $this->booking_message_not_found();
		}

		return new WP_REST_Response( $this->thank_you_message_response( $event_date ), 200 );
	}

	/**
	 * Save (or clear) the post-event thank-you message of an event date.
	 *
	 * A series occurrence is rejected: the series owns the message for all
	 * its dates.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response|WP_Error Response object on success, or WP_Error on failure.
	 */
	public function update_thank_you_message( $request ) {
		$event_date = EventDates::get_by_id( (int) $request->get_param( 'id' ) );
		if ( ! $event_date ) {
			return $this->booking_message_not_found();
		}

		if ( ThankYouMessage::owner_id( $event_date ) !== (int) $event_date->id ) {
			return new WP_Error(
				'rest_thank_you_message_on_series',
				__( 'This date is part of a series. Edit the thank-you message on the series.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		if ( false === ThankYouMessage::save( (int) $event_date->id, (string) $request->get_param( 'message' ), time() ) ) {
			return new WP_Error(
				'rest_thank_you_message_save_failed',
				__( 'The thank-you message could not be saved.', 'fair-events' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response( $this->thank_you_message_response( $event_date ), 200 );
	}

	/**
	 * Build the thank-you message response for an event date.
	 *
	 * `delivery.status` says whether the date's timing allows automatic
	 * delivery (see ThankYouMessage::availability()); `due_at` is when it
	 * becomes due, in ISO 8601 with the site offset, `due_display` the
	 * event's end as organizers read it, and `ended` whether the due time
	 * has passed.
	 *
	 * @param EventDates $event_date Requested event date row.
	 * @return array
	 */
	private function thank_you_message_response( EventDates $event_date ) {
		$owner_id = ThankYouMessage::owner_id( $event_date );
		$stored   = ThankYouMessage::get( (int) $event_date->id );
		$due      = ThankYouMessage::due_local( $event_date->get_timing() );
		$due_ts   = ThankYouMessage::due_timestamp( $event_date->get_timing() );

		return array(
			'message'              => $stored['message'],
			'series_event_date_id' => $owner_id !== (int) $event_date->id ? $owner_id : null,
			'delivery'             => array(
				'status'      => ThankYouMessage::availability( $event_date ),
				'due_at'      => null === $due ? null : DateHelper::local_to_iso8601( $due ),
				'due_display' => ThankYouMessage::end_display( $event_date->get_timing() ),
				'ended'       => null !== $due_ts && $due_ts <= time(),
			),
		);
	}

	/**
	 * Error for a booking message request on a missing event date.
	 *
	 * @return WP_Error 404 error.
	 */
	private function booking_message_not_found() {
		return new WP_Error(
			'rest_event_date_not_found',
			__( 'Event date not found.', 'fair-events' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Get paginated list of all event dates
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return WP_REST_Response Response object.
	 */
	public function get_all_items( $request ) {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';
		$page       = (int) $request->get_param( 'page' );
		$per_page   = (int) $request->get_param( 'per_page' );
		$orderby    = $request->get_param( 'orderby' );
		$order      = strtoupper( $request->get_param( 'order' ) );

		// Build WHERE clauses.
		$where_clauses = array();
		$where_values  = array();

		$search = $request->get_param( 'search' );
		if ( ! empty( $search ) ) {
			$where_clauses[] = 'title LIKE %s';
			$where_values[]  = '%' . $wpdb->esc_like( $search ) . '%';
		}

		$link_type = $request->get_param( 'link_type' );
		if ( ! empty( $link_type ) ) {
			$where_clauses[] = 'link_type = %s';
			$where_values[]  = $link_type;
		}

		$occurrence_type = $request->get_param( 'occurrence_type' );
		if ( ! empty( $occurrence_type ) ) {
			$where_clauses[] = 'occurrence_type = %s';
			$where_values[]  = $occurrence_type;
		} else {
			// Top level only: generated series dates ride along with their
			// master row (attached below) rather than appearing standalone.
			$where_clauses[] = "occurrence_type IN ('single', 'master')";
		}

		$venue_filter = $request->get_param( 'venue_id' );
		if ( ! empty( $venue_filter ) ) {
			if ( 'none' === $venue_filter ) {
				$where_clauses[] = '( venue_id IS NULL OR venue_id = 0 )';
			} else {
				$where_clauses[] = 'venue_id = %d';
				$where_values[]  = (int) $venue_filter;
			}
		}

		// Every clause above is a fixed SQL fragment; request input reaches the
		// query only through the bound values. The occurrence_type branch always
		// adds a clause, so the WHERE is never empty and the count and page
		// queries share it.
		$where_sql = 'WHERE ' . implode( ' AND ', $where_clauses );

		// Map the enum-validated orderby onto fixed column names, bound with
		// %i. Dates also order by their time within a day; other columns
		// break ties by id so pages are stable.
		$sort_columns = array(
			'id'              => array( 'id', 'id' ),
			'title'           => array( 'title', 'id' ),
			'start_date'      => array( 'start_date', 'start_time' ),
			'link_type'       => array( 'link_type', 'id' ),
			'occurrence_type' => array( 'occurrence_type', 'id' ),
		);
		$sort_by      = $sort_columns[ $orderby ] ?? $sort_columns['start_date'];
		$order_sql    = 'ASC' === $order
			? 'ORDER BY %i ASC, %i ASC LIMIT %d OFFSET %d'
			: 'ORDER BY %i DESC, %i DESC LIMIT %d OFFSET %d';

		$count_args = array_merge( array( $table_name ), $where_values );
		$total      = (int) $wpdb->get_var(
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $where_sql joins fixed fragments; values are bound.
			$wpdb->prepare( "SELECT COUNT(*) FROM %i $where_sql", ...$count_args )
		);

		$total_pages = (int) ceil( $total / $per_page );
		$offset      = ( $page - 1 ) * $per_page;
		$select_args = array_merge( $count_args, $sort_by, array( $per_page, $offset ) );
		$results     = $wpdb->get_results(
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $where_sql and $order_sql are fixed fragments; identifiers and values are bound.
			$wpdb->prepare( "SELECT * FROM %i $where_sql $order_sql", ...$select_args )
		);

		// Batch-fetch generated children for any masters on this page, in one
		// query, so groups never split across pages and we avoid an N+1 per
		// master (they ride with their master rather than being counted/offset).
		$master_ids = array();
		foreach ( $results as $result ) {
			if ( 'master' === $result->occurrence_type ) {
				$master_ids[] = (int) $result->id;
			}
		}

		$children_by_master = array();
		if ( ! empty( $master_ids ) ) {
			$placeholders  = implode( ', ', array_fill( 0, count( $master_ids ), '%d' ) );
			$children_args = array_merge( array( $table_name ), $master_ids, array( 'generated' ) );
			$child_results = $wpdb->get_results(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- $placeholders is a fixed run of %d tokens, not request input; the spread supplies one value per token.
				$wpdb->prepare( "SELECT * FROM %i WHERE master_id IN ($placeholders) AND occurrence_type = %s ORDER BY start_date ASC, start_time ASC", ...$children_args )
			);

			foreach ( $child_results as $child ) {
				$children_by_master[ (int) $child->master_id ][] = $child;
			}
		}

		$items = array();
		foreach ( $results as $result ) {
			$item = $this->prepare_event_date_summary( $result );

			if ( 'master' === $result->occurrence_type ) {
				$children               = $children_by_master[ (int) $result->id ] ?? array();
				$item['children']       = array_map(
					array( $this, 'prepare_event_date_summary' ),
					$children
				);
				$item['children_count'] = count( $children );
			}

			$items[] = $item;
		}

		$response = new WP_REST_Response( $items, 200 );
		$response->header( 'X-WP-Total', $total );
		$response->header( 'X-WP-TotalPages', $total_pages );

		return $response;
	}

	/**
	 * Prepare a lightweight event date summary for list view
	 *
	 * @param object $result Database row object.
	 * @return array Summary data.
	 */
	private function prepare_event_date_summary( $result ) {
		$data = array_merge(
			array(
				'id'       => (int) $result->id,
				'event_id' => $result->event_id ? (int) $result->event_id : null,
				'title'    => $result->title,
			),
			$this->prepare_timing( EventTiming::from_row( $result ) ),
			array(
				'all_day'         => (bool) $result->all_day,
				'occurrence_type' => $result->occurrence_type,
				'master_id'       => $result->master_id ? (int) $result->master_id : null,
				'link_type'       => $result->link_type,
				'external_url'    => $result->external_url,
				'attendance_mode' => $result->attendance_mode ?? 'in_person',
				'joining_link'    => $result->joining_link ?? null,
				'venue_id'        => $result->venue_id ? (int) $result->venue_id : null,
				'status'          => $result->status,
			)
		);

		// Add display_url.
		$event_date = EventDates::get_by_id( (int) $result->id );
		if ( $event_date ) {
			$data['publication_status'] = $event_date->publication_status;
			$data['effective_title']    = $event_date->title;
			$data['display_url']        = $event_date->get_display_url();
			$data['categories']         = $this->get_event_date_categories( $event_date );
		} else {
			$data['display_url'] = null;
			$data['categories']  = array();
		}

		// Add post info if linked.
		if ( $result->event_id ) {
			$post = get_post( (int) $result->event_id );
			if ( $post ) {
				// The stored title may be empty when the post carries the name.
				if ( empty( $data['effective_title'] ) ) {
					$data['effective_title'] = $post->post_title;
				}

				$status_object = get_post_status_object( $post->post_status );
				$status_label  = $status_object && is_string( $status_object->label )
					? trim( $status_object->label )
					: '';

				if ( '' === $status_label ) {
					$status_label = ucwords( preg_replace( '/[-_]+/', ' ', $post->post_status ) );
				}

				$data['post'] = array(
					'id'           => $post->ID,
					'title'        => $post->post_title,
					'status'       => $post->post_status,
					'status_label' => $status_label,
					'edit_url'     => get_edit_post_link( $post->ID, 'raw' ),
				);
			}
		}

		$copy_url = EventCopyService::get_copy_url( $result->id );
		if ( $copy_url ) {
			$data['copy_url'] = $copy_url;
		}

		return $data;
	}

	/**
	 * Prepare event date data for response
	 *
	 * @param EventDates $event_date Event date object.
	 * @return array Prepared event date data.
	 */
	private function prepare_event_date( $event_date ) {
		$data = array(
			'id'                       => $event_date->id,
			'event_id'                 => $event_date->event_id,
			'title'                    => $event_date->title,
			'start_date'               => $event_date->start_date,
			'end_date'                 => $event_date->end_date,
			'start_time'               => $event_date->start_time,
			'end_time'                 => $event_date->end_time,
			'calendar_export_eligible' => EventTiming::is_calendar_exportable( $event_date->get_timing() ),
			'all_day'                  => $event_date->all_day,
			'occurrence_type'          => $event_date->occurrence_type,
			'master_id'                => $event_date->master_id,
			'venue_id'                 => $event_date->venue_id,
			'address'                  => $event_date->address,
			'link_type'                => $event_date->link_type,
			'external_url'             => $event_date->external_url,
			'attendance_mode'          => $event_date->attendance_mode ?? 'in_person',
			'joining_link'             => $event_date->joining_link,
			'display_url'              => $event_date->get_display_url(),
			'rrule'                    => $event_date->rrule,
			'status'                   => $event_date->status,
			'publication_status'       => $event_date->publication_status,
			'recurrence_mode'          => $event_date->recurrence_mode,
			'recurrence_anchor'        => $event_date->recurrence_anchor,
			'timing_overrides'         => 'generated' === $event_date->occurrence_type ? $event_date->timing_overrides : null,
			// Scheduled dates no schedule change of this series brings back.
			'deleted_dates'            => DeletedSeriesDate::get_anchors( $event_date->id ),
		);

		// Add master event info for generated occurrences.
		if ( 'generated' === $event_date->occurrence_type && $event_date->master_id ) {
			$master = EventDates::get_by_id( $event_date->master_id );
			if ( $master ) {
				$data['master'] = array_merge(
					array(
						'id'    => $master->id,
						'title' => $master->title,
					),
					$this->prepare_timing( $master->get_timing() )
				);
			}
		}

		// Add generated occurrences (including cancelled, so the calendar can
		// render cancelled cells) plus a cancelled_dates convenience list for
		// master events.
		if ( 'master' === $event_date->occurrence_type ) {
			$generated                     = EventDates::get_generated_by_master_id( $event_date->id, true );
			$data['generated_occurrences'] = array_map(
				function ( $occ ) {
					return array_merge(
						array( 'id' => $occ->id ),
						$this->prepare_timing( $occ->get_timing() ),
						array(
							'all_day'           => $occ->all_day,
							'title'             => $occ->title,
							'status'            => $occ->status,
							'recurrence_anchor' => $occ->recurrence_anchor ?? $occ->start_date,
							'timing_overrides'  => $occ->timing_overrides,
						)
					);
				},
				$generated
			);
			$data['cancelled_dates']       = array_values(
				array_map(
					function ( $occ ) {
						return $occ->recurrence_anchor ?? $occ->start_date;
					},
					array_filter(
						$generated,
						function ( $occ ) {
							return 'cancelled' === $occ->status;
						}
					)
				)
			);
		}

		// Add categories.
		$data['categories'] = $this->get_event_date_categories( $event_date );

		// Add all linked posts from junction table.
		// Generated occurrences inherit linked posts from their master event date.
		$link_source = $event_date;
		if ( 'generated' === $event_date->occurrence_type && $event_date->master_id ) {
			$master = EventDates::get_by_id( $event_date->master_id );
			if ( $master ) {
				$link_source = $master;
			}
		}
		$linked_post_ids      = EventDates::get_linked_post_ids( $link_source->id );
		$data['linked_posts'] = array();
		foreach ( $linked_post_ids as $linked_post_id ) {
			$linked_post = get_post( $linked_post_id );
			if ( $linked_post ) {
				$data['linked_posts'][] = array(
					'id'         => $linked_post->ID,
					'title'      => $linked_post->post_title,
					'status'     => $linked_post->post_status,
					'edit_url'   => get_edit_post_link( $linked_post->ID, 'raw' ),
					'view_url'   => get_permalink( $linked_post->ID ),
					'is_primary' => (int) $linked_post->ID === (int) $link_source->event_id,
				);
			}
		}

		// Add linked post info if applicable (primary post).
		if ( $event_date->event_id ) {
			$post = get_post( $event_date->event_id );
			if ( $post ) {
				$data['post'] = array(
					'id'       => $post->ID,
					'title'    => $post->post_title,
					'status'   => $post->post_status,
					'edit_url' => get_edit_post_link( $post->ID, 'raw' ),
				);
			}
		}

		return $data;
	}

	/**
	 * Get categories for an event date
	 *
	 * @param object $event_date Event date object.
	 * @return array Array of category objects with id, name, slug.
	 */
	private function get_event_date_categories( $event_date ) {
		return $this->get_standalone_categories( $event_date->id );
	}

	/**
	 * Get categories for a standalone event date from junction table
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array Array of category objects with id, name, slug.
	 */
	private function get_standalone_categories( $event_date_id ) {
		$term_ids = $this->get_standalone_category_ids( $event_date_id );
		if ( empty( $term_ids ) ) {
			return array();
		}

		$categories = array();
		foreach ( $term_ids as $term_id ) {
			$term = get_term( $term_id, 'category' );
			if ( $term && ! is_wp_error( $term ) ) {
				$categories[] = array(
					'id'   => $term->term_id,
					'name' => $term->name,
					'slug' => $term->slug,
				);
			}
		}
		return $categories;
	}

	/**
	 * Get category term IDs for a standalone event date
	 *
	 * @param int $event_date_id Event date ID.
	 * @return array Array of term IDs.
	 */
	private function get_standalone_category_ids( $event_date_id ) {
		return EventDates::get_category_ids( $event_date_id );
	}

	/**
	 * Set categories for a standalone event date in junction table
	 *
	 * @param int   $event_date_id Event date ID.
	 * @param array $category_ids  Array of term IDs.
	 * @return void
	 */
	private function set_standalone_categories( $event_date_id, $category_ids ) {
		EventDates::set_category_ids( $event_date_id, $category_ids );
	}

	/**
	 * Check whether the current user may read or change an event's booking
	 * message.
	 *
	 * Editors of the event itself only: the linked post's edit_post for a
	 * linked event (a series occurrence uses its series' post), the
	 * management capability (edit_posts) for an event without a page. A
	 * missing event date passes through to the callback's 404 for users
	 * who could manage events at all.
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool|WP_Error True when allowed, otherwise an error.
	 */
	public function booking_message_permissions_check( $request ) {
		if ( ! current_user_can( 'edit_posts' ) ) {
			return $this->booking_message_forbidden();
		}

		$event_date = EventDates::get_by_id( (int) $request->get_param( 'id' ) );
		if ( ! $event_date ) {
			return true;
		}

		$post_id = (int) $event_date->get_resolved_event_id();
		if ( $post_id > 0 && get_post( $post_id ) && ! current_user_can( 'edit_post', $post_id ) ) {
			return $this->booking_message_forbidden();
		}

		return true;
	}

	/**
	 * Error for a user who may not manage an event's booking message.
	 *
	 * @return WP_Error 401 or 403 error.
	 */
	private function booking_message_forbidden() {
		return new WP_Error(
			'rest_forbidden',
			__( 'You do not have permission to manage this event\'s booking message.', 'fair-events' ),
			array( 'status' => rest_authorization_required_code() )
		);
	}

	/**
	 * Check permissions for getting single item
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool True if user has permission.
	 */
	public function get_item_permissions_check( $request ) {
		return current_user_can( 'edit_posts' );
	}

	/**
	 * Check permissions for creating item
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool True if user has permission.
	 */
	public function create_item_permissions_check( $request ) {
		return current_user_can( 'edit_posts' );
	}

	/**
	 * Check permissions for updating item
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool True if user has permission.
	 */
	public function update_item_permissions_check( $request ) {
		return current_user_can( 'edit_posts' );
	}

	/**
	 * Check permissions for deleting item
	 *
	 * @param WP_REST_Request $request Full data about the request.
	 * @return bool True if user has permission.
	 */
	public function delete_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}
}
