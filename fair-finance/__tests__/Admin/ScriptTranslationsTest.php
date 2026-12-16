<?php
/**
 * Script-translation registration for Fair Finance admin pages.
 *
 * @package FairFinance
 */

namespace FairFinance\Tests\Admin;

use FairFinance\Admin\AdminPages;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

/**
 * Runs the real admin enqueue path and records the path each script
 * registers its translations with: null leaves WordPress to resolve language
 * packs, a directory selects the plugin's shipped JSON. Each test runs in its
 * own process, because the plugin directory and per-feature constant are
 * constants.
 */
class ScriptTranslationsTest extends TestCase {

	/**
	 * Load the WordPress stubs and a plugin directory with one built page.
	 *
	 * @return void
	 */
	protected function setUp(): void {
		require_once __DIR__ . '/fixtures/script-stubs.php';

		// phpcs:disable WordPress.WP.AlternativeFunctions -- No WordPress filesystem in unit tests.
		$dir = sys_get_temp_dir() . '/fair-finance-scripts-' . getmypid() . '/';
		if ( ! is_dir( $dir . 'build/admin/budgets' ) ) {
			mkdir( $dir . 'build/admin/budgets', 0777, true );
		}
		file_put_contents( $dir . 'build/admin/budgets/index.asset.php', "<?php return array( 'dependencies' => array(), 'version' => '1' );" );
		// phpcs:enable WordPress.WP.AlternativeFunctions

		if ( ! defined( 'FAIR_FINANCE_DIR' ) ) {
			define( 'FAIR_FINANCE_DIR', $dir );
			define( 'FAIR_FINANCE_URL', 'https://example.test/fair-finance/' );
		}

		$GLOBALS['_fair_test_options']             = array();
		$GLOBALS['_fair_test_filters']             = array();
		$GLOBALS['_fair_test_script_translations'] = array();
	}

	/**
	 * Remove the temporary plugin directory.
	 *
	 * @return void
	 */
	protected function tearDown(): void {
		// phpcs:disable WordPress.WP.AlternativeFunctions -- No WordPress filesystem in unit tests.
		$path = FAIR_FINANCE_DIR . 'build/admin/budgets/index.asset.php';
		if ( file_exists( $path ) ) {
			unlink( $path );
		}
		foreach ( array( 'build/admin/budgets', 'build/admin', 'build', '' ) as $folder ) {
			if ( is_dir( FAIR_FINANCE_DIR . $folder ) ) {
				rmdir( FAIR_FINANCE_DIR . $folder );
			}
		}
		// phpcs:enable WordPress.WP.AlternativeFunctions
	}

	/**
	 * Enqueue the Budgets page and return its translation registrations.
	 *
	 * @return array<int,array{0:string,1:string,2:string|null}>
	 */
	private function enqueue_budgets() {
		( new AdminPages() )->enqueue_admin_scripts( 'fair-finance_page_fair-finance-budgets' );
		return $GLOBALS['_fair_test_script_translations'];
	}

	/**
	 * With no saved setting, the page script uses language packs.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_fresh_configuration_uses_language_packs() {
		$this->assertSame(
			array( array( 'fair-finance-budgets', 'fair-finance', null ) ),
			$this->enqueue_budgets()
		);
	}

	/**
	 * A saved opt-in uses Fair Finance's own build/languages directory, and
	 * another plugin's opt-in does not.
	 *
	 * @return void
	 */
	#[RunInSeparateProcess]
	#[PreserveGlobalState( false )]
	public function test_only_own_opt_in_selects_bundled_path() {
		$GLOBALS['_fair_test_options']['fair_form_features'] = array( 'bundled-translations' => true );
		$this->assertSame(
			array( array( 'fair-finance-budgets', 'fair-finance', null ) ),
			$this->enqueue_budgets()
		);

		$GLOBALS['_fair_test_script_translations']              = array();
		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => true );
		$GLOBALS['_fair_test_options']['fair_form_features']    = array( 'bundled-translations' => false );
		$this->assertSame(
			array( array( 'fair-finance-budgets', 'fair-finance', FAIR_FINANCE_DIR . 'build/languages' ) ),
			$this->enqueue_budgets()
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
		define( 'FAIR_FINANCE_FEATURE_BUNDLED_TRANSLATIONS', false );
		$GLOBALS['_fair_test_options']['fair_finance_features'] = array( 'bundled-translations' => true );

		$this->assertSame(
			array( array( 'fair-finance-budgets', 'fair-finance', null ) ),
			$this->enqueue_budgets()
		);
	}
}
