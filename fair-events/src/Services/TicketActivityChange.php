<?php
/**
 * Changing the activities of one ticket
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Database\Schema;
use FairEvents\Models\EventCapacityOverride;
use FairEvents\Models\EventSignup;
use FairEvents\Models\EventTicket;
use FairEvents\Models\EventTicketActivity;
use FairEvents\Models\TicketActivityChangeReceipt;
use FairEvents\Models\TicketRefund;
use FairEvents\Models\TicketType;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Decides whether a ticket may take an organizer's complete selection of
 * activities, and saves it with its places, capacity flags, override history
 * and receipt in one transaction (#2957). A ticket type and check-in
 * submitted with it are saved in the same step.
 *
 * Activities left out are released, new ones are reserved, and the ones kept
 * stay exactly as they are, with their status, hold and name. An empty
 * selection releases them all, if the ticket's type allows it. The holder,
 * purchaser, signup, payment and the purchase's other tickets are not touched.
 *
 * A plugin that keeps records derived from tickets passes a callback, which
 * runs inside the transaction after Fair Events' own writes. When it fails,
 * everything is undone. The contract is described in
 * BUSINESS_DATA_OWNERSHIP.md § Changing a ticket's activities.
 *
 * Callers authorize the organizer first: this service doesn't.
 */
class TicketActivityChange {

	/**
	 * Version of the contract: the arguments of change(), its callback and
	 * its replay by request ID.
	 */
	const CONTRACT_VERSION = 1;

	/**
	 * Database version that stores the receipts.
	 */
	const REQUIRED_DB_VERSION = '3.72.0';

	/**
	 * How often a change starts over when the ticket is edited while its
	 * locks are being taken.
	 */
	const MAX_ATTEMPTS = 3;

	/**
	 * Whether this installation offers a version of the contract. False
	 * while the database upgrade it needs hasn't run.
	 *
	 * @param int $contract_version Contract version the caller was written for.
	 * @return bool
	 */
	public static function supports( int $contract_version ) {
		return self::CONTRACT_VERSION === $contract_version
			&& version_compare( Schema::get_db_version(), self::REQUIRED_DB_VERSION, '>=' );
	}

	/**
	 * Give one ticket a selection of activities.
	 *
	 * With a request ID, repeating a saved change returns its result without
	 * writing anything, even after the ticket was edited again. A refused or
	 * failed change leaves the ID free to use again. Without one, asking for
	 * what the ticket already has changes nothing.
	 *
	 * @param array         $request              Keys: ticket_id, event_date_id, option_ids (every activity the ticket
	 *                                            shall have), ticket_type_id (null to keep it), attended (bool, or
	 *                                            null to keep it), reason (string to go past a limit, else null),
	 *                                            request_id (empty for a change that can't be replayed), user_id.
	 * @param callable|null $update_relationships Runs in the transaction when something changed, with the ticket row
	 *                                            and the option IDs it had before and has now. False, a WP_Error or
	 *                                            an exception undoes the change; a WP_Error with a 4xx status is
	 *                                            returned as the refusal. It must not start or end a transaction, or
	 *                                            do anything that can't be rolled back.
	 * @param string[]      $callback_tables      Prefixed names of the tables the callback writes to.
	 * @return array|WP_Error Keys: ticket_id, changed_at (UTC), replayed.
	 */
	public static function change( array $request, ?callable $update_relationships = null, array $callback_tables = array() ) {
		$change = self::normalize( $request );
		if ( '' === $change['reason'] ) {
			return self::error( 'override_reason_required' );
		}

		// Before any check whose answer the completed change altered.
		$completed = self::completed( $change );
		if ( $completed ) {
			return $completed;
		}

		if ( ! AtomicSave::covers( array_merge( self::tables(), $callback_tables ) ) ) {
			return self::error( 'atomic_save_unavailable' );
		}

		$ticket = EventTicket::get_by_id( $change['ticket_id'] );
		if ( ! $ticket ) {
			return self::error( 'ticket_not_found' );
		}

		// A sync of the relationship the ticket was created for writes its
		// activities too.
		$signup          = EventSignup::get_by_id( (int) $ticket->signup_id );
		$relationship_id = $signup ? (int) ( $signup->legacy_event_participant_id ?? 0 ) : 0;
		if ( $relationship_id && ! ShadowPurchases::acquire_lock( $relationship_id ) ) {
			return self::error( 'change_conflict' );
		}

		try {
			return self::attempts( $change, $update_relationships );
		} finally {
			if ( $relationship_id ) {
				ShadowPurchases::release_lock( $relationship_id );
			}
		}
	}

	/**
	 * Bring a request into one shape.
	 *
	 * @param array $request See change().
	 * @return array
	 */
	private static function normalize( array $request ) {
		$option_ids = array_values( array_unique( array_map( 'intval', (array) $request['option_ids'] ) ) );
		sort( $option_ids );

		return array(
			'ticket_id'      => (int) $request['ticket_id'],
			'event_date_id'  => (int) $request['event_date_id'],
			'option_ids'     => $option_ids,
			'ticket_type_id' => isset( $request['ticket_type_id'] ) ? (int) $request['ticket_type_id'] : null,
			'attended'       => isset( $request['attended'] ) ? (bool) $request['attended'] : null,
			'reason'         => isset( $request['reason'] ) ? trim( (string) $request['reason'] ) : null,
			'request_id'     => (string) ( $request['request_id'] ?? '' ),
			'user_id'        => (int) ( $request['user_id'] ?? 0 ),
		);
	}

	/**
	 * The result of a change that was already saved under this request ID.
	 *
	 * @param array $change Normalized change.
	 * @return array|WP_Error|null Null when there is none; an error when the ID was used for something else.
	 */
	private static function completed( array $change ) {
		$receipt = '' !== $change['request_id'] ? TicketActivityChangeReceipt::find( $change['request_id'] ) : null;
		if ( ! $receipt ) {
			return null;
		}

		return TicketActivityChangeReceipt::matches( $receipt, $change )
			? self::result( $change, (string) $receipt->created_at, true )
			: self::error( 'request_id_reused' );
	}

	/**
	 * Try the change until the ticket holds still.
	 *
	 * @param array         $change               Normalized change.
	 * @param callable|null $update_relationships See change().
	 * @return array|WP_Error
	 */
	private static function attempts( array $change, ?callable $update_relationships ) {
		for ( $attempt = 1; $attempt <= self::MAX_ATTEMPTS; $attempt++ ) {
			$result = self::attempt( $change, $update_relationships );
			if ( ! is_wp_error( $result ) || 'change_conflict' !== $result->get_error_code() ) {
				return $result;
			}

			// The same request, sent twice, may have finished meanwhile.
			$completed = self::completed( $change );
			if ( $completed ) {
				return $completed;
			}
		}

		return $result;
	}

	/**
	 * Try the change once.
	 *
	 * @param array         $change               Normalized change.
	 * @param callable|null $update_relationships See change().
	 * @return array|WP_Error `change_conflict` when it is worth starting over.
	 */
	private static function attempt( array $change, ?callable $update_relationships ) {
		$ticket = EventTicket::get_by_id( $change['ticket_id'] );
		if ( ! $ticket ) {
			return self::error( 'ticket_not_found' );
		}

		// Which places to lock has to be known before locking; it is checked
		// again once the ticket is locked.
		$type_id  = (int) $ticket->ticket_type_id;
		$held_ids = EventTicketActivity::get_active_option_ids( array( $change['ticket_id'] ) );
		sort( $held_ids );
		$new_type = null !== $change['ticket_type_id'] && $change['ticket_type_id'] !== $type_id;
		$demand   = array(
			'event_date_id'  => $change['event_date_id'],
			'ticket_type_id' => $new_type ? $change['ticket_type_id'] : $type_id,
			'quantity'       => $new_type ? 1 : 0,
			'option_ids'     => array_values( array_unique( array_merge( $held_ids, $change['option_ids'] ) ) ),
		);
		$locked   = null;

		try {
			return AtomicSave::without_reconnecting(
				static function () use ( $change, $demand, $type_id, $held_ids, $update_relationships, &$locked ) {
					return TicketCapacity::with_capacity_lock(
						array( $demand ),
						static function () use ( $change, $update_relationships, &$locked ) {
							return self::change_locked( $change, $locked, $update_relationships );
						},
						array(
							'checked'        => true,
							'event_date_ids' => array( $change['event_date_id'] ),
							'before_read'    => static function () use ( $change, $type_id, $held_ids, &$locked ) {
								$locked = self::lock_ticket( $change, $type_id, $held_ids );

								return $locked;
							},
						)
					);
				}
			);
		} catch ( \Throwable $e ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( 'Fair Events: ticket activity change rolled back: ' . $e->getMessage() );
			}

			return self::error( 'change_failed' );
		}
	}

	/**
	 * Write the receipt, then lock the ticket and its activities.
	 *
	 * The receipt comes first, so the same request sent twice waits for the
	 * first one here instead of being checked against its result.
	 *
	 * @param array $change   Normalized change.
	 * @param int   $type_id  Ticket type the locks were chosen for.
	 * @param int[] $held_ids Activities taking a place that the locks were chosen for, sorted.
	 * @return array|WP_Error Keys: ticket (locked row), held_ids, activities (rows not released, by option ID).
	 */
	private static function lock_ticket( array $change, int $type_id, array $held_ids ) {
		global $wpdb;

		if ( '' !== $change['request_id'] ) {
			$written = TicketActivityChangeReceipt::create( $change );
			if ( ! $written ) {
				return self::error( null === $written ? 'change_failed' : 'change_conflict' );
			}
		}

		$ticket = EventTicket::get_for_update( $change['ticket_id'] );
		if ( '' !== (string) $wpdb->last_error ) {
			return self::error( 'change_failed' );
		}
		if ( ! $ticket || EventTicket::is_deleted( $ticket ) || (int) $ticket->event_date_id !== $change['event_date_id'] ) {
			return self::error( 'ticket_not_found' );
		}

		$rows = EventTicketActivity::lock_by_ticket_id( $change['ticket_id'] );
		if ( null === $rows ) {
			return self::error( 'change_failed' );
		}

		$current    = array();
		$activities = array();
		foreach ( $rows as $row ) {
			if ( EventTicketActivity::is_released_row( $row ) ) {
				continue;
			}
			$activities[ (int) $row->ticket_option_id ] = $row;
			if ( EventTicketActivity::is_active_row( $row ) ) {
				$current[] = (int) $row->ticket_option_id;
			}
		}
		sort( $current );

		if ( $current !== $held_ids || (int) $ticket->ticket_type_id !== $type_id ) {
			return self::error( 'change_conflict' );
		}

		return array(
			'ticket'     => $ticket,
			'held_ids'   => $held_ids,
			'activities' => $activities,
		);
	}

	/**
	 * Check the change against the locked rows and write it.
	 *
	 * @param array         $change               Normalized change.
	 * @param array         $locked               Result of lock_ticket().
	 * @param callable|null $update_relationships See change().
	 * @return array|WP_Error
	 */
	private static function change_locked( array $change, array $locked, ?callable $update_relationships ) {
		$ticket  = $locked['ticket'];
		$refusal = self::refusal( $ticket );
		if ( $refusal ) {
			return $refusal;
		}

		$plan = self::plan( $change, $locked );
		if ( is_wp_error( $plan ) ) {
			return $plan;
		}
		if ( ! $plan['changed'] ) {
			return self::result( $change, gmdate( 'Y-m-d H:i:s' ), false );
		}

		$exceeding = self::exceeding( $ticket, $plan );
		if ( is_wp_error( $exceeding ) ) {
			return $exceeding;
		}
		if ( $exceeding && null === $change['reason'] ) {
			return AtomicSave::capacity_error( $exceeding );
		}

		if ( ! self::write( $change, $ticket, $plan ) || ! self::record_overrides( $change, $ticket, $plan, $exceeding ) ) {
			return self::error( 'change_failed' );
		}

		if ( $update_relationships ) {
			$refusal = self::relationship_refusal( $update_relationships( EventTicket::get_by_id( $change['ticket_id'] ), array_keys( $locked['activities'] ), $change['option_ids'] ) );
			if ( $refusal ) {
				return $refusal;
			}
		}

		return self::result( $change, gmdate( 'Y-m-d H:i:s' ), false );
	}

	/**
	 * Why a ticket can't be edited, if it can't.
	 *
	 * @param object $ticket Locked ticket row.
	 * @return WP_Error|null
	 */
	private static function refusal( $ticket ) {
		if ( in_array( (string) $ticket->status, EventTicket::INACTIVE_STATUSES, true ) ) {
			return self::error( 'ticket_inactive' );
		}
		if ( null !== EventTicket::refund_hold( (int) $ticket->id ) ) {
			return self::error( 'ticket_refund_pending' );
		}

		return 'confirmed' === (string) $ticket->status ? null : self::error( 'ticket_awaiting_payment' );
	}

	/**
	 * What the change has to write, or why the ticket can't take it. The
	 * rules apply to the complete selection, and only when the type or the
	 * activities change, so a check-in never fails over a selection made
	 * under older rules.
	 *
	 * @param array $change Normalized change.
	 * @param array $locked Result of lock_ticket().
	 * @return array|WP_Error Keys: changed (bool), new_type (TicketType|null), added (TicketOption[]), removed_ids (int[]).
	 */
	private static function plan( array $change, array $locked ) {
		$ticket = $locked['ticket'];
		$type   = $ticket->ticket_type_id ? TicketType::get_by_id( (int) $ticket->ticket_type_id ) : null;

		$new_type = self::new_type( $change, $ticket, $type );
		if ( is_wp_error( $new_type ) ) {
			return $new_type;
		}

		$offered = array();
		foreach ( TicketEditRules::activities( $change['event_date_id'] ) as $option ) {
			$offered[ (int) $option->id ] = $option;
		}
		if ( array_diff( $change['option_ids'], array_keys( $offered ) ) ) {
			return self::error( 'invalid_ticket_option' );
		}

		// An add-on hold that ran out takes no place: chosen, it is reserved
		// again, and left out, it goes.
		$added_ids   = array_diff( $change['option_ids'], $locked['held_ids'] );
		$removed_ids = array_diff( array_keys( $locked['activities'] ), $change['option_ids'] );

		if ( $new_type || $added_ids || $removed_ids ) {
			$rule_error = TicketEditRules::activity_count_error( $new_type ?? $type, count( $change['option_ids'] ) );
			if ( $rule_error ) {
				return $rule_error;
			}
		}

		foreach ( $removed_ids as $option_id ) {
			if ( self::is_being_refunded( (int) $locked['activities'][ $option_id ]->id ) ) {
				return self::error( 'session_refund_pending' );
			}
		}

		return array(
			'changed'     => $new_type || $added_ids || $removed_ids
				|| ( null !== $change['attended'] && ! empty( $ticket->attended_at ) !== $change['attended'] ),
			'new_type'    => $new_type,
			'added'       => array_values( array_intersect_key( $offered, array_flip( $added_ids ) ) ),
			'removed_ids' => array_values( $removed_ids ),
		);
	}

	/**
	 * The type the ticket changes to.
	 *
	 * @param array           $change Normalized change.
	 * @param object          $ticket Locked ticket row.
	 * @param TicketType|null $type   The ticket's current type.
	 * @return TicketType|WP_Error|null Null when it keeps its type.
	 */
	private static function new_type( array $change, $ticket, $type ) {
		if ( null === $change['ticket_type_id'] || (int) $ticket->ticket_type_id === $change['ticket_type_id'] ) {
			return null;
		}
		if ( ! $type ) {
			return self::error( 'ticket_type_not_changeable' );
		}

		foreach ( TicketEditRules::ticket_type_targets( $change['event_date_id'], $type ) as $target ) {
			if ( (int) $target->id === $change['ticket_type_id'] ) {
				return $target;
			}
		}

		return self::error( 'invalid_ticket_type' );
	}

	/**
	 * Whether a refund of one activity is still undecided, which keeps its
	 * reservation until the outcome is known.
	 *
	 * @param int $activity_id Activity row ID.
	 * @return bool
	 */
	private static function is_being_refunded( int $activity_id ) {
		$refund = TicketRefund::available() ? TicketRefund::get_active_for_activity( $activity_id ) : null;

		return $refund && in_array( (string) $refund->status, TicketRefund::HOLDING_STATUSES, true );
	}

	/**
	 * The limits the change goes past: a place of the new type, and one of
	 * each activity the ticket doesn't already hold.
	 *
	 * @param object $ticket Locked ticket row.
	 * @param array  $plan   Result of plan().
	 * @return array[]|WP_Error Projections past their limit.
	 */
	private static function exceeding( $ticket, array $plan ) {
		$projections = array();
		if ( $plan['new_type'] ) {
			$projection = TicketCapacity::projection( 'ticket_type', (int) $plan['new_type']->id, 1 );
			if ( ! $projection ) {
				return self::error( 'change_failed' );
			}
			$projections[] = $projection;
		}

		$demand = array(
			'event_date_id'  => (int) $ticket->event_date_id,
			'ticket_type_id' => $plan['new_type'] ? (int) $plan['new_type']->id : (int) $ticket->ticket_type_id,
			'quantity'       => 0,
			'option_ids'     => array_map( static fn( $option ) => (int) $option->id, $plan['added'] ),
		);

		return array_values(
			array_filter(
				array_merge( $projections, TicketCapacity::activity_projections( array( $demand ) ) ),
				array( TicketCapacity::class, 'projection_exceeds' )
			)
		);
	}

	/**
	 * Write the type, activities and check-in.
	 *
	 * @param array  $change Normalized change.
	 * @param object $ticket Locked ticket row.
	 * @param array  $plan   Result of plan().
	 * @return bool False when something could not be written.
	 */
	private static function write( array $change, $ticket, array $plan ) {
		$ticket_id = (int) $ticket->id;

		return ( ! $plan['new_type'] || EventTicket::set_ticket_type( $ticket_id, (int) $plan['new_type']->id ) )
			&& EventTicketActivity::remove( $ticket_id, $plan['removed_ids'] )
			&& EventTicketActivity::reserve( $ticket_id, $plan['added'] )
			&& ( null === $change['attended'] || EventTicket::set_attended( $ticket_id, $change['attended'] ) );
	}

	/**
	 * Flag every limit the change goes past, and record each once in the
	 * override audit.
	 *
	 * @param array   $change    Normalized change.
	 * @param object  $ticket    Ticket row as it was before the change.
	 * @param array   $plan      Result of plan().
	 * @param array[] $exceeding Projections past their limit.
	 * @return bool False when something could not be written.
	 */
	private static function record_overrides( array $change, $ticket, array $plan, array $exceeding ) {
		if ( $exceeding && ! EventSignup::mark_over_capacity( (int) $ticket->signup_id ) ) {
			return false;
		}

		foreach ( $exceeding as $exceeded ) {
			$is_activity = 'ticket_option' === $exceeded['scope'];
			if ( $is_activity && ! EventTicketActivity::mark_over_capacity( $change['ticket_id'], array( (int) $exceeded['id'] ) ) ) {
				return false;
			}

			$recorded = EventCapacityOverride::create(
				array(
					'signup_id'           => (int) $ticket->signup_id,
					'action'              => $is_activity ? 'activity' : 'change_type',
					'from_event_date_id'  => $change['event_date_id'],
					'to_event_date_id'    => $is_activity ? (int) $exceeded['event_date_id'] : $change['event_date_id'],
					'from_ticket_type_id' => (int) $ticket->ticket_type_id,
					'to_ticket_type_id'   => $plan['new_type'] ? (int) $plan['new_type']->id : (int) $ticket->ticket_type_id,
					'ticket_id'           => $change['ticket_id'],
					'ticket_option_id'    => $is_activity ? (int) $exceeded['id'] : 0,
					'ticket_option_name'  => $is_activity ? $exceeded['label'] : '',
					'ticket_count'        => (int) $exceeded['after'] - (int) $exceeded['taken'],
					'taken'               => (int) $exceeded['taken'],
					'capacity'            => (int) $exceeded['capacity'],
					'reason'              => $change['reason'],
					'user_id'             => $change['user_id'],
				)
			);
			if ( ! $recorded ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Why the caller's records undo the change, if they do.
	 *
	 * @param mixed $updated What the callback returned.
	 * @return WP_Error|null
	 */
	private static function relationship_refusal( $updated ) {
		if ( is_wp_error( $updated ) ) {
			$status = (int) ( ( (array) $updated->get_error_data() )['status'] ?? 500 );
			if ( $status >= 400 && $status < 500 ) {
				return $updated;
			}
		}

		return false === $updated || is_wp_error( $updated ) ? self::error( 'relationship_update_failed' ) : null;
	}

	/**
	 * Fair Events' tables that take part in a change.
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
			TicketActivityChangeReceipt::table(),
		);
	}

	/**
	 * A saved change, as reported to the caller.
	 *
	 * @param array  $change     Normalized change.
	 * @param string $changed_at UTC datetime it was saved.
	 * @param bool   $replayed   Whether an earlier request saved it.
	 * @return array
	 */
	private static function result( array $change, string $changed_at, bool $replayed ) {
		return array(
			'ticket_id'  => $change['ticket_id'],
			'changed_at' => $changed_at,
			'replayed'   => $replayed,
		);
	}

	/**
	 * Why nothing was changed, as a REST error.
	 *
	 * @param string $code Error code.
	 * @return WP_Error
	 */
	private static function error( string $code ) {
		$errors = array(
			'ticket_not_found'           => array( 404, __( 'Ticket not found for this event date.', 'fair-events' ) ),
			'ticket_inactive'            => array( 409, __( 'This ticket is no longer active.', 'fair-events' ) ),
			'ticket_refund_pending'      => array( 409, __( 'Refund pending: this ticket can’t be checked in or changed until its refund is complete or has failed.', 'fair-events' ) ),
			'ticket_awaiting_payment'    => array( 409, __( 'This ticket is awaiting payment. It can be edited once the payment is complete.', 'fair-events' ) ),
			'session_refund_pending'     => array( 409, __( 'A refund of an activity you removed is in progress. Wait for its outcome before removing the activity.', 'fair-events' ) ),
			'ticket_type_not_changeable' => array( 400, __( 'This ticket’s type cannot be changed.', 'fair-events' ) ),
			'invalid_ticket_type'        => array( 400, __( 'The chosen ticket type is not available for this ticket.', 'fair-events' ) ),
			'invalid_ticket_option'      => array( 400, __( 'One of the selected activities does not belong to this event.', 'fair-events' ) ),
			'override_reason_required'   => array( 400, __( 'Enter a reason for going over capacity.', 'fair-events' ) ),
			'request_id_reused'          => array( 409, __( 'This request was already used for a different change. Reload the page and try again.', 'fair-events' ) ),
			'change_conflict'            => array( 409, __( 'This ticket was being changed at the same time. Nothing was saved. Try again.', 'fair-events' ) ),
			'change_failed'              => array( 500, __( 'The ticket could not be saved. Nothing was changed. Try again.', 'fair-events' ) ),
			'relationship_update_failed' => array( 500, __( 'The ticket was not saved because its participant could not be checked or updated. Nothing was changed. Try again.', 'fair-events' ) ),
			'atomic_save_unavailable'    => array( 503, __( 'Activities can’t be changed because this site’s database can’t undo a change that fails halfway. Ask your host to convert the Fair Events and Fair Audience tables to InnoDB. Nothing was changed.', 'fair-events' ) ),
		);

		return new WP_Error( $code, $errors[ $code ][1], array( 'status' => $errors[ $code ][0] ) );
	}
}
