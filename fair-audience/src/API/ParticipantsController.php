<?php
/**
 * Participants REST API Controller
 *
 * @package FairAudience
 */

namespace FairAudience\API;

use FairAudience\Database\MailingRequestRepository;
use FairAudience\Database\ParticipantRepository;
use FairAudience\Database\EventParticipantRepository;
use FairAudience\Services\EventsPaymentReaders;
use FairAudience\Database\ParticipantFeedRepository;
use FairAudience\Models\EmailConsentLog;
use FairAudience\Models\Participant;
use FairAudience\Services\EmailService;
use FairAudience\Services\MailingRequests;
use FairEventsShared\Participants\LinkCleanup;
use FairAudience\Services\ParticipantCleanup;
use FairAudience\Services\ManageSubscriptionToken;
use FairAudience\Services\WeeklyFeeds;
use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * REST API controller for participants.
 */
class ParticipantsController extends WP_REST_Controller {

	/**
	 * Timing fields of an entry without a (known) event date, in Fair
	 * Events' canonical shape.
	 *
	 * @var array
	 */
	const UNDATED_TIMING = array(
		'start_date' => null,
		'end_date'   => null,
		'start_time' => null,
		'end_time'   => null,
		'all_day'    => false,
	);

	/**
	 * REST API namespace.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-audience/v1';

	/**
	 * REST API base route.
	 *
	 * @var string
	 */
	protected $rest_base = 'participants';

	/**
	 * Repository instance.
	 *
	 * @var ParticipantRepository
	 */
	private $repository;

	/**
	 * Event participant repository instance.
	 *
	 * @var EventParticipantRepository
	 */
	private $event_participant_repository;

	/**
	 * Group participant repository instance, or null when the `groups`
	 * bundle (fair-audience-experimental) is not active.
	 *
	 * @var \FairAudienceExperimental\Database\GroupParticipantRepository|null
	 */
	private $group_participant_repository;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->repository                   = new ParticipantRepository();
		$this->event_participant_repository = new EventParticipantRepository();
		$this->group_participant_repository = class_exists( \FairAudienceExperimental\Database\GroupParticipantRepository::class )
			? new \FairAudienceExperimental\Database\GroupParticipantRepository()
			: null;
	}

	/**
	 * Register REST API routes.
	 */
	public function register_routes() {
		// GET /fair-audience/v1/participants.
		// POST /fair-audience/v1/participants.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => 'is_user_logged_in',
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => $this->get_endpoint_args_for_item_schema( WP_REST_Server::CREATABLE ),
				),
			)
		);

		// GET /fair-audience/v1/participants/stats.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/stats',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_stats' ),
				'permission_callback' => function () {
					return current_user_can( 'manage_options' );
				},
			)
		);

		// GET /fair-audience/v1/participants/{id}.
		// PUT /fair-audience/v1/participants/{id}.
		// DELETE /fair-audience/v1/participants/{id}.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => 'is_user_logged_in',
					'args'                => array(
						'id' => array(
							'type'     => 'integer',
							'required' => true,
						),
					),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array_merge(
						$this->get_endpoint_args_for_item_schema( WP_REST_Server::EDITABLE ),
						$this->get_weekly_preference_args()
					),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_item' ),
					'permission_callback' => array( $this, 'delete_item_permissions_check' ),
					'args'                => array(
						'id'              => array(
							'type'     => 'integer',
							'required' => true,
						),
						'erase_responses' => array(
							'description' => __( 'Also erase the form responses linked to the profile.', 'fair-audience' ),
							'type'        => 'boolean',
							'default'     => false,
						),
					),
				),
			)
		);

		// GET /fair-audience/v1/participants/{id}/events.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/events',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_participant_events' ),
				'permission_callback' => 'is_user_logged_in',
				'args'                => array(
					'id'    => array(
						'type'     => 'integer',
						'required' => true,
					),
					'label' => array(
						'type'              => 'string',
						'required'          => false,
						'enum'              => array( 'interested', 'signed_up', 'collaborator' ),
						'sanitize_callback' => 'sanitize_text_field',
					),
				),
			)
		);

		// GET /fair-audience/v1/participants/{id}/activity.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/activity',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_activity' ),
				'permission_callback' => 'is_user_logged_in',
				'args'                => array(
					'id' => array(
						'type'     => 'integer',
						'required' => true,
					),
				),
			)
		);

		// GET /fair-audience/v1/participants/{id}/consent-log.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/consent-log',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_consent_log' ),
				'permission_callback' => function () {
					return current_user_can( 'manage_options' );
				},
				'args'                => array(
					'id'       => array(
						'type'              => 'integer',
						'required'          => true,
						'validate_callback' => 'rest_validate_request_arg',
					),
					'per_page' => array(
						'type'              => 'integer',
						'default'           => 20,
						'minimum'           => 1,
						'maximum'           => 100,
						'validate_callback' => 'rest_validate_request_arg',
					),
					'page'     => array(
						'type'              => 'integer',
						'default'           => 1,
						'minimum'           => 1,
						'validate_callback' => 'rest_validate_request_arg',
					),
				),
			)
		);

		// GET /fair-audience/v1/participants/{id}/subscription-url.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/subscription-url',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_subscription_url' ),
				'permission_callback' => function () {
					return current_user_can( 'manage_options' );
				},
				'args'                => array(
					'id' => array(
						'type'     => 'integer',
						'required' => true,
					),
				),
			)
		);

		// POST /fair-audience/v1/participants/{id}/resend-mailing-confirmation.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/resend-mailing-confirmation',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( $this, 'resend_mailing_confirmation' ),
				'permission_callback' => function () {
					return current_user_can( 'manage_options' );
				},
				'args'                => array(
					'id' => array(
						'type'     => 'integer',
						'required' => true,
					),
				),
			)
		);
	}

	/**
	 * Get all participants.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_items( $request ) {
		$per_page = $request->get_param( 'per_page' );
		$page     = $request->get_param( 'page' );

		$args = array(
			'search'          => $request->get_param( 'search' ) ?? '',
			'email_profile'   => $request->get_param( 'email_profile' ) ?? '',
			'status'          => $request->get_param( 'status' ) ?? '',
			'mailing_request' => $request->get_param( 'mailing_request' ) ?? '',
			'orderby'         => $request->get_param( 'orderby' ) ?? 'surname',
			'order'           => $request->get_param( 'order' ) ?? 'ASC',
			'per_page'        => $per_page ? (int) $per_page : 0,
			'page'            => $page ? (int) $page : 1,
		);

		$participants = $this->repository->get_filtered( $args );
		$total        = $this->repository->get_filtered_count( $args );

		// Get event counts for all participants in one query.
		$participant_ids = array_map(
			function ( $p ) {
				return $p->id;
			},
			$participants
		);
		$event_counts    = $this->event_participant_repository->get_event_counts_for_participants( $participant_ids );

		$mailing_requests = ( new MailingRequestRepository() )->get_for_participants( $participant_ids );

		// Get groups for all participants in one query.
		$participant_groups = $this->group_participant_repository
			? $this->group_participant_repository->get_groups_for_participants( $participant_ids )
			: array();

		$items = array_map(
			function ( $participant ) use ( $request, $event_counts, $participant_groups, $mailing_requests ) {
				$item = $this->prepare_item_for_response( $participant, $request );

				// Add event counts.
				$counts                      = $event_counts[ $participant->id ] ?? array(
					'interested'   => 0,
					'signed_up'    => 0,
					'collaborator' => 0,
				);
				$item['events_signed_up']    = $counts['signed_up'];
				$item['events_collaborated'] = $counts['collaborator'];
				$item['events_interested']   = $counts['interested'];

				// Add groups.
				$item['groups'] = $participant_groups[ $participant->id ] ?? array();

				$item['mailing_request'] = isset( $mailing_requests[ $participant->id ] ) ? $mailing_requests[ $participant->id ]->to_response() : null;

				return $item;
			},
			$participants
		);

		$response = rest_ensure_response( $items );

		// Add pagination headers.
		$response->header( 'X-WP-Total', $total );
		if ( $args['per_page'] > 0 ) {
			$total_pages = (int) ceil( $total / $args['per_page'] );
			$response->header( 'X-WP-TotalPages', $total_pages );
		}

		return $response;
	}

	/**
	 * Get audience stats for the stat tiles above the participants table.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response Response object.
	 */
	public function get_stats( $request ) {
		return rest_ensure_response( $this->repository->get_stats() );
	}

	/**
	 * Get events for a participant.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_participant_events( $request ) {
		$id          = $request->get_param( 'id' );
		$label       = $request->get_param( 'label' );
		$participant = $this->repository->get_by_id( $id );

		if ( ! $participant ) {
			return new WP_Error(
				'participant_not_found',
				__( 'Participant not found.', 'fair-audience' ),
				array( 'status' => 404 )
			);
		}

		$relationships = $this->event_participant_repository->get_by_participant( $id );

		// Filter by label if provided.
		if ( $label ) {
			$relationships = array_filter(
				$relationships,
				function ( $rel ) use ( $label ) {
					return $rel->label === $label;
				}
			);
		}

		$events = array();
		foreach ( $relationships as $rel ) {
			$post = get_post( $rel->event_id );
			if ( $post ) {
				$events[] = array(
					'event_id'      => $rel->event_id,
					'event_date_id' => $rel->event_date_id,
					'title'         => get_the_title( $post ),
					'label'         => $rel->label,
				);
			}
		}

		return rest_ensure_response( $events );
	}

	/**
	 * Get the full activity (events + form submissions) for a participant.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_activity( $request ) {
		$id          = (int) $request->get_param( 'id' );
		$participant = $this->repository->get_by_id( $id );

		if ( ! $participant ) {
			return new WP_Error(
				'participant_not_found',
				__( 'Participant not found.', 'fair-audience' ),
				array( 'status' => 404 )
			);
		}

		$has_event_dates = class_exists( '\FairEvents\Models\EventDates' );

		// Build events list.
		$events        = array();
		$relationships = $this->event_participant_repository->get_by_participant( $id );

		// Payments come from the participant's purchases in Fair Events
		// (PAYMENT_HISTORY_MIGRATION.md §8.15), never from this plugin's
		// ledger: the relationships list the events, the purchases list what
		// the participant paid as the purchaser.
		foreach ( $relationships as $rel ) {
			$event_title = $rel->event_id ? get_the_title( (int) $rel->event_id ) : '';
			$timing      = self::UNDATED_TIMING;
			if ( $has_event_dates && $rel->event_date_id ) {
				$event_date = \FairEvents\Models\EventDates::get_by_id( (int) $rel->event_date_id );
				if ( $event_date ) {
					$timing = $event_date->get_timing();
				}
			}

			$events[] = array_merge(
				array(
					'id'            => (int) $rel->id,
					'event_id'      => (int) $rel->event_id,
					'event_date_id' => (int) $rel->event_date_id,
					'event_title'   => $event_title,
				),
				$timing,
				array(
					'label'      => $rel->label,
					'created_at' => $rel->created_at,
				)
			);
		}

		// Build form submissions list.
		$submissions = array();
		$rows        = class_exists( '\FairForm\Database\QuestionnaireSubmissionRepository' )
			? ( new \FairForm\Database\QuestionnaireSubmissionRepository() )->get_by_participant( $id )
			: array();
		foreach ( $rows as $row ) {
			$page_title  = $row->post_id ? get_the_title( (int) $row->post_id ) : '';
			$event_title = '';
			$timing      = self::UNDATED_TIMING;
			if ( $has_event_dates && $row->event_date_id ) {
				$event_date = \FairEvents\Models\EventDates::get_by_id( (int) $row->event_date_id );
				if ( $event_date ) {
					$timing = $event_date->get_timing();
					if ( $event_date->event_id ) {
						$event_title = get_the_title( (int) $event_date->event_id );
					}
				}
			}

			$submissions[] = array_merge(
				array(
					'id'            => (int) $row->id,
					'title'         => $row->title,
					'post_id'       => (int) $row->post_id,
					'page_title'    => $page_title,
					'event_date_id' => (int) $row->event_date_id,
					'event_title'   => $event_title,
				),
				$timing,
				array( 'created_at' => $row->created_at )
			);
		}

		// Without Fair Events' readers the purchases can't be told: the
		// payment information is unavailable, never an empty history.
		$purchases           = array();
		$payment_information = 'unavailable';
		if ( EventsPaymentReaders::active() ) {
			$history             = EventsPaymentReaders::participant_purchases( $id );
			$payment_information = $history['payment_information'];
			$purchases           = array_map( array( $this, 'format_purchase' ), $history['purchases'] );
		}

		return rest_ensure_response(
			array(
				'events'              => $events,
				'submissions'         => $submissions,
				'payment_information' => $payment_information,
				'purchases'           => $purchases,
			)
		);
	}

	/**
	 * A purchase of the participant for the activity response, with its
	 * event's title and timing.
	 *
	 * @param array $purchase Purchase from PurchasePaymentHistory::participant_purchases().
	 * @return array
	 */
	private function format_purchase( array $purchase ) {
		$timing     = self::UNDATED_TIMING;
		$event_date = $purchase['event_date_id'] ? \FairEvents\Models\EventDates::get_by_id( (int) $purchase['event_date_id'] ) : null;
		if ( $event_date ) {
			$timing = $event_date->get_timing();
		}

		return array_merge(
			array(
				'signup_id'     => $purchase['signup_id'],
				'event_id'      => $purchase['event_id'],
				'event_date_id' => $purchase['event_date_id'],
				'event_title'   => $purchase['event_id'] ? get_the_title( (int) $purchase['event_id'] ) : '',
			),
			$timing,
			array(
				'status'                => $purchase['status'],
				'quantity'              => $purchase['quantity'],
				'ticket_type_name'      => $purchase['ticket_type_name'],
				'created_at'            => $purchase['created_at'],
				'latest_transaction_id' => $purchase['latest_transaction_id'],
				'paid_amount'           => $purchase['paid_amount'],
				'paid_currency'         => $purchase['paid_currency'],
				'payments'              => array_map(
					function ( $payment ) {
						return array(
							'transaction_id'      => $payment['transaction_id'],
							'role'                => $payment['role'],
							'allocated_amount'    => $payment['allocated_amount'],
							'currency'            => $payment['currency'],
							'created_at'          => $payment['created_at'],
							'counts_as_revenue'   => $payment['counts_as_revenue'],
							'transaction_missing' => $payment['transaction_missing'],
							'transaction_status'  => $payment['transaction']
								? $this->normalize_transaction_status( $payment['transaction']['status'] )
								: null,
						);
					},
					$purchase['payments']
				),
			)
		);
	}

	/**
	 * Normalize a fair-payments-connector transaction status into the three
	 * display states used in the Events table. Unrecognized statuses map to
	 * 'pending' rather than 'failed' so a new connector status doesn't get
	 * mislabeled as a failure.
	 *
	 * @param string|null $status Raw transaction status.
	 * @return string|null 'success', 'pending', 'failed', or null when there's no status to report.
	 */
	private function normalize_transaction_status( $status ) {
		if ( null === $status ) {
			return null;
		}

		if ( in_array( $status, array( 'paid', 'success' ), true ) ) {
			return 'success';
		}

		if ( 'failed' === $status ) {
			return 'failed';
		}

		return 'pending';
	}

	/**
	 * Get a page of the recorded mailing consent changes of a participant,
	 * newest first. Pending requests and withdrawals still waiting to be
	 * logged are not part of it.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_consent_log( $request ) {
		$id       = (int) $request->get_param( 'id' );
		$per_page = (int) $request->get_param( 'per_page' );
		$page     = (int) $request->get_param( 'page' );

		if ( ! $this->repository->get_by_id( $id ) ) {
			return new WP_Error(
				'participant_not_found',
				__( 'Participant not found.', 'fair-audience' ),
				array( 'status' => 404 )
			);
		}

		// An unreadable log must not look like an empty one.
		$log = EmailConsentLog::get_by_participant( $id, $per_page, $page );
		if ( null === $log ) {
			return new WP_Error(
				'consent_log_unavailable',
				__( 'The mailing consent history could not be read.', 'fair-audience' ),
				array( 'status' => 500 )
			);
		}

		return rest_ensure_response(
			array(
				'items'       => array_map( array( $this, 'format_consent_entry' ), $log['entries'] ),
				'total'       => $log['total'],
				'page'        => $page,
				'per_page'    => $per_page,
				'total_pages' => (int) ceil( $log['total'] / $per_page ),
			)
		);
	}

	/**
	 * A recorded consent change for the consent log response.
	 *
	 * @param EmailConsentLog $entry Log entry.
	 * @return array
	 */
	private function format_consent_entry( EmailConsentLog $entry ) {
		$user = $entry->performed_by ? get_userdata( $entry->performed_by ) : false;

		return array(
			'id'           => $entry->id,
			'old_profile'  => $entry->old_profile,
			'new_profile'  => $entry->new_profile,
			'is_initial'   => $entry->is_initial(),
			'source'       => $entry->source,
			// Without a name when the user no longer exists.
			'performed_by' => $entry->performed_by ? array(
				'id'           => $entry->performed_by,
				'display_name' => $user ? $user->display_name : null,
			) : null,
			// Stored in UTC.
			'created_at'   => $entry->created_at ? str_replace( ' ', 'T', $entry->created_at ) . 'Z' : null,
		);
	}

	/**
	 * Get single participant.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_item( $request ) {
		$id          = $request->get_param( 'id' );
		$participant = $this->repository->get_by_id( $id );

		if ( ! $participant ) {
			return new WP_Error(
				'participant_not_found',
				__( 'Participant not found.', 'fair-audience' ),
				array( 'status' => 404 )
			);
		}

		$item           = $this->prepare_item_for_response( $participant, $request );
		$groups_by_pid  = $this->group_participant_repository
			? $this->group_participant_repository->get_groups_for_participants( array( $participant->id ) )
			: array();
		$item['groups'] = $groups_by_pid[ $participant->id ] ?? array();

		$mailing_request         = ( new MailingRequests() )->pending( (int) $participant->id );
		$item['mailing_request'] = $mailing_request ? $mailing_request->to_response() : null;

		$item['weekly_feed_ids']     = ( new ParticipantFeedRepository() )->get_feed_ids_by_participant( (int) $participant->id );
		$item['weekly_feed_summary'] = ( new WeeklyFeeds() )->summary( $item['weekly_feed_ids'] );

		return rest_ensure_response( $item );
	}

	/**
	 * Create participant.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function create_item( $request ) {
		global $wpdb;

		// Normalize email: convert empty string to null.
		$email = $this->normalize_email( $request->get_param( 'email' ) );

		// Handle wp_user_id.
		$wp_user_id = $request->get_param( 'wp_user_id' );
		$wp_user_id = $wp_user_id ? (int) $wp_user_id : null;

		// Validate WP user exists if provided.
		if ( $wp_user_id ) {
			$wp_user = get_userdata( $wp_user_id );
			if ( ! $wp_user ) {
				return new WP_Error(
					'invalid_wp_user',
					__( 'The specified WordPress user does not exist.', 'fair-audience' ),
					array( 'status' => 400 )
				);
			}

			// Check if WP user is already linked to another participant.
			$existing_linked = $this->repository->get_by_user_id( $wp_user_id );
			if ( $existing_linked ) {
				return new WP_Error(
					'wp_user_already_linked',
					__( 'This WordPress user is already linked to another participant.', 'fair-audience' ),
					array( 'status' => 400 )
				);
			}
		}

		$participant = new Participant();
		$participant->populate(
			array(
				'name'          => $request->get_param( 'name' ),
				'surname'       => $request->get_param( 'surname' ),
				'email'         => $email,
				'phone'         => $request->get_param( 'phone' ),
				'instagram'     => $request->get_param( 'instagram' ),
				'email_profile' => $request->get_param( 'email_profile' ),
				'wp_user_id'    => $wp_user_id,
			)
		);

		if ( ! $participant->is_identifiable() ) {
			return self::name_or_email_required();
		}

		// Check if email already exists (only if email is provided).
		if ( ! empty( $participant->email ) ) {
			$existing = $this->repository->get_by_email( $participant->email );
			if ( $existing ) {
				return new WP_Error(
					'email_exists',
					__( 'A participant with this email already exists.', 'fair-audience' ),
					array( 'status' => 400 )
				);
			}
		}

		// Suppress wpdb error output and capture any DB errors.
		$wpdb->suppress_errors( true );
		$last_error_before = $wpdb->last_error;

		$result = ( new MailingRequests() )->create_profile( $participant, 'admin_create' );

		$wpdb->suppress_errors( false );
		$db_error = $wpdb->last_error;

		if ( ! $result ) {
			$error_message = __( 'Failed to create participant.', 'fair-audience' );
			if ( $db_error && $db_error !== $last_error_before ) {
				$error_message .= ' ' . $db_error;
			}
			return new WP_Error(
				'creation_failed',
				$error_message,
				array( 'status' => 500 )
			);
		}

		return rest_ensure_response(
			array(
				'id'      => $participant->id,
				'message' => __( 'Participant created successfully.', 'fair-audience' ),
			)
		);
	}

	/**
	 * Error for a profile with neither a name nor an email address.
	 *
	 * @return WP_Error
	 */
	private static function name_or_email_required(): WP_Error {
		return new WP_Error(
			'name_or_email_required',
			__( 'Enter a name or an email address.', 'fair-audience' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Update participant.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function update_item( $request ) {
		global $wpdb;

		$id          = $request->get_param( 'id' );
		$participant = $this->repository->get_by_id( $id );

		if ( ! $participant ) {
			return new WP_Error(
				'participant_not_found',
				__( 'Participant not found.', 'fair-audience' ),
				array( 'status' => 404 )
			);
		}

		// Its records were detached for good; a new person needs a new profile.
		if ( $participant->anonymized_at ) {
			return new WP_Error(
				'participant_anonymized',
				__( 'The personal data of this profile was deleted. Add a new participant instead of editing it.', 'fair-audience' ),
				array( 'status' => 409 )
			);
		}

		// Normalize email: convert empty string to null.
		$new_email = $this->normalize_email( $request->get_param( 'email' ) );

		// Handle wp_user_id - allow null to unlink.
		$wp_user_id_param = $request->get_param( 'wp_user_id' );
		$new_wp_user_id   = $wp_user_id_param ? (int) $wp_user_id_param : null;

		// Validate WP user exists if provided.
		if ( $new_wp_user_id ) {
			$wp_user = get_userdata( $new_wp_user_id );
			if ( ! $wp_user ) {
				return new WP_Error(
					'invalid_wp_user',
					__( 'The specified WordPress user does not exist.', 'fair-audience' ),
					array( 'status' => 400 )
				);
			}

			// Check if WP user is already linked to another participant (not this one).
			if ( $new_wp_user_id !== $participant->wp_user_id ) {
				$existing_linked = $this->repository->get_by_user_id( $new_wp_user_id );
				if ( $existing_linked && $existing_linked->id !== $participant->id ) {
					return new WP_Error(
						'wp_user_already_linked',
						__( 'This WordPress user is already linked to another participant.', 'fair-audience' ),
						array( 'status' => 400 )
					);
				}
			}
		}

		// Check email uniqueness if changed (only if new email is provided and not empty).
		if ( ! empty( $new_email ) && $new_email !== $participant->email ) {
			$existing = $this->repository->get_by_email( $new_email );
			if ( $existing && $existing->id !== $participant->id ) {
				return new WP_Error(
					'email_exists',
					__( 'A participant with this email already exists.', 'fair-audience' ),
					array( 'status' => 400 )
				);
			}
		}

		// Weekly email preferences are checked before anything is written.
		$feed_repository = new ParticipantFeedRepository();
		$feed_choice     = null;
		$feed_mode       = $request->get_param( 'weekly_feed_mode' );
		$feed_ids        = $request->get_param( 'weekly_feed_ids' );
		if ( null !== $feed_ids && WeeklyFeeds::MODE_SELECTED !== $feed_mode ) {
			return new WP_Error(
				'invalid_weekly_feeds',
				__( 'Event feeds can only be chosen together with the selected event feeds option.', 'fair-audience' ),
				array( 'status' => 400 )
			);
		}
		if ( null !== $feed_mode ) {
			$feed_choice = ( new WeeklyFeeds() )->resolve_choice(
				$feed_mode,
				$feed_ids,
				$feed_repository->get_feed_ids_by_participant( (int) $participant->id )
			);
			if ( is_wp_error( $feed_choice ) ) {
				return $feed_choice;
			}
		}

		$opt_out_param = $request->get_param( 'weekly_summary_opt_out' );

		// A contact edit without a mailing choice changes no permission.
		$old_profile = $participant->email_profile;
		$new_profile = $request->get_param( 'email_profile' ) ?? $old_profile;
		if ( ! in_array( $new_profile, array( 'minimal', 'marketing', 'declined' ), true ) ) {
			return new WP_Error(
				'invalid_email_profile',
				__( 'The mailing choice is not valid.', 'fair-audience' ),
				array( 'status' => 400 )
			);
		}

		// Confirmation status and weekly preferences are not contact details:
		// a contact edit keeps them as stored unless this request sets them.
		$participant->populate(
			array(
				'id'                     => $participant->id,
				// Blank clears the name; an omitted one keeps it.
				'name'                   => $request->get_param( 'name' ) ?? $participant->name,
				'surname'                => $request->get_param( 'surname' ),
				'email'                  => $new_email,
				'phone'                  => $request->get_param( 'phone' ),
				'instagram'              => $request->get_param( 'instagram' ),
				'email_profile'          => $new_profile,
				'wp_user_id'             => $new_wp_user_id,
				'status'                 => $participant->status,
				'weekly_summary_opt_out' => null === $opt_out_param
					? $participant->weekly_summary_opt_out
					: (int) (bool) $opt_out_param,
				'weekly_feed_mode'       => $feed_choice ? $feed_choice['mode'] : $participant->weekly_feed_mode,
				'created_at'             => $participant->created_at,
				'updated_at'             => $participant->updated_at,
			)
		);

		if ( ! $participant->is_identifiable() ) {
			return self::name_or_email_required();
		}

		// Suppress wpdb error output and capture any DB errors.
		$wpdb->suppress_errors( true );
		$last_error_before = $wpdb->last_error;

		// The profile and its feeds are saved together or not at all.
		$save = static function () use ( $participant, $feed_choice, $feed_repository ) {
			$saved = ! ( $feed_choice && null !== $feed_choice['feed_ids'] )
				|| $feed_repository->replace_feeds( (int) $participant->id, $feed_choice['feed_ids'] );
			return $saved && $participant->save();
		};

		$requests = new MailingRequests();
		if ( $new_profile === $old_profile ) {
			$result = $requests->transaction( $save );
		} else {
			// Granting, withdrawing or declining also settles a pending mailing
			// request. Taking a decline back leaves it and its deadline alone.
			$options = 'declined' === $old_profile && 'minimal' === $new_profile ? array( 'outcome' => null ) : array();
			if ( 'marketing' === $new_profile ) {
				$participant->status = 'confirmed';
			}
			$result = $requests->change_permission( (int) $participant->id, $new_profile, 'admin_edit', $save, $options );
		}

		$wpdb->suppress_errors( false );
		$db_error = $wpdb->last_error;

		if ( ! $result ) {
			$error_message = __( 'Failed to update participant.', 'fair-audience' );
			if ( $db_error && $db_error !== $last_error_before ) {
				$error_message .= ' ' . $db_error;
			}
			return new WP_Error(
				'update_failed',
				$error_message,
				array( 'status' => 500 )
			);
		}

		return rest_ensure_response(
			array(
				'id'      => $participant->id,
				'message' => __( 'Participant updated successfully.', 'fair-audience' ),
			)
		);
	}

	/**
	 * Delete participant.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function delete_item( $request ) {
		$id          = $request->get_param( 'id' );
		$participant = $this->repository->get_by_id( $id );

		if ( ! $participant ) {
			return new WP_Error(
				'participant_not_found',
				__( 'Participant not found.', 'fair-audience' ),
				array( 'status' => 404 )
			);
		}

		$outcome = '';
		$result  = ( new ParticipantCleanup() )->remove(
			$participant,
			$request->get_param( 'erase_responses' ) ? LinkCleanup::DELETE_WITH_RESPONSES : LinkCleanup::DELETE,
			static function () use ( $participant, $id, &$outcome ) {
				$requests = new MailingRequests();
				$outcome  = $requests->locked(
					(int) $id,
					static function () use ( $requests, $participant, $id ) {
						// The profile holds the only record of a withdrawal still to be logged.
						if ( ! $requests->record_unlogged( (int) $id ) ) {
							return 'unlogged';
						}

						$deleted = $requests->transaction(
							static function () use ( $requests, $participant, $id ) {
								// Pending confirmations belong to the deleted profile.
								return $participant->delete() && $requests->forget( (int) $id );
							}
						);
						return $deleted ? 'deleted' : 'failed';
					}
				);
				return 'deleted' === $outcome;
			}
		);
		if ( 'unlogged' === $outcome ) {
			return new WP_Error(
				'consent_record_pending',
				__( 'The participant was not deleted, because the record of their mailing withdrawal could not be saved yet. Please try again later.', 'fair-audience' ),
				array( 'status' => 503 )
			);
		}
		if ( ! $result['done'] ) {
			return new WP_Error(
				'deletion_failed',
				__( 'Failed to delete participant.', 'fair-audience' ),
				array( 'status' => 500 )
			);
		}

		MailingRequests::forget_waiting_categories( (int) $id );
		( new ParticipantFeedRepository() )->delete_by_participant( (int) $id );

		return rest_ensure_response(
			array(
				'message' => __( 'Participant deleted successfully.', 'fair-audience' ),
				// Plugins whose records still name the deleted profile.
				'pending' => $result['pending'],
			)
		);
	}

	/**
	 * Get the manage subscription URL for a participant.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function get_subscription_url( $request ) {
		$id          = $request->get_param( 'id' );
		$participant = $this->repository->get_by_id( $id );

		if ( ! $participant ) {
			return new WP_Error(
				'participant_not_found',
				__( 'Participant not found.', 'fair-audience' ),
				array( 'status' => 404 )
			);
		}

		return rest_ensure_response(
			array(
				'url' => ManageSubscriptionToken::get_url( $participant->id ),
			)
		);
	}

	/**
	 * Resend the confirmation email of a pending mailing request, also after
	 * its link expired or was never delivered. The new link replaces the
	 * earlier one; the request keeps its deadline.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function resend_mailing_confirmation( $request ) {
		$id          = (int) $request->get_param( 'id' );
		$participant = $this->repository->get_by_id( $id );

		if ( ! $participant ) {
			return new WP_Error(
				'participant_not_found',
				__( 'Participant not found.', 'fair-audience' ),
				array( 'status' => 404 )
			);
		}

		$requests = new MailingRequests();
		if ( ! $requests->pending( $id ) ) {
			return new WP_Error(
				'participant_not_pending',
				__( 'Participant is not awaiting mailing-list confirmation.', 'fair-audience' ),
				array( 'status' => 409 )
			);
		}

		$token = $requests->renew_link( $id );
		if ( ! $token ) {
			return new WP_Error(
				'token_creation_failed',
				__( 'Failed to create confirmation token.', 'fair-audience' ),
				array( 'status' => 500 )
			);
		}

		$email_service = new EmailService();
		$sent          = $email_service->send_confirmation_email( $participant, $token->token );
		if ( ! $sent ) {
			return new WP_Error(
				'email_send_failed',
				__( 'Failed to send confirmation email.', 'fair-audience' ),
				array( 'status' => 502 )
			);
		}

		return rest_ensure_response(
			array(
				'success' => true,
				'message' => __( 'Confirmation email sent.', 'fair-audience' ),
			)
		);
	}

	/**
	 * Prepare item for response.
	 *
	 * @param Participant     $participant Participant model.
	 * @param WP_REST_Request $request     Request object.
	 * @return array Response data.
	 */
	public function prepare_item_for_response( $participant, $request ) {
		$wp_user = null;
		if ( $participant->wp_user_id ) {
			$user = get_userdata( $participant->wp_user_id );
			if ( $user ) {
				$wp_user = array(
					'id'           => $user->ID,
					'display_name' => $user->display_name,
					'email'        => $user->user_email,
				);
			}
		}

		return array(
			'id'                     => $participant->id,
			'name'                   => $participant->name,
			'surname'                => $participant->surname,
			'email'                  => $participant->email,
			'phone'                  => $participant->phone,
			'instagram'              => $participant->instagram,
			'email_profile'          => $participant->email_profile,
			'weekly_summary_opt_out' => (bool) $participant->weekly_summary_opt_out,
			'weekly_feed_mode'       => $participant->weekly_feed_mode,
			'status'                 => $participant->status,
			'wp_user_id'             => $participant->wp_user_id,
			'wp_user'                => $wp_user,
			'created_at'             => $participant->created_at,
			'updated_at'             => $participant->updated_at,
		);
	}

	/**
	 * Optional weekly email preferences an update may set. An omitted
	 * preference keeps its stored value.
	 *
	 * @return array REST args.
	 */
	private function get_weekly_preference_args() {
		return array(
			'weekly_summary_opt_out' => array(
				'description' => __( 'Whether the participant opted out of the weekly events summary.', 'fair-audience' ),
				'type'        => 'boolean',
			),
			'weekly_feed_mode'       => array(
				'description' => __( 'Which event feeds the participant subscribes to: the selected ones, or none.', 'fair-audience' ),
				'type'        => 'string',
				'enum'        => array( WeeklyFeeds::MODE_SELECTED, WeeklyFeeds::CHOICE_NONE ),
			),
			'weekly_feed_ids'        => array(
				'description' => __( 'Chosen event feed IDs, with the selected mode.', 'fair-audience' ),
				'type'        => 'array',
				'items'       => array(
					'type'    => 'integer',
					'minimum' => 1,
				),
			),
		);
	}

	/**
	 * Normalize email value: convert empty strings to null.
	 *
	 * @param string|null $email Email value from request.
	 * @return string|null Normalized email or null if empty.
	 */
	private function normalize_email( $email ) {
		if ( null === $email || '' === $email || '' === trim( $email ) ) {
			return null;
		}
		return $email;
	}

	/**
	 * Check permissions for creating.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return bool True if user has permission.
	 */
	public function create_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Check permissions for updating.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return bool True if user has permission.
	 */
	public function update_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Check permissions for deleting.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return bool True if user has permission.
	 */
	public function delete_item_permissions_check( $request ) {
		return current_user_can( 'manage_options' );
	}
}
