<?php
/**
 * Notification queue storage
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Services;

defined( 'WPINC' ) || die;

/**
 * Database boundary for digest rows waiting in the notification queue.
 *
 * A row is `pending` until a digest run claims it (`sending`), then `sent` once
 * the channel reports success or back to `pending` when it does not. Claiming
 * is a single UPDATE tagged with a per-run token, so two overlapping cron runs
 * can never both take the same rows.
 *
 * Daily rows have three more states. A claim is first `claimed` and becomes
 * `sending` right before the provider is called, so a run that dies shows
 * whether its message may have gone out: an abandoned `claimed` row returns to
 * `pending`, an abandoned `sending` one is `held` until an operator decides.
 * Rows of a report that needs several messages are `split`; their messages are
 * stored as parts, each `pending`, `sending`, `sent` or `held` on its own. The
 * claim token stays on held and split rows and identifies the report.
 */
class NotificationQueue {

	const STATUS_PENDING = 'pending';
	const STATUS_SENDING = 'sending';
	const STATUS_SENT    = 'sent';
	const STATUS_CLAIMED = 'claimed';
	const STATUS_HELD    = 'held';
	const STATUS_SPLIT   = 'split';

	const ABANDONED_ERROR = 'The run stopped while sending; delivery is unknown.';

	/**
	 * Fully prefixed table name.
	 *
	 * @return string
	 */
	private function table(): string {
		global $wpdb;

		return $wpdb->prefix . 'fair_payment_notification_queue';
	}

	/**
	 * Fully prefixed name of the table with the parts of split reports.
	 *
	 * @return string
	 */
	private function parts_table(): string {
		global $wpdb;

		return $wpdb->prefix . 'fair_payment_notification_parts';
	}

	/**
	 * Distinct route/channel/destination groups that have rows ready to send.
	 *
	 * Ready means pending, or left in `sending` since before $stale_before by a
	 * run that never finished.
	 *
	 * @param string $frequency    Digest frequency.
	 * @param string $stale_before GMT datetime; older claims are recoverable.
	 * @return object[] Objects with route_id, channel and destination.
	 */
	public function due_groups( string $frequency, string $stale_before ): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$groups = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT DISTINCT route_id, channel, destination FROM %i
				WHERE frequency = %s AND ( status = %s OR ( status = %s AND claimed_at < %s ) )
				ORDER BY route_id',
				$this->table(),
				$frequency,
				self::STATUS_PENDING,
				self::STATUS_SENDING,
				$stale_before
			)
		);

		return is_array( $groups ) ? $groups : array();
	}

	/**
	 * Atomically claim every ready row of one group and return them.
	 *
	 * @param object $group        Group from due_groups().
	 * @param string $frequency    Digest frequency.
	 * @param string $stale_before GMT datetime; older claims are recoverable.
	 * @param string $token        Unique token identifying this run's claim.
	 * @param string $claimed_at   GMT datetime of the claim.
	 * @return object[] The claimed rows, oldest first; empty when another run won them.
	 */
	public function claim_group( object $group, string $frequency, string $stale_before, string $token, string $claimed_at ): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$claimed = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, claim_token = %s, claimed_at = %s, attempts = attempts + 1
				WHERE frequency = %s AND route_id = %s AND channel = %s AND destination = %s
				AND ( status = %s OR ( status = %s AND claimed_at < %s ) )',
				$this->table(),
				self::STATUS_SENDING,
				$token,
				$claimed_at,
				$frequency,
				(string) $group->route_id,
				(string) $group->channel,
				(string) $group->destination,
				self::STATUS_PENDING,
				self::STATUS_SENDING,
				$stale_before
			)
		);

		if ( ! $claimed ) {
			return array();
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE claim_token = %s AND status = %s ORDER BY created_at, id',
				$this->table(),
				$token,
				self::STATUS_SENDING
			)
		);

		return is_array( $rows ) ? $rows : array();
	}

	/**
	 * Mark a run's claimed rows as sent.
	 *
	 * @param string $token   Claim token.
	 * @param string $sent_at GMT datetime of delivery.
	 * @return void
	 */
	public function mark_sent( string $token, string $sent_at ) {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, sent_at = %s, last_error = %s, claim_token = %s WHERE claim_token = %s AND status = %s',
				$this->table(),
				self::STATUS_SENT,
				$sent_at,
				'',
				'',
				$token,
				self::STATUS_SENDING
			)
		);
	}

	/**
	 * Return a run's claimed rows to `pending` so the next run retries them.
	 *
	 * The row payload is left untouched; only the failure description is stored.
	 *
	 * @param string $token Claim token.
	 * @param string $error Non-sensitive description of the failure.
	 * @return void
	 */
	public function release( string $token, string $error ) {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, last_error = %s, claim_token = %s WHERE claim_token = %s AND status IN ( %s, %s )',
				$this->table(),
				self::STATUS_PENDING,
				substr( $error, 0, 255 ),
				'',
				$token,
				self::STATUS_CLAIMED,
				self::STATUS_SENDING
			)
		);
	}

	/**
	 * Settle daily claims left behind by a run that never finished.
	 *
	 * @param string $stale_before GMT datetime; older claims are abandoned.
	 * @return int How many reports or parts were put on hold because their delivery is unknown.
	 */
	public function recover_daily( string $stale_before ): int {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, claim_token = %s WHERE frequency = %s AND status = %s AND claimed_at < %s',
				$this->table(),
				self::STATUS_PENDING,
				'',
				'daily',
				self::STATUS_CLAIMED,
				$stale_before
			)
		);

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$rows = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, last_error = %s WHERE frequency = %s AND status = %s AND claimed_at < %s',
				$this->table(),
				self::STATUS_HELD,
				self::ABANDONED_ERROR,
				'daily',
				self::STATUS_SENDING,
				$stale_before
			)
		);

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$parts = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, last_error = %s WHERE status = %s AND claimed_at < %s',
				$this->parts_table(),
				self::STATUS_HELD,
				self::ABANDONED_ERROR,
				self::STATUS_SENDING,
				$stale_before
			)
		);

		return (int) $rows + (int) $parts;
	}

	/**
	 * Distinct route/channel/destination groups with daily rows due for a report.
	 *
	 * @param string $recorded_before GMT datetime; rows recorded from then on stay queued.
	 * @return object[] Objects with route_id, channel and destination.
	 */
	public function due_daily_groups( string $recorded_before ): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$groups = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT DISTINCT route_id, channel, destination FROM %i
				WHERE frequency = %s AND status = %s AND created_at < %s
				ORDER BY route_id',
				$this->table(),
				'daily',
				self::STATUS_PENDING,
				$recorded_before
			)
		);

		return is_array( $groups ) ? $groups : array();
	}

	/**
	 * Atomically claim one group's due daily rows and return them.
	 *
	 * @param object $group           Group from due_daily_groups().
	 * @param string $recorded_before GMT datetime; rows recorded from then on stay queued.
	 * @param string $token           Unique token identifying this run's claim.
	 * @param string $claimed_at      GMT datetime of the claim.
	 * @return object[] The claimed rows, oldest first; empty when another run won them.
	 */
	public function claim_daily_group( object $group, string $recorded_before, string $token, string $claimed_at ): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$claimed = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, claim_token = %s, claimed_at = %s, attempts = attempts + 1
				WHERE frequency = %s AND status = %s AND created_at < %s
				AND route_id = %s AND channel = %s AND destination = %s',
				$this->table(),
				self::STATUS_CLAIMED,
				$token,
				$claimed_at,
				'daily',
				self::STATUS_PENDING,
				$recorded_before,
				(string) $group->route_id,
				(string) $group->channel,
				(string) $group->destination
			)
		);

		if ( ! $claimed ) {
			return array();
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i WHERE claim_token = %s AND status = %s ORDER BY created_at, id',
				$this->table(),
				$token,
				self::STATUS_CLAIMED
			)
		);

		return is_array( $rows ) ? $rows : array();
	}

	/**
	 * Record that a claimed report is about to be handed to its provider.
	 *
	 * @param string $token Claim token.
	 * @param string $at    GMT datetime.
	 * @return bool False when the claim is no longer held, so nothing may be sent.
	 */
	public function begin_sending( string $token, string $at ): bool {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$updated = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, claimed_at = %s WHERE claim_token = %s AND status = %s',
				$this->table(),
				self::STATUS_SENDING,
				$at,
				$token,
				self::STATUS_CLAIMED
			)
		);

		return (bool) $updated;
	}

	/**
	 * Keep a report whose delivery is unknown out of automatic retries.
	 *
	 * @param string $token Claim token.
	 * @param string $error Non-sensitive description of what happened.
	 * @return void
	 */
	public function hold( string $token, string $error ) {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, last_error = %s WHERE claim_token = %s AND status = %s',
				$this->table(),
				self::STATUS_HELD,
				substr( $error, 0, 255 ),
				$token,
				self::STATUS_SENDING
			)
		);
	}

	/**
	 * Store a claimed report as several messages with their own outcomes.
	 *
	 * The parts only count once the rows are `split`, so a run that dies
	 * in between leaves the claim to be recovered and nothing to send twice.
	 *
	 * @param string   $token    Claim token, which becomes the report's identifier.
	 * @param object   $group    Group with channel and destination.
	 * @param string[] $messages Messages in order.
	 * @param string   $at       GMT datetime.
	 * @return bool Whether the report was stored. When not, the claim is unchanged.
	 */
	public function split( string $token, object $group, array $messages, string $at ): bool {
		global $wpdb;

		$stored = true;
		foreach ( array_values( $messages ) as $index => $body ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery
			$stored = $stored && $wpdb->insert(
				$this->parts_table(),
				array(
					'report'      => $token,
					'channel'     => (string) $group->channel,
					'destination' => (string) $group->destination,
					'position'    => $index + 1,
					'body'        => $body,
					'status'      => self::STATUS_PENDING,
					'created_at'  => $at,
				),
				array( '%s', '%s', '%s', '%d', '%s', '%s', '%s' )
			);
		}

		if ( $stored ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$stored = $wpdb->query(
				$wpdb->prepare(
					'UPDATE %i SET status = %s WHERE claim_token = %s AND status = %s',
					$this->table(),
					self::STATUS_SPLIT,
					$token,
					self::STATUS_CLAIMED
				)
			);
		}

		if ( ! $stored ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$wpdb->delete( $this->parts_table(), array( 'report' => $token ), array( '%s' ) );
		}
		return (bool) $stored;
	}

	/**
	 * Parts of split reports waiting to be sent, in order.
	 *
	 * @return object[]
	 */
	public function due_parts(): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$parts = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT * FROM %i AS part WHERE part.status = %s
				AND EXISTS ( SELECT 1 FROM %i AS queued WHERE queued.claim_token = part.report AND queued.status = %s )
				ORDER BY part.id',
				$this->parts_table(),
				self::STATUS_PENDING,
				$this->table(),
				self::STATUS_SPLIT
			)
		);

		return is_array( $parts ) ? $parts : array();
	}

	/**
	 * Atomically claim one part right before sending it.
	 *
	 * @param int    $id Part ID.
	 * @param string $at GMT datetime.
	 * @return bool False when another run has it.
	 */
	public function claim_part( int $id, string $at ): bool {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$claimed = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, claimed_at = %s, attempts = attempts + 1 WHERE id = %d AND status = %s',
				$this->parts_table(),
				self::STATUS_SENDING,
				$at,
				$id,
				self::STATUS_PENDING
			)
		);

		return (bool) $claimed;
	}

	/**
	 * Record a claimed part's outcome.
	 *
	 * @param int    $id     Part ID.
	 * @param string $status STATUS_SENT, STATUS_PENDING (retry) or STATUS_HELD.
	 * @param string $error  Non-sensitive failure description, '' when sent.
	 * @param string $at     GMT datetime.
	 * @return void
	 */
	public function finish_part( int $id, string $status, string $error, string $at ) {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, last_error = %s WHERE id = %d AND status = %s',
				$this->parts_table(),
				$status,
				substr( $error, 0, 255 ),
				$id,
				self::STATUS_SENDING
			)
		);

		if ( self::STATUS_SENT === $status ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
			$wpdb->update( $this->parts_table(), array( 'sent_at' => $at ), array( 'id' => $id ), array( '%s' ), array( '%d' ) );
		}
	}

	/**
	 * Mark the rows of split reports sent once all their parts are.
	 *
	 * @param string $sent_at GMT datetime.
	 * @return void
	 */
	public function settle_split_reports( string $sent_at ) {
		global $wpdb;

		$table = $this->table();

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, sent_at = %s, last_error = %s, claim_token = %s
				WHERE frequency = %s AND status = %s
				AND NOT EXISTS ( SELECT 1 FROM %i AS part WHERE part.report = %i.claim_token AND part.status <> %s )',
				$table,
				self::STATUS_SENT,
				$sent_at,
				'',
				'',
				'daily',
				self::STATUS_SPLIT,
				$this->parts_table(),
				$table,
				self::STATUS_SENT
			)
		);
	}

	/**
	 * Reports and report parts waiting for an operator's decision.
	 *
	 * @return array[] Each with report, message ("2" for the second message of a split
	 *                 report, '' otherwise), channel, destination, claimed_at and last_error.
	 */
	public function held_reports(): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$reports = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT claim_token AS report, %s AS message, channel, destination, MIN( claimed_at ) AS claimed_at, MIN( last_error ) AS last_error
				FROM %i WHERE frequency = %s AND status = %s GROUP BY claim_token, channel, destination ORDER BY claimed_at',
				'',
				$this->table(),
				'daily',
				self::STATUS_HELD
			),
			ARRAY_A
		);

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$parts = $wpdb->get_results(
			$wpdb->prepare(
				'SELECT report, position AS message, channel, destination, claimed_at, last_error
				FROM %i WHERE status = %s ORDER BY id',
				$this->parts_table(),
				self::STATUS_HELD
			),
			ARRAY_A
		);

		return array_merge( (array) $reports, (array) $parts );
	}

	/**
	 * Send a held report again: an operator confirmed it never arrived.
	 *
	 * Only the held messages of a split report are sent again.
	 *
	 * @param string $report Report identifier.
	 * @return bool Whether anything was on hold.
	 */
	public function retry_held( string $report ): bool {
		global $wpdb;

		if ( '' === $report ) {
			return false;
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$rows = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, claim_token = %s WHERE claim_token = %s AND status = %s',
				$this->table(),
				self::STATUS_PENDING,
				'',
				$report,
				self::STATUS_HELD
			)
		);

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$parts = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s WHERE report = %s AND status = %s',
				$this->parts_table(),
				self::STATUS_PENDING,
				$report,
				self::STATUS_HELD
			)
		);

		return (int) $rows + (int) $parts > 0;
	}

	/**
	 * Close a held report: an operator confirmed it arrived.
	 *
	 * @param string $report  Report identifier.
	 * @param string $sent_at GMT datetime.
	 * @return bool Whether anything was on hold.
	 */
	public function confirm_held( string $report, string $sent_at ): bool {
		global $wpdb;

		if ( '' === $report ) {
			return false;
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$rows = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, sent_at = %s, last_error = %s, claim_token = %s WHERE claim_token = %s AND status = %s',
				$this->table(),
				self::STATUS_SENT,
				$sent_at,
				'',
				'',
				$report,
				self::STATUS_HELD
			)
		);

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$parts = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s, sent_at = %s, last_error = %s WHERE report = %s AND status = %s',
				$this->parts_table(),
				self::STATUS_SENT,
				$sent_at,
				'',
				$report,
				self::STATUS_HELD
			)
		);

		$this->settle_split_reports( $sent_at );
		return (int) $rows + (int) $parts > 0;
	}
}
