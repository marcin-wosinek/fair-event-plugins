<?php
/**
 * Public view of occurrence marketing assets.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

use FairEvents\Models\EventDates;
use FairEventsExperimental\Frontend\MarketingAssetsPage;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Services\MarketingWorkflow\Deliverables;
use FairEventsShared\Helpers\DisplayText;

defined( 'WPINC' ) || die;


/**
 * The anonymous projection of marketing work (#2430), read from the
 * marketing workflow's **Ready to publish** items since #2733.
 *
 * Every occurrence with at least one Ready to publish item is discoverable
 * while the `marketing-assets` bundle is on, whatever its publication
 * status: the items support preparing marketing material, possibly before
 * the event is announced. Nothing else of the event is exposed: an
 * occurrence is named by its public title only when it is published and
 * publicly viewable, else by its ID. Work in Production, revisions other
 * than the published one, feedback and approvals are never public.
 *
 * An item is a deliverable's active publication: its label and kind, the
 * published text and text format (exact plain text, or HTML sanitized again
 * on output, #2521), the usage days, the published revision's files (a
 * single image, ordered frames, or a video with its stills) by URL, MIME
 * type and alternative text, and the name and surname of the team members
 * whose link was saved with the public-name disclosure. Schedule links,
 * attachment IDs and metadata, SVG sources and every other profile field
 * are left out. Member filters use keys scoped to the occurrence, so a
 * profile ID never appears and two people with the same name stay distinct.
 */
class PublicMarketingAssets {

	/**
	 * Workflow storage.
	 *
	 * @var MarketingWorkflowRepository
	 */
	private $repository;

	/**
	 * Constructor.
	 *
	 * @param MarketingWorkflowRepository|null $repository Workflow storage.
	 */
	public function __construct( $repository = null ) {
		$this->repository = $repository ? $repository : new MarketingWorkflowRepository();
	}

	/**
	 * One page of the occurrences that have a public page with something
	 * on it: every event date with a Ready to publish item, newest first.
	 *
	 * @param int $page     Page, from 1.
	 * @param int $per_page Page size.
	 * @return array{items: array[], total: int, page: int, per_page: int, total_pages: int}
	 */
	public function discover( $page, $per_page ) {
		$found = MarketingWorkflowRepository::is_installed()
			? $this->repository->published_owner_ids( MarketingWorkflowRepository::OWNER_EVENT_DATE, (int) $per_page, ( (int) $page - 1 ) * (int) $per_page )
			: array(
				'ids'   => array(),
				'total' => 0,
			);

		$dates = EventDates::get_by_ids( $found['ids'] );
		$items = array();
		foreach ( $found['ids'] as $id ) {
			if ( isset( $dates[ $id ] ) ) {
				$items[] = self::occurrence( $dates[ $id ] );
			}
		}

		return array(
			'items'       => $items,
			'total'       => $found['total'],
			'page'        => (int) $page,
			'per_page'    => (int) $per_page,
			'total_pages' => (int) max( 1, (int) ceil( $found['total'] / $per_page ) ),
		);
	}

	/**
	 * How an occurrence is identified in public: its ID, its public title
	 * (null unless published) and its asset page.
	 *
	 * @param EventDates $event_date Event date.
	 * @return array{event_date_id: int, title: string|null, url: string}
	 */
	public static function occurrence( EventDates $event_date ) {
		return array(
			'event_date_id' => (int) $event_date->id,
			'title'         => self::public_title( $event_date ),
			'url'           => MarketingAssetsPage::url( (int) $event_date->id ),
		);
	}

	/**
	 * The occurrence's title as plain text when the event is published and
	 * its page (if any) is publicly viewable; null otherwise, and for an
	 * empty title.
	 *
	 * @param EventDates $event_date Event date.
	 * @return string|null
	 */
	public static function public_title( EventDates $event_date ) {
		if ( 'publish' !== $event_date->publication_status ) {
			return null;
		}

		if ( 'post' === $event_date->link_type ) {
			$post = get_post( (int) $event_date->get_resolved_event_id() );
			if ( ! $post || ! is_post_publicly_viewable( $post ) || post_password_required( $post ) ) {
				return null;
			}
		}

		$title = DisplayText::event_title( $event_date->get_display_title(), '' );
		return '' === $title ? null : $title;
	}

	/**
	 * One page of an occurrence's Ready to publish items, with the filters
	 * it offers.
	 *
	 * `$label` keeps items with exactly that label; `$member_key` keeps
	 * items publishing that member's name. An unknown key matches nothing.
	 *
	 * @param EventDates  $event_date Event date.
	 * @param int         $page       Page, from 1.
	 * @param int         $per_page   Page size.
	 * @param string|null $label      Label filter.
	 * @param string|null $member_key Member filter key.
	 * @return array
	 */
	public function list_assets( EventDates $event_date, $page, $per_page, $label = null, $member_key = null ) {
		$deliverables = MarketingWorkflowRepository::is_installed()
			? $this->repository->published_deliverables_for_owner( MarketingWorkflowRepository::OWNER_EVENT_DATE, (int) $event_date->id )
			: array();
		$ids          = wp_list_pluck( $deliverables, 'id' );
		$disclosures  = $ids ? $this->repository->members_for( $ids ) : array();
		$members      = $this->published_members( $event_date, $disclosures );

		$member_id = null;
		foreach ( $members as $id => $member ) {
			if ( null !== $member_key && $member['key'] === $member_key ) {
				$member_id = $id;
			}
		}

		$labels  = array();
		$matches = array();
		foreach ( $deliverables as $deliverable ) {
			$labels[ $deliverable['label'] ] = true;
			$linked                          = $disclosures[ $deliverable['id'] ] ?? array();
			if ( null !== $label && $deliverable['label'] !== $label ) {
				continue;
			}
			if ( null !== $member_key && ( null === $member_id || ( $linked[ $member_id ] ?? 0 ) < MarketingAssets::DISCLOSURE_VERSION ) ) {
				continue;
			}
			$matches[] = $deliverable;
		}

		$total        = count( $matches );
		$rows         = array_slice( $matches, ( (int) $page - 1 ) * (int) $per_page, (int) $per_page );
		$publications = $this->repository->active_publications_for( wp_list_pluck( $rows, 'id' ) );
		$revisions    = $this->repository->revisions_by_id( wp_list_pluck( $publications, 'revision_id' ) );

		$items = array();
		foreach ( $rows as $row ) {
			$publication = $publications[ $row['id'] ] ?? null;
			if ( $publication ) {
				$items[] = self::shape( $row, $publication, $revisions[ $publication['revision_id'] ]['media'] ?? array(), $disclosures[ $row['id'] ] ?? array(), $members );
			}
		}

		return array_merge(
			self::occurrence( $event_date ),
			array(
				'index_url'   => MarketingAssetsPage::index_url(),
				'filters'     => array(
					'members' => array_values( $members ),
					'labels'  => array_map( 'strval', array_keys( $labels ) ),
				),
				'items'       => $items,
				'total'       => $total,
				'page'        => (int) $page,
				'per_page'    => (int) $per_page,
				'total_pages' => (int) max( 1, (int) ceil( $total / $per_page ) ),
			)
		);
	}

	/**
	 * An occasion's Ready to publish items (#2745), shaped like an event's
	 * public items, for its private team page. Occasions publish no member
	 * names and never reach the public endpoints.
	 *
	 * @param int $occasion_id Occasion ID.
	 * @return array[]
	 */
	public function occasion_items( $occasion_id ) {
		if ( ! MarketingWorkflowRepository::is_installed() ) {
			return array();
		}
		$rows         = $this->repository->published_deliverables_for_owner( MarketingWorkflowRepository::OWNER_OCCASION, (int) $occasion_id );
		$publications = $this->repository->active_publications_for( wp_list_pluck( $rows, 'id' ) );
		$revisions    = $this->repository->revisions_by_id( wp_list_pluck( $publications, 'revision_id' ) );

		$items = array();
		foreach ( $rows as $row ) {
			$publication = $publications[ $row['id'] ] ?? null;
			if ( $publication ) {
				$items[] = self::shape( $row, $publication, $revisions[ $publication['revision_id'] ]['media'] ?? array(), array(), array() );
			}
		}
		return $items;
	}

	/**
	 * Members whose name the occurrence's Ready to publish items publish and
	 * who are still on its team, with current profile names:
	 * `{ key, name, surname }` keyed by member ID, in name order.
	 *
	 * @param EventDates $event_date  Event date.
	 * @param array      $disclosures Disclosure versions by deliverable and member ID.
	 * @return array<int, array>
	 */
	private function published_members( EventDates $event_date, array $disclosures ) {
		$ids = array();
		foreach ( $disclosures as $links ) {
			foreach ( $links as $member_id => $version ) {
				if ( $version >= MarketingAssets::DISCLOSURE_VERSION ) {
					$ids[ (int) $member_id ] = true;
				}
			}
		}
		if ( ! $ids ) {
			return array();
		}

		$team = MarketingAssets::team( $event_date );
		$out  = array();
		foreach ( array_keys( $ids ) as $id ) {
			if ( isset( $team[ $id ] ) ) {
				$out[ $id ] = array(
					'key'     => self::member_key( (int) $event_date->id, $id ),
					'name'    => (string) $team[ $id ]['name'],
					'surname' => (string) $team[ $id ]['surname'],
				);
			}
		}

		uasort(
			$out,
			static function ( $a, $b ) {
				return strcasecmp( trim( $a['name'] . ' ' . $a['surname'] ), trim( $b['name'] . ' ' . $b['surname'] ) );
			}
		);
		return $out;
	}

	/**
	 * A member's filter key on one occurrence. It reveals neither the
	 * profile ID nor whether the same person appears on another occurrence.
	 *
	 * @param int $event_date_id Event date ID.
	 * @param int $member_id     Member ID.
	 * @return string 16 hex characters.
	 */
	public static function member_key( $event_date_id, $member_id ) {
		return substr( hash_hmac( 'sha256', 'fair-marketing-member|' . (int) $event_date_id . '|' . (int) $member_id, wp_salt( 'auth' ) ), 0, 16 );
	}

	/**
	 * The public fields of one Ready to publish item.
	 *
	 * @param array $row         Deliverable.
	 * @param array $publication Active publication.
	 * @param array $media       Media rows of the published revision.
	 * @param array $linked      Disclosure versions by member ID.
	 * @param array $members     Published members, keyed by ID.
	 * @return array
	 */
	private static function shape( array $row, array $publication, array $media, array $linked, array $members ) {
		$files       = array();
		$unavailable = false;
		foreach ( $media as $item ) {
			$described = $item['attachment_id'] || $item['removed'] ? Deliverables::describe_media( $item ) : null;
			if ( ! $described ) {
				continue;
			}
			if ( ! $described['available'] ) {
				$unavailable = true;
				$files[]     = array(
					'role'      => $item['role'],
					'available' => false,
					'url'       => null,
					'mime_type' => null,
					'alt'       => null,
				);
				continue;
			}
			$files[] = array(
				'role'      => $item['role'],
				'available' => true,
				'url'       => $described['url'],
				'mime_type' => $described['mime_type'],
				'alt'       => $described['alt'] ?? null,
			);
		}

		$image = null;
		if ( MarketingWorkflowRepository::KIND_IMAGE === $row['kind'] && $files && $files[0]['available'] ) {
			$image = array(
				'url'       => $files[0]['url'],
				'mime_type' => $files[0]['mime_type'],
				'alt'       => $files[0]['alt'],
			);
		}

		$names = array();
		foreach ( $linked as $member_id => $version ) {
			if ( $version >= MarketingAssets::DISCLOSURE_VERSION && isset( $members[ $member_id ] ) ) {
				$names[] = $members[ $member_id ];
			}
		}

		// HTML is sanitized again on the way out with the rules it was saved
		// with, so the page and the rich clipboard payload carry the same
		// safe fragment even for rows written outside the service.
		$html = MarketingAssets::FORMAT_HTML === $publication['text_format'];

		return array(
			'id'                => (int) $row['id'],
			'kind'              => $row['kind'],
			'label'             => $row['label'],
			'text'              => $html ? MarketingAssetHtml::sanitize( $publication['text'] ) : $publication['text'],
			'text_format'       => $publication['text_format'],
			'image'             => $image,
			'image_unavailable' => MarketingWorkflowRepository::KIND_IMAGE === $row['kind'] && $unavailable,
			'media'             => $files,
			'members'           => $names,
			'use_from'          => $publication['use_from'],
			'use_to'            => $publication['use_to'],
		);
	}
}
