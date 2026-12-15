<?php
/**
 * Script-translation registration for Fair Form blocks.
 *
 * @package FairForm
 */

namespace FairForm\Tests\Hooks;

use FairForm\Hooks\BlockHooks;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

/**
 * Runs the real block registration and records the path every block script
 * registers its translations with: null leaves WordPress to resolve language
 * packs, a directory selects the plugin's shipped JSON. Each test runs in its
 * own process, because the plugin directory and per-feature constant are
 * constants.
 */
class ScriptTranslationsTest extends TestCase {

	/**
	 * Load the WordPress stubs and reset the recorded state.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		require_once __DIR__ . '/fixtures/class-wp-block-type.php';
		require_once __DIR__ . '/fixtures/script-stubs.php';

		if ( ! defined( 'FAIR_FORM_DIR' ) ) {
			define( 'FAIR_FORM_DIR', '/plugins/fair-form/' );
		}

		$GLOBALS['_fair_test_options']             = array();
		$GLOBALS['_fair_test_filters']             = array();
		$GLOBALS['_fair_test_script_translations'] = array();
	}

	/**
	 * Register the blocks and return the distinct translation settings used.
	 *
	 * @return array<int,array{0:string,1:string|null}> Unique [domain, path] pairs.
	 */
	private function register_blocks() {
		( new BlockHooks() )->register_blocks();

		$calls = $GLOBALS['_fair_test_script_translations'];
		$this->assertCount( 2 * count( BlockHooks::BLOCK_SLUGS ), $calls );

		$settings = array();
		foreach ( $calls as $call ) {
			$settings[] = array( $call[1], $call[2] );
		}
		return array_values( array_unique( $settings, SORT_REGULAR ) );
	}

	/**
	 * With no saved setting, every block script uses language packs.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_fresh_configuration_uses_language_packs() {
		$this->assertSame( array( array( 'fair-form', null ) ), $this->register_blocks() );
	}

	/**
	 * A saved opt-in uses Fair Form's own build/languages directory, and
	 * another plugin's opt-in does not.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_only_own_opt_in_selects_bundled_path() {
		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => true );
		$this->assertSame( array( array( 'fair-form', null ) ), $this->register_blocks() );

		$GLOBALS['_fair_test_script_translations']              = array();
		$GLOBALS['_fair_test_options']['fair_form_features']    = array( 'bundled-translations' => true );
		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => false );
		$this->assertSame(
			array( array( 'fair-form', '/plugins/fair-form/build/languages' ) ),
			$this->register_blocks()
		);
	}

	/**
	 * Forcing the flag off keeps language packs despite a saved opt-in.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_forced_off_overrides_saved_opt_in() {
		define( 'FAIR_FORM_FEATURE_BUNDLED_TRANSLATIONS', false );
		$GLOBALS['_fair_test_options']['fair_form_features'] = array( 'bundled-translations' => true );

		$this->assertSame( array( array( 'fair-form', null ) ), $this->register_blocks() );
	}
}
