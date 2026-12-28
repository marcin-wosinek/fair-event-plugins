<?php
/**
 * The sessions booked on one ticket, for the ticket detail
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\EventDates;
use FairEvents\Models\EventSignup;
use FairEvents\Models\EventTicket;
use FairEvents\Models\EventTicketActivity;
use FairEvents\Models\SignupPaymentLink;
use FairEvents\Models\TicketType;
use FairEvents\Models\ScheduleItem;

defined( 'WPINC' ) || die;

/**
 * Lists a ticket's sessions (its activity reservations) with each one's
 * date and time, and whether and why it can be refunded on its own (#2637).
 */
class TicketSessions {

	/**
	 * Sessions of a ticket, in the order they were booked. A session that
	 * lapsed unpaid isn't listed; a released one stays, with its outcome.
	 *
	 * @param object $ticket Ticket row.
	 * @return array[]
	 */
	public static function for_ticket( $ticket ) {
		$ticket_id = (int) $ticket->id;
		$refunds   = TicketRefunds::latest_activity_refunds( $ticket_id );
		$sessions  = array();

		foreach ( EventTicketActivity::get_by_ticket_ids( array( $ticket_id ) )[ $ticket_id ] ?? array() as $row ) {
			if ( ! EventTicketActivity::is_released_row( $row ) && ! EventTicketActivity::is_active_row( $row ) ) {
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
	 * Workshop occurrences a multiple-instances purchase booked, for the
	 * Sessions card of any of its tickets (#2637). Each occurrence is its
	 * own signup and ticket, linked to the purchase's one payment, so the
	 * recorded payment links say which dates were selected together; a
	 * date not selected, or bought separately by the same person, is not
	 * among them.
	 *
	 * The opened ticket's own date is always listed, so an older purchase
	 * without payment links still shows the date it is for. Other
	 * purchases of the ticket type, other series, and tickets that no
	 * longer admit anyone are left out.
	 *
	 * @param object $ticket Ticket row.
	 * @return array[] Occurrences ordered by date, or none when the ticket isn't a multiple-instances one.
	 */
	public static function occurrences_for_ticket( $ticket ) {
		$signup = EventSignup::get_by_id( (int) $ticket->signup_id );
		$type   = $signup && $signup->ticket_type_id ? TicketType::get_by_id( (int) $signup->ticket_type_id ) : null;
		if ( ! $type || 'multiple_instances' !== $type->recurrence_scope ) {
			return array();
		}

		$series = self::series_master_id( (int) $ticket->event_date_id );
		$found  = array( (int) $ticket->event_date_id => (string) $ticket->status );

		foreach ( self::purchase_signup_ids( $signup ) as $signup_id ) {
			$sibling = EventSignup::get_by_id( $signup_id );
			if ( ! $sibling || (int) $sibling->ticket_type_id !== (int) $type->id ) {
				continue;
			}
			foreach ( EventTicket::get_by_signup_id( $signup_id ) as $unit ) {
				$date_id = (int) $unit->event_date_id;
				if (
					EventTicket::is_deleted( $unit )
					|| in_array( $unit->status, EventTicket::INACTIVE_STATUSES, true )
					|| isset( $found[ $date_id ] )
					|| self::series_master_id( $date_id ) !== $series
				) {
					continue;
				}
				$found[ $date_id ] = (string) $unit->status;
			}
		}

		$occurrences = array();
		foreach ( $found as $date_id => $status ) {
			$date = EventDates::get_by_id( $date_id );
			if ( ! $date ) {
				continue;
			}
			$when          = self::occurrence_when( $date );
			$occurrences[] = array_merge(
				array(
					'event_date_id' => $date_id,
					'name'          => (string) $date->get_display_title(),
					'status'        => $status,
				),
				$when
			);
		}

		usort(
			$occurrences,
			static function ( $a, $b ) {
				return array( (string) $a['date'], (string) $a['start_time'], $a['event_date_id'] ) <=> array( (string) $b['date'], (string) $b['start_time'], $b['event_date_id'] );
			}
		);

		return $occurrences;
	}

	/**
	 * Signups that one payment covers with the purchase: those its charge
	 * links name (PurchaseLifecycle), and the purchase itself.
	 *
	 * @param object $signup Purchase row.
	 * @return int[]
	 */
	private static function purchase_signup_ids( $signup ) {
		$ids = array( (int) $signup->id );
		foreach ( SignupPaymentLink::get_by_signup_id( (int) $signup->id ) as $link ) {
			if ( SignupPaymentLink::ROLE_CHARGE !== (string) $link['role'] ) {
				continue;
			}
			$ids = array_merge( $ids, PurchaseLifecycle::current_signup_ids( (object) array( 'id' => (int) $link['transaction_id'] ) ) );
		}

		return array_values( array_unique( $ids ) );
	}

	/**
	 * The series an event date belongs to: itself as a master, or the master
	 * of a generated occurrence.
	 *
	 * @param int $event_date_id Event-date ID.
	 * @return int|null
	 */
	private static function series_master_id( int $event_date_id ) {
		$date = EventDates::get_by_id( $event_date_id );
		if ( ! $date ) {
			return null;
		}
		if ( 'generated' === $date->occurrence_type && $date->master_id ) {
			return (int) $date->master_id;
		}

		return 'master' === $date->occurrence_type ? (int) $date->id : null;
	}

	/**
	 * Site-local date and time of an occurrence. All-day and time-less
	 * occurrences have a date and no time.
	 *
	 * @param object $date Event date row.
	 * @return array{date: string|null, start_time: string|null, end_date: string|null, end_time: string|null, all_day: bool}
	 */
	private static function occurrence_when( $date ) {
		$valid = static function ( $value ) {
			return is_string( $value ) && '' !== $value && 0 !== strpos( $value, '0000' ) ? $value : null;
		};
		$all   = (bool) $date->all_day;

		return array(
			'date'       => $valid( $date->start_date ),
			'start_time' => $all ? null : $valid( $date->start_time ),
			'end_date'   => $valid( $date->end_date ),
			'end_time'   => $all ? null : $valid( $date->end_time ),
			'all_day'    => $all,
		);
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
			'end'   => '' !== $end && 0 !== strpos( $end, '0000' ) ? $end : null,
		);
	}
}
