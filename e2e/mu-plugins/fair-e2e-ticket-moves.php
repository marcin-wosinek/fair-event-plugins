<?php
/**
 * Plugin Name: Fair Events E2E Ticket Moves
 * Description: Test-only faults and state for moving (#2952), cancelling
 *              (#2953), deleting (#2954) and reassigning (#2956) one ticket,
 *              changing its activities (#2957), and creating one for a
 *              participant (#2955), loaded ONLY inside the Playwright wp-env
 *              instance. A request names one fault in the
 *              X-Fair-E2E-Ticket-Move-Fault header, so nothing stays armed
 *              for the next request. The routes read every record these
 *              write, set a relationship as an earlier version left it,
 *              change a table's storage engine and bring back the schema from
 *              before the receipts. Every response counts the revocations its
 *              request announced, in the X-Fair-E2E-Tickets-Revoked header.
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
				case 'release-activities':
					return $is( 'UPDATE', $wpdb->prefix . 'fair_events_ticket_activities' ) ? $failing : $query;
				case 'detach-answers':
					// Written by Fair Form, following a deleted ticket.
					return $is( 'UPDATE', $wpdb->prefix . 'fair_audience_questionnaire_submissions' ) ? $failing : $query;
				case 'insert-participant':
					return $is( 'INSERT', $wpdb->prefix . 'fair_audience_participants' ) || 0 === strpos( $query, "INSERT INTO {$wpdb->prefix}fair_audience_participants " ) ? $failing : $query;
				case 'insert-transfer':
					return $is( 'INSERT', $wpdb->prefix . 'fair_events_ticket_transfers' ) ? $failing : $query;
				case 'complete-assignment-receipt':
					return $is( 'UPDATE', $wpdb->prefix . 'fair_events_ticket_assignments' ) ? $failing : $query;
				case 'missing-relationship':
					// The ticket's holder isn't listed on its date.
					return $is( 'SELECT * FROM', $relationships ) ? 'SELECT * FROM `' . $relationships . '` WHERE 1 = 0' : $query;
				case 'carry-relationship-activity':
					return $is( 'UPDATE', $wpdb->prefix . 'fair_audience_event_participant_options' ) ? $failing : $query;
				case 'insert-activity':
					return $is( 'INSERT', $wpdb->prefix . 'fair_events_ticket_activities' ) ? $failing : $query;
				case 'insert-override':
					return $is( 'INSERT', $wpdb->prefix . 'fair_events_capacity_overrides' ) ? $failing : $query;
				case 'pause-activities':
					// Like pause, for an edit of activities.
					if ( $is( 'INSERT', $wpdb->prefix . 'fair_events_ticket_activities' ) ) {
						mysqli_query( $wpdb->dbh, 'DO SLEEP(1)' ); // phpcs:ignore WordPress.DB.RestrictedFunctions.mysql_mysqli_query -- bypasses $wpdb on purpose.
					}
					return $query;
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

		// A Fair Events whose database can't store receipts yet, doesn't
		// record session refunds, or can't mark tickets deleted. Set once its own upgrade check ran.
		$old_versions = array(
			'old-events'          => '3.67.0',
			'old-session-refunds' => '3.62.0',
			'before-deletion'     => '3.41.0',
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

		// Every record a move, cancellation, deletion or change of holder may touch, for one ticket and its dates.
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
							'ticket'            => $ticket,
							'signup'            => \FairEvents\Models\EventSignup::get_by_id( (int) $ticket->signup_id ),
							'activities'        => $rows( 'fair_events_ticket_activities', 'ticket_id', $ticket_id ),
							'overrides'         => $rows( 'fair_events_capacity_overrides', 'ticket_id', $ticket_id ),
							'receipts'          => $rows( 'fair_events_ticket_moves', 'ticket_id', $ticket_id ),
							// Edits of its activities (#2957).
							'activity_receipts' => $rows( 'fair_events_ticket_activity_changes', 'ticket_id', $ticket_id ),
							// Changes of its holder (#2956).
							'assignments'       => $rows( 'fair_events_ticket_assignments', 'ticket_id', $ticket_id ),
							'transfers'         => $rows( 'fair_events_ticket_transfers', 'ticket_id', $ticket_id ),
							'refunds'           => $rows( 'fair_events_ticket_refunds', 'ticket_id', $ticket_id ),
							'payment_links'     => $rows( 'fair_events_signup_payment_links', 'signup_id', (int) $ticket->signup_id ),
							'submissions'       => $rows( 'fair_audience_questionnaire_submissions', 'ticket_id', $ticket_id ),
							'relationships'     => $relationships,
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

		// Give a relationship a role and origin, as an organizer or an
		// earlier version left them.
		register_rest_route(
			'fair-e2e/v1',
			'/ticket-moves/relationship',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;

					$changed = $wpdb->update(
						$wpdb->prefix . 'fair_audience_event_participants',
						array(
							'label'             => sanitize_key( $request->get_param( 'label' ) ),
							'origin'            => sanitize_key( $request->get_param( 'origin' ) ),
							'independent_label' => $request->get_param( 'independent_label' ) ? sanitize_key( $request->get_param( 'independent_label' ) ) : null,
						),
						array(
							'event_date_id'  => absint( $request->get_param( 'event_date_id' ) ),
							'participant_id' => absint( $request->get_param( 'participant_id' ) ),
						)
					);

					return rest_ensure_response( array( 'changed' => false !== $changed ) );
				},
			)
		);

		// Link a stored form response to a ticket.
		register_rest_route(
			'fair-e2e/v1',
			'/ticket-moves/submission',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;

					$created = $wpdb->insert(
						$wpdb->prefix . 'fair_audience_questionnaire_submissions',
						array(
							'event_date_id' => absint( $request->get_param( 'event_date_id' ) ),
							'title'         => 'Event Signup',
							'ticket_id'     => absint( $request->get_param( 'ticket_id' ) ),
						)
					);

					return rest_ensure_response( array( 'changed' => (bool) $created ) );
				},
			)
		);

		// Store the override audit, the relationships or Fair Form's
		// responses in an engine with or without rollback.
		register_rest_route(
			'fair-e2e/v1',
			'/ticket-moves/engine',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;

					$tables  = array(
						'relationships' => 'fair_audience_event_participants',
						'responses'     => 'fair_audience_questionnaire_submissions',
					);
					$table   = $wpdb->prefix . ( $tables[ $request->get_param( 'table' ) ] ?? 'fair_events_capacity_overrides' );
					$changed = 'MyISAM' === $request->get_param( 'engine' )
						? $wpdb->query( $wpdb->prepare( 'ALTER TABLE %i ENGINE = MyISAM', $table ) )
						: $wpdb->query( $wpdb->prepare( 'ALTER TABLE %i ENGINE = InnoDB', $table ) );

					return rest_ensure_response( array( 'changed' => false !== $changed ) );
				},
			)
		);

		// A purchaser still signed up without their ticket, as assignments
		// from before #2956 left them.
		register_rest_route(
			'fair-e2e/v1',
			'/ticket-moves/legacy-assignment',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;

					$updated = $wpdb->update(
						$wpdb->prefix . 'fair_audience_event_participants',
						array( 'label' => 'signed_up' ),
						array(
							'event_date_id'  => absint( $request->get_param( 'event_date_id' ) ),
							'participant_id' => absint( $request->get_param( 'participant_id' ) ),
						),
						array( '%s' ),
						array( '%d', '%d' )
					);

					return rest_ensure_response( array( 'updated' => $updated ) );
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
					$wpdb->query( $wpdb->prepare( 'DROP TABLE %i', \FairEvents\Models\TicketAssignmentReceipt::table() ) );
					$wpdb->query( $wpdb->prepare( 'DROP TABLE %i', \FairEvents\Models\TicketActivityChangeReceipt::table() ) );
					\FairEvents\Database\Schema::update_db_version( '3.67.0' );

					return rest_ensure_response( array( 'db_version' => \FairEvents\Database\Schema::get_db_version() ) );
				},
			)
		);
	},
	1
);
