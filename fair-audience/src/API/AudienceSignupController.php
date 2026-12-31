<?php
/**
 * Audience Signup REST API Controller
 *
 * @package FairAudience
 */

namespace FairAudience\API;

use FairAudience\Database\ParticipantRepository;
use FairAudience\Models\Participant;
use FairAudience\Services\EmailService;
use FairAudience\Services\MailingRequests;
use FairAudience\Services\ParticipantProfiles;
use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * REST API controller for standalone audience signup.
 */
class AudienceSignupController extends WP_REST_Controller {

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
	protected $rest_base = 'audience-signup';

	/**
	 * Participant repository instance.
	 *
	 * @var ParticipantRepository
	 */
	private $participant_repository;

	/**
	 * Mailing requests.
	 *
	 * @var MailingRequests
	 */
	private $mailing_requests;

	/**
	 * Rate limit: max requests per email per hour.
	 */
	const RATE_LIMIT_MAX = 3;

	/**
	 * Rate limit window in seconds (1 hour).
	 */
	const RATE_LIMIT_WINDOW = 3600;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->participant_repository = new ParticipantRepository();
		$this->mailing_requests       = new MailingRequests();
	}

	/**
	 * Register REST API routes.
	 */
	public function register_routes() {
		// POST /fair-audience/v1/audience-signup.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => '__return_true',
					'args'                => array(
						'name'                  => array(
							'type'              => 'string',
							'required'          => true,
							'sanitize_callback' => 'sanitize_text_field',
						),
						'surname'               => array(
							'type'              => 'string',
							'required'          => false,
							'default'           => '',
							'sanitize_callback' => 'sanitize_text_field',
						),
						'email'                 => array(
							'type'              => 'string',
							'required'          => true,
							'sanitize_callback' => 'sanitize_email',
							'validate_callback' => function ( $value ) {
								return is_email( $value );
							},
						),
						'instagram'             => array(
							'type'              => 'string',
							'required'          => false,
							'default'           => '',
							'sanitize_callback' => 'sanitize_text_field',
						),
						'keep_informed'         => array(
							'type'              => 'boolean',
							'required'          => false,
							'default'           => false,
							'sanitize_callback' => 'rest_sanitize_boolean',
						),
						'participant_id'        => array(
							'type'              => 'integer',
							'required'          => false,
							'default'           => 0,
							'sanitize_callback' => 'absint',
						),
						'event_date_id'         => array(
							'type'     => 'integer',
							'required' => false,
							'default'  => 0,
						),
						'post_id'               => array(
							'type'     => 'integer',
							'required' => false,
							'default'  => 0,
						),
						// No 'type' or item schema: Fair Form owns the question
						// types and their validation, and answers are ignored
						// without it.
						'questionnaire_answers' => array(
							'required' => false,
							'default'  => array(),
						),
					),
				),
			)
		);
	}

	/**
	 * Create signup (submit form).
	 *
	 * An anonymous visitor gets the same answer, and no session, whether the
	 * address is known or not: the email that follows tells its owner more.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function create_item( $request ) {
		$name           = $request->get_param( 'name' );
		$surname        = $request->get_param( 'surname' );
		$email          = $request->get_param( 'email' );
		$instagram      = $request->get_param( 'instagram' );
		$keep_informed  = $request->get_param( 'keep_informed' );
		$event_date_id  = $request->get_param( 'event_date_id' );
		$post_id        = $request->get_param( 'post_id' );
		$participant_id = $request->get_param( 'participant_id' );

		// Validate email.
		if ( ! is_email( $email ) ) {
			return new WP_Error(
				'invalid_email',
				__( 'Please enter a valid email address.', 'fair-audience' ),
				array( 'status' => 400 )
			);
		}

		// Logged-in WP users with a linked participant skip the email lookup
		// and rate limit. Their wp_user_id is a stronger identity than the
		// typed email — typing someone else's email mustn't let them update
		// that participant's record.
		$participant = null;
		$wp_user_id  = get_current_user_id();
		if ( $wp_user_id ) {
			$participant = $this->participant_repository->get_by_user_id( $wp_user_id );
		}
		$is_own = (bool) $participant;

		if ( ! $is_own ) {
			if ( $this->is_rate_limited( $email ) ) {
				return new WP_Error(
					'rate_limited',
					__( 'Too many requests. Please try again later.', 'fair-audience' ),
					array( 'status' => 429 )
				);
			}
			$this->increment_rate_limit( $email );

			if ( $participant_id > 0 ) {
				// If a participant_id was provided via token, use that participant directly.
				$participant = $this->participant_repository->get_by_id( $participant_id );

				// The confirmation goes to that participant's own address, so
				// its limit counts as well as the typed one's.
				if ( $participant && $keep_informed && $participant->email && 0 !== strcasecmp( $participant->email, $email ) ) {
					if ( $this->is_rate_limited( $participant->email ) ) {
						return new WP_Error(
							'rate_limited',
							__( 'Too many requests. Please try again later.', 'fair-audience' ),
							array( 'status' => 429 )
						);
					}
					$this->increment_rate_limit( $participant->email );
				}
			}

			// Check if email already exists.
			$participant = $participant ?? $this->participant_repository->get_by_email( $email );
		}

		// Validate the answers before anything is written.
		$questionnaire_answers = $this->prepare_questionnaire_answers( $request );
		if ( is_wp_error( $questionnaire_answers ) ) {
			return $questionnaire_answers;
		}

		if ( $participant ) {
			// Update instagram if provided and different.
			if ( ! empty( $instagram ) && $participant->instagram !== $instagram ) {
				$participant->instagram = $instagram;
				$participant->save();
			}
		} else {
			// Asking for the mailing grants nothing: the profile starts
			// without permission, whatever was ticked.
			$participant = ( new ParticipantProfiles( $this->participant_repository ) )->find_or_create_named(
				$email,
				array(
					'name'      => $name,
					'surname'   => $surname,
					'instagram' => $instagram,
				)
			);

			if ( ! $participant ) {
				return $this->creation_failed();
			}
		}

		// Save questionnaire answers, also for existing participants. A failure
		// ends here, so the retry is what starts the mailing request.
		$saved = $this->save_questionnaire_answers( $participant, $questionnaire_answers, $event_date_id, $post_id );
		if ( is_wp_error( $saved ) ) {
			return $saved;
		}

		if ( $is_own ) {
			return $this->answer_own_signup( $participant, (bool) $keep_informed );
		}

		if ( $keep_informed ) {
			if ( MailingRequests::is_subscriber( $participant ) ) {
				// Already subscribed: the promised email says so.
				EmailService::defer( 'send_manage_subscription_link', array( $participant ) );
			} elseif ( ! $this->mailing_requests->request( $participant, MailingRequests::SOURCE_AUDIENCE_SIGNUP ) ) {
				return $this->creation_failed();
			}

			return rest_ensure_response(
				array(
					'success' => true,
					'message' => __( 'Please check your email to confirm your subscription.', 'fair-audience' ),
					'status'  => 'pending',
				)
			);
		}

		return rest_ensure_response(
			array(
				'success' => true,
				'message' => __( 'You have been registered successfully!', 'fair-audience' ),
				'status'  => 'registered',
			)
		);
	}

	/**
	 * Answer a signed-in user who used the form for their own participant.
	 * Their account proves who they are, so the mailing starts at once.
	 *
	 * @param Participant $participant   The user's participant.
	 * @param bool        $keep_informed Whether they asked for the mailing.
	 * @return WP_REST_Response|WP_Error
	 */
	private function answer_own_signup( Participant $participant, bool $keep_informed ) {
		if ( $keep_informed && ! MailingRequests::is_subscriber( $participant ) ) {
			$participant->status = 'confirmed';

			if ( ! $this->mailing_requests->change_permission( (int) $participant->id, 'marketing', 'signed_in', array( $participant, 'save' ) ) ) {
				return $this->creation_failed();
			}

			return rest_ensure_response(
				array(
					'success' => true,
					'message' => __( 'You have been subscribed.', 'fair-audience' ),
					'status'  => 'confirmed',
				)
			);
		}

		return rest_ensure_response(
			array(
				'success' => true,
				'message' => __( "You're already registered!", 'fair-audience' ),
				'status'  => 'already_registered',
			)
		);
	}

	/**
	 * Error for a signup that could not be stored.
	 *
	 * @return WP_Error
	 */
	private function creation_failed(): WP_Error {
		return new WP_Error(
			'creation_failed',
			__( 'Failed to process signup. Please try again.', 'fair-audience' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * Parse and check the questionnaire answers with Fair Form's rules.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return array|WP_Error Sanitized answers, empty without Fair Form, or an error on invalid input.
	 */
	private function prepare_questionnaire_answers( $request ) {
		if ( ! class_exists( '\FairForm\Services\QuestionnaireService' ) ) {
			return array();
		}

		$service = new \FairForm\Services\QuestionnaireService();
		$answers = $service->sanitize_answers(
			$service->parse_answers( $request->get_param( 'questionnaire_answers' ) )
		);
		if ( is_wp_error( $answers ) ) {
			return $answers;
		}

		// This form takes no uploads. A file answer could only name someone
		// else's attachment, which the answers email would then link to.
		return array_values(
			array_filter(
				$answers,
				static function ( $answer ) {
					return 'file_upload' !== $answer['question_type'];
				}
			)
		);
	}

	/**
	 * Save questionnaire answers through Fair Form and queue the email with
	 * them. Does nothing when there are no answers.
	 *
	 * @param Participant $participant   Participant the answers belong to.
	 * @param array       $answers       Answers from prepare_questionnaire_answers().
	 * @param int         $event_date_id Event date ID, or 0.
	 * @param int         $post_id       Source post ID, or 0.
	 * @return true|WP_Error True, or an error when the answers were not stored.
	 */
	private function save_questionnaire_answers( $participant, $answers, $event_date_id, $post_id ) {
		if ( empty( $answers ) ) {
			return true;
		}

		$submission_id = ( new \FairForm\Services\QuestionnaireService() )->save_answers(
			$participant->id,
			$answers,
			$event_date_id,
			$post_id,
			__( 'Audience Signup', 'fair-audience' )
		);

		if ( ! $submission_id ) {
			// The same for new and known participants, so it doesn't tell
			// whether the email was registered before.
			return new WP_Error(
				'questionnaire_save_failed',
				__( 'Your answers could not be saved. Please try again.', 'fair-audience' ),
				array( 'status' => 500 )
			);
		}

		// Deferred so a slow mail transport can't make this request time out.
		EmailService::defer(
			'send_audience_signup_answers_email',
			array( $participant, $submission_id, $answers, $post_id )
		);

		return true;
	}

	/**
	 * Check if email is rate limited.
	 *
	 * @param string $email Email address.
	 * @return bool True if rate limited.
	 */
	private function is_rate_limited( $email ) {
		$transient_key = 'fair_audience_audience_signup_' . md5( $email );
		$count         = get_transient( $transient_key );

		return $count && (int) $count >= self::RATE_LIMIT_MAX;
	}

	/**
	 * Increment rate limit counter.
	 *
	 * @param string $email Email address.
	 */
	private function increment_rate_limit( $email ) {
		$transient_key = 'fair_audience_audience_signup_' . md5( $email );
		$count         = get_transient( $transient_key );

		if ( $count ) {
			set_transient( $transient_key, (int) $count + 1, self::RATE_LIMIT_WINDOW );
		} else {
			set_transient( $transient_key, 1, self::RATE_LIMIT_WINDOW );
		}
	}
}
