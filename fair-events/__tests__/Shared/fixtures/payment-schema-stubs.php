<?php
/**
 * WordPress stubs for the shared payment schema tests.
 *
 * @package FairEvents
 */

if ( ! function_exists( 'wp_generate_password' ) ) {
	/**
	 * Stub of WordPress wp_generate_password(): distinct predictable tokens.
	 *
	 * @param int $length Length.
	 * @return string
	 */
	function wp_generate_password( $length = 12 ) {
		static $counter = 0;
		++$counter;
		return str_pad( 'token' . $counter, $length, 'x' );
	}
}
