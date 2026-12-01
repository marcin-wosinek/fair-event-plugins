<?php
/**
 * Blocked checkout diagnostics.
 *
 * @package FairEvents
 */

namespace FairEvents\Services;

defined( 'WPINC' ) || die;

use FairEvents\Core\Cron;
use FairEvents\Database\Schema;
use FairEvents\Models\EventDates;

// phpcs:disable WordPress.DB.DirectDatabaseQuery

/**
 * Records checkout attempts that an existing protection rejected, so an
 * administrator can find a buyer's reported failure and see which check
 * stopped it (#2583).
 *
 * Four rejections are recorded:
 *
 * - WordPress's REST cookie check refusing the nonce of a checkout request
 *   (`rest_cookie_invalid_nonce`), observed on `rest_authentication_errors`
 *   after core's own check, before the checkout handler runs;
 * - the checkout's spam trap;
 * - the per-IP and the per-email rate limits, apart.
 *
 * Ordinary validation failures, successful purchases and other REST
 * authentication errors are not recorded. Requests stopped in the browser
 * or before WordPress leave no record.
 *
 * Recording is best effort and never changes the checkout's response or
 * enforcement: any failure, including a lock that can't be had in time,
 * skips the record. A row holds only its time, stage, reason and the event
 * and occurrence the request named, once resolved to a real occurrence.
 * Rows expire after RETENTION_DAYS (a daily cleanup deletes them; reads
 * leave them out even when the cleanup runs late), and the table never
 * holds more than MAX_ROWS: the oldest rows make room for a new one.
 */
class CheckoutDiagnostics {
	public const TABLE_SUFFIX   = 'fair_events_checkout_rejections';
	public const SCHEMA_VERSION = '3.61.0';
	public const RETENTION_DAYS = 30;
	public const MAX_ROWS       = 10000;
	public const CRON_HOOK      = 'fair_events_checkout_diagnostics_cleanup';

	public const STAGE_AUTHENTICATION = 'authentication';
	public const STAGE_CHECKOUT       = 'checkout';
	public const STAGES               = array( self::STAGE_AUTHENTICATION, self::STAGE_CHECKOUT );

	public const REASON_INVALID_NONCE    = 'invalid_nonce';
	public const REASON_SPAM_TRAP        = 'spam_trap';
	public const REASON_RATE_LIMIT_IP    = 'rate_limit_ip';
	public const REASON_RATE_LIMIT_EMAIL = 'rate_limit_email';
	public const REASONS                 = array(
		self::REASON_INVALID_NONCE,
		self::REASON_SPAM_TRAP,
		self::REASON_RATE_LIMIT_IP,
		self::REASON_RATE_LIMIT_EMAIL,
	);

	/**
	 * The checkout route, as WordPress resolves it for both permalink styles.
	 */
	public const ROUTE = '/fair-events/v1/get-tickets';

	/**
	 * Largest JSON body read for the event a rejected request named.
	 */
	public const MAX_BODY_BYTES = 65536;

	/**
	 * Lock serializing eviction and insertion; lock_name() appends 33 characters
	 * and MySQL rejects names over 64.
	 */
	private const LOCK = 'fair_events_checkout_diag';

	/**
	 * Seconds a write waits for the lock before it skips its record.
	 */
	private const LOCK_TIMEOUT = 1;

	/**
	 * Whether this request's authentication rejection was already handled,
	 * so a filter applied more than once records it once.
	 *
	 * @var bool
	 */
	private static $authentication_observed = false;

	/**
	 * Register the observer and the daily cleanup.
	 *
	 * @return void
	 */
	public static function init() {
		// After rest_cookie_check_errors (priority 100).
		add_filter( 'rest_authentication_errors', array( self::class, 'observe_authentication' ), 999 );
		add_action( self::CRON_HOOK, array( self::class, 'cleanup' ) );
		add_action( 'init', array( self::class, 'maybe_schedule' ), 20 );
	}

	/**
	 * Schedule the daily cleanup once the table exists.
	 *
	 * @return void
	 */
	public static function maybe_schedule() {
		if ( self::is_available() ) {
			Cron::ensure_recurring( self::CRON_HOOK, 'daily', time() + HOUR_IN_SECONDS );
		}
	}

	/**
	 * Remove the cleanup, on deactivation. Records stay until they expire.
	 *
	 * @return void
	 */
	public static function unschedule() {
		wp_clear_scheduled_hook( self::CRON_HOOK );
	}

	/**
	 * Whether the database has the table.
	 *
	 * @return bool
	 */
	public static function is_available() {
		return version_compare( Schema::get_db_version(), self::SCHEMA_VERSION, '>=' );
	}

	/**
	 * Full table name.
	 *
	 * @return string
	 */
	public static function table_name() {
		global $wpdb;
		return $wpdb->prefix . self::TABLE_SUFFIX;
	}

	/**
	 * Record a checkout request whose nonce WordPress's cookie check
	 * refused. The authentication result is returned unchanged.
	 *
	 * @param mixed $result Authentication result so far.
	 * @return mixed The same result.
	 */
	public static function observe_authentication( $result ) {
		if ( self::$authentication_observed
			|| ! is_wp_error( $result )
			|| ! in_array( 'rest_cookie_invalid_nonce', $result->get_error_codes(), true ) ) {
			return $result;
		}
		self::$authentication_observed = true;

		try {
			if ( self::is_checkout_request() ) {
				self::record( self::STAGE_AUTHENTICATION, self::REASON_INVALID_NONCE, self::requested_event_date_id() );
			}
		} catch ( \Throwable $error ) {
			unset( $error ); // Diagnostics never change the response.
		}

		return $result;
	}

	/**
	 * Record one rejected attempt. Best effort: returns false, and changes
	 * nothing else, whenever the record can't be written.
	 *
	 * @param string $stage         One of STAGES.
	 * @param string $reason        One of REASONS.
	 * @param mixed  $event_date_id Event date the request named, if any.
	 * @return bool Whether a row was written.
	 */
	public static function record( $stage, $reason, $event_date_id = 0 ) {
		try {
			if ( ! in_array( $stage, self::STAGES, true )
				|| ! in_array( $reason, self::REASONS, true )
				|| ! self::is_available() ) {
				return false;
			}

			$context = self::resolve_event( self::positive_int( $event_date_id ) );

			global $wpdb;
			$suppressed = $wpdb->suppress_errors( true );
			try {
				return self::write(
					array(
						'created_at'    => gmdate( 'Y-m-d H:i:s' ),
						'stage'         => $stage,
						'reason'        => $reason,
						'event_date_id' => $context['event_date_id'],
						'occurrence_id' => $context['occurrence_id'],
					)
				);
			} finally {
				$wpdb->suppress_errors( $suppressed );
			}
		} catch ( \Throwable $error ) {
			unset( $error ); // Diagnostics never change the response.
			return false;
		}
	}

	/**
	 * Insert a row, evicting the oldest ones to stay within MAX_ROWS. The
	 * lock makes concurrent writers take turns, so they can't overshoot.
	 *
	 * @param array $row Row.
	 * @return bool Whether it was written.
	 */
	private static function write( array $row ) {
		global $wpdb;
		$table = self::table_name();

		if ( ! self::acquire_lock() ) {
			return false;
		}
		try {
			$count = $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i', $table ) );
			if ( null === $count || '' !== $wpdb->last_error ) {
				return false;
			}
			$excess = (int) $count - self::MAX_ROWS + 1;
			if ( $excess > 0
				&& false === $wpdb->query( $wpdb->prepare( 'DELETE FROM %i ORDER BY created_at ASC, id ASC LIMIT %d', $table, $excess ) ) ) {
				return false;
			}

			return 1 === $wpdb->insert(
				$table,
				$row,
				array( '%s', '%s', '%s', '%d', '%d' )
			);
		} finally {
			self::release_lock();
		}
	}

	/**
	 * Delete rows past the retention period, and any beyond the cap.
	 *
	 * @return int Rows deleted.
	 */
	public static function cleanup() {
		if ( ! self::is_available() ) {
			return 0;
		}
		global $wpdb;
		$table   = self::table_name();
		$deleted = (int) $wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE created_at < %s', $table, self::retention_cutoff() ) );

		if ( self::acquire_lock() ) {
			try {
				$excess = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i', $table ) ) - self::MAX_ROWS;
				if ( $excess > 0 ) {
					$deleted += (int) $wpdb->query( $wpdb->prepare( 'DELETE FROM %i ORDER BY created_at ASC, id ASC LIMIT %d', $table, $excess ) );
				}
			} finally {
				self::release_lock();
			}
		}

		return $deleted;
	}

	/**
	 * Oldest time still kept, UTC.
	 *
	 * @return string 'Y-m-d H:i:s'.
	 */
	public static function retention_cutoff() {
		return gmdate( 'Y-m-d H:i:s', time() - self::RETENTION_DAYS * DAY_IN_SECONDS );
	}

	/**
	 * One page of retained rejections, newest first.
	 *
	 * @param array $filters  after, before (UTC 'Y-m-d H:i:s'), event_date_id, reason.
	 * @param int   $page     1-based page.
	 * @param int   $per_page Page size.
	 * @return array{items: array[], total: int}
	 */
	public static function query( array $filters, $page, $per_page ) {
		global $wpdb;
		list( $condition, $values ) = self::where( $filters );

		// The condition holds placeholders only; its values are passed along.
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
		$total = (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE {$condition}", $values ) );
		$rows  = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT * FROM %i WHERE {$condition} ORDER BY created_at DESC, id DESC LIMIT %d OFFSET %d",
				array_merge( $values, array( (int) $per_page, ( (int) $page - 1 ) * (int) $per_page ) )
			),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

		$items = array();
		foreach ( $rows ? $rows : array() as $row ) {
			$items[] = array(
				'id'            => (int) $row['id'],
				'created_at'    => (string) $row['created_at'],
				'stage'         => (string) $row['stage'],
				'reason'        => (string) $row['reason'],
				'event_date_id' => null === $row['event_date_id'] ? null : (int) $row['event_date_id'],
				'occurrence_id' => null === $row['occurrence_id'] ? null : (int) $row['occurrence_id'],
			);
		}

		return array(
			'items' => $items,
			'total' => $total,
		);
	}

	/**
	 * Retained rejections per reason. Every reason is listed, zero included.
	 *
	 * @param array $filters after, before, event_date_id; a reason filter is ignored.
	 * @return array<string, int>
	 */
	public static function count_by_reason( array $filters ) {
		global $wpdb;
		unset( $filters['reason'] );
		list( $condition, $values ) = self::where( $filters );

		// The condition holds placeholders only; its values are passed along.
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT reason, COUNT(*) AS total FROM %i WHERE {$condition} GROUP BY reason", $values ), ARRAY_A );
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

		$counts = array_fill_keys( self::REASONS, 0 );
		foreach ( $rows ? $rows : array() as $row ) {
			if ( isset( $counts[ $row['reason'] ] ) ) {
				$counts[ $row['reason'] ] = (int) $row['total'];
			}
		}
		return $counts;
	}

	/**
	 * Retained rejections per event, for the event filter.
	 *
	 * @param array $filters after, before; event and reason filters are ignored.
	 * @return array<int, int> Counts by event date ID, most first.
	 */
	public static function count_by_event( array $filters ) {
		global $wpdb;
		unset( $filters['reason'], $filters['event_date_id'] );
		list( $condition, $values ) = self::where( $filters );

		// The condition holds placeholders only; its values are passed along.
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT event_date_id, COUNT(*) AS total FROM %i WHERE {$condition} AND event_date_id IS NOT NULL GROUP BY event_date_id ORDER BY total DESC, event_date_id DESC LIMIT 200", $values ), ARRAY_A );
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

		$counts = array();
		foreach ( $rows ? $rows : array() as $row ) {
			$counts[ (int) $row['event_date_id'] ] = (int) $row['total'];
		}
		return $counts;
	}

	/**
	 * WHERE clause and values for retained rows matching the filters.
	 *
	 * @param array $filters after, before, event_date_id, reason.
	 * @return array{0: string, 1: array} Condition and its values, the table first.
	 */
	private static function where( array $filters ) {
		$after = self::retention_cutoff();
		if ( ! empty( $filters['after'] ) && $filters['after'] > $after ) {
			$after = (string) $filters['after'];
		}

		$where  = array( 'created_at >= %s' );
		$values = array( self::table_name(), $after );
		if ( ! empty( $filters['before'] ) ) {
			$where[]  = 'created_at < %s';
			$values[] = (string) $filters['before'];
		}
		if ( ! empty( $filters['event_date_id'] ) ) {
			$where[]  = 'event_date_id = %d';
			$values[] = (int) $filters['event_date_id'];
		}
		if ( ! empty( $filters['reason'] ) ) {
			$where[]  = 'reason = %s';
			$values[] = (string) $filters['reason'];
		}

		return array( implode( ' AND ', $where ), $values );
	}

	/**
	 * Title and start of event dates, keyed by ID. Deleted ones are left out.
	 *
	 * @param int[] $ids Event date IDs.
	 * @return array<int, array{id: int, title: string, start_date: ?string, start_time: ?string, all_day: bool}>
	 */
	public static function event_labels( array $ids ) {
		$ids = array_values( array_unique( array_filter( array_map( 'intval', $ids ) ) ) );
		if ( ! $ids || ! class_exists( EventDates::class ) ) {
			return array();
		}
		$labels = array();
		foreach ( EventDates::get_by_ids( $ids ) as $id => $event_date ) {
			$labels[ (int) $id ] = array(
				'id'         => (int) $id,
				'title'      => (string) $event_date->get_display_title(),
				'start_date' => $event_date->start_date,
				'start_time' => $event_date->start_time,
				'all_day'    => (bool) $event_date->all_day,
			);
		}
		return $labels;
	}

	/**
	 * Whether this is a POST to the checkout route, in either permalink
	 * style. Read from the route WordPress resolved for this request.
	 *
	 * @return bool
	 */
	private static function is_checkout_request() {
		global $wp;
		if ( ! defined( 'REST_REQUEST' ) || ! REST_REQUEST || ! $wp || empty( $wp->query_vars['rest_route'] ) ) {
			return false;
		}
		$route = untrailingslashit( (string) $wp->query_vars['rest_route'] );

		return 0 === strcasecmp( $route, self::ROUTE ) && 'POST' === self::request_method();
	}

	/**
	 * The request method, with the overrides WP_REST_Server honours.
	 *
	 * @return string
	 */
	private static function request_method() {
		// phpcs:disable WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- compared to a fixed value only.
		if ( isset( $_GET['_method'] ) ) {
			$method = wp_unslash( $_GET['_method'] );
		} elseif ( isset( $_SERVER['HTTP_X_HTTP_METHOD_OVERRIDE'] ) ) {
			$method = wp_unslash( $_SERVER['HTTP_X_HTTP_METHOD_OVERRIDE'] );
		} else {
			$method = isset( $_SERVER['REQUEST_METHOD'] ) ? wp_unslash( $_SERVER['REQUEST_METHOD'] ) : '';
		}
		// phpcs:enable WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized

		return is_string( $method ) ? strtoupper( $method ) : '';
	}

	/**
	 * The event date a checkout request named, read before WordPress built
	 * its request: from a JSON body, then form fields, then the query, as
	 * WP_REST_Request orders them. A JSON body is read only up to
	 * MAX_BODY_BYTES. The ID is request-supplied: nothing about the request
	 * was validated.
	 *
	 * @return int Event date ID, or 0.
	 */
	private static function requested_event_date_id() {
		$body = self::json_body();
		if ( is_array( $body ) && array_key_exists( 'event_date_id', $body ) ) {
			return self::positive_int( $body['event_date_id'] );
		}
		// phpcs:disable WordPress.Security.NonceVerification -- read-only, reduced to an integer.
		foreach ( array( $_POST, $_GET ) as $source ) {
			if ( isset( $source['event_date_id'] ) ) {
				return self::positive_int( wp_unslash( $source['event_date_id'] ) );
			}
		}
		// phpcs:enable WordPress.Security.NonceVerification

		return 0;
	}

	/**
	 * The request's JSON body, when it is one and within the size bound.
	 *
	 * @return mixed Decoded body, or null.
	 */
	private static function json_body() {
		$type = isset( $_SERVER['CONTENT_TYPE'] ) ? sanitize_text_field( wp_unslash( $_SERVER['CONTENT_TYPE'] ) ) : '';
		if ( false === stripos( $type, 'application/json' ) ) {
			return null;
		}
		if ( isset( $_SERVER['CONTENT_LENGTH'] ) && (int) $_SERVER['CONTENT_LENGTH'] > self::MAX_BODY_BYTES ) {
			return null;
		}

		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- the request body stream, bounded.
		$raw = file_get_contents( 'php://input', false, null, 0, self::MAX_BODY_BYTES + 1 );
		if ( ! is_string( $raw ) || '' === $raw || strlen( $raw ) > self::MAX_BODY_BYTES ) {
			return null;
		}

		return json_decode( $raw, true );
	}

	/**
	 * A positive integer ID from a request value, or 0.
	 *
	 * @param mixed $value Value.
	 * @return int
	 */
	private static function positive_int( $value ) {
		if ( is_int( $value ) ) {
			return $value > 0 ? $value : 0;
		}
		if ( is_string( $value ) && preg_match( '/^[1-9]\d{0,17}$/', $value ) ) {
			return (int) $value;
		}
		return 0;
	}

	/**
	 * The event and occurrence of a named event date, when it exists. A
	 * series occurrence belongs to its series; any other date is its own
	 * event.
	 *
	 * @param int $event_date_id Event date ID, or 0.
	 * @return array{event_date_id: ?int, occurrence_id: ?int}
	 */
	private static function resolve_event( $event_date_id ) {
		$none = array(
			'event_date_id' => null,
			'occurrence_id' => null,
		);
		if ( $event_date_id <= 0 || ! class_exists( EventDates::class ) ) {
			return $none;
		}
		$event_date = EventDates::get_by_id( $event_date_id );
		if ( ! $event_date ) {
			return $none;
		}

		$event = 'generated' === $event_date->occurrence_type && $event_date->master_id
			? (int) $event_date->master_id
			: (int) $event_date->id;

		return array(
			'event_date_id' => $event,
			'occurrence_id' => (int) $event_date->id,
		);
	}

	/**
	 * Take the write lock.
	 *
	 * @return bool
	 */
	private static function acquire_lock() {
		global $wpdb;
		return '1' === (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, %d)', self::lock_name(), self::LOCK_TIMEOUT ) );
	}

	/**
	 * Release the write lock.
	 *
	 * @return void
	 */
	private static function release_lock() {
		global $wpdb;
		$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', self::lock_name() ) );
	}

	/**
	 * Lock name, unique per site on a shared database server.
	 *
	 * @return string
	 */
	public static function lock_name() {
		global $wpdb;
		return self::LOCK . '_' . substr( hash( 'sha256', DB_NAME . $wpdb->prefix ), 0, 32 );
	}
}
