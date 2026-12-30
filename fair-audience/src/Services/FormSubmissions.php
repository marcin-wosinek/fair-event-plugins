<?php
/**
 * Form Submissions
 *
 * @package FairAudience
 */

namespace FairAudience\Services;

use FairAudience\Database\ParticipantRepository;

defined( 'WPINC' ) || die;

/**
 * What Fair Form asks of Fair Audience for a submission (#2951). Fair Form's
 * submission route calls no other class of this plugin, and calls these
 * methods by name: keep their signatures, because the plugins update
 * independently.
 */
class FormSubmissions {

	/**
	 * The participant a submission belongs to, found or created by the typed
	 * email. The address is unverified, so a known profile is not changed.
	 *
	 * @param string $email Typed email address.
	 * @return int Participant ID, or 0 when there is none.
	 */
	public static function participant_id( string $email ): int {
		$participant = ( new ParticipantProfiles() )->find_or_create( $email );

		return $participant ? (int) $participant->id : 0;
	}

	/**
	 * A participant's submission was stored: start the mailing request they
	 * made with it, if any, and confirm the submission by email.
	 *
	 * @param int   $participant_id    Participant ID from {@see self::participant_id()}.
	 * @param array $answers           Stored answers.
	 * @param int   $post_id           Page the form is on, or 0.
	 * @param bool  $asked_for_mailing Whether the respondent ticked the mailing checkbox.
	 * @param int[] $category_ids      Mailing categories they chose.
	 * @return void
	 */
	public static function stored( int $participant_id, array $answers, int $post_id, bool $asked_for_mailing, array $category_ids = array() ): void {
		$participant = ( new ParticipantRepository() )->get_by_id( $participant_id );
		if ( ! $participant ) {
			return;
		}

		if ( $asked_for_mailing ) {
			( new MailingRequests() )->ask( $participant, MailingRequests::SOURCE_FAIR_FORM, array(), array_map( 'intval', $category_ids ) );
		}

		EmailService::defer( 'send_form_confirmation', array( $participant, $answers, $post_id ) );
	}
}
