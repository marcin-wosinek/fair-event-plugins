<?php
/**
 * Feature flag registry for Fair Finance.
 *
 * @package FairFinance
 */

namespace FairFinance\Core;

use FairEventsShared\FeatureRegistry;

defined( 'WPINC' ) || die;

/**
 * Feature flag registry.
 *
 * Resolution for is_enabled(), implemented by
 * {@see \FairEventsShared\FeatureFlags}:
 *
 *   1. Per-feature constant `FAIR_FINANCE_FEATURE_<UPPER>` (true/false) wins outright;
 *      the filter is not applied.
 *   2. Master switch `FAIR_FINANCE_INTERNAL` (strictly true) → enabled; otherwise
 *      the stored option `fair_finance_features` ([ key => bool ]) from the
 *      Settings UI, then the hardcoded default in the registry below.
 *   3. `fair_finance_feature_enabled` filter receives the step-2 result and has the
 *      last word — it can override the master switch, although
 *      is_forced() still reports the key as forced.
 */
class Features extends FeatureRegistry {

	public const OPTION = 'fair_finance_features';

	public const MASTER_CONSTANT = 'FAIR_FINANCE_INTERNAL';

	/**
	 * Canonical bundle registry.
	 *
	 * @return array<string,array{label:string,description:string,default:bool,always_on?:bool}>
	 */
	public static function registry() {
		return array(
			'bundled-translations' => array(
				'label'       => 'Bundled translations',
				'description' => 'Load .mo/.json files shipped with the plugin instead of relying on WordPress.org language packs.',
				'default'     => false,
			),
		);
	}

	/**
	 * Option, constant, and filter names for the shared resolver.
	 *
	 * @return array{option:string,constant_prefix:string,master_constant:string,filter:string}
	 */
	protected static function configuration() {
		return array(
			'option'          => self::OPTION,
			'constant_prefix' => 'FAIR_FINANCE_FEATURE_',
			'master_constant' => self::MASTER_CONSTANT,
			'filter'          => 'fair_finance_feature_enabled',
		);
	}

	/**
	 * Path passed to wp_set_script_translations() for the bundled-translations
	 * opt-in. Returns null when the flag is off.
	 *
	 * @return string|null
	 */
	public static function script_translations_path() {
		return self::bundled_languages_path( FAIR_FINANCE_DIR );
	}
}
