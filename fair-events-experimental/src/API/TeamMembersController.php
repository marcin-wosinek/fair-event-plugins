<?php
/**
 * REST API controller for the team member directory.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEvents\Models\EventDates;
use FairEventsExperimental\EventImages\Source;
use FairEventsExperimental\Frontend\NotificationPreferencesPage;
use FairEventsExperimental\MemberNotifications\Channels;
use FairEventsExperimental\MemberNotifications\Preferences;
use FairEventsExperimental\MemberNotifications\PreferencesToken;
use FairEventsExperimental\Models\TeamMemberRepository;
use FairEventsExperimental\Services\PromotionalTeamProfiles;
use FairEventsExperimental\Services\TeamMembership;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Administrator-only list, read, create, update and delete of sitewide team
 * member profiles (#2394).
 *
 * `/fair-events/v1/team-members` and `/fair-events/v1/team-members/{id}`.
 * Profiles carry personal contact details, so every route requires
 * `manage_options`. Registered only while the `team-members` bundle is on.
 *
 * Only the name is required. On update, omitted fields keep their value and
 * an empty string (or null for the gender and portrait) clears one. The
 * website is an absolute http(s) URL, the bio plain text with its line
 * breaks, and the portrait an image attachment from the Media Library
 * (#2421); clearing the portrait keeps the attachment. An Instagram handle
 * must be valid when it is new or changed; an older invalid one stays
 * editable and is left out of promotional reads. Every problem is
 * reported together, keyed by field, in the standard `rest_invalid_param`
 * shape, and a rejected submission changes nothing. A profile still
 * assigned to an event or one of its programme items cannot be deleted
 * (409 `rest_team_member_linked`, with the events and their programme
 * items in `data.events`).
 *
 * `/fair-events/v1/team-members/{id}/preferences-link` (#2608) reads, issues
 * and replaces the private link with which a member chooses their
 * notifications. Replacing a link that still works must be explicit.
 */
class TeamMembersController extends WP_REST_Controller {

	use ManageOptionsPermissions;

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
	protected $rest_base = 'team-members';

	/**
	 * Maximum stored length of each text field.
	 */
	private const MAX_LENGTHS = array(
		'name'         => 191,
		'surname'      => 191,
		'instagram'    => 191,
		'email'        => 254,
		'facebook_url' => 500,
		'phone'        => 64,
		'website_url'  => 500,
		'bio'          => 2000,
	);

	/**
	 * Storage.
	 *
	 * @var TeamMemberRepository
	 */
	private $repository;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->repository = new TeamMemberRepository();
	}

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		$this->register_link_route();

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'get_items_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'create_item_permissions_check' ),
					'args'                => $this->get_profile_args(),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)',
			array(
				'args' => array(
					'id' => array(
						'description' => __( 'Unique identifier for the team member.', 'fair-events-experimental' ),
						'type'        => 'integer',
					),
				),
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => $this->get_profile_args(),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_item' ),
					'permission_callback' => array( $this, 'delete_item_permissions_check' ),
				),
			)
		);
	}

	/**
	 * Register the private preferences link of a member.
	 *
	 * @return void
	 */
	private function register_link_route() {
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/preferences-link',
			array(
				'args' => array(
					'id' => array(
						'description' => __( 'Unique identifier for the team member.', 'fair-events-experimental' ),
						'type'        => 'integer',
					),
				),
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_preferences_link' ),
					'permission_callback' => array( $this, 'get_item_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'issue_preferences_link' ),
					'permission_callback' => array( $this, 'update_item_permissions_check' ),
					'args'                => array(
						'replace' => array(
							'description' => __( 'Whether to replace a link that still works.', 'fair-events-experimental' ),
							'type'        => 'boolean',
							'default'     => false,
						),
					),
				),
			)
		);
	}

	/**
	 * A member's private preferences link and what they chose.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_preferences_link( $request ) {
		$member = $this->repository->find( (int) $request['id'] );
		return $member ? $this->present_link( $member ) : $this->not_found();
	}

	/**
	 * Issue a member's private preferences link, or replace it.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function issue_preferences_link( $request ) {
		$member = $this->repository->find( (int) $request['id'] );
		if ( ! $member ) {
			return $this->not_found();
		}
		$preferences = Preferences::get( $member['id'] );
		if ( self::link_works( $preferences ) && ! $request->get_param( 'replace' ) ) {
			return new WP_Error(
				'rest_preferences_link_active',
				__( 'This team member already has a link that works. Copy it, or replace it to stop the old one.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}
		if ( ! Preferences::issue_link( $member['id'], $preferences['link_generation'] ) ) {
			return new WP_Error(
				'rest_preferences_link_not_issued',
				__( 'The link was not created, because another one was created at the same time or it could not be stored. Reload the page and check the link shown.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}
		return $this->present_link( $member );
	}

	/**
	 * Whether a member's link opens their preferences now.
	 *
	 * @param array $preferences Preferences.
	 * @return bool
	 */
	private static function link_works( array $preferences ) {
		return '' !== $preferences['link_generation'] && strtotime( $preferences['link_expires_at'] . ' UTC' ) > time();
	}

	/**
	 * A member's link for the editor. An expired link has no address.
	 *
	 * @param array $member Profile.
	 * @return WP_REST_Response
	 */
	private function present_link( array $member ) {
		$preferences = Preferences::get( $member['id'] );
		$issued      = '' !== $preferences['link_generation'];
		$works       = self::link_works( $preferences );
		$expires     = $issued ? strtotime( $preferences['link_expires_at'] . ' UTC' ) : 0;
		$format      = get_option( 'date_format' );
		$response    = new WP_REST_Response(
			array(
				'state'      => $issued ? ( $works ? 'active' : 'expired' ) : 'none',
				'url'        => $works ? NotificationPreferencesPage::link( PreferencesToken::encode( $member['id'], $preferences['link_generation'], $expires ) ) : null,
				'issued_on'  => $issued ? wp_date( $format, strtotime( $preferences['link_issued_at'] . ' UTC' ) ) : null,
				'expires_on' => $issued ? wp_date( $format, $expires ) : null,
				'hour'       => $preferences['send_hour'],
				'channels'   => Channels::present( Channels::resolve( $member, $preferences ) ),
			),
			200
		);
		$response->header( 'Cache-Control', 'no-store, private' );
		return $response;
	}

	/**
	 * Only administrators manage the directory: profiles hold personal data.
	 *
	 * @return string
	 */
	protected function manage_permission_message() {
		return __( 'You do not have permission to manage team members.', 'fair-events-experimental' );
	}

	/**
	 * List every profile, by name.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_items( $request ) {
		return new WP_REST_Response( array_map( array( self::class, 'with_user' ), $this->repository->all() ), 200 );
	}

	/**
	 * Read one profile with the events it is linked to.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_item( $request ) {
		$profile = $this->repository->find( (int) $request['id'] );
		if ( null === $profile ) {
			return $this->not_found();
		}

		$profile['events'] = $this->linked_events( $profile['id'] );

		return new WP_REST_Response( self::with_user( $profile ), 200 );
	}

	/**
	 * Create a profile.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_item( $request ) {
		$data = $this->validate_submission( $request, true );
		if ( is_wp_error( $data ) ) {
			return $data;
		}

		$profile = $this->repository->create( $data );
		if ( null === $profile ) {
			return new WP_Error(
				'rest_team_member_not_saved',
				__( 'The team member could not be saved. Try again.', 'fair-events-experimental' ),
				array( 'status' => 500 )
			);
		}

		$profile['events'] = array();

		return new WP_REST_Response( self::with_user( $profile ), 201 );
	}

	/**
	 * Update the given fields of a profile.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_item( $request ) {
		$id      = (int) $request['id'];
		$current = $this->repository->find( $id );
		if ( null === $current ) {
			return $this->not_found();
		}

		$data = $this->validate_submission( $request, false, $current );
		if ( is_wp_error( $data ) ) {
			return $data;
		}

		$profile = $this->repository->update( $id, $data );
		if ( null === $profile ) {
			return new WP_Error(
				'rest_team_member_not_saved',
				__( 'The team member could not be saved. Try again.', 'fair-events-experimental' ),
				array( 'status' => 500 )
			);
		}

		$profile['events'] = $this->linked_events( $id );

		return new WP_REST_Response( self::with_user( $profile ), 200 );
	}

	/**
	 * Delete a profile that no event links to.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function delete_item( $request ) {
		$id     = (int) $request['id'];
		$result = $this->repository->delete( $id );

		if ( true === $result ) {
			return new WP_REST_Response(
				array(
					'deleted' => true,
					'id'      => $id,
				),
				200
			);
		}

		if ( 'not_found' === $result ) {
			return $this->not_found();
		}

		if ( 'linked' === $result ) {
			$events = $this->linked_events( $id );
			return new WP_Error(
				'rest_team_member_linked',
				sprintf(
					/* translators: %d: number of events the team member is linked to */
					_n(
						'This team member is still linked to %d event. Remove them from it first.',
						'This team member is still linked to %d events. Remove them from those events first.',
						count( $events ),
						'fair-events-experimental'
					),
					count( $events )
				),
				array(
					'status' => 409,
					'events' => $events,
				)
			);
		}

		return new WP_Error(
			'rest_team_member_not_deleted',
			__( 'The team member could not be deleted. Try again.', 'fair-events-experimental' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * The events a profile is linked to, for administrators: on the event
	 * itself, on its programme items (named in `programme_items`), or both.
	 *
	 * @param int $member_id Profile ID.
	 * @return array[] `{ event_date_id, title, start_date, is_series, programme_items }`
	 *                 per owning event, `programme_items` being
	 *                 `{ schedule_item_id, title }` per referencing item.
	 */
	private function linked_events( $member_id ) {
		$owner_ids = $this->repository->owner_ids_for_member( $member_id );
		$programme = $this->repository->programme_items_for_member( $member_id );
		$dates     = EventDates::get_by_ids( $owner_ids );
		$events    = array();

		foreach ( $owner_ids as $owner_id ) {
			$date     = $dates[ $owner_id ] ?? null;
			$events[] = array(
				'event_date_id'   => (int) $owner_id,
				'title'           => $date ? (string) $date->get_display_title() : '',
				'start_date'      => $date ? $date->start_date : null,
				'is_series'       => $date ? 'master' === $date->occurrence_type : false,
				'programme_items' => self::programme_items( (int) $owner_id, $programme[ $owner_id ] ?? array() ),
			);
		}

		return $events;
	}

	/**
	 * The referencing schedule items of an event, in programme order.
	 *
	 * @param int   $owner_id Event date that stores the schedule.
	 * @param int[] $item_ids Schedule item IDs.
	 * @return array[] `{ schedule_item_id, title }` per item.
	 */
	private static function programme_items( $owner_id, array $item_ids ) {
		if ( ! $item_ids ) {
			return array();
		}

		$items = array();
		foreach ( TeamMembership::schedule_item_titles( $owner_id ) as $item_id => $title ) {
			if ( in_array( $item_id, $item_ids, true ) ) {
				$items[] = array(
					'schedule_item_id' => $item_id,
					'title'            => $title,
				);
			}
		}
		return $items;
	}

	/**
	 * Validate a submission. On create, omitted fields are blank; on update,
	 * only the fields present are validated and changed.
	 *
	 * @param WP_REST_Request $request   Request object.
	 * @param bool            $is_create Whether a new profile is being created.
	 * @param array|null      $current   Stored profile, on update.
	 * @return array|WP_Error Fields to store, or the validation errors.
	 */
	private function validate_submission( $request, $is_create, $current = null ) {
		$params = $request->get_params();
		$errors = array();
		$data   = array();

		foreach ( TeamMemberRepository::TEXT_FIELDS as $field ) {
			if ( ! $is_create && ! array_key_exists( $field, $params ) ) {
				continue;
			}
			$raw = $params[ $field ] ?? '';
			if ( null !== $raw && ! is_scalar( $raw ) ) {
				$errors[ $field ] = __( 'Enter text.', 'fair-events-experimental' );
				continue;
			}
			$value          = 'bio' === $field
				? trim( str_replace( array( "\r\n", "\r" ), "\n", sanitize_textarea_field( (string) $raw ) ) )
				: trim( sanitize_text_field( (string) $raw ) );
			$data[ $field ] = $value;

			if ( mb_strlen( $value ) > self::MAX_LENGTHS[ $field ] ) {
				$errors[ $field ] = sprintf(
					/* translators: %d: maximum number of characters */
					__( 'Use at most %d characters.', 'fair-events-experimental' ),
					self::MAX_LENGTHS[ $field ]
				);
			}
		}

		if ( array_key_exists( 'name', $data ) && '' === $data['name'] ) {
			$errors['name'] = __( 'Enter a name for the team member.', 'fair-events-experimental' );
		}

		if ( ! empty( $data['email'] ) && ! isset( $errors['email'] ) && ! is_email( $data['email'] ) ) {
			$errors['email'] = __( 'Enter a valid email address, e.g. ana@example.com, or leave it empty.', 'fair-events-experimental' );
		}

		if ( ! empty( $data['facebook_url'] ) && ! isset( $errors['facebook_url'] ) && ! self::is_facebook_url( $data['facebook_url'] ) ) {
			$errors['facebook_url'] = __( 'Enter the full address of a Facebook profile, e.g. https://www.facebook.com/name, or leave it empty.', 'fair-events-experimental' );
		}

		if ( ! empty( $data['website_url'] ) && ! isset( $errors['website_url'] ) && ! PromotionalTeamProfiles::is_http_url( $data['website_url'] ) ) {
			$errors['website_url'] = __( 'Enter the full address of a website, e.g. https://example.com, or leave it empty.', 'fair-events-experimental' );
		}

		$instagram_changed = array_key_exists( 'instagram', $data ) && ( null === $current || $data['instagram'] !== $current['instagram'] );
		if ( $instagram_changed && ! isset( $errors['instagram'] ) && ! PromotionalTeamProfiles::is_valid_instagram( $data['instagram'] ) ) {
			$errors['instagram'] = __( 'Enter an Instagram handle of up to 30 letters, numbers, periods or underscores, e.g. @ana.dances, or leave it empty.', 'fair-events-experimental' );
		}

		if ( $is_create || array_key_exists( 'portrait_attachment_id', $params ) ) {
			$portrait = $params['portrait_attachment_id'] ?? null;
			$is_id    = is_int( $portrait ) || ( is_string( $portrait ) && ctype_digit( $portrait ) );
			$stored   = null !== $current ? (int) $current['portrait_attachment_id'] : 0;
			if ( null === $portrait || '' === $portrait || ( $is_id && 0 === (int) $portrait ) ) {
				$data['portrait_attachment_id'] = 0;
			} elseif ( $is_id && ( (int) $portrait === $stored || Source::describe( (int) $portrait )['ok'] ) ) {
				// The stored portrait is kept even when it was trashed or
				// deleted meanwhile, so unrelated edits save and a restored
				// image comes back.
				$data['portrait_attachment_id'] = (int) $portrait;
			} else {
				$errors['portrait_attachment_id'] = __( 'Choose an image from the Media Library, or remove the portrait.', 'fair-events-experimental' );
			}
		}

		if ( $is_create || array_key_exists( 'user_id', $params ) ) {
			$user_id = (int) ( $params['user_id'] ?? 0 );
			if ( $user_id <= 0 ) {
				$data['user_id'] = 0;
			} elseif ( ! get_userdata( $user_id ) ) {
				$errors['user_id'] = __( 'This WordPress account does not exist. Choose another one, or leave the profile unlinked.', 'fair-events-experimental' );
			} else {
				$owner = $this->repository->find_by_user( $user_id );
				if ( null !== $owner && ( null === $current || (int) $owner['id'] !== (int) $current['id'] ) ) {
					$errors['user_id'] = sprintf(
						/* translators: %s: name of the team member already linked to the account */
						__( 'This WordPress account is already linked to %s. Unlink it there first.', 'fair-events-experimental' ),
						trim( $owner['name'] . ' ' . $owner['surname'] )
					);
				} else {
					$data['user_id'] = $user_id;
				}
			}
		}

		if ( $is_create || array_key_exists( 'gender', $params ) ) {
			$gender = $params['gender'] ?? null;
			if ( null === $gender || '' === $gender ) {
				$data['gender'] = null;
			} elseif ( is_string( $gender ) && in_array( $gender, TeamMemberRepository::GENDERS, true ) ) {
				$data['gender'] = $gender;
			} else {
				$errors['gender'] = __( 'Choose male, female or nonbinary, or leave the grammatical gender unset.', 'fair-events-experimental' );
			}
		}

		if ( $errors ) {
			return new WP_Error(
				'rest_invalid_param',
				sprintf(
					/* translators: %s: comma-separated list of invalid field names */
					__( 'Invalid parameter(s): %s', 'fair-events-experimental' ),
					implode( ', ', array_keys( $errors ) )
				),
				array(
					'status' => 400,
					'params' => $errors,
				)
			);
		}

		return $data;
	}

	/**
	 * Whether a value is an absolute http(s) URL on Facebook.
	 *
	 * @param string $value Candidate URL.
	 * @return bool
	 */
	private static function is_facebook_url( $value ) {
		if ( ! filter_var( $value, FILTER_VALIDATE_URL ) ) {
			return false;
		}

		$parts  = wp_parse_url( $value );
		$scheme = strtolower( (string) ( $parts['scheme'] ?? '' ) );
		$host   = strtolower( (string) ( $parts['host'] ?? '' ) );
		$path   = trim( (string) ( $parts['path'] ?? '' ), '/' );

		if ( ! in_array( $scheme, array( 'http', 'https' ), true ) ) {
			return false;
		}

		$on_facebook = false;
		foreach ( array( 'facebook.com', 'fb.com' ) as $domain ) {
			if ( $host === $domain || str_ends_with( $host, '.' . $domain ) ) {
				$on_facebook = true;
			}
		}

		// A profile has a path or a profile.php?id= query.
		return $on_facebook && ( '' !== $path || ! empty( $parts['query'] ) );
	}

	/**
	 * Add the linked WordPress account's display name and login, or null.
	 *
	 * @param array $profile Normalized profile.
	 * @return array
	 */
	private static function with_user( array $profile ) {
		$user            = ! empty( $profile['user_id'] ) ? get_userdata( (int) $profile['user_id'] ) : false;
		$profile['user'] = $user ? array(
			'id'           => (int) $user->ID,
			'display_name' => (string) $user->display_name,
			'user_login'   => (string) $user->user_login,
		) : null;
		return $profile;
	}

	/**
	 * Error for an unknown profile ID.
	 *
	 * @return WP_Error
	 */
	private function not_found() {
		return new WP_Error(
			'rest_team_member_not_found',
			__( 'Team member not found.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Arguments accepted when creating or updating a profile. Core checks
	 * the types; {@see self::validate_submission()} checks the values.
	 *
	 * @return array
	 */
	private function get_profile_args() {
		$string = array( 'type' => 'string' );

		return array(
			'name'                   => $string,
			'surname'                => $string,
			'instagram'              => $string,
			'email'                  => $string,
			'facebook_url'           => $string,
			'phone'                  => $string,
			'website_url'            => $string,
			'bio'                    => $string,
			'gender'                 => array(
				'type' => array( 'string', 'null' ),
			),
			'portrait_attachment_id' => array(
				'type' => array( 'integer', 'null' ),
			),
			'user_id'                => array(
				'description' => __( 'WordPress account of this team member, for signed-in design review (#2631). Null or 0 unlinks it. An account can belong to one profile only.', 'fair-events-experimental' ),
				'type'        => array( 'integer', 'null' ),
			),
		);
	}
}
