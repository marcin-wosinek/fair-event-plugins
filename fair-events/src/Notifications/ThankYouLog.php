<?php
/**
 * Post-event thank-you delivery records and the queries behind them.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Database access for thank-you emails (#2548): which occurrences are due,
 * which bookings may receive one, and one delivery row per booking and
 * occurrence (see Schema::get_thank_you_deliveries_table_sql()).
 *
 * Every state change is a conditional update on the expected state, so of
 * two overlapping workers only one moves a row; the unique key on
 * (event_date_id, signup_id) keeps a booking from being queued twice.
 */
class ThankYouLog {

	public const QUEUED    = 'queued';
	public const CLAIMED   = 'claimed';
	public const SENDING   = 'sending';
	public const SENT      = 'sent';
	public const FAILED    = 'failed';
	public const UNCERTAIN = 'uncertain';
	public const SKIPPED   = 'skipped';

	/**
	 * Deliveries table.
	 *
	 * @return string
	 */
	public static function table() {
		global $wpdb;
		return $wpdb->prefix . 'fair_events_thank_you_deliveries';
	}

	/**
	 * Event dates table.
	 *
	 * @return string
	 */
	private static function event_dates_table() {
		global $wpdb;
		return $wpdb->prefix . 'fair_event_dates';
	}

	/**
	 * Active occurrences that may have become due and were not queued yet,
	 * earliest end first.
	 *
	 * Only rows whose series (or the row itself) has a message, whose end is
	 * known and on or before today, and whose end date is no earlier than
	 * the day before delivery was enabled. The caller decides with the
	 * exact due time; this only bounds the candidates.
	 *
	 * @param string $today_local Site-local date (Y-m-d).
	 * @param int    $limit       Maximum rows.
	 * @return int[] Event date IDs.
	 */
	public function due_candidates( $today_local, $limit ) {
		global $wpdb;

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					"SELECT ed.id FROM %i AS ed
					INNER JOIN %i AS o ON o.id = IF( ed.occurrence_type = 'generated' AND ed.master_id IS NOT NULL, ed.master_id, ed.id )
					WHERE ed.thank_you_queued_at IS NULL
					AND ed.status = 'active'
					AND o.thank_you_message IS NOT NULL
					AND o.thank_you_enabled_at IS NOT NULL
					AND ed.end_date IS NOT NULL
					AND ed.end_date <= %s
					AND ed.end_date >= DATE_SUB( DATE( o.thank_you_enabled_at ), INTERVAL 1 DAY )
					AND ( ed.all_day = 1 OR ed.end_time IS NOT NULL )
					ORDER BY ed.end_date ASC, ed.id ASC
					LIMIT %d",
					self::event_dates_table(),
					self::event_dates_table(),
					(string) $today_local,
					(int) $limit
				)
			)
		);
	}

	/**
	 * Record that an occurrence's recipient list was taken. Only the first
	 * caller succeeds.
	 *
	 * @param int $event_date_id Event date ID.
	 * @param int $now           Current Unix time.
	 * @return bool Whether this call marked it.
	 */
	public function mark_occurrence_queued( $event_date_id, $now ) {
		global $wpdb;

		return 1 === $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET thank_you_queued_at = %s WHERE id = %d AND thank_you_queued_at IS NULL',
				self::event_dates_table(),
				gmdate( 'Y-m-d H:i:s', (int) $now ),
				(int) $event_date_id
			)
		);
	}

	/**
	 * Bookings that hold a confirmed place on an occurrence.
	 *
	 * A booking counts while it is confirmed and has an address, and holds
	 * a confirmed ticket for the occurrence: one bought or moved there, or
	 * a whole-series pass bought before the occurrence started (the rule
	 * TicketCapacity counts places by). A confirmed booking from before
	 * individual tickets existed counts for the date it was made for.
	 *
	 * @param int      $event_date_id Occurrence ID.
	 * @param int|null $signup_id     Only check this booking.
	 * @return int[] Signup IDs.
	 */
	public function eligible_signup_ids( $event_date_id, $signup_id = null ) {
		global $wpdb;

		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT id, master_id, occurrence_type, all_day, start_date, end_date, start_time, end_time FROM %i WHERE id = %d',
				self::event_dates_table(),
				(int) $event_date_id
			)
		);
		if ( ! $row ) {
			return array();
		}

		$master_id  = ( 'generated' === $row->occurrence_type && ! empty( $row->master_id ) ) ? (int) $row->master_id : (int) $row->id;
		$series_ids = array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					"SELECT id FROM %i WHERE id = %d OR ( master_id = %d AND occurrence_type = 'generated' ) ORDER BY id ASC",
					self::event_dates_table(),
					$master_id,
					$master_id
				)
			)
		);

		$tickets      = $wpdb->prefix . 'fair_events_tickets';
		$signups      = $wpdb->prefix . 'fair_events_signups';
		$ticket_types = $wpdb->prefix . 'fair_events_ticket_types';
		$only_signup  = null === $signup_id ? 0 : (int) $signup_id;

		if ( count( $series_ids ) < 2 ) {
			return array_map(
				'intval',
				(array) $wpdb->get_col(
					$wpdb->prepare(
						"SELECT s.id FROM %i AS s
						WHERE s.status = 'confirmed' AND s.email <> ''
						AND ( %d = 0 OR s.id = %d )
						AND (
							EXISTS ( SELECT 1 FROM %i AS t WHERE t.signup_id = s.id AND t.event_date_id = %d AND t.status = 'confirmed' AND t.deleted_at IS NULL )
							OR ( s.event_date_id = %d AND NOT EXISTS ( SELECT 1 FROM %i AS t2 WHERE t2.signup_id = s.id ) )
						)
						ORDER BY s.id ASC",
						$signups,
						$only_signup,
						$only_signup,
						$tickets,
						(int) $event_date_id,
						(int) $event_date_id,
						$tickets
					)
				)
			);
		}

		$cutoff = (string) \FairEvents\Helpers\EventTiming::series_pass_cutoff( \FairEvents\Helpers\EventTiming::from_row( $row ) );
		$dates  = self::event_dates_table();

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					"SELECT s.id FROM %i AS s LEFT JOIN %i AS st ON st.id = s.ticket_type_id
					WHERE s.status = 'confirmed' AND s.email <> ''
					AND ( %d = 0 OR s.id = %d )
					AND (
						EXISTS (
							SELECT 1 FROM %i AS t LEFT JOIN %i AS tt ON tt.id = t.ticket_type_id
							WHERE t.signup_id = s.id AND t.status = 'confirmed' AND t.deleted_at IS NULL
							AND (
								( t.event_date_id = %d AND ( tt.recurrence_scope IS NULL OR tt.recurrence_scope <> 'whole_series' ) )
								OR ( tt.recurrence_scope = 'whole_series' AND s.created_at <= %s
									AND t.event_date_id IN ( SELECT sd.id FROM %i AS sd WHERE sd.id = %d OR ( sd.master_id = %d AND sd.occurrence_type = 'generated' ) ) )
							)
						)
						OR (
							NOT EXISTS ( SELECT 1 FROM %i AS t2 WHERE t2.signup_id = s.id )
							AND (
								( s.event_date_id = %d AND ( st.recurrence_scope IS NULL OR st.recurrence_scope <> 'whole_series' ) )
								OR ( st.recurrence_scope = 'whole_series' AND s.created_at <= %s
									AND s.event_date_id IN ( SELECT sd2.id FROM %i AS sd2 WHERE sd2.id = %d OR ( sd2.master_id = %d AND sd2.occurrence_type = 'generated' ) ) )
							)
						)
					)
					ORDER BY s.id ASC",
					$signups,
					$ticket_types,
					$only_signup,
					$only_signup,
					$tickets,
					$ticket_types,
					(int) $event_date_id,
					$cutoff,
					$dates,
					$master_id,
					$master_id,
					$tickets,
					(int) $event_date_id,
					$cutoff,
					$dates,
					$master_id,
					$master_id
				)
			)
		);
	}

	/**
	 * Queue a booking's thank-you for an occurrence, unless it has a row.
	 *
	 * @param int $event_date_id Occurrence ID.
	 * @param int $signup_id     Signup ID.
	 * @param int $now           Current Unix time.
	 * @return bool Whether this call added the row.
	 */
	public function queue( $event_date_id, $signup_id, $now ) {
		$time = gmdate( 'Y-m-d H:i:s', (int) $now );

		return 0 < HistoryTables::insert_ignore(
			self::table(),
			array(
				'event_date_id'   => (int) $event_date_id,
				'signup_id'       => (int) $signup_id,
				'state'           => self::QUEUED,
				'reason'          => '',
				'attempts'        => 0,
				'next_attempt_at' => $time,
				'created_at'      => $time,
				'updated_at'      => $time,
			)
		);
	}

	/**
	 * Queued rows ready to be sent, oldest first.
	 *
	 * @param int $now   Current Unix time.
	 * @param int $limit Maximum rows.
	 * @return array[] Rows.
	 */
	public function ready( $now, $limit ) {
		global $wpdb;

		return array_map(
			array( self::class, 'hydrate' ),
			(array) $wpdb->get_results(
				$wpdb->prepare(
					'SELECT * FROM %i WHERE state = %s AND next_attempt_at <= %s ORDER BY next_attempt_at ASC, id ASC LIMIT %d',
					self::table(),
					self::QUEUED,
					gmdate( 'Y-m-d H:i:s', (int) $now ),
					(int) $limit
				),
				ARRAY_A
			)
		);
	}

	/**
	 * IDs of rows left in a state since before a time.
	 *
	 * @param string $state  State.
	 * @param int    $before Unix time.
	 * @param int    $limit  Maximum rows.
	 * @return int[]
	 */
	public function stale( $state, $before, $limit ) {
		global $wpdb;

		return array_map(
			'intval',
			(array) $wpdb->get_col(
				$wpdb->prepare(
					'SELECT id FROM %i WHERE state = %s AND updated_at < %s ORDER BY updated_at ASC LIMIT %d',
					self::table(),
					$state,
					gmdate( 'Y-m-d H:i:s', (int) $before ),
					(int) $limit
				)
			)
		);
	}

	/**
	 * Move a row from one state to another, atomically.
	 *
	 * @param int    $id     Row ID.
	 * @param string $from  Expected current state.
	 * @param string $to    New state.
	 * @param int    $now   Current Unix time.
	 * @param array  $extra Other columns to set: reason, attempts, next_attempt_at (Unix time), sent_at (Unix time).
	 * @return bool Whether this call moved the row.
	 */
	public function transition( $id, $from, $to, $now, array $extra = array() ) {
		global $wpdb;

		$time   = gmdate( 'Y-m-d H:i:s', (int) $now );
		$reason = substr( (string) ( $extra['reason'] ?? '' ), 0, 40 );

		$attempts = array_key_exists( 'attempts', $extra ) ? (int) $extra['attempts'] : null;
		$next     = array_key_exists( 'next_attempt_at', $extra ) ? gmdate( 'Y-m-d H:i:s', (int) $extra['next_attempt_at'] ) : null;
		$sent     = array_key_exists( 'sent_at', $extra ) ? gmdate( 'Y-m-d H:i:s', (int) $extra['sent_at'] ) : null;

		$updated = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET state = %s, reason = %s, updated_at = %s,
					attempts = IF( %d = 1, %d, attempts ),
					next_attempt_at = IF( %d = 1, %s, next_attempt_at ),
					sent_at = IF( %d = 1, %s, sent_at )
				WHERE id = %d AND state = %s',
				self::table(),
				$to,
				$reason,
				$time,
				null === $attempts ? 0 : 1,
				(int) $attempts,
				null === $next ? 0 : 1,
				(string) $next,
				null === $sent ? 0 : 1,
				(string) $sent,
				(int) $id,
				$from
			)
		);

		return 1 === $updated;
	}

	/**
	 * Rows of one or more occurrences.
	 *
	 * @param int[] $event_date_ids Event date IDs.
	 * @return array[] Rows.
	 */
	public function for_event_dates( array $event_date_ids ) {
		global $wpdb;

		$ids = array_values( array_filter( array_map( 'intval', $event_date_ids ) ) );
		if ( empty( $ids ) ) {
			return array();
		}

		return array_map(
			array( self::class, 'hydrate' ),
			(array) $wpdb->get_results(
				$wpdb->prepare(
					'SELECT * FROM %i WHERE event_date_id IN (' . implode( ', ', array_fill( 0, count( $ids ), '%d' ) ) . ') ORDER BY id ASC',
					array_merge( array( self::table() ), $ids )
				),
				ARRAY_A
			)
		);
	}

	/**
	 * Typed row.
	 *
	 * @param array $row Database row.
	 * @return array
	 */
	private static function hydrate( array $row ) {
		return array(
			'id'              => (int) $row['id'],
			'event_date_id'   => (int) $row['event_date_id'],
			'signup_id'       => (int) $row['signup_id'],
			'state'           => (string) $row['state'],
			'reason'          => (string) $row['reason'],
			'attempts'        => (int) $row['attempts'],
			'next_attempt_at' => (string) $row['next_attempt_at'],
			'sent_at'         => null === $row['sent_at'] ? null : (string) $row['sent_at'],
			'created_at'      => (string) $row['created_at'],
			'updated_at'      => (string) $row['updated_at'],
		);
	}
}
