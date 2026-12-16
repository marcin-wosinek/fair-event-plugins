<?php
/**
 * WordPress block-registration stubs that record translation paths.
 *
 * @package FairForm
 */

if ( ! function_exists( 'register_block_type' ) ) {
	/**
	 * Stub of WordPress register_block_type(). A block folder returns a block
	 * type with one editor and one view script handle; a legacy alias
	 * (registered by name with arguments) is accepted without scripts.
	 *
	 * @param string $path Block folder, or a block name for an alias.
	 * @return WP_Block_Type
	 */
	function register_block_type( $path ) {
		$slug       = basename( $path );
		$block_type = new WP_Block_Type();
		foreach ( array( 'api_version', 'title', 'category', 'icon', 'description', 'keywords', 'textdomain', 'parent', 'ancestor', 'attributes', 'uses_context', 'provides_context', 'supports', 'render_callback', 'script_handles', 'view_script_module_ids', 'style_handles', 'view_style_handles' ) as $property ) {
			$block_type->$property = null;
		}
		$block_type->name                  = 'fair-form/' . $slug;
		$block_type->editor_script_handles = array( 'fair-form-' . $slug . '-editor-script' );
		$block_type->view_script_handles   = array( 'fair-form-' . $slug . '-view-script' );
		return $block_type;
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
