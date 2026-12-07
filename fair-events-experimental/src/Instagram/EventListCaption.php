<?php
/**
 * Caption of a scheduled Instagram event-list post
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Instagram;

use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Lays a weekly summary out as an Instagram caption:
 *
 *     Calendar page title
 *     28 Sep – 4 Oct 2026
 *
 *     • Mon, 18:00, Event title
 *
 *     https://example.com/calendar/
 *
 * The summary's titles are plain text already (decoded once by Fair Events'
 * SummaryBuilder), so they are used as they are. A caption Instagram would
 * refuse is reported, never shortened: every event stays in it.
 */
class EventListCaption {

	/**
	 * Instagram's limits for a caption.
	 */
	const MAX_LENGTH   = 2200;
	const MAX_HASHTAGS = 30;
	const MAX_MENTIONS = 20;

	const BULLET = '•';

	/**
	 * The caption for a summary.
	 *
	 * With custom text, it comes first. With the list left out, the caption
	 * is the custom text and the page link only. The link is always last.
	 *
	 * @param array  $summary      Summary with title, range, url and events (when, title).
	 * @param string $custom_text  Optional text placed first.
	 * @param bool   $include_list Whether the generated title, range and events follow.
	 * @return string|WP_Error
	 */
	public static function format( array $summary, $custom_text = '', $include_list = true ) {
		$sections    = array();
		$custom_text = trim( str_replace( array( "\r\n", "\r" ), "\n", (string) $custom_text ) );
		if ( '' !== $custom_text ) {
			$sections[] = $custom_text;
		}

		if ( $include_list ) {
			$lines = array();
			$title = trim( (string) ( $summary['title'] ?? '' ) );
			if ( '' !== $title ) {
				$lines[] = $title;
			}
			$lines[] = trim( (string) ( $summary['range'] ?? '' ) );
			$lines[] = '';

			foreach ( (array) ( $summary['events'] ?? array() ) as $event ) {
				$name    = trim( (string) ( $event['title'] ?? '' ) );
				$lines[] = self::BULLET . ' ' . trim( (string) ( $event['when'] ?? '' ) ) . ', '
					. ( '' !== $name ? $name : __( '(no title)', 'fair-events-experimental' ) );
			}
			$sections[] = implode( "\n", $lines );
		}

		$url = self::link( (string) ( $summary['url'] ?? '' ) );
		if ( '' !== $url ) {
			$sections[] = $url;
		}

		$caption = implode( "\n\n", $sections );
		$length  = mb_strlen( $caption );
		if ( $length > self::MAX_LENGTH ) {
			return new WP_Error(
				'instagram_caption_too_long',
				sprintf(
					/* translators: 1: caption length in characters, 2: Instagram's limit */
					__( 'The caption is %1$d characters, but Instagram accepts at most %2$d. Nothing was published. Shorten the caption text, leave the event list out of the caption, or choose an event feed with fewer events for this notification.', 'fair-events-experimental' ),
					$length,
					self::MAX_LENGTH
				)
			);
		}

		if ( preg_match_all( '/(?:^|\s)#[^\s#]+/u', $caption ) > self::MAX_HASHTAGS ) {
			return new WP_Error(
				'instagram_caption_hashtags',
				sprintf(
					/* translators: %d: Instagram's hashtag limit */
					__( 'The caption contains more than %d hashtags, which Instagram refuses. Nothing was published. Remove hashtags from the caption text or the event names.', 'fair-events-experimental' ),
					self::MAX_HASHTAGS
				)
			);
		}

		if ( preg_match_all( '/(?:^|\s)@[A-Za-z0-9._]+/u', $caption ) > self::MAX_MENTIONS ) {
			return new WP_Error(
				'instagram_caption_mentions',
				sprintf(
					/* translators: %d: Instagram's mention limit */
					__( 'The caption mentions more than %d accounts with @, which Instagram refuses. Nothing was published. Remove the mentions from the caption text or the event names.', 'fair-events-experimental' ),
					self::MAX_MENTIONS
				)
			);
		}

		return $caption;
	}

	/**
	 * The URL if it is a public http(s) link, otherwise ''.
	 *
	 * @param string $url URL.
	 * @return string
	 */
	private static function link( $url ) {
		$url = trim( $url );
		if ( '' === $url || preg_match( '/[\s\x00-\x1f\x7f]/', $url ) ) {
			return '';
		}
		$scheme = strtolower( (string) wp_parse_url( $url, PHP_URL_SCHEME ) );
		$host   = (string) wp_parse_url( $url, PHP_URL_HOST );

		return in_array( $scheme, array( 'http', 'https' ), true ) && '' !== $host ? $url : '';
	}
}
