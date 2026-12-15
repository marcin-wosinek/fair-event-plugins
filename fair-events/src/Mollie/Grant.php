<?php
/**
 * The site's stored Mollie grant, shared with Fair Payments Connector
 *
 * @package FairEvents
 */

namespace FairEvents\Mollie;

use FairEventsShared\Security\ProtectedOptions;
use FairEventsShared\Security\SecretReadResult;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Reads, stores and refreshes the Mollie OAuth grant in the options Fair
 * Payments Connector already uses, so a grant made by either plugin works
 * for the other without reconnecting (#2741).
 *
 * The tokens are encrypted through the shared ProtectedOptions mechanism
 * with the same per-option keys the Connector uses. Only the owner of the
 * connection (see Connection::owns_connection()) may store or refresh it;
 * status() never makes a network call.
 *
 * Discovery prototype: the full implementation moves this into
 * fair-events-shared and has the Connector use it too.
 */
class Grant {

	const ACCESS_TOKEN  = 'fair_payment_mollie_access_token';
	const REFRESH_TOKEN = 'fair_payment_mollie_refresh_token';
	const EXPIRES       = 'fair_payment_mollie_token_expires';
	const CONNECTED     = 'fair_payment_mollie_connected';
	const ORGANIZATION  = 'fair_payment_organization_id';
	const PROFILE       = 'fair_payment_mollie_profile_id';
	const MODE          = 'fair_payment_mode';
	const SCOPES        = 'fair_payment_mollie_scopes';

	/**
	 * Serializes standalone refreshes: a non-autoloaded option added with
	 * add_option(), which fails while another request holds it.
	 */
	const REFRESH_LOCK = 'fair_events_mollie_refresh_lock';

	/**
	 * Seconds after which a refresh lock counts as abandoned.
	 */
	const LOCK_TTL = 60;

	/**
	 * An access token this close to expiry is refreshed before use.
	 */
	const EXPIRY_MARGIN = 300;

	/**
	 * Permissions ticket payments and refunds need.
	 */
	const REQUIRED_SCOPES = array( 'payments.read', 'payments.write', 'refunds.read', 'refunds.write' );

	/**
	 * Optional permission Fair Finance asks for; kept on reconnect.
	 */
	const SETTLEMENT_SCOPE = 'settlements.read';

	const AVAILABLE              = 'available';
	const ENCRYPTION_UNAVAILABLE = 'encryption_unavailable';
	const UNRECOVERABLE          = 'unrecoverable';

	/**
	 * Fair Event Plugins OAuth service.
	 */
	const SERVICE_URL = 'https://fair-event-plugins.com';

	/**
	 * Lets a development or test site use another OAuth service.
	 */
	const SERVICE_FILTER = 'fair_events_mollie_oauth_service_url';

	/**
	 * Protect the token options. Safe to call more than once, and harmless
	 * next to the Connector's own protection of the same options.
	 *
	 * @return void
	 */
	public static function protect() {
		if ( ! class_exists( ProtectedOptions::class ) ) {
			return;
		}

		ProtectedOptions::protect( self::ACCESS_TOKEN );
		ProtectedOptions::protect( self::REFRESH_TOKEN );
	}

	/**
	 * Whether the stored tokens can be read.
	 *
	 * @return string AVAILABLE, ENCRYPTION_UNAVAILABLE or UNRECOVERABLE.
	 */
	public static function credential_status() {
		if ( ! class_exists( ProtectedOptions::class ) ) {
			return self::AVAILABLE;
		}

		$status = self::AVAILABLE;
		foreach ( array( self::ACCESS_TOKEN, self::REFRESH_TOKEN ) as $option ) {
			$read = ProtectedOptions::read( $option )->status();
			if ( SecretReadResult::UNRECOVERABLE === $read ) {
				return self::UNRECOVERABLE;
			}
			if ( SecretReadResult::UNSUPPORTED === $read ) {
				$status = self::ENCRYPTION_UNAVAILABLE;
			}
		}

		return $status;
	}

	/**
	 * Recorded scopes, or null when the grant's permissions were never
	 * recorded (a grant from before scopes were stored).
	 *
	 * @return string[]|null
	 */
	public static function scopes() {
		$scopes = get_option( self::SCOPES, null );

		return is_array( $scopes ) && ! empty( $scopes )
			? array_values( array_filter( $scopes, 'is_string' ) )
			: null;
	}

	/**
	 * The stored connection, from options only: no provider or refresh call.
	 *
	 * @return array<string,mixed>
	 */
	public static function summary() {
		$scopes = self::scopes();

		return array(
			'connected'         => (bool) get_option( self::CONNECTED, false ),
			'credential_status' => self::credential_status(),
			'mode'              => 'live' === get_option( self::MODE, 'test' ) ? 'live' : 'test',
			'organization_id'   => (string) get_option( self::ORGANIZATION, '' ),
			'profile_id'        => (string) get_option( self::PROFILE, '' ),
			'scopes_recorded'   => null !== $scopes,
			'missing_scopes'    => null === $scopes ? array() : array_values( array_diff( self::REQUIRED_SCOPES, $scopes ) ),
			'token_expires'     => (int) get_option( self::EXPIRES, 0 ),
		);
	}

	/**
	 * Whether a new authorization should keep asking for settlement access.
	 *
	 * @return bool
	 */
	public static function wants_settlement_access() {
		$scopes = self::scopes();

		// Same filter Fair Finance uses with the Connector.
		return ( null !== $scopes && in_array( self::SETTLEMENT_SCOPE, $scopes, true ) )
			|| true === apply_filters( 'fair_payment_request_settlement_access', false );
	}

	/**
	 * Store a redeemed authorization. Nothing is written until the whole
	 * authorization is known to be usable, so a failed reconnect keeps the
	 * previous grant.
	 *
	 * @param array $credentials Redeemed credentials.
	 * @return true|WP_Error
	 */
	public static function store( array $credentials ) {
		$access     = $credentials['access_token'] ?? '';
		$refresh    = $credentials['refresh_token'] ?? '';
		$expires_in = (int) ( $credentials['expires_in'] ?? 0 );
		$profile_id = $credentials['profile_id'] ?? '';

		if ( ! is_string( $access ) || '' === $access || ! is_string( $refresh ) || '' === $refresh || $expires_in <= 0 || ! is_string( $profile_id ) || '' === $profile_id ) {
			return new WP_Error(
				'mollie_authorization_incomplete',
				__( 'The Mollie authorization response was incomplete. Nothing was changed; connect again.', 'fair-events' ),
				array( 'status' => 502 )
			);
		}

		if ( ! self::can_store() ) {
			return self::credentials_locked();
		}

		update_option( self::ACCESS_TOKEN, $access );
		update_option( self::REFRESH_TOKEN, $refresh );
		if ( self::last_write_failed() ) {
			return self::not_stored();
		}

		update_option( self::EXPIRES, time() + $expires_in );
		update_option( self::ORGANIZATION, sanitize_text_field( (string) ( $credentials['organization_id'] ?? '' ) ) );
		update_option( self::PROFILE, sanitize_text_field( $profile_id ) );
		update_option( self::MODE, empty( $credentials['test_mode'] ) ? 'live' : 'test' );
		update_option( self::CONNECTED, true );
		self::store_scopes( $credentials['scope'] ?? null, true );

		// The Connector caches a profile overview per mode.
		delete_transient( 'fair_payment_connection_overview_test' );
		delete_transient( 'fair_payment_connection_overview_live' );

		return true;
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

		$status = self::credential_status();
		if ( self::AVAILABLE !== $status ) {
			return self::unavailable( $status );
		}

		if ( ! get_option( self::CONNECTED, false ) ) {
			return self::reconnect_required();
		}

		$token = get_option( self::ACCESS_TOKEN );
		if ( is_string( $token ) && '' !== $token && time() < (int) get_option( self::EXPIRES, 0 ) - self::EXPIRY_MARGIN ) {
			return $token;
		}

		if ( ! self::acquire_lock() ) {
			return new WP_Error(
				'mollie_refresh_busy',
				__( 'The Mollie connection is being renewed by another request. Try again in a moment.', 'fair-events' ),
				array( 'status' => 503 )
			);
		}

		try {
			// Another request may have refreshed while this one waited: use
			// its result instead of spending the newer refresh token again.
			wp_cache_delete( self::EXPIRES, 'options' );
			wp_cache_delete( self::ACCESS_TOKEN, 'options' );
			wp_cache_delete( 'alloptions', 'options' );
			$token = get_option( self::ACCESS_TOKEN );
			if ( is_string( $token ) && '' !== $token && time() < (int) get_option( self::EXPIRES, 0 ) - self::EXPIRY_MARGIN ) {
				return $token;
			}

			$result = self::refresh();
			if ( ! is_wp_error( $result ) ) {
				$refreshed = true;
			}

			return $result;
		} finally {
			delete_option( self::REFRESH_LOCK );
		}
	}

	/**
	 * Exchange the refresh token through the OAuth service.
	 *
	 * @return string|WP_Error New access token.
	 */
	private static function refresh() {
		wp_cache_delete( self::REFRESH_TOKEN, 'options' );
		$refresh_token = get_option( self::REFRESH_TOKEN );
		if ( ! is_string( $refresh_token ) || '' === $refresh_token ) {
			self::mark_lost();
			return self::reconnect_required();
		}

		$response = wp_remote_post(
			self::service_url() . '/oauth/refresh',
			array(
				'timeout'     => 15,
				'redirection' => 0,
				'body'        => array( 'refresh_token' => $refresh_token ),
			)
		);

		$code = is_wp_error( $response ) ? 0 : (int) wp_remote_retrieve_response_code( $response );
		if ( is_wp_error( $response ) || $code >= 500 || 0 === $code ) {
			return self::provider_unavailable();
		}

		$body = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		if ( ! is_array( $body ) || empty( $body['success'] ) ) {
			// The service relays Mollie's rejection of the grant.
			self::mark_lost();
			return self::reconnect_required();
		}

		$data = $body['data']['data'] ?? null;
		if ( ! is_array( $data ) || empty( $data['access_token'] ) || ! is_string( $data['access_token'] ) || empty( $data['expires_in'] ) ) {
			return self::provider_unavailable();
		}

		update_option( self::ACCESS_TOKEN, $data['access_token'] );
		// Mollie may rotate the refresh token; the old one stops working then.
		if ( isset( $data['refresh_token'] ) && is_string( $data['refresh_token'] ) && '' !== $data['refresh_token'] ) {
			update_option( self::REFRESH_TOKEN, $data['refresh_token'] );
		}
		if ( self::last_write_failed() ) {
			return self::not_stored();
		}

		update_option( self::EXPIRES, time() + (int) $data['expires_in'] );
		// A refresh that reports no scopes keeps the recorded ones.
		self::store_scopes( $data['scope'] ?? null, false );

		return $data['access_token'];
	}

	/**
	 * Record granted scopes.
	 *
	 * @param mixed $scope             Space-separated scopes.
	 * @param bool  $forget_when_empty Forget the recorded scopes when none are reported.
	 * @return void
	 */
	private static function store_scopes( $scope, $forget_when_empty ) {
		$scopes = array();
		if ( is_string( $scope ) ) {
			foreach ( preg_split( '/\s+/', trim( $scope ) ) as $candidate ) {
				if ( 1 === preg_match( '/^[a-z0-9-]+(\.[a-z0-9-]+)+$/', $candidate ) && ! in_array( $candidate, $scopes, true ) ) {
					$scopes[] = $candidate;
				}
			}
		}

		if ( ! empty( $scopes ) ) {
			update_option( self::SCOPES, $scopes );
		} elseif ( $forget_when_empty ) {
			delete_option( self::SCOPES );
		}
	}

	/**
	 * Take the refresh lock, replacing an abandoned one.
	 *
	 * @return bool
	 */
	private static function acquire_lock() {
		if ( add_option( self::REFRESH_LOCK, time(), '', false ) ) {
			return true;
		}

		wp_cache_delete( self::REFRESH_LOCK, 'options' );
		$since = (int) get_option( self::REFRESH_LOCK, 0 );
		if ( $since > 0 && $since > time() - self::LOCK_TTL ) {
			return false;
		}

		delete_option( self::REFRESH_LOCK );

		return add_option( self::REFRESH_LOCK, time(), '', false );
	}

	/**
	 * Mark the grant unusable until the administrator reconnects.
	 *
	 * @return void
	 */
	private static function mark_lost() {
		update_option( self::CONNECTED, false );
	}

	/**
	 * Whether new tokens written now would be stored.
	 *
	 * @return bool
	 */
	private static function can_store() {
		return ! class_exists( ProtectedOptions::class )
			|| ( ProtectedOptions::can_store( self::ACCESS_TOKEN ) && ProtectedOptions::can_store( self::REFRESH_TOKEN ) );
	}

	/**
	 * Whether the last token write in this request kept the previous value.
	 *
	 * @return bool
	 */
	private static function last_write_failed() {
		return class_exists( ProtectedOptions::class )
			&& ( ProtectedOptions::last_write_failed( self::ACCESS_TOKEN ) || ProtectedOptions::last_write_failed( self::REFRESH_TOKEN ) );
	}

	/**
	 * The OAuth service base URL, without a trailing slash.
	 *
	 * @return string
	 */
	public static function service_url() {
		$url = apply_filters( self::SERVICE_FILTER, self::SERVICE_URL );

		return untrailingslashit( is_string( $url ) && '' !== $url ? $url : self::SERVICE_URL );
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
	 * Error while encrypted tokens cannot be replaced.
	 *
	 * @return WP_Error
	 */
	private static function credentials_locked() {
		return new WP_Error(
			'mollie_credentials_locked',
			__( 'The Mollie connection cannot be replaced while this server lacks the Sodium encryption support needed to store it. Nothing was changed.', 'fair-events' ),
			array( 'status' => 409 )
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
