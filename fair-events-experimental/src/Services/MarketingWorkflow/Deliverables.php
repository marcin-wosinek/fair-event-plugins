<?php
/**
 * Marketing workflow: deliverables, alternatives, revisions and
 * publication.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services\MarketingWorkflow;

use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Models\TeamMemberRepository;
use FairEventsExperimental\Services\MarketingAssetHtml;
use FairEventsExperimental\Services\MarketingAssets;
use FairEventsExperimental\Services\MarketingAssetSvg;
use FairEventsExperimental\Services\MarketingPublications;
use FairEventsExperimental\Services\ProductionAssets;
use WP_Error;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Organizer operations of the two-phase marketing workflow (#2733).
 *
 * **Production** holds deliverables with their alternatives and numbered
 * revisions. A revision's media never change: saving other files, or the
 * same files in another order, makes the next revision. **Ready to
 * publish** holds one active publication per deliverable: the revision an
 * organizer approved, with its text and usage days, who approved it and
 * when. A publication keeps pointing at its revision when newer revisions
 * are saved, until an organizer publishes again.
 *
 * A deliverable counts in Production while it has no publication, or has a
 * revision saved after its publication resolved the revisions then under
 * consideration; and in Ready to publish while it has a publication. One
 * deliverable can be in both.
 *
 * Callers check the organizer's permission on the owner first.
 */
class Deliverables {

	/**
	 * Most frames in one revision, and most stills with one video.
	 */
	public const MAX_FRAMES = 30;

	/**
	 * Longest `format`.
	 */
	public const MAX_FORMAT_LENGTH = 64;

	/**
	 * Storage.
	 *
	 * @var MarketingWorkflowRepository
	 */
	private $repository;

	/**
	 * Constructor.
	 *
	 * @param MarketingWorkflowRepository|null $repository Storage.
	 */
	public function __construct( $repository = null ) {
		$this->repository = $repository ? $repository : new MarketingWorkflowRepository();
	}

	/**
	 * Every deliverable of an owner, with the owner's per-phase counts.
	 *
	 * @param Owner $owner Owner.
	 * @return array `{ items, counts: { production, ready_to_publish }, unpublished, recording }`; `unpublished` counts the
	 *               ready items without a publication record of their approved version (#2746).
	 */
	public function view( Owner $owner ) {
		$rows   = $this->repository->deliverables_for_owner( $owner->type(), $owner->id() );
		$counts = $this->repository->phase_counts( $owner->type(), $owner->id() );

		return array(
			'items'       => $this->shape_all( $rows ),
			'counts'      => array(
				'production'       => $counts[ $owner->id() ]['production'] ?? 0,
				'ready_to_publish' => $counts[ $owner->id() ]['ready'] ?? 0,
			),
			'unpublished' => $counts[ $owner->id() ]['unpublished'] ?? 0,
			'recording'   => MarketingPublications::defaults(),
		);
	}

	/**
	 * One deliverable of an owner.
	 *
	 * @param Owner $owner          Owner.
	 * @param int   $deliverable_id Deliverable ID.
	 * @return array|WP_Error
	 */
	public function get( Owner $owner, $deliverable_id ) {
		$row = $this->owned( $owner, $deliverable_id );
		if ( is_wp_error( $row ) ) {
			return $row;
		}
		$shaped = $this->shape_all( array( $row ), true );
		return $shaped[0];
	}

	/**
	 * Create a deliverable with its first alternative and revision 1.
	 *
	 * @param Owner $owner   Owner.
	 * @param array $params  `kind`, `label`, optional `format`, `alternative_label`, `media`, `text`, `text_format`.
	 * @param int   $user_id Organizer.
	 * @return array|WP_Error The deliverable.
	 */
	public function create( Owner $owner, array $params, $user_id ) {
		$errors = array();
		$kind   = $params['kind'] ?? null;
		if ( ! in_array( $kind, MarketingWorkflowRepository::KINDS, true ) ) {
			$errors['kind'] = self::error( 'marketing_deliverable_kind_invalid', __( 'Choose a single image, ordered frames or a video.', 'fair-events-experimental' ) );
		}
		$errors = array_merge( $errors, self::check_label( $params, true ), self::check_format( $params ) );
		$text   = self::check_text( $params );
		if ( is_wp_error( $text ) ) {
			return $text;
		}
		$media = $errors ? array() : $this->check_media( (string) $kind, $params['media'] ?? null );
		if ( is_wp_error( $media ) ) {
			return $media;
		}
		if ( $errors ) {
			return self::invalid( $errors );
		}
		$content = self::check_content( (string) $kind, $media, $text );
		if ( is_wp_error( $content ) ) {
			return $content;
		}

		$id = $this->transaction(
			function () use ( $owner, $params, $kind, $media, $text, $user_id ) {
				$deliverable_id = $this->repository->insert_deliverable(
					array(
						'owner_type' => $owner->type(),
						'owner_id'   => $owner->id(),
						'kind'       => $kind,
						'label'      => $params['label'],
						'format'     => (string) ( $params['format'] ?? '' ),
						'created_by' => (int) $user_id,
					)
				);
				if ( ! $deliverable_id ) {
					return self::save_failed();
				}
				$alternative_id = $this->repository->insert_alternative( $deliverable_id, self::alternative_label( $params ), $user_id );
				if ( ! $alternative_id || ! $this->insert_revision( $alternative_id, $text, $media, $user_id ) ) {
					return self::save_failed();
				}
				return $deliverable_id;
			}
		);

		return is_wp_error( $id ) ? $id : $this->get( $owner, $id );
	}

	/**
	 * Rename a deliverable, change its format, or link team members and a
	 * schedule item. New member links need the confirmed public-name
	 * disclosure (`publish_member_names`), as on marketing assets. A
	 * deliverable mirrored from a marketing asset saves its name and links
	 * on that asset, so the Event Content Studio API reads the same.
	 *
	 * @param Owner $owner          Owner.
	 * @param int   $deliverable_id Deliverable ID.
	 * @param array $params         `label`, `format`, `member_ids`, `publish_member_names`, `schedule_item_id`.
	 * @return array|WP_Error
	 */
	public function update( Owner $owner, $deliverable_id, array $params ) {
		$row = $this->owned( $owner, $deliverable_id );
		if ( is_wp_error( $row ) ) {
			return $row;
		}
		$errors  = array_merge( self::check_label( $params, false ), self::check_format( $params ), self::check_links_shape( $params ) );
		$linking = (bool) array_intersect_key( $params, array_flip( array( 'member_ids', 'schedule_item_id', 'publish_member_names' ) ) );
		if ( $linking && ! $owner instanceof EventDateOwner ) {
			$errors['member_ids'] = self::error( 'marketing_deliverable_links_unavailable', __( 'Team members and schedule items can only be linked on an event date.', 'fair-events-experimental' ) );
		}
		if ( $errors ) {
			return self::invalid( $errors );
		}

		if ( MarketingWorkflowRepository::LEGACY_MARKETING === $row['legacy_source'] ) {
			$result = $this->update_legacy_marketing( $owner, $row, $params );
		} else {
			$result = $this->transaction(
				function () use ( $owner, $row, $params, $linking ) {
					return $this->update_native( $owner, $row, $params, $linking );
				}
			);
		}

		return is_wp_error( $result ) ? $result : $this->get( $owner, $row['id'] );
	}

	/**
	 * Save a mirrored marketing asset's name and links where it is stored;
	 * the mirror copies them back. Its format stays on the deliverable.
	 *
	 * @param Owner $owner  Event date owner.
	 * @param array $row    Deliverable row.
	 * @param array $params Checked fields.
	 * @return true|WP_Error
	 */
	private function update_legacy_marketing( Owner $owner, array $row, array $params ) {
		$legacy = array_intersect_key( $params, array_flip( array( 'label', 'member_ids', 'publish_member_names', 'schedule_item_id' ) ) );
		if ( $legacy ) {
			$saved = ( new MarketingAssets() )->update_asset( $owner->event_date(), (int) $row['legacy_id'], $legacy );
			if ( is_wp_error( $saved ) ) {
				return $saved;
			}
		}
		if ( array_key_exists( 'format', $params ) && ! $this->repository->update_deliverable( $row['id'], array( 'format' => (string) $params['format'] ) ) ) {
			return self::save_failed();
		}
		return true;
	}

	/**
	 * Save a deliverable's name, format and links, inside a transaction.
	 *
	 * @param Owner $owner   Owner.
	 * @param array $row     Deliverable row.
	 * @param array $params  Checked fields.
	 * @param bool  $linking Whether links were sent.
	 * @return true|WP_Error
	 */
	private function update_native( Owner $owner, array $row, array $params, $linking ) {
		$locked = $this->repository->find_deliverable( $row['id'], true );
		if ( ! $locked ) {
			return self::not_found();
		}
		$changes = array_intersect_key( $params, array_flip( array( 'label', 'format' ) ) );

		$links = null;
		if ( $linking ) {
			$disclosures = $this->repository->members_for( array( $row['id'] ) )[ $row['id'] ] ?? array();
			$stored      = array(
				'member_ids'       => array_map( 'intval', array_keys( $disclosures ) ),
				'disclosures'      => $disclosures,
				'schedule_item_id' => $locked['schedule_item_id'],
			);
			$fields      = array(
				'member_ids'       => array_key_exists( 'member_ids', $params ) ? array_values( array_unique( array_map( 'intval', $params['member_ids'] ) ) ) : $stored['member_ids'],
				'schedule_item_id' => array_key_exists( 'schedule_item_id', $params ) ? ( $params['schedule_item_id'] ? (int) $params['schedule_item_id'] : null ) : $stored['schedule_item_id'],
			);
			$checked     = ( new MarketingAssets() )->check_links( $owner->event_date(), $fields, $params, $stored );
			if ( is_wp_error( $checked ) ) {
				return $checked;
			}
			if ( $checked['errors'] ) {
				return self::invalid( $checked['errors'] );
			}
			$links                       = $checked['links'];
			$changes['schedule_item_id'] = $checked['final']['schedule_item_id'];
		}

		if ( $changes && ! $this->repository->update_deliverable( $row['id'], $changes ) ) {
			return self::save_failed();
		}
		if ( null !== $links && ! $this->repository->replace_members( $row['id'], $links ) ) {
			return self::save_failed();
		}
		return true;
	}

	/**
	 * Add an alternative design with its revision 1.
	 *
	 * @param Owner $owner          Owner.
	 * @param int   $deliverable_id Deliverable ID.
	 * @param array $params         Optional `label`, `media`, `text`, `text_format`.
	 * @param int   $user_id        Organizer.
	 * @return array|WP_Error The deliverable.
	 */
	public function add_alternative( Owner $owner, $deliverable_id, array $params, $user_id ) {
		$row = $this->owned( $owner, $deliverable_id );
		if ( is_wp_error( $row ) ) {
			return $row;
		}
		$text = self::check_text( $params );
		if ( is_wp_error( $text ) ) {
			return $text;
		}
		$media = $this->check_media( $row['kind'], $params['media'] ?? null );
		if ( is_wp_error( $media ) ) {
			return $media;
		}
		$content = self::check_content( $row['kind'], $media, $text );
		if ( is_wp_error( $content ) ) {
			return $content;
		}

		$result = $this->transaction(
			function () use ( $row, $params, $text, $media, $user_id ) {
				if ( ! $this->repository->find_deliverable( $row['id'], true ) ) {
					return self::not_found();
				}
				$alternative_id = $this->repository->insert_alternative( $row['id'], self::alternative_label( $params ), $user_id );
				if ( ! $alternative_id || ! $this->insert_revision( $alternative_id, $text, $media, $user_id ) ) {
					return self::save_failed();
				}
				return $row['id'];
			}
		);

		return is_wp_error( $result ) ? $result : $this->get( $owner, $row['id'] );
	}

	/**
	 * Save the next revision of an alternative: new media, the same media in
	 * another order, or new text. Earlier revisions and their feedback stay.
	 *
	 * @param Owner $owner          Owner.
	 * @param int   $deliverable_id Deliverable ID.
	 * @param int   $alternative_id Alternative ID.
	 * @param array $params         `media`, optional `text`, `text_format`.
	 * @param int   $user_id        Organizer.
	 * @return array|WP_Error The deliverable.
	 */
	public function add_revision( Owner $owner, $deliverable_id, $alternative_id, array $params, $user_id ) {
		$row = $this->owned( $owner, $deliverable_id );
		if ( is_wp_error( $row ) ) {
			return $row;
		}
		$alternative_ids = wp_list_pluck( $this->repository->alternatives_for( array( $row['id'] ) ), 'id' );
		if ( ! in_array( (int) $alternative_id, $alternative_ids, true ) ) {
			return new WP_Error(
				'marketing_alternative_not_found',
				__( 'This alternative does not belong to this deliverable. Reload the page to see the current list.', 'fair-events-experimental' ),
				array( 'status' => 404 )
			);
		}
		$text = self::check_text( $params );
		if ( is_wp_error( $text ) ) {
			return $text;
		}
		$media = $this->check_media( $row['kind'], $params['media'] ?? null );
		if ( is_wp_error( $media ) ) {
			return $media;
		}
		$content = self::check_content( $row['kind'], $media, $text );
		if ( is_wp_error( $content ) ) {
			return $content;
		}

		$result = $this->transaction(
			function () use ( $row, $alternative_id, $text, $media, $user_id ) {
				// The deliverable's row lock serializes revision numbers and
				// keeps the "unchanged" check consistent.
				if ( ! $this->repository->find_deliverable( $row['id'], true ) ) {
					return self::not_found();
				}
				$revisions = $this->repository->revisions_for( array( (int) $alternative_id ) );
				$latest    = $revisions ? end( $revisions ) : null;
				if ( $latest && self::media_key( $latest['media'] ) === self::media_key( $media ) && $latest['text'] === $text['text'] && $latest['text_format'] === $text['text_format'] ) {
					return self::invalid(
						array(
							'media' => self::error( 'marketing_revision_unchanged', __( 'This revision has the same files, order and text as the current one. Change something before saving a new revision.', 'fair-events-experimental' ) ),
						)
					);
				}
				return $this->insert_revision( (int) $alternative_id, $text, $media, $user_id ) ? true : self::save_failed();
			}
		);

		return is_wp_error( $result ) ? $result : $this->get( $owner, $row['id'] );
	}

	/**
	 * Save a revision received through the versioned upload contract (#2691),
	 * with the number the client gave it, creating its deliverable and
	 * alternative when they are new. The caller runs it inside a transaction
	 * ({@see RevisionUploads::complete()}); an error must roll back.
	 *
	 * @param Owner   $owner       Owner.
	 * @param array   $target      `deliverable` and `alternative` rows or null, their `deliverable_label`, `alternative_label`, `format`, and the `number`.
	 * @param array[] $attachments `{ attachment_id, source_attachment_id }` in frame order.
	 * @param int     $user_id     Organizer.
	 * @return array|WP_Error `{ deliverable_id, alternative_id, revision_id }`.
	 */
	public function save_uploaded_revision( Owner $owner, array $target, array $attachments, $user_id ) {
		$media = $this->check_media(
			MarketingWorkflowRepository::KIND_FRAMES,
			array_map(
				static function ( $item ) {
					return array( 'role' => MarketingWorkflowRepository::ROLE_FRAME ) + $item;
				},
				$attachments
			)
		);
		if ( is_wp_error( $media ) ) {
			return $media;
		}

		$deliverable_id = $target['deliverable']['id'] ?? 0;
		if ( ! $deliverable_id ) {
			$deliverable_id = $this->repository->insert_deliverable(
				array(
					'owner_type' => $owner->type(),
					'owner_id'   => $owner->id(),
					'kind'       => MarketingWorkflowRepository::KIND_FRAMES,
					'label'      => $target['deliverable_label'],
					'format'     => $target['format'],
					'created_by' => (int) $user_id,
				)
			);
		} elseif ( '' === $target['deliverable']['format'] && ! $this->repository->update_deliverable( $deliverable_id, array( 'format' => $target['format'] ) ) ) {
			return self::save_failed();
		}
		if ( ! $deliverable_id ) {
			return self::save_failed();
		}

		$alternative_id = $target['alternative']['id'] ?? $this->repository->insert_alternative( $deliverable_id, $target['alternative_label'], $user_id );
		if ( ! $alternative_id ) {
			return self::save_failed();
		}

		$revision_id = $this->repository->insert_revision(
			$alternative_id,
			array(
				'number'     => (int) $target['number'],
				'origin'     => MarketingWorkflowRepository::ORIGIN_NATIVE,
				'created_by' => (int) $user_id,
			),
			$media
		);
		return $revision_id ? array(
			'deliverable_id' => $deliverable_id,
			'alternative_id' => $alternative_id,
			'revision_id'    => $revision_id,
		) : self::save_failed();
	}

	/**
	 * Approve one revision for publication, with its text and usage days.
	 * Replaces the active publication, if any, recording a new approval;
	 * the earlier one stays in the history. Reviewer verdicts never gate it.
	 *
	 * @param Owner $owner          Owner.
	 * @param int   $deliverable_id Deliverable ID.
	 * @param array $params         `revision_id`, optional `text` (default: the revision's), `text_format`, `use_from`, `use_to`.
	 * @param int   $user_id        Approving organizer.
	 * @return array|WP_Error The deliverable.
	 */
	public function publish( Owner $owner, $deliverable_id, array $params, $user_id ) {
		$row = $this->owned( $owner, $deliverable_id );
		if ( is_wp_error( $row ) ) {
			return $row;
		}

		$revision = is_numeric( $params['revision_id'] ?? null ) ? $this->repository->find_revision( (int) $params['revision_id'] ) : null;
		if ( ! $revision || $revision['deliverable_id'] !== $row['id'] ) {
			return self::invalid( array( 'revision_id' => self::error( 'marketing_publication_revision_invalid', __( 'Choose a revision of this deliverable.', 'fair-events-experimental' ) ) ) );
		}

		if ( ! array_key_exists( 'text', $params ) ) {
			$params['text'] = $revision['text'];
			if ( ! array_key_exists( 'text_format', $params ) ) {
				$params['text_format'] = $revision['text_format'];
			}
		}
		$text = self::check_text( $params );
		if ( is_wp_error( $text ) ) {
			return $text;
		}

		$errors = array();
		$days   = array();
		foreach ( array( 'use_from', 'use_to' ) as $field ) {
			$value = $params[ $field ] ?? null;
			if ( null === $value || '' === $value ) {
				$days[ $field ] = null;
			} elseif ( is_string( $value ) && preg_match( '/^(\d{4})-(\d{2})-(\d{2})$/', $value, $m ) && checkdate( (int) $m[2], (int) $m[3], (int) $m[1] ) && (int) $m[1] >= 1000 ) {
				$days[ $field ] = $value;
			} else {
				$errors[ $field ] = self::error( 'marketing_publication_' . $field . '_invalid', __( 'Enter a real date in YYYY-MM-DD format, or leave it blank.', 'fair-events-experimental' ) );
			}
		}
		if ( ! $errors && $days['use_from'] && $days['use_to'] && $days['use_to'] < $days['use_from'] ) {
			$errors['use_to'] = self::error( 'marketing_publication_use_to_before_use_from', __( 'The last day cannot be before the first day.', 'fair-events-experimental' ) );
		}

		$has_media = false;
		foreach ( $revision['media'] as $item ) {
			$has_media = $has_media || ( $item['attachment_id'] && self::describe_media( $item )['available'] );
		}
		$readable = 'html' === $text['text_format'] ? MarketingAssetHtml::has_readable_content( $text['text'] ) : MarketingAssets::has_meaningful_text( $text['text'] );
		if ( ! $has_media && ! $readable ) {
			$errors['content'] = self::error( 'marketing_publication_content_required', __( 'Add text, or choose a revision whose files are still in the Media Library.', 'fair-events-experimental' ) );
		}
		if ( $errors ) {
			return self::invalid( $errors );
		}

		$result = $this->transaction(
			function () use ( $row, $revision, $text, $days, $user_id ) {
				if ( ! $this->repository->find_deliverable( $row['id'], true ) ) {
					return self::not_found();
				}
				$id = $this->repository->publish(
					$row['id'],
					array(
						'revision_id'          => $revision['id'],
						'text'                 => $text['text'],
						'text_format'          => $text['text_format'],
						'use_from'             => $days['use_from'],
						'use_to'               => $days['use_to'],
						'resolved_revision_id' => $this->repository->max_revision_id( $row['id'] ),
						'approved_by'          => (int) $user_id,
						'approved_at'          => current_time( 'mysql', true ),
					)
				);
				return $id ? true : self::save_failed();
			}
		);

		return is_wp_error( $result ) ? $result : $this->get( $owner, $row['id'] );
	}

	/**
	 * Replace the files of the active publication (#2808): saves them as the
	 * next revision of the approved alternative and approves that revision,
	 * keeping the published text and usage days. Earlier revisions,
	 * approvals and feedback stay as they were. The same files in the same
	 * order change nothing.
	 *
	 * @param Owner $owner          Owner.
	 * @param int   $deliverable_id Deliverable ID.
	 * @param array $params         `publication_id` (the active publication the edit started from), `media`.
	 * @param int   $user_id        Approving organizer.
	 * @return array|WP_Error The deliverable.
	 */
	public function replace_publication_media( Owner $owner, $deliverable_id, array $params, $user_id ) {
		$row = $this->owned( $owner, $deliverable_id );
		if ( is_wp_error( $row ) ) {
			return $row;
		}
		$publication_id = $params['publication_id'] ?? null;
		if ( ! is_numeric( $publication_id ) || (int) $publication_id < 1 ) {
			return self::invalid( array( 'publication_id' => self::error( 'marketing_publication_id_invalid', __( 'Send the ID of the Ready to publish item being edited.', 'fair-events-experimental' ) ) ) );
		}
		$media = $this->check_media( $row['kind'], $params['media'] ?? null );
		if ( is_wp_error( $media ) ) {
			return $media;
		}

		$result = $this->transaction(
			function () use ( $row, $publication_id, $media, $user_id ) {
				// The row lock keeps the active publication as checked here
				// until the new one replaces it.
				if ( ! $this->repository->find_deliverable( $row['id'], true ) ) {
					return self::not_found();
				}
				$active = $this->repository->active_publications_for( array( $row['id'] ) )[ $row['id'] ] ?? null;
				$source = $active ? $this->repository->find_revision( $active['revision_id'] ) : null;
				if ( ! $source || $active['id'] !== (int) $publication_id ) {
					return self::publication_changed();
				}
				if ( self::media_key( $source['media'] ) === self::media_key( $media ) ) {
					return true;
				}
				$text    = array(
					'text'        => $active['text'],
					'text_format' => $active['text_format'],
				);
				$content = self::check_content( $row['kind'], $media, $text );
				if ( is_wp_error( $content ) ) {
					return $content;
				}

				$revision_id = $this->insert_revision( $source['alternative_id'], $text, $media, $user_id );
				if ( ! $revision_id ) {
					return self::save_failed();
				}
				$id = $this->repository->publish(
					$row['id'],
					array(
						'revision_id'          => $revision_id,
						'text'                 => $active['text'],
						'text_format'          => $active['text_format'],
						'use_from'             => $active['use_from'],
						'use_to'               => $active['use_to'],
						'resolved_revision_id' => $this->repository->max_revision_id( $row['id'] ),
						'approved_by'          => (int) $user_id,
						'approved_at'          => current_time( 'mysql', true ),
					)
				);
				return $id ? true : self::save_failed();
			}
		);

		return is_wp_error( $result ) ? $result : $this->get( $owner, $row['id'] );
	}

	/**
	 * Delete a deliverable that is not published, with its alternatives,
	 * revisions and feedback. A published deliverable keeps its source and
	 * review history; a mirrored legacy asset is removed where it was made.
	 *
	 * @param Owner $owner          Owner.
	 * @param int   $deliverable_id Deliverable ID.
	 * @return array|WP_Error The deliverable as it was.
	 */
	public function delete( Owner $owner, $deliverable_id ) {
		$previous = $this->get( $owner, $deliverable_id );
		if ( is_wp_error( $previous ) ) {
			return $previous;
		}
		// Imported occasion assets (#2745) are workflow rows like native ones.
		if ( $previous['legacy'] && MarketingWorkflowRepository::LEGACY_OCCASION !== $previous['legacy']['source'] ) {
			return $this->delete_legacy( $owner, $previous );
		}

		$result = $this->transaction(
			function () use ( $previous ) {
				if ( ! $this->repository->find_deliverable( $previous['id'], true ) ) {
					return self::not_found();
				}
				if ( $this->repository->active_publications_for( array( $previous['id'] ) ) ) {
					return self::published_conflict();
				}
				return $this->repository->delete_deliverables( array( $previous['id'] ) ) ? true : self::save_failed();
			}
		);

		return is_wp_error( $result ) ? $result : $previous;
	}

	/**
	 * Delete a deliverable mirrored from a legacy marketing or production
	 * asset by deleting that asset where it is stored, so the Event Content
	 * Studio API and the review requests see the same list. The mirror then
	 * removes the deliverable. A published one is kept like a native one.
	 *
	 * @param Owner $owner    Owner.
	 * @param array $previous The shaped deliverable.
	 * @return array|WP_Error The deliverable as it was.
	 */
	private function delete_legacy( Owner $owner, array $previous ) {
		if ( $previous['publication'] ) {
			return self::published_conflict();
		}
		if ( ! $owner instanceof EventDateOwner ) {
			return self::not_found();
		}

		$service = MarketingWorkflowRepository::LEGACY_PRODUCTION === $previous['legacy']['source']
			? new ProductionAssets()
			: new MarketingAssets();
		$result  = $service->delete_asset( $owner->event_date(), (int) $previous['legacy']['id'] );

		return is_wp_error( $result ) ? $result : $previous;
	}

	/*
	 * ------------------------------------------------------------------
	 * Validation
	 * ------------------------------------------------------------------
	 */

	/**
	 * Check submitted media against a deliverable kind: at most one image
	 * (with an optional SVG source), 1 to 30 ordered frames, or one video with up to
	 * 30 ordered stills. Every file must be usable and readable by the user.
	 *
	 * @param string $kind  Deliverable kind.
	 * @param mixed  $media `[{ role, attachment_id, source_attachment_id }]` in order.
	 * @return array[]|WP_Error Media to store.
	 */
	private function check_media( $kind, $media ) {
		$roles = array(
			MarketingWorkflowRepository::KIND_IMAGE  => array( MarketingWorkflowRepository::ROLE_IMAGE ),
			MarketingWorkflowRepository::KIND_FRAMES => array( MarketingWorkflowRepository::ROLE_FRAME ),
			MarketingWorkflowRepository::KIND_VIDEO  => array( MarketingWorkflowRepository::ROLE_VIDEO, MarketingWorkflowRepository::ROLE_STILL ),
		);
		if ( ! is_array( $media ) || array_values( $media ) !== $media ) {
			return self::invalid( array( 'media' => self::error( 'marketing_media_invalid', __( 'Send the files as an ordered list.', 'fair-events-experimental' ) ) ) );
		}

		$out    = array();
		$counts = array();
		foreach ( $media as $index => $item ) {
			$role = is_array( $item ) ? ( $item['role'] ?? null ) : null;
			if ( ! in_array( $role, $roles[ $kind ], true ) ) {
				return self::invalid( array( 'media' => self::error( 'marketing_media_role_invalid', __( 'One of the files does not fit this kind of deliverable.', 'fair-events-experimental' ), array( 'index' => $index ) ) ) );
			}
			$counts[ $role ] = ( $counts[ $role ] ?? 0 ) + 1;

			$entry = array(
				'role'                 => $role,
				'attachment_id'        => is_numeric( $item['attachment_id'] ?? null ) ? (int) $item['attachment_id'] : 0,
				'source_attachment_id' => is_numeric( $item['source_attachment_id'] ?? null ) ? (int) $item['source_attachment_id'] : 0,
			);
			if ( $entry['source_attachment_id'] && MarketingWorkflowRepository::ROLE_VIDEO === $role ) {
				return self::invalid( array( 'media' => self::error( 'marketing_media_source_invalid', __( 'A video cannot have an SVG source.', 'fair-events-experimental' ), array( 'index' => $index ) ) ) );
			}

			$described = self::describe_media( $entry );
			if ( ! $entry['attachment_id'] || ! $described['available'] ) {
				return self::invalid(
					array(
						'media' => self::error(
							'unsupported_type' === $described['unavailable_reason'] ? 'marketing_media_type' : 'marketing_media_not_found',
							MarketingWorkflowRepository::ROLE_VIDEO === $role
								? __( 'Choose an MP4, WebM, MOV or OGV video from the Media Library.', 'fair-events-experimental' )
								: __( 'Choose a PNG or JPEG image from the Media Library.', 'fair-events-experimental' ),
							array( 'index' => $index )
						),
					)
				);
			}
			if ( ! current_user_can( 'read_post', $entry['attachment_id'] ) || ( $entry['source_attachment_id'] && ! current_user_can( 'read_post', $entry['source_attachment_id'] ) ) ) {
				return self::invalid( array( 'media' => self::error( 'marketing_media_forbidden', __( 'You cannot use one of these files.', 'fair-events-experimental' ), array( 'index' => $index ) ) ) );
			}
			if ( $entry['source_attachment_id'] && ! MarketingAssetSvg::describe( $entry['source_attachment_id'], true )['available'] ) {
				return self::invalid( array( 'media' => self::error( 'marketing_media_source_invalid', __( 'Choose a static SVG source from the Media Library.', 'fair-events-experimental' ), array( 'index' => $index ) ) ) );
			}
			$out[] = $entry;
		}

		$valid = array(
			MarketingWorkflowRepository::KIND_IMAGE  => ( $counts['image'] ?? 0 ) <= 1,
			MarketingWorkflowRepository::KIND_FRAMES => ( $counts['frame'] ?? 0 ) >= 1 && ( $counts['frame'] ?? 0 ) <= self::MAX_FRAMES,
			MarketingWorkflowRepository::KIND_VIDEO  => 1 === ( $counts['video'] ?? 0 ) && ( $counts['still'] ?? 0 ) <= self::MAX_FRAMES,
		);
		if ( ! $valid[ $kind ] ) {
			$messages = array(
				MarketingWorkflowRepository::KIND_IMAGE  => __( 'A single image has one image at most.', 'fair-events-experimental' ),
				/* translators: %d: maximum number of frames */
				MarketingWorkflowRepository::KIND_FRAMES => sprintf( __( 'Ordered frames need 1 to %d images.', 'fair-events-experimental' ), self::MAX_FRAMES ),
				/* translators: %d: maximum number of stills */
				MarketingWorkflowRepository::KIND_VIDEO  => sprintf( __( 'A video needs exactly one video file and up to %d stills.', 'fair-events-experimental' ), self::MAX_FRAMES ),
			);
			return self::invalid( array( 'media' => self::error( 'marketing_media_count', $messages[ $kind ] ) ) );
		}

		return $out;
	}

	/**
	 * A single image may be text only; every revision needs a file or
	 * readable text.
	 *
	 * @param string  $kind  Deliverable kind.
	 * @param array[] $media Checked media.
	 * @param array   $text  Checked `{ text, text_format }`.
	 * @return true|WP_Error
	 */
	private static function check_content( $kind, array $media, array $text ) {
		if ( $media || MarketingWorkflowRepository::KIND_IMAGE !== $kind ) {
			return true;
		}
		$readable = MarketingAssets::FORMAT_HTML === $text['text_format'] ? MarketingAssetHtml::has_readable_content( $text['text'] ) : MarketingAssets::has_meaningful_text( $text['text'] );
		return $readable ? true : self::invalid( array( 'content' => self::error( 'marketing_revision_content_required', __( 'Add an image, text, or both.', 'fair-events-experimental' ) ) ) );
	}

	/**
	 * Check the label: required on create, one line, 1–191 characters.
	 *
	 * @param array $params   Submitted fields.
	 * @param bool  $creating Whether this is a create.
	 * @return array Field errors.
	 */
	public static function check_label( array $params, $creating ) {
		if ( ! $creating && ! array_key_exists( 'label', $params ) ) {
			return array();
		}
		$label = $params['label'] ?? '';
		if ( ! is_string( $label ) || 1 !== preg_match( '//u', $label ) || preg_match( '/[\p{Cc}]/u', $label ) || ! MarketingAssets::has_meaningful_text( $label ) ) {
			return array( 'label' => self::error( 'marketing_deliverable_label_invalid', __( 'Name the deliverable in one line, such as “Instagram story – early bird”.', 'fair-events-experimental' ) ) );
		}
		if ( mb_strlen( $label ) > MarketingAssets::MAX_LABEL_LENGTH ) {
			/* translators: %d: maximum number of characters */
			return array( 'label' => self::error( 'marketing_deliverable_label_too_long', sprintf( __( 'The name can be up to %d characters long.', 'fair-events-experimental' ), MarketingAssets::MAX_LABEL_LENGTH ) ) );
		}
		return array();
	}

	/**
	 * Check the shape of submitted links: a list of team member IDs (up to
	 * the marketing asset limit), a boolean disclosure confirmation, and a
	 * schedule item ID or null.
	 *
	 * @param array $params Submitted fields.
	 * @return array Field errors.
	 */
	private static function check_links_shape( array $params ) {
		$errors = array();
		if ( array_key_exists( 'member_ids', $params ) ) {
			$ids = $params['member_ids'];
			if ( ! is_array( $ids ) || array_values( $ids ) !== $ids || array_filter(
				$ids,
				static function ( $id ) {
					return ! is_numeric( $id ) || (int) $id < 1 || (string) (int) $id !== (string) $id;
				}
			) ) {
				$errors['member_ids'] = self::error( 'marketing_deliverable_members_invalid', __( 'Send the team members as a list of IDs.', 'fair-events-experimental' ) );
			} elseif ( count( array_unique( array_map( 'intval', $ids ) ) ) > MarketingAssets::MAX_MEMBERS ) {
				/* translators: %d: maximum number of team members */
				$errors['member_ids'] = self::error( 'marketing_deliverable_too_many_members', sprintf( __( 'A deliverable can link up to %d team members.', 'fair-events-experimental' ), MarketingAssets::MAX_MEMBERS ) );
			}
		}
		if ( array_key_exists( 'publish_member_names', $params ) && ! is_bool( $params['publish_member_names'] ) ) {
			$errors['publish_member_names'] = self::error( 'marketing_deliverable_publish_names_invalid', __( 'Confirm the public team member names with true or false.', 'fair-events-experimental' ) );
		}
		if ( array_key_exists( 'schedule_item_id', $params ) && null !== $params['schedule_item_id'] && ( ! is_numeric( $params['schedule_item_id'] ) || (int) $params['schedule_item_id'] < 1 ) ) {
			$errors['schedule_item_id'] = self::error( 'marketing_deliverable_schedule_item_invalid', __( 'Choose a schedule item of this event, or none.', 'fair-events-experimental' ) );
		}
		return $errors;
	}

	/**
	 * Check the optional format: lowercase letters, digits and hyphens, such
	 * as `instagram-story`.
	 *
	 * @param array $params Submitted fields.
	 * @return array Field errors.
	 */
	public static function check_format( array $params ) {
		if ( ! array_key_exists( 'format', $params ) || '' === $params['format'] || null === $params['format'] ) {
			return array();
		}
		$format = $params['format'];
		if ( ! is_string( $format ) || strlen( $format ) > self::MAX_FORMAT_LENGTH || ! preg_match( '/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $format ) ) {
			return array( 'format' => self::error( 'marketing_deliverable_format_invalid', __( 'The format uses lowercase letters, digits and hyphens, such as “instagram-story”.', 'fair-events-experimental' ) ) );
		}
		return array();
	}

	/**
	 * Check and normalize the optional text: up to 10,000 characters,
	 * `plain` (kept byte for byte) or `html` (sanitized).
	 *
	 * @param array $params Submitted fields.
	 * @return array|WP_Error `{ text, text_format }`.
	 */
	private static function check_text( array $params ) {
		$text   = $params['text'] ?? '';
		$format = $params['text_format'] ?? MarketingAssets::FORMAT_PLAIN;
		$errors = array();
		if ( null === $text ) {
			$text = '';
		}
		if ( ! is_string( $text ) || 1 !== preg_match( '//u', $text ) ) {
			$errors['text'] = self::error( 'marketing_text_invalid', __( 'The text could not be read. Paste it again as plain text.', 'fair-events-experimental' ) );
		} elseif ( mb_strlen( $text ) > MarketingAssets::MAX_TEXT_LENGTH ) {
			/* translators: %d: maximum number of characters */
			$errors['text'] = self::error( 'marketing_text_too_long', sprintf( __( 'The text can be up to %d characters long.', 'fair-events-experimental' ), MarketingAssets::MAX_TEXT_LENGTH ) );
		}
		if ( ! in_array( $format, MarketingAssets::TEXT_FORMATS, true ) ) {
			$errors['text_format'] = self::error( 'marketing_text_format_invalid', __( 'Choose plain text or HTML as the text format.', 'fair-events-experimental' ) );
		}
		if ( $errors ) {
			return self::invalid( $errors );
		}

		return array(
			'text'        => MarketingAssets::FORMAT_HTML === $format ? MarketingAssetHtml::sanitize( $text ) : $text,
			'text_format' => $format,
		);
	}

	/*
	 * ------------------------------------------------------------------
	 * Helpers
	 * ------------------------------------------------------------------
	 */

	/**
	 * A deliverable of the owner, or a 404.
	 *
	 * @param Owner $owner          Owner.
	 * @param int   $deliverable_id Deliverable ID.
	 * @return array|WP_Error
	 */
	private function owned( Owner $owner, $deliverable_id ) {
		$row = $this->repository->find_deliverable( (int) $deliverable_id );
		if ( ! $row || $row['owner_type'] !== $owner->type() || $row['owner_id'] !== $owner->id() ) {
			return self::not_found();
		}
		return $row;
	}

	/**
	 * Insert a native revision.
	 *
	 * @param int     $alternative_id Alternative ID.
	 * @param array   $text           `{ text, text_format }`.
	 * @param array[] $media          Checked media.
	 * @param int     $user_id        Organizer.
	 * @return int Revision ID, 0 on failure.
	 */
	private function insert_revision( $alternative_id, array $text, array $media, $user_id ) {
		return $this->repository->insert_revision(
			$alternative_id,
			array(
				'text'        => $text['text'],
				'text_format' => $text['text_format'],
				'origin'      => MarketingWorkflowRepository::ORIGIN_NATIVE,
				'created_by'  => (int) $user_id,
			),
			$media
		);
	}

	/**
	 * Run a callback in a transaction; roll back on an error.
	 *
	 * @param callable $callback Returns a result or WP_Error.
	 * @return mixed|WP_Error
	 * @throws \Throwable Re-thrown after rolling back.
	 */
	public static function transaction( callable $callback ) {
		global $wpdb;

		$wpdb->query( 'START TRANSACTION' );
		try {
			$result = $callback();
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			throw $e;
		}
		if ( is_wp_error( $result ) ) {
			$wpdb->query( 'ROLLBACK' );
		} else {
			$wpdb->query( 'COMMIT' );
		}
		return $result;
	}

	/**
	 * Comparable form of media: roles, files and order.
	 *
	 * @param array[] $media Media rows.
	 * @return array
	 */
	private static function media_key( array $media ) {
		return array_map(
			static function ( $item ) {
				return array( $item['role'], (int) $item['attachment_id'], (int) $item['source_attachment_id'] );
			},
			$media
		);
	}

	/**
	 * Describe a media row's main file.
	 *
	 * @param array $item Media row.
	 * @return array
	 */
	public static function describe_media( array $item ) {
		if ( ! $item['attachment_id'] ) {
			return array(
				'attachment_id'      => null,
				'available'          => false,
				'unavailable_reason' => ! empty( $item['removed'] ) ? 'removed' : 'missing',
				'url'                => null,
				'mime_type'          => null,
			);
		}
		return MarketingWorkflowRepository::ROLE_VIDEO === $item['role']
			? ProductionAssets::describe_video( $item['attachment_id'] )
			: MarketingAssets::describe_attachment( $item['attachment_id'] );
	}

	/**
	 * Shape deliverables for a response: alternatives, revisions with media
	 * and feedback, the active publication with its source, and the phases.
	 *
	 * @param array[] $rows         Deliverable rows.
	 * @param bool    $with_history Include superseded publications.
	 * @return array[]
	 */
	private function shape_all( array $rows, $with_history = false ) {
		if ( ! $rows ) {
			return array();
		}

		$ids          = wp_list_pluck( $rows, 'id' );
		$alternatives = $this->repository->alternatives_for( $ids );
		$revisions    = $this->repository->revisions_for( wp_list_pluck( $alternatives, 'id' ) );
		$feedback     = $this->repository->feedback_for( wp_list_pluck( $revisions, 'id' ) );
		$publications = $this->repository->active_publications_for( $ids );
		$members      = $this->repository->members_for( $ids );
		$records      = ( new MarketingPublications( null, $this->repository ) )->for_deliverables( $ids, $publications );

		$member_ids = array_merge( wp_list_pluck( $feedback['verdicts'], 'member_id' ), array_filter( wp_list_pluck( $feedback['comments'], 'member_id' ) ) );
		foreach ( $members as $links ) {
			$member_ids = array_merge( $member_ids, array_keys( $links ) );
		}
		$member_ids = array_values( array_unique( array_map( 'intval', $member_ids ) ) );
		$names      = $member_ids && TeamMemberRepository::is_installed() ? ( new TeamMemberRepository() )->names_for( $member_ids ) : array();

		$revisions_by_alt = array();
		foreach ( $revisions as $revision ) {
			$revisions_by_alt[ $revision['alternative_id'] ][] = $this->shape_revision( $revision, $feedback, $names );
		}
		$alts_by_deliverable = array();
		$revision_index      = array();
		foreach ( $alternatives as $alternative ) {
			$alt_revisions = $revisions_by_alt[ $alternative['id'] ] ?? array();
			foreach ( $alt_revisions as $revision ) {
				$revision_index[ $revision['id'] ] = array(
					'alternative_id' => $alternative['id'],
					'revision'       => $revision,
				);
			}
			$alts_by_deliverable[ $alternative['deliverable_id'] ][] = array(
				'id'         => $alternative['id'],
				'label'      => $alternative['label'],
				'position'   => $alternative['position'],
				'created_at' => self::utc( $alternative['created_at'] ),
				'revisions'  => $alt_revisions,
			);
		}

		$out = array();
		foreach ( $rows as $row ) {
			$publication = $publications[ $row['id'] ] ?? null;
			$max         = 0;
			foreach ( $alts_by_deliverable[ $row['id'] ] ?? array() as $alternative ) {
				foreach ( $alternative['revisions'] as $revision ) {
					$max = max( $max, $revision['id'] );
				}
			}

			$item = array(
				'id'                    => $row['id'],
				'kind'                  => $row['kind'],
				'label'                 => $row['label'],
				'format'                => $row['format'],
				'schedule_item_id'      => $row['schedule_item_id'],
				'source_deliverable_id' => $row['source_deliverable_id'],
				'legacy'                => $row['legacy_source'] ? array(
					'source' => $row['legacy_source'],
					'id'     => $row['legacy_id'],
				) : null,
				'members'               => array_map(
					static function ( $member_id, $version ) use ( $names ) {
						return array(
							'id'     => (int) $member_id,
							'name'   => self::member_name( $names, (int) $member_id ),
							'public' => $version > 0,
						);
					},
					array_keys( $members[ $row['id'] ] ?? array() ),
					array_values( $members[ $row['id'] ] ?? array() )
				),
				'phases'                => array(
					'production'       => ! $publication || $max > $publication['resolved_revision_id'],
					'ready_to_publish' => (bool) $publication,
				),
				'alternatives'          => $alts_by_deliverable[ $row['id'] ] ?? array(),
				'publication'           => $publication ? $this->shape_publication( $publication, $revision_index ) : null,
				// Where and when each approved version was published (#2746).
				'publication_records'   => $records[ $row['id'] ] ?? array(),
				'created_at'            => self::utc( $row['created_at'] ),
				'updated_at'            => self::utc( $row['updated_at'] ),
			);
			if ( $with_history ) {
				$item['publication_history'] = array_map(
					function ( $entry ) use ( $revision_index ) {
						return $this->shape_publication( $entry, $revision_index );
					},
					$this->repository->publication_history( $row['id'] )
				);
			}
			$out[] = $item;
		}
		return $out;
	}

	/**
	 * Shape a revision with its media and feedback.
	 *
	 * @param array $revision Revision with media.
	 * @param array $feedback `feedback_for()` result.
	 * @param array $names    Member names.
	 * @return array
	 */
	private function shape_revision( array $revision, array $feedback, array $names ) {
		$comments = array_values(
			array_filter(
				$feedback['comments'],
				static function ( $comment ) use ( $revision ) {
					return $comment['revision_id'] === $revision['id'];
				}
			)
		);
		$verdicts = array_values(
			array_filter(
				$feedback['verdicts'],
				static function ( $verdict ) use ( $revision ) {
					return $verdict['revision_id'] === $revision['id'];
				}
			)
		);

		return array(
			'id'          => $revision['id'],
			'number'      => $revision['revision_number'],
			'text'        => $revision['text'],
			'text_format' => $revision['text_format'],
			'media'       => array_map( array( self::class, 'shape_media' ), $revision['media'] ),
			'created_by'  => $revision['created_by'] ? self::user_name( $revision['created_by'] ) : null,
			'created_at'  => self::utc( $revision['created_at'] ),
			'feedback'    => array(
				'comments' => array_map(
					static function ( $comment ) use ( $names ) {
						return array(
							'id'         => $comment['id'],
							'author'     => $comment['member_id'] ? self::member_name( $names, $comment['member_id'] ) : self::user_name( $comment['user_id'] ),
							'via'        => $comment['invitation_id'] ? 'link' : 'account',
							'body'       => $comment['body'],
							'created_at' => self::utc( $comment['created_at'] ),
						);
					},
					$comments
				),
				'verdicts' => array_map(
					static function ( $verdict ) use ( $names ) {
						return array(
							'member_id' => $verdict['member_id'],
							'name'      => self::member_name( $names, $verdict['member_id'] ),
							'verdict'   => $verdict['verdict'],
						);
					},
					$verdicts
				),
				'counts'   => array(
					'approve' => count( wp_list_filter( $verdicts, array( 'verdict' => 'approve' ) ) ),
					'reject'  => count( wp_list_filter( $verdicts, array( 'verdict' => 'reject' ) ) ),
				),
			),
		);
	}

	/**
	 * Shape a publication: its text, days and approval, and the source
	 * revision it links back to.
	 *
	 * @param array $publication    Publication row.
	 * @param array $revision_index Shaped revisions by ID, with their alternative.
	 * @return array
	 */
	private function shape_publication( array $publication, array $revision_index ) {
		$source = $revision_index[ $publication['revision_id'] ] ?? null;

		return array(
			'id'            => $publication['id'],
			'active'        => $publication['active'],
			'text'          => $publication['text'],
			'text_format'   => $publication['text_format'],
			'use_from'      => $publication['use_from'],
			'use_to'        => $publication['use_to'],
			'media'         => $source ? $source['revision']['media'] : array(),
			'source'        => array(
				'alternative_id' => $source ? $source['alternative_id'] : null,
				'revision_id'    => $publication['revision_id'],
				'number'         => $source ? $source['revision']['number'] : null,
			),
			'approved_by'   => $publication['approved_by'] ? array(
				'id'   => $publication['approved_by'],
				'name' => self::user_name( $publication['approved_by'] ),
			) : null,
			'approved_at'   => $publication['approved_at'] ? self::utc( $publication['approved_at'] ) : null,
			'legacy_import' => $publication['legacy_import'],
			'superseded_at' => $publication['superseded_at'] ? self::utc( $publication['superseded_at'] ) : null,
		);
	}

	/**
	 * Shape one media row.
	 *
	 * @param array $item Media row.
	 * @return array
	 */
	public static function shape_media( array $item ) {
		$file = self::describe_media( $item );
		if ( $item['removed'] && ! $file['available'] ) {
			$file['unavailable_reason'] = 'removed';
		}

		return array(
			'role'                 => $item['role'],
			'position'             => $item['position'],
			'attachment_id'        => $item['attachment_id'],
			'file'                 => array(
				'available'          => (bool) $file['available'],
				'unavailable_reason' => $file['unavailable_reason'],
				'url'                => $file['url'],
				'mime_type'          => $file['mime_type'],
			),
			'source_attachment_id' => $item['source_attachment_id'],
			'source'               => $item['source_attachment_id'] ? self::shape_source( $item['source_attachment_id'] ) : null,
		);
	}

	/**
	 * Shape an SVG source.
	 *
	 * @param int $attachment_id Attachment ID.
	 * @return array
	 */
	private static function shape_source( $attachment_id ) {
		$source = MarketingAssetSvg::describe( $attachment_id );
		return array(
			'available'          => (bool) $source['available'],
			'unavailable_reason' => $source['unavailable_reason'],
			'url'                => $source['url'],
		);
	}

	/**
	 * Alternative label from the params, trimmed to one line.
	 *
	 * @param array $params Submitted fields.
	 * @return string
	 */
	public static function alternative_label( array $params ) {
		$label = $params['alternative_label'] ?? ( $params['label'] ?? '' );
		if ( ! is_string( $label ) || 1 !== preg_match( '//u', $label ) ) {
			return '';
		}
		return mb_substr( trim( (string) preg_replace( '/[\p{Cc}]+/u', ' ', $label ) ), 0, MarketingAssets::MAX_LABEL_LENGTH );
	}

	/**
	 * A team member's full name, with a fallback for a deleted profile.
	 *
	 * @param array $names     `names_for()` result.
	 * @param int   $member_id Member ID.
	 * @return string
	 */
	private static function member_name( array $names, $member_id ) {
		$name = isset( $names[ $member_id ] ) ? trim( $names[ $member_id ]['name'] . ' ' . $names[ $member_id ]['surname'] ) : '';
		return '' !== $name ? $name : __( '(removed team member)', 'fair-events-experimental' );
	}

	/**
	 * A WordPress user's display name, with a fallback for a deleted user.
	 *
	 * @param int $user_id User ID.
	 * @return string
	 */
	private static function user_name( $user_id ) {
		$user = get_userdata( (int) $user_id );
		return $user ? (string) $user->display_name : __( '(removed user)', 'fair-events-experimental' );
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
	 * A field error.
	 *
	 * @param string $code    Code.
	 * @param string $message Message.
	 * @param array  $extra   Extra data.
	 * @return array
	 */
	public static function error( $code, $message, array $extra = array() ) {
		return array_merge(
			array(
				'code'    => $code,
				'message' => $message,
			),
			$extra
		);
	}

	/**
	 * Validation error with one entry per field.
	 *
	 * @param array<string, array> $errors Field errors.
	 * @return WP_Error
	 */
	public static function invalid( array $errors ) {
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
	 * Error for a deliverable that is not the owner's.
	 *
	 * @return WP_Error
	 */
	public static function not_found() {
		return new WP_Error(
			'marketing_deliverable_not_found',
			__( 'This deliverable does not exist here. Reload the page to see the current list.', 'fair-events-experimental' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Error for deleting a published deliverable.
	 *
	 * @return WP_Error
	 */
	private static function published_conflict() {
		return new WP_Error(
			'marketing_deliverable_published',
			__( 'This deliverable is ready to publish. Its source and review history are kept while it is published.', 'fair-events-experimental' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Error for editing a publication that is no longer the active one.
	 *
	 * @return WP_Error
	 */
	private static function publication_changed() {
		return new WP_Error(
			'marketing_publication_changed',
			__( 'This item was updated after you opened it, so nothing was saved. Cancel, then open Edit media again to start from the current version.', 'fair-events-experimental' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Error for a failed write.
	 *
	 * @return WP_Error
	 */
	public static function save_failed() {
		return new WP_Error(
			'marketing_deliverable_save_failed',
			__( 'The deliverable could not be saved. Nothing was changed — try again.', 'fair-events-experimental' ),
			array( 'status' => 500 )
		);
	}
}
