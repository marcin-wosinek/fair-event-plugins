<?php
/**
 * Checkout Pricing Service
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEventsShared\LineItemTotals;

defined( 'WPINC' ) || die;

/**
 * Builds the line items of a get-tickets checkout and the amounts taken from
 * them. Works on resolved prices and selections only: looking prices up,
 * refusing an unavailable one and collecting the payment are the caller's.
 *
 * Line items keep the unit price as resolved; every amount is rounded by
 * LineItemTotals.
 */
class CheckoutPricing {

	/**
	 * Count how many tickets selected each activity.
	 *
	 * @param array[] $unit_options One list of TicketOption objects per ticket.
	 * @return array<int, array{name: string, quantity: int}> Activities keyed by option ID, in the order they were first selected.
	 */
	public static function count_options( array $unit_options ) {
		$selected = array();

		foreach ( $unit_options as $ticket_options ) {
			foreach ( $ticket_options as $option ) {
				$option_id = (int) $option->id;
				if ( ! isset( $selected[ $option_id ] ) ) {
					$selected[ $option_id ] = array(
						'name'     => $option->name,
						'quantity' => 0,
					);
				}
				++$selected[ $option_id ]['quantity'];
			}
		}

		return $selected;
	}

	/**
	 * Line items of the selected activities: one line per activity, charged
	 * once for every ticket that selected it. An activity priced at zero is
	 * free and gets no line.
	 *
	 * @param array<int, array{name: string, quantity: int}> $selected Result of count_options().
	 * @param array<int, float|int|string>                   $prices   Resolved price of every selected activity, by option ID.
	 * @return array[] List of [ name, quantity, amount, option_id ].
	 */
	public static function option_line_items( array $selected, array $prices ) {
		$line_items = array();

		foreach ( $selected as $option_id => $option ) {
			$price = $prices[ $option_id ];
			if ( self::is_free( $price ) ) {
				continue;
			}
			$line_items[] = array(
				'name'      => $option['name'],
				'quantity'  => $option['quantity'],
				'amount'    => (float) $price,
				// Names the activity the line paid for, so the checkout can
				// record what each reservation cost (#2637).
				'option_id' => (int) $option_id,
			);
		}

		return $line_items;
	}

	/**
	 * Price a purchase for a single event date: the ticket line, followed by
	 * the activity lines. A ticket without a price or priced at zero gets no
	 * line — a pure activity-only signup (free/no ticket type + paid
	 * activity) skips a nonsensical €0 line.
	 *
	 * @param string                $description       Name of the ticket line.
	 * @param int                   $quantity          Number of tickets.
	 * @param float|int|string|null $unit_price        Resolved price of one ticket, null without a ticket type.
	 * @param array[]               $option_line_items Result of option_line_items().
	 * @return array{line_items: array[], amount: float} The lines and their total.
	 */
	public static function for_tickets( $description, $quantity, $unit_price, array $option_line_items ) {
		$line_items = array();
		if ( null !== $unit_price && ! self::is_free( $unit_price ) ) {
			$line_items[] = array(
				'name'     => $description,
				'quantity' => $quantity,
				'amount'   => $unit_price,
			);
		}
		foreach ( $option_line_items as $item ) {
			$line_items[] = $item;
		}

		return array(
			'line_items' => $line_items,
			'amount'     => LineItemTotals::total( $line_items ),
		);
	}

	/**
	 * Price a purchase of several occurrences: one line per occurrence, kept
	 * even when it is free.
	 *
	 * @param string[]         $descriptions Name of each occurrence's line.
	 * @param float|int|string $unit_price   Resolved price of one occurrence.
	 * @return array{line_items: array[], occurrence_amount: float, amount: float} The lines, the amount of one occurrence's signup, and the total of the checkout.
	 */
	public static function for_occurrences( array $descriptions, $unit_price ) {
		$line_items = array();
		foreach ( $descriptions as $description ) {
			$line_items[] = array(
				'name'     => $description,
				'quantity' => 1,
				'amount'   => $unit_price,
			);
		}

		return array(
			'line_items'        => $line_items,
			'occurrence_amount' => LineItemTotals::line_total( 1, $unit_price ),
			'amount'            => LineItemTotals::total( $line_items ),
		);
	}

	/**
	 * Whether a price rounds to nothing.
	 *
	 * @param float|int|string $price Resolved price.
	 * @return bool
	 */
	private static function is_free( $price ) {
		return 0.0 === LineItemTotals::normalize_amount( $price );
	}
}
