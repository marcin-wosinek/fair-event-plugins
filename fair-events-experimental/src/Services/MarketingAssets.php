<?php
/**
 * Marketing assets of event occurrences.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Core\Plugin;
use FairEventsExperimental\Models\MarketingAssetRepository;
use FairEventsExperimental\Models\TeamMemberRepository;
use FairEventsExperimental\Services\MarketingWorkflow\LegacyMirror;
use WP_Error;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Validates, stores and reads the marketing assets of one event
 * occurrence (#2396), and keeps them in step with the team, the schedule,
 * the Media Library and the event lifecycle.
 *
 * An asset belongs to the exact event date it was created on: a generated
 * occurrence has its own list, and a series' assets never appear on its
 * other dates. Team members come from the occurrence's team (the series'
 * team for a generated occurrence) and schedule items from its schedule
 * (the series' schedule likewise).
 *
 * Writes run in one transaction. The member and schedule rows an asset
 * links to are locked while it is written, so an unlink or a schedule save
 * either lands first (and the link is refused or dropped) or waits and
 * then removes the new link through the lifecycle hooks below.
 *
 * Images are ordinary WordPress attachments. Unlinking an image or
 * deleting an asset never deletes the attachment, and nothing here changes
 * who can open its file. An asset may also link an SVG source (#2599): an
 * attachment uploaded through {@see MarketingAssetSvg}, never public on the
 * asset page, with the same Media Library lifecycle. See
 * docs/marketing-assets.md.
 *
 * A create may send a request UUID (#2607). It is stored with the asset,
 * unique per event date, so a retry whose first response was lost gets the
 * asset that request already saved, even when both attempts overlap.
 *
 * Asset content is public on the occurrence's asset page (#2430). A linked
 * member's name is published only once an administrator saves the link
 * with `publish_member_names`, which records {@see self::DISCLOSURE_VERSION}
 * on it; links saved without it, including every link from before #2430,
 * stay private.
 */
class MarketingAssets {

	/**
	 * Accepted image types.
	 */
	public const MIME_TYPES = array( 'image/jpeg', 'image/png' );

	/**
	 * Longest label, in characters.
	 */
	public const MAX_LABEL_LENGTH = 191;

	/**
	 * Longest text, in characters.
	 */
	public const MAX_TEXT_LENGTH = 10000;

	/**
	 * Text shown and copied exactly as stored.
	 */
	public const FORMAT_PLAIN = 'plain';

	/**
	 * Text saved as sanitized HTML ({@see MarketingAssetHtml}).
	 */
	public const FORMAT_HTML = 'html';

	/**
	 * Accepted text formats.
	 */
	public const TEXT_FORMATS = array( self::FORMAT_PLAIN, self::FORMAT_HTML );

	/**
	 * Most team members one asset links to.
	 */
	public const MAX_MEMBERS = 50;

	/**
	 * Version of the public-name disclosure shown before a save that
	 * publishes members' names. A link records the version accepted for it;
	 * a link with a lower one publishes nothing.
	 */
	public const DISCLOSURE_VERSION = 1;

	/**
	 * Storage.
	 *
	 * @var MarketingAssetRepository
	 */
	private $repository;

	/**
	 * Constructor.
	 *
	 * @param MarketingAssetRepository|null $repository Storage.
	 */
	public function __construct( $repository = null ) {
		$this->repository = $repository ? $repository : new MarketingAssetRepository();
	}

	/**
	 * Register the lifecycle hooks. They run whether or not the bundle is
	 * on, and do nothing until the tables exist.
	 *
	 * @return void
	 */
	public static function register_lifecycle_hooks() {
		$service = new self();
		add_action( 'fair_events_event_date_deleted', array( $service, 'handle_event_date_deleted' ), 10, 1 );
		add_action( 'delete_attachment', array( $service, 'handle_attachment_deleted' ), 10, 1 );
		add_action( 'fair_events_experimental_team_member_unlinked', array( $service, 'handle_team_member_unlinked' ), 10, 2 );
		add_action( 'fair_events_schedule_item_deleted', array( $service, 'handle_schedule_item_deleted' ), 10, 1 );
	}

	/**
	 * Remove the assets of a permanently deleted event date.
	 *
	 * @param int $event_date_id Deleted event date ID.
	 * @return void
	 */
	public function handle_event_date_deleted( $event_date_id ) {
		if ( MarketingAssetRepository::is_installed() ) {
			$this->repository->delete_for_event_date( (int) $event_date_id );
		}
	}

	/**
	 * Clear a deleted attachment from the assets using it. Label, text and
	 * associations stay; an asset that used it as its image is marked
	 * "image removed", one that used it as its SVG source loses the source.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return void
	 */
	public function handle_attachment_deleted( $attachment_id ) {
		if ( MarketingAssetRepository::is_installed() ) {
			$this->repository->clear_attachment( (int) $attachment_id );
			if ( MarketingAssetRepository::has_source_column() ) {
				$this->repository->clear_source_attachment( (int) $attachment_id );
			}
		}
	}

	/**
	 * Drop a member's links from the assets of every date that shares the
	 * team they were removed from: the owner and its generated occurrences.
	 *
	 * @param int $owner_id  Team owner event date ID.
	 * @param int $member_id Removed member ID.
	 * @return void
	 */
	public function handle_team_member_unlinked( $owner_id, $member_id ) {
		global $wpdb;

		if ( ! MarketingAssetRepository::is_installed() ) {
			return;
		}

		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT id FROM %i WHERE id = %d OR ( master_id = %d AND occurrence_type = 'generated' )",
				$wpdb->prefix . 'fair_event_dates',
				(int) $owner_id,
				(int) $owner_id
			)
		);

		$this->repository->remove_member_from_event_dates( (int) $member_id, array_merge( array( (int) $owner_id ), array_map( 'intval', (array) $ids ) ) );
	}

	/**
	 * Clear a removed schedule item from the assets naming it. Runs inside
	 * the schedule save's transaction.
	 *
	 * @param int $schedule_item_id Removed schedule item ID.
	 * @return void
	 */
	public function handle_schedule_item_deleted( $schedule_item_id ) {
		if ( MarketingAssetRepository::is_installed() ) {
			$this->repository->clear_schedule_item( (int) $schedule_item_id );
		}
	}

	/**
	 * Whether team members can be added to this date's assets now.
	 *
	 * @return bool
	 */
	public static function team_available() {
		return Plugin::team_members_available() && TeamMemberRepository::is_installed();
	}

	/**
	 * Whether schedule items can be linked on this date's assets now: the
	 * active Fair Events stores schedules and the organizer enabled one.
	 *
	 * @param EventDates $event_date Event date.
	 * @return bool
	 */
	public static function schedule_available( EventDates $event_date ) {
		return class_exists( \FairEvents\Services\EventSchedule::class )
			&& \FairEvents\Services\EventSchedule::is_enabled( self::schedule_owner_id( $event_date ) );
	}

	/**
	 * The event date a date's schedule is stored on.
	 *
	 * @param EventDates $event_date Event date.
	 * @return int
	 */
	private static function schedule_owner_id( EventDates $event_date ) {
		if ( class_exists( \FairEvents\Services\EventSchedule::class ) ) {
			return \FairEvents\Services\EventSchedule::config_event_date_id( $event_date );
		}
		return TeamMembership::owner_id( $event_date );
	}

	/**
	 * Team members of the date's team: `{ id, name, surname }`, keyed by ID.
	 *
	 * @param EventDates $event_date Event date.
	 * @return array<int, array>
	 */
	public static function team( EventDates $event_date ) {
		if ( ! TeamMemberRepository::is_installed() ) {
			return array();
		}
		$out = array();
		foreach ( ( new TeamMembership() )->members( $event_date ) as $member ) {
			$out[ (int) $member['id'] ] = $member;
		}
		return $out;
	}

	/**
	 * Schedule items of the date's schedule, with dates shifted to the
	 * occurrence: `{ id, title, start_datetime, end_datetime }`, keyed by ID.
	 *
	 * @param EventDates $event_date Event date.
	 * @return array<int, array>
	 */
	private static function schedule( EventDates $event_date ) {
		if ( ! class_exists( \FairEvents\Services\EventSchedule::class ) ) {
			return array();
		}
		$out = array();
		foreach ( (array) ( \FairEvents\Services\EventSchedule::get_payload( $event_date )['items'] ?? array() ) as $item ) {
			$out[ (int) $item['id'] ] = array(
				'id'             => (int) $item['id'],
				'title'          => (string) $item['title'],
				'start_datetime' => (string) $item['start_datetime'],
				'end_datetime'   => (string) $item['end_datetime'],
			);
		}
		return $out;
	}

	/**
	 * What the editor may offer for a date: the team and schedule it can
	 * link, whether each can be added to now, and the limits.
	 *
	 * @param EventDates $event_date Event date.
	 * @return array
	 */
	public function options( EventDates $event_date ) {
		$team_available     = self::team_available();
		$schedule_available = self::schedule_available( $event_date );

		return array(
			'event_date_id'        => (int) $event_date->id,
			'team'                 => array(
				'available' => $team_available,
				'members'   => $team_available ? array_values( self::team( $event_date ) ) : array(),
			),
			'schedule'             => array(
				'available' => $schedule_available,
				'items'     => $schedule_available ? array_values( self::schedule( $event_date ) ) : array(),
			),
			'share_url'            => \FairEventsExperimental\Frontend\MarketingAssetsPage::url( (int) $event_date->id ),
			'index_url'            => \FairEventsExperimental\Frontend\MarketingAssetsPage::index_url(),
			'supported_mime_types' => self::MIME_TYPES,
			'source_mime_type'     => MarketingAssetSvg::MIME_TYPE,
			'max_source_bytes'     => MarketingAssetSvg::MAX_BYTES,
			'max_label_length'     => self::MAX_LABEL_LENGTH,
			'max_text_length'      => self::MAX_TEXT_LENGTH,
			'max_members'          => self::MAX_MEMBERS,
			'reviews_available'    => MarketingReviews::available(),
		);
	}

	/**
	 * One page of a date's assets.
	 *
	 * @param EventDates  $event_date Event date.
	 * @param int         $page       Page, from 1.
	 * @param int         $per_page   Page size.
	 * @param string|null $label     Exact use case to list, null for all.
	 * @return array{items: array[], total: int, page: int, per_page: int, total_pages: int, labels: string[]}
	 */
	public function list_assets( EventDates $event_date, $page, $per_page, $label = null ) {
		$offset = ( $page - 1 ) * $per_page;
		if ( null === $label ) {
			$total = $this->repository->count_for_event_date( (int) $event_date->id );
			$rows  = $this->repository->page_for_event_date( (int) $event_date->id, $per_page, $offset );
		} else {
			$total = $this->repository->count_filtered( (int) $event_date->id, $label, null, 0 );
			$rows  = $this->repository->page_filtered( (int) $event_date->id, $label, null, 0, $per_page, $offset );
		}

		return array(
			'labels'      => $this->repository->labels_for_event_date( (int) $event_date->id ),
			'items'       => $this->shape_all( $event_date, $rows ),
			'total'       => $total,
			'page'        => (int) $page,
			'per_page'    => (int) $per_page,
			'total_pages' => (int) max( 1, (int) ceil( $total / $per_page ) ),
		);
	}

	/**
	 * One asset of a date.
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
		return $this->shape( $event_date, $row );
	}

	/**
	 * Create an asset.
	 *
	 * @param EventDates $event_date Event date.
	 * @param array      $params     Submitted fields; see write().
	 * @return array|WP_Error The new asset.
	 */
	public function create_asset( EventDates $event_date, array $params ) {
		$result = $this->create_or_replay( $event_date, $params );
		return is_wp_error( $result ) ? $result : $result['asset'];
	}

	/**
	 * Create an asset, or, for a request UUID this date's assets already
	 * hold, return the asset that request saved, unchanged.
	 *
	 * @param EventDates $event_date Event date.
	 * @param array      $params     Submitted fields; see write(), plus
	 *                               optional `request_id` (UUID).
	 * @return array{asset: array, created: bool}|WP_Error
	 */
	public function create_or_replay( EventDates $event_date, array $params ) {
		$errors = $this->validate_fields( $params, true );
		if ( $errors ) {
			return self::invalid( $errors );
		}

		$request = isset( $params['request_id'] ) && '' !== $params['request_id'] ? strtolower( (string) $params['request_id'] ) : null;
		if ( $request ) {
			$replayed = $this->replay( $event_date, $request );
			if ( $replayed ) {
				return $replayed;
			}
		}

		$result = $this->write( $event_date, null, $params, $request );
		if ( $request && is_wp_error( $result ) && 'marketing_asset_save_failed' === $result->get_error_code() ) {
			// An overlapping attempt with the same UUID won the unique index.
			$replayed = $this->replay( $event_date, $request );
			if ( $replayed ) {
				return $replayed;
			}
		}

		return is_wp_error( $result ) ? $result : array(
			'asset'   => $result,
			'created' => true,
		);
	}

	/**
	 * The asset an earlier create of this date with this request UUID saved.
	 *
	 * @param EventDates $event_date Event date.
	 * @param string     $request    Request UUID, lowercase.
	 * @return array{asset: array, created: bool}|null
	 */
	private function replay( EventDates $event_date, $request ) {
		$id  = $this->repository->find_id_by_request( (int) $event_date->id, $request );
		$row = $id ? $this->repository->find( $id ) : null;
		if ( ! $row ) {
			return null;
		}
		return array(
			'asset'   => $this->shape( $event_date, $row ),
			'created' => false,
		);
	}

	/**
	 * Update an asset. Omitted fields keep their value.
	 *
	 * @param EventDates $event_date Event date.
	 * @param int        $asset_id   Asset ID.
	 * @param array      $params     Submitted fields; see write().
	 * @return array|WP_Error The updated asset.
	 */
	public function update_asset( EventDates $event_date, $asset_id, array $params ) {
		return $this->write( $event_date, (int) $asset_id, $params );
	}

	/**
	 * Delete an asset and its links. The attachment stays in the Media
	 * Library.
	 *
	 * @param EventDates $event_date Event date.
	 * @param int        $asset_id   Asset ID.
	 * @return array|WP_Error The deleted asset as it was.
	 */
	public function delete_asset( EventDates $event_date, $asset_id ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		$row = $this->repository->find( (int) $asset_id, true );
		if ( ! $row || (int) $row['event_date_id'] !== (int) $event_date->id ) {
			$wpdb->query( 'ROLLBACK' );
			return self::asset_not_found();
		}

		$previous = $this->shape( $event_date, $row );
		if ( ! $this->repository->delete( (int) $asset_id ) || ! LegacyMirror::marketing_asset_changed( (int) $asset_id ) ) {
			$wpdb->query( 'ROLLBACK' );
			return new WP_Error(
				'marketing_asset_delete_failed',
				__( 'The asset could not be deleted. Nothing was changed — try again.', 'fair-events-experimental' ),
				array( 'status' => 500 )
			);
		}
		$wpdb->query( 'COMMIT' );

		/**
		 * Fires after a marketing asset was deleted.
		 *
		 * Design review removes it from requests, with its feedback (#2631).
		 *
		 * @param int $asset_id Deleted asset ID.
		 */
		do_action( 'fair_events_experimental_marketing_asset_deleted', (int) $asset_id );

		return $previous;
	}

	/**
	 * Validate and store an asset.
	 *
	 * `$params` holds only the submitted fields: `label` (string), `text`
	 * (string), `text_format` (`plain`|`html`), `attachment_id` (int|null),
	 * `source_attachment_id` (int|null), `member_ids` (int[]|null),
	 * `schedule_item_id` (int|null), `use_from` and `use_to` (`YYYY-MM-DD`
	 * string|null) and `publish_member_names` (bool). A null or empty value clears an
	 * optional field.
	 *
	 * @param EventDates  $event_date Event date.
	 * @param int|null    $asset_id   Asset to update, null to create.
	 * @param array       $params     Submitted fields.
	 * @param string|null $request    Request UUID stored with a new asset.
	 * @return array|WP_Error
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	private function write( EventDates $event_date, $asset_id, array $params, $request = null ) {
		global $wpdb;

		$errors = $this->validate_fields( $params, null === $asset_id );
		if ( $errors ) {
			return self::invalid( $errors );
		}

		$wpdb->query( 'START TRANSACTION' );
		try {
			$result = $this->write_locked( $event_date, $asset_id, $params, $request );
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}

		if ( is_wp_error( $result ) ) {
			$wpdb->query( 'ROLLBACK' );
			return $result;
		}
		// The marketing workflow (#2733) mirrors the asset in the same save.
		if ( ! LegacyMirror::marketing_asset_changed( $result ) ) {
			$wpdb->query( 'ROLLBACK' );
			return self::save_failed();
		}
		$wpdb->query( 'COMMIT' );

		$row = $this->repository->find( $result );
		return $row ? $this->shape( $event_date, $row ) : self::save_failed();
	}

	/**
	 * The transactional part of write().
	 *
	 * @param EventDates  $event_date Event date.
	 * @param int|null    $asset_id   Asset to update, null to create.
	 * @param array       $params     Validated fields.
	 * @param string|null $request    Request UUID stored with a new asset.
	 * @return int|WP_Error Asset ID.
	 */
	private function write_locked( EventDates $event_date, $asset_id, array $params, $request = null ) {
		$stored = null;
		if ( null !== $asset_id ) {
			$stored = $this->repository->find( $asset_id, true );
			if ( ! $stored || (int) $stored['event_date_id'] !== (int) $event_date->id ) {
				return self::asset_not_found();
			}
		}

		$final = array(
			'label'                => array_key_exists( 'label', $params ) ? (string) $params['label'] : ( $stored['label'] ?? '' ),
			'text'                 => array_key_exists( 'text', $params ) ? (string) $params['text'] : ( $stored['text'] ?? '' ),
			'text_format'          => array_key_exists( 'text_format', $params ) ? (string) $params['text_format'] : ( $stored['text_format'] ?? self::FORMAT_PLAIN ),
			'attachment_id'        => array_key_exists( 'attachment_id', $params ) ? self::positive_or_null( $params['attachment_id'] ) : ( $stored['attachment_id'] ?? null ),
			'source_attachment_id' => array_key_exists( 'source_attachment_id', $params ) ? self::positive_or_null( $params['source_attachment_id'] ) : ( $stored['source_attachment_id'] ?? null ),
			'schedule_item_id'     => array_key_exists( 'schedule_item_id', $params ) ? self::positive_or_null( $params['schedule_item_id'] ) : ( $stored['schedule_item_id'] ?? null ),
			'use_from'             => array_key_exists( 'use_from', $params ) ? self::day_or_null( $params['use_from'] ) : ( $stored['use_from'] ?? null ),
			'use_to'               => array_key_exists( 'use_to', $params ) ? self::day_or_null( $params['use_to'] ) : ( $stored['use_to'] ?? null ),
			'member_ids'           => array_key_exists( 'member_ids', $params ) ? self::id_list( $params['member_ids'] ) : ( $stored['member_ids'] ?? array() ),
		);

		// HTML is sanitized whenever its text or format is submitted, so a
		// format-only switch is checked against the stored text too. Plain
		// text is kept exactly as sent.
		if ( self::FORMAT_HTML === $final['text_format'] && ( array_key_exists( 'text', $params ) || array_key_exists( 'text_format', $params ) ) ) {
			$final['text'] = MarketingAssetHtml::sanitize( $final['text'] );
		}

		// A version sent for review keeps the files reviewers saw (#2631);
		// its use case and text stay editable.
		if ( $stored
			&& ( $stored['attachment_id'] !== $final['attachment_id'] || $stored['source_attachment_id'] !== $final['source_attachment_id'] )
			&& MarketingReviews::asset_files_locked( (int) $stored['id'] ) ) {
			return new WP_Error(
				'marketing_asset_files_in_review',
				__( 'This version was sent for feedback or is used in production, so its image and SVG source stay as they are. Add changed files as a new version with the same use case. You can still edit its use case and text.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}

		$errors = array();

		// Usage days: the pair is checked against the stored value of a day
		// that was not submitted. Equal days are fine.
		if ( $final['use_from'] && $final['use_to'] && $final['use_to'] < $final['use_from'] ) {
			$errors['use_to'] = array(
				'code'    => 'marketing_asset_use_range_invalid',
				'message' => __( 'The last day to use the asset cannot be before the first day.', 'fair-events-experimental' ),
			);
		}

		// Image: a new attachment must be a readable PNG or JPEG.
		$image_ok = false;
		if ( $final['attachment_id'] ) {
			$image    = self::describe_attachment( $final['attachment_id'] );
			$image_ok = $image['available'];
			$changed  = ! $stored || $stored['attachment_id'] !== $final['attachment_id'];
			if ( $changed && ! $image_ok ) {
				$errors['attachment_id'] = self::attachment_error( $image['unavailable_reason'] );
			} elseif ( $changed && ! current_user_can( 'read_post', $final['attachment_id'] ) ) {
				$errors['attachment_id'] = array(
					'code'    => 'marketing_asset_attachment_forbidden',
					'message' => __( 'You cannot use this image. Choose another one from the Media Library.', 'fair-events-experimental' ),
				);
			}
		}

		// SVG source: a new one must be an SVG checked on upload, with its
		// bytes unchanged since. It never counts as content.
		$stored_source = $stored ? $stored['source_attachment_id'] : null;
		if ( $final['source_attachment_id'] && $final['source_attachment_id'] !== $stored_source ) {
			$source = MarketingAssetSvg::describe( $final['source_attachment_id'], true );
			if ( ! $source['available'] ) {
				$errors['source_attachment_id'] = MarketingAssetSvg::link_error( $source['unavailable_reason'] );
			} elseif ( ! current_user_can( 'read_post', $final['source_attachment_id'] ) ) {
				$errors['source_attachment_id'] = array(
					'code'    => 'marketing_asset_source_forbidden',
					'message' => __( 'You cannot use this SVG source. Choose or upload another one.', 'fair-events-experimental' ),
				);
			}
		}

		if ( ! isset( $errors['attachment_id'] ) && ! self::has_readable_text( $final['text'], $final['text_format'] ) && ! $image_ok ) {
			$errors['content'] = array(
				'code'    => 'marketing_asset_content_required',
				'message' => __( 'Add text, an image, or both.', 'fair-events-experimental' ),
			);
		}

		$checked = $this->check_links( $event_date, $final, $params, $stored );
		if ( is_wp_error( $checked ) ) {
			return $checked;
		}
		// A shape error found earlier is kept over a link error on the same field.
		$errors = array_merge( $checked['errors'], $errors );
		$final  = $checked['final'];

		if ( $errors ) {
			return self::invalid( $errors );
		}

		if ( $stored ) {
			$ok = $this->repository->update( $stored['id'], $final );
			$id = $stored['id'];
		} else {
			$id = $this->repository->insert(
				array_merge(
					$final,
					array(
						'event_date_id' => (int) $event_date->id,
						'request_uuid'  => $request,
					)
				)
			);
			$ok = $id > 0;
		}

		if ( ! $ok || ! $this->repository->replace_members( $id, $checked['links'] ) ) {
			return self::save_failed();
		}

		return $id;
	}

	/**
	 * Check the team member and schedule links of a write, inside its
	 * transaction. New member links need the team feature, a member on this
	 * date's team and the confirmed public-name disclosure
	 * (`publish_member_names`); links already stored may only be removed
	 * while the team feature is off. A new schedule item must be on the
	 * date's schedule while it is on. Locked rows keep a concurrent unlink
	 * in order. Shared with the marketing workflow's deliverables (#2733).
	 *
	 * @param EventDates $event_date Event date.
	 * @param array      $fields     Fields after the write: `member_ids`, `schedule_item_id`.
	 * @param array      $params     Submitted fields.
	 * @param array|null $stored     Stored `member_ids`, `disclosures` (version by member ID) and `schedule_item_id`; null on create.
	 * @return array|WP_Error `{ errors, final, links }`: field errors, the fields with links that left the team or schedule dropped, and the disclosure version to store by member ID.
	 */
	public function check_links( EventDates $event_date, array $fields, array $params, $stored ) {
		$errors = array();
		$final  = $fields;

		// Team members: new links need the team feature and a member on
		// this date's team; links already stored may only be removed while
		// it is off. Locked rows keep a concurrent unlink in order.
		$stored_members     = $stored ? $stored['member_ids'] : array();
		$stored_disclosures = $stored ? $stored['disclosures'] : array();
		$added              = array_values( array_diff( $final['member_ids'], $stored_members ) );
		$publish            = ! empty( $params['publish_member_names'] );
		$unpublished        = array_values(
			array_filter(
				$final['member_ids'],
				static function ( $member_id ) use ( $stored_disclosures ) {
					return ( $stored_disclosures[ $member_id ] ?? 0 ) < self::DISCLOSURE_VERSION;
				}
			)
		);
		if ( ( $added || ( $publish && $unpublished ) ) && ! self::team_available() ) {
			return new WP_Error(
				'marketing_asset_team_unavailable',
				$added
					? __( 'Team members cannot be added while team management is turned off. You can still remove the ones already linked.', 'fair-events-experimental' )
					: __( 'Team member names cannot be published while team management is turned off. You can still remove the members already linked.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}
		if ( $publish && ! array_key_exists( 'member_ids', $params ) ) {
			$errors['member_ids'] = array(
				'code'    => 'marketing_asset_publication_needs_members',
				'message' => __( 'Send the team members whose names you publish.', 'fair-events-experimental' ),
			);
		} elseif ( $added && ! $publish ) {
			$errors['member_ids'] = array(
				'code'    => 'marketing_asset_publication_unconfirmed',
				'message' => __( 'Linked team members\' names are shown on the public asset page. Confirm that their names will be public to link them.', 'fair-events-experimental' ),
				'ids'     => $added,
			);
		}
		if ( ! isset( $errors['member_ids'] ) ) {
			$on_team     = $this->lock_team_members( $event_date, $final['member_ids'] );
			$not_on_team = array_values( array_diff( $added, $on_team ) );
			if ( $not_on_team ) {
				$errors['member_ids'] = array(
					'code'    => 'marketing_asset_member_not_on_team',
					'message' => __( 'Only members of this event\'s team can be linked. Reload the page to see the current team.', 'fair-events-experimental' ),
					'ids'     => $not_on_team,
				);
			} else {
				// A member removed from the team meanwhile is dropped, not resurrected.
				$final['member_ids'] = array_values( array_intersect( $final['member_ids'], $on_team ) );
			}
		}

		// Schedule item: same rule as members.
		$stored_item = $stored ? $stored['schedule_item_id'] : null;
		if ( $final['schedule_item_id'] ) {
			$exists = $this->lock_schedule_item( $event_date, $final['schedule_item_id'] );
			if ( $final['schedule_item_id'] !== $stored_item ) {
				if ( ! self::schedule_available( $event_date ) ) {
					return new WP_Error(
						'marketing_asset_schedule_unavailable',
						__( 'A schedule item cannot be linked while this event\'s schedule is turned off. You can still remove the one already linked.', 'fair-events-experimental' ),
						array( 'status' => 409 )
					);
				}
				if ( ! $exists ) {
					$errors['schedule_item_id'] = array(
						'code'    => 'marketing_asset_schedule_item_not_found',
						'message' => __( 'This schedule item is not on this event\'s schedule. Reload the page to see the current schedule.', 'fair-events-experimental' ),
					);
				}
			} elseif ( ! $exists ) {
				$final['schedule_item_id'] = null;
			}
		}

		// Publishing records the accepted disclosure on every submitted
		// link; otherwise each kept link keeps its own.
		$links = array();
		foreach ( $final['member_ids'] as $member_id ) {
			$links[ $member_id ] = $publish ? self::DISCLOSURE_VERSION : ( $stored_disclosures[ $member_id ] ?? 0 );
		}

		return array(
			'errors' => $errors,
			'final'  => $final,
			'links'  => $links,
		);
	}

	/**
	 * Check the submitted fields' shape before anything is locked.
	 *
	 * @param array $params  Submitted fields.
	 * @param bool  $creating Whether this is a create.
	 * @return array<string, array{code: string, message: string}>
	 */
	private function validate_fields( array $params, $creating ) {
		$errors = array();

		if ( $creating || array_key_exists( 'label', $params ) ) {
			$label    = isset( $params['label'] ) ? $params['label'] : '';
			$readable = is_string( $label ) && self::is_valid_utf8( $label );
			if ( $readable && ! self::has_meaningful_text( $label ) ) {
				$errors['label'] = array(
					'code'    => 'marketing_asset_label_required',
					'message' => __( 'Enter what the asset is for, such as "Instagram post".', 'fair-events-experimental' ),
				);
			} elseif ( ! $readable || preg_match( '/[\p{Cc}]/u', $label ) ) {
				$errors['label'] = array(
					'code'    => 'marketing_asset_label_invalid',
					'message' => __( 'The use case must be a single line of plain text.', 'fair-events-experimental' ),
				);
			} elseif ( mb_strlen( $label ) > self::MAX_LABEL_LENGTH ) {
				$errors['label'] = array(
					'code'    => 'marketing_asset_label_too_long',
					'message' => sprintf(
						/* translators: %d: maximum number of characters */
						__( 'The use case can be up to %d characters long.', 'fair-events-experimental' ),
						self::MAX_LABEL_LENGTH
					),
				);
			}
		}

		if ( array_key_exists( 'text', $params ) && null !== $params['text'] ) {
			$text = $params['text'];
			if ( ! is_string( $text ) || ! self::is_valid_utf8( $text ) ) {
				$errors['text'] = array(
					'code'    => 'marketing_asset_text_invalid',
					'message' => __( 'The text could not be read. Paste it again as plain text.', 'fair-events-experimental' ),
				);
			} elseif ( mb_strlen( $text ) > self::MAX_TEXT_LENGTH ) {
				$errors['text'] = array(
					'code'    => 'marketing_asset_text_too_long',
					'message' => sprintf(
						/* translators: %d: maximum number of characters */
						__( 'The text can be up to %d characters long.', 'fair-events-experimental' ),
						self::MAX_TEXT_LENGTH
					),
				);
			}
		}

		if ( $creating && isset( $params['request_id'] ) && '' !== $params['request_id'] && ! ( is_string( $params['request_id'] ) && wp_is_uuid( strtolower( $params['request_id'] ) ) ) ) {
			$errors['request_id'] = array(
				'code'    => 'marketing_asset_request_id_invalid',
				'message' => __( 'The request ID must be a UUID.', 'fair-events-experimental' ),
			);
		}

		if ( array_key_exists( 'text_format', $params ) && ! in_array( $params['text_format'], self::TEXT_FORMATS, true ) ) {
			$errors['text_format'] = array(
				'code'    => 'marketing_asset_text_format_invalid',
				'message' => __( 'Choose plain text or HTML as the text format.', 'fair-events-experimental' ),
			);
		}

		if ( array_key_exists( 'member_ids', $params ) && count( self::id_list( $params['member_ids'] ) ) > self::MAX_MEMBERS ) {
			$errors['member_ids'] = array(
				'code'    => 'marketing_asset_too_many_members',
				'message' => sprintf(
					/* translators: %d: maximum number of team members */
					__( 'An asset can link up to %d team members.', 'fair-events-experimental' ),
					self::MAX_MEMBERS
				),
			);
		}

		foreach ( array( 'use_from', 'use_to' ) as $field ) {
			if ( array_key_exists( $field, $params ) && ! self::is_valid_day_input( $params[ $field ] ) ) {
				$errors[ $field ] = array(
					'code'    => 'marketing_asset_' . $field . '_invalid',
					'message' => 'use_from' === $field
						? __( 'Enter the first day as a real date in YYYY-MM-DD format, or leave it blank.', 'fair-events-experimental' )
						: __( 'Enter the last day as a real date in YYYY-MM-DD format, or leave it blank.', 'fair-events-experimental' ),
				);
			}
		}

		return $errors;
	}

	/**
	 * Whether a submitted usage day is blank or a real YYYY-MM-DD day.
	 *
	 * @param mixed $value Submitted value.
	 * @return bool
	 */
	private static function is_valid_day_input( $value ) {
		if ( null === $value || '' === $value ) {
			return true;
		}
		if ( ! is_string( $value ) || ! preg_match( '/^(\d{4})-(\d{2})-(\d{2})$/', $value, $m ) ) {
			return false;
		}
		return checkdate( (int) $m[2], (int) $m[3], (int) $m[1] ) && (int) $m[1] >= 1000;
	}

	/**
	 * A validated usage day, or null for a blank one.
	 *
	 * @param mixed $value Value.
	 * @return string|null
	 */
	private static function day_or_null( $value ) {
		return is_string( $value ) && '' !== $value ? $value : null;
	}

	/**
	 * Lock the team rows of the given members on the date's team and
	 * return the ones that are on it.
	 *
	 * @param EventDates $event_date Event date.
	 * @param int[]      $member_ids Member IDs.
	 * @return int[]
	 */
	private function lock_team_members( EventDates $event_date, array $member_ids ) {
		global $wpdb;

		if ( ! $member_ids || ! TeamMemberRepository::is_installed() ) {
			return array();
		}

		$placeholders = implode( ', ', array_fill( 0, count( $member_ids ), '%d' ) );
		$ids          = $wpdb->get_col(
			$wpdb->prepare( // phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One array of every value.
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Placeholders only.
				"SELECT member_id FROM %i WHERE owner_event_date_id = %d AND schedule_item_id = %d AND member_id IN ( $placeholders ) FOR UPDATE",
				array_merge(
					array( TeamMemberRepository::memberships_table(), TeamMembership::owner_id( $event_date ), TeamMemberRepository::EVENT_TARGET ),
					$member_ids
				)
			)
		);

		return array_map( 'intval', (array) $ids );
	}

	/**
	 * Lock a schedule item of the date's schedule; false when it is not on it.
	 *
	 * @param EventDates $event_date       Event date.
	 * @param int        $schedule_item_id Schedule item ID.
	 * @return bool
	 */
	private function lock_schedule_item( EventDates $event_date, $schedule_item_id ) {
		global $wpdb;

		if ( ! class_exists( \FairEvents\Models\ScheduleItem::class ) ) {
			return false;
		}

		return null !== $wpdb->get_var(
			$wpdb->prepare(
				'SELECT id FROM %i WHERE id = %d AND event_date_id = %d FOR UPDATE',
				\FairEvents\Models\ScheduleItem::get_table_name(),
				(int) $schedule_item_id,
				self::schedule_owner_id( $event_date )
			)
		);
	}

	/**
	 * Describe an attachment for the editor and consumers.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return array{attachment_id: int, available: bool, unavailable_reason: string|null, url: string|null, mime_type: string|null, width: int|null, height: int|null, alt: string|null, title: string, filename: string|null}
	 */
	public static function describe_attachment( $attachment_id ) {
		$out = array(
			'attachment_id'      => (int) $attachment_id,
			'available'          => false,
			'unavailable_reason' => 'missing',
			'url'                => null,
			'mime_type'          => null,
			'width'              => null,
			'height'             => null,
			'alt'                => null,
			'title'              => '',
			'filename'           => null,
		);

		$post = get_post( (int) $attachment_id );
		if ( ! $post || 'attachment' !== $post->post_type ) {
			return $out;
		}

		$out['mime_type'] = (string) $post->post_mime_type;
		$out['title']     = get_the_title( $post );

		if ( 'trash' === $post->post_status ) {
			$out['unavailable_reason'] = 'trashed';
			return $out;
		}

		if ( ! in_array( $out['mime_type'], self::MIME_TYPES, true ) ) {
			$out['unavailable_reason'] = 'unsupported_type';
			return $out;
		}

		$url  = wp_get_attachment_url( $post->ID );
		$file = get_attached_file( $post->ID );
		if ( ! $url || ! $file || ! file_exists( $file ) ) {
			$out['unavailable_reason'] = 'missing_file';
			return $out;
		}

		$meta = wp_get_attachment_metadata( $post->ID );
		$alt  = trim( (string) get_post_meta( $post->ID, '_wp_attachment_image_alt', true ) );

		return array_merge(
			$out,
			array(
				'available'          => true,
				'unavailable_reason' => null,
				'url'                => $url,
				'width'              => isset( $meta['width'] ) ? (int) $meta['width'] : null,
				'height'             => isset( $meta['height'] ) ? (int) $meta['height'] : null,
				'alt'                => '' === $alt ? null : $alt,
				'filename'           => wp_basename( $file ),
			)
		);
	}

	/**
	 * Shape stored rows for a response, reading the team and schedule once.
	 *
	 * @param EventDates $event_date Event date.
	 * @param array[]    $rows       Hydrated rows.
	 * @return array[]
	 */
	private function shape_all( EventDates $event_date, array $rows ) {
		if ( ! $rows ) {
			return array();
		}
		$team      = self::team( $event_date );
		$schedule  = self::schedule( $event_date );
		$in_review = MarketingReviews::assets_in_review( wp_list_pluck( $rows, 'id' ) );
		return array_map(
			function ( $row ) use ( $event_date, $team, $schedule, $in_review ) {
				return $this->shape( $event_date, $row, $team, $schedule, $in_review );
			},
			$rows
		);
	}

	/**
	 * Shape one stored row. Links to members no longer on the team, or to
	 * items no longer on the schedule, are left out; a deleted attachment
	 * reads as an image removed.
	 *
	 * @param EventDates $event_date Event date.
	 * @param array      $row        Hydrated row.
	 * @param array|null $team       Team, keyed by member ID.
	 * @param array|null $schedule   Schedule, keyed by item ID.
	 * @param int[]|null $in_review  Asset IDs whose files are fixed by a review.
	 * @return array
	 */
	private function shape( EventDates $event_date, array $row, $team = null, $schedule = null, $in_review = null ) {
		$team      = null === $team ? self::team( $event_date ) : $team;
		$schedule  = null === $schedule ? self::schedule( $event_date ) : $schedule;
		$in_review = null === $in_review ? MarketingReviews::assets_in_review( array( (int) $row['id'] ) ) : $in_review;

		$members = array();
		foreach ( $row['member_ids'] as $member_id ) {
			if ( isset( $team[ $member_id ] ) ) {
				$members[] = array_merge(
					$team[ $member_id ],
					array( 'public' => ( $row['disclosures'][ $member_id ] ?? 0 ) >= self::DISCLOSURE_VERSION )
				);
			}
		}

		$image         = $row['attachment_id'] ? self::describe_attachment( $row['attachment_id'] ) : null;
		$image_removed = $row['image_removed'];
		if ( $image && 'missing' === $image['unavailable_reason'] ) {
			$image         = null;
			$image_removed = true;
		}

		$source = ! empty( $row['source_attachment_id'] ) ? MarketingAssetSvg::describe( $row['source_attachment_id'] ) : null;
		if ( $source && 'missing' === $source['unavailable_reason'] ) {
			$source = null;
		}

		$item = $row['schedule_item_id'] && isset( $schedule[ $row['schedule_item_id'] ] ) ? $schedule[ $row['schedule_item_id'] ] : null;

		return array(
			'id'                   => $row['id'],
			'event_date_id'        => $row['event_date_id'],
			'label'                => $row['label'],
			'text'                 => $row['text'],
			'text_format'          => $row['text_format'],
			'attachment_id'        => $image ? $image['attachment_id'] : null,
			'image'                => $image,
			'image_removed'        => $image_removed,
			'source_attachment_id' => $source ? $source['attachment_id'] : null,
			'source'               => $source,
			'member_ids'           => array_map( 'intval', wp_list_pluck( $members, 'id' ) ),
			'members'              => $members,
			'schedule_item_id'     => $item ? $item['id'] : null,
			'schedule_item'        => $item,
			'use_from'             => $row['use_from'] ?? null,
			'use_to'               => $row['use_to'] ?? null,
			'in_review'            => in_array( (int) $row['id'], $in_review, true ),
			'created_at'           => self::utc( $row['created_at'] ),
			'updated_at'           => self::utc( $row['updated_at'] ),
		);
	}

	/**
	 * Whether text has at least one character that is not whitespace, a
	 * separator, a control or a formatting character. The text itself is
	 * never changed.
	 *
	 * @param string $text Text.
	 * @return bool
	 */
	public static function has_meaningful_text( $text ) {
		return is_string( $text ) && 1 === preg_match( '/[^\s\p{Z}\p{Cc}\p{Cf}]/u', $text );
	}

	/**
	 * Whether an asset's text shows something: meaningful plain text, or
	 * HTML with readable content once its tags are removed.
	 *
	 * @param string $text   Text.
	 * @param string $format Text format.
	 * @return bool
	 */
	public static function has_readable_text( $text, $format ) {
		return self::FORMAT_HTML === $format
			? MarketingAssetHtml::has_readable_content( $text )
			: self::has_meaningful_text( $text );
	}

	/**
	 * Whether a string is valid UTF-8.
	 *
	 * @param string $value Value.
	 * @return bool
	 */
	private static function is_valid_utf8( $value ) {
		return 1 === preg_match( '//u', $value );
	}

	/**
	 * A positive integer, or null for an empty value.
	 *
	 * @param mixed $value Value.
	 * @return int|null
	 */
	private static function positive_or_null( $value ) {
		$value = (int) $value;
		return $value > 0 ? $value : null;
	}

	/**
	 * Unique positive integers, in the given order; null is an empty list.
	 *
	 * @param mixed $value Value.
	 * @return int[]
	 */
	private static function id_list( $value ) {
		return array_values( array_unique( array_filter( array_map( 'intval', (array) $value ) ) ) );
	}

	/**
	 * A stored UTC datetime in ISO 8601.
	 *
	 * @param string $value MySQL datetime, UTC.
	 * @return string
	 */
	private static function utc( $value ) {
		return gmdate( 'Y-m-d\TH:i:s\Z', (int) strtotime( $value . ' UTC' ) );
	}

	/**
	 * Field error for an unusable attachment.
	 *
	 * @param string|null $reason Unavailable reason.
	 * @return array{code: string, message: string}
	 */
	private static function attachment_error( $reason ) {
		if ( 'unsupported_type' === $reason ) {
			return array(
				'code'    => 'marketing_asset_attachment_type',
				'message' => __( 'Only PNG and JPEG images can be used.', 'fair-events-experimental' ),
			);
		}
		return array(
			'code'    => 'marketing_asset_attachment_not_found',
			'message' => __( 'This image is not available in the Media Library. Choose or upload another one.', 'fair-events-experimental' ),
		);
	}

	/**
	 * Validation error with one entry per field.
	 *
	 * @param array<string, array> $errors Field errors.
	 * @return WP_Error
	 */
	private static function invalid( array $errors ) {
		return new WP_Error(
			'rest_invalid_param',
			sprintf(
				/* translators: %s: comma-separated list of field names */
				__( 'Invalid parameter(s): %s', 'fair-events-experimental' ),
				implode( ', ', array_keys( $errors ) )
			),
			array(
				'status'  => 400,
				'params'  => wp_list_pluck( $errors, 'message' ),
				'details' => $errors,
			)
		);
	}

	/**
	 * Error for an asset that is not on this date.
	 *
	 * @return WP_Error
	 */
	private static function asset_not_found() {
		return new WP_Error(
			'marketing_asset_not_found',
			__( 'This marketing asset does not exist on this date. Reload the page to see the current list.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Error for a failed write.
	 *
	 * @return WP_Error
	 */
	private static function save_failed() {
		return new WP_Error(
			'marketing_asset_save_failed',
			__( 'The asset could not be saved. Nothing was changed — try again.', 'fair-events-experimental' ),
			array( 'status' => 500 )
		);
	}
}
