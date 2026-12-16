<?php
/**
 * The site's stored Mollie grant, shared with Fair Payments Connector
 *
 * @package FairEvents
 */

namespace FairEvents\Mollie;

use FairEventsShared\Payments\MollieGrant;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Fair Events' view of the Mollie OAuth grant (#2741). Storage, encryption,
 * scope handling, refresh and locking live in the shared MollieGrant, the
 * same code Fair Payments Connector uses, so a grant made by either plugin
 * works for the other without reconnecting. This class adds Fair Events'
 * messages and the status the settings page shows.
 *
 * Only the owner of the connection (see Connection::owns_connection()) may
 * store or refresh the grant; summary() never makes a network call.
 */
class Grant {

	const PROFILE = MollieGrant::PROFILE;
	const MODE    = MollieGrant::MODE;

	const AVAILABLE              = MollieGrant::AVAILABLE;
	const ENCRYPTION_UNAVAILABLE = MollieGrant::ENCRYPTION_UNAVAILABLE;
	const UNRECOVERABLE          = MollieGrant::UNRECOVERABLE;

	/**
	 * Permissions ticket payments and refunds need.
	 */
	const REQUIRED_SCOPES = array( 'payments.read', 'payments.write', 'refunds.read', 'refunds.write' );

	/**
	 * Optional permission Fair Finance asks for; kept on reconnect.
	 */
	const SETTLEMENT_SCOPE = 'settlements.read';

	/**
	 * Lets a development or test site use another OAuth service.
	 */
	const SERVICE_FILTER = 'fair_events_mollie_oauth_service_url';

	/**
	 * The stored connection, from options only: no provider or refresh call.
	 *
	 * @return array<string,mixed>
	 */
	public static function summary() {
		$scopes = MollieGrant::scopes();

		return array(
			'connected'         => (bool) get_option( MollieGrant::CONNECTED, false ),
			'credential_status' => MollieGrant::credential_status(),
			'mode'              => MollieGrant::mode(),
			'organization_id'   => (string) get_option( MollieGrant::ORGANIZATION, '' ),
			'profile_id'        => (string) get_option( MollieGrant::PROFILE, '' ),
			'scopes_recorded'   => null !== $scopes,
			'missing_scopes'    => null === $scopes ? array() : array_values( array_diff( self::REQUIRED_SCOPES, $scopes ) ),
			'token_expires'     => (int) get_option( MollieGrant::EXPIRES, 0 ),
		);
	}

	/**
	 * Whether a new authorization should keep asking for settlement access.
	 *
	 * @return bool
	 */
	public static function wants_settlement_access() {
		$scopes = MollieGrant::scopes();

		// Same filter Fair Finance uses with the Connector.
		return ( null !== $scopes && in_array( self::SETTLEMENT_SCOPE, $scopes, true ) )
			|| true === apply_filters( 'fair_payment_request_settlement_access', false );
	}

	/**
	 * Store a redeemed authorization. Keeps the payment mode the organizer
	 * chose, or starts a new site in test mode: Mollie's report of the mode
	 * is not used (#2741). Nothing is written unless the whole authorization
	 * is usable, so a failed reconnect keeps the previous grant.
	 *
	 * @param array $credentials Redeemed credentials.
	 * @return true|WP_Error
	 */
	public static function store( array $credentials ) {
		$profile_id = $credentials['profile_id'] ?? '';
		if ( ! is_string( $profile_id ) || '' === $profile_id ) {
			return self::incomplete();
		}

		switch ( MollieGrant::replace( $credentials ) ) {
			case MollieGrant::STORED:
				return true;
			case MollieGrant::INCOMPLETE:
				return self::incomplete();
			case MollieGrant::CREDENTIALS_LOCKED:
				return new WP_Error(
					'mollie_credentials_locked',
					__( 'The Mollie connection cannot be replaced while this server lacks the Sodium encryption support needed to store it. Nothing was changed.', 'fair-events' ),
					array( 'status' => 409 )
				);
			case MollieGrant::BUSY:
				return self::busy();
			default:
				return self::not_stored();
		}
	}

	/**
	 * Set the payment mode. Owner only.
	 *
	 * @param string $mode 'test' or 'live'.
	 * @return void
	 */
	public static function set_mode( $mode ) {
		update_option( MollieGrant::MODE, 'live' === $mode ? 'live' : 'test' );
		MollieGrant::forget_overview();
	}

	/**
	 * A usable access token, refreshed through the OAuth service when it is
	 * about to expire. Only the connection's owner may call this.
	 *
	 * @param bool $refreshed Set to true when this call refreshed the token.
	 * @return string|WP_Error
	 */
	public static function access_token( &$refreshed = false ) {
		$refreshed = false;

		if ( ! get_option( MollieGrant::CONNECTED, false ) ) {
			$status = MollieGrant::credential_status();
			return self::AVAILABLE === $status ? self::reconnect_required() : self::unavailable( $status );
		}

		$result = MollieGrant::access_token( self::service_url() );
		switch ( $result['status'] ) {
			case MollieGrant::CURRENT:
				return $result['token'];
			case MollieGrant::REFRESHED:
				$refreshed = true;
				return $result['token'];
			case MollieGrant::ENCRYPTION_UNAVAILABLE:
			case MollieGrant::UNRECOVERABLE:
				return self::unavailable( $result['status'] );
			case MollieGrant::LOST:
				return self::reconnect_required();
			case MollieGrant::BUSY:
				return self::busy();
			case MollieGrant::NOT_STORED:
				return self::not_stored();
			default:
				return self::provider_unavailable();
		}
	}

	/**
	 * The OAuth service base URL, without a trailing slash.
	 *
	 * @return string
	 */
	public static function service_url() {
		$url = apply_filters( self::SERVICE_FILTER, MollieGrant::SERVICE_URL );

		return rtrim( is_string( $url ) && '' !== $url ? $url : MollieGrant::SERVICE_URL, '/' );
	}

	/**
	 * Error for unreadable stored tokens.
	 *
	 * @param string $status Credential status.
	 * @return WP_Error
	 */
	public static function unavailable( $status ) {
		return self::ENCRYPTION_UNAVAILABLE === $status
			? new WP_Error(
				'mollie_credentials_unavailable',
				__( 'The Mollie connection is stored encrypted, but this server no longer provides the Sodium encryption support needed to read it. Ask your host to restore PHP Sodium support; the connection then works again without reconnecting.', 'fair-events' ),
				array( 'status' => 409 )
			)
			: self::reconnect_required();
	}

	/**
	 * Error for a grant that only a new authorization can replace.
	 *
	 * @return WP_Error
	 */
	public static function reconnect_required() {
		return new WP_Error(
			'mollie_reconnect_required',
			__( 'The Mollie connection was lost. Reconnect to Mollie to continue.', 'fair-events' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Error for a failure worth retrying later.
	 *
	 * @return WP_Error
	 */
	public static function provider_unavailable() {
		return new WP_Error(
			'mollie_unavailable',
			__( 'Mollie or the Fair Event Plugins OAuth service could not be reached. The connection was kept; try again later.', 'fair-events' ),
			array( 'status' => 502 )
		);
	}

	/**
	 * Error for an authorization without everything a grant needs.
	 *
	 * @return WP_Error
	 */
	private static function incomplete() {
		return new WP_Error(
			'mollie_authorization_incomplete',
			__( 'The Mollie authorization response was incomplete. Nothing was changed; connect again.', 'fair-events' ),
			array( 'status' => 502 )
		);
	}

	/**
	 * Error while another request renews or replaces the grant.
	 *
	 * @return WP_Error
	 */
	private static function busy() {
		return new WP_Error(
			'mollie_refresh_busy',
			__( 'The Mollie connection is being renewed by another request. Try again in a moment.', 'fair-events' ),
			array( 'status' => 503 )
		);
	}

	/**
	 * Error when encrypting new tokens failed.
	 *
	 * @return WP_Error
	 */
	private static function not_stored() {
		return new WP_Error(
			'mollie_credentials_not_stored',
			__( 'The Mollie authorization could not be stored securely. Try connecting again.', 'fair-events' ),
			array( 'status' => 500 )
		);
	}
}
