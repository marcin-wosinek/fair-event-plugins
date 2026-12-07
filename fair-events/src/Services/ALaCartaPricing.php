<?php
/**
 * A la carta Pricing Service
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\TicketPrice;
use FairEvents\Models\TicketType;
use FairEvents\Models\TicketTypeActivity;

defined( 'WPINC' ) || die;

/**
 * Prices an "A la carta" ticket (#2600): a base price per ticket plus a
 * price for every activity the ticket offers, all taken from the same
 * active sale period. Shared by the signup render, its viewer-context
 * hydration, activity validation and the get-tickets purchase path, so the
 * quote a buyer is shown and the amount that is charged cannot drift.
 *
 * An offered activity without a price row in the active period is
 * unavailable; only a stored zero price is free (the rule of
 * TicketOptionPrice). An activity the ticket does not offer is never priced.
 */
class ALaCartaPricing {

	/**
	 * Whether a ticket type is an A la carta ticket.
	 *
	 * @param object|null $ticket_type Ticket type.
	 * @return bool
	 */
	public static function is_a_la_carta( $ticket_type ) {
		return $ticket_type && TicketType::KIND_A_LA_CARTA === ( $ticket_type->kind ?? TicketType::KIND_STANDARD );
	}

	/**
	 * The quote of every A la carta ticket type of an event date that can be
	 * bought right now: those with a base price in the active sale period.
	 *
	 * @param int $pricing_event_date_id Event date the ticket configuration belongs to.
	 * @return array<int, array{ticket_type_id: int, sale_period_id: int, base_price: float, activities: array<int, float>, revision: string}> Keyed by ticket type ID.
	 */
	public static function quotes_for_event_date( $pricing_event_date_id ) {
		$ticket_types = array_filter(
			TicketType::get_all_by_event_date_id( (int) $pricing_event_date_id ),
			array( self::class, 'is_a_la_carta' )
		);
		if ( ! $ticket_types ) {
			return array();
		}

		$active_period = TicketAvailability::resolve_active_sale_period( (int) $pricing_event_date_id );
		if ( ! $active_period ) {
			return array();
		}

		$offered      = TicketTypeActivity::get_offered_by_event_date_id( (int) $pricing_event_date_id );
		$not_bookable = EventSchedule::non_bookable_option_ids( (int) $pricing_event_date_id );
		$prices       = array();
		foreach ( TicketTypeActivity::get_prices_by_event_date_id( (int) $pricing_event_date_id ) as $row ) {
			if ( $row['sale_period_id'] === (int) $active_period->id ) {
				$prices[ $row['ticket_type_id'] ][ $row['ticket_option_id'] ] = $row['price'];
			}
		}

		$quotes = array();
		foreach ( $ticket_types as $ticket_type ) {
			$type_id    = (int) $ticket_type->id;
			$base_price = TicketPrice::get_by_type_and_period( $type_id, (int) $active_period->id );
			if ( ! $base_price ) {
				continue;
			}

			$activities = array();
			foreach ( $offered[ $type_id ] ?? array() as $option_id ) {
				if ( isset( $prices[ $type_id ][ $option_id ] ) && ! in_array( $option_id, $not_bookable, true ) ) {
					$activities[ $option_id ] = (float) $prices[ $type_id ][ $option_id ];
				}
			}

			$quotes[ $type_id ] = self::build_quote( $type_id, (int) $active_period->id, (float) $base_price->price, $activities );
		}

		return $quotes;
	}

	/**
	 * The quote of one A la carta ticket type, or null when it cannot be
	 * bought right now (not an A la carta ticket, no active sale period or no
	 * base price in it).
	 *
	 * @param object $ticket_type Ticket type.
	 * @return array|null See quotes_for_event_date().
	 */
	public static function quote_for_ticket_type( $ticket_type ) {
		if ( ! self::is_a_la_carta( $ticket_type ) ) {
			return null;
		}

		return self::quotes_for_event_date( (int) $ticket_type->event_date_id )[ (int) $ticket_type->id ] ?? null;
	}

	/**
	 * Price every activity of the catalogue for an A la carta ticket type.
	 *
	 * @param object $ticket_type Ticket type.
	 * @param int[]  $option_ids  Activity IDs of the event's catalogue.
	 * @return array<int, float|null> Price keyed by activity ID; null when the
	 *                                activity is not offered, has no price in
	 *                                the active period or cannot be booked.
	 */
	public static function activity_prices( $ticket_type, array $option_ids ) {
		$quote      = self::quote_for_ticket_type( $ticket_type );
		$activities = $quote ? $quote['activities'] : array();

		$prices = array();
		foreach ( $option_ids as $option_id ) {
			$prices[ (int) $option_id ] = $activities[ (int) $option_id ] ?? null;
		}

		return $prices;
	}

	/**
	 * Whether an A la carta ticket type offers an activity, whatever its
	 * price is right now.
	 *
	 * @param object $ticket_type Ticket type.
	 * @param int    $option_id   Activity ID.
	 * @return bool
	 */
	public static function offers( $ticket_type, $option_id ) {
		$offered = TicketTypeActivity::get_offered_by_event_date_id( (int) $ticket_type->event_date_id );

		return in_array( (int) $option_id, $offered[ (int) $ticket_type->id ] ?? array(), true );
	}

	/**
	 * Build a quote with its revision. The revision changes with anything a
	 * buyer is shown as the price: the period, the base price, and which
	 * activities are on sale at which price.
	 *
	 * @param int               $ticket_type_id Ticket type ID.
	 * @param int               $sale_period_id Active sale period ID.
	 * @param float             $base_price     Base price per ticket.
	 * @param array<int, float> $activities     Activity price keyed by activity ID.
	 * @return array
	 */
	private static function build_quote( $ticket_type_id, $sale_period_id, $base_price, array $activities ) {
		ksort( $activities );

		return array(
			'ticket_type_id' => (int) $ticket_type_id,
			'sale_period_id' => (int) $sale_period_id,
			'base_price'     => $base_price,
			'activities'     => $activities,
			'revision'       => substr(
				hash(
					'sha256',
					(string) wp_json_encode(
						array(
							(int) $ticket_type_id,
							(int) $sale_period_id,
							number_format( $base_price, 2, '.', '' ),
							array_map(
								static function ( $price ) {
									return number_format( $price, 2, '.', '' );
								},
								$activities
							),
						)
					)
				),
				0,
				16
			),
		);
	}

	/**
	 * The quotes as the signup block exposes them to the browser: the
	 * revision to submit back and the activity prices keyed by ID.
	 *
	 * @param array $quotes Result of quotes_for_event_date().
	 * @return array<int, array{revision: string, base_price: string, activities: array<string, string>}>
	 */
	public static function public_quotes( array $quotes ) {
		$public = array();
		foreach ( $quotes as $type_id => $quote ) {
			$activities = array();
			foreach ( $quote['activities'] as $option_id => $price ) {
				$activities[ (string) $option_id ] = \FairEventsShared\Money::format_value( $price );
			}
			$public[ (int) $type_id ] = array(
				'revision'   => $quote['revision'],
				'base_price' => \FairEventsShared\Money::format_value( $quote['base_price'] ),
				'activities' => $activities,
			);
		}

		return $public;
	}
}
