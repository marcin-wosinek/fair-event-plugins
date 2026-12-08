<?php
/**
 * Feature flag registry for Fair Platform.
 *
 * @package FairPlatform
 */

namespace FairPlatform\Core;

use FairEventsShared\FeatureRegistry;

defined( 'WPINC' ) || die;

/**
 * Feature flag registry.
 *
 * Resolution for is_enabled(), implemented by
 * {@see \FairEventsShared\FeatureFlags}:
 *
 *   1. Per-feature constant `FAIR_PLATFORM_FEATURE_<UPPER>` (true/false) wins outright;
 *      the filter is not applied.
 *   2. Master switch `FAIR_PLATFORM_INTERNAL` (strictly true) → enabled; otherwise
 *      the stored option `fair_platform_features` ([ key => bool ]) from the
 *      Settings UI, then the hardcoded default in the registry below.
 *   3. `fair_platform_feature_enabled` filter receives the step-2 result and has the
 *      last word — it can override the master switch, although
 *      is_forced() still reports the key as forced.
 */
class Features extends FeatureRegistry {

	public const OPTION = 'fair_platform_features';

	public const MASTER_CONSTANT = 'FAIR_PLATFORM_INTERNAL';

	/**
	 * Canonical bundle registry. Labels/descriptions stay untranslated here so
	 * `is_enabled()` is safe to call before `init`.
	 *
	 * @return array<string,array{label:string,description:string,default:bool,always_on?:bool}>
	 */
	public static function registry() {
		return array(
			'core'                 => array(
				'label'       => 'Core',
				'description' => 'OAuth proxy endpoints and connection logging. Always on.',
				'default'     => true,
				'always_on'   => true,
			),
			'bundled-translations' => array(
				'label'       => 'Bundled translations',
				'description' => 'Load .mo/.json files shipped with the plugin instead of relying on WordPress.org language packs. Useful while a locale is below the 90% threshold on translate.wordpress.org or for in-progress strings.',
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
			'constant_prefix' => 'FAIR_PLATFORM_FEATURE_',
			'master_constant' => self::MASTER_CONSTANT,
			'filter'          => 'fair_platform_feature_enabled',
		);
	}

	/**
	 * Translated copy, with literal calls so string extraction finds it. Runs
	 * only for a settings snapshot, after `init`.
	 *
	 * @return array<string,array{label:string,description:string}>
	 */
	protected static function translated_copy() {
		return array(
			'core'                 => array(
				'label'       => __( 'Core', 'fair-platform' ),
				'description' => __( 'OAuth proxy endpoints and connection logging. Always on.', 'fair-platform' ),
			),
			'bundled-translations' => array(
				'label'       => __( 'Bundled translations', 'fair-platform' ),
				'description' => __( 'Load .mo/.json files shipped with the plugin instead of relying on WordPress.org language packs. Useful while a locale is below the 90% threshold on translate.wordpress.org or for in-progress strings.', 'fair-platform' ),
			),
		);
	}

	/**
	 * Full snapshot for the Settings UI.
	 *
	 * @return array<string,array>
	 */
	public static function all() {
		return self::snapshot();
	}
}
