<?php
/**
 * Moving one ticket to another date of its recurring event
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
use FairEvents\Models\TicketMoveReceipt;
use FairEvents\Models\TicketType;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Decides whether a ticket may move, and moves it with its activity places,
 * capacity flags, override history and receipt in one transaction (#2952).
 *
 * Only the ticket's date changes. Its type, activities, check-in, holder and
 * purchaser, its signup and payment, and the purchase's other tickets stay
 * as they are. Places are counted from tickets, so changing the date releases
 * the source places and takes the destination ones at once.
 *
 * A plugin that keeps records derived from tickets passes a callback, which
 * runs inside the transaction after Fair Events' own writes. When it fails,
 * everything is undone. The contract is described in
 * BUSINESS_DATA_OWNERSHIP.md § Moving a ticket to another date.
 *
 * Callers authorize the organizer first: this service doesn't.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketMove {

	/**
	 * Version of the move contract: the arguments of move(), its callback and
	 * its replay by request ID.
	 */
	const CONTRACT_VERSION = 1;

	/**
	 * Database version that stores move receipts.
	 */
	const REQUIRED_DB_VERSION = '3.68.0';

	/**
	 * How often a move starts over when the ticket's activities change while
	 * its locks are being taken.
	 */
	const MAX_ATTEMPTS = 3;

	/**
	 * Whether this installation offers a version of the move contract. False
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
	 * Why a ticket cannot move to any date, if it cannot. Confirmed tickets
	 * and tickets awaiting payment within their hold can move, checked in or
	 * not.
	 *
	 * @param object $ticket Ticket row.
	 * @return WP_Error|null
	 */
	public static function refusal( $ticket ) {
		if ( in_array( (string) $ticket->status, EventTicket::INACTIVE_STATUSES, true ) ) {
			return self::error( 'ticket_inactive' );
		}

		if ( null !== EventTicket::refund_hold( (int) $ticket->id ) ) {
			return self::error( 'ticket_refund_pending' );
		}

		if ( 'confirmed' !== (string) $ticket->status ) {
			$signup = EventSignup::get_by_id( (int) $ticket->signup_id );
			if ( ! $signup || ! TicketCapacity::signup_holds_places( $signup ) ) {
				return self::error( 'ticket_payment_expired' );
			}
		}

		$ticket_type = $ticket->ticket_type_id ? TicketType::get_by_id( (int) $ticket->ticket_type_id ) : null;
		if ( $ticket_type && $ticket_type->is_whole_series() ) {
			return self::error( 'ticket_not_movable' );
		}

		return null;
	}

	/**
	 * The dates a ticket can move to: the other active dates of its
	 * recurring event.
	 *
	 * @param object $ticket Ticket row.
	 * @return EventDates[] Event dates keyed by ID.
	 */
	public static function targets( $ticket ) {
		$event_date = EventDates::get_by_id( (int) $ticket->event_date_id );
		if ( ! $event_date ) {
			return array();
		}

		$master_id = ( 'generated' === $event_date->occurrence_type && $event_date->master_id )
			? (int) $event_date->master_id
			: (int) $event_date->id;

		$targets = array();
		foreach ( EventDates::get_all_by_master_id( $master_id ) as $sibling ) {
			if ( (int) $sibling->id !== (int) $ticket->event_date_id && 'active' === $sibling->status ) {
				$targets[ (int) $sibling->id ] = $sibling;
			}
		}

		return $targets;
	}

	/**
	 * Move one ticket.
	 *
	 * With a request ID, repeating a saved move returns its result without
	 * writing anything, even after the ticket moved on. A refused or failed
	 * move leaves the ID free to use again.
	 *
	 * @param array         $request              Keys: ticket_id, from_event_date_id, to_event_date_id,
	 *                                            reason (string to go past a limit, else null),
	 *                                            request_id (empty for a move that can't be replayed), user_id.
	 * @param callable|null $update_relationships Runs in the transaction with the moved ticket row and the
	 *                                            source event date ID. False, a WP_Error or an exception
	 *                                            undoes the move. It must not start or end a transaction,
	 *                                            or do anything that can't be rolled back.
	 * @param string[]      $callback_tables      Prefixed names of the tables the callback writes to.
	 * @return array|WP_Error Keys: ticket_id, from_event_date_id, to_event_date_id, moved_at (UTC), replayed.
	 */
	public static function move( array $request, ?callable $update_relationships = null, array $callback_tables = array() ) {
		$move = array(
			'ticket_id'          => (int) $request['ticket_id'],
			'from_event_date_id' => (int) $request['from_event_date_id'],
			'to_event_date_id'   => (int) $request['to_event_date_id'],
			'reason'             => isset( $request['reason'] ) ? trim( (string) $request['reason'] ) : null,
			'request_id'         => (string) ( $request['request_id'] ?? '' ),
			'user_id'            => (int) ( $request['user_id'] ?? 0 ),
		);
		if ( '' === $move['reason'] ) {
			return self::error( 'override_reason_required' );
		}

		// Before any check whose answer the completed move changed.
		$completed = self::completed( $move );
		if ( $completed ) {
			return $completed;
		}

		if ( ! self::can_save_atomically( array_merge( self::tables(), $callback_tables ) ) ) {
			return self::error( 'atomic_save_unavailable' );
		}

		for ( $attempt = 1; $attempt <= self::MAX_ATTEMPTS; $attempt++ ) {
			$result = self::attempt( $move, $update_relationships );
			if ( ! is_wp_error( $result ) || 'move_conflict' !== $result->get_error_code() ) {
				return $result;
			}

			// The same request, sent twice, may have finished meanwhile.
			$completed = self::completed( $move );
			if ( $completed ) {
				return $completed;
			}
		}

		return $result;
	}

	/**
	 * The result of a move that was already saved under this request ID.
	 *
	 * @param array $move Normalized move.
	 * @return array|WP_Error|null Null when there is none; an error when the ID was used for something else.
	 */
	private static function completed( array $move ) {
		$receipt = '' !== $move['request_id'] ? TicketMoveReceipt::find( $move['request_id'] ) : null;
		if ( ! $receipt ) {
			return null;
		}

		if ( ! TicketMoveReceipt::matches( $receipt, $move ) ) {
			return self::error( 'request_id_reused' );
		}

		return self::result( $move, (string) $receipt->created_at, true );
	}

	/**
	 * Try the move once.
	 *
	 * @param array         $move                 Normalized move.
	 * @param callable|null $update_relationships See move().
	 * @return array|WP_Error `move_conflict` when it is worth starting over.
	 */
	private static function attempt( array $move, ?callable $update_relationships ) {
		// Which activities to lock has to be known before locking; it is
		// checked again once the ticket is locked.
		$option_ids = EventTicketActivity::get_active_option_ids( array( $move['ticket_id'] ) );
		$ticket     = null;

		// The ticket keeps its type, so only the target date and the
		// activities it brings along need places.
		$demand = array(
			'event_date_id'  => $move['to_event_date_id'],
			'ticket_type_id' => 0,
			'quantity'       => 1,
			'option_ids'     => $option_ids,
		);

		try {
			return self::without_reconnecting(
				static function () use ( $move, $demand, $update_relationships, &$ticket ) {
					return TicketCapacity::with_capacity_lock(
						array( $demand ),
						static function () use ( $move, $demand, $update_relationships, &$ticket ) {
							return self::move_locked( $move, $ticket, $demand, $update_relationships );
						},
						array(
							'checked'        => true,
							'event_date_ids' => array( $move['from_event_date_id'] ),
							'before_read'    => static function () use ( $move, $demand, &$ticket ) {
								$ticket = self::lock_ticket( $move, $demand['option_ids'] );

								return $ticket;
							},
						)
					);
				}
			);
		} catch ( \Throwable $e ) {
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				error_log( 'Fair Events: ticket move rolled back: ' . $e->getMessage() );
			}

			return self::error( 'move_failed' );
		}
	}

	/**
	 * Write the receipt, then lock the ticket and its activities.
	 *
	 * The receipt comes first, so the same request sent twice waits for the
	 * first one here instead of finding the ticket gone.
	 *
	 * @param array $move       Normalized move.
	 * @param int[] $option_ids Activities whose places are locked.
	 * @return object|WP_Error Locked ticket row.
	 */
	private static function lock_ticket( array $move, array $option_ids ) {
		global $wpdb;

		if ( '' !== $move['request_id'] ) {
			$written = TicketMoveReceipt::create( $move );
			if ( ! $written ) {
				return self::error( null === $written ? 'move_failed' : 'move_conflict' );
			}
		}

		$ticket = EventTicket::get_for_update( $move['ticket_id'] );
		if ( '' !== (string) $wpdb->last_error ) {
			return self::error( 'move_failed' );
		}
		if ( ! $ticket || EventTicket::is_deleted( $ticket ) || (int) $ticket->event_date_id !== $move['from_event_date_id'] ) {
			return self::error( 'ticket_not_found' );
		}

		$activities = EventTicketActivity::lock_by_ticket_id( $move['ticket_id'] );
		if ( null === $activities ) {
			return self::error( 'move_failed' );
		}

		$current = array();
		foreach ( $activities as $activity ) {
			if ( EventTicketActivity::is_active_row( $activity ) ) {
				$current[] = (int) $activity->ticket_option_id;
			}
		}
		sort( $current );
		sort( $option_ids );

		return $current === $option_ids ? $ticket : self::error( 'move_conflict' );
	}

	/**
	 * Check the move against the locked rows and write it.
	 *
	 * @param array         $move                 Normalized move.
	 * @param object        $ticket               Locked ticket row.
	 * @param array         $demand               The places the move adds.
	 * @param callable|null $update_relationships See move().
	 * @return array|WP_Error
	 */
	private static function move_locked( array $move, $ticket, array $demand, ?callable $update_relationships ) {
		$refusal = self::refusal( $ticket );
		if ( $refusal ) {
			return $refusal;
		}
		if ( ! isset( self::targets( $ticket )[ $move['to_event_date_id'] ] ) ) {
			return self::error( 'invalid_target' );
		}

		$projection = TicketCapacity::projection( 'event_date', $move['to_event_date_id'], 1 );
		if ( ! $projection ) {
			return self::error( 'move_failed' );
		}

		$exceeding = array_values(
			array_filter(
				array_merge( array( $projection ), TicketCapacity::activity_projections( array( $demand ) ) ),
				array( TicketCapacity::class, 'projection_exceeds' )
			)
		);
		if ( $exceeding && null === $move['reason'] ) {
			return self::capacity_error( $exceeding );
		}

		if ( ! EventTicket::set_event_date( $move['ticket_id'], $move['to_event_date_id'] )
			|| ! self::record_overrides( $move, $ticket, $exceeding )
		) {
			return self::error( 'move_failed' );
		}

		if ( $update_relationships ) {
			$ticket->event_date_id = $move['to_event_date_id'];

			$updated = $update_relationships( $ticket, $move['from_event_date_id'] );
			if ( false === $updated || is_wp_error( $updated ) ) {
				return self::error( 'relationship_update_failed' );
			}
		}

		return self::result( $move, gmdate( 'Y-m-d H:i:s' ), false );
	}

	/**
	 * Flag every limit the move goes past, and record each once in the
	 * override audit.
	 *
	 * @param array   $move      Normalized move.
	 * @param object  $ticket    Locked ticket row.
	 * @param array[] $exceeding Projections past their limit.
	 * @return bool False when something could not be written.
	 */
	private static function record_overrides( array $move, $ticket, array $exceeding ) {
		foreach ( $exceeding as $exceeded ) {
			$is_activity = 'ticket_option' === $exceeded['scope'];

			if ( $is_activity && ! EventTicketActivity::mark_over_capacity( $move['ticket_id'], array( (int) $exceeded['id'] ) ) ) {
				return false;
			}
			if ( ! EventSignup::mark_over_capacity( (int) $ticket->signup_id ) ) {
				return false;
			}

			$recorded = EventCapacityOverride::create(
				array(
					'signup_id'           => (int) $ticket->signup_id,
					'action'              => 'move',
					'from_event_date_id'  => $move['from_event_date_id'],
					'to_event_date_id'    => $move['to_event_date_id'],
					'from_ticket_type_id' => (int) $ticket->ticket_type_id,
					'to_ticket_type_id'   => (int) $ticket->ticket_type_id,
					'ticket_id'           => $move['ticket_id'],
					'ticket_option_id'    => $is_activity ? (int) $exceeded['id'] : 0,
					'ticket_option_name'  => $is_activity ? $exceeded['label'] : '',
					'ticket_count'        => 1,
					'taken'               => (int) $exceeded['taken'],
					'capacity'            => (int) $exceeded['capacity'],
					'reason'              => $move['reason'],
					'user_id'             => $move['user_id'],
				)
			);
			if ( ! $recorded ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Fair Events' tables that take part in a move.
	 *
	 * @return string[]
	 */
	private static function tables() {
		global $wpdb;

		return array(
			$wpdb->prefix . 'fair_event_dates',
			$wpdb->prefix . 'fair_events_ticket_options',
			$wpdb->prefix . 'fair_events_signups',
			EventTicket::table(),
			EventTicketActivity::table(),
			EventCapacityOverride::table(),
			TicketMoveReceipt::table(),
		);
	}

	/**
	 * Whether one transaction covers all these tables: each exists, uses
	 * InnoDB, and is reached over the same database connection. An older site
	 * may keep tables in an engine without rollback, and a database drop-in
	 * may split tables between servers.
	 *
	 * @param string[] $tables Prefixed table names.
	 * @return bool
	 */
	private static function can_save_atomically( array $tables ) {
		global $wpdb;

		$tables        = array_values( array_unique( $tables ) );
		$transactional = $wpdb->get_col(
			$wpdb->prepare(
				'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND ENGINE = %s AND TABLE_NAME IN (' . implode( ', ', array_fill( 0, count( $tables ), '%s' ) ) . ')',
				array_merge( array( 'InnoDB' ), $tables )
			)
		);
		if ( count( (array) $transactional ) !== count( $tables ) ) {
			return false;
		}

		$connection = (int) $wpdb->get_var( 'SELECT CONNECTION_ID()' );
		foreach ( $tables as $table ) {
			$used = (int) $wpdb->get_var(
				$wpdb->prepare( 'SELECT CONNECTION_ID() + 0 * COUNT(*) FROM ( SELECT 1 FROM %i LIMIT 1 ) AS probe', $table )
			);
			if ( ! $connection || $used !== $connection ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Run a transaction without letting $wpdb reconnect. When the connection
	 * drops, the server undoes the transaction, but $wpdb would open a new
	 * one and save each remaining write on its own. Without retries, the
	 * request ends instead.
	 *
	 * @param callable $transaction Starts and ends the transaction.
	 * @return mixed Its result.
	 */
	private static function without_reconnecting( callable $transaction ) {
		global $wpdb;

		if ( ! isset( $wpdb->reconnect_retries ) ) {
			return $transaction();
		}

		$retries                 = $wpdb->reconnect_retries;
		$wpdb->reconnect_retries = 0;
		try {
			return $transaction();
		} finally {
			$wpdb->reconnect_retries = $retries;
		}
	}

	/**
	 * A saved move, as reported to the caller.
	 *
	 * @param array  $move     Normalized move.
	 * @param string $moved_at UTC datetime it was saved.
	 * @param bool   $replayed Whether an earlier request saved it.
	 * @return array
	 */
	private static function result( array $move, string $moved_at, bool $replayed ) {
		return array(
			'ticket_id'          => $move['ticket_id'],
			'from_event_date_id' => $move['from_event_date_id'],
			'to_event_date_id'   => $move['to_event_date_id'],
			'moved_at'           => $moved_at,
			'replayed'           => $replayed,
		);
	}

	/**
	 * The refusal of a move past a limit, with every limit it goes past.
	 *
	 * @param array[] $exceeding Projections past their limit.
	 * @return WP_Error
	 */
	private static function capacity_error( array $exceeding ) {
		return new WP_Error(
			'capacity_exceeded',
			sprintf(
				/* translators: 1: event date, ticket type or activity name, 2: places taken after the change, 3: capacity */
				_n(
					'%1$s would have %2$d of %3$d place taken.',
					'%1$s would have %2$d of %3$d places taken.',
					(int) $exceeding[0]['capacity'],
					'fair-events'
				),
				$exceeding[0]['label'],
				$exceeding[0]['after'],
				$exceeding[0]['capacity']
			),
			array(
				'status'      => 409,
				'projection'  => $exceeding[0],
				'projections' => $exceeding,
			)
		);
	}

	/**
	 * Why nothing was moved, as a REST error.
	 *
	 * @param string $code Error code.
	 * @return WP_Error
	 */
	private static function error( string $code ) {
		$errors = array(
			'ticket_not_found'           => array( 404, __( 'Ticket not found for this event date.', 'fair-events' ) ),
			'ticket_inactive'            => array( 409, __( 'This ticket is no longer active.', 'fair-events' ) ),
			'ticket_refund_pending'      => array( 409, __( 'Refund pending: this ticket can’t be moved until its refund is complete or has failed.', 'fair-events' ) ),
			'ticket_payment_expired'     => array( 409, __( 'The payment for this ticket was not completed in time, so it cannot be moved.', 'fair-events' ) ),
			'ticket_not_movable'         => array( 400, __( 'A whole-series ticket covers every date and cannot be moved.', 'fair-events' ) ),
			'invalid_target'             => array( 400, __( 'The target date is not another active date of this recurring event.', 'fair-events' ) ),
			'override_reason_required'   => array( 400, __( 'Enter a reason for going over capacity.', 'fair-events' ) ),
			'request_id_reused'          => array( 409, __( 'This request was already used for a different move. Reload the page and try again.', 'fair-events' ) ),
			'move_conflict'              => array( 409, __( 'This ticket was being changed at the same time. Nothing was moved. Try again.', 'fair-events' ) ),
			'move_failed'                => array( 500, __( 'The ticket could not be moved. Nothing was changed. Try again.', 'fair-events' ) ),
			'relationship_update_failed' => array( 500, __( 'The ticket was not moved because the participants on its dates could not be updated. Nothing was changed. Try again.', 'fair-events' ) ),
			'atomic_save_unavailable'    => array( 503, __( 'Tickets can’t be moved because this site’s database can’t undo a move that fails halfway. Ask your host to convert the Fair Events and Fair Audience tables to InnoDB. Nothing was changed.', 'fair-events' ) ),
		);

		return new WP_Error( $code, $errors[ $code ][1], array( 'status' => $errors[ $code ][0] ) );
	}
}
