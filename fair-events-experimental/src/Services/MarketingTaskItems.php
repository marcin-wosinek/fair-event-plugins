<?php
/**
 * Ready to publish items of marketing tasks.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

use FairEventsExperimental\API\MarketingAssetsController;
use FairEventsExperimental\API\MarketingOverviewController;
use FairEventsExperimental\Core\Plugin;
use FairEventsExperimental\Models\MarketingOccasionRepository;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Services\MarketingWorkflow\Deliverables;
use FairEventsExperimental\Services\MarketingWorkflow\EventDateOwner;
use FairEventsExperimental\Services\MarketingWorkflow\OccasionOwner;

defined( 'WPINC' ) || die;

/**
 * The approved version a marketing task points at (#2746).
 *
 * A task names one deliverable and the content ID of one approval. While
 * the `marketing-assets` bundle is off, or after the item is removed, the
 * task keeps both and reads as unavailable with the item's last name.
 */
class MarketingTaskItems {

	/**
	 * States of an assigned item.
	 */
	public const AVAILABLE   = 'available';
	public const FEATURE_OFF = 'feature_off';
	public const REMOVED     = 'removed';

	/**
	 * Workflow storage.
	 *
	 * @var MarketingWorkflowRepository
	 */
	private $workflow;

	/**
	 * Constructor.
	 *
	 * @param MarketingWorkflowRepository|null $workflow Workflow storage.
	 */
	public function __construct( $workflow = null ) {
		$this->workflow = $workflow ? $workflow : new MarketingWorkflowRepository();
	}

	/**
	 * Whether items can be assigned and read now.
	 *
	 * @return bool
	 */
	public static function available() {
		return Plugin::marketing_assets_available() && MarketingWorkflowRepository::is_installed();
	}

	/**
	 * Every Ready to publish item the organizer can assign, newest first.
	 *
	 * @return array[] `{ deliverable_id, approval_id, label, revision_number, owner: { type, name, date } }`.
	 */
	public function options() {
		if ( ! self::available() ) {
			return array();
		}
		$items = $this->workflow->active_items();

		$dates = MarketingOverviewController::load_dates(
			array_column( wp_list_filter( $items, array( 'owner_type' => MarketingWorkflowRepository::OWNER_EVENT_DATE ) ), 'owner_id' )
		);

		$owners = array();
		foreach ( $dates as $event_date ) {
			if ( MarketingAssetsController::can_edit_event( $event_date ) ) {
				$owners[ MarketingWorkflowRepository::OWNER_EVENT_DATE ][ (int) $event_date->id ] = new EventDateOwner( $event_date );
			}
		}
		foreach ( MarketingOccasionRepository::is_installed() ? ( new MarketingOccasionRepository() )->all() : array() as $occasion ) {
			if ( $occasion['workflow'] ) {
				$owners[ MarketingWorkflowRepository::OWNER_OCCASION ][ (int) $occasion['id'] ] = new OccasionOwner( $occasion );
			}
		}

		$out = array();
		foreach ( $items as $item ) {
			$owner = $owners[ $item['owner_type'] ][ $item['owner_id'] ] ?? null;
			if ( $owner ) {
				$out[] = array(
					'deliverable_id'  => $item['id'],
					'approval_id'     => $item['content_id'],
					'label'           => $item['label'],
					'revision_number' => $item['revision_number'],
					'owner'           => array_merge( array( 'type' => $item['owner_type'] ), MarketingPublications::describe_owner( $owner ) ),
				);
			}
		}
		return $out;
	}

	/**
	 * State of the items of tasks, read together.
	 *
	 * @param array[] $tasks Tasks from MarketingTaskRepository.
	 * @return array<int,array|null> By task ID: null without an item, else
	 *               `{ deliverable_id, approval_id, label, status, outdated, current_approval_id }`.
	 */
	public function summaries( array $tasks ) {
		$ids          = array_filter( wp_list_pluck( $tasks, 'deliverable_id' ) );
		$available    = self::available();
		$deliverables = $available ? $this->workflow->deliverables_by_id( $ids ) : array();
		$active       = $available ? $this->workflow->active_publications_for( $ids ) : array();

		$out = array();
		foreach ( $tasks as $task ) {
			if ( ! $task['deliverable_id'] ) {
				$out[ $task['id'] ] = null;
				continue;
			}
			$deliverable = $deliverables[ $task['deliverable_id'] ] ?? null;
			$current     = $active[ $task['deliverable_id'] ] ?? null;
			$status      = $deliverable && $current ? self::AVAILABLE : self::REMOVED;

			$out[ $task['id'] ] = array(
				'deliverable_id'      => $task['deliverable_id'],
				'approval_id'         => $task['approval_id'],
				'label'               => $deliverable ? $deliverable['label'] : $task['item_label'],
				'status'              => $available ? $status : self::FEATURE_OFF,
				'outdated'            => $current && $current['content_id'] !== $task['approval_id'],
				'current_approval_id' => $current ? $current['content_id'] : null,
			);
		}
		return $out;
	}

	/**
	 * A task's item as its assignee sees it: the assigned version's files
	 * and text, and nothing else of the deliverable.
	 *
	 * @param array $task Task.
	 * @return array|null `{ label, status, outdated, approval_id, text, text_format, media }`; the last three
	 *                    only while available.
	 */
	public function assignee_view( array $task ) {
		$summary = $this->summaries( array( $task ) )[ $task['id'] ];
		if ( ! $summary ) {
			return null;
		}
		$view = array(
			'label'       => $summary['label'],
			'status'      => $summary['status'],
			'outdated'    => $summary['outdated'],
			'approval_id' => $summary['approval_id'],
		);
		if ( self::AVAILABLE !== $summary['status'] ) {
			return $view;
		}

		$approval = $this->workflow->find_publication( $task['approval_id'] );
		$revision = $approval && $approval['deliverable_id'] === $task['deliverable_id'] ? $this->workflow->find_revision( $approval['revision_id'] ) : null;
		if ( ! $revision ) {
			return array_merge( $view, array( 'status' => self::REMOVED ) );
		}

		return array_merge(
			$view,
			array(
				'text'        => $approval['text'],
				'text_format' => $approval['text_format'],
				'media'       => array_map(
					static function ( $item ) {
						$file = Deliverables::describe_media( $item );
						return array(
							'role'      => $item['role'],
							'position'  => $item['position'],
							'available' => (bool) $file['available'],
							'url'       => $file['url'],
							'mime_type' => $file['mime_type'],
							'filename'  => $file['url'] ? wp_basename( (string) wp_parse_url( $file['url'], PHP_URL_PATH ) ) : null,
						);
					},
					$revision['media']
				),
			)
		);
	}

	/**
	 * Check an assignment an organizer chose: the item's currently approved
	 * version.
	 *
	 * @param int      $deliverable_id Deliverable ID.
	 * @param int|null $approval_id    The version shown to the organizer, or null for the current one.
	 * @return array|string `{ deliverable_id, approval_id, item_label }`, or a message.
	 */
	public function resolve( $deliverable_id, $approval_id ) {
		if ( ! self::available() ) {
			return __( 'Marketing assets is turned off, so items cannot be assigned now.', 'fair-events-experimental' );
		}
		$deliverable = $this->workflow->find_deliverable( (int) $deliverable_id );
		$active      = $deliverable ? ( $this->workflow->active_publications_for( array( $deliverable['id'] ) )[ $deliverable['id'] ] ?? null ) : null;
		$permitted   = $deliverable && ( MarketingWorkflowRepository::OWNER_EVENT_DATE !== $deliverable['owner_type']
			|| true === MarketingAssetsController::organizer_permission( $deliverable['owner_id'] ) );
		if ( ! $active || ! $permitted ) {
			return __( 'This item is no longer ready to publish. Choose another one.', 'fair-events-experimental' );
		}
		if ( null !== $approval_id && $active['content_id'] !== (int) $approval_id ) {
			return __( 'Another version of this item was approved meanwhile. Reload the page and choose it again.', 'fair-events-experimental' );
		}
		return array(
			'deliverable_id' => $deliverable['id'],
			'approval_id'    => $active['content_id'],
			'item_label'     => $deliverable['label'],
		);
	}
}
