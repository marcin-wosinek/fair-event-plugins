<?php
/**
 * Tests for the Fair Form feature-flag adapter.
 *
 * @package FairForm
 */

namespace FairForm\Tests\Core;

use FairEventsShared\Tests\BundledTranslationFeaturesContract;
use FairForm\Core\Features;
use PHPUnit\Framework\TestCase;

require_once dirname( __DIR__, 3 ) . '/fair-payments-connector/__tests__/Shared/BundledTranslationFeaturesContract.php';

/**
 * Checks that Features resolves and saves through the shared rules with this
 * plugin's own option, constants, and filter.
 */
class FeaturesTest extends TestCase {

	use BundledTranslationFeaturesContract;

	/**
	 * This plugin's identifier.
	 *
	 * @return string
	 */
	protected static function id() {
		return 'fair_form';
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
}
