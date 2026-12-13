<?php
/**
 * Default closed-sales patterns for Event Signup blocks (#2672).
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

use FairEvents\Helpers\ClosedSalesPattern;
use WP_Error;

/**
 * Stores the synced patterns an administrator chooses in Settings → Event
 * Signup for blocks without their own closed-sales pattern, and resolves
 * which pattern a block shows once online sales have closed.
 *
 * One option holds the site-wide default; with Polylang, each configured
 * language may have its own in an option of its own. An absent option means
 * "no choice": the language uses the site-wide default, and without a
 * site-wide default the block shows the standard notice. Clearing deletes the
 * option, so a language choice saved while Polylang is inactive, or for a
 * language later removed, is kept and applies again when the language is.
 *
 * The options are not autoloaded: they are read only on the Settings screen
 * and when a signup block renders definitively closed sales.
 */
class ClosedSalesPatternDefaults {

	/**
	 * Option holding the site-wide default pattern ID.
	 *
	 * @var string
	 */
	const OPTION = 'fair_events_closed_sales_pattern';

	/**
	 * Prefix of the option holding one language's default pattern ID,
	 * followed by the Polylang language slug.
	 *
	 * @var string
	 */
	const LANGUAGE_OPTION_PREFIX = 'fair_events_closed_sales_pattern_lang_';

	/**
	 * Saved site-wide default (0 when none).
	 *
	 * @return int
	 */
	public static function get_site() {
		return absint( get_option( self::OPTION, 0 ) );
	}

	/**
	 * Saved default of one language (0 when none: it uses the site-wide
	 * default).
	 *
	 * @param string $slug Language slug.
	 * @return int
	 */
	public static function get_language( $slug ) {
		return absint( get_option( self::language_option( $slug ), 0 ) );
	}

	/**
	 * Save the site-wide default.
	 *
	 * @param int $pattern_id Pattern ID, already checked by is_selectable().
	 * @return true|WP_Error
	 */
	public static function save_site( $pattern_id ) {
		return self::store( self::OPTION, $pattern_id );
	}

	/**
	 * Remove the site-wide default: blocks without another choice show the
	 * standard notice. Language defaults are kept.
	 *
	 * @return true|WP_Error
	 */
	public static function clear_site() {
		return self::remove( self::OPTION );
	}

	/**
	 * Save one language's default.
	 *
	 * @param string $slug       Language slug, already checked to be configured.
	 * @param int    $pattern_id Pattern ID, already checked by is_selectable().
	 * @return true|WP_Error
	 */
	public static function save_language( $slug, $pattern_id ) {
		return self::store( self::language_option( $slug ), $pattern_id );
	}

	/**
	 * Remove one language's default, so it uses the site-wide default again.
	 *
	 * @param string $slug Language slug.
	 * @return true|WP_Error
	 */
	public static function clear_language( $slug ) {
		return self::remove( self::language_option( $slug ) );
	}

	/**
	 * Whether a pattern may be chosen as a default: the same published,
	 * unprotected, synced patterns the block itself offers.
	 *
	 * @param mixed $pattern_id Requested pattern ID.
	 * @return bool
	 */
	public static function is_selectable( $pattern_id ) {
		$pattern_id = absint( $pattern_id );
		if ( ! $pattern_id ) {
			return false;
		}
		return ClosedSalesPattern::is_eligible(
			get_post( $pattern_id ),
			get_post_meta( $pattern_id, ClosedSalesPattern::SYNC_STATUS_META, true )
		);
	}

	/**
	 * Patterns to try, in order, for a block on a post: the block's own
	 * choice, the post's language default, then the site-wide default.
	 * Zero and repeated IDs are left out; the language step is skipped when
	 * the post has no configured language or Polylang is inactive.
	 *
	 * @param int $block_pattern_id The block's `closedSalesPatternId`.
	 * @param int $host_post_id     Post the block renders on; 0 for none.
	 * @return int[]
	 */
	public static function candidates( $block_pattern_id, $host_post_id ) {
		$language = SharedSignupBlocks::language_for_post( $host_post_id );
		return self::ordered_candidates(
			absint( $block_pattern_id ),
			'' !== $language ? self::get_language( $language ) : 0,
			self::get_site()
		);
	}

	/**
	 * Order and de-duplicate the three candidate IDs.
	 *
	 * @param int $block_id    Block choice.
	 * @param int $language_id Language default.
	 * @param int $site_id     Site-wide default.
	 * @return int[]
	 */
	public static function ordered_candidates( $block_id, $language_id, $site_id ) {
		$candidates = array();
		foreach ( array( $block_id, $language_id, $site_id ) as $pattern_id ) {
			$pattern_id = absint( $pattern_id );
			if ( $pattern_id && ! in_array( $pattern_id, $candidates, true ) ) {
				$candidates[] = $pattern_id;
			}
		}
		return $candidates;
	}

	/**
	 * Render the first candidate that is available and renders content.
	 *
	 * @param int $block_pattern_id The block's `closedSalesPatternId`.
	 * @param int $host_post_id     Post the block renders on; 0 for none.
	 * @return string Rendered HTML, or '' to show the standard notice.
	 */
	public static function render( $block_pattern_id, $host_post_id ) {
		return ClosedSalesPattern::render_first( self::candidates( $block_pattern_id, $host_post_id ) );
	}

	/**
	 * Option name of one language's default.
	 *
	 * @param string $slug Language slug.
	 * @return string
	 */
	private static function language_option( $slug ) {
		return self::LANGUAGE_OPTION_PREFIX . sanitize_key( (string) $slug );
	}

	/**
	 * Save a pattern ID in an option, unless it is already stored.
	 *
	 * @param string $option     Option name.
	 * @param int    $pattern_id Pattern ID.
	 * @return true|WP_Error
	 */
	private static function store( $option, $pattern_id ) {
		$pattern_id = absint( $pattern_id );
		if ( absint( get_option( $option, 0 ) ) === $pattern_id ) {
			return true;
		}
		if ( ! update_option( $option, $pattern_id, false ) ) {
			return self::not_saved();
		}
		return true;
	}

	/**
	 * Delete an option, treating an absent one as already cleared.
	 *
	 * @param string $option Option name.
	 * @return true|WP_Error
	 */
	private static function remove( $option ) {
		if ( false === get_option( $option, false ) || delete_option( $option ) ) {
			return true;
		}
		return self::not_saved();
	}

	/**
	 * Error for a write the database refused.
	 *
	 * @return WP_Error
	 */
	private static function not_saved() {
		return new WP_Error(
			'closed_sales_pattern_not_saved',
			__( 'The closed sales pattern could not be saved. Please try again.', 'fair-events' ),
			array( 'status' => 500 )
		);
	}
}
