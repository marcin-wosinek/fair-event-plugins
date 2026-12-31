<?php
/**
 * Participant Cleanup REST API Controller
 *
 * @package FairAudience
 */

namespace FairAudience\API;

use FairAudience\Database\ParticipantCleanupRepository;
use FairAudience\Services\LegacyAnonymizedProfiles;
use FairAudience\Services\ParticipantAnonymizationService;
use FairAudience\Services\ParticipantCleanup;
use FairEventsShared\Participants\LinkCleanup;
use FairEventsShared\Participants\LinkedRecords;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Shows and retries the cleanup other plugins still owe deleted and
 * anonymized participants (#2943).
 */
class ParticipantCleanupController extends WP_REST_Controller {

	/**
	 * Rows returned at most; `total` counts all of them.
	 */
	const LIST_LIMIT = 200;

	/**
	 * Namespace.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-audience/v1';

	/**
	 * Route base.
	 *
	 * @var string
	 */
	protected $rest_base = 'participant-cleanup';

	/**
	 * Register REST API routes.
	 */
	public function register_routes() {
		$permission = array( $this, 'permissions_check' );
		$id         = array(
			'type'              => 'integer',
			'required'          => true,
			'minimum'           => 1,
			'sanitize_callback' => 'absint',
			'validate_callback' => 'rest_validate_request_arg',
		);

		// GET /fair-audience/v1/participant-cleanup.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_items' ),
				'permission_callback' => $permission,
			)
		);

		// POST /fair-audience/v1/participant-cleanup/retry.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/retry',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( $this, 'retry' ),
				'permission_callback' => $permission,
				'args'                => array( 'participant_id' => array_merge( $id, array( 'required' => false ) ) ),
			)
		);

		// POST /fair-audience/v1/participant-cleanup/{participant_id}/anonymize.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<participant_id>\d+)/anonymize',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( $this, 'raise_to_anonymize' ),
				'permission_callback' => $permission,
				'args'                => array( 'participant_id' => $id ),
			)
		);

		// GET /fair-audience/v1/participant-cleanup/legacy-profiles.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/legacy-profiles',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_legacy_profiles' ),
				'permission_callback' => $permission,
			)
		);

		// POST /fair-audience/v1/participant-cleanup/legacy-profiles/{participant_id}.
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/legacy-profiles/(?P<participant_id>\d+)',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( $this, 'confirm_legacy_profile' ),
				'permission_callback' => $permission,
				'args'                => array(
					'participant_id' => $id,
					'records'        => array(
						'description'       => __( 'Plugins the organizer saw as having records of this profile.', 'fair-audience' ),
						'type'              => 'array',
						'required'          => true,
						'items'             => array(
							'type' => 'string',
							'enum' => array_keys( LinkedRecords::all() ),
						),
						'validate_callback' => 'rest_validate_request_arg',
					),
				),
			)
		);
	}

	/**
	 * Only those who may delete participants.
	 *
	 * @return bool
	 */
	public function permissions_check() {
		return current_user_can( 'manage_options' );
	}

	/**
	 * List pending cleanups.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_items( $request ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- WP_REST_Controller signature.
		if ( ! ParticipantCleanupRepository::install() ) {
			return new WP_Error(
				'cleanup_unavailable',
				__( 'The list of pending cleanups could not be read.', 'fair-audience' ),
				array( 'status' => 500 )
			);
		}

		$queue   = new ParticipantCleanupRepository();
		$plugins = self::plugins();

		return rest_ensure_response(
			array(
				'total'   => $queue->count(),
				'items'   => array_map(
					static function ( $job ) {
						return array(
							'id'             => (int) $job->id,
							'participant_id' => (int) $job->participant_id,
							'plugin'         => (string) $job->plugin,
							'action'         => (string) $job->action,
							'status'         => (string) $job->status,
							'created_at'     => $job->created_at,
							'attempted_at'   => $job->attempted_at,
						);
					},
					$queue->due( self::LIST_LIMIT )
				),
				'plugins' => $plugins,
			)
		);
	}

	/**
	 * Try pending cleanups again.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function retry( $request ) {
		$participant_id = (int) $request->get_param( 'participant_id' );
		$completed      = ( new ParticipantCleanup() )->process( ParticipantCleanup::BATCH_SIZE, $participant_id ? $participant_id : null );

		return $this->list_with( array( 'completed' => $completed ) );
	}

	/**
	 * Anonymize what is still linked to a participant deleted earlier.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function raise_to_anonymize( $request ) {
		$participant_id = (int) $request->get_param( 'participant_id' );
		$raised         = ( new ParticipantCleanupRepository() )->raise_to_anonymize( $participant_id );

		if ( false === $raised ) {
			return new WP_Error(
				'cleanup_failed',
				__( 'The pending cleanup could not be changed. Please try again.', 'fair-audience' ),
				array( 'status' => 500 )
			);
		}
		if ( 0 === $raised ) {
			return new WP_Error(
				'cleanup_not_found',
				__( 'Nothing of this participant is waiting to be anonymized any more.', 'fair-audience' ),
				array( 'status' => 404 )
			);
		}

		$completed = ( new ParticipantCleanup() )->process( count( LinkedRecords::all() ), $participant_id );
		return $this->list_with( array( 'completed' => $completed ) );
	}

	/**
	 * Profiles that look anonymized by an earlier version.
	 *
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_legacy_profiles() {
		if ( ! ParticipantCleanupRepository::install() ) {
			return new WP_Error(
				'cleanup_unavailable',
				__( 'The list of pending cleanups could not be read.', 'fair-audience' ),
				array( 'status' => 500 )
			);
		}

		return rest_ensure_response(
			array(
				'items'   => LegacyAnonymizedProfiles::candidates(),
				'plugins' => self::plugins(),
			)
		);
	}

	/**
	 * Anonymize a profile an organizer confirmed, provided it still looks
	 * anonymized and has the records the organizer was shown.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function confirm_legacy_profile( $request ) {
		$participant_id = (int) $request->get_param( 'participant_id' );
		$participant    = LegacyAnonymizedProfiles::find( $participant_id );
		$shown          = array_values( array_unique( (array) $request->get_param( 'records' ) ) );
		$current        = array_keys( LegacyAnonymizedProfiles::records( $participant_id ) );
		sort( $shown );
		sort( $current );

		if ( ! $participant || $shown !== $current ) {
			return new WP_Error(
				'legacy_profile_changed',
				__( 'This profile or its records changed since the list was loaded. Nothing was changed; review it again.', 'fair-audience' ),
				array( 'status' => 409 )
			);
		}

		$result = ParticipantAnonymizationService::remove( $participant, true );
		if ( ! $result['done'] ) {
			return new WP_Error(
				'anonymization_failed',
				__( 'The profile could not be anonymized. Please try again.', 'fair-audience' ),
				array( 'status' => 500 )
			);
		}

		return rest_ensure_response( array( 'pending' => $result['pending'] ) );
	}

	/**
	 * Name and state of each plugin that can have records of a participant.
	 *
	 * @return array<string, array{name: string, state: string}>
	 */
	public static function plugins(): array {
		if ( ! function_exists( 'get_plugins' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}

		$names    = array(
			LinkedRecords::EVENTS   => 'Fair Events',
			LinkedRecords::FORM     => 'Fair Form',
			LinkedRecords::PAYMENTS => 'Fair Payments Connector',
			LinkedRecords::FINANCE  => 'Fair Finance',
		);
		$handlers = ParticipantCleanup::handlers();
		$states   = array_fill_keys( array_keys( $names ), 'missing' );

		foreach ( array_keys( get_plugins() ) as $file ) {
			$slug = dirname( $file );
			if ( isset( $names[ $slug ] ) ) {
				// Active without a handler: a version from before the cleanup.
				$states[ $slug ] = is_plugin_active( $file ) ? 'outdated' : 'inactive';
			}
		}

		$plugins = array();
		foreach ( $names as $slug => $name ) {
			$plugins[ $slug ] = array(
				'name'  => $name,
				'state' => isset( $handlers[ $slug ] ) ? 'active' : $states[ $slug ],
			);
		}
		return $plugins;
	}

	/**
	 * The current list with more fields.
	 *
	 * @param array $fields More response fields.
	 * @return WP_REST_Response|WP_Error
	 */
	private function list_with( array $fields ) {
		$response = $this->get_items( new WP_REST_Request() );
		if ( is_wp_error( $response ) ) {
			return $response;
		}
		return rest_ensure_response( array_merge( $response->get_data(), $fields ) );
	}
}
