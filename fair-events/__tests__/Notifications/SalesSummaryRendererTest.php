<?php
/**
 * SalesSummaryRenderer tests
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Notifications;

use FairEvents\Notifications\SalesSummaryRenderer;
use FairEvents\Services\PaymentMode;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * The compact per-event layout (#2615): each event's name heads its own
 * group of four labelled figures, so figures stay associated with their
 * event and label at any width. Figures are split by payment mode (#2705):
 * Production always, Test and Unknown when they have activity.
 */
class SalesSummaryRendererTest extends TestCase {

	/**
	 * Use the site timezone the period labels read.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options']  = array();
		$GLOBALS['_fair_test_timezone'] = 'Europe/Madrid';
	}

	/**
	 * Clean up.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['_fair_test_timezone'] );
	}

	/**
	 * A revenue summary.
	 *
	 * @param float|null $total    Amount.
	 * @param string     $state    State.
	 * @param string[]   $excluded Excluded currencies.
	 * @return array
	 */
	private static function revenue( $total, $state = 'available', array $excluded = array() ) {
		return array(
			'state'               => $state,
			'total'               => $total,
			'currency'            => 'EUR',
			'excluded_currencies' => $excluded,
		);
	}

	/**
	 * One mode's figures.
	 *
	 * @param int   $period_tickets Tickets in the period.
	 * @param array $period_revenue Period revenue.
	 * @param int   $total_tickets  Tickets to date.
	 * @param array $total_revenue  Revenue to date.
	 * @return array
	 */
	private static function figures( $period_tickets, array $period_revenue, $total_tickets, array $total_revenue ) {
		return array(
			'period_tickets' => $period_tickets,
			'period_revenue' => $period_revenue,
			'total_tickets'  => $total_tickets,
			'total_revenue'  => $total_revenue,
		);
	}

	/**
	 * A report event with production figures, and test or unknown figures
	 * when given.
	 *
	 * @param string $title          Decoded title.
	 * @param int    $period_tickets Tickets in the period.
	 * @param array  $period_revenue Period revenue.
	 * @param int    $total_tickets  Tickets to date.
	 * @param array  $total_revenue  Revenue to date.
	 * @param bool   $series         Whether it is a series.
	 * @param array  $others         Figures by other mode.
	 * @return array
	 */
	private static function event( $title, $period_tickets, array $period_revenue, $total_tickets, array $total_revenue, $series = false, array $others = array() ) {
		$none = self::figures( 0, self::revenue( 0.0 ), 0, self::revenue( 0.0 ) );
		return array(
			'title'     => $title,
			'is_series' => $series,
			'modes'     => array(
				PaymentMode::PRODUCTION => self::figures( $period_tickets, $period_revenue, $total_tickets, $total_revenue ),
				PaymentMode::TEST       => $others[ PaymentMode::TEST ] ?? $none,
				PaymentMode::UNKNOWN    => $others[ PaymentMode::UNKNOWN ] ?? $none,
			),
		);
	}

	/**
	 * A single-organizer report of some events.
	 *
	 * @param array[] $events Events.
	 * @return array
	 */
	private static function single( array $events ) {
		return array(
			'key'       => 'default',
			'central'   => false,
			'frequency' => 'daily',
			'period'    => array(
				'start' => '2026-12-07',
				'end'   => '2026-12-07',
			),
			'organizer' => array(
				'id'   => 'default',
				'name' => 'La Mutable',
			),
			'groups'    => array(
				array(
					'organizer' => array(
						'id'   => 'default',
						'name' => 'La Mutable',
					),
					'events'    => $events,
				),
			),
			'empty'     => false,
		);
	}

	/**
	 * An all-organizers report with two organizers' events and an empty
	 * organizer.
	 *
	 * @return array
	 */
	private static function report() {
		return array(
			'key'       => 'central',
			'central'   => true,
			'frequency' => 'weekly',
			'period'    => array(
				'start' => '2026-11-09',
				'end'   => '2026-11-15',
			),
			'organizer' => array(
				'id'   => 'central',
				'name' => 'All',
			),
			'groups'    => array(
				array(
					'organizer' => array(
						'id'   => 'a',
						'name' => 'Riverside Dance',
					),
					'events'    => array(
						self::event( 'Salsa & Bachata <Weekend> Intensive: Beginners to Advanced Social Dancing', 12, self::revenue( 1234567.5 ), 148, self::revenue( 98765432.1, 'incomplete', array( 'USD' ) ) ),
						self::event( 'Tuesday Lindy Hop', 3, self::revenue( 45.0 ), 61, self::revenue( 915.0 ), true ),
					),
				),
				array(
					'organizer' => array(
						'id'   => 'b',
						'name' => 'Harbour Music',
					),
					'events'    => array(
						self::event( 'Jazz night', 1, self::revenue( null, 'unavailable' ), 9, self::revenue( null, 'unavailable' ) ),
					),
				),
				array(
					'organizer' => array(
						'id'   => 'c',
						'name' => 'Book Circle',
					),
					'events'    => array(),
				),
			),
			'empty'     => false,
		);
	}

	/**
	 * A node's trimmed text.
	 *
	 * @param \DOMNode $node Node.
	 * @return string
	 */
	private static function text( \DOMNode $node ) {
		return trim( $node->textContent ); // phpcs:ignore WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- DOM API.
	}

	/**
	 * Each event's heading and, per payment mode label, its labelled
	 * figures, read from the HTML; a test-only note under `note`.
	 *
	 * @param string $html Email content.
	 * @return array<string, array> Figures by label, by mode label, by event heading.
	 */
	private static function events( $html ) {
		$document = new \DOMDocument();
		$document->loadHTML( '<?xml encoding="utf-8"?><div>' . $html . '</div>', LIBXML_NOERROR | LIBXML_NOWARNING );

		$events = array();
		foreach ( $document->getElementsByTagName( 'tbody' ) as $group ) {
			$heading = null;
			$mode    = null;
			foreach ( $group->getElementsByTagName( 'tr' ) as $row ) {
				$header = $row->getElementsByTagName( 'th' )->item( 0 );
				$cell   = $row->getElementsByTagName( 'td' )->item( 0 );
				if ( $header && 'rowgroup' === $header->getAttribute( 'scope' ) ) {
					$heading            = self::text( $header );
					$events[ $heading ] = array();
					continue;
				}
				if ( ! $header ) {
					self::assertSame( '2', $cell->getAttribute( 'colspan' ) );
					if ( 'Only test payments in this period.' === self::text( $cell ) ) {
						$events[ $heading ]['note'] = self::text( $cell );
						continue;
					}
					$mode                        = self::text( $cell );
					$events[ $heading ][ $mode ] = array();
					continue;
				}
				self::assertSame( 'row', $header->getAttribute( 'scope' ) );
				$events[ $heading ][ $mode ][ self::text( $header ) ] = self::text( $cell );
			}
		}
		return $events;
	}

	/**
	 * Four figures as the email shows them.
	 *
	 * @param int   $period_tickets Tickets in the period.
	 * @param array $period_revenue Period revenue.
	 * @param int   $total_tickets  Tickets to date.
	 * @param array $total_revenue  Revenue to date.
	 * @return array<string, string>
	 */
	private static function shown( $period_tickets, array $period_revenue, $total_tickets, array $total_revenue ) {
		return array(
			'Tickets sold'    => (string) $period_tickets,
			'Paid revenue'    => SalesSummaryRenderer::revenue( $period_revenue ),
			'Tickets to date' => (string) $total_tickets,
			'Revenue to date' => SalesSummaryRenderer::revenue( $total_revenue ),
		);
	}

	/** Each event's four figures sit under its name, with their labels. */
	public function test_each_event_groups_its_labelled_figures() {
		$html = SalesSummaryRenderer::compose( self::report() )['html'];

		$this->assertSame(
			array(
				'Salsa & Bachata <Weekend> Intensive: Beginners to Advanced Social Dancing' => array(
					'Production' => self::shown( 12, self::revenue( 1234567.5 ), 148, self::revenue( 98765432.1, 'incomplete' ) ),
				),
				'Tuesday Lindy Hop (series)' => array(
					'Production' => self::shown( 3, self::revenue( 45.0 ), 61, self::revenue( 915.0 ) ),
				),
				'Jazz night'                 => array(
					'Production' => array(
						'Tickets sold'    => '1',
						'Paid revenue'    => 'Not available',
						'Tickets to date' => '9',
						'Revenue to date' => 'Not available',
					),
				),
			),
			self::events( $html )
		);
		$this->assertStringContainsString( '(incomplete)', SalesSummaryRenderer::revenue( self::revenue( 1.0, 'incomplete' ) ) );
	}

	/** Decoded titles are escaped once: no markup, no double encoding. */
	public function test_titles_are_escaped_once() {
		$html = SalesSummaryRenderer::compose( self::report() )['html'];

		$this->assertStringContainsString( 'Salsa &amp; Bachata &lt;Weekend&gt; Intensive', $html );
		$this->assertStringNotContainsString( '&amp;amp;', $html );
		$this->assertStringNotContainsString( '<Weekend>', $html );
	}

	/** Organizer headings, the empty-group message and the notes remain. */
	public function test_keeps_headings_empty_groups_and_notes() {
		$html = SalesSummaryRenderer::compose( self::report() )['html'];

		foreach ( array( 'Riverside Dance', 'Harbour Music', 'Book Circle', 'No sales in this period.' ) as $text ) {
			$this->assertStringContainsString( $text, $html );
		}
		$this->assertLessThan( strpos( $html, 'Harbour Music' ), strpos( $html, 'Tuesday Lindy Hop' ) );
		$this->assertStringContainsString( 'not converted or included: USD.', $html );
		$this->assertStringContainsString( 'Incomplete: some paid money', $html );
		$this->assertStringContainsString( 'payment information can’t be read', $html );
	}

	/** Labels and amounts wrap only between words, never letter by letter. */
	public function test_figures_wrap_between_words() {
		$document = new \DOMDocument();
		$document->loadHTML( '<?xml encoding="utf-8"?><div>' . SalesSummaryRenderer::compose( self::report() )['html'] . '</div>', LIBXML_NOERROR | LIBXML_NOWARNING );

		$cells = 0;
		foreach ( array( 'th', 'td' ) as $tag ) {
			foreach ( $document->getElementsByTagName( $tag ) as $cell ) {
				if ( 'rowgroup' === $cell->getAttribute( 'scope' ) ) {
					continue;
				}
				++$cells;
				$this->assertStringContainsString( 'word-break: normal;', $cell->getAttribute( 'style' ) );
			}
		}
		// Per event: the mode label and four labelled figures.
		$this->assertSame( 27, $cells );
	}

	/**
	 * Production, Test and Unknown each show only their own figures, in
	 * that order, with notes on what Test and Unknown mean.
	 *
	 * @param bool $central Whether it is the all-organizers summary.
	 */
	#[DataProvider( 'layouts' )]
	public function test_mixed_modes_show_separate_figures( $central ) {
		$event  = self::event(
			'Forró night',
			2,
			self::revenue( 40.0 ),
			10,
			self::revenue( 200.0 ),
			false,
			array(
				PaymentMode::TEST    => self::figures( 1, self::revenue( 20.0 ), 3, self::revenue( 60.0 ) ),
				PaymentMode::UNKNOWN => self::figures( 0, self::revenue( 0.0 ), 4, self::revenue( 80.0 ) ),
			)
		);
		$report = $central ? self::report() : self::single( array( $event ) );
		if ( $central ) {
			$report['groups'][2]['events'] = array( $event );
		}
		$html = SalesSummaryRenderer::compose( $report )['html'];

		$this->assertSame(
			array(
				'Production'           => self::shown( 2, self::revenue( 40.0 ), 10, self::revenue( 200.0 ) ),
				'Test payments'        => self::shown( 1, self::revenue( 20.0 ), 3, self::revenue( 60.0 ) ),
				'Unknown payment mode' => self::shown( 0, self::revenue( 0.0 ), 4, self::revenue( 80.0 ) ),
			),
			self::events( $html )['Forró night']
		);
		$this->assertStringContainsString( 'They are not real sales and are not counted in production figures.', $html );
		$this->assertStringContainsString( 'They are not counted in production or test figures.', $html );
		$this->assertStringNotContainsString( 'Only test payments in this period.', $html );
		$this->assertStringNotContainsString( 'Every sale in this period was a test payment.', $html );
	}

	/**
	 * Both layouts: single organizer and all organizers.
	 *
	 * @return array[]
	 */
	public static function layouts() {
		return array(
			'single organizer' => array( false ),
			'all organizers'   => array( true ),
		);
	}

	/**
	 * A period with only test activity says so, for the event and for the
	 * summary, even when the event has production sales to date; its
	 * production figures for the period are zero.
	 */
	public function test_test_only_period_is_identified() {
		$event = self::event(
			'Kizomba social',
			0,
			self::revenue( 0.0 ),
			7,
			self::revenue( 140.0 ),
			false,
			array( PaymentMode::TEST => self::figures( 2, self::revenue( 30.0 ), 2, self::revenue( 30.0 ) ) )
		);
		$html  = SalesSummaryRenderer::compose( self::single( array( $event ) ) )['html'];

		$this->assertSame(
			array(
				'note'          => 'Only test payments in this period.',
				'Production'    => self::shown( 0, self::revenue( 0.0 ), 7, self::revenue( 140.0 ) ),
				'Test payments' => self::shown( 2, self::revenue( 30.0 ), 2, self::revenue( 30.0 ) ),
			),
			self::events( $html )['Kizomba social']
		);
		$this->assertStringContainsString( 'Every sale in this period was a test payment. Production figures for the period are zero.', $html );
		$this->assertStringNotContainsString( 'Unknown payment mode', $html );

		// Another event with production sales: only the event is test-only.
		$html = SalesSummaryRenderer::compose( self::single( array( $event, self::event( 'Tango', 1, self::revenue( 15.0 ), 1, self::revenue( 15.0 ) ) ) ) )['html'];
		$this->assertStringContainsString( 'Only test payments in this period.', $html );
		$this->assertStringNotContainsString( 'Every sale in this period was a test payment.', $html );
	}

	/** The test-email notice stays distinct from payment-mode labels. */
	public function test_test_email_notice_is_not_a_payment_mode() {
		$email = SalesSummaryRenderer::compose( self::single( array( self::event( 'Tango', 1, self::revenue( 15.0 ), 1, self::revenue( 15.0 ) ) ) ), true );

		$this->assertStringStartsWith( '[Test] ', $email['subject'] );
		$this->assertStringContainsString( 'This is a test email.', $email['html'] );
		$this->assertStringNotContainsString( 'Test payments', $email['html'] );
		$this->assertSame( array( 'Production' ), array_keys( self::events( $email['html'] )['Tango'] ) );
	}
}
