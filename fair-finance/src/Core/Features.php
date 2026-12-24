<?php
/**
 * Feature flag registry for Fair Finance.
 *
 * @package FairFinance
 */

namespace FairFinance\Core;

use FairEventsShared\BundledTranslationFeatures;
use FairEventsShared\FeatureFlags;

defined( 'WPINC' ) || die;

/**
 * Feature flag registry.
 *
 * Resolution for is_enabled(), implemented by
 * {@see \FairEventsShared\FeatureFlags} behind the shared static methods:
 *
 *   1. Per-feature constant `FAIR_FINANCE_FEATURE_<UPPER>` (true/false) wins outright;
 *      the filter is not applied.
 *   2. Master switch `FAIR_FINANCE_INTERNAL` (strictly true) → enabled; otherwise
 *      the stored option `fair_finance_features` ([ key => bool ]) from the
 *      Settings UI, then the hardcoded default in the shared registry.
 *   3. `fair_finance_feature_enabled` filter receives the step-2 result and has the
 *      last word — it can override the master switch, although
 *      is_forced() still reports the key as forced.
 */
class Features {

	use BundledTranslationFeatures;

	public const OPTION = 'fair_finance_features';

	public const MASTER_CONSTANT = 'FAIR_FINANCE_INTERNAL';

	/**
	 * Shared resolver configured with this plugin's registry, option,
	 * constants, and filter. Built per call so nothing is cached.
	 *
	 * @return FeatureFlags
	 */
	protected static function flags() {
		return new FeatureFlags(
			self::registry(),
			self::OPTION,
			'FAIR_FINANCE_FEATURE_',
			self::MASTER_CONSTANT,
			'fair_finance_feature_enabled'
		);
	}

	/**
	 * This plugin's directory.
	 *
	 * @return string
	 */
	protected static function plugin_dir() {
		return FAIR_FINANCE_DIR;
	}
}
