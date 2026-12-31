<?php
/**
 * Audience Respondents
 *
 * @package FairForm
 */

namespace FairForm\Services;

defined( 'WPINC' ) || die;

/**
 * Passes a submission's respondent on to Fair Audience, which owns profiles,
 * mailing requests and the respondent's confirmation email.
 *
 * A submission must never be lost over it: when Fair Audience is inactive, too
 * old to have the methods called here, or failing, these methods do nothing.
 */
class AudienceRespondents {

	/**
	 * Fair Audience's entry point for submissions.
	 */
	const FORM_SUBMISSIONS = '\FairAudience\Services\FormSubmissions';

	/**
	 * The participant a submission belongs to.
	 *
	 * @param string|null $email Email the respondent typed, if any.
	 * @return int|null Participant ID, or null when there is none.
	 */
	public static function participant_id( $email ) {
		if ( null === $email || '' === $email ) {
			return null;
		}

		$participant_id = (int) self::call( 'participant_id', array( $email ) );

		return $participant_id > 0 ? $participant_id : null;
	}

	/**
	 * Tell Fair Audience that a participant's submission was stored.
	 *
	 * @param int   $participant_id    Participant ID from {@see self::participant_id()}.
	 * @param array $answers           Stored answers.
	 * @param int   $post_id           Page the form is on, or 0.
	 * @param bool  $asked_for_mailing Whether the respondent ticked the mailing checkbox.
	 * @param int[] $category_ids      Mailing categories they chose.
	 * @return void
	 */
	public static function submission_stored( int $participant_id, array $answers, int $post_id, bool $asked_for_mailing, array $category_ids ): void {
		self::call( 'stored', array( $participant_id, $answers, $post_id, $asked_for_mailing, $category_ids ) );
	}

	/**
	 * Call Fair Audience, if it has the method.
	 *
	 * @param string $method Method name.
	 * @param array  $args   Arguments.
	 * @return mixed Its result, or null when it is missing or failed.
	 */
	private static function call( string $method, array $args ) {
		if ( ! class_exists( self::FORM_SUBMISSIONS ) || ! method_exists( self::FORM_SUBMISSIONS, $method ) ) {
			return null;
		}

		try {
			return call_user_func_array( array( self::FORM_SUBMISSIONS, $method ), $args );
		} catch ( \Throwable $error ) {
			// The message may quote the respondent's details, so only the
			// place is logged.
			// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- a failure here is otherwise invisible.
			error_log( sprintf( 'fair-form: Fair Audience failed in %s(): %s at %s:%d', $method, get_class( $error ), basename( $error->getFile() ), $error->getLine() ) );

			return null;
		}
	}
}
