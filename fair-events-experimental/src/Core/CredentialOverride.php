<?php
/**
 * Connector credential overrides.
 *
 * @package FairEventsExperimental
 */

namespace FairEventsExperimental\Core;

use FairEventsShared\Security\CredentialResolver;

defined( 'WPINC' ) || die;

/**
 * Where a connector's credential override comes from, without reading the
 * saved credential.
 *
 * A connector's description changes only with an override, so registering
 * it on every request needs no option query (#2525). The Connectors screen
 * and every send still resolve the full credential.
 */
class CredentialOverride {

	/**
	 * The override source: 'env', 'constant' or 'none'.
	 *
	 * @param array $authentication Connector authentication metadata with
	 *                              env_var_name and constant_name.
	 * @return string
	 */
	public static function source( array $authentication ) {
		return CredentialResolver::resolve(
			(string) ( $authentication['env_var_name'] ?? '' ),
			(string) ( $authentication['constant_name'] ?? '' ),
			''
		)['source'];
	}
}
