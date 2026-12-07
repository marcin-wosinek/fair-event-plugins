<?php
/**
 * Plugin Name: Fair Events E2E Ticket Refunds
 * Description: Test-only controls for ticket refunds (#2469), loaded ONLY
 *              inside the Playwright wp-env instance. Grants or withholds
 *              the Mollie refund scopes of the fake OAuth connection and
 *              steers the refunds of lib/mollie-http-double.php.
 *
 * `POST fair-e2e/v1/ticket-refunds` takes any of:
 *   - `scopes`: `granted` (payments plus refunds.write and refunds.read),
 *     `write_only` (refunds.write without refunds.read) or `none`;
 *   - `create`: `ok`, `reject` (Mollie refuses with a 422, nothing is
 *     created) or `uncertain` (the refund is created, its answer is a 503);
 *   - `status`: the status every refund reports from then on (`pending`,
 *     `processing`, `refunded`, `failed`, `canceled`);
 *   - `reset: true`, which forgets every refund and setting first.
 * `GET` returns the double's state: refunds (with their metadata) and the
 * number of creation requests.
 *
 * `POST fair-e2e/v1/ticket-refunds/forget-session-charges` with
 * `transaction_id` removes what the checkout recorded about each session's
 * price from that payment (#2637), as a purchase made before it was recorded
 * would look.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

add_filter(
	'pre_option_fair_payment_mollie_scopes',
	static function ( $value ) {
		switch ( get_option( 'fair_e2e_refund_scopes', '' ) ) {
			case 'granted':
				return array( 'payments.read', 'payments.write', 'refunds.read', 'refunds.write' );
			case 'write_only':
				return array( 'payments.read', 'payments.write', 'refunds.write' );
			case 'none':
				return array( 'payments.read', 'payments.write' );
		}
		return $value;
	}
);

add_action(
	'rest_api_init',
	static function () {
		register_rest_route(
			'fair-e2e/v1',
			'/ticket-refunds/forget-session-charges',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;

					$table       = \FairPaymentsConnector\Database\Schema::get_payments_table_name();
					$transaction = \FairPaymentsConnector\Models\Transaction::get_by_id( (int) $request->get_param( 'transaction_id' ) );
					if ( ! $transaction ) {
						return new WP_Error( 'e2e_no_transaction', 'No such transaction.', array( 'status' => 404 ) );
					}

					$metadata = json_decode( (string) $transaction->metadata, true );
					$metadata = is_array( $metadata ) ? $metadata : array();
					unset( $metadata['session_charges'] );
					$wpdb->update( $table, array( 'metadata' => wp_json_encode( $metadata ) ), array( 'id' => (int) $transaction->id ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery

					return rest_ensure_response( array( 'ok' => true ) );
				},
			)
		);

		register_rest_route(
			'fair-e2e/v1',
			'/ticket-refunds',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'permission_callback' => static function () {
						return current_user_can( 'manage_options' );
					},
					'callback'            => static function () {
						$state = (array) get_option( 'fair_e2e_mollie_refunds', array() );
						return rest_ensure_response(
							array(
								'refunds' => array_values( (array) ( $state['refunds'] ?? array() ) ),
								'creates' => (int) ( $state['creates'] ?? 0 ),
								'create'  => (string) ( $state['create'] ?? 'ok' ),
								'status'  => (string) ( $state['status'] ?? 'pending' ),
							)
						);
					},
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'permission_callback' => static function () {
						return current_user_can( 'manage_options' );
					},
					'callback'            => static function ( WP_REST_Request $request ) {
						if ( $request->get_param( 'reset' ) ) {
							delete_option( 'fair_e2e_mollie_refunds' );
							delete_option( 'fair_e2e_refund_scopes' );
						}

						$scopes = $request->get_param( 'scopes' );
						if ( in_array( $scopes, array( 'granted', 'write_only', 'none' ), true ) ) {
							update_option( 'fair_e2e_refund_scopes', $scopes, false );
						}

						$state  = (array) get_option( 'fair_e2e_mollie_refunds', array() );
						$create = $request->get_param( 'create' );
						if ( in_array( $create, array( 'ok', 'reject', 'uncertain' ), true ) ) {
							$state['create'] = $create;
						}
						$status = $request->get_param( 'status' );
						if ( in_array( $status, array( 'queued', 'pending', 'processing', 'refunded', 'failed', 'canceled' ), true ) ) {
							$state['status'] = $status;
						}
						update_option( 'fair_e2e_mollie_refunds', $state, false );

						return rest_ensure_response( array( 'ok' => true ) );
					},
				),
			)
		);
	}
);
