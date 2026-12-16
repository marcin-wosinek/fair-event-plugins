<?php
/**
 * WordPress script-registration stubs that record translation paths.
 *
 * @package FairFinance
 */

if ( ! function_exists( 'wp_enqueue_script' ) ) {
	/**
	 * Stub of WordPress wp_enqueue_script(), with core's signature.
	 *
	 * @param string           $handle Script handle.
	 * @param string           $src    Script URL.
	 * @param string[]         $deps   Dependencies.
	 * @param string|bool|null $ver    Version.
	 * @param array|bool       $args   Loading strategy or in-footer flag.
	 * @return void
	 */
	function wp_enqueue_script( $handle, $src = '', $deps = array(), $ver = false, $args = array() ) {} // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed,Generic.CodeAnalysis.UnusedFunctionParameter.Found
}

if ( ! function_exists( 'wp_enqueue_style' ) ) {
	/**
	 * Stub of WordPress wp_enqueue_style(), with core's signature.
	 *
	 * @param string           $handle Style handle.
	 * @param string           $src    Stylesheet URL.
	 * @param string[]         $deps   Dependencies.
	 * @param string|bool|null $ver    Version.
	 * @param string           $media  Media.
	 * @return void
	 */
	function wp_enqueue_style( $handle, $src = '', $deps = array(), $ver = false, $media = 'all' ) {} // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed,Generic.CodeAnalysis.UnusedFunctionParameter.Found
}

if ( ! function_exists( 'wp_localize_script' ) ) {
	/**
	 * Stub of WordPress wp_localize_script(), with core's signature.
	 *
	 * @param string $handle      Script handle.
	 * @param string $object_name JavaScript variable name.
	 * @param array  $l10n        Data.
	 * @return bool
	 */
	function wp_localize_script( $handle, $object_name, $l10n ) { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed,Generic.CodeAnalysis.UnusedFunctionParameter.Found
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
