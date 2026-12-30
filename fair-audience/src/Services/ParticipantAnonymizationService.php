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
use FairEventsShared\Participants\LinkCleanup;
use FairAudienceExperimental\Database\GroupParticipantRepository;

defined( 'WPINC' ) || die;

/**
 * Handles anonymization of participant data (GDPR data deletion).
 */
class ParticipantAnonymizationService {

	/**
	 * Anonymize a participant's personal data and clean up related records.
	 *
	 * While Fair Form is active it erases the linked responses first: if that
	 * fails, the profile stays as it was and the person can ask again. A
	 * failure can leave some responses already erased. Repeating the call is
	 * safe, also for a profile that was anonymized before.
	 *
	 * The consent history goes with the profile, and so do entries still to
	 * be written: a later retry has nothing left to restore.
	 *
	 * @param Participant $participant Participant to anonymize.
	 * @return bool Whether the profile is anonymized. Records of plugins that
	 *              could not follow now stay queued, see ParticipantCleanup.
	 */
	public static function anonymize( Participant $participant ) {
		return self::remove( $participant )['done'];
	}

	/**
	 * Anonymize a participant, and say what is still pending.
	 *
	 * @param Participant $participant      Participant to anonymize.
	 * @param bool        $keep_consent_log Whether the consent history stays, for a person an earlier
	 *                                      version anonymized: they were told it would be kept (#2942).
	 * @return array{done: bool, pending: string[]} See ParticipantCleanup::remove().
	 */
	public static function remove( Participant $participant, bool $keep_consent_log = false ): array {
		$id     = (int) $participant->id;
		$result = ( new ParticipantCleanup() )->remove(
			$participant,
			LinkCleanup::ANONYMIZE,
			static function () use ( $participant, $id, $keep_consent_log ) {
				// Together, so a confirmation link cannot be used in between.
				$requests = new MailingRequests();
				return 'cleared' === $requests->locked(
					$id,
					static function () use ( $requests, $participant, $id, $keep_consent_log ) {
						$cleared = $requests->transaction(
							static function () use ( $requests, $participant, $id, $keep_consent_log ) {
								return $participant->anonymize()
									&& ( $keep_consent_log || EmailConsentLog::delete_by_participant( $id ) )
									&& $requests->forget( $id );
							}
						);
						return $cleared ? 'cleared' : 'failed';
					}
				);
			}
		);
		if ( ! $result['done'] ) {
			return $result;
		}

		MailingRequests::forget_waiting_categories( (int) $id );
		( new ParticipantCategoryRepository() )->delete_by_participant( $id );
		( new ParticipantFeedRepository() )->delete_by_participant( $id );
		LegacyPollRecords::delete_by_participant( $id );
		if ( class_exists( GroupParticipantRepository::class ) ) {
			( new GroupParticipantRepository() )->delete_by_participant( $id );
		}

		return $result;
	}
}
