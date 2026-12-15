<?php
/**
 * Tests for the Fair Form feature-flag adapter.
 *
 * @package FairForm
 */

namespace FairForm\Tests\Core;

use FairForm\Core\Features;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

/**
 * Checks that Features delegates to the shared resolver with this plugin's
 * own option, constants, and filter, and keeps its local presentation.
 */
class FeaturesTest extends TestCase {

	/**
	 * Reset the option store and filter registry.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options'] = array();
		$GLOBALS['_fair_test_filters'] = array();
	}

	/**
	 * Clear fixtures so later tests in this process start clean.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		$GLOBALS['_fair_test_options'] = array();
		$GLOBALS['_fair_test_filters'] = array();
	}

	/**
	 * Configuration identifiers are unchanged.
	 *
	 * @return void
	 */
	public function test_identifiers_are_unchanged() {
		$this->assertSame( 'fair_form_features', Features::OPTION );
		$this->assertSame( 'FAIR_FORM_INTERNAL', Features::MASTER_CONSTANT );
	}

	/**
	 * Resolution reads this plugin's option and filter, and sanitization
	 * keeps omitted values and drops unknown keys.
	 *
	 * @return void
	 */
	public function test_resolves_from_own_option_and_filter() {
		$this->assertFalse( Features::is_enabled( 'bundled-translations' ) );
		$this->assertFalse( Features::is_enabled( 'unknown' ) );

		$GLOBALS['_fair_test_options']['fair_form_features'] = array( 'bundled-translations' => 1 );
		$this->assertTrue( Features::is_enabled( 'bundled-translations' ) );
		$this->assertFalse( Features::is_forced( 'bundled-translations' ) );

		$GLOBALS['_fair_test_filters']['fair_form_feature_enabled'] = static function () {
			return false;
		};
		$this->assertFalse( Features::is_enabled( 'bundled-translations' ) );

		$this->assertSame( array(), Features::sanitize_option( 'x' ) );
		$this->assertSame(
			array( 'bundled-translations' => true ),
			Features::sanitize_option( array( 'unknown' => true ) )
		);
	}

	/**
	 * The per-feature constant uses this plugin's prefix; the translations
	 * path follows the flag.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_per_feature_constant_and_translations_path() {
		define( 'FAIR_FORM_DIR', '/plugin/' );
		$this->assertNull( Features::script_translations_path() );

		define( 'FAIR_FORM_FEATURE_BUNDLED_TRANSLATIONS', true );
		$this->assertTrue( Features::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( Features::is_forced( 'bundled-translations' ) );
		$this->assertSame( '/plugin/build/languages', Features::script_translations_path() );
	}

	/**
	 * The master switch forces every feature on.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_master_switch_forces_features() {
		define( 'FAIR_FORM_INTERNAL', true );
		$GLOBALS['_fair_test_options']['fair_form_features'] = array( 'bundled-translations' => false );

		$this->assertTrue( Features::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( Features::is_forced( 'bundled-translations' ) );
		$this->assertSame(
			array( 'bundled-translations' => false ),
			Features::sanitize_option( array( 'bundled-translations' => true ) )
		);
	}

	/**
	 * Without constants, the path is null by default and for a stored
	 * false, this plugin's build/languages for a stored true, and the filter
	 * can override the stored value either way.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_translations_path_for_stored_and_filtered_settings() {
		define( 'FAIR_FORM_DIR', '/plugin/' );

		$this->assertNull( Features::script_translations_path(), 'missing option' );

		$GLOBALS['_fair_test_options']['fair_form_features'] = array( 'bundled-translations' => false );
		$this->assertNull( Features::script_translations_path(), 'stored false' );

		$GLOBALS['_fair_test_options']['fair_form_features'] = array( 'bundled-translations' => true );
		$this->assertSame( '/plugin/build/languages', Features::script_translations_path(), 'stored true' );

		$GLOBALS['_fair_test_filters']['fair_form_feature_enabled'] = static function () {
			return false;
		};
		$this->assertNull( Features::script_translations_path(), 'filter off over stored true' );

		$GLOBALS['_fair_test_options']['fair_form_features']        = array( 'bundled-translations' => false );
		$GLOBALS['_fair_test_filters']['fair_form_feature_enabled'] = static function () {
			return true;
		};
		$this->assertSame( '/plugin/build/languages', Features::script_translations_path(), 'filter on over stored false' );
	}

	/**
	 * A per-feature constant set to false keeps language packs despite a
	 * saved opt-in and a filter that would enable the flag.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_forced_off_translations_path_ignores_saved_opt_in() {
		define( 'FAIR_FORM_DIR', '/plugin/' );
		define( 'FAIR_FORM_FEATURE_BUNDLED_TRANSLATIONS', false );
		$GLOBALS['_fair_test_options']['fair_form_features']        = array( 'bundled-translations' => true );
		$GLOBALS['_fair_test_filters']['fair_form_feature_enabled'] = static function () {
			return true;
		};

		$this->assertTrue( Features::is_forced( 'bundled-translations' ) );
		$this->assertNull( Features::script_translations_path() );
	}

	/**
	 * A per-feature constant set to true uses the shipped path despite a
	 * stored false and a filter that would disable the flag.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_forced_on_translations_path_ignores_stored_and_filter() {
		define( 'FAIR_FORM_DIR', '/plugin/' );
		define( 'FAIR_FORM_FEATURE_BUNDLED_TRANSLATIONS', true );
		$GLOBALS['_fair_test_options']['fair_form_features']        = array( 'bundled-translations' => false );
		$GLOBALS['_fair_test_filters']['fair_form_feature_enabled'] = static function () {
			return false;
		};

		$this->assertSame( '/plugin/build/languages', Features::script_translations_path() );
	}

	/**
	 * The master switch selects the shipped path, and the filter can still
	 * send it back to language packs.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_master_switch_translations_path_yields_to_filter() {
		define( 'FAIR_FORM_DIR', '/plugin/' );
		define( 'FAIR_FORM_INTERNAL', true );
		$this->assertSame( '/plugin/build/languages', Features::script_translations_path() );

		$GLOBALS['_fair_test_filters']['fair_form_feature_enabled'] = static function () {
			return false;
		};
		$this->assertNull( Features::script_translations_path() );
	}

	/**
	 * The registry entry comes from the shared helper unchanged.
	 *
	 * @return void
	 */
	public function test_registry_entry_is_unchanged() {
		$this->assertSame(
			array(
				'bundled-translations' => array(
					'label'       => 'Bundled translations',
					'description' => 'Load .mo/.json files shipped with the plugin instead of relying on WordPress.org language packs.',
					'default'     => false,
				),
			),
			Features::registry()
		);
	}
}
