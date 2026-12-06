<?php
/**
 * Tests for the wording of WhatsApp weekly summaries.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Tests\Services;

use FairEventsExperimental\Services\SummaryWording;
use PHPUnit\Framework\TestCase;

/**
 * Per-feed storage of a summary's title, header and footer (#2580).
 */
class SummaryWordingTest extends TestCase {

	/**
	 * Start from no options.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options']  = array();
		$GLOBALS['_fair_test_autoload'] = array();
	}

	/**
	 * A feed with no saved wording, like every feed before #2580, uses the
	 * defaults.
	 *
	 * @return void
	 */
	public function test_missing_option_gives_defaults() {
		$this->assertSame( SummaryWording::DEFAULTS, SummaryWording::get( 7 ) );
		$this->assertSame( SummaryWording::DEFAULTS, SummaryWording::get( 0 ) );
	}

	/**
	 * Saved text is normalized: one-line title, `\n` line endings, trimmed
	 * edges, whitespace alone empty. Punctuation and entities stay literal.
	 *
	 * @return void
	 */
	public function test_save_normalizes_and_keeps_text_literal() {
		$saved = SummaryWording::save(
			7,
			array(
				'title'  => "  Acro this week\r\n— Valencia  ",
				'header' => "\r\nHi all! 👋\r\nTom & Jerry say &amp; <b>hi</b>.\r\r",
				'footer' => " \n\t ",
			)
		);

		$expected = array(
			'title'  => 'Acro this week — Valencia',
			'header' => "Hi all! 👋\nTom & Jerry say &amp; <b>hi</b>.",
			'footer' => '',
		);
		$this->assertSame( $expected, $saved );
		$this->assertSame( $expected, SummaryWording::get( 7 ) );
		$this->assertFalse( $GLOBALS['_fair_test_autoload'][ SummaryWording::OPTION_PREFIX . '7' ] );
	}

	/**
	 * Each feed keeps its own wording.
	 *
	 * @return void
	 */
	public function test_feeds_are_isolated() {
		SummaryWording::save(
			7,
			array(
				'title'  => 'Seven',
				'header' => '',
				'footer' => '',
			)
		);

		$this->assertSame( 'Seven', SummaryWording::get( 7 )['title'] );
		$this->assertSame( SummaryWording::DEFAULTS, SummaryWording::get( 8 ) );
	}

	/**
	 * Saving only empty fields, or deleting the feed, removes the option.
	 *
	 * @return void
	 */
	public function test_clearing_and_deleting_remove_the_option() {
		$option = SummaryWording::OPTION_PREFIX . '7';
		$filled = array(
			'title'  => 'Seven',
			'header' => 'Hello',
			'footer' => 'Bye',
		);

		SummaryWording::save( 7, $filled );
		$this->assertSame(
			SummaryWording::DEFAULTS,
			SummaryWording::save(
				7,
				array(
					'title'  => ' ',
					'header' => "\n",
					'footer' => '',
				)
			)
		);
		$this->assertArrayNotHasKey( $option, $GLOBALS['_fair_test_options'] );

		SummaryWording::save( 7, $filled );
		SummaryWording::delete( 7 );
		$this->assertArrayNotHasKey( $option, $GLOBALS['_fair_test_options'] );
	}

	/**
	 * Only text within the length is valid; length counts characters.
	 *
	 * @return void
	 */
	public function test_validation() {
		$this->assertTrue( SummaryWording::valid( '', 5 ) );
		$this->assertTrue( SummaryWording::valid( 'ñññññ', 5 ) );
		$this->assertFalse( SummaryWording::valid( 'ñññññn', 5 ) );
		$this->assertFalse( SummaryWording::valid( null, 5 ) );
		$this->assertFalse( SummaryWording::valid( array( 'a' ), 5 ) );
	}
}
