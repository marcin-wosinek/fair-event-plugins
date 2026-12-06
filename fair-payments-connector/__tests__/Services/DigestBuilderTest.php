<?php
/**
 * DigestBuilder Tests
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\Tests\Services;

use PHPUnit\Framework\TestCase;
use FairPaymentsConnector\Services\DigestBuilder;

/**
 * Unit tests for DigestBuilder — summary line and body concatenation.
 */
class DigestBuilderTest extends TestCase {

	/**
	 * Builder under test.
	 *
	 * @var DigestBuilder
	 */
	private DigestBuilder $builder;

	/**
	 * Build a fresh builder.
	 */
	protected function setUp(): void {
		$this->builder                                = new DigestBuilder();
		$GLOBALS['_fair_test_timezone']               = 'Europe/Madrid';
		$GLOBALS['_fair_test_options']['date_format'] = 'F j, Y';
	}

	/**
	 * Restore the default site timezone and date format.
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['_fair_test_timezone'], $GLOBALS['_fair_test_options']['date_format'] );
	}

	/**
	 * A queue row recorded at a UTC time.
	 *
	 * @param string $rendered_text Message body.
	 * @param string $amount        Amount.
	 * @param string $currency      Currency code.
	 * @param string $created_at    UTC queue time.
	 * @return object
	 */
	private function recorded( string $rendered_text, string $amount, string $currency, string $created_at ): object {
		$row             = $this->row( $rendered_text, $amount, $currency );
		$row->created_at = $created_at;
		return $row;
	}

	/**
	 * A site-local day as a reporting window.
	 *
	 * @param string $date Site-local date (Y-m-d).
	 * @return \DateTimeImmutable[] Its midnight and the next day's.
	 */
	private function day( string $date ): array {
		$start = new \DateTimeImmutable( $date . ' 00:00:00', wp_timezone() );
		return array( $start, $start->modify( '+1 day' ) );
	}

	/**
	 * Build a daily digest for a site-local day.
	 *
	 * @param object[] $rows Queue rows.
	 * @param string   $date Site-local reporting date (Y-m-d).
	 * @return string
	 */
	private function daily( array $rows, string $date ): string {
		list( $start, $end ) = $this->day( $date );
		return $this->builder->build_daily( $rows, $start, $end );
	}

	/**
	 * The text of one section, from its heading up to the next heading.
	 *
	 * @param string $text    Digest text.
	 * @param string $heading Section heading.
	 * @return string
	 */
	private function section( string $text, string $heading ): string {
		$from = strpos( $text, '<b>' . $heading . '</b>' );
		$this->assertNotFalse( $from, 'Missing section: ' . $heading );
		$next = strpos( $text, '<b>', $from + 3 );
		return false === $next ? substr( $text, $from ) : substr( $text, $from, $next - $from );
	}

	/**
	 * A queue row.
	 *
	 * @param string $rendered_text Message body.
	 * @param string $amount        Amount.
	 * @param string $currency      Currency code.
	 * @return object
	 */
	private function row( string $rendered_text, string $amount, string $currency ): object {
		return (object) array(
			'rendered_text' => $rendered_text,
			'amount'        => $amount,
			'currency'      => $currency,
		);
	}

	/**
	 * One sale uses the singular.
	 */
	public function test_single_row_summary_singular() {
		$result = $this->builder->build( array( $this->row( 'body', '10.00', 'EUR' ) ) );
		$this->assertStringContainsString( '1 sale', $result );
	}

	/**
	 * Several sales use the plural.
	 */
	public function test_multiple_rows_summary_plural() {
		$rows   = array(
			$this->row( 'a', '10.00', 'EUR' ),
			$this->row( 'b', '20.00', 'EUR' ),
		);
		$result = $this->builder->build( $rows );
		$this->assertStringContainsString( '2 sales', $result );
	}

	/**
	 * Totals are grouped by currency.
	 */
	public function test_totals_per_currency() {
		$rows   = array(
			$this->row( 'a', '10.00', 'EUR' ),
			$this->row( 'b', '5.50', 'EUR' ),
			$this->row( 'c', '20.00', 'USD' ),
		);
		$result = $this->builder->build( $rows );
		$this->assertStringContainsString( '15.50 EUR', $result );
		$this->assertStringContainsString( '20.00 USD', $result );
	}

	/**
	 * Every sale's body is included.
	 */
	public function test_body_rows_are_included() {
		$rows   = array(
			$this->row( 'First transaction body', '10.00', 'EUR' ),
			$this->row( 'Second transaction body', '5.00', 'EUR' ),
		);
		$result = $this->builder->build( $rows );
		$this->assertStringContainsString( 'First transaction body', $result );
		$this->assertStringContainsString( 'Second transaction body', $result );
	}

	/**
	 * No rows still produce a summary.
	 */
	public function test_empty_rows_returns_zero_sales() {
		$result = $this->builder->build( array() );
		$this->assertStringContainsString( '0 sales', $result );
	}

	/**
	 * Rows without a currency are counted but not totalled.
	 */
	public function test_rows_without_currency_excluded_from_totals() {
		$rows   = array(
			$this->row( 'body', '10.00', '' ),
		);
		$result = $this->builder->build( $rows );
		$this->assertStringContainsString( '1 sale', $result );
		$this->assertStringNotContainsString( '·', $result );
	}

	/**
	 * The summary carries the exact count and one total per currency, and every
	 * transaction body appears exactly once.
	 */
	public function test_digest_has_exact_count_totals_and_each_body_once() {
		$rows = array(
			$this->row( 'Body A', '10.00', 'EUR' ),
			$this->row( 'Body B', '5.50', 'EUR' ),
			$this->row( 'Body C', '20.00', 'USD' ),
			$this->row( 'Body D', '7.25', 'PLN' ),
		);

		$result = $this->builder->build( $rows );

		$this->assertStringStartsWith( '4 sales · 15.50 EUR, 20.00 USD, 7.25 PLN', $result );
		foreach ( array( 'Body A', 'Body B', 'Body C', 'Body D' ) as $body ) {
			$this->assertSame( 1, substr_count( $result, $body ), $body );
		}
	}

	/**
	 * A payment recorded during the reporting day counts toward that day,
	 * whenever its signup was (the signup date lives in the body only).
	 */
	public function test_older_signup_paid_on_the_reporting_day_counts_for_that_day() {
		$text = $this->daily(
			array( $this->recorded( 'Signup Nov 29, paid Dec 1', '25.00', 'EUR', '2026-12-01 10:00:00' ) ),
			'2026-12-01'
		);

		$day = $this->section( $text, 'Payments recorded on December 1, 2026' );
		$this->assertStringContainsString( '1 payment, totalling 25.00 EUR.', $day );
		$this->assertStringContainsString( 'Signup Nov 29, paid Dec 1', $day );
		$this->assertStringNotContainsString( 'Late deliveries', $text );
	}

	/**
	 * An older payment is shown as a late delivery with its recorded date and
	 * stays out of the reporting day's subtotal.
	 */
	public function test_older_payment_is_a_late_delivery_outside_the_subtotal() {
		$text = $this->daily(
			array(
				$this->recorded( 'Late sale', '25.00', 'EUR', '2026-11-29 18:00:00' ),
				$this->recorded( 'Sale A', '20.00', 'EUR', '2026-12-01 09:00:00' ),
				$this->recorded( 'Sale B', '20.00', 'EUR', '2026-12-01 17:00:00' ),
			),
			'2026-12-01'
		);

		$this->assertStringStartsWith( '<b>Payments recorded on December 1, 2026</b>' . "\n" . '2 payments, totalling 40.00 EUR.', $text );

		$day = $this->section( $text, 'Payments recorded on December 1, 2026' );
		$this->assertStringContainsString( 'Sale A', $day );
		$this->assertStringContainsString( 'Sale B', $day );
		$this->assertStringNotContainsString( 'Late sale', $day );

		$late = $this->section( $text, 'Late deliveries' );
		$this->assertStringContainsString( '1 payment, totalling 25.00 EUR. Recorded before December 1, 2026 and delivered late. Not included in the December 1, 2026 total.', $late );
		$this->assertStringContainsString( 'Recorded on November 29, 2026' . "\n" . 'Late sale', $late );

		foreach ( array( 'Late sale', 'Sale A', 'Sale B' ) as $body ) {
			$this->assertSame( 1, substr_count( $text, $body ), $body );
		}
	}

	/**
	 * The day starts and ends at site-local midnight, not UTC midnight:
	 * Madrid is UTC+1 in December.
	 */
	public function test_reporting_day_follows_site_local_midnight() {
		$text = $this->daily(
			array(
				$this->recorded( 'Before start', '1.00', 'EUR', '2026-11-30 22:59:59' ),
				$this->recorded( 'At start', '2.00', 'EUR', '2026-11-30 23:00:00' ),
				$this->recorded( 'Before end', '4.00', 'EUR', '2026-12-01 22:59:59' ),
				$this->recorded( 'At end', '8.00', 'EUR', '2026-12-01 23:00:00' ),
			),
			'2026-12-01'
		);

		$day = $this->section( $text, 'Payments recorded on December 1, 2026' );
		$this->assertStringContainsString( '2 payments, totalling 6.00 EUR.', $day );
		$this->assertStringContainsString( 'At start', $day );
		$this->assertStringContainsString( 'Before end', $day );

		$late = $this->section( $text, 'Late deliveries' );
		$this->assertStringContainsString( 'Recorded on November 30, 2026' . "\n" . 'Before start', $late );

		$next = $this->section( $text, 'Payments recorded on December 2, 2026' );
		$this->assertStringContainsString( '1 payment, totalling 8.00 EUR. Not included in the December 1, 2026 total.', $next );
		$this->assertStringContainsString( 'At end', $next );
	}

	/**
	 * On the spring-forward day (23 hours in Madrid) the day ends at the
	 * next local midnight, 22:00 UTC.
	 */
	public function test_daylight_saving_day_keeps_its_local_boundaries() {
		$text = $this->daily(
			array(
				$this->recorded( 'First', '1.00', 'EUR', '2026-03-28 23:00:00' ),
				$this->recorded( 'Last', '2.00', 'EUR', '2026-03-29 21:59:59' ),
				$this->recorded( 'Next day', '4.00', 'EUR', '2026-03-29 22:00:00' ),
			),
			'2026-03-29'
		);

		$day = $this->section( $text, 'Payments recorded on March 29, 2026' );
		$this->assertStringContainsString( '2 payments, totalling 3.00 EUR.', $day );
		$this->assertStringContainsString( 'Next day', $this->section( $text, 'Payments recorded on March 30, 2026' ) );
	}

	/**
	 * The reporting day totals each currency separately.
	 */
	public function test_daily_totals_per_currency() {
		$text = $this->daily(
			array(
				$this->recorded( 'a', '20.00', 'EUR', '2026-12-01 09:00:00' ),
				$this->recorded( 'b', '5.50', 'USD', '2026-12-01 10:00:00' ),
				$this->recorded( 'c', '20.00', 'EUR', '2026-12-01 11:00:00' ),
				$this->recorded( 'late', '99.00', 'PLN', '2026-11-20 11:00:00' ),
			),
			'2026-12-01'
		);

		$this->assertStringContainsString( '3 payments, totalling 40.00 EUR, 5.50 USD.', $this->section( $text, 'Payments recorded on December 1, 2026' ) );
		$this->assertStringContainsString( '1 payment, totalling 99.00 PLN.', $this->section( $text, 'Late deliveries' ) );
	}

	/**
	 * With only other days' payments the reporting day still shows, at zero.
	 */
	public function test_reporting_day_shows_zero_when_all_payments_are_from_other_days() {
		$text = $this->daily(
			array(
				$this->recorded( 'Late', '25.00', 'EUR', '2026-11-29 10:00:00' ),
				$this->recorded( 'Today', '10.00', 'EUR', '2026-12-02 08:00:00' ),
			),
			'2026-12-01'
		);

		$this->assertStringStartsWith( '<b>Payments recorded on December 1, 2026</b>' . "\n" . '0 payments.' . "\n\n" . '<b>Late deliveries</b>', $text );
		$this->assertStringContainsString( 'Today', $this->section( $text, 'Payments recorded on December 2, 2026' ) );
	}

	/**
	 * A row whose queue time can't be read is never dropped: it is a late
	 * delivery with an unknown date.
	 */
	public function test_unreadable_recorded_time_is_a_late_delivery() {
		$text = $this->daily( array( $this->recorded( 'Mystery', '3.00', 'EUR', 'not a date' ) ), '2026-12-01' );

		$this->assertStringContainsString( 'Recorded on an unknown date' . "\n" . 'Mystery', $this->section( $text, 'Late deliveries' ) );
	}
}
