<?php
/**
 * Mollie OAuth request/response shaping
 *
 * @package FairPlatform
 */

namespace FairPlatform\OAuth;

defined( 'ABSPATH' ) || die;

/**
 * Side-effect-free pieces of the Mollie OAuth flow: which permissions are
 * requested, what a refresh hands back to the site, how a refresh token
 * is fingerprinted for the connection logs, and where an authorization
 * error may be returned to.
 */
class MollieOAuth {

	/**
	 * Version of the handoff protocol (#2741). A site that sends it gets a
	 * single-use handoff code in its return URL instead of the tokens, and
	 * redeems the code server to server with its verifier. Sites that do
	 * not send it keep the token return URL.
	 */
	const HANDOFF_PROTOCOL = '2';

	/**
	 * Store of Mollie handoff codes, shared with the redeem endpoint.
	 */
	const HANDOFF_STORE = 'mollie_handoff';

	/**
	 * Seconds a handoff code stays redeemable.
	 */
	const HANDOFF_TTL = 300;

	/**
	 * The only query a handoff return destination may carry: Fair Events →
	 * Settings → Payments.
	 */
	const HANDOFF_RETURN_QUERY = 'page=fair-events-settings&tab=payments';

	/**
	 * Permissions every connecting site requests.
	 */
	const BASE_SCOPE = 'payments.read payments.write refunds.read refunds.write organizations.read profiles.read profiles.write balances.read';

	/**
	 * Optional permission a site can ask for on top of the base set.
	 */
	const SETTLEMENT_SCOPE = 'settlements.read';

	/**
	 * Whether the authorize request asked for settlement access.
	 *
	 * A bounded flag rather than a scope list, so a site can only ever add
	 * the one optional permission this platform knows about.
	 *
	 * @param mixed $flag Raw `settlement_access` request value.
	 * @return bool
	 */
	public static function is_settlement_access_requested( $flag ) {
		return '1' === $flag;
	}

	/**
	 * Scope string for the Mollie authorization URL.
	 *
	 * @param bool $settlement_access Whether settlement access was requested.
	 * @return string Space-separated scopes.
	 */
	public static function authorization_scope( $settlement_access ) {
		return $settlement_access
			? self::BASE_SCOPE . ' ' . self::SETTLEMENT_SCOPE
			: self::BASE_SCOPE;
	}

	/**
	 * Data returned to the site after a token refresh.
	 *
	 * The scope and a rotated refresh token are passed on only when Mollie
	 * actually returned them, so the site never records a permission or
	 * credential this response did not carry.
	 *
	 * @param array $body Decoded Mollie token response.
	 * @return array Refresh payload for the site.
	 */
	public static function refresh_response_data( $body ) {
		$data = array(
			'access_token' => $body['access_token'],
			'expires_in'   => $body['expires_in'] ?? 3600,
		);

		if ( isset( $body['scope'] ) && is_string( $body['scope'] ) && '' !== $body['scope'] ) {
			$data['scope'] = $body['scope'];
		}

		if ( isset( $body['refresh_token'] ) && is_string( $body['refresh_token'] ) && '' !== $body['refresh_token'] ) {
			$data['refresh_token'] = $body['refresh_token'];
		}

		return $data;
	}

	/**
	 * Keyed fingerprint binding a refresh token to its connection log row.
	 *
	 * The token itself is never stored; without the server key the
	 * fingerprint cannot be matched against a guessed or leaked token.
	 *
	 * @param mixed  $refresh_token Refresh token.
	 * @param string $key           Server secret.
	 * @return string|null 64 hex characters, or null without a usable token or key.
	 */
	public static function refresh_token_fingerprint( $refresh_token, $key ) {
		if ( ! is_string( $refresh_token ) || '' === $refresh_token || ! is_string( $key ) || '' === $key ) {
			return null;
		}

		return hash_hmac( 'sha256', $refresh_token, $key );
	}

	/**
	 * The fingerprint a successful refresh leaves bound to the connection:
	 * the rotated token's when Mollie issued a different one, otherwise null
	 * so the existing binding is kept.
	 *
	 * @param array  $body          Decoded Mollie token response.
	 * @param string $refresh_token Refresh token the site sent.
	 * @param string $key           Server secret.
	 * @return string|null
	 */
	public static function rotated_refresh_token_fingerprint( $body, $refresh_token, $key ) {
		$data = self::refresh_response_data( $body );
		if ( ! isset( $data['refresh_token'] ) || $data['refresh_token'] === $refresh_token ) {
			return null;
		}

		return self::refresh_token_fingerprint( $data['refresh_token'], $key );
	}

	/**
	 * URL an authorization error is returned to, or '' when there is none.
	 *
	 * Only state data this platform stored for the authorization attempt
	 * names a site; without it the error must not be redirected anywhere.
	 *
	 * @param mixed  $state_data  Stored state data, or false when the state is unknown or expired.
	 * @param string $error       Error code.
	 * @param string $description Error description.
	 * @return string Redirect URL, or '' when the error cannot be returned to a site.
	 */
	public static function error_return_url( $state_data, $error, $description ) {
		if ( ! is_array( $state_data ) || empty( $state_data['return_url'] ) ) {
			return '';
		}

		return add_query_arg(
			array(
				'error'             => rawurlencode( $error ),
				'error_description' => rawurlencode( $description ),
				'state'             => rawurlencode( $state_data['client_state'] ?? '' ),
			),
			$state_data['return_url']
		);
	}

	/**
	 * Handoff part of an authorize request.
	 *
	 * @param array $params Unslashed query parameters.
	 * @return array{site_url: string, code_challenge: string}|null|false Null for a request without the handoff protocol, false for an invalid handoff request.
	 */
	public static function handoff_request( array $params ) {
		if ( ! isset( $params['protocol'] ) ) {
			return null;
		}

		$string = static function ( $key ) use ( $params ) {
			return isset( $params[ $key ] ) && is_string( $params[ $key ] ) ? $params[ $key ] : '';
		};

		if (
			self::HANDOFF_PROTOCOL !== $params['protocol']
			|| ! InstagramUnifiedLogin::is_code_challenge( $string( 'code_challenge' ) )
			|| ! InstagramUnifiedLogin::is_client_state( $string( 'state' ) )
			|| ! InstagramUnifiedLogin::is_admin_return_url( $string( 'return_url' ), $string( 'site_url' ), self::HANDOFF_RETURN_QUERY )
		) {
			return false;
		}

		return array(
			'site_url'       => InstagramUnifiedLogin::normalize_site_url( $string( 'site_url' ) ),
			'code_challenge' => $string( 'code_challenge' ),
		);
	}

	/**
	 * Whether an authorization attempt uses the handoff protocol.
	 *
	 * @param mixed $site_data Stored state data.
	 * @return bool
	 */
	public static function uses_handoff( $site_data ) {
		return is_array( $site_data ) && ! empty( $site_data['code_challenge'] ) && ! empty( $site_data['handoff_site_url'] );
	}

	/**
	 * What is stored under a handoff code.
	 *
	 * @param array  $session_data Profile selection session.
	 * @param string $profile_id   Chosen profile.
	 * @return array<string,mixed>
	 */
	public static function handoff_payload( array $session_data, $profile_id ) {
		$site_data = $session_data['site_data'];

		return array(
			'access_token'    => (string) $session_data['access_token'],
			'refresh_token'   => (string) $session_data['refresh_token'],
			'expires_in'      => (int) $session_data['expires_in'],
			'scope'           => (string) ( $session_data['scope'] ?? '' ),
			'organization_id' => (string) ( $session_data['organization_id'] ?? '' ),
			'profile_id'      => (string) $profile_id,
			'test_mode'       => (bool) ( $session_data['testmode'] ?? false ),
			'site_url'        => (string) $site_data['handoff_site_url'],
			'code_challenge'  => (string) $site_data['code_challenge'],
		);
	}

	/**
	 * Return URL carrying the handoff code back to the site.
	 *
	 * @param array  $site_data Stored state data.
	 * @param string $handoff   Handoff code.
	 * @return string
	 */
	public static function handoff_return_url( array $site_data, $handoff ) {
		$url = (string) $site_data['return_url'];

		return $url . ( false === strpos( $url, '?' ) ? '?' : '&' ) . http_build_query(
			array(
				'mollie_handoff' => $handoff,
				'state'          => (string) ( $site_data['client_state'] ?? '' ),
			),
			'',
			'&',
			PHP_QUERY_RFC3986
		);
	}

	/**
	 * Check a redemption against the stored handoff.
	 *
	 * @param mixed  $payload  Stored handoff payload, or null when unknown, used or expired.
	 * @param string $verifier Verifier the site sent.
	 * @param string $site_url Site address the site sent.
	 * @return array<string,mixed>|null Credentials for the site, or null when the redemption is refused.
	 */
	public static function redemption( $payload, $verifier, $site_url ) {
		if (
			! is_array( $payload )
			|| ! isset( $payload['code_challenge'], $payload['site_url'], $payload['access_token'], $payload['refresh_token'] )
			|| ! InstagramUnifiedLogin::verifier_matches( $verifier, $payload['code_challenge'] )
			|| ! is_string( $site_url )
			|| ! hash_equals( (string) $payload['site_url'], InstagramUnifiedLogin::normalize_site_url( $site_url ) )
		) {
			return null;
		}

		unset( $payload['code_challenge'], $payload['site_url'] );

		return $payload;
	}
}
