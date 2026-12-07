<?php
/**
 * Schema.org Event JSON-LD shaping
 *
 * Pure, static helpers for building Schema.org `Event` structures — shared
 * between the single-event JSON-LD emitted on wp_head (OpenGraphHooks) and
 * the `ItemList` JSON-LD emitted by the calendar/week blocks, so both stay
 * in sync with a single source of truth.
 *
 * @package FairEvents
 */

namespace FairEvents\Helpers;

use FairEvents\Models\EventDates;
use FairEvents\Models\TicketOption;
use FairEvents\Models\TicketOptionPrice;
use FairEvents\Models\TicketTypeActivity;
use FairEvents\Services\ActivityOptionPriceResolver;
use FairEvents\Services\ALaCartaPricing;
use FairEvents\Services\ActivitySelection;
use FairEvents\Services\EventSchedule;
use FairEvents\Services\OfferCapacity;
use FairEvents\Services\TicketAvailability;
use FairEventsShared\Helpers\DisplayText;
use FairEventsShared\LineItemTotals;
use FairEventsShared\Money;

defined( 'WPINC' ) || die;

/**
 * Builds Schema.org Event/ItemList JSON-LD structures.
 */
class EventSchema {

	/**
	 * Build the full Schema.org Event object for a single event page.
	 *
	 * @param EventDates  $event_date Event date object.
	 * @param int         $post_id    Linked post ID.
	 * @param string|null $url        URL to report, e.g. a per-occurrence canonical.
	 *                                Defaults to the post's plain permalink.
	 * @return array|null Event object (without `@context`), or null when there is no start date.
	 */
	public static function event_to_jsonld( EventDates $event_date, $post_id, $url = null ) {
		$dates = self::timing_to_dates( $event_date->get_timing() );
		if ( ! $dates ) {
			return null;
		}

		$post = get_post( $post_id );

		$data = array(
			'@type'       => 'Event',
			// JSON-LD is plain text: decode stored entities once (#2300).
			'name'        => DisplayText::decode( self::get_title( $post, $event_date ) ),
			'startDate'   => $dates['start'],
			'url'         => $url ?? get_permalink( $post_id ),
			'eventStatus' => 'cancelled' === $event_date->status
				? 'https://schema.org/EventCancelled'
				: 'https://schema.org/EventScheduled',
		);

		if ( isset( $dates['end'] ) ) {
			$data['endDate'] = $dates['end'];
		}

		$description = self::get_description( $post );
		if ( $description ) {
			$data['description'] = $description;
		}

		$image_url = self::get_image_url( $post_id );
		if ( $image_url ) {
			$data['image'] = $image_url;
		}

		$location_data               = self::get_jsonld_location( $event_date, $post_id );
		$data['location']            = $location_data['location'];
		$data['eventAttendanceMode'] = $location_data['attendance_mode'];

		$offers = self::get_jsonld_offers( $event_date, $post_id );
		if ( ! empty( $offers ) ) {
			$data['offers'] = $offers;

			if ( self::is_free_offer_set( $offers ) ) {
				$data['isAccessibleForFree'] = true;
			}
		}

		/**
		 * Filters the `organizer` of an event's JSON-LD.
		 *
		 * Defaults to the sitewide organizer reference. Fair Events
		 * Experimental replaces it with the organizer assigned to the event
		 * (#2305); a generated occurrence is passed as it is, so callbacks
		 * resolve it to its series themselves.
		 *
		 * @param array      $organizer  Organizer object.
		 * @param EventDates $event_date Event date the JSON-LD describes.
		 * @param int        $post_id    Linked post ID.
		 */
		$data['organizer'] = apply_filters( 'fair_events_event_jsonld_organizer', OrganizationSchema::organizer_ref(), $event_date, $post_id );

		return $data;
	}

	/**
	 * Build a lean Schema.org Event object from an EventFeedProvider occurrence
	 * DTO, for use inside an `ItemList`.
	 *
	 * Carries `name`, `startDate`, `endDate`, `url`, `description`, and
	 * `location` (built from the DTO's carried neutral location, when
	 * present, for every source). Does not include
	 * `offers`/`organizer`/`image`/`eventStatus`; those stay single-page-only.
	 *
	 * @param array $dto Occurrence DTO, as returned by EventFeedProvider::get_occurrences().
	 * @return array|null Event object, or null when the DTO has no start.
	 */
	public static function occurrence_to_jsonld( array $dto ) {
		$timing = isset( $dto['timing'] ) && is_array( $dto['timing'] )
			? $dto['timing']
			: EventTiming::from_datetimes( $dto['start'] ?? null, $dto['end'] ?? null, ! empty( $dto['all_day'] ) );
		$dates  = self::timing_to_dates( $timing );
		if ( ! $dates ) {
			return null;
		}

		$event = array(
			'@type'     => 'Event',
			'name'      => DisplayText::decode( $dto['title'] ?? '' ),
			'startDate' => $dates['start'],
			'url'       => $dto['url'],
		);

		if ( isset( $dates['end'] ) ) {
			$event['endDate'] = $dates['end'];
		}

		if ( ! empty( $dto['description'] ) ) {
			$event['description'] = $dto['description'];
		}

		if ( ! empty( $dto['location'] ) ) {
			$event['location'] = self::location_to_jsonld( $dto['location'] );
		}

		return $event;
	}

	/**
	 * Schema.org start and end values for a timing, shared with the Open
	 * Graph event tags.
	 *
	 * A supplied time gives an ISO 8601 datetime with the site's offset. A
	 * missing time, or an all-day event, gives the bare date ('Y-m-d'),
	 * which Schema.org accepts, so no time is ever invented. The end is
	 * omitted for a single-day timed event without an end time, as it was
	 * for an event without an end.
	 *
	 * @param array $timing Canonical timing (see EventTiming).
	 * @return array{start: string, end?: string}|null Values, or null for an undated event.
	 */
	public static function timing_to_dates( array $timing ) {
		$timing = array_merge( EventTiming::undated(), $timing );

		if ( empty( $timing['start_date'] ) ) {
			return null;
		}

		$end_date = $timing['end_date'] ?? $timing['start_date'];
		$dates    = array(
			'start' => self::date_value( $timing['start_date'], $timing['all_day'] ? null : $timing['start_time'] ),
		);

		if ( ! $timing['all_day'] && null !== $timing['end_time'] ) {
			$dates['end'] = self::date_value( $end_date, $timing['end_time'] );
		} elseif ( $timing['all_day'] || $end_date !== $timing['start_date'] ) {
			$dates['end'] = $end_date;
		}

		return $dates;
	}

	/**
	 * A date, or a site-local datetime when the time is known.
	 *
	 * @param string      $date Date ('Y-m-d').
	 * @param string|null $time Time ('H:i:s'), or null.
	 * @return string 'Y-m-d' or an ISO 8601 datetime.
	 */
	private static function date_value( $date, $time ) {
		return null === $time ? $date : DateHelper::local_to_iso8601( $date . ' ' . $time );
	}

	/**
	 * Build a Schema.org `ItemList` of `ListItem` → `Event` entries from a flat
	 * occurrence list.
	 *
	 * @param array[] $occurrences Flat DTO list, as returned by EventFeedProvider::get_occurrences().
	 * @return array|null ItemList object (with `@context`), or null when there are no valid occurrences.
	 */
	public static function item_list_from_occurrences( array $occurrences ) {
		$list_items = array();
		$position   = 1;

		foreach ( $occurrences as $occurrence ) {
			$event = self::occurrence_to_jsonld( $occurrence );
			if ( null === $event ) {
				continue;
			}

			$list_items[] = array(
				'@type'    => 'ListItem',
				'position' => $position,
				'item'     => $event,
			);

			++$position;
		}

		if ( empty( $list_items ) ) {
			return null;
		}

		return array(
			'@context'        => 'https://schema.org',
			'@type'           => 'ItemList',
			'itemListElement' => $list_items,
		);
	}

	/**
	 * Get the display title for an event.
	 *
	 * @param \WP_Post   $post       Post object.
	 * @param EventDates $event_date Event date object.
	 * @return string Title string.
	 */
	public static function get_title( $post, EventDates $event_date ) {
		$title = $event_date->get_display_title();

		if ( ! $title ) {
			$title = $post->post_title;
		}

		return $title;
	}

	/**
	 * Get the description for an event.
	 *
	 * @param \WP_Post $post Post object.
	 * @return string Description string.
	 */
	public static function get_description( $post ) {
		$excerpt = get_the_excerpt( $post );

		if ( $excerpt ) {
			return $excerpt;
		}

		return wp_trim_words( wp_strip_all_tags( $post->post_content ), 30, '...' );
	}

	/**
	 * Get the featured image URL for an event.
	 *
	 * @param int $post_id Post ID.
	 * @return string|null Image URL or null.
	 */
	public static function get_image_url( $post_id ) {
		$thumbnail_id = get_post_thumbnail_id( $post_id );
		if ( ! $thumbnail_id ) {
			return null;
		}

		$url = wp_get_attachment_url( $thumbnail_id );
		return $url ? $url : null;
	}

	/**
	 * Build Schema.org location object for JSON-LD, guaranteeing a valid
	 * `location` node (never null) and reporting the attendance mode.
	 *
	 * @param EventDates $event_date Event date object.
	 * @param int        $post_id    Post ID.
	 * @return array{location: array, attendance_mode: string} Location data and eventAttendanceMode value.
	 */
	public static function get_jsonld_location( EventDates $event_date, $post_id ) {
		$neutral = EventLocation::resolve( $event_date, $post_id );
		$mode    = $neutral['mode'] ?? 'in_person';

		$attendance_mode_map = array(
			'online' => 'https://schema.org/OnlineEventAttendanceMode',
			'hybrid' => 'https://schema.org/MixedEventAttendanceMode',
		);

		return array(
			'location'        => self::location_to_jsonld( $neutral ),
			'attendance_mode' => $attendance_mode_map[ $mode ] ?? 'https://schema.org/OfflineEventAttendanceMode',
		);
	}

	/**
	 * Map a neutral location shape (EventLocation::resolve()) to a
	 * Schema.org location node, guaranteeing a valid, never-null result via
	 * a site-name backstop.
	 *
	 * - `in_person` (or empty/null) → a single `Place` node.
	 * - `online` → a single `VirtualLocation` node.
	 * - `hybrid` → an array of both a `Place` and a `VirtualLocation` node
	 *   (search engines require both entries for a hybrid event).
	 *
	 * @param array|null $neutral Neutral location shape, or null when nothing resolved.
	 * @return array|array[] Schema.org location node, or an array of two nodes for hybrid.
	 */
	public static function location_to_jsonld( $neutral ) {
		$mode = $neutral['mode'] ?? 'in_person';

		if ( 'online' === $mode ) {
			return array(
				'@type' => 'VirtualLocation',
				'url'   => $neutral['joining_url'] ?? '',
			);
		}

		$place = self::place_jsonld( $neutral );

		if ( 'hybrid' === $mode ) {
			return array(
				$place,
				array(
					'@type' => 'VirtualLocation',
					'url'   => $neutral['joining_url'] ?? '',
				),
			);
		}

		return $place;
	}

	/**
	 * Build the Schema.org `Place` node from a neutral location shape's
	 * physical fields, falling back to the site name when none resolved.
	 *
	 * @param array|null $neutral Neutral location shape, or null.
	 * @return array Schema.org `Place` node.
	 */
	private static function place_jsonld( $neutral ) {
		if ( empty( $neutral['name'] ) && empty( $neutral['address'] ) ) {
			return array(
				'@type' => 'Place',
				'name'  => get_bloginfo( 'name' ),
			);
		}

		$location = array(
			'@type' => 'Place',
			'name'  => ! empty( $neutral['name'] ) ? $neutral['name'] : $neutral['address'],
		);

		if ( ! empty( $neutral['address'] ) ) {
			$location['address'] = array(
				'@type' => 'PostalAddress',
				'name'  => $neutral['address'],
			);
		}

		if ( ! empty( $neutral['latitude'] ) && ! empty( $neutral['longitude'] ) ) {
			$location['geo'] = array(
				'@type'     => 'GeoCoordinates',
				'latitude'  => $neutral['latitude'],
				'longitude' => $neutral['longitude'],
			);
		}

		return $location;
	}

	/**
	 * Build Schema.org Offer objects for JSON-LD from the ticketing models.
	 *
	 * A type with an explicit price row for the selected window yields an
	 * `Offer` — price "0" for a stored zero row (advertising the event as
	 * `isAccessibleForFree`), a positive amount otherwise. A type with no
	 * explicit row for the selected window is unavailable, not free (issue
	 * #1624), and yields nothing.
	 *
	 * Sale-period resolution reuses TicketAvailability's pure primitives —
	 * the same position-aware lazy-boundary resolution the purchase form
	 * (event-signup/render.php, get-tickets) relies on: a missing first
	 * start resolves to the earlier of the event/series' creation day and
	 * today (while still before its end) and a missing last end resolves to
	 * the day after the event/series' final active occurrence. When neither the event nor its series has a usable date to
	 * anchor that default, the window stays unresolved and no offer is
	 * shown — an event with no discoverable schedule must never be
	 * advertised as having an unlimited sale window. Unlike the purchase
	 * form, the active-period lookup here does *not* use the `continues`
	 * fallback: JSON-LD must show no offer once a sale has genuinely closed,
	 * even though the purchase form itself keeps such an event purchasable
	 * (see EventSchema #1381 decision). Without any sale period there is no
	 * price row and therefore no offer. Every emitted offer carries
	 * `validFrom`: the selected period's start, explicit or inferred
	 * (issue #1841).
	 *
	 * A type that requires extensions advertises its base price plus the
	 * cheapest valid extension selection, priced for the same window, or no
	 * offer when the configured extensions cannot meet the requirement
	 * (issue #1447).
	 *
	 * Availability follows public signup (issue #2082). An upcoming window's
	 * offers carry `validFrom` and no `availability`. During an open window
	 * an offer is `InStock` when one ticket of its type can be bought, and
	 * `SoldOut` when the event date (every covered date for a whole-series
	 * ticket), the ticket type or the required extensions have no place left;
	 * a sold-out offer keeps the price of its cheapest configured selection.
	 * Places are read, never locked.
	 *
	 * Everything is behind class_exists() guards since a fair-events-only
	 * site (without ticketing) must not fatal.
	 *
	 * @param EventDates $event_date Event date object.
	 * @param int        $post_id    Post ID.
	 * @return array Offer objects (empty when ticketing is unavailable, or every
	 *               type is a paid ticket with sales closed).
	 */
	public static function get_jsonld_offers( EventDates $event_date, $post_id ) {
		if ( ! class_exists( \FairEvents\Models\TicketType::class )
			|| ! class_exists( \FairEvents\Models\TicketPrice::class )
			|| ! class_exists( \FairEvents\Models\TicketSalePeriod::class ) ) {
			return array();
		}

		// Pivot to the series master for generated occurrences — pricing lives
		// there, same as get-tickets/render.php.
		$pricing_event_date_id = $event_date->id;
		if ( 'generated' === $event_date->occurrence_type && ! empty( $event_date->master_id ) ) {
			$pricing_event_date_id = (int) $event_date->master_id;
		}

		$ticket_types = \FairEvents\Models\TicketType::get_all_by_event_date_id( $pricing_event_date_id );
		if ( empty( $ticket_types ) ) {
			return array();
		}

		$all_prices   = \FairEvents\Models\TicketPrice::get_all_by_event_date_id( $pricing_event_date_id );
		$sale_periods = \FairEvents\Models\TicketSalePeriod::get_all_by_event_date_id( $pricing_event_date_id );

		$now         = current_time( 'mysql' );
		$default_end = TicketAvailability::compute_default_sale_end( EventDates::get_last_occurrence_boundary( $pricing_event_date_id ) );
		$periods     = TicketAvailability::resolve_periods(
			$sale_periods,
			$now,
			$default_end,
			TicketAvailability::resolve_default_sale_start( $pricing_event_date_id, $now )
		);

		// Availability is reported only while the selected window is open;
		// an upcoming window advertises its price and validFrom alone.
		$window          = self::offer_window( $periods, $now );
		$selected_period = $window ? $window['period'] : null;
		$on_sale         = $window && $window['on_sale'];

		// Price for each type inside the selected window.
		$price_by_type_id = array();
		if ( $selected_period ) {
			foreach ( $all_prices as $price ) {
				if ( (int) $price->sale_period_id === (int) $selected_period->id ) {
					$price_by_type_id[ (int) $price->ticket_type_id ] = (float) $price->price;
				}
			}
		}

		// Only enabled, priced types can become offers, so only they are
		// worth a capacity count.
		$offer_types = array_values(
			array_filter(
				$ticket_types,
				static function ( $ticket_type ) use ( $price_by_type_id, $now ) {
					return isset( $price_by_type_id[ (int) $ticket_type->id ] )
						&& TicketAvailability::is_ticket_type_enabled( $ticket_type, $now );
				}
			)
		);

		$capacity = $on_sale ? new OfferCapacity( (int) $event_date->id ) : null;

		// Required extensions are part of the minimum signup cost (issue
		// #1447). They are priced for the same selected window, so an
		// upcoming ticket price never mixes with today's extension prices.
		$configured_extensions = null;
		$available_extensions  = array();
		$own_extensions        = array();
		foreach ( $offer_types as $ticket_type ) {
			if ( ! self::requires_extensions( $ticket_type ) ) {
				continue;
			}

			// An A la carta ticket is priced with the activities it offers,
			// not the event-wide ones (#2600).
			if ( ALaCartaPricing::is_a_la_carta( $ticket_type ) ) {
				$own_rows = self::a_la_carta_extension_options( $ticket_type, $selected_period );

				$own_extensions[ (int) $ticket_type->id ] = array_column( $own_rows, 'price' );
				if ( $capacity ) {
					$available_extensions[ (int) $ticket_type->id ] = $capacity->available_extension_prices( $own_rows, $ticket_type );
				}
				continue;
			}

			if ( null === $configured_extensions ) {
				$configured_extensions = self::configured_extension_options( $pricing_event_date_id, $selected_period );
			}

			if ( $capacity ) {
				$available_extensions[ (int) $ticket_type->id ] = $capacity->available_extension_prices( $configured_extensions, $ticket_type );
			}
		}

		$resolved = self::resolve_offer_prices(
			$ticket_types,
			$price_by_type_id,
			array_column( $configured_extensions ?? array(), 'price' ),
			$available_extensions,
			$capacity ? $capacity->sold_out_type_ids( $offer_types ) : array(),
			$own_extensions
		);

		// select_offer_period() only selects a period with a resolved start.
		$valid_from = $selected_period
			? DateHelper::local_to_iso8601( $selected_period->sale_start )
			: null;

		return self::build_offers_for_types(
			$ticket_types,
			$resolved['prices'],
			$valid_from,
			Money::site_currency(),
			get_permalink( $post_id ),
			$now,
			$on_sale,
			$resolved['sold_out']
		);
	}

	/**
	 * Pick the sale period whose prices JSON-LD advertises: the active one,
	 * else the nearest upcoming one — search crawls happen outside the sale
	 * window, so `offers` isn't empty just because sales haven't opened yet.
	 * Without a selected period no type has a price row, so no offer is
	 * emitted. Pure, DB-free.
	 *
	 * The `continues` fallback is off: a genuinely closed sale must show no
	 * offer in structured data, unlike the purchase form.
	 *
	 * @param object[] $resolved_periods Sale periods, post TicketAvailability::resolve_periods().
	 * @param string   $now              Current site datetime ('Y-m-d H:i:s').
	 * @return object|null Selected period, always with a resolved sale_start, or null.
	 */
	public static function select_offer_period( array $resolved_periods, $now ) {
		$window = self::offer_window( $resolved_periods, $now );

		return $window ? $window['period'] : null;
	}

	/**
	 * The sale period select_offer_period() picks, with whether it is open
	 * now (`on_sale`) or still upcoming. Pure, DB-free.
	 *
	 * @param object[] $resolved_periods Sale periods, post TicketAvailability::resolve_periods().
	 * @param string   $now              Current site datetime ('Y-m-d H:i:s').
	 * @return array{period: object, on_sale: bool}|null Null when no period is selected.
	 */
	public static function offer_window( array $resolved_periods, $now ) {
		$active_period = TicketAvailability::pick_active_period( $resolved_periods, $now, false );
		if ( $active_period ) {
			return array(
				'period'  => $active_period,
				'on_sale' => true,
			);
		}

		$upcoming_period = TicketAvailability::pick_upcoming_period( $resolved_periods, $now );

		return $upcoming_period
			? array(
				'period'  => $upcoming_period,
				'on_sale' => false,
			)
			: null;
	}

	/**
	 * Whether a ticket type's signup requires extensions: selection is
	 * enabled and its own minimum is positive. A zero minimum does not
	 * inherit the event-wide minimum, which applies only to signup without
	 * a ticket type.
	 *
	 * @param object $ticket_type Ticket type.
	 * @return bool
	 */
	private static function requires_extensions( $ticket_type ) {
		$rule = ActivitySelection::selection_rule( 0, $ticket_type );

		return $rule['enabled'] && $rule['minimum'] > 0;
	}

	/**
	 * Prices of the extensions a buyer could select with a ticket in the
	 * given sale period. Left out are extensions without a price in that
	 * period (unavailable, not free), those the event schedule marks as not
	 * bookable, and those full on the advertised occurrence. Participant
	 * discounts are never applied: structured data is public.
	 *
	 * @param int    $pricing_event_date_id Event date the option catalogue belongs to (the series master for a generated occurrence).
	 * @param int    $event_date_id         Occurrence whose places are counted.
	 * @param object $sale_period           Selected JSON-LD sale period (needs id).
	 * @return float[] Selectable extension prices.
	 */
	public static function selectable_extension_prices( $pricing_event_date_id, $event_date_id, $sale_period ) {
		$prices = array();
		foreach ( self::configured_extension_options( $pricing_event_date_id, $sale_period ) as $row ) {
			if ( ! ActivitySelection::is_full( $row['option'], (int) $event_date_id ) ) {
				$prices[] = $row['price'];
			}
		}

		return $prices;
	}

	/**
	 * Extensions configured for the given sale period, whatever their
	 * places: each has a price in that period and the event schedule keeps
	 * it bookable. Participant discounts are never applied: structured data
	 * is public.
	 *
	 * @param int    $pricing_event_date_id Event date the option catalogue belongs to (the series master for a generated occurrence).
	 * @param object $sale_period           Selected JSON-LD sale period (needs id).
	 * @return array[] Each: option (row with id, capacity) and price.
	 */
	public static function configured_extension_options( $pricing_event_date_id, $sale_period ) {
		$options = TicketOption::get_all_by_event_date_id( (int) $pricing_event_date_id );
		if ( empty( $options ) ) {
			return array();
		}

		$prices_by_option = array();
		foreach ( $options as $option ) {
			if ( ! empty( $option->derive_price_from_sale_period ) ) {
				foreach ( TicketOptionPrice::get_all_by_event_date_id( (int) $pricing_event_date_id ) as $price_row ) {
					$prices_by_option[ (int) $price_row->ticket_option_id ][ (int) $price_row->sale_period_id ] = (float) $price_row->price;
				}
				break;
			}
		}

		$not_bookable = EventSchedule::non_bookable_option_ids( (int) $pricing_event_date_id );

		$rows = array();
		foreach ( $options as $option ) {
			$price = ActivityOptionPriceResolver::price_for_period( $option, $sale_period, $prices_by_option[ (int) $option->id ] ?? array() );
			if ( null === $price || in_array( (int) $option->id, $not_bookable, true ) ) {
				continue;
			}

			$rows[] = array(
				'option' => $option,
				'price'  => $price,
			);
		}

		return $rows;
	}

	/**
	 * The activities an A la carta ticket offers in the given sale period:
	 * each has a price in that period for this ticket and the event schedule
	 * keeps it bookable, whatever its places. Participant discounts are never
	 * applied: structured data is public.
	 *
	 * @param object $ticket_type Ticket type (A la carta).
	 * @param object $sale_period Selected JSON-LD sale period (needs id).
	 * @return array[] Each: option (row with id, capacity) and price.
	 */
	public static function a_la_carta_extension_options( $ticket_type, $sale_period ) {
		$offered = TicketTypeActivity::get_offered_by_event_date_id( (int) $ticket_type->event_date_id )[ (int) $ticket_type->id ] ?? array();
		if ( ! $offered ) {
			return array();
		}

		$prices = array();
		foreach ( TicketTypeActivity::get_prices_by_event_date_id( (int) $ticket_type->event_date_id ) as $row ) {
			if ( $row['ticket_type_id'] === (int) $ticket_type->id && $row['sale_period_id'] === (int) $sale_period->id ) {
				$prices[ $row['ticket_option_id'] ] = $row['price'];
			}
		}

		$not_bookable = EventSchedule::non_bookable_option_ids( (int) $ticket_type->event_date_id );

		$rows = array();
		foreach ( TicketOption::get_all_by_event_date_id( (int) $ticket_type->event_date_id ) as $option ) {
			$option_id = (int) $option->id;
			if ( ! in_array( $option_id, $offered, true ) || ! isset( $prices[ $option_id ] ) || in_array( $option_id, $not_bookable, true ) ) {
				continue;
			}

			$rows[] = array(
				'option' => $option,
				'price'  => $prices[ $option_id ],
			);
		}

		return $rows;
	}

	/**
	 * Add each ticket type's cheapest valid extension selection to its base
	 * price. Pure, DB-free.
	 *
	 * Types with extensions disabled (including multi-occurrence tickets)
	 * or without a positive minimum keep their base price. A type whose
	 * requirement cannot be met is dropped, so no offer is emitted for an
	 * impossible signup. The combined total never goes below zero.
	 *
	 * @param object[] $ticket_types     Ticket types.
	 * @param float[]  $price_by_type_id Ticket-type ID => base price for the selected window.
	 * @param float[]  $extension_prices Selectable extension prices, as returned by selectable_extension_prices().
	 * @return float[] Ticket-type ID => advertised price.
	 */
	public static function add_required_extension_costs( array $ticket_types, array $price_by_type_id, array $extension_prices ) {
		return self::resolve_offer_prices( $ticket_types, $price_by_type_id, $extension_prices, array(), array() )['prices'];
	}

	/**
	 * Resolve each ticket type's advertised price and whether it is sold
	 * out. Pure, DB-free.
	 *
	 * A type requiring extensions adds the cheapest selection of its
	 * available extensions to its base price. When the configured
	 * extensions cannot meet its requirement even ignoring places, the type
	 * is dropped: no offer is emitted for an impossible signup. When only
	 * places prevent it, or the type is sold out on its own, it is sold out
	 * and priced with the cheapest configured selection, so a sold-out
	 * offer keeps a truthful price. Types with extensions disabled
	 * (including multi-occurrence tickets) or without a positive minimum
	 * keep their base price. The combined total never goes below zero.
	 *
	 * @param object[]  $ticket_types          Ticket types.
	 * @param float[]   $price_by_type_id      Ticket-type ID => base price for the selected window.
	 * @param float[]   $configured_extensions Configured extension prices, whatever their places.
	 * @param float[][] $available_by_type_id  Ticket-type ID => extension prices with places for that type; a type
	 *                                         without an entry uses the configured prices (no places counted).
	 * @param int[]     $sold_out_type_ids     Types without an event or ticket-type place left.
	 * @param float[][] $own_configured_by_type_id Ticket-type ID => configured extension prices of a type that offers its own (A la carta), used instead of $configured_extensions.
	 * @return array{prices: float[], sold_out: int[]} Advertised prices by type ID, and the sold-out type IDs.
	 */
	public static function resolve_offer_prices( array $ticket_types, array $price_by_type_id, array $configured_extensions, array $available_by_type_id, array $sold_out_type_ids, array $own_configured_by_type_id = array() ) {
		$sold_out = array();

		foreach ( $ticket_types as $ticket_type ) {
			$type_id = (int) $ticket_type->id;
			if ( ! isset( $price_by_type_id[ $type_id ] ) ) {
				continue;
			}

			$type_sold_out = in_array( $type_id, $sold_out_type_ids, true );

			if ( self::requires_extensions( $ticket_type ) ) {
				$rule       = ActivitySelection::selection_rule( 0, $ticket_type );
				$configured = self::cheapest_extension_selection_cost( $own_configured_by_type_id[ $type_id ] ?? $configured_extensions, $rule['minimum'], $rule['maximum'] );
				if ( null === $configured ) {
					unset( $price_by_type_id[ $type_id ] );
					continue;
				}

				$available = $type_sold_out || ! isset( $available_by_type_id[ $type_id ] )
					? null
					: self::cheapest_extension_selection_cost( $available_by_type_id[ $type_id ], $rule['minimum'], $rule['maximum'] );

				if ( null === $available && isset( $available_by_type_id[ $type_id ] ) ) {
					$type_sold_out = true;
				}

				$cost                         = null === $available ? $configured : $available;
				$price_by_type_id[ $type_id ] = max( 0.0, LineItemTotals::normalize_amount( $price_by_type_id[ $type_id ] + $cost ) );
			}

			if ( $type_sold_out ) {
				$sold_out[] = $type_id;
			}
		}

		return array(
			'prices'   => $price_by_type_id,
			'sold_out' => $sold_out,
		);
	}

	/**
	 * Cost of the cheapest selection of at least `$minimum` and at most
	 * `$maximum` extensions: the cheapest required ones, plus every further
	 * negative-price extension the maximum still allows. Pure, DB-free.
	 *
	 * @param float[]  $prices  Selectable extension prices.
	 * @param int      $minimum Extensions the selection must contain.
	 * @param int|null $maximum Extensions it may contain, or null for no limit.
	 * @return float|null Selection cost, or null when the limits cannot be met.
	 */
	public static function cheapest_extension_selection_cost( array $prices, $minimum, $maximum ) {
		if ( count( $prices ) < $minimum || ( null !== $maximum && $maximum < $minimum ) ) {
			return null;
		}

		$prices = array_map( array( LineItemTotals::class, 'normalize_amount' ), $prices );
		sort( $prices, SORT_NUMERIC );

		$cost = 0.0;
		foreach ( $prices as $index => $price ) {
			if ( $index >= $minimum && ( $price >= 0 || ( null !== $maximum && $index >= $maximum ) ) ) {
				break;
			}
			$cost += $price;
		}

		return LineItemTotals::normalize_amount( $cost );
	}

	/**
	 * Pure, DB-free per-type Offer builder, split out from get_jsonld_offers()
	 * for unit testing without a database — mirrors how TicketAvailability
	 * itself splits DB fetching from pure, unit-tested math.
	 *
	 * @param object[]    $ticket_types     TicketType objects (id, name, disabled, disable_at).
	 * @param float[]     $price_by_type_id Ticket-type ID => price for the selected window.
	 * @param string|null $valid_from       ISO 8601 `validFrom`, the selected window's start, or null.
	 * @param string      $currency         Site currency code.
	 * @param string      $permalink        Event permalink, used as the offer URL.
	 * @param string|null $now              Current site datetime for scheduled disabling; defaults to current_time( 'mysql' ).
	 * @param bool        $on_sale          Whether the selected window is open. An upcoming window's offers
	 *                                      carry no availability, only their price and validFrom.
	 * @param int[]       $sold_out_type_ids Types reported SoldOut while on sale; the rest are InStock.
	 * @return array Offer objects, one per advertised type; disabled types and
	 *               types with no explicit price row for the selected window are omitted.
	 */
	public static function build_offers_for_types( array $ticket_types, array $price_by_type_id, $valid_from, $currency, $permalink, $now = null, $on_sale = true, array $sold_out_type_ids = array() ) {
		$offers = array();

		foreach ( $ticket_types as $ticket_type ) {
			// Scheduled disabling must keep an expired ticket type out of
			// structured data just like manual disabling — a search engine
			// must never be told a lapsed offer is still in stock.
			if ( ! TicketAvailability::is_ticket_type_enabled( $ticket_type, $now ) ) {
				continue;
			}

			$type_id = (int) $ticket_type->id;

			// No explicit price row for the selected window → unavailable, not
			// free (issue #1624); emit nothing.
			if ( ! isset( $price_by_type_id[ $type_id ] ) ) {
				continue;
			}

			// Priced in the current window — a stored 0 row is a genuinely free
			// offer (the site can advertise isAccessibleForFree), any other
			// value is a paid offer.
			$offer = array(
				'@type'         => 'Offer',
				'price'         => (string) $price_by_type_id[ $type_id ],
				'priceCurrency' => $currency,
			);

			if ( $on_sale ) {
				$offer['availability'] = in_array( $type_id, $sold_out_type_ids, true )
					? 'https://schema.org/SoldOut'
					: 'https://schema.org/InStock';
			}

			$offer['url'] = $permalink;

			// A blank name (the admin ticket editor doesn't require one)
			// is omitted rather than serialized as "" — an empty `name`
			// is itself a structured-data quality issue.
			if ( '' !== (string) $ticket_type->name ) {
				$offer['name'] = $ticket_type->name;
			}

			if ( $valid_from ) {
				$offer['validFrom'] = $valid_from;
			}

			$offers[] = $offer;
		}

		return $offers;
	}

	/**
	 * Whether an offer set represents a genuinely free event.
	 *
	 * True only when every offer is priced at zero AND at least one offer
	 * exists — an empty set means ticketing isn't configured, not that the
	 * event is free, so it must not trigger `isAccessibleForFree`.
	 *
	 * @param array $offers Offer objects, as built by get_jsonld_offers().
	 * @return bool True when every offer is priced at zero.
	 */
	public static function is_free_offer_set( array $offers ): bool {
		if ( empty( $offers ) ) {
			return false;
		}

		foreach ( $offers as $offer ) {
			if ( 0.0 !== (float) $offer['price'] ) {
				return false;
			}
		}

		return true;
	}
}
