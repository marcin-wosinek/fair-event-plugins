<?php
/**
 * Sends post-event thank-you emails.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

use FairEvents\Core\Cron;
use FairEvents\Models\EventDates;
use FairEvents\Models\EventSignup;
use FairEvents\Services\EmailService;
use FairEvents\Services\ThankYouMessage;

defined( 'WPINC' ) || die;

/**
 * Recurring worker for thank-you emails (#2548).
 *
 * Each run, in bounded batches:
 *
 * 1. Recovers rows a stopped worker left behind: `claimed` rows (nothing
 *    was sent) are queued again; `sending` rows may have reached the mail
 *    system, so they become `uncertain` and are never resent automatically.
 * 2. Takes the recipient list of each occurrence that became due: its
 *    current end has passed, delivery was enabled before that end, and
 *    the list was not taken yet. Every booking eligible at that moment is
 *    queued once; bookings confirmed later are not added.
 * 3. Sends queued rows, rechecking each booking, the occurrence and the
 *    message first. A definite mail failure is retried with backoff until
 *    MAX_ATTEMPTS.
 *
 * The clock and the mailer can be injected, so tests control time and
 * capture mail.
 */
class ThankYouDispatcher {

	public const CRON_HOOK     = 'fair_events_thank_you_send';
	public const CRON_SCHEDULE = 'fair_events_fifteen_minutes';

	public const OCCURRENCE_BATCH = 20;
	public const SEND_BATCH       = 50;
	public const STALE_AFTER      = 30 * MINUTE_IN_SECONDS;
	public const MAX_ATTEMPTS     = 4;
	public const RETRY_BASE       = 15 * MINUTE_IN_SECONDS;

	public const REASON_INTERRUPTED     = 'interrupted';
	public const REASON_NOT_ELIGIBLE    = 'not_eligible';
	public const REASON_INVALID_EMAIL   = 'invalid_email';
	public const REASON_CANCELLED       = 'event_cancelled';
	public const REASON_MESSAGE_CLEARED = 'message_cleared';
	public const REASON_NOT_COVERED     = 'not_covered';
	public const REASON_MAIL_FAILED     = 'mail_failed';
	public const REASON_RESCHEDULED     = 'rescheduled';

	/**
	 * Delivery records.
	 *
	 * @var ThankYouLog
	 */
	private $log;

	/**
	 * Sends one email: fn( string $to, string $subject, string $html ): bool.
	 *
	 * @var callable
	 */
	private $mailer;

	/**
	 * Current Unix time: fn(): int.
	 *
	 * @var callable
	 */
	private $clock;

	/**
	 * Build a dispatcher.
	 *
	 * @param ThankYouLog|null $log    Delivery records.
	 * @param callable|null    $mailer Mail sender.
	 * @param callable|null    $clock  Clock.
	 */
	public function __construct( $log = null, $mailer = null, $clock = null ) {
		$this->log    = $log ? $log : new ThankYouLog();
		$this->mailer = $mailer ? $mailer : static function ( $to, $subject, $html ) {
			return ( new EmailService() )->send_notification( $to, $subject, $html );
		};
		$this->clock  = $clock ? $clock : 'time';
	}

	/**
	 * Register the worker and keep it scheduled.
	 *
	 * @return void
	 */
	public static function init() {
		add_filter( 'cron_schedules', array( self::class, 'add_cron_schedule' ) );
		add_action( self::CRON_HOOK, array( self::class, 'run_scheduled' ) );
		add_action( 'init', array( self::class, 'maybe_schedule' ), 20 );
	}

	/**
	 * Add the fifteen-minute recurrence.
	 *
	 * @param array $schedules Schedules.
	 * @return array
	 */
	public static function add_cron_schedule( $schedules ) {
		if ( ! isset( $schedules[ self::CRON_SCHEDULE ] ) ) {
			$schedules[ self::CRON_SCHEDULE ] = array(
				'interval' => 15 * MINUTE_IN_SECONDS,
				'display'  => 'Every fifteen minutes',
			);
		}
		return $schedules;
	}

	/**
	 * Schedule the worker once the database has its table.
	 *
	 * @return void
	 */
	public static function maybe_schedule() {
		if ( version_compare( \FairEvents\Database\Schema::get_db_version(), '3.60.0', '>=' ) ) {
			Cron::ensure_recurring( self::CRON_HOOK, self::CRON_SCHEDULE, time() + MINUTE_IN_SECONDS );
		}
	}

	/**
	 * Remove the worker, on deactivation. Messages and records stay.
	 *
	 * @return void
	 */
	public static function unschedule() {
		wp_clear_scheduled_hook( self::CRON_HOOK );
	}

	/**
	 * Cron callback.
	 *
	 * @return void
	 */
	public static function run_scheduled() {
		( new self() )->run();
	}

	/**
	 * One worker run.
	 *
	 * @return array{queued: int, sent: int, failed: int, skipped: int, retried: int} What the run did.
	 */
	public function run() {
		$this->recover();
		$queued = $this->queue_due();
		$result = $this->send_ready();

		$result['queued'] = $queued;
		return $result;
	}

	/**
	 * Recover rows of a worker that stopped.
	 *
	 * @return void
	 */
	public function recover() {
		$now   = $this->now();
		$stale = $now - self::STALE_AFTER;

		foreach ( $this->log->stale( ThankYouLog::CLAIMED, $stale, self::SEND_BATCH ) as $id ) {
			$this->log->transition( $id, ThankYouLog::CLAIMED, ThankYouLog::QUEUED, $now );
		}
		foreach ( $this->log->stale( ThankYouLog::SENDING, $stale, self::SEND_BATCH ) as $id ) {
			$this->log->transition( $id, ThankYouLog::SENDING, ThankYouLog::UNCERTAIN, $now, array( 'reason' => self::REASON_INTERRUPTED ) );
		}
	}

	/**
	 * Take the recipient lists of occurrences that became due.
	 *
	 * @return int Bookings queued by this call.
	 */
	public function queue_due() {
		$now    = $this->now();
		$today  = wp_date( 'Y-m-d', $now );
		$queued = 0;

		foreach ( $this->log->due_candidates( $today, self::OCCURRENCE_BATCH ) as $event_date_id ) {
			$event_date = EventDates::get_by_id( $event_date_id );
			if ( ! $event_date ) {
				continue;
			}

			$due = ThankYouMessage::due_timestamp( $event_date->get_timing() );
			if ( null === $due || $due > $now ) {
				continue;
			}

			$message = ThankYouMessage::get( $event_date_id );
			if ( '' !== $message['message']
				&& ThankYouMessage::covers( $due, $message['enabled_at'] )
				&& 'external' !== $event_date->link_type
			) {
				// Queued before the occurrence is marked, so a run that
				// stops in between loses nobody: the next one queues the
				// rest and the unique key drops the repeats.
				foreach ( $this->log->eligible_signup_ids( $event_date_id ) as $signup_id ) {
					if ( $this->log->queue( $event_date_id, $signup_id, $now ) ) {
						++$queued;
					}
				}
			}

			$this->log->mark_occurrence_queued( $event_date_id, $now );
		}

		return $queued;
	}

	/**
	 * Send queued rows that are ready.
	 *
	 * @return array{sent: int, failed: int, skipped: int, retried: int}
	 */
	public function send_ready() {
		$result = array(
			'sent'    => 0,
			'failed'  => 0,
			'skipped' => 0,
			'retried' => 0,
		);

		foreach ( $this->log->ready( $this->now(), self::SEND_BATCH ) as $row ) {
			$outcome = $this->deliver( $row );
			if ( isset( $result[ $outcome ] ) ) {
				++$result[ $outcome ];
			}
		}

		return $result;
	}

	/**
	 * Claim, recheck and send one row.
	 *
	 * @param array $row Delivery row.
	 * @return string Outcome: sent, failed, skipped, retried, or '' when another worker has it.
	 */
	public function deliver( array $row ) {
		$now = $this->now();
		$id  = (int) $row['id'];

		if ( ! $this->log->transition( $id, ThankYouLog::QUEUED, ThankYouLog::CLAIMED, $now ) ) {
			return '';
		}

		$checked = $this->check( $row, $now );
		if ( isset( $checked['skip'] ) ) {
			$this->log->transition( $id, ThankYouLog::CLAIMED, ThankYouLog::SKIPPED, $now, array( 'reason' => $checked['skip'] ) );
			return 'skipped';
		}
		if ( isset( $checked['wait_until'] ) ) {
			$this->log->transition(
				$id,
				ThankYouLog::CLAIMED,
				ThankYouLog::QUEUED,
				$now,
				array(
					'reason'          => self::REASON_RESCHEDULED,
					'next_attempt_at' => $checked['wait_until'],
				)
			);
			return '';
		}

		if ( ! $this->log->transition( $id, ThankYouLog::CLAIMED, ThankYouLog::SENDING, $now ) ) {
			return '';
		}

		$accepted = (bool) call_user_func( $this->mailer, $checked['to'], $checked['subject'], $checked['html'] );
		$attempts = (int) $row['attempts'] + 1;
		$now      = $this->now();

		if ( $accepted ) {
			$this->log->transition(
				$id,
				ThankYouLog::SENDING,
				ThankYouLog::SENT,
				$now,
				array(
					'attempts' => $attempts,
					'sent_at'  => $now,
				)
			);
			return 'sent';
		}

		if ( $attempts >= self::MAX_ATTEMPTS ) {
			$this->log->transition(
				$id,
				ThankYouLog::SENDING,
				ThankYouLog::FAILED,
				$now,
				array(
					'reason'   => self::REASON_MAIL_FAILED,
					'attempts' => $attempts,
				)
			);
			return 'failed';
		}

		$this->log->transition(
			$id,
			ThankYouLog::SENDING,
			ThankYouLog::QUEUED,
			$now,
			array(
				'reason'          => self::REASON_MAIL_FAILED,
				'attempts'        => $attempts,
				'next_attempt_at' => $now + self::retry_delay( $attempts ),
			)
		);
		return 'retried';
	}

	/**
	 * Delay before the next attempt after a number of failed ones:
	 * 15 minutes, then 30, then 60.
	 *
	 * @param int $attempts Failed attempts so far.
	 * @return int Seconds.
	 */
	public static function retry_delay( $attempts ) {
		return self::RETRY_BASE * ( 2 ** max( 0, (int) $attempts - 1 ) );
	}

	/**
	 * Recheck a claimed row against the current data.
	 *
	 * @param array $row Delivery row.
	 * @param int   $now Current Unix time.
	 * @return array Either `skip` (reason), `wait_until` (Unix time), or `to`, `subject` and `html`.
	 */
	private function check( array $row, $now ) {
		$event_date = EventDates::get_by_id( (int) $row['event_date_id'] );
		if ( ! $event_date || 'active' !== $event_date->status || 'external' === $event_date->link_type ) {
			return array( 'skip' => self::REASON_CANCELLED );
		}

		$message = ThankYouMessage::get( (int) $event_date->id );
		if ( '' === $message['message'] ) {
			return array( 'skip' => self::REASON_MESSAGE_CLEARED );
		}

		$due = ThankYouMessage::due_timestamp( $event_date->get_timing() );
		if ( null === $due ) {
			return array( 'skip' => self::REASON_NOT_COVERED );
		}
		if ( $due > $now ) {
			return array( 'wait_until' => $due );
		}
		if ( ! ThankYouMessage::covers( $due, $message['enabled_at'] ) ) {
			return array( 'skip' => self::REASON_NOT_COVERED );
		}

		$signup = EventSignup::get_by_id( (int) $row['signup_id'] );
		if ( ! $signup || ! in_array( (int) $row['signup_id'], $this->log->eligible_signup_ids( (int) $event_date->id, (int) $row['signup_id'] ), true ) ) {
			return array( 'skip' => self::REASON_NOT_ELIGIBLE );
		}

		$to = sanitize_email( (string) $signup->email );
		if ( '' === $to || ! is_email( $to ) ) {
			return array( 'skip' => self::REASON_INVALID_EMAIL );
		}

		$name = trim( (string) $signup->name );
		$html = ( '' !== $name
			? '<p>' . sprintf(
				/* translators: %s: attendee first name */
				esc_html__( 'Hi %s,', 'fair-events' ),
				esc_html( $name )
			) . '</p>'
			: '' ) . $message['message'];

		return array(
			'to'      => $to,
			'subject' => ThankYouMessage::subject( (string) $event_date->get_display_title() ),
			'html'    => $html,
		);
	}

	/**
	 * Current Unix time.
	 *
	 * @return int
	 */
	private function now() {
		return (int) call_user_func( $this->clock );
	}
}
