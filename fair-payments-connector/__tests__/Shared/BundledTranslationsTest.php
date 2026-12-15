<?php
/**
 * Tests for the vendored FairEventsShared\BundledTranslations.
 *
 * Lives next to FeatureFlagsTest, which tests the shared resolver through
 * this plugin's production autoloader. Fair Finance and Fair Form pass their
 * own resolver and directory; their suites check that wiring.
 *
 * @package FairPaymentsConnector
 */

namespace FairEventsShared\Tests;

use FairEventsShared\BundledTranslations;
use FairEventsShared\FeatureFlags;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

/**
 * Registry entry and script-translation path of the bundled-translations
 * opt-in, across stored, filtered, and forced settings.
 */
class BundledTranslationsTest extends TestCase {

	private const OPTION  = 'fair_bundled_test_features';
	private const FILTER  = 'fair_bundled_test_feature_enabled';
	private const DIR     = '/plugins/owner/';
	private const BUNDLED = '/plugins/owner/build/languages';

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
	 * Path resolved through a resolver configured like a plugin's.
	 *
	 * @param string $dir Plugin directory.
	 * @return string|null
	 */
	private function path( $dir = self::DIR ) {
		$flags = new FeatureFlags(
			BundledTranslations::registry(),
			self::OPTION,
			'FAIR_BUNDLED_TEST_FEATURE_',
			'FAIR_BUNDLED_TEST_INTERNAL',
			self::FILTER
		);
		return BundledTranslations::script_translations_path( $flags, $dir );
	}

	/**
	 * Store the flag, or remove the option when null.
	 *
	 * @param bool|null $value Stored value.
	 * @return void
	 */
	private function store( $value ) {
		unset( $GLOBALS['_fair_test_options'][ self::OPTION ] );
		if ( null !== $value ) {
			$GLOBALS['_fair_test_options'][ self::OPTION ] = array( BundledTranslations::KEY => $value );
		}
	}

	/**
	 * Make the filter return a fixed result.
	 *
	 * @param bool $result Filter result.
	 * @return void
	 */
	private function filter_returns( $result ) {
		$GLOBALS['_fair_test_filters'][ self::FILTER ] = static function () use ( $result ) {
			return $result;
		};
	}

	/**
	 * The registry entry keeps its label, description, and off default.
	 *
	 * @return void
	 */
	public function test_registry_entry() {
		$this->assertSame( 'bundled-translations', BundledTranslations::KEY );
		$this->assertSame(
			array(
				'bundled-translations' => array(
					'label'       => 'Bundled translations',
					'description' => 'Load .mo/.json files shipped with the plugin instead of relying on WordPress.org language packs.',
					'default'     => false,
				),
			),
			BundledTranslations::registry()
		);
	}

	/**
	 * Language packs by default and for a stored false; the owning plugin's
	 * build/languages for a stored true; the filter overrides either way.
	 *
	 * @return void
	 */
	public function test_stored_and_filtered_settings() {
		$this->assertNull( $this->path(), 'missing option' );

		$this->store( false );
		$this->assertNull( $this->path(), 'stored false' );

		$this->store( true );
		$this->assertSame( self::BUNDLED, $this->path(), 'stored true' );
		$this->assertSame( '/plugins/other/build/languages', $this->path( '/plugins/other' ), 'directory without a trailing slash' );

		$this->filter_returns( false );
		$this->assertNull( $this->path(), 'filter off over stored true' );

		$this->store( false );
		$this->filter_returns( true );
		$this->assertSame( self::BUNDLED, $this->path(), 'filter on over stored false' );
	}

	/**
	 * Forced off keeps language packs despite a saved opt-in and an enabling
	 * filter.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_forced_off_ignores_saved_opt_in() {
		define( 'FAIR_BUNDLED_TEST_FEATURE_BUNDLED_TRANSLATIONS', false );
		$this->store( true );
		$this->filter_returns( true );

		$this->assertNull( $this->path() );
	}

	/**
	 * Forced on uses the shipped path despite a stored false and a disabling
	 * filter.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_forced_on_ignores_stored_value_and_filter() {
		define( 'FAIR_BUNDLED_TEST_FEATURE_BUNDLED_TRANSLATIONS', true );
		$this->store( false );
		$this->filter_returns( false );

		$this->assertSame( self::BUNDLED, $this->path() );
	}

	/**
	 * The master switch selects the shipped path; the filter can still send
	 * it back to language packs.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_master_switch_yields_to_filter() {
		define( 'FAIR_BUNDLED_TEST_INTERNAL', true );
		$this->assertSame( self::BUNDLED, $this->path() );

		$this->filter_returns( false );
		$this->assertNull( $this->path() );
	}
}
