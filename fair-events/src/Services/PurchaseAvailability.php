<?php
/**
 * What the Event Signup form can sell right now.
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

/**
 * Describes the places a signup form can still sell: what each listed ticket
 * type and the form's event date have left, which ticket types are sold out,
 * and the most tickets one purchase may hold. Shared by the block's render
 * (cache-safe baseline) and the viewer-context endpoint (fresh), so both
 * describe availability the way checkout counts it: TicketCapacity decides
 * the remaining places, and SeriesCoverage the series dates. Checkout still
 * validates and reserves under its own lock; this only explains the choice
 * before it.
 */
class PurchaseAvailability {

	/**
	 * Most tickets one purchase may hold: ticket units for an ordinary
	 * ticket, distinct dates for a ticket bought per date.
	 */
	const MAX_TICKETS = 10;

	/**
	 * Availability for the form of one event date.
	 *
	 * @param int        $event_date_id   Event date the form signs up for.
	 * @param object[]   $ticket_types    Ticket types the form lists.
	 * @param array|null $series_coverage SeriesCoverage::for_event_date() result, or null outside a series.
	 * @return array{max_tickets: int, event_date: int|null, ticket_types: array<string, int|null>, sold_out: int[], all_sold_out: bool}
	 */
	public static function for_form( int $event_date_id, array $ticket_types, $series_coverage ) {
		// Inside a series each date carries its own places in the coverage,
		// counted once with the rest; only a date outside one is counted here.
		$event_date_remaining = $series_coverage
			? self::series_date_remaining( $series_coverage, $event_date_id )
			: TicketCapacity::remaining_for_event_date( $event_date_id );

		$remaining_by_type = array();
		foreach ( $ticket_types as $ticket_type ) {
			$remaining_by_type[ (int) $ticket_type->id ] = self::remaining_for_type( $ticket_type );
		}

		return self::build( $ticket_types, $remaining_by_type, $event_date_remaining, $series_coverage );
	}

	/**
	 * Assemble the availability payload from counted places.
	 *
	 * @param object[]            $ticket_types         Ticket types the form lists.
	 * @param array<int,int|null> $remaining_by_type    Places left by ticket type ID, null when unlimited.
	 * @param int|null            $event_date_remaining Places left on the form's event date, null when unlimited.
	 * @param array|null          $series_coverage      SeriesCoverage payload, or null outside a series.
	 * @return array{max_tickets: int, event_date: int|null, ticket_types: array<string, int|null>, sold_out: int[], all_sold_out: bool}
	 */
	public static function build( array $ticket_types, array $remaining_by_type, $event_date_remaining, $series_coverage ) {
		$remaining = array();
		$sold_out  = array();
		foreach ( $ticket_types as $ticket_type ) {
			$type_id = (int) $ticket_type->id;
			$left    = $remaining_by_type[ $type_id ] ?? null;
			// Keyed by string so the JSON is always an object.
			$remaining[ (string) $type_id ] = null === $left ? null : max( 0, (int) $left );
			if ( self::is_sold_out( $ticket_type, $left, $event_date_remaining, $series_coverage ) ) {
				$sold_out[] = $type_id;
			}
		}

		if ( empty( $ticket_types ) ) {
			// A registration without ticket types is sold out when its
			// date, or every date of its series, has no place left.
			$all_sold_out = $series_coverage
				? self::all_full( $series_coverage['dates'] ?? array() )
				: 0 === $event_date_remaining;
		} else {
			$all_sold_out = count( $sold_out ) === count( $ticket_types );
		}

		return array(
			'max_tickets'  => self::MAX_TICKETS,
			'event_date'   => null === $event_date_remaining ? null : max( 0, (int) $event_date_remaining ),
			'ticket_types' => (object) $remaining,
			'sold_out'     => $sold_out,
			'all_sold_out' => $all_sold_out,
		);
	}

	/**
	 * Whether a ticket type can't be bought at all right now: its own places
	 * are gone, its date is full, every series date it could be bought for
	 * is full, or — for a whole-series pass — a date it covers is full.
	 *
	 * @param object     $ticket_type          Ticket type.
	 * @param int|null   $type_remaining       Places left of the type, null when unlimited.
	 * @param int|null   $event_date_remaining Places left on the form's date, null when unlimited.
	 * @param array|null $series_coverage      SeriesCoverage payload, or null outside a series.
	 * @return bool
	 */
	public static function is_sold_out( $ticket_type, $type_remaining, $event_date_remaining, $series_coverage ) {
		if ( null !== $type_remaining && (int) $type_remaining <= 0 ) {
			return true;
		}

		if ( ! $series_coverage ) {
			return null !== $event_date_remaining && (int) $event_date_remaining <= 0;
		}

		$dates = $series_coverage['dates'] ?? array();
		if ( 'whole_series' === ( $ticket_type->recurrence_scope ?? '' ) ) {
			// A pass takes a place on every date it covers: one full date
			// is enough to sell it out.
			$covered = array_map( 'intval', $series_coverage['whole_series'] ?? array() );
			foreach ( $dates as $date ) {
				if ( ! empty( $date['full'] ) && in_array( (int) $date['id'], $covered, true ) ) {
					return true;
				}
			}
			return false;
		}

		// A ticket for one or several dates needs one date with a place.
		return self::all_full( $dates );
	}

	/**
	 * Places left of a ticket type already loaded.
	 *
	 * @param object $ticket_type Ticket type.
	 * @return int|null Null when the type has no limit.
	 */
	private static function remaining_for_type( $ticket_type ) {
		if ( ! isset( $ticket_type->capacity ) || null === $ticket_type->capacity ) {
			return null;
		}

		return max( 0, (int) $ticket_type->capacity - TicketCapacity::count_ticket_type( (int) $ticket_type->id ) );
	}

	/**
	 * Places left on one series date, as the coverage counted them.
	 *
	 * @param array $series_coverage SeriesCoverage payload.
	 * @param int   $event_date_id   Event date ID.
	 * @return int|null Null when unlimited, or when the coverage does not list the date.
	 */
	private static function series_date_remaining( array $series_coverage, int $event_date_id ) {
		foreach ( $series_coverage['dates'] ?? array() as $date ) {
			if ( (int) $date['id'] === $event_date_id ) {
				return $date['remaining'] ?? null;
			}
		}
		return null;
	}

	/**
	 * Whether a non-empty list of series dates has no place left on any.
	 *
	 * @param array[] $dates SeriesCoverage dates.
	 * @return bool
	 */
	private static function all_full( array $dates ) {
		if ( empty( $dates ) ) {
			return false;
		}
		foreach ( $dates as $date ) {
			if ( empty( $date['full'] ) ) {
				return false;
			}
		}
		return true;
	}
}
