<?php
/**
 * Plugin Name: Fair Events E2E Checkout Keys
 * Description: Test-only routes for the get-tickets idempotency API specs,
 *              loaded ONLY inside the Playwright wp-env instance. Reads the
 *              checkout keys, signups and transactions of an event date,
 *              interrupts a checkout the way a crash or a provider outage
 *              would, lets a claim run out without waiting for it, ages
 *              keys for the cleanup, records the signup hooks a checkout
 *              fires, and reads a buyer's captured mail.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- test-only fixture routes.

// Crash the request while its transaction is being created, leaving the
// checkout exactly as a dead PHP process would: signups saved, nothing else.
add_filter(
	'fair_payment_before_create_transaction',
	static function ( $transaction_data ) {
		$crashes = (int) get_option( 'fair_e2e_crash_transaction_creates', 0 );
		if ( $crashes > 0 ) {
			update_option( 'fair_e2e_crash_transaction_creates', $crashes - 1, false );
			throw new RuntimeException( 'E2E: simulated crash while creating the transaction.' );
		}

		return $transaction_data;
	}
);

// While armed, record every signup hook with its arguments and what the
// purchase had saved by then: the signups whose answers exist, and whether a
// payment was started. Runs first, before any companion plugin's listener.
$fair_e2e_record_signup_hook = static function ( $hook, array $args, array $signup_ids, $transaction_id ) {
	global $wpdb;

	$calls = get_option( 'fair_e2e_signup_hook_calls', null );
	if ( ! is_array( $calls ) ) {
		return;
	}

	$seen     = array_merge( array( $signup_ids ), array_column( $calls, 'signup_ids' ) );
	$answered = array();
	foreach ( array_unique( array_merge( ...$seen ) ) as $signup_id ) {
		foreach ( \FairEvents\Models\EventTicket::get_by_signup_id( (int) $signup_id ) as $ticket ) {
			if ( $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE ticket_id = %d', $wpdb->prefix . 'fair_audience_questionnaire_submissions', (int) $ticket->id ) ) ) {
				$answered[] = (int) $signup_id;
			}
		}
	}
	sort( $answered );

	$transaction = $transaction_id ? \FairPaymentsConnector\Models\Transaction::get_by_id( (int) $transaction_id ) : null;
	$calls[]     = array(
		'hook'            => $hook,
		'args'            => $args,
		'signup_ids'      => $signup_ids,
		'answered'        => $answered,
		'payment_started' => $transaction && '' !== (string) $transaction->mollie_payment_id,
	);
	update_option( 'fair_e2e_signup_hook_calls', $calls, false );
};
add_action(
	'fair_events_signup_created',
	static function ( ...$args ) use ( $fair_e2e_record_signup_hook ) {
		$fair_e2e_record_signup_hook( 'signup_created', $args, array( (int) $args[0] ), $args[5] );
	},
	1,
	8
);
add_action(
	'fair_events_signup_transaction_created',
	static function ( ...$args ) use ( $fair_e2e_record_signup_hook ) {
		$fair_e2e_record_signup_hook( 'transaction_created', $args, array_map( 'intval', $args[1] ), $args[0] );
	},
	1,
	2
);

add_action(
	'rest_api_init',
	static function () {
		if ( ! class_exists( '\FairEvents\Models\CheckoutKey' ) ) {
			return;
		}

		$admin_only = static function () {
			return current_user_can( 'manage_options' );
		};

		// Signup rows of an event date (or of several, for a series).
		$signups_of = static function ( array $event_date_ids ) {
			global $wpdb;

			$event_date_ids = array_values( array_filter( array_map( 'absint', $event_date_ids ) ) );
			if ( ! $event_date_ids ) {
				return array();
			}

			return $wpdb->get_results(
				$wpdb->prepare(
					'SELECT * FROM %i WHERE event_date_id IN (' . implode( ', ', array_fill( 0, count( $event_date_ids ), '%d' ) ) . ') ORDER BY id ASC',
					array_merge( array( $wpdb->prefix . 'fair_events_signups' ), $event_date_ids )
				)
			);
		};

		// Checkout keys whose purchase includes one of the given signups.
		$keys_of = static function ( array $signup_ids ) {
			global $wpdb;

			$keys = array();
			foreach ( $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i ORDER BY id ASC', \FairEvents\Models\CheckoutKey::table() ) ) as $record ) {
				if ( array_intersect( \FairEvents\Models\CheckoutKey::signup_ids( $record ), $signup_ids ) ) {
					$keys[] = $record;
				}
			}

			return $keys;
		};

		// Everything a checkout leaves behind on the given event dates.
		register_rest_route(
			'fair-e2e/v1',
			'/checkout-keys',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) use ( $signups_of, $keys_of ) {
					global $wpdb;

					$signups         = $signups_of( (array) $request->get_param( 'event_date_ids' ) );
					$signup_ids      = array_map( static fn( $signup ) => (int) $signup->id, $signups );
					$transaction_ids = array_values( array_unique( array_filter( array_map( static fn( $signup ) => (int) $signup->transaction_id, $signups ) ) ) );

					$transactions = array();
					foreach ( $transaction_ids as $transaction_id ) {
						$transaction    = \FairPaymentsConnector\Models\Transaction::get_by_id( $transaction_id );
						$transactions[] = array(
							'id'                => $transaction_id,
							'status'            => (string) $transaction->status,
							'amount'            => (float) $transaction->amount,
							'mollie_payment_id' => (string) $transaction->mollie_payment_id,
							'access_token'      => (string) $transaction->access_token,
							'metadata'          => json_decode( (string) $transaction->metadata, true ),
							'participant_id'    => $transaction->participant_id ? (int) $transaction->participant_id : null,
							'event_date_id'     => $transaction->event_date_id ? (int) $transaction->event_date_id : null,
							'line_items'        => array_map(
								static fn( $item ) => array(
									'name'        => (string) $item->name,
									'quantity'    => (int) $item->quantity,
									'unit_amount' => (float) $item->unit_amount,
								),
								\FairEvents\Payments\TransactionStore::line_items( $transaction_id )
							),
						);
					}

					return rest_ensure_response(
						array(
							'signups'             => array_map(
								static function ( $signup ) {
									$tickets = \FairEvents\Models\EventTicket::get_by_signup_id( (int) $signup->id );
									return array(
										'id'              => (int) $signup->id,
										'event_date_id'   => (int) $signup->event_date_id,
										'email'           => (string) $signup->email,
										'status'          => (string) $signup->status,
										'quantity'        => (int) $signup->quantity,
										'mailing_opt_in'  => (bool) $signup->mailing_opt_in,
										'ticket_type_id'  => $signup->ticket_type_id ? (int) $signup->ticket_type_id : null,
										'transaction_id'  => $signup->transaction_id ? (int) $signup->transaction_id : null,
										'participant_id'  => $signup->participant_id ? (int) $signup->participant_id : null,
										'over_capacity'   => (bool) $signup->over_capacity,
										'ticket_statuses' => array_map( static fn( $ticket ) => (string) $ticket->status, $tickets ),
									);
								},
								$signups
							),
							'transactions'        => $transactions,
							'keys'                => array_map(
								static function ( $record ) {
									return array(
										'id'          => (int) $record->id,
										'state'       => (string) $record->state,
										'signup_ids'  => \FairEvents\Models\CheckoutKey::signup_ids( $record ),
										'hooks_fired' => (bool) $record->hooks_fired,
										'claimed'     => null !== $record->claim_expires_at,
									);
								},
								$keys_of( $signup_ids )
							),
							'mollie_create_count' => (int) get_option( 'fair_e2e_mollie_create_count', 0 ),
							'key_count'           => (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i', \FairEvents\Models\CheckoutKey::table() ) ),
						)
					);
				},
			)
		);

		// Mail captured for one recipient (see fair-e2e-support.php).
		register_rest_route(
			'fair-e2e/v1',
			'/checkout-keys/mail',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					$email = strtolower( sanitize_email( (string) $request->get_param( 'email' ) ) );
					$mail  = array();
					foreach ( (array) get_option( 'fair_e2e_captured_mail', array() ) as $entry ) {
						$recipients = array_map( 'strtolower', (array) ( $entry['to'] ?? array() ) );
						if ( in_array( $email, $recipients, true ) ) {
							$mail[] = array(
								'subject' => (string) ( $entry['subject'] ?? '' ),
								'body'    => (string) ( $entry['body'] ?? '' ),
							);
						}
					}

					return rest_ensure_response( $mail );
				},
			)
		);

		// Arm failures: { crash_transaction_creates, fail_mollie_creates,
		// unrecordable_attempts } (the last one in fair-e2e-checkout-faults.php).
		register_rest_route(
			'fair-e2e/v1',
			'/checkout-keys/faults',
			array(
				'methods'             => WP_REST_Server::EDITABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					update_option( 'fair_e2e_crash_transaction_creates', absint( $request->get_param( 'crash_transaction_creates' ) ), false );
					update_option( 'fair_e2e_mollie_fail_creates', absint( $request->get_param( 'fail_mollie_creates' ) ), false );
					update_option( 'fair_e2e_unrecordable_attempts', absint( $request->get_param( 'unrecordable_attempts' ) ), false );

					return rest_ensure_response( array( 'armed' => true ) );
				},
			)
		);

		// The signup hooks fired since recording was armed: PUT { record }
		// starts a new recording or, when false, drops it.
		register_rest_route(
			'fair-e2e/v1',
			'/checkout-keys/hooks',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'permission_callback' => $admin_only,
					'callback'            => static function () {
						return rest_ensure_response( (array) get_option( 'fair_e2e_signup_hook_calls', array() ) );
					},
				),
				array(
					'methods'             => WP_REST_Server::EDITABLE,
					'permission_callback' => $admin_only,
					'callback'            => static function ( WP_REST_Request $request ) {
						delete_option( 'fair_e2e_signup_hook_calls' );
						if ( $request->get_param( 'record' ) ) {
							add_option( 'fair_e2e_signup_hook_calls', array(), '', false );
						}

						return rest_ensure_response( array( 'recording' => (bool) $request->get_param( 'record' ) ) );
					},
				),
			)
		);

		// Put an event date's checkout records in a state a deployed site can
		// hold: { reopen } as if the request died right after its signup hooks
		// were marked fired, { drop_answers } as if saved before answers were
		// kept with the checkout.
		register_rest_route(
			'fair-e2e/v1',
			'/checkout-keys/rewind',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) use ( $signups_of, $keys_of ) {
					global $wpdb;

					$signup_ids = array_map( static fn( $signup ) => (int) $signup->id, $signups_of( (array) $request->get_param( 'event_date_ids' ) ) );
					$records    = $keys_of( $signup_ids );
					foreach ( $records as $record ) {
						$changes = array();
						if ( $request->get_param( 'reopen' ) ) {
							$changes['state'] = \FairEvents\Models\CheckoutKey::STATE_OPEN;
						}
						if ( $request->get_param( 'drop_answers' ) ) {
							$context = \FairEvents\Models\CheckoutKey::context( $record );
							unset( $context['answers'] );
							$changes['context'] = wp_json_encode( $context );
						}
						if ( $changes ) {
							$wpdb->update( \FairEvents\Models\CheckoutKey::table(), $changes, array( 'id' => (int) $record->id ) );
						}
					}

					return rest_ensure_response( array( 'rewound' => count( $records ) ) );
				},
			)
		);

		// Let the claims on an event date's checkouts run out, as time would
		// after the request holding them died.
		register_rest_route(
			'fair-e2e/v1',
			'/checkout-keys/expire-claims',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) use ( $signups_of, $keys_of ) {
					global $wpdb;

					$signup_ids = array_map( static fn( $signup ) => (int) $signup->id, $signups_of( (array) $request->get_param( 'event_date_ids' ) ) );
					$expired    = 0;
					foreach ( $keys_of( $signup_ids ) as $record ) {
						$expired += (int) $wpdb->query(
							$wpdb->prepare(
								'UPDATE %i SET claim_expires_at = %s WHERE id = %d AND claim_expires_at IS NOT NULL',
								\FairEvents\Models\CheckoutKey::table(),
								gmdate( 'Y-m-d H:i:s', time() - MINUTE_IN_SECONDS ),
								(int) $record->id
							)
						);
					}

					return rest_ensure_response( array( 'expired' => $expired ) );
				},
			)
		);

		// Age an event date's checkout keys past their retention and run the
		// hourly cleanup.
		register_rest_route(
			'fair-e2e/v1',
			'/checkout-keys/cleanup',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) use ( $signups_of, $keys_of ) {
					global $wpdb;

					$signup_ids = array_map( static fn( $signup ) => (int) $signup->id, $signups_of( (array) $request->get_param( 'event_date_ids' ) ) );
					foreach ( $keys_of( $signup_ids ) as $record ) {
						$wpdb->update(
							\FairEvents\Models\CheckoutKey::table(),
							array( 'created_at' => gmdate( 'Y-m-d H:i:s', time() - \FairEvents\Models\CheckoutKey::RETENTION_SECONDS - DAY_IN_SECONDS ) ),
							array( 'id' => (int) $record->id ),
							array( '%s' ),
							array( '%d' )
						);
					}

					\FairEvents\Hooks\PaymentHooks::cleanup_expired_signups();

					return rest_ensure_response( array( 'remaining' => count( $keys_of( $signup_ids ) ) ) );
				},
			)
		);
	}
);
