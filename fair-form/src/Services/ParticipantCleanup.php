<?php
/**
 * Participant cleanup of form submissions.
 *
 * @package FairForm
 */

namespace FairForm\Services;

use FairEventsShared\Participants\LinkCleanup;
use FairEventsShared\Participants\LinkedRecords;
use FairForm\Database\QuestionnaireSubmissionRepository;

defined( 'WPINC' ) || die;

/**
 * Handles a deleted or anonymized participant's submissions (#2943).
 *
 * Deleting a profile detaches its submissions, which stay with their
 * answers and are deleted individually. Anonymizing it, or deleting it with
 * its responses, erases them. Both select by participant ID only.
 */
class ParticipantCleanup {

	/**
	 * Cleanup handler, see FairEventsShared\Participants\LinkCleanup.
	 *
	 * @param int    $participant_id Participant ID.
	 * @param string $action         Requested action.
	 * @param int    $limit          Most submissions to detach in this call.
	 * @return array Acknowledgment.
	 */
	public static function handle( $participant_id, $action, $limit ) {
		if ( ! LinkCleanup::erases_responses( $action ) ) {
			return LinkCleanup::clear( LinkedRecords::FORM, $participant_id, $action, $limit );
		}

		$erased = ( new QuestionnaireSubmissionRepository() )->delete_by_participant( $participant_id )
			&& LinkedRecords::NONE === LinkedRecords::look_up( LinkedRecords::FORM, $participant_id );

		return LinkCleanup::acknowledge( $participant_id, $action, $erased ? LinkCleanup::COMPLETE : LinkCleanup::FAILED );
	}
}
