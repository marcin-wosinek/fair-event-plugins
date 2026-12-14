<?php
/**
 * Tests for operator weekly-summary links.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Tests\Frontend;

use FairEventsExperimental\Frontend\WeeklySummaryPage;
use FairEventsExperimental\Services\SummaryWording;
use FairEventsExperimental\Services\WeeklySummary;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Feed slugs in links, and the links built for each permalink setting.
 */
class WeeklySummaryPageTest extends TestCase {

	/**
	 * Restore the global rewrite object.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		unset( $GLOBALS['wp_rewrite'] );
	}

	/**
	 * Use a fake rewrite object.
	 *
	 * @param bool   $pretty Whether the site uses pretty permalinks.
	 * @param string $root   Permalink root, e.g. 'index.php/'.
	 * @return void
	 */
	private static function permalinks( $pretty, $root = '' ) {
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- test-only fake, removed in tearDown().
		$GLOBALS['wp_rewrite'] = new class( $pretty, $root ) {
			/**
			 * Permalink root.
			 *
			 * @var string
			 */
			public $root;

			/**
			 * Whether pretty permalinks are on.
			 *
			 * @var bool
			 */
			private $pretty;

			/**
			 * Constructor.
			 *
			 * @param bool   $pretty Pretty permalinks.
			 * @param string $root   Permalink root.
			 */
			public function __construct( $pretty, $root ) {
				$this->pretty = $pretty;
				$this->root   = $root;
			}

			/**
			 * Whether pretty permalinks are on.
			 *
			 * @return bool
			 */
			public function using_permalinks() {
				return $this->pretty;
			}
		};
	}

	/**
	 * Slugs a link may carry.
	 *
	 * @return array[]
	 */
	public static function slugs() {
		return array(
			'plain slug'      => array( 'valencia', true ),
			'with digits'     => array( 'acro-valencia-2', true ),
			'empty'           => array( '', false ),
			'uppercase'       => array( 'Valencia', false ),
			'space'           => array( 'acro valencia', false ),
			'path traversal'  => array( '../valencia', false ),
			'query injection' => array( 'valencia&week=2026-W01', false ),
			'not a string'    => array( array( 'valencia' ), false ),
		);
	}

	/**
	 * Only values sanitize_title() leaves unchanged name a feed.
	 *
	 * @param mixed $slug     Slug from the link.
	 * @param bool  $expected Whether it is accepted.
	 * @return void
	 */
	#[DataProvider( 'slugs' )]
	public function test_slug_validation( $slug, $expected ) {
		$this->assertSame( $expected, WeeklySummary::is_valid_slug( $slug ) );
	}

	/**
	 * Pretty permalinks put the feed in the path.
	 *
	 * @return void
	 */
	public function test_pretty_permalink_url() {
		self::permalinks( true );

		$this->assertSame(
			'https://example.test/fair-events-weekly-summary/valencia/',
			WeeklySummaryPage::url( 'valencia' )
		);
		$this->assertSame(
			'https://example.test/fair-events-weekly-summary/valencia/?week=2026-W44',
			WeeklySummaryPage::url( 'valencia', '2026-W44' )
		);
	}

	/**
	 * PATHINFO permalinks keep their index.php root.
	 *
	 * @return void
	 */
	public function test_index_permalink_url() {
		self::permalinks( true, 'index.php/' );

		$this->assertSame(
			'https://example.test/index.php/fair-events-weekly-summary/madrid/',
			WeeklySummaryPage::url( 'madrid' )
		);
	}

	/**
	 * Plain permalinks carry the feed in the query string, never in `feed`.
	 *
	 * @return void
	 */
	public function test_plain_permalink_url() {
		self::permalinks( false );

		$this->assertSame(
			'https://example.test/?fair_weekly_summary=barcelona',
			WeeklySummaryPage::url( 'barcelona' )
		);
		$this->assertSame(
			'https://example.test/?fair_weekly_summary=barcelona&week=2032-W53',
			WeeklySummaryPage::url( 'barcelona', '2032-W53' )
		);
	}

	/**
	 * A generated summary as SummaryBuilder returns it: titles in the text
	 * as WordPress stores them, entities included.
	 *
	 * @param bool $with_events Whether the week has events.
	 * @return array{0: array, 1: string} Summary and its raw heading.
	 */
	private static function generated( $with_events = true ) {
		$heading = 'Acro &#8216;agenda&#8217; (https://example.test/agenda/), 11–17 May 2036:';
		$text    = $heading;
		if ( $with_events ) {
			$text .= "\n* Tue, 18:00, Rock &amp; Roll jam: https://example.test/jam/\n* Wed, 19:30, Show &amp;lt;b&amp;gt; literally";
		}
		return array(
			array(
				'text'   => $text,
				'title'  => 'Acro ‘agenda’',
				'url'    => 'https://example.test/agenda/',
				'range'  => '11–17 May 2036',
				'events' => $with_events ? array(
					array(
						'when'    => 'Tue, 18:00',
						'weekday' => 'Tue',
						'time'    => '18:00',
						'title'   => 'Rock & Roll jam',
						'url'     => 'https://example.test/jam/',
					),
					array(
						'when'    => 'Wed–Thu',
						'weekday' => 'Wed–Thu',
						'time'    => '',
						'title'   => 'Show &lt;b&gt; literally',
						'url'     => '',
					),
				) : array(),
			),
			$heading,
		);
	}

	/**
	 * Without wording the message is the generated text, decoded once.
	 *
	 * @return void
	 */
	public function test_default_wording_keeps_the_generated_message() {
		list( $summary, $heading ) = self::generated();

		$message = WeeklySummary::compose( $summary, SummaryWording::DEFAULTS, $heading );

		$this->assertSame(
			"Acro ‘agenda’ (https://example.test/agenda/), 11–17 May 2036:\n* Tue, 18:00, Rock & Roll jam: https://example.test/jam/\n* Wed, 19:30, Show &lt;b&gt; literally",
			$message['text']
		);
		$this->assertSame( 'Acro ‘agenda’', $message['title'] );
		$this->assertSame( '', $message['header'] );
		$this->assertSame( '', $message['footer'] );
	}

	/**
	 * The title replaces the page title, keeping the link and week; the
	 * header and footer surround the events. The organizer's text is never
	 * decoded.
	 *
	 * @return void
	 */
	public function test_custom_wording_orders_title_header_events_footer() {
		list( $summary, $heading ) = self::generated();

		$message = WeeklySummary::compose(
			$summary,
			array(
				'title'  => 'This week in Valencia',
				'header' => "Hi all!\nBring water &amp; snacks.",
				'footer' => 'See you there <3',
			),
			$heading
		);

		$this->assertSame(
			"This week in Valencia (https://example.test/agenda/), 11–17 May 2036:\n\nHi all!\nBring water &amp; snacks.\n\n* Tue, 18:00, Rock & Roll jam: https://example.test/jam/\n* Wed, 19:30, Show &lt;b&gt; literally\n\nSee you there <3",
			$message['text']
		);
		$this->assertSame( 'This week in Valencia', $message['title'] );
	}

	/**
	 * Empty parts are left out: a footer alone follows the events, and an
	 * empty week keeps the heading and the organizer's text.
	 *
	 * @return void
	 */
	public function test_empty_parts_are_omitted() {
		list( $summary, $heading ) = self::generated();
		$footer_only               = WeeklySummary::compose(
			$summary,
			array(
				'title'  => '',
				'header' => '',
				'footer' => 'Bye',
			),
			$heading
		);
		$this->assertSame(
			"Acro ‘agenda’ (https://example.test/agenda/), 11–17 May 2036:\n* Tue, 18:00, Rock & Roll jam: https://example.test/jam/\n* Wed, 19:30, Show &lt;b&gt; literally\n\nBye",
			$footer_only['text']
		);

		list( $empty, $empty_heading ) = self::generated( false );
		$empty_week                    = WeeklySummary::compose(
			$empty,
			array(
				'title'  => 'Valencia',
				'header' => 'Hello',
				'footer' => 'Bye',
			),
			$empty_heading
		);
		$this->assertSame(
			"Valencia (https://example.test/agenda/), 11–17 May 2036:\n\nHello\n\nBye",
			$empty_week['text']
		);
	}

	/**
	 * Wording with the #2581 fields, defaults for the others.
	 *
	 * @param array $fields Fields to set.
	 * @return array
	 */
	private static function wording( array $fields ) {
		return array_merge( SummaryWording::DEFAULTS, $fields );
	}

	/**
	 * The agenda link replaces the page link next to the title, then come
	 * the header, one templated line per event in order, and the footer.
	 * Event data is used as decoded by SummaryBuilder, never decoded again;
	 * an empty time or URL leaves the template's punctuation.
	 *
	 * @return void
	 */
	public function test_link_and_template_build_the_agenda() {
		list( $summary, $heading ) = self::generated();

		$message = WeeklySummary::compose(
			$summary,
			self::wording(
				array(
					'title'         => 'La Mutable',
					'header'        => 'Hola! 👋',
					'footer'        => 'Nos vemos',
					'link'          => 'https://lamutable.es/eventos/',
					'line_template' => '* *{weekday}, {time}, {title}:* {url}',
				)
			),
			$heading
		);

		$this->assertSame(
			"La Mutable (https://lamutable.es/eventos/), 11–17 May 2036:\n\nHola! 👋\n\n* *Tue, 18:00, Rock & Roll jam:* https://example.test/jam/\n* *Wed–Thu, , Show &lt;b&gt; literally:* \n\nNos vemos",
			$message['text']
		);
		$this->assertSame( 'https://lamutable.es/eventos/', $message['link'] );
	}

	/**
	 * A link alone keeps the page title; a template alone keeps the
	 * generated heading.
	 *
	 * @return void
	 */
	public function test_link_or_template_alone() {
		list( $summary, $heading ) = self::generated();

		$link_only = WeeklySummary::compose( $summary, self::wording( array( 'link' => 'https://lamutable.es/eventos/' ) ), $heading );
		$this->assertStringStartsWith( "Acro ‘agenda’ (https://lamutable.es/eventos/), 11–17 May 2036:\n* Tue, 18:00, Rock & Roll jam", $link_only['text'] );

		$template_only = WeeklySummary::compose( $summary, self::wording( array( 'line_template' => '- {title}' ) ), $heading );
		$this->assertSame( "Acro ‘agenda’ (https://example.test/agenda/), 11–17 May 2036:\n- Rock & Roll jam\n- Show &lt;b&gt; literally", $template_only['text'] );
		$this->assertSame( 'https://example.test/agenda/', $template_only['link'] );
	}

	/**
	 * With an older Fair Events, whose events have no weekday or time, the
	 * template is ignored and the generated lines are kept.
	 *
	 * @return void
	 */
	public function test_template_needs_events_with_weekday_and_time() {
		list( $summary, $heading ) = self::generated();
		$summary['events']         = array_map(
			static fn( $event ) => array_intersect_key( $event, array_flip( array( 'when', 'title', 'url' ) ) ),
			$summary['events']
		);

		$message = WeeklySummary::compose( $summary, self::wording( array( 'line_template' => '- {title}' ) ), $heading );

		$this->assertStringContainsString( "\n* Tue, 18:00, Rock & Roll jam: https://example.test/jam/\n", $message['text'] );
	}
}
