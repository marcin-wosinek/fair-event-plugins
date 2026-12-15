<?php
/**
 * Weekly notification scheduling and delivery.
 *
 * @package FairEvents
 */

namespace FairEvents\Notifications;

defined( 'WPINC' ) || die;

/**
 * Schedules one WP-Cron event per send of each Telegram configuration and
 * delivers the summary it covers.
 *
 * Scheduling is the shared {@see WeeklySendSchedule} lifecycle in target-week
 * mode: each scheduled event carries the first day of the week it covers,
 * fixed when it was scheduled, and the configuration ID, so a late run still
 * sends the intended week of the intended configuration. Each configuration keeps
 * its own next send, history and delivery records. The worker runs in the
 * background cron request, never in an administrator or visitor request.
 */
class TelegramDispatcher {
	use WeeklySendCron;

	public const HOOK     = 'fair_events_notification_telegram';
	public const TYPE     = Configurations::TELEGRAM;
	public const SETTINGS = TelegramSettings::class;
	// Where the single configuration kept its state before configurations had
	// IDs. Read only when migrating it.
	public const LEGACY_NEXT_RUN_OPTION = 'fair_events_notification_telegram_next_run';
	public const LEGACY_RUNS_OPTION     = 'fair_events_notification_telegram_runs';
	private const RUN_HISTORY_MAX       = 10;

	/**
	 * Delivery record.
	 *
	 * @var DeliveryLog
	 */
	private $log;

	/**
	 * Providers keyed by ID.
	 *
	 * @var array<string, Provider>
	 */
	private $providers;

	/**
	 * Summary builder.
	 *
	 * @var SummaryBuilder
	 */
	private $builder;

	/**
	 * Execution history.
	 *
	 * @var ExecutionHistory
	 */
	private $history;

	/**
	 * Constructor.
	 *
	 * @param DeliveryLog|null      $log       Delivery record.
	 * @param Provider[]|null       $providers Providers keyed by ID.
	 * @param SummaryBuilder|null   $builder   Summary builder.
	 * @param ExecutionHistory|null $history   Execution history.
	 */
	public function __construct( $log = null, $providers = null, $builder = null, $history = null ) {
		$this->log       = $log ? $log : new DeliveryLog();
		$this->providers = null !== $providers ? $providers : Providers::all();
		$this->builder   = $builder ? $builder : new SummaryBuilder();
		$this->history   = $history ? $history : new ExecutionHistory();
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
	 * The send schedule: each send queued with the first day of the week it covers.
	 *
	 * @return WeeklySendSchedule
	 */
	private static function schedule() {
		return new WeeklySendSchedule( self::HOOK, self::TYPE, WeeklySendSchedule::MODE_TARGET_WEEK );
	}

	/**
	 * Keep each configuration's next send scheduled ({@see Notifications::maintain()}).
	 *
	 * @return void
	 */
	public static function reconcile() {
		$schedule = self::schedule();
		foreach ( Configurations::all( self::TYPE ) as $configuration ) {
			$schedule->ensure( $configuration['id'], TelegramSettings::get( $configuration['id'] ) );
		}
	}

	/**
	 * Deliver a queued send whose following send is already queued.
	 *
	 * @param string             $config_id  Configuration ID.
	 * @param string             $week_start First day of the covered week, fixed at scheduling time.
	 * @param array              $settings   Its current settings.
	 * @param \DateTimeImmutable $now        Current moment, in the site timezone.
	 * @return void
	 */
	private static function start_send( $config_id, $week_start, array $settings, \DateTimeImmutable $now ) {
		$dispatcher = new self();
		$dispatcher->process( $config_id, $week_start, $settings, $now );
		$dispatcher->log->cleanup();
	}

	/**
	 * Deliver one configuration's summary for a week to every active destination.
	 *
	 * @param string             $config_id  Configuration ID.
	 * @param string             $week_start First day of the covered week.
	 * @param array              $settings   Weekly notification settings.
	 * @param \DateTimeImmutable $now        Current moment, in the site timezone.
	 * @return array|null The run record, or null when nothing ran.
	 */
	public function process( $config_id, $week_start, array $settings, \DateTimeImmutable $now ) {
		$week = WeekSchedule::week_from_start( $week_start );
		if ( ! $week || ! $settings['enabled'] ) {
			return null;
		}
		$recorder = HistoryRecorder::scheduled( $this->history, $config_id, Configurations::TELEGRAM, $week['start'], $week );

		if ( WeekSchedule::has_ended( $week, $now ) ) {
			$recorder->finish( HistoryOutcome::SKIPPED, 'expired' );
			return $this->record( $config_id, $week, 'expired', __( 'Not sent: the week had already ended when the scheduled send ran.', 'fair-events' ) );
		}

		$summary = $this->builder->build( $settings, $week );
		if ( is_wp_error( $summary ) ) {
			$recorder->finish( HistoryOutcome::FAILURE, 'configuration_error' );
			return $this->record( $config_id, $week, 'configuration_error', $summary->get_error_message() );
		}

		if ( 0 === $summary['occurrence_count'] ) {
			$recorder->finish( HistoryOutcome::SKIPPED, 'no_events' );
			return $this->record( $config_id, $week, 'skipped_empty', __( 'No events this week, so nothing was sent.', 'fair-events' ) );
		}

		$counts = array(
			'sent'      => 0,
			'failed'    => 0,
			'uncertain' => 0,
			'duplicate' => 0,
		);
		foreach ( $this->providers as $provider ) {
			foreach ( $provider->destinations( $settings ) as $destination ) {
				++$counts[ $this->deliver( $config_id, $provider, (string) $destination, $week['start'], $summary, $recorder ) ];
			}
		}

		$attempted = $counts['sent'] + $counts['failed'] + $counts['uncertain'];
		if ( 0 === $attempted && $counts['duplicate'] > 0 ) {
			// An overlapping run already handled every destination; its record stands.
			$recorder->finish( HistoryOutcome::SKIPPED, 'already_claimed' );
			return null;
		}
		if ( 0 === $attempted ) {
			$recorder->finish( HistoryOutcome::FAILURE, 'configuration_error' );
			foreach ( $this->providers as $provider ) {
				$error = $provider->configuration_error( $settings );
				if ( '' !== $error ) {
					return $this->record( $config_id, $week, 'configuration_error', $error );
				}
			}
			return $this->record( $config_id, $week, 'configuration_error', __( 'No delivery destination is enabled and configured.', 'fair-events' ) );
		}

		$recorder->finish();
		if ( $counts['sent'] === $attempted ) {
			$status = 'sent';
		} elseif ( $counts['sent'] > 0 ) {
			$status = 'partial';
		} else {
			$status = 'failed';
		}

		return $this->record(
			$config_id,
			$week,
			$status,
			sprintf(
				/* translators: 1: destinations delivered, 2: destinations failed, 3: destinations with an unknown outcome */
				__( 'Delivered: %1$d. Failed: %2$d. Unknown outcome: %3$d.', 'fair-events' ),
				$counts['sent'],
				$counts['failed'],
				$counts['uncertain']
			),
			$counts
		);
	}

	/**
	 * Deliver every part of the summary to one destination, in order.
	 *
	 * Only the run that claims part 1 sends to the destination. After a part
	 * fails or has an unknown outcome, the remaining parts are recorded as
	 * skipped rather than sent out of order; nothing is resent automatically.
	 * Each part is a delivery in the execution history.
	 *
	 * @param string          $config_id   Configuration ID.
	 * @param Provider        $provider    Provider.
	 * @param string          $destination Destination identifier.
	 * @param string          $week_start  First day of the covered week.
	 * @param array           $summary     Summary from the builder.
	 * @param HistoryRecorder $recorder    Execution history.
	 * @return string 'sent', 'failed', 'uncertain' or 'duplicate'.
	 */
	private function deliver( $config_id, Provider $provider, $destination, $week_start, array $summary, HistoryRecorder $recorder ) {
		$provider_id = $provider->id();
		$claimed     = 0;
		$delivery    = 0;
		$count       = 1;

		try {
			$parts = $provider->split( $summary );
			$count = count( $parts );
			if ( ! $this->log->claim( $config_id, $week_start, $provider_id, $destination, 1, $count ) ) {
				return 'duplicate';
			}

			foreach ( $parts as $index => $message ) {
				$part = $index + 1;
				if ( $part > 1 && ! $this->log->claim( $config_id, $week_start, $provider_id, $destination, $part, $count ) ) {
					continue;
				}
				$claimed  = $part;
				$delivery = $recorder->attempt( $destination, $part, $count );

				$result = $provider->send( $destination, $message );
				$this->log->finish( $config_id, $week_start, $provider_id, $destination, $part, $result );
				$recorder->settle( $delivery, HistoryOutcome::from_state( $result['state'] ), $result['code'] );
				$claimed  = 0;
				$delivery = 0;

				if ( 'sent' !== $result['state'] ) {
					for ( $rest = $part + 1; $rest <= $count; $rest++ ) {
						if ( $this->log->claim( $config_id, $week_start, $provider_id, $destination, $rest, $count, 'skipped', 'previous_part_not_sent' ) ) {
							$recorder->note( $destination, HistoryOutcome::SKIPPED, 'previous_part_not_sent', $rest, $count );
						}
					}
					return $result['state'];
				}
			}

			return 'sent';
		} catch ( \Throwable $e ) {
			// The provider may have been contacted before the error, so a
			// claimed part's outcome is unknown; it is never resent.
			$result = array(
				'state'   => $claimed ? 'uncertain' : 'failed',
				'code'    => 'internal_error',
				'message' => '',
			);
			if ( $claimed ) {
				$this->log->finish( $config_id, $week_start, $provider_id, $destination, $claimed, $result );
				$recorder->settle( $delivery, HistoryOutcome::UNKNOWN, 'internal_error' );
			} elseif ( $this->log->claim( $config_id, $week_start, $provider_id, $destination, 1, 1, 'failed', 'internal_error' ) ) {
				$recorder->note( $destination, HistoryOutcome::FAILED, 'internal_error', 1, $count );
			}
			return $result['state'];
		}
	}

	/**
	 * Store the outcome of a run, one entry per covered week.
	 *
	 * @param string                            $config_id Configuration ID.
	 * @param array{start: string, end: string} $week    Week boundaries.
	 * @param string                            $status  Run status.
	 * @param string                            $message Human-readable detail.
	 * @param array                             $counts  Destination outcome counts.
	 * @return array The run record.
	 */
	private function record( $config_id, array $week, $status, $message, array $counts = array() ) {
		$run = array(
			'week_start' => $week['start'],
			'week_end'   => $week['end'],
			'status'     => $status,
			'message'    => $message,
			'counts'     => $counts,
			'time'       => current_time( 'mysql', true ),
		);

		$option = Configurations::option( $config_id, 'runs' );
		$runs   = get_option( $option, array() );
		$runs   = is_array( $runs ) ? $runs : array();
		unset( $runs[ $week['start'] ] );
		$runs = array( $week['start'] => $run ) + $runs;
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
	 * The current moment in the site timezone.
	 *
	 * @return \DateTimeImmutable
	 */
	public static function now() {
		return new \DateTimeImmutable( 'now', wp_timezone() );
	}

	/**
	 * The site's first weekday, from Sunday (0) to Saturday (6).
	 *
	 * @return int
	 */
	public static function start_of_week() {
		return WeekSchedule::start_of_week();
	}
}
