<?php
/**
 * Database installer for Fair Events
 *
 * @package FairEvents
 */

namespace FairEvents\Database;

use FairEvents\Helpers\EventTiming;

defined( 'WPINC' ) || die;

/**
 * Handles database installation and migrations
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery
 */
class Installer {

	/**
	 * Bring the database to the current version.
	 *
	 * The one entry point for activation and for upgrades found during plugin
	 * initialization: classify the site, create or update every table, then
	 * run the migrations the stored version still needs, in one sequence.
	 * Nothing is recorded while a table is missing, so the next
	 * maybe_upgrade() retries the whole run.
	 *
	 * @return void
	 */
	public static function install() {
		// Classify before creating tables: afterwards every site has them.
		$fresh_install   = self::is_fresh_install();
		$current_version = Schema::get_db_version();

		// Recorded before the first table, so a failed run that left some
		// tables behind is still known as fresh when the next run retries.
		if ( $fresh_install ) {
			\FairEvents\Services\PaymentHistoryUpgrade::record_fresh_install();
		}

		if ( ! self::create_tables() ) {
			return;
		}

		// A fresh site gets the current schema directly; there is no data for
		// the historical migrations to upgrade, and no payment history to
		// migrate either (PaymentHistoryUpgrade).
		if ( $fresh_install ) {
			Schema::update_db_version( Schema::DB_VERSION );
			return;
		}

		self::run_install_migrations( $current_version );
	}

	/**
	 * Whether this site has never had Fair Events installed.
	 *
	 * Conservative: a missing version option alone is not enough, because
	 * version 0.0.0 also covers sites whose events still live in post meta
	 * and sites whose option was removed while their tables remained.
	 *
	 * @return bool True when there is no version, no table and no legacy event.
	 */
	public static function is_fresh_install() {
		global $wpdb;

		if ( Schema::has_db_version() ) {
			return false;
		}

		// Matches current and retired tables, both fair_event_* and fair_events_*.
		$existing_table = $wpdb->get_var(
			$wpdb->prepare(
				'SHOW TABLES LIKE %s',
				$wpdb->esc_like( $wpdb->prefix . 'fair_event' ) . '%'
			)
		);
		if ( null !== $existing_table ) {
			return false;
		}

		$legacy_event = $wpdb->get_var(
			$wpdb->prepare(
				'SELECT ID FROM %i WHERE post_type = %s LIMIT 1',
				$wpdb->posts,
				'fair_event'
			)
		);

		return null === $legacy_event;
	}

	/**
	 * CREATE TABLE statements for every current table, in creation order.
	 *
	 * Tables whose version needs no data migration: 2.1.0 event date
	 * categories, 2.5.0 group pricing rules, 2.6.0 ticket tables, 2.8.0 group
	 * permission rules, 3.0.0 event date settings, 3.3.0 ticket options,
	 * 3.4.0 ticket type group restrictions, 3.9.0 ticket option prices,
	 * 3.15.0 signups, 3.37.0 capacity overrides, 3.38.0 ticket activities,
	 * 3.40.0 checkout keys and 3.43.0 schedule items. The 3.35.0 tickets
	 * table is backfilled by migrate_to_3_35_0(). Columns added by 3.38.0
	 * (attended_at, activities), 3.39.0 (over-capacity flags) and 3.48.0
	 * (booking_message) need no data migration either, nor do the 3.49.0
	 * signup payment links table and the signups' legacy_event_participant_id
	 * provenance column: both start empty, and the payment history backfill
	 * fills them later. The 3.50.0 payment shadow work queue and the 3.51.0
	 * payment history findings start empty too. The 3.51.0 comparisons
	 * table is no longer created: only the retired migration used it, and
	 * the source-history cleanup drops it from existing sites (§8.21). So does the
	 * 3.52.0 reconciliation audit, written by administrators' actions, and
	 * the 3.53.0 ticket transfer history, which starts with the first
	 * holder change made after the upgrade. The 3.56.0 signup surname
	 * column defaults to an empty string: existing names stay as they are
	 * and are never split into a name and a surname (#2215). The 3.57.0
	 * event date organizer_id column starts NULL, which means the sitewide
	 * organizer, so existing events need no update (#2305). The 3.58.0
	 * event date image_brief column starts NULL too: existing dates have
	 * no image brief (#2524). 3.59.0 creates no table: it rewrites sale
	 * alert settings saved in their former format (#2525). The 3.60.0
	 * thank-you message columns start NULL, so existing events have no
	 * message and nothing is sent for them, and the thank-you deliveries
	 * table starts empty (#2548). The 3.61.0 checkout rejections table
	 * starts empty too: nothing is recorded before the upgrade (#2583).
	 * The 3.62.0 ticket refunds table starts empty: no ticket was refunded
	 * through Fair Events before (#2469). The 3.63.0 refund columns
	 * (scope, activity_id, active_activity_id) default every existing row to
	 * a whole-ticket refund, which is what each one is (#2637). The 3.64.0
	 * ticket type kind column defaults to 'standard', so every existing ticket
	 * type keeps its behaviour, and the "A la carta" activity tables start
	 * empty (#2600). The 3.65.0 ticket option booking_closed column
	 * defaults to open; migrate_to_3_65_0() backfills it from the retired
	 * schedule column (#2703). The 3.67.0 attendance_removed_at columns
	 * start NULL and the registration removals table empty: earlier
	 * deletions left nothing to mark or follow (#2927). The 3.68.0 ticket
	 * moves table starts empty: only moves requested after the upgrade
	 * leave a receipt (#2952). So does the 3.69.0 ticket creations table
	 * (#2955). The 3.70.0 participant link states default to 'unknown':
	 * nobody recorded why older empty links are empty (#2943). The 3.71.0
	 * ticket assignments table starts empty: only changes of holder requested
	 * after the upgrade leave a receipt (#2956). So does the 3.72.0 ticket
	 * activity changes table (#2957).
	 *
	 * @return string[] Statements for dbDelta().
	 */
	private static function table_statements() {
		return array(
			Schema::get_event_dates_table_sql(),
			Schema::get_deleted_series_dates_table_sql(),
			Schema::get_event_sources_table_sql(),
			Schema::get_event_venues_table_sql(),
			Schema::get_event_date_categories_table_sql(),
			Schema::get_event_date_posts_table_sql(),
			Schema::get_group_pricing_rules_table_sql(),
			Schema::get_ticket_types_table_sql(),
			Schema::get_ticket_sale_periods_table_sql(),
			Schema::get_ticket_prices_table_sql(),
			Schema::get_group_permission_rules_table_sql(),
			Schema::get_event_date_settings_table_sql(),
			Schema::get_ticket_options_table_sql(),
			Schema::get_ticket_type_group_restrictions_table_sql(),
			Schema::get_ticket_option_prices_table_sql(),
			Schema::get_ticket_type_activities_table_sql(),
			Schema::get_ticket_type_activity_prices_table_sql(),
			Schema::get_signups_table_sql(),
			Schema::get_tickets_table_sql(),
			Schema::get_capacity_overrides_table_sql(),
			Schema::get_ticket_activities_table_sql(),
			Schema::get_checkout_keys_table_sql(),
			Schema::get_schedule_items_table_sql(),
			Schema::get_signup_payment_links_table_sql(),
			Schema::get_payment_shadow_work_table_sql(),
			Schema::get_payment_history_findings_table_sql(),
			Schema::get_payment_history_audit_table_sql(),
			Schema::get_ticket_transfers_table_sql(),
			Schema::get_thank_you_deliveries_table_sql(),
			Schema::get_checkout_rejections_table_sql(),
			Schema::get_ticket_refunds_table_sql(),
			Schema::get_registration_removals_table_sql(),
			Schema::get_ticket_moves_table_sql(),
			Schema::get_ticket_creations_table_sql(),
			Schema::get_ticket_assignments_table_sql(),
			Schema::get_ticket_activity_changes_table_sql(),
		);
	}

	/**
	 * Create or update every current table with dbDelta().
	 *
	 * The dbDelta() call adds missing tables and columns but never drops one,
	 * so the legacy columns that later migrations consume stay in place until those
	 * migrations remove them.
	 *
	 * @return bool True when every table exists afterwards.
	 */
	private static function create_tables() {
		global $wpdb;

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		$created = true;
		foreach ( self::table_statements() as $sql ) {
			dbDelta( $sql );

			preg_match( '/CREATE TABLE (\S+)/', $sql, $matches );
			if ( null === $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $matches[1] ) ) ) ) {
				$created = false;
			}
		}

		return $created;
	}

	/**
	 * Run the migrations an existing installation still needs after its
	 * tables were created or updated, then record the reached version.
	 *
	 * @param string $current_version Version stored before this run.
	 * @return void
	 */
	private static function run_install_migrations( $current_version ) {
		// Run migration if upgrading from pre-1.0.0.
		if ( version_compare( $current_version, '1.0.0', '<' ) ) {
			self::migrate_to_1_0_0();
		}

		// Versions 1.2.0 (gallery taxonomy to table), 1.3.0 and 1.4.0 (photo
		// likes) and 2.9.0 (event_date_id on event photos) belonged to the
		// retired gallery feature. They no longer run, so neither fresh
		// installs nor old upgrades recreate its data; 3.36.0 drops the tables.

		// Run migration if upgrading from pre-1.5.0 (add recurrence columns to event_dates).
		if ( version_compare( $current_version, '1.5.0', '<' ) ) {
			self::migrate_to_1_5_0();
		}

		// Run migration if upgrading from pre-1.6.0 (add rrule column to event_dates).
		if ( version_compare( $current_version, '1.6.0', '<' ) ) {
			self::migrate_to_1_6_0();
		}

		// Run migration if upgrading from pre-1.7.0 (add venue_id column to event_dates).
		if ( version_compare( $current_version, '1.7.0', '<' ) ) {
			self::migrate_to_1_7_0();
		}

		// Run migration if upgrading from pre-1.8.0 (add new venue fields).
		if ( version_compare( $current_version, '1.8.0', '<' ) ) {
			self::migrate_to_1_8_0();
		}

		// Run migration if upgrading from pre-1.9.0 (add instagram_handle to venues).
		if ( version_compare( $current_version, '1.9.0', '<' ) ) {
			self::migrate_to_1_9_0();
		}

		// Run migration if upgrading from pre-2.0.0 (add flexible event dates).
		if ( version_compare( $current_version, '2.0.0', '<' ) ) {
			self::migrate_to_2_0_0();
		}

		// Version 2.1.0 - Event date categories junction table (no data migration needed, table created by dbDelta).

		// Run migration if upgrading from pre-2.2.0 (populate event_date_posts junction table).
		if ( version_compare( $current_version, '2.2.0', '<' ) ) {
			self::migrate_to_2_2_0();
		}

		// Run migration if upgrading from pre-2.3.0 (add website_url to venues).
		if ( version_compare( $current_version, '2.3.0', '<' ) ) {
			self::migrate_to_2_3_0();
		}

		// Run migration if upgrading from pre-2.4.0 (add page_id to event_sources).
		if ( version_compare( $current_version, '2.4.0', '<' ) ) {
			self::migrate_to_2_4_0();
		}

		// Version 2.5.0 - Group pricing rules table (no data migration needed, table created by dbDelta).

		// Run migration if upgrading from pre-2.6.0 (add capacity to event_dates).
		// Version 2.8.0 - Group permission rules table (no data migration needed, table created by dbDelta).
		if ( version_compare( $current_version, '2.6.0', '<' ) ) {
			self::migrate_to_2_6_0();
		}

		// Version 2.6.0 - Ticket tables (no data migration needed, tables created by dbDelta).

		// Run migration if upgrading from pre-2.7.0 (add exdates to event_dates).
		if ( version_compare( $current_version, '2.7.0', '<' ) ) {
			self::migrate_to_2_7_0();
		}

		// Version 3.0.0 - Event date settings table (no data migration needed, table created by dbDelta).

		// Run migration if upgrading from pre-3.1.0 (add signup_price to event_dates).
		if ( version_compare( $current_version, '3.1.0', '<' ) ) {
			self::migrate_to_3_1_0();
		}

		// Run migration if upgrading from pre-3.2.0 (add seats_per_ticket to ticket_types).
		if ( version_compare( $current_version, '3.2.0', '<' ) ) {
			self::migrate_to_3_2_0();
		}

		// Version 3.3.0 - Ticket options table (no data migration needed, table created by dbDelta).

		// Version 3.4.0 - Ticket type group restrictions table (no data migration needed, table created by dbDelta).

		// Run migration if upgrading from pre-3.5.0 (add invitation_only to ticket_types).
		if ( version_compare( $current_version, '3.5.0', '<' ) ) {
			self::migrate_to_3_5_0();
		}

		// Version 3.5.0 - Invitation tokens table (no data migration needed, table created by dbDelta).

		// Run migration if upgrading from pre-3.6.0 (add short_name to ticket_options).
		if ( version_compare( $current_version, '3.6.0', '<' ) ) {
			self::migrate_to_3_6_0();
		}

		// Run migration if upgrading from pre-3.7.0 (add discounted_price to ticket_options).
		if ( version_compare( $current_version, '3.7.0', '<' ) ) {
			self::migrate_to_3_7_0();
		}

		// Run migration if upgrading from pre-3.8.0 (add capacity to ticket_options).
		if ( version_compare( $current_version, '3.8.0', '<' ) ) {
			self::migrate_to_3_8_0();
		}

		// Run migration if upgrading from pre-3.9.0 (add derive_price_from_sale_period to ticket_options).
		// Version 3.9.0 - Ticket option prices table (no data migration needed, table created by dbDelta).
		if ( version_compare( $current_version, '3.9.0', '<' ) ) {
			self::migrate_to_3_9_0();
		}

		// Run migration if upgrading from pre-3.10.0 (add minimum_activities to ticket_types).
		if ( version_compare( $current_version, '3.10.0', '<' ) ) {
			self::migrate_to_3_10_0();
		}

		// Run migration if upgrading from pre-3.11.0 (drop theme_image_id from event_dates).
		if ( version_compare( $current_version, '3.11.0', '<' ) ) {
			self::migrate_to_3_11_0();
		}

		// Run migration if upgrading from pre-3.12.0 (add address column to event_dates).
		if ( version_compare( $current_version, '3.12.0', '<' ) ) {
			self::migrate_to_3_12_0();
		}

		// Run migration if upgrading from pre-3.13.0 (add disable_at column to ticket_types).
		if ( version_compare( $current_version, '3.13.0', '<' ) ) {
			self::migrate_to_3_13_0();
		}

		// Run migration if upgrading from pre-3.14.0 (add recurrence_scope to ticket_types).
		if ( version_compare( $current_version, '3.14.0', '<' ) ) {
			self::migrate_to_3_14_0();
		}

		// Version 3.15.0 - Signups table (no data migration needed, table created by dbDelta).

		// Run migration if upgrading from pre-3.16.0 (drop google_maps_link from venues).
		if ( version_compare( $current_version, '3.16.0', '<' ) ) {
			self::migrate_to_3_16_0();
		}

		// Run migration if upgrading from pre-3.17.0 (add disabled to ticket_types).
		if ( version_compare( $current_version, '3.17.0', '<' ) ) {
			self::migrate_to_3_17_0();
		}

		// Run migration if upgrading from pre-3.18.0 (backfill venue_id/address on generated occurrences).
		if ( version_compare( $current_version, '3.18.0', '<' ) ) {
			self::migrate_to_3_18_0();
		}

		// Run migration if upgrading from pre-3.19.0 (add recurrence_anchor to event_dates).
		if ( version_compare( $current_version, '3.19.0', '<' ) ) {
			self::migrate_to_3_19_0();
		}

		// Run migration if upgrading from pre-3.20.0 (add multiple_instances scope + minimum_instances to ticket_types).
		if ( version_compare( $current_version, '3.20.0', '<' ) ) {
			self::migrate_to_3_20_0();
		}

		// Run migration if upgrading from pre-3.21.0 (drop seats_per_ticket from ticket_types).
		if ( version_compare( $current_version, '3.21.0', '<' ) ) {
			self::migrate_to_3_21_0();
		}

		// Run migration if upgrading from pre-3.22.0 (status + recurrence_mode, materialize exdates, NULL-inherit).
		if ( version_compare( $current_version, '3.22.0', '<' ) ) {
			self::migrate_to_3_22_0();
		}

		// Run migration if upgrading from pre-3.23.0 (drop orphaned start-of-week option).
		if ( version_compare( $current_version, '3.23.0', '<' ) ) {
			self::migrate_to_3_23_0();
		}

		// Run migration if upgrading from pre-3.24.0 (add participant_id to signups).
		if ( version_compare( $current_version, '3.24.0', '<' ) ) {
			self::migrate_to_3_24_0();
		}

		// Run migration if upgrading from pre-3.25.0 (allow NULL sale_start/sale_end).
		if ( version_compare( $current_version, '3.25.0', '<' ) ) {
			self::migrate_to_3_25_0();
		}

		// Run migration if upgrading from pre-3.26.0 (drop invitation-only gating).
		if ( version_compare( $current_version, '3.26.0', '<' ) ) {
			self::migrate_to_3_26_0();
		}

		// Run migration if upgrading from pre-3.27.0 (drop signup_price from event_dates).
		if ( version_compare( $current_version, '3.27.0', '<' ) ) {
			self::migrate_to_3_27_0();
		}

		// Run migration if upgrading from pre-3.28.0 (add attendance_mode/joining_link).
		if ( version_compare( $current_version, '3.28.0', '<' ) ) {
			self::migrate_to_3_28_0();
		}

		if ( version_compare( $current_version, '3.29.0', '<' ) ) {
			self::migrate_to_3_29_0();
		}

		if ( version_compare( $current_version, '3.30.0', '<' ) ) {
			self::migrate_to_3_30_0();
		}

		if ( version_compare( $current_version, '3.31.0', '<' ) ) {
			self::migrate_to_3_31_0();
		}

		if ( version_compare( $current_version, '3.32.0', '<' ) ) {
			self::migrate_to_3_32_0();
		}

		if ( version_compare( $current_version, '3.33.0', '<' ) ) {
			self::migrate_to_3_33_0();
		}

		if ( version_compare( $current_version, '3.34.0', '<' ) ) {
			self::migrate_to_3_34_0();
		}

		if ( version_compare( $current_version, '3.35.0', '<' ) ) {
			self::migrate_to_3_35_0();
		}

		// Only record 3.36.0 once the gallery cleanup succeeded, so a partial
		// failure is retried by the next maybe_upgrade().
		$gallery_removed = true;
		if ( version_compare( $current_version, '3.36.0', '<' ) ) {
			$gallery_removed = self::migrate_to_3_36_0();
		}

		if ( version_compare( $current_version, '3.41.0', '<' ) ) {
			self::migrate_to_3_41_0();
		}

		// Only record 3.44.0 once the add-on collaborator table is gone, so a
		// failed drop is retried by the next maybe_upgrade().
		$addon_collaborators_removed = true;
		if ( version_compare( $current_version, '3.44.0', '<' ) ) {
			$addon_collaborators_removed = self::migrate_to_3_44_0();
		}

		// Only record 3.45.0 once every event date has its canonical timing, so
		// an interrupted backfill resumes on the next maybe_upgrade().
		$timing_backfilled = true;
		if ( version_compare( $current_version, '3.45.0', '<' ) ) {
			$timing_backfilled = self::migrate_to_3_45_0();
		}

		// Only record 3.46.0 once every occurrence's overrides are detected, so
		// an interrupted run resumes on the next maybe_upgrade(). Detection reads
		// the canonical timing, so it waits for the 3.45.0 backfill.
		$overrides_detected = true;
		if ( version_compare( $current_version, '3.46.0', '<' ) ) {
			$overrides_detected = $timing_backfilled && self::migrate_to_3_46_0();
		}

		// Only record 3.47.0 once the legacy datetime columns are gone, so a
		// failed drop is retried by the next maybe_upgrade(). The drop waits
		// for every earlier timing step.
		$legacy_timing_retired = true;
		if ( version_compare( $current_version, '3.47.0', '<' ) ) {
			$legacy_timing_retired = $timing_backfilled && $overrides_detected && self::migrate_to_3_47_0();
		}

		if ( version_compare( $current_version, '3.54.0', '<' ) ) {
			self::migrate_to_3_54_0();
		}

		if ( version_compare( $current_version, '3.55.0', '<' ) ) {
			self::migrate_to_3_55_0();
		}

		// Only record 3.59.0 once no sale alert settings in the former format
		// are left, so a failed rewrite is retried on the next maybe_upgrade().
		$sale_alerts_upgraded = true;
		if ( version_compare( $current_version, '3.59.0', '<' ) ) {
			$sale_alerts_upgraded = \FairEvents\Notifications\SaleAlertSettings::upgrade_format();
		}

		// Only record 3.65.0 once every schedule entry has its own title,
		// every legacy booking restriction is on its ticket option, and the
		// retired schedule columns are gone, so an interrupted or blocked
		// upgrade resumes on the next maybe_upgrade().
		$program_migrated = true;
		if ( version_compare( $current_version, '3.65.0', '<' ) ) {
			$program_migrated = self::migrate_to_3_65_0();
		}

		// Update database version.
		Schema::update_db_version( self::version_to_record( $gallery_removed, $addon_collaborators_removed, $timing_backfilled, $overrides_detected, $legacy_timing_retired, $sale_alerts_upgraded, $program_migrated ) );
	}

	/**
	 * Version to store after an install run.
	 *
	 * Stops just below the earliest cleanup that failed, so that cleanup and
	 * everything after it run again on the next maybe_upgrade().
	 *
	 * @param bool $gallery_removed             Whether the 3.36.0 cleanup succeeded.
	 * @param bool $addon_collaborators_removed Whether the 3.44.0 cleanup succeeded.
	 * @param bool $timing_backfilled           Whether the 3.45.0 timing backfill completed.
	 * @param bool $overrides_detected          Whether the 3.46.0 override detection completed.
	 * @param bool $legacy_timing_retired       Whether the 3.47.0 legacy column removal completed.
	 * @param bool $sale_alerts_upgraded        Whether the 3.59.0 sale alert settings rewrite completed.
	 * @param bool $program_migrated            Whether the 3.65.0 program migration completed.
	 * @return string Database version.
	 */
	private static function version_to_record( $gallery_removed, $addon_collaborators_removed, $timing_backfilled = true, $overrides_detected = true, $legacy_timing_retired = true, $sale_alerts_upgraded = true, $program_migrated = true ) {
		if ( ! $gallery_removed ) {
			return '3.35.0';
		}
		if ( ! $addon_collaborators_removed ) {
			return '3.43.0';
		}
		if ( ! $timing_backfilled ) {
			return '3.44.0';
		}
		if ( ! $overrides_detected ) {
			return '3.45.0';
		}
		if ( ! $legacy_timing_retired ) {
			return '3.46.0';
		}
		if ( ! $sale_alerts_upgraded ) {
			return '3.58.0';
		}
		if ( ! $program_migrated ) {
			return '3.64.0';
		}
		return Schema::DB_VERSION;
	}

	/**
	 * Check if database needs upgrade
	 *
	 * @return bool True if upgrade is needed.
	 */
	public static function needs_upgrade() {
		$current_version = Schema::get_db_version();
		return version_compare( $current_version, Schema::DB_VERSION, '<' );
	}

	/**
	 * Run database upgrades if needed.
	 *
	 * @return void
	 */
	public static function maybe_upgrade() {
		if ( self::needs_upgrade() ) {
			self::install();
		}
	}

	/**
	 * Migrate to version 1.0.0 - Create event dates table and migrate data
	 *
	 * @return void
	 */
	private static function migrate_to_1_0_0() {
		self::migrate_from_postmeta();
	}

	/**
	 * Migrate event dates from postmeta to custom table
	 *
	 * @return void
	 */
	private static function migrate_from_postmeta() {
		// Get all fair_event posts.
		$events = get_posts(
			array(
				'post_type'      => 'fair_event',
				'posts_per_page' => -1,
				'post_status'    => 'any',
			)
		);

		$migrated = 0;
		$skipped  = 0;

		foreach ( $events as $event ) {
			// Check if already migrated.
			$existing = self::check_event_dates_exists( $event->ID );
			if ( $existing ) {
				++$skipped;
				continue;
			}

			// Read from postmeta.
			$start   = get_post_meta( $event->ID, 'event_start', true );
			$end     = get_post_meta( $event->ID, 'event_end', true );
			$all_day = get_post_meta( $event->ID, 'event_all_day', true );

			if ( $start ) {
				// Insert directly into table (don't use EventDates model to avoid circular dependency during migration).
				self::insert_event_date( $event->ID, $start, $end, $all_day );
				++$migrated;
			}
		}
	}

	/**
	 * Check if event dates record exists
	 *
	 * @param int $event_id Event post ID.
	 * @return bool True if exists.
	 */
	private static function check_event_dates_exists( $event_id ) {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		$count = $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i WHERE event_id = %d',
				$table_name,
				$event_id
			)
		);

		return $count > 0;
	}

	/**
	 * Insert event date record
	 *
	 * @param int    $event_id Event post ID.
	 * @param string $start    Start datetime.
	 * @param string $end      End datetime.
	 * @param bool   $all_day  All day flag.
	 * @return void
	 */
	private static function insert_event_date( $event_id, $start, $end, $all_day ) {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		$wpdb->insert(
			$table_name,
			array_merge(
				array( 'event_id' => $event_id ),
				EventTiming::columns( EventTiming::from_datetimes( $start, $end, $all_day ) )
			),
			array_merge( array( '%d' ), EventTiming::column_formats() )
		);
	}

	/**
	 * Migrate to version 1.5.0 - Add recurrence columns to event_dates table.
	 *
	 * @return void
	 */
	private static function migrate_to_1_5_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		// Check if occurrence_type column already exists.
		$occurrence_type_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'occurrence_type' )
			)
		);

		if ( empty( $occurrence_type_exists ) ) {
			// Add occurrence_type column.
			$wpdb->query(
				$wpdb->prepare(
					"ALTER TABLE %i ADD COLUMN occurrence_type VARCHAR(20) NOT NULL DEFAULT 'single' AFTER all_day",
					$table_name
				)
			);

			// Add index for occurrence_type.
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD KEY idx_occurrence_type (occurrence_type)',
					$table_name
				)
			);
		}

		// Check if master_id column already exists.
		$master_id_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'master_id' )
			)
		);

		if ( empty( $master_id_exists ) ) {
			// Add master_id column.
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN master_id BIGINT UNSIGNED DEFAULT NULL AFTER occurrence_type',
					$table_name
				)
			);

			// Add index for master_id.
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD KEY idx_master_id (master_id)',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 1.6.0 - Add rrule column to event_dates table.
	 *
	 * @return void
	 */
	private static function migrate_to_1_6_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		// Check if rrule column already exists.
		$rrule_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'rrule' )
			)
		);

		if ( empty( $rrule_exists ) ) {
			// Add rrule column.
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN rrule VARCHAR(255) DEFAULT NULL AFTER master_id',
					$table_name
				)
			);

			// Add index for rrule.
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD KEY idx_rrule (rrule(100))',
					$table_name
				)
			);
		}

		// Migrate existing data from post meta to table.
		self::migrate_rrule_from_postmeta();
	}

	/**
	 * Migrate RRULE data from postmeta to event_dates table.
	 *
	 * @return void
	 */
	private static function migrate_rrule_from_postmeta() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		// Get all events with event_recurrence meta.
		$events_with_recurrence = $wpdb->get_results(
			"SELECT post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = 'event_recurrence' AND meta_value != ''"
		);

		if ( empty( $events_with_recurrence ) ) {
			return;
		}

		foreach ( $events_with_recurrence as $row ) {
			$event_id = (int) $row->post_id;
			$rrule    = $row->meta_value;

			// Update the master/single row with the rrule.
			$wpdb->query(
				$wpdb->prepare(
					"UPDATE %i SET rrule = %s WHERE event_id = %d AND occurrence_type IN ('single', 'master')",
					$table_name,
					$rrule,
					$event_id
				)
			);
		}
	}

	/**
	 * Migrate to version 1.7.0 - Add venue_id column to event_dates table.
	 *
	 * @return void
	 */
	private static function migrate_to_1_7_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		// Check if venue_id column already exists.
		$venue_id_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'venue_id' )
			)
		);

		if ( empty( $venue_id_exists ) ) {
			// Add venue_id column.
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN venue_id BIGINT UNSIGNED DEFAULT NULL AFTER rrule',
					$table_name
				)
			);

			// Add index for venue_id.
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD KEY idx_venue_id (venue_id)',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 1.8.0 - Add new venue fields (google_maps_link, latitude, longitude, facebook_page_link).
	 *
	 * @return void
	 */
	private static function migrate_to_1_8_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_venues';

		// Check if google_maps_link column already exists.
		$google_maps_link_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'google_maps_link' )
			)
		);

		if ( empty( $google_maps_link_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN google_maps_link TEXT AFTER address',
					$table_name
				)
			);
		}

		// Check if latitude column already exists.
		$latitude_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'latitude' )
			)
		);

		if ( empty( $latitude_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN latitude VARCHAR(20) DEFAULT NULL AFTER google_maps_link',
					$table_name
				)
			);
		}

		// Check if longitude column already exists.
		$longitude_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'longitude' )
			)
		);

		if ( empty( $longitude_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN longitude VARCHAR(20) DEFAULT NULL AFTER latitude',
					$table_name
				)
			);
		}

		// Check if facebook_page_link column already exists.
		$facebook_page_link_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'facebook_page_link' )
			)
		);

		if ( empty( $facebook_page_link_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN facebook_page_link TEXT AFTER longitude',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 1.9.0 - Add instagram_handle to venues table.
	 *
	 * @return void
	 */
	private static function migrate_to_1_9_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_venues';

		// Check if instagram_handle column already exists.
		$instagram_handle_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'instagram_handle' )
			)
		);

		if ( empty( $instagram_handle_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN instagram_handle VARCHAR(255) DEFAULT NULL AFTER facebook_page_link',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 2.2.0 - Populate event_date_posts junction table from existing event_id values.
	 *
	 * @return void
	 */
	private static function migrate_to_2_2_0() {
		global $wpdb;

		$dates_table = $wpdb->prefix . 'fair_event_dates';
		$posts_table = $wpdb->prefix . 'fair_event_date_posts';

		// Populate junction table from existing event_id values.
		$wpdb->query(
			$wpdb->prepare(
				'INSERT IGNORE INTO %i (event_date_id, post_id) SELECT id, event_id FROM %i WHERE event_id IS NOT NULL',
				$posts_table,
				$dates_table
			)
		);
	}

	/**
	 * Migrate to version 2.0.0 - Add flexible event dates (title, external_url, link_type).
	 *
	 * @return void
	 */
	private static function migrate_to_2_0_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		// Make event_id nullable.
		$wpdb->query(
			$wpdb->prepare(
				'ALTER TABLE %i MODIFY COLUMN event_id BIGINT UNSIGNED DEFAULT NULL',
				$table_name
			)
		);

		// Check if title column already exists.
		$title_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'title' )
			)
		);

		if ( empty( $title_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN title VARCHAR(255) DEFAULT NULL AFTER rrule',
					$table_name
				)
			);
		}

		// Check if external_url column already exists.
		$external_url_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'external_url' )
			)
		);

		if ( empty( $external_url_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN external_url TEXT DEFAULT NULL AFTER title',
					$table_name
				)
			);
		}

		// Check if link_type column already exists.
		$link_type_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'link_type' )
			)
		);

		if ( empty( $link_type_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					"ALTER TABLE %i ADD COLUMN link_type VARCHAR(20) NOT NULL DEFAULT 'post' AFTER external_url",
					$table_name
				)
			);

			// Add index for link_type.
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD KEY idx_link_type (link_type)',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 2.3.0 - Add website_url to venues table.
	 *
	 * @return void
	 */
	private static function migrate_to_2_3_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_venues';

		// Check if website_url column already exists.
		$website_url_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'website_url' )
			)
		);

		if ( empty( $website_url_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN website_url TEXT AFTER instagram_handle',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 2.4.0 - Add page_id to event_sources table.
	 *
	 * @return void
	 */
	private static function migrate_to_2_4_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_sources';

		// Check if page_id column already exists.
		$page_id_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'page_id' )
			)
		);

		if ( empty( $page_id_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN page_id BIGINT UNSIGNED DEFAULT NULL AFTER enabled',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 2.6.0 - Add capacity column to event_dates table.
	 *
	 * @return void
	 */
	private static function migrate_to_2_6_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		// Check if capacity column already exists.
		$capacity_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'capacity' )
			)
		);

		if ( empty( $capacity_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN capacity INT UNSIGNED DEFAULT NULL AFTER theme_image_id',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 2.7.0 - Add exdates column to event_dates table.
	 *
	 * @return void
	 */
	private static function migrate_to_2_7_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		// Check if exdates column already exists.
		$exdates_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'exdates' )
			)
		);

		if ( empty( $exdates_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN exdates TEXT DEFAULT NULL AFTER rrule',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.1.0 - Add signup_price column to event_dates table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_1_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'signup_price' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN signup_price DECIMAL(10,2) DEFAULT NULL AFTER capacity',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.2.0 - Add seats_per_ticket column to ticket_types table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_2_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_types';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'seats_per_ticket' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN seats_per_ticket INT UNSIGNED NOT NULL DEFAULT 1 AFTER capacity',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.5.0 - Add invitation_only column to ticket_types table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_5_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_types';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'invitation_only' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN invitation_only TINYINT(1) NOT NULL DEFAULT 0 AFTER seats_per_ticket',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.6.0 - Add short_name column to ticket_options table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_6_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_options';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'short_name' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN short_name VARCHAR(255) DEFAULT NULL AFTER name',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.7.0 - Add discounted_price column to ticket_options table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_7_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_options';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'discounted_price' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN discounted_price DECIMAL(10,2) DEFAULT NULL AFTER price',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.8.0 - Add capacity column to ticket_options table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_8_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_options';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'capacity' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN capacity INT UNSIGNED DEFAULT NULL AFTER discounted_price',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.9.0 - Add derive_price_from_sale_period column to ticket_options table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_9_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_options';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'derive_price_from_sale_period' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN derive_price_from_sale_period TINYINT(1) NOT NULL DEFAULT 0 AFTER capacity',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.10.0 - Add minimum_activities column to ticket_types table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_10_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_types';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'minimum_activities' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN minimum_activities INT UNSIGNED NOT NULL DEFAULT 0 AFTER invitation_only',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.11.0 - Drop theme_image_id column from event_dates table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_11_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'theme_image_id' )
			)
		);

		if ( ! empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i DROP COLUMN theme_image_id',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.13.0 - Add disable_at column to ticket_types table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_13_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_types';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'disable_at' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN disable_at DATETIME DEFAULT NULL AFTER minimum_activities',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.14.0 - Add recurrence_scope column to ticket_types table.
	 *
	 * Defaults all existing rows to 'single_instance' so behaviour is unchanged.
	 *
	 * @return void
	 */
	private static function migrate_to_3_14_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_types';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'recurrence_scope' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					"ALTER TABLE %i ADD COLUMN recurrence_scope ENUM('single_instance','whole_series') NOT NULL DEFAULT 'single_instance' AFTER disable_at",
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.16.0 - Drop google_maps_link column from venues table.
	 *
	 * The link is now computed at runtime from latitude/longitude or address.
	 *
	 * @return void
	 */
	private static function migrate_to_3_16_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_venues';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'google_maps_link' )
			)
		);

		if ( ! empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i DROP COLUMN google_maps_link',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.17.0 - Add disabled column to ticket_types table.
	 *
	 * @return void
	 */
	private static function migrate_to_3_17_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_types';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'disabled' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN disabled TINYINT(1) NOT NULL DEFAULT 0 AFTER recurrence_scope',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.18.0 - Backfill venue_id/address on generated children.
	 *
	 * Generated children created before venue propagation existed (pre-fd19c2b5,
	 * 2026-06-05), or whose master had a venue assigned after the children were
	 * created, may have venue_id = NULL even when the master has a venue. The
	 * read-time fallback in SelectedOccurrence handles display going forward;
	 * this backfill makes the stored data consistent for any code that queries
	 * children directly without going through SelectedOccurrence.
	 *
	 * @return void
	 */
	private static function migrate_to_3_18_0() {
		global $wpdb;

		$table = $wpdb->prefix . 'fair_event_dates';

		// Copy venue_id from master to generated children where child value is NULL.
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i c
				JOIN %i m ON c.master_id = m.id
				SET c.venue_id = m.venue_id
				WHERE c.occurrence_type = %s
				  AND c.venue_id IS NULL
				  AND m.venue_id IS NOT NULL',
				$table,
				$table,
				'generated'
			)
		);

		// Copy address from master to generated children where child value is NULL.
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i c
				JOIN %i m ON c.master_id = m.id
				SET c.address = m.address
				WHERE c.occurrence_type = %s
				  AND c.address IS NULL
				  AND m.address IS NOT NULL',
				$table,
				$table,
				'generated'
			)
		);
	}

	/**
	 * Migrate to version 3.19.0 - Add recurrence_anchor column to event_dates table.
	 *
	 * Stores the originally-generated date for each master/generated row so
	 * a time-of-day or whole-series shift can match existing rows by anchor
	 * date and update them in place rather than delete+recreate.
	 *
	 * @return void
	 */
	private static function migrate_to_3_19_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'recurrence_anchor' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN recurrence_anchor DATE DEFAULT NULL AFTER address',
					$table_name
				)
			);

			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD KEY idx_recurrence_anchor (recurrence_anchor)',
					$table_name
				)
			);
		}

		// Backfill anchor for existing master/generated rows from their stored
		// start date: the legacy column on tables that still have it, the
		// canonical one on tables created after 3.47.0.
		$start_sql = self::column_exists( $table_name, 'start_datetime' ) ? 'DATE(start_datetime)' : 'start_date';
		$wpdb->query(
			$wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $start_sql is one of two fixed expressions.
				"UPDATE %i SET recurrence_anchor = {$start_sql} WHERE recurrence_anchor IS NULL AND occurrence_type IN ('master', 'generated')",
				$table_name
			)
		);
	}

	/**
	 * Migrate to version 3.20.0 - Add multiple_instances recurrence scope + minimum_instances column.
	 *
	 * Widens the recurrence_scope ENUM to allow 'multiple_instances' and adds the
	 * minimum_instances column that stores the required occurrence count for that scope.
	 *
	 * @return void
	 */
	private static function migrate_to_3_20_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_types';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'minimum_instances' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN minimum_instances INT UNSIGNED NOT NULL DEFAULT 0 AFTER recurrence_scope',
					$table_name
				)
			);
		}

		// Widen the ENUM to include 'multiple_instances'; idempotent, safe to re-run.
		$wpdb->query(
			$wpdb->prepare(
				"ALTER TABLE %i MODIFY COLUMN recurrence_scope ENUM('single_instance','whole_series','multiple_instances') NOT NULL DEFAULT 'single_instance'",
				$table_name
			)
		);
	}

	/**
	 * Migrate to version 3.21.0 - Drop seats_per_ticket column from ticket_types table.
	 *
	 * The seats-per-ticket feature has been removed; every ticket now counts as one seat.
	 *
	 * @return void
	 */
	private static function migrate_to_3_21_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_types';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'seats_per_ticket' )
			)
		);

		if ( ! empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i DROP COLUMN seats_per_ticket',
					$table_name
				)
			);
		}
	}

	/**
	 * Check whether a column exists on a table.
	 *
	 * @param string $table_name  Fully-prefixed table name.
	 * @param string $column_name Column name.
	 * @return bool True if the column exists.
	 */
	private static function column_exists( $table_name, $column_name ) {
		global $wpdb;

		$result = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( $column_name )
			)
		);

		return ! empty( $result );
	}

	/**
	 * Migrate to version 3.22.0 - Materialize cancellations, NULL-inherit instance
	 * fields, explicit recurrence_mode.
	 *
	 * Replaces the `exdates` CSV blob on masters with real `status='cancelled'`
	 * child rows (so cancelled occurrences get an id, can be queried, and cancel/
	 * restore is a status flip instead of a destructive delete), switches
	 * inheritable instance fields (title, venue_id, address, link_type,
	 * external_url, capacity, signup_price) to NULL-means-inherit instead of
	 * copy-propagated values, and adds an explicit `recurrence_mode` column so
	 * series shape is stored rather than inferred from an empty `rrule`.
	 *
	 * @return void
	 */
	private static function migrate_to_3_22_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		if ( ! self::column_exists( $table_name, 'status' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					"ALTER TABLE %i ADD COLUMN status ENUM('active','cancelled') NOT NULL DEFAULT 'active' AFTER recurrence_anchor",
					$table_name
				)
			);
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD KEY idx_status (status)',
					$table_name
				)
			);
		}

		if ( ! self::column_exists( $table_name, 'recurrence_mode' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					"ALTER TABLE %i ADD COLUMN recurrence_mode ENUM('none','rule','manual') NOT NULL DEFAULT 'none' AFTER status",
					$table_name
				)
			);
		}

		// Backfill recurrence_mode on masters/singles from rrule presence; instances take their master's mode.
		$wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET recurrence_mode = 'rule' WHERE occurrence_type IN ('single', 'master') AND rrule IS NOT NULL AND rrule != ''",
				$table_name
			)
		);
		$wpdb->query(
			$wpdb->prepare(
				"UPDATE %i child JOIN %i master ON child.master_id = master.id SET child.recurrence_mode = master.recurrence_mode WHERE child.occurrence_type = 'generated'",
				$table_name,
				$table_name
			)
		);

		// Materialize exdates into real cancelled child rows before dropping the column.
		if ( self::column_exists( $table_name, 'exdates' ) ) {
			$masters = $wpdb->get_results(
				$wpdb->prepare(
					"SELECT * FROM %i WHERE occurrence_type = 'master' AND exdates IS NOT NULL AND exdates != ''",
					$table_name
				)
			);

			foreach ( $masters as $master ) {
				$exdates = array_filter( array_map( 'trim', explode( ',', $master->exdates ) ) );
				if ( empty( $exdates ) ) {
					continue;
				}

				$start    = new \DateTime( $master->start_datetime );
				$end      = $master->end_datetime ? new \DateTime( $master->end_datetime ) : clone $start;
				$duration = $start->diff( $end );

				foreach ( $exdates as $exdate ) {
					$existing = $wpdb->get_var(
						$wpdb->prepare(
							'SELECT id FROM %i WHERE master_id = %d AND recurrence_anchor = %s LIMIT 1',
							$table_name,
							$master->id,
							$exdate
						)
					);
					if ( $existing ) {
						continue;
					}

					$occ_start = \DateTime::createFromFormat( 'Y-m-d H:i:s', $exdate . ' ' . $start->format( 'H:i:s' ) );
					if ( ! $occ_start ) {
						continue;
					}
					$occ_end = ( clone $occ_start )->add( $duration );

					$wpdb->insert(
						$table_name,
						array(
							'event_id'          => $master->event_id,
							'start_datetime'    => $occ_start->format( 'Y-m-d H:i:s' ),
							'end_datetime'      => $occ_end->format( 'Y-m-d H:i:s' ),
							'all_day'           => $master->all_day,
							'occurrence_type'   => 'generated',
							'master_id'         => $master->id,
							'recurrence_anchor' => $exdate,
							'status'            => 'cancelled',
							'recurrence_mode'   => $master->recurrence_mode,
						),
						array( '%d', '%s', '%s', '%d', '%s', '%d', '%s', '%s', '%s' )
					);
				}
			}
		}

		// NULL-out instance fields that still hold a copy of their master's value;
		// genuinely different (overridden) values are left in place.
		$inheritable_fields = array( 'title', 'venue_id', 'address', 'link_type', 'external_url', 'capacity', 'signup_price' );
		foreach ( $inheritable_fields as $field ) {
			$wpdb->query(
				$wpdb->prepare(
					// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $field is from a fixed internal allowlist, not request input.
					"UPDATE %i child JOIN %i master ON child.master_id = master.id SET child.{$field} = NULL WHERE child.occurrence_type = 'generated' AND child.{$field} <=> master.{$field}",
					$table_name,
					$table_name
				)
			);
		}

		// Widen link_type to allow NULL now that instances can inherit it.
		$wpdb->query(
			$wpdb->prepare(
				'ALTER TABLE %i MODIFY COLUMN link_type VARCHAR(20) DEFAULT NULL',
				$table_name
			)
		);

		if ( self::column_exists( $table_name, 'exdates' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i DROP COLUMN exdates',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.23.0 - Drop the orphaned start-of-week option.
	 *
	 * Calendar/week-view blocks now read WordPress core's `start_of_week`
	 * option directly instead of the plugin's own copy.
	 *
	 * @return void
	 */
	private static function migrate_to_3_23_0() {
		delete_option( 'fair_events_start_of_week' );
	}

	/**
	 * Migrate to version 3.24.0 - Add participant_id column to signups table.
	 *
	 * Links each purchase record to a fair-audience Participant. Existing
	 * rows stay without one: a matching email doesn't prove who registered
	 * (REGISTRATION_PROFILE_LINKING.md).
	 *
	 * @return void
	 */
	private static function migrate_to_3_24_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_signups';

		if ( ! self::column_exists( $table_name, 'participant_id' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN participant_id BIGINT UNSIGNED DEFAULT NULL AFTER payment_expires_at',
					$table_name
				)
			);

			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD KEY idx_participant_id (participant_id)',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.25.0 - Allow NULL sale_start/sale_end on ticket
	 * sale periods.
	 *
	 * Widens the columns so an "unset" window can be stored as a true NULL
	 * instead of an eagerly-computed date, letting on-sale evaluation resolve
	 * a lazy default at read time. Additive only — existing rows keep their
	 * stored values.
	 *
	 * @return void
	 */
	private static function migrate_to_3_25_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_sale_periods';

		$wpdb->query(
			$wpdb->prepare(
				'ALTER TABLE %i MODIFY COLUMN sale_start DATETIME DEFAULT NULL',
				$table_name
			)
		);

		$wpdb->query(
			$wpdb->prepare(
				'ALTER TABLE %i MODIFY COLUMN sale_end DATETIME DEFAULT NULL',
				$table_name
			)
		);
	}

	/**
	 * Migrate to version 3.26.0 - Drop invitation-only gating.
	 *
	 * Removes the invitation-token mechanism entirely. Ticket types that were
	 * marked invitation-only are disabled rather than made public, since the
	 * gating check they relied on was already broken (see #1287) and those
	 * rows are currently invisible on the public form, not merely restricted —
	 * dropping the flag alone would silently publish them at upgrade time.
	 *
	 * @return void
	 */
	private static function migrate_to_3_26_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_ticket_types';

		if ( self::column_exists( $table_name, 'invitation_only' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'UPDATE %i SET disabled = 1 WHERE invitation_only = 1',
					$table_name
				)
			);

			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i DROP COLUMN invitation_only',
					$table_name
				)
			);
		}

		$wpdb->query(
			$wpdb->prepare(
				'DROP TABLE IF EXISTS %i',
				$wpdb->prefix . 'fair_events_invitation_tokens'
			)
		);
	}

	/**
	 * Migrate to version 3.27.0 - Drop signup_price from event_dates.
	 *
	 * The column was the flat "simple pricing" mode; pricing is now always
	 * ticket-type driven, so it is obsolete.
	 *
	 * @return void
	 */
	private static function migrate_to_3_27_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		if ( self::column_exists( $table_name, 'signup_price' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i DROP COLUMN signup_price',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.28.0 - Add explicit attendance_mode/joining_link.
	 *
	 * Replaces the inferred "external link + no location = online" heuristic
	 * with an explicit per-event-date attendance mode. The column is
	 * nullable, NULL-inherit, exactly like `link_type`/`venue_id`: existing
	 * rows (and generated occurrences that haven't overridden it) come back
	 * NULL and are treated as `in_person` by the application layer
	 * (EventLocation::resolve()), including rows the old inference currently
	 * reports as online — organizers must re-select the mode for those after
	 * upgrading. No backfill UPDATE (see #1306).
	 *
	 * @return void
	 */
	private static function migrate_to_3_28_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		if ( ! self::column_exists( $table_name, 'attendance_mode' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN attendance_mode VARCHAR(20) DEFAULT NULL AFTER link_type',
					$table_name
				)
			);
		}

		if ( ! self::column_exists( $table_name, 'joining_link' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN joining_link VARCHAR(500) DEFAULT NULL AFTER attendance_mode',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.29.0 - Track paid signups confirmed over capacity.
	 *
	 * @return void
	 */
	private static function migrate_to_3_29_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_events_signups';
		if ( ! self::column_exists( $table_name, 'over_capacity' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN over_capacity TINYINT(1) NOT NULL DEFAULT 0 AFTER participant_id',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.30.0 - Allow undated event placeholders.
	 *
	 * Tables created after 3.47.0 never had the legacy column and already
	 * allow undated rows through the canonical timing columns.
	 *
	 * @return void
	 */
	private static function migrate_to_3_30_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';
		if ( ! self::column_exists( $table_name, 'start_datetime' ) ) {
			return;
		}

		$wpdb->query(
			$wpdb->prepare(
				'ALTER TABLE %i MODIFY start_datetime DATETIME DEFAULT NULL',
				$table_name
			)
		);
	}

	/**
	 * Migrate to version 3.31.0 - Repair unsupported generated statuses.
	 *
	 * @return void
	 */
	private static function migrate_to_3_31_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';
		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET status = %s WHERE occurrence_type = %s AND (status IS NULL OR status NOT IN (%s, %s))',
				$table_name,
				'active',
				'generated',
				'active',
				'cancelled'
			)
		);
	}

	/**
	 * Migrate to version 3.32.0 - Add per-ticket activity selection rules.
	 *
	 * Existing rows materialize their previous effective minimum (the larger
	 * of the type and event-date values), remain enabled, and have no maximum.
	 * Multiple-instance types remain activity-disabled.
	 *
	 * @return void
	 */
	private static function migrate_to_3_32_0() {
		global $wpdb;

		$types_table    = $wpdb->prefix . 'fair_events_ticket_types';
		$settings_table = $wpdb->prefix . 'fair_events_event_date_settings';

		if ( ! self::column_exists( $types_table, 'activities_enabled' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN activities_enabled TINYINT(1) NOT NULL DEFAULT 1 AFTER capacity',
					$types_table
				)
			);
		}

		if ( ! self::column_exists( $types_table, 'maximum_activities' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN maximum_activities INT UNSIGNED DEFAULT NULL AFTER minimum_activities',
					$types_table
				)
			);
		}

		$wpdb->query(
			$wpdb->prepare(
				"UPDATE %i AS tt
				LEFT JOIN %i AS s ON s.event_date_id = tt.event_date_id AND s.setting_key = %s
				SET tt.minimum_activities = GREATEST(tt.minimum_activities, CAST(COALESCE(s.setting_value, '0') AS UNSIGNED)),
					tt.activities_enabled = CASE WHEN tt.recurrence_scope = %s THEN 0 ELSE 1 END,
					tt.maximum_activities = NULL",
				$types_table,
				$settings_table,
				'minimum_activities',
				'multiple_instances'
			)
		);
	}

	/**
	 * Migrate to version 3.33.0 - Clear unreliable capacity warnings.
	 *
	 * Every existing warning was produced by the confirmation reconciliation
	 * introduced in 3.29.0, before active reservations were distinguished from
	 * late payments. Historical capacity cannot be reconstructed reliably.
	 *
	 * @return void
	 */
	private static function migrate_to_3_33_0() {
		global $wpdb;

		$wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET over_capacity = %d WHERE over_capacity = %d',
				$wpdb->prefix . 'fair_events_signups',
				0,
				1
			)
		);
	}

	/**
	 * Track whether a complete category selection has been saved for a date.
	 *
	 * @return void
	 */
	private static function migrate_to_3_34_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';
		$exists     = $wpdb->get_results(
			$wpdb->prepare( 'SHOW COLUMNS FROM %i LIKE %s', $table_name, 'category_selection_saved' )
		);
		if ( empty( $exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN category_selection_saved BOOLEAN NOT NULL DEFAULT 0 AFTER event_id',
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.35.0 - Backfill ticket units for existing signups.
	 *
	 * The table itself comes from dbDelta. The backfill runs in bounded
	 * WP-Cron batches tracked separately from the schema version, so large
	 * installations never do it inside this request.
	 *
	 * @return void
	 */
	private static function migrate_to_3_35_0() {
		\FairEvents\Services\TicketBackfill::start();
	}

	/**
	 * Migrate to version 3.36.0 - Remove the retired gallery feature's data.
	 *
	 * @return bool True when every cleanup step succeeded.
	 */
	private static function migrate_to_3_36_0() {
		return GalleryCleanup::run();
	}

	/**
	 * Migrate to version 3.41.0 - Publication state for event dates.
	 *
	 * Existing events stay published. The state lives on single and master
	 * rows; generated occurrences follow their master's.
	 *
	 * @return void
	 */
	private static function migrate_to_3_41_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		if ( ! self::column_exists( $table_name, 'publication_status' ) ) {
			$wpdb->query(
				$wpdb->prepare(
					"ALTER TABLE %i ADD COLUMN publication_status ENUM('publish','draft') NOT NULL DEFAULT 'publish' AFTER status, ADD KEY idx_publication_status (publication_status)",
					$table_name
				)
			);
		}
	}

	/**
	 * Migrate to version 3.44.0 - Remove add-on collaborator assignments.
	 *
	 * Drops the junction table that linked add-ons to participants. Nothing
	 * else referenced it: participants, event-level collaborators, add-ons,
	 * prices and purchases are untouched. A no-op when the table is already
	 * gone, and independent of the companion plugin being active.
	 *
	 * @return bool True when the table is gone.
	 */
	private static function migrate_to_3_44_0() {
		global $wpdb;

		return false !== $wpdb->query(
			$wpdb->prepare(
				'DROP TABLE IF EXISTS %i',
				$wpdb->prefix . 'fair_events_ticket_option_collaborators'
			)
		);
	}

	/**
	 * Rows the 3.45.0 timing backfill converts per query.
	 */
	const TIMING_BACKFILL_BATCH = 500;

	/**
	 * Migrate to version 3.45.0 - Canonical event timing (#1819).
	 *
	 * Fills `start_date`, `end_date`, `start_time` and `end_time` (added by
	 * dbDelta) from the legacy datetime columns without any timezone
	 * conversion. Timed rows keep their times, including genuine midnight;
	 * all-day rows keep their dates and get no times; a row without an end
	 * keeps its same-day meaning with no end time; undated rows stay
	 * undated. Each row is marked `timing_migrated` in the same statement,
	 * so a rerun only touches rows not converted yet and can never restore
	 * a time that was cleared afterwards.
	 *
	 * Code from 3.47.0 on writes only the canonical columns and leaves the
	 * marker at 0, so a row that already has a start date is marked without
	 * conversion. The marker column itself is added here when dbDelta no
	 * longer does, and a table without the legacy columns has nothing to
	 * convert.
	 *
	 * @return bool True when no unconverted row remains.
	 */
	private static function migrate_to_3_45_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		if ( ! self::column_exists( $table_name, 'start_datetime' ) ) {
			return true;
		}

		if ( ! self::column_exists( $table_name, 'timing_migrated' )
			&& false === $wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN timing_migrated BOOLEAN NOT NULL DEFAULT 0',
					$table_name
				)
			)
		) {
			return false;
		}

		$current = $wpdb->query(
			$wpdb->prepare(
				'UPDATE %i SET timing_migrated = 1 WHERE timing_migrated = 0 AND start_date IS NOT NULL',
				$table_name
			)
		);
		if ( false === $current ) {
			return false;
		}

		do {
			$converted = $wpdb->query(
				$wpdb->prepare(
					'UPDATE %i SET
						start_date = DATE( start_datetime ),
						end_date = CASE WHEN start_datetime IS NULL THEN NULL WHEN end_datetime IS NULL THEN DATE( start_datetime ) ELSE DATE( end_datetime ) END,
						start_time = CASE WHEN all_day = 1 OR start_datetime IS NULL THEN NULL ELSE TIME( start_datetime ) END,
						end_time = CASE WHEN all_day = 1 OR start_datetime IS NULL OR end_datetime IS NULL THEN NULL ELSE TIME( end_datetime ) END,
						timing_migrated = 1
					WHERE timing_migrated = 0
					LIMIT %d',
					$table_name,
					self::TIMING_BACKFILL_BATCH
				)
			);

			if ( false === $converted ) {
				return false;
			}
		} while ( $converted > 0 );

		$remaining = $wpdb->get_var(
			$wpdb->prepare(
				'SELECT COUNT(*) FROM %i WHERE timing_migrated = 0',
				$table_name
			)
		);

		return null !== $remaining && 0 === (int) $remaining;
	}

	/**
	 * Generated occurrences the 3.46.0 override detection reads per query.
	 */
	const OVERRIDE_DETECTION_BATCH = 500;

	/**
	 * Migrate to version 3.46.0 - Occurrence timing overrides (#1819).
	 *
	 * Series edits used to rewrite every generated occurrence's timing, so
	 * an occurrence whose timing differs from what its series generates for
	 * its anchor date was edited on its own. Each such difference becomes an
	 * override marker (`dates_override`, `times_override`, added by dbDelta)
	 * that later series edits respect. An edit that left a value equal to
	 * the series value cannot be told apart and stays inherited.
	 *
	 * Rows are read in id order, after the last one checked, so a rerun only
	 * sets markers and never clears one.
	 *
	 * @return bool True when every generated occurrence was checked.
	 */
	private static function migrate_to_3_46_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		if ( ! self::column_exists( $table_name, 'dates_override' ) || ! self::column_exists( $table_name, 'times_override' ) ) {
			return false;
		}

		$last_id = 0;
		do {
			$children = $wpdb->get_results(
				$wpdb->prepare(
					"SELECT * FROM %i WHERE occurrence_type = 'generated' AND master_id IS NOT NULL AND id > %d ORDER BY id ASC LIMIT %d",
					$table_name,
					$last_id,
					self::OVERRIDE_DETECTION_BATCH
				)
			);

			if ( ! is_array( $children ) ) {
				return false;
			}

			$master_ids = array_values( array_unique( array_map( 'intval', array_column( $children, 'master_id' ) ) ) );
			$masters    = array();
			if ( $master_ids ) {
				$master_rows = $wpdb->get_results(
					$wpdb->prepare(
						'SELECT * FROM %i WHERE id IN (' . implode( ', ', array_fill( 0, count( $master_ids ), '%d' ) ) . ')',
						array_merge( array( $table_name ), $master_ids )
					)
				);
				if ( ! is_array( $master_rows ) ) {
					return false;
				}
				foreach ( $master_rows as $master_row ) {
					$masters[ (int) $master_row->id ] = EventTiming::from_row( $master_row );
				}
			}

			foreach ( $children as $child ) {
				$last_id = (int) $child->id;
				$master  = $masters[ (int) $child->master_id ] ?? null;
				$own     = EventTiming::from_row( $child );
				$anchor  = $child->recurrence_anchor ? $child->recurrence_anchor : $own['start_date'];

				if ( ! $master || empty( $master['start_date'] ) || ! $anchor ) {
					continue;
				}

				$changed = EventTiming::changed_groups( EventTiming::for_date( $master, $anchor ), $own );
				$markers = array();
				foreach ( EventTiming::OVERRIDE_COLUMNS as $group => $column ) {
					if ( $changed[ $group ] && empty( $child->$column ) ) {
						$markers[ $column ] = 1;
					}
				}

				if ( $markers && false === $wpdb->update( $table_name, $markers, array( 'id' => $last_id ), array_fill( 0, count( $markers ), '%d' ), array( '%d' ) ) ) {
					return false;
				}
			}
			$batch_size = count( $children );
		} while ( self::OVERRIDE_DETECTION_BATCH === $batch_size );

		return true;
	}

	/**
	 * Migrate to version 3.47.0 - Retire the legacy event datetimes (#1819).
	 *
	 * Drops `start_datetime`, `end_datetime` and the `timing_migrated`
	 * marker (MySQL drops their indexes with them). The drop happens only
	 * once the 3.45.0 backfill, rerun first for rows written since, reports
	 * every row converted; otherwise the columns stay for the next run.
	 *
	 * @return bool True when no legacy timing column remains.
	 */
	private static function migrate_to_3_47_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		if ( ! self::migrate_to_3_45_0() ) {
			return false;
		}

		$drops = array();
		foreach ( array( 'start_datetime', 'end_datetime', 'timing_migrated' ) as $column ) {
			if ( self::column_exists( $table_name, $column ) ) {
				$drops[] = 'DROP COLUMN ' . $column;
			}
		}

		if ( ! $drops ) {
			return true;
		}

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- prepared here; the column names come from the fixed list above.
		return false !== $wpdb->query(
			$wpdb->prepare(
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- column names come from the fixed list above.
				'ALTER TABLE %i ' . implode( ', ', $drops ),
				$table_name
			)
		);
	}

	/**
	 * Option listing the schedule entries the 3.65.0 upgrade could not give
	 * a title, for recovery (#2703).
	 */
	const PROGRAM_UNRESOLVED_OPTION = 'fair_events_program_migration_unresolved';

	/**
	 * Migrate to version 3.65.0 - Program-first schedule (#2703).
	 *
	 * Keeps every schedule row in place, with its ID, event, times and order,
	 * so marked-group links, photo lists and other references stay attached.
	 * In bounded batches, each workshop row without a title of its own gets
	 * the name organizers saw (its ticket option's), and each workshop row
	 * marked not bookable closes its ticket option to new bookings. Both
	 * writes are idempotent and never overwrite a stored title, so a run
	 * interrupted after any batch resumes where it stopped. Only once both
	 * are verified complete are the retired bookable, description and
	 * location columns dropped; a partial drop is finished on retry.
	 *
	 * A workshop whose title cannot be resolved (its option is gone or has
	 * no name) is reported in PROGRAM_UNRESOLVED_OPTION and the error log
	 * and left as it is; the other rows are still migrated, but the
	 * columns stay and the version is not recorded until it is repaired.
	 *
	 * @return bool True once the migration is complete.
	 */
	private static function migrate_to_3_65_0() {
		global $wpdb;

		$items_table   = $wpdb->prefix . 'fair_events_schedule_items';
		$options_table = $wpdb->prefix . 'fair_events_ticket_options';

		if ( ! self::column_exists( $options_table, 'booking_closed' ) ) {
			return false;
		}

		$has_bookable = self::column_exists( $items_table, 'bookable' );
		$unresolved   = array();

		/**
		 * Filters how many schedule rows one 3.65.0 batch reads.
		 *
		 * @param int $batch_size Rows per batch.
		 */
		$batch_size = max( 1, (int) apply_filters( 'fair_events_program_migration_batch_size', 200 ) );
		$cursor     = 0;

		do {
			// Without the retired column (a retry after a partial drop) no
			// legacy restriction is left to carry over.
			$rows = $has_bookable
				? $wpdb->get_results(
					$wpdb->prepare(
						'SELECT s.id, s.event_date_id, s.ticket_option_id, s.title, s.bookable AS legacy_bookable,
							o.id AS option_id, o.name AS option_name
						FROM %i AS s
						LEFT JOIN %i AS o ON o.id = s.ticket_option_id AND o.event_date_id = s.event_date_id
						WHERE s.ticket_option_id IS NOT NULL AND s.id > %d
						ORDER BY s.id ASC
						LIMIT %d',
						$items_table,
						$options_table,
						$cursor,
						$batch_size
					)
				)
				: $wpdb->get_results(
					$wpdb->prepare(
						'SELECT s.id, s.event_date_id, s.ticket_option_id, s.title, 1 AS legacy_bookable,
							o.id AS option_id, o.name AS option_name
						FROM %i AS s
						LEFT JOIN %i AS o ON o.id = s.ticket_option_id AND o.event_date_id = s.event_date_id
						WHERE s.ticket_option_id IS NOT NULL AND s.id > %d
						ORDER BY s.id ASC
						LIMIT %d',
						$items_table,
						$options_table,
						$cursor,
						$batch_size
					)
				);
			if ( '' !== $wpdb->last_error ) {
				return false;
			}
			$rows      = (array) $rows;
			$row_count = count( $rows );

			foreach ( $rows as $row ) {
				$cursor = (int) $row->id;

				if ( null !== $row->option_id && '0' === (string) $row->legacy_bookable ) {
					$closed = $wpdb->query(
						$wpdb->prepare(
							'UPDATE %i SET booking_closed = 1 WHERE id = %d AND booking_closed = 0',
							$options_table,
							(int) $row->option_id
						)
					);
					if ( false === $closed ) {
						return false;
					}
				}

				if ( '' !== trim( (string) $row->title ) ) {
					continue;
				}

				$option = null !== $row->option_id ? (object) array( 'name' => (string) $row->option_name ) : null;
				$title  = \FairEvents\Services\EventSchedule::effective_title( $row->title, $option );
				if ( '' === trim( $title ) ) {
					$unresolved[] = array(
						'event_date_id'    => (int) $row->event_date_id,
						'schedule_item_id' => (int) $row->id,
						'ticket_option_id' => (int) $row->ticket_option_id,
						'reason'           => null === $row->option_id ? 'ticket_option_missing' : 'ticket_option_name_empty',
					);
					continue;
				}

				// Stored as-is, and only while the row still has no title.
				$titled = $wpdb->query(
					$wpdb->prepare(
						"UPDATE %i SET title = %s WHERE id = %d AND TRIM(title) = ''",
						$items_table,
						$title,
						(int) $row->id
					)
				);
				if ( false === $titled ) {
					return false;
				}
			}

			/**
			 * Fires after a 3.65.0 batch is written. Used by upgrade tests to
			 * interrupt the migration between batches.
			 *
			 * @param int $cursor ID of the last schedule row in the batch.
			 */
			do_action( 'fair_events_program_migration_batch_done', $cursor );
		} while ( $row_count === $batch_size );

		if ( $unresolved ) {
			update_option( self::PROGRAM_UNRESOLVED_OPTION, $unresolved, false );
			foreach ( $unresolved as $entry ) {
				// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- upgrade diagnostic for site operators.
				error_log(
					sprintf(
						'Fair Events 3.65.0 upgrade: schedule item %d of event date %d has no title and its ticket option %d gives none (%s). Give it a title to finish the upgrade.',
						$entry['schedule_item_id'],
						$entry['event_date_id'],
						$entry['ticket_option_id'],
						$entry['reason']
					)
				);
			}
			return false;
		}
		delete_option( self::PROGRAM_UNRESOLVED_OPTION );

		// Verify both backfills before anything is dropped.
		$untitled = (int) $wpdb->get_var(
			$wpdb->prepare(
				"SELECT COUNT(*) FROM %i WHERE ticket_option_id IS NOT NULL AND TRIM(title) = ''",
				$items_table
			)
		);
		if ( '' !== $wpdb->last_error || $untitled > 0 ) {
			return false;
		}

		if ( $has_bookable ) {
			$unclosed = (int) $wpdb->get_var(
				$wpdb->prepare(
					'SELECT COUNT(*) FROM %i AS s
					INNER JOIN %i AS o ON o.id = s.ticket_option_id AND o.event_date_id = s.event_date_id
					WHERE s.bookable = 0 AND o.booking_closed = 0',
					$items_table,
					$options_table
				)
			);
			if ( '' !== $wpdb->last_error || $unclosed > 0 ) {
				return false;
			}
		}

		$drops = array(
			'description' => 'ALTER TABLE %i DROP COLUMN description',
			'location'    => 'ALTER TABLE %i DROP COLUMN location',
			'bookable'    => 'ALTER TABLE %i DROP COLUMN bookable',
		);
		foreach ( $drops as $column => $statement ) {
			if ( ! self::column_exists( $items_table, $column ) ) {
				continue;
			}
			$dropped = $wpdb->query( $wpdb->prepare( $statement, $items_table ) ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- fixed statements above.
			if ( false === $dropped ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Migrate to version 3.54.0 - Retire the payment history backfill (#2252).
	 *
	 * The one-time migration no longer runs, so its batch event would only
	 * fire into nothing. Shadow work and other recovery jobs keep their own
	 * hooks and stay scheduled; migration storage and options are kept.
	 *
	 * @return void
	 */
	private static function migrate_to_3_54_0() {
		wp_clear_scheduled_hook( 'fair_events_payment_history_backfill_batch' );
	}

	/**
	 * Migrate to version 3.55.0 - Retire the payment history shadow writes (#2253).
	 *
	 * Their fifteen-minute sweep ran under the shadow work hook, which also
	 * retried the purchase lifecycle's queued work. That retry now runs
	 * under its own hook (PurchaseRecovery::CRON_HOOK), which every request
	 * schedules on `init` once the queue exists; the old event is removed
	 * so nothing sweeps any more. Queued work stays in its table and is
	 * finished by the new cron.
	 *
	 * @return void
	 */
	private static function migrate_to_3_55_0() {
		wp_clear_scheduled_hook( 'fair_events_payment_history_shadow_work' );
	}

	/**
	 * Migrate to version 3.12.0 - Add address column to event_dates table.
	 *
	 * Used as a fallback location for an event's address when the Venues
	 * feature bundle is disabled, so editors get a simple inline field
	 * instead of the venue dropdown.
	 *
	 * @return void
	 */
	private static function migrate_to_3_12_0() {
		global $wpdb;

		$table_name = $wpdb->prefix . 'fair_event_dates';

		$column_exists = $wpdb->get_results(
			$wpdb->prepare(
				'SHOW COLUMNS FROM %i LIKE %s',
				$table_name,
				$wpdb->esc_like( 'address' )
			)
		);

		if ( empty( $column_exists ) ) {
			$wpdb->query(
				$wpdb->prepare(
					'ALTER TABLE %i ADD COLUMN address TEXT DEFAULT NULL AFTER signup_price',
					$table_name
				)
			);
		}
	}
}
