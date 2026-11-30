<?php
/**
 * Organizer's post-event thank-you message
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

use FairEvents\Helpers\DateHelper;
use FairEvents\Helpers\EventTiming;
use FairEvents\Models\EventDates;

defined( 'WPINC' ) || die;

/**
 * Stores and resolves the thank-you email an organizer writes for attendees
 * of an event, and decides when it becomes due (#2548).
 *
 * Like the booking message, it lives on the event date row and a series
 * has one, stored on its master and shared by every occurrence. The same
 * email-safe sanitization applies on save and before each send.
 *
 * Delivery is enabled for occurrences that end after the message was first
 * saved (or saved again after being cleared): `thank_you_enabled_at` keeps
 * that moment, and editing a saved message keeps it unchanged. An
 * occurrence that had already ended then is never emailed.
 *
 * The due time is the occurrence's configured end in the site's time zone:
 * midnight after the last day of an all-day event, or the end time on the
 * end date of a timed event (an explicit 00:00 included). A timed event
 * without an end time has no due time and is skipped. The Messages tab and
 * the worker both read it from here.
 */
class ThankYouMessage {

	/**
	 * Delivery is possible: the event has an end.
	 */
	const AVAILABLE = 'available';

	/**
	 * Bookings happen on another site; there is nobody to email.
	 */
	const UNAVAILABLE_EXTERNAL = 'external';

	/**
	 * The event has no dates yet.
	 */
	const UNAVAILABLE_UNDATED = 'undated';

	/**
	 * A timed event without an end time.
	 */
	const UNAVAILABLE_NO_END_TIME = 'no_end_time';

	/**
	 * The event date row that owns the message: the series master for a
	 * generated occurrence, otherwise the row itself.
	 *
	 * @param EventDates $event_date Event date row.
	 * @return int Owning event date ID.
	 */
	public static function owner_id( EventDates $event_date ) {
		return BookingMessage::owner_id( $event_date );
	}

	/**
	 * The sanitized message that applies to an event date, with the time
	 * its delivery was enabled.
	 *
	 * @param int $event_date_id Event date ID (a series occurrence resolves to its series).
	 * @return array{message: string, enabled_at: string|null} Sanitized HTML ('' when none) and the UTC enable time.
	 */
	public static function get( $event_date_id ) {
		$event_date = EventDates::get_by_id( (int) $event_date_id );
		if ( ! $event_date ) {
			return array(
				'message'    => '',
				'enabled_at' => null,
			);
		}

		$stored  = EventDates::get_thank_you_message( self::owner_id( $event_date ) );
		$message = BookingMessage::sanitize( $stored['message'] );

		return array(
			'message'    => $message,
			'enabled_at' => '' === $message ? null : $stored['enabled_at'],
		);
	}

	/**
	 * Sanitize and store the message for an event date row.
	 *
	 * A message saved while none was set enables delivery from now on;
	 * editing a saved message keeps the earlier enable time, and an empty
	 * message clears both.
	 *
	 * @param int    $event_date_id Owning event date ID.
	 * @param string $message       Raw HTML from the editor. Empty clears it.
	 * @param int    $now           Current Unix time.
	 * @return string|false The stored, sanitized HTML, or false on failure.
	 */
	public static function save( $event_date_id, $message, $now ) {
		$sanitized = BookingMessage::sanitize( $message );
		$current   = EventDates::get_thank_you_message( (int) $event_date_id );

		$enabled_at = null;
		if ( '' !== $sanitized ) {
			$enabled_at = '' !== BookingMessage::sanitize( $current['message'] ) && null !== $current['enabled_at']
				? $current['enabled_at']
				: gmdate( 'Y-m-d H:i:s', (int) $now );
		}

		if ( ! EventDates::save_thank_you_message( (int) $event_date_id, $sanitized, $enabled_at ) ) {
			return false;
		}

		return $sanitized;
	}

	/**
	 * Why automatic delivery is possible or not for an event date.
	 *
	 * @param EventDates $event_date Event date row.
	 * @return string One of the AVAILABLE / UNAVAILABLE_* constants.
	 */
	public static function availability( EventDates $event_date ) {
		if ( 'external' === $event_date->link_type ) {
			return self::UNAVAILABLE_EXTERNAL;
		}

		return self::timing_availability( $event_date->get_timing() );
	}

	/**
	 * Whether a timing has the end a due time needs.
	 *
	 * @param array $timing Canonical timing.
	 * @return string One of the AVAILABLE / UNAVAILABLE_* constants.
	 */
	public static function timing_availability( array $timing ) {
		$timing = array_merge( EventTiming::undated(), $timing );

		if ( empty( $timing['end_date'] ) ) {
			return self::UNAVAILABLE_UNDATED;
		}
		if ( ! $timing['all_day'] && null === $timing['end_time'] ) {
			return self::UNAVAILABLE_NO_END_TIME;
		}

		return self::AVAILABLE;
	}

	/**
	 * The site-local moment the thank-you becomes due.
	 *
	 * @param array $timing Canonical timing.
	 * @return string|null Site-local 'Y-m-d H:i:s', or null when there is no due time.
	 */
	public static function due_local( array $timing ) {
		if ( self::AVAILABLE !== self::timing_availability( $timing ) ) {
			return null;
		}

		$timing = array_merge( EventTiming::undated(), $timing );

		if ( $timing['all_day'] ) {
			return EventTiming::add_days( $timing['end_date'], 1 ) . ' 00:00:00';
		}

		return $timing['end_date'] . ' ' . $timing['end_time'];
	}

	/**
	 * The Unix time the thank-you becomes due.
	 *
	 * @param array $timing Canonical timing.
	 * @return int|null Unix time, or null when there is no due time.
	 */
	public static function due_timestamp( array $timing ) {
		$local = self::due_local( $timing );
		if ( null === $local ) {
			return null;
		}

		$timestamp = DateHelper::local_to_timestamp( $local );

		return false === $timestamp ? null : (int) $timestamp;
	}

	/**
	 * The end of an event as organizers read it: the last day of an
	 * all-day event, or the end date and time of a timed one.
	 *
	 * @param array $timing Canonical timing.
	 * @return string|null Localized text, or null when there is no due time.
	 */
	public static function end_display( array $timing ) {
		if ( self::AVAILABLE !== self::timing_availability( $timing ) ) {
			return null;
		}

		$timing = array_merge( EventTiming::undated(), $timing );

		if ( $timing['all_day'] ) {
			return DateHelper::format_local_datetime( $timing['end_date'] . ' 00:00:00', get_option( 'date_format' ) );
		}

		return DateHelper::format_local_datetime(
			$timing['end_date'] . ' ' . $timing['end_time'],
			get_option( 'date_format' ) . ' ' . get_option( 'time_format' )
		);
	}

	/**
	 * Whether an occurrence is due a thank-you under the delivery that was
	 * enabled at a time: it ended after that time.
	 *
	 * @param int|null    $due_timestamp Due time of the occurrence.
	 * @param string|null $enabled_at    UTC time delivery was enabled.
	 * @return bool
	 */
	public static function covers( $due_timestamp, $enabled_at ) {
		if ( null === $due_timestamp || null === $enabled_at || '' === $enabled_at ) {
			return false;
		}

		$enabled = strtotime( $enabled_at . ' UTC' );

		return false !== $enabled && $due_timestamp > $enabled;
	}

	/**
	 * Build the email subject for an event title.
	 *
	 * @param string $event_title Stored (HTML-encoded) event title.
	 * @return string Plain-text subject.
	 */
	public static function subject( $event_title ) {
		$title = \FairEventsShared\Helpers\DisplayText::event_title(
			(string) $event_title,
			__( 'the event', 'fair-events' )
		);

		return sprintf(
			/* translators: %s: event title */
			__( 'Thank you for joining %s', 'fair-events' ),
			$title
		);
	}
}
