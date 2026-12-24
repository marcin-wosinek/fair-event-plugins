<?php
/**
 * Tests for the Fair Form feature-flag adapter.
 *
 * @package FairForm
 */

namespace FairForm\Tests\Core;

use FairEventsShared\Tests\BundledTranslationFeaturesContract;
use FairFinance\Core\Features as Other_Features;
use FairForm\Core\Features;
use PHPUnit\Framework\TestCase;

require_once dirname( __DIR__, 3 ) . '/fair-payments-connector/__tests__/Shared/BundledTranslationFeaturesContract.php';
require_once dirname( __DIR__, 3 ) . '/fair-finance/src/Core/Features.php';

/**
 * Checks that Features resolves and saves through the shared rules with this
 * plugin's own option, constants, and filter.
 */
class FeaturesTest extends TestCase {

	use BundledTranslationFeaturesContract;

	/**
	 * This plugin's Features class.
	 *
	 * @return string
	 */
	protected static function features() {
		return Features::class;
	}

	/**
	 * This plugin's identifier.
	 *
	 * @return string
	 */
	protected static function id() {
		return 'fair_form';
	}

	/**
	 * Features class of the plugin active next to this one.
	 *
	 * @return string
	 */
	protected static function other_features() {
		return Other_Features::class;
	}

	/**
	 * Identifier of the plugin active next to this one.
	 *
	 * @return string
	 */
	protected static function other_id() {
		return 'fair_finance';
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
