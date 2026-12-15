<?php
/**
 * Tests for the Fair Finance feature-flag adapter.
 *
 * @package FairFinance
 */

namespace FairFinance\Tests\Core;

use FairFinance\Core\Features;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

/**
 * Checks that Features delegates to the shared resolver with this plugin's
 * own option, constants, and filter, and keeps its stored-setting meaning.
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
	 * Resolved state of every registry key.
	 *
	 * @return array<string,bool>
	 */
	private function resolved() {
		$out = array();
		foreach ( array_keys( Features::registry() ) as $key ) {
			$out[ $key ] = Features::is_enabled( $key );
		}
		return $out;
	}

	/**
	 * Configuration identifiers are unchanged.
	 *
	 * @return void
	 */
	public function test_identifiers_are_unchanged() {
		$this->assertSame( 'fair_finance_features', Features::OPTION );
		$this->assertSame( 'FAIR_FINANCE_INTERNAL', Features::MASTER_CONSTANT );
	}

	/**
	 * With nothing stored, every key resolves to its registry default and
	 * unknown keys stay disabled.
	 *
	 * @return void
	 */
	public function test_defaults_and_unknown_keys() {
		$this->assertSame(
			array(
				'bundled-translations' => false,
			),
			$this->resolved()
		);
		$this->assertFalse( Features::is_enabled( 'unknown' ) );
		$this->assertFalse( Features::is_forced( 'unknown' ) );
	}

	/**
	 * Stored values override the default in both directions, including
	 * explicit false and null; a malformed option falls back to defaults.
	 *
	 * @return void
	 */
	public function test_stored_values_override_defaults() {
		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => true );
		$this->assertSame( true, Features::is_enabled( 'bundled-translations' ) );
		$this->assertFalse( Features::is_forced( 'bundled-translations' ) );

		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => false );
		$this->assertSame( false, Features::is_enabled( 'bundled-translations' ) );

		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => null );
		$this->assertFalse( Features::is_enabled( 'bundled-translations' ) );

		$GLOBALS['_fair_test_options']['fair_finance_features'] = 'malformed';
		$this->assertSame( false, Features::is_enabled( 'bundled-translations' ) );
	}

	/**
	 * Only this plugin's filter applies, and it receives the resolved value.
	 *
	 * @return void
	 */
	public function test_filter_is_isolated_to_this_plugin() {
		$GLOBALS['_fair_test_filters']['fair_events_feature_enabled'] = static function () {
			return true;
		};
		$this->assertSame( false, Features::is_enabled( 'bundled-translations' ) );

		$seen = array();
		$GLOBALS['_fair_test_filters']['fair_finance_feature_enabled'] = static function ( $enabled, $key = null ) use ( &$seen ) {
			$seen[] = array( $enabled, $key );
			return ! $enabled;
		};
		$this->assertSame( true, Features::is_enabled( 'bundled-translations' ) );
		$this->assertSame( array( array( false, 'bundled-translations' ) ), $seen );
	}

	/**
	 * Sanitization keeps known submitted and omitted values, drops unknown
	 * and always-on keys, and never writes defaults.
	 *
	 * @return void
	 */
	public function test_sanitize_option() {
		$this->assertSame( array(), Features::sanitize_option( 'x' ) );
		$this->assertSame( array(), Features::sanitize_option( null ) );
		$this->assertSame( array(), Features::sanitize_option( array( 'unknown' => true ) ) );
		$this->assertSame(
			array( 'bundled-translations' => true ),
			Features::sanitize_option( array( 'bundled-translations' => 1 ) )
		);

		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => true );
		$this->assertSame(
			array( 'bundled-translations' => true ),
			Features::sanitize_option( array() )
		);
	}

	/**
	 * A per-feature constant wins over the stored value and bypasses the
	 * filter; the sanitizer keeps the stored value of a forced key.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_per_feature_constant_wins() {
		$GLOBALS['_fair_test_options']['fair_finance_features']        = array( 'bundled-translations' => false );
		$GLOBALS['_fair_test_filters']['fair_finance_feature_enabled'] = static function () {
			return false;
		};
		define( 'FAIR_FINANCE_FEATURE_BUNDLED_TRANSLATIONS', true );

		$this->assertSame( true, Features::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( Features::is_forced( 'bundled-translations' ) );
		$this->assertSame(
			array( 'bundled-translations' => false ),
			Features::sanitize_option( array( 'bundled-translations' => true ) )
		);
	}

	/**
	 * The master switch enables and forces flags; the filter can still
	 * override its enabled result.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_master_switch_forces_features() {
		define( 'FAIR_FINANCE_INTERNAL', true );
		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => false );

		$this->assertTrue( Features::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( Features::is_forced( 'bundled-translations' ) );
		$this->assertSame(
			array( 'bundled-translations' => false ),
			Features::sanitize_option( array( 'bundled-translations' => true ) )
		);

		$GLOBALS['_fair_test_filters']['fair_finance_feature_enabled'] = static function () {
			return false;
		};
		$this->assertFalse( Features::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( Features::is_forced( 'bundled-translations' ) );
	}

	/**
	 * A master constant that is truthy but not strictly true is ignored.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_non_true_master_switch_is_ignored() {
		define( 'FAIR_FINANCE_INTERNAL', 1 );

		$this->assertSame( false, Features::is_enabled( 'bundled-translations' ) );
		$this->assertFalse( Features::is_forced( 'bundled-translations' ) );
	}

	/**
	 * The translations path follows the bundled-translations flag.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_translations_path_follows_flag() {
		define( 'FAIR_FINANCE_DIR', '/plugin/' );
		$this->assertNull( Features::script_translations_path() );

		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => true );
		$this->assertSame( '/plugin/build/languages', Features::script_translations_path() );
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
		define( 'FAIR_FINANCE_DIR', '/plugin/' );

		$this->assertNull( Features::script_translations_path(), 'missing option' );

		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => false );
		$this->assertNull( Features::script_translations_path(), 'stored false' );

		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => true );
		$this->assertSame( '/plugin/build/languages', Features::script_translations_path(), 'stored true' );

		$GLOBALS['_fair_test_filters']['fair_finance_feature_enabled'] = static function () {
			return false;
		};
		$this->assertNull( Features::script_translations_path(), 'filter off over stored true' );

		$GLOBALS['_fair_test_options']['fair_finance_features']        = array( 'bundled-translations' => false );
		$GLOBALS['_fair_test_filters']['fair_finance_feature_enabled'] = static function () {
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
		define( 'FAIR_FINANCE_DIR', '/plugin/' );
		define( 'FAIR_FINANCE_FEATURE_BUNDLED_TRANSLATIONS', false );
		$GLOBALS['_fair_test_options']['fair_finance_features']        = array( 'bundled-translations' => true );
		$GLOBALS['_fair_test_filters']['fair_finance_feature_enabled'] = static function () {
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
		define( 'FAIR_FINANCE_DIR', '/plugin/' );
		define( 'FAIR_FINANCE_FEATURE_BUNDLED_TRANSLATIONS', true );
		$GLOBALS['_fair_test_options']['fair_finance_features']        = array( 'bundled-translations' => false );
		$GLOBALS['_fair_test_filters']['fair_finance_feature_enabled'] = static function () {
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
		define( 'FAIR_FINANCE_DIR', '/plugin/' );
		define( 'FAIR_FINANCE_INTERNAL', true );
		$this->assertSame( '/plugin/build/languages', Features::script_translations_path() );

		$GLOBALS['_fair_test_filters']['fair_finance_feature_enabled'] = static function () {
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
