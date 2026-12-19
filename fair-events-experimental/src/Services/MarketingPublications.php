<?php
/**
 * Publication records of Ready to publish items.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Models\MarketingOccasionRepository;
use FairEventsExperimental\Models\MarketingPublicationRepository;
use FairEventsExperimental\Models\MarketingTaskRepository;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Services\MarketingWorkflow\Deliverables;
use FairEventsExperimental\Services\MarketingWorkflow\EventDateOwner;
use FairEventsExperimental\Services\MarketingWorkflow\OccasionOwner;
use FairEventsExperimental\Services\MarketingWorkflow\Owner;
use FairEventsShared\Helpers\DisplayText;
use WP_Error;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Records where and when an approved version was published (#2746).
 *
 * A manual note: nothing is sent or posted. Each record belongs to one
 * approval (revision and text) of a Ready to publish item and keeps a
 * snapshot of it, so the history stays readable after the item is updated
 * or removed. An item counts as published while a record of its currently
 * approved version exists; a marketing task with an assigned item is done
 * while a record made from it matches its approval and channel
 * ({@see MarketingTaskRepository}). Both are read from the records, so
 * correcting or removing one takes effect at once.
 *
 * Callers check permissions first.
 */
class MarketingPublications {

	/**
	 * Channels.
	 */
	public const CHANNELS = array( 'instagram-post', 'instagram-story', 'whatsapp-status', 'whatsapp-group', 'other' );

	/**
	 * Longest publisher name.
	 */
	public const PUBLISHER_MAX_LENGTH = 191;

	/**
	 * Longest link.
	 */
	public const URL_MAX_LENGTH = 2000;

	/**
	 * Record storage.
	 *
	 * @var MarketingPublicationRepository
	 */
	private $records;

	/**
	 * Workflow storage.
	 *
	 * @var MarketingWorkflowRepository
	 */
	private $workflow;

	/**
	 * Constructor.
	 *
	 * @param MarketingPublicationRepository|null $records  Record storage.
	 * @param MarketingWorkflowRepository|null    $workflow Workflow storage.
	 */
	public function __construct( $records = null, $workflow = null ) {
		$this->records  = $records ? $records : new MarketingPublicationRepository();
		$this->workflow = $workflow ? $workflow : new MarketingWorkflowRepository();
	}

	/**
	 * Record a publication of an owner's item, for an organizer.
	 *
	 * @param Owner $owner          Owner.
	 * @param int   $deliverable_id Deliverable ID.
	 * @param array $params         `approval_id` (an active or earlier publication of the item), `channel`, `published_on`, `published_by`, `url`.
	 * @param int   $user_id        Organizer.
	 * @return array|WP_Error The shaped record.
	 */
	public function record( Owner $owner, $deliverable_id, array $params, $user_id ) {
		$fields = self::check_fields( $params );
		if ( is_wp_error( $fields ) ) {
			return $fields;
		}

		return $this->transaction(
			function () use ( $owner, $deliverable_id, $params, $fields, $user_id ) {
				$deliverable = $this->workflow->find_deliverable( (int) $deliverable_id, true );
				if ( ! $deliverable || $deliverable['owner_type'] !== $owner->type() || $deliverable['owner_id'] !== $owner->id() ) {
					return new WP_Error(
						'marketing_deliverable_not_found',
						__( 'This deliverable does not exist here. Reload the page to see the current list.', 'fair-events-experimental' ),
						array( 'status' => 404 )
					);
				}
				$approval_id = $params['approval_id'] ?? null;
				$approval    = is_numeric( $approval_id ) ? $this->workflow->find_publication( (int) $approval_id ) : null;
				if ( ! $approval || $approval['deliverable_id'] !== $deliverable['id'] ) {
					return self::invalid( array( 'approval_id' => __( 'Choose an approved version of this item.', 'fair-events-experimental' ) ) );
				}
				return $this->store( $owner, $deliverable, $approval, $fields, null, $user_id );
			}
		);
	}

	/**
	 * Record a publication from a task. The caller holds the task's row lock
	 * in a transaction and checked the assignee; the version recorded is
	 * always the assigned one.
	 *
	 * @param array $task    Task with `deliverable_id` and `approval_id`.
	 * @param array $fields  Checked fields, {@see self::check_fields()}.
	 * @param int   $user_id Assignee's account.
	 * @return array|WP_Error The shaped record.
	 */
	public function record_for_task( array $task, array $fields, $user_id ) {
		$deliverable = $this->workflow->find_deliverable( (int) $task['deliverable_id'], true );
		$approval    = $deliverable ? $this->workflow->find_publication( (int) $task['approval_id'] ) : null;
		$owner       = $deliverable ? self::owner_of( $deliverable ) : null;
		if ( ! $owner || ! $approval || $approval['deliverable_id'] !== $deliverable['id'] ) {
			return new WP_Error(
				'rest_marketing_task_item_unavailable',
				__( 'The item of this task is no longer available, so nothing was recorded. Ask an organizer to update the task.', 'fair-events-experimental' ),
				array( 'status' => 409 )
			);
		}
		return $this->store( $owner, $deliverable, $approval, $fields, (int) $task['id'], $user_id );
	}

	/**
	 * Correct a record's channel, date, publisher or link.
	 *
	 * @param int   $id     Record ID.
	 * @param array $params Some of `channel`, `published_on`, `published_by`, `url`; omitted ones stay.
	 * @return array|WP_Error The shaped record.
	 */
	public function correct( $id, array $params ) {
		$record = $this->records->find( $id );
		if ( ! $record ) {
			return self::not_found();
		}
		$fields = self::check_fields( array_merge( array_intersect_key( $record, array_flip( array( 'channel', 'published_on', 'published_by', 'url' ) ) ), $params ) );
		if ( is_wp_error( $fields ) ) {
			return $fields;
		}
		return $this->records->update( $record['id'], $fields ) ? $this->get( $record['id'] ) : self::save_failed();
	}

	/**
	 * Remove a record.
	 *
	 * @param int $id Record ID.
	 * @return array|WP_Error The record as it was.
	 */
	public function remove( $id ) {
		$previous = $this->get( $id );
		if ( is_wp_error( $previous ) ) {
			return $previous;
		}
		return $this->records->delete( $id ) ? $previous : self::save_failed();
	}

	/**
	 * One record.
	 *
	 * @param int $id Record ID.
	 * @return array|WP_Error
	 */
	public function get( $id ) {
		$record = $this->records->find( $id );
		return $record ? $this->shape_all( array( $record ) )[0] : self::not_found();
	}

	/**
	 * A record's owner, for permission checks.
	 *
	 * @param int $id Record ID.
	 * @return array|null `{ owner_type, owner_id }`, or null for a missing record.
	 */
	public function owner_ref( $id ) {
		$record = $this->records->find( $id );
		return $record ? array_intersect_key( $record, array_flip( array( 'owner_type', 'owner_id' ) ) ) : null;
	}

	/**
	 * One page of every record, removed items included.
	 *
	 * @param int $page     Page, from 1.
	 * @param int $per_page Page size.
	 * @return array `{ items, total, recording }`.
	 */
	public function history( $page, $per_page ) {
		$list = $this->records->page( $per_page, ( $page - 1 ) * $per_page );
		return array(
			'items'     => $this->shape_all( $list['items'] ),
			'total'     => $list['total'],
			'recording' => self::defaults(),
		);
	}

	/**
	 * Records of deliverables, by deliverable ID, latest publication first.
	 *
	 * @param int[]            $deliverable_ids Deliverable IDs.
	 * @param array<int,array> $active          Their active publications by deliverable ID.
	 * @return array<int,array[]>
	 */
	public function for_deliverables( array $deliverable_ids, array $active ) {
		if ( ! MarketingPublicationRepository::is_installed() ) {
			return array();
		}
		$out = array();
		foreach ( $this->shape_all( $this->records->for_deliverables( $deliverable_ids ), $active ) as $record ) {
			$out[ $record['item']['id'] ][] = $record;
		}
		return $out;
	}

	/**
	 * Records made from a task, as its assignee sees them: no more than
	 * what they entered.
	 *
	 * @param int $task_id Task ID.
	 * @return array[] `{ id, channel, published_on, published_by, url }`.
	 */
	public function for_task( $task_id ) {
		return array_map(
			static function ( $record ) {
				return array_intersect_key( $record, array_flip( array( 'id', 'channel', 'published_on', 'published_by', 'url' ) ) );
			},
			$this->records->for_task( $task_id )
		);
	}

	/**
	 * What a new record starts with: today, and the signed-in organizer's
	 * name as the publisher.
	 *
	 * @return array `{ today, publisher }`.
	 */
	public static function defaults() {
		return array(
			'today'     => self::today(),
			'publisher' => (string) wp_get_current_user()->display_name,
		);
	}

	/**
	 * Today in the site's time zone.
	 *
	 * @return string `Y-m-d`.
	 */
	public static function today() {
		return wp_date( 'Y-m-d' );
	}

	/**
	 * Check and normalize the fields of a record.
	 *
	 * @param array $params `channel`, `published_on` (not in the future), `published_by`, optional `url`.
	 * @return array|WP_Error
	 */
	public static function check_fields( array $params ) {
		$errors  = array();
		$channel = $params['channel'] ?? '';
		if ( ! in_array( $channel, self::CHANNELS, true ) ) {
			$errors['channel'] = __( 'Choose where it was published.', 'fair-events-experimental' );
		}

		$date = $params['published_on'] ?? '';
		if ( ! is_string( $date ) || ! preg_match( '/^(\d{4})-(\d{2})-(\d{2})$/', $date, $m ) || (int) $m[1] < 1000 || ! checkdate( (int) $m[2], (int) $m[3], (int) $m[1] ) ) {
			$errors['published_on'] = __( 'Enter the date it was published.', 'fair-events-experimental' );
		} elseif ( $date > self::today() ) {
			$errors['published_on'] = __( 'The date cannot be in the future. Record the publication once it is out.', 'fair-events-experimental' );
		}

		$name = $params['published_by'] ?? '';
		$name = is_string( $name ) ? trim( (string) preg_replace( '/[\p{Cc}]+/u', ' ', wp_check_invalid_utf8( $name, true ) ) ) : '';
		if ( ! MarketingAssets::has_meaningful_text( $name ) ) {
			$errors['published_by'] = __( 'Enter who published it.', 'fair-events-experimental' );
		} elseif ( mb_strlen( $name ) > self::PUBLISHER_MAX_LENGTH ) {
			$errors['published_by'] = sprintf(
				/* translators: %d: maximum number of characters */
				__( 'Shorten the name to %d characters or fewer.', 'fair-events-experimental' ),
				self::PUBLISHER_MAX_LENGTH
			);
		}

		$url = $params['url'] ?? '';
		$url = null === $url ? '' : $url;
		$url = is_string( $url ) ? trim( $url ) : false;
		if ( '' !== $url ) {
			$clean = false === $url ? '' : esc_url_raw( $url, array( 'http', 'https' ) );
			if ( '' === $clean || ! preg_match( '#^https?://[^/\s]+#i', $url ) || ! wp_parse_url( $clean, PHP_URL_HOST ) || strlen( $clean ) > self::URL_MAX_LENGTH ) {
				$errors['url'] = __( 'Enter the full web address of the post, starting with https://, or leave it blank.', 'fair-events-experimental' );
			} else {
				$url = $clean;
			}
		}

		return $errors ? self::invalid( $errors ) : array(
			'channel'      => $channel,
			'published_on' => $date,
			'published_by' => $name,
			'url'          => $url,
		);
	}

	/**
	 * Store a record with its snapshot.
	 *
	 * @param Owner    $owner       Owner.
	 * @param array    $deliverable Deliverable row.
	 * @param array    $approval    Publication row of the deliverable.
	 * @param array    $fields      Checked fields.
	 * @param int|null $task_id     Task it was recorded from.
	 * @param int      $user_id     Who recorded it.
	 * @return array|WP_Error The shaped record.
	 */
	private function store( Owner $owner, array $deliverable, array $approval, array $fields, $task_id, $user_id ) {
		$revision = $this->workflow->find_revision( $approval['revision_id'] );
		if ( ! $revision ) {
			return self::save_failed();
		}
		$owner_view = self::describe_owner( $owner );

		$id = $this->records->insert(
			array_merge(
				$fields,
				array(
					'owner_type'      => $owner->type(),
					'owner_id'        => $owner->id(),
					'owner_name'      => $owner_view['name'],
					'owner_date'      => $owner_view['date'],
					'deliverable_id'  => $deliverable['id'],
					'item_label'      => $deliverable['label'],
					'kind'            => $deliverable['kind'],
					'approval_id'     => $approval['content_id'],
					'revision_id'     => $revision['id'],
					'revision_number' => $revision['revision_number'],
					'text'            => $approval['text'],
					'text_format'     => $approval['text_format'],
					'media'           => array_map( array( self::class, 'snapshot_media' ), $revision['media'] ),
					'task_id'         => $task_id,
					'recorded_by'     => (int) $user_id,
				)
			)
		);

		return $id ? $this->get( $id ) : self::save_failed();
	}

	/**
	 * A media row to keep: its identity, order and file name.
	 *
	 * @param array $item Media row.
	 * @return array
	 */
	private static function snapshot_media( array $item ) {
		$file = $item['attachment_id'] ? get_attached_file( $item['attachment_id'] ) : '';
		return array(
			'role'                 => $item['role'],
			'position'             => $item['position'],
			'attachment_id'        => $item['attachment_id'],
			'source_attachment_id' => $item['source_attachment_id'],
			'removed'              => $item['removed'],
			'filename'             => $file ? wp_basename( $file ) : '',
		);
	}

	/**
	 * Shape records for organizers, with the current state of what they
	 * point at.
	 *
	 * @param array[]               $records Records.
	 * @param array<int,array>|null $active  Active publications by deliverable ID, when already loaded.
	 * @return array[]
	 */
	private function shape_all( array $records, $active = null ) {
		if ( ! $records ) {
			return array();
		}
		if ( null === $active ) {
			$active = $this->workflow->active_publications_for( wp_list_pluck( $records, 'deliverable_id' ) );
		}
		$tasks = MarketingTaskRepository::is_installed()
			? ( new MarketingTaskRepository() )->titles( array_filter( wp_list_pluck( $records, 'task_id' ) ) )
			: array();

		return array_map(
			static function ( $record ) use ( $active, $tasks ) {
				$approved = $active[ $record['deliverable_id'] ] ?? null;
				$user     = $record['recorded_by'] ? get_userdata( $record['recorded_by'] ) : null;
				return array(
					'id'           => $record['id'],
					'owner'        => array(
						'type' => $record['owner_type'],
						'id'   => $record['owner_id'],
						'name' => $record['owner_name'],
						'date' => $record['owner_date'],
					),
					'item'         => array(
						'id'     => $record['deliverable_id'],
						'label'  => $record['item_label'],
						'kind'   => $record['kind'],
						'exists' => null !== $approved,
					),
					'approval_id'  => $record['approval_id'],
					'current'      => $approved && $approved['content_id'] === $record['approval_id'],
					'revision'     => array(
						'id'     => $record['revision_id'],
						'number' => $record['revision_number'],
					),
					'text'         => $record['text'],
					'text_format'  => $record['text_format'],
					'media'        => array_map(
						static function ( $item ) {
							return array_merge( Deliverables::shape_media( $item ), array( 'filename' => (string) $item['filename'] ) );
						},
						$record['media']
					),
					'channel'      => $record['channel'],
					'published_on' => $record['published_on'],
					'published_by' => $record['published_by'],
					'url'          => $record['url'],
					'task'         => $record['task_id'] && isset( $tasks[ $record['task_id'] ] ) ? array(
						'id'    => $record['task_id'],
						'title' => $tasks[ $record['task_id'] ],
					) : null,
					'recorded_by'  => $user ? (string) $user->display_name : null,
					'recorded_at'  => gmdate( 'Y-m-d\TH:i:s\Z', (int) strtotime( $record['created_at'] . ' UTC' ) ),
				);
			},
			$records
		);
	}

	/**
	 * Name and day of an owner, as text.
	 *
	 * @param Owner $owner Owner.
	 * @return array `{ name, date }`.
	 */
	public static function describe_owner( Owner $owner ) {
		if ( $owner instanceof EventDateOwner ) {
			$event_date = $owner->event_date();
			return array(
				'name' => DisplayText::event_title( (string) $event_date->get_display_title(), '' ),
				'date' => $event_date->start_date ? substr( (string) $event_date->start_date, 0, 10 ) : null,
			);
		}
		return array(
			'name' => $owner instanceof OccasionOwner ? (string) $owner->occasion()['name'] : '',
			'date' => null,
		);
	}

	/**
	 * Owner of a deliverable.
	 *
	 * @param array $deliverable Deliverable row.
	 * @return Owner|null Null when the event date or occasion is gone.
	 */
	private static function owner_of( array $deliverable ) {
		if ( MarketingWorkflowRepository::OWNER_OCCASION === $deliverable['owner_type'] ) {
			$occasion = MarketingOccasionRepository::is_installed() ? ( new MarketingOccasionRepository() )->find( $deliverable['owner_id'] ) : null;
			return $occasion ? new OccasionOwner( $occasion ) : null;
		}
		$event_date = EventDates::get_by_id( $deliverable['owner_id'] );
		return $event_date ? new EventDateOwner( $event_date ) : null;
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
	 * Validation error with one message per field.
	 *
	 * @param array<string,string> $errors Messages by field.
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
				'status' => 400,
				'params' => $errors,
			)
		);
	}

	/**
	 * Error for a missing record.
	 *
	 * @return WP_Error
	 */
	private static function not_found() {
		return new WP_Error(
			'marketing_publication_record_not_found',
			__( 'This publication record no longer exists. Reload the page to see the current list.', 'fair-events-experimental' ),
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
			'marketing_publication_record_save_failed',
			__( 'The publication could not be saved. Nothing was changed — try again.', 'fair-events-experimental' ),
			array( 'status' => 500 )
		);
	}
}
