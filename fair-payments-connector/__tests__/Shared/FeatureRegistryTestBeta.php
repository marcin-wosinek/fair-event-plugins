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

	public const OPTION = 'fair_beta_features';

	public const CONSTANT_PREFIX = 'FAIR_BETA_FEATURE_';

	public const MASTER_CONSTANT = 'FAIR_BETA_INTERNAL';

	public const FILTER = 'fair_beta_feature_enabled';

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
	 * Snapshot using the default (empty) translated copy.
	 *
	 * @return array<string,array>
	 */
	public static function all() {
		return self::snapshot();
	}
}
