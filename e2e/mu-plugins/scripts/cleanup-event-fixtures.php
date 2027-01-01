<?php
/**
 * Delete the events, event dates and participants a spec created, with
 * everything that hangs off them, and report what is left.
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/cleanup-event-fixtures.php <base64-json>
 *
 * The argument is base64-encoded JSON, so it passes through the shell
 * unchanged:
 *   - postIds:           posts of any type (events, pages, patterns). The
 *                        event dates linked to them are included.
 *   - eventDateIds:      event dates. Generated occurrences are included.
 *   - participantEmails: participant addresses, exact or with `%` wildcards
 *                        (`%-1700000000@example.test`). Only participants
 *                        matching one are deleted, so a signup that reused an
 *                        existing participant leaves that participant alone.
 *   - terms:             `{ "<taxonomy>": [ termIds ] }`.
 *
 * The get-tickets checkout counters of the deleted signups' and
 * participants' addresses are cleared too.
 *
 * The REST routes the specs use delete a signup without its tickets,
 * participant or transaction, and an event date without its ticket types,
 * so this works on the tables directly, children first. Every id list may
 * be partial (a setup that failed half-way) or already deleted: the script
 * is idempotent.
 *
 * Prints a single `E2E_FIXTURE_CLEANUP:{json}` line with the deleted row
 * counts per table and the rows that `remaining` after the cleanup, which
 * the caller expects to be empty.
 *
 * @package FairEventsE2E
 */

// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- one-off teardown script; placeholders are generated lists of %d/%s.

global $wpdb;

$fair_e2e_input = isset( $args[0] ) ? json_decode( base64_decode( $args[0], true ), true ) : null; // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- shell-safe transport of a JSON argument.
if ( ! is_array( $fair_e2e_input ) ) {
	WP_CLI::error( 'Usage: cleanup-event-fixtures.php <base64-json>' );
}

$fair_e2e_ids = static function ( $values ) {
	return array_values( array_unique( array_filter( array_map( 'intval', (array) $values ) ) ) );
};

$fair_e2e_post_ids = $fair_e2e_ids( $fair_e2e_input['postIds'] ?? array() );
$fair_e2e_date_ids = $fair_e2e_ids( $fair_e2e_input['eventDateIds'] ?? array() );
$fair_e2e_terms    = array_map( $fair_e2e_ids, (array) ( $fair_e2e_input['terms'] ?? array() ) );
$fair_e2e_emails   = array_values( array_filter( array_map( 'strval', (array) ( $fair_e2e_input['participantEmails'] ?? array() ) ) ) );

/**
 * Whether a table with the given column exists (inactive plugins keep their
 * tables, but a table may be missing on an older schema).
 *
 * @param string $table  Table name without prefix.
 * @param string $column Column name.
 * @return bool
 */
$fair_e2e_has_column = static function ( $table, $column ) use ( $wpdb ) {
	static $columns = array();
	if ( ! isset( $columns[ $table ] ) ) {
		$full = $wpdb->prefix . $table;
		if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $full ) ) ) !== $full ) {
			$columns[ $table ] = array();
		} else {
			$columns[ $table ] = $wpdb->get_col( $wpdb->prepare( 'SHOW COLUMNS FROM %i', $full ) );
		}
	}
	return in_array( $column, $columns[ $table ], true );
};

/**
 * Ids of `$select` in a table whose `$column` is one of `$ids`.
 *
 * @param string $table  Table name without prefix.
 * @param string $column Column to match.
 * @param int[]  $ids    Values.
 * @param string $select Column to return.
 * @return int[]
 */
$fair_e2e_select = static function ( $table, $column, $ids, $select = 'id' ) use ( $wpdb, $fair_e2e_has_column, $fair_e2e_ids ) {
	if ( ! $ids || ! $fair_e2e_has_column( $table, $column ) || ! $fair_e2e_has_column( $table, $select ) ) {
		return array();
	}
	$placeholders = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );
	return $fair_e2e_ids(
		$wpdb->get_col(
			$wpdb->prepare(
				"SELECT %i FROM %i WHERE %i IN ({$placeholders})",
				array_merge( array( $select, $wpdb->prefix . $table, $column ), $ids )
			)
		)
	);
};

$fair_e2e_deleted = array();

/**
 * Delete the rows of a table whose `$column` is one of `$ids`.
 *
 * @param string $table  Table name without prefix.
 * @param string $column Column to match.
 * @param int[]  $ids    Values.
 */
$fair_e2e_delete = static function ( $table, $column, $ids ) use ( $wpdb, $fair_e2e_has_column, &$fair_e2e_deleted ) {
	if ( ! $ids || ! $fair_e2e_has_column( $table, $column ) ) {
		return;
	}
	$placeholders = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );
	$count        = (int) $wpdb->query(
		$wpdb->prepare(
			"DELETE FROM %i WHERE %i IN ({$placeholders})",
			array_merge( array( $wpdb->prefix . $table, $column ), $ids )
		)
	);
	if ( $count ) {
		$fair_e2e_deleted[ $table ] = ( $fair_e2e_deleted[ $table ] ?? 0 ) + $count;
	}
};

// Event dates: the given ones, those linked to the posts, and every
// occurrence generated from any of them.
$fair_e2e_date_ids = $fair_e2e_ids(
	array_merge( $fair_e2e_date_ids, $fair_e2e_select( 'fair_event_dates', 'event_id', $fair_e2e_post_ids ) )
);
$fair_e2e_date_ids = $fair_e2e_ids(
	array_merge( $fair_e2e_date_ids, $fair_e2e_select( 'fair_event_dates', 'master_id', $fair_e2e_date_ids ) )
);

// Participants, by the addresses the spec used.
$fair_e2e_participant_ids = array();
foreach ( $fair_e2e_emails as $fair_e2e_email ) {
	$fair_e2e_participant_ids = array_merge(
		$fair_e2e_participant_ids,
		$wpdb->get_col(
			$wpdb->prepare(
				'SELECT id FROM %i WHERE email LIKE %s',
				$wpdb->prefix . 'fair_audience_participants',
				$fair_e2e_email
			)
		)
	);
}
$fair_e2e_participant_ids = $fair_e2e_ids( $fair_e2e_participant_ids );

$fair_e2e_signup_ids      = $fair_e2e_select( 'fair_events_signups', 'event_date_id', $fair_e2e_date_ids );
$fair_e2e_ticket_ids      = $fair_e2e_ids(
	array_merge(
		$fair_e2e_select( 'fair_events_tickets', 'event_date_id', $fair_e2e_date_ids ),
		$fair_e2e_select( 'fair_events_tickets', 'signup_id', $fair_e2e_signup_ids )
	)
);
$fair_e2e_type_ids        = $fair_e2e_select( 'fair_events_ticket_types', 'event_date_id', $fair_e2e_date_ids );
$fair_e2e_option_ids      = $fair_e2e_select( 'fair_events_ticket_options', 'event_date_id', $fair_e2e_date_ids );
$fair_e2e_attendance_ids  = $fair_e2e_ids(
	array_merge(
		$fair_e2e_select( 'fair_audience_event_participants', 'event_date_id', $fair_e2e_date_ids ),
		$fair_e2e_select( 'fair_audience_event_participants', 'participant_id', $fair_e2e_participant_ids )
	)
);
$fair_e2e_transaction_ids = $fair_e2e_ids(
	array_merge(
		$fair_e2e_select( 'fair_payment_transactions', 'event_date_id', $fair_e2e_date_ids ),
		$fair_e2e_select( 'fair_events_signups', 'event_date_id', $fair_e2e_date_ids, 'transaction_id' ),
		$fair_e2e_select( 'fair_payment_transactions', 'participant_id', $fair_e2e_participant_ids )
	)
);

// Checkout counters (GetTicketsController's per-email rate limit) of the
// buyers about to be deleted, so they don't outlive the fixtures.
$fair_e2e_buyer_emails = array();
if ( $fair_e2e_has_column( 'fair_events_signups', 'email' ) && $fair_e2e_signup_ids ) {
	$fair_e2e_buyer_emails = $wpdb->get_col(
		$wpdb->prepare(
			'SELECT email FROM %i WHERE id IN (' . implode( ', ', array_fill( 0, count( $fair_e2e_signup_ids ), '%d' ) ) . ')',
			array_merge( array( $wpdb->prefix . 'fair_events_signups' ), $fair_e2e_signup_ids )
		)
	);
}
if ( $fair_e2e_participant_ids ) {
	$fair_e2e_buyer_emails = array_merge(
		$fair_e2e_buyer_emails,
		$wpdb->get_col(
			$wpdb->prepare(
				'SELECT email FROM %i WHERE id IN (' . implode( ', ', array_fill( 0, count( $fair_e2e_participant_ids ), '%d' ) ) . ')',
				array_merge( array( $wpdb->prefix . 'fair_audience_participants' ), $fair_e2e_participant_ids )
			)
		)
	);
}
foreach ( array_unique( array_filter( array_map( 'strval', $fair_e2e_buyer_emails ) ) ) as $fair_e2e_buyer_email ) {
	if ( delete_transient( 'fair_events_get_tickets_checkout_email_' . md5( strtolower( $fair_e2e_buyer_email ) ) ) ) {
		$fair_e2e_deleted['checkout_counters'] = ( $fair_e2e_deleted['checkout_counters'] ?? 0 ) + 1;
	}
}

// Tickets and what refers to them.
foreach ( array( 'fair_events_ticket_activities', 'fair_events_ticket_transfers', 'fair_events_ticket_refunds', 'fair_events_capacity_overrides', 'fair_events_ticket_moves', 'fair_events_ticket_creations', 'fair_events_ticket_assignments', 'fair_events_ticket_activity_changes', 'fair_audience_event_participant_options' ) as $fair_e2e_table ) {
	$fair_e2e_delete( $fair_e2e_table, 'ticket_id', $fair_e2e_ticket_ids );
}

// Attendance rows and what refers to them.
$fair_e2e_delete( 'fair_audience_event_participant_options', 'event_participant_id', $fair_e2e_attendance_ids );
$fair_e2e_delete( 'fair_audience_event_participant_transactions', 'event_participant_id', $fair_e2e_attendance_ids );
$fair_e2e_delete( 'fair_audience_event_participants', 'id', $fair_e2e_attendance_ids );

// Signups and what refers to them.
foreach ( array( 'fair_events_signup_payment_links', 'fair_events_thank_you_deliveries', 'fair_events_capacity_overrides', 'fair_events_ticket_refunds', 'fair_events_registration_removals' ) as $fair_e2e_table ) {
	$fair_e2e_delete( $fair_e2e_table, 'signup_id', $fair_e2e_signup_ids );
}
$fair_e2e_delete( 'fair_events_tickets', 'id', $fair_e2e_ticket_ids );
$fair_e2e_delete( 'fair_events_signups', 'id', $fair_e2e_signup_ids );

// Transactions and what refers to them.
foreach ( array( 'fair_payment_line_items', 'fair_payment_log', 'fair_payment_entry_transactions', 'fair_events_payment_history_audit', 'fair_audience_event_participant_transactions' ) as $fair_e2e_table ) {
	$fair_e2e_delete( $fair_e2e_table, 'transaction_id', $fair_e2e_transaction_ids );
}
$fair_e2e_delete( 'fair_payment_transactions', 'id', $fair_e2e_transaction_ids );

// Ticket configuration.
$fair_e2e_delete( 'fair_events_ticket_option_prices', 'ticket_option_id', $fair_e2e_option_ids );
$fair_e2e_delete( 'fair_events_capacity_overrides', 'ticket_option_id', $fair_e2e_option_ids );
$fair_e2e_delete( 'fair_events_schedule_items', 'ticket_option_id', $fair_e2e_option_ids );
$fair_e2e_delete( 'fair_events_ticket_prices', 'ticket_type_id', $fair_e2e_type_ids );
$fair_e2e_delete( 'fair_events_ticket_type_group_restrictions', 'ticket_type_id', $fair_e2e_type_ids );

// Everything else keyed by the event dates, then the dates themselves.
$fair_e2e_date_tables = array(
	'fair_events_ticket_options',
	'fair_events_ticket_types',
	'fair_events_ticket_sale_periods',
	'fair_events_event_date_settings',
	'fair_events_schedule_items',
	'fair_events_thank_you_deliveries',
	'fair_events_checkout_rejections',
	'fair_events_group_permission_rules',
	'fair_events_group_pricing_rules',
	'fair_events_payment_history_findings',
	'fair_events_payment_history_comparisons',
	'fair_audience_event_scheduled_messages',
	'fair_audience_custom_mail_messages',
	'fair_audience_email_consent_log',
	'fair_payment_financial_entries',
	'fair_event_date_categories',
	'fair_event_date_posts',
	'fair_event_dates',
);
foreach ( $fair_e2e_date_tables as $fair_e2e_table ) {
	$fair_e2e_delete( $fair_e2e_table, 'fair_event_dates' === $fair_e2e_table ? 'id' : 'event_date_id', $fair_e2e_date_ids );
}

$fair_e2e_delete( 'fair_events_deleted_series_dates', 'master_id', $fair_e2e_date_ids );

// Participants and their own records.
foreach ( array( 'fair_audience_email_confirmation_tokens', 'fair_audience_mailing_requests', 'fair_audience_email_consent_log', 'fair_audience_group_participants', 'fair_audience_participant_categories', 'fair_audience_participant_feeds', 'fair_audience_poll_responses', 'fair_audience_poll_access_keys', 'fair_audience_import_resolutions' ) as $fair_e2e_table ) {
	$fair_e2e_delete( $fair_e2e_table, 'participant_id', $fair_e2e_participant_ids );
}
$fair_e2e_delete( 'fair_audience_participants', 'id', $fair_e2e_participant_ids );

foreach ( $fair_e2e_post_ids as $fair_e2e_post_id ) {
	if ( get_post( $fair_e2e_post_id ) && wp_delete_post( $fair_e2e_post_id, true ) ) {
		$fair_e2e_deleted['posts'] = ( $fair_e2e_deleted['posts'] ?? 0 ) + 1;
	}
}

foreach ( $fair_e2e_terms as $fair_e2e_taxonomy => $fair_e2e_term_ids ) {
	foreach ( $fair_e2e_term_ids as $fair_e2e_term_id ) {
		if ( get_term( $fair_e2e_term_id, $fair_e2e_taxonomy ) instanceof WP_Term && true === wp_delete_term( $fair_e2e_term_id, $fair_e2e_taxonomy ) ) {
			$fair_e2e_deleted['terms'] = ( $fair_e2e_deleted['terms'] ?? 0 ) + 1;
		}
	}
}

$fair_e2e_remaining_terms = 0;
foreach ( $fair_e2e_terms as $fair_e2e_taxonomy => $fair_e2e_term_ids ) {
	foreach ( $fair_e2e_term_ids as $fair_e2e_term_id ) {
		if ( get_term( $fair_e2e_term_id, $fair_e2e_taxonomy ) instanceof WP_Term ) {
			++$fair_e2e_remaining_terms;
		}
	}
}

// Read back what should be gone.
$fair_e2e_remaining = array_filter(
	array(
		'posts'              => count( array_filter( array_map( 'get_post', $fair_e2e_post_ids ) ) ),
		'event_dates'        => count( $fair_e2e_select( 'fair_event_dates', 'id', $fair_e2e_date_ids ) ),
		'ticket_types'       => count( $fair_e2e_select( 'fair_events_ticket_types', 'event_date_id', $fair_e2e_date_ids ) ),
		'ticket_options'     => count( $fair_e2e_select( 'fair_events_ticket_options', 'event_date_id', $fair_e2e_date_ids ) ),
		'signups'            => count( $fair_e2e_select( 'fair_events_signups', 'event_date_id', $fair_e2e_date_ids ) ),
		'tickets'            => count( $fair_e2e_select( 'fair_events_tickets', 'id', $fair_e2e_ticket_ids ) ),
		'event_participants' => count( $fair_e2e_select( 'fair_audience_event_participants', 'event_date_id', $fair_e2e_date_ids ) ),
		'transactions'       => count( $fair_e2e_select( 'fair_payment_transactions', 'id', $fair_e2e_transaction_ids ) ),
		'participants'       => count( $fair_e2e_select( 'fair_audience_participants', 'id', $fair_e2e_participant_ids ) ),
		'terms'              => $fair_e2e_remaining_terms,
	)
);
// phpcs:enable

echo 'E2E_FIXTURE_CLEANUP:' . wp_json_encode(
	array(
		'eventDateIds'   => $fair_e2e_date_ids,
		'participantIds' => $fair_e2e_participant_ids,
		'deleted'        => (object) $fair_e2e_deleted,
		'remaining'      => (object) $fair_e2e_remaining,
	)
) . "\n";
