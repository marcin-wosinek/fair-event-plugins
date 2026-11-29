<?php
/**
 * HTML text of marketing assets.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

defined( 'WPINC' ) || die;

/**
 * The one sanitizer for marketing asset text saved as HTML (#2521).
 *
 * Organizers' HTML is public on the occurrence's asset page and is put on
 * the visitor's clipboard as rich text, so the same rules apply on write
 * and again on the public output: content stored before a stricter rule,
 * or written directly in the database, never reaches a page unchecked.
 *
 * Follows {@see \FairEvents\Services\BookingMessage::sanitize()}: a narrow
 * allowlist of formatting tags and links with safe destinations.
 */
class MarketingAssetHtml {

	/**
	 * Link protocols kept; anything else (javascript:, data:…) is removed
	 * from the href.
	 *
	 * @var string[]
	 */
	const ALLOWED_PROTOCOLS = array( 'http', 'https', 'mailto', 'tel' );

	/**
	 * Elements removed together with their content: wp_kses() would keep
	 * their text, which is code or invisible, not readable content.
	 *
	 * @var string[]
	 */
	const DROPPED_WITH_CONTENT = array( 'script', 'style', 'template', 'noscript', 'iframe', 'object', 'svg', 'math' );

	/**
	 * Reduce HTML to the formatting a public page and a rich paste can
	 * carry safely.
	 *
	 * Keeps paragraphs, line breaks, headings, lists, emphasis, quotes and
	 * links with http(s), mailto and tel addresses. Drops scripts, styles
	 * and embedded documents with their content, every other tag (keeping
	 * its text), event handlers, inline styles and every other attribute.
	 *
	 * @param string $html Raw HTML.
	 * @return string Sanitized HTML; '' when nothing readable remains.
	 */
	public static function sanitize( $html ) {
		$html = (string) $html;

		$dropped = implode( '|', self::DROPPED_WITH_CONTENT );
		$html    = (string) preg_replace( '@<(' . $dropped . ')\b[^>]*>.*?</\1\s*>@si', '', $html );

		$link = array(
			'href'  => true,
			'title' => true,
		);

		$allowed = array(
			'a'          => $link,
			'p'          => array(),
			'br'         => array(),
			'strong'     => array(),
			'b'          => array(),
			'em'         => array(),
			'i'          => array(),
			'u'          => array(),
			'ul'         => array(),
			'ol'         => array(),
			'li'         => array(),
			'h2'         => array(),
			'h3'         => array(),
			'h4'         => array(),
			'blockquote' => array(),
		);

		$html = trim( wp_kses( $html, $allowed, self::ALLOWED_PROTOCOLS ) );

		return self::has_readable_content( $html ) ? $html : '';
	}

	/**
	 * The text a reader sees in HTML: tags removed, entities decoded.
	 *
	 * @param string $html HTML.
	 * @return string
	 */
	public static function readable_text( $html ) {
		return html_entity_decode( wp_strip_all_tags( (string) $html ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );
	}

	/**
	 * Whether HTML shows at least one visible character. An emptied
	 * editor's `<p><br></p>` or `<p>&nbsp;</p>` does not.
	 *
	 * @param string $html HTML.
	 * @return bool
	 */
	public static function has_readable_content( $html ) {
		return MarketingAssets::has_meaningful_text( self::readable_text( $html ) );
	}
}
