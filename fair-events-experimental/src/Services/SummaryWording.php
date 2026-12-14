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
 * the feed's copy-and-paste weekly summary (#2580), with its agenda link
 * and event-line template (#2581).
 *
 * Each feed's wording is its own option, keyed by the feed's stable ID and
 * never autoloaded: it is read only by the public summary page and the
 * administrator's editor. A feed without the option, including every feed
 * that existed before, uses the defaults: its page's title and link, no
 * header or footer, and the built-in event lines. A wording saved before
 * the link and template existed reads them as empty. Saving only empty
 * fields removes the option.
 *
 * Values are plain text. They are escaped for each output, never decoded.
 */
class SummaryWording {
	public const OPTION_PREFIX = 'fair_events_experimental_summary_wording_';

	public const MAX_TITLE_LENGTH    = 200;
	public const MAX_TEXT_LENGTH     = 2000;
	public const MAX_LINK_LENGTH     = 2000;
	public const MAX_TEMPLATE_LENGTH = 500;

	/**
	 * Placeholders an event-line template may use.
	 */
	public const PLACEHOLDERS = array( 'weekday', 'time', 'title', 'url' );

	/**
	 * The wording of a feed that has none saved.
	 */
	public const DEFAULTS = array(
		'title'         => '',
		'header'        => '',
		'footer'        => '',
		'link'          => '',
		'line_template' => '',
	);

	/**
	 * One feed's wording.
	 *
	 * @param int $source_id Event feed ID.
	 * @return array{title: string, header: string, footer: string, link: string, line_template: string}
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
	 * @param array $wording   `title`, `header`, `footer`, `link` and
	 *                         `line_template`, normalized here.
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
	 * Every field of a wording, normalized. A missing field is empty.
	 *
	 * @param array $wording Wording.
	 * @return array{title: string, header: string, footer: string, link: string, line_template: string}
	 */
	public static function normalize( array $wording ) {
		return array(
			'title'         => self::normalize_title( $wording['title'] ?? '' ),
			'header'        => self::normalize_text( $wording['header'] ?? '' ),
			'footer'        => self::normalize_text( $wording['footer'] ?? '' ),
			'link'          => trim( self::plain_text( $wording['link'] ?? '' ) ),
			// Single-line, like the title; inner spacing is the organizer's.
			'line_template' => self::normalize_title( $wording['line_template'] ?? '' ),
		);
	}

	/**
	 * Whether a submitted agenda link is empty or an absolute HTTP(S) URL
	 * within its length.
	 *
	 * @param mixed $value Submitted value.
	 * @return bool
	 */
	public static function valid_link( $value ) {
		if ( ! self::valid( $value, self::MAX_LINK_LENGTH ) ) {
			return false;
		}
		$link = trim( $value );
		if ( '' === $link ) {
			return true;
		}
		if ( preg_match( '/\s/u', $link ) ) {
			return false;
		}
		$parts = wp_parse_url( $link );
		return is_array( $parts )
			&& in_array( strtolower( $parts['scheme'] ?? '' ), array( 'http', 'https' ), true )
			&& '' !== ( $parts['host'] ?? '' );
	}

	/**
	 * Placeholders of a template that are not supported, in order of first
	 * use. `{name}` with letters and underscores is a placeholder; any
	 * other braces are literal text.
	 *
	 * @param string $template Event-line template.
	 * @return string[] Unknown placeholder names.
	 */
	public static function unknown_placeholders( $template ) {
		if ( ! is_string( $template ) || ! preg_match_all( '/\{([A-Za-z_]+)\}/', $template, $matches ) ) {
			return array();
		}
		return array_values( array_unique( array_diff( $matches[1], self::PLACEHOLDERS ) ) );
	}

	/**
	 * An event line from a template: each placeholder replaced once by its
	 * value, so a value that itself looks like a placeholder stays literal.
	 * Every other character, formatting markers included, is kept.
	 *
	 * @param string $template Event-line template.
	 * @param array  $values   `weekday`, `time`, `title` and `url`; missing ones are empty.
	 * @return string
	 */
	public static function fill_template( $template, array $values ) {
		$pairs = array();
		foreach ( self::PLACEHOLDERS as $name ) {
			$pairs[ '{' . $name . '}' ] = (string) ( $values[ $name ] ?? '' );
		}
		return strtr( (string) $template, $pairs );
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
