<?php
/**
 * Participant Anonymization Service
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Models\Participant;
use FairAudience\Database\EmailConfirmationTokenRepository;
use FairAudience\Database\ParticipantCategoryRepository;
use FairAudience\Database\ParticipantFeedRepository;
use FairAudienceExperimental\Database\PollAccessKeyRepository;
use FairAudienceExperimental\Database\PollResponseRepository;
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

		if ( ! $participant->anonymize() ) {
			return false;
		}

		( new EmailConfirmationTokenRepository() )->delete_by_participant_id( $id );
		( new ParticipantCategoryRepository() )->delete_by_participant( $id );
		( new ParticipantFeedRepository() )->delete_by_participant( $id );
		if ( class_exists( PollAccessKeyRepository::class ) ) {
			( new PollAccessKeyRepository() )->delete_by_participant( $id );
			( new PollResponseRepository() )->delete_all_by_participant( $id );
		}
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
