<?php
/**
 * What each activity reservation of a checkout cost
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\EventTicket;
use FairEvents\Models\EventTicketActivity;
use FairEventsShared\LineItemTotals;

defined( 'WPINC' ) || die;

/**
 * Evidence for refunding one reservation (#2637).
 *
 * A checkout charges each activity as one line item: its name, how many
 * tickets chose it and the unit price this buyer was charged, discounts
 * included. A line alone can't say which reservation it paid for after a
 * rename or a manual edit, so at checkout the Fair Events payment records,
 * in its own metadata, the ticket, the reservation and the net amount of
 * every reservation the lines cover. A reservation is refundable on its own
 * only when that record exists on the payment that was paid: nothing is
 * inferred from names or current prices afterwards, and a line whose
 * quantity doesn't match the reservations that chose it gets no record.
 */
class TicketSessionCharges {

	/**
	 * Transaction metadata key.
	 */
	const METADATA_KEY = 'session_charges';

	/**
	 * The metadata a checkout stores for its payment.
	 *
	 * @param array[] $line_items Line items of the payment; activity lines carry `option_id`.
	 * @param int[]   $signup_ids Purchases the payment is for.
	 * @return array Empty, or [ METADATA_KEY => entries ].
	 */
	public static function metadata( array $line_items, array $signup_ids ) {
		$ticket_ids = array();
		foreach ( EventTicket::get_by_signup_ids( $signup_ids ) as $tickets ) {
			foreach ( $tickets as $ticket ) {
				$ticket_ids[] = (int) $ticket->id;
			}
		}
		if ( ! $ticket_ids ) {
			return array();
		}

		$rows_by_option = array();
		foreach ( EventTicketActivity::get_by_ticket_ids( $ticket_ids ) as $rows ) {
			foreach ( $rows as $row ) {
				if ( 'confirmed' === $row->status ) {
					$rows_by_option[ (int) $row->ticket_option_id ][] = $row;
				}
			}
		}

		$entries = array();
		foreach ( $line_items as $item ) {
			$option_id = (int) ( $item['option_id'] ?? 0 );
			$amount    = LineItemTotals::normalize_amount( $item['amount'] ?? 0 );
			$rows      = $rows_by_option[ $option_id ] ?? array();
			if ( ! $option_id || $amount <= 0 || (int) ( $item['quantity'] ?? 0 ) !== count( $rows ) ) {
				continue;
			}
			foreach ( $rows as $row ) {
				$entries[] = array(
					'ticket_id'   => (int) $row->ticket_id,
					'activity_id' => (int) $row->id,
					'option_id'   => $option_id,
					'amount'      => number_format( $amount, 2, '.', '' ),
					'name'        => (string) ( $item['name'] ?? '' ),
				);
			}
		}

		return $entries ? array( self::METADATA_KEY => $entries ) : array();
	}

	/**
	 * The recorded reservation charges of a payment.
	 *
	 * @param object $transaction Transaction row.
	 * @return array[] Entries with ticket_id, activity_id, option_id, amount, name.
	 */
	public static function for_transaction( $transaction ) {
		$metadata = json_decode( (string) ( $transaction->metadata ?? '' ), true );
		$entries  = is_array( $metadata ) ? ( $metadata[ self::METADATA_KEY ] ?? array() ) : array();
		$valid    = array();
		foreach ( (array) $entries as $entry ) {
			if ( is_array( $entry ) && ! empty( $entry['activity_id'] ) && ! empty( $entry['ticket_id'] ) && isset( $entry['amount'] ) ) {
				$valid[] = array(
					'ticket_id'   => (int) $entry['ticket_id'],
					'activity_id' => (int) $entry['activity_id'],
					'option_id'   => (int) ( $entry['option_id'] ?? 0 ),
					'amount'      => LineItemTotals::normalize_amount( $entry['amount'] ),
					'name'        => (string) ( $entry['name'] ?? '' ),
				);
			}
		}

		return $valid;
	}
}
