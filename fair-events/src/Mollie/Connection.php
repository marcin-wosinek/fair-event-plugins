<?php
/**
 * Who owns the Mollie connection, and its live readback
 *
 * @package FairEvents
 */

namespace FairEvents\Mollie;

use WP_Error;

defined( 'WPINC' ) || die;

/**
 * Fair Events owns the Mollie connection only while Fair Payments Connector
 * is not loaded (#2639, #2741). The Connector defines
 * FAIR_PAYMENTS_CONNECTOR_PLUGIN_DIR when its main file loads, in every
 * released version, so the check works in any load order. While the
 * Connector is active, Fair Events only reads the stored connection and
 * never connects, refreshes or calls Mollie.
 */
class Connection {

	/**
	 * Mollie API base URL.
	 */
	const API_URL = 'https://api.mollie.com/v2';

	/**
	 * Whether Fair Events owns the connection on this site.
	 *
	 * @return bool
	 */
	public static function owns_connection() {
		return ! defined( 'FAIR_PAYMENTS_CONNECTOR_PLUGIN_DIR' );
	}

	/**
	 * The connection as the settings page shows it. Never calls the network.
	 *
	 * @return array<string,mixed>
	 */
	public static function status() {
		$owner  = self::owns_connection() ? 'fair-events' : 'connector';
		$status = array_merge( array( 'owner' => $owner ), Grant::summary() );

		if ( 'connector' === $owner ) {
			$status['connector_settings_url'] = admin_url( 'admin.php?page=fair-payments-connector-settings' );
		}

		return $status;
	}

	/**
	 * Read the connected profile back from Mollie, refreshing the access
	 * token first when it is about to expire. Owner only.
	 *
	 * @return array{profile_id: string, profile_name: string, mode: string, refreshed: bool}|WP_Error
	 */
	public static function check() {
		if ( ! self::owns_connection() ) {
			return new WP_Error(
				'mollie_connection_not_owned',
				__( 'Fair Payments Connector manages the Mollie connection on this site.', 'fair-events' ),
				array( 'status' => 409 )
			);
		}

		$refreshed = false;
		$token     = Grant::access_token( $refreshed );
		if ( is_wp_error( $token ) ) {
			return $token;
		}

		$profile_id = (string) get_option( Grant::PROFILE, '' );
		if ( ! preg_match( '/^pfl_[A-Za-z0-9]+$/', $profile_id ) ) {
			return Grant::reconnect_required();
		}

		$response = wp_remote_get(
			self::API_URL . '/profiles/' . rawurlencode( $profile_id ),
			array(
				'timeout'     => 15,
				'redirection' => 0,
				'headers'     => array( 'Authorization' => 'Bearer ' . $token ),
			)
		);

		$code = is_wp_error( $response ) ? 0 : (int) wp_remote_retrieve_response_code( $response );
		if ( 401 === $code || 403 === $code || 404 === $code ) {
			return Grant::reconnect_required();
		}
		if ( 200 !== $code ) {
			return Grant::provider_unavailable();
		}

		$body = json_decode( (string) wp_remote_retrieve_body( $response ), true );

		return array(
			'profile_id'   => $profile_id,
			'profile_name' => is_array( $body ) && isset( $body['name'] ) && is_string( $body['name'] ) ? $body['name'] : '',
			'mode'         => 'live' === get_option( Grant::MODE, 'test' ) ? 'live' : 'test',
			'refreshed'    => $refreshed,
		);
	}
}
