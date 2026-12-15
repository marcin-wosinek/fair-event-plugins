<?php
/**
 * Connecting Mollie through the Fair Event Plugins OAuth service
 *
 * @package FairEvents
 */

namespace FairEvents\Mollie;

use FairEventsShared\Security\SecretBox;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Starts and completes a Mollie authorization with a handoff code (#2741).
 *
 * Starting creates a random state and a verifier for the administrator,
 * keeps them encrypted on this server, and gives the browser the OAuth
 * service's authorize URL with only the verifier's challenge. The service
 * sends the administrator back to Settings → Payments with the state and a
 * single-use handoff code. Completing checks and consumes the state, then
 * this server redeems the code with the verifier, server to server, and
 * stores the grant. No token is ever in a URL or a response to the browser.
 */
class Authorization {

	/**
	 * Site ↔ service handoff protocol version.
	 */
	const PROTOCOL = '2';

	/**
	 * Seconds an attempt stays valid: the service keeps its own for 10 minutes.
	 */
	const ATTEMPT_TTL = 900;

	/**
	 * Per-administrator attempt, as a transient name prefix.
	 */
	const ATTEMPT_TRANSIENT = 'fair_events_mollie_attempt_';

	/**
	 * Start an attempt for an administrator.
	 *
	 * @param int $user_id Administrator.
	 * @return string|WP_Error Authorize URL.
	 */
	public static function start( $user_id ) {
		$verifier = self::random( 48 );
		$state    = self::random( 24 );
		$key      = self::key();
		$envelope = null !== $key ? SecretBox::encrypt( (string) wp_json_encode( array( $state, $verifier ) ), $key ) : null;

		if ( null === $envelope ) {
			return new WP_Error(
				'mollie_authorization_not_started',
				__( 'The Mollie connection could not be started: this server does not provide the Sodium encryption support it needs. Ask your host to enable PHP Sodium support.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		set_transient( self::ATTEMPT_TRANSIENT . (int) $user_id, $envelope, self::ATTEMPT_TTL );

		$host  = (string) wp_parse_url( home_url(), PHP_URL_HOST );
		$query = array(
			'protocol'       => self::PROTOCOL,
			// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- the same site ID the Connector sends.
			'site_id'        => base64_encode( $host ),
			'site_url'       => site_url(),
			'return_url'     => self::return_url(),
			'code_challenge' => self::code_challenge( $verifier ),
			'state'          => $state,
			'site_name'      => wp_specialchars_decode( (string) get_bloginfo( 'name' ), ENT_QUOTES ),
		);
		if ( Grant::wants_settlement_access() ) {
			$query['settlement_access'] = '1';
		}

		return Grant::service_url() . '/oauth/authorize?' . http_build_query( $query, '', '&', PHP_QUERY_RFC3986 );
	}

	/**
	 * Complete an attempt from the parameters the service returned. The
	 * attempt is used up whatever the outcome; a failure keeps the stored
	 * grant.
	 *
	 * @param int    $user_id Administrator.
	 * @param string $state   Returned state.
	 * @param string $handoff Returned handoff code, '' on failure.
	 * @param string $error   Returned error, '' on success.
	 * @return true|WP_Error
	 */
	public static function complete( $user_id, $state, $handoff, $error ) {
		$attempt = self::take_attempt( $user_id );

		if ( null === $attempt || ! is_string( $state ) || '' === $state || ! hash_equals( $attempt[0], $state ) ) {
			return new WP_Error(
				'mollie_authorization_unknown',
				__( 'This Mollie authorization was not started from this page by you, or it expired. Nothing was changed; connect again.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		if ( 'access_denied' === $error ) {
			return new WP_Error(
				'mollie_authorization_cancelled',
				__( 'Mollie authorization was cancelled. Nothing was changed.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		if ( '' !== $error || ! is_string( $handoff ) || '' === $handoff ) {
			return new WP_Error(
				'mollie_authorization_failed',
				__( 'Mollie authorization failed. Nothing was changed; try connecting again.', 'fair-events' ),
				array( 'status' => 400 )
			);
		}

		$redeemed = self::redeem( $handoff, $attempt[1] );
		if ( is_wp_error( $redeemed ) ) {
			return $redeemed;
		}

		return Grant::store( $redeemed );
	}

	/**
	 * Redeem a handoff code with the service.
	 *
	 * @param string $handoff  Handoff code.
	 * @param string $verifier Verifier of the attempt.
	 * @return array|WP_Error Decoded credentials.
	 */
	private static function redeem( $handoff, $verifier ) {
		$failed = new WP_Error(
			'mollie_handoff_failed',
			__( 'The Mollie connection could not be completed with the Fair Event Plugins OAuth service. Nothing was changed; connect again.', 'fair-events' ),
			array( 'status' => 502 )
		);

		if ( ! preg_match( '/^[A-Za-z0-9_-]{43}$/', $handoff ) ) {
			return $failed;
		}

		$response = wp_remote_post(
			Grant::service_url() . '/wp-json/fair-platform/v1/mollie/redeem',
			array(
				'timeout'     => 30,
				'redirection' => 0,
				'body'        => array(
					'handoff'       => $handoff,
					'code_verifier' => $verifier,
					'site_url'      => site_url(),
				),
			)
		);

		if ( is_wp_error( $response ) || 200 !== (int) wp_remote_retrieve_response_code( $response ) ) {
			return $failed;
		}

		$body = json_decode( (string) wp_remote_retrieve_body( $response ), true );

		return is_array( $body ) ? $body : $failed;
	}

	/**
	 * Settings → Payments, where the service returns.
	 *
	 * @return string
	 */
	public static function return_url() {
		return admin_url( 'admin.php?page=fair-events-settings&tab=payments' );
	}

	/**
	 * S256 challenge of a verifier.
	 *
	 * @param string $verifier Verifier.
	 * @return string
	 */
	public static function code_challenge( $verifier ) {
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- base64url of a hash, per RFC 7636.
		return rtrim( strtr( base64_encode( hash( 'sha256', (string) $verifier, true ) ), '+/', '-_' ), '=' );
	}

	/**
	 * Read and remove an administrator's attempt.
	 *
	 * @param int $user_id Administrator.
	 * @return array{0: string, 1: string}|null State and verifier.
	 */
	private static function take_attempt( $user_id ) {
		$name     = self::ATTEMPT_TRANSIENT . (int) $user_id;
		$envelope = get_transient( $name );
		delete_transient( $name );

		if ( ! is_string( $envelope ) ) {
			return null;
		}

		$result = SecretBox::decrypt( $envelope, self::key() );
		$data   = $result->is_readable() && $result->is_encrypted() ? json_decode( (string) $result->value(), true ) : null;

		return is_array( $data ) && isset( $data[0], $data[1] ) && is_string( $data[0] ) && is_string( $data[1] )
			? array( $data[0], $data[1] )
			: null;
	}

	/**
	 * URL-safe random text.
	 *
	 * @param int $bytes Random bytes.
	 * @return string
	 */
	private static function random( $bytes ) {
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- URL-safe text form of random bytes.
		return rtrim( strtr( base64_encode( random_bytes( $bytes ) ), '+/', '-_' ), '=' );
	}

	/**
	 * Key that protects attempts at rest.
	 *
	 * @return string|null
	 */
	private static function key() {
		return SecretBox::derive_key( function_exists( 'wp_salt' ) ? wp_salt( 'secure_auth' ) : '', 'fair-events/mollie-attempt/v1' );
	}
}
