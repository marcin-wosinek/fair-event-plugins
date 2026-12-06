<?php
/**
 * SalesSummaryRenderer tests
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Notifications;

use FairEvents\Notifications\SalesSummaryRenderer;
use PHPUnit\Framework\TestCase;

/**
 * The compact per-event layout (#2615): each event's name heads its own
 * group of four labelled figures, so figures stay associated with their
 * event and label at any width.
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
	 * A report event.
	 *
	 * @param string $title          Decoded title.
	 * @param int    $period_tickets Tickets in the period.
	 * @param array  $period_revenue Period revenue.
	 * @param int    $total_tickets  Tickets to date.
	 * @param array  $total_revenue  Revenue to date.
	 * @param bool   $series         Whether it is a series.
	 * @return array
	 */
	private static function event( $title, $period_tickets, array $period_revenue, $total_tickets, array $total_revenue, $series = false ) {
		return array(
			'title'          => $title,
			'is_series'      => $series,
			'period_tickets' => $period_tickets,
			'period_revenue' => $period_revenue,
			'total_tickets'  => $total_tickets,
			'total_revenue'  => $total_revenue,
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
	 * Each event's heading and its labelled figures, read from the HTML.
	 *
	 * @param string $html Email content.
	 * @return array<string, array<string, string>> Figures by label, by event heading.
	 */
	private static function events( $html ) {
		$document = new \DOMDocument();
		$document->loadHTML( '<?xml encoding="utf-8"?><div>' . $html . '</div>', LIBXML_NOERROR | LIBXML_NOWARNING );

		$events = array();
		foreach ( $document->getElementsByTagName( 'tbody' ) as $group ) {
			$heading = null;
			foreach ( $group->getElementsByTagName( 'tr' ) as $row ) {
				$header = $row->getElementsByTagName( 'th' )->item( 0 );
				$cell   = $row->getElementsByTagName( 'td' )->item( 0 );
				if ( 'rowgroup' === $header->getAttribute( 'scope' ) ) {
					$heading            = self::text( $header );
					$events[ $heading ] = array();
					continue;
				}
				self::assertSame( 'row', $header->getAttribute( 'scope' ) );
				$events[ $heading ][ self::text( $header ) ] = self::text( $cell );
			}
		}
		return $events;
	}

	/** Each event's four figures sit under its name, with their labels. */
	public function test_each_event_groups_its_labelled_figures() {
		$html = SalesSummaryRenderer::compose( self::report() )['html'];

		$this->assertSame(
			array(
				'Salsa & Bachata <Weekend> Intensive: Beginners to Advanced Social Dancing' => array(
					'Tickets sold'    => '12',
					'Paid revenue'    => SalesSummaryRenderer::revenue( self::revenue( 1234567.5 ) ),
					'Tickets to date' => '148',
					'Revenue to date' => SalesSummaryRenderer::revenue( self::revenue( 98765432.1, 'incomplete' ) ),
				),
				'Tuesday Lindy Hop (series)' => array(
					'Tickets sold'    => '3',
					'Paid revenue'    => SalesSummaryRenderer::revenue( self::revenue( 45.0 ) ),
					'Tickets to date' => '61',
					'Revenue to date' => SalesSummaryRenderer::revenue( self::revenue( 915.0 ) ),
				),
				'Jazz night'                 => array(
					'Tickets sold'    => '1',
					'Paid revenue'    => 'Not available',
					'Tickets to date' => '9',
					'Revenue to date' => 'Not available',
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
		$this->assertSame( 24, $cells );
	}
}
