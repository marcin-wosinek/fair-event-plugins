<?php
/**
 * Individual email scheduling and delivery.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

use FairEvents\Services\EmailService;

defined( 'WPINC' ) || die;

/**
 * Schedules one WP-Cron event per weekly email of each individual email
 * configuration and sends it to that configuration's address.
 *
 * As for the bulk email, two weeks are kept apart: the send week the email
 * goes out in, e.g. '2026-W41', and the event week whose events it lists.
 *
 * The send week is claimed in {@see DeliveryLog} for the configuration
 * before anything is sent, under a destination that does not depend on the
 * address. Overlapping cron
 * requests therefore send once, and changing the address or the schedule
 * after an attempt cannot cause a second scheduled send that week. A failed
 * or uncertain send is never retried automatically. Two configurations with
 * the same address claim separately, so both send.
 */
class IndividualEmailDispatcher {
	public const HOOK = 'fair_events_notification_individual_email';
	// Where the single configuration kept its state before configurations had
	// IDs. Read only when migrating it.
	public const LEGACY_NEXT_RUN_OPTION  = 'fair_events_notification_individual_email_next_run';
	public const LEGACY_RUNS_OPTION      = 'fair_events_notification_individual_email_runs';
	public const LEGACY_LAST_SENT_OPTION = 'fair_events_notification_individual_email_last_sent_week';
	public const PROVIDER                = 'individual_email';
	public const DESTINATION             = 'recipient';
	private const RUN_HISTORY_MAX        = 10;

	/**
	 * Delivery record.
	 *
	 * @var DeliveryLog
	 */
	private $log;

	/**
	 * Mail transport.
	 *
	 * @var EmailService
	 */
	private $mailer;

	/**
	 * Provider of a week's events.
	 *
	 * @var IndividualEmailEvents
	 */
	private $events;

	/**
	 * Execution history.
	 *
	 * @var ExecutionHistory
	 */
	private $history;

	/**
	 * Constructor.
	 *
	 * @param DeliveryLog|null           $log     Delivery record.
	 * @param EmailService|null          $mailer  Mail transport.
	 * @param IndividualEmailEvents|null $events  Provider of a week's events.
	 * @param ExecutionHistory|null      $history Execution history.
	 */
	public function __construct( $log = null, $mailer = null, $events = null, $history = null ) {
		$this->log     = $log ? $log : new DeliveryLog();
		$this->mailer  = $mailer ? $mailer : new EmailService();
		$this->events  = $events ? $events : new IndividualEmailEvents();
		$this->history = $history ? $history : new ExecutionHistory();
	}

	/**
	 * Register the cron worker and the hourly schedule check.
	 *
	 * @return void
	 */
	public static function init() {
		add_action( self::HOOK, array( self::class, 'handle' ), 10, 2 );
		add_action( Notifications::MAINTENANCE_HOOK, array( self::class, 'reconcile' ) );
	}

	/**
	 * Keep each configuration's next send scheduled ({@see Notifications::maintain()}).
	 *
	 * @return void
	 */
	public static function reconcile() {
		$schedule = self::schedule();
		foreach ( Configurations::all( Configurations::INDIVIDUAL_EMAIL ) as $configuration ) {
			$schedule->ensure( $configuration['id'], IndividualEmailSettings::stored( $configuration['id'] ) );
		}
	}

	/**
	 * Cron callback.
	 *
	 * @param string $send_week ISO week the email was scheduled for, fixed at scheduling time.
	 * @param string $config_id Configuration ID; absent on sends queued before configurations had IDs.
	 * @return void
	 */
	public static function handle( $send_week, $config_id = '' ) {
		$schedule  = self::schedule();
		$config_id = $schedule->config_id( $config_id );
		if ( ! Configurations::exists( $config_id, Configurations::INDIVIDUAL_EMAIL ) ) {
			return;
		}
		$settings = IndividualEmailSettings::get( $config_id );
		$now      = WeeklySendSchedule::now();

		if ( ! $schedule->advance( $config_id, $settings, $now ) ) {
			return;
		}

		( new self() )->process( $config_id, (string) $send_week, $settings, $now );
	}

	/**
	 * Replace one configuration's scheduled send after its settings change.
	 *
	 * @param string $config_id Configuration ID.
	 * @param array  $settings  Its settings.
	 * @return void
	 */
	public static function reschedule( $config_id, array $settings ) {
		self::schedule()->reschedule( $config_id, $settings );
	}

	/**
	 * Remove one configuration's scheduled sends.
	 *
	 * @param string $config_id Configuration ID.
	 * @return void
	 */
	public static function unschedule( $config_id ) {
		self::schedule()->unschedule( $config_id );
	}

	/**
	 * Remove every configuration's scheduled sends.
	 *
	 * @return void
	 */
	public static function unschedule_all() {
		self::schedule()->unschedule_all();
	}

	/**
	 * A configuration's scheduled send, if its cron event still exists.
	 *
	 * @param string $config_id Configuration ID.
	 * @return array{timestamp: int, send_week: string}|null
	 */
	public static function next_run( $config_id ) {
		return self::schedule()->next_run( $config_id );
	}

	/**
	 * The first send moment after a moment whose send week is still open.
	 *
	 * @param array              $settings  Individual email settings.
	 * @param \DateTimeImmutable $after     Reference moment, in the site timezone.
	 * @param string             $last_sent Send week already used, or ''.
	 * @return \DateTimeImmutable
	 */
	public static function next_due( array $settings, \DateTimeImmutable $after, $last_sent ) {
		return WeeklySendSchedule::next_due( $settings, $after, $last_sent );
	}

	/**
	 * Monday-to-Sunday boundaries of the week an email sent at a moment lists.
	 *
	 * @param string             $week_scope 'current' or 'next'.
	 * @param \DateTimeImmutable $now        Send moment, in the site timezone.
	 * @return array{start: string, end: string} Site-local 'Y-m-d' boundaries.
	 */
	public static function event_week( $week_scope, \DateTimeImmutable $now ) {
		return BulkEmailDispatcher::event_boundaries( $week_scope, $now );
	}

	/**
	 * The type's send schedule.
	 *
	 * @return WeeklySendSchedule
	 */
	private static function schedule() {
		return new WeeklySendSchedule( self::HOOK, Configurations::INDIVIDUAL_EMAIL );
	}

	/**
	 * Send one configuration's weekly email for a send week, at most once.
	 *
	 * @param string             $config_id Configuration ID.
	 * @param string             $send_week ISO week the email was scheduled for.
	 * @param array              $settings  Individual email settings.
	 * @param \DateTimeImmutable $now       Current moment, in the site timezone.
	 * @return array|null The run record, or null when nothing ran.
	 */
	public function process( $config_id, $send_week, array $settings, \DateTimeImmutable $now ) {
		$claim_date = WeeklySendSchedule::week_start( $send_week );
		if ( ! $claim_date || ! $settings['enabled'] ) {
			return null;
		}

		$recipient = (string) IndividualEmailSettings::parse_recipient( $settings['recipient'] );
		$recorder  = HistoryRecorder::scheduled( $this->history, $config_id, Configurations::INDIVIDUAL_EMAIL, $send_week );

		if ( WeeklySendSchedule::iso_week( $now ) !== $send_week ) {
			$recorder->finish( HistoryOutcome::SKIPPED, 'expired' );
			return $this->record( $config_id, $send_week, null, $recipient, 'expired', __( 'Not sent: the scheduled week had already passed when the send ran.', 'fair-events' ) );
		}

		// From here on the send week is used up, also when the week turns out
		// empty or the send fails: nothing is resent automatically.
		if ( ! $this->log->claim( $config_id, $claim_date, self::PROVIDER, self::DESTINATION, 1, 1 ) ) {
			$recorder->lost_claim();
			return null;
		}
		$recorder->claimed();
		WeeklySendSchedule::mark_sent( $config_id, $send_week );

		$result   = self::result( 'uncertain', 'internal_error' );
		$week     = null;
		$delivery = 0;
		try {
			if ( '' === $recipient ) {
				$result = self::result( 'failed', 'configuration_error' );
				$recorder->finish( HistoryOutcome::FAILURE, 'configuration_error' );
				return $this->record( $config_id, $send_week, null, $recipient, 'configuration_error', __( 'Not sent: no valid email address is saved.', 'fair-events' ) );
			}

			$week = self::event_week( $settings['week_scope'], $now );
			$recorder->cover( $week );
			$occurrences = $this->events->for_week( $settings['event_selection'], $week );
			if ( is_wp_error( $occurrences ) ) {
				$result = self::result( 'failed', 'configuration_error' );
				$recorder->finish( HistoryOutcome::FAILURE, 'configuration_error' );
				return $this->record( $config_id, $send_week, $week, $recipient, 'configuration_error', $occurrences->get_error_message() );
			}

			$email = IndividualEmailRenderer::compose( $settings, $week, $occurrences );
			if ( $settings['skip_empty'] && $email['empty'] ) {
				$result = self::result( 'skipped', 'no_events' );
				$recorder->finish( HistoryOutcome::SKIPPED, 'no_events' );
				return $this->record( $config_id, $send_week, $week, $recipient, 'skipped_empty', __( 'No events that week, so nothing was sent.', 'fair-events' ) );
			}

			$delivery = $recorder->attempt( $recipient );
			if ( ! $this->mailer->send_notification( $recipient, $email['subject'], $email['html'] ) ) {
				$result = self::result( 'failed', 'send_failed' );
				$recorder->settle( $delivery, HistoryOutcome::FAILED, 'send_failed' );
				$delivery = 0;
				$recorder->finish();
				return $this->record( $config_id, $send_week, $week, $recipient, 'failed', __( 'The site could not hand the email over for delivery. It is not repeated automatically.', 'fair-events' ) );
			}

			$result = self::result( 'sent', '' );
			$recorder->settle( $delivery, HistoryOutcome::ACCEPTED );
			$delivery = 0;
			$recorder->finish();
			return $this->record( $config_id, $send_week, $week, $recipient, 'sent', __( 'Handed over to the site’s mail system. This does not confirm that it reached the inbox.', 'fair-events' ) );
		} catch ( \Throwable $e ) {
			// The email may have gone out before the error, so the send is
			// not repeated.
			if ( $delivery ) {
				$recorder->settle( $delivery, HistoryOutcome::UNKNOWN, 'internal_error' );
			}
			$recorder->finish( HistoryOutcome::FAILURE, 'internal_error' );
			return $this->record( $config_id, $send_week, $week, $recipient, 'failed', __( 'The send stopped with an error. The email may have been sent; it is not repeated automatically.', 'fair-events' ) );
		} finally {
			$this->log->finish( $config_id, $claim_date, self::PROVIDER, self::DESTINATION, 1, $result );
		}
	}

	/**
	 * Store the outcome of a run, one entry per send week.
	 *
	 * @param string     $config_id   Configuration ID.
	 * @param string     $send_week   ISO week the email was scheduled for.
	 * @param array|null $week        Event week boundaries, when they were resolved.
	 * @param string     $destination Address the run was for.
	 * @param string     $status      Run status.
	 * @param string     $message     Human-readable detail.
	 * @return array The run record.
	 */
	private function record( $config_id, $send_week, $week, $destination, $status, $message ) {
		$run = array(
			'send_week'   => $send_week,
			'week_start'  => $week['start'] ?? '',
			'week_end'    => $week['end'] ?? '',
			'destination' => $destination,
			'status'      => $status,
			'message'     => $message,
			'time'        => current_time( 'mysql', true ),
		);

		$option = Configurations::option( $config_id, 'runs' );
		$runs   = get_option( $option, array() );
		$runs   = is_array( $runs ) ? $runs : array();
		unset( $runs[ $send_week ] );
		$runs = array( $send_week => $run ) + $runs;
		update_option( $option, array_slice( $runs, 0, self::RUN_HISTORY_MAX, true ), false );

		return $run;
	}

	/**
	 * A configuration's recorded runs, newest first.
	 *
	 * @param string $config_id Configuration ID.
	 * @return array[]
	 */
	public static function runs( $config_id ) {
		$runs = get_option( Configurations::option( $config_id, 'runs' ), array() );
		return is_array( $runs ) ? array_values( $runs ) : array();
	}

	/**
	 * Build a delivery result.
	 *
	 * @param string $state Delivery state.
	 * @param string $code  Safe code.
	 * @return array{state: string, code: string, message: string}
	 */
	private static function result( $state, $code ) {
		return array(
			'state'   => $state,
			'code'    => $code,
			'message' => '',
		);
	}
}
