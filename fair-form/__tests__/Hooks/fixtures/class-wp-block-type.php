<?php
/**
 * Minimal WP_Block_Type stand-in for block-registration tests.
 *
 * @package FairForm
 */

if ( ! class_exists( 'WP_Block_Type' ) ) {
	/**
	 * Minimal stand-in for WordPress WP_Block_Type: accepts any property.
	 */
	#[AllowDynamicProperties]
	class WP_Block_Type {}
}
