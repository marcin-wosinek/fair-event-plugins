<?php
/**
 * Creating the ticket of a participant an organizer admits
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Database\Schema;
use FairEvents\Models\EventCapacityOverride;
use FairEvents\Models\EventDates;
use FairEvents\Models\EventSignup;
use FairEvents\Models\EventTicket;
use FairEvents\Models\EventTicketActivity;
use FairEvents\Models\TicketCreationReceipt;
use FairEvents\Models\TicketOption;
use FairEvents\Models\TicketType;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Decides whether an organizer may admit a participant to an event date, and
 * writes the registration, its ticket, activities, capacity flags, override
 * history and receipt in one transaction (#2955).
 *
 * The registration is free, confirmed and has one ticket. It names the
 * caller's relationship as its provenance (legacy_event_participant_id), so
 * ShadowPurchases finds it and never derives a second one, and later
 * organizer changes of the relationship still reach it.
 *
 * Nothing is created for a participant who is already admitted: their
 * purchase or ticket stays as it is and only the caller's records change. A
 * registration that belongs to the relationship but ended with it (an
 * organizer took the role away, or the payment ran out) is confirmed again
 * and needs its places again. A ticket cancelled, refunded, deleted or moved
 * on its own never comes back: a new registration takes its place.
 *
 * The caller passes a callback that writes its relationship. It runs inside
 * the transaction after Fair Events' own writes; when it fails, everything is
 * undone. The contract is described in BUSINESS_DATA_OWNERSHIP.md § Creating
 * a ticket for a participant.
 *
 * Callers authorize the organizer first: this service doesn't. It announces
 * nothing and sends nothing.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketCreation {

	/**
	 * Version of the creation contract: the arguments of create(), its
	 * callback and its replay by request ID.
	 */
	const CONTRACT_VERSION = 1;

	/**
	 * Database version that stores creation receipts.
	 */
	const REQUIRED_DB_VERSION = '3.70.0';

	/**
	 * How often a creation starts over when the participant's registration
	 * changes while its locks are being taken.
	 */
	const MAX_ATTEMPTS = 3;

	/**
	 * Whether this installation offers a version of the creation contract.
	 * False while the database upgrade it needs hasn't run.
	 *
	 * @param int $contract_version Contract version the caller was written for.
	 * @return bool
	 */
	public static function supports( int $contract_version ) {
		return self::CONTRACT_VERSION === $contract_version
			&& version_compare( Schema::get_db_version(), self::REQUIRED_DB_VERSION, '>=' );
	}

	/**
	 * Create a participant's ticket.
	 *
	 * With a request ID, repeating a saved creation returns its result
	 * without writing anything. A refused or failed creation leaves the ID
	 * free to use again.
	 *
	 * @param array    $request           Keys: event_date_id, participant_id, relationship_id (0 while there is none),
	 *                                    ticket_type_id (0 for none), option_ids (activities), attended_at
	 *                                    (site-local check-in time, or null), name, surname, email (stored with the
	 *                                    registration), reason (string to go past a limit, else null), request_id
	 *                                    (empty for a creation that can't be replayed), inputs (what the organizer
	 *                                    submitted; the request ID stands for these only), user_id.
	 * @param callable $save_relationship Runs in the transaction with the ticket row, or null when the participant was
	 *                                    already admitted. Returns the relationship's ID. Anything else, or an
	 *                                    exception, undoes the creation; a WP_Error with a 4xx status is returned as
	 *                                    the refusal. It must not start or end a transaction, or do anything that
	 *                                    can't be rolled back.
	 * @param string[] $callback_tables   Prefixed names of the tables the callback writes to.
	 * @return array|WP_Error Keys: signup_id, ticket_id (both 0 when already admitted), relationship_id, created_at (UTC), replayed.
	 */
	public static function create( array $request, callable $save_relationship, array $callback_tables = array() ) {
		$creation = self::normalize( $request );
		if ( '' === $creation['reason'] ) {
			return self::error( 'override_reason_required' );
		}

		// Before any check whose answer the completed creation changed.
		$completed = self::completed( $creation );
		if ( $completed ) {
			return $completed;
		}

		$invalid = self::selection_error( $creation );
		if ( $invalid ) {
			return $invalid;
		}

		if ( ! AtomicSave::covers( array_merge( self::tables(), $callback_tables ) ) ) {
			return self::error( 'atomic_save_unavailable' );
		}

		// A sync of the same relationship derives its registration too.
		$relationship_id = $creation['relationship_id'];
		if ( $relationship_id && ! ShadowPurchases::acquire_lock( $relationship_id ) ) {
			return self::error( 'creation_conflict' );
		}

		try {
			return self::attempts( $creation, $save_relationship );
		} finally {
			if ( $relationship_id ) {
				ShadowPurchases::release_lock( $relationship_id );
			}
		}
	}

	/**
	 * The result of a creation that was already saved under a request ID, so
	 * a caller can answer a repeated request before its own checks.
	 *
	 * @param array $request As for create(); relationship and selection aren't needed.
	 * @return array|WP_Error|null Null when there is none; an error when the ID was used for something else.
	 */
	public static function replay( array $request ) {
		return self::completed( self::normalize( $request ) );
	}

	/**
	 * Bring a request into one shape.
	 *
	 * @param array $request See create().
	 * @return array
	 */
	private static function normalize( array $request ) {
		$option_ids = array_values( array_unique( array_filter( array_map( 'intval', (array) ( $request['option_ids'] ?? array() ) ) ) ) );
		sort( $option_ids );

		return array(
			'event_date_id'   => (int) $request['event_date_id'],
			'participant_id'  => (int) $request['participant_id'],
			'relationship_id' => (int) ( $request['relationship_id'] ?? 0 ),
			'ticket_type_id'  => (int) ( $request['ticket_type_id'] ?? 0 ),
			'option_ids'      => $option_ids,
			'attended_at'     => empty( $request['attended_at'] ) ? null : (string) $request['attended_at'],
			'name'            => trim( (string) ( $request['name'] ?? '' ) ),
			'surname'         => trim( (string) ( $request['surname'] ?? '' ) ),
			'email'           => (string) ( $request['email'] ?? '' ),
			'reason'          => isset( $request['reason'] ) ? trim( (string) $request['reason'] ) : null,
			'request_id'      => (string) ( $request['request_id'] ?? '' ),
			'inputs'          => (array) ( $request['inputs'] ?? array() ),
			'user_id'         => (int) ( $request['user_id'] ?? 0 ),
		);
	}

	/**
	 * The result saved under this request ID, see replay().
	 *
	 * @param array $creation Normalized creation.
	 * @return array|WP_Error|null
	 */
	private static function completed( array $creation ) {
		$receipt = '' !== $creation['request_id'] ? TicketCreationReceipt::find( $creation['request_id'] ) : null;
		if ( ! $receipt ) {
			return null;
		}

		if ( ! TicketCreationReceipt::matches( $receipt, $creation ) ) {
			return self::error( 'request_id_reused' );
		}

		return self::result( (int) $receipt->signup_id, (int) $receipt->ticket_id, (int) $receipt->relationship_id, (string) $receipt->created_at, true );
	}

	/**
	 * Why the ticket type or activities can't be chosen on this event date.
	 *
	 * @param array $creation Normalized creation.
	 * @return WP_Error|null
	 */
	private static function selection_error( array $creation ) {
		$event_date = EventDates::get_by_id( $creation['event_date_id'] );
		if ( ! $event_date ) {
			return self::error( 'invalid_event_date' );
		}

		$catalogue_id = 'generated' === $event_date->occurrence_type && $event_date->master_id
			? (int) $event_date->master_id
			: (int) $event_date->id;

		if ( $creation['ticket_type_id'] ) {
			$ticket_type = TicketType::get_by_id( $creation['ticket_type_id'] );
			if ( ! $ticket_type || ! in_array( (int) $ticket_type->event_date_id, array( (int) $event_date->id, $catalogue_id ), true ) ) {
				return self::error( 'invalid_ticket_type' );
			}
		}

		if ( $creation['option_ids'] ) {
			$offered = array_map( static fn( $option ) => (int) $option->id, TicketOption::get_all_by_event_date_id( $catalogue_id ) );
			if ( array_diff( $creation['option_ids'], $offered ) ) {
				return self::error( 'invalid_ticket_option' );
			}
		}

		return null;
	}

	/**
	 * Try the creation until the participant's registration holds still.
	 *
	 * @param array    $creation          Normalized creation.
	 * @param callable $save_relationship See create().
	 * @return array|WP_Error
	 */
	private static function attempts( array $creation, callable $save_relationship ) {
		for ( $attempt = 1; $attempt <= self::MAX_ATTEMPTS; $attempt++ ) {
			$result = self::attempt( $creation, $save_relationship );
			if ( ! is_wp_error( $result ) || 'creation_conflict' !== $result->get_error_code() ) {
				return $result;
			}

			// The same request, sent twice, may have finished meanwhile.
			$completed = self::completed( $creation );
			if ( $completed ) {
				return $completed;
			}
		}

		return $result;
	}

	/**
	 * Try the creation once.
	 *
	 * @param array    $creation          Normalized creation.
	 * @param callable $save_relationship See create().
	 * @return array|WP_Error `creation_conflict` when it is worth starting over.
	 */
	private static function attempt( array $creation, callable $save_relationship ) {
		// Which places to lock has to be known before locking; it is checked
		// again under the locks.
		$plan = self::plan( $creation );

		try {
			return AtomicSave::without_reconnecting(
				static function () use ( $creation, $plan, $save_relationship ) {
					return TicketCapacity::with_capacity_lock(
						$plan['demands'],
						static function () use ( $creation, $plan, $save_relationship ) {
							return self::plan( $creation ) == $plan // phpcs:ignore Universal.Operators.StrictComparisons.LooseEqual -- compares rows by value.
								? self::create_locked( $creation, $plan, $save_relationship )
								: self::error( 'creation_conflict' );
						},
						array(
							'checked'        => true,
							// Two requests for one participant take turns here,
							// also when neither needs a place.
							'event_date_ids' => array( $creation['event_date_id'] ),
							'before_read'    => static function () use ( $creation, $plan ) {
								return self::claim( $creation, $plan );
							},
						)
					);
				}
			);
		} catch ( \Throwable $e ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( 'Fair Events: ticket creation rolled back: ' . $e->getMessage() );
			}

			return self::error( 'ticket_creation_failed' );
		}
	}

	/**
	 * Decide what the creation has to write, from the records as they are.
	 *
	 * @param array $creation Normalized creation.
	 * @return array{action: string, purchase: object|null, ticket: object|null, demands: array[]}
	 *               The action is `create`, `confirm` (the relationship's own registration) or `none` (already
	 *               admitted by another purchase or ticket). The demands are everything the ticket holds.
	 */
	private static function plan( array $creation ) {
		$purchase = $creation['relationship_id'] ? ShadowPurchases::purchase_for( $creation['relationship_id'] ) : null;
		$ticket   = $purchase ? ( EventTicket::get_by_signup_id( (int) $purchase->id )[0] ?? null ) : null;
		$plan     = array(
			'action'   => 'create',
			'purchase' => $purchase,
			'ticket'   => $ticket,
			'demands'  => array(),
		);

		$usable = $ticket && self::is_usable( $purchase, $ticket, $creation['event_date_id'] );
		if ( ! ( $usable && self::holds_places( $purchase, $ticket ) ) && self::is_admitted( $creation ) ) {
			$plan['action'] = 'none';
			return $plan;
		}

		$type_id    = $creation['ticket_type_id'];
		$option_ids = $creation['option_ids'];
		if ( $usable ) {
			$plan['action'] = 'confirm';
			// A paid upgrade decides the type, as in ShadowPurchases.
			$type_id = PurchaseLifecycle::has_paid_upgrade( (int) $purchase->id ) ? (int) $ticket->ticket_type_id : $type_id;
			// What the ticket already had comes back with it; an activity
			// released from it doesn't.
			$option_ids = array_values(
				array_unique(
					array_merge(
						EventTicketActivity::get_active_option_ids( array( (int) $ticket->id ) ),
						array_diff( $option_ids, EventTicketActivity::get_released_option_ids( (int) $ticket->id ) )
					)
				)
			);
		}

		$plan['demands'][] = array(
			'event_date_id'  => $creation['event_date_id'],
			'ticket_type_id' => $type_id,
			'quantity'       => 1,
			'option_ids'     => $option_ids,
		);

		return $plan;
	}

	/**
	 * Whether the relationship's own registration can admit the participant
	 * (again). A ticket that ended on its own, was deleted, left the date or
	 * is held by someone else now can't.
	 *
	 * @param object $purchase      Registration row.
	 * @param object $ticket        Its ticket row.
	 * @param int    $event_date_id Event date.
	 * @return bool
	 */
	private static function is_usable( $purchase, $ticket, int $event_date_id ) {
		if ( EventTicket::is_deleted( $ticket ) || (int) $ticket->event_date_id !== $event_date_id || 'refunded' === (string) $ticket->status ) {
			return false;
		}
		if ( ShadowPurchases::is_held_by_another( $purchase ) ) {
			return false;
		}

		return ! in_array( (string) $ticket->status, EventTicket::INACTIVE_STATUSES, true )
			|| in_array( (string) $purchase->status, EventTicket::INACTIVE_STATUSES, true );
	}

	/**
	 * Whether a registration's ticket takes its places now.
	 *
	 * @param object $purchase Registration row.
	 * @param object $ticket   Its ticket row.
	 * @return bool
	 */
	private static function holds_places( $purchase, $ticket ) {
		return TicketCapacity::signup_holds_places( $purchase )
			&& ! in_array( (string) $ticket->status, EventTicket::INACTIVE_STATUSES, true );
	}

	/**
	 * Whether another purchase or ticket already admits the participant, by
	 * the rule ShadowPurchases uses.
	 *
	 * @param array $creation Normalized creation.
	 * @return bool
	 */
	private static function is_admitted( array $creation ) {
		return ! ShadowPurchases::qualifies(
			(object) array(
				'label'          => 'signed_up',
				'participant_id' => $creation['participant_id'],
				'event_date_id'  => $creation['event_date_id'],
				'ticket_type_id' => $creation['ticket_type_id'],
			)
		);
	}

	/**
	 * Write the receipt, then lock the registration being confirmed.
	 *
	 * The receipt comes first, so the same request sent twice waits for the
	 * first one here instead of being checked against its result.
	 *
	 * @param array $creation Normalized creation.
	 * @param array $plan     Result of plan().
	 * @return true|WP_Error
	 */
	private static function claim( array $creation, array $plan ) {
		global $wpdb;

		if ( '' !== $creation['request_id'] ) {
			$written = TicketCreationReceipt::create( $creation );
			if ( ! $written ) {
				return self::error( null === $written ? 'ticket_creation_failed' : 'creation_conflict' );
			}
		}

		if ( $plan['purchase'] ) {
			EventSignup::get_for_update( (int) $plan['purchase']->id );
			if ( '' !== (string) $wpdb->last_error || null === EventTicket::lock_by_signup_id( (int) $plan['purchase']->id ) ) {
				return self::error( 'ticket_creation_failed' );
			}
		}

		return true;
	}

	/**
	 * Check the limits against the locked rows and write everything.
	 *
	 * @param array    $creation          Normalized creation.
	 * @param array    $plan              Result of plan(), confirmed under the locks.
	 * @param callable $save_relationship See create().
	 * @return array|WP_Error
	 */
	private static function create_locked( array $creation, array $plan, callable $save_relationship ) {
		$ticket = null;
		if ( 'none' !== $plan['action'] ) {
			$exceeding = self::exceeding( $plan );
			if ( is_wp_error( $exceeding ) ) {
				return $exceeding;
			}
			if ( $exceeding && null === $creation['reason'] ) {
				return AtomicSave::capacity_error( $exceeding );
			}

			$ticket = self::write( $creation, $plan, $exceeding );
			if ( ! $ticket ) {
				return self::error( 'ticket_creation_failed' );
			}
		}

		$relationship_id = $save_relationship( $ticket );
		if ( is_wp_error( $relationship_id ) ) {
			$status = (int) ( ( (array) $relationship_id->get_error_data() )['status'] ?? 500 );

			return $status >= 400 && $status < 500 ? $relationship_id : self::error( 'relationship_update_failed' );
		}
		if ( ! is_int( $relationship_id ) || $relationship_id <= 0 ) {
			return self::error( 'relationship_update_failed' );
		}

		$signup_id = $ticket ? (int) $ticket->signup_id : 0;
		$ticket_id = $ticket ? (int) $ticket->id : 0;
		if ( ( 'create' === $plan['action'] && ! self::link_provenance( $signup_id, $relationship_id ) )
			|| ( '' !== $creation['request_id'] && ! TicketCreationReceipt::complete( $creation['request_id'], $signup_id, $ticket_id, $relationship_id ) )
		) {
			return self::error( 'ticket_creation_failed' );
		}

		return self::result( $signup_id, $ticket_id, $relationship_id, gmdate( 'Y-m-d H:i:s' ), false );
	}

	/**
	 * The limits the creation goes past. A place the ticket already takes
	 * isn't asked for again.
	 *
	 * @param array $plan Result of plan().
	 * @return array[]|WP_Error Projections past their limit.
	 */
	private static function exceeding( array $plan ) {
		$demand = $plan['demands'][0];
		$held   = array();
		if ( 'confirm' === $plan['action'] && self::holds_places( $plan['purchase'], $plan['ticket'] ) ) {
			$held[] = array(
				'event_date_id'  => $demand['event_date_id'],
				'ticket_type_id' => (int) $plan['ticket']->ticket_type_id,
				'quantity'       => 1,
			);

			$demand['option_ids'] = array_diff( $demand['option_ids'], EventTicketActivity::get_active_option_ids( array( (int) $plan['ticket']->id ) ) );
		}

		$needed      = TicketCapacity::places_needed( $plan['demands'] );
		$taken       = TicketCapacity::places_needed( $held );
		$projections = TicketCapacity::activity_projections( array( $demand ) );
		foreach ( array(
			'ticket_type' => array_diff_key( $needed['ticket_types'], $taken['ticket_types'] ),
			'event_date'  => array_diff_key( $needed['event_dates'], $taken['event_dates'] ),
		) as $scope => $places ) {
			foreach ( $places as $id => $adding ) {
				$projection = TicketCapacity::projection( $scope, (int) $id, $adding );
				if ( ! $projection ) {
					return self::error( 'ticket_creation_failed' );
				}
				array_unshift( $projections, $projection );
			}
		}

		return array_values( array_filter( $projections, array( TicketCapacity::class, 'projection_exceeds' ) ) );
	}

	/**
	 * Write the registration, its ticket, activities, check-in and
	 * over-capacity records.
	 *
	 * @param array   $creation  Normalized creation.
	 * @param array   $plan      Result of plan().
	 * @param array[] $exceeding Projections past their limit.
	 * @return object|null The ticket row, or null when something could not be written.
	 */
	private static function write( array $creation, array $plan, array $exceeding ) {
		$demand    = $plan['demands'][0];
		$ticket_id = 'confirm' === $plan['action']
			? self::confirm( $plan, (int) $demand['ticket_type_id'] )
			: self::insert( $creation, $plan );
		if ( ! $ticket_id ) {
			return null;
		}

		$options = array_map(
			static fn( $option_id ) => array(
				'id'   => $option_id,
				'name' => TicketCapacity::ticket_option_name( $option_id ),
			),
			array_values( array_intersect( $creation['option_ids'], $demand['option_ids'] ) )
		);
		if ( ! EventTicketActivity::confirm( $ticket_id, $options ) ) {
			return null;
		}
		if ( $creation['attended_at'] && ! EventTicket::set_attended( $ticket_id, true, $creation['attended_at'] ) ) {
			return null;
		}

		$ticket = EventTicket::get_by_id( $ticket_id );

		return $ticket && self::record_overrides( $creation, $ticket, $exceeding ) ? $ticket : null;
	}

	/**
	 * Insert a registration with one ticket. A registration whose ticket
	 * can't be used again stays as history and lets go of the relationship.
	 *
	 * @param array $creation Normalized creation.
	 * @param array $plan     Result of plan().
	 * @return int Ticket ID, or 0 when it could not be written.
	 */
	private static function insert( array $creation, array $plan ) {
		if ( $plan['purchase'] && ! self::link_provenance( (int) $plan['purchase']->id, null ) ) {
			return 0;
		}

		$signup_id = EventSignup::save_in_transaction(
			array(
				'event_date_id'  => $creation['event_date_id'],
				'ticket_type_id' => $creation['ticket_type_id'],
				'name'           => $creation['name'],
				'surname'        => $creation['surname'],
				'email'          => $creation['email'],
				'quantity'       => 1,
				'amount'         => 0,
				'status'         => 'confirmed',
				'participant_id' => $creation['participant_id'],
			)
		);
		$tickets   = $signup_id ? EventTicket::get_by_signup_id( (int) $signup_id ) : array();

		return $tickets ? (int) $tickets[0]->id : 0;
	}

	/**
	 * Confirm the relationship's own registration and its ticket.
	 *
	 * @param array $plan           Result of plan().
	 * @param int   $ticket_type_id Ticket type, 0 for none.
	 * @return int Ticket ID, or 0 when it could not be written.
	 */
	private static function confirm( array $plan, int $ticket_type_id ) {
		global $wpdb;

		$placement = array(
			'status'         => 'confirmed',
			'ticket_type_id' => $ticket_type_id ? $ticket_type_id : null,
		);

		$written = false !== $wpdb->update(
			$wpdb->prefix . 'fair_events_signups',
			$placement + array( 'payment_expires_at' => null ),
			array( 'id' => (int) $plan['purchase']->id )
		) && false !== $wpdb->update( EventTicket::table(), $placement, array( 'id' => (int) $plan['ticket']->id ) );

		return $written ? (int) $plan['ticket']->id : 0;
	}

	/**
	 * Name the relationship a registration belongs to.
	 *
	 * @param int      $signup_id       Registration.
	 * @param int|null $relationship_id Relationship, or null to let go of it.
	 * @return bool
	 */
	private static function link_provenance( int $signup_id, ?int $relationship_id ) {
		global $wpdb;

		return false !== $wpdb->update(
			$wpdb->prefix . 'fair_events_signups',
			array( 'legacy_event_participant_id' => $relationship_id ),
			array( 'id' => $signup_id ),
			array( '%d' ),
			array( '%d' )
		);
	}

	/**
	 * Flag every limit the creation goes past, and record each once in the
	 * override audit.
	 *
	 * @param array   $creation  Normalized creation.
	 * @param object  $ticket    Ticket row.
	 * @param array[] $exceeding Projections past their limit.
	 * @return bool False when something could not be written.
	 */
	private static function record_overrides( array $creation, $ticket, array $exceeding ) {
		if ( $exceeding && ! EventSignup::mark_over_capacity( (int) $ticket->signup_id ) ) {
			return false;
		}

		foreach ( $exceeding as $exceeded ) {
			$option_id     = 'ticket_option' === $exceeded['scope'] ? (int) $exceeded['id'] : 0;
			$event_date_id = 'event_date' === $exceeded['scope'] ? (int) $exceeded['id'] : (int) ( $exceeded['event_date_id'] ?? $creation['event_date_id'] );

			$recorded = ( ! $option_id || EventTicketActivity::mark_over_capacity( (int) $ticket->id, array( $option_id ) ) )
				&& EventCapacityOverride::create(
					array(
						'signup_id'          => (int) $ticket->signup_id,
						'action'             => 'add',
						'to_event_date_id'   => $event_date_id,
						'to_ticket_type_id'  => (int) $ticket->ticket_type_id,
						'ticket_id'          => (int) $ticket->id,
						'ticket_option_id'   => $option_id,
						'ticket_option_name' => $option_id ? $exceeded['label'] : '',
						'ticket_count'       => 1,
						'taken'              => (int) $exceeded['taken'],
						'capacity'           => (int) $exceeded['capacity'],
						'reason'             => $creation['reason'],
						'user_id'            => $creation['user_id'],
					)
				);
			if ( ! $recorded ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Fair Events' tables that take part in a creation.
	 *
	 * @return string[]
	 */
	private static function tables() {
		global $wpdb;

		return array(
			$wpdb->prefix . 'fair_event_dates',
			$wpdb->prefix . 'fair_events_ticket_types',
			$wpdb->prefix . 'fair_events_ticket_options',
			$wpdb->prefix . 'fair_events_signups',
			EventTicket::table(),
			EventTicketActivity::table(),
			EventCapacityOverride::table(),
			TicketCreationReceipt::table(),
		);
	}

	/**
	 * A saved creation, as reported to the caller.
	 *
	 * @param int    $signup_id       Registration, 0 when none was needed.
	 * @param int    $ticket_id       Ticket, 0 when none was needed.
	 * @param int    $relationship_id The caller's relationship.
	 * @param string $created_at      UTC datetime it was saved.
	 * @param bool   $replayed        Whether an earlier request saved it.
	 * @return array
	 */
	private static function result( int $signup_id, int $ticket_id, int $relationship_id, string $created_at, bool $replayed ) {
		return array(
			'signup_id'       => $signup_id,
			'ticket_id'       => $ticket_id,
			'relationship_id' => $relationship_id,
			'created_at'      => $created_at,
			'replayed'        => $replayed,
		);
	}

	/**
	 * Why nothing was created, as a REST error.
	 *
	 * @param string $code Error code.
	 * @return WP_Error
	 */
	private static function error( string $code ) {
		$errors = array(
			'invalid_event_date'         => array( 404, __( 'Event date not found.', 'fair-events' ) ),
			'invalid_ticket_type'        => array( 400, __( 'The chosen ticket type is not available on this event date. Nothing was changed.', 'fair-events' ) ),
			'invalid_ticket_option'      => array( 400, __( 'One of the selected activities does not belong to this event. Nothing was changed.', 'fair-events' ) ),
			'override_reason_required'   => array( 400, __( 'Enter a reason for going over capacity.', 'fair-events' ) ),
			'request_id_reused'          => array( 409, __( 'This request was already used for a different change. Reload the page and try again.', 'fair-events' ) ),
			'creation_conflict'          => array( 409, __( 'This participant was being changed at the same time. Nothing was changed. Try again.', 'fair-events' ) ),
			'ticket_creation_failed'     => array( 500, __( 'The ticket could not be created. Nothing was changed. Try again.', 'fair-events' ) ),
			'relationship_update_failed' => array( 500, __( 'The ticket was not created because the participant could not be updated. Nothing was changed. Try again.', 'fair-events' ) ),
			'atomic_save_unavailable'    => array( 503, __( 'Participants can’t be signed up because this site’s database can’t undo a change that fails halfway. Ask your host to convert the Fair Events and Fair Audience tables to InnoDB. Nothing was changed.', 'fair-events' ) ),
		);

		return new WP_Error( $code, $errors[ $code ][1], array( 'status' => $errors[ $code ][0] ) );
	}
}
