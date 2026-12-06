<?php
/**
 * Organizer wording of a feed's WhatsApp weekly summary.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

defined( 'WPINC' ) || die;

/**
 * Stores, per event feed, the title, header and footer an organizer gives
 * the feed's copy-and-paste weekly summary (#2580).
 *
 * Each feed's wording is its own option, keyed by the feed's stable ID and
 * never autoloaded: it is read only by the public summary page and the
 * administrator's editor. A feed without the option, including every feed
 * that existed before, uses the defaults: its page's title and no header or
 * footer. Saving only empty fields removes the option.
 *
 * Values are plain text. They are escaped for each output, never decoded.
 */
class SummaryWording {
	public const OPTION_PREFIX = 'fair_events_experimental_summary_wording_';

	public const MAX_TITLE_LENGTH = 200;
	public const MAX_TEXT_LENGTH  = 2000;

	/**
	 * The wording of a feed that has none saved.
	 */
	public const DEFAULTS = array(
		'title'  => '',
		'header' => '',
		'footer' => '',
	);

	/**
	 * One feed's wording.
	 *
	 * @param int $source_id Event feed ID.
	 * @return array{title: string, header: string, footer: string}
	 */
	public static function get( $source_id ) {
		$source_id = absint( $source_id );
		if ( ! $source_id ) {
			return self::DEFAULTS;
		}
		$stored = get_option( self::option( $source_id ), null );
		return is_array( $stored ) ? self::normalize( $stored ) : self::DEFAULTS;
	}

	/**
	 * Save a feed's wording; only empty fields remove it.
	 *
	 * @param int   $source_id Event feed ID.
	 * @param array $wording   `title`, `header` and `footer`, normalized here.
	 * @return array|null The saved wording, or null when it could not be saved.
	 */
	public static function save( $source_id, array $wording ) {
		$source_id = absint( $source_id );
		if ( ! $source_id ) {
			return null;
		}
		$normalized = self::normalize( $wording );
		$option     = self::option( $source_id );

		if ( self::DEFAULTS === $normalized ) {
			delete_option( $option );
			return self::DEFAULTS;
		}
		if ( false === get_option( $option, false ) ) {
			add_option( $option, $normalized, '', false );
		} else {
			update_option( $option, $normalized, false );
		}
		wp_cache_delete( $option, 'options' );
		return self::get( $source_id ) === $normalized ? $normalized : null;
	}

	/**
	 * Remove a feed's wording, e.g. when the feed is deleted.
	 *
	 * @param int $source_id Event feed ID.
	 * @return void
	 */
	public static function delete( $source_id ) {
		$source_id = absint( $source_id );
		if ( $source_id ) {
			delete_option( self::option( $source_id ) );
		}
	}

	/**
	 * A single-line title: line breaks become spaces, edges are trimmed.
	 *
	 * @param mixed $value Submitted or stored value.
	 * @return string
	 */
	public static function normalize_title( $value ) {
		$text = self::plain_text( $value );
		return trim( (string) preg_replace( '/\s*\n\s*/u', ' ', $text ) );
	}

	/**
	 * A multiline text: `\n` line endings, edges trimmed, so whitespace
	 * alone is empty.
	 *
	 * @param mixed $value Submitted or stored value.
	 * @return string
	 */
	public static function normalize_text( $value ) {
		return trim( self::plain_text( $value ) );
	}

	/**
	 * Every field of a wording, normalized.
	 *
	 * @param array $wording Wording.
	 * @return array{title: string, header: string, footer: string}
	 */
	public static function normalize( array $wording ) {
		return array(
			'title'  => self::normalize_title( $wording['title'] ?? '' ),
			'header' => self::normalize_text( $wording['header'] ?? '' ),
			'footer' => self::normalize_text( $wording['footer'] ?? '' ),
		);
	}

	/**
	 * Whether a submitted field is text within its length.
	 *
	 * @param mixed $value      Submitted value.
	 * @param int   $max_length Longest allowed, in characters.
	 * @return bool
	 */
	public static function valid( $value, $max_length ) {
		return is_string( $value ) && mb_strlen( self::plain_text( $value ) ) <= $max_length;
	}

	/**
	 * Valid UTF-8 text with `\n` line endings.
	 *
	 * @param mixed $value Value.
	 * @return string
	 */
	private static function plain_text( $value ) {
		if ( ! is_string( $value ) ) {
			return '';
		}
		$text = wp_check_invalid_utf8( $value );
		return str_replace( array( "\r\n", "\r" ), "\n", $text );
	}

	/**
	 * Name of a feed's option.
	 *
	 * @param int $source_id Event feed ID.
	 * @return string
	 */
	private static function option( $source_id ) {
		return self::OPTION_PREFIX . absint( $source_id );
	}
}
