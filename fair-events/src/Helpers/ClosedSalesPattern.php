<?php
/**
 * Closed-sales replacement pattern for the Event Signup block.
 *
 * @package FairEvents
 */

namespace FairEvents\Helpers;

defined( 'WPINC' ) || die;

/**
 * Resolves and renders the synced pattern an Event Signup block shows in
 * place of the standard closed-sales notice (#2621): the block's own choice,
 * or a default from Settings (#2672, see ClosedSalesPatternDefaults).
 *
 * Only a published, unprotected, synced pattern (`wp_block` post) qualifies.
 * Rendering goes through WordPress's own `core/block` renderer so nested
 * blocks render normally and recursive references are stopped by core.
 * Anything else — no selection, a deleted, unpublished, password-protected,
 * unsynced or empty pattern — renders nothing, and the block falls back to
 * its standard notice.
 */
class ClosedSalesPattern {

	/**
	 * Post meta key WordPress uses to mark a pattern as unsynced.
	 */
	const SYNC_STATUS_META = 'wp_pattern_sync_status';

	/**
	 * Whether a post is a pattern the block may show to visitors.
	 *
	 * @param mixed  $post        Post object (or anything get_post() returned).
	 * @param string $sync_status The post's `wp_pattern_sync_status` meta value.
	 * @return bool True for a published, unprotected, synced pattern.
	 */
	public static function is_eligible( $post, $sync_status ) {
		if ( ! is_object( $post ) ) {
			return false;
		}

		return 'wp_block' === ( $post->post_type ?? '' )
			&& 'publish' === ( $post->post_status ?? '' )
			&& '' === (string) ( $post->post_password ?? '' )
			&& 'unsynced' !== (string) $sync_status
			&& '' !== trim( (string) ( $post->post_content ?? '' ) );
	}

	/**
	 * Render the selected pattern, or an empty string when it is unavailable.
	 *
	 * @param int $pattern_id The block's `closedSalesPatternId` attribute.
	 * @return string Rendered block HTML, or '' to use the standard notice.
	 */
	public static function render( $pattern_id ) {
		$pattern_id = absint( $pattern_id );
		if ( ! $pattern_id ) {
			return '';
		}

		$post = get_post( $pattern_id );
		if ( ! $post || ! self::is_eligible( $post, get_post_meta( $pattern_id, self::SYNC_STATUS_META, true ) ) ) {
			return '';
		}

		$html = render_block(
			array(
				'blockName'    => 'core/block',
				'attrs'        => array( 'ref' => $pattern_id ),
				'innerBlocks'  => array(),
				'innerHTML'    => '',
				'innerContent' => array(),
			)
		);

		return '' === trim( (string) $html ) ? '' : (string) $html;
	}

	/**
	 * Render the first pattern in a list that renders content (#2672), so a
	 * missing, ineligible or empty choice gives way to the next fallback.
	 *
	 * @param int[]         $pattern_ids Candidate pattern IDs, most specific first.
	 * @param callable|null $renderer    Renders one ID; defaults to render().
	 * @return string Rendered block HTML, or '' to use the standard notice.
	 */
	public static function render_first( array $pattern_ids, $renderer = null ) {
		$renderer = $renderer ? $renderer : array( self::class, 'render' );
		foreach ( $pattern_ids as $pattern_id ) {
			$html = (string) call_user_func( $renderer, $pattern_id );
			if ( '' !== $html ) {
				return $html;
			}
		}
		return '';
	}
}
