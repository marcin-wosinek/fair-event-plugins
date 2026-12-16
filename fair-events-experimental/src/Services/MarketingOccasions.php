<?php
/**
 * Marketing occasions.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

use FairEventsExperimental\Core\Plugin;
use FairEventsExperimental\Frontend\MarketingOccasionPage;
use FairEventsExperimental\Models\MarketingOccasionRepository;
use FairEventsExperimental\Models\TeamMemberRepository;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Validates occasions and their assets, and decides who may read them
 * (#2719).
 *
 * Organizers (`manage_options`) manage every occasion. A signed-in team
 * member may read an occasion, copy its text and download its images
 * while the account is linked to a profile (`TeamMemberRepository::find_by_user()`)
 * that is assigned to that occasion. The link and the assignment are
 * looked up on every request, so removing an assignment, deleting a
 * profile or unlinking its account ends access at once. While Team
 * Members is off, member access is suspended and every assignment kept.
 *
 * Occasion assets never reach public event pages and listings. Since #2745
 * their work is in the marketing workflow; the page shows the Ready to
 * publish items, whose files are Media Library attachments that anyone
 * with a file's URL can open.
 */
class MarketingOccasions {

	/**
	 * Largest image, in bytes (2 MiB).
	 */
	public const IMAGE_MAX_BYTES = 2097152;

	/**
	 * Accepted raster image types, by file extension.
	 */
	public const IMAGE_TYPES = array(
		'image/jpeg' => 'jpg',
		'image/png'  => 'png',
		'image/gif'  => 'gif',
		'image/webp' => 'webp',
	);

	/**
	 * Repository.
	 *
	 * @var MarketingOccasionRepository
	 */
	private $repository;

	/**
	 * Team members.
	 *
	 * @var TeamMemberRepository
	 */
	private $team;

	/**
	 * Constructor.
	 *
	 * @param MarketingOccasionRepository|null $repository Repository.
	 * @param TeamMemberRepository|null        $team       Team members.
	 */
	public function __construct( $repository = null, $team = null ) {
		$this->repository = $repository ? $repository : new MarketingOccasionRepository();
		$this->team       = $team ? $team : new TeamMemberRepository();
	}

	/**
	 * Whether occasions are available: the Marketing Assets bundle is on.
	 *
	 * @return bool
	 */
	public static function available() {
		return Plugin::marketing_assets_available();
	}

	/**
	 * Whether team members may read occasions: Team Members is on and its
	 * tables exist. Organizer access never depends on it.
	 *
	 * @return bool
	 */
	public static function member_access_available() {
		return Plugin::team_members_available() && TeamMemberRepository::is_installed();
	}

	/**
	 * Whether the current user may read an occasion as an organizer.
	 *
	 * @return bool
	 */
	public static function is_organizer() {
		return is_user_logged_in() && current_user_can( 'manage_options' );
	}

	/**
	 * Read access to an occasion for the current user.
	 *
	 * Organizers pass. Anyone else needs an account linked to a profile
	 * assigned to the occasion, with Team Members on.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return true|WP_Error 401 when signed out, 403 without access.
	 */
	public function check_read_access( $occasion_id ) {
		if ( ! is_user_logged_in() ) {
			return new WP_Error(
				'rest_forbidden',
				__( 'You must be logged in to view marketing occasions.', 'fair-events-experimental' ),
				array( 'status' => 401 )
			);
		}

		if ( current_user_can( 'manage_options' ) ) {
			return true;
		}

		if ( self::member_access_available() ) {
			$profile = $this->team->find_by_user( get_current_user_id() );
			if ( $profile && $this->repository->has_member( (int) $occasion_id, (int) $profile['id'] ) ) {
				return true;
			}
		}

		return new WP_Error(
			'rest_forbidden',
			__( 'You do not have access to this marketing occasion.', 'fair-events-experimental' ),
			array( 'status' => 403 )
		);
	}

	/**
	 * Validate an occasion name or an asset label.
	 *
	 * @param mixed  $value Raw value.
	 * @param string $field Field name, for the error.
	 * @return string|WP_Error The trimmed value.
	 */
	public static function validate_name( $value, $field = 'name' ) {
		$value = is_string( $value ) ? trim( $value ) : '';

		if ( ! MarketingAssets::has_meaningful_text( $value ) ) {
			return new WP_Error(
				'rest_invalid_param',
				'name' === $field
					? __( 'Give the occasion a name.', 'fair-events-experimental' )
					: __( 'Give the asset a label.', 'fair-events-experimental' ),
				array(
					'status' => 400,
					'params' => array( $field => __( 'Required.', 'fair-events-experimental' ) ),
				)
			);
		}

		if ( mb_strlen( $value ) > MarketingOccasionRepository::NAME_MAX_LENGTH ) {
			return new WP_Error(
				'rest_invalid_param',
				sprintf(
					/* translators: %d: maximum number of characters */
					__( 'Use at most %d characters.', 'fair-events-experimental' ),
					MarketingOccasionRepository::NAME_MAX_LENGTH
				),
				array(
					'status' => 400,
					'params' => array( $field => __( 'Too long.', 'fair-events-experimental' ) ),
				)
			);
		}

		return $value;
	}

	/**
	 * Validate the fields of an asset.
	 *
	 * Text is stored as received for `plain`, and sanitized for `html`
	 * with {@see MarketingAssetHtml::sanitize()}. An asset needs text or
	 * an image.
	 *
	 * @param array $input     Raw `label`, `text`, `text_format`.
	 * @param bool  $has_image Whether the asset keeps or gets an image.
	 * @return array|WP_Error `{ label, text, text_format }`.
	 */
	public static function validate_asset( array $input, $has_image ) {
		$label = self::validate_name( $input['label'] ?? '', 'label' );
		if ( is_wp_error( $label ) ) {
			return $label;
		}

		$format = 'html' === ( $input['text_format'] ?? 'plain' ) ? 'html' : 'plain';
		$text   = isset( $input['text'] ) && is_string( $input['text'] ) ? $input['text'] : '';
		if ( 'html' === $format ) {
			$text = MarketingAssetHtml::sanitize( $text );
		}

		$has_text = MarketingAssets::has_meaningful_text( $text );
		if ( ! $has_text && ! $has_image ) {
			return new WP_Error(
				'rest_invalid_param',
				__( 'Add text or an image.', 'fair-events-experimental' ),
				array(
					'status' => 400,
					'params' => array( 'text' => __( 'Add text or an image.', 'fair-events-experimental' ) ),
				)
			);
		}

		return array(
			'label'       => $label,
			'text'        => $has_text ? $text : '',
			'text_format' => $format,
		);
	}

	/**
	 * Validate an uploaded raster image.
	 *
	 * @param array $file PHP file entry: `name`, `tmp_name`, `size`, `error`.
	 * @return array|WP_Error `{ name, mime, bytes }`.
	 */
	public static function validate_image( array $file ) {
		$error = (int) ( $file['error'] ?? UPLOAD_ERR_NO_FILE );
		if ( UPLOAD_ERR_INI_SIZE === $error || UPLOAD_ERR_FORM_SIZE === $error ) {
			return self::image_error( 'marketing_occasion_image_too_large', self::too_large_message(), 413 );
		}
		if ( UPLOAD_ERR_OK !== $error || empty( $file['tmp_name'] ) || ! is_readable( $file['tmp_name'] ) ) {
			return self::image_error( 'marketing_occasion_image_upload', __( 'The image could not be uploaded. Try again.', 'fair-events-experimental' ), 400 );
		}

		$size = (int) filesize( $file['tmp_name'] );
		if ( $size > self::IMAGE_MAX_BYTES ) {
			return self::image_error( 'marketing_occasion_image_too_large', self::too_large_message(), 413 );
		}

		$bytes = file_get_contents( $file['tmp_name'] ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Reading the PHP upload temp file.
		$info  = is_string( $bytes ) && '' !== $bytes ? @getimagesizefromstring( $bytes ) : false; // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- Invalid bytes are answered below.
		$mime  = is_array( $info ) && isset( $info['mime'] ) ? (string) $info['mime'] : '';

		if ( ! isset( self::IMAGE_TYPES[ $mime ] ) ) {
			return self::image_error( 'marketing_occasion_image_type', __( 'Upload a JPEG, PNG, GIF or WebP image.', 'fair-events-experimental' ), 400 );
		}

		$base = sanitize_file_name( pathinfo( (string) ( $file['name'] ?? '' ), PATHINFO_FILENAME ) );
		$base = '' === $base ? 'image' : $base;
		$name = mb_substr( $base, 0, 150 ) . '.' . self::IMAGE_TYPES[ $mime ];

		return array(
			'name'  => $name,
			'mime'  => $mime,
			'bytes' => $bytes,
		);
	}

	/**
	 * Occasion with its assets, and for an organizer its assigned
	 * profiles. Image bytes are not included.
	 *
	 * @param array $occasion  Occasion row.
	 * @param bool  $organizer Whether the reader is an organizer.
	 * @return array
	 */
	public function occasion_view( array $occasion, $organizer ) {
		$workflow = ! empty( $occasion['workflow'] );
		$view     = array(
			'id'         => $occasion['id'],
			'name'       => $occasion['name'],
			'created_at' => $occasion['created_at'],
			'updated_at' => $occasion['updated_at'],
			// Since #2745 an occasion's work is in the marketing workflow;
			// `assets` stays for one whose import has not finished.
			'workflow'   => $workflow,
			'assets'     => $workflow ? array() : $this->repository->assets_of( $occasion['id'] ),
			'items'      => $workflow ? ( new PublicMarketingAssets() )->occasion_items( $occasion['id'] ) : array(),
			'review_url' => null,
		);
		if ( $workflow && ! $organizer && ( new MarketingReviews() )->has_occasion_review( $occasion['id'] ) ) {
			$view['review_url'] = MarketingOccasionPage::review_url( $occasion['id'] );
		}

		if ( $organizer ) {
			$view['members']       = array_map(
				static function ( $member ) {
					return array(
						'id'                 => $member['id'],
						'name'               => trim( $member['name'] . ' ' . $member['surname'] ),
						'has_wordpress_user' => null !== $member['user_id'] && false !== get_userdata( $member['user_id'] ),
					);
				},
				$this->repository->members_of( $occasion['id'] )
			);
			$view['member_access'] = self::member_access_available();
		}

		return $view;
	}

	/**
	 * Error for an image that cannot be accepted.
	 *
	 * @param string $code    Error code.
	 * @param string $message Message.
	 * @param int    $status  HTTP status.
	 * @return WP_Error
	 */
	private static function image_error( $code, $message, $status ) {
		return new WP_Error(
			$code,
			$message,
			array(
				'status' => $status,
				'params' => array( 'image' => $message ),
			)
		);
	}

	/**
	 * Message for an image over the limit.
	 *
	 * @return string
	 */
	private static function too_large_message() {
		return sprintf(
			/* translators: %s: size limit, such as "2 MiB" */
			__( 'The image is larger than %s. Choose a smaller one.', 'fair-events-experimental' ),
			'2 MiB'
		);
	}
}
