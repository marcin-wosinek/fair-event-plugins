<?php
/**
 * Seed, read and drive the cleanup of deleted participants (#2943).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/participant-cleanup.php <action> [json]
 *
 * `seed` creates records of every plugin naming one participant, through the
 * owners' own writers. `state` reads them from the tables, so it works with
 * any plugin inactive. `relink` runs every automatic writer that could name
 * someone again, twice. `consent` counts consent log rows. `cron` is the scheduled run. `raw` puts link columns in a
 * state older versions left. `repair` runs the owners' repair, optionally
 * against a missing or empty participants table. `interrupt` leaves the queue
 * as a request that stopped half-way does, or with released work. `rename` hides or restores a
 * table. `remove` deletes seeded records.
 *
 * Prints a single `E2E_PARTICIPANT_CLEANUP:{json}` line.
 *
 * @package FairEventsE2E
 */

defined( 'ABSPATH' ) || exit;

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- one-off fixture script for the spec.
// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- fixed column names.

global $wpdb;

$fair_e2e_action = $args[0] ?? '';
$fair_e2e_in     = json_decode( $args[1] ?? '{}', true );
$fair_e2e_out    = array( 'done' => true );
$fair_e2e_tables = array(
	'signups'      => 'fair_events_signups',
	'tickets'      => 'fair_events_tickets',
	'transfers'    => 'fair_events_ticket_transfers',
	'submissions'  => 'fair_audience_questionnaire_submissions',
	'answers'      => 'fair_audience_questionnaire_answers',
	'transactions' => 'fair_payment_transactions',
	'entries'      => 'fair_payment_financial_entries',
);

switch ( $fair_e2e_action ) {
	case 'seed':
		$fair_e2e_person = (int) $fair_e2e_in['participant_id'];
		$fair_e2e_other  = (int) $fair_e2e_in['other_id'];
		$fair_e2e_date   = (int) $fair_e2e_in['event_date_id'];
		$fair_e2e_signup = static function ( $participant_id, $email, $quantity ) use ( $fair_e2e_date ) {
			return \FairEvents\Models\EventSignup::save(
				array(
					'event_date_id'  => $fair_e2e_date,
					'name'           => 'Synthetic',
					'surname'        => 'Buyer',
					'email'          => $email,
					'quantity'       => $quantity,
					'amount'         => 12.5,
					'participant_id' => $participant_id,
				)
			);
		};

		// The person buys two tickets and gives one away; someone sharing
		// their email address gives them another.
		$fair_e2e_own   = $fair_e2e_signup( $fair_e2e_person, $fair_e2e_in['email'], 2 );
		$fair_e2e_given = $fair_e2e_signup( $fair_e2e_other, $fair_e2e_in['email'], 1 );
		$fair_e2e_units = \FairEvents\Models\EventTicket::get_by_signup_id( $fair_e2e_own );
		$fair_e2e_gifts = \FairEvents\Models\EventTicket::get_by_signup_id( $fair_e2e_given );
		$fair_e2e_moves = array();
		foreach ( array(
			array( $fair_e2e_units[1]->id, $fair_e2e_person, $fair_e2e_other ),
			array( $fair_e2e_gifts[0]->id, $fair_e2e_other, $fair_e2e_person ),
		) as list( $fair_e2e_ticket, $fair_e2e_from, $fair_e2e_to ) ) {
			\FairEvents\Models\EventTicket::set_holder( (int) $fair_e2e_ticket, $fair_e2e_to );
			$fair_e2e_moves[] = \FairEvents\Models\EventTicketTransfer::create( (int) $fair_e2e_ticket, $fair_e2e_from, $fair_e2e_to, 0 );
		}

		$fair_e2e_form    = new \FairForm\Services\QuestionnaireService();
		$fair_e2e_answers = array(
			array(
				'question_key'  => 'phone',
				'question_text' => 'Phone',
				'question_type' => 'short_text',
				'answer_value'  => 'Synthetic answer',
				'display_order' => 0,
			),
		);

		$fair_e2e_transactions = array();
		foreach ( array( $fair_e2e_person, $fair_e2e_other ) as $fair_e2e_payer ) {
			$fair_e2e_transactions[] = (int) \FairPaymentsConnector\Models\Transaction::create(
				array(
					'participant_id' => $fair_e2e_payer,
					'amount'         => 25,
					'status'         => 'pending_payment',
					'metadata'       => array(
						'source'         => 'e2e',
						'participant_id' => $fair_e2e_payer,
						'email'          => $fair_e2e_in['email'],
						'signup_id'      => $fair_e2e_own,
					),
				)
			);
		}

		$fair_e2e_entries = array();
		foreach ( array( $fair_e2e_person, $fair_e2e_other ) as $fair_e2e_payer ) {
			$fair_e2e_entries[] = (int) \FairFinance\Models\FinancialEntry::write_transfer( 33.25, '2035-01-01', null, null, array( 'participant_id' => $fair_e2e_payer ) );
		}

		$fair_e2e_out = array(
			'signups'      => array( $fair_e2e_own, $fair_e2e_given ),
			'tickets'      => array( (int) $fair_e2e_units[0]->id, (int) $fair_e2e_units[1]->id, (int) $fair_e2e_gifts[0]->id ),
			'transfers'    => $fair_e2e_moves,
			'submissions'  => array(
				$fair_e2e_form->save_answers( $fair_e2e_person, $fair_e2e_answers, $fair_e2e_date, 0, 'E2E cleanup' ),
				$fair_e2e_form->save_answers( $fair_e2e_other, $fair_e2e_answers, $fair_e2e_date, 0, 'E2E cleanup' ),
			),
			'transactions' => $fair_e2e_transactions,
			'entries'      => $fair_e2e_entries,
		);
		break;

	case 'state':
		$fair_e2e_out = array();
		foreach ( $fair_e2e_in as $fair_e2e_kind => $fair_e2e_ids ) {
			$fair_e2e_out[ $fair_e2e_kind ] = array_map(
				static function ( $id ) use ( $wpdb, $fair_e2e_tables, $fair_e2e_kind ) {
					$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', $wpdb->prefix . $fair_e2e_tables[ $fair_e2e_kind ], $id ), ARRAY_A );
					if ( $row && 'submissions' === $fair_e2e_kind ) {
						$row['answers'] = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE submission_id = %d', $wpdb->prefix . $fair_e2e_tables['answers'], $id ) );
					}
					if ( $row && 'transactions' === $fair_e2e_kind ) {
						$row['metadata'] = json_decode( $row['metadata'], true );
					}
					// Columns that change with every write say nothing here.
					unset( $row['updated_at'] );
					return $row;
				},
				$fair_e2e_ids
			);
		}
		$fair_e2e_out['queue'] = $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM %i ORDER BY id', $wpdb->prefix . 'fair_audience_participant_cleanup' ), ARRAY_A );
		break;

	case 'relink':
		$fair_e2e_person = (int) $fair_e2e_in['participant_id'];
		for ( $fair_e2e_run = 0; $fair_e2e_run < 2; $fair_e2e_run++ ) {
			foreach ( $fair_e2e_in['signups'] as $fair_e2e_id ) {
				// Only empty links: a registration is linked once.
				if ( \FairEvents\Models\EventSignup::get_by_id( $fair_e2e_id )->participant_id ) {
					continue;
				}
				\FairEvents\Models\EventSignup::update_participant( $fair_e2e_id, $fair_e2e_person );
				\FairEvents\Models\EventTicket::link_purchaser( $fair_e2e_id, $fair_e2e_person );
			}
			\FairEvents\Models\EventTicket::sync_participants_from_signups();
			foreach ( $fair_e2e_in['transactions'] as $fair_e2e_id ) {
				\FairPaymentsConnector\Models\Transaction::link_participant( $fair_e2e_id, $fair_e2e_person );
				do_action( 'fair_events_signup_transaction_created', $fair_e2e_id, $fair_e2e_in['signups'] );
			}
			do_action( 'fair_payment_backfill_participant_ids' );
			do_action( 'fair_events_backfill_signup_participant_ids' );
			\FairAudience\Hooks\PaymentHooks::cleanup_expired_signups();
			\FairAudience\Services\ParticipantCleanup::run_scheduled();
		}
		break;

	case 'consent':
		$fair_e2e_out = array(
			'consent_log' => (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i WHERE participant_id = %d', $wpdb->prefix . 'fair_audience_email_consent_log', (int) $fair_e2e_in['participant_id'] ) ),
		);
		break;

	case 'cron':
		\FairAudience\Services\ParticipantCleanup::run_scheduled();
		break;

	case 'raw':
		foreach ( $fair_e2e_in as $fair_e2e_change ) {
			$wpdb->query(
				$wpdb->prepare(
					'UPDATE %i SET %i = NULLIF(%d, 0), %i = %s WHERE id = %d',
					$wpdb->prefix . $fair_e2e_tables[ $fair_e2e_change['kind'] ],
					$fair_e2e_change['column'] ?? 'participant_id',
					$fair_e2e_change['participant_id'],
					$fair_e2e_change['state_column'] ?? 'participant_link_state',
					$fair_e2e_change['state'] ?? 'unknown',
					$fair_e2e_change['id']
				)
			);
		}
		break;

	case 'repair':
		$fair_e2e_source = $wpdb->prefix . 'fair_audience_participants';
		if ( 'missing' === ( $fair_e2e_in['participants'] ?? '' ) ) {
			$fair_e2e_source = $wpdb->prefix . 'fair_e2e_no_such_table';
		} elseif ( 'empty' === ( $fair_e2e_in['participants'] ?? '' ) ) {
			$fair_e2e_source = $wpdb->prefix . 'fair_e2e_empty_participants';
			$wpdb->query( $wpdb->prepare( 'CREATE TABLE IF NOT EXISTS %i LIKE %i', $fair_e2e_source, $wpdb->prefix . 'fair_audience_participants' ) );
		}

		$fair_e2e_owner = $fair_e2e_in['owner'] ?? 'fair-events';
		if ( ! empty( $fair_e2e_in['restart'] ) ) {
			\FairEventsShared\Participants\LinkRepair::restart( $fair_e2e_owner );
		}
		$fair_e2e_context = array(
			'participants_table' => $fair_e2e_source,
			'epoch'              => 'e2e',
			'pending'            => array( $fair_e2e_owner => $fair_e2e_in['pending'] ?? array() ),
		);
		$fair_e2e_results = array();
		for ( $fair_e2e_i = 0; $fair_e2e_i < (int) ( $fair_e2e_in['runs'] ?? 1 ); $fair_e2e_i++ ) {
			$fair_e2e_results[] = \FairEventsShared\Participants\LinkRepair::run( $fair_e2e_owner, $fair_e2e_context, (int) ( $fair_e2e_in['limit'] ?? 200 ) );
		}
		$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $wpdb->prefix . 'fair_e2e_empty_participants' ) );
		$fair_e2e_out = array( 'results' => array_values( array_unique( $fair_e2e_results ) ) );
		break;

	case 'interrupt':
		( new \FairAudience\Database\ParticipantCleanupRepository() )->prepare( (int) $fair_e2e_in['participant_id'], $fair_e2e_in['action'], array( 'fair-events' ) );
		if ( ! empty( $fair_e2e_in['released'] ) ) {
			( new \FairAudience\Database\ParticipantCleanupRepository() )->release( (int) $fair_e2e_in['participant_id'], $fair_e2e_in['action'] );
		}
		if ( ! empty( $fair_e2e_in['delete_profile'] ) ) {
			$wpdb->delete( $wpdb->prefix . 'fair_audience_participants', array( 'id' => (int) $fair_e2e_in['participant_id'] ) );
		}
		break;

	case 'rename':
		$wpdb->query( $wpdb->prepare( 'RENAME TABLE %i TO %i', $wpdb->prefix . $fair_e2e_in['from'], $wpdb->prefix . $fair_e2e_in['to'] ) );
		break;

	case 'remove':
		foreach ( $fair_e2e_in as $fair_e2e_kind => $fair_e2e_ids ) {
			foreach ( $fair_e2e_ids as $fair_e2e_id ) {
				$wpdb->delete( $wpdb->prefix . $fair_e2e_tables[ $fair_e2e_kind ], array( 'id' => $fair_e2e_id ) );
				if ( 'submissions' === $fair_e2e_kind ) {
					$wpdb->delete( $wpdb->prefix . $fair_e2e_tables['answers'], array( 'submission_id' => $fair_e2e_id ) );
				}
			}
		}
		break;

	default:
		WP_CLI::error( 'Usage: participant-cleanup.php <action> [json]' );
}

echo 'E2E_PARTICIPANT_CLEANUP:' . wp_json_encode( $fair_e2e_out ) . "\n";
