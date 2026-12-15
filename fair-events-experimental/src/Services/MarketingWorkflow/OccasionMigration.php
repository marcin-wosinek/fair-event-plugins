<?php
/**
 * Move marketing occasions onto the marketing workflow.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services\MarketingWorkflow;

use FairEventsExperimental\Models\MarketingOccasionRepository;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use WP_Error;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Imports the assets of occasions still on the legacy asset editor
 * (#2745), one occasion at a time.
 *
 * Each legacy asset becomes one `image` deliverable (also when it has text
 * only) with one alternative, its files as revision 1, and an active
 * publication marked as a legacy import, since organizers already shared
 * it with the team. A stored image is first copied to a Media Library
 * attachment and checked byte for byte; the attachment records the asset
 * it came from and the image's SHA-256, so a retry reuses it instead of
 * uploading again.
 *
 * The workflow rows are then written in one transaction that holds the
 * occasion's row lock, the same lock legacy asset writes take
 * ({@see MarketingOccasionRepository::find()}), and the occasion is
 * switched over in that transaction. Nothing is switched when an image
 * fails to copy or changed in the meantime: that occasion stays on its
 * legacy page and the next request tries again, while the other
 * occasions move on. The legacy rows, image bytes included, are kept, so
 * existing image links keep working under their access checks.
 */
class OccasionMigration {

	/**
	 * MySQL named lock that keeps two runs apart.
	 */
	private const LOCK = 'fair_events_marketing_occasion_migration';

	/**
	 * Attachment meta: the occasion asset an imported attachment holds.
	 */
	public const META_ASSET = '_fair_events_occasion_asset_id';

	/**
	 * Attachment meta: SHA-256 of the imported image bytes.
	 */
	public const META_HASH = '_fair_events_occasion_image_sha256';

	/**
	 * Occasion storage.
	 *
	 * @var MarketingOccasionRepository
	 */
	private $occasions;

	/**
	 * Workflow storage.
	 *
	 * @var MarketingWorkflowRepository
	 */
	private $workflow;

	/**
	 * Constructor.
	 *
	 * @param MarketingOccasionRepository|null $occasions Occasion storage.
	 * @param MarketingWorkflowRepository|null $workflow  Workflow storage.
	 */
	public function __construct( $occasions = null, $workflow = null ) {
		$this->occasions = $occasions ? $occasions : new MarketingOccasionRepository();
		$this->workflow  = $workflow ? $workflow : new MarketingWorkflowRepository();
	}

	/**
	 * Migrate every occasion still on the legacy editor. Two requests never
	 * migrate at the same time; a failed occasion is retried next time.
	 *
	 * @return bool Whether every occasion is on the workflow.
	 */
	public function maybe_migrate() {
		global $wpdb;

		if ( ! MarketingOccasionRepository::is_installed() || ! MarketingWorkflowRepository::is_installed() ) {
			return false;
		}
		if ( MarketingOccasionRepository::DB_VERSION !== (string) get_option( MarketingOccasionRepository::DB_VERSION_OPTION, '' ) ) {
			return false;
		}

		$pending = $this->occasions->legacy_ids();
		if ( ! $pending ) {
			return true;
		}
		if ( '1' !== (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK( %s, 0 )', self::LOCK ) ) ) {
			return false;
		}

		$complete = true;
		try {
			foreach ( $pending as $occasion_id ) {
				$result = $this->migrate_occasion( $occasion_id );
				if ( true !== $result ) {
					$complete = false;
				}
			}
		} finally {
			$wpdb->query( $wpdb->prepare( 'SELECT RELEASE_LOCK( %s )', self::LOCK ) );
		}

		return $complete;
	}

	/**
	 * Migrate one occasion.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return true|WP_Error True once the occasion is on the workflow.
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	public function migrate_occasion( $occasion_id ) {
		global $wpdb;

		$occasion = $this->occasions->find( $occasion_id );
		if ( ! $occasion || $occasion['workflow'] ) {
			return true;
		}

		// Files first, outside the transaction: they are reused on retry.
		$attachments = array();
		foreach ( $this->occasions->assets_of( $occasion_id ) as $asset ) {
			if ( ! $asset['image'] ) {
				continue;
			}
			$attachment = $this->attachment_for( $occasion_id, $asset );
			if ( is_wp_error( $attachment ) ) {
				return $attachment;
			}
			$attachments[ $asset['id'] ] = $attachment;
		}

		$wpdb->query( 'START TRANSACTION' );
		try {
			$result = $this->import_locked( $occasion_id, $attachments );
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}
		if ( true !== $result ) {
			$wpdb->query( 'ROLLBACK' );
			return $result;
		}
		$wpdb->query( 'COMMIT' );

		return true;
	}

	/**
	 * The transactional part: lock the occasion, check that every image is
	 * still the copied one, write the workflow rows and switch over.
	 *
	 * @param int              $occasion_id Occasion ID.
	 * @param array<int,array> $attachments `{ id, sha256 }` by asset ID.
	 * @return true|WP_Error
	 */
	private function import_locked( $occasion_id, array $attachments ) {
		$occasion = $this->occasions->find( $occasion_id, true );
		if ( ! $occasion || $occasion['workflow'] ) {
			return true;
		}

		$assets = $this->occasions->assets_of( $occasion_id );
		foreach ( $assets as $asset ) {
			if ( ! $asset['image'] ) {
				continue;
			}
			$image = $this->occasions->get_image( $occasion_id, $asset['id'] );
			if ( ! $image || ! isset( $attachments[ $asset['id'] ] ) || hash( 'sha256', $image['bytes'] ) !== $attachments[ $asset['id'] ]['sha256'] ) {
				return self::error( 'marketing_occasion_migration_changed', 'An occasion image changed during the migration.' );
			}
		}

		foreach ( $assets as $asset ) {
			if ( $this->workflow->find_legacy_deliverable( MarketingWorkflowRepository::LEGACY_OCCASION, $asset['id'], true ) ) {
				continue;
			}
			$imported = $this->import_asset( $occasion_id, $asset, $asset['image'] ? $attachments[ $asset['id'] ]['id'] : 0 );
			if ( true !== $imported ) {
				return $imported;
			}
		}

		return $this->occasions->mark_workflow( $occasion_id )
			? true
			: self::error( 'marketing_occasion_migration_failed', 'The occasion could not be switched over.' );
	}

	/**
	 * Write one asset's deliverable, alternative, revision 1 and active
	 * publication.
	 *
	 * @param int   $occasion_id   Occasion ID.
	 * @param array $asset         Legacy asset.
	 * @param int   $attachment_id Imported image, 0 for a text-only asset.
	 * @return true|WP_Error
	 */
	private function import_asset( $occasion_id, array $asset, $attachment_id ) {
		$failed         = self::error( 'marketing_occasion_migration_failed', 'An occasion asset could not be imported.' );
		$deliverable_id = $this->workflow->insert_deliverable(
			array(
				'owner_type'    => MarketingWorkflowRepository::OWNER_OCCASION,
				'owner_id'      => (int) $occasion_id,
				'kind'          => MarketingWorkflowRepository::KIND_IMAGE,
				'label'         => $asset['label'],
				'position'      => (int) $asset['id'],
				'legacy_source' => MarketingWorkflowRepository::LEGACY_OCCASION,
				'legacy_id'     => (int) $asset['id'],
				'created_at'    => $asset['created_at'],
			)
		);
		if ( ! $deliverable_id ) {
			return $failed;
		}

		$alternative_id = $this->workflow->insert_alternative( $deliverable_id, '', 0, $asset['created_at'] );
		if ( ! $alternative_id ) {
			return $failed;
		}

		$media       = $attachment_id
			? array(
				array(
					'role'          => MarketingWorkflowRepository::ROLE_IMAGE,
					'attachment_id' => (int) $attachment_id,
				),
			)
			: array();
		$revision_id = $this->workflow->insert_revision(
			$alternative_id,
			array(
				'text'        => $asset['text'],
				'text_format' => $asset['text_format'],
				'origin'      => MarketingWorkflowRepository::ORIGIN_LEGACY,
				'created_at'  => $asset['updated_at'],
			),
			$media
		);
		if ( ! $revision_id ) {
			return $failed;
		}

		$published = $this->workflow->publish(
			$deliverable_id,
			array(
				'revision_id'          => $revision_id,
				'text'                 => $asset['text'],
				'text_format'          => $asset['text_format'],
				'resolved_revision_id' => $revision_id,
				'legacy_import'        => true,
			)
		);

		return $published ? true : $failed;
	}

	/**
	 * The Media Library copy of an asset's image: the one a previous run
	 * made when its bytes still match, or a new, verified one.
	 *
	 * @param int   $occasion_id Occasion ID.
	 * @param array $asset       Legacy asset with an image.
	 * @return array|WP_Error `{ id, sha256 }`.
	 */
	private function attachment_for( $occasion_id, array $asset ) {
		$image = $this->occasions->get_image( $occasion_id, $asset['id'] );
		if ( ! $image ) {
			return self::error( 'marketing_occasion_migration_image', 'An occasion image could not be read.' );
		}
		$sha256 = hash( 'sha256', $image['bytes'] );

		foreach ( self::imported_attachments( $asset['id'] ) as $attachment_id ) {
			$file   = get_attached_file( $attachment_id );
			$stored = (string) get_post_meta( $attachment_id, self::META_HASH, true );
			$actual = $file && is_readable( $file ) ? (string) hash_file( 'sha256', $file ) : '';
			if ( $stored === $sha256 && $actual === $sha256 ) {
				return array(
					'id'     => $attachment_id,
					'sha256' => $sha256,
				);
			}
			// A copy of an image that was replaced before the switch, or a
			// damaged one. Nothing references it yet.
			wp_delete_attachment( $attachment_id, true );
		}

		return $this->upload( $asset, $image, $sha256 );
	}

	/**
	 * Copy image bytes to a new attachment and check the stored file.
	 *
	 * @param array  $asset Legacy asset.
	 * @param array  $image `{ name, mime, bytes }`.
	 * @param string $sha256  SHA-256 of the bytes.
	 * @return array|WP_Error `{ id, sha256 }`.
	 */
	private function upload( array $asset, array $image, $sha256 ) {
		$upload = wp_upload_bits( $image['name'], null, $image['bytes'] );
		if ( ! empty( $upload['error'] ) || empty( $upload['file'] ) ) {
			return self::error( 'marketing_occasion_migration_upload', 'An occasion image could not be copied to the Media Library.' );
		}
		if ( hash_file( 'sha256', $upload['file'] ) !== $sha256 ) {
			wp_delete_file( $upload['file'] );
			return self::error( 'marketing_occasion_migration_upload', 'An occasion image was not copied intact.' );
		}

		$attachment_id = wp_insert_attachment(
			array(
				'post_mime_type' => $image['mime'],
				'post_title'     => $asset['label'],
				'post_content'   => '',
				'post_status'    => 'inherit',
			),
			$upload['file'],
			0,
			true
		);
		if ( is_wp_error( $attachment_id ) || ! $attachment_id ) {
			wp_delete_file( $upload['file'] );
			return self::error( 'marketing_occasion_migration_upload', 'An occasion image could not be added to the Media Library.' );
		}

		update_post_meta( $attachment_id, self::META_ASSET, (int) $asset['id'] );
		update_post_meta( $attachment_id, self::META_HASH, $sha256 );
		update_post_meta( $attachment_id, '_wp_attachment_image_alt', $asset['label'] );

		require_once ABSPATH . 'wp-admin/includes/image.php';
		$metadata = wp_generate_attachment_metadata( $attachment_id, $upload['file'] );
		if ( is_array( $metadata ) ) {
			wp_update_attachment_metadata( $attachment_id, $metadata );
		}

		return array(
			'id'     => (int) $attachment_id,
			'sha256' => $sha256,
		);
	}

	/**
	 * Attachments earlier runs imported for an asset.
	 *
	 * @param int $asset_id Legacy asset ID.
	 * @return int[]
	 */
	private static function imported_attachments( $asset_id ) {
		return array_map(
			'intval',
			get_posts(
				array(
					'post_type'      => 'attachment',
					'post_status'    => 'any',
					'fields'         => 'ids',
					'posts_per_page' => -1,
					'orderby'        => 'ID',
					'order'          => 'ASC',
					// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- Runs once per legacy asset during the migration.
					'meta_query'     => array(
						array(
							'key'   => self::META_ASSET,
							'value' => (int) $asset_id,
						),
					),
				)
			)
		);
	}

	/**
	 * A migration error. Not shown to users: the occasion stays on its
	 * legacy page and the next run retries.
	 *
	 * @param string $code    Code.
	 * @param string $message Message.
	 * @return WP_Error
	 */
	private static function error( $code, $message ) {
		return new WP_Error( $code, $message );
	}
}
