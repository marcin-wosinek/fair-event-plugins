<?php
/**
 * Shared test cases for plugins using FairEventsShared\BundledTranslationFeatures.
 *
 * @package FairPaymentsConnector
 */

namespace FairEventsShared\Tests;

use FairEventsShared\FeatureFlags;
use PHPUnit\Framework\Attributes\After;
use PHPUnit\Framework\Attributes\Before;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;

/**
 * Runs the same rules against each plugin's own `Features` class, option,
 * constants, and filter. The Fair Finance and Fair Form suites both use it.
 */
trait BundledTranslationFeaturesContract {

	/**
	 * The plugin's `Features` class.
	 *
	 * @return string
	 */
	abstract protected static function features();

	/**
	 * The plugin's identifier, e.g. `fair_form`; option, filter, and
	 * constant names are built from it.
	 *
	 * @return string
	 */
	abstract protected static function id();

	/**
	 * `Features` class of the other plugin, loaded next to this one.
	 *
	 * @return string
	 */
	abstract protected static function other_features();

	/**
	 * Identifier of the other plugin.
	 *
	 * @return string
	 */
	abstract protected static function other_id();

	/**
	 * Clear the option store and filter registry around each test.
	 *
	 * @return void
	 */
	#[Before]
	#[After]
	protected function reset_fixtures(): void {
		$GLOBALS['_fair_test_options'] = array();
		$GLOBALS['_fair_test_filters'] = array();
	}

	/**
	 * Store the bundled-translations preference.
	 *
	 * @param string $id    Plugin identifier.
	 * @param mixed  $value Stored value.
	 * @return void
	 */
	private function store( $id, $value ) {
		$GLOBALS['_fair_test_options'][ $id . '_features' ] = array( 'bundled-translations' => $value );
	}

	/**
	 * Make a plugin's filter return a fixed value.
	 *
	 * @param string $id    Plugin identifier.
	 * @param bool   $value Filter result.
	 * @return void
	 */
	private function filter( $id, $value ) {
		$GLOBALS['_fair_test_filters'][ $id . '_feature_enabled' ] = static function () use ( $value ) {
			return $value;
		};
	}

	/**
	 * With nothing stored the flag is off, and unknown keys stay disabled
	 * and unforced.
	 *
	 * @return void
	 */
	public function test_defaults_and_unknown_keys() {
		$features = static::features();

		$this->assertSame( array( 'bundled-translations' ), array_keys( $features::registry() ) );
		$this->assertFalse( $features::is_enabled( 'bundled-translations' ) );
		$this->assertFalse( $features::is_forced( 'bundled-translations' ) );
		$this->assertFalse( $features::is_enabled( 'unknown' ) );
		$this->assertFalse( $features::is_forced( 'unknown' ) );
	}

	/**
	 * Stored values override the default without forcing the flag; a
	 * malformed option falls back to the default.
	 *
	 * @return void
	 */
	public function test_stored_values_override_defaults() {
		$features = static::features();

		foreach ( array( true, 1, false, null ) as $value ) {
			$this->store( static::id(), $value );
			$this->assertSame( (bool) $value, $features::is_enabled( 'bundled-translations' ) );
			$this->assertFalse( $features::is_forced( 'bundled-translations' ) );
		}

		$GLOBALS['_fair_test_options'][ static::id() . '_features' ] = 'malformed';
		$this->assertFalse( $features::is_enabled( 'bundled-translations' ) );
	}

	/**
	 * The plugin's filter receives the resolved value and key, and has the
	 * last word.
	 *
	 * @return void
	 */
	public function test_filter_overrides_stored_value() {
		$features = static::features();
		$seen     = array();
		$this->store( static::id(), true );

		$GLOBALS['_fair_test_filters'][ static::id() . '_feature_enabled' ] = static function ( $enabled, $key ) use ( &$seen ) {
			$seen[] = array( $enabled, $key );
			return ! $enabled;
		};

		$this->assertFalse( $features::is_enabled( 'bundled-translations' ) );
		$this->assertSame( array( array( true, 'bundled-translations' ) ), $seen );
	}

	/**
	 * Saving keeps an omitted preference, drops unknown keys, and never
	 * writes defaults.
	 *
	 * @return void
	 */
	public function test_sanitize_option() {
		$features = static::features();

		foreach ( array( 'x', null, array(), array( 'unknown' => true ) ) as $submitted ) {
			$this->assertSame( array(), $features::sanitize_option( $submitted ) );
		}

		$this->store( static::id(), true );
		$this->assertSame( array( 'bundled-translations' => true ), $features::sanitize_option( array() ) );
		$this->assertSame(
			array( 'bundled-translations' => false ),
			$features::sanitize_option(
				array(
					'bundled-translations' => 0,
					'unknown'              => true,
				)
			)
		);
	}

	/**
	 * With two features, saving one keeps the stored preference of the
	 * other. Both real registries hold a single feature, so this runs on a
	 * synthetic registry stored under the plugin's own option.
	 *
	 * @return void
	 */
	public function test_editing_one_feature_keeps_an_omitted_one() {
		$option   = static::id() . '_features';
		$entry    = array( 'default' => false );
		$resolver = new FeatureFlags(
			array(
				'first'  => $entry,
				'second' => $entry,
			),
			$option,
			'FAIR_TWO_KEY_FEATURE_',
			'FAIR_TWO_KEY_INTERNAL',
			'fair_two_key_feature_enabled'
		);

		$GLOBALS['_fair_test_options'][ $option ] = array(
			'first'  => false,
			'second' => true,
		);

		$this->assertSame(
			array(
				'first'  => true,
				'second' => true,
			),
			$resolver->sanitize_option( array( 'first' => true ) )
		);
	}

	/**
	 * With both plugins loaded, each reads and saves only its own option and
	 * applies only its own filter.
	 *
	 * @return void
	 */
	public function test_plugins_are_isolated_from_each_other() {
		$features = static::features();
		$other    = static::other_features();
		$this->store( static::id(), true );
		$this->store( static::other_id(), false );

		$this->assertTrue( $features::is_enabled( 'bundled-translations' ) );
		$this->assertFalse( $other::is_enabled( 'bundled-translations' ) );
		$this->assertSame( array( 'bundled-translations' => true ), $features::sanitize_option( array() ) );
		$this->assertSame( array( 'bundled-translations' => false ), $other::sanitize_option( array() ) );

		$this->filter( static::id(), false );
		$this->assertFalse( $features::is_enabled( 'bundled-translations' ) );

		$this->filter( static::other_id(), true );
		$this->assertFalse( $features::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( $other::is_enabled( 'bundled-translations' ) );
	}

	/**
	 * Forced values, both ways.
	 *
	 * @return array<string,array{bool}>
	 */
	public static function forced_values() {
		return array(
			'forced on'  => array( true ),
			'forced off' => array( false ),
		);
	}

	/**
	 * A per-feature constant beats the stored value, the master switch, and
	 * the filter; saving keeps the stored preference, and the other plugin
	 * stays editable.
	 *
	 * @param bool $forced Constant value.
	 * @return void
	 */
	#[DataProvider( 'forced_values' )]
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_per_feature_constant_wins( $forced ) {
		$features = static::features();
		$other    = static::other_features();
		$stored   = array( 'bundled-translations' => ! $forced );
		$this->store( static::id(), ! $forced );
		$this->filter( static::id(), ! $forced );
		define( strtoupper( static::id() ) . '_INTERNAL', true );
		define( strtoupper( static::id() ) . '_FEATURE_BUNDLED_TRANSLATIONS', $forced );

		$this->assertSame( $forced, $features::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( $features::is_forced( 'bundled-translations' ) );
		$this->assertSame( $stored, $features::sanitize_option( array( 'bundled-translations' => $forced ) ) );
		$this->assertSame( $stored, $features::sanitize_option( array() ) );

		$this->assertFalse( $other::is_enabled( 'bundled-translations' ) );
		$this->assertFalse( $other::is_forced( 'bundled-translations' ) );
		$this->assertSame(
			array( 'bundled-translations' => true ),
			$other::sanitize_option( array( 'bundled-translations' => true ) )
		);
	}

	/**
	 * The master switch enables and locks the flag. The filter can still
	 * change the effective value while the setting stays locked.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_master_switch_forces_features() {
		$features = static::features();
		$this->store( static::id(), false );
		define( strtoupper( static::id() ) . '_INTERNAL', true );

		$this->assertTrue( $features::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( $features::is_forced( 'bundled-translations' ) );
		$this->assertSame(
			array( 'bundled-translations' => false ),
			$features::sanitize_option( array( 'bundled-translations' => true ) )
		);

		$this->filter( static::id(), false );
		$this->assertFalse( $features::is_enabled( 'bundled-translations' ) );
		$this->assertTrue( $features::is_forced( 'bundled-translations' ) );
	}

	/**
	 * A master constant that is truthy but not strictly true is ignored.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_non_true_master_switch_is_ignored() {
		$features = static::features();
		define( strtoupper( static::id() ) . '_INTERNAL', 1 );

		$this->assertFalse( $features::is_enabled( 'bundled-translations' ) );
		$this->assertFalse( $features::is_forced( 'bundled-translations' ) );
	}

	/**
	 * The translations path follows the flag and points at this plugin's
	 * own directory.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_translations_path_follows_flag() {
		$features = static::features();
		define( strtoupper( static::id() ) . '_DIR', '/plugin/' );
		define( strtoupper( static::other_id() ) . '_DIR', '/other/' );
		$this->assertNull( $features::script_translations_path() );

		$this->store( static::id(), true );
		$this->assertSame( '/plugin/build/languages', $features::script_translations_path() );
	}
}
