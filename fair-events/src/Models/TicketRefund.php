<?php
/**
 * Ticket Refund Model
 *
 * @package FairEvents
 */

namespace FairEvents\Models;

defined( 'WPINC' ) || die;

/**
 * Model for the fair_events_ticket_refunds table: one row per refund an
 * organizer requested for one ticket (#2469). See
 * Schema::get_ticket_refunds_table_sql() for the states.
 *
 * Every state change is a compare-and-set on the current status, so two
 * workers reading the same refund (a request, the status refresh and the
 * recurring sync) can't both move it.
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class TicketRefund {

	/**
	 * Refund scopes: the whole ticket (every row before 3.63.0) or one
	 * activity reservation on it (#2637).
	 */
	const SCOPE_TICKET   = 'ticket';
	const SCOPE_ACTIVITY = 'activity';

	const STATUS_REQUESTED   = 'requested';
	const STATUS_UNCERTAIN   = 'uncertain';
	const STATUS_PENDING     = 'pending';
	const STATUS_REFUNDED    = 'refunded';
	const STATUS_FAILED      = 'failed';
	const STATUS_CANCELED    = 'canceled';
	const STATUS_NOT_CREATED = 'not_created';

	/**
	 * States that hold the ticket's admission: the refund may still happen.
	 */
	const HOLDING_STATUSES = array( self::STATUS_REQUESTED, self::STATUS_UNCERTAIN, self::STATUS_PENDING );

	/**
	 * States after which the ticket admits its holder again.
	 */
	const RELEASED_STATUSES = array( self::STATUS_FAILED, self::STATUS_CANCELED, self::STATUS_NOT_CREATED );

	/**
	 * Get the table name.
	 *
	 * @return string
	 */
	public static function table() {
		global $wpdb;

		return $wpdb->prefix . 'fair_events_ticket_refunds';
	}

	/**
	 * Whether the table exists, for sites between the plugin update and its
	 * database upgrade.
	 *
	 * @return bool
	 */
	public static function available() {
		global $wpdb;

		static $available = null;
		if ( null === $available ) {
			$available = self::table() === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( self::table() ) ) )
				// The scope columns arrive with the 3.63.0 upgrade (#2637).
				&& null !== $wpdb->get_var( $wpdb->prepare( 'SHOW COLUMNS FROM %i LIKE %s', self::table(), 'active_activity_id' ) );
		}

		return $available;
	}

	/**
	 * Record a refund attempt before the provider is contacted. The active
	 * ticket key refuses a second attempt for a ticket that has one holding
	 * or completed it.
	 *
	 * An activity refund (`activity_id` given) holds its reservation's key
	 * instead of the ticket's.
	 *
	 * @param array $data Keys: operation_id, ticket_id, signup_id, transaction_id, amount, currency, requested_by; activity_id for a refund of one reservation.
	 * @return int|false Inserted ID, or false when the ticket (or reservation) already has one.
	 */
	public static function create( array $data ) {
		global $wpdb;

		$now         = current_time( 'mysql', true );
		$activity_id = (int) ( $data['activity_id'] ?? 0 );

		$inserted = $wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i (operation_id, ticket_id, active_ticket_id, scope, activity_id, active_activity_id, signup_id, transaction_id, amount, currency, status, requested_by, created_at, updated_at) VALUES (%s, %d, NULLIF(%d, 0), %s, NULLIF(%d, 0), NULLIF(%d, 0), %d, %d, %s, %s, %s, %d, %s, %s)',
				self::table(),
				(string) $data['operation_id'],
				(int) $data['ticket_id'],
				$activity_id ? 0 : (int) $data['ticket_id'],
				$activity_id ? self::SCOPE_ACTIVITY : self::SCOPE_TICKET,
				$activity_id,
				$activity_id,
				(int) $data['signup_id'],
				(int) $data['transaction_id'],
				(string) $data['amount'],
				(string) $data['currency'],
				self::STATUS_REQUESTED,
				(int) ( $data['requested_by'] ?? 0 ),
				$now,
				$now
			)
		);

		return 1 === $inserted ? (int) $wpdb->insert_id : false;
	}

	/**
	 * One refund.
	 *
	 * @param int  $id         Refund ID.
	 * @param bool $for_update Lock the row until the surrounding transaction ends.
	 * @return object|null
	 */
	public static function get( int $id, bool $for_update = false ) {
		global $wpdb;

		if ( $for_update ) {
			return $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d FOR UPDATE', self::table(), $id ) );
		}

		return $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', self::table(), $id ) );
	}

	/**
	 * The refund holding or completing a ticket, if any.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return object|null
	 */
	public static function get_active_for_ticket( int $ticket_id ) {
		global $wpdb;

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE active_ticket_id = %d', self::table(), $ticket_id )
		);
	}

	/**
	 * The refund holding or completing one activity reservation, if any.
	 *
	 * @param int $activity_id Ticket activity row ID.
	 * @return object|null
	 */
	public static function get_active_for_activity( int $activity_id ) {
		global $wpdb;

		return $wpdb->get_row(
			$wpdb->prepare( 'SELECT * FROM %i WHERE active_activity_id = %d', self::table(), $activity_id )
		);
	}

	/**
	 * Every activity refund of a ticket, oldest first, whatever its state.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return object[]
	 */
	public static function get_activity_refunds_for_ticket( int $ticket_id ) {
		global $wpdb;

		if ( ! self::available() ) {
			return array();
		}

		return (array) $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE ticket_id = %d AND scope = %s ORDER BY id ASC',
				self::table(),
				$ticket_id,
				self::SCOPE_ACTIVITY
			)
		);
	}

	/**
	 * Whether an activity refund of the ticket is still undecided, which
	 * keeps the ticket from being refunded as a whole.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return bool
	 */
	public static function has_activity_refund_in_progress( int $ticket_id ) {
		global $wpdb;

		if ( ! self::available() ) {
			return false;
		}

		return null !== $wpdb->get_var(
			$wpdb->prepare(
				'SELECT id FROM %i WHERE ticket_id = %d AND scope = %s AND status IN (%s, %s, %s) LIMIT 1',
				self::table(),
				$ticket_id,
				self::SCOPE_ACTIVITY,
				self::STATUS_REQUESTED,
				self::STATUS_UNCERTAIN,
				self::STATUS_PENDING
			)
		);
	}

	/**
	 * Amount of a ticket's completed activity refunds, in cents.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return int
	 */
	public static function refunded_activity_cents( int $ticket_id ) {
		$cents = 0;
		foreach ( self::get_activity_refunds_for_ticket( $ticket_id ) as $row ) {
			if ( self::STATUS_REFUNDED === $row->status ) {
				$cents += (int) round( 100 * (float) $row->amount );
			}
		}
		return $cents;
	}

	/**
	 * Every refund of the tickets of the purchases, oldest first.
	 *
	 * @param int[] $signup_ids Purchase IDs.
	 * @return array<int, object[]> Refunds by purchase ID.
	 */
	public static function get_by_signup_ids( array $signup_ids ) {
		global $wpdb;

		$signup_ids = array_values( array_filter( array_map( 'intval', $signup_ids ) ) );
		$by_signup  = array_fill_keys( $signup_ids, array() );
		if ( ! $signup_ids || ! self::available() ) {
			return $by_signup;
		}

		$rows = (array) $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE signup_id IN (' . implode( ', ', array_fill( 0, count( $signup_ids ), '%d' ) ) . ') ORDER BY id ASC',
				array_merge( array( self::table() ), $signup_ids )
			)
		);
		foreach ( $rows as $row ) {
			$by_signup[ (int) $row->signup_id ][] = $row;
		}

		return $by_signup;
	}

	/**
	 * Amount of a transaction that refunds hold or completed, in cents.
	 *
	 * @param int $transaction_id Transaction ID.
	 * @return int
	 */
	public static function committed_cents( int $transaction_id ) {
		global $wpdb;

		return (int) round(
			100 * (float) $wpdb->get_var(
				$wpdb->prepare(
					'SELECT COALESCE(SUM(amount), 0) FROM %i WHERE transaction_id = %d AND ( active_ticket_id IS NOT NULL OR active_activity_id IS NOT NULL )',
					self::table(),
					$transaction_id
				)
			)
		);
	}

	/**
	 * Refunds whose outcome isn't known yet, and completed ones whose ticket
	 * wasn't invalidated yet, least recently checked first.
	 *
	 * @param int $limit Maximum rows.
	 * @return object[]
	 */
	public static function get_unresolved( int $limit ) {
		global $wpdb;

		if ( ! self::available() ) {
			return array();
		}

		return (array) $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE status IN (%s, %s, %s) OR ( status = %s AND applied_at IS NULL ) ORDER BY updated_at ASC, id ASC LIMIT %d',
				self::table(),
				self::STATUS_REQUESTED,
				self::STATUS_UNCERTAIN,
				self::STATUS_PENDING,
				self::STATUS_REFUNDED,
				$limit
			)
		);
	}

	/**
	 * Whether a ticket's admission is held by a refund in progress.
	 *
	 * @param int $ticket_id Ticket ID.
	 * @return bool
	 */
	public static function holds_ticket( int $ticket_id ) {
		global $wpdb;

		if ( ! self::available() ) {
			return false;
		}

		return null !== $wpdb->get_var(
			$wpdb->prepare(
				'SELECT id FROM %i WHERE active_ticket_id = %d AND status IN (%s, %s, %s)',
				self::table(),
				$ticket_id,
				self::STATUS_REQUESTED,
				self::STATUS_UNCERTAIN,
				self::STATUS_PENDING
			)
		);
	}

	/**
	 * Move a refund from one of the given states to another, recording what
	 * the provider reported. A released state clears the active ticket key,
	 * so the ticket admits again and can be refunded later.
	 *
	 * @param int      $id     Refund ID.
	 * @param string[] $from   States the refund must be in.
	 * @param string   $to     New state.
	 * @param array    $fields Optional provider_refund_id, provider_status, error_code.
	 * @return bool True when this call moved it.
	 */
	public static function transition( int $id, array $from, string $to, array $fields = array() ) {
		global $wpdb;

		$released  = in_array( $to, self::RELEASED_STATUSES, true );
		$completed = $released || self::STATUS_REFUNDED === $to;
		$from      = array_values( $from );

		// Each optional column keeps its value unless the caller gave one.
		return 1 === $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, updated_at = %s,
					provider_refund_id = IF( %d, %s, provider_refund_id ),
					provider_status = IF( %d, %s, provider_status ),
					error_code = IF( %d, %s, error_code ),
					active_ticket_id = IF( %d, NULL, active_ticket_id ),
					active_activity_id = IF( %d, NULL, active_activity_id ),
					completed_at = IF( %d, %s, completed_at )
				WHERE id = %d AND status IN (' . implode( ', ', array_fill( 0, count( $from ), '%s' ) ) . ')',
				array_merge(
					array(
						self::table(),
						$to,
						current_time( 'mysql', true ),
						(int) array_key_exists( 'provider_refund_id', $fields ),
						(string) ( $fields['provider_refund_id'] ?? '' ),
						(int) array_key_exists( 'provider_status', $fields ),
						(string) ( $fields['provider_status'] ?? '' ),
						(int) array_key_exists( 'error_code', $fields ),
						(string) ( $fields['error_code'] ?? '' ),
						(int) $released,
						(int) $released,
						(int) $completed,
						current_time( 'mysql', true ),
						$id,
					),
					$from
				)
			)
		);
	}

	/**
	 * Note that a refund was checked without a change, so the sync moves on
	 * to others first.
	 *
	 * @param int $id Refund ID.
	 * @return void
	 */
	public static function touch( int $id ) {
		global $wpdb;

		$wpdb->query(
			$wpdb->prepare( 'UPDATE %i SET updated_at = %s WHERE id = %d', self::table(), current_time( 'mysql', true ), $id )
		);
	}

	/**
	 * Record that a completed refund invalidated its ticket. Only the first
	 * call succeeds.
	 *
	 * @param int $id Refund ID.
	 * @return bool
	 */
	public static function mark_applied( int $id ) {
		global $wpdb;

		return 1 === $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET applied_at = %s WHERE id = %d AND status = %s AND applied_at IS NULL',
				self::table(),
				current_time( 'mysql', true ),
				$id,
				self::STATUS_REFUNDED
			)
		);
	}
}
