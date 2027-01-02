<?php
/**
 * Fake Mollie API for requests sent over WordPress HTTP (#2739).
 *
 * Fair Events calls Mollie with wp_remote_request() while Fair Payments
 * Connector is inactive. Its requests get the same canned answers, from the
 * same options, as the Connector's SDK requests do
 * (lib/mollie-http-double.php), so a payment started by one plugin can be
 * finished and refunded by the other.
 *
 * Like Mollie, a payment is found only in the mode it was created in: a
 * payment created here keeps its `testmode`, any other one is a test
 * payment, as the SDK double reports.
 *
 * Every answered request is recorded in `fair_e2e_mollie_wp_http` (method,
 * path, testmode, Idempotency-Key). `GET fair-e2e/v1/mollie-wp-http` lists
 * them, `DELETE` forgets them.
 *
 * Sites using their own stored grant (`fair_e2e_mollie_real_grant`) are left
 * to fair-e2e-fair-events-mollie.php.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

add_filter(
	'pre_http_request',
	static function ( $preempt, $args, $url ) {
		if ( false !== $preempt || fair_e2e_mollie_real_grant()
			|| ! preg_match( '#^https://api\.mollie\.com(/v2/(?:payments|methods|balances)(?:/[^?]*)?)(?:\?(.*))?$#', $url, $parts )
		) {
			return $preempt;
		}

		$method  = strtoupper( (string) ( $args['method'] ?? 'GET' ) );
		$payload = empty( $args['body'] ) ? array() : json_decode( (string) $args['body'], true );
		wp_parse_str( $parts[2] ?? '', $query );
		$testmode = 'GET' === $method
			? ( isset( $query['testmode'] ) ? 'true' === $query['testmode'] : null )
			: ( $payload['testmode'] ?? null );

		$log   = (array) get_option( 'fair_e2e_mollie_wp_http', array() );
		$log[] = array(
			'method'          => $method,
			'path'            => $parts[1],
			'testmode'        => $testmode,
			'idempotency_key' => $args['headers']['Idempotency-Key'] ?? null,
		);
		update_option( 'fair_e2e_mollie_wp_http', array_slice( $log, -100 ), false );

		$answer = static function ( $data, $code = 200 ) {
			return array(
				'headers'  => array(),
				'body'     => wp_json_encode( $data ),
				'response' => array(
					'code'    => $code,
					'message' => '',
				),
				'cookies'  => array(),
				'filename' => null,
			);
		};

		$modes = (array) get_option( 'fair_e2e_mollie_wp_live_payments', array() );
		$live  = preg_match( '#/payments/([^/]+)#', $parts[1], $payment ) ? in_array( $payment[1], $modes, true ) : false === $testmode;
		if ( $payment && $live === $testmode ) {
			return $answer(
				array(
					'status' => 404,
					'title'  => 'Not Found',
				),
				404
			);
		}

		try {
			$data = ( new \Mollie\Api\Http\Adapter\CurlMollieHttpAdapter() )->answer( $method, $parts[1], (array) $payload, $query, (string) ( $args['headers']['Idempotency-Key'] ?? '' ), (string) ( $args['headers']['Authorization'] ?? '' ) );
		} catch ( RuntimeException $e ) {
			return new WP_Error( 'http_request_failed', $e->getMessage() );
		}

		$data   = (array) $data;
		$status = (int) ( $data['__status'] ?? 200 );
		unset( $data['__status'] );
		if ( $live && isset( $data['mode'] ) ) {
			$data['mode'] = 'live';
			if ( ! $payment ) {
				update_option( 'fair_e2e_mollie_wp_live_payments', array_merge( $modes, array( $data['id'] ) ), false );
			}
		}

		return $answer( $data, $status );
	},
	10,
	3
);

add_action(
	'rest_api_init',
	static function () {
		$admin = static function () {
			return current_user_can( 'manage_options' );
		};

		register_rest_route(
			'fair-e2e/v1',
			'/mollie-wp-http',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'permission_callback' => $admin,
					'callback'            => static function () {
						return rest_ensure_response( (array) get_option( 'fair_e2e_mollie_wp_http', array() ) );
					},
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'permission_callback' => $admin,
					'callback'            => static function () {
						delete_option( 'fair_e2e_mollie_wp_http' );
						delete_option( 'fair_e2e_mollie_wp_live_payments' );
						return rest_ensure_response( array( 'ok' => true ) );
					},
				),
			)
		);
	}
);
