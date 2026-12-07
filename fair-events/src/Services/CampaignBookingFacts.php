<?php
/**
 * Booking facts of complete campaign facts: the configured ticket types,
 * sale periods, prices and extras of an occurrence (#2593).
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

use FairEvents\Models\EventDates;
use FairEvents\Models\EventDateSetting;
use FairEvents\Models\TicketOptionPrice;
use FairEvents\Models\TicketPrice;
use FairEvents\Models\TicketSalePeriod;
use FairEvents\Models\TicketType;
use FairEvents\Models\TicketTypeActivity;
use FairEvents\Models\TicketTypeGroupRestriction;
use FairEventsShared\Money;
use WP_Error;

/**
 * Projects the booking configuration that applies to one occurrence for
 * Event Content Studio: what attendees can book and what it costs.
 *
 * The configuration owner is the series master for a generated occurrence
 * and the date itself otherwise (EventSchedule::config_event_date_id()), as
 * at checkout. Sale windows are the owner's, with the lazy defaults of
 * TicketAvailability anchored to the owner's creation day and final active
 * occurrence.
 *
 * Only configuration is exported: every sale period with its prices, and
 * disabled and group-restricted ticket types with their flags. Live
 * availability (remaining places, whether a period is on sale now),
 * participant and group discounts, group IDs and sales are left out. A
 * price is a number, `0` when explicitly free, or `null` when no price is
 * configured, which is never free.
 *
 * Must run inside CampaignSnapshot. Every read is checked, so an unreadable
 * catalogue is a `fair_events_source_unavailable` error rather than an
 * empty one. See REST_API_BACKEND.md § Complete campaign facts.
 */
class CampaignBookingFacts {

	const PRICING_FIXED       = 'fixed';
	const PRICING_SALE_PERIOD = 'salePeriod';

	/**
	 * The booking facts of an occurrence.
	 *
	 * @param int      $owner_id     Configuration owner (EventSchedule::config_event_date_id()).
	 * @param object[] $options      The owner's ticket options (extras) by ID, in display order, as the programme read them.
	 * @param int[]    $not_bookable IDs of the options the programme marks as not bookable.
	 * @return array|WP_Error
	 */
	public static function read( $owner_id, array $options, array $not_bookable ) {
		global $wpdb;

		$owner_id = (int) $owner_id;

		$settings = EventDateSetting::get_all_for_event_date( $owner_id );
		if ( '' !== $wpdb->last_error ) {
			return self::source_unavailable();
		}

		$periods = TicketSalePeriod::get_all_by_event_date_id( $owner_id );
		if ( '' !== $wpdb->last_error ) {
			return self::source_unavailable();
		}

		$types = TicketType::get_all_by_event_date_id( $owner_id );
		if ( '' !== $wpdb->last_error ) {
			return self::source_unavailable();
		}

		$ticket_prices = TicketPrice::get_all_by_event_date_id( $owner_id );
		if ( '' !== $wpdb->last_error ) {
			return self::source_unavailable();
		}

		$restrictions = TicketTypeGroupRestriction::get_all_by_event_date_id( $owner_id );
		if ( '' !== $wpdb->last_error ) {
			return self::source_unavailable();
		}

		$option_prices = TicketOptionPrice::get_all_by_event_date_id( $owner_id );
		if ( '' !== $wpdb->last_error ) {
			return self::source_unavailable();
		}

		$windows = self::sale_periods( $owner_id, $periods );
		if ( is_wp_error( $windows ) ) {
			return $windows;
		}

		$price_by_type = array();
		foreach ( $ticket_prices as $row ) {
			$price_by_type[ (int) $row->ticket_type_id ][ (int) $row->sale_period_id ] = (float) $row->price;
		}

		$price_by_option = array();
		foreach ( $option_prices as $row ) {
			$price_by_option[ (int) $row->ticket_option_id ][ (int) $row->sale_period_id ] = (float) $row->price;
		}

		// What each A la carta ticket offers, and at which prices (#2600).
		$offered_by_type = TicketTypeActivity::get_offered_by_event_date_id( $owner_id );
		$activity_prices = array();
		foreach ( TicketTypeActivity::get_prices_by_event_date_id( $owner_id ) as $row ) {
			$activity_prices[ $row['ticket_type_id'] ][ $row['ticket_option_id'] ][ $row['sale_period_id'] ] = $row['price'];
		}

		$ticket_types = array();
		foreach ( $types as $type ) {
			$ticket_type = self::ticket_type( $type, $periods, $price_by_type[ (int) $type->id ] ?? array(), ! empty( $restrictions[ (int) $type->id ] ) );
			if ( ALaCartaPricing::is_a_la_carta( $type ) ) {
				$ticket_type['kind']          = TicketType::KIND_A_LA_CARTA;
				$ticket_type['offeredExtras'] = self::offered_extras( $offered_by_type[ (int) $type->id ] ?? array(), $periods, $activity_prices[ (int) $type->id ] ?? array() );
			}
			$ticket_types[] = $ticket_type;
		}

		$not_bookable = array_map( 'intval', $not_bookable );
		$extras       = array();
		foreach ( $options as $option ) {
			$extras[] = self::extra( $option, $periods, $price_by_option[ (int) $option->id ] ?? array(), ! in_array( (int) $option->id, $not_bookable, true ) );
		}

		return array(
			'configEventDateId'               => $owner_id,
			'currency'                        => Money::site_currency(),
			'salesTimezone'                   => wp_timezone_string(),
			'salePeriods'                     => $windows,
			'ticketTypes'                     => $ticket_types,
			'extras'                          => $extras,
			'extraSelectionWithoutTicketType' => ActivitySelection::selection_rule( (int) ( $settings['minimum_activities'] ?? 0 ) ),
		);
	}

	/**
	 * The owner's sale periods, in sort order, with their effective windows.
	 *
	 * @param int                $owner_id Configuration owner.
	 * @param TicketSalePeriod[] $periods  Configured periods.
	 * @return array[]|WP_Error
	 */
	private static function sale_periods( $owner_id, array $periods ) {
		global $wpdb;

		if ( ! $periods ) {
			return array();
		}

		$boundary = EventDates::get_last_occurrence_boundary( $owner_id );
		if ( '' !== $wpdb->last_error ) {
			return self::source_unavailable();
		}

		// Read in the snapshot, never from the request-level memo.
		$created = EventDates::get_creation_timestamp( $owner_id, false );
		if ( '' !== $wpdb->last_error ) {
			return self::source_unavailable();
		}

		$now      = current_time( 'mysql' );
		$resolved = TicketAvailability::resolve_periods(
			$periods,
			$now,
			TicketAvailability::compute_default_sale_end( $boundary ),
			TicketAvailability::compute_default_sale_start( $created, $now )
		);

		$windows = array();
		foreach ( array_values( $periods ) as $index => $period ) {
			$start = $resolved[ $index ]->sale_start;
			$end   = $resolved[ $index ]->sale_end;

			$windows[] = array(
				'id'            => (int) $period->id,
				'name'          => self::text( $period->name ),
				'startsAtLocal' => self::local( $start ),
				'endsAtLocal'   => self::local( $end ),
				'startInferred' => empty( $period->sale_start ) && null !== self::local( $start ),
				'endInferred'   => empty( $period->sale_end ) && null !== self::local( $end ),
			);
		}

		return $windows;
	}

	/**
	 * One ticket type.
	 *
	 * @param TicketType         $type       Ticket type.
	 * @param TicketSalePeriod[] $periods    The owner's sale periods.
	 * @param float[]            $prices     Prices by sale period ID.
	 * @param bool               $restricted Whether the type is limited to some groups.
	 * @return array
	 */
	private static function ticket_type( TicketType $type, array $periods, array $prices, $restricted ) {
		return array(
			'id'                  => (int) $type->id,
			'name'                => self::text( $type->name ),
			'disabled'            => (bool) $type->disabled,
			'stopsSellingAtLocal' => self::local( $type->disable_at ),
			'recurrenceScope'     => (string) $type->recurrence_scope,
			'minimumOccurrences'  => max( 0, (int) $type->minimum_instances ),
			'groupRestricted'     => (bool) $restricted,
			'extraSelection'      => ActivitySelection::selection_rule( 0, $type ),
			'prices'              => self::period_prices(
				$periods,
				static function ( $period ) use ( $prices ) {
					return array_key_exists( (int) $period->id, $prices ) ? $prices[ (int) $period->id ] : null;
				}
			),
		);
	}

	/**
	 * The extras an A la carta ticket offers, each with its price in every
	 * sale period; a period without a price is unavailable, not free.
	 *
	 * @param int[]              $option_ids Offered ticket option IDs.
	 * @param TicketSalePeriod[] $periods    The owner's sale periods.
	 * @param array              $prices     Prices by option ID, then sale period ID.
	 * @return array[]
	 */
	private static function offered_extras( array $option_ids, array $periods, array $prices ) {
		$extras = array();
		foreach ( $option_ids as $option_id ) {
			$extras[] = array(
				'id'     => (int) $option_id,
				'prices' => self::period_prices(
					$periods,
					static function ( $period ) use ( $option_id, $prices ) {
						return $prices[ (int) $option_id ][ (int) $period->id ] ?? null;
					}
				),
			);
		}

		return $extras;
	}

	/**
	 * One extra (ticket option).
	 *
	 * @param object             $option   Ticket option.
	 * @param TicketSalePeriod[] $periods  The owner's sale periods.
	 * @param float[]            $prices   The option's prices by sale period ID.
	 * @param bool               $bookable Whether the programme lets it be chosen with a ticket.
	 * @return array
	 */
	private static function extra( $option, array $periods, array $prices, $bookable ) {
		$by_period = ! empty( $option->derive_price_from_sale_period );

		return array(
			'id'          => (int) $option->id,
			'name'        => self::text( $option->name ),
			'shortName'   => self::text( $option->short_name ?? null ),
			'pricingMode' => $by_period ? self::PRICING_SALE_PERIOD : self::PRICING_FIXED,
			'price'       => $by_period ? null : ActivityOptionPriceResolver::price_for_period( $option, null, array() ),
			'prices'      => $by_period
				? self::period_prices(
					$periods,
					static function ( $period ) use ( $option, $prices ) {
						return ActivityOptionPriceResolver::price_for_period( $option, $period, $prices );
					}
				)
				: array(),
			'bookable'    => (bool) $bookable,
		);
	}

	/**
	 * One price entry per sale period, in period order.
	 *
	 * @param TicketSalePeriod[] $periods  Sale periods.
	 * @param callable           $price_of Period => price or null.
	 * @return array[]
	 */
	private static function period_prices( array $periods, callable $price_of ) {
		$entries = array();
		foreach ( $periods as $period ) {
			$entries[] = array(
				'salePeriodId' => (int) $period->id,
				'price'        => $price_of( $period ),
			);
		}
		return $entries;
	}

	/**
	 * A stored site-local datetime as `YYYY-MM-DDTHH:MM:SS`, or null.
	 *
	 * @param string|null $value Stored datetime.
	 * @return string|null
	 */
	private static function local( $value ) {
		return empty( $value ) ? null : CompleteCampaignFacts::local_time( $value );
	}

	/**
	 * Trimmed text, with blank values as null.
	 *
	 * @param mixed $value Stored value.
	 * @return string|null
	 */
	private static function text( $value ) {
		if ( null === $value || ! is_scalar( $value ) ) {
			return null;
		}

		$value = trim( (string) $value );

		return '' === $value ? null : $value;
	}

	/**
	 * Error for a failed source query.
	 *
	 * @return WP_Error
	 */
	private static function source_unavailable() {
		return new WP_Error(
			'fair_events_source_unavailable',
			__( 'Event data could not be read.', 'fair-events' ),
			array( 'status' => 500 )
		);
	}
}
