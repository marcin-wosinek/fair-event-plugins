<?php
/**
 * Tests for the hour in which a member receives reminders (#2608).
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Tests\MemberNotifications;

use DateTimeImmutable;
use DateTimeZone;
use FairEventsExperimental\MemberNotifications\SendWindow;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Tests SendWindow.
 */
class SendWindowTest extends TestCase {

	/**
	 * A moment in a time zone.
	 *
	 * @param string $moment   Local moment, or one with an offset.
	 * @param string $timezone Time zone.
	 * @return DateTimeImmutable
	 */
	private static function at( $moment, $timezone = 'Europe/Madrid' ) {
		$zone = new DateTimeZone( $timezone );
		return ( new DateTimeImmutable( $moment, $zone ) )->setTimezone( $zone );
	}

	/**
	 * Moments with whether the window is open and when it starts.
	 *
	 * @return array[]
	 */
	public static function moments() {
		return array(
			'before the hour'       => array( '2026-12-10 08:30', 9, '2026-12-10', false, '2026-12-10T09:00:00+01:00' ),
			'first second'          => array( '2026-12-10 09:00', 9, '2026-12-10', true, '2026-12-10T09:00:00+01:00' ),
			'inside the hour'       => array( '2026-12-10 09:30', 9, '2026-12-10', true, '2026-12-10T09:00:00+01:00' ),
			'last second'           => array( '2026-12-10 09:59:59', 9, '2026-12-10', true, '2026-12-10T09:00:00+01:00' ),
			'end of the hour'       => array( '2026-12-10 10:00', 9, '2026-12-10', false, '2026-12-11T09:00:00+01:00' ),
			'day before'            => array( '2026-12-09 09:30', 9, '2026-12-10', false, '2026-12-10T09:00:00+01:00' ),
			'missed days'           => array( '2026-12-20 09:30', 9, '2026-12-10', true, '2026-12-20T09:00:00+01:00' ),
			'late hour, year end'   => array( '2026-12-31 23:59', 22, '2026-12-31', false, '2027-01-01T22:00:00+01:00' ),
			'last hour of the day'  => array( '2026-12-31 23:59', 23, '2026-12-31', true, '2026-12-31T23:00:00+01:00' ),
			'skipped hour, before'  => array( '2027-03-28 01:59', 2, '2027-03-28', false, '2027-03-28T03:00:00+02:00' ),
			'skipped hour, after'   => array( '2027-03-28 03:00', 2, '2027-03-28', true, '2027-03-28T03:00:00+02:00' ),
			'skipped hour, ended'   => array( '2027-03-28 04:00', 2, '2027-03-28', false, '2027-03-29T02:00:00+02:00' ),
			'repeated hour, first'  => array( '2027-10-31T02:30:00+02:00', 2, '2027-10-31', true, '2027-10-31T02:00:00+02:00' ),
			'repeated hour, second' => array( '2027-10-31T02:30:00+01:00', 2, '2027-10-31', false, '2027-11-01T02:00:00+01:00' ),
			'hour after a skip'     => array( '2027-03-28 09:30', 9, '2027-03-28', true, '2027-03-28T09:00:00+02:00' ),
		);
	}

	/**
	 * The window opens on or after the date, for one local hour.
	 *
	 * @param string $moment    Local moment.
	 * @param int    $hour      Preferred hour.
	 * @param string $send_date Date.
	 * @param bool   $open      Whether the window is open.
	 * @param string $next      Start of the window used.
	 */
	#[DataProvider( 'moments' )]
	public function test_window( $moment, $hour, $send_date, $open, $next ) {
		$this->assertSame( $open, SendWindow::is_open( self::at( $moment ), $hour, $send_date ) );
		$this->assertSame( $next, SendWindow::next( self::at( $moment ), $hour, $send_date )->format( DATE_ATOM ) );
	}

	/**
	 * A gap of half an hour leaves the rest of the preferred hour.
	 */
	public function test_half_hour_gap() {
		$window = SendWindow::on( '2027-10-03', 2, new DateTimeZone( 'Australia/Lord_Howe' ) );
		$this->assertSame( '02:30', $window['start']->format( 'H:i' ) );
		$this->assertSame( '03:00', $window['end']->format( 'H:i' ) );
	}

	/**
	 * Only calendar dates are accepted.
	 */
	public function test_valid_date() {
		$this->assertTrue( SendWindow::valid_date( '2028-02-29' ) );
		foreach ( array( '2027-02-29', '2027-2-9', "2027-02-09\n", '', null, 20270209 ) as $value ) {
			$this->assertFalse( SendWindow::valid_date( $value ) );
		}
	}
}
