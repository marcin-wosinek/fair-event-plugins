<?php
/**
 * Weekly summary for operator links.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Services;

defined( 'WPINC' ) || die;

use FairEventsShared\Helpers\DisplayText;

/**
 * Builds the weekly summary an operator copies for an event feed.
 *
 * The text comes from Fair Events' SummaryBuilder, the code behind the weekly
 * notification, with the feed's events and its page as heading and language.
 * It is the text an Events Week block on that page, showing only that feed,
 * copies for the same week. Only public events are ever listed.
 */
class WeeklySummary {

	/**
	 * Fair Events classes the summary is built with.
	 */
	private const REQUIRED_CLASSES = array(
		'\FairEvents\Helpers\WeekViewParam',
		'\FairEvents\Services\EventsWeekSummary',
		'\FairEvents\Notifications\SummaryBuilder',
		'\FairEvents\Database\EventSourceRepository',
		'\FairEvents\Settings\Settings',
	);

	/**
	 * Whether a value from a link can be an event feed slug.
	 *
	 * @param string $slug Slug from the link.
	 * @return bool
	 */
	public static function is_valid_slug( $slug ) {
		return is_string( $slug ) && '' !== $slug && sanitize_title( $slug ) === $slug;
	}

	/**
	 * Why an event feed's weekly summary is unavailable, or '' when its link
	 * opens a summary. The public page and the administrator's editor use
	 * the same rules.
	 *
	 * @param array $source Event feed with `enabled` and `page_id`.
	 * @return string '', `feed_disabled`, `no_page` (none chosen) or
	 *                `page_not_public` (deleted, unpublished, private or
	 *                password-protected).
	 */
	public static function unavailable_reason( array $source ) {
		if ( empty( $source['enabled'] ) ) {
			return 'feed_disabled';
		}
		if ( empty( $source['page_id'] ) ) {
			return 'no_page';
		}
		$page = get_post( (int) $source['page_id'] );
		if ( ! $page || 'page' !== $page->post_type || 'publish' !== $page->post_status || ! empty( $page->post_password ) || ! is_post_publicly_viewable( $page ) ) {
			return 'page_not_public';
		}
		return '';
	}

	/**
	 * Whether the installed Fair Events gives each summary event its own
	 * weekday and start time, which an event-line template needs (#2581).
	 * With an older one, the built-in lines are used.
	 *
	 * @return bool
	 */
	public static function supports_line_template() {
		return method_exists( '\FairEvents\Services\EventsWeekSummaryFormatter', 'weekday' )
			&& method_exists( '\FairEvents\Services\EventsWeekSummaryFormatter', 'start_time' );
	}

	/**
	 * Build the summary of an event feed for a week.
	 *
	 * @param string $slug     Event feed slug.
	 * @param string $week_raw Requested `YYYY-Www` week; anything else
	 *                         shows the current week, as Events Week does.
	 * @return array|\WP_Error {
	 *     @type string  $feed        Event feed name.
	 *     @type string  $text        Message to copy, as plain text: decoded once, to escape for its output.
	 *     @type string  $title       Message title: the organizer's, or the feed page's.
	 *     @type string  $header      Organizer text above the events, or ''.
	 *     @type string  $footer      Organizer text below the events, or ''.
	 *     @type string  $url         Feed page permalink.
	 *     @type string  $link        Agenda link in the message: the organizer's, or the page permalink.
	 *     @type string  $range       Localized date range of the week.
	 *     @type string  $start       First 'Y-m-d' date of the week.
	 *     @type string  $end         Last 'Y-m-d' date of the week.
	 *     @type int     $year        ISO year shown.
	 *     @type int     $week        ISO week shown.
	 *     @type bool    $week_valid  Whether a requested week was shown, rather than the current one.
	 *     @type array   $prev        ISO year and week before the one shown.
	 *     @type array   $next        ISO year and week after the one shown.
	 *     @type array[] $events      Each with `when`, `title` and `url`.
	 * }
	 */
	public function build( $slug, $week_raw ) {
		foreach ( self::REQUIRED_CLASSES as $class ) {
			if ( ! class_exists( $class ) ) {
				return new \WP_Error( 'fair_events_outdated', __( 'Weekly summaries need an up-to-date Fair Events plugin.', 'fair-events-experimental' ) );
			}
		}
		if ( ! method_exists( '\FairEvents\Notifications\SummaryBuilder', 'check' ) || ! method_exists( '\FairEvents\Notifications\SummaryBuilder', 'build' ) ) {
			return new \WP_Error( 'fair_events_outdated', __( 'Weekly summaries need an up-to-date Fair Events plugin.', 'fair-events-experimental' ) );
		}

		$source = self::is_valid_slug( $slug ) ? ( new \FairEvents\Database\EventSourceRepository() )->get_by_slug( $slug ) : null;
		$reason = $source ? self::unavailable_reason( $source ) : 'feed_disabled';
		if ( 'feed_disabled' === $reason ) {
			return new \WP_Error( 'not_found', __( 'This weekly summary link doesn’t match an enabled event feed. Check the link with the site organizer.', 'fair-events-experimental' ) );
		}
		if ( 'no_page' === $reason ) {
			return new \WP_Error( 'missing_page', __( 'This event feed has no page, which gives the summary its title and link. Choose the feed’s page in Event Feeds to use this link.', 'fair-events-experimental' ) );
		}

		$builder = new \FairEvents\Notifications\SummaryBuilder();
		$check   = $builder->check( $source['slug'], (int) $source['page_id'] );
		if ( is_wp_error( $check ) ) {
			return $check;
		}

		$parsed = \FairEvents\Helpers\WeekViewParam::parse( (string) $week_raw );
		$iso    = $parsed ? $parsed : \FairEvents\Helpers\WeekViewParam::current();
		$week   = \FairEvents\Services\EventsWeekSummary::iso_week_boundaries(
			$iso['year'],
			$iso['week'],
			\FairEvents\Settings\Settings::get_start_of_week()
		);

		$summary = $builder->build(
			array(
				'source_slug' => $source['slug'],
				'page_id'     => (int) $source['page_id'],
			),
			$week
		);
		if ( is_wp_error( $summary ) ) {
			return $summary;
		}

		$message = self::compose(
			$summary,
			SummaryWording::get( (int) $source['id'] ),
			\FairEvents\Services\EventsWeekSummary::page_label( (int) $source['page_id'] ) . ', ' . $summary['range'] . ':'
		);

		return array(
			'feed'       => (string) $source['name'],
			'text'       => $message['text'],
			'title'      => $message['title'],
			'header'     => $message['header'],
			'footer'     => $message['footer'],
			'url'        => $summary['url'],
			'link'       => $message['link'],
			'range'      => $summary['range'],
			'start'      => $week['start'],
			'end'        => $week['end'],
			'year'       => $iso['year'],
			'week'       => $iso['week'],
			'week_valid' => null !== $parsed,
			'prev'       => \FairEvents\Services\EventsWeekSummary::offset_iso_week( $iso['year'], $iso['week'], -1 ),
			'next'       => \FairEvents\Services\EventsWeekSummary::offset_iso_week( $iso['year'], $iso['week'], 1 ),
			'events'     => $summary['events'],
		);
	}

	/**
	 * The message an organizer's wording makes of a generated summary: the
	 * heading, with the custom title and agenda link in place of the page's,
	 * then the header, one line per event and the footer. Empty parts are
	 * left out; without any wording the text is the generated one.
	 *
	 * With an event-line template, each event's line is the template with
	 * its placeholders filled in once (SummaryWording::fill_template()), in
	 * the generated order. Without a template, or when the events lack the
	 * weekday and time an older Fair Events doesn't give, the generated
	 * lines are kept.
	 *
	 * The generated text carries titles as WordPress stores them, HTML
	 * entities included; it is decoded here, once. Event data arrives
	 * decoded from SummaryBuilder. The organizer's wording is plain text and
	 * is never decoded.
	 *
	 * @param array  $summary     SummaryBuilder::build() result: `text`, `title`, `url`, `range`, `events`.
	 * @param array  $wording     SummaryWording::get() result.
	 * @param string $raw_heading The generated text's first line, as SummaryBuilder writes it.
	 * @return array{text: string, title: string, header: string, footer: string, link: string}
	 */
	public static function compose( array $summary, array $wording, $raw_heading ) {
		$wording = SummaryWording::normalize( $wording );
		$text    = (string) $summary['text'];

		if ( '' !== $raw_heading && 0 === strpos( $text, $raw_heading ) ) {
			$heading = $raw_heading;
			$events  = ltrim( substr( $text, strlen( $raw_heading ) ), "\n" );
		} else {
			$lines   = explode( "\n", $text, 2 );
			$heading = $lines[0];
			$events  = $lines[1] ?? '';
		}

		$link = '' !== $wording['link'] ? $wording['link'] : (string) $summary['url'];
		if ( '' === $wording['title'] && '' === $wording['link'] ) {
			$title   = (string) $summary['title'];
			$heading = DisplayText::decode( $heading );
		} else {
			$title   = '' !== $wording['title'] ? $wording['title'] : (string) $summary['title'];
			$label   = '' !== $link ? $title . ' (' . $link . ')' : $title;
			$heading = $label . ', ' . $summary['range'] . ':';
		}

		$events = '' !== $events ? DisplayText::decode( $events ) : '';
		$lines  = self::template_lines( $wording['line_template'], $summary['events'] ?? array() );
		if ( null !== $lines ) {
			$events = implode( "\n", $lines );
		}

		$message = $heading;
		if ( '' !== $wording['header'] ) {
			$message .= "\n\n" . $wording['header'];
		}
		if ( '' !== $events ) {
			$message .= ( '' !== $wording['header'] ? "\n\n" : "\n" ) . $events;
		}
		if ( '' !== $wording['footer'] ) {
			$message .= "\n\n" . $wording['footer'];
		}

		return array(
			'text'   => $message,
			'title'  => $title,
			'header' => $wording['header'],
			'footer' => $wording['footer'],
			'link'   => $link,
		);
	}

	/**
	 * The events' lines from a template, or null to keep the generated
	 * lines: when there is no template, or an event lacks the weekday or
	 * time (an older Fair Events).
	 *
	 * @param string  $template Event-line template, normalized.
	 * @param array[] $events   SummaryBuilder events, decoded.
	 * @return string[]|null
	 */
	private static function template_lines( $template, array $events ) {
		if ( '' === $template ) {
			return null;
		}
		$lines = array();
		foreach ( $events as $event ) {
			if ( ! is_array( $event ) || ! array_key_exists( 'weekday', $event ) || ! array_key_exists( 'time', $event ) ) {
				return null;
			}
			$lines[] = SummaryWording::fill_template( $template, $event );
		}
		return $lines;
	}
}
