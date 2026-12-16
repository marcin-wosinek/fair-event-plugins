<?php
/**
 * Plugin Name: Fair E2E Fair Events Mollie connection
 * Description: Test-only doubles for connecting Mollie from Fair Events
 *              (#2741), loaded ONLY inside the Playwright wp-env instance.
 *              Active only on a site with `fair_e2e_mollie_real_grant` set
 *              (the specs' own fresh sites): stands in for the OAuth
 *              service's handoff redemption and token refresh and for
 *              Mollie's profile endpoint, records every outgoing request,
 *              and reads and seeds the stored grant.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

/*
 * Doubles. Every outgoing request on a real-grant site is recorded in
 * `fair_e2e_fe_mollie_http` (method and URL), whether a double answered it
 * or not, so a spec can assert that a page made no provider calls.
 */
add_filter(
	'pre_http_request',
	static function ( $preempt, $args, $url ) {
		if ( false !== $preempt || ! get_option( 'fair_e2e_mollie_real_grant' ) ) {
			return $preempt;
		}

		$log   = get_option( 'fair_e2e_fe_mollie_http', array() );
		$log[] = ( isset( $args['method'] ) ? $args['method'] : 'GET' ) . ' ' . $url;
		update_option( 'fair_e2e_fe_mollie_http', $log, false );

		$answer = static function ( $code, $body ) {
			return array(
				'headers'  => array(),
				'body'     => wp_json_encode( $body ),
				'response' => array(
					'code'    => $code,
					'message' => '',
				),
				'cookies'  => array(),
				'filename' => null,
			);
		};

		// The handoff code redemption: answers once per code with the queued
		// credentials, after checking the verifier against the challenge the
		// site sent to the authorize URL.
		if ( 0 === strpos( $url, 'https://fair-event-plugins.com/wp-json/fair-platform/v1/mollie/redeem' ) ) {
			$body     = isset( $args['body'] ) && is_array( $args['body'] ) ? $args['body'] : array();
			$handoff  = isset( $body['handoff'] ) ? (string) $body['handoff'] : '';
			$verifier = isset( $body['code_verifier'] ) ? (string) $body['code_verifier'] : '';
			$used     = get_option( 'fair_e2e_fe_mollie_used_handoffs', array() );
			$redeem   = get_option( 'fair_e2e_fe_mollie_redeem', array() );

			// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- RFC 7636 challenge.
			$challenge = rtrim( strtr( base64_encode( hash( 'sha256', $verifier, true ) ), '+/', '-_' ), '=' );

			if ( in_array( $handoff, $used, true ) || empty( $redeem['challenge'] ) || ! hash_equals( (string) $redeem['challenge'], $challenge ) ) {
				return $answer( 400, array( 'code' => 'invalid_handoff' ) );
			}

			$used[] = $handoff;
			update_option( 'fair_e2e_fe_mollie_used_handoffs', $used, false );

			return $answer( 200, $redeem['credentials'] );
		}

		if ( 0 === strpos( $url, 'https://fair-event-plugins.com/oauth/refresh' ) ) {
			$count = count( get_option( 'fair_e2e_fe_mollie_http', array() ) );

			return $answer(
				200,
				array(
					'success' => true,
					'data'    => array(
						'data' => array(
							'access_token'  => 'access_fe_refreshed_' . $count,
							'refresh_token' => 'refresh_fe_rotated_' . $count,
							'expires_in'    => 3600,
						),
					),
				)
			);
		}

		if ( 0 === strpos( $url, 'https://api.mollie.com/v2/profiles/' ) ) {
			return $answer( 200, array( 'name' => 'E2E Fair Events profile' ) );
		}

		return new WP_Error( 'fair_e2e_fe_mollie_unexpected', 'Unexpected outgoing request: ' . $url );
	},
	5,
	3
);

add_action(
	'rest_api_init',
	static function () {
		$admin = static function () {
			return current_user_can( 'manage_options' );
		};

		$grant = static function () {
			$read = static function ( $option ) {
				$result = \FairEventsShared\Security\ProtectedOptions::read( $option );
				return array(
					'readable'  => $result->is_readable(),
					'encrypted' => $result->is_encrypted(),
					'value'     => $result->is_readable() ? $result->value() : null,
				);
			};

			return array(
				'access_token'  => $read( 'fair_payment_mollie_access_token' ),
				'refresh_token' => $read( 'fair_payment_mollie_refresh_token' ),
				'expires'       => (int) get_option( 'fair_payment_mollie_token_expires', 0 ),
				'connected'     => (bool) get_option( 'fair_payment_mollie_connected', false ),
				'profile_id'    => get_option( 'fair_payment_mollie_profile_id', '' ),
				'mode'          => get_option( 'fair_payment_mode', null ),
				'scopes'        => get_option( 'fair_payment_mollie_scopes', null ),
				'lock'          => get_option( 'fair_payment_mollie_grant_lock', false ),
				'http'          => get_option( 'fair_e2e_fe_mollie_http', array() ),
			);
		};

		register_rest_route(
			'fair-e2e/v1',
			'/fe-mollie',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'permission_callback' => $admin,
					'callback'            => static function () use ( $grant ) {
						return rest_ensure_response( $grant() );
					},
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'permission_callback' => $admin,
					'callback'            => static function ( WP_REST_Request $request ) use ( $grant ) {
						if ( $request->get_param( 'reset_http' ) ) {
							delete_option( 'fair_e2e_fe_mollie_http' );
						}

						// What the next redemption answers, for the attempt
						// whose authorize URL carried this challenge.
						$redeem = $request->get_param( 'redeem' );
						if ( is_array( $redeem ) ) {
							update_option( 'fair_e2e_fe_mollie_redeem', $redeem, false );
						}

						// Tokens written through the option API, as either
						// plugin would store them.
						$tokens = $request->get_param( 'tokens' );
						if ( is_array( $tokens ) ) {
							update_option( 'fair_payment_mollie_access_token', (string) $tokens['access_token'] );
							update_option( 'fair_payment_mollie_refresh_token', (string) $tokens['refresh_token'] );
							update_option( 'fair_payment_mollie_profile_id', 'pfl_e2eseeded' );
							update_option( 'fair_payment_organization_id', 'org_e2eseeded' );
							update_option( 'fair_payment_mollie_connected', true );
						}

						// Plaintext tokens as an older Connector stored them,
						// with the one-time conversion still to run.
						$plaintext = $request->get_param( 'plaintext' );
						if ( is_array( $plaintext ) ) {
							global $wpdb;
							foreach ( array( 'access_token', 'refresh_token' ) as $key ) {
								$option = 'fair_payment_mollie_' . $key;
								// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- test-only raw option row.
								$wpdb->replace(
									$wpdb->options,
									array(
										'option_name'  => $option,
										'option_value' => (string) $plaintext[ $key ],
										'autoload'     => 'auto',
									)
								);
								wp_cache_delete( $option, 'options' );
							}
							wp_cache_delete( 'alloptions', 'options' );
							wp_cache_delete( 'notoptions', 'options' );
							delete_option( 'fair_payment_mollie_credentials_converted' );
						}

						if ( null !== $request->get_param( 'expires' ) ) {
							update_option( 'fair_payment_mollie_token_expires', time() + (int) $request->get_param( 'expires' ) );
						}

						if ( null !== $request->get_param( 'connected' ) ) {
							update_option( 'fair_payment_mollie_connected', (bool) $request->get_param( 'connected' ) );
						}

						return rest_ensure_response( $grant() );
					},
				),
			)
		);
	}
);
