<?php
/**
 * Versioned upgrade of the shared payment tables.
 *
 * @package FairEventsShared
 *
 * phpcs:disable WordPress.DB.DirectDatabaseQuery -- schema migrations legitimately bypass caching.
 */

namespace FairEventsShared\Payments;

defined( 'WPINC' ) || die;

/**
 * Creates and upgrades the shared payment tables for whichever plugin owns
 * them on this site (#2750).
 *
 * The owner is Fair Payments Connector whenever it is active, and Fair
 * Events only when it runs alone. Both call upgrade(), so a step applied by
 * one is never repeated by the other: progress is kept in a site-local
 * marker of its own, MARKER_OPTION. The Connector's own marker,
 * fair_payment_db_version, keeps covering the Connector's other tables.
 *
 * Shared step versions are the Connector versions that first introduced
 * them, so a site upgraded by any Connector release up to 31.0 is already
 * at the matching shared version. A site without the shared marker takes
 * that as its baseline, lowered when the tables lack something the
 * baseline claims.
 *
 * Steps are additive. Nothing here drops, renames or recreates a table.
 */
class PaymentSchema {

	/**
	 * Current shared schema version.
	 */
	const VERSION = '34.0';

	/**
	 * Site option holding the shared schema version reached so far.
	 */
	const MARKER_OPTION = 'fair_payment_shared_schema_version';

	/**
	 * The Connector's schema version option; read, never written, here.
	 */
	const LEGACY_OPTION = 'fair_payment_db_version';

	/**
	 * The Connector's ticket buyer email disclosure setting.
	 */
	const SHARE_TICKET_BUYER_EMAIL_OPTION = 'fair_payment_share_ticket_buyer_email';

	/**
	 * Seconds to wait for a concurrent upgrade of the same site.
	 */
	const LOCK_TIMEOUT = 5;

	/**
	 * Shared steps, in order: version => method.
	 *
	 * @var array<string, string>
	 */
	const STEPS = array(
		'2.0'  => 'step_payment_initiated_at',
		'3.0'  => 'step_testmode',
		'4.0'  => 'step_application_fee',
		'5.0'  => 'step_rename_platform_fee',
		'12.0' => 'step_mollie_fee',
		'13.0' => 'step_transaction_event_date',
		'15.0' => 'step_participant_id',
		'16.0' => 'step_backfill_event_date',
		'18.0' => 'step_log_table',
		'20.0' => 'step_access_token',
		'22.0' => 'step_fee_cap_index',
		'30.0' => 'step_ticket_buyer_email',
		'31.0' => 'step_provider_mode',
		'33.0' => 'step_participant_link_state',
		'34.0' => 'step_provider_attempt_key',
	);

	/**
	 * Transaction columns each step guarantees, for checking a baseline.
	 *
	 * @var array<string, string>
	 */
	const STEP_COLUMNS = array(
		'2.0'  => 'payment_initiated_at',
		'3.0'  => 'testmode',
		'4.0'  => 'application_fee',
		'12.0' => 'mollie_fee',
		'13.0' => 'event_date_id',
		'15.0' => 'participant_id',
		'20.0' => 'access_token',
		'31.0' => 'provider_mode',
		'33.0' => 'participant_link_state',
		'34.0' => 'provider_attempt_key',
	);

	/**
	 * Whether the shared tables are at the current version.
	 *
	 * Reads the preloaded marker only, so it is cheap on every request.
	 * Payment handlers check this before they use the tables.
	 *
	 * @return bool
	 */
	public static function is_current() {
		$marker = get_option( self::MARKER_OPTION, '' );
		return is_string( $marker ) && '' !== $marker && version_compare( $marker, self::VERSION, '>=' );
	}

	/**
	 * Bring the shared tables to the current version on this site.
	 *
	 * Runs under a per-site lock and re-reads the marker once it holds it,
	 * so concurrent requests upgrade once. The marker advances only after
	 * each step succeeded; a failed step stops the run, and the next call
	 * resumes from it.
	 *
	 * @return bool Whether the shared tables are current afterwards.
	 */
	public static function upgrade() {
		if ( self::is_current() ) {
			return true;
		}

		if ( ! self::acquire_lock() ) {
			return false;
		}

		try {
			return self::upgrade_locked();
		} finally {
			self::release_lock();
		}
	}

	/**
	 * Run one shared step by version, ignoring the shared marker.
	 *
	 * For the Connector's legacy migrate_to_vN() entry points, which gate
	 * on their own marker.
	 *
	 * @param string $version Step version from STEPS.
	 * @return bool Whether the step succeeded.
	 */
	public static function run_step( $version ) {
		if ( ! isset( self::STEPS[ $version ] ) ) {
			return false;
		}
		$method = self::STEPS[ $version ];
		return (bool) self::$method();
	}

	/**
	 * Choose the version a site without the shared marker starts from.
	 *
	 * @param string|null $legacy_version The Connector's marker, or null.
	 * @param string[]    $columns        Existing transaction columns.
	 * @param bool        $has_log        Whether the log table exists.
	 * @return string Shared version already applied ('0' for none).
	 */
	public static function baseline( $legacy_version, array $columns, $has_log ) {
		$baseline = ( is_string( $legacy_version ) && '' !== $legacy_version ) ? $legacy_version : '1.0';
		if ( version_compare( $baseline, self::VERSION, '>' ) ) {
			// Later Connector versions only describe Connector-owned tables.
			$baseline = self::VERSION;
		}

		$required = self::STEP_COLUMNS;
		foreach ( $required as $version => $column ) {
			if ( version_compare( $baseline, $version, '>=' ) && ! in_array( $column, $columns, true ) ) {
				$baseline = self::version_before( $version );
			}
		}
		if ( version_compare( $baseline, '18.0', '>=' ) && ! $has_log ) {
			$baseline = self::version_before( '18.0' );
		}

		return $baseline;
	}

	/**
	 * Steps still to run from a given shared version, in order.
	 *
	 * @param string $version Shared version already applied.
	 * @return string[] Step versions.
	 */
	public static function pending_steps( $version ) {
		$pending = array();
		foreach ( array_keys( self::STEPS ) as $step ) {
			if ( version_compare( $version, $step, '<' ) ) {
				$pending[] = (string) $step;
			}
		}
		return $pending;
	}

	/**
	 * The upgrade itself, while holding the lock.
	 *
	 * @return bool Whether the shared tables are current afterwards.
	 */
	private static function upgrade_locked() {
		// Another request may have finished while this one waited.
		$marker = self::read_fresh_option( self::MARKER_OPTION );
		if ( null !== $marker && version_compare( $marker, self::VERSION, '>=' ) ) {
			self::write_marker( $marker );
			return true;
		}

		$fresh = false;
		if ( null === $marker ) {
			if ( ! PaymentTables::exists( PaymentTables::transactions() ) ) {
				// No payment history: create the current layout directly.
				$fresh = true;
			} else {
				$marker = self::baseline(
					self::read_fresh_option( self::LEGACY_OPTION ),
					self::transaction_columns(),
					PaymentTables::exists( PaymentTables::log() )
				);
			}
		}

		if ( ! PaymentTables::create_all() ) {
			return false;
		}

		if ( $fresh ) {
			// The only step with an effect on an empty site: the buyer email
			// disclosure starts off, as on a new Connector installation.
			if ( ! self::step_ticket_buyer_email() ) {
				return false;
			}
			self::write_marker( self::VERSION );
			return true;
		}

		// Recorded before the steps, so a failure resumes from here rather
		// than from the Connector's marker, which may move on meanwhile.
		self::write_marker( $marker );

		foreach ( self::pending_steps( $marker ) as $step ) {
			if ( ! self::run_step( $step ) ) {
				return false;
			}
			self::write_marker( $step );
		}

		self::write_marker( self::VERSION );
		return true;
	}

	/**
	 * The step version just before another.
	 *
	 * @param string $version Step version.
	 * @return string The previous step's version, or '1.0'.
	 */
	private static function version_before( $version ) {
		$previous = '1.0';
		foreach ( array_keys( self::STEPS ) as $step ) {
			if ( version_compare( $step, $version, '>=' ) ) {
				break;
			}
			$previous = (string) $step;
		}
		return $previous;
	}

	/**
	 * Store the shared marker, preloaded for the per-request check.
	 *
	 * @param string $version Version reached.
	 * @return void
	 */
	private static function write_marker( $version ) {
		update_option( self::MARKER_OPTION, (string) $version, true );
	}

	/**
	 * Read an option from the database, bypassing the request's cache.
	 *
	 * @param string $name Option name.
	 * @return string|null Value, or null when the option doesn't exist.
	 */
	private static function read_fresh_option( $name ) {
		global $wpdb;

		$value = $wpdb->get_var(
			$wpdb->prepare( 'SELECT option_value FROM %i WHERE option_name = %s LIMIT 1', $wpdb->options, $name )
		);

		return null === $value ? null : (string) $value;
	}

	/**
	 * Existing columns of the transactions table.
	 *
	 * @return string[]
	 */
	private static function transaction_columns() {
		global $wpdb;

		$columns = $wpdb->get_col(
			$wpdb->prepare( 'SHOW COLUMNS FROM %i', PaymentTables::transactions() )
		);

		return array_map( 'strval', (array) $columns );
	}

	/**
	 * Name of this site's upgrade lock.
	 *
	 * @return string
	 */
	private static function lock_name() {
		global $wpdb;
		// MySQL lock names hold at most 64 characters.
		return 'fair_payment_schema_' . substr( hash( 'sha256', $wpdb->prefix ), 0, 40 );
	}

	/**
	 * Take this site's upgrade lock.
	 *
	 * @return bool Whether the lock is held.
	 */
	private static function acquire_lock() {
		global $wpdb;

		return 1 === (int) $wpdb->get_var(
			$wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', self::lock_name(), self::LOCK_TIMEOUT )
		);
	}

	/**
	 * Release this site's upgrade lock.
	 *
	 * @return void
	 */
	private static function release_lock() {
		global $wpdb;

		$wpdb->get_var(
			$wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', self::lock_name() )
		);
	}

	/**
	 * Add a transactions column when it is missing.
	 *
	 * @param string $column     Column name.
	 * @param string $definition Column definition and position, trusted SQL.
	 * @param string $index      Index to add with it, or ''.
	 * @return bool|null True when added, null when it existed, false on failure.
	 */
	private static function add_transaction_column( $column, $definition, $index = '' ) {
		global $wpdb;

		$table = PaymentTables::transactions();
		if ( PaymentTables::has_column( $table, $column ) ) {
			return null;
		}

		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $definition is a constant from this class.
		if ( false === $wpdb->query( $wpdb->prepare( "ALTER TABLE %i ADD COLUMN %i $definition", $table, $column ) ) ) {
			return false;
		}
		if ( '' !== $index && false === $wpdb->query( $wpdb->prepare( 'ALTER TABLE %i ADD KEY %i (%i)', $table, $index, $column ) ) ) {
			return false;
		}
		return true;
	}

	/**
	 * Connector v2.0: payment_initiated_at, and initiated payments leave 'open'.
	 *
	 * @return bool
	 */
	private static function step_payment_initiated_at() {
		global $wpdb;

		if ( false === self::add_transaction_column( 'payment_initiated_at', 'datetime DEFAULT NULL AFTER status' ) ) {
			return false;
		}

		return false !== $wpdb->query(
			$wpdb->prepare(
				"UPDATE %i SET status = 'pending_payment', payment_initiated_at = created_at WHERE mollie_payment_id != '' AND status = 'open'",
				PaymentTables::transactions()
			)
		);
	}

	/**
	 * Connector v3.0: testmode, filled from the site mode when it is added.
	 *
	 * @return bool
	 */
	private static function step_testmode() {
		global $wpdb;

		$added = self::add_transaction_column( 'testmode', 'tinyint(1) NOT NULL DEFAULT 1 AFTER payment_initiated_at' );
		if ( false === $added ) {
			return false;
		}
		if ( true !== $added ) {
			return true;
		}

		$testmode = 'live' === get_option( 'fair_payment_mode', 'test' ) ? 0 : 1;
		return false !== $wpdb->query(
			$wpdb->prepare( 'UPDATE %i SET testmode = %d WHERE mollie_payment_id != %s', PaymentTables::transactions(), $testmode, '' )
		);
	}

	/**
	 * Connector v4.0: application_fee.
	 *
	 * @return bool
	 */
	private static function step_application_fee() {
		return false !== self::add_transaction_column( 'application_fee', 'decimal(10,2) DEFAULT NULL AFTER currency' );
	}

	/**
	 * Connector v5.0: platform_fee_amount renamed to application_fee.
	 *
	 * @return bool
	 */
	private static function step_rename_platform_fee() {
		global $wpdb;

		$table = PaymentTables::transactions();
		if ( ! PaymentTables::has_column( $table, 'platform_fee_amount' ) || PaymentTables::has_column( $table, 'application_fee' ) ) {
			return true;
		}

		return false !== $wpdb->query(
			$wpdb->prepare( 'ALTER TABLE %i CHANGE COLUMN platform_fee_amount application_fee decimal(10,2) DEFAULT NULL', $table )
		);
	}

	/**
	 * Connector v12.0: mollie_fee.
	 *
	 * @return bool
	 */
	private static function step_mollie_fee() {
		return false !== self::add_transaction_column( 'mollie_fee', 'decimal(10,2) DEFAULT NULL AFTER application_fee' );
	}

	/**
	 * Connector v13.0: event_date_id with its index.
	 *
	 * @return bool
	 */
	private static function step_transaction_event_date() {
		return false !== self::add_transaction_column( 'event_date_id', 'bigint(20) UNSIGNED DEFAULT NULL AFTER post_id', 'event_date_id' );
	}

	/**
	 * Connector v15.0: participant_id with its index, then the backfill hook.
	 *
	 * Listeners (Fair Audience) fill participant_id from user_id and only
	 * touch rows where it is still NULL.
	 *
	 * @return bool
	 */
	private static function step_participant_id() {
		if ( false === self::add_transaction_column( 'participant_id', 'bigint(20) UNSIGNED DEFAULT NULL AFTER user_id', 'participant_id' ) ) {
			return false;
		}

		do_action( 'fair_payment_backfill_participant_ids' );
		return true;
	}

	/**
	 * Connector v16.0: event_date_id backfilled from metadata.
	 *
	 * @return bool
	 */
	private static function step_backfill_event_date() {
		global $wpdb;

		$table = PaymentTables::transactions();
		$rows  = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT id, metadata FROM %i WHERE event_date_id IS NULL AND metadata IS NOT NULL AND metadata != ''",
				$table
			)
		);

		foreach ( (array) $rows as $row ) {
			$metadata = json_decode( (string) $row->metadata, true );
			if ( ! is_array( $metadata ) || empty( $metadata['event_date_id'] ) ) {
				continue;
			}
			$updated = $wpdb->update(
				$table,
				array( 'event_date_id' => (int) $metadata['event_date_id'] ),
				array( 'id' => (int) $row->id ),
				array( '%d' ),
				array( '%d' )
			);
			if ( false === $updated ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Connector v18.0: the payment log table.
	 *
	 * @return bool
	 */
	private static function step_log_table() {
		return PaymentTables::create( PaymentTables::log() );
	}

	/**
	 * Connector v20.0: access_token, backfilled only where it is NULL.
	 *
	 * Existing tokens are never replaced, so a retry keeps the ones a first
	 * attempt wrote.
	 *
	 * @return bool
	 */
	private static function step_access_token() {
		global $wpdb;

		if ( false === self::add_transaction_column( 'access_token', 'char(64) DEFAULT NULL AFTER metadata', 'access_token' ) ) {
			return false;
		}

		$table = PaymentTables::transactions();
		$ids   = $wpdb->get_col(
			$wpdb->prepare( 'SELECT id FROM %i WHERE access_token IS NULL', $table )
		);

		foreach ( (array) $ids as $id ) {
			$updated = $wpdb->query(
				$wpdb->prepare(
					'UPDATE %i SET access_token = %s WHERE id = %d AND access_token IS NULL',
					$table,
					wp_generate_password( 64, false ),
					(int) $id
				)
			);
			if ( false === $updated ) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Connector v22.0: the fee_cap_month index.
	 *
	 * @return bool
	 */
	private static function step_fee_cap_index() {
		global $wpdb;

		$table  = PaymentTables::transactions();
		$exists = $wpdb->get_results(
			$wpdb->prepare( 'SHOW INDEX FROM %i WHERE Key_name = %s', $table, 'fee_cap_month' )
		);
		if ( ! empty( $exists ) ) {
			return true;
		}

		return false !== $wpdb->query(
			$wpdb->prepare( 'ALTER TABLE %i ADD KEY fee_cap_month (status, testmode, created_at)', $table )
		);
	}

	/**
	 * Connector v30.0: initial ticket buyer email disclosure setting.
	 *
	 * Set once: on when this site's ticket transactions show buyer emails
	 * were already sent to the provider, off otherwise, including on new
	 * sites. A value already set is never changed.
	 *
	 * @return bool
	 */
	private static function step_ticket_buyer_email() {
		global $wpdb;

		if ( false !== get_option( self::SHARE_TICKET_BUYER_EMAIL_OPTION ) ) {
			return true;
		}

		$sent_emails = false;
		$rows        = $wpdb->get_col(
			$wpdb->prepare(
				'SELECT metadata FROM %i WHERE metadata LIKE %s AND metadata LIKE %s LIMIT 20',
				PaymentTables::transactions(),
				'%' . $wpdb->esc_like( '"source":"fair-events-get-tickets"' ) . '%',
				'%' . $wpdb->esc_like( '"email":"' ) . '_%'
			)
		);
		foreach ( (array) $rows as $row ) {
			$metadata = json_decode( (string) $row, true );
			if ( is_array( $metadata ) && 'fair-events-get-tickets' === ( $metadata['source'] ?? '' ) && is_string( $metadata['email'] ?? null ) && '' !== $metadata['email'] ) {
				$sent_emails = true;
				break;
			}
		}

		add_option( self::SHARE_TICKET_BUYER_EMAIL_OPTION, $sent_emails ? '1' : '0' );
		return true;
	}

	/**
	 * Connector v31.0: provider_mode, added by the table definition.
	 *
	 * Rows from before stay NULL: their testmode is only the site setting at
	 * the time, never what the provider confirmed.
	 *
	 * @return bool
	 */
	private static function step_provider_mode() {
		return PaymentTables::has_column( PaymentTables::transactions(), 'provider_mode' );
	}

	/**
	 * Version 33.0 (#2943): participant_link_state, added by the table
	 * definition. Nobody recorded why older empty links are empty, so they
	 * stay unknown and are never matched automatically.
	 *
	 * @return bool
	 */
	private static function step_participant_link_state() {
		return PaymentTables::has_column( PaymentTables::transactions(), 'participant_link_state' );
	}

	/**
	 * Version 34.0 (#3071): provider_attempt_key, added by the table
	 * definition. Nobody recorded whether Mollie was asked for the payment
	 * of an older draft, so its key stays unknown and Mollie is searched
	 * first.
	 *
	 * @return bool
	 */
	private static function step_provider_attempt_key() {
		return PaymentTables::has_column( PaymentTables::transactions(), 'provider_attempt_key' );
	}
}
