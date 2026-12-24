<?php
/**
 * Date-only sharing reminders and their sends.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\MemberNotifications;

use FairEventsExperimental\WhatsApp\Deliveries;

defined( 'WPINC' ) || die;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Stores reminders for a calendar date, sent once to a team member at their
 * preferred hour, and what happened on each channel.
 *
 * A send is claimed with a conditional update before a provider is
 * contacted. A row left in {@see self::SENDING} belongs to a run that
 * stopped after the provider may have received the message; it becomes
 * uncertain and is never sent again. Only {@see self::WAITING} and
 * {@see self::RETRY} rows can be claimed.
 */
class DatedReminders {

	/** Reminder states. */
	public const PENDING   = 'pending';
	public const COMPLETED = 'completed';
	public const FAILED    = 'failed';
	public const CANCELLED = 'cancelled';

	/** Send states; FAILED is shared. */
	public const WAITING   = 'waiting';
	public const RETRY     = 'retry';
	public const SENDING   = 'sending';
	public const ACCEPTED  = 'accepted';
	public const UNCERTAIN = 'uncertain';
	public const SKIPPED   = 'skipped';

	/** Attempts of one channel before a retryable failure becomes final. */
	public const MAX_ATTEMPTS = 24;

	/** Minutes after which an unfinished send counts as interrupted. */
	public const INTERRUPTED_MINUTES = 15;

	/** Days a finished reminder is kept. */
	public const RETENTION_DAYS = 90;

	/**
	 * One reminder.
	 *
	 * @param int $id Reminder ID.
	 * @return array|null
	 */
	public static function find( $id ) {
		global $wpdb;
		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', Storage::reminders_table(), (int) $id ), ARRAY_A );
		return $row ? self::normalize( $row ) : null;
	}

	/**
	 * A feed's pending reminder.
	 *
	 * @param int $source_id Event feed ID.
	 * @return array|null
	 */
	public static function pending_for( $source_id ) {
		global $wpdb;
		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE active_source_id = %d', Storage::reminders_table(), (int) $source_id ), ARRAY_A );
		return $row ? self::normalize( $row ) : null;
	}

	/**
	 * IDs of pending reminders whose date has come.
	 *
	 * @param string $today Local date, 'Y-m-d'.
	 * @return int[]
	 */
	public static function due_ids( $today ) {
		global $wpdb;
		return array_map(
			'intval',
			(array) $wpdb->get_col( $wpdb->prepare( 'SELECT id FROM %i WHERE state = %s AND send_date <= %s ORDER BY send_date, id', Storage::reminders_table(), self::PENDING, (string) $today ) )
		);
	}

	/**
	 * A feed's finished reminders, newest first.
	 *
	 * @param int $source_id Event feed ID.
	 * @param int $limit     Most rows.
	 * @return array[]
	 */
	public static function history( $source_id, $limit = 10 ) {
		global $wpdb;
		$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i WHERE source_id = %d AND state <> %s ORDER BY id DESC LIMIT %d', Storage::reminders_table(), (int) $source_id, self::PENDING, (int) $limit ), ARRAY_A );
		return array_map( array( self::class, 'normalize' ), $rows ? $rows : array() );
	}

	/**
	 * Create a feed's reminder, or change the pending one before anything
	 * was sent for it.
	 *
	 * @param int   $source_id Event feed ID.
	 * @param array $fields    `member_id`, `member_name`, `send_date`, `template`
	 *                         (`name`, `language`, `url`, or null) and
	 *                         `converted_week` (the date's ISO week when it replaced a weekly
	 *                         reminder, or '').
	 * @return array|string The reminder, 'started' when a message may
	 *     already have gone out, or 'failed'.
	 */
	public static function save( $source_id, array $fields ) {
		global $wpdb;
		$now      = gmdate( 'Y-m-d H:i:s' );
		$template = $fields['template'] ? $fields['template'] : array(
			'name'     => '',
			'language' => '',
			'url'      => '',
		);
		$row      = array(
			'member_id'         => (int) $fields['member_id'],
			'member_name'       => mb_substr( (string) $fields['member_name'], 0, 191 ),
			'send_date'         => (string) $fields['send_date'],
			'template_name'     => (string) $template['name'],
			'template_language' => (string) $template['language'],
			'template_url'      => (string) $template['url'],
			'converted_week'    => (string) $fields['converted_week'],
			'updated_at'        => $now,
		);

		$current = self::pending_for( $source_id );
		if ( ! $current ) {
			$inserted = $wpdb->insert(
				Storage::reminders_table(),
				array_merge(
					$row,
					array(
						'source_id'        => (int) $source_id,
						'active_source_id' => (int) $source_id,
						'state'            => self::PENDING,
						'created_at'       => $now,
					)
				)
			);
			$saved    = $inserted ? self::find( (int) $wpdb->insert_id ) : null;
			return $saved ? $saved : 'failed';
		}

		// One statement checks that nothing was sent and changes the
		// reminder. A worker claims its send first and then reads the
		// reminder again, so one of the two always sees the other.
		$changed = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET member_id = %d, member_name = %s, send_date = %s, template_name = %s, template_language = %s, template_url = %s, converted_week = %s, reason = %s, updated_at = %s
				WHERE id = %d AND state = %s AND NOT EXISTS ( SELECT 1 FROM %i sends WHERE sends.reminder_id = %d AND sends.state IN (%s, %s, %s) )',
				Storage::reminders_table(),
				$row['member_id'],
				$row['member_name'],
				$row['send_date'],
				$row['template_name'],
				$row['template_language'],
				$row['template_url'],
				$row['converted_week'],
				'',
				$now,
				$current['id'],
				self::PENDING,
				Storage::sends_table(),
				$current['id'],
				self::SENDING,
				self::ACCEPTED,
				self::UNCERTAIN
			)
		);
		if ( false === $changed ) {
			return 'failed';
		}
		$saved = self::find( $current['id'] );
		if ( ! $saved || self::PENDING !== $saved['state'] || self::started( $saved['id'] ) ) {
			return 'started';
		}
		// Earlier refusals belong to the previous version.
		$wpdb->query(
			$wpdb->prepare(
				'DELETE FROM %i WHERE reminder_id = %d AND state IN (%s, %s, %s, %s)',
				Storage::sends_table(),
				$saved['id'],
				self::WAITING,
				self::RETRY,
				self::FAILED,
				self::SKIPPED
			)
		);
		return $saved;
	}

	/**
	 * End a pending reminder.
	 *
	 * @param int    $id     Reminder ID.
	 * @param string $state  COMPLETED, FAILED or CANCELLED.
	 * @param string $reason Reason code, or ''.
	 * @return bool Whether this call ended it.
	 */
	public static function finish( $id, $state, $reason = '' ) {
		global $wpdb;
		return 1 === $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET state = %s, reason = %s, active_source_id = NULL, updated_at = %s WHERE id = %d AND state = %s',
				Storage::reminders_table(),
				$state,
				$reason,
				gmdate( 'Y-m-d H:i:s' ),
				(int) $id,
				self::PENDING
			)
		);
	}

	/**
	 * Remember why a pending reminder was not sent in its window.
	 *
	 * @param int    $id     Reminder ID.
	 * @param string $reason Reason code, or ''.
	 * @return void
	 */
	public static function note( $id, $reason ) {
		global $wpdb;
		$wpdb->query( $wpdb->prepare( 'UPDATE %i SET reason = %s WHERE id = %d AND state = %s AND reason <> %s', Storage::reminders_table(), $reason, (int) $id, self::PENDING, $reason ) );
	}

	/**
	 * Cancel a deleted member's pending reminders. Runs inside the
	 * directory's own transaction.
	 *
	 * @param int $member_id Team member ID.
	 * @return bool False when it failed.
	 */
	public static function cancel_for_member( $member_id ) {
		global $wpdb;
		return ! Storage::is_installed() || false !== $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET state = %s, reason = %s, active_source_id = NULL, updated_at = %s WHERE member_id = %d AND state = %s',
				Storage::reminders_table(),
				self::CANCELLED,
				'member_deleted',
				gmdate( 'Y-m-d H:i:s' ),
				(int) $member_id,
				self::PENDING
			)
		);
	}

	/**
	 * A reminder's sends, by channel.
	 *
	 * @param int $reminder_id Reminder ID.
	 * @return array<string, array>
	 */
	public static function sends( $reminder_id ) {
		global $wpdb;
		$rows  = $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i WHERE reminder_id = %d ORDER BY id', Storage::sends_table(), (int) $reminder_id ), ARRAY_A );
		$sends = array();
		foreach ( $rows ? $rows : array() as $row ) {
			$sends[ (string) $row['channel'] ] = array(
				'channel'      => (string) $row['channel'],
				'state'        => (string) $row['state'],
				'reason'       => (string) $row['reason'],
				'attempts'     => (int) $row['attempts'],
				'recipient'    => (string) $row['recipient'],
				'delivery'     => $row['delivery_id'] ? ( new Deliveries() )->get( (int) $row['delivery_id'] ) : null,
				'attempted_at' => (string) $row['attempted_at'],
			);
		}
		return $sends;
	}

	/**
	 * Whether a message may already have gone out for a reminder.
	 *
	 * @param int $reminder_id Reminder ID.
	 * @return bool
	 */
	public static function started( $reminder_id ) {
		return array() !== array_intersect( array( self::SENDING, self::ACCEPTED, self::UNCERTAIN ), array_column( self::sends( $reminder_id ), 'state' ) );
	}

	/**
	 * Claim one attempt of a channel. Only one worker ever gets it.
	 *
	 * @param int    $reminder_id Reminder ID.
	 * @param string $channel     Channel.
	 * @return bool
	 */
	public static function claim( $reminder_id, $channel ) {
		global $wpdb;
		$now = gmdate( 'Y-m-d H:i:s' );
		$wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i (reminder_id, channel, state, created_at, updated_at) VALUES (%d, %s, %s, %s, %s)',
				Storage::sends_table(),
				(int) $reminder_id,
				$channel,
				self::WAITING,
				$now,
				$now
			)
		);
		return 1 === $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET state = %s, attempts = attempts + 1, attempted_at = %s, updated_at = %s WHERE reminder_id = %d AND channel = %s AND state IN (%s, %s)',
				Storage::sends_table(),
				self::SENDING,
				$now,
				$now,
				(int) $reminder_id,
				$channel,
				self::WAITING,
				self::RETRY
			)
		);
	}

	/**
	 * Give back a claim before anything was sent.
	 *
	 * @param int    $reminder_id Reminder ID.
	 * @param string $channel     Channel.
	 * @return void
	 */
	public static function release( $reminder_id, $channel ) {
		global $wpdb;
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET state = %s, attempts = attempts - 1, updated_at = %s WHERE reminder_id = %d AND channel = %s AND state = %s',
				Storage::sends_table(),
				self::WAITING,
				gmdate( 'Y-m-d H:i:s' ),
				(int) $reminder_id,
				$channel,
				self::SENDING
			)
		);
	}

	/**
	 * Record who a claimed attempt goes to, before the request.
	 *
	 * @param int    $reminder_id Reminder ID.
	 * @param string $channel     Channel.
	 * @param string $recipient   Masked recipient.
	 * @param int    $delivery_id WhatsApp delivery record, or 0.
	 * @return bool
	 */
	public static function describe( $reminder_id, $channel, $recipient, $delivery_id = 0 ) {
		global $wpdb;
		return false !== $wpdb->update(
			Storage::sends_table(),
			array(
				'recipient'   => mb_substr( $recipient, 0, 191 ),
				'delivery_id' => $delivery_id ? (int) $delivery_id : null,
			),
			array(
				'reminder_id' => (int) $reminder_id,
				'channel'     => $channel,
				'state'       => self::SENDING,
			)
		);
	}

	/**
	 * Record the result of a claimed attempt. A retryable failure becomes
	 * final after {@see self::MAX_ATTEMPTS}.
	 *
	 * @param int    $reminder_id Reminder ID.
	 * @param string $channel     Channel.
	 * @param string $state       ACCEPTED, UNCERTAIN, RETRY or FAILED.
	 * @param string $reason      Reason code, or ''.
	 * @return void
	 */
	public static function record( $reminder_id, $channel, $state, $reason = '' ) {
		global $wpdb;
		// An attempt declared interrupted meanwhile may still report back.
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET state = CASE WHEN %s = %s AND attempts >= %d THEN %s ELSE %s END, reason = %s, updated_at = %s WHERE reminder_id = %d AND channel = %s AND state IN (%s, %s)',
				Storage::sends_table(),
				$state,
				self::RETRY,
				self::MAX_ATTEMPTS,
				self::FAILED,
				$state,
				substr( sanitize_key( $reason ), 0, 40 ),
				gmdate( 'Y-m-d H:i:s' ),
				(int) $reminder_id,
				$channel,
				self::SENDING,
				self::UNCERTAIN
			)
		);
	}

	/**
	 * Record a chosen channel a finished reminder did not use.
	 *
	 * @param int    $reminder_id Reminder ID.
	 * @param string $channel     Channel.
	 * @param string $reason      Reason code.
	 * @return void
	 */
	public static function skip( $reminder_id, $channel, $reason ) {
		global $wpdb;
		$now = gmdate( 'Y-m-d H:i:s' );
		$wpdb->query(
			$wpdb->prepare(
				'INSERT INTO %i (reminder_id, channel, state, reason, created_at, updated_at) VALUES (%d, %s, %s, %s, %s, %s)
				ON DUPLICATE KEY UPDATE reason = IF(state IN (%s, %s), VALUES(reason), reason), state = IF(state IN (%s, %s), VALUES(state), state)',
				Storage::sends_table(),
				(int) $reminder_id,
				$channel,
				self::SKIPPED,
				$reason,
				$now,
				$now,
				self::WAITING,
				self::RETRY,
				self::WAITING,
				self::RETRY
			)
		);
	}

	/**
	 * Mark sends whose run stopped halfway as uncertain.
	 *
	 * @return void
	 */
	public static function settle_interrupted() {
		global $wpdb;
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET state = %s, reason = %s, updated_at = %s WHERE state = %s AND attempted_at < %s',
				Storage::sends_table(),
				self::UNCERTAIN,
				'interrupted',
				gmdate( 'Y-m-d H:i:s' ),
				self::SENDING,
				gmdate( 'Y-m-d H:i:s', time() - self::INTERRUPTED_MINUTES * MINUTE_IN_SECONDS )
			)
		);
	}

	/**
	 * Delete finished reminders past {@see self::RETENTION_DAYS}. A pending
	 * one is kept however old it is.
	 *
	 * @return void
	 */
	public static function prune() {
		global $wpdb;
		$wpdb->query(
			$wpdb->prepare(
				'DELETE reminders, sends FROM %i reminders LEFT JOIN %i sends ON sends.reminder_id = reminders.id WHERE reminders.state <> %s AND reminders.updated_at < %s',
				Storage::reminders_table(),
				Storage::sends_table(),
				self::PENDING,
				gmdate( 'Y-m-d H:i:s', time() - self::RETENTION_DAYS * DAY_IN_SECONDS )
			)
		);
	}

	/**
	 * A stored row with its types.
	 *
	 * @param array $row Raw row.
	 * @return array
	 */
	private static function normalize( array $row ) {
		return array(
			'id'             => (int) $row['id'],
			'source_id'      => (int) $row['source_id'],
			'member_id'      => (int) $row['member_id'],
			'member_name'    => (string) $row['member_name'],
			'send_date'      => (string) $row['send_date'],
			'template'       => '' === (string) $row['template_name'] ? null : array(
				'name'     => (string) $row['template_name'],
				'language' => (string) $row['template_language'],
				'url'      => (string) $row['template_url'],
			),
			'converted_week' => (string) $row['converted_week'],
			'state'          => (string) $row['state'],
			'reason'         => (string) $row['reason'],
			'created_at'     => (string) $row['created_at'],
			'updated_at'     => (string) $row['updated_at'],
		);
	}
}
