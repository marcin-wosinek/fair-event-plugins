<?php
/**
 * Minimal WP_Term double for separate-process unit tests.
 *
 * @package FairEvents
 */

if ( ! class_exists( 'WP_Term' ) ) {
	/**
	 * Minimal WP_Term double.
	 */
	class WP_Term {
		/**
		 * Term taxonomy ID.
		 *
		 * @var int
		 */
		public $term_taxonomy_id;
	}
}
