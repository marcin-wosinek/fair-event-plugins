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
 * Per-feed storage of a summary's title, header and footer (#2580), agenda
 * link and event-line template (#2581).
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
			'title'         => 'Acro this week — Valencia',
			'header'        => "Hi all! 👋\nTom & Jerry say &amp; <b>hi</b>.",
			'footer'        => '',
			'link'          => '',
			'line_template' => '',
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

	/**
	 * A wording saved before the link and template existed reads them as
	 * empty, and keeps its other fields.
	 *
	 * @return void
	 */
	public function test_wording_saved_before_2581_reads_new_fields_as_empty() {
		$GLOBALS['_fair_test_options'][ SummaryWording::OPTION_PREFIX . '7' ] = array(
			'title'  => 'Seven',
			'header' => 'Hello',
			'footer' => '',
		);

		$this->assertSame(
			array(
				'title'         => 'Seven',
				'header'        => 'Hello',
				'footer'        => '',
				'link'          => '',
				'line_template' => '',
			),
			SummaryWording::get( 7 )
		);
	}

	/**
	 * The link is trimmed; the template is one line with its inner spacing
	 * and formatting markers kept. Either alone keeps the option.
	 *
	 * @return void
	 */
	public function test_link_and_template_are_saved() {
		$saved = SummaryWording::save(
			7,
			array(
				'title'         => '',
				'header'        => '',
				'footer'        => '',
				'link'          => '  https://lamutable.es/eventos/ ',
				'line_template' => ' * *{weekday}, {time}, {title}:*  {url} _~x~_ ',
			)
		);

		$this->assertSame( 'https://lamutable.es/eventos/', $saved['link'] );
		$this->assertSame( '* *{weekday}, {time}, {title}:*  {url} _~x~_', $saved['line_template'] );
		$this->assertSame( $saved, SummaryWording::get( 7 ) );

		$cleared = SummaryWording::save( 7, array_merge( $saved, array( 'link' => '' ) ) );
		$this->assertSame( '', $cleared['link'] );
		$this->assertSame( $saved['line_template'], SummaryWording::get( 7 )['line_template'] );
	}

	/**
	 * Only empty or absolute HTTP(S) links are valid.
	 *
	 * @return void
	 */
	public function test_link_validation() {
		$this->assertTrue( SummaryWording::valid_link( '' ) );
		$this->assertTrue( SummaryWording::valid_link( ' https://lamutable.es/eventos/ ' ) );
		$this->assertTrue( SummaryWording::valid_link( 'http://example.test/?a=1&b=2#x' ) );
		$this->assertFalse( SummaryWording::valid_link( '/eventos/' ) );
		$this->assertFalse( SummaryWording::valid_link( 'lamutable.es/eventos' ) );
		$this->assertFalse( SummaryWording::valid_link( 'javascript:alert(1)' ) );
		$this->assertFalse( SummaryWording::valid_link( 'ftp://example.test/' ) );
		$this->assertFalse( SummaryWording::valid_link( 'https://exa mple.test/' ) );
		$this->assertFalse( SummaryWording::valid_link( 'https://' . str_repeat( 'a', 2000 ) . '.test' ) );
		$this->assertFalse( SummaryWording::valid_link( null ) );
	}

	/**
	 * `{name}` tokens are placeholders; other braces are text.
	 *
	 * @return void
	 */
	public function test_unknown_placeholders() {
		$this->assertSame( array(), SummaryWording::unknown_placeholders( '* *{weekday}, {time}, {title}:* {url}' ) );
		$this->assertSame( array( 'day', 'date' ), SummaryWording::unknown_placeholders( '{day} {title} {date} {day}' ) );
		$this->assertSame( array(), SummaryWording::unknown_placeholders( '{ title } {:-} {} {123}' ) );
	}

	/**
	 * Placeholders are filled once: a value that looks like a placeholder
	 * stays literal, and missing values are empty.
	 *
	 * @return void
	 */
	public function test_fill_template_substitutes_once() {
		$this->assertSame(
			'* *Tue, , Say {url} & 🎉:* https://example.test/jam/',
			SummaryWording::fill_template(
				'* *{weekday}, {time}, {title}:* {url}',
				array(
					'weekday' => 'Tue',
					'time'    => '',
					'title'   => 'Say {url} & 🎉',
					'url'     => 'https://example.test/jam/',
				)
			)
		);
		$this->assertSame( '{other} Mon ', SummaryWording::fill_template( '{other} {weekday} {url}', array( 'weekday' => 'Mon' ) ) );
	}
}
