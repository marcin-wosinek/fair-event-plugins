<?php
/**
 * Mollie permissions granted to this site's OAuth connection
 *
 * @package FairPaymentsConnector
 */

namespace FairPaymentsConnector\OAuth;

use FairEventsShared\Payments\MollieGrant;

defined( 'WPINC' ) || die;

/**
 * Records the permissions Mollie actually granted, as reported with the
 * tokens. Nothing here is derived from what was requested or from which
 * plugins are active — a connection made before scopes were recorded has
 * unknown permissions until it is reconnected.
 */
class GrantedScopes {

	/**
	 * Option holding the granted scopes as a list of strings. Deliberately
	 * not registered with register_setting(), so it never reaches
	 * /wp/v2/settings.
	 */
	const OPTION = MollieGrant::SCOPES;

	/**
	 * Permission needed to read settlements.
	 */
	const SETTLEMENTS_READ = 'settlements.read';

	/**
	 * Permission needed to create refunds.
	 */
	const REFUNDS_WRITE = 'refunds.write';

	/**
	 * Permission needed to read refunds back.
	 */
	const REFUNDS_READ = 'refunds.read';

	/**
	 * Turn Mollie's space-separated scope string into a clean list.
	 *
	 * @param mixed $scope Scope string as returned by Mollie.
	 * @return string[] Unique, well-formed scopes in the order given.
	 */
	public static function normalize( $scope ) {
		return MollieGrant::normalize_scopes( $scope );
	}

	/**
	 * Record the scopes that came with a set of tokens. A response without
	 * usable scope metadata leaves the permissions unknown.
	 *
	 * @param mixed $scope Scope string as returned by Mollie.
	 * @return void
	 */
	public static function store( $scope ) {
		MollieGrant::store_scopes( $scope );
	}

	/**
	 * Forget the recorded scopes.
	 *
	 * @return void
	 */
	public static function clear() {
		delete_option( self::OPTION );
	}

	/**
	 * Recorded scopes, or null when the connection's permissions are unknown.
	 *
	 * @return string[]|null
	 */
	public static function get() {
		return MollieGrant::scopes();
	}

	/**
	 * Whether settlements may be read: an active connection whose recorded
	 * scopes include exactly `settlements.read`.
	 *
	 * @return bool
	 */
	public static function has_settlement_access() {
		if ( ! get_option( 'fair_payment_mollie_connected', false ) ) {
			return false;
		}

		$scopes = self::get();

		return null !== $scopes && in_array( self::SETTLEMENTS_READ, $scopes, true );
	}

	/**
	 * Refund permissions an active connection still lacks. Refunds need both
	 * `refunds.write` and `refunds.read`: a refund whose outcome can't be
	 * read back can't be tracked. Unknown permissions (a connection made
	 * before scopes were recorded) lack both.
	 *
	 * @return string[] Missing scopes; empty when refunds are allowed.
	 */
	public static function missing_refund_scopes() {
		$required = array( self::REFUNDS_WRITE, self::REFUNDS_READ );
		$scopes   = self::get();

		if ( null === $scopes ) {
			return $required;
		}

		return array_values( array_diff( $required, $scopes ) );
	}

	/**
	 * Whether refunds may be created and read: an active connection whose
	 * recorded scopes include both refund permissions.
	 *
	 * @return bool
	 */
	public static function has_refund_access() {
		return (bool) get_option( 'fair_payment_mollie_connected', false ) && empty( self::missing_refund_scopes() );
	}

	/**
	 * Whether a plugin on this site wants settlement access requested when
	 * connecting to Mollie. Fair Finance turns this on.
	 *
	 * @return bool
	 */
	public static function is_settlement_access_requested() {
		/**
		 * Filters whether the Mollie connection should also request
		 * permission to read settlements.
		 *
		 * @param bool $requested Whether to request settlement access. Default false.
		 */
		return true === apply_filters( 'fair_payment_request_settlement_access', false );
	}
}
