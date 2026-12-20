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
		list( $start ) = $this->day( $date );
		return $this->builder->build_report( $rows, $start )['messages'][0];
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

		$this->assertSame(
			"<b>Payments recorded on December 1, 2026</b>\n1 payment, totalling 25.00 EUR.\n\nSignup Nov 29, paid Dec 1",
			$text
		);
	}

	/**
	 * Overdue days are grouped at site-local midnight (UTC+1 in December), each
	 * with its own totals per currency and each payment once.
	 */
	public function test_overdue_payments_are_grouped_by_local_date() {
		$text = $this->daily(
			array(
				$this->recorded( 'Nov 29 last', '1.00', 'EUR', '2026-11-29 22:59:59' ),
				$this->recorded( 'Nov 30 first', '2.00', 'EUR', '2026-11-29 23:00:00' ),
				$this->recorded( 'Nov 30 last', '4.00', 'USD', '2026-11-30 22:59:59' ),
				$this->recorded( 'Dec 1 first', '8.00', 'EUR', '2026-11-30 23:00:00' ),
			),
			'2026-12-01'
		);

		$this->assertStringContainsString( '1 payment, totalling 1.00 EUR.', $this->section( $text, 'Recorded on November 29, 2026' ) );
		$this->assertStringContainsString( '2 payments, totalling 2.00 EUR, 4.00 USD.', $this->section( $text, 'Recorded on November 30, 2026' ) );
		$this->assertStringContainsString( '1 payment, totalling 8.00 EUR.', $this->section( $text, 'Regular daily report: payments recorded on December 1, 2026' ) );
		foreach ( array( 'Nov 29 last', 'Nov 30 first', 'Nov 30 last', 'Dec 1 first' ) as $body ) {
			$this->assertSame( 1, substr_count( $text, $body ), $body );
		}
	}

	/**
	 * A row whose queue time can't be read is never dropped.
	 */
	public function test_unreadable_recorded_time_is_reported_with_an_unknown_date() {
		$text = $this->daily( array( $this->recorded( 'Mystery', '3.00', 'EUR', 'not a date' ) ), '2026-12-01' );

		$this->assertStringContainsString( 'Mystery', $this->section( $text, 'Recorded on an unknown date' ) );
	}

	/**
	 * Overdue rows, one per day, before December 1, 2026.
	 *
	 * @param int    $days Number of days.
	 * @param string $body Message body.
	 * @return object[]
	 */
	private function backlog( int $days, string $body ): array {
		$rows = array();
		for ( $day = $days; $day >= 1; $day-- ) {
			$rows[] = $this->recorded( $body, '10.00', 'EUR', gmdate( 'Y-m-d H:i:s', strtotime( '2026-12-01 12:00:00 UTC' ) - $day * DAY_IN_SECONDS ) );
		}
		return $rows;
	}

	/**
	 * A report over the limit first drops the individual payments but keeps
	 * every date's count and total.
	 */
	public function test_long_report_is_compacted_into_one_message() {
		$rows   = $this->backlog( 5, str_repeat( 'x', 1000 ) );
		$report = $this->builder->build_report( $rows, $this->day( '2026-12-01' )[0], 4096 );

		$this->assertCount( 1, $report['messages'] );
		$this->assertStringNotContainsString( 'xxx', $report['messages'][0] );
		$this->assertStringContainsString( 'Individual payments are left out', $report['messages'][0] );
		$this->assertSame( 5, substr_count( $report['messages'][0], '1 payment, totalling 10.00 EUR.' ) );

		$this->assertStringContainsString( 'xxx', $this->builder->build_report( $rows, $this->day( '2026-12-01' )[0] )['messages'][0] );
	}

	/**
	 * When the totals alone exceed the limit they are spread over numbered
	 * messages, each within the limit, with every date exactly once.
	 */
	public function test_very_long_report_is_split_into_numbered_messages() {
		$report = $this->builder->build_report( $this->backlog( 200, 'Sale' ), $this->day( '2026-12-01' )[0], 4096 );

		$total = count( $report['messages'] );
		$this->assertGreaterThan( 1, $total );
		foreach ( $report['messages'] as $index => $message ) {
			$this->assertLessThanOrEqual( 4096, DigestBuilder::parsed_length( $message ) );
			$this->assertStringStartsWith( '<b>Catch-up report for May 15, 2026 – November 30, 2026 (' . ( $index + 1 ) . " of {$total})</b>", $message );
		}
		$all = implode( "\n", $report['messages'] );
		$this->assertSame( 200, substr_count( $all, '1 payment, totalling 10.00 EUR.' ) );
		$this->assertSame( 200, preg_match_all( '/<b>(Recorded on [^<]+)<\/b>/', $all, $matches ) );
		$this->assertCount( 200, array_unique( $matches[1] ) );
	}

	/**
	 * Even one day whose currency totals exceed the limit keeps all of them.
	 */
	public function test_one_day_with_too_many_currencies_is_split() {
		$rows = array();
		for ( $i = 100; $i < 160; $i++ ) {
			$rows[] = $this->recorded( 'Sale', '10.00', 'C' . $i, '2026-12-01 10:00:00' );
		}
		$messages = $this->builder->build_report( $rows, $this->day( '2026-12-01' )[0], 400 )['messages'];

		$this->assertGreaterThan( 1, count( $messages ) );
		foreach ( $messages as $message ) {
			$this->assertLessThanOrEqual( 400, DigestBuilder::parsed_length( $message ) );
		}
		$all = implode( "\n", $messages );
		$this->assertStringStartsWith( '<b>Daily payment report (1 of ', $all );
		$this->assertSame( 1, substr_count( $all, '60 payments, totalling' ) );
		for ( $i = 100; $i < 160; $i++ ) {
			$this->assertSame( 1, substr_count( $all, 'C' . $i ) );
		}
	}

	/**
	 * Length is measured the way Telegram does, after parsing the HTML.
	 */
	public function test_parsed_length_ignores_markup_and_decodes_entities() {
		$this->assertSame( 9, DigestBuilder::parsed_length( '<b>a&amp;b</b> <a href="https://example.test">é</a> &lt;🎉' ) );
	}
}
