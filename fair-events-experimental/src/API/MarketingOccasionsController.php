<?php
/**
 * REST API controller for marketing occasions.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\API;

use FairEventsExperimental\Models\MarketingOccasionRepository;
use FairEventsExperimental\Models\MarketingReviewRepository;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Services\MarketingOccasions;
use FairEventsExperimental\Services\MarketingWorkflow\RevisionUploads;
use WP_Error;
use WP_REST_Controller;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'WPINC' ) || die;

/**
 * Marketing occasions (#2719): named promotions that are not tied to an
 * event, with their text and raster image assets.
 *
 * Routes under `/fair-events/v1/marketing-occasions`:
 *
 * - `GET`, `POST` — list (organizers) and create an occasion.
 * - `GET`, `PUT`/`PATCH`, `DELETE /{id}` — read an occasion with its
 *   assets, rename it and replace its `member_ids`, delete it. Reading is
 *   open to organizers and to signed-in assigned team members.
 * - `POST /{id}/assets` — add an asset: `label`, `text`, `text_format`
 *   and an optional multipart `image` file.
 * - `GET`, `DELETE /{id}/assets/{asset_id}` — read or delete one asset.
 * - `POST /{id}/assets/{asset_id}` — update it, with a multipart `image`
 *   replacement or `remove_image`; the replacement is saved with the
 *   asset's other fields in one statement.
 * - `GET /{id}/assets/{asset_id}/image` — the image bytes, never cached,
 *   with `download=1` as an attachment.
 *
 * Since #2745 an occasion's work lives in the marketing workflow
 * ({@see MarketingDeliverablesController}); the asset routes above stay for
 * occasions whose import has not finished, and answer 409 once an occasion
 * is on the workflow. Reading an asset and its image keeps working for
 * imported assets, under the same access checks. An occasion's response
 * carries `workflow`, and for a workflow occasion its Ready to publish
 * `items` instead of `assets`.
 *
 * Writes need `manage_options`; image uploads also `upload_files`. Every
 * request is authorized against the occasion in its URL, and an asset ID
 * of another occasion is a 404. Registered only while Marketing Assets is
 * on, so the routes answer 404 `rest_no_route` while it is off.
 */
class MarketingOccasionsController extends WP_REST_Controller {

	/**
	 * Namespace for the REST API.
	 *
	 * @var string
	 */
	protected $namespace = 'fair-events/v1';

	/**
	 * Route base.
	 *
	 * @var string
	 */
	protected $rest_base = 'marketing-occasions';

	/**
	 * Internal response header marking raw image bytes; never sent.
	 */
	private const IMAGE_MARKER = 'X-Fair-Occasion-Image';

	/**
	 * Repository.
	 *
	 * @var MarketingOccasionRepository
	 */
	private $repository;

	/**
	 * Service.
	 *
	 * @var MarketingOccasions
	 */
	private $service;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->repository = new MarketingOccasionRepository();
		$this->service    = new MarketingOccasions( $this->repository );
	}

	/**
	 * Register the routes.
	 *
	 * @return void
	 */
	public function register_routes() {
		$id_args    = array(
			'id' => array(
				'description' => __( 'Marketing occasion.', 'fair-events-experimental' ),
				'type'        => 'integer',
			),
		);
		$asset_args = $id_args + array(
			'asset_id' => array(
				'description' => __( 'Asset of the occasion.', 'fair-events-experimental' ),
				'type'        => 'integer',
			),
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_items' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
					'args'                => $this->occasion_args( true ),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)',
			array(
				'args' => $id_args,
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_item' ),
					'permission_callback' => array( $this, 'read_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
					'args'                => $this->occasion_args( false ),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_item' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/assets',
			array(
				'args' => $id_args,
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_asset' ),
					'permission_callback' => array( $this, 'asset_write_permissions_check' ),
					'args'                => $this->asset_args(),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/assets/(?P<asset_id>\d+)',
			array(
				'args' => $asset_args,
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_asset' ),
					'permission_callback' => array( $this, 'read_permissions_check' ),
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'callback'            => array( $this, 'update_asset' ),
					'permission_callback' => array( $this, 'asset_write_permissions_check' ),
					'args'                => $this->asset_args() + array(
						'remove_image' => array(
							'description' => __( 'Remove the current image.', 'fair-events-experimental' ),
							'type'        => 'boolean',
							'default'     => false,
						),
					),
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'callback'            => array( $this, 'delete_asset' ),
					'permission_callback' => array( $this, 'organizer_permissions_check' ),
				),
			)
		);

		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)/assets/(?P<asset_id>\d+)/image',
			array(
				'args' => $asset_args,
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'get_image' ),
					'permission_callback' => array( $this, 'read_permissions_check' ),
					'args'                => array(
						'download' => array(
							'description' => __( 'Send the image as a download.', 'fair-events-experimental' ),
							'type'        => 'boolean',
							'default'     => false,
						),
					),
				),
			)
		);

		add_filter( 'rest_pre_serve_request', array( $this, 'serve_image' ), 10, 4 );
	}

	/**
	 * Organizer access: signed in with `manage_options`.
	 *
	 * @return true|WP_Error
	 */
	public function organizer_permissions_check() {
		return self::organizer_permission();
	}

	/**
	 * Organizer access, shared with the occasion workflow, review and image
	 * brief routes (#2745). Occasions are not linked to an event post, so
	 * there is no further per-event check.
	 *
	 * @return true|WP_Error
	 */
	public static function organizer_permission() {
		if ( ! is_user_logged_in() ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'You must be logged in to manage marketing occasions.', 'fair-events-experimental' ),
				array( 'status' => 401 )
			);
		}

		return current_user_can( 'manage_options' ) ? true : self::forbidden();
	}

	/**
	 * An occasion whose work is in the marketing workflow: a 404 when it
	 * does not exist, a 409 while its import is still pending.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return array|WP_Error Occasion row.
	 */
	public static function workflow_occasion( $occasion_id ) {
		$occasion = MarketingOccasionRepository::is_installed() ? ( new MarketingOccasionRepository() )->find( (int) $occasion_id ) : null;
		if ( ! $occasion ) {
			return new WP_Error(
				'rest_marketing_occasion_not_found',
				__( 'Marketing occasion not found.', 'fair-events-experimental' ),
				array( 'status' => 404 )
			);
		}
		if ( ! $occasion['workflow'] ) {
			return self::not_migrated();
		}
		return $occasion;
	}

	/**
	 * Read access to the occasion in the URL: organizers, and signed-in
	 * team members assigned to it. Checked on every request.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function read_permissions_check( $request ) {
		return $this->service->check_read_access( (int) $request['id'] );
	}

	/**
	 * Asset writes: organizer access, and `upload_files` when the request
	 * carries an image or asks to remove one.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return true|WP_Error
	 */
	public function asset_write_permissions_check( $request ) {
		$allowed = $this->organizer_permissions_check();
		if ( true !== $allowed ) {
			return $allowed;
		}

		$touches_image = (bool) $request->get_file_params() || rest_sanitize_boolean( $request['remove_image'] ?? false );
		if ( $touches_image && ! current_user_can( 'upload_files' ) ) {
			return self::forbidden();
		}

		return true;
	}

	/**
	 * List occasions.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response
	 */
	public function get_items( $request ) {
		$counts = MarketingWorkflowRepository::is_installed()
			? ( new MarketingWorkflowRepository() )->phase_counts( MarketingWorkflowRepository::OWNER_OCCASION )
			: array();

		return new WP_REST_Response(
			array_map(
				static function ( $occasion ) use ( $counts ) {
					$occasion['production']       = $counts[ $occasion['id'] ]['production'] ?? 0;
					$occasion['ready_to_publish'] = $counts[ $occasion['id'] ]['ready'] ?? 0;
					$occasion['unpublished']      = $counts[ $occasion['id'] ]['unpublished'] ?? 0;
					return $occasion;
				},
				$this->repository->all()
			),
			200
		);
	}

	/**
	 * Create an occasion.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_item( $request ) {
		$name = MarketingOccasions::validate_name( $request['name'] );
		if ( is_wp_error( $name ) ) {
			return $name;
		}

		$member_ids = $this->member_ids( $request );
		if ( is_wp_error( $member_ids ) ) {
			return $member_ids;
		}

		$id = $this->repository->create( $name );
		if ( ! $id ) {
			return $this->failure();
		}

		if ( $member_ids && ! $this->repository->set_members( $id, $member_ids ) ) {
			$this->repository->delete( $id );
			return $this->failure();
		}

		return $this->occasion_response( $id, 201 );
	}

	/**
	 * Read an occasion with its assets.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_item( $request ) {
		return $this->occasion_response( (int) $request['id'] );
	}

	/**
	 * Rename an occasion and replace its team.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_item( $request ) {
		$occasion = $this->repository->find( (int) $request['id'] );
		if ( ! $occasion ) {
			return $this->not_found();
		}

		$name = $occasion['name'];
		if ( $request->has_param( 'name' ) ) {
			$name = MarketingOccasions::validate_name( $request['name'] );
			if ( is_wp_error( $name ) ) {
				return $name;
			}
		}

		$member_ids = $this->member_ids( $request );
		if ( is_wp_error( $member_ids ) ) {
			return $member_ids;
		}

		if ( ! $this->repository->rename( $occasion['id'], $name ) ) {
			return $this->failure();
		}
		if ( null !== $member_ids && ! $this->repository->set_members( $occasion['id'], $member_ids ) ) {
			return $this->failure();
		}

		return $this->occasion_response( $occasion['id'] );
	}

	/**
	 * Delete an occasion with its assets.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function delete_item( $request ) {
		$id = (int) $request['id'];
		if ( ! $this->repository->find( $id ) ) {
			return $this->not_found();
		}

		// The occasion's deliverables, publications and feedback, and its
		// review requests (#2745). Media Library files stay.
		if ( MarketingWorkflowRepository::is_installed() ) {
			$workflow = new MarketingWorkflowRepository();
			if ( ! $workflow->delete_deliverables( $workflow->deliverable_ids_for_owner( MarketingWorkflowRepository::OWNER_OCCASION, $id ) ) ) {
				return $this->failure();
			}
		}
		if ( MarketingReviewRepository::is_installed() && ! ( new MarketingReviewRepository() )->delete_for_owner( MarketingReviewRepository::OWNER_OCCASION, $id ) ) {
			return $this->failure();
		}

		if ( ! $this->repository->delete( $id ) ) {
			return $this->failure();
		}
		// Its unfinished uploads (#2691), with the files nothing else uses.
		( new RevisionUploads() )->delete_for_owner( MarketingWorkflowRepository::OWNER_OCCASION, $id );

		return new WP_REST_Response( array( 'deleted' => true ), 200 );
	}

	/**
	 * Add an asset.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function create_asset( $request ) {
		$occasion = $this->repository->find( (int) $request['id'] );
		if ( ! $occasion ) {
			return $this->not_found();
		}

		$image = $this->uploaded_image( $request );
		if ( is_wp_error( $image ) ) {
			return $image;
		}

		$fields = MarketingOccasions::validate_asset( $this->asset_input( $request ), null !== $image );
		if ( is_wp_error( $fields ) ) {
			return $fields;
		}

		$asset_id = $this->legacy_write(
			$occasion['id'],
			function () use ( $occasion, $fields, $image ) {
				return $this->repository->create_asset( $occasion['id'], $fields, $image );
			}
		);
		if ( is_wp_error( $asset_id ) ) {
			return $asset_id;
		}

		return $this->asset_response( $occasion['id'], $asset_id, 201 );
	}

	/**
	 * Read one asset of an occasion.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_asset( $request ) {
		return $this->asset_response( (int) $request['id'], (int) $request['asset_id'] );
	}

	/**
	 * Update an asset; a replacement image is saved with its fields.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function update_asset( $request ) {
		$occasion_id = (int) $request['id'];
		$current     = $this->repository->find_asset( $occasion_id, (int) $request['asset_id'] );
		if ( ! $current ) {
			return $this->not_found( __( 'Asset not found in this occasion.', 'fair-events-experimental' ) );
		}

		$image = $this->uploaded_image( $request );
		if ( is_wp_error( $image ) ) {
			return $image;
		}

		$remove = null === $image && rest_sanitize_boolean( $request['remove_image'] );
		$input  = $this->asset_input( $request ) + array(
			'label'       => $current['label'],
			'text'        => $current['text'],
			'text_format' => $current['text_format'],
		);
		$keeps  = null !== $image || ( null !== $current['image'] && ! $remove );

		$fields = MarketingOccasions::validate_asset( $input, $keeps );
		if ( is_wp_error( $fields ) ) {
			return $fields;
		}

		$saved = $this->legacy_write(
			$occasion_id,
			function () use ( $occasion_id, $current, $fields, $image, $remove ) {
				return $this->repository->update_asset( $occasion_id, $current['id'], $fields, $image, $remove );
			}
		);
		if ( is_wp_error( $saved ) ) {
			return $saved;
		}

		return $this->asset_response( $occasion_id, $current['id'] );
	}

	/**
	 * Delete an asset.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function delete_asset( $request ) {
		$occasion_id = (int) $request['id'];
		$asset_id    = (int) $request['asset_id'];

		if ( ! $this->repository->find( $occasion_id ) ) {
			return $this->not_found();
		}
		if ( ! $this->repository->find_asset( $occasion_id, $asset_id ) ) {
			return $this->not_found( __( 'Asset not found in this occasion.', 'fair-events-experimental' ) );
		}

		$deleted = $this->legacy_write(
			$occasion_id,
			function () use ( $occasion_id, $asset_id ) {
				return $this->repository->delete_asset( $occasion_id, $asset_id );
			}
		);
		if ( is_wp_error( $deleted ) ) {
			return $deleted;
		}

		return new WP_REST_Response( array( 'deleted' => true ), 200 );
	}

	/**
	 * Prepare an asset's image for {@see self::serve_image()}, which writes
	 * the bytes held on the response.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_image( $request ) {
		$occasion_id = (int) $request['id'];

		if ( ! $this->repository->find( $occasion_id ) ) {
			return $this->not_found();
		}

		$image = $this->repository->get_image( $occasion_id, (int) $request['asset_id'] );
		if ( ! $image ) {
			return $this->not_found( __( 'Image not found in this occasion.', 'fair-events-experimental' ) );
		}

		$response = new WP_REST_Response( $image['bytes'], 200 );
		$response->header( self::IMAGE_MARKER, '1' );
		$response->header( 'Content-Type', $image['mime'] );
		$response->header( 'Content-Length', (string) strlen( $image['bytes'] ) );
		$response->header( 'X-Content-Type-Options', 'nosniff' );
		$response->header( 'Referrer-Policy', 'no-referrer' );
		$response->header( 'Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0, private' );
		$response->header(
			'Content-Disposition',
			( rest_sanitize_boolean( $request['download'] ) ? 'attachment' : 'inline' ) . '; filename="' . sanitize_file_name( $image['name'] ) . '"'
		);
		return $response;
	}

	/**
	 * Write an image response's bytes instead of JSON.
	 *
	 * @param bool             $served  Whether the request has been served.
	 * @param WP_REST_Response $result  Response.
	 * @param WP_REST_Request  $request Request.
	 * @param WP_REST_Server   $server  Server.
	 * @return bool
	 */
	public function serve_image( $served, $result, $request, $server ) {
		unset( $request );
		if ( $served || ! $result instanceof WP_REST_Response || ! isset( $result->get_headers()[ self::IMAGE_MARKER ] ) ) {
			return $served;
		}

		foreach ( $result->get_headers() as $name => $value ) {
			if ( self::IMAGE_MARKER !== $name ) {
				$server->send_header( $name, $value );
			}
		}
		echo $result->get_data(); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Validated raster bytes, served with nosniff.

		return true;
	}

	/**
	 * Arguments of an occasion write.
	 *
	 * @param bool $create Whether the name is required.
	 * @return array
	 */
	private function occasion_args( $create ) {
		return array(
			'name'       => array(
				'description' => __( 'Occasion name.', 'fair-events-experimental' ),
				'type'        => 'string',
				'required'    => $create,
			),
			'member_ids' => array(
				'description' => __( 'Team member profiles that may read the occasion.', 'fair-events-experimental' ),
				'type'        => 'array',
				'items'       => array( 'type' => 'integer' ),
			),
		);
	}

	/**
	 * Arguments of an asset write.
	 *
	 * @return array
	 */
	private function asset_args() {
		return array(
			'label'       => array(
				'description' => __( 'Asset label.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'text'        => array(
				'description' => __( 'Promotional text.', 'fair-events-experimental' ),
				'type'        => 'string',
			),
			'text_format' => array(
				'description' => __( 'How to read the text.', 'fair-events-experimental' ),
				'type'        => 'string',
				'enum'        => array( 'plain', 'html' ),
			),
		);
	}

	/**
	 * The asset fields a request sent.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return array
	 */
	private function asset_input( $request ) {
		$input = array();
		foreach ( array( 'label', 'text', 'text_format' ) as $field ) {
			if ( $request->has_param( $field ) ) {
				$input[ $field ] = $request[ $field ];
			}
		}
		return $input;
	}

	/**
	 * Validate the sent profile IDs.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return int[]|null|WP_Error Null when the request does not send them.
	 */
	private function member_ids( $request ) {
		if ( ! $request->has_param( 'member_ids' ) ) {
			return null;
		}

		$ids   = array_values( array_unique( array_map( 'absint', (array) $request['member_ids'] ) ) );
		$valid = $this->repository->existing_member_ids( $ids );
		if ( count( $valid ) !== count( $ids ) ) {
			return new WP_Error(
				'rest_invalid_param',
				__( 'One of the team members does not exist.', 'fair-events-experimental' ),
				array(
					'status' => 400,
					'params' => array( 'member_ids' => __( 'Unknown team member.', 'fair-events-experimental' ) ),
				)
			);
		}

		return $ids;
	}

	/**
	 * The validated image of a multipart request.
	 *
	 * @param WP_REST_Request $request Request object.
	 * @return array|null|WP_Error Null when no image was sent.
	 */
	private function uploaded_image( $request ) {
		$files = $request->get_file_params();
		if ( empty( $files['image'] ) || ! is_array( $files['image'] ) ) {
			return null;
		}

		return MarketingOccasions::validate_image( $files['image'] );
	}

	/**
	 * An occasion view, as the current user may read it.
	 *
	 * @param int $id     Occasion ID.
	 * @param int $status HTTP status.
	 * @return WP_REST_Response|WP_Error
	 */
	private function occasion_response( $id, $status = 200 ) {
		$occasion = $this->repository->find( $id );
		if ( ! $occasion ) {
			return $this->not_found();
		}

		$response = new WP_REST_Response( $this->service->occasion_view( $occasion, MarketingOccasions::is_organizer() ), $status );
		$response->header( 'Cache-Control', 'no-store, private' );
		return $response;
	}

	/**
	 * An asset of an occasion.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @param int $asset_id    Asset ID.
	 * @param int $status      HTTP status.
	 * @return WP_REST_Response|WP_Error
	 */
	private function asset_response( $occasion_id, $asset_id, $status = 200 ) {
		if ( ! $this->repository->find( $occasion_id ) ) {
			return $this->not_found();
		}

		$asset = $this->repository->find_asset( $occasion_id, $asset_id );
		if ( ! $asset ) {
			return $this->not_found( __( 'Asset not found in this occasion.', 'fair-events-experimental' ) );
		}

		$response = new WP_REST_Response( $asset, $status );
		$response->header( 'Cache-Control', 'no-store, private' );
		return $response;
	}

	/**
	 * Run a legacy asset write while holding the occasion's row lock, the
	 * lock the workflow import takes (#2745), so a write never lands
	 * between an occasion's import and its switch to the workflow. Refused
	 * once the occasion is on the workflow.
	 *
	 * @param int      $occasion_id Occasion ID.
	 * @param callable $write       Returns a truthy result on success.
	 * @return mixed|WP_Error The write's result.
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	private function legacy_write( $occasion_id, callable $write ) {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Transaction control.
		$wpdb->query( 'START TRANSACTION' );
		try {
			$occasion = $this->repository->find( $occasion_id, true );
			if ( ! $occasion ) {
				$result = $this->not_found();
			} elseif ( $occasion['workflow'] ) {
				$result = self::not_migrated( true );
			} else {
				$result = $write();
				if ( ! $result ) {
					$result = $this->failure();
				}
			}
		} catch ( \Throwable $e ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Transaction control.
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}

		if ( is_wp_error( $result ) ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Transaction control.
			$wpdb->query( 'ROLLBACK' );
		} else {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Transaction control.
			$wpdb->query( 'COMMIT' );
		}
		return $result;
	}

	/**
	 * 409 error: the occasion is not, or no longer, on the asset editor in
	 * question.
	 *
	 * @param bool $on_workflow Whether the occasion already moved to the workflow.
	 * @return WP_Error
	 */
	private static function not_migrated( $on_workflow = false ) {
		return $on_workflow
			? new WP_Error(
				'marketing_occasion_on_workflow',
				__( 'This occasion now uses Production and Ready to publish. Reload the page to work on it there.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			)
			: new WP_Error(
				'marketing_occasion_not_migrated',
				__( 'This occasion\'s assets are still being moved to Production and Ready to publish. Try again in a moment.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
	}

	/**
	 * 404 error.
	 *
	 * @param string $message Message.
	 * @return WP_Error
	 */
	private function not_found( $message = '' ) {
		return new WP_Error(
			'rest_marketing_occasion_not_found',
			'' !== $message ? $message : __( 'Marketing occasion not found.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * 500 error.
	 *
	 * @return WP_Error
	 */
	private function failure() {
		return new WP_Error(
			'rest_marketing_occasion_failed',
			__( 'The change could not be saved. Try again.', 'fair-events-experimental' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * 403 error.
	 *
	 * @return WP_Error
	 */
	private static function forbidden() {
		return new WP_Error(
			'rest_forbidden',
			__( 'You do not have permission to manage marketing occasions.', 'fair-events-experimental' ),
			array( 'status' => 403 )
		);
	}
}
