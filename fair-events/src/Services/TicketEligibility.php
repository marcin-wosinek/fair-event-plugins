<?php
/**
 * Ticket Eligibility Service
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Models\EventDates;
use FairEvents\Models\TicketOption;
use FairEvents\Models\TicketType;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Rules deciding which tickets a buyer may purchase in a get-tickets
 * checkout: the submitted activities, the ticket type, the chosen
 * occurrences and whether there is a price right now.
 *
 * Each method is one validation point. It returns the validated values or
 * the first error found. The caller decides when each point runs, because
 * other checks and extension points sit between them. Nothing here writes;
 * places are checked under the lock in CheckoutReservation.
 */
class TicketEligibility {

	/**
	 * Most occurrences read from one request.
	 */
	const MAX_OCCURRENCES = 50;

	/**
	 * Resolve the activities chosen for each ticket of a purchase. Several
	 * tickets need one list per ticket; a single ticket may send one plain
	 * list instead. A single list sent with several tickets is refused
	 * rather than copied to each or used for just one.
	 *
	 * @param mixed $single_ids Submitted ticket_option_ids: the activities of a single ticket.
	 * @param mixed $unit_ids   Submitted ticket_activities: one list per ticket.
	 * @param int   $quantity   Number of tickets bought.
	 * @return int[][]|WP_Error One list of option IDs per ticket, in ticket order.
	 */
	public static function unit_option_ids( $single_ids, $unit_ids, $quantity ) {
		$normalize = static function ( $ids ) {
			return array_values( array_filter( array_unique( array_map( 'absint', (array) $ids ) ) ) );
		};

		$single = $normalize( $single_ids ?? array() );

		if ( is_array( $unit_ids ) ) {
			if ( $single ) {
				return new WP_Error(
					'ambiguous_activity_selection',
					__( 'Send activities either for each ticket or for a single ticket, not both.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}
			if ( count( $unit_ids ) !== (int) $quantity ) {
				return self::selection_mismatch_error();
			}

			return array_map( $normalize, array_values( $unit_ids ) );
		}

		if ( $single && $quantity > 1 ) {
			return self::selection_mismatch_error();
		}

		$unit_option_ids = array_fill( 0, (int) $quantity, array() );
		if ( $single ) {
			$unit_option_ids[0] = $single;
		}

		return $unit_option_ids;
	}

	/**
	 * Load a ticket type the buyer may purchase: it belongs to the event
	 * date (or its series master), has not been disabled, is not restricted
	 * to others and, for an A la carta ticket, is bought at the current quote.
	 *
	 * @param int    $ticket_type_id       Requested ticket type ID.
	 * @param int    $event_date_id        Event date being bought.
	 * @param int    $config_event_date_id Event date the ticket configuration belongs to.
	 * @param string $quote_revision       Revision of the A la carta quote the buyer was shown.
	 * @param string $participant_token    Optional participant token sent with the request.
	 * @param array  $request_context      Request context handed to the extension points.
	 * @return TicketType|WP_Error
	 */
	public static function ticket_type( $ticket_type_id, $event_date_id, $config_event_date_id, $quote_revision, $participant_token, array $request_context ) {
		$ticket_type = TicketType::get_by_id( $ticket_type_id );
		if ( ! $ticket_type
			|| ( (int) $ticket_type->event_date_id !== (int) $event_date_id
				&& (int) $ticket_type->event_date_id !== (int) $config_event_date_id ) ) {
			return self::invalid_ticket_type_error();
		}

		if ( ! TicketPricing::is_ticket_type_enabled( $ticket_type ) ) {
			return new WP_Error(
				'ticket_type_disabled',
				__( 'This ticket type is no longer available.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		// A group-restricted ticket type is refused outright while group
		// membership can't be verified (#1298) — whether or not a
		// companion plugin is there to hook the filter below.
		$restriction_error = GroupMembershipSupport::unavailable_restriction_error( (int) $ticket_type_id );
		if ( is_wp_error( $restriction_error ) ) {
			return $restriction_error;
		}

		// Extension point for plugins (e.g. fair-audience) that restrict a
		// ticket type to specific groups. Applies to single- and
		// multiple-occurrence purchases alike. See REST_API_BACKEND.md.
		$restriction_error = apply_filters( 'fair_events_signup_ticket_type_error', null, (int) $ticket_type_id, (int) $event_date_id, $participant_token, $request_context );
		if ( is_wp_error( $restriction_error ) ) {
			return $restriction_error;
		}

		// An A la carta ticket is bought for one occurrence, at the quote
		// the buyer was shown (#2600).
		if ( ALaCartaPricing::is_a_la_carta( $ticket_type ) ) {
			$quote_error = self::a_la_carta_quote_error( $ticket_type, $quote_revision );
			if ( is_wp_error( $quote_error ) ) {
				return $quote_error;
			}
		}

		return $ticket_type;
	}

	/**
	 * Load the occurrences chosen for a 'multiple_instances' ticket type.
	 * Each must belong to the series of the page's event date — the client's
	 * list is never trusted — and there must be at least as many distinct
	 * ones as the ticket type requires.
	 *
	 * @param TicketType $ticket_type    The 'multiple_instances' ticket type.
	 * @param mixed      $occurrence_ids Submitted event_date_ids.
	 * @param int        $series_page_id Event date the purchase was made on.
	 * @return array{series_master_id: int, occurrences: EventDates[]}|WP_Error Occurrences in the submitted order.
	 */
	public static function occurrences( $ticket_type, $occurrence_ids, $series_page_id ) {
		$occurrence_ids = array_slice( array_values( array_unique( array_map( 'absint', (array) $occurrence_ids ) ) ), 0, self::MAX_OCCURRENCES );
		$occurrence_ids = array_filter( $occurrence_ids );

		if ( empty( $occurrence_ids ) ) {
			return new WP_Error(
				'no_occurrences_selected',
				__( 'Please select at least one occurrence.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		$series_master_id = self::series_master_id( $series_page_id );
		if ( ! $series_master_id ) {
			return self::invalid_ticket_type_error();
		}

		$occurrences = array();
		foreach ( $occurrence_ids as $occurrence_id ) {
			$occurrence = EventDates::get_by_id( $occurrence_id );
			if ( ! $occurrence || self::master_id_of( $occurrence ) !== $series_master_id ) {
				return new WP_Error(
					'invalid_occurrence',
					__( 'One of the selected occurrences is not valid for this ticket.', 'fair-events' ),
					array( 'status' => 400 )
				);
			}
			$occurrences[] = $occurrence;
		}

		$minimum_instances = max( 1, (int) $ticket_type->minimum_instances );
		if ( count( $occurrences ) < $minimum_instances ) {
			return new WP_Error(
				'minimum_instances_not_met',
				sprintf(
					/* translators: %d: minimum number of occurrences required */
					_n(
						'Please select at least %d occurrence.',
						'Please select at least %d occurrences.',
						$minimum_instances,
						'fair-events'
					),
					$minimum_instances
				),
				array( 'status' => 400 )
			);
		}

		return array(
			'series_master_id' => $series_master_id,
			'occurrences'      => $occurrences,
		);
	}

	/**
	 * Refuse a ticket without a price right now. A null price means the
	 * ticket is not on sale; only a zero price is free.
	 *
	 * @param float|null $unit_price Price after the fair_events_signup_unit_price filter.
	 * @return WP_Error|null
	 */
	public static function price_error( $unit_price ) {
		return null === $unit_price ? self::unavailable_error() : null;
	}

	/**
	 * Load the activities chosen for each ticket and validate each distinct
	 * selection among the tickets: the activities belong to the event, are
	 * on sale and have a place left, and the selection satisfies the ticket
	 * type's activity rule. Applies without a ticket type too — such a
	 * signup can carry a minimum-activities requirement. Capacity across all
	 * tickets is enforced when the purchase is saved, under the lock.
	 *
	 * @param int[][] $unit_option_ids      One list of option IDs per ticket.
	 * @param int     $config_event_date_id Event date the catalogue belongs to.
	 * @param int     $ticket_type_id       Ticket type ID, or 0 for none.
	 * @param int     $event_date_id        Event date being bought.
	 * @param string  $participant_token    Optional participant token sent with the request.
	 * @param array   $request_context      Request context handed to the extension point.
	 * @return array[]|WP_Error One list of TicketOption objects per ticket.
	 */
	public static function unit_options( array $unit_option_ids, $config_event_date_id, $ticket_type_id, $event_date_id, $participant_token, array $request_context ) {
		$unit_options = self::load_unit_options( $unit_option_ids, (int) $config_event_date_id );
		if ( is_wp_error( $unit_options ) ) {
			return $unit_options;
		}

		$validated_selections = array();
		foreach ( $unit_option_ids as $selection ) {
			$selection_key = implode( ',', $selection );
			if ( isset( $validated_selections[ $selection_key ] ) ) {
				continue;
			}
			$validated_selections[ $selection_key ] = true;

			// The filter lets a companion plugin add its own restriction.
			// See REST_API_BACKEND.md.
			$options_error = ActivitySelection::validate( $selection, (int) $config_event_date_id, (int) $ticket_type_id, (int) $event_date_id );
			$options_error = apply_filters( 'fair_events_signup_options_error', $options_error, $selection, (int) $config_event_date_id, (int) $ticket_type_id, $participant_token, (int) $event_date_id, $request_context );
			if ( is_wp_error( $options_error ) ) {
				return $options_error;
			}
		}

		return $unit_options;
	}

	/**
	 * Resolve the recurring-series master event_date_id for a given event
	 * date row: itself when it's already the master, or its master_id when
	 * it's a generated occurrence. Null when the row isn't part of a series.
	 *
	 * @param int $event_date_id Event-date ID (master or generated occurrence).
	 * @return int|null Master event_date_id, or null when not resolvable.
	 */
	public static function series_master_id( $event_date_id ) {
		$event_date = $event_date_id ? EventDates::get_by_id( $event_date_id ) : null;

		return $event_date ? self::master_id_of( $event_date ) : null;
	}

	/**
	 * Series master of a loaded event date, see series_master_id().
	 *
	 * @param EventDates $event_date Event date.
	 * @return int|null
	 */
	private static function master_id_of( $event_date ) {
		if ( 'generated' === $event_date->occurrence_type && $event_date->master_id ) {
			return (int) $event_date->master_id;
		}

		return 'master' === $event_date->occurrence_type ? (int) $event_date->id : null;
	}

	/**
	 * Load the activities chosen for each ticket from the event's activity
	 * catalogue. A selection naming an activity outside it is refused.
	 *
	 * @param int[][] $unit_option_ids      One list of option IDs per ticket.
	 * @param int     $config_event_date_id Event date the catalogue belongs to.
	 * @return array[]|WP_Error One list of TicketOption objects per ticket.
	 */
	private static function load_unit_options( array $unit_option_ids, $config_event_date_id ) {
		if ( ! array_filter( $unit_option_ids ) ) {
			return array_fill( 0, count( $unit_option_ids ), array() );
		}

		$catalogue = array();
		foreach ( TicketOption::get_all_by_event_date_id( (int) $config_event_date_id ) as $option ) {
			$catalogue[ (int) $option->id ] = $option;
		}

		$unit_options = array();
		foreach ( $unit_option_ids as $option_ids ) {
			$options = array();
			foreach ( $option_ids as $option_id ) {
				if ( ! isset( $catalogue[ $option_id ] ) ) {
					return new WP_Error(
						'invalid_ticket_option',
						__( 'One of the selected activities is not available for this event.', 'fair-events' ),
						array( 'status' => 400 )
					);
				}
				$options[] = $catalogue[ $option_id ];
			}
			$unit_options[] = $options;
		}

		return $unit_options;
	}

	/**
	 * Refuse an A la carta purchase whose ticket cannot be bought as quoted:
	 * a scope other than one occurrence, no price right now, or a quote that
	 * changed since the buyer was shown it. The changed quote is returned
	 * with the error so the form can show it and ask the buyer to submit
	 * again; nothing is created.
	 *
	 * @param object $ticket_type    A la carta ticket type.
	 * @param string $quote_revision Revision the buyer was shown.
	 * @return WP_Error|null
	 */
	private static function a_la_carta_quote_error( $ticket_type, $quote_revision ) {
		if ( 'single_instance' !== $ticket_type->recurrence_scope ) {
			return self::unavailable_error();
		}

		$quote = ALaCartaPricing::quote_for_ticket_type( $ticket_type );
		if ( ! $quote ) {
			return self::unavailable_error();
		}

		if ( ! hash_equals( $quote['revision'], $quote_revision ) ) {
			$type_id = (int) $ticket_type->id;

			return new WP_Error(
				'quote_changed',
				__( 'The prices changed while you were filling in the form. Check the updated prices and submit again.', 'fair-events' ),
				array(
					'status' => 409,
					'quote'  => array( 'ticket_type_id' => $type_id ) + ALaCartaPricing::public_quotes( array( $type_id => $quote ) )[ $type_id ],
				)
			);
		}

		return null;
	}

	/**
	 * Error for a selection that doesn't name the activities of each ticket.
	 *
	 * @return WP_Error
	 */
	private static function selection_mismatch_error() {
		return new WP_Error(
			'activity_selection_mismatch',
			__( 'Choose the activities for each ticket.', 'fair-events' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Error for a ticket type that can't be bought on this event date.
	 *
	 * @return WP_Error
	 */
	private static function invalid_ticket_type_error() {
		return new WP_Error(
			'invalid_ticket_type',
			__( 'Invalid ticket type.', 'fair-events' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Error for a ticket type without a price right now.
	 *
	 * @return WP_Error
	 */
	private static function unavailable_error() {
		return new WP_Error(
			'ticket_type_unavailable',
			__( 'This ticket type is not currently on sale.', 'fair-events' ),
			array( 'status' => 409 )
		);
	}
}
