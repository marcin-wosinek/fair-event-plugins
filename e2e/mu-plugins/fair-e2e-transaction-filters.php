<?php
/**
 * Plugin Name: Fair Events E2E Transaction Filters
 * Description: Test-only routes for the transactions list search and filter
 *              specs, loaded ONLY inside the Playwright wp-env instance.
 *              Seeds transactions with exact UTC timestamps, linked
 *              participants and WordPress users under a per-run key, sets the
 *              site timezone for the run, and removes it all again.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- test-only fixture routes.

add_action(
	'rest_api_init',
	static function () {
		if ( ! class_exists( '\FairPaymentsConnector\Database\Schema' ) ) {
			return;
		}

		$admin_only = static function () {
			return current_user_can( 'manage_options' );
		};

		$timezone_backup = 'fair_e2e_transaction_filters_timezone';

		/*
		 * Seed one fixture set. Body:
		 * - key: per-run marker, part of every seeded identifier.
		 * - timezone: site timezone for the run (restored on cleanup).
		 * - participants: [ { name, surname } ] — emails are generated.
		 * - users: [ { display_name, role?, password? } ] — logins and emails are generated.
		 * - transactions: [ { amount, status, testmode, description,
		 *   created_at (UTC), participant?, user? (indexes into the lists
		 *   above), participant_id? (raw id, for a missing participant),
		 *   event_date_id?, id? (explicit, unused payment ID; advances the
		 *   table's auto-increment) } ].
		 */
		register_rest_route(
			'fair-e2e/v1',
			'/transaction-filters/seed',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) use ( $timezone_backup ) {
					global $wpdb;

					$key = sanitize_key( $request->get_param( 'key' ) );
					if ( '' === $key ) {
						return new WP_Error( 'missing_key', 'A fixture key is required.', array( 'status' => 400 ) );
					}

					$timezone = (string) $request->get_param( 'timezone' );
					if ( '' !== $timezone ) {
						if ( false === get_option( $timezone_backup ) ) {
							add_option( $timezone_backup, (string) get_option( 'timezone_string' ) );
						}
						update_option( 'timezone_string', $timezone );
					}

					$participant_ids = array();
					foreach ( (array) $request->get_param( 'participants' ) as $index => $participant ) {
						$wpdb->insert(
							$wpdb->prefix . 'fair_audience_participants',
							array(
								'name'    => (string) $participant['name'],
								'surname' => (string) $participant['surname'],
								'email'   => "tf{$key}-p{$index}@example.com",
							),
							array( '%s', '%s', '%s' )
						);
						$participant_ids[] = (int) $wpdb->insert_id;
					}

					$user_ids = array();
					foreach ( (array) $request->get_param( 'users' ) as $index => $user ) {
						$user_ids[] = (int) wp_insert_user(
							array(
								'user_login'   => "tf{$key}-u{$index}",
								'user_pass'    => isset( $user['password'] ) ? (string) $user['password'] : wp_generate_password(),
								'user_email'   => "tf{$key}-u{$index}@example.com",
								'display_name' => (string) $user['display_name'],
								'role'         => isset( $user['role'] ) ? sanitize_key( $user['role'] ) : 'subscriber',
							)
						);
					}

					$transaction_ids = array();
					foreach ( (array) $request->get_param( 'transactions' ) as $index => $transaction ) {
						$participant_id = null;
						if ( isset( $transaction['participant_id'] ) ) {
							$participant_id = (int) $transaction['participant_id'];
						} elseif ( isset( $transaction['participant'] ) ) {
							$participant_id = $participant_ids[ (int) $transaction['participant'] ];
						}

						$inserted = $wpdb->insert(
							\FairPaymentsConnector\Database\Schema::get_payments_table_name(),
							array(
								'id'                => isset( $transaction['id'] ) ? (int) $transaction['id'] : null,
								'mollie_payment_id' => "tr_tf{$key}n{$index}",
								'user_id'           => isset( $transaction['user'] ) ? $user_ids[ (int) $transaction['user'] ] : null,
								'participant_id'    => $participant_id,
								'amount'            => (float) $transaction['amount'],
								'currency'          => 'EUR',
								'status'            => sanitize_key( $transaction['status'] ),
								'testmode'          => empty( $transaction['testmode'] ) ? 0 : 1,
								'description'       => (string) $transaction['description'],
								'metadata'          => '',
								'created_at'        => (string) $transaction['created_at'],
								'event_date_id'     => isset( $transaction['event_date_id'] ) ? (int) $transaction['event_date_id'] : null,
							),
							array( '%d', '%s', '%d', '%d', '%f', '%s', '%s', '%d', '%s', '%s', '%s', '%d' )
						);
						if ( ! $inserted ) {
							return new WP_Error( 'insert_failed', 'A transaction could not be inserted.', array( 'status' => 500 ) );
						}
						$transaction_ids[] = (int) $wpdb->insert_id;
					}

					return rest_ensure_response(
						array(
							'transaction_ids' => $transaction_ids,
							'participant_ids' => $participant_ids,
							'user_ids'        => $user_ids,
						)
					);
				},
			)
		);

		// A seeded entry's description starts with the key, which marks the row for cleanup.
		$validate_entry = static function ( WP_REST_Request $request ) {
			if ( ! class_exists( '\FairFinance\Database\Schema' ) ) {
				return new WP_Error( 'finance_inactive', 'Fair Finance is not active.', array( 'status' => 409 ) );
			}
			$key = sanitize_key( $request->get_param( 'key' ) );
			if ( '' === $key || 0 !== strpos( (string) $request->get_param( 'description' ), "{$key} " ) ) {
				return new WP_Error( 'invalid_fixture', 'A key and a description starting with the key are required.', array( 'status' => 400 ) );
			}
			return true;
		};

		$insert_entry = static function ( WP_REST_Request $request, $id ) {
			global $wpdb;

			$inserted = $wpdb->insert(
				\FairFinance\Database\Schema::get_financial_entries_table_name(),
				array(
					'id'          => $id,
					'amount'      => (float) $request->get_param( 'amount' ),
					'entry_type'  => 'income',
					'entry_date'  => (string) $request->get_param( 'entry_date' ),
					'description' => (string) $request->get_param( 'description' ),
				),
				array( '%d', '%f', '%s', '%s', '%s' )
			);
			if ( ! $inserted ) {
				return new WP_Error( 'insert_failed', 'The entry could not be inserted.', array( 'status' => 500 ) );
			}

			return rest_ensure_response( array( 'id' => $id ) );
		};

		/*
		 * Insert a Fair Finance entry above every payment and entry ID in use,
		 * match links included. Children split from it get higher IDs still, so
		 * a payment can be seeded with a child's ID. Body: key, amount,
		 * entry_date, description (must start with the key).
		 */
		register_rest_route(
			'fair-e2e/v1',
			'/transaction-filters/top-entry',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) use ( $validate_entry, $insert_entry ) {
					global $wpdb;

					$valid = $validate_entry( $request );
					if ( is_wp_error( $valid ) ) {
						return $valid;
					}

					$links   = \FairPaymentsConnector\Database\Schema::get_entry_transactions_table_name();
					$highest = $wpdb->get_var(
						$wpdb->prepare(
							'SELECT GREATEST(
								( SELECT COALESCE( MAX( id ), 0 ) FROM %i ),
								( SELECT COALESCE( MAX( id ), 0 ) FROM %i ),
								( SELECT COALESCE( MAX( entry_id ), 0 ) FROM %i ),
								( SELECT COALESCE( MAX( transaction_id ), 0 ) FROM %i )
							)',
							\FairPaymentsConnector\Database\Schema::get_payments_table_name(),
							\FairFinance\Database\Schema::get_financial_entries_table_name(),
							$links,
							$links
						)
					);
					if ( null === $highest ) {
						return new WP_Error( 'lookup_failed', 'The highest ID could not be read.', array( 'status' => 500 ) );
					}

					return $insert_entry( $request, (int) $highest + 1 );
				},
			)
		);

		/*
		 * Insert a Fair Finance entry whose decimal ID starts with another
		 * entry's ID (e.g. 1230–1239 for #123), so a link named `#123` has a
		 * prefix collision. Body: key, prefix_id, amount, entry_date,
		 * description (must start with the key). Takes the first free ID with
		 * one more digit, then two, then three. The explicit ID advances the
		 * table's auto-increment.
		 */
		register_rest_route(
			'fair-e2e/v1',
			'/transaction-filters/prefixed-entry',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) use ( $validate_entry, $insert_entry ) {
					global $wpdb;

					$valid = $validate_entry( $request );
					if ( is_wp_error( $valid ) ) {
						return $valid;
					}
					$prefix_id = (int) $request->get_param( 'prefix_id' );
					if ( $prefix_id < 1 ) {
						return new WP_Error( 'invalid_fixture', 'A prefix_id is required.', array( 'status' => 400 ) );
					}

					$table  = \FairFinance\Database\Schema::get_financial_entries_table_name();
					$free   = 0;
					$factor = 10;
					for ( $digits = 1; $digits <= 3 && ! $free; $digits++, $factor *= 10 ) {
						$first = $prefix_id * $factor;
						$last  = $first + $factor - 1;
						$taken = array_map(
							'intval',
							$wpdb->get_col(
								$wpdb->prepare( 'SELECT id FROM %i WHERE id BETWEEN %d AND %d', $table, $first, $last )
							)
						);
						for ( $id = $first; $id <= $last; $id++ ) {
							if ( ! in_array( $id, $taken, true ) ) {
								$free = $id;
								break;
							}
						}
					}
					if ( ! $free ) {
						return new WP_Error( 'no_free_id', 'No free entry ID shares the prefix.', array( 'status' => 409 ) );
					}

					return $insert_entry( $request, $free );
				},
			)
		);

		// Remove everything seeded under a key and restore the timezone.
		register_rest_route(
			'fair-e2e/v1',
			'/transaction-filters/seed',
			array(
				'methods'             => WP_REST_Server::DELETABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) use ( $timezone_backup ) {
					global $wpdb;

					$key = sanitize_key( $request->get_param( 'key' ) );
					if ( '' === $key ) {
						return new WP_Error( 'missing_key', 'A fixture key is required.', array( 'status' => 400 ) );
					}

					$results = array();

					// Match links of the key's transactions, then any Finance
					// entries the run left behind (description starts with the key).
					$results[] = $wpdb->query(
						$wpdb->prepare(
							'DELETE links FROM %i AS links INNER JOIN %i AS payments ON payments.id = links.transaction_id WHERE payments.mollie_payment_id LIKE %s',
							\FairPaymentsConnector\Database\Schema::get_entry_transactions_table_name(),
							\FairPaymentsConnector\Database\Schema::get_payments_table_name(),
							$wpdb->esc_like( "tr_tf{$key}n" ) . '%'
						)
					);
					if ( class_exists( '\FairFinance\Database\Schema' ) ) {
						$results[] = $wpdb->query(
							$wpdb->prepare(
								'DELETE FROM %i WHERE description LIKE %s',
								\FairFinance\Database\Schema::get_financial_entries_table_name(),
								$wpdb->esc_like( "{$key} " ) . '%'
							)
						);
					}

					$results[] = $wpdb->query(
						$wpdb->prepare(
							'DELETE FROM %i WHERE mollie_payment_id LIKE %s',
							\FairPaymentsConnector\Database\Schema::get_payments_table_name(),
							$wpdb->esc_like( "tr_tf{$key}n" ) . '%'
						)
					);
					$results[] = $wpdb->query(
						$wpdb->prepare(
							'DELETE FROM %i WHERE email LIKE %s',
							$wpdb->prefix . 'fair_audience_participants',
							$wpdb->esc_like( "tf{$key}-p" ) . '%'
						)
					);

					require_once ABSPATH . 'wp-admin/includes/user.php';
					$user_ids = $wpdb->get_col(
						$wpdb->prepare(
							'SELECT ID FROM %i WHERE user_login LIKE %s',
							$wpdb->users,
							$wpdb->esc_like( "tf{$key}-u" ) . '%'
						)
					);
					foreach ( $user_ids as $user_id ) {
						wp_delete_user( (int) $user_id );
					}

					$previous = get_option( $timezone_backup );
					if ( false !== $previous ) {
						update_option( 'timezone_string', $previous );
						delete_option( $timezone_backup );
					}

					if ( in_array( false, $results, true ) ) {
						return new WP_Error( 'cleanup_failed', 'Some fixture rows could not be deleted.', array( 'status' => 500 ) );
					}

					return rest_ensure_response( array( 'deleted' => true ) );
				},
			)
		);
	}
);
