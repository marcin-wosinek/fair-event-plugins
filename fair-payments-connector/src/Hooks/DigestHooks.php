<?php
/**
 * Digest sender hooks for Fair Payments Connector
 *
 * Hourly and weekly digests each have a recurring WP-Cron event; a run claims
 * the queued rows of its frequency, grouped by route, and sends one combined
 * digest per group. Daily digests are due at 08:00 in the site timezone. A
 * five-minute event checks what is due, so an overdue or failed report goes
 * out at the next check without moving the next 08:00 one.
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Hooks;

use FairPaymentsConnector\Core\Cron;
use FairPaymentsConnector\Services\DigestBuilder;
use FairPaymentsConnector\Services\NotificationChannel;
use FairPaymentsConnector\Services\NotificationQueue;

defined( 'WPINC' ) || die;

/**
 * Drives the periodic digest flush via WP-Cron.
 */
class DigestHooks {

	const CRON_HOOK     = 'fair_payment_flush_digest';
	const STUCK_MINUTES = 30;

	/**
	 * Five-minute check for due daily reports.
	 *
	 * Its own hook, not CRON_HOOK with a `daily` argument: a release from
	 * before the fixed delivery time sends everything queued whenever that
	 * one runs, and must not find it every five minutes after a downgrade.
	 */
	const DAILY_CRON_HOOK = 'fair_payment_daily_report_check';
	const DAILY_SCHEDULE  = 'fair_payment_every_five_minutes';
	const DAILY_INTERVAL  = 5 * MINUTE_IN_SECONDS;

	/**
	 * Site-local hour from which the previous day's report is due.
	 */
	const DAILY_HOUR = 8;

	/**
	 * Frequencies that map to WP-Cron schedule names.
	 */
	const FREQUENCY_SCHEDULES = array(
		'hourly' => 'fair_payment_digest_hourly',
		'weekly' => 'fair_payment_digest_weekly',
	);

	/**
	 * Length in seconds of each frequency's schedule.
	 */
	const FREQUENCY_INTERVALS = array(
		'hourly' => HOUR_IN_SECONDS,
		'weekly' => WEEK_IN_SECONDS,
	);

	/**
	 * Queue storage.
	 *
	 * @var NotificationQueue
	 */
	private $queue;

	/**
	 * Builds a channel for a channel name.
	 *
	 * @var callable
	 */
	private $channel_factory;

	/**
	 * Returns the current Unix timestamp.
	 *
	 * @var callable
	 */
	private $clock;

	/**
	 * Constructor.
	 *
	 * @param NotificationQueue|null $queue           Queue storage; defaults to the database-backed queue.
	 * @param callable|null          $channel_factory Receives a channel name, returns a NotificationChannel or null.
	 * @param callable|null          $clock           Returns the current Unix timestamp; defaults to time().
	 */
	public function __construct( ?NotificationQueue $queue = null, ?callable $channel_factory = null, ?callable $clock = null ) {
		$this->queue           = $queue ?? new NotificationQueue();
		$this->channel_factory = $channel_factory ?? array( NotificationHooks::class, 'make_channel' );
		$this->clock           = $clock ?? 'time';
	}

	/**
	 * Register hooks.
	 *
	 * @return void
	 */
	public function init() {
		// The intervals are registered before anything schedules with them,
		// and scheduling waits for `init`: it runs every plugin's translated
		// `cron_schedules` labels.
		add_filter( 'cron_schedules', array( $this, 'add_cron_schedules' ) );
		add_action( self::CRON_HOOK, array( $this, 'flush_due' ) );
		add_action( self::DAILY_CRON_HOOK, array( $this, 'flush_daily' ) );
		add_action( 'init', array( $this, 'schedule_events' ), 11 );
	}

	/**
	 * Make sure the hourly, weekly and daily-check events exist.
	 *
	 * The events are independent: a missing one is re-created without touching
	 * the others, so a lost schedule recovers on the next request or
	 * server-triggered run. Events of earlier versions are removed: the single
	 * argument-less one that flushed every frequency, and the daily one that
	 * ran 24 hours after whenever it was first scheduled.
	 *
	 * @return bool Whether every event is scheduled. One that could not be is
	 *              tried again on the next request.
	 */
	public function schedule_events() {
		foreach ( array( array(), array( 'daily' ) ) as $old_args ) {
			if ( false !== wp_next_scheduled( self::CRON_HOOK, $old_args ) ) {
				wp_clear_scheduled_hook( self::CRON_HOOK, $old_args );
			}
		}

		// Checks fall on whole five-minute marks, so one lands on 08:00.
		$next_mark = ( intdiv( time(), self::DAILY_INTERVAL ) + 1 ) * self::DAILY_INTERVAL;
		$scheduled = true === Cron::ensure_recurring( self::DAILY_CRON_HOOK, self::DAILY_SCHEDULE, $next_mark );

		foreach ( self::FREQUENCY_SCHEDULES as $frequency => $schedule ) {
			$result    = Cron::ensure_recurring( self::CRON_HOOK, $schedule, time() + self::FREQUENCY_INTERVALS[ $frequency ], array( $frequency ) );
			$scheduled = true === $result && $scheduled;
		}
		return $scheduled;
	}

	/**
	 * Remove every digest event, whatever its frequency argument.
	 *
	 * @return void
	 */
	public static function unschedule() {
		wp_unschedule_hook( self::CRON_HOOK );
		wp_unschedule_hook( self::DAILY_CRON_HOOK );
	}

	/**
	 * Register custom WP-Cron intervals for digest frequencies.
	 *
	 * @param array $schedules Existing schedules.
	 * @return array
	 */
	public function add_cron_schedules( $schedules ) {
		if ( ! isset( $schedules['fair_payment_digest_hourly'] ) ) {
			$schedules['fair_payment_digest_hourly'] = array(
				'interval' => HOUR_IN_SECONDS,
				'display'  => __( 'Every hour (fair-payments digest)', 'fair-payments-connector' ),
			);
		}
		if ( ! isset( $schedules[ self::DAILY_SCHEDULE ] ) ) {
			$schedules[ self::DAILY_SCHEDULE ] = array(
				'interval' => self::DAILY_INTERVAL,
				'display'  => __( 'Every five minutes (daily payment report check)', 'fair-payments-connector' ),
			);
		}
		if ( ! isset( $schedules['fair_payment_digest_weekly'] ) ) {
			$schedules['fair_payment_digest_weekly'] = array(
				'interval' => WEEK_IN_SECONDS,
				'display'  => __( 'Every week (fair-payments digest)', 'fair-payments-connector' ),
			);
		}
		return $schedules;
	}

	/**
	 * Send the queued hourly or weekly digests.
	 *
	 * Rows are grouped by route and claimed atomically before sending, so an
	 * overlapping run cannot include the same sale again. A group is marked sent
	 * only after its channel reports success; otherwise its rows return to
	 * `pending` with the attempt recorded and are retried on the next run. A
	 * claim left in `sending` for over STUCK_MINUTES (a run that died mid-send)
	 * becomes claimable again.
	 *
	 * @param string $frequency Digest frequency. `daily` is accepted for events
	 *                          scheduled by earlier versions and runs the daily check.
	 * @return void
	 */
	public function flush_due( $frequency = '' ) {
		$frequency = (string) $frequency;
		if ( 'daily' === $frequency ) {
			$this->flush_daily();
			return;
		}
		if ( ! isset( self::FREQUENCY_SCHEDULES[ $frequency ] ) ) {
			return;
		}

		$now          = (int) call_user_func( $this->clock );
		$stale_before = gmdate( 'Y-m-d H:i:s', $now - self::STUCK_MINUTES * MINUTE_IN_SECONDS );

		foreach ( $this->queue->due_groups( $frequency, $stale_before ) as $group ) {
			$token = bin2hex( random_bytes( 16 ) );
			$rows  = $this->queue->claim_group( $group, $frequency, $stale_before, $token, gmdate( 'Y-m-d H:i:s', $now ) );

			if ( empty( $rows ) ) {
				// Another run claimed this group first.
				continue;
			}

			$this->deliver( $group, $rows, $token );
		}
	}

	/**
	 * Send every daily report that is due.
	 *
	 * From 08:00 site time that is everything recorded before today: yesterday
	 * as the regular report and older days as catch-up. Earlier in the day only
	 * the older days are due. Today's payments always stay queued.
	 *
	 * A confirmed failure returns the rows to the queue for the next check. A
	 * send whose outcome is unknown is held for an operator, because repeating
	 * it could deliver the report twice.
	 *
	 * @return void
	 */
	public function flush_daily() {
		$now       = (int) call_user_func( $this->clock );
		$abandoned = $this->queue->recover_daily( gmdate( 'Y-m-d H:i:s', $now - self::STUCK_MINUTES * MINUTE_IN_SECONDS ) );
		if ( $abandoned > 0 ) {
			self::log_held( NotificationQueue::ABANDONED_ERROR );
		}

		list( $day_start ) = self::reporting_window( $now );
		$recorded_before   = gmdate( 'Y-m-d H:i:s', self::daily_cutoff( $now )->getTimestamp() );

		foreach ( $this->queue->due_daily_groups( $recorded_before ) as $group ) {
			$token = bin2hex( random_bytes( 16 ) );
			$rows  = $this->queue->claim_daily_group( $group, $recorded_before, $token, $this->gmt_now() );

			if ( ! empty( $rows ) ) {
				$this->deliver_daily( $group, $rows, $token, $day_start );
			}
		}

		foreach ( $this->queue->due_parts() as $part ) {
			$this->deliver_part( $part );
		}
		$this->queue->settle_split_reports( $this->gmt_now() );
	}

	/**
	 * The previous calendar day in the site timezone, relative to $now.
	 *
	 * Midnights are found on the site's wall clock, so a day that gains or
	 * loses an hour to a daylight saving change keeps its real length.
	 *
	 * @param int $now Unix timestamp of the run.
	 * @return \DateTimeImmutable[] Yesterday's midnight (inclusive) and today's (exclusive).
	 */
	public static function reporting_window( int $now ): array {
		$today = ( new \DateTimeImmutable( '@' . $now ) )->setTimezone( wp_timezone() )->setTime( 0, 0 );

		return array( $today->modify( '-1 day' ), $today );
	}

	/**
	 * The moment before which recorded payments are due for a daily report.
	 *
	 * 08:00 is found on each day's own wall clock, so daylight saving changes
	 * do not move it.
	 *
	 * @param int $now Unix timestamp of the run.
	 * @return \DateTimeImmutable Today's site-local midnight from 08:00 on, yesterday's before that.
	 */
	public static function daily_cutoff( int $now ): \DateTimeImmutable {
		list( $yesterday, $today ) = self::reporting_window( $now );

		return $now >= $today->setTime( self::DAILY_HOUR, 0 )->getTimestamp() ? $today : $yesterday;
	}

	/**
	 * Current time in the queue's format.
	 *
	 * @return string GMT datetime.
	 */
	private function gmt_now(): string {
		return gmdate( 'Y-m-d H:i:s', (int) call_user_func( $this->clock ) );
	}

	/**
	 * Tell operators that a report is waiting for their decision.
	 *
	 * @param string $reason Non-sensitive description.
	 * @return void
	 */
	private static function log_held( string $reason ) {
		// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- a held report is not sent until an operator acts.
		error_log( 'Fair Payments Connector: a daily payment report is on hold. ' . $reason . ' Review it with `wp fair-payments-connector reports list`.' );
	}

	/**
	 * Build and send one claimed daily group, and record the outcome.
	 *
	 * A report that needs several messages is stored first; its parts are sent
	 * by the same run, after every group.
	 *
	 * @param object             $group     Group with channel and destination.
	 * @param object[]           $rows      Claimed queue rows.
	 * @param string             $token     Claim token.
	 * @param \DateTimeImmutable $day_start Start of the regular reporting day.
	 * @return void
	 */
	private function deliver_daily( $group, array $rows, string $token, \DateTimeImmutable $day_start ) {
		$channel = call_user_func( $this->channel_factory, (string) $group->channel );

		if ( null === $channel ) {
			$this->queue->release( $token, 'Unknown notification channel.' );
			return;
		}

		try {
			$report = ( new DigestBuilder() )->build_report( $rows, $day_start, $channel->max_length() );
		} catch ( \Throwable $e ) {
			$this->queue->release( $token, 'Building the report raised ' . get_class( $e ) . '.' );
			return;
		}

		if ( count( $report['messages'] ) > 1 ) {
			if ( ! $this->queue->split( $token, $group, $report['messages'], $this->gmt_now() ) ) {
				$this->queue->release( $token, 'The split report could not be stored.' );
			}
			return;
		}

		if ( ! $this->queue->begin_sending( $token, $this->gmt_now() ) ) {
			return;
		}

		list( $outcome, $error ) = self::attempt( $channel, (string) $group->destination, $report['messages'][0], $report['catch_up'] );

		if ( NotificationChannel::ACCEPTED === $outcome ) {
			$this->queue->mark_sent( $token, $this->gmt_now() );
		} elseif ( NotificationChannel::FAILED === $outcome ) {
			$this->queue->release( $token, $error );
		} else {
			$this->queue->hold( $token, $error );
			self::log_held( $error );
		}
	}

	/**
	 * Send one message of a split report and record its outcome.
	 *
	 * @param object $part Part row.
	 * @return void
	 */
	private function deliver_part( $part ) {
		$channel = call_user_func( $this->channel_factory, (string) $part->channel );
		$id      = (int) $part->id;

		if ( null === $channel || ! $this->queue->claim_part( $id, $this->gmt_now() ) ) {
			return;
		}

		list( $outcome, $error ) = self::attempt( $channel, (string) $part->destination, (string) $part->body, '' );

		if ( NotificationChannel::ACCEPTED === $outcome ) {
			$this->queue->finish_part( $id, NotificationQueue::STATUS_SENT, '', $this->gmt_now() );
		} elseif ( NotificationChannel::FAILED === $outcome ) {
			$this->queue->finish_part( $id, NotificationQueue::STATUS_PENDING, $error, $this->gmt_now() );
		} else {
			$this->queue->finish_part( $id, NotificationQueue::STATUS_HELD, $error, $this->gmt_now() );
			self::log_held( $error );
		}
	}

	/**
	 * Hand one message to a channel.
	 *
	 * An exception says nothing about whether the message went out, so it
	 * counts as uncertain.
	 *
	 * @param NotificationChannel $channel     Channel.
	 * @param string              $destination Destination.
	 * @param string              $text        Message.
	 * @param string              $catch_up    Dates a catch-up report covers, or ''.
	 * @return string[] Outcome and a description without message content or recipients.
	 */
	private static function attempt( $channel, string $destination, string $text, string $catch_up ): array {
		try {
			$outcome = $channel->deliver_report( $destination, $text, $catch_up );
		} catch ( \Throwable $e ) {
			return array( NotificationChannel::UNCERTAIN, 'Send raised ' . get_class( $e ) . '; delivery is unknown.' );
		}

		return array(
			$outcome,
			NotificationChannel::FAILED === $outcome ? 'Channel reported a failed send.' : 'The provider did not confirm delivery.',
		);
	}

	/**
	 * Send one claimed hourly or weekly group and record the outcome.
	 *
	 * Uses the channel and destination captured when the sales were queued, and
	 * keeps message bodies and recipients out of the stored failure text.
	 *
	 * @param object   $group Group with channel and destination.
	 * @param object[] $rows  Claimed queue rows.
	 * @param string   $token Claim token.
	 * @return void
	 */
	private function deliver( $group, array $rows, string $token ) {
		$channel = call_user_func( $this->channel_factory, (string) $group->channel );

		if ( null === $channel ) {
			$this->queue->release( $token, 'Unknown notification channel.' );
			return;
		}

		$error = 'Channel reported a failed send.';

		try {
			$sent = $channel->send( (string) $group->destination, ( new DigestBuilder() )->build( $rows ) );
		} catch ( \Throwable $e ) {
			$sent  = false;
			$error = 'Send raised ' . get_class( $e ) . '.';
		}

		if ( true === $sent ) {
			$this->queue->mark_sent( $token, $this->gmt_now() );
			return;
		}

		$this->queue->release( $token, $error );
	}
}
