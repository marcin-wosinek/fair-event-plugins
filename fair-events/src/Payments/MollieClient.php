<?php
/**
 * Mollie API requests over WordPress HTTP
 *
 * @package FairEvents
 */

namespace FairEvents\Payments;

use FairEvents\Mollie\Connection;
use FairEvents\Mollie\Grant;
use WP_Error;

defined( 'WPINC' ) || die;

/**
 * The few Mollie calls ticket payments and refunds need (#2739), with the
 * site's stored grant. Every call names the mode of the payment it is about,
 * never the site's current one.
 *
 * Errors are WP_Errors with data `sent` (whether the request may have
 * reached Mollie) and `status` (Mollie's HTTP status, 0 without an answer).
 * They are for callers to interpret: their messages are not for visitors.
 */
class MollieClient {

	/**
	 * Seconds to wait for an answer.
	 */
	const TIMEOUT = 15;

	/**
	 * Create a payment.
	 *
	 * @param array  $payload         Payment.
	 * @param bool   $testmode        Mode to create it in.
	 * @param string $idempotency_key Key of the request, the same when it is repeated.
	 * @return object|WP_Error The payment.
	 */
	public static function create_payment( array $payload, $testmode, $idempotency_key ) {
		$payload['testmode'] = (bool) $testmode;

		return self::payment( self::request( 'POST', '/payments', array(), $payload, $idempotency_key ) );
	}

	/**
	 * Read a page of the profile's payments, newest first.
	 *
	 * @param string|null $from     Cursor, or null for the first page.
	 * @param int         $limit    Page size.
	 * @param bool        $testmode Mode of the payments.
	 * @param float       $timeout  Seconds to wait for the answer.
	 * @return object|WP_Error Mollie's answer.
	 */
	public static function list_payments( $from, $limit, $testmode, $timeout ) {
		$query = array(
			'profileId' => (string) get_option( Grant::PROFILE, '' ),
			'limit'     => $limit,
			'sort'      => 'desc',
		) + self::mode( $testmode );
		if ( null !== $from ) {
			$query['from'] = $from;
		}

		return self::request( 'GET', '/payments', $query, null, null, $timeout );
	}

	/**
	 * Read a payment.
	 *
	 * @param string $payment_id Mollie payment ID.
	 * @param bool   $testmode   Mode it was created in.
	 * @return object|WP_Error The payment.
	 */
	public static function get_payment( $payment_id, $testmode ) {
		return self::payment( self::request( 'GET', '/payments/' . rawurlencode( $payment_id ), self::mode( $testmode ) ) );
	}

	/**
	 * Send a request to Mollie.
	 *
	 * @param string      $method          HTTP method.
	 * @param string      $path            Path below the API's base URL, with its IDs encoded.
	 * @param array       $query           Query parameters.
	 * @param array|null  $body            JSON body.
	 * @param string|null $idempotency_key Idempotency key of a write.
	 * @param float       $timeout         Seconds to wait for the answer.
	 * @return object|WP_Error The decoded answer.
	 */
	public static function request( $method, $path, array $query = array(), $body = null, $idempotency_key = null, $timeout = self::TIMEOUT ) {
		$token = Grant::access_token();
		if ( is_wp_error( $token ) ) {
			return self::error( 'mollie_connection_unavailable', 0, false );
		}

		$headers = array(
			'Authorization' => 'Bearer ' . $token,
			'Accept'        => 'application/json',
		);
		$args    = array(
			'method'      => $method,
			'timeout'     => $timeout,
			'redirection' => 0,
		);
		if ( null !== $body ) {
			$headers['Content-Type'] = 'application/json';
			$args['body']            = wp_json_encode( $body );
		}
		if ( null !== $idempotency_key ) {
			$headers['Idempotency-Key'] = $idempotency_key;
		}
		$args['headers'] = $headers;

		$url      = Connection::API_URL . $path . ( $query ? '?' . http_build_query( $query, '', '&' ) : '' );
		$response = wp_remote_request( $url, $args );
		if ( is_wp_error( $response ) ) {
			return self::error( 'mollie_request_failed', 0, true );
		}

		$status = (int) wp_remote_retrieve_response_code( $response );
		$answer = json_decode( (string) wp_remote_retrieve_body( $response ) );
		if ( $status < 200 || $status >= 300 ) {
			return self::error( 'mollie_request_failed', $status, true, is_object( $answer ) && is_string( $answer->detail ?? null ) ? $answer->detail : '' );
		}

		return is_object( $answer ) ? $answer : self::error( 'mollie_response_unreadable', $status, true );
	}

	/**
	 * The query parameter naming a payment's mode.
	 *
	 * @param bool $testmode Test mode.
	 * @return array
	 */
	public static function mode( $testmode ) {
		return array( 'testmode' => $testmode ? 'true' : 'false' );
	}

	/**
	 * A payment with every field the callers rely on.
	 *
	 * @param object|WP_Error $payment Answer.
	 * @return object|WP_Error
	 */
	private static function payment( $payment ) {
		if ( is_wp_error( $payment ) ) {
			return $payment;
		}

		$readable = is_string( $payment->id ?? null ) && '' !== $payment->id
			&& is_string( $payment->status ?? null ) && '' !== $payment->status
			&& in_array( $payment->mode ?? null, array( 'live', 'test' ), true )
			&& isset( $payment->amount->value, $payment->amount->currency );

		return $readable ? $payment : self::error( 'mollie_response_unreadable', 200, true );
	}

	/**
	 * Build an error.
	 *
	 * @param string $code   Error code.
	 * @param int    $status Mollie's HTTP status, 0 without an answer.
	 * @param bool   $sent   Whether the request may have reached Mollie.
	 * @param string $detail Mollie's explanation, to recognize known causes; never shown or logged.
	 * @return WP_Error
	 */
	private static function error( $code, $status, $sent, $detail = '' ) {
		return new WP_Error(
			$code,
			'Mollie request failed.',
			array(
				'status' => $status,
				'sent'   => $sent,
				'detail' => $detail,
			)
		);
	}
}
