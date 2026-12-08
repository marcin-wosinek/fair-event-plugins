<?php
/**
 * Fixture registry for FeatureRegistryTest.
 *
 * @package FairPaymentsConnector
 */

namespace FairEventsShared\Tests;

use FairEventsShared\FeatureRegistry;

/**
 * Fixture registry with translated copy and the bundled-translations opt-in.
 */
class FeatureRegistryTestAlpha extends FeatureRegistry {

	/**
	 * Registry.
	 *
	 * @return array<string,array>
	 */
	public static function registry() {
		return array(
			'core'                 => array(
				'label'       => 'Core',
				'description' => 'Always on.',
				'default'     => true,
				'always_on'   => true,
			),
			'bundled-translations' => array(
				'label'       => 'Bundled',
				'description' => 'Raw bundled copy.',
				'default'     => false,
				'central'     => true,
			),
		);
	}

	/**
	 * Identifiers.
	 *
	 * @return array<string,string>
	 */
	protected static function configuration() {
		return array(
			'option'          => 'fair_alpha_features',
			'constant_prefix' => 'FAIR_ALPHA_FEATURE_',
			'master_constant' => 'FAIR_ALPHA_INTERNAL',
			'filter'          => 'fair_alpha_feature_enabled',
		);
	}

	/**
	 * Translated copy; counts how often it runs.
	 *
	 * @return array<string,array<string,string>>
	 */
	protected static function translated_copy() {
		$GLOBALS['_fair_test_copy_calls'] = ( $GLOBALS['_fair_test_copy_calls'] ?? 0 ) + 1;

		return array(
			'bundled-translations' => array( 'label' => __( 'Translated bundled', 'fair-alpha' ) ),
		);
	}

	/**
	 * Snapshot without the central field.
	 *
	 * @return array<string,array>
	 */
	public static function all() {
		return self::snapshot();
	}

	/**
	 * Snapshot with the central field.
	 *
	 * @return array<string,array>
	 */
	public static function all_with_central() {
		return self::snapshot( true );
	}

	/**
	 * Bundled path for a fake plugin directory.
	 *
	 * @return string|null
	 */
	public static function script_translations_path() {
		return self::bundled_languages_path( '/plugins/alpha/' );
	}
}
