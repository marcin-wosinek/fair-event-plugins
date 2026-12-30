<?php
/**
 * Fair Audience entry point that records its calls.
 *
 * @package FairForm
 */

namespace FairAudience\Services;

/**
 * Fair Audience entry point that records its calls.
 */
class FormSubmissions {

	/**
	 * Record the call.
	 *
	 * @param string $email Typed email address.
	 * @return int 7, or 0 for the address that can't be stored.
	 */
	public static function participant_id( string $email ): int {
		$GLOBALS['_fair_test_form_submissions'][] = func_get_args();

		return 'unstorable@example.test' === $email ? 0 : 7;
	}

	/**
	 * Record the call.
	 *
	 * @param mixed ...$args Arguments.
	 * @return void
	 */
	public static function stored( ...$args ): void {
		$GLOBALS['_fair_test_form_submissions'][] = $args;
	}
}
