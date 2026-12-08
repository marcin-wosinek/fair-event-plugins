<?php
/**
 * Second fixture registry for FeatureRegistryTest.
 *
 * @package FairPaymentsConnector
 */

namespace FairEventsShared\Tests;

use FairEventsShared\FeatureRegistry;

/**
 * Second fixture registry with different identifiers and no translated copy.
 */
class FeatureRegistryTestBeta extends FeatureRegistry {

	/**
	 * Registry.
	 *
	 * @return array<string,array>
	 */
	public static function registry() {
		return array(
			'bundled-translations' => array( 'default' => true ),
		);
	}

	/**
	 * Identifiers.
	 *
	 * @return array<string,string>
	 */
	protected static function configuration() {
		return array(
			'option'          => 'fair_beta_features',
			'constant_prefix' => 'FAIR_BETA_FEATURE_',
			'master_constant' => 'FAIR_BETA_INTERNAL',
			'filter'          => 'fair_beta_feature_enabled',
		);
	}

	/**
	 * Snapshot using the default (empty) translated copy.
	 *
	 * @return array<string,array>
	 */
	public static function all() {
		return self::snapshot();
	}
}
