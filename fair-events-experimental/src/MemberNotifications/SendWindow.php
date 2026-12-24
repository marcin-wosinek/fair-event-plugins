<?php
/**
 * The hour of the day in which a member receives reminders.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\MemberNotifications;

defined( 'WPINC' ) || die;

/**
 * Pure arithmetic on the member's preferred hour, in the site time zone.
 *
 * A reminder may be sent on or after its calendar date, between the start
 * of the preferred hour and the start of the next one. A window that was
 * missed is not caught up later the same day: the next local day's window
 * applies. Where clocks skip the preferred hour, the first moment after the
 * gap starts the window; where they repeat it, only its first pass counts.
 */
class SendWindow {

	/**
	 * The window of one local date.
	 *
	 * @param string        $date     Local date, 'Y-m-d'.
	 * @param int           $hour     Preferred hour, 0-23.
	 * @param \DateTimeZone $timezone Site time zone.
	 * @return array{start: \DateTimeImmutable, end: \DateTimeImmutable} End is exclusive.
	 */
	public static function on( $date, $hour, \DateTimeZone $timezone ) {
		// PHP moves a skipped time past the gap, but reads a repeated one as
		// its second pass, so look for the first.
		$start = new \DateTimeImmutable( sprintf( '%s %02d:00:00', $date, (int) $hour ), $timezone );
		foreach ( array( HOUR_IN_SECONDS, HOUR_IN_SECONDS / 2 ) as $shift ) {
			$earlier = $start->setTimestamp( $start->getTimestamp() - (int) $shift );
			if ( $earlier->format( 'Y-m-d H:i' ) === $start->format( 'Y-m-d H:i' ) ) {
				$start = $earlier;
				break;
			}
		}
		// A gap may end within an hour (Lord Howe Island moves 30 minutes).
		$left = HOUR_IN_SECONDS - ( (int) $start->format( 'i' ) * MINUTE_IN_SECONDS + (int) $start->format( 's' ) );
		return array(
			'start' => $start,
			'end'   => $start->setTimestamp( $start->getTimestamp() + $left ),
		);
	}

	/**
	 * Whether a reminder may be sent at a moment.
	 *
	 * @param \DateTimeImmutable $now       Moment, in the site time zone.
	 * @param int                $hour      Preferred hour, 0-23.
	 * @param string             $send_date Local date the reminder is for, 'Y-m-d'.
	 * @return bool
	 */
	public static function is_open( \DateTimeImmutable $now, $hour, $send_date ) {
		$today = $now->format( 'Y-m-d' );
		if ( $today < $send_date ) {
			return false;
		}
		$window = self::on( $today, $hour, $now->getTimezone() );
		return $now >= $window['start'] && $now < $window['end'];
	}

	/**
	 * Start of the window a reminder is sent in: the open one, or the next.
	 *
	 * @param \DateTimeImmutable $now       Moment, in the site time zone.
	 * @param int                $hour      Preferred hour, 0-23.
	 * @param string             $send_date Local date the reminder is for, 'Y-m-d'.
	 * @return \DateTimeImmutable
	 */
	public static function next( \DateTimeImmutable $now, $hour, $send_date ) {
		$date   = max( $now->format( 'Y-m-d' ), $send_date );
		$window = self::on( $date, $hour, $now->getTimezone() );
		if ( $now >= $window['end'] ) {
			$tomorrow = ( new \DateTimeImmutable( $date, new \DateTimeZone( 'UTC' ) ) )->modify( '+1 day' )->format( 'Y-m-d' );
			$window   = self::on( $tomorrow, $hour, $now->getTimezone() );
		}
		return $window['start'];
	}

	/**
	 * Whether a value is a calendar date.
	 *
	 * @param mixed $value Candidate, 'Y-m-d'.
	 * @return bool
	 */
	public static function valid_date( $value ) {
		return is_string( $value )
			&& 1 === preg_match( '/^(\d{4})-(\d{2})-(\d{2})\z/', $value, $parts )
			&& checkdate( (int) $parts[2], (int) $parts[3], (int) $parts[1] );
	}
}
