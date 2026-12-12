<?php
/**
 * Event production assets and team feedback on them.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Core\Plugin;
use FairEventsExperimental\Frontend\ProductionReviewPage;
use FairEventsExperimental\Models\MarketingAssetRepository;
use FairEventsExperimental\Models\MarketingReviewRepository;
use FairEventsExperimental\Models\ProductionAssetRepository;
use FairEventsExperimental\Models\TeamMemberRepository;
use FairEventsExperimental\Services\MarketingWorkflow\LegacyMirror;
use FairEventsShared\Helpers\DisplayText;
use WP_Error;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * The named videos and the stills used in an event date's production, with
 * the written feedback of its team (#2633, #2692).
 *
 * Files are Media Library attachments. A date can have several videos, each
 * with its own immutable numbered revisions; the highest is current, and
 * feedback is stored against the exact revision it was written on. A still holds a rendered PNG, an SVG source, or both; it is either
 * uploaded here or taken from one exact marketing version of the same
 * date. A marketing version that production references shares its files
 * with marketing and keeps them fixed (see {@see MarketingReviews::asset_files_locked()}).
 * Removing a still from production never touches the marketing version or
 * its feedback.
 *
 * Every operation is scoped to the exact event date: an asset ID of
 * another date is "not found". Production feedback is stored apart from
 * marketing design feedback and attributed to its author: the signed-in
 * user, or the invited teammate who reviewed through a personal link, who
 * needs no WordPress account. Personal links reuse the marketing invitation
 * workflow ({@see MarketingReviews::for_production()}) and scope a reviewer
 * to the assets of their request.
 */
class ProductionAssets {

	/**
	 * Longest title, in characters.
	 */
	public const MAX_TITLE_LENGTH = 255;

	/**
	 * Accepted video types, by extension.
	 */
	public const VIDEO_MIMES = array(
		'mp4'  => 'video/mp4',
		'webm' => 'video/webm',
		'mov'  => 'video/quicktime',
		'ogv'  => 'video/ogg',
	);

	/**
	 * Attachment meta set on a video this endpoint uploaded; holds the uploader's user ID.
	 */
	public const UPLOAD_META = '_fair_events_production_upload';

	/**
	 * Upload kinds.
	 */
	public const UPLOAD_KINDS = array( 'video', 'png', 'svg' );

	/**
	 * Storage.
	 *
	 * @var ProductionAssetRepository
	 */
	private $repository;

	/**
	 * Constructor.
	 *
	 * @param ProductionAssetRepository|null $repository Storage.
	 */
	public function __construct( $repository = null ) {
		$this->repository = $repository ? $repository : new ProductionAssetRepository();
	}

	/**
	 * Whether production assets are available: both the marketing assets
	 * and the team members bundles are on.
	 *
	 * @return bool
	 */
	public static function available() {
		return Plugin::marketing_assets_available() && Plugin::team_members_available();
	}

	/**
	 * Register the lifecycle hooks. They run whatever the bundles, and do
	 * nothing until the tables exist.
	 *
	 * @return void
	 */
	public static function register_lifecycle_hooks() {
		$service = new self();
		add_action( 'fair_events_event_date_deleted', array( $service, 'handle_event_date_deleted' ), 20, 1 );
		add_action( 'fair_events_experimental_marketing_asset_deleted', array( $service, 'handle_marketing_asset_deleted' ), 20, 1 );
	}

	/**
	 * Remove a deleted date's production assets and feedback.
	 *
	 * @param int $event_date_id Deleted event date ID.
	 * @return void
	 */
	public function handle_event_date_deleted( $event_date_id ) {
		if ( ProductionAssetRepository::is_installed() ) {
			$this->repository->delete_for_event_date( (int) $event_date_id );
		}
	}

	/**
	 * Stop referencing a deleted marketing version; the still keeps its files.
	 *
	 * @param int $asset_id Deleted marketing asset ID.
	 * @return void
	 */
	public function handle_marketing_asset_deleted( $asset_id ) {
		if ( ProductionAssetRepository::is_installed() ) {
			$this->repository->detach_marketing_asset( (int) $asset_id );
		}
	}

	/**
	 * Which of the given marketing versions production references.
	 *
	 * @param int[] $marketing_asset_ids Marketing asset IDs.
	 * @return int[]
	 */
	public static function referenced_marketing_assets( array $marketing_asset_ids ) {
		if ( ! ProductionAssetRepository::is_installed() ) {
			return array();
		}
		return ( new ProductionAssetRepository() )->referenced_marketing_assets( $marketing_asset_ids );
	}

	/**
	 * The upload size limit, in bytes.
	 *
	 * @return int
	 */
	public static function max_upload_bytes() {
		return (int) wp_max_upload_size();
	}

	/**
	 * The organizer's view of a date: its assets with every comment and
	 * every reviewer's verdict, and the team's review page.
	 *
	 * @param EventDates $event_date Event date.
	 * @return array
	 */
	public function organizer_view( EventDates $event_date ) {
		$rows      = $this->repository->for_event_date( (int) $event_date->id );
		$comments  = $this->repository->comments_for_assets( wp_list_pluck( $rows, 'id' ) );
		$revisions = $this->repository->revisions_for_assets( wp_list_pluck( $rows, 'id' ) );
		$verdicts  = $this->repository->verdicts_for_assets( wp_list_pluck( $rows, 'id' ) );
		$requests  = MarketingReviewRepository::is_installed() ? MarketingReviews::for_production()->requests_view( $event_date ) : array( 'reviews' => array() );

		return array(
			'assets'           => $this->shape_all( $rows, $comments, $revisions, $verdicts ),
			'max_upload_bytes' => self::max_upload_bytes(),
			'review_url'       => ProductionReviewPage::url( (int) $event_date->id ),
			'reviews'          => $requests['reviews'],
		);
	}

	/**
	 * What a reviewing team member sees: the assets in their scope, with
	 * their own comments and verdicts only.
	 *
	 * The context is one of:
	 *
	 * - signed in: `{ event_date, user_id, member_id, invitation_id: null, asset_ids: null }`,
	 *   every asset of the date. Comments are authored by `user_id`;
	 *   verdicts by the linked team profile `member_id`, as through a link;
	 * - personal link ({@see MarketingReviews::invitation_context()}):
	 *   `{ event_date, member_id, invitation_id, asset_ids }`, the request's
	 *   assets only.
	 *
	 * @param array $context Reviewer context.
	 * @return array
	 */
	public function reviewer_view( array $context ) {
		$event_date = $context['event_date'];
		$rows       = self::in_scope_rows( $this->repository->for_event_date( (int) $event_date->id ), $context );
		$comments   = $this->repository->comments_for_assets(
			wp_list_pluck( $rows, 'id' ),
			self::is_link( $context ) ? null : (int) $context['user_id'],
			self::is_link( $context ) ? (int) $context['member_id'] : null
		);
		$revisions  = $this->repository->revisions_for_assets( wp_list_pluck( $rows, 'id' ) );
		$verdicts   = empty( $context['member_id'] ) ? array() : $this->repository->verdicts_for_assets( wp_list_pluck( $rows, 'id' ), (int) $context['member_id'] );
		$names      = self::member_names( $comments, self::is_link( $context ) ? array( (int) $context['member_id'] ) : array() );

		return array(
			'access'   => self::is_link( $context ) ? 'link' : 'account',
			'event'    => array(
				'event_date_id' => (int) $event_date->id,
				'title'         => DisplayText::event_title( $event_date->get_display_title(), '' ),
				'start_date'    => (string) $event_date->start_date,
				'start_time'    => $event_date->start_time ? (string) $event_date->start_time : null,
			),
			'reviewer' => self::is_link( $context )
				? self::member_name( $names, (int) $context['member_id'] )
				: self::author_name( (int) $context['user_id'] ),
			'assets'   => $this->shape_all( $rows, $comments, $revisions, $verdicts ),
		);
	}

	/**
	 * Read one asset of a date.
	 *
	 * @param EventDates $event_date Event date.
	 * @param int        $asset_id   Asset ID.
	 * @return array|WP_Error
	 */
	public function get_asset( EventDates $event_date, $asset_id ) {
		$row = $this->repository->find( (int) $asset_id );
		if ( ! $row || (int) $row['event_date_id'] !== (int) $event_date->id ) {
			return self::asset_not_found();
		}
		$comments = $this->repository->comments_for_assets( array( $row['id'] ) );
		$verdicts = $this->repository->verdicts_for_assets( array( $row['id'] ) );
		return $this->shape( $row, $comments, self::member_names( $comments, wp_list_pluck( $verdicts, 'member_id' ) ), $this->repository->revisions_for_assets( array( $row['id'] ) ), $verdicts );
	}

	/**
	 * Validate an uploaded file and add it to the Media Library.
	 *
	 * Nothing reaches the uploads folder unless the file passes its type
	 * check; an SVG is also scanned for unsafe content.
	 *
	 * @param string $kind `video`, `png` or `svg`.
	 * @param array  $file Entry of the request's file parameters.
	 * @return array|WP_Error The new attachment: `{ attachment_id, kind, filename, url }`.
	 */
	public function upload( $kind, array $file ) {
		if ( ! in_array( $kind, self::UPLOAD_KINDS, true ) ) {
			return self::invalid( array( 'kind' => __( 'Choose what you are uploading: a video, a PNG or an SVG.', 'fair-events-experimental' ) ) );
		}

		if ( 'svg' === $kind ) {
			$result = MarketingAssetSvg::upload( $file );
			if ( is_wp_error( $result ) ) {
				return $result;
			}
			return array(
				'attachment_id' => (int) $result['attachment_id'],
				'kind'          => 'svg',
				'filename'      => $result['filename'],
				'url'           => $result['url'],
			);
		}

		$limit = size_format( self::max_upload_bytes() );
		$error = (int) ( $file['error'] ?? UPLOAD_ERR_NO_FILE );
		if ( UPLOAD_ERR_INI_SIZE === $error || UPLOAD_ERR_FORM_SIZE === $error ) {
			return self::too_large( $limit );
		}
		if ( UPLOAD_ERR_OK !== $error || empty( $file['tmp_name'] ) || ! is_uploaded_file( $file['tmp_name'] ) ) {
			return new WP_Error(
				'production_file_missing',
				sprintf(
					/* translators: %s: upload limit, such as 64 MB */
					__( 'No file was received. Choose a file to upload; this site accepts files up to %s.', 'fair-events-experimental' ),
					$limit
				),
				array( 'status' => 400 )
			);
		}
		if ( (int) filesize( $file['tmp_name'] ) > self::max_upload_bytes() ) {
			return self::too_large( $limit );
		}

		$mimes = 'video' === $kind ? self::VIDEO_MIMES : array( 'png' => 'image/png' );
		$type  = wp_check_filetype( (string) ( $file['name'] ?? '' ), $mimes );
		if ( ! $type['type'] ) {
			return self::unsupported( $kind );
		}
		if ( 'png' === $kind ) {
			$info = @getimagesize( $file['tmp_name'] ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- A non-image is the expected failure.
			if ( ! $info || IMAGETYPE_PNG !== $info[2] ) {
				return self::unsupported( $kind );
			}
		}

		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';
		$moved = wp_handle_upload(
			$file,
			array(
				'test_form' => false,
				'mimes'     => $mimes,
			)
		);
		if ( isset( $moved['error'] ) || empty( $moved['file'] ) ) {
			return self::unsupported( $kind );
		}

		$attachment_id = wp_insert_attachment(
			array(
				'post_mime_type' => $moved['type'],
				'post_title'     => sanitize_text_field( pathinfo( (string) ( $file['name'] ?? '' ), PATHINFO_FILENAME ) ),
				'post_content'   => '',
				'post_status'    => 'inherit',
				'guid'           => $moved['url'],
			),
			$moved['file'],
			0,
			true
		);
		if ( is_wp_error( $attachment_id ) || ! $attachment_id ) {
			wp_delete_file( $moved['file'] );
			return self::save_failed();
		}
		if ( 'png' === $kind ) {
			wp_update_attachment_metadata( $attachment_id, wp_generate_attachment_metadata( $attachment_id, $moved['file'] ) );
		}
		if ( 'video' === $kind ) {
			// Marks a file this endpoint added, so a save that never
			// commits it can remove just that file ({@see self::discard_upload()}).
			update_post_meta( $attachment_id, self::UPLOAD_META, get_current_user_id() );
		}

		return array(
			'attachment_id' => (int) $attachment_id,
			'kind'          => $kind,
			'filename'      => wp_basename( $moved['file'] ),
			'url'           => $moved['url'],
		);
	}

	/**
	 * Add a named video, or a still, to a date.
	 *
	 * `$params`: `kind` (`video`|`still`), `title`, `video_attachment_id`,
	 * `attachment_id` (PNG), `source_attachment_id` (SVG) and
	 * `marketing_asset_id` (a version of the same date; its files are
	 * referenced, not uploaded again).
	 *
	 * @param EventDates $event_date Event date.
	 * @param array      $params     Submitted fields.
	 * @param int        $user_id    Organizer.
	 * @return array|WP_Error
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	public function create_asset( EventDates $event_date, array $params, $user_id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		try {
			$result = $this->create_locked( $event_date, $params, (int) $user_id );
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}

		if ( ! is_wp_error( $result ) && ! LegacyMirror::production_asset_changed( (int) $result ) ) {
			$result = self::save_failed();
		}
		if ( is_wp_error( $result ) ) {
			$wpdb->query( 'ROLLBACK' );
			$this->discard_upload( $params['video_attachment_id'] ?? null, (int) $user_id );
			return $result;
		}
		$wpdb->query( 'COMMIT' );

		return $this->get_asset( $event_date, $result );
	}

	/**
	 * Add a revision to a video: its new current file. The previous
	 * revisions and all feedback stay. A rejected file changes nothing, and a
	 * file this endpoint uploaded that was not saved is removed.
	 *
	 * @param EventDates $event_date Event date.
	 * @param int        $asset_id   Video asset ID.
	 * @param array      $params     `video_attachment_id`.
	 * @param int        $user_id    Organizer.
	 * @return array|WP_Error The video.
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	public function add_revision( EventDates $event_date, $asset_id, array $params, $user_id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		try {
			$result = $this->revision_locked( $event_date, (int) $asset_id, $params, (int) $user_id );
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}

		if ( ! is_wp_error( $result ) && ! LegacyMirror::production_asset_changed( (int) $asset_id ) ) {
			$result = self::save_failed();
		}
		if ( is_wp_error( $result ) ) {
			$wpdb->query( 'ROLLBACK' );
			$this->discard_upload( $params['video_attachment_id'] ?? null, (int) $user_id );
			return $result;
		}
		$wpdb->query( 'COMMIT' );

		return $this->get_asset( $event_date, (int) $asset_id );
	}

	/**
	 * Add a revision inside the transaction. The video's row lock serializes
	 * the numbering of concurrent uploads.
	 *
	 * @param EventDates $event_date Event date.
	 * @param int        $asset_id   Video asset ID.
	 * @param array      $params     Submitted fields.
	 * @param int        $user_id    Organizer.
	 * @return true|WP_Error
	 */
	private function revision_locked( EventDates $event_date, $asset_id, array $params, $user_id ) {
		$stored = $this->repository->find( $asset_id, true );
		if ( ! $stored || (int) $stored['event_date_id'] !== (int) $event_date->id ) {
			return self::asset_not_found();
		}
		if ( ProductionAssetRepository::KIND_VIDEO !== $stored['kind'] ) {
			return new WP_Error(
				'production_not_a_video',
				__( 'Only a video has revisions. Add a new still instead.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}

		$checked = $this->check_files( array( 'video_attachment_id' => $params['video_attachment_id'] ?? null ), true );
		if ( is_wp_error( $checked ) ) {
			return $checked;
		}
		if ( ! $this->repository->insert_revision( $asset_id, (int) $checked['video_attachment_id'], $user_id ) ) {
			return self::save_failed();
		}

		return true;
	}

	/**
	 * Delete a video file this endpoint uploaded when no save committed it.
	 * Files that production already holds, or that the user did not upload
	 * here, are never touched.
	 *
	 * @param mixed $attachment_id Submitted attachment ID.
	 * @param int   $user_id       Current user.
	 * @return void
	 */
	private function discard_upload( $attachment_id, $user_id ) {
		$id = is_numeric( $attachment_id ) ? (int) $attachment_id : 0;
		if ( $id <= 0 || (int) get_post_meta( $id, self::UPLOAD_META, true ) !== (int) $user_id || $this->repository->is_attachment_used( $id ) ) {
			return;
		}
		wp_delete_attachment( $id, true );
	}

	/**
	 * Create inside the transaction.
	 *
	 * @param EventDates $event_date Event date.
	 * @param array      $params     Submitted fields.
	 * @param int        $user_id    Organizer.
	 * @return int|WP_Error New asset ID.
	 */
	private function create_locked( EventDates $event_date, array $params, $user_id ) {
		$kind = isset( $params['kind'] ) ? (string) $params['kind'] : '';
		if ( ! in_array( $kind, array( 'video', 'still' ), true ) ) {
			return self::invalid( array( 'kind' => __( 'Choose whether this is a video or a still.', 'fair-events-experimental' ) ) );
		}

		$data = array(
			'event_date_id'        => (int) $event_date->id,
			'kind'                 => $kind,
			'title'                => self::clean_title( $params['title'] ?? '' ),
			'video_attachment_id'  => null,
			'attachment_id'        => null,
			'source_attachment_id' => null,
			'marketing_asset_id'   => null,
			'created_by'           => $user_id,
		);

		if ( 'video' === $kind ) {
			$checked = $this->check_files( array( 'video_attachment_id' => $params['video_attachment_id'] ?? null ), true );
			if ( is_wp_error( $checked ) ) {
				return $checked;
			}
			$data = array_merge( $data, $checked );
			if ( '' === $data['title'] ) {
				$data['title'] = (string) get_the_title( $data['video_attachment_id'] );
			}
		} elseif ( ! empty( $params['marketing_asset_id'] ) ) {
			$linked = $this->marketing_files( $event_date, (int) $params['marketing_asset_id'] );
			if ( is_wp_error( $linked ) ) {
				return $linked;
			}
			$data = array_merge( $data, $linked['files'] );
			if ( '' === $data['title'] ) {
				$data['title'] = self::clean_title( $linked['label'] );
			}
		} else {
			$checked = $this->check_files(
				array(
					'attachment_id'        => $params['attachment_id'] ?? null,
					'source_attachment_id' => $params['source_attachment_id'] ?? null,
				),
				false
			);
			if ( is_wp_error( $checked ) ) {
				return $checked;
			}
			$data = array_merge( $data, $checked );
			if ( '' === $data['title'] ) {
				return self::invalid( array( 'title' => __( 'Name the still, for example "Poster".', 'fair-events-experimental' ) ) );
			}
		}

		if ( 'still' === $kind && ! $data['attachment_id'] && ! $data['source_attachment_id'] ) {
			return self::invalid( array( 'attachment_id' => __( 'Add a PNG, an SVG, or both to the still.', 'fair-events-experimental' ) ) );
		}

		$id = $this->repository->insert( $data );
		if ( ! $id ) {
			return self::save_failed();
		}
		if ( 'video' === $kind && ! $this->repository->insert_revision( $id, (int) $data['video_attachment_id'], $user_id ) ) {
			return self::save_failed();
		}

		return $id;
	}

	/**
	 * Rename an asset, or change the files of an uploaded still.
	 *
	 * @param EventDates $event_date Event date.
	 * @param int        $asset_id   Asset ID.
	 * @param array      $params     Submitted fields.
	 * @return array|WP_Error
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	public function update_asset( EventDates $event_date, $asset_id, array $params ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		try {
			$result = $this->update_locked( $event_date, (int) $asset_id, $params );
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}

		if ( ! is_wp_error( $result ) && ! LegacyMirror::production_asset_changed( (int) $asset_id ) ) {
			$result = self::save_failed();
		}
		if ( is_wp_error( $result ) ) {
			$wpdb->query( 'ROLLBACK' );
			return $result;
		}
		$wpdb->query( 'COMMIT' );

		return $this->get_asset( $event_date, (int) $asset_id );
	}

	/**
	 * Update inside the transaction.
	 *
	 * @param EventDates $event_date Event date.
	 * @param int        $asset_id   Asset ID.
	 * @param array      $params     Submitted fields.
	 * @return true|WP_Error
	 */
	private function update_locked( EventDates $event_date, $asset_id, array $params ) {
		$stored = $this->repository->find( $asset_id, true );
		if ( ! $stored || (int) $stored['event_date_id'] !== (int) $event_date->id ) {
			return self::asset_not_found();
		}

		$changes = array();
		if ( array_key_exists( 'title', $params ) ) {
			$title = self::clean_title( $params['title'] );
			if ( '' === $title ) {
				return self::invalid( array( 'title' => __( 'Give the asset a name.', 'fair-events-experimental' ) ) );
			}
			$changes['title'] = $title;
		}

		$wants_files = array_key_exists( 'attachment_id', $params ) || array_key_exists( 'source_attachment_id', $params );
		if ( $wants_files ) {
			if ( ProductionAssetRepository::KIND_STILL !== $stored['kind'] || $stored['marketing_asset_id'] ) {
				return new WP_Error(
					'production_files_fixed',
					__( 'Only the name of the video or of a marketing still can be changed here. Remove it and add it again to change its files.', 'fair-events-experimental' ),
					array( 'status' => 409 )
				);
			}
			$files = array(
				'attachment_id'        => array_key_exists( 'attachment_id', $params ) ? $params['attachment_id'] : $stored['attachment_id'],
				'source_attachment_id' => array_key_exists( 'source_attachment_id', $params ) ? $params['source_attachment_id'] : $stored['source_attachment_id'],
			);
			$files = $this->check_files( $files, false );
			if ( is_wp_error( $files ) ) {
				return $files;
			}
			if ( ! $files['attachment_id'] && ! $files['source_attachment_id'] ) {
				return self::invalid( array( 'attachment_id' => __( 'A still needs a PNG, an SVG, or both.', 'fair-events-experimental' ) ) );
			}
			$changes = array_merge( $changes, $files );
		}

		if ( ! $this->repository->update( $asset_id, $changes ) ) {
			return self::save_failed();
		}

		return true;
	}

	/**
	 * Remove an asset from production, with its production feedback
	 * (comments and verdicts).
	 * Attachments and marketing versions are untouched.
	 *
	 * @param EventDates $event_date Event date.
	 * @param int        $asset_id   Asset ID.
	 * @return array|WP_Error The removed asset as it was.
	 */
	public function delete_asset( EventDates $event_date, $asset_id ) {
		$previous = $this->get_asset( $event_date, $asset_id );
		if ( is_wp_error( $previous ) ) {
			return $previous;
		}
		if ( MarketingReviewRepository::is_installed() ) {
			( new MarketingReviewRepository() )->delete_production_asset( (int) $asset_id );
		}
		if ( ! $this->repository->delete( (int) $asset_id ) || ! LegacyMirror::production_asset_changed( (int) $asset_id ) ) {
			return new WP_Error(
				'production_asset_delete_failed',
				__( 'The asset could not be removed. Nothing was changed — try again.', 'fair-events-experimental' ),
				array( 'status' => 500 )
			);
		}
		return $previous;
	}

	/**
	 * Store a team member's comment on an asset in their scope. A repeated
	 * submission key returns the comment it stored.
	 *
	 * @param array $context  Reviewer context ({@see self::reviewer_view()}).
	 * @param int   $asset_id Asset ID.
	 * @param mixed $body     Comment text.
	 * @param mixed $key      Submission key (UUID).
	 * @param mixed $revision Exact revision ID; required for a video, not allowed for a still.
	 * @return array|WP_Error `{ comment, created }`.
	 */
	public function add_comment( array $context, $asset_id, $body, $key, $revision = null ) {
		$target = $this->feedback_target( $context, $asset_id, $revision );
		if ( is_wp_error( $target ) ) {
			return $target;
		}
		$revision_id = $target['revision_id'];

		$errors = array();
		$key    = is_string( $key ) ? strtolower( $key ) : '';
		if ( ! wp_is_uuid( $key ) ) {
			$errors['submission_key'] = __( 'The submission key must be a UUID.', 'fair-events-experimental' );
		}
		if ( ! is_string( $body ) || 1 !== preg_match( '//u', $body ) ) {
			$errors['body'] = __( 'The feedback could not be read. Type it again.', 'fair-events-experimental' );
		} elseif ( ! MarketingAssets::has_meaningful_text( $body ) ) {
			$errors['body'] = __( 'Write your feedback before sending it.', 'fair-events-experimental' );
		} elseif ( mb_strlen( $body ) > MarketingReviews::MAX_COMMENT_LENGTH ) {
			$errors['body'] = sprintf(
				/* translators: %d: maximum number of characters */
				__( 'Feedback can be up to %d characters long.', 'fair-events-experimental' ),
				MarketingReviews::MAX_COMMENT_LENGTH
			);
		}
		if ( $errors ) {
			return self::invalid( $errors );
		}

		$stored  = $this->find_stored_comment( $context, $key );
		$id      = $stored ? 0 : $this->repository->insert_comment(
			array(
				'asset_id'       => (int) $asset_id,
				'revision_id'    => $revision_id > 0 ? $revision_id : null,
				'user_id'        => self::is_link( $context ) ? 0 : (int) $context['user_id'],
				'member_id'      => self::is_link( $context ) ? (int) $context['member_id'] : null,
				'invitation_id'  => self::is_link( $context ) ? (int) $context['invitation_id'] : null,
				'body'           => $body,
				'submission_key' => $key,
			)
		);
		$created = $id > 0;
		if ( ! $created ) {
			// A replay, or an overlapping attempt with the same key won.
			$stored = $stored ? $stored : $this->find_stored_comment( $context, $key );
			if ( ! $stored ) {
				return self::save_failed();
			}
			if ( (int) $stored['asset_id'] !== (int) $asset_id || (int) $stored['revision_id'] !== $revision_id ) {
				return new WP_Error(
					'production_submission_conflict',
					__( 'This submission was already used for another asset or revision. Reload the page and send your feedback again.', 'fair-events-experimental' ),
					array( 'status' => 409 )
				);
			}
		} else {
			$stored = $this->find_stored_comment( $context, $key );
			// Mirrored after the fact: a failed mirror never loses the
			// comment, and the next mirror of the asset copies it.
			LegacyMirror::production_asset_changed( (int) $asset_id );
		}

		return array(
			'comment' => self::shape_comment( $stored, self::member_names( array( $stored ), array() ) ),
			'created' => $created,
		);
	}

	/**
	 * Set or clear a team member's verdict on a still or one video revision
	 * in their scope. A verdict is the reviewer's opinion only: it never
	 * changes an asset or publishes anything.
	 *
	 * @param array $context  Reviewer context ({@see self::reviewer_view()}).
	 * @param int   $asset_id Asset ID.
	 * @param mixed $verdict  `approve`, `reject`, or null/'' to clear.
	 * @param mixed $revision Exact revision ID; required for a video, not allowed for a still.
	 * @return array|WP_Error `{ asset_id, revision_id, verdict }`.
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	public function set_verdict( array $context, $asset_id, $verdict, $revision = null ) {
		global $wpdb;

		$verdict = null === $verdict || '' === $verdict ? null : $verdict;
		if ( null !== $verdict && ! in_array( $verdict, ProductionAssetRepository::VERDICTS, true ) ) {
			return self::invalid( array( 'verdict' => __( 'Choose “Approve” or “Reject”.', 'fair-events-experimental' ) ) );
		}
		if ( empty( $context['member_id'] ) ) {
			return new WP_Error(
				'production_review_no_profile',
				__( 'Your account is not linked to a team member profile. Ask an organizer to link it in Team members, or use the personal link you were sent.', 'fair-events-experimental' ),
				array( 'status' => 403 )
			);
		}

		// The asset's row lock keeps the write apart from a concurrent
		// removal of the asset ({@see ProductionAssetRepository::delete()}).
		$wpdb->query( 'START TRANSACTION' );
		try {
			$target = $this->feedback_target( $context, $asset_id, $revision, true );
			if ( ! is_wp_error( $target ) && ! $this->repository->set_verdict( (int) $asset_id, $target['revision_id'], (int) $context['member_id'], $verdict, self::is_link( $context ) ? (int) $context['invitation_id'] : null ) ) {
				$target = self::save_failed();
			}
			if ( ! is_wp_error( $target ) && ! LegacyMirror::production_asset_changed( (int) $asset_id ) ) {
				$target = self::save_failed();
			}
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}
		if ( is_wp_error( $target ) ) {
			$wpdb->query( 'ROLLBACK' );
			return $target;
		}
		$wpdb->query( 'COMMIT' );

		return array(
			'asset_id'    => (int) $asset_id,
			'revision_id' => $target['revision_id'] > 0 ? $target['revision_id'] : null,
			'verdict'     => $verdict,
		);
	}

	/**
	 * Resolve what a reviewer's feedback is about: an asset of the context's
	 * event date and scope, and for a video the exact revision of that video
	 * (which may be an earlier one). A still takes no revision.
	 *
	 * @param array $context    Reviewer context.
	 * @param int   $asset_id   Asset ID.
	 * @param mixed $revision   Submitted revision ID.
	 * @param bool  $for_update Lock the asset row inside a transaction.
	 * @return array|WP_Error `{ asset, revision_id }`; revision 0 for a still.
	 */
	private function feedback_target( array $context, $asset_id, $revision, $for_update = false ) {
		$asset = $this->repository->find( (int) $asset_id, $for_update );
		if (
			! $asset
			|| (int) $asset['event_date_id'] !== (int) $context['event_date']->id
			|| ( is_array( $context['asset_ids'] ?? null ) && ! in_array( (int) $asset_id, $context['asset_ids'], true ) )
		) {
			return self::asset_not_found();
		}

		$revision_id = is_numeric( $revision ) ? (int) $revision : 0;
		if ( ProductionAssetRepository::KIND_VIDEO === $asset['kind'] ) {
			// Feedback belongs to the exact revision the reviewer watched,
			// which may no longer be the current one.
			if ( $revision_id <= 0 ) {
				return self::invalid( array( 'revision_id' => __( 'Choose which revision of the video your feedback is about.', 'fair-events-experimental' ) ) );
			}
			$found = $this->repository->find_revision( $revision_id );
			if ( ! $found || (int) $found['asset_id'] !== (int) $asset['id'] ) {
				return new WP_Error(
					'production_revision_not_found',
					__( 'This revision of the video was not found. Reload the page to see the current revisions.', 'fair-events-experimental' ),
					array( 'status' => 404 )
				);
			}
		} elseif ( $revision_id > 0 ) {
			return self::invalid( array( 'revision_id' => __( 'Only a video has revisions.', 'fair-events-experimental' ) ) );
		}

		return array(
			'asset'       => $asset,
			'revision_id' => $revision_id,
		);
	}

	/**
	 * The comment the reviewer stored with a submission key.
	 *
	 * @param array  $context Reviewer context.
	 * @param string $key     Submission key.
	 * @return array|null
	 */
	private function find_stored_comment( array $context, $key ) {
		return self::is_link( $context )
			? $this->repository->find_member_comment_by_submission( (int) $context['member_id'], $key )
			: $this->repository->find_comment_by_submission( (int) $context['user_id'], $key );
	}

	/**
	 * Whether a reviewer context is a personal link's.
	 *
	 * @param array $context Reviewer context.
	 * @return bool
	 */
	private static function is_link( array $context ) {
		return ! empty( $context['invitation_id'] );
	}

	/**
	 * Rows a reviewer may see: all for a signed-in team member, the
	 * request's assets for a personal link.
	 *
	 * @param array[] $rows    Asset rows of the date.
	 * @param array   $context Reviewer context.
	 * @return array[]
	 */
	private static function in_scope_rows( array $rows, array $context ) {
		if ( ! is_array( $context['asset_ids'] ?? null ) ) {
			return $rows;
		}
		return array_values(
			array_filter(
				$rows,
				static function ( $row ) use ( $context ) {
					return in_array( (int) $row['id'], $context['asset_ids'], true );
				}
			)
		);
	}

	/**
	 * Files and label of a marketing version of the exact date, locked for
	 * the transaction.
	 *
	 * @param EventDates $event_date         Event date.
	 * @param int        $marketing_asset_id Marketing asset ID.
	 * @return array|WP_Error `{ files, label }`.
	 */
	private function marketing_files( EventDates $event_date, $marketing_asset_id ) {
		if ( ! MarketingAssetRepository::is_installed() ) {
			return self::marketing_not_found();
		}

		$row = ( new MarketingAssetRepository() )->find( $marketing_asset_id, true );
		if ( ! $row || (int) $row['event_date_id'] !== (int) $event_date->id ) {
			return self::marketing_not_found();
		}
		if ( $this->repository->find_by_marketing_asset( (int) $event_date->id, $marketing_asset_id ) ) {
			return new WP_Error(
				'production_marketing_already_used',
				__( 'This marketing version is already a production still.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}

		$image  = ! empty( $row['attachment_id'] ) ? (int) $row['attachment_id'] : null;
		$source = ! empty( $row['source_attachment_id'] ) ? (int) $row['source_attachment_id'] : null;
		if ( ! $image && ! $source ) {
			return self::invalid( array( 'marketing_asset_id' => __( 'This marketing version has no image or SVG source to use as a still.', 'fair-events-experimental' ) ) );
		}

		return array(
			'label' => (string) $row['label'],
			'files' => array(
				'attachment_id'        => $image,
				'source_attachment_id' => $source,
				'marketing_asset_id'   => (int) $row['id'],
			),
		);
	}

	/**
	 * Check submitted attachment IDs before anything is saved.
	 *
	 * @param array $files   Submitted IDs, by column.
	 * @param bool  $required Whether the (single) submitted file is required.
	 * @return array|WP_Error The IDs to store, null where absent.
	 */
	private function check_files( array $files, $required ) {
		$out    = array();
		$errors = array();

		foreach ( $files as $column => $value ) {
			$id = is_numeric( $value ) && (int) $value > 0 ? (int) $value : null;
			if ( null === $id ) {
				if ( $required ) {
					$errors[ $column ] = __( 'Upload the video first.', 'fair-events-experimental' );
				}
				$out[ $column ] = null;
				continue;
			}

			$described = self::describe_file( $column, $id );
			if ( ! $described['available'] ) {
				$errors[ $column ] = self::unavailable_message( $described['unavailable_reason'] );
				continue;
			}
			$out[ $column ] = $id;
		}

		return $errors ? self::invalid( $errors ) : $out;
	}

	/**
	 * Describe an attachment as the kind of file its column holds.
	 *
	 * @param string $column Asset column.
	 * @param int    $id     Attachment ID.
	 * @return array `{ available, unavailable_reason, url, mime_type, filename, ... }`.
	 */
	private static function describe_file( $column, $id ) {
		if ( 'video_attachment_id' === $column ) {
			return self::describe_video( $id );
		}
		if ( 'source_attachment_id' === $column ) {
			return MarketingAssetSvg::describe( $id, true );
		}

		$described = MarketingAssets::describe_attachment( $id );
		if ( $described['available'] && 'image/png' !== $described['mime_type'] ) {
			$described['available']          = false;
			$described['unavailable_reason'] = 'unsupported_type';
		}
		return $described;
	}

	/**
	 * Describe a video attachment.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return array
	 */
	public static function describe_video( $attachment_id ) {
		$out = array(
			'attachment_id'      => (int) $attachment_id,
			'available'          => false,
			'unavailable_reason' => 'missing',
			'url'                => null,
			'mime_type'          => null,
			'filename'           => null,
		);

		$post = get_post( (int) $attachment_id );
		if ( ! $post || 'attachment' !== $post->post_type ) {
			return $out;
		}

		$out['mime_type'] = (string) $post->post_mime_type;
		if ( 'trash' === $post->post_status ) {
			$out['unavailable_reason'] = 'trashed';
			return $out;
		}
		if ( ! in_array( $out['mime_type'], self::VIDEO_MIMES, true ) ) {
			$out['unavailable_reason'] = 'unsupported_type';
			return $out;
		}

		$url  = wp_get_attachment_url( $post->ID );
		$file = get_attached_file( $post->ID );
		if ( ! $url || ! $file || ! file_exists( $file ) ) {
			$out['unavailable_reason'] = 'missing_file';
			return $out;
		}

		return array_merge(
			$out,
			array(
				'available'          => true,
				'unavailable_reason' => null,
				'url'                => $url,
				'filename'           => wp_basename( $file ),
			)
		);
	}

	/**
	 * Shape rows for a response, with their comments and verdicts.
	 *
	 * @param array[] $rows     Asset rows.
	 * @param array[] $comments  Comment rows of those assets.
	 * @param array[] $revisions Revision rows of those assets.
	 * @param array[] $verdicts  Verdict rows of those assets.
	 * @return array[]
	 */
	private function shape_all( array $rows, array $comments, array $revisions = array(), array $verdicts = array() ) {
		$names = self::member_names( $comments, wp_list_pluck( $verdicts, 'member_id' ) );
		$of    = static function ( array $items, array $row ) {
			return array_values(
				array_filter(
					$items,
					static function ( $item ) use ( $row ) {
						return (int) $item['asset_id'] === (int) $row['id'];
					}
				)
			);
		};
		return array_map(
			function ( $row ) use ( $comments, $names, $revisions, $verdicts, $of ) {
				return $this->shape(
					$row,
					array_values(
						array_filter(
							$comments,
							static function ( $comment ) use ( $row ) {
								return (int) $comment['asset_id'] === (int) $row['id'];
							}
						)
					),
					$names,
					$of( $revisions, $row ),
					$of( $verdicts, $row )
				);
			},
			$rows
		);
	}

	/**
	 * Shape one asset.
	 *
	 * @param array   $row      Asset row.
	 * @param array[] $comments Its comment rows.
	 * @param array   $names     Team member names by ID.
	 * @param array[] $revisions Its revision rows, oldest first.
	 * @param array[] $verdicts  Its verdict rows.
	 * @return array
	 */
	private function shape( array $row, array $comments, array $names = array(), array $revisions = array(), array $verdicts = array() ) {
		$file = static function ( $column, $id ) {
			if ( ! $id ) {
				return null;
			}
			$described = self::describe_file( $column, $id );
			return array(
				'attachment_id'      => (int) $id,
				'available'          => (bool) $described['available'],
				'unavailable_reason' => $described['unavailable_reason'],
				'url'                => $described['url'],
				'mime_type'          => $described['mime_type'] ?? null,
				'filename'           => $described['filename'],
				'width'              => $described['width'] ?? null,
				'height'             => $described['height'] ?? null,
				'alt'                => $described['alt'] ?? null,
			);
		};

		// The current revision first, then the earlier ones.
		$history = array();
		foreach ( array_reverse( $revisions ) as $index => $revision ) {
			$history[] = array(
				'id'         => (int) $revision['id'],
				'number'     => (int) $revision['number'],
				'current'    => 0 === $index,
				'video'      => $file( 'video_attachment_id', $revision['attachment_id'] ),
				'created_at' => self::utc( $revision['created_at'] ),
			);
		}
		$current = $history ? $history[0]['video'] : $file( 'video_attachment_id', $row['video_attachment_id'] );

		return array(
			'id'                 => (int) $row['id'],
			'event_date_id'      => (int) $row['event_date_id'],
			'kind'               => $row['kind'],
			'title'              => $row['title'],
			'video'              => $current,
			'revisions'          => $history,
			'image'              => $file( 'attachment_id', $row['attachment_id'] ),
			'source'             => $file( 'source_attachment_id', $row['source_attachment_id'] ),
			'marketing_asset_id' => $row['marketing_asset_id'],
			'created_at'         => self::utc( $row['created_at'] ),
			'comments'           => array_map(
				static function ( $comment ) use ( $names ) {
					return self::shape_comment( $comment, $names );
				},
				$comments
			),
			'verdicts'           => array_map(
				static function ( $verdict ) use ( $names ) {
					return array(
						'revision_id' => $verdict['revision_id'],
						'member_id'   => (int) $verdict['member_id'],
						'member'      => self::member_name( $names, (int) $verdict['member_id'] ),
						'via'         => $verdict['invitation_id'] ? 'link' : 'account',
						'verdict'     => $verdict['verdict'],
						'updated_at'  => self::utc( $verdict['updated_at'] ),
					);
				},
				$verdicts
			),
		);
	}

	/**
	 * Shape a comment with its author: the invited teammate, or the
	 * signed-in user.
	 *
	 * @param array $comment Comment row.
	 * @param array $names   Team member names by ID.
	 * @return array
	 */
	private static function shape_comment( array $comment, array $names = array() ) {
		return array(
			'id'             => (int) $comment['id'],
			'asset_id'       => (int) $comment['asset_id'],
			'revision_id'    => $comment['revision_id'],
			'author'         => $comment['member_id'] ? self::member_name( $names, (int) $comment['member_id'] ) : self::author_name( (int) $comment['user_id'] ),
			'via'            => $comment['invitation_id'] ? 'link' : 'account',
			'body'           => $comment['body'],
			'submission_key' => $comment['submission_key'],
			'created_at'     => self::utc( $comment['created_at'] ),
		);
	}

	/**
	 * Names of the teammates who wrote comments through a link, and of
	 * the given extra members.
	 *
	 * @param array[] $comments   Comment rows.
	 * @param int[]   $member_ids Further member IDs.
	 * @return array `names_for()` result, keyed by ID.
	 */
	private static function member_names( array $comments, array $member_ids ) {
		foreach ( $comments as $comment ) {
			if ( ! empty( $comment['member_id'] ) ) {
				$member_ids[] = (int) $comment['member_id'];
			}
		}
		$member_ids = array_values( array_unique( array_filter( $member_ids ) ) );
		return $member_ids ? ( new TeamMemberRepository() )->names_for( $member_ids ) : array();
	}

	/**
	 * A team member's full name, with a fallback for a deleted profile.
	 *
	 * @param array $names     `names_for()` result.
	 * @param int   $member_id Member ID.
	 * @return string
	 */
	private static function member_name( array $names, $member_id ) {
		if ( ! isset( $names[ $member_id ] ) ) {
			return __( '(removed team member)', 'fair-events-experimental' );
		}
		$name = trim( $names[ $member_id ]['name'] . ' ' . $names[ $member_id ]['surname'] );
		return '' !== $name ? $name : __( '(removed team member)', 'fair-events-experimental' );
	}

	/**
	 * A WordPress user's display name, with a fallback for a deleted user.
	 *
	 * @param int $user_id User ID.
	 * @return string
	 */
	private static function author_name( $user_id ) {
		$user = get_userdata( (int) $user_id );
		return $user ? (string) $user->display_name : __( '(removed user)', 'fair-events-experimental' );
	}

	/**
	 * A trimmed one-line title.
	 *
	 * @param mixed $title Submitted title.
	 * @return string
	 */
	private static function clean_title( $title ) {
		$title = trim( sanitize_text_field( is_string( $title ) ? $title : '' ) );
		return mb_substr( $title, 0, self::MAX_TITLE_LENGTH );
	}

	/**
	 * MySQL UTC datetime as ISO 8601.
	 *
	 * @param string $value Datetime.
	 * @return string
	 */
	private static function utc( $value ) {
		return (string) mysql2date( 'c', (string) $value, false );
	}

	/**
	 * Message for an attachment that cannot be used.
	 *
	 * @param string|null $reason Unavailable reason.
	 * @return string
	 */
	private static function unavailable_message( $reason ) {
		switch ( $reason ) {
			case 'trashed':
				return __( 'This file is in the Media Library trash.', 'fair-events-experimental' );
			case 'unsupported_type':
				return __( 'This file type is not supported here. Use an MP4, WebM, MOV or OGV video, a PNG image, or an SVG source.', 'fair-events-experimental' );
			case 'missing_file':
				return __( 'This file is missing from the uploads folder.', 'fair-events-experimental' );
			case 'unvalidated':
				return __( 'This SVG is not a valid static SVG: it may contain scripts, animation or links to other files. Upload a plain SVG here.', 'fair-events-experimental' );
			default:
				return __( 'This file is not in the Media Library.', 'fair-events-experimental' );
		}
	}

	/**
	 * Unsupported upload error.
	 *
	 * @param string $kind `video` or `png`.
	 * @return WP_Error
	 */
	private static function unsupported( $kind ) {
		return new WP_Error(
			'production_unsupported_file',
			'video' === $kind
				? __( 'This file is not a supported video. Upload an MP4, WebM, MOV or OGV file.', 'fair-events-experimental' )
				: __( 'This file is not a PNG image. Upload a PNG file.', 'fair-events-experimental' ),
			array( 'status' => 415 )
		);
	}

	/**
	 * Upload too large error.
	 *
	 * @param string $limit Formatted limit.
	 * @return WP_Error
	 */
	private static function too_large( $limit ) {
		return new WP_Error(
			'production_file_too_large',
			sprintf(
				/* translators: %s: upload limit, such as 64 MB */
				__( 'This file is larger than the %s this site accepts. Compress it, or ask the site administrator to raise the upload limit (upload_max_filesize and post_max_size).', 'fair-events-experimental' ),
				$limit
			),
			array( 'status' => 413 )
		);
	}

	/**
	 * Marketing version not found on this date.
	 *
	 * @return WP_Error
	 */
	private static function marketing_not_found() {
		return new WP_Error(
			'production_marketing_asset_not_found',
			__( 'That marketing version does not belong to this event date.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Asset not found on this date.
	 *
	 * @return WP_Error
	 */
	private static function asset_not_found() {
		return new WP_Error(
			'production_asset_not_found',
			__( 'This production asset was not found. Reload the page to see the current assets.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Validation error with per-field messages.
	 *
	 * @param array $errors Messages by field.
	 * @return WP_Error
	 */
	private static function invalid( array $errors ) {
		return new WP_Error(
			'production_invalid',
			__( 'Some fields need attention.', 'fair-events-experimental' ),
			array(
				'status' => 400,
				'errors' => $errors,
			)
		);
	}

	/**
	 * Storage failure.
	 *
	 * @return WP_Error
	 */
	private static function save_failed() {
		return new WP_Error(
			'production_save_failed',
			__( 'Nothing was saved. Your earlier assets and comments are unchanged — try again.', 'fair-events-experimental' ),
			array( 'status' => 500 )
		);
	}
}
