<?php
/**
 * Tests for the vendored FairEventsShared\FeatureRegistry base class.
 *
 * @package FairPaymentsConnector
 */

namespace FairEventsShared\Tests;

use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/FeatureRegistryTestAlpha.php';
require_once __DIR__ . '/FeatureRegistryTestBeta.php';

/**
 * Plugin configuration isolation, lazy translation, and path modes.
 */
class FeatureRegistryTest extends TestCase {

	/**
	 * Reset stores.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		$GLOBALS['_fair_test_options']         = array();
		$GLOBALS['_fair_test_filters']         = array();
		$GLOBALS['_fair_test_copy_calls']      = 0;
		$GLOBALS['_fair_test_gettext_domains'] = array();
	}

	/**
	 * Clear stores for later tests.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		$this->setUp();
	}

	/**
	 * Each registry reads its own option and filter.
	 *
	 * @return void
	 */
	public function test_registries_are_isolated_by_configuration() {
		$GLOBALS['_fair_test_options']['fair_alpha_features'] = array( 'bundled-translations' => true );

		$this->assertTrue( FeatureRegistryTestAlpha::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( FeatureRegistryTestBeta::is_enabled( 'bundled-translations' ), 'Beta keeps its own default.' );

		$GLOBALS['_fair_test_options']['fair_beta_features']         = array( 'bundled-translations' => false );
		$GLOBALS['_fair_test_filters']['fair_alpha_feature_enabled'] = static function () {
			return false;
		};

		$this->assertFalse( FeatureRegistryTestAlpha::is_enabled( 'bundled-translations' ) );
		$this->assertFalse( FeatureRegistryTestBeta::is_enabled( 'bundled-translations' ) );
		$GLOBALS['_fair_test_filters'] = array();
		$this->assertTrue( FeatureRegistryTestAlpha::is_enabled( 'bundled-translations' ), 'The filter is per plugin.' );
	}

	/**
	 * Forced and sanitized values follow the extending registry.
	 *
	 * @return void
	 */
	public function test_forced_and_sanitize_use_the_registry() {
		$this->assertTrue( FeatureRegistryTestAlpha::is_forced( 'core' ) );
		$this->assertFalse( FeatureRegistryTestAlpha::is_forced( 'bundled-translations' ) );
		$this->assertFalse( FeatureRegistryTestAlpha::is_forced( 'unknown' ) );

		$this->assertSame(
			array( 'bundled-translations' => true ),
			FeatureRegistryTestAlpha::sanitize_option(
				array(
					'core'                 => false,
					'bundled-translations' => 1,
					'unknown'              => true,
				)
			)
		);
		$this->assertSame( array(), FeatureRegistryTestAlpha::sanitize_option( 'bad' ) );
	}

	/**
	 * Enabled checks never run the translation callback; snapshots do.
	 *
	 * @return void
	 */
	public function test_translation_is_lazy() {
		FeatureRegistryTestAlpha::is_enabled( 'bundled-translations' );
		FeatureRegistryTestAlpha::is_forced( 'core' );
		FeatureRegistryTestAlpha::sanitize_option( array() );
		$this->assertSame( 0, $GLOBALS['_fair_test_copy_calls'] );

		$snapshot = FeatureRegistryTestAlpha::all();

		$this->assertSame( 1, $GLOBALS['_fair_test_copy_calls'] );
		$this->assertSame( array( 'fair-alpha' ), $GLOBALS['_fair_test_gettext_domains'] );
		$this->assertSame( 'Translated bundled', $snapshot['bundled-translations']['label'] );
		$this->assertSame( 'Raw bundled copy.', $snapshot['bundled-translations']['description'], 'Missing translated fields fall back to the registry.' );
		$this->assertSame( 'Core', $snapshot['core']['label'] );
		$this->assertArrayNotHasKey( 'central', $snapshot['core'] );
	}

	/**
	 * The central field is opt-in per snapshot call.
	 *
	 * @return void
	 */
	public function test_snapshot_can_include_central_field() {
		$snapshot = FeatureRegistryTestAlpha::all_with_central();

		$this->assertTrue( $snapshot['bundled-translations']['central'] );
		$this->assertFalse( $snapshot['core']['central'] );
	}

	/**
	 * A registry without translated copy snapshots its raw copy.
	 *
	 * @return void
	 */
	public function test_default_translated_copy_is_empty() {
		$snapshot = FeatureRegistryTestBeta::all();

		$this->assertSame( '', $snapshot['bundled-translations']['label'] );
		$this->assertTrue( $snapshot['bundled-translations']['enabled'] );
	}

	/**
	 * The bundled path is returned only while the opt-in is on.
	 *
	 * @return void
	 */
	public function test_bundled_languages_path_modes() {
		$this->assertNull( FeatureRegistryTestAlpha::script_translations_path() );

		$GLOBALS['_fair_test_options']['fair_alpha_features'] = array( 'bundled-translations' => true );
		$this->assertSame( '/plugins/alpha/build/languages', FeatureRegistryTestAlpha::script_translations_path() );
	}
}
