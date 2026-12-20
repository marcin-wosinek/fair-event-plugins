<?php
/**
 * Uploads of complete, numbered image sequences into Production.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services\MarketingWorkflow;

use FairEventsExperimental\Models\MarketingRevisionUploadRepository;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Services\MarketingAssets;
use FairEventsExperimental\Services\MarketingAssetSvg;
use FairEventsExperimental\Services\ProductionAssets;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * The versioned upload contract of Event Content Studio (#2691).
 *
 * A client announces one revision with its ordered files (a manifest of
 * SHA-256 hashes), sends each file, and completes the upload. Only then is
 * the revision saved, with all its frames, in one transaction; until then
 * it exists only in the upload tables, out of reach of reviewers and of
 * Ready to publish.
 *
 * Every step can be repeated. A revision is identified by its destination,
 * its alternative and its number: the same files in the same order return
 * the stored upload or revision, and anything else is a conflict (409).
 * New deliverables and alternatives carry a UUID chosen by the client, so a
 * request whose response was lost finds what it created.
 *
 * Received files are ordinary Media Library attachments from the start, so
 * their direct URLs work before the revision is complete.
 */
class RevisionUploads {

	/**
	 * Contract version, also the version in the route namespace.
	 */
	public const CONTRACT = 2;

	/**
	 * Daily removal of abandoned files.
	 */
	public const CLEANUP_HOOK = 'fair_events_experimental_marketing_revision_uploads_cleanup';

	/**
	 * Days without activity after which an unfinished upload loses its files.
	 */
	public const RETENTION_DAYS = 30;

	/**
	 * Highest revision number.
	 */
	public const MAX_REVISION_NUMBER = 999999;

	/**
	 * Uploads expired per cleanup run.
	 */
	private const CLEANUP_LIMIT = 100;

	/**
	 * Upload storage.
	 *
	 * @var MarketingRevisionUploadRepository
	 */
	private $uploads;

	/**
	 * Workflow storage.
	 *
	 * @var MarketingWorkflowRepository
	 */
	private $workflow;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->uploads  = new MarketingRevisionUploadRepository();
		$this->workflow = new MarketingWorkflowRepository();
	}

	/**
	 * Register the cleanup hooks. They run whatever the bundles, and do
	 * nothing until the tables exist.
	 *
	 * @return void
	 */
	public static function register_lifecycle_hooks() {
		add_action(
			self::CLEANUP_HOOK,
			static function () {
				( new self() )->expire_abandoned();
			}
		);
		add_action(
			'fair_events_event_date_deleted',
			static function ( $event_date_id ) {
				( new self() )->delete_for_owner( MarketingWorkflowRepository::OWNER_EVENT_DATE, (int) $event_date_id );
			},
			40,
			1
		);
	}

	/**
	 * What a client needs before uploading to a destination.
	 *
	 * @param Owner $owner Owner.
	 * @return array
	 */
	public function options( Owner $owner ) {
		$limit = ProductionAssets::max_upload_bytes();
		return array(
			'contract'            => self::CONTRACT,
			'site_url'            => home_url(),
			'destination'         => self::destination( $owner ),
			'can_upload'          => current_user_can( 'upload_files' ),
			'kind'                => MarketingWorkflowRepository::KIND_FRAMES,
			'max_frames'          => Deliverables::MAX_FRAMES,
			'max_revision_number' => self::MAX_REVISION_NUMBER,
			'files'               => array(
				'png' => array(
					'mime_type' => 'image/png',
					'max_bytes' => $limit,
					'required'  => true,
				),
				'svg' => array(
					'mime_type' => MarketingAssetSvg::MIME_TYPE,
					'max_bytes' => min( $limit, MarketingAssetSvg::MAX_BYTES ),
					'required'  => false,
				),
			),
			'retention_days'      => self::RETENTION_DAYS,
		);
	}

	/**
	 * Announce a revision, or find the upload that already holds it.
	 *
	 * @param Owner $owner   Owner.
	 * @param array $params  `deliverable` and `alternative` (`{ id }`, or `{ uuid, label }` for a new one), `format`, `revision_number`, `frames`, optional `replace_unfinished`.
	 * @param int   $user_id Organizer.
	 * @return array{upload: array, created: bool}|WP_Error
	 */
	public function start( Owner $owner, array $params, $user_id ) {
		$request = $this->check_request( $params );
		if ( is_wp_error( $request ) ) {
			return $request;
		}

		$unused = array();
		$result = Deliverables::transaction(
			function () use ( $owner, $request, $user_id, &$unused ) {
				$locked = $this->lock_owner( $owner );
				return is_wp_error( $locked ) ? $locked : $this->start_locked( $owner, $request, $user_id, $unused );
			}
		);
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		$this->discard( $unused );

		return array(
			'upload'  => $this->shape( $this->uploads->find( $owner->type(), $owner->id(), $result['id'] ) ),
			'created' => $result['created'],
		);
	}

	/**
	 * Find or insert the upload, holding the destination's lock.
	 *
	 * @param Owner $owner   Owner.
	 * @param array $request Checked request.
	 * @param int   $user_id Organizer.
	 * @param int[] $unused  Receives attachments a replaced upload no longer needs.
	 * @return array{id: int, created: bool}|WP_Error
	 */
	private function start_locked( Owner $owner, array $request, $user_id, array &$unused ) {
		$target = $this->resolve( $owner, $request['deliverable'], $request['alternative'] );
		if ( is_wp_error( $target ) ) {
			return $target;
		}

		$stored = $this->uploads->find_by_identity( $owner->type(), $owner->id(), $target['alternative']['id'] ?? null, $request['alternative']['uuid'], $request['number'] );
		$files  = $request['files'];
		if ( $stored && $stored['manifest_hash'] === $request['hash'] ) {
			if ( MarketingRevisionUploadRepository::STATUS_EXPIRED === $stored['status'] && ! $this->uploads->set_status( $stored['id'], MarketingRevisionUploadRepository::STATUS_PENDING ) ) {
				return Deliverables::save_failed();
			}
			return array(
				'id'      => $stored['id'],
				'created' => false,
			);
		}
		if ( $stored ) {
			if ( MarketingRevisionUploadRepository::STATUS_COMPLETE === $stored['status'] ) {
				return self::conflict( 'marketing_revision_conflict', __( 'This revision was already uploaded with other files or in another order. Revisions never change: upload the new files as a new revision.', 'fair-events-experimental' ) );
			}
			if ( MarketingRevisionUploadRepository::STATUS_PENDING === $stored['status'] && ! $request['replace_unfinished'] ) {
				return self::conflict( 'marketing_revision_upload_unfinished', __( 'An unfinished upload of this revision has other files or another order. Finish it with its files, or confirm that these files replace it.', 'fair-events-experimental' ) );
			}
			$files = $this->reuse_files( $stored['id'], $files, $unused );
			if ( ! $this->uploads->delete( array( $stored['id'] ) ) ) {
				return Deliverables::save_failed();
			}
		}

		if ( $this->number_taken( $target, $request['number'] ) ) {
			return self::number_conflict();
		}
		$mismatch = self::format_mismatch( $target['deliverable'], $request['format'] );
		if ( $mismatch ) {
			return $mismatch;
		}
		$errors = $target['deliverable'] ? array() : Deliverables::check_label( $request['deliverable'], true );
		if ( $errors ) {
			return Deliverables::invalid( $errors );
		}

		$id = $this->uploads->insert(
			array(
				'owner_type'        => $owner->type(),
				'owner_id'          => $owner->id(),
				'deliverable_id'    => $target['deliverable']['id'] ?? null,
				'deliverable_uuid'  => $request['deliverable']['uuid'],
				'deliverable_label' => $target['deliverable']['label'] ?? $request['deliverable']['label'],
				'format'            => $request['format'],
				'alternative_id'    => $target['alternative']['id'] ?? null,
				'alternative_uuid'  => $request['alternative']['uuid'],
				'alternative_label' => $target['alternative']['label'] ?? Deliverables::alternative_label( array( 'label' => $request['alternative']['label'] ) ),
				'revision_number'   => $request['number'],
				'manifest_hash'     => $request['hash'],
				'created_by'        => (int) $user_id,
			),
			$files
		);
		return $id ? array(
			'id'      => $id,
			'created' => true,
		) : Deliverables::save_failed();
	}

	/**
	 * An upload with the state of each file.
	 *
	 * @param Owner $owner Owner.
	 * @param int   $id    Upload ID.
	 * @return array|WP_Error
	 */
	public function get( Owner $owner, $id ) {
		$upload = $this->uploads->find( $owner->type(), $owner->id(), $id );
		return $upload ? $this->shape( $upload ) : self::not_found();
	}

	/**
	 * Receive one file of the manifest. A file that already arrived is kept,
	 * and a repeated or concurrent request for it stores nothing.
	 *
	 * @param Owner  $owner    Owner.
	 * @param int    $id       Upload ID.
	 * @param int    $position Frame position, from 1.
	 * @param string $kind     `png` or `svg`.
	 * @param array  $file     Entry of the request's file parameters.
	 * @return array|WP_Error The upload.
	 */
	public function receive( Owner $owner, $id, $position, $kind, array $file ) {
		$upload = $this->uploads->find( $owner->type(), $owner->id(), $id );
		if ( ! $upload ) {
			return self::not_found();
		}
		if ( MarketingRevisionUploadRepository::STATUS_COMPLETE === $upload['status'] ) {
			return $this->shape( $upload );
		}

		$result = Deliverables::transaction(
			function () use ( $owner, $id, $position, $kind, $file ) {
				// The file's row lock makes a concurrent request wait, then
				// find the stored attachment. The attachment and its record
				// are saved together, or neither is.
				$row = $this->uploads->lock_file( $id, $position, $kind );
				if ( ! $row ) {
					return self::busy() ?? self::file_not_found();
				}
				$upload = $this->uploads->find( $owner->type(), $owner->id(), $id );
				if ( ! $upload ) {
					return self::not_found();
				}
				if ( MarketingRevisionUploadRepository::STATUS_EXPIRED === $upload['status'] ) {
					return self::expired();
				}
				if ( self::file_available( $row ) ) {
					return true;
				}
				return $this->store( $row, $file );
			}
		);
		return is_wp_error( $result ) ? $result : $this->get( $owner, $id );
	}

	/**
	 * Check a received file against its manifest entry and store it.
	 *
	 * @param array $row  File row.
	 * @param array $file Entry of the request's file parameters.
	 * @return true|WP_Error
	 */
	private function store( array $row, array $file ) {
		$path = (string) ( $file['tmp_name'] ?? '' );
		if ( UPLOAD_ERR_OK === (int) ( $file['error'] ?? UPLOAD_ERR_NO_FILE ) && is_uploaded_file( $path )
			&& ( (int) filesize( $path ) !== $row['bytes'] || ! hash_equals( $row['sha256'], (string) hash_file( 'sha256', $path ) ) ) ) {
			return new WP_Error(
				'marketing_revision_file_mismatch',
				__( 'The received file is not the one announced for this frame. Send the announced file again.', 'fair-events-experimental' ),
				array( 'status' => 400 )
			);
		}

		$file['name'] = $row['filename'];
		$stored       = ( new ProductionAssets() )->upload( $row['kind'], $file );
		if ( is_wp_error( $stored ) ) {
			return $stored;
		}
		if ( ! $this->uploads->set_attachment( $row['id'], $stored['attachment_id'] )
			|| ! $this->uploads->set_status( $row['upload_id'], MarketingRevisionUploadRepository::STATUS_PENDING ) ) {
			wp_delete_attachment( $stored['attachment_id'], true );
			return Deliverables::save_failed();
		}
		return true;
	}

	/**
	 * Save the revision once every file arrived. Repeating the request
	 * returns the same revision.
	 *
	 * @param Owner $owner   Owner.
	 * @param int   $id      Upload ID.
	 * @param int   $user_id Organizer.
	 * @return array{upload: array, created: bool}|WP_Error
	 */
	public function complete( Owner $owner, $id, $user_id ) {
		$files  = $this->uploads->files( $id );
		$result = Deliverables::transaction(
			function () use ( $owner, $id, $files, $user_id ) {
				$locked = $this->lock_owner( $owner );
				if ( is_wp_error( $locked ) ) {
					return $locked;
				}
				foreach ( $files as $file ) {
					if ( ! $this->uploads->lock_file( $id, $file['position'], $file['kind'] ) ) {
						return self::busy() ?? self::not_found();
					}
				}
				return $this->complete_locked( $owner, $id, $user_id );
			}
		);
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return array(
			'upload'  => $this->get( $owner, $id ),
			'created' => $result['created'],
		);
	}

	/**
	 * Save the revision, holding the destination's and the files' locks.
	 *
	 * @param Owner $owner   Owner.
	 * @param int   $id      Upload ID.
	 * @param int   $user_id Organizer.
	 * @return array{created: bool}|WP_Error
	 */
	private function complete_locked( Owner $owner, $id, $user_id ) {
		$upload = $this->uploads->find( $owner->type(), $owner->id(), $id, true );
		if ( ! $upload ) {
			return self::busy() ?? self::not_found();
		}
		if ( MarketingRevisionUploadRepository::STATUS_COMPLETE === $upload['status'] ) {
			return array( 'created' => false );
		}
		if ( MarketingRevisionUploadRepository::STATUS_EXPIRED === $upload['status'] ) {
			return self::expired();
		}

		$target = $this->resolve( $owner, self::reference( $upload, 'deliverable' ), self::reference( $upload, 'alternative' ) );
		if ( is_wp_error( $target ) ) {
			return $target;
		}

		$frames  = array();
		$missing = array();
		foreach ( $this->uploads->files( $id ) as $file ) {
			if ( ! self::file_available( $file ) ) {
				$missing[] = array(
					'position' => $file['position'],
					'kind'     => $file['kind'],
				);
				continue;
			}
			$column = MarketingRevisionUploadRepository::KIND_SVG === $file['kind'] ? 'source_attachment_id' : 'attachment_id';

			$frames[ $file['position'] ][ $column ] = $file['attachment_id'];
		}
		if ( $missing || ! $frames ) {
			return new WP_Error(
				'marketing_revision_upload_incomplete',
				__( 'Some files of this revision have not been uploaded yet. Upload them, then complete the revision.', 'fair-events-experimental' ),
				array(
					'status'  => 409,
					'missing' => $missing,
				)
			);
		}

		if ( $this->number_taken( $target, $upload['revision_number'] ) ) {
			return self::number_conflict();
		}
		$mismatch = self::format_mismatch( $target['deliverable'], $upload['format'] );
		if ( $mismatch ) {
			return $mismatch;
		}

		$saved = ( new Deliverables( $this->workflow ) )->save_uploaded_revision(
			$owner,
			$target + array(
				'deliverable_label' => $upload['deliverable_label'],
				'alternative_label' => $upload['alternative_label'],
				'format'            => $upload['format'],
				'number'            => $upload['revision_number'],
			),
			array_values( $frames ),
			$user_id
		);
		if ( is_wp_error( $saved ) ) {
			return $saved;
		}
		return $this->uploads->complete( $upload, $saved['deliverable_id'], $saved['alternative_id'], $saved['revision_id'] )
			? array( 'created' => true )
			: Deliverables::save_failed();
	}

	/*
	 * ------------------------------------------------------------------
	 * Cleanup
	 * ------------------------------------------------------------------
	 */

	/**
	 * Delete the received files of uploads abandoned for RETENTION_DAYS. The
	 * uploads stay as expired, and files used anywhere on the site are kept.
	 *
	 * @return int Expired uploads.
	 */
	public function expire_abandoned() {
		if ( ! MarketingRevisionUploadRepository::is_installed() ) {
			return 0;
		}
		$before  = gmdate( 'Y-m-d H:i:s', time() - self::RETENTION_DAYS * DAY_IN_SECONDS );
		$expired = 0;
		foreach ( $this->uploads->abandoned( $before, self::CLEANUP_LIMIT ) as $upload ) {
			$files  = $this->uploads->files( $upload['id'] );
			$result = Deliverables::transaction(
				function () use ( $upload, $files, $before ) {
					foreach ( $files as $file ) {
						if ( ! $this->uploads->lock_file( $upload['id'], $file['position'], $file['kind'] ) ) {
							return self::busy() ?? self::not_found();
						}
					}
					$current = $this->uploads->find( $upload['owner_type'], $upload['owner_id'], $upload['id'], true );
					if ( ! $current || MarketingRevisionUploadRepository::STATUS_PENDING !== $current['status'] || $current['updated_at'] >= $before ) {
						return array();
					}
					$ids = wp_list_pluck( $this->uploads->files( $upload['id'] ), 'attachment_id' );
					return $this->uploads->clear_attachments( $upload['id'] ) && $this->uploads->set_status( $upload['id'], MarketingRevisionUploadRepository::STATUS_EXPIRED )
						? array( 'ids' => $ids )
						: Deliverables::save_failed();
				}
			);
			if ( ! is_wp_error( $result ) && isset( $result['ids'] ) ) {
				++$expired;
				$this->discard( $result['ids'] );
			}
		}
		return $expired;
	}

	/**
	 * Remove a deleted destination's uploads, with the files of unfinished
	 * ones. Files of saved revisions stay in the Media Library.
	 *
	 * @param string $owner_type Owner type.
	 * @param int    $owner_id   Owner ID.
	 * @return bool
	 */
	public function delete_for_owner( $owner_type, $owner_id ) {
		if ( ! MarketingRevisionUploadRepository::is_installed() ) {
			return true;
		}
		$ids        = array();
		$unfinished = array();
		foreach ( $this->uploads->for_owner( $owner_type, $owner_id ) as $upload ) {
			$ids[] = $upload['id'];
			if ( MarketingRevisionUploadRepository::STATUS_COMPLETE !== $upload['status'] ) {
				$unfinished = array_merge( $unfinished, wp_list_pluck( $this->uploads->files( $upload['id'] ), 'attachment_id' ) );
			}
		}
		if ( ! $this->uploads->delete( $ids ) ) {
			return false;
		}
		$this->discard( $unfinished );
		return true;
	}

	/**
	 * Delete received files nothing uses.
	 *
	 * @param array $attachment_ids Attachment IDs, or nulls.
	 * @return void
	 */
	private function discard( array $attachment_ids ) {
		foreach ( array_unique( array_filter( $attachment_ids ) ) as $attachment_id ) {
			if ( 'attachment' === get_post_type( $attachment_id ) && ! $this->uploads->attachment_in_use( $attachment_id ) ) {
				wp_delete_attachment( $attachment_id, true );
			}
		}
	}

	/*
	 * ------------------------------------------------------------------
	 * Request and identity
	 * ------------------------------------------------------------------
	 */

	/**
	 * Check and normalize a start request.
	 *
	 * @param array $params Submitted fields.
	 * @return array|WP_Error `{ deliverable, alternative, format, number, files, hash, replace_unfinished }`.
	 */
	private function check_request( array $params ) {
		$errors      = array();
		$deliverable = self::check_reference( $params['deliverable'] ?? null );
		$alternative = self::check_reference( $params['alternative'] ?? null );
		foreach ( array(
			'deliverable' => $deliverable,
			'alternative' => $alternative,
		) as $field => $reference ) {
			if ( ! $reference ) {
				$errors[ $field ] = Deliverables::error( 'marketing_revision_' . $field . '_invalid', __( 'Send either the ID of an existing record, or a new UUID with a label.', 'fair-events-experimental' ) );
			}
		}

		$format = $params['format'] ?? '';
		if ( ! is_string( $format ) || '' === $format ) {
			$errors['format'] = Deliverables::error( 'marketing_deliverable_format_invalid', __( 'Name the format, such as “instagram-story”.', 'fair-events-experimental' ) );
		} else {
			$errors = array_merge( $errors, Deliverables::check_format( array( 'format' => $format ) ) );
		}

		$number = $params['revision_number'] ?? null;
		if ( ! is_int( $number ) || $number < 1 || $number > self::MAX_REVISION_NUMBER ) {
			$errors['revision_number'] = Deliverables::error( 'marketing_revision_number_invalid', __( 'Send the revision number as a whole number from 1.', 'fair-events-experimental' ) );
		}

		$files = self::check_frames( $params['frames'] ?? null );
		if ( is_wp_error( $files ) ) {
			$errors['frames'] = Deliverables::error( $files->get_error_code(), $files->get_error_message(), (array) $files->get_error_data() );
		}
		if ( $errors ) {
			return Deliverables::invalid( $errors );
		}

		return array(
			'deliverable'        => $deliverable,
			'alternative'        => $alternative,
			'format'             => $format,
			'number'             => $number,
			'files'              => $files,
			'hash'               => self::manifest_hash( $files ),
			'replace_unfinished' => true === ( $params['replace_unfinished'] ?? false ),
		);
	}

	/**
	 * Check a reference to an existing or new record.
	 *
	 * @param mixed $value `{ id }`, or `{ uuid, label }`.
	 * @return array|null `{ id, uuid, label }`, or null when invalid.
	 */
	private static function check_reference( $value ) {
		if ( ! is_array( $value ) ) {
			return null;
		}
		$id    = $value['id'] ?? null;
		$uuid  = $value['uuid'] ?? null;
		$label = $value['label'] ?? '';
		if ( ! is_string( $label ) || ( null === $id ) === ( null === $uuid ) ) {
			return null;
		}
		if ( null !== $id ? ( ! is_int( $id ) || $id < 1 ) : ! wp_is_uuid( $uuid ) ) {
			return null;
		}
		return array(
			'id'    => (int) $id,
			'uuid'  => null === $uuid ? '' : strtolower( $uuid ),
			'label' => $label,
		);
	}

	/**
	 * Check the ordered frames of a manifest.
	 *
	 * @param mixed $frames `[{ png: { filename, sha256, bytes }, svg }]`.
	 * @return array[]|WP_Error Files to store.
	 */
	private static function check_frames( $frames ) {
		if ( ! is_array( $frames ) || ! $frames || array_values( $frames ) !== $frames || count( $frames ) > Deliverables::MAX_FRAMES ) {
			return new WP_Error(
				'marketing_revision_frames_invalid',
				/* translators: %d: maximum number of frames */
				sprintf( __( 'Send 1 to %d frames as an ordered list.', 'fair-events-experimental' ), Deliverables::MAX_FRAMES )
			);
		}
		$limits = array(
			MarketingRevisionUploadRepository::KIND_PNG => ProductionAssets::max_upload_bytes(),
			MarketingRevisionUploadRepository::KIND_SVG => min( ProductionAssets::max_upload_bytes(), MarketingAssetSvg::MAX_BYTES ),
		);
		$files  = array();
		foreach ( $frames as $index => $frame ) {
			foreach ( $limits as $kind => $limit ) {
				$file = is_array( $frame ) ? ( $frame[ $kind ] ?? null ) : null;
				if ( null === $file && MarketingRevisionUploadRepository::KIND_SVG === $kind && is_array( $frame ) ) {
					continue;
				}
				$where = array(
					'position' => $index + 1,
					'kind'     => $kind,
				);
				if ( ! self::is_manifest_file( $file, $kind ) ) {
					return new WP_Error( 'marketing_revision_file_invalid', __( 'Each frame needs a PNG with its file name, SHA-256 and size, and can have an SVG source with the same details.', 'fair-events-experimental' ), $where );
				}
				if ( $file['bytes'] > $limit ) {
					return new WP_Error(
						'marketing_revision_file_too_large',
						sprintf(
							/* translators: 1: file name, 2: maximum file size, such as "10 MB" */
							__( '%1$s is too large. This site accepts files up to %2$s.', 'fair-events-experimental' ),
							$file['filename'],
							size_format( $limit )
						),
						$where
					);
				}
				$files[] = $where + array(
					'filename' => $file['filename'],
					'sha256'   => strtolower( $file['sha256'] ),
					'bytes'    => $file['bytes'],
				);
			}
		}
		return $files;
	}

	/**
	 * Whether a manifest entry names a file completely.
	 *
	 * @param mixed  $file Entry.
	 * @param string $kind `png` or `svg`.
	 * @return bool
	 */
	private static function is_manifest_file( $file, $kind ) {
		return is_array( $file )
			&& is_string( $file['filename'] ?? null )
			&& mb_strlen( $file['filename'] ) <= 191
			&& 1 === preg_match( '/^[^\/\\\\\p{Cc}]+\.' . $kind . '$/iu', $file['filename'] )
			&& is_string( $file['sha256'] ?? null )
			&& 1 === preg_match( '/^[0-9a-f]{64}$/iD', $file['sha256'] )
			&& is_int( $file['bytes'] ?? null )
			&& $file['bytes'] > 0;
	}

	/**
	 * Comparable form of a manifest: the content of every PNG and SVG in
	 * order. File names and labels don't count.
	 *
	 * @param array[] $files Files in order.
	 * @return string SHA-256.
	 */
	private static function manifest_hash( array $files ) {
		return hash(
			'sha256',
			(string) wp_json_encode(
				array_map(
					static function ( $file ) {
						return array( $file['position'], $file['kind'], $file['sha256'] );
					},
					$files
				)
			)
		);
	}

	/**
	 * Find the deliverable and alternative a request names, locking the
	 * deliverable. An unknown UUID is a new record. A record of another
	 * destination or deliverable is never found.
	 *
	 * @param Owner $owner       Owner.
	 * @param array $deliverable `{ id, uuid }`.
	 * @param array $alternative `{ id, uuid }`.
	 * @return array|WP_Error `{ deliverable, alternative }`, each a row or null when new.
	 */
	private function resolve( Owner $owner, array $deliverable, array $alternative ) {
		$id = $deliverable['id'];
		if ( ! $id ) {
			$id = $this->id_of_uuid( $owner, 'deliverable', $deliverable['uuid'] );
			if ( is_wp_error( $id ) ) {
				return $id;
			}
		}
		$row = null;
		if ( $id ) {
			$row = $this->workflow->find_deliverable( $id, true );
			if ( ! $row && ! $deliverable['id'] ) {
				return self::conflict( 'marketing_deliverable_deleted', __( 'The deliverable of this upload was deleted in WordPress. Choose another deliverable or create a new one.', 'fair-events-experimental' ) );
			}
			if ( ! $row || $row['owner_type'] !== $owner->type() || $row['owner_id'] !== $owner->id() ) {
				return Deliverables::not_found();
			}
			if ( MarketingWorkflowRepository::KIND_FRAMES !== $row['kind'] ) {
				return Deliverables::invalid( array( 'deliverable' => Deliverables::error( 'marketing_revision_kind_mismatch', __( 'This deliverable does not hold ordered frames. Choose one that does, or create a new one.', 'fair-events-experimental' ) ) ) );
			}
		}

		$alternative_id = $alternative['id'];
		if ( ! $alternative_id ) {
			foreach ( $this->uploads->find_by_uuid( 'alternative_uuid', $alternative['uuid'] ) as $upload ) {
				$same = ( $row && $upload['deliverable_id'] === $row['id'] )
					|| ( $deliverable['uuid'] && $upload['deliverable_uuid'] === $deliverable['uuid'] );
				if ( ! $same ) {
					return self::alternative_not_found();
				}
			}
			$alternative_id = $this->id_of_uuid( $owner, 'alternative', $alternative['uuid'] );
			if ( is_wp_error( $alternative_id ) ) {
				return $alternative_id;
			}
		}
		$found = null;
		if ( $alternative_id ) {
			$matches = $row ? wp_list_filter( $this->workflow->alternatives_for( array( $row['id'] ) ), array( 'id' => $alternative_id ) ) : array();
			$found   = $matches ? reset( $matches ) : null;
			if ( ! $found ) {
				return self::alternative_not_found();
			}
		}

		return array(
			'deliverable' => $row,
			'alternative' => $found,
		);
	}

	/**
	 * The record a client's UUID became, 0 while it is new.
	 *
	 * @param Owner  $owner Owner.
	 * @param string $name  `deliverable` or `alternative`.
	 * @param string $uuid  UUID.
	 * @return int|WP_Error Not found when another destination uses the UUID.
	 */
	private function id_of_uuid( Owner $owner, $name, $uuid ) {
		$id = 0;
		foreach ( $this->uploads->find_by_uuid( $name . '_uuid', $uuid ) as $upload ) {
			if ( $upload['owner_type'] !== $owner->type() || $upload['owner_id'] !== $owner->id() ) {
				return 'deliverable' === $name ? Deliverables::not_found() : self::alternative_not_found();
			}
			$id = $id ? $id : (int) $upload[ $name . '_id' ];
		}
		return $id;
	}

	/**
	 * How an upload names its deliverable or alternative.
	 *
	 * @param array  $upload Upload.
	 * @param string $name   `deliverable` or `alternative`.
	 * @return array `{ id, uuid }`.
	 */
	private static function reference( array $upload, $name ) {
		$uuid = (string) $upload[ $name . '_uuid' ];
		return array(
			'id'   => '' === $uuid ? (int) $upload[ $name . '_id' ] : 0,
			'uuid' => $uuid,
		);
	}

	/**
	 * Whether an existing alternative already has a revision number.
	 *
	 * @param array $target Result of resolve().
	 * @param int   $number Revision number.
	 * @return bool
	 */
	private function number_taken( array $target, $number ) {
		return $target['alternative'] && in_array( $number, wp_list_pluck( $this->workflow->revisions_for( array( $target['alternative']['id'] ) ), 'revision_number' ), true );
	}

	/**
	 * Take over the received files a replacement manifest still needs.
	 *
	 * @param int     $upload_id Replaced upload.
	 * @param array[] $files     Files of the new manifest.
	 * @param int[]   $unused    Receives the other attachments.
	 * @return array[] Files, with `attachment_id` where one was taken over.
	 */
	private function reuse_files( $upload_id, array $files, array &$unused ) {
		$received = array();
		foreach ( $this->uploads->files( $upload_id ) as $file ) {
			if ( self::file_available( $file ) ) {
				$received[ $file['kind'] . $file['sha256'] ] = $file['attachment_id'];
			}
			$unused[] = $file['attachment_id'];
		}
		foreach ( $files as &$file ) {
			$file['attachment_id'] = $received[ $file['kind'] . $file['sha256'] ] ?? null;
		}
		unset( $file );
		$unused = array_diff( array_filter( $unused ), wp_list_pluck( $files, 'attachment_id' ) );
		return $files;
	}

	/*
	 * ------------------------------------------------------------------
	 * Responses
	 * ------------------------------------------------------------------
	 */

	/**
	 * Shape an upload.
	 *
	 * @param array $upload Upload.
	 * @return array
	 */
	private function shape( array $upload ) {
		$complete = MarketingRevisionUploadRepository::STATUS_COMPLETE === $upload['status'];
		$frames   = array();
		$missing  = 0;
		foreach ( $this->uploads->files( $upload['id'] ) as $file ) {
			$uploaded = $complete || self::file_available( $file );
			$missing += $uploaded ? 0 : 1;

			$frames[ $file['position'] ]                  = $frames[ $file['position'] ] ?? array(
				'position' => $file['position'],
				'png'      => null,
				'svg'      => null,
			);
			$frames[ $file['position'] ][ $file['kind'] ] = array(
				'filename'      => $file['filename'],
				'sha256'        => $file['sha256'],
				'bytes'         => $file['bytes'],
				'status'        => $uploaded ? 'uploaded' : 'pending',
				'attachment_id' => $uploaded ? $file['attachment_id'] : null,
			);
		}

		return array(
			'id'            => $upload['id'],
			'contract'      => self::CONTRACT,
			'status'        => $upload['status'],
			'destination'   => array(
				'type' => $upload['owner_type'],
				'id'   => $upload['owner_id'],
			),
			'deliverable'   => array(
				'id'     => $upload['deliverable_id'],
				'uuid'   => $upload['deliverable_uuid'],
				'label'  => $upload['deliverable_label'],
				'format' => $upload['format'],
			),
			'alternative'   => array(
				'id'    => $upload['alternative_id'],
				'uuid'  => $upload['alternative_uuid'],
				'label' => $upload['alternative_label'],
			),
			'revision'      => array(
				'id'     => $upload['revision_id'],
				'number' => $upload['revision_number'],
			),
			'frames'        => array_values( $frames ),
			'missing_files' => $missing,
			'created_at'    => self::utc( $upload['created_at'] ),
			'completed_at'  => $upload['completed_at'] ? self::utc( $upload['completed_at'] ) : null,
			'expires_at'    => $complete ? null : gmdate( 'Y-m-d\TH:i:s\Z', strtotime( $upload['updated_at'] . ' UTC' ) + self::RETENTION_DAYS * DAY_IN_SECONDS ),
		);
	}

	/**
	 * A destination in a response.
	 *
	 * @param Owner $owner Owner.
	 * @return array
	 */
	private static function destination( Owner $owner ) {
		return array(
			'type' => $owner->type(),
			'id'   => $owner->id(),
		);
	}

	/**
	 * Whether a file arrived and is still in the Media Library.
	 *
	 * @param array $file File row.
	 * @return bool
	 */
	private static function file_available( array $file ) {
		if ( ! $file['attachment_id'] ) {
			return false;
		}
		$described = MarketingRevisionUploadRepository::KIND_SVG === $file['kind']
			? MarketingAssetSvg::describe( $file['attachment_id'] )
			: MarketingAssets::describe_attachment( $file['attachment_id'] );
		return (bool) $described['available'];
	}

	/**
	 * Lock the destination.
	 *
	 * @param Owner $owner Owner.
	 * @return true|WP_Error
	 */
	private function lock_owner( Owner $owner ) {
		if ( $this->uploads->lock_destination( $owner->type(), $owner->id() ) ) {
			return true;
		}
		return self::busy() ?? new WP_Error(
			'marketing_destination_not_found',
			__( 'The destination of this upload no longer exists.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * UTC ISO 8601 from a MySQL UTC datetime.
	 *
	 * @param string $value MySQL datetime.
	 * @return string
	 */
	private static function utc( $value ) {
		return gmdate( 'Y-m-d\TH:i:s\Z', (int) strtotime( $value . ' UTC' ) );
	}

	/**
	 * Error when the last lock could not be taken because another request
	 * held it, null when the row is simply not there.
	 *
	 * @return WP_Error|null
	 */
	private static function busy() {
		global $wpdb;

		return '' === (string) $wpdb->last_error ? null : new WP_Error(
			'marketing_revision_upload_busy',
			__( 'Another request is working on this upload. Try again in a moment.', 'fair-events-experimental' ),
			array( 'status' => 503 )
		);
	}

	/**
	 * A 409 error.
	 *
	 * @param string $code    Code.
	 * @param string $message Message.
	 * @return WP_Error
	 */
	private static function conflict( $code, $message ) {
		return new WP_Error( $code, $message, array( 'status' => 409 ) );
	}

	/**
	 * Error for a number saved in WordPress without this contract.
	 *
	 * @return WP_Error
	 */
	private static function number_conflict() {
		return self::conflict( 'marketing_revision_exists', __( 'This alternative already has a revision with this number, saved in WordPress. Upload the files as a new revision.', 'fair-events-experimental' ) );
	}

	/**
	 * Error for an existing deliverable of another format.
	 *
	 * @param array|null $deliverable Deliverable row.
	 * @param string     $format      Uploaded format.
	 * @return WP_Error|null
	 */
	private static function format_mismatch( $deliverable, $format ) {
		return $deliverable && '' !== $deliverable['format'] && $deliverable['format'] !== $format
			? Deliverables::invalid( array( 'format' => Deliverables::error( 'marketing_revision_format_mismatch', __( 'This deliverable has another format. Choose one of the same format, or create a new one.', 'fair-events-experimental' ) ) ) )
			: null;
	}

	/**
	 * Error for an upload that is not the destination's.
	 *
	 * @return WP_Error
	 */
	private static function not_found() {
		return new WP_Error(
			'marketing_revision_upload_not_found',
			__( 'This upload does not exist here. Start the upload again.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Error for a file that is not in the manifest.
	 *
	 * @return WP_Error
	 */
	private static function file_not_found() {
		return new WP_Error(
			'marketing_revision_file_not_found',
			__( 'This upload has no such file. Start the upload again.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Error for an upload whose files were removed.
	 *
	 * @return WP_Error
	 */
	private static function expired() {
		return self::conflict( 'marketing_revision_upload_expired', __( 'This upload was abandoned and its files were removed. Start it again.', 'fair-events-experimental' ) );
	}

	/**
	 * Error for an alternative that is not the deliverable's.
	 *
	 * @return WP_Error
	 */
	private static function alternative_not_found() {
		return new WP_Error(
			'marketing_alternative_not_found',
			__( 'This alternative does not belong to this deliverable. Reload the page to see the current list.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}
}
