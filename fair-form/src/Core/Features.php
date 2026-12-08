<?php
/**
 * Feature flag registry for Fair Form.
 *
 * @package FairForm
 */

namespace FairForm\Core;

use FairEventsShared\FeatureRegistry;

defined( 'WPINC' ) || die;

/**
 * Feature flag registry.
 *
 * Resolution for is_enabled(), implemented by
 * {@see \FairEventsShared\FeatureFlags}:
 *
 *   1. Per-feature constant `FAIR_FORM_FEATURE_<UPPER>` (true/false) wins outright;
 *      the filter is not applied.
 *   2. Master switch `FAIR_FORM_INTERNAL` (strictly true) → enabled; otherwise
 *      the stored option `fair_form_features` ([ key => bool ]) from the
 *      Settings UI, then the hardcoded default in the registry below.
 *   3. `fair_form_feature_enabled` filter receives the step-2 result and has the
 *      last word — it can override the master switch, although
 *      is_forced() still reports the key as forced.
 */
class Features extends FeatureRegistry {

	public const OPTION = 'fair_form_features';

	public const MASTER_CONSTANT = 'FAIR_FORM_INTERNAL';

	public const CONSTANT_PREFIX = 'FAIR_FORM_FEATURE_';

	public const FILTER = 'fair_form_feature_enabled';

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
	 * Path passed to wp_set_script_translations() for the bundled-translations
	 * opt-in. Returns null when the flag is off.
	 *
	 * @return string|null
	 */
	public static function script_translations_path() {
		return self::bundled_languages_path( FAIR_FORM_DIR );
	}
}
