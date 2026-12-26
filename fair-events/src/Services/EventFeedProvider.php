<?php
/**
 * Event Feed Provider
 *
 * Single pipeline for assembling occurrence DTOs for a date range, merging
 * the local (post-linked + standalone) and external (iCal/Fair Events API)
 * streams. See https://github.com/marcin-wosinek/fair-event-plugins/issues/1093.
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Database\EventSourceRepository;
use FairEvents\Helpers\DateHelper;
use FairEvents\Helpers\EventLocation;
use FairEvents\Helpers\EventsListSeries;
use FairEvents\Helpers\EventTiming;
use FairEvents\Helpers\FairEventsApiParser;
use FairEvents\Helpers\ICalParser;
use FairEvents\Helpers\QueryHelper;
use FairEvents\Models\EventDates;
use FairEvents\Models\Venue;
use FairEvents\Settings\Settings;

defined( 'WPINC' ) || die;

/**
 * Assembles normalized occurrence DTOs for a date range.
 *
 * DTO shape: uid, event_date_id, event_id, occurrence_type, title,
 * description, start, end, all_day, timing, calendar_export, url, categories, source
 * ('post'|'standalone'|'ical'|'api'), link_type (the row's own
 * 'post'|'external'|'none', exposed for both source === 'post' — see
 * format_post_occurrence() — and source === 'standalone' — see
 * format_standalone_occurrence()), is_draft (the linked post is not published,
 * or the event itself is drafted in Fair Events), source_color, location (neutral
 * shape from EventLocation::resolve(), or null), attendance_mode (the row's
 * raw, possibly-null 'in_person'|'online'|'hybrid' column — as opposed to
 * `location`'s already-defaulted mode — exposed only for source ===
 * 'standalone' so PublicEventsController can tell "never explicitly chosen"
 * apart from an explicit 'in_person'), series_id (the master event-date ID
 * for an occurrence of a local recurring series, null for single rows and
 * external occurrences — see EventsListSeries).
 *
 * `timing` is the canonical timing (see EventTiming): dates with
 * independently optional times. `calendar_export` says whether the
 * occurrence may be exported to calendars (EventTiming::is_calendar_exportable());
 * ineligible occurrences stay in the list, and only calendar exports drop them.
 * External occurrences take the timing a Fair Events feed provides (see
 * FairEventsApiParser), or read it from their datetimes.
 *
 * `start`/`end` are naive site-local 'Y-m-d H:i:s' strings — the same form
 * every other internal consumer (EventDates, WeeklyEventsProvider, blocks)
 * already uses. Callers that need ISO 8601 (the public REST feed) convert
 * at their own boundary via DateHelper::local_to_iso8601().
 *
 * `get_occurrences()` accepts `null` for an open-ended start and/or end;
 * MIN_DATETIME/MAX_DATETIME are an internal implementation detail callers
 * should not depend on.
 */
class EventFeedProvider {

	/**
	 * Lower bound used when `get_occurrences()` is called with a `null` start.
	 * A private implementation detail — callers pass `null`, not this value.
	 */
	const MIN_DATETIME = '1970-01-01 00:00:00';

	/**
	 * Upper bound used when `get_occurrences()` is called with a `null` end.
	 * A private implementation detail — callers pass `null`, not this value.
	 */
	const MAX_DATETIME = '2099-12-31 23:59:59';

	/**
	 * Get normalized occurrence DTOs for a date range, sorted by start.
	 *
	 * @param string|null $start   Range start, naive 'Y-m-d H:i:s' site-local,
	 *                             or null for an open-ended (unbounded) start.
	 * @param string|null $end     Range end, naive 'Y-m-d H:i:s' site-local,
	 *                             or null for an open-ended (unbounded) end.
	 * @param array       $filters {
	 *     Optional filters.
	 *
	 *     @type int[]  $categories           Category term IDs (OR'd with any
	 *                                        category-type data sources on the
	 *                                        given event sources).
	 *     @type string[] $event_source_slugs Event source slugs whose iCal/API
	 *                                        streams and category filters are
	 *                                        merged in.
	 *     @type bool   $include_drafts       Include draft posts. Events
	 *                                        drafted in Fair Events stay
	 *                                        excluded.
	 *     @type bool   $include_all_statuses Include posts of any status
	 *                                        (supersedes include_drafts) and
	 *                                        events drafted in Fair Events.
	 *                                        For authenticated admin
	 *                                        surfaces only.
	 *     @type bool   $follow_page_language Show each local event through its
	 *                                        linked post in the page's Polylang
	 *                                        language and leave out events
	 *                                        without one. Default false: the
	 *                                        primary post, whatever its
	 *                                        language.
	 *     @type bool   $show_untranslated    With follow_page_language, keep
	 *                                        events without such a post,
	 *                                        through their published primary
	 *                                        post.
	 * }
	 * @return array[] Flat array of occurrence DTOs, sorted by 'start' ASC.
	 */
	public function get_occurrences( $start = null, $end = null, $filters = array() ) {
		$start = null !== $start ? $start : self::MIN_DATETIME;
		$end   = null !== $end ? $end : self::MAX_DATETIME;

		$filters = array_merge(
			array(
				'categories'           => array(),
				'event_source_slugs'   => array(),
				'include_drafts'       => false,
				'include_all_statuses' => false,
				'follow_page_language' => false,
				'show_untranslated'    => false,
			),
			$filters
		);

		list( $external_occurrences, $source_category_ids ) = $this->get_external_stream(
			$start,
			$end,
			$filters['event_source_slugs']
		);

		$category_ids = array_values(
			array_unique(
				array_map( 'intval', array_merge( $filters['categories'], $source_category_ids ) )
			)
		);

		$local_occurrences = $this->get_local_stream(
			$start,
			$end,
			$category_ids,
			$filters['include_drafts'],
			$filters['include_all_statuses'],
			$filters['follow_page_language'],
			$filters['show_untranslated']
		);

		$occurrences = array_merge( $local_occurrences, $external_occurrences );

		usort(
			$occurrences,
			function ( $a, $b ) {
				return strcmp( $a['start'], $b['start'] );
			}
		);

		return $occurrences;
	}

	/**
	 * Expand a flat occurrence list into per-day buckets over a range,
	 * marking first/last day for multi-day spans and sorting each day by
	 * start time. Used by day-grid consumers (calendar/week blocks); REST
	 * and list consumers use the flat list from get_occurrences() directly.
	 *
	 * @param array[] $occurrences  Flat DTO list, as returned by get_occurrences().
	 * @param string  $range_start  Range start, naive 'Y-m-d H:i:s' or 'Y-m-d'.
	 * @param string  $range_end    Range end, naive 'Y-m-d H:i:s' or 'Y-m-d'.
	 * @return array<string, array[]> Map of 'Y-m-d' => DTOs (each with
	 *                                'is_first_day'/'is_last_day' added),
	 *                                sorted by start time within each day.
	 */
	public static function group_by_day( array $occurrences, $range_start, $range_end ) {
		$range_start_date = DateHelper::local_date( $range_start );
		$range_end_date   = DateHelper::local_date( $range_end );

		$by_day = array();

		foreach ( $occurrences as $occurrence ) {
			// Place by the canonical dates, so a date without times still
			// covers each of its days.
			if ( ! empty( $occurrence['timing']['start_date'] ) ) {
				$start_date = $occurrence['timing']['start_date'];
				$end_date   = $occurrence['timing']['end_date'] ?? $start_date;
			} else {
				$start_date = DateHelper::local_date( $occurrence['start'] );
				$end_date   = ! empty( $occurrence['end'] ) ? DateHelper::local_date( $occurrence['end'] ) : $start_date;
			}

			$loop_date = max( $start_date, $range_start_date );
			$last_date = min( $end_date, $range_end_date );

			while ( $loop_date <= $last_date ) {
				if ( ! isset( $by_day[ $loop_date ] ) ) {
					$by_day[ $loop_date ] = array();
				}

				$by_day[ $loop_date ][] = array_merge(
					$occurrence,
					array(
						'is_first_day' => $loop_date === $start_date,
						'is_last_day'  => $loop_date === $end_date,
					)
				);

				$loop_date = DateHelper::next_date( $loop_date );
			}
		}

		foreach ( $by_day as &$day_occurrences ) {
			usort(
				$day_occurrences,
				function ( $a, $b ) {
					return strcmp( $a['start'], $b['start'] );
				}
			);
		}
		unset( $day_occurrences );

		return $by_day;
	}

	/**
	 * Local stream: post-linked and standalone rows from the fair_event_dates
	 * table, filtered by enabled post types, post status, and categories.
	 *
	 * @param string $start                 Range start, naive site-local.
	 * @param string $end                   Range end, naive site-local.
	 * @param int[]  $category_ids          Category term IDs to filter by (empty = no filter).
	 * @param bool   $include_drafts        Include draft posts.
	 * @param bool   $include_all_statuses  Include posts of any status and drafted events.
	 * @param bool   $follow_page_language  Show events through their post in the page's language.
	 * @param bool   $show_untranslated     Keep events without such a post.
	 * @return array[] Occurrence DTOs.
	 */
	private function get_local_stream( $start, $end, $category_ids, $include_drafts, $include_all_statuses, $follow_page_language, $show_untranslated ) {
		$rows               = EventDates::get_for_date_range( $start, $end, $include_all_statuses );
		$enabled_post_types = Settings::get_enabled_post_types();
		$displayed_post_ids = $follow_page_language ? QueryHelper::displayed_post_ids( $enabled_post_types, $show_untranslated ) : null;
		$related            = $this->load_related( $rows, $displayed_post_ids );

		// The categories a displayed post is matched against, in its language.
		$post_category_ids = $category_ids;
		if ( null !== $displayed_post_ids ) {
			$post_category_ids = $show_untranslated ? QueryHelper::expand_categories( $category_ids ) : QueryHelper::resolve_categories( $category_ids );
		}
		$site_host = wp_parse_url( get_site_url(), PHP_URL_HOST );

		$occurrences = array();

		foreach ( $rows as $row ) {
			$resolved_event_id = $row->get_resolved_event_id();

			if ( $resolved_event_id && null !== $displayed_post_ids ) {
				$resolved_event_id = $this->displayed_post_id( $row, $displayed_post_ids );
				if ( ! $resolved_event_id ) {
					continue;
				}
			}

			if ( $resolved_event_id ) {
				$occurrence = $this->format_post_occurrence(
					$row,
					$resolved_event_id,
					$enabled_post_types,
					$include_drafts,
					$include_all_statuses,
					$post_category_ids,
					$site_host,
					$related
				);
			} else {
				$occurrence = $this->format_standalone_occurrence( $row, $category_ids, $site_host, $related );
				if ( null !== $occurrence && null !== $displayed_post_ids ) {
					$occurrence = $this->localize_standalone_occurrence( $row, $occurrence, $displayed_post_ids, $show_untranslated );
				}
			}

			if ( null !== $occurrence ) {
				$occurrences[] = $occurrence;
			}
		}

		return $occurrences;
	}

	/**
	 * The post displayed for a row, from QueryHelper::displayed_post_ids().
	 *
	 * @param EventDates      $row                Event date row.
	 * @param array<int, int> $displayed_post_ids Post IDs keyed by single or master row ID.
	 * @return int|null Post ID, or null when the event has none to display.
	 */
	private function displayed_post_id( EventDates $row, array $displayed_post_ids ) {
		return $displayed_post_ids[ (int) ( $row->master_id ? $row->master_id : $row->id ) ] ?? null;
	}

	/**
	 * Make a standalone occurrence follow the page's language: an event with
	 * its own title that only links to local pages links to the displayed one.
	 * Without one it is left out, or, when untranslated events are shown,
	 * keeps its link unless that page is not published.
	 *
	 * @param EventDates      $row                Event date row.
	 * @param array           $occurrence         Its occurrence DTO.
	 * @param array<int, int> $displayed_post_ids See displayed_post_id().
	 * @param bool            $show_untranslated  Keep events without a displayed post.
	 * @return array|null Occurrence DTO, or null if filtered out.
	 */
	private function localize_standalone_occurrence( EventDates $row, array $occurrence, array $displayed_post_ids, $show_untranslated ) {
		$linked_post_id = 'external' === $row->link_type ? null : $row->get_primary_linked_post_id();
		if ( ! $linked_post_id ) {
			return $occurrence;
		}

		$displayed_post_id = $this->displayed_post_id( $row, $displayed_post_ids );
		if ( $displayed_post_id ) {
			$occurrence['url'] = $row->get_display_url( true, $displayed_post_id );
			return $occurrence;
		}

		if ( ! $show_untranslated ) {
			return null;
		}

		if ( 'publish' !== get_post_status( $linked_post_id ) ) {
			$occurrence['url'] = null;
		}

		return $occurrence;
	}

	/**
	 * Load what the formatters read for each row — linked posts with their
	 * terms and meta, category selections, venues — for the whole range at
	 * once, so the number of queries doesn't grow with the occurrences.
	 *
	 * Scoped to this call: the custom-table data is returned, not cached;
	 * posts, terms and meta go to WordPress's own object cache.
	 *
	 * @param EventDates[]         $rows               Event date rows in the range.
	 * @param array<int, int>|null $displayed_post_ids Posts displayed instead of the primary
	 *                                                 ones, see displayed_post_id().
	 * @return array{category_ids: array<int, int[]>, venues: array<int, Venue|null>, displayed_post_ids: array<int, int>|null}
	 */
	private function load_related( array $rows, $displayed_post_ids = null ) {
		EventDates::preload_linked_post_ids( $rows );

		$post_ids  = array();
		$venue_ids = array();
		foreach ( $rows as $row ) {
			$post_ids[]  = $row->get_resolved_event_id();
			$post_ids[]  = $row->get_primary_linked_post_id();
			$post_ids[]  = null !== $displayed_post_ids ? $this->displayed_post_id( $row, $displayed_post_ids ) : null;
			$venue_ids[] = $row->venue_id;
		}

		$post_ids = array_values( array_unique( array_filter( array_map( 'intval', $post_ids ) ) ) );
		if ( ! empty( $post_ids ) ) {
			_prime_post_caches( $post_ids, true, true );
		}

		// Needs the post term cache primed above for the legacy fallback.
		$category_ids = EventDates::get_category_ids_for_rows( $rows );

		$term_ids = array_unique( array_merge( array(), ...array_values( $category_ids ) ) );
		if ( ! empty( $term_ids ) ) {
			_prime_term_caches( $term_ids, false );
		}

		return array(
			'category_ids'       => $category_ids,
			'venues'             => Venue::get_by_ids( $venue_ids ),
			'displayed_post_ids' => $displayed_post_ids,
		);
	}

	/**
	 * Build a DTO for a post-linked row, or null if it's filtered out.
	 *
	 * @param EventDates $row                   Event date row.
	 * @param int        $event_id              Linked post to display: the resolved one or a translation.
	 * @param string[]   $enabled_post_types    Post types eligible for the feed.
	 * @param bool       $include_drafts        Include draft posts.
	 * @param bool       $include_all_statuses  Include posts of any status.
	 * @param int[]      $category_ids          Category term IDs to filter by.
	 * @param string     $site_host             Host for uid construction.
	 * @param array      $related               Bulk-loaded data, see load_related().
	 * @return array|null Occurrence DTO, or null if filtered out.
	 */
	private function format_post_occurrence( EventDates $row, $event_id, $enabled_post_types, $include_drafts, $include_all_statuses, $category_ids, $site_host, $related ) {
		$post = get_post( $event_id );

		if ( ! $post || ! in_array( $post->post_type, $enabled_post_types, true ) ) {
			return null;
		}

		$is_draft = 'publish' !== $post->post_status;

		if ( $is_draft && ! $include_drafts && ! $include_all_statuses ) {
			return null;
		}

		$post_terms        = get_the_terms( $event_id, 'category' );
		$post_category_ids = is_array( $post_terms ) ? wp_list_pluck( $post_terms, 'term_id' ) : array();
		// The event's own selection describes its primary post; a translation
		// has its own categories.
		$selected_category_ids = (int) $row->get_resolved_event_id() === (int) $event_id
			? ( $related['category_ids'][ $row->id ] ?? array() )
			: $post_category_ids;

		if ( ! empty( $category_ids ) && empty( array_intersect( $selected_category_ids, $category_ids ) ) ) {
			return null;
		}

		// Named explicitly only when the list follows the page's language, so
		// an event with its own title links to that same post.
		$display_post_id = null !== $related['displayed_post_ids'] ? $event_id : null;

		$range = EventTiming::range_keys( $row->get_timing() );
		// A password-protected event stays listed, as WordPress lists its
		// title, but its content never reaches public feeds or summaries.
		$description = '';
		if ( '' === $post->post_password ) {
			if ( has_excerpt( $event_id ) ) {
				$description = get_the_excerpt( $event_id );
			} elseif ( $post->post_content ) {
				$description = wp_trim_words( wp_strip_all_tags( $post->post_content ), 30 );
			}
		}

		return array(
			'uid'             => 'fair_event_' . $event_id . '_' . $row->id . '@' . $site_host,
			'event_date_id'   => (int) $row->id,
			'event_id'        => (int) $event_id,
			'occurrence_type' => $row->occurrence_type,
			'series_id'       => EventsListSeries::series_id_for_row( $row ),
			'title'           => $row->get_display_title( $display_post_id ),
			'description'     => $description,
			'start'           => $range['start'],
			'end'             => $range['end'],
			'all_day'         => (bool) $row->all_day,
			'timing'          => $row->get_timing(),
			'calendar_export' => EventTiming::is_calendar_exportable( $row->get_timing() ),
			'url'             => $row->get_display_url( true, $display_post_id ),
			'categories'      => $this->get_category_objects( $post_category_ids ),
			'source'          => 'post',
			'link_type'       => $row->link_type,
			'is_draft'        => $is_draft || $row->is_event_draft(),
			'source_color'    => null,
			'location'        => EventLocation::resolve( $row, $row->get_resolved_event_id(), $related['venues'] ),
		);
	}

	/**
	 * Build a DTO for a standalone row, or null if it's filtered out.
	 *
	 * @param EventDates $row          Event date row.
	 * @param int[]      $category_ids Category term IDs to filter by.
	 * @param string     $site_host    Host for uid construction.
	 * @param array      $related      Bulk-loaded data, see load_related().
	 * @return array|null Occurrence DTO, or null if filtered out.
	 */
	private function format_standalone_occurrence( EventDates $row, $category_ids, $site_host, $related ) {
		$row_category_ids = $related['category_ids'][ $row->id ] ?? array();

		if ( ! empty( $category_ids ) && empty( array_intersect( $row_category_ids, $category_ids ) ) ) {
			return null;
		}

		$range = EventTiming::range_keys( $row->get_timing() );

		return array(
			'uid'             => 'standalone_' . $row->id . '@' . $site_host,
			'event_date_id'   => (int) $row->id,
			'event_id'        => null,
			'occurrence_type' => $row->occurrence_type,
			'series_id'       => EventsListSeries::series_id_for_row( $row ),
			'title'           => $row->get_display_title(),
			'description'     => '',
			'start'           => $range['start'],
			'end'             => $range['end'],
			'all_day'         => (bool) $row->all_day,
			'timing'          => $row->get_timing(),
			'calendar_export' => EventTiming::is_calendar_exportable( $row->get_timing() ),
			'url'             => $row->get_display_url( true ),
			'categories'      => $this->get_category_objects( $row_category_ids ),
			'source'          => 'standalone',
			'link_type'       => $row->link_type,
			'attendance_mode' => $row->attendance_mode,
			'is_draft'        => $row->is_event_draft(),
			'source_color'    => null,
			'location'        => EventLocation::resolve( $row, null, $related['venues'] ),
		);
	}

	/**
	 * Resolve term IDs to {id, name, slug} objects, dropping any that no
	 * longer exist.
	 *
	 * @param int[] $term_ids Category term IDs.
	 * @return array[] Array of ['id','name','slug'].
	 */
	private function get_category_objects( $term_ids ) {
		$categories = array();

		foreach ( $term_ids as $term_id ) {
			$term = get_term( (int) $term_id, 'category' );
			if ( $term && ! is_wp_error( $term ) ) {
				$categories[] = array(
					'id'   => $term->term_id,
					'name' => $term->name,
					'slug' => $term->slug,
				);
			}
		}

		return $categories;
	}

	/**
	 * External stream: iCal/Fair Events API events from the given event
	 * sources' data sources, plus any category filter contributed by their
	 * 'categories' data sources (merged into the local stream's filter by
	 * the caller — local events are always included; categories, when
	 * configured, only narrow them, mirroring the pre-#1093 behavior).
	 *
	 * @param string   $start               Range start, naive site-local.
	 * @param string   $end                 Range end, naive site-local.
	 * @param string[] $event_source_slugs  Event source slugs.
	 * @return array{0: array[], 1: int[]} [occurrence DTOs, merged category term IDs].
	 */
	private function get_external_stream( $start, $end, $event_source_slugs ) {
		$occurrences  = array();
		$category_ids = array();

		if ( empty( $event_source_slugs ) ) {
			return array( $occurrences, $category_ids );
		}

		$repository = new EventSourceRepository();

		foreach ( $event_source_slugs as $slug ) {
			if ( ! is_string( $slug ) ) {
				continue;
			}

			$source = $repository->get_by_slug( $slug );

			if ( ! $source || ! $source['enabled'] ) {
				continue;
			}

			foreach ( $source['data_sources'] as $data_source ) {
				$type = $data_source['source_type'] ?? '';

				if ( 'ical_url' === $type ) {
					$url = $data_source['config']['url'] ?? '';
					if ( empty( $url ) ) {
						continue;
					}

					$color    = $data_source['config']['color'] ?? '#4caf50';
					$fetched  = ICalParser::fetch_and_parse( $url );
					$filtered = ICalParser::filter_events_for_month( $fetched, $start, $end );

					foreach ( $filtered as $event ) {
						$occurrences[] = $this->format_external_occurrence( $event, 'ical', $color );
					}
				} elseif ( 'fair_events_api' === $type ) {
					$url = $data_source['config']['url'] ?? '';
					if ( empty( $url ) ) {
						continue;
					}

					$color     = $data_source['config']['color'] ?? '#4caf50';
					$api_start = DateHelper::local_date( $start );
					$api_end   = DateHelper::local_date( $end );
					$fetched   = FairEventsApiParser::fetch_and_parse( $url, $api_start, $api_end );
					$filtered  = FairEventsApiParser::filter_events_for_month( $fetched, $start, $end );

					foreach ( $filtered as $event ) {
						$occurrences[] = $this->format_external_occurrence( $event, 'api', $color );
					}
				} elseif ( 'categories' === $type ) {
					$ids = $data_source['config']['category_ids'] ?? array();
					if ( ! empty( $ids ) ) {
						$category_ids = array_merge( $category_ids, $ids );
					}
				}
			}
		}

		return array( $occurrences, array_unique( array_map( 'intval', $category_ids ) ) );
	}

	/**
	 * Build a DTO for an external (iCal/API) event.
	 *
	 * @param array  $event  Event data from ICalParser or FairEventsApiParser.
	 * @param string $source 'ical' or 'api'.
	 * @param string $color  Source color (hex).
	 * @return array Occurrence DTO.
	 */
	private function format_external_occurrence( array $event, $source, $color ) {
		$start  = $event['start'] ?? '';
		$end    = ! empty( $event['end'] ) ? $event['end'] : $start;
		$timing = isset( $event['timing'] ) && is_array( $event['timing'] )
			? $event['timing']
			: EventTiming::from_datetimes( $start, $end, ! empty( $event['all_day'] ) );

		return array(
			'uid'             => $event['uid'] ?? md5( $start . ( $event['summary'] ?? '' ) ),
			'event_date_id'   => null,
			'event_id'        => null,
			'occurrence_type' => 'external',
			'series_id'       => null,
			'title'           => $event['summary'] ?? '',
			'description'     => $event['description'] ?? '',
			'start'           => $start,
			'end'             => $end,
			'all_day'         => (bool) ( $event['all_day'] ?? false ),
			'timing'          => $timing,
			'calendar_export' => EventTiming::is_calendar_exportable( $timing ),
			'url'             => $event['url'] ?? '',
			'categories'      => array(),
			'source'          => $source,
			'is_draft'        => false,
			'source_color'    => $color,
			'location'        => $event['location'] ?? null,
		);
	}
}
