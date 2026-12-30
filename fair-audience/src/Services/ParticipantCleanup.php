<?php
/**
 * Participant Cleanup
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Core\Cron;
use FairAudience\Database\ParticipantCleanupRepository;
use FairAudience\Models\Participant;
use FairEventsShared\Participants\LinkCleanup;
use FairEventsShared\Participants\LinkedRecords;
use FairEventsShared\Participants\LinkRepair;

defined( 'WPINC' ) || die;

/**
 * Deletes or anonymizes a profile together with what other plugins store
 * about it (#2943).
 *
 * Every way of removing a person goes through remove(). It queues the work
 * of each plugin before the profile changes, changes the profile, and asks
 * the active plugins to clean up their own records. What isn't confirmed
 * stays queued: WP-Cron tries it again, also after a plugin returns, and an
 * organizer can retry it. This class never writes another plugin's tables;
 * for a plugin that isn't running it only looks whether anything is stored.
 */
class ParticipantCleanup {

	const CRON_HOOK = 'fair_audience_participant_cleanup';

	/**
	 * Option that changes with every activation of this plugin, so owners
	 * look again for profiles deleted while they couldn't be told.
	 */
	const EPOCH_OPTION = 'fair_audience_participant_cleanup_epoch';

	/**
	 * Most rows a plugin changes per call.
	 */
	const HANDLER_LIMIT = 500;

	/**
	 * Queued rows tried per run.
	 */
	const BATCH_SIZE = 50;

	/**
	 * Calls to one plugin while someone waits for the result.
	 */
	const IMMEDIATE_CALLS = 5;

	/**
	 * Seconds to wait for another deletion or repair batch to finish.
	 */
	const LOCK_TIMEOUT = 15;

	/**
	 * Queue.
	 *
	 * @var ParticipantCleanupRepository
	 */
	private $queue;

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->queue = new ParticipantCleanupRepository();
	}

	/**
	 * Register the retry schedule.
	 *
	 * @return void
	 */
	public static function init() {
		Cron::register_interval();
		add_action( self::CRON_HOOK, array( static::class, 'run_scheduled' ) );
		add_action(
			'init',
			static function () {
				Cron::ensure_recurring( ParticipantCleanup::CRON_HOOK, Cron::EVERY_FIVE_MINUTES, time() + MINUTE_IN_SECONDS );
			},
			11
		);
	}

	/**
	 * Scheduled run: retry queued work first, so a pending erasure still
	 * finds its records, then let owners repair older links.
	 *
	 * @return void
	 */
	public static function run_scheduled() {
		$cleanup = new self();
		$cleanup->process( self::BATCH_SIZE );
		$cleanup->repair_links();
	}

	/**
	 * Delete or anonymize a participant everywhere.
	 *
	 * Form responses that are to be erased go first while Fair Form is
	 * active: if that fails, the profile stays and the call can be repeated.
	 *
	 * @param Participant $participant    Participant.
	 * @param string      $action         LinkCleanup action.
	 * @param callable    $change_profile Changes the profile; returns success.
	 * @return array{done: bool, pending: string[]} Whether the profile was
	 *         changed, and the plugins whose records still wait.
	 */
	public function remove( Participant $participant, string $action, callable $change_profile ): array {
		$failed         = array(
			'done'    => false,
			'pending' => array(),
		);
		$participant_id = (int) $participant->id;

		if ( $participant_id <= 0 || ! ParticipantCleanupRepository::install() || ! LinkCleanup::acquire_lock( self::LOCK_TIMEOUT ) ) {
			return $failed;
		}

		try {
			$this->recover_interrupted();

			if ( ! $this->queue->prepare( $participant_id, $action, array_keys( LinkedRecords::all() ) )
				|| ( LinkCleanup::erases_responses( $action ) && ! $this->erase_responses( $participant_id, $action ) )
				|| ! $change_profile()
			) {
				// Only when the profile really stayed: a write can take
				// effect and still be reported as failed.
				$this->settle( $participant_id, $action );
				return $failed;
			}

			$this->queue->release( $participant_id, $action );
		} finally {
			LinkCleanup::release_lock();
		}

		$pending = array();
		foreach ( $this->queue->due( count( LinkedRecords::all() ), $participant_id ) as $job ) {
			if ( ! $this->run_job( $job, self::IMMEDIATE_CALLS ) ) {
				$pending[] = (string) $job->plugin;
			}
		}

		return array(
			'done'    => true,
			'pending' => $pending,
		);
	}

	/**
	 * Try queued work again.
	 *
	 * @param int      $limit          Most rows to try.
	 * @param int|null $participant_id Only this participant's.
	 * @return int Rows completed.
	 */
	public function process( int $limit, ?int $participant_id = null ): int {
		if ( ! ParticipantCleanupRepository::install() ) {
			return 0;
		}

		if ( LinkCleanup::acquire_lock( 0 ) ) {
			try {
				$this->recover_interrupted();
			} finally {
				LinkCleanup::release_lock();
			}
		}

		$completed = 0;
		foreach ( $this->queue->due( $limit, $participant_id ) as $job ) {
			$completed += $this->run_job( $job, 1 ) ? 1 : 0;
		}
		return $completed;
	}

	/**
	 * Ask the active owners to repair links left from before the queue
	 * existed or while they weren't running.
	 *
	 * @return void
	 */
	public function repair_links(): void {
		global $wpdb;

		$pending = $this->queue->participants_by_plugin( array_keys( LinkedRecords::all() ) );
		if ( null === $pending ) {
			return;
		}

		/**
		 * Fires when active owners should repair a batch of participant
		 * links, see FairEventsShared\Participants\LinkRepair.
		 *
		 * @param array $context Participants table, activation epoch and pending work.
		 */
		do_action(
			LinkRepair::RUN_ACTION,
			array(
				'participants_table' => $wpdb->prefix . 'fair_audience_participants',
				'epoch'              => (string) get_option( self::EPOCH_OPTION, '' ),
				'pending'            => $pending,
			)
		);
	}

	/**
	 * Handlers of the active owners, see LinkCleanup::HANDLERS_FILTER.
	 *
	 * @return array<string, callable>
	 */
	public static function handlers(): array {
		$handlers = apply_filters( LinkCleanup::HANDLERS_FILTER, array() );

		return is_array( $handlers ) ? array_filter( $handlers, 'is_callable' ) : array();
	}

	/**
	 * Whether a participant's profile is gone or anonymized.
	 *
	 * @param int $participant_id Participant ID.
	 * @return string|null 'missing', 'anonymized' or 'active'; null when it can't be read.
	 */
	public static function profile_state( int $participant_id ): ?string {
		global $wpdb;

		// phpcs:disable WordPress.DB.DirectDatabaseQuery -- the decision needs the stored profile.
		$wpdb->last_error = '';
		$row              = $wpdb->get_row( $wpdb->prepare( 'SELECT id, anonymized_at FROM %i WHERE id = %d', $wpdb->prefix . 'fair_audience_participants', $participant_id ) );
		// phpcs:enable WordPress.DB.DirectDatabaseQuery
		if ( '' !== (string) $wpdb->last_error ) {
			return null;
		}
		if ( ! $row ) {
			return 'missing';
		}
		return empty( $row->anonymized_at ) ? 'active' : 'anonymized';
	}

	/**
	 * Erase form responses before the profile changes. Without an active
	 * Fair Form the erasure stays queued instead.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $action         Action.
	 * @return bool
	 */
	private function erase_responses( int $participant_id, string $action ): bool {
		$handlers = self::handlers();
		if ( ! isset( $handlers[ LinkedRecords::FORM ] ) ) {
			return true;
		}

		return LinkCleanup::COMPLETE === $this->ask( $handlers[ LinkedRecords::FORM ], $participant_id, $action, self::IMMEDIATE_CALLS );
	}

	/**
	 * Finish preparations a stopped request left behind. Call it while
	 * holding the cleanup lock: nothing else can be preparing then.
	 *
	 * @return void
	 */
	private function recover_interrupted(): void {
		foreach ( $this->queue->interrupted() as $row ) {
			$this->settle( (int) $row->participant_id, (string) $row->action );
		}
	}

	/**
	 * Release or discard prepared work by what the profile looks like now.
	 * A profile that can't be read leaves the work prepared.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $action         Prepared action.
	 * @return void
	 */
	private function settle( int $participant_id, string $action ): void {
		$state = self::profile_state( $participant_id );
		if ( 'missing' === $state || ( 'anonymized' === $state && LinkCleanup::ANONYMIZE === $action ) ) {
			$this->queue->release( $participant_id, $action );
		} elseif ( null !== $state ) {
			$this->queue->discard( $participant_id );
		}
	}

	/**
	 * Try one queued row.
	 *
	 * @param object $job   Queue row.
	 * @param int    $calls Most calls to the plugin.
	 * @return bool Whether it is complete.
	 */
	private function run_job( $job, int $calls ): bool {
		$participant_id = (int) $job->participant_id;
		$owner          = (string) $job->plugin;
		$action         = (string) $job->action;

		// Never clean up after a profile that is in use, such as one brought
		// back by restoring a backup.
		if ( ! in_array( self::profile_state( $participant_id ), array( 'missing', 'anonymized' ), true ) ) {
			$this->queue->attempted( (int) $job->id, ParticipantCleanupRepository::FAILED );
			return false;
		}

		$handlers = self::handlers();
		if ( isset( $handlers[ $owner ] ) ) {
			$result = $this->ask( $handlers[ $owner ], $participant_id, $action, $calls );
			$status = LinkCleanup::PARTIAL === $result ? ParticipantCleanupRepository::PENDING : ParticipantCleanupRepository::FAILED;
		} else {
			$result = LinkedRecords::NONE === LinkedRecords::look_up( $owner, $participant_id ) ? LinkCleanup::COMPLETE : '';
			$status = ParticipantCleanupRepository::WAITING;
		}

		if ( LinkCleanup::COMPLETE === $result ) {
			$this->queue->complete( (int) $job->id, $action );
			return true;
		}

		$this->queue->attempted( (int) $job->id, $status );
		return false;
	}

	/**
	 * Ask a plugin to clean up, and accept only its explicit answer.
	 *
	 * @param callable $handler        Handler.
	 * @param int      $participant_id Participant ID.
	 * @param string   $action         Action.
	 * @param int      $calls          Most calls while it reports progress.
	 * @return string LinkCleanup status.
	 */
	private function ask( callable $handler, int $participant_id, string $action, int $calls ): string {
		do {
			try {
				$answer = $handler( $participant_id, $action, self::HANDLER_LIMIT );
			} catch ( \Throwable $e ) {
				return LinkCleanup::FAILED;
			}

			$status = is_array( $answer )
				&& ( $answer['participant_id'] ?? null ) === $participant_id
				&& ( $answer['action'] ?? null ) === $action
				? ( $answer['status'] ?? '' )
				: '';
			--$calls;
		} while ( LinkCleanup::PARTIAL === $status && $calls > 0 );

		return in_array( $status, array( LinkCleanup::COMPLETE, LinkCleanup::PARTIAL ), true ) ? $status : LinkCleanup::FAILED;
	}
}
