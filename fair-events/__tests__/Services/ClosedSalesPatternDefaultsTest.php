<?php
/**
 * ClosedSalesPatternDefaults unit tests (#2672)
 *
 * Storage and fallback order, against the option stubs in bootstrap.php.
 * Pattern eligibility and rendering need a live WordPress and are covered by
 * the closed-sales pattern API and E2E specs.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Services;

use PHPUnit\Framework\TestCase;
use FairEvents\Services\ClosedSalesPatternDefaults;

/**
 * Tests for ClosedSalesPatternDefaults
 */
class ClosedSalesPatternDefaultsTest extends TestCase {

	/**
	 * Start every test without saved defaults.
	 */
	protected function setUp(): void {
		parent::setUp();
		$GLOBALS['_fair_test_options'] = array();
	}

	/**
	 * Clean up the option stubs.
	 */
	protected function tearDown(): void {
		$GLOBALS['_fair_test_options'] = array();
		parent::tearDown();
	}

	/**
	 * Block choice, then language default, then site-wide default.
	 */
	public function test_candidates_follow_the_fallback_order() {
		$this->assertSame( array( 5, 6, 7 ), ClosedSalesPatternDefaults::ordered_candidates( 5, 6, 7 ) );
	}

	/**
	 * Missing steps and repeated patterns are left out.
	 */
	public function test_candidates_skip_empty_and_repeated_choices() {
		$this->assertSame( array( 6, 7 ), ClosedSalesPatternDefaults::ordered_candidates( 0, 6, 7 ) );
		$this->assertSame( array( 5, 7 ), ClosedSalesPatternDefaults::ordered_candidates( 5, 0, 7 ) );
		$this->assertSame( array( 7 ), ClosedSalesPatternDefaults::ordered_candidates( 7, 7, 7 ) );
		$this->assertSame( array(), ClosedSalesPatternDefaults::ordered_candidates( 0, 0, 0 ) );
	}

	/**
	 * Without Polylang the language step is skipped: block choice, then the
	 * site-wide default, while saved language defaults stay stored.
	 */
	public function test_without_polylang_site_default_follows_block_choice() {
		ClosedSalesPatternDefaults::save_site( 9 );
		ClosedSalesPatternDefaults::save_language( 'es', 8 );

		$this->assertSame( array( 4, 9 ), ClosedSalesPatternDefaults::candidates( 4, 123 ) );
		$this->assertSame( array( 9 ), ClosedSalesPatternDefaults::candidates( 0, 123 ) );
		$this->assertSame( 8, ClosedSalesPatternDefaults::get_language( 'es' ) );
	}

	/**
	 * Site-wide and language defaults save and clear independently.
	 */
	public function test_scopes_save_and_clear_independently() {
		$this->assertTrue( ClosedSalesPatternDefaults::save_site( 9 ) );
		$this->assertTrue( ClosedSalesPatternDefaults::save_language( 'en', 7 ) );
		$this->assertTrue( ClosedSalesPatternDefaults::save_language( 'es', 8 ) );

		$this->assertTrue( ClosedSalesPatternDefaults::clear_language( 'en' ) );
		$this->assertSame( 0, ClosedSalesPatternDefaults::get_language( 'en' ) );
		$this->assertSame( 8, ClosedSalesPatternDefaults::get_language( 'es' ) );
		$this->assertSame( 9, ClosedSalesPatternDefaults::get_site() );

		$this->assertTrue( ClosedSalesPatternDefaults::clear_site() );
		$this->assertSame( 0, ClosedSalesPatternDefaults::get_site() );
		$this->assertSame( 8, ClosedSalesPatternDefaults::get_language( 'es' ) );
		$this->assertArrayNotHasKey( ClosedSalesPatternDefaults::OPTION, $GLOBALS['_fair_test_options'] );
	}

	/**
	 * Clearing a scope without a saved default succeeds.
	 */
	public function test_clearing_an_absent_default_succeeds() {
		$this->assertTrue( ClosedSalesPatternDefaults::clear_site() );
		$this->assertTrue( ClosedSalesPatternDefaults::clear_language( 'en' ) );
	}

	/**
	 * Zero or a non-numeric value never counts as a selectable pattern.
	 */
	public function test_empty_ids_are_not_selectable() {
		$this->assertFalse( ClosedSalesPatternDefaults::is_selectable( 0 ) );
		$this->assertFalse( ClosedSalesPatternDefaults::is_selectable( 'abc' ) );
	}
}
