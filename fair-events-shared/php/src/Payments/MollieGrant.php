<?php
/**
 * The site's stored Mollie OAuth grant
 *
 * @package FairEventsShared
 */

namespace FairEventsShared\Payments;

use FairEventsShared\Security\ProtectedOptions;
use FairEventsShared\Security\SecretReadResult;

defined( 'WPINC' ) || die;

/**
 * Stores, protects and refreshes the Mollie OAuth grant in the options Fair
 * Payments Connector has always used, so a grant made by Fair Events or the
 * Connector works for the other without reconnecting (#2741).
 *
 * Only the plugin that owns the connection may call replace() or
 * access_token(): the Connector whenever it is active, Fair Events only
 * without it (#2639). Both take the same lock, so a refresh and a grant
 * replacement never interleave, and a refresh never overwrites newer
 * credentials.
 *
 * This class carries no translations: it reports outcome codes, and each
 * plugin turns them into its own messages and audit entries.
 */
class MollieGrant {

	const ACCESS_TOKEN  = 'fair_payment_mollie_access_token';
	const REFRESH_TOKEN = 'fair_payment_mollie_refresh_token';
	const EXPIRES       = 'fair_payment_mollie_token_expires';
	const CONNECTED     = 'fair_payment_mollie_connected';
	const ORGANIZATION  = 'fair_payment_organization_id';
	const PROFILE       = 'fair_payment_mollie_profile_id';
	const MODE          = 'fair_payment_mode';
	const SCOPES        = 'fair_payment_mollie_scopes';

	/**
	 * Protected token options.
	 */
	const TOKEN_OPTIONS = array( self::ACCESS_TOKEN, self::REFRESH_TOKEN );

	/**
	 * Set once every stored token is encrypted (or there was none to convert).
	 */
	const CONVERSION_OPTION = 'fair_payment_mollie_credentials_converted';

	/**
	 * Serializes refreshes and replacements: a non-autoloaded option added
	 * with add_option(), which fails while another request holds it.
	 */
	const LOCK = 'fair_payment_mollie_grant_lock';

	/**
	 * Seconds after which a lock counts as abandoned.
	 */
	const LOCK_TTL = 60;

	/**
	 * Seconds a request waits for the lock: a little longer than a refresh
	 * call may take.
	 */
	const LOCK_WAIT = 20;

	/**
	 * Filter for the lock wait, in seconds.
	 */
	const LOCK_WAIT_FILTER = 'fair_payment_mollie_grant_lock_wait';

	/**
	 * An access token this close to expiry is refreshed before use.
	 */
	const EXPIRY_MARGIN = 300;

	/**
	 * Fair Event Plugins OAuth service.
	 */
	const SERVICE_URL = 'https://fair-event-plugins.com';

	/**
	 * The Connector caches a profile overview per mode.
	 */
	const OVERVIEW_TRANSIENTS = array( 'fair_payment_connection_overview_test', 'fair_payment_connection_overview_live' );

	// Credential status.
	const AVAILABLE              = 'available';
	const ENCRYPTION_UNAVAILABLE = 'encryption_unavailable';
	const UNRECOVERABLE          = 'unrecoverable';

	// Outcomes of replace() and access_token().
	const STORED             = 'stored';
	const INCOMPLETE         = 'incomplete';
	const CREDENTIALS_LOCKED = 'credentials_locked';
	const NOT_STORED         = 'not_stored';
	const BUSY               = 'busy';
	const CURRENT            = 'current';
	const REFRESHED          = 'refreshed';
	const LOST               = 'lost';
	const UNREACHABLE        = 'unreachable';

	// Why a refresh lost the connection.
	const LOST_NO_REFRESH_TOKEN = 'no_refresh_token';
	const LOST_REJECTED         = 'rejected';
	const LOST_MALFORMED        = 'malformed';

	/**
	 * Protect the token options. Runs on every request of the owner, before
	 * any token is read or written. Safe to call more than once.
	 *
	 * @return void
	 */
	public static function protect() {
		foreach ( self::TOKEN_OPTIONS as $option ) {
			ProtectedOptions::protect( $option );
		}
	}

	/**
	 * Encrypt tokens stored as plaintext, once. While encryption support is
	 * unavailable, or a conversion fails, the plaintext stays usable and the
	 * conversion is tried again on a later request.
	 *
	 * @return void
	 */
	public static function maybe_convert() {
		if ( get_option( self::CONVERSION_OPTION ) ) {
			return;
		}

		$done     = array( ProtectedOptions::CONVERTED, ProtectedOptions::ENCRYPTED, ProtectedOptions::EMPTY_VALUE, ProtectedOptions::CHANGED );
		$complete = true;
		foreach ( self::TOKEN_OPTIONS as $option ) {
			if ( ! in_array( ProtectedOptions::convert( $option ), $done, true ) ) {
				$complete = false;
			}
		}

		if ( $complete ) {
			update_option( self::CONVERSION_OPTION, 1 );
		}
	}

	/**
	 * Whether the stored tokens can be used.
	 *
	 * @return string AVAILABLE, ENCRYPTION_UNAVAILABLE or UNRECOVERABLE.
	 */
	public static function credential_status() {
		$status = self::AVAILABLE;
		foreach ( self::TOKEN_OPTIONS as $option ) {
			$read = ProtectedOptions::read( $option )->status();

			// Unrecoverable needs a reconnect whatever the other token says.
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
	 * Whether every stored token is encrypted.
	 *
	 * @return bool False when a token is stored as plaintext, or none is stored.
	 */
	public static function is_encrypted() {
		$any = false;
		foreach ( self::TOKEN_OPTIONS as $option ) {
			$raw = ProtectedOptions::raw( $option );
			if ( ! is_string( $raw ) || '' === $raw ) {
				continue;
			}
			if ( ! ProtectedOptions::read( $option )->is_encrypted() ) {
				return false;
			}
			$any = true;
		}

		return $any;
	}

	/**
	 * Whether new tokens written now would be stored. False while encryption
	 * support is unavailable and the stored tokens are encrypted: they are
	 * never replaced by plaintext.
	 *
	 * @return bool
	 */
	public static function can_store() {
		foreach ( self::TOKEN_OPTIONS as $option ) {
			if ( ! ProtectedOptions::can_store( $option ) ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Whether the last token write in this request kept the previous value
	 * instead of storing the new one.
	 *
	 * @return bool
	 */
	public static function last_write_failed() {
		foreach ( self::TOKEN_OPTIONS as $option ) {
			if ( ProtectedOptions::last_write_failed( $option ) ) {
				return true;
			}
		}

		return false;
	}

	/**
	 * Turn Mollie's space-separated scope string into a clean list.
	 *
	 * @param mixed $scope Scope string as returned by Mollie.
	 * @return string[] Unique, well-formed scopes in the order given.
	 */
	public static function normalize_scopes( $scope ) {
		if ( ! is_string( $scope ) ) {
			return array();
		}

		$scopes = array();
		foreach ( preg_split( '/\s+/', trim( $scope ) ) as $candidate ) {
			if ( 1 === preg_match( '/^[a-z0-9-]+(\.[a-z0-9-]+)+$/', $candidate ) && ! in_array( $candidate, $scopes, true ) ) {
				$scopes[] = $candidate;
			}
		}

		return $scopes;
	}

	/**
	 * Record the scopes that came with a set of tokens. A response without
	 * usable scope metadata leaves the permissions unknown.
	 *
	 * @param mixed $scope Scope string as returned by Mollie.
	 * @return void
	 */
	public static function store_scopes( $scope ) {
		$scopes = self::normalize_scopes( $scope );

		if ( empty( $scopes ) ) {
			delete_option( self::SCOPES );
			return;
		}

		update_option( self::SCOPES, $scopes );
	}

	/**
	 * Recorded scopes, or null when the grant's permissions were never
	 * recorded (a grant from before scopes were stored).
	 *
	 * @return string[]|null
	 */
	public static function scopes() {
		$scopes = get_option( self::SCOPES, null );

		if ( ! is_array( $scopes ) || empty( $scopes ) ) {
			return null;
		}

		return array_values( array_filter( $scopes, 'is_string' ) );
	}

	/**
	 * The stored payment mode.
	 *
	 * @return string 'test' or 'live'; 'test' when none is stored.
	 */
	public static function mode() {
		return 'live' === get_option( self::MODE, 'test' ) ? 'live' : 'test';
	}

	/**
	 * Store a new authorization, replacing the previous grant. Nothing is
	 * written until the authorization is known to be complete, so a failed
	 * reconnect keeps the previous grant.
	 *
	 * @param array       $credentials {
	 *     Redeemed credentials.
	 *
	 *     @type string $access_token    Access token.
	 *     @type string $refresh_token   Refresh token.
	 *     @type int    $expires_in      Access token lifetime, in seconds.
	 *     @type string $profile_id      Mollie profile ID.
	 *     @type string $organization_id Mollie organization ID.
	 *     @type string $scope           Space-separated granted scopes.
	 * }
	 * @param string|null $mode 'test' or 'live' to set the payment mode;
	 *                          null keeps the stored mode, or starts a
	 *                          site without one in test mode.
	 * @return string STORED, INCOMPLETE, CREDENTIALS_LOCKED, NOT_STORED or BUSY.
	 */
	public static function replace( array $credentials, $mode = null ) {
		$access     = $credentials['access_token'] ?? '';
		$refresh    = $credentials['refresh_token'] ?? '';
		$expires_in = (int) ( $credentials['expires_in'] ?? 0 );
		$profile_id = $credentials['profile_id'] ?? '';

		// The profile may be empty: released Connector callbacks allow it.
		if ( ! is_string( $access ) || '' === $access || ! is_string( $refresh ) || '' === $refresh || $expires_in <= 0 || ! is_string( $profile_id ) ) {
			return self::INCOMPLETE;
		}

		// Encrypted tokens are never replaced by plaintext: while encryption
		// support is missing, the stored grant waits for its return.
		if ( ! self::can_store() ) {
			return self::CREDENTIALS_LOCKED;
		}

		if ( ! self::acquire_lock() ) {
			return self::BUSY;
		}

		try {
			update_option( self::ACCESS_TOKEN, $access );
			update_option( self::REFRESH_TOKEN, $refresh );

			// A failed encryption keeps the previous tokens rather than
			// storing plaintext.
			if ( self::last_write_failed() ) {
				return self::NOT_STORED;
			}

			update_option( self::EXPIRES, time() + $expires_in );
			update_option( self::ORGANIZATION, sanitize_text_field( (string) ( $credentials['organization_id'] ?? '' ) ) );
			update_option( self::PROFILE, sanitize_text_field( $profile_id ) );
			update_option( self::CONNECTED, true );

			if ( 'test' === $mode || 'live' === $mode ) {
				update_option( self::MODE, $mode );
			} elseif ( false === get_option( self::MODE ) ) {
				update_option( self::MODE, 'test' );
			}

			// The scopes belong to these tokens: record what Mollie granted,
			// or forget the previous grant's when none were reported.
			self::store_scopes( $credentials['scope'] ?? null );
			self::forget_overview();

			return self::STORED;
		} finally {
			self::release_lock();
		}
	}

	/**
	 * A usable access token, refreshed through the OAuth service when it is
	 * about to expire. Only the connection's owner may call this.
	 *
	 * @param string $service_url OAuth service base URL, without a trailing slash.
	 * @return array{status: string, token: string, reason: string, was_connected: bool}
	 *     status: CURRENT or REFRESHED with a token; otherwise
	 *     ENCRYPTION_UNAVAILABLE, UNRECOVERABLE, BUSY, UNREACHABLE or LOST.
	 *     For LOST, reason is a LOST_* code, and was_connected tells whether
	 *     this call is what marked the grant lost.
	 */
	public static function access_token( $service_url = self::SERVICE_URL ) {
		$credentials = self::credential_status();
		if ( self::AVAILABLE !== $credentials ) {
			return self::result( $credentials );
		}

		$token = self::valid_stored_token();
		if ( null !== $token ) {
			return self::result( self::CURRENT, $token );
		}

		if ( ! self::acquire_lock() ) {
			return self::result( self::BUSY );
		}

		try {
			// Another request may have refreshed or replaced the grant while
			// this one waited: use its token instead of spending the newer
			// refresh token again.
			self::forget_cached_grant();
			$token = self::valid_stored_token();
			if ( null !== $token ) {
				return self::result( self::CURRENT, $token );
			}

			return self::refresh( rtrim( (string) $service_url, '/' ) );
		} finally {
			self::release_lock();
		}
	}

	/**
	 * Exchange the refresh token through the OAuth service. Runs under the lock.
	 *
	 * @param string $service_url OAuth service base URL.
	 * @return array See access_token().
	 */
	private static function refresh( $service_url ) {
		$refresh_token = get_option( self::REFRESH_TOKEN );
		if ( ! is_string( $refresh_token ) || '' === $refresh_token ) {
			return self::lost( self::LOST_NO_REFRESH_TOKEN );
		}

		$response = wp_remote_post(
			$service_url . '/oauth/refresh',
			array(
				'timeout'     => 15,
				'redirection' => 0,
				'body'        => array( 'refresh_token' => $refresh_token ),
			)
		);

		// Transport failures and server errors are worth retrying: the
		// grant itself may be fine.
		$code = is_wp_error( $response ) ? 0 : (int) wp_remote_retrieve_response_code( $response );
		if ( 0 === $code || $code >= 500 ) {
			return self::result( self::UNREACHABLE );
		}

		$body = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		if ( ! is_array( $body ) ) {
			return self::result( self::UNREACHABLE );
		}

		// The service relays Mollie's rejection of the grant.
		if ( empty( $body['success'] ) ) {
			return self::lost( self::LOST_REJECTED );
		}

		$data = $body['data']['data'] ?? null;
		if ( ! is_array( $data ) || ! isset( $data['access_token'], $data['expires_in'] ) || ! is_string( $data['access_token'] ) || '' === $data['access_token'] || (int) $data['expires_in'] <= 0 ) {
			return self::lost( self::LOST_MALFORMED );
		}

		update_option( self::ACCESS_TOKEN, $data['access_token'] );
		// Mollie may rotate the refresh token; the old one stops working then.
		if ( isset( $data['refresh_token'] ) && is_string( $data['refresh_token'] ) && '' !== $data['refresh_token'] ) {
			update_option( self::REFRESH_TOKEN, $data['refresh_token'] );
		}
		if ( self::last_write_failed() ) {
			return self::result( self::NOT_STORED );
		}

		update_option( self::EXPIRES, time() + (int) $data['expires_in'] );

		// Replace the recorded permissions only with ones this response
		// reports. A refresh that says nothing about scopes keeps what the
		// authorization recorded, and never grants anything by itself.
		if ( ! empty( self::normalize_scopes( $data['scope'] ?? null ) ) ) {
			self::store_scopes( $data['scope'] );
		}

		return self::result( self::REFRESHED, $data['access_token'] );
	}

	/**
	 * Mark the grant unusable until the administrator reconnects.
	 *
	 * @param string $reason LOST_* code.
	 * @return array See access_token().
	 */
	private static function lost( $reason ) {
		$was_connected = (bool) get_option( self::CONNECTED, false );
		update_option( self::CONNECTED, false );

		$result                  = self::result( self::LOST );
		$result['reason']        = $reason;
		$result['was_connected'] = $was_connected;

		return $result;
	}

	/**
	 * An outcome of access_token().
	 *
	 * @param string $status Outcome.
	 * @param string $token  Access token, for CURRENT and REFRESHED.
	 * @return array{status: string, token: string, reason: string, was_connected: bool}
	 */
	private static function result( $status, $token = '' ) {
		return array(
			'status'        => $status,
			'token'         => (string) $token,
			'reason'        => '',
			'was_connected' => false,
		);
	}

	/**
	 * The stored access token while it is not about to expire.
	 *
	 * @return string|null
	 */
	private static function valid_stored_token() {
		$token = get_option( self::ACCESS_TOKEN );

		return is_string( $token ) && '' !== $token && time() < (int) get_option( self::EXPIRES, 0 ) - self::EXPIRY_MARGIN
			? $token
			: null;
	}

	/**
	 * Take the lock, waiting for another request to finish with it, and
	 * replacing one that was abandoned.
	 *
	 * @return bool Whether this request holds the lock.
	 */
	private static function acquire_lock() {
		$wait     = (float) apply_filters( self::LOCK_WAIT_FILTER, self::LOCK_WAIT );
		$deadline = microtime( true ) + max( 0.0, $wait );

		do {
			if ( add_option( self::LOCK, time(), '', false ) ) {
				return true;
			}

			wp_cache_delete( self::LOCK, 'options' );
			$since = (int) get_option( self::LOCK, 0 );
			if ( $since <= time() - self::LOCK_TTL ) {
				// Abandoned, or released between the two calls: replace it.
				delete_option( self::LOCK );
				if ( add_option( self::LOCK, time(), '', false ) ) {
					return true;
				}
			}

			if ( microtime( true ) >= $deadline ) {
				return false;
			}

			usleep( 200000 );
		} while ( true );
	}

	/**
	 * Release the lock.
	 *
	 * @return void
	 */
	private static function release_lock() {
		delete_option( self::LOCK );
	}

	/**
	 * Drop cached copies of the grant, so the next read sees what another
	 * request wrote.
	 *
	 * @return void
	 */
	private static function forget_cached_grant() {
		foreach ( array( self::ACCESS_TOKEN, self::REFRESH_TOKEN, self::EXPIRES, self::CONNECTED ) as $option ) {
			wp_cache_delete( $option, 'options' );
		}
		wp_cache_delete( 'alloptions', 'options' );
		wp_cache_delete( 'notoptions', 'options' );
	}

	/**
	 * Forget the Connector's cached profile overview: it may now describe
	 * another profile or mode.
	 *
	 * @return void
	 */
	public static function forget_overview() {
		foreach ( self::OVERVIEW_TRANSIENTS as $transient ) {
			delete_transient( $transient );
		}
	}
}
