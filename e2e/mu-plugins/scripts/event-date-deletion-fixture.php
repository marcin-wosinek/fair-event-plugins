<?php
/**
 * Seed and count records that hang off event dates, for
 * EventDatesDeletion.api.spec.js (#2794).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/event-date-deletion-fixture.php <action> <base64-json>
 *
 * Actions:
 *   configure {"ids":[1]}                   Ticket setup, schedule, settings, group rules and
 *                                           a scheduled mailing for each event date.
 *   record    {"id":1,"kind":"signup"}      One protected record: signup, ticket, transaction,
 *                                           participant or series_pass.
 *   count     {"ids":[1],"typeIds":[2]}     Rows left per table.
 *   copy      {"id":1,"date":"2037-04-01"}  Copy the event to a new first date.
 *
 * Prints a single `E2E_DELETION:{json}` line.
 *
 * @package FairEventsE2E
 */

defined( 'WPINC' ) || die;

global $wpdb;

$fair_e2e_ed_input  = json_decode( base64_decode( $args[1] ?? '' ), true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- test fixture argument.
$fair_e2e_ed_insert = static function ( $table, array $row ) use ( $wpdb ) {
	if ( ! $wpdb->insert( $wpdb->prefix . $table, $row ) ) {
		WP_CLI::error( "Could not insert into {$table}: {$wpdb->last_error}" );
	}
	return (int) $wpdb->insert_id;
};
$fair_e2e_ed_count  = static function ( $table, $column, array $ids ) use ( $wpdb ) {
	return $ids ? (int) $wpdb->get_var(
		$wpdb->prepare(
			'SELECT COUNT(*) FROM %i WHERE %i IN (' . implode( ', ', array_fill( 0, count( $ids ), '%d' ) ) . ')',
			array_merge( array( $wpdb->prefix . $table, $column ), $ids )
		)
	) : 0;
};

$fair_e2e_ed_result = array();

switch ( $args[0] ?? '' ) {
	case 'configure':
		foreach ( $fair_e2e_ed_input['ids'] as $fair_e2e_ed_id ) {
			$fair_e2e_ed_own  = array( 'event_date_id' => $fair_e2e_ed_id );
			$fair_e2e_ed_type = $fair_e2e_ed_insert( 'fair_events_ticket_types', $fair_e2e_ed_own + array( 'name' => 'Ticket' ) );
			$fair_e2e_ed_sale = $fair_e2e_ed_insert( 'fair_events_ticket_sale_periods', $fair_e2e_ed_own + array( 'name' => 'Sale' ) );
			$fair_e2e_ed_opt  = $fair_e2e_ed_insert( 'fair_events_ticket_options', $fair_e2e_ed_own + array( 'name' => 'Workshop' ) );
			$fair_e2e_ed_insert(
				'fair_events_ticket_prices',
				array(
					'ticket_type_id' => $fair_e2e_ed_type,
					'sale_period_id' => $fair_e2e_ed_sale,
				)
			);
			$fair_e2e_ed_insert(
				'fair_events_ticket_type_group_restrictions',
				array(
					'ticket_type_id' => $fair_e2e_ed_type,
					'group_id'       => 1,
				)
			);
			$fair_e2e_ed_insert(
				'fair_events_schedule_items',
				$fair_e2e_ed_own + array(
					'ticket_option_id' => $fair_e2e_ed_opt,
					'title'            => 'Workshop',
					'start_datetime'   => '2037-01-01 10:00:00',
					'end_datetime'     => '2037-01-01 11:00:00',
				)
			);
			$fair_e2e_ed_insert(
				'fair_events_event_date_settings',
				$fair_e2e_ed_own + array(
					'setting_key'   => 'e2e_deletion',
					'setting_value' => '1',
				)
			);
			$fair_e2e_ed_insert( 'fair_events_group_pricing_rules', $fair_e2e_ed_own + array( 'group_id' => 1 ) );
			$fair_e2e_ed_insert(
				'fair_events_group_permission_rules',
				$fair_e2e_ed_own + array(
					'group_id'        => 1,
					'permission_type' => 'view',
				)
			);
			$fair_e2e_ed_insert(
				'fair_audience_event_scheduled_messages',
				$fair_e2e_ed_own + array(
					'subject'           => 'E2E deletion',
					'body'              => 'Body',
					'anchor_type'       => 'event_date_start',
					'anchor_ref_id'     => $fair_e2e_ed_id,
					'recipients_filter' => '{}',
				)
			);
			$fair_e2e_ed_result['typeIds'][] = $fair_e2e_ed_type;
		}
		break;

	case 'record':
		$fair_e2e_ed_own    = array( 'event_date_id' => (int) $fair_e2e_ed_input['id'] );
		$fair_e2e_ed_kind   = $fair_e2e_ed_input['kind'];
		$fair_e2e_ed_signup = array(
			'name'  => 'Deletion',
			'email' => 'deletion-fixture@example.test',
		);
		if ( 'signup' === $fair_e2e_ed_kind ) {
			$fair_e2e_ed_insert( 'fair_events_signups', $fair_e2e_ed_own + $fair_e2e_ed_signup );
		} elseif ( 'ticket' === $fair_e2e_ed_kind ) {
			$fair_e2e_ed_insert(
				'fair_events_tickets',
				$fair_e2e_ed_own + array(
					'reference'     => bin2hex( random_bytes( 16 ) ),
					// No signup row: a ticket moved here from another date.
					'signup_id'     => 4000000000 + $fair_e2e_ed_own['event_date_id'],
					'unit_position' => 1,
				)
			);
		} elseif ( 'transaction' === $fair_e2e_ed_kind ) {
			$fair_e2e_ed_insert(
				'fair_payment_transactions',
				$fair_e2e_ed_own + array(
					'mollie_payment_id' => uniqid( 'tr_e2e_' ),
					'amount'            => '10.00',
				)
			);
		} elseif ( 'participant' === $fair_e2e_ed_kind ) {
			$fair_e2e_ed_insert(
				'fair_audience_event_participants',
				$fair_e2e_ed_own + array(
					'event_id'       => 0,
					'participant_id' => 4000000000,
					'label'          => 'signed_up',
				)
			);
		} elseif ( 'series_pass' === $fair_e2e_ed_kind ) {
			$fair_e2e_ed_type = $fair_e2e_ed_insert(
				'fair_events_ticket_types',
				$fair_e2e_ed_own + array(
					'name'             => 'Series pass',
					'recurrence_scope' => 'whole_series',
				)
			);
			$fair_e2e_ed_insert( 'fair_events_signups', $fair_e2e_ed_own + $fair_e2e_ed_signup + array( 'ticket_type_id' => $fair_e2e_ed_type ) );
		} else {
			WP_CLI::error( "Unknown kind {$fair_e2e_ed_kind}." );
		}
		$fair_e2e_ed_result['done'] = true;
		break;

	case 'count':
		$fair_e2e_ed_ids = $fair_e2e_ed_input['ids'];
		foreach ( array( 'fair_events_ticket_types', 'fair_events_ticket_sale_periods', 'fair_events_ticket_options', 'fair_events_schedule_items', 'fair_events_event_date_settings', 'fair_events_group_pricing_rules', 'fair_events_group_permission_rules', 'fair_event_date_posts', 'fair_event_date_categories' ) as $fair_e2e_ed_table ) {
			$fair_e2e_ed_result[ $fair_e2e_ed_table ] = $fair_e2e_ed_count( $fair_e2e_ed_table, 'event_date_id', $fair_e2e_ed_ids );
		}
		foreach ( array( 'fair_events_ticket_prices', 'fair_events_ticket_type_group_restrictions' ) as $fair_e2e_ed_table ) {
			$fair_e2e_ed_result[ $fair_e2e_ed_table ] = $fair_e2e_ed_count( $fair_e2e_ed_table, 'ticket_type_id', $fair_e2e_ed_input['typeIds'] );
		}
		$fair_e2e_ed_result['fair_events_deleted_series_dates'] = $fair_e2e_ed_count( 'fair_events_deleted_series_dates', 'master_id', $fair_e2e_ed_ids );
		$fair_e2e_ed_result['scheduled_mailings']               = (int) $wpdb->get_var(
			$wpdb->prepare(
				"SELECT COUNT(*) FROM %i WHERE status = 'scheduled' AND event_date_id IN (" . implode( ', ', array_fill( 0, count( $fair_e2e_ed_ids ), '%d' ) ) . ')',
				array_merge( array( $wpdb->prefix . 'fair_audience_event_scheduled_messages' ), $fair_e2e_ed_ids )
			)
		);
		break;

	case 'copy':
		$fair_e2e_ed_copier = new \FairEvents\Services\EventCopyService();
		$fair_e2e_ed_source = $fair_e2e_ed_copier->resolve_source( (int) $fair_e2e_ed_input['id'], false );
		$fair_e2e_ed_copy   = $fair_e2e_ed_copier->copy(
			$fair_e2e_ed_source,
			'E2E deletion copy',
			array_merge(
				$fair_e2e_ed_source['master']->get_timing(),
				array(
					'start_date' => $fair_e2e_ed_input['date'],
					'end_date'   => $fair_e2e_ed_input['date'],
				)
			)
		);
		if ( is_wp_error( $fair_e2e_ed_copy ) ) {
			WP_CLI::error( $fair_e2e_ed_copy->get_error_message() );
		}
		$fair_e2e_ed_result = $fair_e2e_ed_copy;
		break;

	default:
		WP_CLI::error( 'Usage: event-date-deletion-fixture.php <configure|record|count|copy> <base64-json>' );
}

echo 'E2E_DELETION:' . wp_json_encode( $fair_e2e_ed_result ) . "\n";
