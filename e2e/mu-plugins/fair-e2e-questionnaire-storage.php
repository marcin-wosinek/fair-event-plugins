<?php
/**
 * Plugin Name: Fair Events E2E Questionnaire Storage
 * Description: Test-only fixtures for saving form responses: make storing one
 *              answer or one participant fail, read and remove what was stored for a page and a
 *              person, and replace a response's answers through Fair Form's
 *              repository. Loaded ONLY inside the Playwright wp-env instance
 *              (mounted via the `mappings` entry in .wp-env.json). Never
 *              shipped to production and never mounted by the dev
 *              `docker compose` stack.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- test-only fixture routes.

// Fail the insert of the answer whose value a spec named.
add_filter(
	'query',
	static function ( $query ) {
		global $wpdb;

		if ( 0 !== strpos( $query, "INSERT INTO `{$wpdb->prefix}fair_audience_questionnaire_answers`" ) ) {
			return $query;
		}

		$value = (string) get_option( 'fair_e2e_fail_answer_insert', '' );
		if ( '' === $value || false === strpos( $query, "'{$value}'" ) ) {
			return $query;
		}

		$wpdb->suppress_errors( true );
		return 'SELECT fair_e2e_answer_insert_failed_on_purpose FROM';
	}
);

// Fail storing the participant whose email a spec named, new or known.
add_filter(
	'query',
	static function ( $query ) {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_audience_participants ';
		if ( 0 !== strpos( $query, "INSERT INTO {$table}" ) && 0 !== strpos( $query, "UPDATE {$table}" ) ) {
			return $query;
		}

		$email = (string) get_option( 'fair_e2e_fail_participant_write', '' );

		return '' !== $email && false !== strpos( $query, "'{$email}'" )
			? 'SELECT fair_e2e_participant_write_failed_on_purpose FROM'
			: $query;
	}
);

add_action(
	'rest_api_init',
	static function () {
		$admin_only        = static function () {
			return current_user_can( 'manage_options' );
		};
		$submissions_table = $GLOBALS['wpdb']->prefix . 'fair_audience_questionnaire_submissions';
		$answers_table     = $GLOBALS['wpdb']->prefix . 'fair_audience_questionnaire_answers';

		// Make storing the answer with this value fail; without one, stop.
		register_rest_route(
			'fair-e2e/v1',
			'/questionnaire-storage/fail',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					$value = sanitize_key( (string) $request->get_param( 'answer_value' ) );
					if ( '' === $value ) {
						delete_option( 'fair_e2e_fail_answer_insert' );
					} else {
						update_option( 'fair_e2e_fail_answer_insert', $value, false );
					}

					return rest_ensure_response( array( 'answer_value' => $value ) );
				},
			)
		);

		// Make storing the participant with this email fail; without one, stop.
		register_rest_route(
			'fair-e2e/v1',
			'/questionnaire-storage/fail-participant',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					$email = sanitize_email( (string) $request->get_param( 'email' ) );
					if ( '' === $email ) {
						delete_option( 'fair_e2e_fail_participant_write' );
					} else {
						update_option( 'fair_e2e_fail_participant_write', $email, false );
					}

					return rest_ensure_response( array( 'email' => $email ) );
				},
			)
		);

		// Replace a response's answers with { answers } as a standalone caller.
		register_rest_route(
			'fair-e2e/v1',
			'/questionnaire-storage/replace',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					$saved = ( new \FairForm\Database\QuestionnaireAnswerRepository() )->save_answers(
						absint( $request->get_param( 'submission_id' ) ),
						(array) $request->get_param( 'answers' )
					);

					return rest_ensure_response( array( 'saved' => $saved ) );
				},
			)
		);

		register_rest_route(
			'fair-e2e/v1',
			'/questionnaire-storage',
			array(
				// Responses stored for `post_id` (0: none linked) or for the
				// participant with `email`, the number of answers starting
				// with `marker` whatever they belong to, and that participant,
				// with whether a mailing request of theirs is waiting.
				array(
					'methods'             => WP_REST_Server::READABLE,
					'permission_callback' => $admin_only,
					'callback'            => static function ( WP_REST_Request $request ) use ( $submissions_table, $answers_table ) {
						global $wpdb;

						$participant    = $wpdb->get_row(
							$wpdb->prepare(
								'SELECT id, status, email_profile FROM %i WHERE email = %s',
								$wpdb->prefix . 'fair_audience_participants',
								sanitize_email( (string) $request->get_param( 'email' ) )
							),
							ARRAY_A
						);
						$participant_id = $participant ? (int) $participant['id'] : 0;

						$submissions = array();
						$rows        = $wpdb->get_results(
							$wpdb->prepare(
								'SELECT id, participant_id, event_date_id, post_id, title FROM %i WHERE post_id = NULLIF(%d, 0) OR participant_id = NULLIF(%d, 0) ORDER BY id ASC',
								$submissions_table,
								absint( $request->get_param( 'post_id' ) ),
								$participant_id
							),
							ARRAY_A
						);
						foreach ( $rows as $row ) {
							$submissions[] = array(
								'id'             => (int) $row['id'],
								'participant_id' => (int) $row['participant_id'],
								'event_date_id'  => (int) $row['event_date_id'],
								'post_id'        => (int) $row['post_id'],
								'title'          => $row['title'],
								'answers'        => $wpdb->get_results(
									$wpdb->prepare( 'SELECT question_key, question_type, answer_value FROM %i WHERE submission_id = %d ORDER BY display_order ASC, id ASC', $answers_table, $row['id'] ),
									ARRAY_A
								),
							);
						}

						return rest_ensure_response(
							array(
								'submissions'    => $submissions,
								'marked_answers' => (int) $wpdb->get_var(
									$wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE answer_value LIKE %s', $answers_table, $wpdb->esc_like( sanitize_key( (string) $request->get_param( 'marker' ) ) ) . '%' )
								),
								'participant'    => $participant
									? array(
										'id'              => $participant_id,
										'status'          => $participant['status'],
										'email_profile'   => $participant['email_profile'],
										'mailing_request' => (bool) $wpdb->get_var(
											$wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE participant_id = %d AND outcome IS NULL', $wpdb->prefix . 'fair_audience_mailing_requests', $participant_id )
										),
									)
									: null,
							)
						);
					},
				),
				// Remove the participants with `emails` and the responses
				// linked to them or to `post_id`.
				array(
					'methods'             => WP_REST_Server::DELETABLE,
					'permission_callback' => $admin_only,
					'callback'            => static function ( WP_REST_Request $request ) use ( $submissions_table, $answers_table ) {
						global $wpdb;

						$remove = static function ( $column, $value ) use ( $wpdb, $submissions_table, $answers_table ) {
							$wpdb->query( $wpdb->prepare( 'DELETE a FROM %i a INNER JOIN %i s ON s.id = a.submission_id WHERE s.%i = %d', $answers_table, $submissions_table, $column, $value ) );
							$wpdb->delete( $submissions_table, array( $column => $value ), array( '%d' ) );
						};

						if ( absint( $request->get_param( 'post_id' ) ) ) {
							$remove( 'post_id', absint( $request->get_param( 'post_id' ) ) );
						}
						foreach ( (array) $request->get_param( 'emails' ) as $email ) {
							$id = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i WHERE email = %s', $wpdb->prefix . 'fair_audience_participants', sanitize_email( $email ) ) );
							if ( $id ) {
								$remove( 'participant_id', $id );
								$wpdb->delete( $wpdb->prefix . 'fair_audience_email_confirmation_tokens', array( 'participant_id' => $id ), array( '%d' ) );
								$wpdb->delete( $wpdb->prefix . 'fair_audience_mailing_requests', array( 'participant_id' => $id ), array( '%d' ) );
								$wpdb->delete( $wpdb->prefix . 'fair_audience_email_consent_log', array( 'participant_id' => $id ), array( '%d' ) );
								$wpdb->delete( $wpdb->prefix . 'fair_audience_participants', array( 'id' => $id ), array( '%d' ) );
							}
						}

						return rest_ensure_response( array( 'deleted' => true ) );
					},
				),
			)
		);
	}
);
