<?php
/**
 * The sessions booked on one ticket, for the ticket detail
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\EventTicketActivity;
use FairEvents\Models\ScheduleItem;

defined( 'WPINC' ) || die;

/**
 * Lists a ticket's sessions (its activity reservations) with each one's
 * date and time, and whether and why it can be refunded on its own (#2637).
 */
class TicketSessions {

	/**
	 * Sessions of a ticket, in the order they were booked. A session that
	 * lapsed unpaid isn't listed; a refunded one stays, with its outcome.
	 *
	 * @param object $ticket Ticket row.
	 * @return array[]
	 */
	public static function for_ticket( $ticket ) {
		$ticket_id = (int) $ticket->id;
		$refunds   = TicketRefunds::latest_activity_refunds( $ticket_id );
		$sessions  = array();

		foreach ( EventTicketActivity::get_by_ticket_ids( array( $ticket_id ) )[ $ticket_id ] ?? array() as $row ) {
			if ( 'refunded' !== $row->status && ! EventTicketActivity::is_active_row( $row ) ) {
				continue;
			}

			$when    = self::schedule( (int) $row->ticket_option_id );
			$preview = TicketRefunds::preview_activity( (int) $row->id );

			$sessions[] = array(
				'id'         => (int) $row->id,
				'option_id'  => (int) $row->ticket_option_id,
				// The name stored with the booking, so a later rename or
				// deletion of the option doesn't change what was booked.
				'name'       => (string) $row->ticket_option_name,
				'status'     => (string) $row->status,
				'start'      => $when['start'],
				'end'        => $when['end'],
				'refund'     => $refunds[ (int) $row->id ] ?? null,
				'refundable' => is_wp_error( $preview ) ? array( 'eligible' => false ) : $preview,
			);
		}

		return $sessions;
	}

	/**
	 * Date and time of the session's one linked schedule item. A session
	 * with none, or with several, has no time rather than a guessed one.
	 *
	 * @param int $option_id Ticket option ID.
	 * @return array{start: string|null, end: string|null} Site-local datetimes.
	 */
	private static function schedule( int $option_id ) {
		$items = ScheduleItem::get_by_ticket_option_id( $option_id );
		if ( 1 !== count( $items ) || '' === $items[0]->start_datetime || 0 === strpos( $items[0]->start_datetime, '0000' ) ) {
			return array(
				'start' => null,
				'end'   => null,
			);
		}

		$end = $items[0]->end_datetime;

		return array(
			'start' => $items[0]->start_datetime,
			'end'   => '' !== $end && ! 0 === strpos( $end, '0000' ) ? $end : null,
		);
	}
}
