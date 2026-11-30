<?php
/**
 * ThankYouMessage due-time tests.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

use FairEvents\Notifications\ThankYouDispatcher;
use FairEvents\Services\ThankYouMessage;
use PHPUnit\Framework\TestCase;

/**
 * When a post-event thank-you becomes due (#2548): the configured end in
 * the site's time zone, midnight after an all-day event's last day, and no
 * due time for a timed event without an end time; which occurrences an
 * enabled message covers; and the retry backoff.
 */
class ThankYouMessageTest extends TestCase {

	/**
	 * Site time zone Europe/Madrid.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_timezone'] = 'Europe/Madrid';
	}

	/**
	 * Back to UTC.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['_fair_test_timezone'] );
	}

	/**
	 * Canonical timing.
	 *
	 * @param array $timing Overrides.
	 * @return array
	 */
	private static function timing( array $timing ) {
		return array_merge(
			array(
				'start_date' => '2026-07-04',
				'end_date'   => '2026-07-04',
				'start_time' => '19:00:00',
				'end_time'   => '21:00:00',
				'all_day'    => false,
			),
			$timing
		);
	}

	/**
	 * Timed event is due at its local end.
	 *
	 * @return void
	 */
	public function test_timed_event_is_due_at_its_local_end() {
		$timing = self::timing( array() );

		$this->assertSame( '2026-07-04 21:00:00', ThankYouMessage::due_local( $timing ) );
		// 21:00 in Madrid summer time is 19:00 UTC.
		$this->assertSame( gmmktime( 19, 0, 0, 7, 4, 2026 ), ThankYouMessage::due_timestamp( $timing ) );
		$this->assertSame( ThankYouMessage::AVAILABLE, ThankYouMessage::timing_availability( $timing ) );
	}

	/**
	 * Overnight event is due on its end date.
	 *
	 * @return void
	 */
	public function test_overnight_event_is_due_on_its_end_date() {
		$timing = self::timing(
			array(
				'end_date'   => '2026-07-05',
				'start_time' => '22:00:00',
				'end_time'   => '02:00:00',
			)
		);

		$this->assertSame( '2026-07-05 02:00:00', ThankYouMessage::due_local( $timing ) );
	}

	/**
	 * Explicit midnight end is kept.
	 *
	 * @return void
	 */
	public function test_explicit_midnight_end_is_kept() {
		$timing = self::timing(
			array(
				'end_date' => '2026-07-05',
				'end_time' => '00:00:00',
			)
		);

		$this->assertSame( '2026-07-05 00:00:00', ThankYouMessage::due_local( $timing ) );
	}

	/**
	 * All day event is due at midnight after its last day.
	 *
	 * @return void
	 */
	public function test_all_day_event_is_due_at_midnight_after_its_last_day() {
		$timing = self::timing(
			array(
				'end_date'   => '2026-07-06',
				'start_time' => null,
				'end_time'   => null,
				'all_day'    => true,
			)
		);

		$this->assertSame( '2026-07-07 00:00:00', ThankYouMessage::due_local( $timing ) );
	}

	/**
	 * All day event across a daylight saving change.
	 *
	 * @return void
	 */
	public function test_all_day_event_across_a_daylight_saving_change() {
		// Madrid moves to winter time in the night of 24–25 October 2026.
		$timing = self::timing(
			array(
				'start_date' => '2026-10-24',
				'end_date'   => '2026-10-25',
				'start_time' => null,
				'end_time'   => null,
				'all_day'    => true,
			)
		);

		$this->assertSame( '2026-10-26 00:00:00', ThankYouMessage::due_local( $timing ) );
		// Midnight in CET (UTC+1) is 23:00 UTC the day before.
		$this->assertSame( gmmktime( 23, 0, 0, 10, 25, 2026 ), ThankYouMessage::due_timestamp( $timing ) );
	}

	/**
	 * Timed event without end time has no due time.
	 *
	 * @return void
	 */
	public function test_timed_event_without_end_time_has_no_due_time() {
		$timing = self::timing( array( 'end_time' => null ) );

		$this->assertNull( ThankYouMessage::due_local( $timing ) );
		$this->assertNull( ThankYouMessage::due_timestamp( $timing ) );
		$this->assertSame( ThankYouMessage::UNAVAILABLE_NO_END_TIME, ThankYouMessage::timing_availability( $timing ) );
	}

	/**
	 * End time without start time is enough.
	 *
	 * @return void
	 */
	public function test_end_time_without_start_time_is_enough() {
		$timing = self::timing( array( 'start_time' => null ) );

		$this->assertSame( '2026-07-04 21:00:00', ThankYouMessage::due_local( $timing ) );
	}

	/**
	 * Undated event has no due time.
	 *
	 * @return void
	 */
	public function test_undated_event_has_no_due_time() {
		$timing = array(
			'start_date' => null,
			'end_date'   => null,
			'start_time' => null,
			'end_time'   => null,
			'all_day'    => false,
		);

		$this->assertNull( ThankYouMessage::due_local( $timing ) );
		$this->assertSame( ThankYouMessage::UNAVAILABLE_UNDATED, ThankYouMessage::timing_availability( $timing ) );
	}

	/**
	 * Rescheduling moves the due time.
	 *
	 * @return void
	 */
	public function test_rescheduling_moves_the_due_time() {
		$before = ThankYouMessage::due_timestamp( self::timing( array() ) );
		$after  = ThankYouMessage::due_timestamp(
			self::timing(
				array(
					'start_date' => '2026-07-11',
					'end_date'   => '2026-07-11',
				)
			)
		);

		$this->assertSame( 7 * DAY_IN_SECONDS, $after - $before );
	}

	/**
	 * Covers only occurrences ending after delivery was enabled.
	 *
	 * @return void
	 */
	public function test_covers_only_occurrences_ending_after_delivery_was_enabled() {
		$due = gmmktime( 19, 0, 0, 7, 4, 2026 );

		$this->assertTrue( ThankYouMessage::covers( $due, '2026-07-04 18:59:59' ) );
		$this->assertFalse( ThankYouMessage::covers( $due, '2026-07-04 19:00:00' ) );
		$this->assertFalse( ThankYouMessage::covers( $due, '2026-07-05 08:00:00' ) );
		$this->assertFalse( ThankYouMessage::covers( $due, null ) );
		$this->assertFalse( ThankYouMessage::covers( null, '2026-07-01 00:00:00' ) );
	}

	/**
	 * Retry backoff doubles.
	 *
	 * @return void
	 */
	public function test_retry_backoff_doubles() {
		$this->assertSame( 15 * MINUTE_IN_SECONDS, ThankYouDispatcher::retry_delay( 1 ) );
		$this->assertSame( 30 * MINUTE_IN_SECONDS, ThankYouDispatcher::retry_delay( 2 ) );
		$this->assertSame( 60 * MINUTE_IN_SECONDS, ThankYouDispatcher::retry_delay( 3 ) );
	}
}
