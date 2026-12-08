<?php
/**
 * Feature flag registry for Fair Timetable.
 *
 * @package FairTimetable
 */

namespace FairTimetable\Core;

use FairEventsShared\FeatureRegistry;

defined( 'WPINC' ) || die;

/**
 * Feature flag registry.
 *
 * Resolution for is_enabled(), implemented by
 * {@see \FairEventsShared\FeatureFlags}:
 *
 *   1. Per-feature constant `FAIR_TIMETABLE_FEATURE_<UPPER>` (true/false) wins outright;
 *      the filter is not applied.
 *   2. Master switch `FAIR_TIMETABLE_INTERNAL` (strictly true) → enabled; otherwise
 *      the stored option `fair_timetable_features` ([ key => bool ]) from the
 *      Settings UI, then the hardcoded default in the registry below.
 *   3. `fair_timetable_feature_enabled` filter receives the step-2 result and has the
 *      last word — it can override the master switch, although
 *      is_forced() still reports the key as forced.
 */
class Features extends FeatureRegistry {

	public const OPTION = 'fair_timetable_features';

	public const MASTER_CONSTANT = 'FAIR_TIMETABLE_INTERNAL';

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
				'description' => 'Timetable blocks. Always on.',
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
			'constant_prefix' => 'FAIR_TIMETABLE_FEATURE_',
			'master_constant' => self::MASTER_CONSTANT,
			'filter'          => 'fair_timetable_feature_enabled',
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
				'label'       => __( 'Core', 'fair-timetable' ),
				'description' => __( 'Timetable blocks. Always on.', 'fair-timetable' ),
			),
			'bundled-translations' => array(
				'label'       => __( 'Bundled translations', 'fair-timetable' ),
				'description' => __( 'Load .mo/.json files shipped with the plugin instead of relying on WordPress.org language packs. Useful while a locale is below the 90% threshold on translate.wordpress.org or for in-progress strings.', 'fair-timetable' ),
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

	/**
	 * Path passed to wp_set_script_translations() for the bundled-translations
	 * opt-in. Returns null when the flag is off.
	 *
	 * @return string|null
	 */
	public static function script_translations_path() {
		return self::bundled_languages_path( plugin_dir_path( dirname( __DIR__ ) ) );
	}
}
