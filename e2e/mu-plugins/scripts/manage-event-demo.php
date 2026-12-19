<?php
/**
 * Prepare, seed and remove the synthetic Manage Event screenshot demo
 * (#2043, #2816).
 *
 * Run via WP-CLI against the wp-env tests instance:
 *   wp eval-file wp-content/mu-plugins/scripts/manage-event-demo.php <action>
 *
 * Actions, in the order of a run:
 *   begin <login>             Recover an interrupted run, store the original
 *                             settings and switch to the run's settings.
 *   seed <login>              Create the demo. Needs `begin` in an earlier
 *                             call: features install their tables on load.
 *   optional-features on|off  Switch Marketing and the optional Overview
 *                             sections during a run.
 *   finish                    Remove the demo and restore the settings. Does
 *                             nothing when no run was started.
 *
 * `seed` first checks that the test-only protections are in place (captured
 * mail, the Mollie HTTP double, the external HTTP guard), then removes any
 * earlier demo and creates one standalone event with everything the twelve
 * Manage Event tabs show: an organizer, a team and photos, ticket prices
 * over two sale periods, add-ons, workshops on a schedule, marketing
 * deliverables, participants with signups and tickets, a group with rules,
 * scheduled mailings, live payments and finance entries.
 *
 * Every row is synthetic. Dates are fixed offsets from the day of the run
 * (the event starts in 12 days, sales cover the weeks before), because
 * Statistics charts the 30 days before the event by default; runs
 * on the same day reproduce the same screens. The demo is found again by the
 * `_fair_e2e_manage_event_demo` post meta and the reserved participant
 * domain, so a rerun or an interrupted run never leaves duplicates behind.
 * See lib/manage-event-demo-state.php for the settings.
 *
 * Prints one `E2E_MANAGE_EVENT_DEMO:{json}` line.
 *
 * @package FairEventsE2E
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- Test fixture writes and removes exact rows.
 */

defined( 'ABSPATH' ) || exit;

require_once WPMU_PLUGIN_DIR . '/lib/event-factory.php';
require_once WPMU_PLUGIN_DIR . '/lib/manage-event-demo-state.php';

use FairEvents\Models\EventDates;
use FairEvents\Models\ScheduleItem;
use FairEvents\Models\SignupPaymentLink;
use FairEvents\Models\TicketSalePeriod;
use FairEvents\Services\EventBudget;
use FairEvents\Services\PaymentLinks;
use FairEventsExperimental\EventImages\EventImages;
use FairEventsExperimental\Models\MarketingWorkflowRepository;
use FairEventsExperimental\Models\OrganizerRepository;
use FairEventsExperimental\Models\TeamMemberRepository;
use FairEventsExperimental\Services\EventOrganizer;
use FairEventsExperimental\Services\MarketingWorkflow\Deliverables;
use FairEventsExperimental\Services\MarketingWorkflow\EventDateOwner;

const FAIR_E2E_DEMO_META      = '_fair_e2e_manage_event_demo';
const FAIR_E2E_DEMO_DATE_META = '_fair_e2e_manage_event_demo_dates';
const FAIR_E2E_DEMO_DOMAIN    = 'manage-event-demo.example.test';
const FAIR_E2E_DEMO_TITLE     = 'Summer Swing Weekend';
const FAIR_E2E_DEMO_GROUP     = 'Demo: Volunteers';
const FAIR_E2E_DEMO_VENUE     = 'Demo: Riverside Dance Hall';
const FAIR_E2E_DEMO_BUDGET    = 'Demo: Summer Swing Weekend';
const FAIR_E2E_DEMO_PAYMENTS  = 'tr_demo_manage_event_';
const FAIR_E2E_DEMO_ORGANIZER = 'Demo: Swing Society';
const FAIR_E2E_DEMO_UPLOADS   = 'fair-e2e-manage-event-demo';

/**
 * Stop unless the test-only support layer captures mail, doubles Mollie and
 * blocks other outgoing HTTP, so seeding can never reach a real person or
 * service.
 *
 * @return array<string,bool> The protections that were checked.
 */
function fair_e2e_demo_verify_protections() {
	$protections = array(
		'mailCaptured'         => has_filter( 'pre_wp_mail' ) !== false,
		'mollieDoubled'        => class_exists( 'Mollie\Api\Http\Adapter\CurlMollieHttpAdapter', false )
			&& ( new ReflectionClass( 'Mollie\Api\Http\Adapter\CurlMollieHttpAdapter' ) )->getFileName() === WPMU_PLUGIN_DIR . '/lib/mollie-http-double.php',
		'externalHttpBlocked'  => function_exists( 'fair_e2e_external_http_blocked' ) && fair_e2e_external_http_blocked(),
		'paymentModeTest'      => 'test' === get_option( 'fair_payment_mode' ),
		'notProductionSiteUrl' => in_array( wp_parse_url( home_url(), PHP_URL_HOST ), array( 'localhost', '127.0.0.1' ), true ),
	);

	$missing = array_keys( array_filter( $protections, static fn( $ok ) => ! $ok ) );
	if ( $missing ) {
		WP_CLI::error( 'Refusing to seed the Manage Event demo; missing protections: ' . implode( ', ', $missing ) );
	}

	return $protections;
}

/**
 * A site-local datetime a number of days from today.
 *
 * @param int    $days Days from today (negative: in the past).
 * @param string $time Time, 'H:i'.
 * @return string 'Y-m-d H:i:s'.
 */
function fair_e2e_demo_at( $days, $time ) {
	$day = new DateTimeImmutable( 'today', wp_timezone() );
	return $day->modify( sprintf( '%+d days', $days ) )->format( 'Y-m-d' ) . ' ' . $time . ':00';
}

/**
 * Ids a query found. A failed query is not an empty result: the cleanup would
 * take it for "nothing to remove".
 *
 * @param array $ids Result of the query that just ran.
 * @return int[]
 * @throws RuntimeException When that query failed.
 */
function fair_e2e_demo_found( array $ids ) {
	global $wpdb;

	if ( '' !== $wpdb->last_error ) {
		throw new RuntimeException( 'Looking up the demo rows failed: ' . esc_html( $wpdb->last_error ) );
	}

	return array_map( 'intval', $ids );
}

/**
 * Delete rows whose column is in a list of ids.
 *
 * @param string $table  Table name without prefix.
 * @param string $column Column to match.
 * @param int[]  $ids    Ids.
 * @return int Deleted rows.
 * @throws RuntimeException When the rows could not be deleted.
 */
function fair_e2e_demo_delete_in( $table, $column, array $ids ) {
	global $wpdb;

	$ids = array_values( array_filter( array_map( 'intval', $ids ) ) );
	if ( ! $ids ) {
		return 0;
	}
	$placeholders = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );

	// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- $placeholders is a generated %d list.
	$deleted = $wpdb->query( $wpdb->prepare( "DELETE FROM %i WHERE %i IN ( $placeholders )", array_merge( array( $wpdb->prefix . $table, $column ), $ids ) ) );
	if ( false === $deleted ) {
		throw new RuntimeException( 'Deleting the demo rows of ' . esc_html( $table ) . ' failed.' );
	}

	return (int) $deleted;
}

/**
 * Select one column of the rows whose column is in a list of ids.
 *
 * @param string $select Column to return.
 * @param string $table  Table name without prefix.
 * @param string $column Column to match.
 * @param int[]  $ids    Ids.
 * @return int[]
 */
function fair_e2e_demo_ids_in( $select, $table, $column, array $ids ) {
	global $wpdb;

	$ids = array_values( array_filter( array_map( 'intval', $ids ) ) );
	if ( ! $ids ) {
		return array();
	}
	$placeholders = implode( ', ', array_fill( 0, count( $ids ), '%d' ) );

	// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- $placeholders is a generated %d list.
	return fair_e2e_demo_found( $wpdb->get_col( $wpdb->prepare( "SELECT %i FROM %i WHERE %i IN ( $placeholders )", array_merge( array( $select, $wpdb->prefix . $table, $column ), $ids ) ) ) );
}

/**
 * Ids of the demo's team member profiles, by name prefix and reserved domain.
 *
 * @return int[]
 */
function fair_e2e_demo_member_ids() {
	global $wpdb;

	if ( ! TeamMemberRepository::is_installed() ) {
		return array();
	}

	return fair_e2e_demo_found(
		$wpdb->get_col(
			$wpdb->prepare(
				'SELECT id FROM %i WHERE name LIKE %s AND email LIKE %s',
				TeamMemberRepository::members_table(),
				$wpdb->esc_like( 'Demo: ' ) . '%',
				'%@' . $wpdb->esc_like( FAIR_E2E_DEMO_DOMAIN )
			)
		)
	);
}

/**
 * Ids of the demo organizer, also one stored but not yet listed in the index.
 *
 * @return string[]
 */
function fair_e2e_demo_organizer_ids() {
	global $wpdb;

	$names = $wpdb->get_col( $wpdb->prepare( 'SELECT option_name FROM %i WHERE option_name LIKE %s', $wpdb->options, $wpdb->esc_like( OrganizerRepository::OPTION_PREFIX ) . '%' ) );
	$ids   = array();
	foreach ( $names as $name ) {
		$id     = substr( $name, strlen( OrganizerRepository::OPTION_PREFIX ) );
		$stored = OrganizerRepository::is_valid_uuid( $id ) ? get_option( $name ) : null;
		if ( is_array( $stored ) && FAIR_E2E_DEMO_ORGANIZER === ( $stored['name'] ?? '' ) && str_ends_with( (string) ( $stored['contact_email'] ?? '' ), '@' . FAIR_E2E_DEMO_DOMAIN ) ) {
			$ids[] = $id;
		}
	}

	return $ids;
}

/**
 * Remove the demo organizer and its index entry, keeping every other one.
 *
 * @return int Removed organizers.
 */
function fair_e2e_demo_delete_organizers() {
	$ids   = fair_e2e_demo_organizer_ids();
	$index = get_option( OrganizerRepository::INDEX_OPTION, array() );
	$kept  = array_values( array_diff( (array) $index, $ids ) );
	if ( $kept !== (array) $index ) {
		if ( $kept ) {
			update_option( OrganizerRepository::INDEX_OPTION, $kept, false );
		} else {
			delete_option( OrganizerRepository::INDEX_OPTION );
		}
	}
	// The record goes last: it is what an interrupted cleanup is found by.
	foreach ( $ids as $id ) {
		delete_option( OrganizerRepository::OPTION_PREFIX . $id );
	}

	return count( $ids );
}

/**
 * Remove the demo's attachments, and the folder holding nothing but its files
 * (an interrupted upload leaves a file without an attachment).
 *
 * @param int[] $attachment_ids Attachments carrying the demo marker.
 * @return int Removed attachments.
 */
function fair_e2e_demo_delete_uploads( array $attachment_ids ) {
	$deleted = 0;
	foreach ( $attachment_ids as $attachment_id ) {
		$deleted += wp_delete_attachment( $attachment_id, true ) ? 1 : 0;
	}

	$directory = fair_e2e_demo_uploads_directory();
	if ( is_dir( $directory ) ) {
		foreach ( glob( $directory . '/*' ) as $file ) {
			wp_delete_file( $file );
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir -- the fixture's own, now empty, folder.
		rmdir( $directory );
	}

	return $deleted;
}

/**
 * Folder of the demo's uploads.
 *
 * @return string Absolute path.
 */
function fair_e2e_demo_uploads_directory() {
	return wp_upload_dir( null, false )['basedir'] . '/' . FAIR_E2E_DEMO_UPLOADS;
}

/**
 * Ids of the posts of one type carrying the demo marker.
 *
 * @param bool $attachments Attachments, or everything else (the event).
 * @return int[]
 */
function fair_e2e_demo_marked_posts( $attachments ) {
	global $wpdb;

	$ids = fair_e2e_demo_found(
		$wpdb->get_col( $wpdb->prepare( 'SELECT post_id FROM %i WHERE meta_key = %s', $wpdb->postmeta, FAIR_E2E_DEMO_META ) )
	);

	return array_values( array_filter( $ids, static fn( $id ) => ( 'attachment' === get_post_type( $id ) ) === $attachments ) );
}

/**
 * Check that the cleanup left nothing behind.
 *
 * @param int[] $date_ids Event dates the demo had.
 * @return void
 * @throws RuntimeException Naming what is left.
 */
function fair_e2e_demo_verify_removed( array $date_ids ) {
	$left = array(
		'events'       => count( fair_e2e_demo_marked_posts( false ) ),
		'attachments'  => count( fair_e2e_demo_marked_posts( true ) ),
		'uploads'      => is_dir( fair_e2e_demo_uploads_directory() ) ? 1 : 0,
		'eventDates'   => count( fair_e2e_demo_ids_in( 'id', 'fair_event_dates', 'id', $date_ids ) ),
		'teamMembers'  => count( fair_e2e_demo_member_ids() ),
		'organizers'   => count( fair_e2e_demo_organizer_ids() ),
		'deliverables' => 0,
	);
	if ( MarketingWorkflowRepository::is_installed() ) {
		foreach ( $date_ids as $date_id ) {
			$left['deliverables'] += count( ( new MarketingWorkflowRepository() )->deliverable_ids_for_owner( MarketingWorkflowRepository::OWNER_EVENT_DATE, $date_id ) );
		}
	}

	$left = array_filter( $left );
	if ( $left ) {
		throw new RuntimeException( 'Demo records are left after the cleanup: ' . esc_html( implode( ', ', array_keys( $left ) ) ) . '.' );
	}
}

/**
 * Remove every demo row, from this run or an earlier, interrupted one.
 *
 * Event dates go first and through Fair Events, so the plugins' own deletion
 * hooks remove marketing deliverables, reviews, team assignments, photo links
 * and mailings. The marked event post goes last and remembers its dates until
 * then, so a cleanup interrupted halfway can be repeated in full.
 *
 * @return array<string,int> Deleted row counts.
 * @throws RuntimeException When something could not be removed.
 */
function fair_e2e_demo_cleanup() {
	global $wpdb;

	$event_ids      = fair_e2e_demo_marked_posts( false );
	$attachment_ids = fair_e2e_demo_marked_posts( true );
	$date_ids       = array();
	foreach ( $event_ids as $event_id ) {
		$event_date_ids = array_values(
			array_unique(
				array_merge(
					array_map( 'intval', (array) get_post_meta( $event_id, FAIR_E2E_DEMO_DATE_META, true ) ),
					fair_e2e_demo_ids_in( 'id', 'fair_event_dates', 'event_id', array( $event_id ) )
				)
			)
		);
		$event_date_ids = array_values( array_filter( $event_date_ids ) );
		update_post_meta( $event_id, FAIR_E2E_DEMO_DATE_META, $event_date_ids );
		$date_ids = array_merge( $date_ids, $event_date_ids );
	}

	$participant_ids = fair_e2e_demo_found(
		$wpdb->get_col( $wpdb->prepare( 'SELECT id FROM %i WHERE email LIKE %s', $wpdb->prefix . 'fair_audience_participants', '%@' . $wpdb->esc_like( FAIR_E2E_DEMO_DOMAIN ) ) )
	);
	$transaction_ids = fair_e2e_demo_found(
		$wpdb->get_col( $wpdb->prepare( 'SELECT id FROM %i WHERE mollie_payment_id LIKE %s', $wpdb->prefix . 'fair_payment_transactions', $wpdb->esc_like( FAIR_E2E_DEMO_PAYMENTS ) . '%' ) )
	);
	$group_ids       = fair_e2e_demo_found(
		$wpdb->get_col( $wpdb->prepare( 'SELECT id FROM %i WHERE name = %s', $wpdb->prefix . 'fair_audience_groups', FAIR_E2E_DEMO_GROUP ) )
	);
	$venue_ids       = fair_e2e_demo_found(
		$wpdb->get_col( $wpdb->prepare( 'SELECT id FROM %i WHERE name = %s', $wpdb->prefix . 'fair_event_venues', FAIR_E2E_DEMO_VENUE ) )
	);
	$budget_ids      = fair_e2e_demo_found(
		$wpdb->get_col( $wpdb->prepare( 'SELECT id FROM %i WHERE name = %s', $wpdb->prefix . 'fair_payment_budgets', FAIR_E2E_DEMO_BUDGET ) )
	);

	$signup_ids            = fair_e2e_demo_ids_in( 'id', 'fair_events_signups', 'event_date_id', $date_ids );
	$ticket_ids            = fair_e2e_demo_ids_in( 'id', 'fair_events_tickets', 'event_date_id', $date_ids );
	$event_participant_ids = fair_e2e_demo_ids_in( 'id', 'fair_audience_event_participants', 'event_date_id', $date_ids );
	$type_ids              = fair_e2e_demo_ids_in( 'id', 'fair_events_ticket_types', 'event_date_id', $date_ids );
	$option_ids            = fair_e2e_demo_ids_in( 'id', 'fair_events_ticket_options', 'event_date_id', $date_ids );

	$dates_deleted = 0;
	foreach ( $date_ids as $date_id ) {
		// Fires the deletion hooks also for a row that is already gone.
		if ( ! EventDates::delete_by_id( $date_id ) ) {
			throw new RuntimeException( 'Deleting the demo event date failed.' );
		}
		++$dates_deleted;
	}
	$attachments_deleted = fair_e2e_demo_delete_uploads( $attachment_ids );

	$member_ids = fair_e2e_demo_member_ids();
	if ( $member_ids ) {
		fair_e2e_demo_delete_in( TeamMemberRepository::MEMBERSHIPS_TABLE, 'member_id', $member_ids );
	}

	$deleted = array(
		'attachments'        => $attachments_deleted,
		'teamMembers'        => fair_e2e_demo_delete_in( TeamMemberRepository::MEMBERS_TABLE, 'id', $member_ids ),
		'organizers'         => fair_e2e_demo_delete_organizers(),
		'ticketActivities'   => fair_e2e_demo_delete_in( 'fair_events_ticket_activities', 'ticket_id', $ticket_ids ),
		'paymentLinks'       => fair_e2e_demo_delete_in( 'fair_events_signup_payment_links', 'transaction_id', $transaction_ids )
			+ fair_e2e_demo_delete_in( 'fair_events_signup_payment_links', 'signup_id', $signup_ids ),
		'tickets'            => fair_e2e_demo_delete_in( 'fair_events_tickets', 'event_date_id', $date_ids ),
		'signups'            => fair_e2e_demo_delete_in( 'fair_events_signups', 'event_date_id', $date_ids ),
		'participantOptions' => fair_e2e_demo_delete_in( 'fair_audience_event_participant_options', 'event_participant_id', $event_participant_ids ),
		'eventParticipants'  => fair_e2e_demo_delete_in( 'fair_audience_event_participants', 'event_date_id', $date_ids ),
		'groupMembers'       => fair_e2e_demo_delete_in( 'fair_audience_group_participants', 'group_id', $group_ids ),
		'groups'             => fair_e2e_demo_delete_in( 'fair_audience_groups', 'id', $group_ids ),
		'participants'       => fair_e2e_demo_delete_in( 'fair_audience_participants', 'id', $participant_ids ),
		'scheduledMessages'  => fair_e2e_demo_delete_in( 'fair_audience_event_scheduled_messages', 'event_date_id', $date_ids ),
		'groupPricingRules'  => fair_e2e_demo_delete_in( 'fair_events_group_pricing_rules', 'event_date_id', $date_ids ),
		'groupPermissions'   => fair_e2e_demo_delete_in( 'fair_events_group_permission_rules', 'event_date_id', $date_ids ),
		'scheduleItems'      => fair_e2e_demo_delete_in( 'fair_events_schedule_items', 'event_date_id', $date_ids ),
		'optionPrices'       => fair_e2e_demo_delete_in( 'fair_events_ticket_option_prices', 'ticket_option_id', $option_ids ),
		'ticketOptions'      => fair_e2e_demo_delete_in( 'fair_events_ticket_options', 'event_date_id', $date_ids ),
		'ticketPrices'       => fair_e2e_demo_delete_in( 'fair_events_ticket_prices', 'ticket_type_id', $type_ids ),
		'ticketTypes'        => fair_e2e_demo_delete_in( 'fair_events_ticket_types', 'event_date_id', $date_ids ),
		'salePeriods'        => fair_e2e_demo_delete_in( 'fair_events_ticket_sale_periods', 'event_date_id', $date_ids ),
		'dateSettings'       => fair_e2e_demo_delete_in( 'fair_events_event_date_settings', 'event_date_id', $date_ids ),
		'financialEntries'   => fair_e2e_demo_delete_in( 'fair_payment_financial_entries', 'event_date_id', $date_ids )
			+ fair_e2e_demo_delete_in( 'fair_payment_financial_entries', 'budget_id', $budget_ids ),
		'budgets'            => fair_e2e_demo_delete_in( 'fair_payment_budgets', 'id', $budget_ids ),
		'lineItems'          => fair_e2e_demo_delete_in( 'fair_payment_line_items', 'transaction_id', $transaction_ids ),
		'transactions'       => fair_e2e_demo_delete_in( 'fair_payment_transactions', 'id', $transaction_ids ),
		'datePosts'          => fair_e2e_demo_delete_in( 'fair_event_date_posts', 'event_date_id', $date_ids )
			// Also the link of the undated row the seed dropped.
			+ fair_e2e_demo_delete_in( 'fair_event_date_posts', 'post_id', $event_ids ),
		'eventDates'         => $dates_deleted,
		'venues'             => fair_e2e_demo_delete_in( 'fair_event_venues', 'id', $venue_ids ),
		'events'             => 0,
	);

	foreach ( $event_ids as $event_id ) {
		$deleted['events'] += wp_delete_post( $event_id, true ) ? 1 : 0;
		// Only still there when the post itself was already gone.
		delete_metadata( 'post', $event_id, FAIR_E2E_DEMO_META );
	}
	fair_e2e_demo_verify_removed( $date_ids );

	return $deleted;
}

/**
 * Synthetic organizer audience. Names are invented; addresses use a reserved
 * domain that cannot receive mail.
 *
 * Each row: name, surname, ticket key, add-on keys, workshop keys, paid
 * timestamp (site-local) or null for a failed payment, email profile.
 *
 * @return array<int,array>
 */
function fair_e2e_demo_people() {
	return array(
		array( 'Lucía', 'Navarro', 'full', array( 'tshirt', 'dinner' ), array( 'lindy' ), fair_e2e_demo_at( -24, '10:12' ), 'marketing' ),
		array( 'Tomás', 'Ferreira', 'full', array( 'dinner' ), array( 'lindy' ), fair_e2e_demo_at( -20, '19:40' ), 'marketing' ),
		array( 'Amara', 'Okafor', 'full', array(), array( 'solo' ), fair_e2e_demo_at( -15, '08:05' ), 'minimal' ),
		array( 'Jonas', 'Lindqvist', 'reduced', array( 'tshirt' ), array( 'solo' ), fair_e2e_demo_at( -13, '13:30' ), 'marketing' ),
		array( 'Mei', 'Tanaka', 'full', array( 'tshirt', 'dinner' ), array( 'lindy' ), fair_e2e_demo_at( -11, '21:15' ), 'marketing' ),
		array( 'Pablo', 'Ruiz', 'reduced', array(), array( 'lindy' ), fair_e2e_demo_at( -9, '11:00' ), 'minimal' ),
		array( 'Elena', 'Popescu', 'full', array( 'dinner' ), array( 'solo' ), fair_e2e_demo_at( -7, '17:45' ), 'marketing' ),
		array( 'Samir', 'Haddad', 'full', array(), array( 'lindy' ), fair_e2e_demo_at( -5, '09:20' ), 'minimal' ),
		array( 'Chloé', 'Martin', 'reduced', array( 'tshirt' ), array( 'solo' ), fair_e2e_demo_at( -4, '20:10' ), 'marketing' ),
		array( 'Kofi', 'Mensah', 'full', array( 'dinner' ), array( 'lindy' ), fair_e2e_demo_at( -2, '14:55' ), 'marketing' ),
		array( 'Ingrid', 'Berg', 'full', array(), array(), fair_e2e_demo_at( -1, '18:30' ), 'minimal' ),
		array( 'Diego', 'Morales', 'reduced', array(), array(), null, 'minimal' ),
	);
}

/**
 * Stop the seed when a service refused to create a record.
 *
 * @param mixed  $result Service result.
 * @param string $what   What was being created.
 * @return mixed The result.
 */
function fair_e2e_demo_require( $result, $what ) {
	if ( is_wp_error( $result ) ) {
		WP_CLI::error( 'Failed to create ' . $what . ': ' . $result->get_error_message() . ' ' . wp_json_encode( $result->get_error_data() ) );
	}
	if ( ! $result ) {
		WP_CLI::error( 'Failed to create ' . $what . '.' );
	}

	return $result;
}

/**
 * Draw a picture locally and upload it to the demo's own folder.
 *
 * @param string $name   File name without extension.
 * @param string $title  Attachment title.
 * @param string $alt    Alternative text.
 * @param int[]  $size   Width and height.
 * @param int[]  $top    RGB of the top edge.
 * @param int[]  $bottom RGB of the bottom edge.
 * @return int Attachment ID.
 */
function fair_e2e_demo_create_image( $name, $title, $alt, array $size, array $top, array $bottom ) {
	list( $width, $height ) = $size;

	$image = imagecreatetruecolor( $width, $height );
	for ( $y = 0; $y < $height; $y++ ) {
		$ratio = $y / $height;
		$color = array_map( static fn( $from, $to ) => (int) round( $from + ( $to - $from ) * $ratio ), $top, $bottom );
		imageline( $image, 0, $y, $width, $y, imagecolorallocate( $image, ...$color ) );
	}
	// String lights over two dancers on a floor.
	$light = imagecolorallocate( $image, 255, 236, 179 );
	$dark  = imagecolorallocate( $image, 38, 32, 58 );
	for ( $i = 0; $i <= 12; $i++ ) {
		$drop = (int) ( sin( M_PI * $i / 12 ) * $height * 0.1 );
		imagefilledellipse( $image, (int) ( $width * $i / 12 ), (int) ( $height * 0.08 ) + $drop, (int) ( $width * 0.025 ), (int) ( $width * 0.025 ), $light );
	}
	imagefilledrectangle( $image, 0, (int) ( $height * 0.86 ), $width, $height, $dark );
	foreach ( array( 0.4, 0.6 ) as $center ) {
		$x    = (int) ( $width * $center );
		$unit = (int) ( min( $width, $height ) * 0.09 );
		imagefilledellipse( $image, $x, (int) ( $height * 0.42 ), $unit, $unit, $dark );
		imagefilledellipse( $image, $x, (int) ( $height * 0.66 ), (int) ( $unit * 1.6 ), (int) ( $height * 0.42 ), $dark );
	}

	ob_start();
	imagepng( $image );
	$bytes = ob_get_clean();

	$own_folder = static function ( $uploads ) {
		$uploads['subdir'] = '/' . FAIR_E2E_DEMO_UPLOADS;
		$uploads['path']   = $uploads['basedir'] . $uploads['subdir'];
		$uploads['url']    = $uploads['baseurl'] . $uploads['subdir'];
		return $uploads;
	};
	add_filter( 'upload_dir', $own_folder );
	$upload = wp_upload_bits( $name . '.png', null, $bytes );
	if ( ! empty( $upload['error'] ) ) {
		WP_CLI::error( $upload['error'] );
	}
	$attachment_id = fair_e2e_demo_require(
		wp_insert_attachment(
			array(
				'post_mime_type' => 'image/png',
				'post_title'     => $title,
				'post_status'    => 'inherit',
				'meta_input'     => array(
					FAIR_E2E_DEMO_META         => 1,
					'_wp_attachment_image_alt' => $alt,
				),
			),
			$upload['file'],
			0,
			true
		),
		'the image ' . $name
	);
	require_once ABSPATH . 'wp-admin/includes/image.php';
	wp_update_attachment_metadata( $attachment_id, wp_generate_attachment_metadata( $attachment_id, $upload['file'] ) );
	remove_filter( 'upload_dir', $own_folder );

	return (int) $attachment_id;
}

/**
 * The organizer, team and photos of the optional Overview sections.
 *
 * @param int $event_date_id Event date ID.
 * @return array{organizer: string, teamMembers: string[], photos: string[], imageIds: int[]}
 */
function fair_e2e_demo_seed_overview( $event_date_id ) {
	$organizer = fair_e2e_demo_require(
		( new OrganizerRepository() )->create(
			array(
				'type'             => 'Organization',
				'name'             => FAIR_E2E_DEMO_ORGANIZER,
				'address_locality' => 'Barcelona',
				'address_country'  => 'ES',
				'website'          => 'https://swing-society.example.test/',
				'contact_email'    => 'hello@' . FAIR_E2E_DEMO_DOMAIN,
			)
		),
		'the organizer'
	);
	fair_e2e_demo_require( ( new EventOrganizer() )->save( $event_date_id, $organizer['id'] ), 'the organizer assignment' );

	$team  = new TeamMemberRepository();
	$names = array();
	foreach (
		array(
			array( 'Demo: Nora', 'Vidal', 'teacher', 'Teaches Lindy Hop fundamentals.' ),
			array( 'Demo: Marek', 'Dvorak', 'organizer', 'Runs the weekend and the evening social.' ),
		) as $index => $person
	) {
		$member = fair_e2e_demo_require(
			$team->create(
				array(
					'name'    => $person[0],
					'surname' => $person[1],
					'email'   => 'team-' . ( $index + 1 ) . '@' . FAIR_E2E_DEMO_DOMAIN,
					'bio'     => $person[3],
				)
			),
			'a team member'
		);
		$linked = $team->add_assignment( $event_date_id, TeamMemberRepository::EVENT_TARGET, $member['id'], $person[2] );
		if ( 'created' !== $linked['result'] ) {
			WP_CLI::error( 'Failed to assign a team member: ' . $linked['result'] );
		}
		$names[] = $person[0] . ' ' . $person[1];
	}

	$photos = array(
		'Dancers at the evening social' => fair_e2e_demo_create_image( 'evening-social', 'Dancers at the evening social', 'Two dancers under string lights at dusk', array( 1200, 800 ), array( 68, 56, 120 ), array( 232, 128, 92 ) ),
		'Open-air practice'             => fair_e2e_demo_create_image( 'open-air-practice', 'Open-air practice', 'Two dancers practising outdoors by day', array( 1200, 800 ), array( 126, 196, 222 ), array( 242, 226, 178 ) ),
	);
	fair_e2e_demo_require(
		EventImages::save(
			EventDates::get_by_id( $event_date_id ),
			0,
			EventImages::get_payload( EventDates::get_by_id( $event_date_id ) )['event']['revision'] ?? '',
			array_map( static fn( $id ) => array( 'attachmentId' => $id ), array_values( $photos ) )
		),
		'the event photos'
	);

	return array(
		'organizer'   => $organizer['name'],
		'teamMembers' => $names,
		'photos'      => array_keys( $photos ),
		'imageIds'    => array_values( $photos ),
	);
}

/**
 * Three marketing deliverables: two in production, one ready to publish.
 *
 * @param int   $event_date_id Event date ID.
 * @param int   $user_id       Administrator who made them.
 * @param int[] $image_ids     Demo images.
 * @return array{production: string[], ready: string[]} Labels.
 */
function fair_e2e_demo_seed_marketing( $event_date_id, $user_id, array $image_ids ) {
	global $wpdb;

	$service = new Deliverables();
	$owner   = new EventDateOwner( EventDates::get_by_id( $event_date_id ) );
	$day     = static fn( $days ) => substr( fair_e2e_demo_at( $days, '00:00' ), 0, 10 );

	EventDates::save_image_brief( $event_date_id, 'Warm evening colours, string lights and real dancers. Keep the dates readable on a phone.' );

	$items = array(
		array( 'WhatsApp group message', 'whatsapp-message', 'Two days of Lindy Hop, solo jazz and live music by the river. Regular passes are on sale now – bring a friend!', 0, fair_e2e_demo_at( -3, '10:00' ) ),
		array( 'Instagram post – line-up', 'instagram-post', 'Meet the teachers of this year’s Summer Swing Weekend.', $image_ids[1], fair_e2e_demo_at( -2, '12:30' ) ),
		array( 'Instagram story – last passes', 'instagram-story', 'Last passes for Summer Swing Weekend. Link in bio.', $image_ids[0], fair_e2e_demo_at( -4, '17:15' ) ),
	);
	foreach ( $items as $index => $item ) {
		$deliverable = fair_e2e_demo_require(
			$service->create(
				$owner,
				array(
					'kind'   => MarketingWorkflowRepository::KIND_IMAGE,
					'label'  => $item[0],
					'format' => $item[1],
					'text'   => $item[2],
					'media'  => $item[3] ? array(
						array(
							'role'          => MarketingWorkflowRepository::ROLE_IMAGE,
							'attachment_id' => $item[3],
						),
					) : array(),
				),
				$user_id
			),
			'the deliverable ' . $item[0]
		);
		$alternative = $deliverable['alternatives'][0];
		$revision_id = $alternative['revisions'][0]['id'];

		// The tab shows when work was saved and approved: fixed times keep
		// the images of one day identical.
		$saved_at = get_gmt_from_date( $item[4] );
		$wpdb->update( MarketingWorkflowRepository::table( MarketingWorkflowRepository::REVISIONS_TABLE ), array( 'created_at' => $saved_at ), array( 'id' => $revision_id ) );

		if ( 2 === $index ) {
			fair_e2e_demo_require(
				$service->publish(
					$owner,
					$deliverable['id'],
					array(
						'revision_id' => $revision_id,
						'use_from'    => $day( 1 ),
						'use_to'      => $day( 10 ),
					),
					$user_id
				),
				'the publication'
			);
			$wpdb->update(
				MarketingWorkflowRepository::table( MarketingWorkflowRepository::PUBLICATIONS_TABLE ),
				array( 'approved_at' => get_gmt_from_date( fair_e2e_demo_at( -1, '09:45' ) ) ),
				array( 'deliverable_id' => $deliverable['id'] )
			);
		}
	}

	return array(
		'production' => array( $items[0][0], $items[1][0] ),
		'ready'      => array( $items[2][0] ),
	);
}

/**
 * Create the demo event and every row its tabs show.
 *
 * @param int $user_id Administrator the screenshots are taken as.
 * @return array<string,mixed> Ids and the facts the screenshot spec checks.
 */
function fair_e2e_demo_seed( $user_id ) {
	global $wpdb;

	$event_id = fair_e2e_create_event(
		FAIR_E2E_DEMO_TITLE,
		'<!-- wp:paragraph --><p>Two days of social dancing, workshops and live music.</p><!-- /wp:paragraph --><!-- wp:fair-events/event-signup /-->',
		array( FAIR_E2E_DEMO_META => 1 )
	);

	$event_date_id = EventDates::save_occurrence( $event_id, fair_e2e_demo_at( 12, '10:00' ), fair_e2e_demo_at( 13, '23:00' ), false, 'single' );
	if ( ! $event_date_id ) {
		WP_CLI::error( 'Failed to create the demo event date.' );
	}
	$event_date_id = (int) $event_date_id;
	// Manage Event edits the date row's own title, so it carries one too. The
	// event post is its public page; the dateless row saving the post left
	// behind is dropped so the event has exactly one date.
	$wpdb->update(
		$wpdb->prefix . 'fair_event_dates',
		array(
			'title'     => FAIR_E2E_DEMO_TITLE,
			'capacity'  => 80,
			'link_type' => 'post',
		),
		array( 'id' => $event_date_id )
	);
	$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE event_id = %d AND id <> %d AND start_date IS NULL', $wpdb->prefix . 'fair_event_dates', $event_id, $event_date_id ) );
	EventDates::add_linked_post( $event_date_id, $event_id );

	fair_e2e_set_venue( $event_date_id, fair_e2e_create_venue( FAIR_E2E_DEMO_VENUE, 'Carrer del Riu 12, 08001 Barcelona' ) );

	// Ticket pricing: an early-bird period that has ended and a regular one.
	$early   = (int) TicketSalePeriod::create( $event_date_id, 'Early bird', fair_e2e_demo_at( -40, '00:00' ), fair_e2e_demo_at( -12, '23:59' ), 0 );
	$regular = (int) TicketSalePeriod::create( $event_date_id, 'Regular', fair_e2e_demo_at( -11, '00:00' ), fair_e2e_demo_at( 11, '23:59' ), 1 );

	$types   = array(
		'full'    => fair_e2e_add_ticket_type( $event_date_id, 'Full pass', 60 ),
		'reduced' => fair_e2e_add_ticket_type( $event_date_id, 'Student pass', 20 ),
	);
	$amounts = array(
		'full'    => array(
			$early   => 65.00,
			$regular => 85.00,
		),
		'reduced' => array(
			$early   => 45.00,
			$regular => 55.00,
		),
	);
	foreach ( $amounts as $key => $by_period ) {
		foreach ( $by_period as $period_id => $price ) {
			fair_e2e_add_price( $types[ $key ], $period_id, $price );
		}
	}

	$addons    = array(
		'tshirt' => array( fair_e2e_add_option( $event_date_id, 'Festival T-shirt', 20.00, 'T-shirt', 0, 40 ), 20.00 ),
		'dinner' => array( fair_e2e_add_option( $event_date_id, 'Saturday dinner', 25.00, 'Dinner', 1, 50 ), 25.00 ),
	);
	$workshops = array(
		'lindy' => array( fair_e2e_add_option( $event_date_id, 'Lindy Hop fundamentals', 0.00, 'Lindy', 2, 24 ), 'Studio A', fair_e2e_demo_at( 12, '11:00' ), fair_e2e_demo_at( 12, '13:00' ) ),
		'solo'  => array( fair_e2e_add_option( $event_date_id, 'Solo jazz styling', 0.00, 'Solo jazz', 3, 24 ), 'Studio B', fair_e2e_demo_at( 12, '11:00' ), fair_e2e_demo_at( 12, '13:00' ) ),
	);

	// Workshops and program items on the Schedule tab.
	fair_e2e_set_event_date_setting( $event_date_id, 'schedule_enabled', '1' );
	$sort = 0;
	foreach ( $workshops as $workshop ) {
		ScheduleItem::create(
			array(
				'event_date_id'    => $event_date_id,
				'ticket_option_id' => $workshop[0],
				'title'            => \FairEvents\Models\TicketOption::get_by_id( $workshop[0] )->name,
				'start_datetime'   => $workshop[2],
				'end_datetime'     => $workshop[3],
				'sort_order'       => $sort++,
			)
		);
	}
	foreach (
		array(
			array( 'Welcome and registration', fair_e2e_demo_at( 12, '10:00' ), fair_e2e_demo_at( 12, '11:00' ), 'Foyer' ),
			array( 'Evening social with live band', fair_e2e_demo_at( 12, '21:00' ), fair_e2e_demo_at( 13, '01:00' ), 'Main hall' ),
		) as $program_item
	) {
		ScheduleItem::create(
			array(
				'event_date_id'  => $event_date_id,
				'title'          => $program_item[0],
				'start_datetime' => $program_item[1],
				'end_datetime'   => $program_item[2],
				'sort_order'     => $sort++,
			)
		);
	}

	// Group with a discount and signup visibility, shown on Groups.
	$group = new \FairAudienceExperimental\Models\Group( array( 'name' => FAIR_E2E_DEMO_GROUP ) );
	$group->save();
	\FairEventsExperimental\Models\GroupPricingRule::create( $event_date_id, (int) $group->id, 'percentage', 50 );
	\FairEventsExperimental\Models\GroupPermissionRule::create( $event_date_id, (int) $group->id, 'view_signups' );

	// Participants, their signups, tickets, workshop choices and payments.
	$people     = array();
	$net_income = 0.0;
	foreach ( fair_e2e_demo_people() as $index => $person ) {
		list( $name, $surname, $type_key, $addon_keys, $workshop_keys, $paid_at, $profile ) = $person;

		$participant = new \FairAudience\Models\Participant(
			array(
				'name'          => $name,
				'surname'       => $surname,
				'email'         => strtolower( remove_accents( $name . '.' . $surname ) ) . '@' . FAIR_E2E_DEMO_DOMAIN,
				'email_profile' => $profile,
				'status'        => 'confirmed',
			)
		);
		$participant->save();
		$participant_id = (int) $participant->id;
		if ( $index < 3 ) {
			( new \FairAudienceExperimental\Models\GroupParticipant(
				array(
					'group_id'       => (int) $group->id,
					'participant_id' => $participant_id,
				)
			) )->save();
		}

		$created_at = $paid_at ? $paid_at : fair_e2e_demo_at( -1, '12:00' );
		$period_id  = $created_at <= fair_e2e_demo_at( -12, '23:59' ) ? $early : $regular;
		$amount     = $amounts[ $type_key ][ $period_id ];
		$lines      = array( array( 'full' === $type_key ? 'Full pass' : 'Student pass', $amount ) );
		foreach ( $addon_keys as $addon_key ) {
			$amount += $addons[ $addon_key ][1];
			$lines[] = array( 'tshirt' === $addon_key ? 'Festival T-shirt' : 'Saturday dinner', $addons[ $addon_key ][1] );
		}

		$transaction_id = \FairPaymentsConnector\Models\Transaction::create(
			array(
				'mollie_payment_id' => FAIR_E2E_DEMO_PAYMENTS . ( $index + 1 ),
				'post_id'           => $event_id,
				'event_date_id'     => $event_date_id,
				'user_id'           => null,
				'participant_id'    => $participant_id,
				'amount'            => $amount,
				'currency'          => 'EUR',
				'status'            => $paid_at ? 'paid' : 'failed',
				'description'       => FAIR_E2E_DEMO_TITLE . ' – ' . $name . ' ' . $surname,
			)
		);
		$mollie_fee     = round( 0.29 + $amount * 0.018, 2 );
		// Recorded as a live payment, which is what Finance reports; the row is
		// written directly, so no payment is ever initiated.
		$wpdb->update(
			$wpdb->prefix . 'fair_payment_transactions',
			array(
				'testmode'             => 0,
				'mollie_fee'           => $paid_at ? $mollie_fee : null,
				'payment_initiated_at' => $created_at,
				'created_at'           => $created_at,
				'updated_at'           => $created_at,
			),
			array( 'id' => $transaction_id )
		);
		foreach ( $lines as $sort_order => $line ) {
			$wpdb->insert(
				$wpdb->prefix . 'fair_payment_line_items',
				array(
					'transaction_id' => $transaction_id,
					'name'           => $line[0],
					'quantity'       => 1,
					'unit_amount'    => $line[1],
					'total_amount'   => $line[1],
					'sort_order'     => $sort_order,
					'created_at'     => $created_at,
				)
			);
		}

		$status = $paid_at ? 'confirmed' : 'failed';
		$wpdb->insert(
			$wpdb->prefix . 'fair_events_signups',
			array(
				'event_date_id'  => $event_date_id,
				'ticket_type_id' => $types[ $type_key ],
				'name'           => $name . ' ' . $surname,
				'email'          => $participant->email,
				'quantity'       => 1,
				'mailing_opt_in' => 'marketing' === $profile ? 1 : 0,
				'amount'         => $amount,
				'status'         => $status,
				'transaction_id' => $transaction_id,
				'participant_id' => $participant_id,
				'created_at'     => $created_at,
			)
		);
		$signup_id = (int) $wpdb->insert_id;

		// Statistics reads sales from the purchase's own payment history.
		fair_e2e_demo_require(
			PaymentLinks::write(
				$transaction_id,
				array(
					array(
						'signup_id'        => $signup_id,
						'role'             => SignupPaymentLink::ROLE_CHARGE,
						'allocated_amount' => $amount,
						'attribution'      => SignupPaymentLink::ATTRIBUTION_LIVE,
						'evidence'         => array( 'type' => 'screenshot_demo' ),
					),
				)
			),
			'a payment link'
		);

		$wpdb->insert(
			$wpdb->prefix . 'fair_events_tickets',
			array(
				'reference'                => md5( 'manage-event-demo-' . $index ),
				'signup_id'                => $signup_id,
				'unit_position'            => 1,
				'event_date_id'            => $event_date_id,
				'ticket_type_id'           => $types[ $type_key ],
				'status'                   => $status,
				'purchaser_participant_id' => $participant_id,
				'holder_participant_id'    => $participant_id,
				'created_at'               => $created_at,
				'updated_at'               => $created_at,
			)
		);
		$ticket_id = (int) $wpdb->insert_id;

		if ( ! $paid_at ) {
			continue;
		}

		$event_participant = new \FairAudience\Models\EventParticipant(
			array(
				'event_id'       => $event_id,
				'event_date_id'  => $event_date_id,
				'participant_id' => $participant_id,
				'label'          => 'signed_up',
				'ticket_type_id' => $types[ $type_key ],
			)
		);
		$event_participant->save();
		$relationship_id = (int) $event_participant->id;
		$wpdb->update( $wpdb->prefix . 'fair_audience_event_participants', array( 'created_at' => $created_at ), array( 'id' => $relationship_id ) );

		foreach ( array_merge( $addon_keys, $workshop_keys ) as $choice ) {
			$option = $addons[ $choice ][0] ?? $workshops[ $choice ][0];
			$label  = (string) $wpdb->get_var( $wpdb->prepare( 'SELECT name FROM %i WHERE id = %d', $wpdb->prefix . 'fair_events_ticket_options', $option ) );
			$wpdb->insert(
				$wpdb->prefix . 'fair_events_ticket_activities',
				array(
					'ticket_id'          => $ticket_id,
					'ticket_option_id'   => $option,
					'ticket_option_name' => $label,
					'status'             => 'confirmed',
				)
			);
		}

		$net_income += $amount - $mollie_fee;
		$people[]    = $name . ' ' . $surname;
	}

	// Two scheduled mailings, timed against the event start.
	foreach (
		array(
			array( 'Your Summer Swing Weekend starts in one week', -7 * DAY_IN_SECONDS / MINUTE_IN_SECONDS, '<p>Hi! The weekend is almost here. Doors open at 10:00 on Saturday.</p>' ),
			array( 'Thank you for dancing with us', 2 * DAY_IN_SECONDS / MINUTE_IN_SECONDS, '<p>Thank you for joining. Photos from the weekend will follow soon.</p>' ),
		) as $mailing
	) {
		$message = new \FairAudienceExperimental\Models\ScheduledMessage(
			array(
				'event_date_id'     => $event_date_id,
				'subject'           => $mailing[0],
				'body'              => $mailing[2],
				'anchor_type'       => $mailing[1] < 0 ? 'event_date_start' : 'event_date_end',
				'offset_minutes'    => (int) $mailing[1],
				'recipients_filter' => array(
					'labels'       => array( 'signed_up' ),
					'group_ids'    => array(),
					'is_marketing' => false,
				),
				'scheduled_for'     => $mailing[1] < 0 ? fair_e2e_demo_at( 5, '10:00' ) : fair_e2e_demo_at( 15, '23:00' ),
				'status'            => 'scheduled',
			)
		);
		$message->save();
	}

	// Finance: a budget, and the costs the organizer booked against the event.
	$budget_id = (int) \FairFinance\Models\Budget::create( FAIR_E2E_DEMO_BUDGET, 'Synthetic budget for the Manage Event screenshots.' );
	EventBudget::set_budget_id( $event_date_id, $budget_id );
	foreach (
		array(
			array( 900.00, substr( fair_e2e_demo_at( -30, '00:00' ), 0, 10 ), 'Venue rental deposit' ),
			array( 650.00, substr( fair_e2e_demo_at( -14, '00:00' ), 0, 10 ), 'Live band fee' ),
			array( 180.00, substr( fair_e2e_demo_at( -6, '00:00' ), 0, 10 ), 'Printed programs and badges' ),
		) as $cost
	) {
		\FairFinance\Models\FinancialEntry::create( $cost[0], 'cost', $cost[1], $cost[2], $budget_id, null, null, $event_date_id );
	}

	// The services check what this administrator may read and record them as
	// the author.
	wp_set_current_user( $user_id );
	$overview  = fair_e2e_demo_seed_overview( $event_date_id );
	$marketing = fair_e2e_demo_seed_marketing( $event_date_id, $user_id, $overview['imageIds'] );

	return array(
		'organizer'        => $overview['organizer'],
		'teamMembers'      => $overview['teamMembers'],
		'photos'           => $overview['photos'],
		'marketing'        => $marketing,
		'eventId'          => $event_id,
		'eventDateId'      => $event_date_id,
		'title'            => FAIR_E2E_DEMO_TITLE,
		'participants'     => $people,
		'firstParticipant' => $people[0],
		'groupName'        => FAIR_E2E_DEMO_GROUP,
		'mailingSubject'   => 'Your Summer Swing Weekend starts in one week',
		'workshop'         => 'Lindy Hop fundamentals',
		'ticketType'       => 'Full pass',
		'costEntry'        => 'Venue rental deposit',
		'paidTickets'      => count( $people ),
		'netIncome'        => round( $net_income, 2 ),
	);
}

$fair_e2e_demo_action = isset( $args[0] ) ? (string) $args[0] : '';
$fair_e2e_demo_value  = isset( $args[1] ) ? (string) $args[1] : '';

fair_e2e_demo_lock();

if ( in_array( $fair_e2e_demo_action, array( 'seed', 'optional-features' ), true ) && null === fair_e2e_demo_recovery() ) {
	WP_CLI::error( 'No screenshot run is in progress; call `begin` first.' );
}

try {
	switch ( $fair_e2e_demo_action ) {
		case 'begin':
			$fair_e2e_demo_recovered = fair_e2e_demo_finish();
			// Also a demo left by a version without a recovery record.
			fair_e2e_demo_cleanup();
			fair_e2e_demo_apply_settings( $fair_e2e_demo_value );
			$fair_e2e_demo_result = array( 'recovered' => $fair_e2e_demo_recovered );
			break;

		case 'seed':
			$fair_e2e_demo_user = get_user_by( 'login', $fair_e2e_demo_value );
			if ( ! $fair_e2e_demo_user ) {
				WP_CLI::error( 'Unknown administrator: ' . $fair_e2e_demo_value );
			}
			$fair_e2e_demo_protections = fair_e2e_demo_verify_protections();
			$fair_e2e_demo_removed     = fair_e2e_demo_cleanup();
			$fair_e2e_demo_result      = array_merge(
				fair_e2e_demo_seed( (int) $fair_e2e_demo_user->ID ),
				array(
					'protections' => $fair_e2e_demo_protections,
					'removed'     => $fair_e2e_demo_removed,
				)
			);
			break;

		case 'optional-features':
			if ( ! in_array( $fair_e2e_demo_value, array( 'on', 'off' ), true ) ) {
				WP_CLI::error( 'Usage: manage-event-demo.php optional-features <on|off>' );
			}
			fair_e2e_demo_switch_bundles( 'fair_events_experimental_features', FAIR_E2E_DEMO_OPTIONAL_FEATURES, 'on' === $fair_e2e_demo_value );
			$fair_e2e_demo_result = array( 'optionalFeatures' => $fair_e2e_demo_value );
			break;

		case 'finish':
			$fair_e2e_demo_result = array( 'removed' => fair_e2e_demo_finish() );
			break;

		default:
			WP_CLI::error( 'Usage: manage-event-demo.php <begin|seed|optional-features|finish>' );
	}
} catch ( RuntimeException $fair_e2e_demo_error ) {
	WP_CLI::error( 'The Manage Event demo was not fully removed: ' . html_entity_decode( $fair_e2e_demo_error->getMessage(), ENT_QUOTES ) );
}

echo 'E2E_MANAGE_EVENT_DEMO:' . wp_json_encode( $fair_e2e_demo_result ) . "\n";
