<?php
/**
 * Plugin Name: Fair Events E2E Ticket Moves
 * Description: Test-only faults and state for moving (#2952) and cancelling
 *              (#2953) one ticket, and creating one for a participant (#2955),
 *              loaded ONLY inside the Playwright wp-env instance. A request
 *              names one fault in the X-Fair-E2E-Ticket-Move-Fault header, so
 *              nothing stays armed for the next request. The routes read
 *              every record these write, change a table's storage engine and
 *              bring back the schema from before the receipts. Every
 *              response counts the revocations its request announced, in
 *              the X-Fair-E2E-Tickets-Revoked header.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- test-only fixture routes.

$fair_e2e_move_fault = isset( $_SERVER['HTTP_X_FAIR_E2E_TICKET_MOVE_FAULT'] )
	? sanitize_key( wp_unslash( $_SERVER['HTTP_X_FAIR_E2E_TICKET_MOVE_FAULT'] ) )
	: '';

if ( $fair_e2e_move_fault ) {
	add_filter(
		'query',
		static function ( $query ) use ( $fair_e2e_move_fault ) {
			global $wpdb;

			$failing       = 'SELECT fair_e2e_fault FROM fair_e2e_no_such_table';
			$relationships = $wpdb->prefix . 'fair_audience_event_participants';
			$is            = static function ( $statement, $table ) use ( $query ) {
				return 0 === strpos( $query, $statement ) && false !== strpos( $query, '`' . $table . '`' );
			};

			switch ( $fair_e2e_move_fault ) {
				case 'read-relationship':
					return $is( 'SELECT * FROM', $relationships ) ? $failing : $query;
				case 'insert-relationship':
					return $is( 'INSERT', $relationships ) ? $failing : $query;
				case 'update-relationship':
					return $is( 'UPDATE', $relationships ) ? $failing : $query;
				case 'insert-relationship-activity':
					return $is( 'INSERT', $wpdb->prefix . 'fair_audience_event_participant_options' ) ? $failing : $query;
				case 'failed-commit':
					return 'COMMIT' === $query ? $failing : $query;
				case 'lost-commit':
					// Saved, but the answer never arrives.
					if ( 'COMMIT' === $query ) {
						mysqli_query( $wpdb->dbh, 'COMMIT' ); // phpcs:ignore WordPress.DB.RestrictedFunctions.mysql_mysqli_query -- bypasses $wpdb on purpose.
						return $failing;
					}
					return $query;
				case 'dropped-connection':
					// The server ends the connection between two writes.
					if ( $is( 'INSERT', $relationships ) ) {
						mysqli_query( $wpdb->dbh, 'KILL CONNECTION_ID()' ); // phpcs:ignore WordPress.DB.RestrictedFunctions.mysql_mysqli_query -- bypasses $wpdb on purpose.
					}
					return $query;
				case 'pause':
					// Hold the locks, so another request has to wait for them.
					if ( $is( 'UPDATE', $wpdb->prefix . 'fair_events_tickets' ) || $is( 'INSERT', $wpdb->prefix . 'fair_events_signups' ) ) {
						mysqli_query( $wpdb->dbh, 'DO SLEEP(1)' ); // phpcs:ignore WordPress.DB.RestrictedFunctions.mysql_mysqli_query -- bypasses $wpdb on purpose.
					}
					return $query;
			}

			return $query;
		}
	);
}

add_filter(
	'rest_post_dispatch',
	static function ( $response ) {
		if ( $response instanceof WP_HTTP_Response ) {
			$response->header( 'X-Fair-E2E-Tickets-Revoked', (string) did_action( 'fair_events_ticket_revoked' ) );
		}

		return $response;
	}
);

add_action(
	'rest_api_init',
	static function () use ( $fair_e2e_move_fault ) {
		if ( ! class_exists( '\FairEvents\Models\TicketMoveReceipt' ) ) {
			return;
		}

		// A Fair Events whose database can't store receipts yet, or doesn't
		// record session refunds. Set once its own upgrade check ran.
		$old_versions = array(
			'old-events'          => '3.67.0',
			'old-session-refunds' => '3.62.0',
		);
		if ( isset( $old_versions[ $fair_e2e_move_fault ] ) ) {
			$old_version = $old_versions[ $fair_e2e_move_fault ];
			add_filter(
				'option_fair_events_db_version',
				static function () use ( $old_version ) {
					return $old_version;
				}
			);
		}

		// The files of this version, before its database upgrade ran.
		if ( 'pending-upgrade' === $fair_e2e_move_fault ) {
			add_filter(
				'option_fair_events_db_version',
				static function () {
					return '3.68.0';
				}
			);
		}

		$admin_only = static function () {
			return current_user_can( 'manage_options' );
		};

		// Every record a move or cancellation may touch, for one ticket and its dates.
		register_rest_route(
			'fair-e2e/v1',
			'/ticket-moves',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;

					$ticket_id = absint( $request->get_param( 'ticket_id' ) );
					$rows      = static function ( $table, $column, $id ) use ( $wpdb ) {
						return $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i WHERE %i = %d ORDER BY id ASC', $wpdb->prefix . $table, $column, $id ) );
					};
					$ticket    = \FairEvents\Models\EventTicket::get_by_id( $ticket_id );

					$relationships = array();
					foreach ( array_map( 'absint', (array) $request->get_param( 'event_date_ids' ) ) as $event_date_id ) {
						$relationships[ $event_date_id ] = $rows( 'fair_audience_event_participants', 'event_date_id', $event_date_id );
					}

					return rest_ensure_response(
						array(
							'ticket'        => $ticket,
							'signup'        => \FairEvents\Models\EventSignup::get_by_id( (int) $ticket->signup_id ),
							'activities'    => $rows( 'fair_events_ticket_activities', 'ticket_id', $ticket_id ),
							'overrides'     => $rows( 'fair_events_capacity_overrides', 'ticket_id', $ticket_id ),
							'receipts'      => $rows( 'fair_events_ticket_moves', 'ticket_id', $ticket_id ),
							'refunds'       => $rows( 'fair_events_ticket_refunds', 'ticket_id', $ticket_id ),
							'payment_links' => $rows( 'fair_events_signup_payment_links', 'signup_id', (int) $ticket->signup_id ),
							'relationships' => $relationships,
						)
					);
				},
			)
		);

		// Every record a creation writes, for one event date.
		register_rest_route(
			'fair-e2e/v1',
			'/ticket-creations',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;

					$event_date_id = absint( $request->get_param( 'event_date_id' ) );
					$rows          = static function ( $table ) use ( $wpdb, $event_date_id ) {
						return $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i WHERE event_date_id = %d ORDER BY id ASC', $wpdb->prefix . $table, $event_date_id ) );
					};
					$children      = static function ( $table, $column, $owner ) use ( $wpdb, $event_date_id ) {
						return $wpdb->get_results( $wpdb->prepare( 'SELECT child.* FROM %i child INNER JOIN %i owner ON owner.id = child.%i WHERE owner.event_date_id = %d ORDER BY child.id ASC', $wpdb->prefix . $table, $wpdb->prefix . $owner, $column, $event_date_id ) );
					};

					return rest_ensure_response(
						array(
							'signups'       => $rows( 'fair_events_signups' ),
							'tickets'       => $rows( 'fair_events_tickets' ),
							'activities'    => $children( 'fair_events_ticket_activities', 'ticket_id', 'fair_events_tickets' ),
							'overrides'     => $children( 'fair_events_capacity_overrides', 'signup_id', 'fair_events_signups' ),
							'receipts'      => $rows( 'fair_events_ticket_creations' ),
							'relationships' => $rows( 'fair_audience_event_participants' ),
							'options'       => $children( 'fair_audience_event_participant_options', 'event_participant_id', 'fair_audience_event_participants' ),
						)
					);
				},
			)
		);

		// Store the override audit, or the relationships, in an engine with or without rollback.
		register_rest_route(
			'fair-e2e/v1',
			'/ticket-moves/engine',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;

					$table   = $wpdb->prefix . ( 'relationships' === $request->get_param( 'table' ) ? 'fair_audience_event_participants' : 'fair_events_capacity_overrides' );
					$changed = 'MyISAM' === $request->get_param( 'engine' )
						? $wpdb->query( $wpdb->prepare( 'ALTER TABLE %i ENGINE = MyISAM', $table ) )
						: $wpdb->query( $wpdb->prepare( 'ALTER TABLE %i ENGINE = InnoDB', $table ) );

					return rest_ensure_response( array( 'changed' => false !== $changed ) );
				},
			)
		);

		// The schema from before receipts; the next request upgrades it.
		register_rest_route(
			'fair-e2e/v1',
			'/ticket-moves/downgrade',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function () {
					global $wpdb;

					$wpdb->query( $wpdb->prepare( 'DROP TABLE %i', \FairEvents\Models\TicketMoveReceipt::table() ) );
					$wpdb->query( $wpdb->prepare( 'DROP TABLE %i', \FairEvents\Models\TicketCreationReceipt::table() ) );
					\FairEvents\Database\Schema::update_db_version( '3.67.0' );

					return rest_ensure_response( array( 'db_version' => \FairEvents\Database\Schema::get_db_version() ) );
				},
			)
		);
	},
	1
);
