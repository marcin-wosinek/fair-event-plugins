<?php
/**
 * Fair Audience entry point that always fails, quoting its arguments.
 *
 * @package FairForm
 */

namespace FairAudience\Services;

/**
 * Fair Audience entry point that always fails, quoting its arguments.
 */
class FormSubmissions {

	/**
	 * Fail.
	 *
	 * @param string $email Typed email address.
	 * @throws \RuntimeException Always.
	 */
	public static function participant_id( $email ) {
		throw new \RuntimeException( 'Duplicate entry ' . $email ); // phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- never output.
	}

	/**
	 * Fail.
	 *
	 * @throws \RuntimeException Always.
	 */
	public static function stored() {
		throw new \RuntimeException( 'ana@example.test' );
	}
}
