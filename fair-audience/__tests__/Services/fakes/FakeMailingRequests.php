<?php
/**
 * Mailing requests kept in memory.
 *
 * @package FairAudience
 */

namespace FairAudience\Tests\Services\Fakes;

use FairAudience\Models\MailingRequest;

/**
 * Stands in for the MailingRequests service, without a database.
 */
class FakeMailingRequests {

	/**
	 * Requests by participant ID.
	 *
	 * @var MailingRequest[]
	 */
	private $requests = array();

	/**
	 * Whether another change holds the participant's lock.
	 *
	 * @var bool
	 */
	public $busy = false;

	/**
	 * Logged permission changes.
	 *
	 * @var array[]
	 */
	public $logged = array();

	/**
	 * Permission changes: participant ID, profile and source.
	 *
	 * @var array[]
	 */
	public $changes = array();

	/**
	 * Start a request.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $revision       Revision.
	 * @param array  $preferences    Waiting choices.
	 */
	public function start( int $participant_id, string $revision, array $preferences = array() ) {
		$this->requests[ $participant_id ] = new MailingRequest( compact( 'participant_id', 'revision', 'preferences' ) );
	}

	/**
	 * Run a change unless the participant is busy.
	 *
	 * @param int      $participant_id Participant ID.
	 * @param callable $change         Change.
	 * @return mixed
	 */
	public function locked( int $participant_id, callable $change ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundBeforeLastUsed -- same signature as the service.
		return $this->busy ? false : $change();
	}

	/**
	 * A pending request.
	 *
	 * @param int $participant_id Participant ID.
	 * @return MailingRequest|null
	 */
	public function pending( int $participant_id ) {
		return $this->requests[ $participant_id ] ?? null;
	}

	/**
	 * Cancel a request.
	 *
	 * @param int $participant_id Participant ID.
	 * @return bool
	 */
	public function cancel( int $participant_id ) {
		unset( $this->requests[ $participant_id ] );
		return true;
	}

	/**
	 * Save a permission change and cancel the request.
	 *
	 * @param int      $participant_id Participant ID.
	 * @param string   $profile        New profile.
	 * @param string   $source         Source.
	 * @param callable $save           Saves the participant.
	 * @return bool
	 */
	public function change_permission( int $participant_id, string $profile, string $source, callable $save ) {
		if ( ! $save() ) {
			return false;
		}
		$this->changes[] = array( $participant_id, $profile, $source );
		return $this->cancel( $participant_id );
	}

	/**
	 * Remember a logged change.
	 *
	 * @param mixed ...$entry Log entry.
	 */
	public function log( ...$entry ) {
		$this->logged[] = $entry;
	}
}
