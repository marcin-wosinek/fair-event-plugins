<?php
/**
 * Plugin Name: Fair Events E2E Lost Payments
 * Description: Test-only ledger of the payments created at the Mollie double,
 *              for the lost-answer specs (#3071), loaded ONLY inside the
 *              Playwright wp-env instance. While armed, payments are kept and
 *              listed as Mollie does, idempotency keys belong to one access
 *              token, and a spec can lose an answer, a save or a lookup.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- test-only fixture, read fresh on every request.

/**
 * The payments Mollie would know.
 *
 * Every entry is its own option, so that requests running at the same time
 * never overwrite each other's: a second payment always shows.
 */
class Fair_E2E_Mollie_Ledger {

	const STATE = 'fair_e2e_mollie_ledger';
	const ENTRY = 'fair_e2e_ledger_entry_';

	/**
	 * The armed state.
	 *
	 * @return array|null Null while not armed.
	 */
	public static function state() {
		global $wpdb;
		$stored = $wpdb->get_var( $wpdb->prepare( 'SELECT option_value FROM %i WHERE option_name = %s', $wpdb->options, self::STATE ) );
		return null === $stored ? null : (array) json_decode( $stored, true );
	}

	/**
	 * Store the armed state.
	 *
	 * @param array $state State.
	 * @return void
	 */
	public static function arm( array $state ) {
		update_option( self::STATE, wp_json_encode( $state ), false );
	}

	/**
	 * Use up one armed fault.
	 *
	 * @param string $fault Fault name.
	 * @return bool Whether it was armed.
	 */
	public static function take( $fault ) {
		$state = self::state();
		if ( empty( $state[ $fault ] ) ) {
			return false;
		}
		--$state[ $fault ];
		self::arm( $state );
		return true;
	}

	/**
	 * Keep an entry.
	 *
	 * @param string $kind payment, lookup or hook.
	 * @param array  $data Data.
	 * @return void
	 */
	public static function record( $kind, array $data ) {
		$name = self::ENTRY . sprintf( '%s_%017.6f_%s', $kind, microtime( true ), wp_generate_password( 6, false ) );
		add_option( $name, wp_json_encode( $data ), '', false );
	}

	/**
	 * Entries of a kind, oldest first.
	 *
	 * @param string $kind Kind.
	 * @return array<string, array> Option name => data.
	 */
	public static function entries( $kind ) {
		global $wpdb;
		$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT option_name, option_value FROM %i WHERE option_name LIKE %s ORDER BY option_name ASC', $wpdb->options, $wpdb->esc_like( self::ENTRY . $kind . '_' ) . '%' ) );
		return array_map( static fn( $json ) => (array) json_decode( $json, true ), array_column( $rows, 'option_value', 'option_name' ) );
	}

	/**
	 * Forget everything and behave as usual again.
	 *
	 * @return void
	 */
	public static function disarm() {
		global $wpdb;
		foreach ( $wpdb->get_col( $wpdb->prepare( 'SELECT option_name FROM %i WHERE option_name LIKE %s', $wpdb->options, $wpdb->esc_like( self::ENTRY ) . '%' ) ) as $name ) {
			delete_option( $name );
		}
		delete_option( self::STATE );
		delete_option( 'fair_e2e_mollie_token_suffix' );
	}

	/**
	 * Mollie's answer about payments.
	 *
	 * @param string $method        HTTP verb.
	 * @param string $path          URL path.
	 * @param array  $payload       Request body.
	 * @param array  $query         Query string.
	 * @param string $key           Idempotency key.
	 * @param string $authorization Authorization header.
	 * @return array|null Null for a request the ledger doesn't answer.
	 * @throws RuntimeException When the answer is lost.
	 */
	public static function answer( $method, $path, array $payload, array $query, $key, $authorization ) {
		if ( null === self::state() || ! preg_match( '#/payments(?:/([^/]+))?/?$#', $path, $parts ) ) {
			return null;
		}
		if ( 'POST' === $method ) {
			return self::create( $payload, $key, $authorization );
		}
		if ( ! empty( $parts[1] ) ) {
			foreach ( self::entries( 'payment' ) as $entry ) {
				if ( $entry['payment']['id'] === $parts[1] ) {
					return $entry['payment'];
				}
			}
			return null;
		}

		// Like Mollie, the list needs a profile, and shows one mode.
		if ( empty( $query['profileId'] ) ) {
			return null;
		}
		self::record( 'lookup', array( 'limit' => (int) ( $query['limit'] ?? 0 ) ) );
		if ( self::take( 'fail_lookups' ) ) {
			throw new RuntimeException( 'E2E: simulated provider outage during a lookup.' );
		}
		$live     = 'true' !== (string) ( $query['testmode'] ?? 'false' ) && '1' !== (string) ( $query['testmode'] ?? '' );
		$payments = array();
		foreach ( array_reverse( self::entries( 'payment' ) ) as $entry ) {
			if ( ( 'live' === $entry['created_mode'] ) === $live ) {
				$payments[] = $entry['payment'];
			}
		}
		return array(
			'count'     => count( $payments ),
			'_embedded' => array( 'payments' => $payments ),
			'_links'    => array( 'next' => null ),
		);
	}

	/**
	 * Create a payment, or answer a repeated key with the payment it created.
	 *
	 * @param array  $payload       Request body.
	 * @param string $key           Idempotency key.
	 * @param string $authorization Authorization header.
	 * @return array
	 * @throws RuntimeException When the answer is lost.
	 */
	private static function create( array $payload, $key, $authorization ) {
		$state = self::state();
		if ( ! empty( $state['refuse_creates'] ) ) {
			self::take( 'refuse_creates' );
			return array(
				'__status' => 422,
				'status'   => 422,
				'title'    => 'Unprocessable Entity',
				'detail'   => 'E2E: the payment was refused.',
				'_links'   => array( 'documentation' => array( 'href' => 'https://docs.mollie.com' ) ),
			);
		}

		$body = hash( 'sha256', (string) wp_json_encode( $payload ) );
		foreach ( self::entries( 'payment' ) as $entry ) {
			if ( '' !== $key && $key === $entry['key'] && hash( 'sha256', $authorization ) === $entry['token'] ) {
				return $body === $entry['body'] ? $entry['payment'] : array(
					'__status' => 400,
					'status'   => 400,
					'title'    => 'Bad Request',
					'detail'   => 'E2E: the idempotency key was used with another request.',
					'_links'   => array( 'documentation' => array( 'href' => 'https://docs.mollie.com' ) ),
				);
			}
		}

		// Time in which another request could create one too.
		usleep( 1000 * (int) ( $state['create_delay_ms'] ?? 0 ) );

		$mode    = empty( $payload['testmode'] ) ? 'live' : 'test';
		$payment = array(
			'resource'    => 'payment',
			'id'          => 'tr_' . wp_generate_password( 10, false ),
			'mode'        => $mode,
			'status'      => 'open',
			'profileId'   => 'pfl_e2e0000000',
			'amount'      => $payload['amount'],
			'description' => $payload['description'] ?? '',
			'redirectUrl' => $payload['redirectUrl'],
			'metadata'    => $payload['metadata'] ?? null,
			'createdAt'   => gmdate( 'c' ),
			'_links'      => array(
				'checkout' => array(
					'href' => add_query_arg( 'e2e_payment', count( self::entries( 'payment' ) ) + 1, $payload['redirectUrl'] ),
					'type' => 'text/html',
				),
			),
		);
		self::record(
			'payment',
			array(
				'payment'      => $payment,
				'created_mode' => $mode,
				'key'          => $key,
				'token'        => hash( 'sha256', $authorization ),
				'body'         => $body,
			)
		);
		if ( self::take( 'lose_answers' ) ) {
			throw new RuntimeException( 'E2E: the payment was created, its answer was lost.' );
		}
		return $payment;
	}
}

// Lose the save of a created payment, as a lost database connection would.
add_filter(
	'query',
	static function ( $query ) {
		return preg_match( '/^\s*UPDATE\s+`?\w*fair_payment_transactions`?\s+SET\s+`?mollie_payment_id`?\s*=/i', $query ) && Fair_E2E_Mollie_Ledger::take( 'fail_saves' )
			? ''
			: $query;
	}
);

// Count what other plugins are told about a transaction's payment.
foreach ( array( 'fair_payment_payment_initiated', 'fair_payment_paid', 'fair_payment_failed' ) as $fair_e2e_hook ) {
	add_action(
		$fair_e2e_hook,
		static function ( $first, $second = null ) use ( $fair_e2e_hook ) {
			if ( null !== Fair_E2E_Mollie_Ledger::state() ) {
				Fair_E2E_Mollie_Ledger::record(
					'hook',
					array(
						'hook'           => $fair_e2e_hook,
						'transaction_id' => (int) ( is_object( $second ) ? $second->id : $first ),
					)
				);
			}
		},
		1,
		2
	);
}
unset( $fair_e2e_hook );

add_action(
	'rest_api_init',
	static function () {
		$admin = static function () {
			return current_user_can( 'manage_options' );
		};

		register_rest_route(
			'fair-e2e/v1',
			'/lost-payments',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'permission_callback' => $admin,
					'callback'            => static function () {
						return rest_ensure_response(
							array(
								'payments' => array_values( array_map( static fn( $entry ) => $entry['payment'] + array( 'key' => $entry['key'] ), Fair_E2E_Mollie_Ledger::entries( 'payment' ) ) ),
								'lookups'  => count( Fair_E2E_Mollie_Ledger::entries( 'lookup' ) ),
								'hooks'    => array_values( Fair_E2E_Mollie_Ledger::entries( 'hook' ) ),
							)
						);
					},
				),
				// Arm: lose_answers, fail_saves, fail_lookups and refuse_creates
				// count requests; create_delay_ms; token names the access token.
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'permission_callback' => $admin,
					'callback'            => static function ( WP_REST_Request $request ) {
						$state = Fair_E2E_Mollie_Ledger::state() ?? array();
						foreach ( array( 'lose_answers', 'fail_saves', 'fail_lookups', 'refuse_creates', 'create_delay_ms' ) as $name ) {
							$state[ $name ] = absint( $request->get_param( $name ) );
						}
						Fair_E2E_Mollie_Ledger::arm( $state );
						if ( $request->get_param( 'token' ) ) {
							update_option( 'fair_e2e_mollie_token_suffix', sanitize_key( $request->get_param( 'token' ) ), false );
						}
						return rest_ensure_response( $state );
					},
				),
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'permission_callback' => $admin,
					'callback'            => static function () {
						Fair_E2E_Mollie_Ledger::disarm();
						return rest_ensure_response( array( 'armed' => false ) );
					},
				),
			)
		);

		// Change a payment at Mollie: { id, changes }; a null metadata value
		// removes it.
		register_rest_route(
			'fair-e2e/v1',
			'/lost-payments/payment',
			array(
				'methods'             => WP_REST_Server::EDITABLE,
				'permission_callback' => $admin,
				'callback'            => static function ( WP_REST_Request $request ) {
					foreach ( Fair_E2E_Mollie_Ledger::entries( 'payment' ) as $name => $entry ) {
						if ( $request->get_param( 'id' ) === $entry['payment']['id'] ) {
							$entry['payment']             = array_replace_recursive( $entry['payment'], (array) $request->get_param( 'changes' ) );
							$entry['payment']['metadata'] = array_filter( $entry['payment']['metadata'], static fn( $value ) => null !== $value );
							update_option( $name, wp_json_encode( $entry ), false );
							return rest_ensure_response( $entry['payment'] );
						}
					}
					return new WP_Error( 'no_payment', 'No such payment.', array( 'status' => 404 ) );
				},
			)
		);

		// A transaction's stored attempt: GET, or PUT { attempt_key }.
		register_rest_route(
			'fair-e2e/v1',
			'/lost-payments/transactions/(?P<id>\d+)',
			array(
				'methods'             => array( 'GET', 'PUT' ),
				'permission_callback' => $admin,
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;
					$table = $wpdb->prefix . 'fair_payment_transactions';
					$id    = (int) $request['id'];
					if ( 'PUT' === $request->get_method() ) {
						$wpdb->update( $table, array( 'provider_attempt_key' => (string) $request->get_param( 'attempt_key' ) ), array( 'id' => $id ) );
					}
					return rest_ensure_response( $wpdb->get_row( $wpdb->prepare( 'SELECT id, status, mollie_payment_id, checkout_url, provider_attempt_key, provider_mode, metadata FROM %i WHERE id = %d', $table, $id ) ) );
				},
			)
		);
	}
);
