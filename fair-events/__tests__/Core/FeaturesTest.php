<?php
/**
 * Tests for the Fair Events feature-flag adapter.
 *
 * @package FairEvents
 */

namespace FairEvents\Tests\Core;

use FairEvents\Core\Features;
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
		$this->assertSame( 'fair_events_features', Features::OPTION );
		$this->assertSame( 'FAIR_EVENTS_INTERNAL', Features::MASTER_CONSTANT );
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

		$GLOBALS['_fair_test_options']['fair_events_features'] = array( 'bundled-translations' => 1 );
		$this->assertTrue( Features::is_enabled( 'bundled-translations' ) );
		$this->assertFalse( Features::is_forced( 'bundled-translations' ) );

		$GLOBALS['_fair_test_filters']['fair_events_feature_enabled'] = static function () {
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
	 * The Settings UI snapshot keeps its metadata and public map.
	 *
	 * @return void
	 */
	public function test_snapshot_metadata_is_unchanged() {
		$all = Features::all();

		$this->assertSame( array( 'core', 'venues', 'bundled-translations', 'ticketing', 'mollie-connection' ), array_keys( $all ) );
		$this->assertSame(
			array(
				'label'       => 'Bundled translations',
				'description' => 'Load .mo/.json files shipped with the plugin instead of relying on WordPress.org language packs. Useful while a locale is below the 90% threshold on translate.wordpress.org or for in-progress strings.',
				'default'     => false,
				'always_on'   => false,
				'central'     => true,
				'enabled'     => false,
				'forced'      => false,
			),
			$all['bundled-translations']
		);
		foreach ( array( 'core', 'venues', 'ticketing' ) as $key ) {
			$this->assertSame( array( 'label', 'description', 'default', 'always_on', 'central', 'enabled', 'forced' ), array_keys( $all[ $key ] ) );
			$this->assertFalse( $all[ $key ]['central'] );
		}
		$this->assertTrue( $all['core']['always_on'] );
		$this->assertTrue( $all['core']['forced'] );
		$this->assertTrue( $all['ticketing']['always_on'] );
		$this->assertTrue( $all['ticketing']['forced'] );
		// The Mollie connection settings are on by default (#2639).
		$this->assertTrue( $all['mollie-connection']['default'] );
		$this->assertFalse( $all['mollie-connection']['central'] );
		$this->assertTrue( $all['mollie-connection']['enabled'] );
		$this->assertSame(
			array(
				'core'                 => true,
				'venues'               => true,
				'bundled-translations' => false,
				'ticketing'            => true,
				'mollie-connection'    => true,
			),
			Features::public_map()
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
		define( 'FAIR_EVENTS_PLUGIN_DIR', '/plugin/' );
		$this->assertNull( Features::script_translations_path() );

		define( 'FAIR_EVENTS_FEATURE_BUNDLED_TRANSLATIONS', true );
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
		define( 'FAIR_EVENTS_INTERNAL', true );
		$GLOBALS['_fair_test_options']['fair_events_features'] = array( 'bundled-translations' => false );

		$this->assertTrue( Features::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( Features::is_forced( 'bundled-translations' ) );
		$this->assertSame(
			array( 'bundled-translations' => false ),
			Features::sanitize_option( array( 'bundled-translations' => true ) )
		);
	}

	/**
	 * A site can still switch the Mollie connection settings off with the
	 * stored option or the filter (#2639).
	 *
	 * @return void
	 */
	public function test_mollie_connection_respects_stored_opt_out_and_filter() {
		$this->assertTrue( Features::is_enabled( 'mollie-connection' ) );
		$this->assertFalse( Features::is_forced( 'mollie-connection' ) );

		$GLOBALS['_fair_test_options']['fair_events_features'] = array( 'mollie-connection' => false );
		$this->assertFalse( Features::is_enabled( 'mollie-connection' ) );
		$this->assertFalse( Features::public_map()['mollie-connection'] );

		$GLOBALS['_fair_test_options']['fair_events_features'] = array( 'bundled-translations' => true );
		$this->assertTrue( Features::is_enabled( 'mollie-connection' ) );

		$GLOBALS['_fair_test_filters']['fair_events_feature_enabled'] = static function () {
			return false;
		};
		$this->assertFalse( Features::is_enabled( 'mollie-connection' ) );
	}

	/**
	 * A wp-config.php `FAIR_EVENTS_FEATURE_MOLLIE_CONNECTION` false switches
	 * the Mollie connection settings off, whatever is stored.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_mollie_connection_respects_disabling_constant() {
		define( 'FAIR_EVENTS_FEATURE_MOLLIE_CONNECTION', false );
		$GLOBALS['_fair_test_options']['fair_events_features'] = array( 'mollie-connection' => true );

		$this->assertFalse( Features::is_enabled( 'mollie-connection' ) );
		$this->assertTrue( Features::is_forced( 'mollie-connection' ) );
	}

	/**
	 * Base ticketing is always on (#2549): a site upgraded with a stored
	 * opt-out or a disabling filter keeps it enabled, and the next settings
	 * save drops the obsolete stored key instead of rewriting it.
	 *
	 * @return void
	 */
	public function test_ticketing_ignores_stored_opt_out_and_filter() {
		$this->assertTrue( Features::is_enabled( 'ticketing' ) );

		$GLOBALS['_fair_test_options']['fair_events_features'] = array(
			'ticketing'            => false,
			'bundled-translations' => true,
		);
		$this->assertTrue( Features::is_enabled( 'ticketing' ) );
		$this->assertTrue( Features::is_forced( 'ticketing' ) );

		$GLOBALS['_fair_test_filters']['fair_events_feature_enabled'] = static function () {
			return false;
		};
		$this->assertTrue( Features::is_enabled( 'ticketing' ) );
		$this->assertTrue( Features::public_map()['ticketing'] );

		$this->assertSame(
			array( 'bundled-translations' => true ),
			Features::sanitize_option( array( 'ticketing' => false ) )
		);
	}

	/**
	 * A wp-config.php `FAIR_EVENTS_FEATURE_TICKETING` false no longer
	 * disables base ticketing.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_ticketing_ignores_disabling_constant() {
		define( 'FAIR_EVENTS_FEATURE_TICKETING', false );

		$this->assertTrue( Features::is_enabled( 'ticketing' ) );
		$this->assertTrue( Features::is_forced( 'ticketing' ) );
	}
}
