<?php
/**
 * WordPress script-registration stubs that record translation paths.
 *
 * @package FairFinance
 */

if ( ! function_exists( 'wp_enqueue_script' ) ) {
	/**
	 * Stub of WordPress wp_enqueue_script().
	 *
	 * @return void
	 */
	function wp_enqueue_script() {}
}

if ( ! function_exists( 'wp_enqueue_style' ) ) {
	/**
	 * Stub of WordPress wp_enqueue_style().
	 *
	 * @return void
	 */
	function wp_enqueue_style() {}
}

if ( ! function_exists( 'wp_localize_script' ) ) {
	/**
	 * Stub of WordPress wp_localize_script().
	 *
	 * @return bool
	 */
	function wp_localize_script() {
		return true;
	}
}

if ( ! function_exists( 'wp_set_script_translations' ) ) {
	/**
	 * Stub of WordPress wp_set_script_translations() recording each call into
	 * $GLOBALS['_fair_test_script_translations'].
	 *
	 * @param string      $handle Script handle.
	 * @param string      $domain Text domain.
	 * @param string|null $path   Translation directory, or null for language packs.
	 * @return bool
	 */
	function wp_set_script_translations( $handle, $domain = 'default', $path = null ) {
		$GLOBALS['_fair_test_script_translations'][] = array( $handle, $domain, $path );
		return true;
	}
}
