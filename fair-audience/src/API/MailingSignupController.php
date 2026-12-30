<?php
/**
 * Mailing Signup REST API Controller
 *
 * @package FairAudience
 */

namespace FairAudience\API;

use FairAudience\Database\ParticipantRepository;
use FairAudience\Database\ParticipantCategoryRepository;
use FairAudience\Models\Participant;
use FairAudience\Services\EmailConfirmation;
use FairAudience\Services\EmailService;
use FairAudience\Services\MailingRequests;
use FairAudience\Services\MailingSignupWeeklyPolicy;
use FairAudience\Services\WeeklyFeeds;
use WP_REST_Controller;
use WP_REST_Server;
use WP_REST_Request;
use WP_REST_Response;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * REST API controller for mailing list signup.
 */
class MailingSignupController extends WP_REST_Controller {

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
	protected $rest_base = 'mailing-signup';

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
	 * Participant category repository instance.
	 *
	 * @var ParticipantCategoryRepository
	 */
	private $category_repository;

	/**
	 * Weekly email feeds.
	 *
	 * @var WeeklyFeeds
	 */
	private $weekly_feeds;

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
		$this->category_repository    = new ParticipantCategoryRepository();
		$this->weekly_feeds           = new WeeklyFeeds();
	}

	/**
	 * Register REST API routes.
	 */
	public function register_routes() {
		// POST /fair-audience/v1/mailing-signup.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => '__return_true',
					'args'                => array(
						'name'            => array(
							'type'              => 'string',
							'required'          => true,
							'sanitize_callback' => 'sanitize_text_field',
						),
						'surname'         => array(
							'type'              => 'string',
							'required'          => true,
							'sanitize_callback' => 'sanitize_text_field',
						),
						'email'           => array(
							'type'              => 'string',
							'required'          => true,
							'sanitize_callback' => 'sanitize_email',
							'validate_callback' => function ( $value ) {
								return is_email( $value );
							},
						),
						'category_ids'    => array(
							'type'    => 'array',
							'default' => array(),
							'items'   => array(
								'type' => 'integer',
							),
						),
						// General marketing consent, independent of the weekly
						// feeds. Omitted (older forms): the signup grants it, as
						// before.
						'marketing'       => array(
							'type' => 'boolean',
						),
						// Omitted: the weekly opt-out is left as it is.
						'weekly_summary'  => array(
							'type' => 'boolean',
						),
						// Omitted: the weekly feeds are left as they are. An
						// empty list chooses no feeds, not every feed.
						'weekly_feed_ids' => array(
							'type'  => 'array',
							'items' => array(
								'type' => 'integer',
							),
						),
						// Signed by the Mailing Signup block: the form's feed
						// policy, which the weekly fields must follow.
						'weekly_config'   => array(
							'type' => 'string',
						),
					),
				),
			)
		);

		// GET /fair-audience/v1/mailing-signup/weekly-feeds.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/weekly-feeds',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_weekly_feeds' ),
					'permission_callback' => array( $this, 'editor_permissions_check' ),
				),
			)
		);

		// POST /fair-audience/v1/mailing-signup/confirm.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/confirm',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'confirm_email' ),
					'permission_callback' => '__return_true',
					'args'                => array(
						'token' => array(
							'type'              => 'string',
							'required'          => true,
							'sanitize_callback' => 'sanitize_text_field',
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
		$name         = $request->get_param( 'name' );
		$surname      = $request->get_param( 'surname' );
		$email        = $request->get_param( 'email' );
		$category_ids = $request->get_param( 'category_ids' ) ?? array();

		// Validate email.
		if ( ! is_email( $email ) ) {
			return new WP_Error(
				'invalid_email',
				__( 'Please enter a valid email address.', 'fair-audience' ),
				array( 'status' => 400 )
			);
		}

		// Rejected before anything changes, whoever is signing up.
		$weekly_preferences = $this->weekly_preferences( $request );
		if ( null !== $request->get_param( 'weekly_config' ) ) {
			$weekly_preferences = $this->apply_form_policy( (string) $request->get_param( 'weekly_config' ), $weekly_preferences );
			if ( is_wp_error( $weekly_preferences ) ) {
				return $weekly_preferences;
			}
		}
		if ( array_key_exists( 'feed_ids', $weekly_preferences ) ) {
			$checked = $this->weekly_feeds->resolve_selection( $weekly_preferences['feed_ids'] );
			if ( is_wp_error( $checked ) ) {
				return $checked;
			}
			$weekly_preferences['feed_ids'] = $checked;
		}

		// Feeds never imply marketing consent, so a signup that declines
		// marketing must at least subscribe to a feed.
		$marketing = null === $request->get_param( 'marketing' ) ? null : (bool) $request->get_param( 'marketing' );
		if ( false === $marketing && empty( $weekly_preferences['feed_ids'] ) ) {
			return new WP_Error(
				'nothing_to_subscribe',
				__( 'Please choose marketing emails or at least one event feed.', 'fair-audience' ),
				array( 'status' => 400 )
			);
		}

		// Logged-in WP users with a linked participant skip the email
		// confirmation dance: we already trust their identity, so just apply
		// the marketing choice, weekly preferences and category selections.
		// They can only ever change their own linked participant.
		$wp_user_id = get_current_user_id();
		if ( $wp_user_id ) {
			$wp_participant = $this->participant_repository->get_by_user_id( $wp_user_id );
			if ( $wp_participant ) {
				return $this->subscribe_wp_user( $wp_participant, $category_ids, $weekly_preferences, $marketing );
			}
		}

		// Check rate limit.
		if ( $this->is_rate_limited( $email ) ) {
			return new WP_Error(
				'rate_limited',
				__( 'Too many requests. Please try again later.', 'fair-audience' ),
				array( 'status' => 429 )
			);
		}

		// Increment rate limit counter.
		$this->increment_rate_limit( $email );

		$participant = $this->participant_repository->get_by_email( $email );

		if ( ! $participant ) {
			// The profile starts without permission; the link grants it.
			$participant = new Participant();
			$participant->populate(
				array(
					'name'    => $name,
					'surname' => $surname,
					'email'   => $email,
				)
			);

			if ( ! $participant->save() ) {
				return self::signup_failed();
			}
		}

		if ( ! $this->ask_for_confirmation( $participant, $weekly_preferences, array_map( 'intval', $category_ids ), $marketing ) ) {
			return self::signup_failed();
		}

		// The email is deferred to a cron tick so a slow or unreachable mail
		// transport can't make this request time out. If it isn't delivered,
		// the request stays, and an organizer can resend it.
		return rest_ensure_response(
			array(
				'success' => true,
				'message' => __( 'Please check your email to confirm your subscription.', 'fair-audience' ),
				'status'  => 'pending',
			)
		);
	}

	/**
	 * Send the owner of a typed address the email that settles the signup.
	 *
	 * Someone who already receives what the signup asks for gets the link to
	 * their subscription page instead of a confirmation: only the address's
	 * owner may change its preferences, so nothing submitted is kept.
	 *
	 * @param Participant $participant  Participant with the typed address.
	 * @param array       $weekly       Checked weekly preferences.
	 * @param int[]       $category_ids Selected category IDs.
	 * @param bool|null   $marketing    Marketing choice; null asks for it, as older forms do.
	 * @return bool Success.
	 */
	private function ask_for_confirmation( Participant $participant, array $weekly, array $category_ids, $marketing ): bool {
		$weekly_only = false === $marketing;

		if ( MailingRequests::is_subscriber( $participant )
			|| ( $weekly_only && $this->weekly_feeds->selected( (int) $participant->id ) )
		) {
			EmailService::defer( 'send_manage_subscription_link', array( $participant ) );
			return true;
		}

		$preferences = $weekly;
		if ( $category_ids ) {
			$preferences['category_ids'] = $category_ids;
		}

		$asked = $weekly_only
			? $this->mailing_requests->request_weekly_only( $participant, $weekly )
			: $this->mailing_requests->request( $participant, MailingRequests::SOURCE_MAILING_SIGNUP, $preferences );

		// Categories wait as long as the link does (48 hours).
		if ( $asked && $category_ids ) {
			set_transient( EmailConfirmation::PENDING_CATEGORIES_PREFIX . $participant->id, $category_ids, 48 * HOUR_IN_SECONDS );
		}

		return $asked;
	}

	/**
	 * Error for a signup that could not be stored.
	 *
	 * @return WP_Error
	 */
	private static function signup_failed(): WP_Error {
		return new WP_Error(
			'creation_failed',
			__( 'Failed to process signup. Please try again.', 'fair-audience' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * Confirm email via token.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error Response object or error.
	 */
	public function confirm_email( $request ) {
		$outcome = ( new EmailConfirmation( null, null, $this->weekly_feeds, $this->category_repository ) )->confirm( (string) $request->get_param( 'token' ) );

		$errors = array(
			EmailConfirmation::INVALID_TOKEN         => array( __( 'Invalid or expired confirmation link. Please sign up again.', 'fair-audience' ), 400 ),
			EmailConfirmation::TOKEN_EXPIRED         => array( __( 'This confirmation link has expired. Please sign up again.', 'fair-audience' ), 400 ),
			EmailConfirmation::PARTICIPANT_NOT_FOUND => array( __( 'Invalid confirmation link. Please sign up again.', 'fair-audience' ), 400 ),
			EmailConfirmation::UPDATE_FAILED         => array( __( 'Failed to confirm subscription. Please try again.', 'fair-audience' ), 500 ),
		);

		if ( isset( $errors[ $outcome ] ) ) {
			return new WP_Error( $outcome, $errors[ $outcome ][0], array( 'status' => $errors[ $outcome ][1] ) );
		}

		return rest_ensure_response(
			array(
				'success' => true,
				'message' => __( 'Your email has been confirmed. Welcome!', 'fair-audience' ),
				'status'  => 'confirmed',
			)
		);
	}

	/**
	 * Subscribe a logged-in WP user directly, bypassing the email-confirmation
	 * dance. The user's identity is already trusted by WordPress, so we
	 * apply the marketing choice, weekly preferences and category
	 * selections. Declining marketing keeps the stored email profile.
	 *
	 * @param \FairAudience\Models\Participant $participant        Participant linked to the WP user.
	 * @param array                            $category_ids       Selected category IDs.
	 * @param array                            $weekly_preferences Checked weekly preferences; see {@see WeeklyFeeds::apply()}.
	 * @param bool|null                        $marketing          Marketing choice; null grants it, as older forms did.
	 * @return \WP_REST_Response|\WP_Error
	 */
	private function subscribe_wp_user( $participant, $category_ids, array $weekly_preferences = array(), $marketing = null ) {
		$was_marketing   = ( 'marketing' === $participant->email_profile && 'confirmed' === $participant->status );
		$wants_marketing = false !== $marketing;

		$rejected = null;
		$save     = function () use ( $participant, $category_ids, $weekly_preferences, &$rejected ) {
			if ( $weekly_preferences ) {
				$applied = $this->weekly_feeds->apply( $participant, $weekly_preferences );
				if ( is_wp_error( $applied ) ) {
					$rejected = $applied;
					return false;
				}
			}

			$participant->status = 'confirmed';
			return $participant->save()
				&& ( empty( $category_ids ) || $this->category_repository->set_categories( $participant->id, array_map( 'intval', $category_ids ) ) );
		};

		$saved = $wants_marketing
			? $this->mailing_requests->change_permission( (int) $participant->id, 'marketing', 'signed_in', $save )
			: $this->mailing_requests->transaction( $save );
		if ( ! $saved ) {
			return $rejected ?? self::signup_failed();
		}

		if ( ( $was_marketing || ! $wants_marketing ) && $weekly_preferences ) {
			return rest_ensure_response(
				array(
					'success' => true,
					'message' => __( 'Your email preferences have been updated.', 'fair-audience' ),
					'status'  => 'preferences_updated',
				)
			);
		}

		if ( $was_marketing ) {
			return rest_ensure_response(
				array(
					'success' => true,
					'message' => __( "You're already subscribed!", 'fair-audience' ),
					'status'  => 'already_subscribed',
				)
			);
		}

		return rest_ensure_response(
			array(
				'success' => true,
				'message' => __( 'You have been subscribed.', 'fair-audience' ),
				'status'  => 'confirmed',
			)
		);
	}

	/**
	 * The weekly preferences a request submitted.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return array `weekly_summary` (bool) and `feed_ids` (raw), each only when submitted.
	 */
	private function weekly_preferences( $request ) {
		$preferences = array();
		if ( null !== $request->get_param( 'weekly_summary' ) ) {
			$preferences['weekly_summary'] = (bool) $request->get_param( 'weekly_summary' );
		}
		if ( null !== $request->get_param( 'weekly_feed_ids' ) ) {
			$preferences['feed_ids'] = $request->get_param( 'weekly_feed_ids' );
		}

		return $preferences;
	}

	/**
	 * Apply the Mailing Signup block's feed policy to submitted weekly
	 * preferences.
	 *
	 * A hidden-feed form subscribes to its configured feed whatever IDs were
	 * submitted. Accepting the weekly update needs at least one feed;
	 * declining it with no feeds leaves the feed choice unchanged.
	 *
	 * @param string $config      Signed form configuration.
	 * @param array  $preferences Submitted preferences; see {@see self::weekly_preferences()}.
	 * @return array|WP_Error Preferences to apply, or an error.
	 */
	private function apply_form_policy( string $config, array $preferences ) {
		$policy = MailingSignupWeeklyPolicy::verify( $config );
		if ( ! $policy ) {
			return new WP_Error(
				'invalid_weekly_config',
				__( 'This form is out of date. Please reload the page and try again.', 'fair-audience' ),
				array( 'status' => 400 )
			);
		}

		if ( ! array_key_exists( 'weekly_summary', $preferences ) ) {
			return new WP_Error(
				'weekly_summary_required',
				__( 'Please say whether you want to receive the weekly update.', 'fair-audience' ),
				array( 'status' => 400 )
			);
		}

		$weekly = $preferences['weekly_summary'];

		if ( MailingSignupWeeklyPolicy::FEEDS_HIDDEN === $policy['feeds'] ) {
			unset( $preferences['feed_ids'] );
			if ( $weekly ) {
				$offered = array_column( $this->weekly_feeds->subscribable(), 'id' );
				if ( $this->weekly_feeds->is_available() && ! in_array( $policy['feed_id'], $offered, true ) ) {
					return new WP_Error(
						'weekly_feed_unavailable',
						__( 'The weekly update of this form is not available right now. Please sign up without it.', 'fair-audience' ),
						array( 'status' => 400 )
					);
				}
				$preferences['feed_ids'] = array( $policy['feed_id'] );
			}

			return $preferences;
		}

		$feed_ids = $preferences['feed_ids'] ?? array();
		if ( empty( $feed_ids ) ) {
			if ( $weekly ) {
				return new WP_Error(
					'weekly_feed_required',
					__( 'Please choose at least one event feed to receive the weekly update.', 'fair-audience' ),
					array( 'status' => 400 )
				);
			}
			unset( $preferences['feed_ids'] );
		}

		return $preferences;
	}

	/**
	 * Feeds a Mailing Signup block can offer, for the block editor.
	 *
	 * @return WP_REST_Response
	 */
	public function get_weekly_feeds() {
		return rest_ensure_response(
			array(
				'available' => $this->weekly_feeds->is_available(),
				'feeds'     => array_map(
					function ( $feed ) {
						return array(
							'id'   => (int) $feed['id'],
							'name' => (string) $feed['name'],
						);
					},
					$this->weekly_feeds->subscribable()
				),
			)
		);
	}

	/**
	 * Whether the current user can configure blocks.
	 *
	 * @return bool
	 */
	public function editor_permissions_check() {
		return current_user_can( 'edit_posts' );
	}

	/**
	 * Check if email is rate limited.
	 *
	 * @param string $email Email address.
	 * @return bool True if rate limited.
	 */
	private function is_rate_limited( $email ) {
		$transient_key = 'fair_audience_signup_' . md5( $email );
		$count         = get_transient( $transient_key );

		return $count && (int) $count >= self::RATE_LIMIT_MAX;
	}

	/**
	 * Increment rate limit counter.
	 *
	 * @param string $email Email address.
	 */
	private function increment_rate_limit( $email ) {
		$transient_key = 'fair_audience_signup_' . md5( $email );
		$count         = get_transient( $transient_key );

		if ( $count ) {
			set_transient( $transient_key, (int) $count + 1, self::RATE_LIMIT_WINDOW );
		} else {
			set_transient( $transient_key, 1, self::RATE_LIMIT_WINDOW );
		}
	}
}
