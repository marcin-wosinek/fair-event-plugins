<?php
/**
 * Participant Anonymization Service
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Models\EmailConsentLog;
use FairAudience\Models\Participant;
use FairAudience\Database\LegacyPollRecords;
use FairAudience\Database\ParticipantCategoryRepository;
use FairAudience\Database\ParticipantFeedRepository;
use FairAudienceExperimental\Database\GroupParticipantRepository;

defined( 'WPINC' ) || die;

/**
 * Handles anonymization of participant data (GDPR data deletion).
 */
class ParticipantAnonymizationService {

	/**
	 * Anonymize a participant's personal data and clean up related records.
	 *
	 * Fair Form erases the linked responses first: if that fails, the profile
	 * stays as it was and the person can ask again. A failure can leave some
	 * responses already erased. Repeating the call is safe, also for a profile
	 * that was anonymized before.
	 *
	 * The consent history goes with the profile, and so do entries still to
	 * be written: a later retry has nothing left to restore.
	 *
	 * @param Participant $participant Participant to anonymize.
	 * @return bool Success.
	 */
	public static function anonymize( Participant $participant ) {
		if ( ! $participant->id ) {
			return false;
		}

		$id = $participant->id;

		if ( class_exists( '\FairForm\Database\QuestionnaireSubmissionRepository' )
			&& ! ( new \FairForm\Database\QuestionnaireSubmissionRepository() )->delete_by_participant( $id )
		) {
			return false;
		}

		// Together, so a confirmation link cannot be used in between.
		$requests = new MailingRequests();
		$cleared  = $requests->locked(
			(int) $id,
			static function () use ( $requests, $participant, $id ) {
				$cleared = $requests->transaction(
					static function () use ( $requests, $participant, $id ) {
						return $participant->anonymize()
							&& EmailConsentLog::delete_by_participant( (int) $id )
							&& $requests->forget( (int) $id );
					}
				);
				return $cleared ? 'cleared' : 'failed';
			}
		);
		if ( 'cleared' !== $cleared ) {
			return false;
		}

		MailingRequests::forget_waiting_categories( (int) $id );
		( new ParticipantCategoryRepository() )->delete_by_participant( $id );
		( new ParticipantFeedRepository() )->delete_by_participant( $id );
		LegacyPollRecords::delete_by_participant( $id );
		if ( class_exists( GroupParticipantRepository::class ) ) {
			( new GroupParticipantRepository() )->delete_by_participant( $id );
		}
		if ( class_exists( '\\FairEvents\\Models\\EventSignup' )
			&& method_exists( '\\FairEvents\\Models\\EventSignup', 'anonymize_by_participant_id' )
		) {
			\FairEvents\Models\EventSignup::anonymize_by_participant_id( (int) $id );
		}

		return true;
	}
}
